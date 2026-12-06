import { returnedFromSignIn } from '../lib/sync/connection.ts';
import { SYNC_CONFIG } from '../lib/sync/config.ts';
import { workspaceCopy } from '../lib/store/workspace-mode.ts';
import { cloudSyncUsed } from './cloudSyncAttention.svelte.ts';

const KEY = 'pixeldoll.cloudSyncReminder';
const DAY = 24 * 60 * 60 * 1000;
// A snooze can expire before the next launch, never suddenly during an open editing session.
const launchedAt = Date.now();

function readPreference() {
	try {
		return localStorage.getItem(KEY);
	} catch {
		return null; // Optional storage. The in-memory preference still works for this visit.
	}
}

let preference = $state(readPreference());

function savePreference(value: string | null) {
	preference = value;
	try {
		if (value === null) localStorage.removeItem(KEY);
		else localStorage.setItem(KEY, value);
	} catch {
		// Keep the decision in memory when preference storage is unavailable.
	}
}

if (typeof addEventListener === 'function')
	addEventListener('storage', (event) => {
		if (event.key === KEY || event.key === null) preference = readPreference();
	});

export const cloudSyncReminderOff = () => preference === 'off';
export const snoozeCloudSyncReminder = () => savePreference(String(Date.now() + DAY));
export const stopCloudSyncReminders = () => savePreference('off');
export const enableCloudSyncReminders = () => savePreference(null);

export function canRemindAboutCloudSync() {
	const { dropboxAppKey, googleClientId, githubClientId, tokenEndpoint } = SYNC_CONFIG;
	return (
		!workspaceCopy &&
		!returnedFromSignIn &&
		import.meta.env.MODE !== 'agent' &&
		import.meta.env.MODE !== 'test' &&
		!!navigator.locks &&
		!!(dropboxAppKey || (tokenEndpoint && (googleClientId || githubClientId))) &&
		!cloudSyncUsed() &&
		!cloudSyncReminderOff() &&
		!(Number(preference) > launchedAt)
	);
}
