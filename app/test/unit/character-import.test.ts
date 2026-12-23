import { expect, test, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { loadFixture } from '../../src/lib/compose/fixture.ts';
import { cellImg, composeCell } from '../../src/lib/compose/compose.ts';
import { exportFiles } from '../../src/lib/export/export.ts';
import { validate } from '../../src/lib/export/generic.ts';
import { restoreOriginals } from '../../src/lib/frames/fix.ts';
import { buildExport, moveProject } from '../../src/lib/export/build.ts';
import { defaultExportSettings } from '../../src/lib/store/export-settings.ts';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import { normalize } from '../../src/lib/rig/normalize.ts';
import { roomFrame, standingRoom } from '../../src/lib/rig/reframe.ts';
import { decodePngBytes, encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { characterId, downloadCharacter, listCharacters } from '../../src/lib/pixellab/library.ts';
import { planItem } from '../../src/lib/items/items.ts';
import { baseCell } from '../../src/lib/items/run.ts';
import { coverage } from '../../src/studio/itemRoute.ts';
import { cellHash, DIRECTIONS, type DirectionName } from '../../src/lib/rig/rig.ts';
import {
	configureImportedDirections,
	configureDirections,
	editDirectionChoice,
	importDirectionChoice,
	itemsLosingArtwork
} from '../../src/lib/rig/directions.ts';
import { flipH } from '../../src/lib/rig/mirror.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { rigReady, setupPlan } from '../../src/lib/rig/setup.ts';
import { expectPixels } from './pixels.ts';
import { equipmentFixture } from './equipment-fixture.ts';
import {
	CharacterImportError,
	projectEntries,
	readCharacterZip
} from '../../src/lib/store/import.ts';
import { unzip, zip, type ZipEntry } from '../../src/lib/store/zip.ts';
import { mergeOutfitExports } from '../../src/lib/store/paperdoll-import.ts';
import { CURRENT_FORMAT } from '../../src/lib/store/manifest.ts';

const enc = new TextEncoder();
const id = '5352683c-54aa-4617-b303-e942e472c66d';
function sprite(red: number, x = 20) {
	const im = makeImg(48, 48);
	for (let y = 15; y < 44; y++)
		for (let dx = 0; dx < 10; dx++) im.data.set([red, 90, 60, 255], (y * im.w + x + dx) * 4);
	return im;
}
/** A picture moved onto a larger square canvas, as PixelLab frames a move. */
function shift(im: Img, size: number, dx: number, dy: number) {
	const out = makeImg(size, size);
	for (let y = 0; y < im.h; y++)
		for (let x = 0; x < im.w; x++)
			out.data.set(
				im.data.subarray((y * im.w + x) * 4, (y * im.w + x) * 4 + 4),
				((y + dy) * size + x + dx) * 4
			);
	return out;
}
async function pixelLabFiles(): Promise<ZipEntry[]> {
	const frames = {
		rotations: {
			south: 'Idle/rotations/south.png',
			east: 'Idle/rotations/east.png',
			west: 'Idle/rotations/west.png'
		},
		animations: {
			walking: {
				south: [
					'Idle/animations/walking/south/frame_000.png',
					'Idle/animations/walking/south/frame_001.png'
				]
			}
		}
	};
	return [
		{
			name: 'metadata.json',
			data: enc.encode(
				JSON.stringify({
					export_version: '1',
					states: [
						{
							character: {
								id,
								name: 'Test adventurer',
								prompt: 'test base',
								size: { width: 48, height: 48 }
							},
							folder: 'Idle',
							frames
						},
						{
							character: { id: 'second', name: 'Second state' },
							frames: { rotations: frames.rotations, animations: {} }
						}
					]
				})
			)
		},
		...(await Promise.all(
			Object.values(frames.rotations).map(async (name, i) => ({
				name,
				data: await encodePngBytes(sprite(100 + 30 * i, 18 + i))
			}))
		)),
		...(await Promise.all(
			frames.animations.walking.south.map(async (name, i) => ({
				name,
				data: await encodePngBytes(sprite(100, 18 + i))
			}))
		))
	];
}

test('ZIP reader handles stored and deflated files and nested UTF-8 names', async () => {
	const entries = [{ name: 'dir/ü.txt', data: enc.encode('hello '.repeat(100)) }];
	for (const deflate of [false, true])
		expect(await unzip(await zip(entries, { deflate }))).toEqual(
			new Map(entries.map((e) => [e.name, e.data]))
		);
});

test('ZIP reader rejects truncation, damaged data, unsafe paths and duplicate entries', async () => {
	const bytes = await zip([{ name: 'a.txt', data: enc.encode('hello') }]);
	await expect(unzip(bytes.slice(0, -2))).rejects.toThrow();
	bytes[35] ^= 1;
	await expect(unzip(bytes)).rejects.toThrow('damaged');
	await expect(unzip(await zip([{ name: '../a.txt', data: enc.encode('bad') }]))).rejects.toThrow(
		'unsafe'
	);
	await expect(
		unzip(
			await zip([
				{ name: 'a', data: enc.encode('x') },
				{ name: 'a', data: enc.encode('y') }
			])
		)
	).rejects.toThrow('Duplicate');
});

test('ZIP reader reports non-UTF-8 names and corrupt compressed data as damaged archives', async () => {
	const named = await zip([{ name: 'a.txt', data: enc.encode('hello') }]);
	named[Buffer.from(named).lastIndexOf(Buffer.from('a.txt'))] = 0xff; // the central directory's copy of the name
	await expect(unzip(named)).rejects.toThrow('The ZIP headers are damaged.');
	const packed = await zip([{ name: 'b.txt', data: enc.encode('hello '.repeat(100)) }], {
		deflate: true
	});
	packed.fill(0xff, 30 + 'b.txt'.length, 30 + 'b.txt'.length + 8); // after the 30-byte local header and the name
	await expect(unzip(packed)).rejects.toThrow('The ZIP entry b.txt is damaged.');
});

test('PNG import rejects inflated data that exceeds its declared image dimensions', async () => {
	const bytes = await encodePngBytes(makeImg(64, 64)),
		view = new DataView(bytes.buffer);
	view.setUint32(16, 1);
	view.setUint32(20, 1);
	await expect(decodePngBytes(bytes)).rejects.toThrow('exceeds image dimensions');
});

test('current PixelLab multi-state ZIP preserves independent directions and sparse animation', async () => {
	const bytes = await zip(await pixelLabFiles());
	const imported = await readCharacterZip(bytes, id),
		{ manifest: m, images } = imported.project;
	expect(m.name).toBe('Imported character'); // State labels are not a group name, and this fixture has no shared prompt.
	expect(m.format).toBe(CURRENT_FORMAT);
	expect(imported.states).toHaveLength(2);
	expect(m.rig.directions.map((d) => [d.id, d.mirrorOf])).toEqual([
		['south', undefined],
		['east', undefined],
		['west', undefined]
	]);
	const base = m.items[0].layers[0];
	expect(base.cells?.walking.south).toHaveLength(2);
	expect(base.cells?.walking.east).toBeUndefined();
	const east = images.get(base.cells!.default.east![0]!)!,
		west = images.get(base.cells!.default.west![0]!)!;
	expect(east.data).not.toEqual(west.data);
	expect(images.get(base.cells!.default.south![0]!)!.data[(27 * 64 + 26) * 4]).toBe(100); // exact 48 -> 64 padding +8,+12
	expect(imported.extra.character).toEqual({ id, looks: 'test base', verifyStanding: true });
	expect(m.rig.artOffset).toEqual({ south: 4, east: 4, west: 4 });
	expect(m.rig.rest).toBeUndefined();
	expect(imported.warnings).toEqual([]);
	expect(imported.warningKeys).toEqual([]);
	expect((await readCharacterZip(bytes, 'second')).project.manifest.rig.animations).toHaveLength(1);
	await expect(readCharacterZip(bytes, 'missing')).rejects.toThrow('selected character state');
});

test('PixelLab imports retain the selected standing state ID and only use valid character UUIDs', async () => {
	const entries = await pixelLabFiles();
	const metadata = JSON.parse(new TextDecoder().decode(entries[0].data));
	const second = '10000000-0000-4000-8000-000000000002';
	metadata.states[1].character.id = second;
	entries[0].data = enc.encode(JSON.stringify({ ...metadata, group_id: second }));
	const bytes = await zip(entries);
	expect((await readCharacterZip(bytes)).extra.character?.id).toBe(id);
	expect((await readCharacterZip(bytes, second, 'all')).extra.character?.id).toBe(second);

	const flat = async (meta: object) =>
		zip([
			{ name: 'metadata.json', data: enc.encode(JSON.stringify(meta)) },
			{ name: 'rotations/south.png', data: await encodePngBytes(sprite(100)) }
		]);
	expect((await readCharacterZip(await flat({}), id)).extra.character?.id).toBe(id);
	expect((await readCharacterZip(await flat({ id: second }), id)).extra.character?.id).toBe(id);
	expect((await readCharacterZip(await flat({ character: { id } }))).extra.character?.id).toBe(id);
	expect((await readCharacterZip(await flat({ id }))).extra.character?.id).toBe(id);
	expect(
		(await readCharacterZip(await flat({ id: 'local-id', group_id: id }))).extra.character
	).toBeUndefined();
});

test('an import replaces a supplied mirror, preserves sparse moves and round-trips the selected artwork', async () => {
	const { project } = await readCharacterZip(await zip(await pixelLabFiles()), id);
	const source = project.manifest.items[0].layers[0];
	const next = await configureImportedDirections(project, [
		{ id: 'south' },
		{ id: 'east' },
		{ id: 'west', mirrorOf: 'east' }
	]);
	const base = next.manifest.items[0].layers[0];
	expect(base.cells!.default.west![0]).not.toBe(source.cells!.default.west![0]);
	expect(next.manifest.rig.rest?.west?.image).toBe(source.cells!.default.west![0]);
	expect(next.manifest.rig.rest?.west?.registrationOnly).toBe(true);
	expect(next.manifest.rig.pivot).toEqual(project.manifest.rig.pivot);
	expectPixels(
		cellImg(next, base, 'default', 'west', 0),
		flipH(cellImg(project, source, 'default', 'east', 0)!)
	);
	expectPixels(
		cellImg(next, base, 'default', 'east', 0),
		cellImg(project, source, 'default', 'east', 0)
	);
	expect(cellImg(next, base, 'walking', 'west', 0)).toBeNull();
	const original = project.manifest.rig.directions;
	const unlinked = editDirectionChoice(original, next.manifest.rig.directions, 'west', 'mirror');
	const restored = await configureImportedDirections(project, unlinked);
	expect(restored.manifest.items[0].layers[0].cells!.default.west).toEqual(
		source.cells!.default.west
	);
	// A south-only move has no artwork in an east-only import: it is left out instead of blocking the choice.
	expect(importDirectionChoice(project, [{ id: 'east' }])).toEqual({
		problem: undefined,
		leftOut: ['walking']
	});
	const eastOnly = await configureImportedDirections(project, [{ id: 'east' }]);
	expect(eastOnly.manifest.rig.animations.map((a) => a.id)).toEqual(['default']);
	expect(validate(eastOnly)).toEqual([]);
	const exported = await exportFiles(next, {
		engines: ['generic'],
		baked: false,
		includeEditable: true
	});
	expect(exported.errors).toEqual([]);
	expect((await readCharacterZip(await zip(exported.entries))).project.manifest).toEqual(
		next.manifest
	);
});

test('Directions clears ownership and gear undo for a relink even when West keeps the same hash', async () => {
	const project = await equipmentFixture();
	const { manifest, images } = project;
	manifest.rig.directions.push({ id: 'east' }, { id: 'west' });
	const [base, gear] = manifest.items;
	const layer = gear.layers[0];
	for (const item of manifest.items) {
		const rows = item.layers[0].cells!.rest;
		const east = rows.south![0]!;
		const west = flipH(images.get(east)!);
		const westHash = await cellHash(west);
		images.set(westHash, west);
		rows.east = [east];
		rows.west = [westHash];
	}
	const east = layer.cells!.rest.east![0]!;
	const west = layer.cells!.rest.west![0]!;
	layer.independentMirrors = { 'rest/west/0': west };
	gear.frameEdits = [
		{
			version: 'frames-v1',
			id: 'old-edit',
			anim: 'rest',
			frames: (['east', 'west', 'south'] as const).map((dir) => ({
				dir,
				cell: 0,
				layers: [{ id: 'main', before: null, after: dir === 'west' ? west : east }],
				cut: { before: null, after: null }
			}))
		}
	];
	base.frameEdits = structuredClone(gear.frameEdits);
	expect(restoreOriginals(manifest, gear)?.count).toBe(3);

	const linked = [{ id: 'south' }, { id: 'east' }, { id: 'west', mirrorOf: 'east' }] as const;
	const relinked = await configureImportedDirections(project, [...linked]);
	const [nextBase, nextGear] = relinked.manifest.items;
	expect(nextGear.layers[0].cells!.rest.west).toEqual([west]);
	expect(nextGear.layers[0].independentMirrors).toBeUndefined();
	expect(nextBase.frameEdits).toEqual(base.frameEdits);
	expect(
		restoreOriginals(relinked.manifest, nextGear)?.frames.map(({ first }) => first.dir)
	).toEqual(['south']);

	// An unrelated change keeps a live mirror mark, and unlinking clears it.
	nextGear.layers[0].independentMirrors = { 'rest/west/0': west };
	const retained = await configureImportedDirections(relinked, linked.slice(1));
	expect(retained.manifest.items[1].layers[0].independentMirrors).toEqual({ 'rest/west/0': west });
	const unlinked = await configureImportedDirections(relinked, manifest.rig.directions);
	expect(unlinked.manifest.items[1].layers[0].independentMirrors).toBeUndefined();
});

test('unlinking a source-only import creates independent West, even if East is not imported', async () => {
	const { project } = await readCharacterZip(
		await zip([
			{ name: 'metadata.json', data: enc.encode(JSON.stringify({ name: 'Side hero' })) },
			{ name: 'rotations/east.png', data: await encodePngBytes(sprite(123, 15)) }
		])
	);
	const original = project.manifest.rig.directions;
	const mirrored = editDirectionChoice(original, original, 'west', 'mirror');
	const unlinked = editDirectionChoice(original, mirrored, 'west', 'mirror');
	const westOnly = editDirectionChoice(original, unlinked, 'east', 'direction');
	const copy = await configureImportedDirections(project, westOnly);
	expect(copy.manifest.rig.directions).toEqual([{ id: 'west' }]);
	expectPixels(
		cellImg(copy, copy.manifest.items[0].layers[0], 'default', 'west', 0),
		flipH(cellImg(project, project.manifest.items[0].layers[0], 'default', 'east', 0)!)
	);
});

test('unlinked saved frames keep equipped pixels and usable rig data after East is removed', async () => {
	const project = await loadFixture(
		async (path) =>
			new Uint8Array(await readFile(new URL(`../../public/fixtures/s2/${path}`, import.meta.url)))
	);
	const { manifest } = project;
	const { rig } = manifest;
	const body = manifest.items.find(({ id }) => id === rig.baseItem)!;
	const hat = manifest.items.find(({ id }) => id === 'hat_wizard')!;
	const pose = LABELS.map((label) => ({ label, x: 0.25, y: 0.5 }));
	for (const dir of ['east', 'south'] as const) {
		(rig.rest ??= {})[dir] = { image: body.layers[0].cells!.walk[dir]![0]!, keypoints: pose };
		for (const move of rig.animations)
			(move.sources ??= {})[dir] = {
				route: 'import',
				reference: rig.rest[dir].image,
				keypoints: Array.from({ length: move.cells }, () => pose),
				provenance: []
			};
	}
	(rig.anchors ??= {}).head = { walk: { east: Array.from({ length: 8 }, () => [8, 9]) } };
	const westMask = [rig.cell.w - 4];
	hat.baseCut = { walk: { west: [westMask, ...Array.from({ length: 7 }, () => null)] } };
	hat.dressed = { east: hat.layers[0].cells!.walk.east![0]! };
	// Stowed look checks are keyed by facing: a removed facing's flags go with its art.
	hat.stow = {
		target: 'back',
		layer: { id: 'stow', role: 'stow_back', z: 0, cells: {} },
		checks: { east: ['length'], south: ['detached'] },
		provenance: []
	};
	const record = {
		manifest,
		skeletons: { 'walk/east/0': { NOSE: { x: 8, y: 9, z: 0 } } },
		character: { id, looks: 'test' }
	};
	const outfit = { ...manifest.presets[0].items, [hat.slot]: hat.id };
	const expected = composeCell(project, outfit, 'walk', 'west', 0);
	const { record: next, newImages } = await configureDirections(
		record,
		[{ id: 'south' }, { id: 'west' }],
		project.images
	);
	const standalone = {
		manifest: next.manifest,
		images: new Map([...project.images, ...newImages])
	};
	const westHat = next.manifest.items.find(({ id }) => id === hat.id)!;
	expect(rigReady(next)).toBe(true);
	expect(next.manifest.rig.directions).toEqual([{ id: 'south' }, { id: 'west' }]);
	expect(next.manifest.rig.rest?.west?.keypoints[0].x).toBe(0.75);
	expect(next.manifest.rig.anchors?.head?.walk?.west).toEqual(
		Array.from({ length: 8 }, () => [rig.cell.w - 9, 9])
	);
	expect(Object.entries(next.skeletons)).toContainEqual([
		'walk/west/0',
		{ NOSE: { x: rig.cell.w - 8, y: 9, z: 0 } }
	]);
	expect(westHat.baseCut?.walk?.west?.[0]).toEqual(westMask);
	expect(westHat.stow?.checks).toEqual({ south: ['detached'] });
	expect(westHat.baseCut?.walk?.west?.[0]).not.toBe(westMask);
	expect(westHat.coverage?.some((key) => key.startsWith('walk/west/'))).toBe(true);
	expectPixels(composeCell(standalone, outfit, 'walk', 'west', 0), expected);
	const offCenter = structuredClone(next);
	const offCenterHat = offCenter.manifest.items.find(({ id }) => id === hat.id)!;
	offCenterHat.layers[0].pivot = { x: rig.pivot.x - 1, y: rig.pivot.y };
	await expect(
		configureDirections(
			offCenter,
			[{ id: 'south' }, { id: 'east', mirrorOf: 'west' }, { id: 'west' }],
			standalone.images
		)
	).rejects.toThrow('off-center layer');
	expect((await exportFiles(standalone, { engines: ['generic'], baked: false })).errors).toEqual(
		[]
	);
});

test('eight original views and every horizontal mirror preserve the intended pixels', async () => {
	const { project } = await readCharacterZip(
		await zip([
			{ name: 'metadata.json', data: enc.encode(JSON.stringify({ name: 'Eight views' })) },
			...(await Promise.all(
				DIRECTIONS.map(async (direction, index) => ({
					name: `rotations/${direction}.png`,
					data: await encodePngBytes(sprite(90 + 17 * index, 12 + index))
				}))
			))
		])
	);
	const original = project.manifest.items[0].layers[0];
	const pairs: Partial<Record<DirectionName, DirectionName>> = {
		east: 'west',
		west: 'east',
		'north-east': 'north-west',
		'north-west': 'north-east',
		'south-east': 'south-west',
		'south-west': 'south-east'
	};
	expect(project.manifest.rig.directions).toEqual(DIRECTIONS.map((id) => ({ id })));
	for (const mirrorSide of ['east', 'west']) {
		const selected = DIRECTIONS.map((id) => {
			const mirrorOf = id.endsWith(mirrorSide) ? pairs[id] : undefined;
			return mirrorOf ? { id, mirrorOf } : { id };
		});
		const configured = await configureImportedDirections(project, selected);
		const record = { id, savedAt: '', origin: 'studio' as const, manifest: configured.manifest };
		const layer = configured.manifest.items[0].layers[0];
		for (const { id, mirrorOf } of selected) {
			const source = cellImg(project, original, 'default', mirrorOf ?? id, 0)!;
			const expected = mirrorOf ? flipH(source) : source;
			const hash = layer.cells?.default[id]?.[0];
			expectPixels(hash ? configured.images.get(hash) : undefined, expected, `${id} stored`);
			expectPixels(cellImg(configured, layer, 'default', id, 0), expected, `${id} rendered`);
		}
		await expect(
			configureDirections(
				record,
				selected.filter(({ id }) => id !== (mirrorSide === 'east' ? 'north-west' : 'north-east')),
				configured.images
			)
		).rejects.toThrow('Keep North');
		const cardinals = selected.filter(({ id }) => !id.includes('-'));
		const {
			record: { manifest: removed }
		} = await configureDirections(record, cardinals, configured.images);
		expect(removed.rig.directions).toEqual(cardinals);
		for (const { id } of cardinals)
			expect(removed.items[0].layers[0].cells!.default[id]).toEqual(layer.cells!.default[id]);
	}
});

test('pose registration prefers original standing views and fills a missing west with its configured mirror', async () => {
	const entries = [
		{ name: 'metadata.json', data: enc.encode(JSON.stringify({ name: 'Test hero' })) },
		...(await Promise.all(
			['south', 'east', 'north', 'west'].map(async (dir, index) => ({
				name: `rotations/${dir}.png`,
				data: await encodePngBytes(sprite(100 + index * 20))
			}))
		))
	];
	const directions = [{ id: 'south' }, { id: 'east' }, { id: 'west', mirrorOf: 'east' }] as const;
	const full = await readCharacterZip(await zip(entries));
	expect(full.format).toBe('pixellab');
	const configured = await configureImportedDirections(full.project, [...directions]);
	const setup = await setupPlan(configured);
	const layer = full.project.manifest.items[0].layers[0];
	expect(setup.registrationDirections).toBe(4);
	expect(setup.fixedRest).toBe(false);
	expectPixels(setup.rest.west, cellImg(full.project, layer, 'default', 'west', 0));
	expectPixels(setup.rest.north, cellImg(full.project, layer, 'default', 'north', 0));
	const partial = await readCharacterZip(await zip(entries.slice(0, -1)));
	const mirrored = await setupPlan(
		await configureImportedDirections(partial.project, [...directions])
	);
	expect(mirrored.registrationDirections).toBe(4);
	expectPixels(mirrored.rest.west, flipH(mirrored.rest.east!));
	expectPixels(mirrored.rest.north, setup.rest.north!);
});

test('removing saved directions prunes fitted equipment but never changes retained pixels or rehabilitates stale fits', async () => {
	const project = await loadFixture(
		async (path) =>
			new Uint8Array(await readFile(new URL(`../../public/fixtures/s2/${path}`, import.meta.url)))
	);
	const { manifest } = project;
	const stale = manifest.items.find((item) => item.id === 'hat_wizard')!;
	stale.baseHash = `sha256:${'0'.repeat(64)}`;
	const original = { id: 'rig-test', savedAt: '', origin: 'studio' as const, manifest };
	await expect(
		configureDirections(original, [{ id: 'west', mirrorOf: 'east' }], project.images)
	).rejects.toThrow('Keep East');
	const retained = manifest.rig.directions.filter(({ id }) => id !== 'west');
	const sparse = structuredClone(original);
	const hat = sparse.manifest.items.find(({ id }) => id === stale.id)!;
	hat.baseHash = sparse.manifest.rig.baseHash;
	sparse.manifest.presets[0].items[hat.slot] = hat.id;
	for (const layer of hat.layers)
		for (const rows of Object.values(layer.cells ?? {})) {
			rows.west = rows.south;
			for (const dir of retained) delete rows[dir.id];
		}
	const blank = makeImg(64, 64);
	const blankHash = await cellHash(blank);
	const images = new Map(project.images).set(blankHash, blank);
	hat.layers[0].cells!.walk.south = Array.from(
		{ length: manifest.rig.animations.find(({ id }) => id === 'walk')!.cells },
		() => blankHash
	);
	expect(itemsLosingArtwork({ manifest: sparse.manifest, images }, retained)).toEqual([hat]);
	const { record: sparseTrimmed } = await configureDirections(sparse, retained, images);
	const keptHat = sparseTrimmed.manifest.items.find(({ id }) => id === hat.id)!;
	expect(keptHat.name).toBe(hat.name);
	expect(keptHat.layers[0].cells!.walk.west).toBeUndefined();
	expect(sparseTrimmed.manifest.presets).toEqual(sparse.manifest.presets);
	expect(validate({ manifest: sparseTrimmed.manifest, images })).toEqual([]);
	const {
		record: { manifest: trimmed }
	} = await configureDirections(original, retained, project.images);
	expect(trimmed.rig.baseHash).not.toBe(manifest.rig.baseHash);
	expect(trimmed.rig.directions).toEqual(retained);
	for (const item of trimmed.items) {
		for (const layer of item.layers)
			for (const row of Object.values(layer.cells ?? {})) expect(row.west).toBeUndefined();
		expect(item.coverage?.some((key) => key.includes('/west/'))).not.toBe(true);
		const before = manifest.items.find(({ id }) => id === item.id)!;
		expect(item.baseHash).toBe(
			before.baseHash === manifest.rig.baseHash ? trimmed.rig.baseHash : before.baseHash
		);
	}
	const next = { manifest: trimmed, images: project.images };
	for (const direction of retained)
		expectPixels(
			composeCell(next, trimmed.presets[0].items, 'walk', direction.id, 0),
			composeCell(project, manifest.presets[0].items, 'walk', direction.id, 0)
		);
	expect((await exportFiles(next, { engines: ['generic'], baked: false })).errors).toEqual([]);
});

test('the rotations are the Default move; a ZIP animation named default steps aside', async () => {
	const entries = await pixelLabFiles(),
		meta = JSON.parse(new TextDecoder().decode(entries[0].data));
	meta.states[0].frames.animations = { default: meta.states[0].frames.animations.walking };
	entries[0].data = enc.encode(JSON.stringify(meta));
	const m = (await readCharacterZip(await zip(entries), id)).project.manifest;
	expect(m.rig.animations.map((a) => [a.id, a.cells])).toEqual([
		['default', 1],
		['default-copy', 2]
	]);
});

test('PixelLab imports explicitly chosen sibling animations without inventing moves from static states', async () => {
	const entries = await pixelLabFiles(),
		meta = JSON.parse(new TextDecoder().decode(entries[0].data));
	meta.states[1].character.name = 'Armored state';
	meta.states[1].frames.animations = {
		walking: meta.states[0].frames.animations.walking,
		Right_Punch: meta.states[0].frames.animations.walking
	};
	meta.states.push({
		character: { id: 'static', name: 'Hair variant' },
		frames: { rotations: meta.states[0].frames.rotations, animations: {} }
	});
	entries[0].data = enc.encode(JSON.stringify(meta));
	const bytes = await zip(entries),
		selected = await readCharacterZip(bytes),
		all = await readCharacterZip(bytes, undefined, 'all');
	expect(selected.project.manifest.rig.animations.map((a) => a.id)).toEqual(['default', 'walking']);
	expect(all.states?.map((s) => [s.name, s.animations])).toEqual([
		['Test adventurer', 1],
		['Armored state', 2],
		['Hair variant', 0]
	]);
	expect(all.project.manifest.rig.animations.map((a) => a.id)).toEqual([
		'default',
		'walking',
		'armored-state-walking',
		'right_punch'
	]);
	expect((await readCharacterZip(bytes, id, [id, 'second'])).project.manifest).toEqual(
		all.project.manifest
	);
	const base = all.project.manifest.items[0].layers[0];
	expect(base.cells!.walking.south).toEqual(base.cells!['armored-state-walking'].south);
	expect(all.project.manifest.rig.directions.map((d) => d.id)).toEqual(['south', 'east', 'west']);
	const second = await readCharacterZip(bytes, 'second', 'all');
	expect(second.project.manifest.rig.animations.map((a) => a.id)).toEqual([
		'default',
		'walking',
		'right_punch',
		'test-adventurer-walking'
	]);
	expect(second.project.manifest.rig.animations.some((a) => a.id === 'walking-copy')).toBe(false);
	await expect(readCharacterZip(bytes, id, ['missing'])).rejects.toThrow('selected move states');
});

test('PixelLab sibling States do not occupy Move preset IDs', async () => {
	const entries = await pixelLabFiles();
	const metadata = JSON.parse(new TextDecoder().decode(entries[0].data));
	metadata.states[1].character.name = 'Idle';
	metadata.states[1].frames = { rotations: metadata.states[0].frames.rotations, animations: {} };
	entries[0].data = enc.encode(JSON.stringify(metadata));
	const imported = await readCharacterZip(await zip(entries), id, [id], ['second']);
	expect(
		imported.project.manifest.rig.animations.map(({ id, kind, name }) => [id, kind, name])
	).toEqual([
		['default', undefined, undefined],
		['walking', undefined, undefined],
		['state_idle', 'state', 'Idle']
	]);
});

test('PixelLab default State selection does not blame siblings for missing Standing artwork', async () => {
	const entries = await pixelLabFiles();
	const metadata = JSON.parse(new TextDecoder().decode(entries[0].data));
	metadata.states[1].frames.rotations = { ...metadata.states[0].frames.rotations };
	metadata.states[0].frames.rotations.south = 'Missing-standing.png';
	entries[0].data = enc.encode(JSON.stringify(metadata));
	const bytes = await zip(entries);
	const failure = await readCharacterZip(bytes, id, 'all', { exclude: [] }).catch(
		(error: unknown) => error
	);
	expect(failure).toBeInstanceOf(CharacterImportError);
	expect((failure as CharacterImportError).message).toBe('Missing file: Missing-standing.png');
	const sibling = (failure as CharacterImportError).states.find((state) => state.id === 'second');
	expect(sibling).toBeDefined();
	expect(sibling?.poseCompatible).toBeUndefined();
	const recovered = await readCharacterZip(bytes, 'second', 'all', { exclude: [] });
	expect(recovered.states?.find((state) => state.id === id)?.poseCompatible).toBe(false);
});

test('PixelLab standing rotations and chosen animation states are independent, including Default alone', async () => {
	const entries = await pixelLabFiles(),
		meta = JSON.parse(new TextDecoder().decode(entries[0].data));
	meta.states[1].frames.rotations = { south: 'Second/rotations/south.png' };
	meta.states[1].frames.animations = { attack: meta.states[0].frames.animations.walking };
	entries.push({ name: 'Second/rotations/south.png', data: await encodePngBytes(sprite(180)) });
	entries.find((entry) => entry.name.endsWith('frame_000.png'))!.data = await encodePngBytes(
		sprite(222)
	);
	entries[0].data = enc.encode(JSON.stringify(meta));
	const bytes = await zip(entries);
	for (const [base, moves, expected] of [
		[id, undefined, ['default', 'walking']],
		[id, [], ['default']],
		[id, ['second'], ['default', 'attack']],
		[id, [id], ['default', 'walking']],
		[id, 'all', ['default', 'walking', 'attack']],
		['second', [], ['default']],
		['second', [id], ['default', 'walking']]
	] as const) {
		const imported = await readCharacterZip(bytes, base, moves),
			{ manifest } = imported.project;
		expect(manifest.rig.animations.map((animation) => animation.id)).toEqual(expected);
		const layer = manifest.items[0].layers[0];
		const standing = cellImg(imported.project, layer, 'default', 'south', 0)!;
		expect(standing.data[(27 * 64 + 28) * 4]).toBe(base === id ? 100 : 180);
		expect(manifest.rig.animations[0].cells).toBe(1);
		const animated = manifest.rig.animations[1];
		if (animated)
			expect(
				cellImg(imported.project, layer, animated.id, 'south', 0)!.data[(27 * 64 + 28) * 4]
			).toBe(222);
	}
});

test('PixelLab can exclude unreadable selected animations while still validating the standing artwork', async () => {
	const entries = await pixelLabFiles(),
		meta = JSON.parse(new TextDecoder().decode(entries[0].data));
	meta.states = meta.states.slice(0, 1);
	meta.states[0].frames.animations = null;
	entries[0].data = enc.encode(JSON.stringify(meta));
	const bytes = await zip(entries);
	await expect(readCharacterZip(bytes, id)).rejects.toThrow('Uncheck that state’s moves');
	const standing = await readCharacterZip(bytes, id, []);
	expect(standing.project.manifest.rig.animations.map((animation) => animation.id)).toEqual([
		'default'
	]);
	expect(standing.states?.[0].animations).toBeNull();
	meta.states[0].frames.rotations.south = 'Missing.png';
	entries[0].data = enc.encode(JSON.stringify(meta));
	await expect(readCharacterZip(await zip(entries), id, [])).rejects.toThrow(
		'Missing file: Missing.png'
	);
});

test('PixelLab explicit character names and shared appearance descriptions stay independent of the standing state', async () => {
	const entries = await pixelLabFiles(),
		meta = JSON.parse(new TextDecoder().decode(entries[0].data));
	const prompt =
		'  A slim athletic human\nwith a completely bald head, charcoal shorts, and a confident relaxed appearance.  ';
	for (const state of meta.states) state.character.prompt = prompt;
	const name = prompt.replace(/\s+/g, ' ').trim().slice(0, 60).trim();
	entries[0].data = enc.encode(JSON.stringify(meta));
	const bytes = await zip(entries);
	for (const selected of [id, 'second']) {
		const manifest = (await readCharacterZip(bytes, selected, [])).project.manifest;
		expect(manifest.name).toBe(name);
		expect(manifest.name).not.toBe(
			meta.states.find((state: { character: { id: string } }) => state.character.id === selected)
				.character.name
		);
		expect(manifest.items[0].prompt).toBe(prompt);
	}
	meta.name = 'Actual character title';
	entries[0].data = enc.encode(JSON.stringify(meta));
	expect((await readCharacterZip(await zip(entries), 'second', [])).project.manifest.name).toBe(
		'Actual character title'
	);
	delete meta.name;
	meta.character = { name: 'Another explicit title' };
	entries[0].data = enc.encode(JSON.stringify(meta));
	expect((await readCharacterZip(await zip(entries), id, [])).project.manifest.name).toBe(
		'Another explicit title'
	);
});

test.each([undefined, 'A different appearance'])(
	'PixelLab uses a generic name when appearance prompts are not shared unambiguously: %j',
	async (prompt) => {
		const entries = await pixelLabFiles(),
			meta = JSON.parse(new TextDecoder().decode(entries[0].data));
		meta.states[1].character.prompt = prompt;
		entries[0].data = enc.encode(JSON.stringify(meta));
		expect((await readCharacterZip(await zip(entries), id, [])).project.manifest.name).toBe(
			'Imported character'
		);
	}
);

test('PixelLab keeps unequal direction lengths as separate sparse moves without padding or dropping frames', async () => {
	const entries = await pixelLabFiles(),
		meta = JSON.parse(new TextDecoder().decode(entries[0].data));
	meta.states[0].frames.animations.walking.east = [
		meta.states[0].frames.animations.walking.south[0]
	];
	entries[0].data = enc.encode(JSON.stringify(meta));
	const imported = await readCharacterZip(await zip(entries)),
		{ manifest } = imported.project;
	expect(manifest.rig.animations.map((a) => [a.id, a.cells])).toEqual([
		['default', 1],
		['walking-south', 2],
		['walking-east', 1]
	]);
	expect(manifest.rig.animations[1].frames).toEqual([
		{ cell: 0, ms: 100 },
		{ cell: 1, ms: 100 }
	]);
	expect(manifest.items[0].layers[0].cells!['walking-south'].east).toBeUndefined();
	expect(manifest.items[0].layers[0].cells!['walking-east'].south).toBeUndefined();
	expect(imported.warnings).toContain(
		'“walking” has different frame counts by direction. Its directions were imported as separate moves to keep every original frame and direction length.'
	);
});

// Imports add room for moves (lib/rig/reframe.ts roomFrame): the frame grows symmetrically around the source canvas, which
// stays centered as PixelLab centers its own animation canvases. These sources reach every edge, so each gets the full room.
const importFrame = (image: Img) => {
	const canvas = Math.max(image.w, image.h);
	const room = standingRoom([normalize(image, canvas, canvas, 128, canvas).img], canvas)!;
	return Math.max(64, roomFrame(canvas, room));
};

test.each([
	[92, 144],
	[256, 256]
])(
	'PixelLab preserves every source pixel at %i px with room for moves, never rescaled',
	async (size, expectedFrame) => {
		const original = makeImg(size, size);
		original.data.set([255, 30, 40, 255], 0);
		original.data.set([40, 255, 30, 255], original.data.length - 4);
		const bytes = await zip([
			{ name: 'metadata.json', data: enc.encode(JSON.stringify({ name: `Size ${size}` })) },
			{ name: 'rotations/south.png', data: await encodePngBytes(original) }
		]);
		const imported = await readCharacterZip(bytes),
			{ manifest } = imported.project,
			frame = importFrame(original);
		expect(frame).toBe(expectedFrame);
		expect(manifest.rig.cell).toEqual({ w: frame, h: frame });
		const cell = cellImg(imported.project, manifest.items[0].layers[0], 'default', 'south', 0)!,
			p = (frame - size) / 2;
		expect([...cell.data.slice((p * frame + p) * 4, (p * frame + p) * 4 + 4)]).toEqual([
			255, 30, 40, 255
		]);
		const last = ((p + size - 1) * frame + p + size - 1) * 4;
		expect([...cell.data.slice(last, last + 4)]).toEqual([40, 255, 30, 255]);
		expect(cell.data.filter((value, index) => index % 4 === 3 && value)).toHaveLength(2);
	}
);

test.each([
	[33, 33],
	[48, 63],
	[63, 48],
	[255, 256],
	[256, 255]
])(
	'PixelLab centers odd and rectangular %i×%i source canvases without resampling',
	async (width, height) => {
		const image = makeImg(width, height);
		image.data.set([150, 70, 20, 255], 0);
		image.data.set([20, 70, 150, 255], image.data.length - 4);
		const imported = await readCharacterZip(
			await zip([
				{ name: 'metadata.json', data: enc.encode(JSON.stringify({ name: 'Rectangular frame' })) },
				{ name: 'rotations/south.png', data: await encodePngBytes(image) }
			])
		);
		const canvas = Math.max(width, height),
			room = importFrame(image),
			centered = room > Math.max(64, canvas),
			size = centered ? room : Math.max(64, canvas);
		const x = Math.floor((size - width) / 2),
			y = centered
				? Math.floor((size - height) / 2)
				: Math.max(0, size - canvas - 4) + Math.floor((canvas - height) / 2);
		const result = cellImg(
			imported.project,
			imported.project.manifest.items[0].layers[0],
			'default',
			'south',
			0
		)!;
		expect([result.w, result.h]).toEqual([size, size]);
		expect([...result.data.slice((y * size + x) * 4, (y * size + x) * 4 + 4)]).toEqual([
			150, 70, 20, 255
		]);
		const last = ((y + height - 1) * size + x + width - 1) * 4;
		expect([...result.data.slice(last, last + 4)]).toEqual([20, 70, 150, 255]);
		expect(result.data.filter((value, index) => index % 4 === 3 && value)).toHaveLength(2);
	}
);

test('PixelLab leaves a roomy canvas at its size and keeps the 64 px floor for small ones', async () => {
	// The user's 92 px export: feet on row 90 of 92 get room for a walk (92 -> 112), while a body with room keeps its canvas.
	const body = (size: number, top: number, bottom: number) => {
		const im = makeImg(size, size);
		for (let y = top; y <= bottom; y++) im.data.set([90, 60, 40, 255], (y * size + size / 2) * 4);
		return im;
	};
	const frameOf = async (im: Img) =>
		(
			await readCharacterZip(
				await zip([
					{ name: 'metadata.json', data: enc.encode(JSON.stringify({ name: 'Room' })) },
					{ name: 'rotations/south.png', data: await encodePngBytes(im) }
				])
			)
		).project.manifest.rig.cell.w;
	expect(await frameOf(body(92, 15, 90))).toBe(112);
	expect(await frameOf(body(112, 25, 100))).toBe(112);
	expect(await frameOf(body(48, 4, 44))).toBe(64);
});

test('PixelLab applies its disclosed alpha threshold and leaves out a wholly empty animation direction', async () => {
	const image = makeImg(64, 64);
	image.data.set([70, 80, 90, 127], 0);
	image.data.set([80, 90, 100, 128], 4);
	image.data.set([90, 100, 110, 200], 8);
	const entries = [
		{ name: 'metadata.json', data: enc.encode(JSON.stringify({ name: 'Alpha policy' })) },
		{ name: 'rotations/south.png', data: await encodePngBytes(image) }
	];
	const imported = await readCharacterZip(await zip(entries)),
		layer = imported.project.manifest.items[0].layers[0],
		frame = imported.project.manifest.rig.cell.w,
		p = (frame - 64) / 2,
		at = (p * frame + p) * 4;
	expect([
		...cellImg(imported.project, layer, 'default', 'south', 0)!.data.slice(at, at + 12)
	]).toEqual([0, 0, 0, 0, 80, 90, 100, 255, 90, 100, 110, 255]);
	expect(imported.warnings).toContain(
		'Partially transparent edges were converted to pixel-art transparency.'
	);
	entries.push({
		name: 'animations/disappear/south/frame_0.png',
		data: await encodePngBytes(makeImg(64, 64))
	});
	const partial = await readCharacterZip(await zip(entries));
	expect(partial.project.manifest.rig.animations.map(({ id }) => id)).toEqual(['default']);
	expect(partial.warnings).toContain(
		'“disappear” facing south was left out: its frames are empty, missing or out of order.'
	);
	expect(partial.warningKeys).toContainEqual({
		key: 'import.warning.skippedDirection',
		vars: { move: 'disappear', direction: 'south' }
	});
	// An empty standing view is still refused.
	entries[1].data = await encodePngBytes(makeImg(64, 64));
	await expect(readCharacterZip(await zip(entries))).rejects.toThrow(
		'rotations/south.png is an empty frame'
	);
});

test.each([[], 'bad'])(
	'PixelLab leaves out a malformed selected direction frame list with a warning: %j',
	async (frames) => {
		const entries = await pixelLabFiles(),
			meta = JSON.parse(new TextDecoder().decode(entries[0].data));
		meta.states[0].frames.animations.walking.south = frames;
		entries[0].data = enc.encode(JSON.stringify(meta));
		// Animation files the metadata no longer lists are still refused, so this export has none.
		const imported = await readCharacterZip(
			await zip(entries.filter(({ name }) => !name.includes('/animations/')))
		);
		expect(imported.project.manifest.rig.animations.map(({ id }) => id)).toEqual(['default']);
		expect(imported.warnings).toContain(
			'“walking” facing south was left out: its frames are empty, missing or out of order.'
		);
	}
);

test('PixelLab leaves out a direction whose declared frames or standing view are missing, and names it', async () => {
	const entries = await pixelLabFiles();
	// A declared animation frame missing from the archive leaves its direction out before sizing.
	const partial = await readCharacterZip(
		await zip(entries.filter((entry) => !entry.name.endsWith('frame_001.png')))
	);
	expect(partial.project.manifest.rig.animations.map(({ id }) => id)).toEqual(['default']);
	expect(partial.warnings).toContain(
		'“walking” facing south was left out: its frames are empty, missing or out of order.'
	);
	// A missing standing view still stops the import.
	await expect(
		readCharacterZip(
			await zip(entries.filter((entry) => !entry.name.endsWith('rotations/east.png')))
		)
	).rejects.toThrow('Missing file: Idle/rotations/east.png');
	const meta = JSON.parse(new TextDecoder().decode(entries[0].data));
	meta.states[0].frames.animations.walking.north = meta.states[0].frames.animations.walking.south;
	entries[0].data = enc.encode(JSON.stringify(meta));
	// A direction without a standing view is left out; the others keep every frame.
	const imported = await readCharacterZip(await zip(entries));
	expect(imported.project.manifest.items[0].layers[0].cells!.walking).toEqual({
		south: expect.any(Array)
	});
	expect(imported.project.manifest.items[0].layers[0].cells!.walking.south).toHaveLength(2);
	expect(imported.warnings).toContain(
		'“walking” facing north was left out: the character has no standing view facing that way.'
	);
});

test('PixelLab uses a common canvas for padded animation frames without clipping their bottom pixels', async () => {
	const rotation = sprite(80),
		animation = makeImg(64, 64);
	animation.data.set([255, 20, 30, 255], (63 * 64 + 32) * 4);
	const bytes = await zip([
		{ name: 'metadata.json', data: enc.encode(JSON.stringify({ name: 'Padded' })) },
		{ name: 'rotations/south.png', data: await encodePngBytes(rotation) },
		{ name: 'animations/step/south/frame_0.png', data: await encodePngBytes(animation) }
	]);
	const imported = await readCharacterZip(bytes),
		{ manifest } = imported.project;
	expectPixels(
		cellImg(imported.project, manifest.items[0].layers[0], 'step', 'south', 0),
		animation
	);
	const standing = cellImg(imported.project, manifest.items[0].layers[0], 'default', 'south', 0)!;
	expect([
		...standing.data.slice(((15 + 8) * 64 + 20 + 8) * 4, ((15 + 8) * 64 + 20 + 8) * 4 + 4)
	]).toEqual([80, 90, 60, 255]);
});

test.each([
	[48, 68, 10],
	[64, 96, 16]
])(
	'PixelLab aligns a %i px standing canvas and %i px padded animation around one source origin',
	async (size, paddedSize, offset) => {
		const standing = makeImg(size, size),
			animation = makeImg(paddedSize, paddedSize);
		standing.data.set([90, 120, 180, 255], (20 * size + 10) * 4);
		animation.data.set([90, 120, 180, 255], ((20 + offset) * paddedSize + 10 + offset) * 4);
		const imported = await readCharacterZip(
			await zip([
				{ name: 'metadata.json', data: enc.encode(JSON.stringify({ name: 'Common origin' })) },
				{ name: 'rotations/south.png', data: await encodePngBytes(standing) },
				{ name: 'animations/step/south/frame_0.png', data: await encodePngBytes(animation) }
			])
		);
		const layer = imported.project.manifest.items[0].layers[0];
		expect(imported.project.manifest.rig.cell).toEqual({ w: paddedSize, h: paddedSize });
		expectPixels(cellImg(imported.project, layer, 'default', 'south', 0), animation);
		expectPixels(cellImg(imported.project, layer, 'step', 'south', 0), animation);
		expect(imported.project.manifest.rig.pivot).toEqual({ x: paddedSize / 2, y: 21 + offset });
	}
);

test('PixelLab bounds repeated logical references before decoding their image data', async () => {
	const png = await encodePngBytes(makeImg(1, 1)),
		view = new DataView(png.buffer);
	view.setUint32(16, 256);
	view.setUint32(20, 256);
	const directions = [
		'south',
		'south-east',
		'east',
		'north-east',
		'north',
		'north-west',
		'west',
		'south-west'
	];
	const rotations = Object.fromEntries(directions.map((dir) => [dir, 'repeated.png']));
	const clip = Object.fromEntries(
		directions.map((dir) => [dir, Array.from({ length: 120 }, () => 'repeated.png')])
	);
	const metadata = {
		states: [
			{
				character: { id, name: 'Repeated' },
				frames: { rotations, animations: { one: clip, two: clip } }
			}
		]
	};
	await expect(
		readCharacterZip(
			await zip([
				{ name: 'metadata.json', data: enc.encode(JSON.stringify(metadata)) },
				{ name: 'repeated.png', data: png }
			])
		)
	).rejects.toThrow('including repeated frame references');
});

test('PixelLab bounds unique PNG source pixels by content even when metadata paths have no PNG suffix', async () => {
	const header = await encodePngBytes(makeImg(1, 1)),
		view = new DataView(header.buffer);
	view.setUint32(16, 4096);
	view.setUint32(20, 2048);
	const paths = Array.from({ length: 9 }, (_, index) => `Artwork/source-${index}.bin`);
	const metadata = {
		states: [
			{
				character: { id, name: 'Content limit' },
				frames: { rotations: { south: 'base.png' }, animations: { move: { south: paths } } }
			}
		]
	};
	await expect(
		readCharacterZip(
			await zip([
				{ name: 'metadata.json', data: enc.encode(JSON.stringify(metadata)) },
				{ name: 'base.png', data: await encodePngBytes(sprite(80)) },
				...paths.map((name) => ({ name, data: header }))
			])
		)
	).rejects.toThrow('archive contains too many image pixels');
});

test('PixelLab rejects oversized animation metadata and duplicate frame indices', async () => {
	const entries = await pixelLabFiles(),
		meta = JSON.parse(new TextDecoder().decode(entries[0].data)),
		clip = meta.states[0].frames.animations.walking;
	meta.states[0].frames.animations = Object.fromEntries(
		Array.from({ length: 100 }, (_, i) => [`move-${i}`, clip])
	);
	entries[0].data = enc.encode(JSON.stringify(meta));
	// One state can carry more moves than a character holds: the first 99 come in and the rest are named as left out.
	const crowded = await readCharacterZip(await zip(entries));
	expect(crowded.project.manifest.rig.animations.map((a) => a.id)).toEqual([
		'default',
		...Array.from({ length: 99 }, (_, i) => `move-${i}`)
	]);
	expect(crowded.warningKeys).toContainEqual({
		key: 'import.warning.tooManyMoves',
		vars: { kept: 99, left: 1 }
	});
	const png = await encodePngBytes(sprite(80));
	await expect(
		readCharacterZip(
			await zip([
				{ name: 'metadata.json', data: enc.encode(JSON.stringify({ name: 'Duplicate indices' })) },
				{ name: 'rotations/south.png', data: png },
				{ name: 'animations/walk/south/frame_0.png', data: png },
				{ name: 'animations/walk/south/frame_00.png', data: png }
			])
		)
	).resolves.toMatchObject({
		warnings: expect.arrayContaining([
			'“walk” facing south was left out: its frames are empty, missing or out of order.'
		])
	});
});

test('PixelLab leaves out a move with unsafe legacy frame indices instead of changing order', async () => {
	const index = '9007199254740992';
	const png = await encodePngBytes(sprite(80));
	await expect(
		readCharacterZip(
			await zip([
				{
					name: 'metadata.json',
					data: enc.encode(JSON.stringify({ name: 'Unsafe frame number' }))
				},
				{ name: 'rotations/south.png', data: png },
				{ name: 'animations/walk/south/frame_0.png', data: png },
				{ name: `animations/walk/south/frame_${index}.png`, data: png }
			])
		)
	).resolves.toMatchObject({
		project: { manifest: { rig: { animations: [{ id: 'default' }] } } },
		warnings: expect.arrayContaining([
			'“walk” was left out: its animation frames could not be read. Export it again with individual numbered frames.'
		])
	});
});

test('PixelLab decodes a repeated source path once while retaining every repeated animation cell', async () => {
	const imageModule = await import('../../src/lib/image/png.ts'),
		decode = vi.spyOn(imageModule, 'decodePng');
	try {
		const path = 'shared.png',
			png = await encodePngBytes(sprite(80));
		const metadata = {
			states: [
				{
					character: { id, name: 'Repeated source' },
					frames: {
						rotations: { south: path },
						animations: { hold: { south: [path, path, path] } }
					}
				}
			]
		};
		const imported = await readCharacterZip(
			await zip([
				{ name: 'metadata.json', data: enc.encode(JSON.stringify(metadata)) },
				{ name: path, data: png }
			])
		);
		expect(decode).toHaveBeenCalledOnce();
		const cells = imported.project.manifest.items[0].layers[0].cells!;
		expect(cells.hold.south).toEqual([
			cells.default.south![0],
			cells.default.south![0],
			cells.default.south![0]
		]);
		expect(imported.project.manifest.rig.animations.find((a) => a.id === 'hold')!.frames).toEqual([
			{ cell: 0, ms: 100 },
			{ cell: 1, ms: 100 },
			{ cell: 2, ms: 100 }
		]);
	} finally {
		decode.mockRestore();
	}
});

test('PixelLab malformed metadata and incompatible sibling states retain useful chooser errors', async () => {
	for (const metadata of [
		null,
		{ states: 'invalid' },
		{ states: [null] },
		{ states: [{ character: {} }] }
	]) {
		await expect(
			readCharacterZip(
				await zip([{ name: 'metadata.json', data: enc.encode(JSON.stringify(metadata)) }])
			)
		).rejects.toThrow(/metadata|state list/);
	}
	const entries = await pixelLabFiles(),
		meta = JSON.parse(new TextDecoder().decode(entries[0].data));
	meta.states[1].character.view = 'side';
	meta.states[0].character.view = 'low top-down';
	meta.states[1].frames.animations = meta.states[0].frames.animations;
	entries[0].data = enc.encode(JSON.stringify(meta));
	const bytes = await zip(entries);
	// Every state's moves by default: the incompatible one is left out with a warning instead of failing the import.
	const all = await readCharacterZip(bytes, id, 'all');
	expect(all.states).toEqual([
		{ id, name: 'Test adventurer', animations: 1 },
		{ id: 'second', name: 'Second state', animations: 1, movesCompatible: false }
	]);
	expect(all.project.manifest.rig.animations.map((a) => a.id)).toEqual(['default', 'walking']);
	expect(all.warningKeys).toContainEqual(
		expect.objectContaining({ key: 'import.warning.stateMovesLeftOut' })
	);
	await expect(readCharacterZip(bytes, id, [id, 'second'])).rejects.toMatchObject({
		stateId: id,
		message: expect.stringContaining('different character size or camera view')
	});
	expect((await readCharacterZip(bytes)).project.manifest.rig.animations).toHaveLength(2);
});

test.each([null, 'bad'])(
	'PixelLab marks malformed sibling animation metadata unreadable and permits excluding it: %j',
	async (animations) => {
		const entries = await pixelLabFiles(),
			meta = JSON.parse(new TextDecoder().decode(entries[0].data));
		meta.states[1].frames.animations = animations;
		entries[0].data = enc.encode(JSON.stringify(meta));
		const bytes = await zip(entries);
		await expect(readCharacterZip(bytes, id, 'all')).rejects.toMatchObject({
			stateId: id,
			states: [
				{ id, name: 'Test adventurer', animations: 1 },
				{ id: 'second', name: 'Second state', animations: null }
			],
			message: expect.stringContaining('Uncheck that state’s moves to continue')
		});
		expect(
			(await readCharacterZip(bytes, id, [id])).project.manifest.rig.animations.map(
				(animation) => animation.id
			)
		).toEqual(['default', 'walking']);
	}
);

test.each([
	[{ name: 123 }, 'character name must be text'],
	[{ name: 'Test', prompt: {} }, 'character prompt must be text'],
	[{ name: 'Test', template_id: {} }, 'character template must be text'],
	[{ name: 'Test', view: {} }, 'unsupported camera view'],
	[{ name: 'Test', size: { width: 48, height: 1.5 } }, 'size must contain positive whole-pixel']
])(
	'PixelLab refuses malformed consumed character information before it reaches the UI: %j',
	async (metadata, message) => {
		await expect(
			readCharacterZip(
				await zip([
					{ name: 'metadata.json', data: enc.encode(JSON.stringify(metadata)) },
					{ name: 'rotations/south.png', data: await encodePngBytes(sprite(80)) }
				])
			)
		).rejects.toThrow(message);
	}
);

test('PixelLab preserves optional null fallbacks and ignores metadata fields overridden by the actual character', async () => {
	const entries = [
		{
			name: 'metadata.json',
			data: enc.encode(
				JSON.stringify({ name: null, prompt: null, template_id: null, view: null, size: null })
			)
		},
		{ name: 'rotations/south.png', data: await encodePngBytes(sprite(80)) }
	];
	const fallback = (await readCharacterZip(await zip(entries))).project.manifest;
	expect(fallback.name).toBe('Imported character');
	expect(fallback.rig.view).toBe('low top-down');
	expect(fallback.rig.template).toBe('mannequin');
	entries[0].data = enc.encode(
		JSON.stringify({
			name: 'Actual name',
			prompt: 'Actual prompt',
			character: { name: 123, prompt: {} }
		})
	);
	const overridden = (await readCharacterZip(await zip(entries))).project.manifest;
	expect(overridden.name).toBe('Actual name');
	expect(overridden.items[0].prompt).toBe('Actual prompt');
});

test('PixelLab validates selected metadata and included sibling geometry while leaving unused sibling prompts alone', async () => {
	const entries = await pixelLabFiles(),
		meta = JSON.parse(new TextDecoder().decode(entries[0].data));
	meta.states[0].character.prompt = {};
	entries[0].data = enc.encode(JSON.stringify(meta));
	await expect(readCharacterZip(await zip(entries))).rejects.toMatchObject({
		stateId: id,
		states: expect.any(Array),
		message: expect.stringContaining('character prompt must be text')
	});
	meta.states[0].character.prompt = 'Valid base';
	meta.states[1].character.prompt = {};
	meta.states[1].character.template_id = {};
	meta.states[1].frames.animations = { attack: meta.states[0].frames.animations.walking };
	entries[0].data = enc.encode(JSON.stringify(meta));
	expect(
		(await readCharacterZip(await zip(entries), id, 'all')).project.manifest.items[0].prompt
	).toBe('Valid base');
	meta.states[1].character.size = { width: '48', height: 48 };
	entries[0].data = enc.encode(JSON.stringify(meta));
	const bytes = await zip(entries);
	expect((await readCharacterZip(bytes, id, 'all')).states?.[1].movesCompatible).toBe(false);
	await expect(readCharacterZip(bytes, id, [id, 'second'])).rejects.toThrow(
		'invalid size or camera metadata'
	);
	expect(
		(await readCharacterZip(bytes, id, [id])).project.manifest.rig.animations.map(
			(animation) => animation.id
		)
	).toEqual(['default', 'walking']);
});

test.each(['missing-map', 'empty-map', 'extra-frame', 'extra-frame-without-suffix'] as const)(
	'PixelLab refuses animation PNGs its selected state cannot account for: %s',
	async (layout) => {
		const entries = await pixelLabFiles(),
			meta = JSON.parse(new TextDecoder().decode(entries[0].data));
		meta.states = meta.states.slice(0, 1);
		if (layout === 'missing-map') delete meta.states[0].frames.animations;
		else if (layout === 'empty-map') meta.states[0].frames.animations = {};
		else
			entries.push({
				name: `Idle/animations/walking/south/frame_002${layout === 'extra-frame' ? '.png' : ''}`,
				data: entries[1].data
			});
		entries[0].data = enc.encode(JSON.stringify(meta));
		await expect(readCharacterZip(await zip(entries), id, 'all')).rejects.toMatchObject({
			stateId: id,
			states: [{ id, name: 'Test adventurer', animations: null }],
			message: expect.stringContaining('animation file missing from its metadata')
		});
	}
);

test.each(['Idle/Variant', 'animations/Variant'])(
	'PixelLab keeps an unreadable nested %s state separate from an included valid state',
	async (folder) => {
		const entries = await pixelLabFiles(),
			meta = JSON.parse(new TextDecoder().decode(entries[0].data));
		meta.states[1].folder = folder;
		meta.states[1].frames.rotations = { south: `${folder}/rotations/south.png` };
		entries.push(
			{ name: `${folder}/rotations/south.png`, data: entries[1].data },
			{ name: `${folder}/animations/extra/south/frame_0.png`, data: entries[1].data }
		);
		entries[0].data = enc.encode(JSON.stringify(meta));
		const bytes = await zip(entries);
		const selected = await readCharacterZip(bytes, id, [id]);
		expect(selected.project.manifest.rig.animations.map((animation) => animation.id)).toEqual([
			'default',
			'walking'
		]);
		expect(selected.states?.find((state) => state.id === 'second')?.animations).toBeNull();
		await expect(readCharacterZip(bytes, id, 'all')).rejects.toMatchObject({
			message: expect.stringContaining('Uncheck that state’s moves to continue'),
			translation: {
				key: 'import.error.fixState',
				vars: { detail: { key: 'import.error.undeclaredAnimation' } }
			}
		});
	}
);

test('PixelLab rejects orphan or ambiguously owned animation PNGs without guessing their state', async () => {
	const entries = await pixelLabFiles();
	for (const path of [
		'Unknown/animations/walk/south/frame_0.png',
		'Idle/animations/walking/south/frame_002.png'
	]) {
		const bytes = await zip([...entries, { name: path, data: entries[1].data }]);
		await expect(readCharacterZip(bytes)).rejects.toThrow(
			'animation file without an unambiguous state layout'
		);
		expect(
			(await readCharacterZip(bytes, id, [])).project.manifest.rig.animations.map(
				(animation) => animation.id
			)
		).toEqual(['default']);
	}
});

test('PixelLab metadata references remain authoritative inside animation-named folders and ordinary artwork extras stay harmless', async () => {
	const entries = await pixelLabFiles(),
		meta = JSON.parse(new TextDecoder().decode(entries[0].data));
	const old = meta.states[0].frames.animations.walking.south[0],
		path = 'Artwork/animations/explicit custom.PNG';
	meta.states[0].frames.animations.walking.south[0] = path;
	entries.find((entry) => entry.name === old)!.name = path;
	entries[0].data = enc.encode(JSON.stringify(meta));
	entries.push(
		{ name: 'preview.png', data: entries[1].data },
		{ name: 'Artwork/myanimations/icon.png', data: entries[1].data }
	);
	const imported = await readCharacterZip(await zip(entries));
	expect(imported.project.manifest.rig.animations.map((animation) => animation.id)).toEqual([
		'default',
		'walking'
	]);
	expect(imported.project.manifest.items[0].layers[0].cells!.walking.south).toHaveLength(2);
});

test.each(['animations/walk/south/FRAME_0.PNG', 'animations/walk/south/frame_1'])(
	'PixelLab leaves out a move whose frame order cannot be proven, with a warning: %s',
	async (path) => {
		const png = await encodePngBytes(sprite(80));
		const imported = await readCharacterZip(
			await zip([
				{ name: 'metadata.json', data: enc.encode(JSON.stringify({ name: 'Partial character' })) },
				{ name: 'rotations/south.png', data: png },
				{ name: 'animations/walk/south/frame_0.png', data: png },
				{ name: 'animations/run/south/frame_0.png', data: png },
				{ name: path, data: png }
			])
		);
		expect(imported.project.manifest.rig.animations.map(({ id }) => id)).toEqual([
			'default',
			'run'
		]);
		expect(imported.warnings).toContain(
			'“walk” was left out: its animation frames could not be read. Export it again with individual numbered frames.'
		);
	}
);

test.each([
	['rotations/EAST.PNG', 'Unsupported rotation image path'],
	['rotations/diagonal.png', 'Unsupported rotation image path']
])(
	'PixelLab refuses unconsumed standing PNG data instead of importing a partial character: %s',
	async (path, message) => {
		const png = await encodePngBytes(sprite(80));
		await expect(
			readCharacterZip(
				await zip([
					{
						name: 'metadata.json',
						data: enc.encode(JSON.stringify({ name: 'Partial character' }))
					},
					{ name: 'rotations/south.png', data: png },
					{ name: 'animations/walk/south/frame_0.png', data: png },
					{ name: path, data: png }
				])
			)
		).rejects.toThrow(`${message}: ${path}`);
	}
);

test('PixelLab preserves distinct animation labels that collide after normalization or contain path separators', async () => {
	const entries = await pixelLabFiles(),
		meta = JSON.parse(new TextDecoder().decode(entries[0].data)),
		clip = meta.states[0].frames.animations.walking;
	meta.states[0].frames.animations = { __Walk__: clip, Walk: clip, 'A/B': clip, 'A B': clip };
	entries[0].data = enc.encode(JSON.stringify(meta));
	expect(
		(await readCharacterZip(await zip(entries))).project.manifest.rig.animations.map((a) => a.id)
	).toEqual(['default', 'walk', 'walk-copy', 'a-b', 'a-b-copy']);
});

test('PixelLab animations default to looping regardless of their names', async () => {
	const entries = await pixelLabFiles(),
		meta = JSON.parse(new TextDecoder().decode(entries[0].data));
	const clip = meta.states[0].frames.animations.walking;
	meta.states[0].frames.animations = Object.fromEntries(
		['jump', 'cast', 'swim', 'dance', 'death', 'attack', 'soldier-walk', 'custom'].map((name) => [
			name,
			clip
		])
	);
	entries[0].data = enc.encode(JSON.stringify(meta));
	const animations = (await readCharacterZip(await zip(entries), id)).project.manifest.rig
		.animations;
	expect(animations).toHaveLength(9);
	expect(animations.every((animation) => animation.loop === true)).toBe(true);
});

test('PixelLab legacy root exports import; opaque cropping is refused', async () => {
	const entries = [
		{ name: 'metadata.json', data: enc.encode(JSON.stringify({ name: 'Legacy' })) },
		{ name: 'rotations/south.png', data: await encodePngBytes(sprite(100)) }
	];
	expect((await readCharacterZip(await zip(entries))).project.manifest.name).toBe('Legacy');
	const huge = makeImg(272, 272);
	huge.data.set([255, 0, 0, 255], 0);
	entries[1].data = await encodePngBytes(huge);
	await expect(readCharacterZip(await zip(entries))).rejects.toThrow('visible pixels');
});

test('PixelLab metadata supports arbitrary safe frame paths inside nested enclosing folders', async () => {
	const entries = await pixelLabFiles(),
		original = await readCharacterZip(await zip(entries));
	const meta = JSON.parse(new TextDecoder().decode(entries[0].data));
	const paths = new Map(
		entries.slice(1).map((e, i) => [e.name, `Artwork/深い folder/custom ${i}.PNG`])
	);
	for (const state of meta.states) {
		for (const [dir, path] of Object.entries(state.frames.rotations))
			state.frames.rotations[dir] = paths.get(path as string);
		for (const dirs of Object.values(state.frames.animations))
			for (const [dir, frames] of Object.entries(dirs as Record<string, string[]>))
				(dirs as Record<string, string[]>)[dir] = frames.map((p) => paths.get(p)!);
	}
	const nested = [
		{ name: 'My download/Character/metadata.json', data: enc.encode(JSON.stringify(meta)) },
		...entries
			.slice(1)
			.map((e) => ({ name: `My download/Character/${paths.get(e.name)}`, data: e.data })),
		{ name: 'README.txt', data: enc.encode('unrelated packaging') }
	];
	const actual = await readCharacterZip(await zip(nested, { deflate: true }));
	expect(actual.project.manifest).toEqual(original.project.manifest);
	expect(actual.project.images).toEqual(original.project.images);
});

test('ambiguous character folders and PNG-only ZIPs explain their unsupported layout', async () => {
	const entries = await pixelLabFiles();
	await expect(
		readCharacterZip(
			await zip(
				['one', 'two'].flatMap((root) => entries.map((e) => ({ ...e, name: `${root}/${e.name}` })))
			)
		)
	).rejects.toThrow('multiple character folders');
	await expect(
		readCharacterZip(await zip(entries.filter((e) => e.name !== 'metadata.json')))
	).rejects.toThrow('direction and frame layout');
});

test('PixelLab packed spritesheet ZIPs explain the missing frame layout instead of guessing one', async () => {
	await expect(
		readCharacterZip(
			await zip([
				{ name: 'Character.png', data: await encodePngBytes(sprite(80)) },
				{
					name: 'Character.json',
					data: enc.encode(
						JSON.stringify({ cell_size: 48, rows: [{ animation: 'walk', direction: 'south' }] })
					)
				}
			])
		)
	).rejects.toThrow('Arbitrary PNG folders and spritesheet ZIPs need a direction and frame layout');
});

test.each(['../bad', '/absolute', 'C:/bad', 'dir\\bad', 'dir/./bad', 'dir/../bad'])(
	'ZIP paths cannot escape their character root: %s',
	async (name) => {
		await expect(unzip(await zip([{ name, data: enc.encode('invalid path') }]))).rejects.toThrow(
			'unsafe file path'
		);
	}
);

test.each(['encrypted', 'compression', 'expanded', 'split'] as const)(
	'ZIP guard rejects %s headers before reading file data',
	async (invalid) => {
		const bytes = await zip([{ name: 'a', data: enc.encode('bounded payload') }]),
			view = new DataView(bytes.buffer);
		const end = bytes.length - 22,
			central = view.getUint32(end + 16, true);
		if (invalid === 'encrypted')
			view.setUint16(central + 8, view.getUint16(central + 8, true) | 1, true);
		else if (invalid === 'compression') view.setUint16(central + 10, 99, true);
		else if (invalid === 'expanded') view.setUint32(central + 24, 64 * 1024 * 1024 + 1, true);
		else view.setUint16(end + 4, 1, true);
		await expect(unzip(bytes)).rejects.toThrow(
			invalid === 'split'
				? 'Split, ZIP64 or oversized archives'
				: 'too large, encrypted, or uses unsupported compression'
		);
	}
);

test('ZIP guard limits entry count and rejects an empty file with clear errors', async () => {
	const entries = Array.from({ length: 5001 }, (_, index) => ({
		name: `file-${index}`,
		data: new Uint8Array()
	}));
	await expect(unzip(await zip(entries))).rejects.toThrow('Split, ZIP64 or oversized archives');
	await expect(unzip(new Uint8Array())).rejects.toMatchObject({
		message: 'This file is not a supported ZIP archive.',
		translation: { key: 'zip.unsupported' }
	});
});

test('sparse imported clips can be dressed without planning missing base frames', async () => {
	const { project } = await readCharacterZip(await zip(await pixelLabFiles()));
	const ctx = {
		rec: { id: 'rig-test', savedAt: '', origin: 'studio' as const, manifest: project.manifest },
		project
	};
	const selected = coverage(ctx);
	expect(selected.clipDirs?.walking).toEqual(['south']);
	const plan = planItem(project.manifest.rig, { ...selected, key: 'green', method: 'anchor' });
	const keys = plan.flatMap((c) => c.cells);
	expect(keys).toContain('walking/south/1');
	expect(keys).not.toContain('walking/east/0');
	for (const key of keys) expect(baseCell(ctx, key).w).toBe(64); // includes the imported Default move
	const long = {
		...project.manifest.rig,
		animations: [{ id: 'long', cells: 32, loop: true, frames: [] }]
	};
	const chunks = planItem(long, {
		anims: ['long'],
		dirs: ['south'],
		key: 'green',
		method: 'anchor'
	});
	expect(chunks.flatMap((c) => c.cells).sort()).toEqual(
		Array.from({ length: 32 }, (_, i) => `long/south/${i}`).sort()
	);
	expect(chunks.every((c, i) => c.cells.length <= (i ? 15 : 16))).toBe(true);
});

test('state choices survive an incompatible first PixelLab state', async () => {
	const entries = await pixelLabFiles(),
		meta = JSON.parse(new TextDecoder().decode(entries[0].data));
	const big = makeImg(272, 272);
	big.data.set([1, 2, 3, 255], 0);
	entries.push({ name: 'oversize.png', data: await encodePngBytes(big) });
	meta.states[0].frames.rotations = { south: 'oversize.png' };
	entries[0].data = enc.encode(JSON.stringify(meta));
	const bytes = await zip(entries);
	await expect(readCharacterZip(bytes)).rejects.toBeInstanceOf(CharacterImportError);
	await readCharacterZip(bytes).catch((e: CharacterImportError) =>
		expect(e.states).toHaveLength(2)
	);
	const second = await readCharacterZip(bytes, 'second');
	expect(second.project.manifest.name).toBe('Imported character');
	expect(second.stateId).toBe('second');
});

test('PixelDoll export restores editable original cells, outfits, rest rig and dressed views', async () => {
	const p = await loadFixture(
		async (path) =>
			new Uint8Array(await readFile(new URL(`../../public/fixtures/s2/${path}`, import.meta.url)))
	);
	// Include an item keyframe which is neither a layer cell nor a base rest frame.
	const dressed = sprite(222),
		hash = await cellHash(dressed);
	p.images.set(hash, dressed);
	p.manifest.items[1].dressed = { south: hash };
	const extra = {
		character: { id, looks: 'test appearance' },
		skeletons: {},
		rigQa: { warnings: [] }
	};
	const out = await exportFiles(p, {
		engines: ['generic'],
		baked: false,
		includeEditable: true,
		projectData: extra
	});
	expect(out.errors).toEqual([]);
	const result = await readCharacterZip(await zip(out.entries, { deflate: true }));
	expect(result.project.manifest).toEqual(p.manifest);
	expect(result.extra).toEqual(extra);
	expectPixels(result.project.images.get(hash), dressed);
	for (const [h, im] of p.images)
		if (result.project.images.has(h)) expectPixels(result.project.images.get(h), im, h);
});

test('editable engine ZIPs support an enclosing folder above the nested source', async () => {
	const { project } = await readCharacterZip(await zip(await pixelLabFiles()));
	const exported = await exportFiles(project, {
		engines: ['generic'],
		baked: false,
		includeEditable: true
	});
	expect(exported.entries.some(({ name }) => name === '.pixeldoll/project.json')).toBe(true);
	const wrapped = exported.entries.map((e) => ({ ...e, name: `My character/${e.name}` }));
	expect((await readCharacterZip(await zip(wrapped))).project.manifest).toEqual(project.manifest);
});

test('an editable ZIP carries Play choices but never the linked mount, and one from elsewhere never links a character here', async () => {
	const { project } = await readCharacterZip(await zip(await pixelLabFiles()));
	project.manifest.rig.mount = { character: 'rig-private' };
	project.manifest.play = { roles: { attack: 'walking' }, mountAttacks: true };
	const entries = await projectEntries(project);
	const entry = entries.find(({ name }) => name === 'project.json')!;
	const text = new TextDecoder().decode(entry.data);
	expect(text).not.toContain('rig-private');
	const data = JSON.parse(text);
	data.manifest.rig.mount = { character: 'rig-private' };
	// Its Play choices travel, without what a file from elsewhere got wrong.
	data.manifest.play.ridingPose = 7;
	entry.data = enc.encode(JSON.stringify(data));
	const { manifest } = (await readCharacterZip(await zip(entries))).project;
	expect(manifest.rig.mount).toBeUndefined();
	expect(manifest.play).toEqual(project.manifest.play);
	expect(project.manifest.rig.mount).toEqual({ character: 'rig-private' });
});

test('editable character and move ZIPs retain pinned artwork after the source State is gone', async () => {
	const { project } = await readCharacterZip(await zip(await pixelLabFiles()));
	const { rig } = project.manifest;
	const move = rig.animations.find(({ id }) => id === 'walking')!;
	const artwork = makeImg(rig.cell.w, rig.cell.h);
	artwork.data.set([223, 105, 34, 255], (artwork.w + 1) * 4);
	const reference = await cellHash(artwork);
	const referenceKeypoints = LABELS.map((label) => ({ label, x: 0.25, y: 0.5 }));
	project.images.set(reference, artwork);
	(move.sources ??= {}).south = {
		route: 'skeleton-v3',
		reference,
		referenceKeypoints,
		provenance: []
	};
	for (const source of [project, await moveProject(project, move.id)]) {
		const out = await exportFiles(source, {
			engines: ['generic'],
			baked: false,
			includeEditable: true
		});
		expect(out.errors).toEqual([]);
		const restored = (await readCharacterZip(await zip(out.entries))).project;
		expectPixels(restored.images.get(reference), artwork);
		expect(
			restored.manifest.rig.animations.find(({ id }) => id === move.id)?.sources?.south
		).toMatchObject({ reference, referenceKeypoints });
		// The Studio's Download ZIP path rebuilds the image set itself.
		const [preset] = source.manifest.presets;
		const built = await buildExport(source, {
			engine: 'generic',
			baked: false,
			includeEditable: true,
			look: { items: preset.items, variants: preset.variants },
			settings: defaultExportSettings()
		});
		expect(built.errors).toEqual([]);
		const rebuilt = (await readCharacterZip(built.zip!)).project;
		expectPixels(rebuilt.images.get(reference), artwork);
		expect(
			rebuilt.manifest.rig.animations.find(({ id }) => id === move.id)?.sources?.south
		).toMatchObject({ reference, referenceKeypoints });
	}
});

test('editable projects preserve slot metadata while the runtime manifest keeps only its label', async () => {
	const p = await equipmentFixture();
	const slot = {
		id: 'quiver',
		label: 'Quiver',
		origin: 'back' as const,
		profile: 'back' as const,
		wardrobeOrder: 3,
		wardrobeHidden: true,
		promptTemplate: 'Add {{description}}.',
		z: 95,
		bgZ: 4,
		class: 'worn' as const,
		anchor: 'neck' as const
	};
	p.manifest.slots.push(slot);
	const out = await exportFiles(p, { engines: ['generic'], baked: false, includeEditable: true });
	expect(out.errors).toEqual([]);
	const reimported = await readCharacterZip(await zip(out.entries, { deflate: true }));
	expect(reimported.project.manifest.slots.find((entry) => entry.id === 'quiver')).toEqual(slot);
	const runtime = JSON.parse(
		new TextDecoder().decode(out.entries.find((entry) => entry.name === 'manifest.json')!.data)
	);
	expect(runtime.slots.find((entry: { id: string }) => entry.id === 'quiver')).toEqual({
		id: 'quiver',
		z: 95,
		bgZ: 4,
		class: 'worn',
		anchor: 'neck',
		label: 'Quiver'
	});
});

test('editable import rejects an invalid occupied anchor coordinate', async () => {
	const { project } = await readCharacterZip(await zip(await pixelLabFiles()));
	const { rig } = project.manifest;
	const { id, cells } = rig.animations[0];
	rig.anchors = {
		hip: { [id]: { south: Array.from({ length: cells }, () => [1.5, 12]) } }
	};
	await expect(readCharacterZip(await zip(await projectEntries(project)))).rejects.toThrow(
		'The character has an invalid or oversized rig.'
	);
});

test('editable import rejects unsupported slot metadata with an actionable message', async () => {
	const imported = await readCharacterZip(await zip(await pixelLabFiles()));
	const entries = await projectEntries(imported.project);
	const projectEntry = entries.find((entry) => entry.name === 'project.json')!;
	const data = JSON.parse(new TextDecoder().decode(projectEntry.data));
	data.manifest.slots.push({ id: 'quiver', z: 95, class: 'worn', profile: 'ring' });
	projectEntry.data = enc.encode(JSON.stringify(data));
	await expect(readCharacterZip(await zip(entries))).rejects.toThrow(
		'behavior profile "ring" is not supported'
	);
});

test('editable import reports malformed slot entries instead of crashing', async () => {
	const imported = await readCharacterZip(await zip(await pixelLabFiles()));
	const entries = await projectEntries(imported.project);
	const projectEntry = entries.find((entry) => entry.name === 'project.json')!;
	const data = JSON.parse(new TextDecoder().decode(projectEntry.data));
	data.manifest.slots.push(null);
	projectEntry.data = enc.encode(JSON.stringify(data));
	await expect(readCharacterZip(await zip(entries))).rejects.toThrow('slot entry has no id');
});

test('editable import leaves out damaged saved details with a warning instead of failing later', async () => {
	const imported = await readCharacterZip(await zip(await pixelLabFiles()));
	const entries = await projectEntries(imported.project);
	const projectEntry = entries.find((entry) => entry.name === 'project.json')!;
	const data = JSON.parse(new TextDecoder().decode(projectEntry.data));
	Object.assign(data, {
		skeletons: { 'default/south/0': null }, // Frame size reads every point of every skeleton
		character: { id: 7 },
		rigQa: { kept: true }
	});
	projectEntry.data = enc.encode(JSON.stringify(data));
	const result = await readCharacterZip(await zip(entries));
	expect(result.extra).toEqual({ rigQa: { kept: true } });
	expect(result.warningKeys).toEqual([
		expect.objectContaining({ key: 'import.warning.detailsDropped' })
	]);
});

test('editable import leaves out a stowed look with an unknown target or no layer, with a warning', async () => {
	const imported = await readCharacterZip(await zip(await pixelLabFiles()));
	const entries = await projectEntries(imported.project);
	const projectEntry = entries.find((entry) => entry.name === 'project.json')!;
	const data = JSON.parse(new TextDecoder().decode(projectEntry.data));
	const [first] = data.manifest.items;
	first.stow = { target: 'constructor', layer: first.layers[0], provenance: [] };
	projectEntry.data = enc.encode(JSON.stringify(data));
	const result = await readCharacterZip(await zip(entries));
	expect(result.project.manifest.items[0].stow).toBeUndefined();
	expect(result.warningKeys).toEqual([
		expect.objectContaining({ key: 'import.warning.stowDropped' })
	]);
});

test('editable import refuses an empty project file with a clear message', async () => {
	const imported = await readCharacterZip(await zip(await pixelLabFiles()));
	const entries = await projectEntries(imported.project);
	entries.find((entry) => entry.name === 'project.json')!.data = enc.encode('null');
	await expect(readCharacterZip(await zip(entries))).rejects.toThrow(
		'This PixelDoll project version is not supported.'
	);
});

test('an empty direction row in a layer validates instead of crashing', async () => {
	const p = await loadFixture(
		async (path) =>
			new Uint8Array(await readFile(new URL(`../../public/fixtures/s2/${path}`, import.meta.url)))
	);
	const layer = p.manifest.items.find((item) => item.layers.length)!.layers[0];
	const [anim, dirs] = Object.entries(layer.cells!)[0];
	const dir = Object.keys(dirs)[0] as DirectionName;
	layer.cells![anim][dir] = null as never;
	expect(validate(p)).toEqual([]);
});

test('editable import verifies referenced image hashes', async () => {
	const imported = await readCharacterZip(await zip(await pixelLabFiles()));
	const entries = await projectEntries(imported.project);
	entries.find((e) => e.name.startsWith('cells/'))!.data = await encodePngBytes(sprite(1));
	await expect(readCharacterZip(await zip(entries))).rejects.toThrow('stored hash');
});

test('PixelLab ID parsing permits only UUIDs and official links', () => {
	expect(characterId(id)).toBe(id);
	expect(characterId(`https://pixellab.ai/characters/${id}`)).toBe(id);
	expect(characterId(`https://pixellab.ai/character-creator?character_id=${id}`)).toBe(id);
	expect(() => characterId(`https://evil.example/${id}`)).toThrow('pixellab.ai');
	expect(() => characterId('not-an-id')).toThrow('UUID');
});

test('library import uses GET only and never sends a key to the public ZIP', async () => {
	const fetch = vi
		.fn()
		.mockResolvedValueOnce(new Response(JSON.stringify({ characters: [], total: 0 })))
		.mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3])));
	vi.stubGlobal('fetch', fetch);
	try {
		await listCharacters('test-only-key', 20);
		expect(fetch.mock.calls[0][0]).toContain('/characters?limit=20&offset=20');
		expect(fetch.mock.calls[0][1].method).toBe('GET');
		expect(await downloadCharacter(id)).toEqual(new Uint8Array([1, 2, 3]));
		expect(fetch.mock.calls[1][0]).toBe(`https://api.pixellab.ai/v2/characters/${id}/zip`);
		expect(fetch.mock.calls[1][1].headers).toBeUndefined();
		expect(fetch.mock.calls[1][1].credentials).toBe('omit');
		expect(fetch.mock.calls[1][1].cache).toBe('no-store');
	} finally {
		vi.unstubAllGlobals();
	}
});

test('closing import aborts both library and ZIP reads without removing their timeout signals', async () => {
	const fetch = vi
		.fn()
		.mockResolvedValueOnce(new Response(JSON.stringify({ characters: [], total: 0 })))
		.mockResolvedValueOnce(new Response(new Uint8Array([1])));
	const reads = new AbortController();
	vi.stubGlobal('fetch', fetch);
	try {
		await listCharacters('test-only-key', 0, reads.signal);
		await downloadCharacter(id, reads.signal);
		const signals = fetch.mock.calls.map((c) => c[1].signal as AbortSignal);
		expect(signals.every((s) => s !== reads.signal && !s.aborted)).toBe(true);
		reads.abort();
		expect(signals.every((s) => s.aborted && s.reason.name === 'AbortError')).toBe(true);
	} finally {
		vi.unstubAllGlobals();
	}
});

test('import bounds repeated logical frame references before decoding their images', async () => {
	const { project } = await readCharacterZip(await zip(await pixelLabFiles()));
	const m = structuredClone(project.manifest);
	m.rig.animations = [{ id: 'idle', cells: 120, loop: true, frames: [{ cell: 0, ms: 100 }] }];
	m.items = Array.from({ length: 200 }, (_, i) => ({
		...structuredClone(m.items[0]),
		id: i ? `item-${i}` : 'base',
		slot: i ? 'head' : 'body',
		layers: [
			{
				id: 'main' as const,
				role: 'fg' as const,
				z: 10,
				cell: { w: 256, h: 256 },
				cells: { idle: { south: Array.from({ length: 120 }, () => m.rig.baseHash) } }
			}
		]
	}));
	const archive = () =>
		zip([
			{
				name: 'project.json',
				data: enc.encode(JSON.stringify({ format: 'pixeldoll-project/1', manifest: m }))
			}
		]);
	await expect(readCharacterZip(await archive())).rejects.toThrow(
		'including repeated frame references'
	);
	m.items[0].layers[0].cell!.w = -256;
	await expect(readCharacterZip(await archive())).rejects.toThrow('invalid layer size');
});

test('a PixelLab layered paper-doll download imports its base and every variant as aligned items', async () => {
	const pad = (im: Img, by: number) => {
		const out = makeImg(im.w + 2 * by, im.h + 2 * by);
		for (let y = 0; y < im.h; y++)
			out.data.set(im.data.subarray(y * im.w * 4, (y + 1) * im.w * 4), ((y + by) * out.w + by) * 4);
		return out;
	};
	const png = async (name: string, im: Img) => ({ name, data: await encodePngBytes(im) });
	const layout = {
		size: { width: 48, height: 48 },
		directions: ['east', 'west'],
		slots: [
			{ name: 'bottoms', variants: [{ description: 'Pants', folder: 'bottoms/1_Pants' }] },
			{ name: 'shoes', variants: [{ description: 'Boots', folder: 'shoes/2_Boots' }] },
			{
				name: 'held',
				variants: [
					{ description: 'Dagger', folder: 'held/5_Dagger' },
					{ description: 'Sword', folder: 'held/3_Sword' },
					{ description: 'Ghost', folder: 'held/4_Ghost' }
				]
			}
		],
		poses: [{ name: 'Base', description: null, folder: 'base' }],
		animations: [
			{
				action: 'walk',
				canvas: { east: { width: 56, height: 56, dx: 4, dy: 4 } },
				directions: ['east']
			}
		]
	};
	const bytes = await zip([
		{ name: 'Side_Hero/layers/paperdoll.json', data: enc.encode(JSON.stringify(layout)) },
		await png('Side_Hero/with the outfit/Side_Hero-Rotations-E-W.png', makeImg(4, 4)),
		await png('Side_Hero/layers/poses/base/east.png', sprite(100, 18)),
		await png('Side_Hero/layers/poses/base/west.png', sprite(110, 20)),
		await png('Side_Hero/layers/layers/bottoms/1_Pants/base/east.png', sprite(20, 18)),
		await png('Side_Hero/layers/layers/bottoms/1_Pants/base/west.png', sprite(21, 20)),
		await png('Side_Hero/layers/layers/shoes/2_Boots/base/east.png', sprite(30, 18)),
		await png('Side_Hero/layers/layers/shoes/2_Boots/base/west.png', makeImg(48, 48)),
		await png('Side_Hero/layers/layers/held/5_Dagger/base/east.png', sprite(50, 18)),
		await png('Side_Hero/layers/layers/held/3_Sword/base/east.png', sprite(40, 18)),
		await png('Side_Hero/layers/animations/1_walk/east/base/00.png', pad(sprite(100, 16), 4)),
		await png('Side_Hero/layers/animations/1_walk/east/base/01.png', pad(sprite(100, 19), 4)),
		await png(
			'Side_Hero/layers/animations/1_walk/east/held__3_Sword/00.png',
			pad(sprite(40, 16), 4)
		),
		await png(
			'Side_Hero/layers/animations/1_walk/east/held__3_Sword/01.png',
			pad(sprite(40, 19), 4)
		)
	]);
	const imported = await readCharacterZip(bytes, undefined, 'all');
	const { manifest: m } = imported.project;
	expect(m.name).toBe('Side Hero');
	expect(m.rig.view).toBe('side');
	expect(m.rig.directions).toEqual([{ id: 'east' }, { id: 'west' }]);
	expect(m.rig.animations.map((a) => `${a.id}:${a.cells}`)).toEqual(['default:1', 'walk:2']);
	expect(m.items.map((item) => [item.name, item.slot, item.layers[0].z])).toEqual([
		['Base body', 'body', 10],
		['Pants', 'legs', 30],
		['Boots', 'feet', 31], // PixelLab draws shoes over bottoms
		['Dagger', 'main_hand', 150],
		['Sword', 'main_hand', 150]
	]);
	expect(m.presets[0].items).toEqual({
		body: 'base',
		legs: 'legs-pants',
		feet: 'feet-boots',
		main_hand: 'main_hand-sword' // the variant PixelLab drew on the walk, though Dagger is listed first
	});
	expect(m.presets[1]).toMatchObject({ name: 'Base', items: { body: 'base' } });
	expect(imported.warningKeys).toContainEqual(
		expect.objectContaining({ key: 'import.warning.paperDollVariant', vars: { item: 'Ghost' } })
	);
	expect(validate(imported.project)).toEqual([]);
	// Each layer lands on exactly the base pixels it was drawn over, including the larger animation canvas.
	const opaque = (im: Img | null) =>
		Array.from({ length: im!.w * im!.h }, (_, i) => im!.data[i * 4 + 3] > 0);
	const base = m.items[0].layers[0],
		sword = m.items[4];
	for (const [move, frame] of [
		['default', 0],
		['walk', 0],
		['walk', 1]
	] as const)
		expect(opaque(cellImg(imported.project, sword.layers[0], move, 'east', frame))).toEqual(
			opaque(cellImg(imported.project, base, move, 'east', frame))
		);
	expect(sword.coverage).toEqual(['default/east/0', 'walk/east/0', 'walk/east/1']);
	expect(cellImg(imported.project, m.items[2].layers[0], 'default', 'west', 0)).toBeNull();
	const mirrored = await configureImportedDirections(imported.project, [
		{ id: 'east' },
		{ id: 'west', mirrorOf: 'east' }
	]);
	expect(validate(mirrored)).toEqual([]);
	expect(mirrored.manifest.items).toHaveLength(5);
});

test('an oblique PixelLab character imports as high top-down with a note', async () => {
	const imported = await readCharacterZip(
		await zip([
			{
				name: 'metadata.json',
				data: enc.encode(JSON.stringify({ name: 'Oblique knight', view: 'oblique' }))
			},
			{ name: 'rotations/south.png', data: await encodePngBytes(sprite(100)) }
		])
	);
	expect(imported.project.manifest.rig.view).toBe('high top-down');
	expect(imported.warningKeys).toContainEqual({ key: 'import.warning.obliqueView' });
});

test('a paper-doll download wears what its outfit sheet shows and places moves by their canvas offset', async () => {
	const png = async (name: string, im: Img) => ({ name, data: await encodePngBytes(im) });
	const shift = (im: Img, w: number, h: number, dx: number, dy: number) => {
		const out = makeImg(w, h);
		for (let y = 0; y < im.h; y++)
			for (let x = 0; x < im.w; x++)
				if (x + dx >= 0 && y + dy >= 0 && x + dx < w && y + dy < h)
					out.data.set(
						im.data.subarray((y * im.w + x) * 4, (y * im.w + x) * 4 + 4),
						((y + dy) * w + x + dx) * 4
					);
		return out;
	};
	const over = (...layers: Img[]) => {
		const out = makeImg(layers[0].w, layers[0].h);
		for (const im of layers)
			for (let i = 0; i < im.data.length; i += 4)
				if (im.data[i + 3]) out.data.set(im.data.subarray(i, i + 4), i);
		return out;
	};
	const base = sprite(100, 18),
		red = sprite(200, 18),
		blue = sprite(30, 18);
	const layout = {
		size: { width: 48, height: 48 },
		directions: ['east'],
		slots: [
			{
				name: 'top',
				variants: [
					{ description: 'Red', folder: 'top/1_Red' },
					{ description: 'Blue', folder: 'top/2_Blue' }
				]
			},
			{ name: 'head', variants: [{ description: 'Cap', folder: 'head/3_Cap' }] }
		],
		poses: [{ name: 'Base', description: null, folder: 'base' }],
		animations: [
			// An odd size difference: centering would put the body a pixel off the canvas offset PixelLab states.
			{
				action: 'walk',
				canvas: { east: { width: 51, height: 51, dx: 1, dy: 2 } },
				directions: ['east']
			},
			{ action: 'jump', canvas: {}, directions: ['east'] }
		]
	};
	const bytes = await zip([
		{ name: 'layers/paperdoll.json', data: enc.encode(JSON.stringify(layout)) },
		// Worn: Blue in the top slot and nothing on the head, though Red is listed first and drawn on the walk.
		await png('with the outfit/Hero-Rotations-E.png', over(base, blue)),
		await png('layers/poses/base/east.png', base),
		await png('layers/layers/top/1_Red/base/east.png', red),
		await png('layers/layers/top/2_Blue/base/east.png', blue),
		await png('layers/layers/head/3_Cap/base/east.png', sprite(60, 18)),
		await png('layers/animations/1_walk/east/base/00.png', shift(base, 51, 51, 1, 2)),
		await png('layers/animations/1_walk/east/base/01.png', shift(base, 51, 51, 1, 2)),
		await png('layers/animations/1_walk/east/top__1_Red/00.png', shift(red, 51, 51, 1, 2)),
		await png('layers/animations/1_walk/east/top__1_Red/01.png', makeImg(40, 40)) // wrong canvas
	]);
	const imported = await readCharacterZip(bytes, undefined, 'all');
	const { manifest: m } = imported.project;
	expect(m.presets[0].items).toEqual({ body: 'base', torso_inner: 'torso_inner-blue' });
	const standing = cellImg(imported.project, m.items[0].layers[0], 'default', 'east', 0);
	expectPixels(cellImg(imported.project, m.items[0].layers[0], 'walk', 'east', 0), standing);
	// Only the mismatched walk frame of Red is left out; its standing view and first walk frame stay.
	expect(m.items.find((item) => item.name === 'Red')!.coverage).toEqual([
		'default/east/0',
		'walk/east/0'
	]);
	expect(imported.warningKeys).toContainEqual({
		key: 'import.warning.paperDollLayers',
		vars: { item: 'Red' }
	});
	expect(imported.warningKeys).toContainEqual({
		key: 'import.warning.skippedMove',
		vars: { move: 'jump' }
	});
	expect(validate(imported.project)).toEqual([]);
});

test('a PixelLab API equipment export imports its bare body and items, wearing what outfit.json says', async () => {
	const png = async (name: string, im: Img) => ({ name, data: await encodePngBytes(im) });
	const base = sprite(100, 18),
		red = sprite(200, 18),
		blue = sprite(30, 18);
	const outfit = {
		character: 'Hero',
		canvas: { width: 48, height: 48 },
		directions: ['east'],
		draw_order: ['top', 'head'],
		// Every slot's order, including the unused back slot under the top.
		slot_order_reference: ['back', 'top', 'head'],
		// Listed head first: items are drawn in stacking order, so the top still goes under the cap.
		items: [
			{ slot: 'head', name: 'Cap', worn: false, folder: 'items/head-cap-3', covers_hair: false },
			{ slot: 'top', name: 'Red', worn: false, folder: 'items/top-red-1' },
			{ slot: 'top', name: 'Blue', worn: true, folder: 'items/top-blue-2' },
			// A nameless item takes its description; one without a folder is left out, not the whole ZIP.
			{ slot: 'back', name: null, description: 'Cape', worn: false, folder: 'items/back-cape-4' },
			{ slot: 'back', name: 'Broken', worn: false }
		],
		animations: [
			// An odd size difference: centering would put the body a pixel off the framing PixelLab states.
			{
				name: 'walk',
				folder: 'walk-1a2b',
				framing: { east: { dx: 1, dy: 2, width: 51, height: 51 } }
			},
			{ name: 'jump', folder: 'jump-3c4d', framing: {} }
		]
	};
	const bytes = await zip([
		{ name: 'Hero-equipment/outfit.json', data: enc.encode(JSON.stringify(outfit)) },
		await png('Hero-equipment/bare/rotations/east.png', base),
		await png('Hero-equipment/items/head-cap-3/rotations/east.png', sprite(60, 18)),
		await png('Hero-equipment/items/top-red-1/rotations/east.png', red),
		await png('Hero-equipment/items/top-blue-2/rotations/east.png', blue),
		await png('Hero-equipment/items/back-cape-4/rotations/east.png', sprite(150, 8)),
		await png('Hero-equipment/bare/animations/walk-1a2b/east/frame_000.png', shift(base, 51, 1, 2)),
		await png(
			'Hero-equipment/items/top-blue-2/animations/walk-1a2b/east/frame_000.png',
			shift(blue, 51, 1, 2)
		)
	]);
	const imported = await readCharacterZip(bytes, undefined, 'all');
	const { manifest: m } = imported.project;
	expect(m.name).toBe('Hero');
	expect(m.items.filter((item) => item.slot !== 'body').map((item) => item.name)).toEqual([
		'Cape',
		'Red',
		'Blue',
		'Cap'
	]);
	// PixelLab says the cap leaves the hair showing, so it shows all of it.
	expect(m.items.find((item) => item.name === 'Cap')!.untucks).toEqual(['hair']);
	expect(imported.warningKeys).toContainEqual({
		key: 'import.warning.paperDollVariant',
		vars: { item: 'Broken' }
	});
	expect(m.presets[0].items).toEqual({ body: 'base', torso_inner: 'torso_inner-blue' });
	const standing = cellImg(imported.project, m.items[0].layers[0], 'default', 'east', 0);
	expectPixels(cellImg(imported.project, m.items[0].layers[0], 'walk', 'east', 0), standing);
	expect(m.items.find((item) => item.name === 'Blue')!.coverage).toEqual([
		'default/east/0',
		'walk/east/0'
	]);
	expect(imported.warningKeys).toContainEqual({
		key: 'import.warning.skippedMove',
		vars: { move: 'jump' }
	});
	expect(validate(imported.project)).toEqual([]);
});

test('Import from PixelLab layers a state’s equipment export onto its character ZIP, keeping every state', async () => {
	const png = async (name: string, im: Img) => ({ name, data: await encodePngBytes(im) });
	const idle = '11111111-1111-4111-8111-111111111111',
		other = '22222222-2222-4222-8222-222222222222';
	const body = sprite(100, 18),
		step = sprite(100, 19),
		cap = sprite(60, 18),
		cape = sprite(150, 8);
	const frames = (folder: string, move: string, n: number) =>
		Array.from({ length: n }, (_, i) => `${folder}/animations/${move}/east/frame_00${i}.png`);
	const character = await zip([
		{
			name: 'metadata.json',
			data: enc.encode(
				JSON.stringify({
					states: [
						{
							character: {
								id: idle,
								name: 'Idle',
								view: 'high top-down',
								size: { width: 48, height: 48 }
							},
							folder: 'Idle',
							frames: {
								rotations: { east: 'Idle/rotations/east.png' },
								animations: { walk: { east: frames('Idle', 'walk', 1) } }
							}
						},
						{
							character: { id: other, name: 'Sit', size: { width: 48, height: 48 } },
							folder: 'Sit',
							frames: { rotations: { east: 'Sit/rotations/east.png' } }
						}
					]
				})
			)
		},
		await png('Idle/rotations/east.png', body),
		await png('Idle/animations/walk/east/frame_000.png', step),
		await png('Sit/rotations/east.png', sprite(90, 18))
	]);
	const outfit = {
		character: 'Idle',
		canvas: { width: 48, height: 48 },
		directions: ['east'],
		draw_order: ['back', 'head'],
		items: [
			{ slot: 'head', name: 'Cap', worn: true, folder: 'items/head-cap-1', covers_hair: true },
			{ slot: 'back', name: 'Cape', worn: false, folder: 'items/back-cape-2' }
		],
		animations: [
			{ name: 'walk', folder: 'walk-1a2b', framing: {} },
			// Only the equipment export has this move, on an odd larger canvas: it lands where the export frames it
			// against the standing view, not centered by size.
			{
				name: 'hop',
				folder: 'hop-3c4d',
				framing: { east: { dx: 1, dy: 2, width: 51, height: 51 } }
			}
		]
	};
	const equipment = await zip([
		{ name: 'outfit.json', data: enc.encode(JSON.stringify(outfit)) },
		await png('bare/rotations/east.png', body),
		await png('items/head-cap-1/rotations/east.png', cap),
		await png('items/back-cape-2/rotations/east.png', cape),
		await png('bare/animations/walk-1a2b/east/frame_000.png', step),
		await png('items/head-cap-1/animations/walk-1a2b/east/frame_000.png', sprite(60, 19)),
		await png('bare/animations/hop-3c4d/east/frame_000.png', shift(body, 51, 1, 2)),
		await png(
			'items/head-cap-1/animations/hop-3c4d/east/frame_000.png',
			shift(sprite(60, 22), 51, 1, 2)
		)
	]);
	const asked: (readonly string[])[] = [];
	const imported = await readCharacterZip(character, idle, 'all', [], async (ids) => {
		asked.push(ids);
		return new Map([[idle, equipment]]);
	});
	expect(asked).toEqual([[idle, other]]);
	const { manifest: m } = imported.project;
	expect(imported.states?.map((state) => state.id)).toEqual([idle, other]);
	expect(m.rig.view).toBe('high top-down');
	expect(m.rig.animations.map((clip) => clip.id)).toEqual(['default', 'walk', 'hop']);
	const items = m.items.filter((item) => item.slot !== 'body');
	expect(items.map((item) => item.name)).toEqual(['Cape', 'Cap']);
	expect(items[1].coverage).toEqual(['default/east/0', 'walk/east/0', 'hop/east/0']);
	expect(items[1].untucks).toBeUndefined();
	expect(m.presets[0].items).toEqual({ body: 'base', head: items[1].id });
	const bodyLayer = m.items.find((item) => item.slot === 'body')!.layers[0];
	expectPixels(
		cellImg(imported.project, bodyLayer, 'hop', 'east', 0),
		cellImg(imported.project, bodyLayer, 'default', 'east', 0)
	);
	expect(validate(imported.project)).toEqual([]);
	// Equipment that does not show its own state's body cannot line up: the character comes in without it, with a note.
	const wrong = await readCharacterZip(
		character,
		other,
		'all',
		[],
		async () => new Map([[other, equipment]])
	);
	expect(wrong.project.manifest.items.filter((item) => item.slot !== 'body')).toEqual([]);
	expect(wrong.warningKeys).toContainEqual({ key: 'import.warning.equipmentMismatch' });
});

test('Import from PixelLab brings every state’s equipment, one item per piece of gear the states share', async () => {
	const png = async (name: string, im: Img) => ({ name, data: await encodePngBytes(im) });
	const idle = '44444444-4444-4444-8444-444444444444',
		fish = '55555555-5555-4555-8555-555555555555';
	const idleBody = sprite(100, 18),
		fishBody = sprite(90, 18),
		walk = sprite(100, 19),
		cast = sprite(90, 19);
	const character = await zip([
		{
			name: 'metadata.json',
			data: enc.encode(
				JSON.stringify({
					states: [
						{
							character: { id: idle, name: 'Idle', size: { width: 48, height: 48 } },
							folder: 'Idle',
							frames: {
								rotations: { east: 'Idle/rotations/east.png' },
								animations: { walk: { east: ['Idle/animations/walk/east/frame_000.png'] } }
							}
						},
						{
							character: { id: fish, name: 'Fish', size: { width: 48, height: 48 } },
							folder: 'Fish',
							frames: {
								rotations: { east: 'Fish/rotations/east.png' },
								animations: { cast: { east: ['Fish/animations/cast/east/frame_000.png'] } }
							}
						}
					]
				})
			)
		},
		await png('Idle/rotations/east.png', idleBody),
		await png('Idle/animations/walk/east/frame_000.png', walk),
		await png('Fish/rotations/east.png', fishBody),
		await png('Fish/animations/cast/east/frame_000.png', cast)
	]);
	const helm = 'A polished steel knight’s helmet with a narrow visor';
	const outfit = (items: object[], animations: object[]) =>
		enc.encode(
			JSON.stringify({
				character: 'Hero',
				canvas: { width: 48, height: 48 },
				directions: ['east'],
				draw_order: ['hands', 'head'],
				items,
				animations
			})
		);
	const idleEquipment = await zip([
		{
			name: 'outfit.json',
			data: outfit(
				[
					{ slot: 'head', name: helm, worn: true, folder: 'items/head-helm-1', covers_hair: true },
					{ slot: 'hands', name: 'Brown rod', worn: true, folder: 'items/hands-rod-2' },
					// Two pieces PixelLab describes alike: neither can be told apart from the fish state's one.
					{ slot: 'hands', name: 'Glove', worn: false, folder: 'items/hands-glove-3' },
					{ slot: 'hands', name: 'Glove', worn: false, folder: 'items/hands-glove-4' },
					{
						slot: 'head',
						name: 'Hood',
						worn: false,
						folder: 'items/head-hood-5',
						covers_hair: true
					}
				],
				[{ name: 'walk', folder: 'walk-1', framing: {} }]
			)
		},
		await png('bare/rotations/east.png', idleBody),
		await png('bare/animations/walk-1/east/frame_000.png', walk),
		await png('items/head-helm-1/rotations/east.png', sprite(60, 18)),
		await png('items/head-helm-1/animations/walk-1/east/frame_000.png', sprite(60, 19)),
		await png('items/hands-rod-2/rotations/east.png', sprite(200, 30)),
		await png('items/hands-glove-3/rotations/east.png', sprite(210, 30)),
		await png('items/hands-glove-4/rotations/east.png', sprite(220, 30)),
		await png('items/head-hood-5/rotations/east.png', sprite(70, 18))
	]);
	const fishEquipment = await zip([
		{
			name: 'outfit.json',
			data: outfit(
				[
					// The same helmet, drawn again for this pose.
					{ slot: 'head', name: helm, worn: true, folder: 'items/head-helm-9', covers_hair: true },
					{
						slot: 'hands',
						name: 'Brown rod in both hands',
						worn: true,
						folder: 'items/hands-rod-8'
					},
					{ slot: 'hands', name: 'Glove', worn: false, folder: 'items/hands-glove-7' },
					{ slot: 'hands', name: 'Glove', worn: false, folder: 'items/hands-glove-10' },
					// Shows the hair where the standing state's hood hides it: not the same piece.
					{
						slot: 'head',
						name: 'Hood',
						worn: false,
						folder: 'items/head-hood-6',
						covers_hair: false
					}
				],
				[
					{ name: 'cast', folder: 'cast-1', framing: {} },
					// Only this export has it, on an odd larger canvas framed against the fish pose.
					{
						name: 'reel',
						folder: 'reel-2',
						framing: { east: { dx: 1, dy: 2, width: 51, height: 51 } }
					}
				]
			)
		},
		await png('bare/rotations/east.png', fishBody),
		await png('bare/animations/cast-1/east/frame_000.png', cast),
		await png('bare/animations/reel-2/east/frame_000.png', shift(fishBody, 51, 1, 2)),
		await png('items/head-helm-9/rotations/east.png', sprite(61, 18)),
		await png('items/head-helm-9/animations/cast-1/east/frame_000.png', sprite(61, 19)),
		await png('items/hands-rod-8/rotations/east.png', sprite(201, 30)),
		await png(
			'items/hands-rod-8/animations/reel-2/east/frame_000.png',
			shift(sprite(201, 30), 51, 1, 2)
		),
		await png('items/hands-glove-7/rotations/east.png', sprite(211, 30)),
		await png('items/hands-glove-10/rotations/east.png', sprite(212, 30)),
		await png('items/head-hood-6/rotations/east.png', sprite(71, 18))
	]);
	const read = (poses: Parameters<typeof readCharacterZip>[3], fishZip = fishEquipment) =>
		readCharacterZip(character, idle, 'all', poses, async (ids) => {
			expect(ids).toEqual([idle, fish]);
			return new Map([
				[idle, idleEquipment],
				[fish, fishZip]
			]);
		});
	const imported = await read({ exclude: [] });
	const { manifest: m } = imported.project;
	const pose = m.rig.animations.find((clip) => clip.kind === 'state')!.id;
	expect(m.rig.animations.map((clip) => clip.id)).toEqual([
		'default',
		'walk',
		'cast',
		'reel',
		pose
	]);
	const items = m.items.filter((item) => item.slot !== 'body');
	// Stacked hands under head, as PixelLab draws them; the fish state's own pieces keep their names, told apart when
	// they would clash.
	expect(items.map((item) => item.name)).toEqual([
		'Brown rod',
		'Glove',
		'Glove',
		'Brown rod in both hands',
		'Glove (Fish)',
		'Glove (Fish 2)',
		'A polished steel knight’s helmet with a narrow visor',
		'Hood',
		'Hood (Fish)'
	]);
	const byName = (name: string) => items.find((item) => item.name === name)!;
	const helmet = byName(helm);
	expect(helmet.coverage).toEqual([
		'default/east/0',
		'walk/east/0',
		`${pose}/east/0`,
		'cast/east/0'
	]);
	// One item, each state's own drawing of it.
	const reds = (clip: string) => {
		const im = cellImg(imported.project, helmet.layers[0], clip, 'east', 0)!;
		return [...new Set(im.data.filter((_, i) => i % 4 === 0 && im.data[i + 3]))];
	};
	expect(reds(pose)).toEqual([61]);
	expect(reds('cast')).toEqual([61]);
	expect(reds('default')).toEqual([60]);
	expect(reds('walk')).toEqual([60]);
	expect(byName('Brown rod in both hands').coverage).toEqual([`${pose}/east/0`, 'reel/east/0']);
	// The standing state's outfit is the starting look.
	expect(m.presets[0].items).toEqual({
		body: 'base',
		[helmet.slot]: helmet.id,
		[byName('Brown rod').slot]: byName('Brown rod').id
	});
	const bodyLayer = m.items.find((item) => item.slot === 'body')!.layers[0];
	expectPixels(
		cellImg(imported.project, bodyLayer, 'reel', 'east', 0),
		cellImg(imported.project, bodyLayer, pose, 'east', 0)
	);
	expect(validate(imported.project)).toEqual([]);
	// Without the fish pose its moves keep their gear, framed the same.
	const movesOnly = await read({ exclude: [fish] });
	expect(movesOnly.project.manifest.rig.animations.map((clip) => clip.id)).toEqual([
		'default',
		'walk',
		'cast',
		'reel'
	]);
	const movesOnlyBody = movesOnly.project.manifest.items.find((item) => item.slot === 'body')!
		.layers[0];
	expectPixels(
		cellImg(movesOnly.project, movesOnlyBody, 'reel', 'east', 0),
		cellImg(imported.project, bodyLayer, 'reel', 'east', 0)
	);
	// A state whose export shows another body loses only its own items, with a note naming it.
	const mismatched = await read({ exclude: [] }, idleEquipment);
	expect(
		mismatched.project.manifest.items
			.filter((item) => item.slot !== 'body')
			.map((item) => item.name)
	).toEqual(['Brown rod', 'Glove', 'Glove', helm, 'Hood']);
	expect(mismatched.warningKeys).toContainEqual({
		key: 'import.warning.stateEquipmentLeftOut',
		vars: { state: 'Fish' }
	});
	// A download that is not a ZIP at all: the same, the standing State's items still come in.
	const damaged = await read({ exclude: [] }, new Uint8Array([1, 2, 3]));
	expect(
		damaged.project.manifest.items.filter((item) => item.slot !== 'body').map((item) => item.name)
	).toEqual(['Brown rod', 'Glove', 'Glove', helm, 'Hood']);
	expect(damaged.warningKeys).toContainEqual({
		key: 'import.warning.stateEquipmentLeftOut',
		vars: { state: 'Fish' }
	});
	// An older ZIP without a states list still asks for its standing State's equipment, and says why it was left out.
	let legacyAsked: readonly string[] = [];
	const legacy = await readCharacterZip(
		await zip([
			{ name: 'metadata.json', data: enc.encode(JSON.stringify({ name: 'Hero' })) },
			await png('rotations/east.png', idleBody)
		]),
		idle,
		'all',
		[],
		async (ids) => {
			legacyAsked = ids;
			return new Map([[idle, idleEquipment]]);
		}
	);
	expect(legacyAsked).toEqual([idle]);
	expect(legacy.project.manifest.items.filter((item) => item.slot !== 'body')).toEqual([]);
	expect(legacy.warningKeys).toContainEqual({ key: 'import.warning.equipmentMismatch' });
	// A damaged picture of that State's own body: the same.
	const badBody = await read(
		{ exclude: [] },
		await zip(
			[...(await unzip(fishEquipment))].map(([name, data]) => ({
				name,
				data: name === 'bare/rotations/east.png' ? data.slice(0, 40) : data
			}))
		)
	);
	expect(
		badBody.project.manifest.items.filter((item) => item.slot !== 'body').map((item) => item.name)
	).toEqual(['Brown rod', 'Glove', 'Glove', helm, 'Hood']);
	// A damaged frame of a move only that State's export has: the same.
	const badMove = await read(
		{ exclude: [] },
		await zip(
			[...(await unzip(fishEquipment))].map(([name, data]) => ({
				name,
				data: name === 'bare/animations/reel-2/east/frame_000.png' ? data.slice(0, 40) : data
			}))
		)
	);
	expect(
		badMove.project.manifest.items.filter((item) => item.slot !== 'body').map((item) => item.name)
	).toEqual(['Brown rod', 'Glove', 'Glove', helm, 'Hood']);
	expect(badMove.warningKeys).toContainEqual({
		key: 'import.warning.stateEquipmentLeftOut',
		vars: { state: 'Fish' }
	});
	// A damaged picture of one piece loses only that frame of it.
	const broken = await zip(
		[...(await unzip(fishEquipment))].map(([name, data]) => ({
			name,
			data: name === 'items/hands-rod-8/rotations/east.png' ? data.slice(0, 40) : data
		}))
	);
	const partly = await read({ exclude: [] }, broken);
	const partlyRod = partly.project.manifest.items.find(
		(item) => item.name === 'Brown rod in both hands'
	)!;
	expect(partlyRod.coverage).toEqual(['reel/east/0']);
	expect(partly.warningKeys).toContainEqual({
		key: 'import.warning.paperDollLayers',
		vars: { item: 'Brown rod in both hands' }
	});
	// A long State name still leaves each piece its own name, within 60 characters.
	const long = 'A fishing pose with a name far longer than an item name can hold';
	const renamed = await zip(
		[...(await unzip(character))].map(([name, data]) => ({
			name,
			data:
				name === 'metadata.json'
					? enc.encode(new TextDecoder().decode(data).replace('"Fish"', JSON.stringify(long)))
					: data
		}))
	);
	const longNames = (
		await readCharacterZip(
			renamed,
			idle,
			'all',
			{ exclude: [] },
			async () =>
				new Map([
					[idle, idleEquipment],
					[fish, fishEquipment]
				])
		)
	).project.manifest.items
		.filter((item) => item.slot !== 'body')
		.map((item) => item.name);
	expect(longNames).toEqual([
		'Brown rod',
		'Glove',
		'Glove',
		'Brown rod in both hands',
		'Glove (A fishing pose with a n…)',
		'Glove (A fishing pose with a n… 2)',
		helm,
		'Hood',
		'Hood (A fishing pose with a n…)'
	]);
});

test('an equipment move joins a character ZIP move only when every facing matches, and each move once', async () => {
	const png = async (name: string, im: Img) => ({ name, data: await encodePngBytes(im) });
	const state = '33333333-3333-4333-8333-333333333333';
	const body = sprite(100, 18),
		east = sprite(100, 19),
		west = sprite(100, 17);
	const character = await zip([
		{
			name: 'metadata.json',
			data: enc.encode(
				JSON.stringify({
					states: [
						{
							character: { id: state, name: 'Idle', size: { width: 48, height: 48 } },
							frames: {
								rotations: { east: 'rotations/east.png', west: 'rotations/west.png' },
								// East is the export's walk; west was redrawn since. March has the same body as walk.
								animations: {
									walk: {
										east: ['animations/walk/east/frame_000.png'],
										west: ['animations/walk/west/frame_000.png']
									},
									march: {
										east: ['animations/march/east/frame_000.png'],
										west: ['animations/march/west/frame_000.png']
									}
								}
							}
						}
					]
				})
			)
		},
		await png('rotations/east.png', body),
		await png('rotations/west.png', body),
		await png('animations/walk/east/frame_000.png', east),
		await png('animations/walk/west/frame_000.png', sprite(30, 25)),
		await png('animations/march/east/frame_000.png', east),
		await png('animations/march/west/frame_000.png', west)
	]);
	const outfit = {
		character: 'Idle',
		canvas: { width: 48, height: 48 },
		directions: ['east', 'west'],
		draw_order: ['head'],
		items: [{ slot: 'head', name: 'Cap', worn: true, folder: 'items/head-cap-1' }],
		// Two moves on the same body: each keeps its own clip, by name, and its own items.
		animations: [
			{ name: 'walk', folder: 'walk-1', framing: {} },
			{ name: 'march', folder: 'march-2', framing: {} }
		]
	};
	const equipment = await zip([
		{ name: 'outfit.json', data: enc.encode(JSON.stringify(outfit)) },
		await png('bare/rotations/east.png', body),
		await png('bare/rotations/west.png', body),
		await png('items/head-cap-1/rotations/east.png', sprite(60, 18)),
		await png('items/head-cap-1/rotations/west.png', sprite(60, 18)),
		...(await Promise.all(
			['walk-1', 'march-2'].flatMap((move, n) => [
				png(`bare/animations/${move}/east/frame_000.png`, east),
				png(`bare/animations/${move}/west/frame_000.png`, west),
				png(`items/head-cap-1/animations/${move}/east/frame_000.png`, sprite(60 + n, 19)),
				png(`items/head-cap-1/animations/${move}/west/frame_000.png`, sprite(60 + n, 17))
			])
		))
	]);
	const imported = await readCharacterZip(
		character,
		state,
		'all',
		[],
		async () => new Map([[state, equipment]])
	);
	const { manifest: m } = imported.project;
	expect(m.rig.animations.map((clip) => clip.id)).toEqual(['default', 'walk', 'march', 'walk-2']);
	const cap = m.items.find((item) => item.name === 'Cap')!;
	expect(cap.coverage).toEqual([
		'default/east/0',
		'default/west/0',
		'walk-2/east/0',
		'walk-2/west/0',
		'march/east/0',
		'march/west/0'
	]);
	expect(validate(imported.project)).toEqual([]);
});

test('a move frame reaching past the 256 px cell leaves only that direction out', async () => {
	const big = (w: number) => {
		const im = makeImg(w, w);
		for (let y = w / 2 - 40; y < w / 2 + 40; y++)
			for (let x = w / 2 - 10; x < w / 2 + 10; x++)
				im.data.set([120, 80, 60, 255], (y * w + x) * 4);
		return im;
	};
	const reaching = big(300);
	reaching.data.set([255, 0, 0, 255], 0); // a pixel in the corner of a 300 px canvas
	const imported = await readCharacterZip(
		await zip([
			{
				name: 'metadata.json',
				data: enc.encode(JSON.stringify({ name: 'Giant', size: { width: 256, height: 256 } }))
			},
			{ name: 'rotations/south.png', data: await encodePngBytes(big(256)) },
			{ name: 'rotations/east.png', data: await encodePngBytes(big(256)) },
			{ name: 'animations/walk/south/frame_000.png', data: await encodePngBytes(big(256)) },
			{ name: 'animations/walk/east/frame_000.png', data: await encodePngBytes(reaching) }
		])
	);
	const walk = imported.project.manifest.items[0].layers[0].cells!.walk;
	expect(Object.keys(walk)).toEqual(['south']);
	expect(imported.warningKeys).toContainEqual({
		key: 'import.warning.skippedOversized',
		vars: { move: 'walk', direction: 'east' }
	});
});

test.each([
	['shows the hair whole above it', true],
	['tucks the hair under it', false]
])(
	'an imported headwear shows all of the hair under it only when the worn sheet %s',
	async (_, whole) => {
		const png = async (name: string, im: Img) => ({ name, data: await encodePngBytes(im) });
		const box = (x0: number, x1: number, y0: number, y1: number, rgba: number[]) => {
			const im = makeImg(48, 48);
			for (let y = y0; y <= y1; y++)
				for (let x = x0; x <= x1; x++) im.data.set(rgba, (y * 48 + x) * 4);
			return im;
		};
		const over = (...layers: Img[]) => {
			const out = makeImg(48, 48);
			for (const im of layers)
				for (let i = 0; i < im.data.length; i += 4)
					if (im.data[i + 3]) out.data.set(im.data.subarray(i, i + 4), i);
			return out;
		};
		const base = sprite(100, 18),
			hair = box(16, 29, 8, 22, [90, 50, 20, 255]),
			crown = box(18, 27, 12, 14, [230, 200, 40, 255]);
		// What PixelDoll's tuck would leave of the hair: only what hangs below the crown's bottom edge.
		const trimmed = box(16, 29, 15, 22, [90, 50, 20, 255]);
		const layout = {
			size: { width: 48, height: 48 },
			directions: ['east'],
			slots: [
				{ name: 'hair', variants: [{ description: 'Long hair', folder: 'hair/1_Long_hair' }] },
				{ name: 'head', variants: [{ description: 'Crown', folder: 'head/2_Crown' }] }
			],
			poses: [{ name: 'Base', description: null, folder: 'base' }],
			animations: []
		};
		const imported = await readCharacterZip(
			await zip([
				{ name: 'layers/paperdoll.json', data: enc.encode(JSON.stringify(layout)) },
				await png(
					'with the outfit/Hero-Rotations-E.png',
					over(base, whole ? hair : trimmed, crown)
				),
				await png('layers/poses/base/east.png', base),
				await png('layers/layers/hair/1_Long_hair/base/east.png', hair),
				await png('layers/layers/head/2_Crown/base/east.png', crown)
			])
		);
		const items = imported.project.manifest.items;
		expect(imported.project.manifest.presets[0].items).toMatchObject({
			hair: 'hair-long-hair',
			head: 'head-crown'
		});
		expect(items.find((item) => item.name === 'Crown')!.untucks).toEqual(
			whole ? ['hair'] : undefined
		);
	}
);

test('the worn sheet is read by its named column order and covered items still count as worn', async () => {
	const png = async (name: string, im: Img) => ({ name, data: await encodePngBytes(im) });
	const box = (x0: number, x1: number, y0: number, y1: number, rgba: number[]) => {
		const im = makeImg(48, 48);
		for (let y = y0; y <= y1; y++)
			for (let x = x0; x <= x1; x++) im.data.set(rgba, (y * 48 + x) * 4);
		return im;
	};
	const over = (...layers: Img[]) => {
		const out = makeImg(48, 48);
		for (const im of layers)
			for (let i = 0; i < im.data.length; i += 4)
				if (im.data[i + 3]) out.data.set(im.data.subarray(i, i + 4), i);
		return out;
	};
	const side = (west: Img, east: Img) => {
		const out = makeImg(96, 48);
		for (let y = 0; y < 48; y++) {
			out.data.set(west.data.subarray(y * 192, y * 192 + 192), y * 384);
			out.data.set(east.data.subarray(y * 192, y * 192 + 192), y * 384 + 192);
		}
		return out;
	};
	const base = sprite(100, 18),
		// Hair mostly under the helmet: only a fifth of it shows in the worn sheet.
		hair = box(16, 29, 10, 24, [90, 50, 20, 255]),
		helmet = box(16, 29, 8, 21, [150, 150, 160, 255]);
	const worn = over(base, hair, helmet);
	const layout = {
		size: { width: 48, height: 48 },
		directions: ['east', 'west'],
		slots: [
			{ name: 'hair', variants: [{ description: 'Long hair', folder: 'hair/1_Long_hair' }] },
			{ name: 'head', variants: [{ description: 'Helmet', folder: 'head/2_Helmet' }] }
		],
		poses: [{ name: 'Base', description: null, folder: 'base' }],
		animations: []
	};
	const imported = await readCharacterZip(
		await zip([
			{ name: 'layers/paperdoll.json', data: enc.encode(JSON.stringify(layout)) },
			// Columns named west then east, unlike paperdoll.json; the east cell differs so the order matters.
			await png('with the outfit/Hero-Rotations-W-E.png', side(base, worn)),
			await png('layers/poses/base/east.png', base),
			await png('layers/poses/base/west.png', base),
			await png('layers/layers/hair/1_Long_hair/base/east.png', hair),
			await png('layers/layers/head/2_Helmet/base/east.png', helmet)
		])
	);
	expect(imported.project.manifest.presets[0].items).toEqual({
		body: 'base',
		hair: 'hair-long-hair',
		head: 'head-helmet'
	});
});

test.each([
	[423, 'import.error.pixelLabPending'],
	[404, 'import.error.pixelLabNotFound'],
	[422, 'import.error.pixelLabFailed'],
	[500, 'import.error.pixelLabExport']
])(
	'a PixelLab ZIP download answering %i explains itself in the active language',
	async (status, key) => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status })));
		try {
			await expect(downloadCharacter(id)).rejects.toMatchObject({ translation: { key } });
		} finally {
			vi.unstubAllGlobals();
		}
	}
);

test('paper-doll outfit scoring ignores fully hidden items, prefers hair made for the headwear, and falls back without a readable sheet', async () => {
	const png = async (name: string, im: Img) => ({ name, data: await encodePngBytes(im) });
	const box = (x0: number, x1: number, y0: number, y1: number, rgba: number[]) => {
		const im = makeImg(48, 48);
		for (let y = y0; y <= y1; y++)
			for (let x = x0; x <= x1; x++) im.data.set(rgba, (y * 48 + x) * 4);
		return im;
	};
	const over = (...layers: Img[]) => {
		const out = makeImg(48, 48);
		for (const im of layers)
			for (let i = 0; i < im.data.length; i += 4)
				if (im.data[i + 3]) out.data.set(im.data.subarray(i, i + 4), i);
		return out;
	};
	const outline = [20, 20, 20, 255];
	const base = sprite(100, 18),
		fullHair = box(16, 29, 8, 24, [90, 50, 20, 255]),
		underHair = box(16, 29, 22, 24, [90, 50, 20, 255]),
		helmet = box(16, 29, 6, 21, [150, 150, 160, 255]),
		// Shorts entirely under a robe; one outline pixel happens to share the robe's color there.
		shorts = box(18, 27, 30, 36, [40, 40, 200, 255]),
		robe = box(16, 30, 26, 44, [120, 30, 30, 255]);
	shorts.data.set(outline, (33 * 48 + 22) * 4);
	robe.data.set(outline, (33 * 48 + 22) * 4);
	const layout = (slotNames: string[]) => ({
		size: { width: 48, height: 48 },
		directions: ['east'],
		slots: [
			{
				name: slotNames[0],
				variants: [{ description: 'Shorts', folder: `${slotNames[0]}/1_Shorts` }]
			},
			{ name: 'top', variants: [{ description: 'Robe', folder: 'top/2_Robe' }] },
			{
				name: 'hair',
				variants: [
					{ description: 'Full hair', folder: 'hair/3_Full_hair' },
					{ description: 'Hair under helmet', folder: 'hair/4_Hair_under_helmet' }
				]
			},
			{ name: 'head', variants: [{ description: 'Helmet', folder: 'head/5_Helmet' }] }
		],
		poses: [{ name: 'Base', description: null, folder: 'base' }],
		animations: []
	});
	const archive = async (sheetName: string, slotNames = ['bottoms']) =>
		zip([
			{ name: 'layers/paperdoll.json', data: enc.encode(JSON.stringify(layout(slotNames))) },
			await png(`with the outfit/${sheetName}`, over(base, robe, underHair, helmet)),
			await png('layers/poses/base/east.png', base),
			await png(`layers/layers/${slotNames[0]}/1_Shorts/base/east.png`, shorts),
			await png('layers/layers/top/2_Robe/base/east.png', robe),
			await png('layers/layers/hair/3_Full_hair/base/east.png', fullHair),
			await png('layers/layers/hair/4_Hair_under_helmet/base/east.png', underHair),
			await png('layers/layers/head/5_Helmet/base/east.png', helmet)
		]);
	const worn = (await readCharacterZip(await archive('Hero-Rotations-E.png'), undefined, 'all'))
		.project.manifest.presets[0].items;
	expect(worn).toEqual({
		body: 'base',
		torso_inner: 'torso_inner-robe',
		hair: 'hair-hair-under-helmet',
		head: 'head-helmet'
	});
	// No readable sheet: every slot falls back to a drawn variant instead of leaving the outfit bare.
	const fallback = (await readCharacterZip(await archive('Hero-Rotations-Q.png'), undefined, 'all'))
		.project.manifest.presets[0].items;
	expect(Object.keys(fallback).sort()).toEqual(['body', 'hair', 'head', 'legs', 'torso_inner']);
	// A slot named like an object key imports as its own category instead of failing.
	const odd = await readCharacterZip(
		await archive('Hero-Rotations-E.png', ['constructor']),
		undefined,
		'all'
	);
	expect(odd.project.manifest.slots.some((slot) => slot.id === 'pixellab-constructor')).toBe(true);
});

test('an animal’s gear lands in the categories a four-legged character starts with, in PixelLab’s draw order', async () => {
	const png = async (name: string, im: Img) => ({ name, data: await encodePngBytes(im) });
	const dressed = async (gear: string[]) => {
		const layout = {
			size: { width: 48, height: 48 },
			directions: ['east'],
			slots: gear.map((name) => ({
				name,
				variants: [{ description: name, folder: `${name}/1` }]
			})),
			poses: [{ name: 'Base', description: null, folder: 'base' }],
			animations: []
		};
		const { project } = await readCharacterZip(
			await zip([
				{ name: 'layers/paperdoll.json', data: enc.encode(JSON.stringify(layout)) },
				await png('layers/poses/base/east.png', sprite(100, 18)),
				...(await Promise.all(
					gear.map((name, i) => png(`layers/layers/${name}/1/base/east.png`, sprite(150 + i, 18)))
				))
			]),
			undefined,
			'all'
		);
		return project.manifest;
	};
	// The download names no body template; its gear does, also a bridle alone.
	expect((await dressed(['tack'])).rig.template).toBe('lion');
	const { rig, slots, items } = await dressed(['saddle', 'barding', 'tack', 'tail']);
	expect(rig.template).toBe('lion');
	expect(items.slice(1).map((item) => item.slot)).toEqual(['saddle', 'armor', 'head', 'tail']);
	const depth = (id: string) => slots.find((slot) => slot.id === id)!.z;
	expect(depth('armor')).toBeGreaterThan(depth('saddle'));
	for (const item of items.slice(1)) expect(item.layers[0].z).toBe(depth(item.slot));
	expect(slots.map((slot) => slot.id)).toEqual(expect.arrayContaining(['neck', 'back', 'legs']));
	expect(new Set(slots.map((slot) => slot.id)).size).toBe(slots.length);
	expect(slots.map((slot) => slot.z)).toEqual(slots.map((slot) => slot.z).sort((a, b) => a - b));
});

test('without its headwear worn, full hair beats hair made for under it whatever the listing order', async () => {
	const png = async (name: string, im: Img) => ({ name, data: await encodePngBytes(im) });
	const box = (x0: number, x1: number, y0: number, y1: number, rgba: number[]) => {
		const im = makeImg(48, 48);
		for (let y = y0; y <= y1; y++)
			for (let x = x0; x <= x1; x++) im.data.set(rgba, (y * 48 + x) * 4);
		return im;
	};
	const base = sprite(100, 18),
		fullHair = box(16, 29, 8, 24, [90, 50, 20, 255]),
		underHair = box(16, 29, 22, 24, [90, 50, 20, 255]),
		helmet = box(16, 29, 6, 21, [150, 150, 160, 255]);
	const sheet = makeImg(48, 48);
	for (const im of [base, fullHair])
		for (let i = 0; i < im.data.length; i += 4)
			if (im.data[i + 3]) sheet.data.set(im.data.subarray(i, i + 4), i);
	const layout = {
		size: { width: 48, height: 48 },
		directions: ['east'],
		slots: [
			{
				name: 'hair',
				variants: [
					{ description: 'Hair under helmet', folder: 'hair/1_Hair_under_helmet' },
					{ description: 'Full hair', folder: 'hair/2_Full_hair' }
				]
			},
			{ name: 'head', variants: [{ description: 'Helmet', folder: 'head/3_Helmet' }] }
		],
		poses: [{ name: 'Base', description: null, folder: 'base' }],
		animations: []
	};
	const imported = await readCharacterZip(
		await zip([
			{ name: 'layers/paperdoll.json', data: enc.encode(JSON.stringify(layout)) },
			await png('with the outfit/Hero-Rotations-E.png', sheet),
			await png('layers/poses/base/east.png', base),
			await png('layers/layers/hair/1_Hair_under_helmet/base/east.png', underHair),
			await png('layers/layers/hair/2_Full_hair/base/east.png', fullHair),
			await png('layers/layers/head/3_Helmet/base/east.png', helmet)
		])
	);
	expect(imported.project.manifest.presets[0].items).toEqual({
		body: 'base',
		hair: 'hair-full-hair'
	});
});

test('PixelLab Arms gets its own Arms category, so it is worn beside Hands', async () => {
	const enc = new TextEncoder();
	const png = async (name: string, im: Img) => ({ name, data: await encodePngBytes(im) });
	const box = (x0: number, x1: number, y0: number, y1: number, rgba: number[]) => {
		const im = makeImg(48, 48);
		for (let y = y0; y <= y1; y++)
			for (let x = x0; x <= x1; x++) im.data.set(rgba, (y * 48 + x) * 4);
		return im;
	};
	const archive = async (slotNames: string[]) =>
		zip([
			{
				name: 'layers/paperdoll.json',
				data: enc.encode(
					JSON.stringify({
						size: { width: 48, height: 48 },
						directions: ['east'],
						slots: [
							{ name: 'arms', variants: [{ description: 'Bracers', folder: 'arms/1_Bracers' }] },
							{ name: 'hands', variants: [{ description: 'Gloves', folder: 'hands/2_Gloves' }] }
						].filter((slot) => slotNames.includes(slot.name)),
						poses: [{ name: 'Base', description: null, folder: 'base' }],
						animations: []
					})
				)
			},
			await png('layers/poses/base/east.png', box(20, 27, 12, 44, [200, 150, 120, 255])),
			await png(
				'layers/layers/arms/1_Bracers/base/east.png',
				box(18, 20, 26, 30, [90, 60, 40, 255])
			),
			await png(
				'layers/layers/hands/2_Gloves/base/east.png',
				box(18, 20, 31, 33, [40, 40, 40, 255])
			)
		]);
	const labels = async (slotNames: string[]) => {
		const { slots, items } = (await readCharacterZip(await archive(slotNames), undefined, 'all'))
			.project.manifest;
		return items
			.filter((item) => item.slot !== 'body')
			.map((item) => [item.name, slots.find((slot) => slot.id === item.slot)?.label]);
	};
	expect(await labels(['arms', 'hands'])).toEqual([
		['Bracers', 'Arms'],
		['Gloves', 'Hands']
	]);
	// Without Hands in the download, Arms still keeps its own name rather than filling Hands.
	expect(await labels(['arms'])).toEqual([['Bracers', 'Arms']]);
});

test('every PixelLab humanoid slot lands in its PixelDoll category, in PixelLab order', async () => {
	// The names and order of a real Equipment spritesheets download that uses all ten editor slots.
	const slots = [
		['bottoms', 'Trousers', 'Legs'],
		['shoes', 'Boots', 'Feet'],
		['top', 'Vest', 'Body'],
		['waist', 'Belt', 'Waist'],
		['back', 'Cape', 'Back'],
		['hands', 'Gloves', 'Hands'],
		['arms', 'Bracers', 'Arms'],
		['shoulders', 'Pauldrons', 'Shoulders'],
		['hair', 'Short hair', 'Hair'],
		['head', 'Cap', 'Head']
	];
	const enc = new TextEncoder();
	const png = async (name: string, im: Img) => ({ name, data: await encodePngBytes(im) });
	const box = (y: number, rgba: number[]) => {
		const im = makeImg(48, 48);
		for (let x = 18; x <= 28; x++) im.data.set(rgba, (y * 48 + x) * 4);
		return im;
	};
	const base = makeImg(48, 48);
	for (let y = 10; y < 46; y++)
		for (let x = 20; x < 27; x++) base.data.set([200, 150, 120, 255], (y * 48 + x) * 4);
	const archive = await zip([
		{
			name: 'layers/paperdoll.json',
			data: enc.encode(
				JSON.stringify({
					size: { width: 48, height: 48 },
					directions: ['east'],
					slots: slots.map(([name, item], i) => ({
						name,
						variants: [{ description: item, folder: `${name}/${i + 1}_${item}` }]
					})),
					poses: [{ name: 'Base', description: null, folder: 'base' }],
					animations: []
				})
			)
		},
		await png('layers/poses/base/east.png', base),
		...(await Promise.all(
			slots.map(([name, item], i) =>
				png(
					`layers/layers/${name}/${i + 1}_${item}/base/east.png`,
					box(12 + i * 3, [i * 20, 60, 90, 255])
				)
			)
		))
	]);
	const m = (await readCharacterZip(archive, undefined, 'all')).project.manifest;
	const placed = m.items
		.filter((item) => item.slot !== 'body')
		.map((item) => {
			const slot = m.slots.find((s) => s.id === item.slot)!;
			return { item: item.name, label: slot.label, z: slot.z };
		});
	expect(placed.map(({ item, label }) => [item, label])).toEqual(
		slots.map(([, item, label]) => [item, label])
	);
	// Drawn in PixelLab's order: each slot over the ones PixelLab drew before it.
	expect(placed.map(({ z }) => z)).toEqual([...placed.map(({ z }) => z)].sort((a, b) => a - b));
});

test('a State ID in capitals finds its State, and clips that share a picture all wear its equipment', async () => {
	const png = async (name: string, im: Img) => ({ name, data: await encodePngBytes(im) });
	const idle = '66666666-6666-4666-8666-66666666666a',
		sit = '77777777-7777-4777-8777-77777777777b',
		wave = '88888888-8888-4888-8888-88888888888c';
	const body = sprite(100, 18),
		step = sprite(100, 19),
		cap = sprite(60, 18),
		capStep = sprite(60, 19);
	// Walk's second frame is the standing picture itself, and jog lists the very same pictures as walk.
	const walk = ['Idle/animations/walk/east/frame_000.png', 'Idle/rotations/east.png'];
	const character = await zip([
		{
			name: 'metadata.json',
			data: enc.encode(
				JSON.stringify({
					states: [
						{
							character: { id: idle, name: 'Idle', size: { width: 48, height: 48 } },
							folder: 'Idle',
							frames: {
								rotations: { east: 'Idle/rotations/east.png' },
								animations: { walk: { east: walk }, jog: { east: walk } }
							}
						},
						{
							character: { id: sit, name: 'Sit', size: { width: 48, height: 48 } },
							folder: 'Sit',
							frames: { rotations: { east: 'Sit/rotations/east.png' } }
						},
						// A State drawn on the very same standing picture.
						{
							character: { id: wave, name: 'Wave', size: { width: 48, height: 48 } },
							frames: { rotations: { east: 'Idle/rotations/east.png' } }
						}
					]
				})
			)
		},
		await png('Idle/rotations/east.png', body),
		await png('Idle/animations/walk/east/frame_000.png', step),
		await png('Sit/rotations/east.png', sprite(90, 18))
	]);
	const equipment = await zip([
		{
			name: 'outfit.json',
			data: enc.encode(
				JSON.stringify({
					character: 'Idle',
					canvas: { width: 48, height: 48 },
					directions: ['east'],
					draw_order: ['head'],
					items: [{ slot: 'head', name: 'Cap', worn: true, folder: 'items/head-cap-1' }],
					animations: [{ name: 'walk', folder: 'walk-1', framing: {} }]
				})
			)
		},
		await png('bare/rotations/east.png', body),
		await png('items/head-cap-1/rotations/east.png', cap),
		await png('bare/animations/walk-1/east/frame_000.png', step),
		await png('bare/animations/walk-1/east/frame_001.png', body),
		await png('items/head-cap-1/animations/walk-1/east/frame_000.png', capStep),
		await png('items/head-cap-1/animations/walk-1/east/frame_001.png', cap)
	]);
	const asked: (readonly string[])[] = [];
	const imported = await readCharacterZip(
		character,
		idle.toUpperCase(),
		[idle.toUpperCase()],
		{ exclude: [sit.toUpperCase(), wave] },
		async (ids) => {
			asked.push(ids);
			return new Map([[idle, equipment]]);
		}
	);
	// The archive's own spelling is kept, and asked for.
	expect(asked).toEqual([[idle, sit, wave]]);
	expect(imported.stateId).toBe(idle);
	expect(imported.extra.character?.id).toBe(idle);
	const { manifest: m } = imported.project;
	expect(m.rig.animations.map((clip) => clip.id)).toEqual(['default', 'walk', 'jog']);
	const capItem = m.items.find((item) => item.name === 'Cap')!;
	expect([...capItem.coverage!].sort()).toEqual(
		['default/east/0', 'jog/east/0', 'jog/east/1', 'walk/east/0', 'walk/east/1'].sort()
	);
	const cells = capItem.layers[0].cells!;
	expect(cells.walk.east).toEqual(cells.jog.east);
	expect(cells.walk.east![1]).toBe(cells.default.east![0]);
	expect(cells.walk.east![0]).not.toBe(cells.default.east![0]);
	expect(validate(imported.project)).toEqual([]);

	// A pose listed in capitals is found; one drawn on the standing picture wears the gear drawn on it, and so does
	// Standing.
	const posed = await readCharacterZip(
		character,
		idle,
		[],
		[sit.toUpperCase(), wave.toUpperCase()],
		async () => new Map([[idle, equipment]])
	);
	expect(posed.project.manifest.rig.animations.map((clip) => clip.id)).toEqual([
		'default',
		'sit',
		'wave'
	]);
	const posedCap = posed.project.manifest.items.find((item) => item.name === 'Cap')!;
	expect([...posedCap.coverage!].sort()).toEqual(['default/east/0', 'wave/east/0']);
	expect(posedCap.layers[0].cells!.wave.east).toEqual(posedCap.layers[0].cells!.default.east);
	expect(validate(posed.project)).toEqual([]);
	await expect(readCharacterZip(character, sit.toUpperCase(), [])).resolves.toMatchObject({
		stateId: sit
	});
});

test('two clips drawn on one picture keep the gear each was drawn with', async () => {
	const png = async (name: string, im: Img) => ({ name, data: await encodePngBytes(im) });
	const idle = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbf';
	const body = sprite(100, 18),
		step = sprite(100, 19);
	// Walk ends on the standing picture; wave lists walk's very pictures but matches another export move.
	const walk = ['Idle/animations/walk/east/frame_000.png', 'Idle/rotations/east.png'];
	const character = await zip([
		{
			name: 'metadata.json',
			data: enc.encode(
				JSON.stringify({
					states: [
						{
							character: { id: idle, name: 'Idle', size: { width: 48, height: 48 } },
							folder: 'Idle',
							frames: {
								rotations: { east: 'Idle/rotations/east.png' },
								animations: { walk: { east: walk }, wave: { east: walk } }
							}
						}
					]
				})
			)
		},
		await png('Idle/rotations/east.png', body),
		await png('Idle/animations/walk/east/frame_000.png', step)
	]);
	const cap = (red: number, x: number) => sprite(red, x);
	const equipment = await zip([
		{
			name: 'outfit.json',
			data: enc.encode(
				JSON.stringify({
					character: 'Idle',
					canvas: { width: 48, height: 48 },
					directions: ['east'],
					draw_order: ['head'],
					items: [{ slot: 'head', name: 'Cap', worn: true, folder: 'items/head-cap-1' }],
					animations: [
						{ name: 'walk', folder: 'walk-1', framing: {} },
						{ name: 'wave', folder: 'wave-2', framing: {} }
					]
				})
			)
		},
		await png('bare/rotations/east.png', body),
		await png('items/head-cap-1/rotations/east.png', cap(60, 18)),
		...(await Promise.all(
			['walk-1', 'wave-2'].flatMap((move, n) => [
				png(`bare/animations/${move}/east/frame_000.png`, step),
				png(`bare/animations/${move}/east/frame_001.png`, body),
				png(`items/head-cap-1/animations/${move}/east/frame_000.png`, cap(61 + n, 19)),
				png(`items/head-cap-1/animations/${move}/east/frame_001.png`, cap(70 + n, 18))
			])
		))
	]);
	const imported = await readCharacterZip(
		character,
		idle,
		'all',
		[],
		async () => new Map([[idle, equipment]])
	);
	const { project } = imported;
	const m = project.manifest;
	expect(m.rig.animations.map((clip) => clip.id)).toEqual(['default', 'walk', 'wave']);
	const item = m.items.find((it) => it.name === 'Cap')!;
	expect([...item.coverage!].sort()).toEqual(
		['default/east/0', 'walk/east/0', 'walk/east/1', 'wave/east/0', 'wave/east/1'].sort()
	);
	const layer = item.layers[0];
	const red = (move: string, i: number) => {
		const im = cellImg(project, layer, move, 'east', i)!;
		const at = im.data.findIndex((v, k) => k % 4 === 3 && v > 0);
		return im.data[at - 3];
	};
	expect([
		red('default', 0),
		red('walk', 0),
		red('walk', 1),
		red('wave', 0),
		red('wave', 1)
	]).toEqual([60, 61, 70, 62, 71]);
	// The bodies are unchanged: the standing picture shows on Standing and at the end of both moves.
	const bodyLayer = m.items.find((it) => it.slot === 'body')!.layers[0];
	expect(bodyLayer.cells!.walk.east![1]).toBe(bodyLayer.cells!.default.east![0]);
	expect(bodyLayer.cells!.wave.east![1]).toBe(bodyLayer.cells!.default.east![0]);
	expect(validate(project)).toEqual([]);
});

test('a picture shared by many clips takes one copy per export frame, and none when its state is left out', async () => {
	const png = async (name: string, im: Img) => ({ name, data: await encodePngBytes(im) });
	const idle = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
		sit = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2';
	const body = sprite(100, 18);
	// Three moves each show the standing picture twice; Sit stands on Idle's picture facing both ways.
	const twice = ['Idle/rotations/east.png', 'Idle/rotations/east.png'];
	const character = await zip([
		{
			name: 'metadata.json',
			data: enc.encode(
				JSON.stringify({
					states: [
						{
							character: { id: idle, name: 'Idle', size: { width: 48, height: 48 } },
							folder: 'Idle',
							frames: {
								rotations: { east: 'Idle/rotations/east.png' },
								animations: { a: { east: twice }, b: { east: twice }, c: { east: twice } }
							}
						},
						{
							character: { id: sit, name: 'Sit', size: { width: 48, height: 48 } },
							frames: {
								rotations: {
									east: 'Idle/rotations/east.png',
									west: 'Idle/rotations/east.png',
									south: 'Sit/rotations/south.png'
								}
							}
						}
					]
				})
			)
		},
		await png('Idle/rotations/east.png', body),
		await png('Sit/rotations/south.png', sprite(90, 18))
	]);
	const outfit = (directions: string[], animations: object[]) =>
		enc.encode(
			JSON.stringify({
				character: 'Idle',
				canvas: { width: 48, height: 48 },
				directions,
				draw_order: ['head'],
				items: [{ slot: 'head', name: 'Cap', worn: true, folder: 'items/head-cap-1' }],
				animations
			})
		);
	const idleExport = await zip([
		{ name: 'outfit.json', data: outfit(['east'], [{ name: 'a', folder: 'a-1', framing: {} }]) },
		await png('bare/rotations/east.png', body),
		await png('items/head-cap-1/rotations/east.png', sprite(60, 18)),
		await png('bare/animations/a-1/east/frame_000.png', body),
		await png('bare/animations/a-1/east/frame_001.png', body),
		await png('items/head-cap-1/animations/a-1/east/frame_000.png', sprite(61, 18)),
		await png('items/head-cap-1/animations/a-1/east/frame_001.png', sprite(62, 18))
	]);
	// Sit's export shows another body facing south: Sit's equipment is left out.
	const sitExport = await zip([
		{ name: 'outfit.json', data: outfit(['east', 'west', 'south'], []) },
		await png('bare/rotations/east.png', body),
		await png('bare/rotations/west.png', body),
		await png('bare/rotations/south.png', sprite(30, 25)),
		...(await Promise.all(
			['east', 'west', 'south'].map((d) =>
				png(`items/head-cap-1/rotations/${d}.png`, sprite(50, 18))
			)
		))
	]);
	const files = await unzip(character);
	const merged = await mergeOutfitExports(
		files,
		new Map([
			[idle, await unzip(idleExport)],
			[sit, await unzip(sitExport)]
		]),
		idle,
		(bytes) => decodePngBytes(bytes)
	);
	const copies = [...merged.files.keys()].filter((path) => path.includes('/shared/'));
	// Standing keeps the picture; the move's two frames take one copy each, shared by all three clips.
	expect(copies).toHaveLength(2);
	// Everything the merge writes sits in its own folder.
	for (const path of merged.files.keys())
		if (!files.has(path)) expect(path.startsWith('pixeldoll-equipment/')).toBe(true);
	const meta = JSON.parse(new TextDecoder().decode(merged.files.get('metadata.json')));
	const [idleState, sitState] = meta.states;
	expect(idleState.frames.rotations.east).toBe('Idle/rotations/east.png');
	for (const clip of ['a', 'b', 'c'])
		expect(idleState.frames.animations[clip].east).toEqual(copies);
	expect(sitState.frames.rotations).toEqual({
		east: 'Idle/rotations/east.png',
		west: 'Idle/rotations/east.png',
		south: 'Sit/rotations/south.png'
	});
	for (const copy of copies)
		expect(merged.files.get(copy)).toEqual(files.get('Idle/rotations/east.png'));
});

test('a state drawn on another state’s picture keeps its own gear there, and a broken sibling export leaves nothing behind', async () => {
	const png = async (name: string, im: Img) => ({ name, data: await encodePngBytes(im) });
	const idle = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee3',
		fish = 'ffffffff-ffff-4fff-8fff-fffffffffff4';
	const body = sprite(100, 18),
		fishBody = sprite(90, 18);
	// Fish's cast ends on Idle's standing picture. A file under the equipment folder's name is the ZIP's own.
	const reserved = 'pixeldoll-equipment/layers/0.png';
	const character = await zip([
		{
			name: 'metadata.json',
			data: enc.encode(
				JSON.stringify({
					states: [
						{
							character: { id: idle, name: 'Idle', size: { width: 48, height: 48 } },
							folder: 'Idle',
							frames: {
								rotations: { east: 'Idle/rotations/east.png' },
								animations: { keep: { east: [reserved] } }
							}
						},
						{
							character: { id: fish, name: 'Fish', size: { width: 48, height: 48 } },
							folder: 'Fish',
							frames: {
								rotations: { east: 'Fish/rotations/east.png' },
								animations: {
									cast: {
										east: ['Fish/animations/cast/east/frame_000.png', 'Idle/rotations/east.png']
									}
								}
							}
						}
					]
				})
			)
		},
		await png('Idle/rotations/east.png', body),
		await png(reserved, sprite(100, 25)),
		await png('Fish/rotations/east.png', fishBody),
		await png('Fish/animations/cast/east/frame_000.png', sprite(90, 19))
	]);
	const outfit = (items: object[], animations: object[]) =>
		enc.encode(
			JSON.stringify({
				character: 'Hero',
				canvas: { width: 48, height: 48 },
				directions: ['east'],
				draw_order: ['neck', 'head'],
				items,
				animations
			})
		);
	const cap = { slot: 'head', name: 'Cap', worn: true, folder: 'items/head-cap-1' };
	const idleExport = await zip([
		{ name: 'outfit.json', data: outfit([cap], []) },
		await png('bare/rotations/east.png', body),
		await png('items/head-cap-1/rotations/east.png', sprite(60, 18))
	]);
	const fishFiles = async (broken: boolean) =>
		zip([
			{
				name: 'outfit.json',
				data: outfit(
					[cap, { slot: 'neck', name: 'Scarf', worn: true, folder: 'items/neck-scarf-2' }],
					[
						{ name: 'cast', folder: 'cast-1', framing: {} },
						...(broken
							? [
									{ name: 'jig', folder: 'jig-2', framing: {} },
									{ name: 'zag', folder: 'zag-3', framing: {} }
								]
							: [])
					]
				)
			},
			await png('bare/rotations/east.png', fishBody),
			await png('items/head-cap-1/rotations/east.png', sprite(70, 18)),
			await png('items/neck-scarf-2/rotations/east.png', sprite(80, 30)),
			await png('bare/animations/cast-1/east/frame_000.png', sprite(90, 19)),
			await png('bare/animations/cast-1/east/frame_001.png', body),
			await png('items/head-cap-1/animations/cast-1/east/frame_000.png', sprite(71, 19)),
			await png('items/head-cap-1/animations/cast-1/east/frame_001.png', sprite(99, 18)),
			await png('items/neck-scarf-2/animations/cast-1/east/frame_000.png', sprite(81, 30)),
			await png('items/neck-scarf-2/animations/cast-1/east/frame_001.png', sprite(82, 30)),
			// A move only the export has, then one whose picture is damaged.
			...(broken
				? [
						await png('bare/animations/jig-2/east/frame_000.png', sprite(90, 21)),
						{ name: 'bare/animations/zag-3/east/frame_000.png', data: enc.encode('not a png') }
					]
				: [])
		]);
	const read = async (broken: boolean) =>
		readCharacterZip(
			character,
			idle,
			'all',
			[],
			async () =>
				new Map([
					[idle, idleExport],
					[fish, await fishFiles(broken)]
				])
		);
	const imported = await read(false);
	const { project } = imported;
	const m = project.manifest;
	const red = (item: string, move: string, i: number) => {
		const layer = m.items.find((it) => it.name === item)!.layers[0];
		const im = cellImg(project, layer, move, 'east', i);
		if (!im) return null;
		const at = im.data.findIndex((v, k) => k % 4 === 3 && v > 0);
		return at < 0 ? null : im.data[at - 3];
	};
	expect(red('Cap', 'default', 0)).toBe(60);
	expect(red('Cap', 'cast', 1)).toBe(99);
	const scarf = m.items.find((it) => it.name === 'Scarf')!;
	expect([...scarf.coverage!].sort()).toEqual(['cast/east/0', 'cast/east/1']);
	// The ZIP's own file under that name still shows on its clip.
	const bodyLayer = m.items.find((it) => it.slot === 'body')!.layers[0];
	const keep = bodyLayer.cells!.keep.east![0];
	// Body art, not an item layer written over it.
	const kept = cellImg(project, bodyLayer, 'keep', 'east', 0)!;
	expect(kept.data[kept.data.findIndex((v, k) => k % 4 === 3 && v > 0) - 3]).toBe(100);
	expect(keep).not.toBe(bodyLayer.cells!.default.east![0]);
	expect(keep).not.toBe(bodyLayer.cells!.cast.east![0]);
	expect(bodyLayer.cells!.cast.east![1]).toBe(bodyLayer.cells!.default.east![0]);
	expect(validate(project)).toEqual([]);

	// A damaged picture in Fish's export leaves out only Fish's items; nothing it added stays behind.
	const broken = await read(true);
	const bm = broken.project.manifest;
	expect(bm.items.filter((it) => it.slot !== 'body').map((it) => it.name)).toEqual(['Cap']);
	expect(bm.rig.animations.map((clip) => clip.id)).toEqual(['default', 'keep', 'cast']);
	expect(validate(broken.project)).toEqual([]);
});
