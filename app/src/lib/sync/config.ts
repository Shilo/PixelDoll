// Public sign-in settings for Cloud Sync. Client IDs and app keys are public by design (they appear in every sign-in
// URL); the Google client secret lives only in the token endpoint (services/sync-token). Empty values mean the owner has
// not registered that provider yet: its Connect button explains that instead of starting a sign-in.
// Desktop opens sign-in in the system browser, which hands the callback back through pixeldoll://oauth (auth.ts).
const nativeShell =
	typeof window !== 'undefined' &&
	typeof (window as Window & { __TAURI__?: { core?: { invoke?: unknown } } }).__TAURI__?.core
		?.invoke === 'function';

export const SYNC_CONFIG = {
	/** Google Cloud project "PixelDoll", OAuth client of type Web application. */
	googleClientId: '771651026461-2gpc3ulb8nrp0h70tqb03ina1mtvuovd.apps.googleusercontent.com',
	/** Dropbox app "PixelDoll" (Scoped access, App folder), App key. */
	dropboxAppKey: 'ax0fxged57howsr',
	/** GitHub App client ID and installation page slug. */
	githubClientId: 'Iv23liRjGYXuk84byTg9',
	githubAppSlug: 'pixeldoll-cloud-sync-by-shilo',
	/** The D34 token endpoint: POST /exchange and /refresh. */
	tokenEndpoint: 'https://pixeldoll-sync-token.shilo86.workers.dev'
};

export const SYNC_TIMING = {
	/** How long saved changes settle before they upload (schedule.ts). */
	saveDelayMs: 5_000,
	/** GitHub asks for at least one second between writes. */
	githubWriteGapMs: 1_000
};

/** Whether some provider can be connected here, and the browser can share one sync across tabs (Web Locks). */
export const syncConfigured = () =>
	!!(
		(SYNC_CONFIG.dropboxAppKey ||
			(SYNC_CONFIG.tokenEndpoint && (SYNC_CONFIG.googleClientId || SYNC_CONFIG.githubClientId))) &&
		globalThis.navigator?.locks
	);

/** Whether the user can sign in to GitHub here (Export's commit and the team library), sharing it across tabs. */
export const githubConfigured = () =>
	!!(SYNC_CONFIG.githubClientId && SYNC_CONFIG.tokenEndpoint && globalThis.navigator?.locks);

/** Where both providers send the browser back after sign-in: the app root, which the service worker already serves. */
export const redirectUri = () => new URL(import.meta.env.BASE_URL, location.origin).href;

// Dev server only (end-to-end tests with fake providers): settings from localStorage 'pixeldoll.devSyncConfig'. Statically
// removed from every build, so production always uses the values above.
if (typeof import.meta.env !== 'undefined' && import.meta.env.DEV)
	try {
		const { timing, ...config } = JSON.parse(
			localStorage.getItem('pixeldoll.devSyncConfig') ?? '{}'
		);
		Object.assign(SYNC_CONFIG, config);
		Object.assign(SYNC_TIMING, timing);
	} catch {
		// Storage blocked or malformed: the defaults stay.
	}

// GitHub sign-in on Desktop also serves Export and team library setup, whose return paths still expect a page reload.
if (nativeShell) SYNC_CONFIG.githubClientId = '';
