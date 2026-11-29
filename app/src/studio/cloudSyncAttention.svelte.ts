// Whether Cloud Sync needs the user (sign in again, a conflict, a full or missing cloud folder, a failure). The sync
// client sets it through studioHooks once it has loaded, so the Settings opener can show a quiet cue without importing it.
import { CLOUD_SYNC_USED, CONNECTED_HINT, studioHooks } from '../lib/sync/connection.ts';

let needed = $state(false);
export const cloudSyncNeedsAttention = () => needed;
studioHooks.attention = (value) => (needed = value);

function readUsed() {
	try {
		return (
			localStorage.getItem(CLOUD_SYNC_USED) === '1' || localStorage.getItem(CONNECTED_HINT) === '1'
		);
	} catch {
		return false; // Optional tip state, read again when a connection starts.
	}
}
let used = $state(readUsed());
export const cloudSyncUsed = () => used;
studioHooks.connected = () => (used = true);
if (typeof addEventListener === 'function')
	addEventListener('storage', (event) => {
		if (event.key === CLOUD_SYNC_USED) used = readUsed();
	});
