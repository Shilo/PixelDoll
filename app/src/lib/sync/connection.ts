// The only Cloud Sync code in the startup bundle: decide whether to load the rest (client.ts) at all, and clear Cloud
// Sync's own data with Delete local work.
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

/** A provider just sent the browser back from its sign-in page. Read at startup, before the sign-in clears the URL. */
export const returnedFromSignIn = signInCallback();

/** Load Cloud Sync after first paint and follow a connection made in another tab. */
export function startCloudSync() {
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

/** Set by the Studio: whether a character may be written now (it is not open with edits still waiting to be saved), what
 *  to refresh after sync wrote characters, and whether Cloud Sync needs the user (a quiet cue on the Settings opener). */
export const studioHooks = {
	mayWrite: (_id: string) => true,
	applied: (_ids: string[]) => {},
	restoredLocalDeletions: (_names: string[]) => {},
	attention: (_needed: boolean) => {},
	connected: () => {},
	signInContextMissing: () => {},
	dropboxSignInFailed: () => {}
};
