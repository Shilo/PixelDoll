// The only Cloud Sync code in the startup bundle: decide whether to load the rest (client.ts) at all, and clear Cloud
// Sync's own data with Delete local work.
import { isDesktop } from '../renderer.ts';
import { workspaceCopy } from '../store/workspace-mode.ts';

/** Sync's own IndexedDB database (core/store.ts). */
export const SYNC_DATABASE = 'pixeldoll-sync';

/** Set while this device is connected, so startup can skip loading sync code for everyone else. A hint only: the
 *  sign-in itself lives in IndexedDB "pixeldoll-sync". */
export const CONNECTED_HINT = 'pixeldoll.cloudSync';
export const CLOUD_SYNC_USED = 'pixeldoll.cloudSyncUsed';

export function connectedHint() {
	try {
		return localStorage.getItem(CONNECTED_HINT) === '1';
	} catch {
		return false;
	}
}

function signInCallback() {
	if (typeof location === 'undefined') return false;
	const { searchParams } = new URL(location.href);
	return searchParams.has('state') && (searchParams.has('code') || searchParams.has('error'));
}

const CALLBACK_PARAMS = [
	'code',
	'state',
	'scope',
	'authuser',
	'prompt',
	'hd',
	'error',
	'error_description'
];

/** The callback URL without the sign-in parameters, for history.replaceState. */
export function stripCallback(url: URL): URL {
	const clean = new URL(url);
	for (const name of CALLBACK_PARAMS) clean.searchParams.delete(name);
	return clean;
}

/** A provider just sent the browser back from its sign-in page. Read at startup, before the sign-in clears the URL. */
export const returnedFromSignIn = signInCallback();
// The address gives up the one-use code at once, so no history entry keeps it and leaving the screen cannot lose it.
let callback = returnedFromSignIn ? new URL(location.href) : undefined;
if (callback) history.replaceState(history.state, '', stripCallback(callback).href);
/** Set until a returned sign-in finishes, never with its code or account: a reload loses the code, and the next
 *  startup then settles it (followInterruptedSignIn). Desktop's shell keeps its own sign-ins. */
const RETURNING = 'pixeldoll.signInReturning';
/** Its value when nothing was connected before, so a connection found later can only be a finished one. */
const FIRST = 'first';
function noteReturning(note: string | null) {
	if (workspaceCopy || isDesktop()) return;
	try {
		if (note) sessionStorage.setItem(RETURNING, note);
		else sessionStorage.removeItem(RETURNING);
	} catch {
		// Site storage is optional: the person can still start again from Settings.
	}
}
if (callback) noteReturning(connectedHint() ? '1' : FIRST);
/** A reload or a closed window interrupted a returned sign-in. Its connection can be saved just before the page hears of
 *  it, so a first one is looked for before asking to start again. Over an earlier account it always asks: which of the two
 *  is saved is unknown. */
async function followInterruptedSignIn() {
	if (callback || workspaceCopy || isDesktop()) return;
	let note: string | null = null;
	try {
		note = sessionStorage.getItem(RETURNING);
	} catch {
		// Nothing was noted without site storage.
	}
	if (!note) return;
	// After first paint, when Studio can show the question.
	await new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
	if (note === FIRST)
		await import('./client.ts')
			.then((client) => client.start())
			.catch((error: unknown) => console.error('Cloud Sync could not start', error));
	const connected = note === FIRST && connectedHint();
	// Only now: another reload meanwhile must look again.
	signInFinished();
	if (!connected) studioHooks.signInUnfinished('interrupted');
}
/** The returned sign-in, once: client.ts completes it. */
export function takeSignInCallback() {
	const url = callback;
	callback = undefined;
	return url;
}
/** The taken sign-in connected, failed with its reason shown or went to Desktop: a reload no longer loses it. */
export const signInFinished = () => noteReturning(null);

/** Desktop: the shell keeps a sign-in that came back through pixeldoll://oauth until Studio takes it, at startup (the
 *  link launched the app) or when the shell announces it. */
async function followDesktopSignIn() {
	// Loaded only on Desktop, so the startup bundle and this module's other readers stay free of the shell bridge.
	const { DESKTOP_SIGN_IN_EVENT, invoke, listenDesktop } = await import('../../desktop/native.ts');
	const take = () =>
		invoke<string | null>('desktop_take_oauth_callback')
			.then(async (query) => {
				if (query) await (await import('./client.ts')).finishDesktopSignIn(query);
			})
			.catch((error: unknown) => console.error('Cloud Sync sign-in could not finish', error));
	listenDesktop(DESKTOP_SIGN_IN_EVENT, () => void take()).catch((error: unknown) =>
		console.error('Cloud Sync could not follow Desktop sign-ins', error)
	);
	void take();
}

/** Load Cloud Sync after first paint and follow a connection made in another tab. */
export function startCloudSync() {
	if (isDesktop())
		followDesktopSignIn().catch((error: unknown) =>
			console.error('Cloud Sync could not follow Desktop sign-ins', error)
		);
	void followInterruptedSignIn();
	if (connectedHint() || returnedFromSignIn) {
		loadCloudSync();
		return;
	}
	const connectedElsewhere = (event: StorageEvent) => {
		if (event.key !== CONNECTED_HINT || event.newValue !== '1') return;
		removeEventListener('storage', connectedElsewhere);
		loadCloudSync();
	};
	addEventListener('storage', connectedElsewhere);
}

function loadCloudSync() {
	requestAnimationFrame(() =>
		setTimeout(() =>
			import('./client.ts')
				.then((client) => client.start())
				.catch((error) => console.error('Cloud Sync could not start', error))
		)
	);
}

/** Delete local work also removes this device's sign-in and sync state: the next connect starts like a new device. */
export function deleteSyncData(): Promise<void> {
	try {
		localStorage.removeItem(CONNECTED_HINT);
	} catch {
		// Storage blocked: the hint was never set.
	}
	return new Promise((resolve, reject) => {
		const request = indexedDB.deleteDatabase(SYNC_DATABASE);
		request.onsuccess = () => resolve();
		request.onerror = () => reject(request.error);
		// An open connection closes itself on versionchange (store.ts), so a block only delays the deletion.
		request.onblocked = () => resolve();
	});
}

/** A returned sign-in that never started in this browser, or one a reload interrupted, which may have connected. */
export type SignInUnfinished = 'elsewhere' | 'interrupted';

/** Set by the Studio: whether a character may be written now (it is not open with edits still waiting to be saved), what
 *  to refresh after sync wrote characters, and whether Cloud Sync needs the user (a quiet cue on the Settings opener). */
export const studioHooks = {
	mayWrite: (_id: string) => true,
	applied: (_ids: string[]) => {},
	restoredLocalDeletions: (_names: string[]) => {},
	attention: (_needed: boolean) => {},
	connected: (_value: boolean) => {},
	signInUnfinished: (_reason: SignInUnfinished) => {},
	dropboxSignInFailed: () => {},
	/** A sign-in Desktop started came back to this browser: offer the pixeldoll:// address that returns it to the app. */
	returnToDesktop: (_link: string) => {}
};
