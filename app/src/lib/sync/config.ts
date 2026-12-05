// Public sign-in settings for Cloud Sync. Client IDs and app keys are public by design (they appear in every sign-in
// URL); the Google client secret lives only in the token endpoint (services/sync-token). Empty values mean the owner has
// not registered that provider yet: its Connect button explains that instead of starting a sign-in.
export const SYNC_CONFIG = {
	/** Google Cloud project "PixelDoll", OAuth client of type Web application. */
	googleClientId: '771651026461-2gpc3ulb8nrp0h70tqb03ina1mtvuovd.apps.googleusercontent.com',
	/** Dropbox app "PixelDoll" (Scoped access, App folder), App key. */
	dropboxAppKey: '',
	/** GitHub App client ID and installation page slug. */
	githubClientId: 'Iv23liRjGYXuk84byTg9',
	githubAppSlug: 'pixeldoll-cloud-sync-by-shilo',
	/** The D34 token endpoint: POST /exchange and /refresh. */
	tokenEndpoint: 'https://pixeldoll-sync-token.shilo86.workers.dev'
};

/** Where both providers send the browser back after sign-in: the app root, which the service worker already serves. */
export const redirectUri = () => new URL(import.meta.env.BASE_URL, location.origin).href;

// Dev server only (end-to-end tests with fake providers): settings from localStorage 'pixeldoll.devSyncConfig'. Statically
// removed from every build, so production always uses the values above.
if (typeof import.meta.env !== 'undefined' && import.meta.env.DEV)
	try {
		Object.assign(SYNC_CONFIG, JSON.parse(localStorage.getItem('pixeldoll.devSyncConfig') ?? '{}'));
	} catch {
		// Storage blocked or malformed: the defaults stay.
	}

// The native shell opens OAuth in a separate browser profile, which cannot read this profile's pending PKCE attempt.
// Keep every provider disabled here until a native sign-in flow can complete in the initiating profile.
if (
	typeof window !== 'undefined' &&
	typeof (window as Window & { __TAURI__?: { core?: { invoke?: unknown } } }).__TAURI__?.core
		?.invoke === 'function'
) {
	SYNC_CONFIG.googleClientId = '';
	SYNC_CONFIG.dropboxAppKey = '';
	SYNC_CONFIG.githubClientId = '';
}
