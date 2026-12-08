import { expect, test, vi } from 'vitest';
import type { JobRec } from '../../src/lib/pixellab/queue.ts';
import * as db from '../../src/lib/store/db.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import type { StateAttempt } from '../../src/studio/stateGeneration.ts';
import {
	claimStateBatch,
	stateAttemptStatus,
	stateProgressOf,
	stateContinuationBatches,
	stateRecoveryRecords,
	stateReviewBatches
} from '../../src/studio/stateRecovery.ts';

vi.mock('../../src/lib/store/workspace-mode.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/store/workspace-mode.ts')>()),
	workspaceCopy: true
}));

const local = {
	token: 'attempt',
	continuation: { unqueued: [0] },
	plan: { endpoint: '/edit-animation-v2', batches: [0, 1] }
} as const;
const managed = {
	token: 'attempt',
	plan: { endpoint: '/create-character-state', parentId: 'parent', batches: [0] }
} as const;

function job(index: number, patch?: Partial<JobRec>): JobRec {
	return {
		id: `record-${index}`,
		label: 'State',
		tag: 'studio-state',
		activityScope: `state:attempt:${index}`,
		method: 'POST',
		endpoint: local.plan.endpoint,
		params: {},
		inputs: [],
		requestHash: `hash-${index}`,
		state: 'done',
		attempts: 1,
		nextAt: 0,
		createdAt: 0,
		jobs: [],
		gens: 10,
		usd: 0,
		...patch
	};
}

test('recovers a complete durable set in planned order', () => {
	const records = [job(0), job(1)];
	expect(stateRecoveryRecords(local, [...records].reverse())).toEqual(records);
	expect(stateRecoveryRecords(local, [...records, job(1)])).toBeNull();
	expect(stateRecoveryRecords(local, [job(0)])).toBeNull();
});

test('continuation requires both an unqueued batch and the absence of a durable record', () => {
	const kept = job(1);
	expect(stateContinuationBatches(local, [kept])).toEqual({
		records: [{ index: 1, record: kept }],
		missing: [0]
	});
	expect(stateContinuationBatches(local, [])).toBeNull();
	expect(stateContinuationBatches({ ...local, continuation: { unqueued: [0, 1] } }, [])).toEqual({
		records: [],
		missing: [0, 1]
	});
	expect(stateContinuationBatches(local, [kept, kept])).toBeNull();
	expect(stateContinuationBatches(local, [job(0), kept])).toBeNull();
	expect(stateContinuationBatches(managed, [])).toBeNull();
});

test('an AI app’s batches share its paid scope and are known by their request hashes', () => {
	const paid = { ...local, scope: 'paid:1', batchHashes: ['hash-0', 'hash-1'] };
	const first = job(0, { activityScope: 'paid:1' });
	const second = job(1, { activityScope: 'paid:1' });
	// Without the hashes, two records in one scope could not be told apart.
	expect(stateReviewBatches(paid, [second, first])).toEqual({
		records: [
			{ index: 0, record: first },
			{ index: 1, record: second }
		],
		unmade: []
	});
	expect(stateReviewBatches({ ...paid, batchHashes: undefined }, [second, first])).toBeNull();
	const stopped = { ...paid, continuation: { unqueued: [1] } };
	expect(stateContinuationBatches(stopped, [first])).toEqual({
		records: [{ index: 0, record: first }],
		missing: [1]
	});
	// A continuation bought under another activity sends the remaining batch in that activity's scope.
	const attempt = { ...stopped, sourceVersion: 'v' } as unknown as StateAttempt;
	const project = { stateGenerations: { attempt } } as unknown as StoredProject;
	const changed = () => new Error('State changed');
	const next = job(1, { activityScope: 'paid:2', state: 'queued' });
	expect(
		claimStateBatch(structuredClone(project), attempt, 1, [first], next, true, changed, 'paid:2')
			.stateGenerations!.attempt.continuation!.unqueued
	).toEqual([]);
	// Only the request planned for that batch may claim it.
	expect(() =>
		claimStateBatch(
			structuredClone(project),
			attempt,
			1,
			[first],
			{ ...next, requestHash: 'other' },
			true,
			changed,
			'paid:2'
		)
	).toThrow('State changed');
	expect(stateRecoveryRecords(paid, [{ ...next, state: 'done' }, first])).toEqual([
		first,
		{ ...next, state: 'done' }
	]);
});

test('an aborted batch claim leaves earlier views reviewable and only a committed claim consumes approval', async () => {
	const projectId = 'rig-state';
	const attempt = {
		...local,
		sourceVersion: 'source-version',
		continuation: { unqueued: [1] }
	} as unknown as StateAttempt;
	db.installWorkspaceCopy(
		new Map([[projectId, { stateGenerations: { [attempt.token]: attempt } }]]),
		new Map()
	);
	const kept = job(0);
	await db.put('jobs', kept.id, kept);
	const candidate = job(1, { state: 'queued' });
	const changed = () => new Error('State changed');
	const admit: db.JobProjectAdmission<JobRec> = {
		projectId,
		admit: (project, jobs, record) =>
			claimStateBatch(project!, attempt, 1, jobs, record, true, changed)
	};
	const saved = async () =>
		(await db.get<StoredProject>('projects', projectId))!.stateGenerations![attempt.token];
	await expect(
		db.claimJob(candidate, () => undefined, {
			projectId,
			admit: (project, jobs, record) => {
				admit.admit(project, jobs, record);
				throw new Error('Aborted before commit');
			}
		})
	).rejects.toThrow('Aborted before commit');
	expect(stateReviewBatches(await saved(), await db.all<JobRec>('jobs'))).toEqual({
		records: [{ index: 0, record: kept }],
		unmade: [1]
	});
	await db.claimJob(candidate, () => undefined, admit);
	expect((await saved()).continuation?.unqueued).toEqual([]);
	expect(await db.get('jobs', candidate.id)).toEqual(candidate);
	const lost = { ...candidate, state: 'lost' as const };
	await db.put('jobs', lost.id, lost);
	await expect(
		db.claimJob({ ...candidate, id: 'duplicate' }, () => undefined, admit)
	).rejects.toThrow('State changed');
	expect(stateReviewBatches(await saved(), await db.all<JobRec>('jobs'))).toEqual({
		records: [
			{ index: 0, record: kept },
			{ index: 1, record: lost }
		],
		unmade: []
	});
	await db.del('jobs', lost.id);
	await expect(
		db.claimJob({ ...candidate, id: 'replacement' }, () => undefined, admit)
	).rejects.toThrow('State changed');
});

test.each<Partial<JobRec>>([
	{ state: 'queued' },
	{ state: 'submitting' },
	{ state: 'running' },
	{ tag: 'studio-move' },
	{ endpoint: '/transfer-outfit-v2' }
])('never exposes a running or mismatched batch for review: %o', (patch) => {
	expect(stateRecoveryRecords(local, [job(0), job(1, patch)])).toBeNull();
	expect(stateContinuationBatches(local, [job(1, patch)])).toBeNull();
});

test.each<Partial<JobRec>>([{ state: 'lost' }, { state: 'canceled' }, { state: 'failed' }])(
	'a batch that ended without results leaves the finished ones reviewable, never resent: %o',
	(patch) => {
		// Its facings read as missing in review; nothing is offered to buy them again.
		const records = [job(0), job(1, patch)];
		expect(stateRecoveryRecords(local, records)).toEqual(records);
		expect(stateRecoveryRecords(local, [job(0, patch), job(1, patch)])).toBeNull();
		// Only a batch verifiably never sent can be bought separately; the stopped one is not among them.
		expect(stateContinuationBatches(local, [job(1, patch)])).toEqual({
			records: [{ index: 1, record: job(1, patch) }],
			missing: [0]
		});
	}
);

test('recovers an expired managed poll only with a matching durable receipt', () => {
	const record = job(0, {
		endpoint: managed.plan.endpoint,
		state: 'lost',
		params: { character_id: 'parent' },
		response: { character_id: 'child', background_job_id: 'remote-job' },
		jobs: [{ id: 'remote-job', status: 'lost', done: true, results: [] }]
	});
	expect(stateRecoveryRecords(managed, [record])).toEqual([record]);
	expect(stateRecoveryRecords(managed, [{ ...record, response: undefined }])).toBeNull();
	expect(
		stateRecoveryRecords(managed, [{ ...record, params: { character_id: 'different' } }])
	).toBeNull();
	expect(
		stateRecoveryRecords(managed, [
			{ ...record, jobs: [{ ...record.jobs[0], characterId: 'different' }] }
		])
	).toBeNull();
	expect(
		stateRecoveryRecords({ ...managed, plan: { ...managed.plan, batches: [0, 1] } }, [record])
	).toBeNull();
});

test('a State row reads generating, ready to review or needing attention from the job ledger', () => {
	const attempt = { ...local, source: { clip: 'default', frame: 0 } };
	expect(stateAttemptStatus(attempt, [job(0), job(1, { state: 'running' })])).toBe('generating');
	expect(stateAttemptStatus(attempt, [job(0), job(1)])).toBe('ready');
	expect(stateAttemptStatus(attempt, [job(0), job(1, { state: 'failed' })])).toBe('ready');
	expect(
		stateAttemptStatus(attempt, [job(0, { state: 'failed' }), job(1, { state: 'failed' })])
	).toBe('attention');
	expect(stateAttemptStatus(attempt, [job(0)])).toBe('attention');
	expect(stateAttemptStatus(local, [job(0), job(1)])).toBe('attention');
});

test('a failure in this tab never hides finished jobs, and a run between batches still reads as generating', () => {
	const attempt = { ...local, source: { clip: 'default', frame: 0 } };
	const error = 'Offline fixture: reading the result failed.';
	expect(stateProgressOf(attempt, [job(0), job(1)], { error })).toEqual({
		status: 'ready',
		done: 2,
		total: 2
	});
	expect(stateProgressOf(attempt, [job(0)], { error })).toEqual({
		status: 'attention',
		done: 1,
		total: 2,
		error
	});
	expect(stateProgressOf(attempt, [job(0)], {})).toMatchObject({ status: 'generating', done: 1 });
	expect(stateProgressOf(attempt, [job(0)])).toMatchObject({ status: 'attention' });
});

test('a run stopped by a failed batch is reviewable once nothing runs, but this tab between batches still generates', () => {
	const three = {
		token: 'attempt',
		source: { clip: 'default', frame: 0 },
		continuation: { unqueued: [2] },
		plan: { endpoint: '/edit-animation-v2', batches: [0, 1, 2] }
	} as const;
	const stopped = [job(0), job(1, { state: 'failed' })];
	expect(stateAttemptStatus(three, stopped)).toBe('ready');
	expect(
		stateProgressOf(three, stopped, { error: 'Offline fixture: batch 1 failed.' }).status
	).toBe('ready');
	// Before batch 1 is sent this tab's run is still working.
	expect(
		stateProgressOf({ ...three, continuation: { unqueued: [1, 2] } }, [job(0)], {}).status
	).toBe('generating');
});
