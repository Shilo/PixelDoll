import { beforeEach, expect, test, vi } from 'vitest';
import type { Engine } from '../../src/lib/store/manifest.ts';
import { zipOptionsFor } from '../../src/studio/automation/exportOptions.ts';
import type { CharacterZipOptions } from '../../src/studio/download.svelte.ts';

const manifest = vi.hoisted(() => ({
	rig: {
		baseItem: 'body',
		directions: [{ id: 'south' }],
		animations: [
			{ id: 'default', kind: 'state', frames: [] },
			{ id: 'walk', frames: [] },
			{ id: 'slash', exportId: 'Attack', frames: [] }
		]
	},
	items: []
}));
const get = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/store/db.ts', () => ({ get }));
vi.mock('../../src/studio/state.svelte.ts', () => ({ doc: { id: '' }, store: {} }));
vi.mock('../../src/lib/export/rpg-maker.ts', () => ({
	walkMoves: (m: typeof manifest) => m.rig.animations.filter(({ id }) => id === 'walk')
}));

beforeEach(() => {
	get.mockReset();
	get.mockResolvedValue({ manifest });
});

test('export options map clip ids to playback names and refuse what the engine or character lacks', async () => {
	expect(
		await zipOptionsFor('saved', 'rpg-maker', {
			playOnce: ['slash', 'default'],
			rpgMakerWalk: 'walk'
		})
	).toEqual({ playOnce: ['attack', 'standing'], rpgMakerWalk: 'walk' });
	expect(await zipOptionsFor('saved', 'phaser', { actionLayers: true })).toEqual({
		actionLayers: true
	});
	const refusals: [Engine, CharacterZipOptions, string][] = [
		['generic', { playOnce: ['missing'] }, 'not_found'],
		['aseprite', { actionLayers: true }, 'invalid'],
		['godot', { rpgMakerWalk: 'walk' }, 'invalid'],
		['rpg-maker', { rpgMakerWalk: 'slash' }, 'not_found'],
		['rpg-maker', { mirroredFrames: true }, 'invalid']
	];
	for (const [engine, options, code] of refusals)
		await expect(zipOptionsFor('saved', engine, options)).rejects.toMatchObject({ code });
	// Plain file options need no character read.
	get.mockClear();
	expect(await zipOptionsFor('saved', 'generic', { includeEditable: false })).toEqual({
		includeEditable: false
	});
	expect(get).not.toHaveBeenCalled();
});
