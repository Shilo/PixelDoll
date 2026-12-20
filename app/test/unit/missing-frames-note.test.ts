import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { loadFixture } from '../../src/lib/compose/fixture.ts';
import { itemFrameGaps, missingFramesNote, shownMissingNote } from '../../src/studio/model.ts';
import { folderExportFixture } from './export-folder-fixture.ts';

test('missing frames read as one short warning for the tile and menu', async () => {
	const { manifest: m } = await loadFixture(
		async (path) =>
			new Uint8Array(await readFile(new URL(`../../public/fixtures/s2/${path}`, import.meta.url)))
	);
	const notes = Object.fromEntries(m.items.map((it) => [it.id, missingFramesNote(m, it)]));
	// The demo's wizard hat has no north walk, so no north Standing either, and no (south-only) cross punch; every other
	// item is complete.
	expect(notes.hat_wizard).toEqual({
		key: 'studioModel.coverage.severalMoves',
		vars: { count: 3 }
	});
	expect(Object.values(notes).filter(Boolean)).toHaveLength(1);
	// With only its Walk move left, the note names that move.
	const walkOnly = {
		...m,
		rig: { ...m.rig, animations: m.rig.animations.filter((a) => a.id === 'walk') }
	};
	expect(
		missingFramesNote(
			walkOnly,
			m.items.find((i) => i.id === 'hat_wizard')!
		)
	).toEqual({ key: 'studioModel.coverage.oneMove', vars: { move: 'Walk' } });
});

test('an item with no frames at all in a move says it was not made for it, not that some frames are missing', async () => {
	const { manifest: m } = await loadFixture(
		async (path) =>
			new Uint8Array(await readFile(new URL(`../../public/fixtures/s2/${path}`, import.meta.url)))
	);
	const walkOnly = {
			...m,
			rig: { ...m.rig, animations: m.rig.animations.filter((a) => a.id === 'walk') }
		},
		hat = structuredClone(m.items.find((i) => i.id === 'hat_wizard')!);
	// As Keep without moves leaves it: every walk frame dropped.
	for (const layer of hat.layers) delete layer.cells?.walk;
	expect(missingFramesNote(walkOnly, hat)).toEqual({
		key: 'studioModel.coverage.notMade',
		vars: { move: 'Walk' }
	});
});

test('a covered facing still warns when its own layer has a gap', async () => {
	const project = await folderExportFixture();
	const { items, rig } = project.manifest;
	rig.animations = rig.animations.filter(({ id }) => id === 'walk');
	rig.directions.find(({ id }) => id === 'west')!.mirrorOf = 'east';
	const hat = items.find(({ id }) => id === 'hat')!;
	hat.layers[0].id = 'fg';
	const west = [null, null, null];
	const layer = {
		...hat.layers[0],
		id: 'bg' as const,
		role: 'bg' as const,
		cells: {
			walk: { south: [null, null, null], north: [null, null, null], east: [null, null, null], west }
		}
	};
	hat.layers.push(layer);
	// Fully transparent, covered layers are valid until one cell goes missing in West's own row.
	expect(shownMissingNote(project, hat)).toBe('');
	delete west[1];
	expect(shownMissingNote({ ...project }, hat)).toEqual({
		key: 'studioModel.coverage.oneMove',
		vars: { move: 'Walk' }
	});
	expect(itemFrameGaps(project, hat)).toEqual([
		{ clip: 'walk', direction: 'west', missing: 1, count: 3 }
	]);
});

test('a source layer gap is reported once for its mirror and only where the body can play', async () => {
	const project = await folderExportFixture();
	const { rig, items } = project.manifest;
	rig.animations = rig.animations.filter(({ id }) => id === 'walk');
	rig.directions.find(({ id }) => id === 'west')!.mirrorOf = 'east';
	const body = items.find(({ id }) => id === rig.baseItem)!;
	delete body.layers[0].cells!.walk.north;
	const hat = items.find(({ id }) => id === 'hat')!;
	hat.layers[0].id = 'fg';
	const layer = {
		...hat.layers[0],
		id: 'bg' as const,
		role: 'bg' as const,
		cells: { walk: { south: [null, null, null], north: [], east: [null, null, null] } }
	};
	delete layer.cells.walk.east[1];
	delete hat.layers[0].cells!.walk.west;
	hat.layers.push(layer);
	expect(itemFrameGaps(project, hat)).toEqual([
		{ clip: 'walk', direction: 'east', missing: 1, count: 3 }
	]);
});
