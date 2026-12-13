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

// The registration this site sends: the object of tools, instructions, profiles and what Studio serves besides tools.
// A shell whose range excludes it is refused. New behavior goes through fields the shell passes on and through
// renderer features, so this number changes only when the shell itself must.
const MIN_RENDERER_ABI = 1;
const MAX_RENDERER_ABI = 1;

export interface DesktopRendererBuild {
	brokerAvailable?: boolean;
	nativeUpdater?: boolean;
	rendererAbiMin?: number;
	rendererAbiMax?: number;
	rendererGeneration?: string;
	/** What the shell can do beyond renderer ABI 1. Empty in the first release; check it before using anything a
	 *  later shell adds. */
	rendererFeatures?: string[];
}

/** Native abilities a shell may advertise in `rendererFeatures` (desktop/mcp/src/lib.rs RENDERER_FEATURES). */
export type DesktopFeature = 'native-save-as' | 'native-project-folder';

let features: ReadonlySet<string> | undefined;
let featuresLoading: Promise<ReadonlySet<string>> | undefined;

function rememberFeatures(build: DesktopRendererBuild | null | undefined) {
	const listed = build?.rendererFeatures;
	features = new Set(
		Array.isArray(listed) ? listed.filter((name) => typeof name === 'string') : []
	);
	return features;
}

/** Whether this shell advertised `feature`. False until the shell's build was read, which Desktop startup does before
 *  it registers any tool; outside Desktop always false. */
export function hasDesktopFeature(feature: DesktopFeature): boolean {
	return isDesktop() && !!features?.has(feature);
}

/** The shell's features, read once. Empty outside Desktop, and empty (not cached) when the shell cannot be asked. */
export function loadDesktopFeatures(): Promise<ReadonlySet<string>> {
	if (!isDesktop()) return Promise.resolve(new Set());
	if (features) return Promise.resolve(features);
	featuresLoading ??= invoke<DesktopRendererBuild>('desktop_build').then(
		rememberFeatures,
		(error) => {
			featuresLoading = undefined;
			console.warn('PixelDoll could not read the desktop features.', error);
			return new Set<string>();
		}
	);
	return featuresLoading;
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
	rememberFeatures(build);
	if (build.brokerAvailable === false) throw 'disconnected';
	const abi = selectDesktopRendererAbi(build);
	if (abi === undefined || typeof build.rendererGeneration !== 'string')
		throw new IncompatibleDesktopRenderer(
			'This PixelDoll desktop shell is incompatible with the Studio tool dispatcher.'
		);
	return { abi, rendererGeneration: build.rendererGeneration };
}

/** The shell's event for a Cloud Sync sign-in that came back through pixeldoll://oauth. */
export const DESKTOP_SIGN_IN_EVENT = 'pixeldoll-oauth-callback';

export function listenDesktop<T>(event: string, handle: (payload: T) => void) {
	const bridge = runtime()?.event;
	if (!isDesktop() || !bridge)
		return Promise.reject(new Error('PixelDoll desktop events are unavailable.'));
	return bridge.listen<T>(event, ({ payload }) => handle(payload), {
		target: { kind: 'Webview', label: 'main' }
	});
}
