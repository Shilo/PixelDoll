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

export const BROWSER_TOOLS_KEY = 'pixeldoll.webmcp';
export function browserModelContext() {
	if (typeof window === 'undefined' || typeof document === 'undefined' || isDesktop()) return;
	type Host = { modelContext?: { registerTool?: unknown } };
	const context = (navigator as Host).modelContext ?? (document as Host).modelContext;
	return typeof context?.registerTool === 'function' ? context : undefined;
}

export function browserToolsEnabled() {
	try {
		return localStorage.getItem(BROWSER_TOOLS_KEY) === '1';
	} catch {
		return false;
	}
}

export const isBrowserAutomation = () =>
	!isDesktop() &&
	(import.meta.env?.MODE === 'webmcp' || (!!browserModelContext() && browserToolsEnabled()));

let assistantChats = 0;
export const isAssistantSession = (id?: string) => id?.startsWith('assistant:') === true;

export function beginAssistantSession() {
	assistantChats++;
	let closed = false;
	return {
		id: `assistant:${crypto.randomUUID()}`,
		close() {
			if (closed) return;
			closed = true;
			assistantChats--;
		}
	};
}

export const automationEnabled = () => isDesktop() || isBrowserAutomation() || assistantChats > 0;
