import { beforeEach, expect, test, vi } from 'vitest';
import { drawStowedLook, stowBusy } from '../../src/studio/stowLook.svelte.ts';
import { generateStow } from '../../src/lib/items/stow-generate.ts';
import * as studioState from '../../src/studio/state.svelte.ts';
import { saveStowedLook, store, toast, withKey } from '../../src/studio/state.svelte.ts';
import type { ItemStow, Project, Sha256 } from '../../src/lib/store/manifest.ts';

// The module's runes as plain values (no Svelte compiler here), before it is imported.
vi.hoisted(() => {
	const identity = <T>(value: T) => value;
	vi.stubGlobal('$state', Object.assign(identity, { raw: identity }));
});
vi.mock('svelte-whisper', () => ({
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
				{ id: 'bow', name: 'Bow', layers: [], provenance: [] }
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
