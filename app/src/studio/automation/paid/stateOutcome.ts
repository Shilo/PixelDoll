import type { JobRec } from '../../../lib/pixellab/queue.ts';
import type { DirectionName } from '../../../lib/rig/rig.ts';
import type { StoredProject } from '../../../lib/store/project.ts';
import { facingFitted } from '../../stateJointFit.ts';
import {
	stateAttemptStatus,
	stateAttempts,
	stateContinuationBatches,
	stateReviewBatches
} from '../../stateRecovery.ts';
import type { Outcome } from './ledger.ts';

/** The unsaved State attempt an AI app's paid start bought: it carries that start's activityId as its scope. */
export const paidStateAttempt = (
	record: Pick<StoredProject, 'stateGenerations'> | null | undefined,
	activityId: string
) => stateAttempts(record).find((attempt) => attempt.scope === activityId);

/** The attempt a paid State receipt follows: the one its start bought, or for continue_state the State it continues. */
const receiptAttempt = (
	record: Pick<StoredProject, 'stateGenerations'> | null | undefined,
	activityId: string,
	stateId: string | undefined,
	continued: boolean
) =>
	paidStateAttempt(record, activityId) ??
	(continued
		? stateAttempts(record).find((attempt) => attempt.id === stateId && attempt.scope)
		: undefined);

/** What a State that stopped with views missing kept, and what continue_state can still buy. Undefined unless it stopped
 *  that way. `ledger` is every job: a continuation's batches are billed to its own activity. */
export function stoppedStateViews(
	record: Pick<StoredProject, 'stateGenerations'> | null | undefined,
	activityId: string,
	stateId: string | undefined,
	ledger: readonly JobRec[],
	continued = false
) {
	const attempt = receiptAttempt(record, activityId, stateId, continued);
	const batches = attempt && stateContinuationBatches(attempt, ledger);
	if (!attempt || !batches || stateAttemptStatus(attempt, ledger) === 'generating')
		return undefined;
	const facings = (indexes: number[]) =>
		indexes.flatMap((index) => [...attempt.plan.batches[index].facingIds]);
	return {
		keptViews: facings(
			batches.records.filter(({ record }) => record.state === 'done').map(({ index }) => index)
		),
		remainingViews: facings(batches.missing),
		continuable: true
	};
}

/** A paid State's outcome from Studio's saved attempt and its jobs (`ledger`: every job, since a continuation's batches
 *  are billed to its own activity). Undefined when neither decides it: the shared rules then read the jobs (lost,
 *  running, stopped) and a State whose review ended without saving reads as discarded. A failed attempt that is gone was
 *  discarded too (`previous` is the receipt's stored outcome). `continued`: the receipt is a continue_state start. */
export function stateOutcome(
	record: Pick<StoredProject, 'stateGenerations' | 'manifest'> | null | undefined,
	activityId: string,
	stateId: string | undefined,
	ledger: readonly JobRec[],
	running: boolean,
	previous?: Outcome,
	continued = false
): Outcome | undefined {
	const attempt = receiptAttempt(record, activityId, stateId, continued);
	if (attempt) {
		const status = stateAttemptStatus(attempt, ledger);
		// Ready views are still being read until the start settles; an attempt with no usable views needs a discard.
		if (status === 'generating' || running) return 'running';
		// Batches never sent because the run stopped can still be bought with continue_state.
		if (status === 'ready')
			return stateReviewBatches(attempt, ledger)?.unmade.length ? 'stopped' : 'review';
		return stateContinuationBatches(attempt, ledger) ? 'stopped' : 'failed';
	}
	if (
		stateId &&
		record?.manifest?.rig.animations.some((clip) => clip.id === stateId && clip.kind === 'state')
	)
		return 'saved';
	if (previous === 'failed' && record && !running) return 'discarded';
	return undefined;
}

/** A paid joint fit's outcome from the saved State: saved once a priced facing has joints measured on its current art.
 *  Settled checks without a saved fit failed when none gave usable joints, and stopped when a finished one was never
 *  saved. Undefined while it runs or when a job was lost or canceled: the shared rules then decide. */
export function stateFitOutcome(
	record: Pick<StoredProject, 'manifest'> | null | undefined,
	stateId: string | undefined,
	directions: readonly DirectionName[],
	jobs: readonly JobRec[],
	running: boolean
): Outcome | undefined {
	const manifest = record?.manifest;
	const clip = manifest?.rig.animations.find((entry) => entry.id === stateId);
	const body = manifest?.items.find((item) => item.id === manifest.rig.baseItem);
	const cells = stateId ? body?.layers[0]?.cells?.[stateId] : undefined;
	if (
		clip &&
		directions.some((direction) => {
			const hash = cells?.[direction]?.[0];
			return !!hash && facingFitted(clip, direction, hash);
		})
	)
		return 'saved';
	if (running || !jobs.length) return undefined;
	if (!jobs.every((job) => job.state === 'done' || job.state === 'failed')) return undefined;
	// Studio records a finished check whose joints it could not use on the body; a finished check it never recorded was
	// not saved yet (a reload or a changed State), and a new fit reuses it at no charge.
	const unusable = (job: JobRec) =>
		job.state === 'failed' ||
		!!body?.provenance.some(
			(source) =>
				source.requestHash === `sha256:${job.requestHash}` &&
				source.produced.some((cell) => cell.startsWith(`${stateId}/`))
		);
	return jobs.every(unusable) ? 'failed' : 'stopped';
}
