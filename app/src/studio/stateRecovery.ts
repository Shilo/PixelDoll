import { stateBatchScope } from '../lib/pixellab/activity.ts';
import type { Message } from '../lib/message.ts';
import { live, managedStateSubmitChildId, type JobRec } from '../lib/pixellab/queue.ts';
import type { StoredProject } from '../lib/store/project.ts';
import type { StateAttempt } from './stateGeneration.ts';

type RecoveryAttempt = {
	token: StateAttempt['token'];
	scope?: StateAttempt['scope'];
	batchHashes?: StateAttempt['batchHashes'];
	plan: Pick<StateAttempt['plan'], 'endpoint'> & {
		batches: readonly unknown[];
		parentId?: string;
	};
};

/** A batch's Activity scope: the AI app's paid activity for an attempt it bought, or the attempt's own. */
export const attemptBatchScope = (
	attempt: Pick<RecoveryAttempt, 'token' | 'scope'>,
	index: number
) => attempt.scope ?? stateBatchScope(attempt.token, index);

/** The records that may be a batch. An AI app's attempt in several requests shares its paid scope across batches (and a
 *  continuation sends under its own), so its batches are known by the request hashes saved when it started. */
export function attemptBatchRecords(
	attempt: Pick<RecoveryAttempt, 'token' | 'scope' | 'batchHashes'>,
	index: number,
	ledger: readonly JobRec[]
) {
	const hash = attempt.batchHashes?.[index];
	if (hash) return ledger.filter((entry) => entry.requestHash === hash);
	const scope = attemptBatchScope(attempt, index);
	return ledger.filter((entry) => entry.activityScope === scope);
}

/** Whether any of the attempt's batches is still queued or running. */
export const attemptLive = (attempt: RecoveryAttempt, ledger: readonly JobRec[]) =>
	attempt.plan.batches.some((_, index) => attemptBatchRecords(attempt, index, ledger).some(live));

function stateRecoveryBatches(attempt: RecoveryAttempt, ledger: readonly JobRec[]) {
	const { endpoint, batches } = attempt.plan;
	const managed = endpoint === '/create-character-state';
	if (!batches.length || (managed && (!attempt.plan.parentId || batches.length !== 1))) return null;
	const records: { index: number; record: JobRec }[] = [];
	const missing: number[] = [];
	// Batches that ended without results: their facings are missing from review and never resent.
	const ended: number[] = [];
	for (const [index] of batches.entries()) {
		const matches = attemptBatchRecords(attempt, index, ledger);
		if (!matches.length && !managed) {
			missing.push(index);
			continue;
		}
		if (matches.length !== 1) return null;
		const [record] = matches;
		if (record.tag !== 'studio-state' || record.method !== 'POST' || record.endpoint !== endpoint)
			return null;
		if (managed) {
			const child = managedStateSubmitChildId(record);
			const pollChild = record.jobs[0]?.characterId;
			const parent = (record.params as { character_id?: unknown } | null)?.character_id;
			if (!child || parent !== attempt.plan.parentId || (pollChild && pollChild !== child))
				return null;
		}
		if (
			record.state !== 'done' &&
			!(managed && record.state === 'lost' && record.jobs[0]?.status === 'lost')
		) {
			if (managed || live(record)) return null;
			ended.push(index);
		}
		records.push({ index, record });
	}
	return { records, missing, ended };
}

/** Every batch's settled record, in planned order, once at least one batch finished with results. */
export function stateRecoveryRecords(attempt: RecoveryAttempt, ledger: readonly JobRec[]) {
	const batches = stateRecoveryBatches(attempt, ledger);
	return batches && !batches.missing.length && batches.ended.length < batches.records.length
		? batches.records.map(({ record }) => record)
		: null;
}

type ContinuableAttempt = RecoveryAttempt & { continuation?: { unqueued: readonly number[] } };

/** Batches with no record that this attempt verifiably never sent: the only ones a continuation may buy. A batch that
 *  stopped or failed is never among them, so it is never resent. */
export function stateContinuationBatches(attempt: ContinuableAttempt, ledger: readonly JobRec[]) {
	const unqueued = attempt.continuation?.unqueued;
	if (attempt.plan.batches.length < 2 || !Array.isArray(unqueued)) return null;
	const batches = stateRecoveryBatches(attempt, ledger);
	return batches?.missing.length && batches.missing.every((index) => unqueued.includes(index))
		? { records: batches.records, missing: batches.missing }
		: null;
}

/** Consume the unsent marker only in the transaction that inserts the batch's durable request. `scope` is the Activity
 *  scope the batch is sent under. */
export function claimStateBatch(
	project: StoredProject,
	attempt: StateAttempt,
	index: number,
	ledger: readonly JobRec[],
	candidate: JobRec,
	continuing: boolean,
	changed: () => Error,
	scope = attemptBatchScope(attempt, index)
): StoredProject {
	const pending = project.stateGenerations?.[attempt.token];
	const continuation = pending?.continuation;
	const hash = pending?.batchHashes?.[index];
	// A receipt in another scope cannot represent this batch in recovery, even if its request is identical. Batches known
	// by their request hash share a paid scope, so only the hash must be new.
	if (
		!pending ||
		pending.sourceVersion !== attempt.sourceVersion ||
		pending.plan.endpoint !== candidate.endpoint ||
		candidate.activityScope !== scope ||
		(pending.batchHashes && hash !== candidate.requestHash) ||
		!continuation?.unqueued.includes(index) ||
		(project.character?.id || undefined) !== continuation.parentId ||
		ledger.some(
			(job) =>
				(!pending.batchHashes && job.activityScope === scope) ||
				job.requestHash === candidate.requestHash
		) ||
		(continuing && !stateContinuationBatches(pending, ledger)?.missing.includes(index))
	)
		throw changed();
	continuation.unqueued = continuation.unqueued.filter((batch) => batch !== index);
	return project;
}

/** What can be reviewed for free once nothing runs: every settled record, in planned order, with at least one finished
 *  batch, and `unmade` batches that were verifiably never sent (a stopped sibling ended the run before them). */
export function stateReviewBatches(attempt: ContinuableAttempt, ledger: readonly JobRec[]) {
	const batches = stateRecoveryBatches(attempt, ledger);
	if (!batches || batches.ended.length >= batches.records.length) return null;
	if (!batches.missing.length) return { records: batches.records, unmade: [] as number[] };
	const continuable = stateContinuationBatches(attempt, ledger);
	return continuable ? { records: continuable.records, unmade: continuable.missing } : null;
}

/** A character's unsaved State attempts, keyed by token so several can run at once. */
export const stateAttempts = (
	record: { stateGenerations?: Record<string, StateAttempt> } | null | undefined
) => Object.values(record?.stateGenerations ?? {});

/** `attention`: nothing is running and the results are incomplete, so it needs a continuation or a discard. */
export type StateAttemptStatus = 'generating' | 'ready' | 'attention';

export function stateAttemptStatus(
	attempt: ContinuableAttempt & { source?: unknown },
	ledger: readonly JobRec[]
): StateAttemptStatus {
	if (attemptLive(attempt, ledger)) return 'generating';
	return attempt.source && stateReviewBatches(attempt, ledger) ? 'ready' : 'attention';
}

export interface StateProgress {
	status: StateAttemptStatus;
	/** Batches with a finished job, of `total`. */
	done: number;
	total: number;
	/** Why this tab's run failed, shown only while the jobs cannot be reviewed. */
	error?: Message | string;
}

/** The saved jobs decide; this tab's run only adds what they cannot show: sending between batches, or why it failed. */
export function stateProgressOf(
	attempt: ContinuableAttempt & { source?: unknown },
	ledger: readonly JobRec[],
	run?: { error?: Message | string }
): StateProgress {
	const saved = stateAttemptStatus(attempt, ledger);
	// This tab's run between batches has unsent batches by design: it is still generating, not ready with views unmade.
	const between = saved === 'attention' || !!stateReviewBatches(attempt, ledger)?.unmade.length;
	const status = run && !run.error && saved !== 'generating' && between ? 'generating' : saved;
	const done = attempt.plan.batches.filter((_, index) =>
		attemptBatchRecords(attempt, index, ledger).some((record) => record.state === 'done')
	).length;
	return {
		status,
		done,
		total: attempt.plan.batches.length,
		...(status === 'attention' && run?.error && { error: run.error })
	};
}

/** Which batch receipts a review was read from; it differs once another tab buys or finishes a batch of the attempt. */
export function stateReviewReceipts(
	attempt: ContinuableAttempt,
	ledger: readonly JobRec[]
): string {
	const ready = stateReviewBatches(attempt, ledger);
	return JSON.stringify(
		ready && {
			records: ready.records.map(({ index, record }) => [index, record.id, record.state]),
			unmade: ready.unmade
		}
	);
}
