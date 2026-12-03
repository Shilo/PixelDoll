import { writable } from 'svelte/store';

export const desktopDispatcherFailure = writable<'incompatible' | 'disconnected' | undefined>();

export function isDesktop() {
	return (
		typeof window !== 'undefined' &&
		typeof (window as Window & { __TAURI__?: { core?: { invoke?: unknown } } }).__TAURI__?.core
			?.invoke === 'function'
	);
}

/** The packaged test renderer has no service worker. The hosted desktop uses the same PWA as the browser. */
export const studioPwaAvailable = import.meta.env?.MODE !== 'desktop';
export const isHostedDesktop = () => studioPwaAvailable && isDesktop();

export const isBrowserAutomation = () => import.meta.env?.MODE === 'webmcp' && !isDesktop();
export const automationEnabled = () => isDesktop() || import.meta.env?.MODE === 'webmcp';
