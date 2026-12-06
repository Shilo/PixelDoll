import type { JobRec } from '../../../lib/pixellab/queue.ts';
import type { StoredProject } from '../../../lib/store/project.ts';
import { stateAttemptStatus, stateAttempts } from '../../stateRecovery.ts';
import type { Outcome } from './ledger.ts';

/** The unsaved State attempt an AI app's paid start bought: it carries that start's activityId as its scope. */
export const paidStateAttempt = (
	record: Pick<StoredProject, 'stateGenerations'> | null | undefined,
	activityId: string
) => stateAttempts(record).find((attempt) => attempt.scope === activityId);

/** A paid State's outcome from Studio's saved attempt and its job. Undefined when neither decides it: the shared rules
 *  then read the jobs (lost, running, stopped) and a State whose review ended without saving reads as discarded. A
 *  failed attempt that is gone was discarded too (`previous` is the receipt's stored outcome). */
export function stateOutcome(
	record: Pick<StoredProject, 'stateGenerations' | 'manifest'> | null | undefined,
	activityId: string,
	stateId: string | undefined,
	jobs: readonly JobRec[],
	running: boolean,
	previous?: Outcome
): Outcome | undefined {
	const attempt = paidStateAttempt(record, activityId);
	if (attempt) {
		const status = stateAttemptStatus(attempt, jobs);
		// Ready views are still being read until the start settles; an attempt with no usable views needs a discard.
		if (status === 'generating' || running) return 'running';
		return status === 'ready' ? 'review' : 'failed';
	}
	if (
		stateId &&
		record?.manifest?.rig.animations.some((clip) => clip.id === stateId && clip.kind === 'state')
	)
		return 'saved';
	if (previous === 'failed' && record && !running) return 'discarded';
	return undefined;
}
