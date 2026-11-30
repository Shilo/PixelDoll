import { expect, test } from 'vitest';
import { missingFrames } from '../../src/lib/dress/dress.ts';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import { addStandingDirection } from '../../src/lib/rig/addDirection.ts';
import { rehash } from '../../src/lib/rig/directions.ts';
import { fromApi, LABELS } from '../../src/lib/rig/poses.ts';
import { cellHash, type Sha256 } from '../../src/lib/rig/rig.ts';
import { anchorsOf } from '../../src/lib/rig/skeleton.ts';
import type { Item, Project } from '../../src/lib/store/manifest.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';

function sprite(red: number): Img {
	const image = makeImg(32, 32);
	for (let y = 5; y < 28; y++)
		for (let x = 10; x < 22; x++) image.data.set([red, 60, 90, 255], (y * image.w + x) * 4);
	return image;
}

async function fixture() {
	const images: Project['images'] = new Map();
	const save = async (image: Img) => {
		const hash = await cellHash(image);
		images.set(hash, image);
		return hash;
	};
	const east = await save(sprite(80));
	const west = await save(sprite(100));
	const south = await save(sprite(140));
	const north = await save(sprite(160));
	const gear = await save(sprite(175));
	const points = LABELS.map((label, i) => ({ label, x: (10 + (i % 4)) / 32, y: (8 + i) / 32 }));
	const baseHash = east;
	const base: Item = {
		id: 'base',
		name: 'Base',
		slot: 'body',
		status: 'accepted',
		mirror: 'generate',
		materials: [],
		prompt: '',
		baseHash,
		layers: [
			{
				id: 'main',
				role: 'fg',
				z: 0,
				cells: {
					default: { east: [east], west: [west] },
					walk: { east: [east, west] },
					sit: { west: [west] }
				}
			}
		],
		provenance: []
	};
	const hat: Item = {
		...base,
		id: 'hat',
		name: 'Hat',
		slot: 'head',
		coverage: ['default/east/0', 'walk/east/0', 'walk/east/1', 'sit/west/0'],
		dressed: { east: gear },
		baseCut: { default: { east: [[300]] } },
		layers: [
			{
				id: 'main',
				role: 'fg',
				z: 10,
				cells: { default: { east: [gear] }, walk: { east: [gear, null] }, sit: { west: [null] } }
			}
		]
	};
	const record: StoredProject = {
		id: 'rig-test',
		savedAt: '2026-11-30',
		origin: 'studio',
		character: { id: 'managed', looks: 'Pixel character' },
		skeletons: { 'walk/east/0': fromApi(points, { w: 32, h: 32 }) },
		rigQa: { redo: ['walk/east'] },
		manifest: {
			format: 'pixeldoll/3',
			name: 'Character',
			app: 'PixelDoll',
			activeDirections: ['west'],
			gameFacings: { west: 'east' },
			slots: [],
			materials: [],
			presets: [],
			items: [base, hat],
			rig: {
				baseItem: 'base',
				baseHash,
				cell: { w: 32, h: 32 },
				pivot: { x: 16, y: 28 },
				directions: [{ id: 'east' }, { id: 'west' }],
				animations: [
					{
						id: 'default',
						kind: 'state',
						directions: ['east', 'west'],
						cells: 1,
						loop: false,
						frames: [{ cell: 0, ms: 100 }]
					},
					{
						id: 'walk',
						kind: 'move',
						directions: ['east'],
						cells: 2,
						loop: true,
						frames: [
							{ cell: 0, ms: 100 },
							{ cell: 1, ms: 120 }
						],
						sources: {
							east: {
								route: 'import',
								reference: east,
								keypoints: [points, points],
								provenance: []
							}
						}
					},
					{ id: 'sit', kind: 'state', cells: 1, loop: true, frames: [{ cell: 0, ms: 90 }] }
				],
				rest: {
					south: { image: south, keypoints: points },
					north: { image: north, keypoints: points, registrationOnly: true }
				}
			}
		}
	};
	await rehash(record.manifest);
	const staleHash: Sha256 = `sha256:${'a'.repeat(64)}`;
	record.manifest.items.push({
		...structuredClone(hat),
		id: 'stale',
		status: 'stale',
		baseHash: staleHash
	});
	return { record, images, points, south, north, staleHash };
}

test('expands two to four saved views and then eight without extending existing equipment, Moves or States', async () => {
	const { record, images, points, south, north, staleHash } = await fixture();
	const snapshot = structuredClone(record);
	const originalImages = structuredClone(images);
	const restored = await addStandingDirection(record, 'south', images, sprite(210));
	expect(restored.newImages.size).toBe(0);
	expect(restored.record.character).toEqual(record.character);
	const southSource = restored.record.manifest.rig.animations[0].sources?.south;
	expect(southSource).toEqual({
		route: 'import',
		motion: 'imported-rest',
		reference: south,
		provenance: [],
		keypoints: [points],
		measured: [points]
	});
	const southSkeleton = fromApi(points, record.manifest.rig.cell);
	expect(restored.record.skeletons?.['default/south/0']).toEqual(southSkeleton);
	expect(restored.record.manifest.rig.anchors?.head?.default.south).toEqual([
		anchorsOf(southSkeleton).head
	]);

	const four = await addStandingDirection(restored.record, 'north', images);
	expect(four.record.manifest.rig.directions).toEqual([
		{ id: 'east' },
		{ id: 'west' },
		{ id: 'south' },
		{ id: 'north' }
	]);
	expect(four.record.manifest.rig.rest?.north).toEqual({ image: north, keypoints: [] });
	expect(four.record.skeletons?.['default/north/0']).toBeUndefined();
	let expanded = four.record;
	const expandedImages = new Map(images);
	const diagonals = ['north-east', 'north-west', 'south-east', 'south-west'] as const;
	for (const [index, dir] of diagonals.entries()) {
		const artwork = sprite(220 + index);
		const hash = await cellHash(artwork);
		const result = await addStandingDirection(expanded, dir, expandedImages, artwork);
		expect(result.newImages).toEqual(new Map([[hash, artwork]]));
		expect(result.record.manifest.rig.rest?.[dir]).toEqual({ image: hash, keypoints: [] });
		expect(result.record.manifest.rig.animations[0].sources?.[dir]).toEqual({
			route: 'import',
			motion: 'imported-rest',
			reference: hash,
			provenance: [],
			keypoints: [],
			measured: []
		});
		expect(result.record.skeletons?.[`default/${dir}/0`]).toBeUndefined();
		expanded = result.record;
		expandedImages.set(hash, artwork);
	}
	const { manifest } = expanded;
	const { rig } = manifest;
	const [body, hat, stale] = manifest.items;
	const rows = body.layers[0].cells!;
	expect(rig.directions.map(({ id }) => id)).toEqual([
		'east',
		'west',
		'south',
		'north',
		...diagonals
	]);
	expect(rig.animations[0].directions).toEqual(rig.directions.map(({ id }) => id));
	expect(rig.animations.slice(1)).toEqual(record.manifest.rig.animations.slice(1));
	expect(manifest.activeDirections).toEqual(['west']);
	expect(manifest.gameFacings).toEqual({ west: 'east' });
	expect(expanded.character).toEqual({ id: '', looks: record.character?.looks });
	expect(expanded.rigQa).toEqual(record.rigQa);
	expect(expanded.skeletons?.['walk/east/0']).toEqual(record.skeletons?.['walk/east/0']);
	const oldRows = record.manifest.items[0].layers[0].cells!;
	expect(rows.default).toMatchObject({ ...oldRows.default, south: [south], north: [north] });
	for (const dir of diagonals) expect(rows.default[dir]).toEqual([rig.rest?.[dir]?.image]);
	expect(rows.walk).toEqual(oldRows.walk);
	expect(rows.sit).toEqual(oldRows.sit);
	expect(rig.baseHash).not.toEqual(record.manifest.rig.baseHash);
	expect(body.baseHash).toBe(rig.baseHash);
	expect(hat).toEqual({ ...record.manifest.items[1], baseHash: rig.baseHash });
	expect(stale).toEqual(record.manifest.items[2]);
	expect(stale.baseHash).toBe(staleHash);
	expect(missingFrames(manifest, hat, 'walk', 'east')).toEqual([]);
	expect(missingFrames(manifest, hat, 'default', 'south')).toEqual([0]);
	expect(missingFrames(manifest, body, 'walk', 'south')).toEqual([0, 1]);
	expect(missingFrames(manifest, body, 'sit', 'north')).toEqual([0]);
	expect(record).toEqual(snapshot);
	expect(images).toEqual(originalImages);
});

test('rejects duplicate directions, missing or invalid artwork and incompatible Default geometry', async () => {
	const { record, images, south } = await fixture();
	const add = (direction: Parameters<typeof addStandingDirection>[1], image?: Img) =>
		addStandingDirection(record, direction, images, image);
	await expect(add('east', sprite(250))).rejects.toThrow('only be used once');
	await expect(add('north-east')).rejects.toThrow('not available');
	await expect(add('north-east', makeImg(64, 64))).rejects.toThrow('32 × 32 PNG');
	await expect(add('north-east', makeImg(32, 32))).rejects.toThrow('visible art');
	await expect(add('north-east', { w: 32, h: 32, data: new Uint8ClampedArray(1) })).rejects.toThrow(
		'32 × 32 PNG'
	);
	const opaque = makeImg(32, 32);
	opaque.data.fill(255);
	await expect(add('north-east', opaque)).rejects.toThrow('transparent background');
	const original = images.get(south)!;
	images.set(south, makeImg(32, 32));
	await expect(add('south')).rejects.toThrow('visible art');
	images.set(south, sprite(247));
	await expect(add('south')).rejects.toThrow('visible art');
	images.set(south, original);
	record.manifest.items[0].layers[0].pivot = { x: 15, y: 28 };
	await expect(add('south')).rejects.toThrow('shared character frame');
	delete record.manifest.items[0].layers[0].pivot;
	record.manifest.rig.animations[0].cells = 2;
	await expect(add('south')).rejects.toThrow('one-frame Default');
	record.manifest.rig.animations.shift();
	await expect(add('south')).rejects.toThrow('one-frame Default');
});
