import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { loadFixture } from '../../src/lib/compose/fixture.ts';
import { deriveMaterials, recolor } from '../../src/lib/dress/dress.ts';
import { isGarment, isShorts, splitBase } from '../../src/lib/dress/regions.ts';
import type { Img } from '../../src/lib/image/png.ts';
import { opaqueBox } from '../../src/lib/rig/normalize.ts';
import {
	cellHash,
	DEFAULT_MOVE,
	type ClipSource,
	type DirectionName,
	type Sha256
} from '../../src/lib/rig/rig.ts';
import type { Manifest, Project } from '../../src/lib/store/manifest.ts';

const SKIN = 0xc96e4e;
/** Rows of one color each: a head, a shirt above the hip, a black outline, shorts below it, legs. */
function column(gray: number, overhead: number[] = []): Img {
	const cloth = [gray, gray, gray],
		colors = [...overhead, SKIN, SKIN, ...cloth, 0x000000, ...cloth, SKIN, SKIN, SKIN];
	return {
		w: 1,
		h: colors.length,
		data: new Uint8ClampedArray(
			colors.flatMap((color) => [color >> 16, (color >> 8) & 255, color & 255, 255])
		)
	};
}
const source = (route: ClipSource['route'], motion: string): ClipSource => ({
	route,
	motion,
	reference: 'sha256:rest',
	provenance: []
});

test('the shirt and shorts of a move from any model take their own new colors', async () => {
	// PixelLab draws both garments from one gray ramp, and a model can use a gray that no other frame has.
	// A move that is not ready for items has no hip position, and a raised sword makes its figure taller than the body.
	const sword = Array<number>(20).fill(0xb4bcc0);
	const frames = {
		standing: column(0x9eacb0),
		posed: column(0x9eacb0),
		described: column(0x6d7c86, sword),
		template: column(0x5f6163)
	};
	const hashes = Object.fromEntries(
		await Promise.all(
			Object.entries(frames).map(async ([name, image]) => [name, await cellHash(image)])
		)
	);
	const hip = [[0, 6]],
		lowHip = [[0, 9]]; // A tracked hip can lie inside the shorts.
	const project: Project = {
		manifest: {
			rig: {
				baseItem: 'body',
				baseHash: 'sha256:base',
				directions: [{ id: 'south' }, { id: 'east' }, { id: 'north' }],
				anchors: {
					hip: {
						[DEFAULT_MOVE]: { south: hip, east: hip },
						walk: { south: hip, north: lowHip }
					}
				},
				animations: [
					{ id: DEFAULT_MOVE },
					{
						id: 'walk',
						sources: {
							south: source('skeleton-v3', 'managed-skeleton-v3:walking-8-frames'),
							east: source('v3', 'v3:walk'),
							north: source('pixminimax', 'template-action:pixminimax:walk')
						}
					}
				]
			},
			items: [
				{
					id: 'body',
					slot: 'body',
					materials: [],
					layers: [
						{
							cells: {
								[DEFAULT_MOVE]: { south: [hashes.standing], east: [hashes.standing] },
								walk: {
									south: [hashes.posed],
									east: [hashes.described],
									north: [hashes.template]
								}
							}
						}
					]
				}
			],
			materials: []
		} as unknown as Manifest,
		images: new Map(Object.entries(frames).map(([name, image]) => [hashes[name], image]))
	};
	await splitBase(project);
	deriveMaterials(project);
	const [shirt, shorts] = project.manifest.materials;
	expect([shirt.label, shorts.label]).toEqual(['Shirt', 'Shorts']);
	const colored = recolor(project, { [shirt.id]: '#c02020', [shorts.id]: '#2020c0' });
	const walk = project.manifest.items[0].layers[0].cells!.walk!;
	for (const dir of ['south', 'east', 'north'] as const) {
		const { data } = colored.images.get(walk[dir]![0]!)!;
		const head = dir === 'east' ? sword.length : 0,
			channels = (row: number) => ({
				red: data[(head + row) * 4],
				blue: data[(head + row) * 4 + 2]
			});
		for (const row of [2, 3, 4])
			expect(channels(row).red, `${dir} shirt`).toBeGreaterThan(channels(row).blue);
		for (const row of [6, 7, 8])
			expect(channels(row).blue, `${dir} shorts`).toBeGreaterThan(channels(row).red);
	}
});

test('every frame of the demo character is shirt above the waist and shorts below it', async () => {
	const project = await loadFixture((path) =>
		readFile(new URL(`../../public/fixtures/s2/${path}`, import.meta.url))
	);
	await splitBase(project);
	const { baseItem } = project.manifest.rig,
		{ cells } = project.manifest.items.find(({ id }) => id === baseItem)!.layers[0],
		wrong: string[] = [];
	let checked = 0;
	for (const [move, dirs] of Object.entries(cells!))
		for (const [dir, hashes] of Object.entries(dirs!) as [DirectionName, (Sha256 | null)[]][])
			for (const [i, hash] of hashes.entries()) {
				const image = hash && project.images.get(hash);
				if (!image) continue;
				const { y0, y1 } = opaqueBox(image)!;
				// The share of the garment pixels that carry the shorts mark, in a band of the figure's height.
				const shorts = (from: number, to: number) => {
					const marks: boolean[] = [];
					for (let p = 0; p < image.data.length / 4; p++) {
						const [r, g, b, alpha] = image.data.subarray(p * 4, p * 4 + 4),
							color = (r << 16) | (g << 8) | b,
							height = (Math.floor(p / image.w) - y0) / (y1 - y0);
						if (alpha && isGarment(color) && height >= from && height <= to)
							marks.push(isShorts(color));
					}
					return marks.filter(Boolean).length / marks.length;
				};
				checked++;
				const chest = shorts(0.3, 0.5),
					thigh = shorts(0.62, 0.7);
				if (!(chest < 0.1 && thigh > 0.9))
					wrong.push(`${move} ${dir} ${i}: ${chest.toFixed(2)} ${thigh.toFixed(2)}`);
			}
	expect(checked).toBeGreaterThan(30);
	expect(wrong).toEqual([]);
});
