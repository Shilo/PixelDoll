import { isDesktop } from '../lib/renderer.ts';

export { isDesktop };

interface NativeRuntime {
	Channel?: new <T>(onmessage: (value: T) => void) => object;
	invoke<T>(
		command: string,
		args?: Record<string, unknown> | Uint8Array,
		options?: { headers: Record<string, string> }
	): Promise<T>;
}

interface NativeEvent {
	listen<T>(
		event: string,
		handle: (event: { payload: T }) => void,
		options: { target: { kind: 'Webview'; label: string } }
	): Promise<() => void>;
}

const runtime = () =>
	(window as Window & { __TAURI__?: { core?: NativeRuntime; event?: NativeEvent } }).__TAURI__;

export function desktopChannel<T>(onmessage: (value: T) => void) {
	const Channel = runtime()?.core?.Channel;
	if (!Channel) throw new Error('The desktop binary channel is unavailable.');
	return new Channel(onmessage);
}

export function invoke<T>(
	command: string,
	args?: Record<string, unknown> | Uint8Array,
	options?: { headers: Record<string, string> }
): Promise<T> {
	const bridge = runtime()?.core;
	if (!isDesktop() || !bridge)
		return Promise.reject(new Error('PixelDoll desktop is unavailable.'));
	return options ? bridge.invoke<T>(command, args, options) : bridge.invoke<T>(command, args);
}

// Frozen at 2 (the tool array) through 3 (the registration object): new behavior goes through renderer features, so the
// site never forces a desktop update.
const MIN_RENDERER_ABI = 2;
const MAX_RENDERER_ABI = 3;

export interface DesktopRendererBuild {
	brokerAvailable?: boolean;
	nativeUpdater?: boolean;
	rendererAbiMin?: number;
	rendererAbiMax?: number;
	rendererGeneration?: string;
	rendererFeatures?: string[];
}

export class IncompatibleDesktopRenderer extends Error {}

export function selectDesktopRendererAbi(build: DesktopRendererBuild | null | undefined) {
	const { rendererAbiMin, rendererAbiMax } = build ?? {};
	if (
		typeof rendererAbiMin !== 'number' ||
		typeof rendererAbiMax !== 'number' ||
		!Number.isSafeInteger(rendererAbiMin) ||
		!Number.isSafeInteger(rendererAbiMax) ||
		rendererAbiMin < 1 ||
		rendererAbiMin > rendererAbiMax
	)
		return;
	const oldest = Math.max(MIN_RENDERER_ABI, rendererAbiMin);
	const newest = Math.min(MAX_RENDERER_ABI, rendererAbiMax);
	return oldest <= newest ? newest : undefined;
}

export async function fenceDesktopPageReload() {
	const build = await invoke<DesktopRendererBuild>('desktop_build');
	if (typeof build.rendererGeneration !== 'string')
		throw new IncompatibleDesktopRenderer('PixelDoll could not identify the current Studio page.');
	const rendererGeneration = build.rendererGeneration;
	await invoke('desktop_prepare_reload', { rendererGeneration, pending: true });
	return () => invoke('desktop_prepare_reload', { rendererGeneration, pending: false });
}

export async function checkDesktopRendererAbi() {
	const build = await invoke<DesktopRendererBuild>('desktop_build');
	if (build.brokerAvailable === false) throw 'disconnected';
	const abi = selectDesktopRendererAbi(build);
	if (abi === undefined || typeof build.rendererGeneration !== 'string')
		throw new IncompatibleDesktopRenderer(
			'This PixelDoll desktop shell is incompatible with the Studio tool dispatcher.'
		);
	return {
		abi,
		rendererGeneration: build.rendererGeneration,
		agentImportFolder: build.rendererFeatures?.includes('agent-import-folder') === true,
		agentExportFolder: build.rendererFeatures?.includes('agent-export-folder') === true,
		agentExportReplay: build.rendererFeatures?.includes('agent-export-replay') === true,
		agentBackupFolder: build.rendererFeatures?.includes('agent-backup-folder') === true,
		signIn: build.rendererFeatures?.includes(DESKTOP_SIGN_IN) === true,
		/** The shell's companion and broker ask questions in the AI app (IPC revision 4). */
		agentElicitation: build.rendererFeatures?.includes('agent-elicitation') === true,
		/** The shell serves one-time pages on 127.0.0.1 that an AI app opens for the user: the PixelLab key page and
		 *  the Cloud Sync sign-in launcher. */
		agentKeyPage: build.rendererFeatures?.includes('agent-key-page') === true,
		/** The shell watches those questions, posts notifications and lists confirm_request per AI app (IPC revision 5). */
		agentAnswerRoutes: build.rendererFeatures?.includes('agent-answer-routes') === true,
		liveToolCatalog: build.rendererFeatures?.includes('live-tool-catalog') === true,
		/** The broker reads a tool timeout in seconds and a `list` of profile names. An older shell refuses the whole
		 *  registration for either, so it gets only the classes and listing words it reads. */
		toolPolicy2: build.rendererFeatures?.includes('tool-policy-2') === true
	};
}

/** Whether the shell takes Cloud Sync sign-ins back from the system browser through pixeldoll://oauth. */
export async function desktopSignInSupported() {
	const build = await invoke<DesktopRendererBuild>('desktop_build');
	return build.rendererFeatures?.includes(DESKTOP_SIGN_IN) === true;
}

/** The shell feature and event for a Cloud Sync sign-in that came back through pixeldoll://oauth. */
export const DESKTOP_SIGN_IN = 'oauth-deep-link';
export const DESKTOP_SIGN_IN_EVENT = 'pixeldoll-oauth-callback';

export function listenDesktop<T>(event: string, handle: (payload: T) => void) {
	const bridge = runtime()?.event;
	if (!isDesktop() || !bridge)
		return Promise.reject(new Error('PixelDoll desktop events are unavailable.'));
	return bridge.listen<T>(event, ({ payload }) => handle(payload), {
		target: { kind: 'Webview', label: 'main' }
	});
}
