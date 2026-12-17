import { beforeEach, expect, test, vi } from 'vitest';
import {
	discardStowedLook,
	drawStowedLook,
	recoverStowedLooks,
	runStowedLook,
	saveUnsavedStowedLook,
	stowBusy,
	stowKept,
	stowUnsaved
} from '../../src/studio/stowLook.svelte.ts';
import { mergeStow, stowOffer, stowVersion } from '../../src/studio/stowOffer.ts';
import { finishSentStow, generateStow } from '../../src/lib/items/stow-generate.ts';
import * as studioState from '../../src/studio/state.svelte.ts';
import {
	refreshCharacter,
	saveStowedLook,
	store,
	toast,
	withKey
} from '../../src/studio/state.svelte.ts';
import type { StowRun } from '../../src/lib/store/stow-runs.ts';
import type { ItemStow, Project, Sha256 } from '../../src/lib/store/manifest.ts';

// The module's runes as plain values (no Svelte compiler here), before it is imported.
vi.hoisted(() => {
	const identity = <T>(value: T) => value;
	vi.stubGlobal('$state', Object.assign(identity, { raw: identity }));
});
vi.mock('whisper-i18n/svelte', () => ({
	t: (key: string) => key,
	formatNumber: String,
	getLocale: () => 'en'
}));
vi.mock('../../src/studio/state.svelte.ts', () => {
	const app = { key: '', pending: undefined as (() => void) | undefined };
	return {
		app,
		doc: { id: 'hero' },
		store: { project: null },
		generationPurchase: vi.fn(() => ({})),
		refreshCharacter: vi.fn(async () => undefined),
		// As Studio's: the write that saves a drawing ends its stored run.
		saveStowedLook: vi.fn(async (...args: unknown[]) => {
			const run = args[6] as StowRun | undefined;
			if (run) await (await import('../../src/lib/store/stow-runs.ts')).dropStowRun(run);
		}),
		toast: vi.fn(),
		// As Studio's withKey: runs at once when connected, else keeps one action for after connecting (a later click
		// replaces it).
		withKey: vi.fn((fn: () => void) => {
			if (app.key) fn();
			else app.pending = fn;
		})
	};
});
// What is stored: the runs a reload would find, the ledger, and the character as another tab may have saved it.
const stored = vi.hoisted(() => ({
	record: undefined as unknown,
	jobs: [] as { id: string; requestHash: string; activityScope: string; state: string }[],
	project: undefined as unknown
}));
const storedRuns = () => Object.keys((stored.record as { runs?: object } | undefined)?.runs ?? {});
vi.mock('../../src/lib/store/db.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/store/db.ts')>()),
	get: async () => structuredClone(stored.record),
	all: async () => stored.jobs,
	update: async (_store: string, _key: string, edit: (saved: unknown) => unknown) =>
		(stored.record = structuredClone(edit(structuredClone(stored.record))))
}));
vi.mock('../../src/lib/store/project.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/store/project.ts')>()),
	loadProject: async () => ({ project: stored.project ?? store.project })
}));
vi.mock('../../src/lib/pixellab/queue.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/pixellab/queue.ts')>()),
	queue: {
		subscribe: () => () => {},
		snapshot: () => ({ jobs: [] }),
		settled: async (id: string) => stored.jobs.find((job) => job.id === id)
	}
}));
vi.mock('../../src/lib/items/stow-generate.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/items/stow-generate.ts')>()),
	generateStow: vi.fn(() => new Promise(() => undefined)),
	finishSentStow: vi.fn(),
	planStow: vi.fn(() => ({ gens: 6 })),
	stowSource: vi.fn(() => ({ facings: {} }))
}));

const testApp = (studioState as unknown as { app: { key: string; pending?: () => void } }).app;
beforeEach(() => {
	vi.clearAllMocks();
	vi.stubGlobal('navigator', {
		locks: { request: async (_: string, __: object, work: (lock: object) => unknown) => work({}) }
	});
	testApp.key = '';
	testApp.pending = undefined;
	stored.record = undefined;
	stored.jobs = [];
	stored.project = undefined;
	store.project = {
		manifest: {
			rig: { directions: [{ id: 'south' }, { id: 'east' }], animations: [] },
			items: [
				{ id: 'sword', name: 'Sword', layers: [], provenance: [] },
				{ id: 'shield', name: 'Shield', layers: [], provenance: [] },
				{ id: 'bow', name: 'Bow', layers: [], provenance: [] },
				...['axe', 'staff', 'dagger', 'mace'].map((id) => ({
					id,
					name: id,
					layers: [],
					provenance: []
				}))
			]
		}
	} as unknown as Project;
});

test('two quick Add clicks while connected start one paid run', async () => {
	testApp.key = 'connected';
	drawStowedLook('sword', 6);
	drawStowedLook('sword', 6);
	expect(stowBusy('hero', 'sword')).toBe(true);
	expect(withKey).toHaveBeenCalledTimes(1);
	await vi.waitFor(() => expect(generateStow).toHaveBeenCalledTimes(1));
});

test('two Add clicks before connecting finishes start one paid run', async () => {
	// Runs never finish here, so this test uses its own item.
	drawStowedLook('shield', 6);
	drawStowedLook('shield', 6);
	expect(generateStow).not.toHaveBeenCalled();
	// Connected: the one kept action runs, and a click racing it finds the item busy.
	testApp.pending!();
	testApp.pending!();
	await vi.waitFor(() => expect(generateStow).toHaveBeenCalledTimes(1));
});

test('a redraw replaces the look saved now whole, keeping its receipts', async () => {
	const receipt = (jobId: string) => ({ endpoint: '/edit-image-pro-flash', jobId, produced: [] });
	const look = (south: string, jobId: string): ItemStow => ({
		target: 'back',
		layer: {
			id: 'stow',
			role: 'stow_back',
			z: 0,
			cells: { default: { south: [south as Sha256] } }
		},
		provenance: [receipt(jobId) as unknown as ItemStow['provenance'][number]]
	});
	const item = store.project!.manifest.items[2];
	item.stow = look('old-south', 'old');
	// Meanwhile another tab saved a newer look.
	sends('bow', drew(look('new-south', 'new')));
	let saved: ItemStow | undefined;
	vi.mocked(saveStowedLook).mockImplementationOnce(async (_project, _item, stow) => {
		saved = typeof stow === 'function' ? stow(look('edited-south', 'meanwhile')) : stow;
	});
	testApp.key = 'connected';
	drawStowedLook('bow', 6);
	await vi.waitFor(() => expect(stowBusy('hero', 'bow')).toBe(false));
	expect(saved!.layer.cells).toEqual({ default: { south: ['new-south'] } });
	expect(saved!.provenance.map((r) => [r.jobId, r.replaced])).toEqual([
		['meanwhile', true],
		['new', undefined]
	]);
	expect(toast).not.toHaveBeenCalled();
});

// An AI app's paid start runs the same code (runStowedLook), and reads its result.
const drawnLook = (...dirs: string[]): ItemStow => ({
	target: 'back',
	layer: {
		id: 'stow',
		role: 'stow_back',
		z: 0,
		cells: { default: Object.fromEntries(dirs.map((dir) => [dir, [`new-${dir}` as Sha256]])) }
	},
	provenance: []
});
const drew = (stow: ItemStow | undefined, extra: object = {}) =>
	({
		stow,
		images: new Map(),
		metrics: {},
		plan: { reference: 'south', gens: 6 },
		...extra
	}) as unknown as Awaited<ReturnType<typeof generateStow>>;
const version = (itemId: string) =>
	stowVersion(
		store.project!.manifest,
		store.project!.manifest.items.find((item) => item.id === itemId)
	);
type Drawn = Awaited<ReturnType<typeof generateStow>>;
/** A drawing as generateStow sends it: its ticket is kept first, then the ledger has its request. */
const sends = (scope: string, drawn: Drawn) =>
	vi.mocked(generateStow).mockImplementationOnce(async (_project, _item, o) => {
		await o?.keep?.({ scope, requestHash: 'same' } as Parameters<NonNullable<typeof o.keep>>[0]);
		stored.jobs.push({ id: scope, requestHash: 'same', activityScope: scope, state: 'done' });
		return drawn;
	});

test('a run saves the look under the caller’s activity; one canceled with nothing drawn saves none', async () => {
	sends('axe-1', drew(drawnLook('south')));
	const activity = { activityScope: 'paid:7' };
	expect(await runStowedLook('hero', 'axe', 6, version('axe'), activity)).toBe(true);
	expect(generateStow).toHaveBeenCalledWith(
		store.project,
		'axe',
		expect.objectContaining(activity)
	);
	expect(saveStowedLook).toHaveBeenCalledTimes(1);
	expect(stowBusy('hero', 'axe')).toBe(false);
	expect(stowKept('hero', 'axe')).toBeUndefined();
	sends('axe-2', drew(undefined, { canceled: true }));
	expect(await runStowedLook('hero', 'axe', 6, version('axe'))).toBe(false);
	expect(saveStowedLook).toHaveBeenCalledTimes(1);
});

test.each([
	['nothingDrawn', {}],
	['unconfirmed', { unconfirmed: true }]
])('a drawing without a look (%s) leaves nothing to save', async (key, extra) => {
	sends('axe-3', drew(undefined, extra));
	await expect(runStowedLook('hero', 'axe', 6, version('axe'))).rejects.toMatchObject({
		translation: { key: `itemPane.stow.errors.${key}` }
	});
	expect(storedRuns()).toEqual([]);
	expect(stowUnsaved('hero', 'axe')).toBe(false);
});

test('a run whose request could not be queued throws and saves nothing', async () => {
	vi.mocked(generateStow).mockRejectedValueOnce(new Error('Not enough generations.'));
	await expect(runStowedLook('hero', 'staff', 6, version('staff'))).rejects.toThrow('Not enough');
	expect(saveStowedLook).not.toHaveBeenCalled();
	expect(stowUnsaved('hero', 'staff')).toBe(false);
	expect(stowBusy('hero', 'staff')).toBe(false);
});

test('a price or art that changed stops a run before anything is sent', async () => {
	await expect(runStowedLook('hero', 'dagger', 5, version('dagger'))).rejects.toMatchObject({
		translation: { key: 'itemPane.stow.errors.changed' }
	});
	await expect(runStowedLook('hero', 'dagger', 6, 'earlier art')).rejects.toMatchObject({
		translation: { key: 'itemPane.stow.errors.changed' }
	});
	await expect(runStowedLook('another', 'dagger', 6, version('dagger'))).rejects.toMatchObject({
		translation: { key: 'itemPane.stow.errors.characterChanged' }
	});
	expect(generateStow).not.toHaveBeenCalled();
	expect(stowKept('hero', 'dagger')).toBeUndefined();
	expect(stowBusy('hero', 'dagger')).toBe(false);
});

test('a drawn look that fails to save is kept, blocks another purchase, and is saved free', async () => {
	sends('first', drew(drawnLook('south', 'east')));
	vi.mocked(saveStowedLook).mockRejectedValueOnce(new Error('QuotaExceededError'));
	await expect(runStowedLook('hero', 'mace', 6, version('mace'))).rejects.toThrow('Quota');
	const run = stowKept('hero', 'mace')!;
	expect(run.ticket.scope).toBe('first');
	// Paid art is never silently replaced by another purchase.
	await expect(runStowedLook('hero', 'mace', 6, version('mace'))).rejects.toMatchObject({
		translation: { key: 'itemPane.stow.errors.unfinished' }
	});
	expect(generateStow).toHaveBeenCalledTimes(1);
	expect(storedRuns()).toEqual(['first']);
	// The free save builds the look from the ledger, for the art it was ordered for, and sends nothing.
	vi.mocked(finishSentStow).mockResolvedValueOnce(drew(drawnLook('south', 'east')));
	expect(await saveUnsavedStowedLook(run)).toBe(true);
	expect(vi.mocked(saveStowedLook).mock.lastCall![5]).toBe(run.drawnFrom);
	expect(storedRuns()).toEqual([]);
	expect(stowKept('hero', 'mace')).toBeUndefined();
	expect(await saveUnsavedStowedLook(run)).toBe(false);
	expect(generateStow).toHaveBeenCalledTimes(1);
});

test('a kept look whose item changed is saved over what was shown, or discarded by name', async () => {
	const conflict = async (scope: string) => {
		sends(scope, drew(drawnLook('south')));
		vi.mocked(saveStowedLook).mockRejectedValueOnce(new Error('changed'));
		await expect(runStowedLook('hero', 'mace', 6, version('mace'))).rejects.toThrow('changed');
		return stowKept('hero', 'mace')!;
	};
	const first = await conflict('first');
	vi.mocked(finishSentStow).mockResolvedValueOnce(drew(drawnLook('south')));
	expect(await saveUnsavedStowedLook(first, 'as shown now')).toBe(true);
	expect(vi.mocked(saveStowedLook).mock.lastCall![5]).toBe('as shown now');
	// A stale choice about the first drawing never touches the second.
	const second = await conflict('second');
	expect(await discardStowedLook(first)).toBe(false);
	expect(refreshCharacter).toHaveBeenCalledWith('hero');
	expect(stowKept('hero', 'mace')).toBe(second);
	expect(storedRuns()).toEqual(['second']);
	expect(await discardStowedLook(second)).toBe(true);
	expect(storedRuns()).toEqual([]);
	expect(stowUnsaved('hero', 'mace')).toBe(false);
});

test('a stale tab buys nothing while another tab’s drawing is unsaved', async () => {
	stored.record = {
		id: 'studio-stow',
		runs: {
			other: {
				projectId: 'hero',
				itemId: 'dagger',
				drawnFrom: version('dagger'),
				ticket: { scope: 'other', requestHash: 'same' }
			}
		}
	};
	// The same request hash under another scope is another purchase, never this one.
	stored.jobs = [
		{ id: 'copied', requestHash: 'same', activityScope: 'elsewhere', state: 'done' },
		{ id: 'theirs', requestHash: 'same', activityScope: 'other', state: 'done' }
	];
	vi.mocked(finishSentStow).mockResolvedValueOnce(drew(drawnLook('south')));
	await expect(runStowedLook('hero', 'dagger', 6, version('dagger'))).rejects.toMatchObject({
		translation: { key: 'itemPane.stow.errors.unfinished' }
	});
	// The paid one is finished instead, from its own record.
	await vi.waitFor(() => expect(storedRuns()).toEqual([]));
	expect(vi.mocked(finishSentStow).mock.lastCall![3]).toMatchObject({ id: 'theirs' });
	expect(saveStowedLook).toHaveBeenCalledTimes(1);
	expect(generateStow).not.toHaveBeenCalled();
});

test('without Web Locks nothing is offered or bought: two tabs could both pay', async () => {
	vi.stubGlobal('navigator', {});
	const locksRequired = { key: 'itemPane.stow.errors.locksRequired' };
	expect(stowOffer(store.project!, 'staff')).toMatchObject({ error: locksRequired });
	await expect(runStowedLook('hero', 'staff', 6, version('staff'))).rejects.toMatchObject({
		translation: locksRequired
	});
	expect(generateStow).not.toHaveBeenCalled();
	expect(storedRuns()).toEqual([]);
});

test('without Web Locks an unfinished drawing stays as it is, and the user hears why', async () => {
	vi.stubGlobal('navigator', {});
	const run = {
		projectId: 'hero',
		itemId: 'staff',
		drawnFrom: version('staff'),
		ticket: { scope: 'staff', requestHash: 'same' }
	} as StowRun;
	stored.record = { id: 'studio-stow', runs: { staff: run } };
	stored.jobs = [{ id: 'staff', requestHash: 'same', activityScope: 'staff', state: 'done' }];
	const locksRequired = { key: 'itemPane.stow.errors.locksRequired' };
	await recoverStowedLooks();
	await vi.waitFor(() =>
		expect(toast).toHaveBeenCalledWith(expect.objectContaining(locksRequired), { tone: 'warning' })
	);
	for (const settle of [saveUnsavedStowedLook, discardStowedLook])
		await expect(settle(run)).rejects.toMatchObject({ translation: locksRequired });
	expect(storedRuns()).toEqual(['staff']);
	expect(finishSentStow).not.toHaveBeenCalled();
	expect(saveStowedLook).not.toHaveBeenCalled();
});

test('a stale tab buys nothing once another tab saved a look: it shows that look first', async () => {
	stored.project = structuredClone(store.project);
	(stored.project as Project).manifest.items.find(({ id }) => id === 'staff')!.stow =
		drawnLook('south');
	await expect(runStowedLook('hero', 'staff', 6, version('staff'))).rejects.toMatchObject({
		translation: { key: 'itemPane.stow.errors.changed' }
	});
	expect(refreshCharacter).toHaveBeenCalledWith('hero');
	expect(generateStow).not.toHaveBeenCalled();
});

test('a reload says a lost drawing may have been charged, and drops an order never sent', async () => {
	const run = (itemId: string) => ({
		projectId: 'hero',
		itemId,
		drawnFrom: version(itemId),
		ticket: { scope: itemId, requestHash: 'same' }
	});
	stored.record = { id: 'studio-stow', runs: { axe: run('axe'), staff: run('staff') } };
	stored.jobs = [{ id: 'axe', requestHash: 'same', activityScope: 'axe', state: 'lost' }];
	vi.mocked(finishSentStow).mockResolvedValueOnce(drew(undefined, { unconfirmed: true }));
	await recoverStowedLooks();
	await vi.waitFor(() => expect(storedRuns()).toEqual([]));
	await vi.waitFor(() => expect(toast).toHaveBeenCalledTimes(1));
	expect(vi.mocked(toast).mock.lastCall![0]).toMatchObject({
		key: 'itemPane.stow.errors.unconfirmed'
	});
	expect(generateStow).not.toHaveBeenCalled();
});

test.each([
	['closed before saving it', false],
	['saved it', true]
])('a reload waits for the tab drawing a look, which then %s', async (_, saved) => {
	// The other tab holds the lock: a request that does not wait gets none, one that waits runs on its release.
	let release!: () => void;
	const held = new Promise<void>((done) => (release = done));
	vi.stubGlobal('navigator', {
		locks: {
			request: async (
				_name: string,
				{ ifAvailable }: { ifAvailable?: boolean },
				work: (lock: object | null) => unknown
			) => (ifAvailable ? work(null) : held.then(() => work({})))
		}
	});
	const runs = {
		axe: {
			projectId: 'hero',
			itemId: 'axe',
			drawnFrom: version('axe'),
			ticket: { scope: 'axe', requestHash: 'same' }
		}
	};
	stored.record = { id: 'studio-stow', runs };
	stored.jobs = [{ id: 'axe', requestHash: 'same', activityScope: 'axe', state: 'done' }];
	vi.mocked(finishSentStow).mockResolvedValue(drew(drawnLook('south')));
	await recoverStowedLooks();
	await new Promise((done) => setTimeout(done, 10));
	expect(finishSentStow).not.toHaveBeenCalled();
	expect(storedRuns()).toEqual(['axe']);
	if (saved) stored.record = { id: 'studio-stow', runs: {} };
	release();
	if (saved) await vi.waitFor(() => expect(refreshCharacter).toHaveBeenCalledWith('hero'));
	else await vi.waitFor(() => expect(storedRuns()).toEqual([]));
	expect(saveStowedLook).toHaveBeenCalledTimes(saved ? 0 : 1);
	expect(toast).not.toHaveBeenCalled();
});

test('the same purchase is never merged twice, a same-hash one of another job is', () => {
	const bought = (jobId: string): ItemStow => ({
		...drawnLook('south'),
		provenance: [{ requestHash: 'sha256:same', jobId } as unknown as ItemStow['provenance'][number]]
	});
	const saved = bought('job-1');
	expect(mergeStow(saved, bought('job-1'))).toBe(saved);
	expect(mergeStow(saved, bought('job-2')).provenance).toHaveLength(2);
});
