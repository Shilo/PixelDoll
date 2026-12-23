import { t } from 'whisper-i18n/svelte';
import { playAudioCue, studioInUse } from './audio.svelte.ts';
import type { AudioCue } from './audioCues.ts';

/** How a paid job ended: its work was saved, waits for the user's review, or stopped and needs a decision. */
export type WorkResult = 'finished' | 'review' | 'attention';

const cues: Record<WorkResult, AudioCue> = {
	finished: 'success',
	review: 'item',
	attention: 'failure'
};
const urgency: readonly WorkResult[] = ['finished', 'review', 'attention'];
/** Jobs of one batch end close together: in the background they make one sound, unless a later one is more urgent. */
const BATCH_MS = 10_000;
let lastAway: { result: WorkResult; at: number } | undefined;
let unseen = $state<WorkResult>();

/** Tells how a job ended. Jobs take minutes, so people leave: until they come back, the tab title names the most urgent
 *  result. `audible`: also play its sound, in the background too. */
export function workEnded(result: WorkResult, audible: boolean) {
	const outranks = (other?: WorkResult) =>
		!other || urgency.indexOf(result) > urgency.indexOf(other);
	const away = !studioInUse();
	if (away && outranks(unseen)) unseen = result;
	if (!audible) return;
	const now = Date.now();
	if (away && lastAway && now - lastAway.at < BATCH_MS && !outranks(lastAway.result)) return;
	lastAway = away ? { result, at: now } : undefined;
	playAudioCue(cues[result], true);
}

/** What to put before the tab title while the user has not seen how their work ended. */
export function unseenWork() {
	if (unseen === 'attention') return t('generation.status.needsAttention');
	if (unseen === 'review') return t('activity.readyToReview');
	return unseen && t('studio.workFinished');
}

/** Clears the title's result when the user comes back; when they leave again, the next result makes its own sound. */
export function watchUnseenWork() {
	const seen = () => {
		if (studioInUse()) unseen = lastAway = undefined;
	};
	document.addEventListener('visibilitychange', seen);
	addEventListener('focus', seen);
	return () => {
		document.removeEventListener('visibilitychange', seen);
		removeEventListener('focus', seen);
	};
}
