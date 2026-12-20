import { expect, test, vi } from 'vitest';
import {
	ITEM_TRIAL_TAG,
	MOTION_LAB_TAG,
	Queue,
	type Deps,
	type JobRec
} from '../../src/lib/pixellab/queue.ts';
import { ApiError } from '../../src/lib/pixellab/client.ts';
import { accountBalance } from './account-fixture.ts';

/** Name-aware Web Locks stand-in: one holder per name, FIFO waiters, ifAvailable. */
function namedLocks(names: string[]): Pick<LockManager, 'request'> {
	const state = new Map<string, { held: boolean; waiters: (() => void)[] }>();
	const slot = (n: string) =>
		state.get(n) ?? (state.set(n, { held: false, waiters: [] }), state.get(n)!);
	const grant = async (n: string, cb: LockGrantedCallback<unknown>) => {
		const s = slot(n);
		s.held = true;
		try {
			return await cb({ name: n, mode: 'exclusive' });
		} finally {
			s.held = false;
			s.waiters.shift()?.();
		}
	};
	return {
		request: ((
			name: string,
			a: LockOptions | LockGrantedCallback<unknown>,
			b?: LockGrantedCallback<unknown>
		) => {
			names.push(name);
			const [opts, cb] = typeof a === 'function' ? [{} as LockOptions, a] : [a, b!];
			const s = slot(name);
			if (!s.held) return grant(name, cb);
			if (opts.ifAvailable) return Promise.resolve(cb(null));
			return new Promise<unknown>((res) => s.waiters.push(() => res(grant(name, cb))));
		}) as LockManager['request']
	};
}

function setup() {
	const store = new Map<string, JobRec>(),
		names: string[] = [],
		locks = namedLocks(names);
	let t = 1000;
	const posts = { studio: 0, lab: 0 };
	const base = (who: 'studio' | 'lab'): Partial<Deps> => ({
		now: () => t,
		locks,
		online: () => true,
		put: async (k, r) => void store.set(k, structuredClone(r)),
		get: async (k) => structuredClone(store.get(k)),
		del: async (k) => store.delete(k),
		putBlob: async () => 'x',
		getBlob: async () => undefined,
		fetchBytes: async () => new Uint8Array(),
		api: async <T>(_k: string, method: string, path: string): Promise<T> => {
			if (path === '/balance') return accountBalance as T;
			if (method === 'POST') {
				posts[who]++;
				return { background_job_id: `${who}-${posts[who]}` } as T;
			}
			return { id: 'j', status: 'processing', created_at: '' } as T;
		}
	});
	const studio = new Queue({
		...base('studio'),
		channel: `studio-${crypto.randomUUID()}`,
		all: async () => [...store.values()].map((r) => structuredClone(r))
	});
	const lab = new Queue({
		...base('lab'),
		channel: `motion-lab-${crypto.randomUUID()}`,
		lockName: 'motion-lab-2026-10-28',
		recordTag: 'motion-lab-2026-10-28',
		all: async () =>
			[...store.values()]
				.filter((r) => r.tag === 'motion-lab-2026-10-28')
				.map((r) => structuredClone(r))
	});
	return {
		store,
		names,
		posts,
		studio,
		lab,
		advance: (ms: number) => {
			t += ms;
		}
	};
}

test('only Motion Lab submits its own work when Studio connects first', async () => {
	const f = setup();
	f.studio.setKey('synthetic');
	await f.studio.connect();
	f.lab.setKey('synthetic');
	await f.lab.connect();
	await f.lab.enqueue(
		{ method: 'POST', path: '/animate-with-skeleton-v3', body: { seed: 7 } },
		{ tag: 'motion-lab-2026-10-28' }
	);
	for (let i = 0; i < 4; i++) {
		f.advance(31_000);
		await f.lab.tick();
		await f.studio.tick();
	}
	f.studio.disconnect();
	f.lab.disconnect();
	expect(f.posts.lab).toBe(1);
	expect(f.posts.studio).toBe(0); // expected: only the Motion Lab queue (its own surface) submits lab work
});

test('Studio submits its work when Motion Lab connects first', async () => {
	const f = setup();
	f.lab.setKey('synthetic');
	await f.lab.connect();
	f.studio.setKey('synthetic');
	await f.studio.connect();
	await f.studio.enqueue(
		{ method: 'POST', path: '/create-character-v3', body: { seed: 9 } },
		{ tag: 'studio-rig' }
	);
	f.studio.requestHandoff();
	for (let i = 0; i < 6; i++) {
		f.advance(31_000);
		await new Promise((r) => setTimeout(r, 20));
		await f.lab.tick();
		await f.studio.tick();
	}
	f.studio.requestHandoff(false);
	f.studio.disconnect();
	f.lab.disconnect();
	expect(f.posts.studio).toBe(1);
	expect(f.posts.lab).toBe(0);
});

test('Studio, Motion Lab and Item Trials load only the records owned by their surface', async () => {
	const records = [
		{ id: 'studio', tag: 'studio-base' },
		{ id: 'motion', tag: MOTION_LAB_TAG },
		{ id: 'trial', tag: ITEM_TRIAL_TAG }
	].map(({ id, tag }): JobRec => ({
		id,
		label: id,
		tag,
		method: 'POST',
		endpoint: '/edit-animation-v2',
		params: { seed: 7 },
		inputs: [],
		requestHash: id,
		state: 'done',
		attempts: 0,
		nextAt: 0,
		createdAt: 1,
		jobs: [],
		gens: 0,
		usd: 0
	}));
	const deps: Partial<Deps> = { all: async () => structuredClone(records) };
	const studio = new Queue(deps),
		motion = new Queue({ ...deps, recordTag: MOTION_LAB_TAG }),
		trial = new Queue({ ...deps, recordTag: ITEM_TRIAL_TAG });
	await Promise.all([studio.load(), motion.load(), trial.load()]);
	expect(studio.snapshot().jobs.map((job) => job.id)).toEqual(['studio']);
	expect(motion.snapshot().jobs.map((job) => job.id)).toEqual(['motion']);
	expect(trial.snapshot().jobs.map((job) => job.id)).toEqual(['trial']);
});

/** Two Studio tabs on one ledger, channel and lock; `leaderKey` connects first. */
async function twoTabs(leaderKey: string) {
	const store = new Map<string, JobRec>(),
		locks = namedLocks([]),
		channel = `studio-${crypto.randomUUID()}`,
		deletes: string[] = [];
	let t = 1000;
	const tab = (who: string): Partial<Deps> => ({
		now: () => t,
		locks,
		channel,
		online: () => true,
		put: async (k, r) => void store.set(k, structuredClone(r)),
		get: async (k) => structuredClone(store.get(k)),
		del: async (k) => store.delete(k),
		all: async () => [...store.values()].map((r) => structuredClone(r)),
		putBlob: async () => 'x',
		getBlob: async () => undefined,
		fetchBytes: async () => new Uint8Array(),
		api: async <T>(key: string, method: string, path: string): Promise<T> => {
			if (path === '/balance') return accountBalance as T;
			if (method === 'POST') return { background_job_id: 'job-1' } as T;
			if (method === 'DELETE') {
				deletes.push(`${who}:${key}`);
				return { usage: null } as T;
			}
			return { id: 'job-1', status: 'processing', created_at: '' } as T;
		}
	});
	const leader = new Queue(tab('leader'));
	leader.setKey(leaderKey);
	await leader.connect();
	const follower = new Queue(tab('follower'));
	await follower.connect();
	return {
		store,
		channel,
		deletes,
		leader,
		follower,
		advance: (ms: number) => void (t += ms),
		close: () => {
			leader.disconnect();
			follower.disconnect();
		}
	};
}

test('Stop in a follower tab is carried out by the leader, with the key that started the job', async () => {
	const f = await twoTabs('leader-key');
	try {
		expect([f.leader.role, f.follower.role]).toEqual(['leader', 'follower']);
		const rec = await f.leader.enqueue(
			{ method: 'POST', path: '/animate-with-skeleton-v3', body: { seed: 3 } },
			{ tag: 'studio-move' }
		);
		await vi.waitFor(async () => {
			f.advance(31_000);
			await f.leader.tick();
			expect(f.follower.snapshot().jobs.find((r) => r.id === rec.id)?.state).toBe('running');
		});
		await f.follower.cancel(rec.id); // this tab has no key
		await vi.waitFor(() => expect(f.store.get(rec.id)?.state).toBe('canceled'));
		expect(f.deletes).toEqual(['leader:leader-key']);
	} finally {
		f.close();
	}
});

test('Stop in a follower tab says so when PixelLab does not confirm the stop', async () => {
	const f = await twoTabs('leader-key');
	try {
		const deps = (f.leader as unknown as { deps: Deps }).deps;
		const api = deps.api;
		deps.api = async <T>(
			key: string,
			method: string,
			path: string,
			...rest: unknown[]
		): Promise<T> => {
			if (method === 'DELETE') throw new TypeError('Failed to fetch');
			return (api as (...args: unknown[]) => Promise<T>)(key, method, path, ...rest);
		};
		const rec = await f.leader.enqueue(
			{ method: 'POST', path: '/animate-with-skeleton-v3', body: { seed: 3 } },
			{ tag: 'studio-move' }
		);
		await vi.waitFor(async () => {
			f.advance(31_000);
			await f.leader.tick();
			expect(f.follower.snapshot().jobs.find((r) => r.id === rec.id)?.state).toBe('running');
		});
		await expect(f.follower.cancel(rec.id)).rejects.toMatchObject({
			translation: { key: 'activity.stopNotConfirmed' }
		});
		expect(f.store.get(rec.id)?.state).toBe('running'); // never shown as stopped while it may still charge
	} finally {
		f.close();
	}
});

test('a stop PixelLab does not confirm still warns of a charge when saving the stop also fails', async () => {
	const f = await twoTabs('leader-key');
	try {
		const deps = (f.leader as unknown as { deps: Deps }).deps,
			api = deps.api;
		deps.api = async <T>(key: string, method: string, ...rest: unknown[]): Promise<T> => {
			if (method === 'DELETE') throw new TypeError('Failed to fetch');
			return (api as (...args: unknown[]) => Promise<T>)(key, method, ...rest);
		};
		const rec = await f.leader.enqueue(
			{ method: 'POST', path: '/animate-with-skeleton-v3', body: { seed: 6 } },
			{ tag: 'studio-move' }
		);
		await vi.waitFor(async () => {
			f.advance(31_000);
			await f.leader.tick();
			expect(f.store.get(rec.id)?.state).toBe('running');
		});
		deps.put = async () => {
			throw new Error('IndexedDB unavailable');
		};
		await expect(f.leader.cancel(rec.id)).rejects.toMatchObject({
			translation: { key: 'activity.stopNotConfirmed' }
		});
	} finally {
		f.close();
	}
});

test('a follower that cannot save the cancel of a waiting job has the leader stop it, so it never starts', async () => {
	const f = await twoTabs(''); // no key yet: the job waits
	try {
		const rec = await f.leader.enqueue(
			{ method: 'POST', path: '/animate-with-skeleton-v3', body: { seed: 4 } },
			{ tag: 'studio-move' }
		);
		await vi.waitFor(() =>
			expect(f.follower.snapshot().jobs.find((r) => r.id === rec.id)?.state).toBe('queued')
		);
		(f.follower as unknown as { deps: Deps }).deps.transition = async () => {
			throw new Error('IndexedDB unavailable');
		};
		await f.follower.cancel(rec.id);
		expect(f.store.get(rec.id)?.state).toBe('canceled');
		const deps = (f.leader as unknown as { deps: Deps }).deps,
			api = deps.api;
		let posts = 0;
		deps.api = async <T>(key: string, method: string, ...rest: unknown[]): Promise<T> => {
			if (method === 'POST') posts++;
			return (api as (...args: unknown[]) => Promise<T>)(key, method, ...rest);
		};
		f.leader.setKey('leader-key');
		f.advance(31_000);
		await f.leader.tick();
		expect(posts).toBe(0);
	} finally {
		f.close();
	}
});

test('a Stop that arrives while a job is starting but not yet sent sends nothing', async () => {
	const f = await twoTabs('leader-key');
	try {
		const deps = (f.leader as unknown as { deps: Deps }).deps,
			api = deps.api;
		let posts = 0;
		deps.api = async <T>(key: string, method: string, ...rest: unknown[]): Promise<T> => {
			if (method === 'POST') posts++;
			return (api as (...args: unknown[]) => Promise<T>)(key, method, ...rest);
		};
		let release!: () => void;
		const loaded = new Promise<void>((resolve) => (release = resolve));
		deps.getBlob = async () => {
			await loaded; // the input image is still being read
			return new Blob([new Uint8Array([1, 2, 3])]);
		};
		const rec = await f.leader.enqueue(
			{
				method: 'POST',
				path: '/animate-with-skeleton-v3',
				body: { image: { type: 'base64', $blob: 'input-1' } }
			},
			{ tag: 'studio-move' }
		);
		void f.leader.tick();
		await vi.waitFor(() =>
			expect(f.follower.snapshot().jobs.find((r) => r.id === rec.id)?.state).toBe('submitting')
		);
		const leaderCancel = vi.spyOn(f.leader, 'cancel');
		const stop = f.follower.cancel(rec.id);
		// The relayed stop reaches the leader before the input arrives.
		await vi.waitFor(() => expect(leaderCancel).toHaveBeenCalledWith(rec.id));
		leaderCancel.mockRestore();
		release();
		await stop;
		await vi.waitFor(() => expect(f.store.get(rec.id)?.state).toBe('canceled'));
		expect(posts).toBe(0);
		expect(f.store.get(rec.id)?.autoCanceledAttempts).toBeUndefined(); // the person's Stop, never reopened
	} finally {
		f.close();
	}
});

test('a Stop still holds when sending stalls past its wait: nothing is sent once the input arrives', async () => {
	const f = await twoTabs('leader-key');
	const timeout = vi.spyOn(AbortSignal, 'timeout');
	try {
		const deps = (f.leader as unknown as { deps: Deps }).deps,
			api = deps.api;
		let posts = 0;
		deps.api = async <T>(key: string, method: string, ...rest: unknown[]): Promise<T> => {
			if (method === 'POST') posts++;
			return (api as (...args: unknown[]) => Promise<T>)(key, method, ...rest);
		};
		let release!: () => void;
		const loaded = new Promise<void>((resolve) => (release = resolve));
		deps.getBlob = async () => {
			await loaded;
			return new Blob([new Uint8Array([1, 2, 3])]);
		};
		const rec = await f.leader.enqueue(
			{
				method: 'POST',
				path: '/animate-with-skeleton-v3',
				body: { image: { type: 'base64', $blob: 'input-1' } }
			},
			{ tag: 'studio-move' }
		);
		void f.leader.tick();
		await vi.waitFor(() => expect(f.store.get(rec.id)?.state).toBe('submitting'));
		timeout.mockImplementation(() => AbortSignal.abort()); // the wait for the stop runs out at once
		await expect(f.leader.cancel(rec.id)).rejects.toMatchObject({
			translation: { key: 'activity.stopNotConfirmed' }
		});
		timeout.mockRestore();
		release();
		await vi.waitFor(() => expect(f.store.get(rec.id)?.state).toBe('canceled'));
		expect(posts).toBe(0);
	} finally {
		timeout.mockRestore();
		f.close();
	}
});

test('a job stopped while it was sent never goes back in line when PixelLab refuses it as busy', async () => {
	const f = await twoTabs('leader-key');
	const timeout = vi.spyOn(AbortSignal, 'timeout');
	try {
		const deps = (f.leader as unknown as { deps: Deps }).deps,
			api = deps.api;
		let refuse!: () => void,
			posted = false;
		const refused = new Promise<void>((resolve) => (refuse = resolve));
		deps.api = async <T>(key: string, method: string, ...rest: unknown[]): Promise<T> => {
			if (method === 'POST') {
				posted = true;
				await refused;
				// Conditional writes fail from here on: only a plain save can still land.
				deps.transition = async () => {
					throw new Error('IndexedDB unavailable');
				};
				throw new ApiError(429, 'retry', 'busy');
			}
			return (api as (...args: unknown[]) => Promise<T>)(key, method, ...rest);
		};
		const rec = await f.leader.enqueue(
			{ method: 'POST', path: '/animate-with-skeleton-v3', body: { seed: 8 } },
			{ tag: 'studio-move' }
		);
		void f.leader.tick();
		await vi.waitFor(() => expect(posted).toBe(true));
		timeout.mockImplementation(() => AbortSignal.abort()); // the wait for the receipt runs out at once
		await expect(f.leader.cancel(rec.id)).rejects.toMatchObject({
			translation: { key: 'activity.stopNotConfirmed' }
		});
		timeout.mockRestore();
		refuse();
		await vi.waitFor(() => expect(f.store.get(rec.id)?.state).not.toBe('submitting'));
		expect(f.store.get(rec.id)?.state).toBe('canceled'); // a reload must not send it again
	} finally {
		timeout.mockRestore();
		f.close();
	}
});

test('a leader that has not read a job never confirms a Stop of it', async () => {
	const f = await twoTabs(''); // no key: the job waits
	try {
		const rec = await f.leader.enqueue(
			{ method: 'POST', path: '/animate-with-skeleton-v3', body: { seed: 7 } },
			{ tag: 'studio-move' }
		);
		await vi.waitFor(() =>
			expect(f.follower.snapshot().jobs.find((r) => r.id === rec.id)?.state).toBe('queued')
		);
		// The leader has not read the record yet, and the follower cannot save its cancel.
		const leader = f.leader as unknown as { recs: Map<string, JobRec>; deps: Deps };
		leader.recs.delete(rec.id);
		leader.deps.get = async () => undefined;
		(f.follower as unknown as { deps: Deps }).deps.transition = async () => {
			throw new Error('IndexedDB unavailable');
		};
		await expect(f.follower.cancel(rec.id)).rejects.toMatchObject({
			translation: { key: 'activity.stopNotConfirmed' }
		});
	} finally {
		f.close();
	}
});

test('a Stop that arrives while the job is being sent stops it once PixelLab accepts it', async () => {
	const f = await twoTabs('leader-key');
	try {
		const deps = (f.leader as unknown as { deps: Deps }).deps,
			api = deps.api;
		let accept!: () => void;
		const accepted = new Promise<void>((resolve) => (accept = resolve));
		deps.api = async <T>(key: string, method: string, ...rest: unknown[]): Promise<T> => {
			if (method === 'POST') await accepted;
			return (api as (...args: unknown[]) => Promise<T>)(key, method, ...rest);
		};
		const rec = await f.leader.enqueue(
			{ method: 'POST', path: '/animate-with-skeleton-v3', body: { seed: 5 } },
			{ tag: 'studio-move' }
		);
		void f.leader.tick();
		await vi.waitFor(() =>
			expect(f.follower.snapshot().jobs.find((r) => r.id === rec.id)?.state).toBe('submitting')
		);
		const stop = f.follower.cancel(rec.id);
		accept();
		await stop;
		await vi.waitFor(() => expect(f.store.get(rec.id)?.state).toBe('canceled'));
		expect(f.deletes).toEqual(['leader:leader-key']);
	} finally {
		f.close();
	}
});

test('a leader holding a paid result it has not saved keeps leading when another tab asks for a handoff', async () => {
	for (const holding of [false, true]) {
		const f = await twoTabs('leader-key');
		try {
			expect(f.leader.role).toBe('leader');
			if (holding) (f.leader as unknown as { held: Map<string, unknown> }).held.set('job-1', {});
			f.follower.setKey('follower-key');
			f.follower.requestHandoff();
			await new Promise((resolve) => setTimeout(resolve, 300));
			f.follower.requestHandoff(false);
			// Without unsaved results the idle leader hands over; with them it keeps leading until they are saved.
			expect(f.leader.role).toBe(holding ? 'leader' : 'follower');
		} finally {
			f.close();
		}
	}
});

test('a capacity broadcast updates only the published capacity, never the key, role or pause', async () => {
	const f = await twoTabs('leader-key');
	const raw = new BroadcastChannel(f.channel);
	try {
		f.follower.setKey('follower-key');
		const seen: Record<string, unknown>[] = [];
		f.follower.subscribe((state) =>
			seen.push({
				concurrency: state.concurrency,
				current: state.current,
				capacityPlan: state.capacityPlan,
				capacityRetryAt: state.capacityRetryAt,
				key: f.follower.key,
				role: f.follower.role,
				paused: state.paused
			})
		);
		raw.postMessage({
			capacity: {
				concurrency: 4,
				current: 2,
				capacityPlan: 'Tier 1',
				capacityRetryAt: 5,
				key: 'injected',
				role: 'leader',
				paused: 'auth'
			}
		});
		// The leader keeps publishing its own capacity: look at the follower when it applies this message.
		await vi.waitFor(() => expect(seen.some((state) => state.concurrency === 4)).toBe(true));
		expect(seen.find((state) => state.concurrency === 4)).toEqual({
			concurrency: 4,
			current: 2,
			capacityPlan: 'Tier 1',
			capacityRetryAt: 5,
			key: 'follower-key',
			role: 'follower',
			paused: null
		});
	} finally {
		raw.close();
		f.close();
	}
});

test('a keyless leader steps back before it re-reads the ledger for a connected tab', async () => {
	const f = await twoTabs('');
	const raw = new BroadcastChannel(f.channel);
	const roles: string[] = [];
	const read = f.leader.sync.bind(f.leader);
	f.leader.sync = async () => {
		roles.push(f.leader.role);
		return read();
	};
	try {
		raw.postMessage({ keyReady: true });
		await vi.waitFor(() => expect(roles.length).toBeGreaterThan(0));
		expect(roles[0]).toBe('follower');
	} finally {
		raw.close();
		f.close();
	}
});
