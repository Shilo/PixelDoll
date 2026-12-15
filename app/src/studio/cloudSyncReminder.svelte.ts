import { returnedFromSignIn } from '../lib/sync/connection.ts';
import { syncConfigured } from '../lib/sync/config.ts';
import { workspaceCopy } from '../lib/store/workspace-mode.ts';
import { cloudSyncUsed } from './cloudSyncAttention.svelte.ts';
import { reminderPreference } from './reminderPreference.svelte.ts';

const preference = reminderPreference('pixeldoll.cloudSyncReminder', 24 * 60 * 60 * 1000);
let setupOpened = $state(false);

export const cloudSyncReminderOff = preference.off;
export const snoozeCloudSyncReminder = preference.snooze;
export const stopCloudSyncReminders = preference.stop;
export function enableCloudSyncReminders() {
	setupOpened = false;
	preference.enable();
}
export function acknowledgeCloudSyncSetup() {
	setupOpened = true;
}

function canSetUpCloudSync() {
	return (
		!workspaceCopy &&
		!returnedFromSignIn &&
		import.meta.env.MODE !== 'agent' &&
		import.meta.env.MODE !== 'test' &&
		syncConfigured() &&
		!cloudSyncUsed()
	);
}

export const canRemindAboutCloudSync = () =>
	canSetUpCloudSync() && preference.allowed() && !setupOpened;
