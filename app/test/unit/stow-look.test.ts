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
vi.mock('svelte-whisper/svelte', () => ({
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
vi.mock('../../src/lib/items/stow-generate.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/items/stow-generate.ts')>()),
	generateStow: vi.fn(() => new Promise(() => undefined)),
	planStow: vi.fn(() => ({ gens: 6, calls: [] })),
	stowSource: vi.fn(() => ({ facings: {} }))
}));

const testApp = (studioState as unknown as { app: { key: string; pending?: () => void } }).app;
beforeEach(() => {
	vi.clearAllMocks();
	testApp.key = '';
	testApp.pending = undefined;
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

test('two quick Add clicks while connected start one paid run', () => {
	testApp.key = 'connected';
	drawStowedLook('sword', 6);
	drawStowedLook('sword', 6);
	expect(stowBusy('hero', 'sword')).toBe(true);
	expect(withKey).toHaveBeenCalledTimes(1);
	expect(generateStow).toHaveBeenCalledTimes(1);
});

test('two Add clicks before connecting finishes start one paid run', () => {
	// Runs never finish here, so this test uses its own item.
	drawStowedLook('shield', 6, ['north']);
	drawStowedLook('shield', 6, ['north']);
	expect(generateStow).not.toHaveBeenCalled();
	// Connected: the one kept action runs, and a click racing it finds the item busy.
	testApp.pending!();
	testApp.pending!();
	expect(generateStow).toHaveBeenCalledTimes(1);
});

test('a redraw saves against the look saved now, keeping an edit made meanwhile in a facing it could not redraw', async () => {
	const look = (east: string, south = 'old-south'): ItemStow => ({
		target: 'back',
		layer: {
			id: 'stow',
			role: 'stow_back',
			z: 0,
			cells: { default: { south: [south as Sha256], east: [east as Sha256] } }
		},
		provenance: []
	});
	const item = store.project!.manifest.items[2];
	item.stow = look('old-east');
	// The redraw's east call drew nothing; meanwhile the user repainted east in the image editor.
	vi.mocked(generateStow).mockResolvedValueOnce({
		stow: {
			...look('', 'new-south'),
			layer: { ...look('').layer, cells: { default: { south: ['new-south' as Sha256] } } }
		},
		images: new Map(),
		missing: ['east'],
		metrics: {},
		plan: { calls: [], reference: 'south', gens: 6 }
	});
	let saved: ItemStow | undefined;
	vi.mocked(saveStowedLook).mockImplementationOnce(async (_project, _item, stow) => {
		saved = typeof stow === 'function' ? stow(look('edited-east')) : stow;
	});
	testApp.key = 'connected';
	drawStowedLook('bow', 6);
	await vi.waitFor(() => expect(stowBusy('hero', 'bow')).toBe(false));
	expect(saved!.layer.cells).toEqual({ default: { south: ['new-south'], east: ['edited-east'] } });
	// East still has art, so the toast says it was kept, not that it is hidden.
	expect(toast).toHaveBeenCalledWith(
		expect.objectContaining({ key: 'itemPane.stow.keptEarlier' }),
		expect.anything()
	);
	expect(toast).not.toHaveBeenCalledWith(
		expect.objectContaining({ key: 'itemPane.stow.partial' }),
		expect.anything()
	);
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
const drew = (stow: ItemStow | undefined, missing: string[], extra: object = {}) =>
	({
		stow,
		images: new Map(),
		missing,
		metrics: {},
		plan: { calls: [], reference: 'south', gens: 6 },
		...extra
	}) as unknown as Awaited<ReturnType<typeof generateStow>>;
const version = (itemId: string) =>
	stowArtVersion(
		store.project!.manifest,
		store.project!.manifest.items.find((item) => item.id === itemId)
	);
/** saveStowedLook as Studio's: the look is merged with the one saved now. */
const savesOver = (current?: ItemStow) =>
	vi.mocked(saveStowedLook).mockImplementationOnce(async (_project, _item, stow) => {
		if (typeof stow === 'function') stow(current);
	});

test('a run reports the views it saved, left without art and kept, under the caller’s activity', async () => {
	// East drew nothing and has no earlier art; north drew nothing and keeps the art saved before.
	const before = drawnLook('north');
	store.project!.manifest.items.find((item) => item.id === 'axe')!.stow = before;
	vi.mocked(generateStow).mockResolvedValueOnce(drew(drawnLook('south'), ['east', 'north']));
	savesOver(before);
	const run = await runStowedLook('hero', 'axe', 6, version('axe'), undefined, {
		activityScope: 'paid:7'
	});
	expect(run).toEqual({ saved: true, notDrawn: ['east'], keptEarlier: ['north'] });
	expect(generateStow).toHaveBeenCalledWith(
		store.project,
		'axe',
		expect.objectContaining({ dirs: undefined, activityScope: 'paid:7' })
	);
	expect(saveStowedLook).toHaveBeenCalledTimes(1);
	expect(stowBusy('hero', 'axe')).toBe(false);
	expect(stowKept('hero', 'axe')).toBeUndefined();
});

test('a run whose requests could not be queued returns the failure and saves nothing', async () => {
	const failed = new Error('Not enough generations.');
	const heard: unknown[] = [];
	vi.mocked(generateStow).mockResolvedValueOnce(drew(undefined, ['south', 'east'], { failed }));
	const run = await runStowedLook('hero', 'staff', 6, version('staff'), undefined, {
		onQueueFailure: (error) => heard.push(error)
	});
	expect(run).toEqual({ saved: false, notDrawn: [], keptEarlier: [], failed });
	expect(heard).toEqual([failed]);
	expect(saveStowedLook).not.toHaveBeenCalled();
	expect(stowUnsaved('hero', 'staff')).toBe(false);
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
	vi.mocked(generateStow).mockResolvedValueOnce(drew(drawnLook('south', 'east'), []));
	fail();
	await expect(runStowedLook('hero', 'mace', 6, version('mace'))).rejects.toThrow('Quota');
	const first = stowKept('hero', 'mace');
	expect(first).toBeDefined();
	expect(stowUnsaved('hero', 'mace')).toBe(true);
	// A run stopped before sending leaves the same kept look; one that draws and fails again keeps a new one.
	await expect(runStowedLook('hero', 'mace', 5, version('mace'))).rejects.toThrow();
	expect(stowKept('hero', 'mace')).toBe(first);
	vi.mocked(generateStow).mockResolvedValueOnce(drew(drawnLook('south'), ['east']));
	fail();
	await expect(runStowedLook('hero', 'mace', 6, version('mace'))).rejects.toThrow('Quota');
	expect(stowKept('hero', 'mace')).not.toBe(first);
	// The free save sends nothing and clears what was kept.
	savesOver();
	expect(await saveUnsavedStowedLook('hero', 'mace')).toEqual({
		saved: true,
		notDrawn: ['east'],
		keptEarlier: []
	});
	expect(generateStow).toHaveBeenCalledTimes(2);
	expect(stowKept('hero', 'mace')).toBeUndefined();
	expect(await saveUnsavedStowedLook('hero', 'mace')).toBe(false);
});
