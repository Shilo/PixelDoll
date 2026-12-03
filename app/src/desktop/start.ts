import { installApprovals } from './approvals.ts';
import { listenForDownloads } from './downloadFeedback.ts';
import {
	checkDesktopRendererAbi,
	IncompatibleDesktopRenderer,
	invoke,
	listenDesktop,
	type DesktopRendererBuild
} from './native.ts';
import { desktopDispatcherFailure } from './studioWork.ts';

interface Call {
	id: string;
	session: string;
	client_name?: string;
	name: string;
	arguments: unknown;
}

const MAX_ACTIVE_CALLS = 16;
const POLL_RETRY_DELAY = 1_000;

async function respond(call: Call, signal: AbortSignal) {
	const { mcpResult, mcpError } = await import('./mcp-result.ts');
	let value;
	try {
		const { callTool } = await import('../studio/automation/tools.ts');
		value = await mcpResult(
			await callTool(call.name, call.arguments, signal, call.session, call.client_name, 'desktop')
		);
	} catch (error) {
		value = mcpError(error);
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
	const openAiApps = async () => {
		if (closed || !(await invoke<boolean>('desktop_take_ai_apps_request'))) return;
		const { openSettings } = await import('../studio/settingsNavigation.svelte.ts');
		if (!closed) openSettings('ai-apps');
	};
	let unlistenSettings: (() => void) | undefined;
	let unlistenLocale: (() => void) | undefined;
	const showAiApps = () =>
		void openAiApps().catch((error) =>
			console.warn('PixelDoll could not open AI apps settings.', error)
		);
	const updates = listenDesktop<boolean | null>('pixeldoll-native-update-restart', (quiet) => {
		void import('./restartUpdate.ts')
			.then(({ restartDesktopForUpdate }) => restartDesktopForUpdate(quiet === true))
			.catch((error) => console.warn('PixelDoll could not prepare its restart.', error));
	})
		.then((unlisten) => {
			void invoke<DesktopRendererBuild>('desktop_build')
				.then(async (build) => {
					if (closed) return;
					if (build.rendererFeatures?.includes('native-locale')) {
						const { locale } = await import('svelte-whisper');
						if (closed) return;
						unlistenLocale = locale.subscribe((value) => {
							void invoke('desktop_set_locale', { locale: value }).catch((error) =>
								console.warn('PixelDoll could not set the native menu language.', error)
							);
						});
					}
					if (build.rendererFeatures?.includes('hosted-ai-settings')) {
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
					}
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
			unlistenSettings?.();
			unlistenLocale?.();
			void updates.then((unlisten) => unlisten?.());
		},
		{ once: true }
	);

	const revokeSession = async (session?: string) => {
		if (session === undefined) {
			for (const request of active.values()) request.abort();
		}
		const results = await Promise.allSettled([
			import('../studio/automation/paid/index.ts').then(
				({ revokeAllPaidSessions, revokePaidSession }) => {
					if (session === undefined) revokeAllPaidSessions();
					else revokePaidSession(session);
				}
			),
			import('../studio/automation/backupTools.ts').then(({ revokeBackupPlans }) =>
				revokeBackupPlans(session)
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
				let catalog: unknown;
				if (firstPoll) {
					const { listTools } = await import('../studio/automation/toolCatalog.ts');
					const definitions = listTools('desktop');
					catalog =
						renderer.abi === 1
							? definitions.map((tool) => {
									const { desktop: _desktop, ...annotations } = tool.annotations;
									return { ...tool, annotations };
								})
							: definitions;
				}
				if (closed) break;
				call = await invoke<Call | null>('desktop_next', {
					abi: renderer.abi,
					rendererGeneration: renderer.rendererGeneration,
					...(firstPoll ? { catalog } : {})
				});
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
				void invoke('desktop_reply', {
					id: call.id,
					value: {
						content: [{ type: 'text', text: 'PixelDoll is busy. Try again shortly.' }],
						isError: true
					}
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
