// Every bundled character has the Standing state (DEFAULT_MOVE) a created character has: the first clip, one cell, with
// body and item art in every drawn facing, so the demo, its copies and new characters share one structure.
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { loadFixture } from '../../src/lib/compose/fixture.ts';
import { cellImg } from '../../src/lib/compose/compose.ts';
import { flipH } from '../../src/lib/rig/mirror.ts';
import { retainMoves } from '../../src/lib/rig/moves.ts';
import { cellHash, DEFAULT_MOVE, defaultMs, playlist } from '../../src/lib/rig/rig.ts';

const open = (name: string) =>
	loadFixture((path) => readFile(`public/fixtures/${name}/${path}`).then((b) => new Uint8Array(b)));

it.each(['s2', 'griffin'])(
	'the %s demo stores body mirrors and keeps its hash on recompute',
	async (name) => {
		const project = await open(name);
		const { manifest } = project;
		const { rig, items } = manifest;
		const retained = await retainMoves(manifest, new Set(rig.animations.map(({ id }) => id)));
		expect(retained.rig.baseHash).toBe(rig.baseHash);

		const body = items.find(({ id }) => id === rig.baseItem)!.layers[0];
		for (const { id, cells } of rig.animations) {
			const mirrored = await Promise.all(
				Array.from({ length: cells }, async (_, frame) => {
					const east = cellImg(project, body, id, 'east', frame);
					return east ? cellHash(flipH(east)) : null;
				})
			);
			expect(body.cells?.[id]?.west).toEqual(mirrored);
		}
	}
);

it.each(['s2', 'griffin'])('the %s demo has a complete Standing state', async (name) => {
	const project = await open(name);
	const { rig, items } = project.manifest;
	expect(rig.animations[0]).toMatchObject({ id: DEFAULT_MOVE, cells: 1, loop: true });
	const drawn = rig.directions.filter((d) => !d.mirrorOf);
	const body = items.find(({ id }) => id === rig.baseItem)!;
	for (const dir of drawn)
		expect(cellImg(project, body.layers[0], DEFAULT_MOVE, dir.id, 0)).toBeTruthy();
	// An item drawn on the first walk frame is drawn standing too, and says so in its coverage.
	for (const item of items)
		for (const dir of drawn)
			if (item.coverage?.includes(`walk/${dir.id}/0`))
				expect(item.coverage).toContain(`${DEFAULT_MOVE}/${dir.id}/0`);
});

it('the Adventurer demo stands as a created character does, on its first walk frame', async () => {
	const project = await open('s2');
	const { rig, items } = project.manifest;
	// Create (freeze.ts buildRig) times a Standing state with defaultMs, as Customize does for a copy.
	expect(rig.animations[0].frames).toEqual(playlist(1, defaultMs(DEFAULT_MOVE)));
	for (const item of items)
		for (const layer of item.layers)
			for (const dir of rig.directions.filter((d) => !d.mirrorOf))
				expect(layer.cells![DEFAULT_MOVE]![dir.id]![0]).toBe(layer.cells!.walk![dir.id]![0]);
});
