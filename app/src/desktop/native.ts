interface NativeRuntime {
	invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
}

const runtime = () => (window as Window & { __TAURI__?: { core?: NativeRuntime } }).__TAURI__?.core;

export const isDesktop = () => import.meta.env.MODE === 'desktop' && !!runtime()?.invoke;

export function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
	const bridge = runtime();
	if (!isDesktop() || !bridge)
		return Promise.reject(new Error('PixelDoll desktop is unavailable.'));
	return bridge.invoke<T>(command, args);
}
