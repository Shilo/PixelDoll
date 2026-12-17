export function isDesktop() {
	return (
		typeof window !== 'undefined' &&
		typeof (window as Window & { __TAURI__?: { core?: { invoke?: unknown } } }).__TAURI__?.core
			?.invoke === 'function'
	);
}

/** The browser pane of Claude's desktop app, which names itself in the user agent. It refuses persistent storage and keeps
 *  site data in memory, so the library is gone once Claude restarts (Claude 19.28495.1 on Windows, 2026-12-15). */
export const isClaudeAppBrowser = (userAgent: string) => /\bClaude\/\d/.test(userAgent);

/** Native abilities a shell may advertise in `rendererFeatures` (desktop/mcp/src/lib.rs RENDERER_FEATURES). Kept here,
 *  not in desktop/native.ts, so web chunks can ask without pulling in a desktop chunk. */
export type DesktopFeature = 'native-save-as' | 'native-project-folder';

let desktopFeatures: ReadonlySet<string> | undefined;

/** Records the features a shell's build listed and returns them. */
export function rememberDesktopFeatures(listed: unknown): ReadonlySet<string> {
	desktopFeatures = new Set(
		Array.isArray(listed) ? listed.filter((name) => typeof name === 'string') : []
	);
	return desktopFeatures;
}

/** Whether this shell advertised `feature`. False until the shell's build was read, which Desktop startup does before
 *  it registers any tool; outside Desktop always false. */
export function hasDesktopFeature(feature: DesktopFeature): boolean {
	return isDesktop() && !!desktopFeatures?.has(feature);
}

/** The features already read, if any. */
export const knownDesktopFeatures = () => desktopFeatures;

/** The packaged test renderer has no service worker. The hosted desktop uses the same PWA as the browser. */
export const studioPwaAvailable = import.meta.env?.MODE !== 'desktop';
export const isHostedDesktop = () => studioPwaAvailable && isDesktop();

const desktopWrites = new Set<symbol>();
export const desktopStudioWorkPending = () => desktopWrites.size > 0;

export function beginDesktopStudioWork() {
	const call = Symbol();
	desktopWrites.add(call);
	return () => desktopWrites.delete(call);
}

const BROWSER_TOOLS_KEY = 'pixeldoll.webmcp';
let inheritedBrowserToolsBlocked = false;
export function browserModelContext() {
	if (typeof window === 'undefined' || typeof document === 'undefined' || isDesktop()) return;
	type Host = { modelContext?: { registerTool?: unknown } };
	const context = (navigator as Host).modelContext ?? (document as Host).modelContext;
	return typeof context?.registerTool === 'function' ? context : undefined;
}

export function browserToolsEnabled() {
	if (inheritedBrowserToolsBlocked) return false;
	try {
		return sessionStorage.getItem(BROWSER_TOOLS_KEY) === '1';
	} catch {
		return false;
	}
}

export const requestBrowserTools = (enabled: boolean) => {
	if (enabled) {
		sessionStorage.setItem(BROWSER_TOOLS_KEY, '1');
		window.opener = null;
		inheritedBrowserToolsBlocked = false;
	} else sessionStorage.removeItem(BROWSER_TOOLS_KEY);
};

/** New tabs can inherit session storage through an opener or the browser's Duplicate tab command. */
export function clearCopiedBrowserToolsConsent() {
	if (!browserToolsEnabled()) return;
	const [navigation] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
	if (!window.opener && navigation?.type === 'reload') return;
	inheritedBrowserToolsBlocked = true;
	try {
		requestBrowserTools(false);
	} catch (error) {
		console.warn('PixelDoll could not clear copied browser consent.', error);
	}
}

export const isBrowserAutomation = () =>
	!isDesktop() &&
	browserToolsEnabled() &&
	(import.meta.env?.MODE === 'webmcp' || !!browserModelContext());
export const isBrowserToolSession = (id?: string) => id?.startsWith('webmcp:') === true;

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
