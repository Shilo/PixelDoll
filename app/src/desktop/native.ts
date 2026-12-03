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

export const isDesktop = () => import.meta.env.MODE === 'desktop' && !!runtime()?.core?.invoke;

export function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
	const bridge = runtime()?.core;
	if (!isDesktop() || !bridge)
		return Promise.reject(new Error('PixelDoll desktop is unavailable.'));
	return bridge.invoke<T>(command, args);
}

export const DESKTOP_RENDERER_ABI = 1;

export async function fenceDesktopPageReload() {
	const build = await invoke<{ rendererGeneration?: string; rendererReloadFence?: boolean }>(
		'desktop_build'
	);
	if (!build.rendererReloadFence || typeof build.rendererGeneration !== 'string') return;
	const rendererGeneration = build.rendererGeneration;
	await invoke('desktop_prepare_reload', { rendererGeneration, pending: true });
	return () => invoke('desktop_prepare_reload', { rendererGeneration, pending: false });
}

export async function checkDesktopRendererAbi() {
	const build = await invoke<{ rendererAbi?: number; rendererGeneration?: string }>(
		'desktop_build'
	);
	if (build?.rendererAbi !== DESKTOP_RENDERER_ABI || typeof build.rendererGeneration !== 'string')
		throw new Error(
			'This PixelDoll desktop shell is incompatible with the Studio tool dispatcher.'
		);
	return build.rendererGeneration;
}

export function listenDesktop<T>(event: string, handle: (payload: T) => void) {
	const bridge = runtime()?.event;
	if (!isDesktop() || !bridge)
		return Promise.reject(new Error('PixelDoll desktop events are unavailable.'));
	return bridge.listen<T>(event, ({ payload }) => handle(payload), {
		target: { kind: 'Webview', label: 'main' }
	});
}
