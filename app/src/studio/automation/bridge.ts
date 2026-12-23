import type { ToolMetadata } from './contract.ts';
import { browserModelContext } from '../../lib/renderer.ts';
import { bindContext } from './callContext.ts';
import { listTools, type ToolTransport } from './toolCatalog.ts';

const MAX_IMAGE_DATA = 4 * 1024 * 1024;
const HELP = `PixelDoll agent API. Start with await pixeldoll.call('pixeldoll_overview').
pixeldoll.tools() lists tool schemas and pixeldoll.status() reports WebMCP registration.
Calls return {ok, data, images}. Use a screenshot to see contact sheets, or add imageData: true
to return base64 PNGs. Use the arrows to view more sheets and pixeldoll.hide() to close them.`;

type WebTool = Pick<ToolMetadata, 'name' | 'title' | 'description' | 'inputSchema'> & {
	annotations: Pick<
		ToolMetadata['annotations'],
		'readOnlyHint' | 'consequentialHint' | 'untrustedContentHint'
	>;
	execute(input: unknown, client?: ModelContextClient): Promise<unknown>;
};
/** What the browser passes to a tool's execute: its agent (WebMCP's ModelContextClient), and in some hosts a signal. */
type ModelContextClient = {
	signal?: AbortSignal;
	requestUserInteraction?(callback: () => Promise<unknown>): Promise<unknown>;
};
type ModelContext = {
	registerTool(tool: WebTool, options?: { signal?: AbortSignal }): Promise<void> | void;
	unregisterTool?(name: string): Promise<void> | void;
};
let registration = Promise.resolve();

/** Opt-in browser adapter. Studio handlers and PNG work load on demand. */
export function installAutomation(exposeConsole = true): () => void {
	const controller = new AbortController();
	const session = `webmcp:${crypto.randomUUID()}`;
	const tools = listTools('browser');
	const browser = window as Window & { pixeldoll?: unknown };
	const modelContext = browserModelContext() as ModelContext | undefined;
	const webmcp = {
		available: !!modelContext,
		state: 'pending' as 'pending' | 'done',
		registered: 0,
		failed: [] as string[]
	};
	const registered: string[] = [];
	let panel: ReturnType<(typeof import('./panel.ts'))['createEvidencePanel']> | undefined;

	async function respond(
		transport: Extract<ToolTransport, 'browser' | 'webmcp'>,
		name: string,
		args: unknown,
		imageData: boolean,
		signal = controller.signal
	) {
		const { AgentError, errorData } = await import('./contract.ts');
		try {
			const { callTool } = await import('./tools.ts');
			const result = await callTool(
				name,
				args,
				signal,
				transport === 'webmcp' ? session : undefined,
				undefined,
				transport
			);
			// A view set_view changed is there to be seen, so evidence from an earlier call gives way to it. With only
			// characterId it reads the view and leaves everything as it is.
			if (name === 'set_view' && Object.keys(args as object).length > 1) panel?.hide();
			const images = result.images ?? [];
			if (!images.length) return { ok: true, data: result.data, images: [] };
			const { imageDelivery, withImageDelivery } = await import('./imageDelivery.ts');
			const { createEvidencePanel } = await import('./panel.ts');
			if (signal.aborted) throw new AgentError('The call was canceled.', 'canceled');
			panel ??= createEvidencePanel();
			panel.show(images);
			// WebMCP serializes results as text, so its model never receives a PNG.
			let room = imageData && transport === 'browser' ? MAX_IMAGE_DATA : 0;
			let omitted = 0;
			let clipped = 0;
			let delivered = 0;
			let fraction: number | undefined;
			const sheets = [];
			for (const { label, width, height, scale, page } of images) {
				const fit = panel.fit({ label, width, height, scale, page });
				clipped += Number(fit.clipped);
				const sheet = { label, width, height, scale, shownScale: fit.shown };
				const data = room > 0 ? await (await import('./evidence.ts')).encodeSheet(page) : undefined;
				if (data !== undefined && data.length <= room) {
					room -= data.length;
					delivered++;
					sheets.push({ ...sheet, data });
				} else {
					if (data !== undefined && !sheets.length) fraction = room / data.length;
					omitted += Number(imageData);
					room = 0;
					sheets.push(sheet);
				}
			}
			const status = imageDelivery({
				request: { name, arguments: args },
				data: result.data,
				images,
				delivered,
				reason:
					transport === 'webmcp'
						? 'text_only_transport'
						: imageData
							? 'size_limit'
							: 'not_requested',
				fraction
			});
			return {
				ok: true,
				data: withImageDelivery(result.data, status),
				images: sheets,
				...(!imageData || omitted
					? { seeImages: 'Take a screenshot of PixelDoll. Use the arrows to see more sheets.' }
					: {}),
				...(clipped
					? {
							scrollImages: `${clipped} sheet(s) need scrolling. Ask for fewer frames or directions to fit them.`
						}
					: {}),
				...(omitted
					? {
							imageDataOmitted: `${omitted} sheet(s) omitted from base64. Ask for fewer frames or directions.`
						}
					: {})
			};
		} catch (error) {
			return { ok: false, isError: true, data: errorData(error), images: [] };
		}
	}

	const api = Object.freeze({
		version: 2,
		help: () => HELP,
		tools: () =>
			tools.map(({ annotations, ...tool }) => ({
				...structuredClone(tool),
				readOnly: annotations.readOnlyHint,
				consequential: annotations.consequentialHint,
				untrusted: annotations.untrustedContentHint
			})),
		status: () => ({
			version: __APP_VERSION__,
			tools: tools.length,
			webmcp: { ...webmcp, failed: [...webmcp.failed] }
		}),
		call(name: string, args?: unknown) {
			if (!args || typeof args !== 'object' || Array.isArray(args))
				return respond('browser', name, args, false);
			const { imageData, ...input } = args as Record<string, unknown>;
			return respond('browser', name, input, imageData === true);
		},
		hide: () => panel?.hide()
	});
	if (exposeConsole)
		Object.defineProperty(browser, 'pixeldoll', { value: api, configurable: true });

	const handBackFailed = (error: unknown) =>
		console.warn('PixelDoll could not hand control to the user.', error);

	/** One call's signal, carrying where its questions are answered: in this tab. A browser agent that can hand control
	 *  to the user is told while a prompt waits, so it pauses instead of acting on the page meanwhile. */
	function webmcpSignal(client?: ModelContextClient) {
		const signal = AbortSignal.any(
			client?.signal ? [controller.signal, client.signal] : [controller.signal]
		);
		const interact = client?.requestUserInteraction;
		bindContext(signal, {
			session,
			transport: 'webmcp',
			modes: [],
			...(typeof interact === 'function' && {
				waitForUser: (answered) => {
					// The tool reports the answer itself; the host only needs to know when the wait ends.
					const settled = () =>
						answered.then(
							() => undefined,
							() => undefined
						);
					try {
						void Promise.resolve(interact.call(client, settled)).catch(handBackFailed);
					} catch (error) {
						handBackFailed(error);
					}
				}
			})
		});
		return signal;
	}

	const ready = registration.then(async () => {
		if (modelContext) {
			for (const { name, title, description, inputSchema, annotations } of listTools('webmcp')) {
				if (controller.signal.aborted) break;
				try {
					await modelContext.registerTool(
						{
							name,
							title,
							description,
							inputSchema: structuredClone(inputSchema),
							annotations: {
								readOnlyHint: annotations.readOnlyHint,
								consequentialHint: annotations.consequentialHint,
								untrustedContentHint: annotations.untrustedContentHint
							},
							execute: (input, client) =>
								respond('webmcp', name, input, false, webmcpSignal(client))
						},
						{ signal: controller.signal }
					);
					registered.push(name);
					webmcp.registered++;
				} catch {
					webmcp.failed.push(name);
					console.warn('PixelDoll: WebMCP did not register', name);
				}
			}
		}
		webmcp.state = 'done';
		if (modelContext && !controller.signal.aborted)
			document.documentElement.dataset.webmcp = String(webmcp.registered);
	});
	registration = ready;

	return () => {
		controller.abort();
		// Some hosts accept a signal but retain the registration on abort. Finish removing this
		// instance before a new one can register the same names.
		registration = ready.then(async () => {
			for (const name of registered) {
				try {
					await modelContext?.unregisterTool?.(name);
				} catch {
					// An abort-aware host may already have removed it.
				}
			}
		});
		void import('./paid/index.ts')
			.then(({ revokePaidSession }) => revokePaidSession(session))
			.catch(() => console.warn('PixelDoll could not clear the browser tool session.'));
		panel?.hide();
		delete document.documentElement.dataset.webmcp;
		if (browser.pixeldoll === api) {
			delete browser.pixeldoll;
		}
	};
}
