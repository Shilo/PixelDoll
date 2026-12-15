import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { JobRec } from '../../src/lib/pixellab/queue.ts';
import { GRANT_DURATION_MS, Grant } from '../../src/studio/automation/paid/ledger.ts';

beforeEach(() => {
	vi.resetModules();
	vi.stubGlobal('window', { __TAURI__: { core: { invoke: vi.fn() } } });
});
afterEach(() => {
	vi.doUnmock('../../src/studio/automation/paid/index.ts');
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

async function queueFixture(
	api: (...args: unknown[]) => Promise<unknown>,
	beforeSend?: () => void,
	beforeWrite?: (record: JobRec) => Promise<void>
) {
	const { Queue, authorizePaidScope, stopPaidScopeSubmissions } =
		await import('../../src/lib/pixellab/queue.ts');
	const records = new Map<string, JobRec>();
	const claimProject = vi.fn();
	let now = 100;
	const deps = {
		all: async () => [...records.values()].map((record) => structuredClone(record)),
		get: async (id: string) => structuredClone(records.get(id)),
		put: async (id: string, record: JobRec) => {
			if (beforeWrite) await beforeWrite(record);
			records.set(id, structuredClone(record));
			if (record.state === 'submitting' && record.requestStarted) beforeSend?.();
		},
		claimEstimate: async (
			record: JobRec,
			choose: (jobs: JobRec[]) => JobRec | undefined,
			admission?: unknown
		) => {
			const existing = choose([...records.values()]);
			if (existing) return existing;
			if (admission) claimProject();
			records.set(record.id, structuredClone(record));
			return record;
		},
		del: async (id: string) => records.delete(id),
		api: api as <T>() => Promise<T>,
		locks: null,
		online: () => true,
		now: () => now
	};
	const connect = async () => {
		const queue = new Queue(deps);
		await queue.load();
		queue.setKey('offline-unit-test-credential');
		queue.setBalance(
			{
				credits: { type: 'usd', usd: 0 },
				subscription: {
					type: 'generations',
					status: 'active',
					plan: 'Tier 3: fixture',
					generations: 100,
					total: 100
				}
			},
			queue.key
		);
		return queue;
	};
	return {
		authorizePaidScope,
		stopPaidScopeSubmissions,
		connect,
		records,
		claimProject,
		forward: () => (now += 60_000)
	};
}

const request = { method: 'POST', path: '/create-character-v3', body: { seed: 42 } } as const;
const activityScope = 'paid:test-fixture';

test('explicit operation cancellation wins at the final send marker', async () => {
	const api = vi.fn(async () => ({}));
	const h = await queueFixture(api, () => {
		expect(h.stopPaidScopeSubmissions(activityScope)).toBe('canceled');
	});
	const queue = await h.connect();
	const close = h.authorizePaidScope(activityScope, () => true);
	const job = await queue.enqueue(request, { activityScope });
	await queue.tick();
	expect(h.records.get(job.id)).toMatchObject({ state: 'canceled', requestStarted: false });
	expect(api).not.toHaveBeenCalled();
	expect(close()).toMatchObject({ postInvoked: false, canceledBeforeSubmit: true });
});

test('a repeated cancellation leaves a pending scheduler cancellation write intact', async () => {
	const api = vi.fn(async () => ({}));
	let release!: () => void;
	const gate = new Promise<void>((resolve) => (release = resolve));
	let writingCancellation = false;
	const h = await queueFixture(
		api,
		() => {
			h.stopPaidScopeSubmissions(activityScope);
		},
		async (record) => {
			if (record.state !== 'canceled') return;
			writingCancellation = true;
			await gate;
		}
	);
	const queue = await h.connect();
	const close = h.authorizePaidScope(activityScope, () => true);
	const job = await queue.enqueue(request, { activityScope });
	const settled = queue.settled(job.id);
	const tick = queue.tick();
	let confirmed = false;
	let cancellation: Promise<void> | undefined;
	try {
		await vi.waitFor(() => expect(writingCancellation).toBe(true));
		expect(h.records.get(job.id)?.state).toBe('submitting');
		cancellation = queue.cancelQueuedPaidScope(activityScope, 'canceled').then(() => {
			confirmed = true;
		});
		await Promise.resolve();
		expect(confirmed).toBe(false);
		expect(queue.snapshot().jobs.find(({ id }) => id === job.id)?.state).toBe('canceled');
	} finally {
		release();
		await tick;
	}
	await cancellation;
	expect(confirmed).toBe(true);
	await expect(settled).resolves.toMatchObject({ state: 'canceled', requestStarted: false });
	expect(h.records.get(job.id)?.state).toBe('canceled');
	expect(api).not.toHaveBeenCalled();
	expect(close()).toMatchObject({ postInvoked: false, canceledBeforeSubmit: true });
});

test('late operation cancellation stops a queued POST while preserving the first provider job', async () => {
	let finish!: (response: { background_job_id: string }) => void;
	const api = vi.fn(
		(_key: unknown, _method: unknown) =>
			new Promise<{ background_job_id: string }>((resolve) => (finish = resolve))
	);
	const h = await queueFixture(api);
	const queue = await h.connect();
	queue.concurrency = 1;
	const close = h.authorizePaidScope(activityScope, () => true);
	const sent = await queue.enqueue(request, { activityScope });
	const unsent = await queue.enqueue({ ...request, body: { seed: 43 } }, { activityScope });
	const tick = queue.tick();
	try {
		await vi.waitFor(() => expect(api).toHaveBeenCalledOnce());
		expect(h.records.get(unsent.id)?.state).toBe('queued');
		queue.paused = 'credits';
		expect(h.stopPaidScopeSubmissions(activityScope)).toBe('remaining');
		await expect(
			queue.enqueue({ ...request, body: { seed: 44 } }, { activityScope })
		).rejects.toThrow(/approval ended/);
		expect(close()).toEqual({
			postInvoked: true,
			postCount: 1,
			remainingSubmissionsStopped: true
		});
		await queue.cancelQueuedPaidScope(activityScope, 'remaining');
		expect(h.records.get(unsent.id)).toMatchObject({ state: 'canceled', requestStarted: false });
		expect(h.records.get(sent.id)).toMatchObject({ state: 'submitting', requestStarted: true });
	} finally {
		finish?.({ background_job_id: 'sent-job' });
		await tick;
	}
	expect(h.records.get(sent.id)).toMatchObject({
		state: 'running',
		jobs: [{ id: 'sent-job' }]
	});
	expect(api.mock.calls.map((call) => call[1])).toEqual(['POST']);
});

test('canceling paid work settles a queued record without waiting for a paused scheduler', async () => {
	const api = vi.fn(async () => ({}));
	const h = await queueFixture(api);
	const queue = await h.connect();
	const close = h.authorizePaidScope(activityScope, () => true);
	const job = await queue.enqueue(request, { activityScope });
	const settled = queue.settled(job.id);
	queue.paused = 'credits';
	expect(h.stopPaidScopeSubmissions(activityScope)).toBe('canceled');
	await queue.cancelQueuedPaidScope(activityScope, 'canceled');
	await expect(settled).resolves.toMatchObject({ state: 'canceled', requestStarted: false });
	expect(h.records.get(job.id)?.state).toBe('canceled');
	expect(api).not.toHaveBeenCalled();
	expect(close()).toMatchObject({ postInvoked: false, canceledBeforeSubmit: true });
});

test('canceling paid work cannot consume an existing result or interrupt its reuse', async () => {
	const api = vi.fn(async () => ({}));
	const h = await queueFixture(api);
	const queue = await h.connect();
	const prior = await queue.enqueue(request);
	await queue.tick();
	expect(h.records.get(prior.id)?.state).toBe('done');

	const close = h.authorizePaidScope(activityScope, () => true);
	expect(h.stopPaidScopeSubmissions(activityScope)).toBe('canceled');
	await expect(queue.enqueue(request, { activityScope })).rejects.toThrow(
		/canceled this operation/
	);
	close();

	const reuseScope = 'paid:uses-existing-work';
	const closeReuse = h.authorizePaidScope(reuseScope, () => true);
	expect((await queue.enqueue(request, { activityScope: reuseScope })).id).toBe(prior.id);
	expect(h.stopPaidScopeSubmissions(reuseScope)).toBe('reused');
	expect(closeReuse()).toEqual({ postInvoked: false, postCount: 0 });
	expect(api).toHaveBeenCalledOnce();
});

test('revokes a local assistant POST at the send marker and guards it without an adapter', async () => {
	vi.stubGlobal('window', {});
	const api = vi.fn(async () => ({}));
	let approved = true;
	const h = await queueFixture(api, () => {
		approved = false;
	});
	const queue = await h.connect();
	await expect(queue.enqueue(request, { activityScope })).rejects.toThrow(/approval ended/);
	const close = h.authorizePaidScope(activityScope, () => approved);
	const job = await queue.enqueue(request, { activityScope });
	await queue.tick();
	expect(h.records.get(job.id)).toMatchObject({ state: 'canceled', requestStarted: false });
	expect(close()).toEqual({ postInvoked: false, postCount: 0 });
	expect(api).not.toHaveBeenCalled();
});

test('reads browser tab consent again after the queued POST is marked for sending', async () => {
	let setting: string | null = '1';
	vi.stubGlobal('sessionStorage', { getItem: () => setting });
	const { browserToolsEnabled } = await import('../../src/lib/renderer.ts');
	const api = vi.fn(async () => ({}));
	const h = await queueFixture(api, () => {
		setting = null;
	});
	const queue = await h.connect();
	const close = h.authorizePaidScope(activityScope, browserToolsEnabled);
	const job = await queue.enqueue(request, { activityScope });
	await queue.tick();
	expect(h.records.get(job.id)).toMatchObject({ state: 'canceled', requestStarted: false });
	expect(close()).toEqual({ postInvoked: false, postCount: 0 });
	expect(api).not.toHaveBeenCalled();
});

test('Try On project admission and submission both require the live paid scope', async () => {
	const api = vi.fn(async () => ({}));
	const h = await queueFixture(api);
	const queue = await h.connect();
	const meta = {
		tag: 'studio-item-variations',
		activityScope,
		projectAdmission: { projectId: 'rig-test', admit: () => undefined }
	};
	await expect(queue.enqueue(request, meta)).rejects.toThrow(/approval ended/);
	expect(h.claimProject).not.toHaveBeenCalled();
	const stop = h.authorizePaidScope(
		activityScope,
		() => true,
		async () => false
	);
	const job = await queue.enqueue(request, meta);
	expect(job).toMatchObject({ activityScope });
	expect(job.submitCredential).toBeDefined();
	expect(h.claimProject).toHaveBeenCalledOnce();
	await queue.tick();
	expect(h.records.get(job.id)).toMatchObject({ state: 'canceled', requestStarted: false });
	expect(api).not.toHaveBeenCalled();
	stop();
});

test('a different activity cannot reuse a pending credential-bound purchase or bypass approval', async () => {
	const api = vi.fn(async () => ({}));
	const h = await queueFixture(api);
	const queue = await h.connect();
	const revoke = h.authorizePaidScope(activityScope, () => true);
	const binding = { bindSubmitCredential: true };
	const job = await queue.enqueue(request, { ...binding, activityScope });
	expect(job).toMatchObject({ boundActivity: true, activityScope });
	expect((await queue.enqueue(request, { ...binding, activityScope })).id).toBe(job.id);
	await expect(
		queue.enqueue(request, { ...binding, activityScope: 'paid:another-activity' })
	).rejects.toThrow(/approval ended/);
	expect(h.records.size).toBe(1);
	expect(api).not.toHaveBeenCalled();
	revoke();
});

test('a grant expiring after the send marker is saved still prevents the POST', async () => {
	const api = vi.fn(async () => ({}));
	const now = Date.now();
	const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
	const grant = new Grant(1, 5);
	grant.activate();
	const h = await queueFixture(api, () => {
		clock.mockReturnValue(now + GRANT_DURATION_MS);
	});
	const queue = await h.connect();
	const revoke = h.authorizePaidScope(activityScope, () => grant.active);
	const job = await queue.enqueue(request, { activityScope });
	await queue.tick();
	expect(h.records.get(job.id)).toMatchObject({ state: 'canceled', requestStarted: false });
	expect(api).not.toHaveBeenCalled();
	expect(revoke()).toEqual({ postInvoked: false, postCount: 0 });
});

test('a closed native session blocks the POST before the renderer receives revocation', async () => {
	const api = vi.fn(async () => ({}));
	const h = await queueFixture(api);
	const queue = await h.connect();
	const verify = vi.fn(async () => false);
	const revoke = h.authorizePaidScope(activityScope, () => true, verify);
	const job = await queue.enqueue(request, { activityScope });
	await queue.tick();
	expect(verify).toHaveBeenCalledOnce();
	expect(h.records.get(job.id)).toMatchObject({ state: 'canceled', requestStarted: false });
	expect(api).not.toHaveBeenCalled();
	expect(revoke()).toEqual({ postInvoked: false, postCount: 0 });
});

test.each([
	{ path: '/create-character-v3', status: 429, body: { detail: 'Account is busy' } },
	{
		path: '/characters/animations',
		status: 500,
		body: { detail: 'Failed to start any animation jobs' }
	}
])(
	'a $status capacity refusal requeues automation POSTs inside their approval, like Studio work',
	async ({ path, status, body }) => {
		const { ApiError } = await import('../../src/lib/pixellab/client.ts');
		let refuse = true;
		const api = vi.fn(async (_key, method) => {
			if (method !== 'POST') return { status: 'processing' };
			if (refuse) throw new ApiError(status, 'retry', body.detail, body);
			return { background_job_id: 'accepted-after-refusal' };
		});
		const posts = () => api.mock.calls.filter(([, method]) => method === 'POST');
		const h = await queueFixture(api);
		const queue = await h.connect();
		const revoke = h.authorizePaidScope(activityScope, () => true);
		const job = await queue.enqueue({ ...request, path }, { activityScope });
		await queue.tick();
		expect(h.records.get(job.id)).toMatchObject({
			state: 'queued',
			requestStarted: false,
			waitingForCapacity: true
		});
		expect(h.records.get(job.id)?.paidRefusal).toBeUndefined();
		refuse = false;
		h.forward();
		await queue.tick();
		expect(posts()).toHaveLength(2);
		expect(h.records.get(job.id)).toMatchObject({ state: 'running', waitingForCapacity: false });
		// Only the accepted POST counts toward settlement.
		expect(revoke()).toEqual({ postInvoked: true, postCount: 1 });
	}
);

test.each([401, 402])('a paid %i refusal stays terminal', async (status) => {
	const { ApiError } = await import('../../src/lib/pixellab/client.ts');
	const api = vi.fn(async (_key, method) => {
		if (method !== 'POST') return {};
		throw new ApiError(status, status === 401 ? 'auth' : 'credits', 'refused', {
			detail: 'refused'
		});
	});
	const h = await queueFixture(api);
	const queue = await h.connect();
	const revoke = h.authorizePaidScope(activityScope, () => true);
	const job = await queue.enqueue(request, { activityScope });
	await queue.tick();
	expect(h.records.get(job.id)).toMatchObject({ state: 'failed', paidRefusal: true });
	h.forward();
	await queue.tick();
	expect(api.mock.calls.filter(([, method]) => method === 'POST')).toHaveLength(1);
	expect(revoke()).toEqual({ postInvoked: true, postCount: 1 });
});

test('interrupted approval allows polling accepted jobs after restart but blocks unpaid stages', async () => {
	const api = vi.fn(async (_key, method, path) => {
		if (method === 'POST') return { background_job_id: 'fixture-job' };
		if (path === '/background-jobs/fixture-job') return { status: 'processing' };
		throw new Error('Unexpected mock API call');
	});
	const h = await queueFixture(api);
	const original = await h.connect();
	const revoke = h.authorizePaidScope(activityScope, () => true);
	const job = await original.enqueue(request, { activityScope });
	await original.tick();
	expect(h.records.get(job.id)).toMatchObject({ state: 'running' });
	revoke();
	const resumed = await h.connect();
	h.forward();
	await resumed.tick();
	expect(api.mock.calls.filter(([, method]) => method === 'POST')).toHaveLength(1);
	expect(api).toHaveBeenCalledWith(
		expect.any(String),
		'GET',
		'/background-jobs/fixture-job',
		undefined,
		undefined,
		expect.anything()
	);
	await expect(
		resumed.enqueue({ ...request, body: { seed: 43 } }, { activityScope })
	).rejects.toThrow(/approval ended/);
	expect((await resumed.enqueue(request, { activityScope })).id).toBe(job.id);
});

test('a lost POST remains a receipt after restart even under renewed approval', async () => {
	const { ApiError } = await import('../../src/lib/pixellab/client.ts');
	const api = vi.fn(async () => {
		throw new ApiError(502, 'retry', 'mock gateway timeout');
	});
	const h = await queueFixture(api);
	const original = await h.connect();
	const revoke = h.authorizePaidScope(activityScope, () => true);
	const job = await original.enqueue(request, { activityScope });
	await original.tick();
	expect(h.records.get(job.id)).toMatchObject({ state: 'lost' });
	revoke();
	const resumed = await h.connect();
	const renewed = h.authorizePaidScope('paid:renewed-approval', () => true);
	expect(await resumed.enqueue(request, { activityScope: 'paid:renewed-approval' })).toMatchObject({
		id: job.id,
		state: 'lost'
	});
	h.forward();
	await resumed.tick();
	expect(api).toHaveBeenCalledTimes(1);
	renewed();
});

test('startup and explicit cleanup wait for the whole paid scope to be reconciled', async () => {
	const reconcilePaidActivity = vi.fn<(activityId: string, jobs: JobRec[]) => Promise<boolean>>();
	vi.doMock('../../src/studio/automation/paid/index.ts', () => ({ reconcilePaidActivity }));
	const { ApiError } = await import('../../src/lib/pixellab/client.ts');
	const api = vi.fn(async (_key, method) => {
		if (method !== 'POST') return {};
		throw new ApiError(502, 'retry', 'mock gateway timeout');
	});
	const h = await queueFixture(api);
	const queue = await h.connect();
	const revoke = h.authorizePaidScope(activityScope, () => true);
	const older = await queue.enqueue(request, { activityScope });
	await queue.tick();
	h.forward();
	const newer = await queue.enqueue({ ...request, body: { seed: 43 } }, { activityScope });
	const newerThanCutoff = (job: JobRec) => (job.finishedAt ?? job.createdAt) > older.createdAt;
	expect(await queue.clearFinished(newerThanCutoff)).toBe(0);
	expect(reconcilePaidActivity).not.toHaveBeenCalled();
	await queue.tick();
	revoke();

	const restored = await h.connect();
	reconcilePaidActivity.mockRejectedValueOnce(new Error('Receipt storage unavailable'));
	await expect(restored.clearFinished(newerThanCutoff)).rejects.toThrow(
		/Receipt storage unavailable/
	);
	expect([...h.records.keys()]).toEqual([older.id, newer.id]);

	let persisted!: (value: boolean) => void;
	reconcilePaidActivity.mockReturnValueOnce(
		new Promise<boolean>((resolve) => (persisted = resolve))
	);
	const clearing = restored.clearFinished(newerThanCutoff);
	await vi.waitFor(() => expect(reconcilePaidActivity).toHaveBeenCalledTimes(2));
	expect(reconcilePaidActivity).toHaveBeenLastCalledWith(activityScope, [
		expect.objectContaining({ id: older.id, state: 'lost' }),
		expect.objectContaining({ id: newer.id, state: 'lost' })
	]);
	try {
		expect([...h.records.keys()]).toEqual([older.id, newer.id]);
	} finally {
		persisted(true);
	}
	expect(await clearing).toBe(1);
	expect([...h.records.keys()]).toEqual([newer.id]);
	reconcilePaidActivity.mockResolvedValueOnce(true);
	expect(await restored.clearFinished(() => false)).toBe(1);
	expect(h.records.size).toBe(0);
	expect(api.mock.calls.filter(([, method]) => method === 'POST')).toHaveLength(2);
});
