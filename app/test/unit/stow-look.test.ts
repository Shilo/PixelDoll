import { beforeEach, expect, test, vi } from 'vitest';
import {
	drawStowedLook,
	runStowedLook,
	saveUnsavedStowedLook,
	stowBusy,
	stowKept,
	stowUnsaved
} from '../../src/studio/stowLook.svelte.ts';
import { stowArtVersion } from '../../src/studio/stowOffer.ts';
import { generateStow } from '../../src/lib/items/stow-generate.ts';
import * as studioState from '../../src/studio/state.svelte.ts';
import { saveStowedLook, store, toast, withKey } from '../../src/studio/state.svelte.ts';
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
		saveStowedLook: vi.fn(async () => undefined),
		toast: vi.fn(),
		// As Studio's withKey: runs at once when connected, else keeps one action for after connecting (a later click
		// replaces it).
		withKey: vi.fn((fn: () => void) => {
			if (app.key) fn();
			else app.pending = fn;
		})
	};
});
// The stored runs, by request hash: what a reload would find.
const stored = vi.hoisted(() => ({ runs: {} as Record<string, unknown> }));
vi.mock('../../src/lib/store/stow-runs.ts', () => ({
	loadStowRuns: async () => stored.runs,
	keepStowRun: async (run: { ticket: { requestHash: string } }) => {
		stored.runs[run.ticket.requestHash] = run;
	},
	dropStowRun: async (hash: string) => {
		delete stored.runs[hash];
	}
}));
vi.mock('../../src/lib/items/stow-generate.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/items/stow-generate.ts')>()),
	generateStow: vi.fn(() => new Promise(() => undefined)),
	planStow: vi.fn(() => ({ gens: 6 })),
	stowSource: vi.fn(() => ({ facings: {} }))
}));

const testApp = (studioState as unknown as { app: { key: string; pending?: () => void } }).app;
beforeEach(() => {
	vi.clearAllMocks();
	testApp.key = '';
	testApp.pending = undefined;
	stored.runs = {};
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
	vi.mocked(generateStow).mockResolvedValueOnce({
		stow: look('new-south', 'new'),
		images: new Map(),
		metrics: {},
		plan: { gens: 6 } as never
	});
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
	stowArtVersion(
		store.project!.manifest,
		store.project!.manifest.items.find((item) => item.id === itemId)
	);
/** A drawing as generateStow sends it: its ticket is kept first. */
const sends = (hash: string, stow: ItemStow) =>
	vi.mocked(generateStow).mockImplementationOnce(async (_project, _item, o) => {
		await o?.keep?.({ requestHash: hash } as Parameters<NonNullable<typeof o.keep>>[0]);
		return drew(stow);
	});
/** saveStowedLook as Studio's: the look is merged with the one saved now. */
const savesOver = (current?: ItemStow) =>
	vi.mocked(saveStowedLook).mockImplementationOnce(async (_project, _item, stow) => {
		if (typeof stow === 'function') stow(current);
	});

test('a run saves the look under the caller’s activity; one canceled with nothing drawn saves none', async () => {
	vi.mocked(generateStow).mockResolvedValueOnce(drew(drawnLook('south')));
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
	vi.mocked(generateStow).mockResolvedValueOnce(drew(undefined, { canceled: true }));
	expect(await runStowedLook('hero', 'axe', 6, version('axe'))).toBe(false);
	expect(saveStowedLook).toHaveBeenCalledTimes(1);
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

test('a drawn look that fails to save is kept, told apart from an earlier one, and saved free', async () => {
	const fail = () =>
		vi.mocked(saveStowedLook).mockRejectedValueOnce(new Error('QuotaExceededError'));
	sends('first', drawnLook('south', 'east'));
	fail();
	await expect(runStowedLook('hero', 'mace', 6, version('mace'))).rejects.toThrow('Quota');
	const first = stowKept('hero', 'mace');
	expect(first).toBeDefined();
	expect(stowUnsaved('hero', 'mace')).toBe(true);
	// A run stopped before sending leaves the same kept look; one that draws and fails again keeps a new one.
	await expect(runStowedLook('hero', 'mace', 5, version('mace'))).rejects.toThrow();
	expect(stowKept('hero', 'mace')).toBe(first);
	sends('second', drawnLook('south'));
	fail();
	await expect(runStowedLook('hero', 'mace', 6, version('mace'))).rejects.toThrow('Quota');
	expect(stowKept('hero', 'mace')).not.toBe(first);
	// Only the newest unsaved look is left for a reload to finish, until it is saved.
	expect(stored.runs).toEqual({
		second: expect.objectContaining({ projectId: 'hero', itemId: 'mace' })
	});
	// The free save sends nothing and clears what was kept.
	savesOver();
	expect(await saveUnsavedStowedLook('hero', 'mace')).toBe(true);
	expect(stored.runs).toEqual({});
	expect(generateStow).toHaveBeenCalledTimes(2);
	expect(stowKept('hero', 'mace')).toBeUndefined();
	expect(await saveUnsavedStowedLook('hero', 'mace')).toBe(false);
});
