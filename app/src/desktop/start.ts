import { installApprovals } from './approvals.ts';
import { clientNotify, reportProgress, wantsProgress } from './clientNotify.ts';
import { listenForDownloads } from './downloadFeedback.ts';
import {
	checkDesktopRendererAbi,
	IncompatibleDesktopRenderer,
	invoke,
	listenDesktop,
	loadDesktopFeatures,
	type DesktopRendererBuild
} from './native.ts';
import type { CallInput, HostSupport } from './hostQuestions.ts';
import type { MethodArguments } from '../studio/automation/serverMethods.ts';
import { desktopDispatcherFailure } from './studioWork.ts';

interface Call {
	id: string;
	session: string;
	client_name?: string;
	name: string;
	arguments: unknown;
	/** Set by the companion for an AI app that can answer questions in its own UI. */
	input?: CallInput;
	/** A protocol method other than a tool call, which Studio registered (serverMethods.ts). `name` is then empty and
	 *  `arguments` holds the method's params and the AI app's protocol version. */
	method?: string;
}

interface CloseRequest {
	requestId: string;
	rendererGeneration: string;
}

const MAX_ACTIVE_CALLS = 16;
const POLL_RETRY_DELAY = 1_000;

const preferences = async (client: string) => {
	const { clientPreferences } = await import('./spending.ts');
	return clientPreferences(client);
};

const notify: HostSupport['notify'] = async (notice) => {
	const { notify } = await import('./notifications.ts');
	return notify(notice);
};

async function respond(call: Call, signal: AbortSignal) {
	if (call.method !== undefined) {
		const { answerMethod } = await import('../studio/automation/serverMethods.ts');
		const value = await answerMethod(call.method, (call.arguments ?? {}) as MethodArguments, {
			session: call.session,
			signal,
			...(call.input?.client !== undefined && { client: call.input.client }),
			...(call.input?.profile !== undefined && { profile: call.input.profile }),
			...(call.input?.request !== undefined && { request: call.input.request }),
			notify: (method, params) =>
				clientNotify({ session: call.session, call: call.id, method, ...(params && { params }) })
		});
		if (!signal.aborted) await invoke('desktop_reply', { id: call.id, value });
		return;
	}
	const [{ mcpResult, mcpError }, { answerCall }] = await Promise.all([
		import('./mcp-result.ts'),
		import('./hostQuestions.ts')
	]);
	const run = async (signal: AbortSignal) => {
		try {
			const [{ callTool }, { toolProfile }] = await Promise.all([
				import('../studio/automation/tools.ts'),
				import('../studio/automation/toolCatalog.ts')
			]);
			return await mcpResult(
				await callTool(
					call.name,
					call.arguments,
					signal,
					call.session,
					call.client_name,
					'desktop',
					toolProfile(call.input?.profile)
				),
				{ name: call.name, arguments: call.arguments }
			);
		} catch (error) {
			return mcpError(error);
		}
	};
	let value;
	// An AI app that asked for progress hears that a long call is still running.
	const quiet = wantsProgress(call.input?.request) ? reportProgress(call) : undefined;
	try {
		value = await answerCall(call, signal, run, { preferences, notify });
	} catch (error) {
		value = mcpError(error);
	} finally {
		quiet?.();
	}
	if (!signal.aborted) await invoke('desktop_reply', { id: call.id, value });
}

export function startDesktop() {
	const active = new Map<string, AbortController>();
	let closed = false;
	const unsubscribe = installApprovals(() => invoke('desktop_show'));
	const downloads = listenForDownloads().catch((error) =>
		console.warn('PixelDoll could not listen for download results.', error)
	);
	const notificationAnswers = import('./notifications.ts')
		.then(({ listenForNotificationAnswers }) => listenForNotificationAnswers())
		.catch((error) => console.warn('PixelDoll could not listen for notification answers.', error));
	const openAiApps = async () => {
		// Settings reads the shell's features once as it opens, and this can run before startup has read them. They load
		// before the request is taken, so the request is never used up without Settings opening.
		const [{ openSettings }] = await Promise.all([
			import('../studio/settingsNavigation.svelte.ts'),
			loadDesktopFeatures()
		]);
		if (closed || !(await invoke<boolean>('desktop_take_ai_apps_request'))) return;
		if (!closed) openSettings('ai-apps');
	};
	let unlistenSettings: (() => void) | undefined;
	let unlistenLocale: (() => void) | undefined;
	const showAiApps = () =>
		void openAiApps().catch((error) =>
			console.warn('PixelDoll could not open AI apps settings.', error)
		);
	let preparingClose = false;
	let preparedClose: CloseRequest | undefined;
	const prepareClose = async (request: CloseRequest) => {
		if (closed || preparingClose || preparedClose) return;
		preparingClose = true;
		const { rendererGeneration } = request;
		let fenced = false;
		let locked = false;
		let unlock: (() => void) | undefined;
		try {
			const [{ prepareForUpdate, ui, updateBlocked }, { settingsNavigation }] = await Promise.all([
				import('../studio/state.svelte.ts'),
				import('../studio/settingsNavigation.svelte.ts')
			]);
			const allowSettings = () => !settingsNavigation.fromExport;
			// The native shell asks whether to quit anyway, so this only reports that work is still open.
			if (updateBlocked(allowSettings)) {
				await invoke('desktop_close_response', { ...request, ready: false });
				return;
			}
			await invoke('desktop_prepare_reload', { rendererGeneration, pending: true });
			fenced = true;
			if (closed) return;
			// Freeze local input while checking and flushing the final set of changes.
			const interactive = document.querySelectorAll<HTMLElement>(
				'body:not([inert]), dialog[open]:not([inert])'
			);
			for (const element of interactive) element.inert = true;
			unlock = () => {
				if (locked) ui.sheetBusy = false;
				for (const element of interactive) element.inert = false;
			};
			const timeout = AbortSignal.timeout(7_000);
			try {
				await Promise.race([
					prepareForUpdate(allowSettings),
					new Promise<never>((_, reject) =>
						timeout.addEventListener('abort', () => reject(timeout.reason), { once: true })
					)
				]);
			} catch (error) {
				if (closed || timeout.aborted) return;
				await invoke('desktop_prepare_reload', { rendererGeneration, pending: false });
				fenced = false;
				console.warn('PixelDoll could not save before closing.', error);
				await invoke('desktop_close_response', { ...request, ready: false });
				return;
			}
			if (closed) return;
			// Block reloads too while native Quit checks for a staged update.
			ui.sheetBusy = locked = true;
			preparedClose = request;
			try {
				await invoke('desktop_close_response', { ...request, ready: true });
			} catch (error) {
				preparedClose = undefined;
				throw error;
			}
		} finally {
			preparingClose = false;
			if (!preparedClose) {
				unlock?.();
				if (fenced) await invoke('desktop_prepare_reload', { rendererGeneration, pending: false });
			}
		}
	};
	const closeRequests = listenDesktop<CloseRequest>('pixeldoll-close-requested', (request) => {
		void prepareClose(request).catch((error) =>
			console.warn('PixelDoll could not prepare to close.', error)
		);
	})
		.then(async (unlisten) => {
			// Until this page says it listens, native Quit closes without waiting for a reply.
			try {
				const { rendererGeneration } = await invoke<DesktopRendererBuild>('desktop_build');
				if (!closed && rendererGeneration)
					await invoke('desktop_close_listener', { rendererGeneration });
			} catch (error) {
				console.warn('PixelDoll could not register for window close requests.', error);
			}
			return unlisten;
		})
		.catch((error) => console.warn('PixelDoll could not listen for window close requests.', error));
	const updates = listenDesktop<boolean | null>('pixeldoll-native-update-restart', (quiet) => {
		if (quiet === true && preparedClose) {
			// Quit can reuse the close fence and the saved, locked renderer for its installer handoff.
			const { rendererGeneration } = preparedClose;
			void invoke('desktop_restart_to_update', { rendererGeneration }).catch((error) =>
				console.warn('PixelDoll could not install its update while closing.', error)
			);
			return;
		}
		void import('./restartUpdate.ts')
			.then(({ restartDesktopForUpdate }) => restartDesktopForUpdate(quiet === true))
			.catch((error) => console.warn('PixelDoll could not prepare its restart.', error));
	})
		.then((unlisten) => {
			void invoke<DesktopRendererBuild>('desktop_build')
				.then(async (build) => {
					if (closed) return;
					void listenDesktop('pixeldoll-open-ai-apps', showAiApps)
						.then((unlisten) => {
							if (closed) unlisten();
							else {
								unlistenSettings = unlisten;
								showAiApps();
							}
						})
						.catch((error) =>
							console.warn('PixelDoll could not listen for AI apps settings.', error)
						);
					const { locale } = await import('whisper-i18n/svelte');
					if (closed) return;
					unlistenLocale = locale.subscribe((value) => {
						void invoke('desktop_set_locale', { locale: value }).catch((error) =>
							console.warn('PixelDoll could not set the native menu language.', error)
						);
					});
					if (!build.nativeUpdater) return;
					const { ready } = await import('../studio/automation/activity.ts');
					await ready(AbortSignal.timeout(10_000));
					if (!closed) await invoke('desktop_native_update', { retry: false, rendererReady: true });
				})
				.catch((error) => console.warn('PixelDoll could not resume a deferred update.', error));
			return unlisten;
		})
		.catch((error) => console.warn('PixelDoll could not listen for desktop updates.', error));
	addEventListener(
		'pagehide',
		() => {
			closed = true;
			for (const request of active.values()) request.abort();
			unsubscribe();
			void downloads.then((unlisten) => unlisten?.());
			void notificationAnswers.then((unlisten) => unlisten?.());
			unlistenSettings?.();
			unlistenLocale?.();
			void closeRequests.then((unlisten) => unlisten?.());
			void updates.then((unlisten) => unlisten?.());
		},
		{ once: true }
	);

	const revokeSession = async (session?: string) => {
		if (session === undefined) {
			for (const request of active.values()) request.abort();
		}
		const results = await Promise.allSettled([
			import('./hostQuestions.ts').then(({ closeQuestions }) => closeQuestions(session)),
			import('../studio/automation/paid/index.ts').then(
				({ revokeAllPaidSessions, revokePaidSession }) => {
					if (session === undefined) revokeAllPaidSessions();
					else revokePaidSession(session);
				}
			),
			import('../studio/automation/backupTools.ts').then(({ revokeBackupPlans }) =>
				revokeBackupPlans(session)
			),
			import('../studio/automation/serverMethods.ts').then(({ sessionClosed }) =>
				sessionClosed(session)
			)
		]);
		for (const result of results) {
			if (result.status === 'rejected') {
				console.warn('PixelDoll could not clear MCP session state.', result.reason);
			}
		}
	};

	const listen = async () => {
		let renderer: Awaited<ReturnType<typeof checkDesktopRendererAbi>> | undefined;
		let retryDelay = 0;
		let firstPoll = true;
		let publishedCatalog: string | undefined;
		while (!closed) {
			let call: Call | null;
			try {
				if (renderer === undefined || retryDelay) {
					const negotiated = await checkDesktopRendererAbi();
					if (
						renderer &&
						(negotiated.rendererGeneration !== renderer.rendererGeneration ||
							negotiated.abi !== renderer.abi)
					)
						throw 'disconnected';
					renderer = negotiated;
				}
				const [
					{ desktopRegistration, APP_PROFILES },
					{ default: instructions },
					{ serverRegistration }
				] = await Promise.all([
					import('../studio/automation/toolCatalog.ts'),
					import('../studio/automation/instructions.md?raw'),
					import('../studio/automation/serverMethods.ts')
				]);
				// The broker keeps the instructions for the companion's next handshake, lists tools per AI app from the
				// profile table and passes on the protocol methods Studio registers, so all of it changes with a site
				// deploy.
				const catalog = {
					tools: desktopRegistration(),
					instructions,
					profiles: APP_PROFILES,
					...serverRegistration()
				};
				const snapshot = JSON.stringify(catalog);
				if (closed) break;
				call = await invoke<Call | null>('desktop_next', {
					abi: renderer.abi,
					rendererGeneration: renderer.rendererGeneration,
					...(snapshot !== publishedCatalog ? { catalog } : {})
				});
				publishedCatalog = snapshot;
			} catch (error) {
				if (closed) break;
				if (
					error instanceof IncompatibleDesktopRenderer ||
					error === 'incompatible' ||
					error === 'disconnected'
				) {
					desktopDispatcherFailure.set(
						error instanceof IncompatibleDesktopRenderer || error === 'incompatible'
							? 'incompatible'
							: 'disconnected'
					);
					if (!firstPoll) await revokeSession();
					break;
				}
				if (!retryDelay) {
					console.warn('PixelDoll could not poll for MCP tools. Retrying.', error);
					// An interrupted poll may have carried a revocation notice.
					if (!firstPoll) await revokeSession();
				}
				retryDelay = retryDelay ? Math.min(retryDelay * 2, 30_000) : POLL_RETRY_DELAY;
				await new Promise<void>((resolve) => setTimeout(resolve, retryDelay));
				continue;
			}
			retryDelay = 0;
			firstPoll = false;
			if (closed) break;
			if (!call) continue;
			if (call.name === '$cancel') {
				active.get(call.id)?.abort();
				continue;
			}
			if (call.name === '$session.closed' || call.name === '$disconnected') {
				await revokeSession(call.name === '$disconnected' ? undefined : call.session);
				continue;
			}
			if (active.size >= MAX_ACTIVE_CALLS) {
				const busy = 'PixelDoll is busy. Try again shortly.';
				void invoke('desktop_reply', {
					id: call.id,
					// A protocol method is refused with a JSON-RPC error, a tool call with a tool error.
					value:
						call.method !== undefined
							? { error: { code: -32603, message: busy } }
							: { content: [{ type: 'text', text: busy }], isError: true }
				}).catch(() => console.warn('PixelDoll could not reply to the MCP client.'));
				continue;
			}
			const request = new AbortController();
			active.set(call.id, request);
			void respond(call, request.signal)
				.catch(() => console.warn('PixelDoll could not reply to the MCP client.'))
				.finally(() => active.delete(call.id));
		}
	};
	void listen().catch((error: unknown) =>
		console.error('PixelDoll could not start the desktop tool dispatcher.', error)
	);
}
