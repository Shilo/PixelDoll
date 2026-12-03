import { isDesktop } from '../lib/renderer.ts';

export { isDesktop };

interface NativeRuntime {
	invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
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

export function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
	const bridge = runtime()?.core;
	if (!isDesktop() || !bridge)
		return Promise.reject(new Error('PixelDoll desktop is unavailable.'));
	return bridge.invoke<T>(command, args);
}

const MIN_RENDERER_ABI = 1;
const MAX_RENDERER_ABI = 2;

export interface DesktopRendererBuild {
	brokerAvailable?: boolean;
	nativeUpdater?: boolean;
	rendererAbi?: number;
	rendererAbiMin?: number;
	rendererAbiMax?: number;
	rendererGeneration?: string;
	rendererFeatures?: string[];
}

export class IncompatibleDesktopRenderer extends Error {}

export function selectDesktopRendererAbi(build: DesktopRendererBuild | null | undefined) {
	const { rendererAbi, rendererAbiMin, rendererAbiMax } = build ?? {};
	if (rendererAbiMin === undefined && rendererAbiMax === undefined)
		return rendererAbi === MIN_RENDERER_ABI ? rendererAbi : undefined;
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
	const build = await invoke<DesktopRendererBuild & { rendererReloadFence?: boolean }>(
		'desktop_build'
	);
	if (
		(build.brokerAvailable === false && !build.rendererFeatures?.includes('hosted-ai-settings')) ||
		!(build.rendererFeatures?.includes('reload-fence') || build.rendererReloadFence) ||
		typeof build.rendererGeneration !== 'string'
	)
		return;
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
		rendererGeneration: build.rendererGeneration
	};
}

export function listenDesktop<T>(event: string, handle: (payload: T) => void) {
	const bridge = runtime()?.event;
	if (!isDesktop() || !bridge)
		return Promise.reject(new Error('PixelDoll desktop events are unavailable.'));
	return bridge.listen<T>(event, ({ payload }) => handle(payload), {
		target: { kind: 'Webview', label: 'main' }
	});
}
