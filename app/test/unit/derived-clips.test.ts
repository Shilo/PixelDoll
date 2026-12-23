// An attack or jump made from a walk's own frames (derivedClips.ts) picks its poses by time, so a walk's frame count, start
// pose and frame timing never change which poses play, and exports ship it as an ordinary clip over the same artwork.
import { expect, test } from 'vitest';
import {
	addDerivedClips,
	CLIP_RECIPES,
	deriveClip,
	derivedClipId,
	parseDerivedClipId,
	sourceFrames
} from '../../src/lib/rig/derivedClips.ts';
import { FLIGHT_SECONDS } from '../../src/studio/experience/jump.ts';
import type { Keypoint, Manifest, Project, RigAnimation } from '../../src/lib/store/manifest.ts';
import { buildExport } from '../../src/lib/export/build.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { cellHash } from '../../src/lib/rig/rig.ts';
import { unzip } from '../../src/lib/store/zip.ts';
import { exportOptions, folderExportFixture } from './export-folder-fixture.ts';

/** Ankles whose left foot leads the right by `lead` (a share of the cell) along the view's facing. */
const ankles = (forward: [number, number], leads: number[]): Keypoint[][] =>
	leads.map((lead) => [
		{ label: 'LEFT LEG', x: 0.5 + (forward[0] * lead) / 2, y: 0.85 + (forward[1] * lead) / 2 },
		{ label: 'RIGHT LEG', x: 0.5 - (forward[0] * lead) / 2, y: 0.85 - (forward[1] * lead) / 2 }
	]);

/** The fixture with its walk replaced by `leads.length` cells played in `order` (cell indexes) for `ms` each. */
async function walking(leads: number[], order = leads.map((_, i) => i), ms = order.map(() => 100)) {
	const project: Project = await folderExportFixture();
	const { rig, items } = project.manifest;
	rig.directions = [
		{ id: 'south' },
		{ id: 'east' },
		{ id: 'north' },
		{ id: 'west', mirrorOf: 'east' }
	];
	const walk = rig.animations.find((a) => a.id === 'walk')!;
	walk.cells = leads.length;
	walk.frames = order.map((cell, i) => ({ cell, ms: ms[i] }));
	const reference = Object.values(items[0].layers[0].cells!.rest)[0]![0]!;
	walk.sources = {
		east: { route: 'skeleton-v3', reference, provenance: [], keypoints: ankles([1, 0], leads) },
		south: { route: 'skeleton-v3', reference, provenance: [], keypoints: ankles([0, 1], leads) }
	};
	for (const item of items) {
		const cells = item.layers[0].cells!;
		const [first] = cells.rest.south!;
		const row = leads.map(() => first);
		cells.walk = { south: row, east: row, north: row };
		if (item.coverage)
			item.coverage = [
				...item.coverage.filter((key) => !key.startsWith('walk/')),
				...(['south', 'east', 'north'] as const).flatMap((d) =>
					leads.map((_, c) => `walk/${d}/${c}` as const)
				)
			];
	}
	return project;
}
const eight = [0, 0.15, 0.3, 0.15, 0, -0.15, -0.3, -0.15];

test('ids name a source clip and a recipe, never an editable clip', () => {
	expect(derivedClipId('walk', 'attack')).toBe('walk~attack');
	expect(parseDerivedClipId('walk~attack')).toEqual({ source: 'walk', recipe: 'attack' });
	expect(parseDerivedClipId('a~b~jump')).toEqual({ source: 'a~b', recipe: 'jump' });
	expect(parseDerivedClipId('walk')).toBeUndefined();
	expect(parseDerivedClipId('walk~dance')).toBeUndefined();
	expect(parseDerivedClipId('~attack')).toBeUndefined();
});

test('the attack winds up, strikes on the widest stride and recovers, wherever the walk starts', async () => {
	// Strike: the stride (cell 2). Wind-up and recovery: the feet-together poses a quarter cycle before and after it.
	const attack = deriveClip(await walking(eight), 'walk~attack')!;
	expect(attack.cells.east).toEqual([0, 2, 4]);
	// Starting the cycle on another pose (feet together, as a skeleton's walk does) picks the same poses.
	for (const start of [1, 3, 4, 6]) {
		const order = eight.map((_, i) => (i + start) % 8);
		expect(deriveClip(await walking(eight, order), 'walk~attack')!.cells.east).toEqual([0, 2, 4]);
	}
	// A 4-frame walk works the same way.
	expect(deriveClip(await walking([0, 0.3, 0, -0.3]), 'walk~attack')!.cells.east).toEqual([
		0, 1, 2
	]);
	// Uneven timing: a long-held stride and short passing frames still put the strike on the stride.
	const uneven = deriveClip(
		await walking([0, 0.3, 0, -0.3], [0, 1, 2, 3], [60, 240, 60, 240]),
		'walk~attack'
	)!;
	expect(uneven.cells.east![1]).toBe(1);
	// Mirrored facings play their source facing's poses.
	expect(attack.cells.west).toEqual(attack.cells.east);
});

test('timing: a short attack, and a jump as long as Play mode’s time in the air', async () => {
	const total = (frames: { ms: number }[]) => frames.reduce((sum, f) => sum + f.ms, 0);
	// Half of an 800 ms cycle, kept between 280 and 360 ms.
	expect(total(deriveClip(await walking(eight), 'walk~attack')!.frames)).toBe(360);
	expect(
		total(
			deriveClip(
				await walking(
					eight,
					undefined,
					eight.map(() => 30)
				),
				'walk~attack'
			)!.frames
		)
	).toBe(280);
	expect(CLIP_RECIPES.attack.duration(600)).toBe(300);
	const jump = deriveClip(await walking(eight), 'walk~jump')!;
	expect(Math.abs(total(jump.frames) - FLIGHT_SECONDS * 1000)).toBeLessThan(5);
	expect(jump.frames.map(({ cell }) => cell)).toEqual([0, 1, 2]);
});

test('a one-frame clip holds its frame, and a missing clip derives nothing', async () => {
	const project = await walking(eight);
	expect(deriveClip(project, 'rest~attack')!.cells.south).toEqual([0, 0, 0]);
	expect(deriveClip(project, 'gone~attack')).toBeUndefined();
	expect(deriveClip(project, 'walk')).toBeUndefined();
	const attack = deriveClip(project, 'walk~attack')!;
	expect(sourceFrames(attack, 'east')).toEqual(
		attack.frames.map((f, i) => ({ cell: attack.cells.east![i], ms: f.ms }))
	);
});

test('exports add each as a one-shot clip over the same artwork, coverage and anchors', async () => {
	const project = await walking(eight);
	project.manifest.rig.animations.push({
		id: 'walk-attack',
		cells: 1,
		frames: [{ cell: 0, ms: 100 }],
		loop: true
	});
	const attack = deriveClip(project, 'walk~attack')!;
	const { project: out, ids } = await addDerivedClips(project, [attack]);
	// "walk-attack" is taken by the character's own clip, so the derived one is numbered.
	expect(ids.get('walk~attack')).toBe('walk-attack_2');
	const clip = out.manifest.rig.animations.find((a) => a.id === 'walk-attack_2') as RigAnimation;
	expect(clip).toMatchObject({ cells: 3, loop: false, frames: attack.frames });
	expect(clip.moveLoop).toBeUndefined();
	for (const item of out.manifest.items) {
		const cells = item.layers[0].cells!;
		expect(cells['walk-attack_2'].east).toEqual(attack.cells.east!.map((c) => cells.walk.east![c]));
		if (item.coverage) expect(item.coverage).toContain('walk-attack_2/east/1');
	}
	// The source project is untouched.
	expect(project.manifest.rig.animations.some((a) => a.id === 'walk-attack_2')).toBe(false);
});

test('a missing source frame stays a gap in the derived clip, never authored transparency', async () => {
	const project = await walking(eight);
	const item = project.manifest.items.find((it) => it.id !== project.manifest.rig.baseItem)!;
	const attack = deriveClip(project, 'walk~attack')!;
	const gap = attack.cells.east![1];
	delete item.layers[0].cells!.walk.east![gap];
	const { project: out } = await addDerivedClips(project, [attack]);
	const row = out.manifest.items.find((it) => it.id === item.id)!.layers[0].cells!['walk-attack']
		.east!;
	expect(row).toHaveLength(attack.cells.east!.length);
	expect(Object.hasOwn(row, 1)).toBe(false);
	expect(Object.hasOwn(row, 0)).toBe(true);
});

test('the export omits tucked hair on a derived attack facing with a missing pose', async () => {
	const project = await walking(eight);
	const { items, rig, slots } = project.manifest;
	const hat = items.find(({ id }) => id === 'hat')!;
	const hair = { ...structuredClone(hat), id: 'hair', name: 'Hair', slot: 'hair', materials: [] };
	const hairDepth = hat.layers[0].z - 1;
	hair.layers[0].z = hairDepth;
	slots.find(({ id }) => id === 'head')!.clips = ['hair'];
	slots.push({ id: 'hair', class: 'rigid', anchor: 'head', z: hairDepth });
	items.push(hair);

	const image = makeImg(rig.cell.w, rig.cell.h);
	// One pixel is covered by the brim, and one remains visible below it.
	for (const y of [18, 30]) image.data.set([121, 73, 45, 255], (y * image.w + 20) * 4);
	const hash = await cellHash(image);
	project.images.set(hash, image);
	const cells = hair.layers[0].cells!;
	for (const directions of Object.values(cells))
		for (const row of Object.values(directions ?? {})) row.fill(hash);
	const attack = deriveClip(project, 'walk~attack')!;
	const east = cells.walk.east!.slice();
	// Keep coverage and every other facing intact so the missing artwork is what triggers omission.
	delete east[attack.cells.east![1]];
	cells.walk.east = east;

	const options = exportOptions('generic');
	const result = await buildExport(project, {
		...options,
		look: { ...options.look, items: { ...options.look.items, hair: hair.id } },
		roles: { attack: [{ clip: attack.id, directions: ['east', 'south'] }] }
	});
	expect(result.kind).toBe('requested');
	expect(result.errors).toEqual([]);
	const archive = await unzip(result.zip!);
	const manifest: Manifest = JSON.parse(new TextDecoder().decode(archive.get('manifest.json')));
	const exportedAttack = 'walk-attack';
	expect(manifest.export?.roles?.attack).toEqual([
		{ clip: exportedAttack, directions: expect.arrayContaining(['east', 'south']) }
	]);
	const tucked = manifest.items.find((item) => item.variantOf === hair.id && item.under === hat.id);
	expect(tucked).toBeDefined();
	const omissions = manifest.export?.omissions?.filter(({ clip }) => clip === exportedAttack);
	expect(omissions?.find(({ direction }) => direction === 'east')?.items).toContain(tucked!.id);
	expect(omissions?.find(({ direction }) => direction === 'south')).toBeUndefined();
});

test('a walk whose frames have no joints takes its poses from the feet instead of failing', async () => {
	// A four-legged body: PixelLab finds no joints on it, and a saved character can hold null for each frame.
	const project = await walking(eight);
	for (const source of Object.values(
		project.manifest.rig.animations.find((a) => a.id === 'walk')!.sources!
	)) {
		source!.keypoints = JSON.parse(JSON.stringify(eight.map(() => undefined)));
		source!.measured = eight.map(() => []);
	}
	expect(deriveClip(project, 'walk~attack')!.cells.east).toHaveLength(3);
});
