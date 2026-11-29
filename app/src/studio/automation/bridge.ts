import catalog from './catalog.json';
import type { ToolMetadata } from './contract.ts';

const TOOLS = catalog as ToolMetadata[];
const MAX_IMAGE_DATA = 4 * 1024 * 1024;
const HELP = `PixelDoll agent API. Start with await pixeldoll.call('pixeldoll_overview').
pixeldoll.tools() lists tool schemas and pixeldoll.status() reports WebMCP registration.
Calls return {ok, data, images}. Use a screenshot to see contact sheets, or add imageData: true
to return base64 PNGs. Use the arrows to view more sheets and pixeldoll.hide() to close them.
Paid calls require an approved budget. Price the work with dryRun and poll get_activity for its receipt.`;

type WebTool = Pick<ToolMetadata, 'name' | 'title' | 'description' | 'inputSchema'> & {
	annotations: Pick<
		ToolMetadata['annotations'],
		'readOnlyHint' | 'consequentialHint' | 'untrustedContentHint'
	>;
	execute(input: unknown, options?: { signal?: AbortSignal }): Promise<unknown>;
};
type ModelContext = {
	registerTool(tool: WebTool, options?: { signal?: AbortSignal }): Promise<void> | void;
};

/** Opt-in browser adapter. Tool discovery loads only metadata. Studio handlers and PNG work load on demand. */
export function installAutomation(): () => void {
	const controller = new AbortController();
	const browser = window as Window & { pixeldoll?: unknown };
	const modelContext =
		(document as Document & { modelContext?: ModelContext }).modelContext ??
		(navigator as Navigator & { modelContext?: ModelContext }).modelContext;
	const webmcp = {
		available: !!modelContext,
		state: 'pending' as 'pending' | 'done',
		registered: 0,
		failed: [] as string[]
	};
	let panel: ReturnType<(typeof import('./panel.ts'))['createEvidencePanel']> | undefined;

	async function respond(
		name: string,
		args: unknown,
		imageData: boolean,
		signal = controller.signal
	) {
		const { AgentError, errorData } = await import('./contract.ts');
		try {
			const { callTool } = await import('./tools.ts');
			const result = await callTool(name, args, signal);
			const images = result.images ?? [];
			if (!images.length) return { ok: true, data: result.data, images: [] };
			const { createEvidencePanel } = await import('./panel.ts');
			if (signal.aborted) throw new AgentError('The call was canceled.', 'canceled');
			panel ??= createEvidencePanel();
			panel.show(images);
			let room = imageData ? MAX_IMAGE_DATA : 0;
			let omitted = 0;
			let clipped = 0;
			const sheets = [];
			for (const { label, width, height, scale, page } of images) {
				const fit = panel.fit({ label, width, height, scale, page });
				clipped += Number(fit.clipped);
				const sheet = { label, width, height, scale, shownScale: fit.shown };
				const data = room > 0 ? await (await import('./evidence.ts')).encodeSheet(page) : undefined;
				if (data !== undefined && data.length <= room) {
					room -= data.length;
					sheets.push({ ...sheet, data });
				} else {
					omitted += Number(imageData);
					room = 0;
					sheets.push(sheet);
				}
			}
			return {
				ok: true,
				data: result.data,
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
			TOOLS.map(({ annotations, ...tool }) => ({
				...structuredClone(tool),
				readOnly: annotations.readOnlyHint,
				consequential: annotations.consequentialHint,
				untrusted: annotations.untrustedContentHint
			})),
		status: () => ({
			version: __APP_VERSION__,
			tools: TOOLS.length,
			webmcp: { ...webmcp, failed: [...webmcp.failed] }
		}),
		call(name: string, args?: unknown) {
			if (!args || typeof args !== 'object' || Array.isArray(args))
				return respond(name, args, false);
			const { imageData, ...input } = args as Record<string, unknown>;
			return respond(name, input, imageData === true);
		},
		hide: () => panel?.hide()
	});
	Object.defineProperty(browser, 'pixeldoll', { value: api, configurable: true });

	void (async () => {
		if (modelContext) {
			for (const { name, title, description, inputSchema, annotations } of TOOLS) {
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
							execute: (input, options) =>
								respond(
									name,
									input,
									false,
									options?.signal
										? AbortSignal.any([controller.signal, options.signal])
										: controller.signal
								)
						},
						{ signal: controller.signal }
					);
					webmcp.registered++;
				} catch {
					webmcp.failed.push(name);
					console.warn('PixelDoll: WebMCP did not register', name);
				}
			}
		}
		webmcp.state = 'done';
		if (webmcp.registered && !controller.signal.aborted)
			document.documentElement.dataset.webmcp = String(webmcp.registered);
	})();

	return () => {
		controller.abort();
		panel?.hide();
		if (browser.pixeldoll === api) {
			delete browser.pixeldoll;
			delete document.documentElement.dataset.webmcp;
		}
	};
}
