import { returnedFromSignIn } from '../lib/sync/connection.ts';
import { syncConfigured } from '../lib/sync/config.ts';
import { workspaceCopy } from '../lib/store/workspace-mode.ts';
import { cloudSyncUsed } from './cloudSyncAttention.svelte.ts';
import { reminderPreference } from './reminderPreference.svelte.ts';
import { lastLibraryBackup } from './lastBackup.svelte.ts';
import { libraryAtRisk } from './storageRisk.svelte.ts';

const preference = reminderPreference('pixeldoll.cloudSyncReminder', 24 * 60 * 60 * 1000);
let setupOpened = $state(false);
let closedThisVisit = $state(false);
// When the newest result the warning came back for was saved; a later backup covers it.
let newWorkAt = $state(0);
// A PixelLab job finished since the warning was closed, so the next saved change may hold paid results.
let resultSinceClose = false;

export const cloudSyncReminderOff = preference.off;
export const stopCloudSyncReminders = preference.stop;
/** Close the reminder: until a later launch, or only for this visit where a restart erases the library anyway. */
export function snoozeCloudSyncReminder() {
	if (libraryAtRisk()) {
		closedThisVisit = true;
		newWorkAt = 0;
		resultSinceClose = false;
	} else preference.snooze();
}
export function enableCloudSyncReminders() {
	setupOpened = false;
	preference.enable();
}
export function acknowledgeCloudSyncSetup() {
	setupOpened = true;
}

/** A PixelLab job finished (Studio watches the queue). */
export function notePixelLabResult() {
	resultSinceClose = true;
}
/** Where a restart may erase the library, a closed warning comes back once a PixelLab result has been saved after this
 *  device's last backup. Edits without a new result (dressing up, recoloring) do not bring it back. */
export function remindAfterSave(newestSave: number) {
	if (!closedThisVisit || !resultSinceClose || !libraryAtRisk()) return;
	if (newestSave <= (lastLibraryBackup() ?? 0)) return;
	resultSinceClose = false;
	newWorkAt = newestSave;
	closedThisVisit = false;
}
/** The warning is back for results saved after the last backup. */
export const newWorkNotBackedUp = () => libraryAtRisk() && newWorkAt > (lastLibraryBackup() ?? 0);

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
