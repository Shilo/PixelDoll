// Whether Cloud Sync needs the user (sign in again, a conflict, a full or missing cloud folder, a failure). The sync
// client sets it through studioHooks once it has loaded, so the Settings opener can show a quiet cue without importing it.
import {
	CLOUD_SYNC_USED,
	CONNECTED_HINT,
	studioHooks,
	type SignInUnfinished
} from '../lib/sync/connection.ts';

let needed = $state(false);
export const cloudSyncNeedsAttention = () => needed;
studioHooks.attention = (value) => (needed = value);

let signInRecovery = $state<SignInUnfinished>();
export const cloudSignInRecovery = () => signInRecovery;
export const showCloudSignInRecovery = (reason: SignInUnfinished) => (signInRecovery = reason);
export const clearCloudSignInRecovery = () => (signInRecovery = undefined);

let restored = $state.raw<string[]>([]);
export const cloudRestoredLocalDeletions = () => restored;
studioHooks.restoredLocalDeletions = (names) => (restored = names);

function read(key: string) {
	try {
		return localStorage.getItem(key) === '1';
	} catch {
		return false; // Optional hint, read again when a connection starts or ends.
	}
}
let linked = $state(read(CONNECTED_HINT));
let used = $state(read(CLOUD_SYNC_USED) || linked);
export const cloudSyncUsed = () => used;
/** Whether this device is connected to Cloud Sync now, so setup offers can step aside. */
export const cloudSyncConnected = () => linked;
studioHooks.connected = (value) => {
	linked = value;
	if (value) used = true;
};
if (typeof addEventListener === 'function')
	addEventListener('storage', (event) => {
		if (event.key !== CLOUD_SYNC_USED && event.key !== CONNECTED_HINT && event.key !== null) return;
		linked = read(CONNECTED_HINT);
		used = read(CLOUD_SYNC_USED) || linked;
	});
