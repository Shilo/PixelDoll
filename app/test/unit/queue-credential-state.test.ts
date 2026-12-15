import { expect, test } from 'vitest';
import { ApiError, classify } from '../../src/lib/pixellab/client.ts';
import { Queue, type Deps, type JobRec } from '../../src/lib/pixellab/queue.ts';
import { accountBalance } from './account-fixture.ts';
function deferred<T>() {
	let resolve!: (value: T) => void, reject!: (reason: unknown) => void;
	const promise = new Promise<T>((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return { promise, resolve, reject };
}
function fixture() {
	const records = new Map<string, JobRec>(),
		pending = deferred<unknown>(),
		entered = deferred<void>();
	let now = 1000,
		calls = 0;
	const deps: Partial<Deps> = {
		locks: null,
		online: () => true,
		now: () => now,
		put: async (id, r) => {
			records.set(id, structuredClone(r));
		},
		get: async (id) => structuredClone(records.get(id)),
		all: async () => [...records.values()].map((record) => structuredClone(record)),
		api: async <T>(_key: string, _method: string, path: string) => {
			if (path === '/balance' && q.paused !== 'offline') return accountBalance as T;
			calls++;
			entered.resolve();
			return (await pending.promise) as T;
		}
	};
	const q = new Queue(deps);
	q.setKey('synthetic-key');
	return {
		q,
		deps,
		entered: entered.promise,
		pending,
		calls: () => calls,
		advance: () => {
			now += 60000;
		}
	};
}
const error = (status: number, body?: unknown) =>
	new ApiError(status, classify(status, body), 'synthetic response', body);

const stateRequest = { method: 'POST', path: '/create-character-state', body: {} } as const;

test('reloaded State purchases wait for the original credential while unrelated work proceeds', async () => {
	const f = fixture();
	const sent: { key: string; path: string }[] = [];
	const q = new Queue({
		...f.deps,
		api: async <T>(key: string, method: string, path: string) => {
			if (path === '/balance') return accountBalance as T;
			if (method === 'POST') sent.push({ key, path });
			if (path === '/unrelated') return {} as T;
			return { background_job_id: 'job-' + sent.length } as T;
		}
	});
	const state = await f.q.enqueue(stateRequest, { tag: 'studio-state' });
	const second = await f.q.enqueue({ ...stateRequest, body: { seed: 2 } }, { tag: 'studio-state' });
	const turn = await f.q.enqueue(
		{ method: 'POST', path: '/animate-pixminimax', body: {} },
		{ tag: 'studio-base', bindSubmitCredential: true }
	);
	const other = await f.q.enqueue({ method: 'POST', path: '/unrelated', body: {} });
	const saved = await f.deps.get!(state.id);
	expect(saved?.submitCredential).toBeDefined();
	const otherBinding = (await f.deps.get!(second.id))?.submitCredential;
	expect(otherBinding?.salt).not.toBe(saved?.submitCredential?.salt);
	expect(otherBinding?.digest).not.toBe(saved?.submitCredential?.digest);
	expect(JSON.stringify(saved)).not.toContain('synthetic-key');
	expect(f.q.snapshot().jobs.find((job) => job.id === state.id)?.submitCredential).toBeUndefined();
	expect((await f.deps.get!(other.id))?.submitCredential).toBeUndefined();
	q.setKey('replacement-key');
	await q.load();
	expect(await q.canResumeBoundSubmission(turn.id)).toBe(false);
	await expect(q.enqueue(stateRequest, { tag: 'studio-state' })).rejects.toThrow('original');
	await q.tick();
	expect(sent).toEqual([{ key: 'replacement-key', path: '/unrelated' }]);
	expect(await f.deps.get!(state.id)).toEqual(saved);
	q.setKey('synthetic-key');
	expect(await q.canResumeBoundSubmission(turn.id)).toBe(true);
	await q.tick();
	expect(sent.slice(1)).toEqual([
		{ key: 'synthetic-key', path: stateRequest.path },
		{ key: 'synthetic-key', path: stateRequest.path },
		{ key: 'synthetic-key', path: '/animate-pixminimax' }
	]);
});

test('a credential change during the last pre-submit write rolls a State purchase back to queued', async () => {
	const f = fixture();
	const entered = deferred<void>();
	const release = deferred<void>();
	const posts: string[] = [];
	let hold = true;
	const q = new Queue({
		...f.deps,
		put: async (id, record) => {
			if (hold && record.state === 'submitting' && record.requestStarted) {
				hold = false;
				entered.resolve();
				await release.promise;
			}
			await f.deps.put!(id, record);
		},
		api: async <T>(key: string, method: string, path: string) => {
			if (path === '/balance') return accountBalance as T;
			if (method === 'POST') posts.push(key);
			return { background_job_id: 'paid-state' } as T;
		}
	});
	q.setKey('original-key');
	const state = await q.enqueue(stateRequest, { tag: 'studio-state' });
	const ticking = q.tick();
	await entered.promise;
	q.setKey('replacement-key');
	release.resolve();
	await ticking;
	await q.tick();
	expect(await f.deps.get!(state.id)).toMatchObject({
		state: 'queued',
		attempts: 0,
		requestStarted: false
	});
	expect(posts).toEqual([]);
	q.setKey('original-key');
	await q.tick();
	expect(posts).toEqual(['original-key']);
});

test('a running bound turn can still be fetched after temporarily switching accounts', async () => {
	const f = fixture();
	const polls: string[] = [];
	const q = new Queue({
		...f.deps,
		api: async <T>(key: string, method: string, path: string) => {
			if (path === '/balance') return accountBalance as T;
			if (method === 'POST') return { background_job_id: 'job-turn' } as T;
			polls.push(key);
			return { status: 'processing' } as T;
		}
	});
	q.setKey('original-key');
	const turn = await q.enqueue(
		{ method: 'POST', path: '/animate-pixminimax', body: {} },
		{ tag: 'studio-base', bindSubmitCredential: true }
	);
	await q.tick();
	expect((await f.deps.get!(turn.id))?.state).toBe('running');
	polls.length = 0;
	q.setKey('replacement-key');
	for (let i = 0; i < 3; i++) f.advance();
	await q.tick();
	expect(polls).toEqual([]);
	expect((await f.deps.get!(turn.id))?.state).toBe('running');
	q.setKey('original-key');
	await q.tick();
	expect(polls).toEqual(['original-key']);
});

test('an unfinished bound character draw does not change another creation with the same inputs', async () => {
	const f = fixture();
	const request = { method: 'POST', path: '/create-character-v3', body: { seed: 42 } } as const;
	const profile = await f.q.enqueue(request, { activityScope: 'profile', tag: 'studio-base' });
	const turn = await f.q.enqueue(request, {
		activityScope: 'slight-turn',
		tag: 'studio-base',
		minimumTier: 1,
		bindSubmitCredential: true
	});
	expect(turn.id).not.toBe(profile.id);
	expect((await f.deps.get!(profile.id))?.minimumTier).toBeUndefined();
	expect((await f.q.enqueue(request, { activityScope: 'another-profile' })).id).toBe(profile.id);
});

test.each([401, 402, 0])(
	'old submit HTTP%i cannot pause a replacement credential, including same-key Forget/reconnect',
	async (status) => {
		for (const sameKey of [false, true]) {
			const f = fixture(),
				record = await f.q.enqueue({
					method: 'POST',
					path: '/estimate-skeleton',
					body: { seed: 1 }
				});
			const tick = f.q.tick();
			await f.entered;
			if (sameKey) f.q.setKey('');
			f.q.setKey(sameKey ? 'synthetic-key' : 'replacement-key');
			f.pending.reject(error(status, status === 0 ? { network: true } : undefined));
			await tick;
			expect(f.q.snapshot().paused).toBeNull();
			expect(record.state).toBe(status === 0 ? 'lost' : 'queued');
			expect(f.calls()).toBe(1);
		}
	}
);
test.each([401, 402])(
	'old submit HTTP%i with accepted IDs remains lost without pausing a new credential',
	async (status) => {
		const f = fixture(),
			record = await f.q.enqueue({ method: 'POST', path: '/estimate-skeleton', body: { seed: 1 } });
		const tick = f.q.tick();
		await f.entered;
		f.q.setKey('');
		f.q.setKey('synthetic-key');
		f.pending.reject(error(status, { background_job_id: 'accepted-job' }));
		await tick;
		expect(record.state).toBe('lost');
		expect(f.q.snapshot().paused).toBeNull();
		f.advance();
		await f.q.tick();
		expect(f.calls()).toBe(1);
	}
);
test.each([401, 0])(
	'late poll HTTP%i retains its job without pausing the new credential',
	async (status) => {
		const f = fixture(),
			poll = deferred<unknown>(),
			entered = deferred<void>();
		const q = new Queue({
			...f.deps,
			api: async <T>(_key: string, method: string, path: string) => {
				if (path === '/balance') return accountBalance as T;
				if (method === 'POST') return { background_job_id: 'paid-job' } as T;
				entered.resolve();
				return (await poll.promise) as T;
			}
		});
		q.setKey('synthetic-key');
		const record = await q.enqueue({
			method: 'POST',
			path: '/characters/animations',
			body: { seed: 1 }
		});
		await q.tick();
		const tick = q.tick();
		await entered.promise;
		q.setKey('');
		q.setKey('synthetic-key');
		poll.reject(error(status, status === 0 ? { network: true } : undefined));
		await tick;
		expect(q.snapshot().paused).toBeNull();
		expect(record.state).toBe('running');
		expect(record.jobs[0].id).toBe('paid-job');
		expect(record.jobs[0].error).toBe('synthetic response');
	}
);
test.each(['success', 'auth', 'credits', 'network'] as const)(
	'late offline probe %s cannot change new credentials or release queued work',
	async (result) => {
		const f = fixture();
		await f.q.enqueue({ method: 'POST', path: '/estimate-skeleton', body: { seed: 1 } });
		f.q.goOffline();
		f.advance();
		const tick = f.q.tick();
		await f.entered;
		f.q.setKey('');
		f.q.setKey('synthetic-key');
		if (result === 'success') f.pending.resolve({});
		else
			f.pending.reject(
				error(
					result === 'auth' ? 401 : result === 'credits' ? 402 : 0,
					result === 'network' ? { network: true } : undefined
				)
			);
		await tick;
		expect(f.q.snapshot().paused).toBe('offline');
		expect(f.calls()).toBe(1);
		expect(f.q.snapshot().jobs[0].state).toBe('queued');
	}
);
test.each([401, 402])(
	'current offline probe HTTP%i pauses for its actual credential instead of releasing paid work',
	async (status) => {
		const f = fixture();
		await f.q.enqueue({ method: 'POST', path: '/estimate-skeleton', body: { seed: 1 } });
		f.q.goOffline();
		f.advance();
		const tick = f.q.tick();
		await f.entered;
		f.pending.reject(error(status));
		await tick;
		expect(f.q.snapshot().paused).toBe(status === 401 ? 'auth' : 'credits');
		expect(f.calls()).toBe(1);
		expect(f.q.snapshot().jobs[0].state).toBe('queued');
	}
);
