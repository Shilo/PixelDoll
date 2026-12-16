import { returnedFromSignIn } from '../lib/sync/connection.ts';
import { syncConfigured } from '../lib/sync/config.ts';
import { workspaceCopy } from '../lib/store/workspace-mode.ts';
import { cloudSyncUsed } from './cloudSyncAttention.svelte.ts';
import { reminderPreference } from './reminderPreference.svelte.ts';
import { lastLibraryBackup } from './lastBackup.svelte.ts';
import { browserForgetsLibrary, libraryAtRisk } from './storageRisk.svelte.ts';

const preference = reminderPreference('pixeldoll.cloudSyncReminder', 24 * 60 * 60 * 1000);
let setupOpened = $state(false);
let closedThisVisit = $state(false);
// When PixelLab work last finished this visit, and whether results then still waited to be kept. Results waiting for
// review are in no backup and no Cloud Sync, so they matter even with Cloud Sync connected.
let resultAt = $state(0);
let unkept = $state(false);
let looksAt = $state(0);
/** What the stored work holds: whether results still wait to be kept, and when the newest Try on look finished (Cloud
 *  Sync never carries those looks). */
export type StoredResults = { unkept: boolean; looksAt: number };

export const cloudSyncReminderOff = preference.off;
export const stopCloudSyncReminders = preference.stop;
export function enableCloudSyncReminders() {
	setupOpened = false;
	preference.enable();
}
export function acknowledgeCloudSyncSetup() {
	setupOpened = true;
}

const lastBackup = () => lastLibraryBackup() ?? 0;
const followUp = () =>
	browserForgetsLibrary() &&
	resultAt > 0 &&
	// A backup covers results only if it read the library after they finished.
	(unkept || (libraryAtRisk() && resultAt >= lastBackup()) || looksSinceBackup());
const looksSinceBackup = () => looksAt > 0 && looksAt >= lastBackup();
/** The reminder warns that a restart may erase work, instead of suggesting Cloud Sync. */
export const storageWarning = () => libraryAtRisk() || followUp();
/** Which warning: results still to keep, results since the last backup, Try on looks that Cloud Sync leaves out, or the
 *  library in general. */
export const storageWarningCopy = (): 'keep' | 'newWork' | 'looks' | 'library' =>
	!followUp() ? 'library' : unkept ? 'keep' : libraryAtRisk() ? 'newWork' : 'looks';

/** Close the reminder: until a later launch, or only until new work finishes where a restart may erase it. */
export function snoozeCloudSyncReminder() {
	if (storageWarning()) closedThisVisit = true;
	else preference.snooze();
}

// Studio reads the stored work (local-work.ts unkeptResults): this module loads early at startup, so it imports neither
// the database nor the queue.
/** PixelLab work finished on this visit and the queue is idle. Where a restart may erase it, the warning comes back, even
 *  if it was closed. */
export function noteFinishedWork(stored: StoredResults) {
	if (!browserForgetsLibrary()) return;
	({ unkept, looksAt } = stored);
	resultAt = Date.now();
	closedThisVisit = false;
}
/** Results were kept or discarded after the work finished: the warning follows. */
export function noteStoredResults(stored: StoredResults) {
	if (!resultAt) return;
	// Kept results join the library only now, so a backup made before this left them out.
	if (unkept && !stored.unkept) resultAt = Date.now();
	({ unkept, looksAt } = stored);
}
/** At startup: results left waiting from an earlier visit, or Try on looks newer than the last backup, are at risk now
 *  too. */
export function noteStoredAtStartup(stored: StoredResults) {
	if (!browserForgetsLibrary()) return;
	({ unkept, looksAt } = stored);
	if (unkept || looksSinceBackup()) resultAt = Date.now();
}
/** Whether finished work is being followed, so Studio rereads stored work after saves only then. */
export const followingFinishedWork = () => resultAt > 0;

const reminderMode = () =>
	!workspaceCopy && import.meta.env.MODE !== 'agent' && import.meta.env.MODE !== 'test';

/** Where a restart may erase work, the warning shows on every visit, whatever was chosen before, until Cloud Sync keeps a
 *  copy and no result waits to be kept; closing it lasts until more work finishes. */
export const canRemindAboutCloudSync = () =>
	reminderMode() &&
	(storageWarning()
		? !closedThisVisit
		: !returnedFromSignIn &&
			syncConfigured() &&
			!cloudSyncUsed() &&
			preference.allowed() &&
			!setupOpened);
