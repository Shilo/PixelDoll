import { LocalizedError } from '../lib/message.ts';
import { isClaudeAppBrowser, isDesktop } from '../lib/renderer.ts';
import { askPersist } from '../lib/store/db.ts';
import { workspaceCopy } from '../lib/store/workspace-mode.ts';
import { syncConfigured } from '../lib/sync/config.ts';
import { cloudSyncConnected, cloudSyncNeedsAttention } from './cloudSyncAttention.svelte.ts';

// Some browsers built into other apps keep site data in memory and drop it when their app restarts (renderer.ts
// isClaudeAppBrowser). There PixelDoll warns until a healthy Cloud Sync connection keeps a copy: the reminder shows on every
// visit, and the first new PixelLab request of each visit waits for the person to read the warning. Ordinary browsers that
// refuse persistent storage only risk eviction under storage pressure, so they keep the gentle Cloud Sync reminder.
// Until the browser answers, a Claude browser counts as forgetful, so an early click is not let through.
const claudeBrowser =
	typeof navigator !== 'undefined' && !isDesktop() && isClaudeAppBrowser(navigator.userAgent);
let forgetful = $state(claudeBrowser);
const answered = claudeBrowser
	? askPersist().then((kept) => {
			if (kept === true) forgetful = false;
		})
	: Promise.resolve();

/** This browser may erase PixelDoll's data when its app restarts. */
export const browserForgetsLibrary = () => forgetful && !workspaceCopy;
/** A restart of the browser's app will erase the library, and no healthy Cloud Sync connection keeps a copy. */
export const libraryAtRisk = () =>
	browserForgetsLibrary() &&
	!(syncConfigured() && cloudSyncConnected() && !cloudSyncNeedsAttention());

// One answer per page load: the visit is exactly what a restart erases, so a stored "don't ask again" would vanish with it.
let acknowledged = false;
let pending:
	{ promise: Promise<void>; resolve: () => void; reject: (error: Error) => void } | undefined;
let waiting = $state(false);
/** A new PixelLab request is waiting for the person to read the warning. */
export const requestWaitingForRiskAnswer = () => waiting;

/** Holds a new PixelLab request until the person answers the warning. Studio registers it with queue.ts setPostAdmission:
 *  importing the queue here, a module loaded early at startup, broke startup in end-to-end tests. */
export function admitPost(): Promise<void> | undefined {
	if (!forgetful || acknowledged) return;
	return answered.then(() => (acknowledged || !libraryAtRisk() ? undefined : ask()));
}

function ask(): Promise<void> {
	if (!pending) {
		let resolve!: () => void;
		let reject!: (error: Error) => void;
		const promise = new Promise<void>((yes, no) => ((resolve = yes), (reject = no)));
		pending = { promise, resolve, reject };
		waiting = true;
	}
	return pending.promise;
}

/** Runs a creation screen's paid action once the warning is answered, before the screen closes or records an attempt. A
 *  refusal needs no message: the form is still there as it was. */
export function afterRiskAnswer(run: () => void): void {
	const answer = admitPost();
	if (answer)
		void answer.then(
			() => run(),
			() => {}
		);
	else run();
}

/** Every request waiting on the warning goes ahead together, or is refused together. */
export function answerRisk(proceed: boolean) {
	const answer = pending;
	pending = undefined;
	waiting = false;
	if (!answer) return;
	if (proceed) {
		acknowledged = true;
		answer.resolve();
	} else
		answer.reject(
			new LocalizedError(
				'Not sent. Set up Cloud Sync or back up your library first.',
				'storageRisk.canceled'
			)
		);
}
