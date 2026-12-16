import { returnedFromSignIn } from '../lib/sync/connection.ts';
import { syncConfigured } from '../lib/sync/config.ts';
import { workspaceCopy } from '../lib/store/workspace-mode.ts';
import { cloudSyncUsed } from './cloudSyncAttention.svelte.ts';
import { reminderPreference } from './reminderPreference.svelte.ts';
import { libraryAtRisk } from './storageRisk.svelte.ts';

const preference = reminderPreference('pixeldoll.cloudSyncReminder', 24 * 60 * 60 * 1000);
let setupOpened = $state(false);
let closedThisVisit = $state(false);

export const cloudSyncReminderOff = preference.off;
export const stopCloudSyncReminders = preference.stop;
/** Close the reminder: until a later launch, or only for this visit where a restart erases the library anyway. */
export function snoozeCloudSyncReminder() {
	if (libraryAtRisk()) closedThisVisit = true;
	else preference.snooze();
}
export function enableCloudSyncReminders() {
	setupOpened = false;
	preference.enable();
}
export function acknowledgeCloudSyncSetup() {
	setupOpened = true;
}

const reminderMode = () =>
	!workspaceCopy &&
	!returnedFromSignIn &&
	import.meta.env.MODE !== 'agent' &&
	import.meta.env.MODE !== 'test';

/** A library that a restart will erase is warned about on every visit, whatever was chosen before, until Cloud Sync keeps
 *  a copy; closing it lasts only for the visit. */
export const canRemindAboutCloudSync = () =>
	reminderMode() &&
	(libraryAtRisk()
		? !closedThisVisit
		: syncConfigured() && !cloudSyncUsed() && preference.allowed() && !setupOpened);
