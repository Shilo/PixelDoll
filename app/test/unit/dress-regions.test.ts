import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { loadFixture } from '../../src/lib/compose/fixture.ts';
import { deriveMaterials, recolor } from '../../src/lib/dress/dress.ts';
import { isGarment, regionMarker, regionOf, splitBase } from '../../src/lib/dress/regions.ts';
import type { Img } from '../../src/lib/image/png.ts';
import { opaqueBox } from '../../src/lib/rig/normalize.ts';
import {
	cellHash,
	DEFAULT_MOVE,
	type ClipSource,
	type DirectionName,
	type Sha256
} from '../../src/lib/rig/rig.ts';
import type { Item, Manifest, Project } from '../../src/lib/store/manifest.ts';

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
		body = project.manifest.items.find(({ id }) => id === baseItem)!,
		{ cells } = body.layers[0],
		wrong: string[] = [];
	let checked = 0;
	for (const [move, dirs] of Object.entries(cells!))
		for (const [dir, hashes] of Object.entries(dirs!) as [DirectionName, (Sha256 | null)[]][])
			for (const [i, hash] of hashes.entries()) {
				const image = hash && project.images.get(hash);
				if (!image) continue;
				const { y0, y1 } = opaqueBox(image)!;
				// The share of the cloth pixels that carry the shorts mark, in a band of the figure's height.
				const shorts = (from: number, to: number) => {
					const marks: string[] = [];
					for (let p = 0; p < image.data.length / 4; p++) {
						const [r, g, b, alpha] = image.data.subarray(p * 4, p * 4 + 4),
							color = (r << 16) | (g << 8) | b,
							height = (Math.floor(p / image.w) - y0) / (y1 - y0);
						if (alpha && isGarment(color) && height >= from && height <= to)
							marks.push(regionOf(color, body));
					}
					const count = (mark: string) => marks.filter((m) => m === mark).length;
					return count('shorts') / (count('shorts') + count('shirt'));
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

/** One gray draws every letter here: T the shirt, S the shorts or trousers, x what is not cloth. o is the outline, - skin,
 *  g green cloth, d its dark gray shading. A beard, an arm raised beside the head, a hand with a gray knuckle. */
const UPPER = [
	'....xxxxx......',
	'....xxxxx...ooo',
	'....-x-x-...oTo',
	'....-----...oTo',
	'....xxxxx...oTo',
	'....xxxxx...oTo',
	'..ooooooooo.ooo',
	...Array<string>(6).fill('..oTTTTTTTo....'),
	'--ooooooooo....',
	'x-oSSSSSSSo....',
	'--oSSSSSSSo....',
	'..oSSSSSSSo....'
];
const inShorts = [
	...UPPER,
	...Array<string>(4).fill('...---.---.....'),
	'...-x-.---.....',
	...Array<string>(4).fill('...---.---.....'),
	...Array<string>(3).fill('...xxx.xxx.....')
];
const inTrousers = [
	...UPPER,
	...Array<string>(4).fill('...SSS.SSS.....'),
	'...ooo.ooo.....',
	...Array<string>(7).fill('...SSS.SSS.....')
];
/** Hair that runs into the shirt is cut from it well above the shoulders. */
const longHaired = [
	'....xxxxx......',
	'...xxxxxxx..ooo',
	'...x-x-x-x..oTo',
	'...x-----x..oTo',
	'...x-----x..oTo',
	'...T-----T..oTo',
	'..oTTTTTTTo.ooo',
	...inShorts.slice(7)
];
/** The same body in a green shirt with gray shading. */
const greenShirt = inShorts.map((row) => row.replace('TTTTTTT', 'ggdddgg').replace('T', 'g'));
const GRAY = 0x9eacb1;
function draw(rows: string[]): Img {
	const color: Record<string, number> = { o: 0x101010, '-': SKIN, g: 0x4f8a3c, d: 0x3f4240 };
	return {
		w: rows[0].length,
		h: rows.length,
		data: new Uint8ClampedArray(
			[...rows.join('')].flatMap((letter) => {
				const c = color[letter] ?? GRAY;
				return letter === '.' ? [0, 0, 0, 0] : [c >> 16, (c >> 8) & 255, c & 255, 255];
			})
		)
	};
}
/** A body that stands and walks in the same drawing. */
async function dressed(
	rows: string[],
	split: Pick<Item, 'regions' | 'bareGrays'> = {},
	neck = true
) {
	const image = draw(rows),
		hash = await cellHash(image),
		track = (at: [number, number]) => ({
			[DEFAULT_MOVE]: { south: [at] },
			walk: { south: [at] }
		});
	const project = {
		manifest: {
			rig: {
				baseItem: 'body',
				baseHash: 'sha256:base',
				directions: [{ id: 'south' }],
				anchors: { hip: track([6, 14]), ...(neck && { neck: track([6, 7]) }) },
				animations: [{ id: DEFAULT_MOVE }, { id: 'walk' }]
			},
			items: [
				{
					id: 'body',
					slot: 'body',
					materials: [],
					layers: [{ cells: { [DEFAULT_MOVE]: { south: [hash] }, walk: { south: [hash] } } }],
					...split
				}
			],
			materials: []
		} as unknown as Manifest,
		images: new Map([[hash, image]])
	} satisfies Project;
	const body = project.manifest.items[0];
	return { project, body, image, walk: () => body.layers[0].cells!.walk!.south![0]! };
}

test.each([
	['a shirt and shorts', inShorts, ['Shirt', 'Shorts', 'Skin', 'Details']],
	['a shirt and trousers', inTrousers, ['Shirt', 'Shorts', 'Skin', 'Details']],
	['a shirt under long hair', longHaired, ['Shirt', 'Shorts', 'Skin', 'Details']],
	['shorts under a green shirt', greenShirt, ['Shorts', 'Skin', 'Green', 'Details']],
	['a body with no tracked neck', inShorts, ['Shirt', 'Shorts', 'Skin', 'Details'], false]
])('dyeing %s leaves gray hair, eyes and bare feet alone', async (_, rows, labels, neck = true) => {
	const { project, image, walk } = await dressed(rows, {}, neck);
	await splitBase(project);
	deriveMaterials(project);
	const { materials } = project.manifest;
	expect(materials.map(({ label }) => label).sort()).toEqual([...labels].sort());
	const dyes = { Shirt: '#c02020', Shorts: '#2020c0' },
		{ data } = recolor(
			project,
			Object.fromEntries(
				materials.flatMap(({ id, label }) =>
					label in dyes ? [[id, dyes[label as keyof typeof dyes]]] : []
				)
			)
		).images.get(walk())!;
	const seen = rows.map((row, y) =>
		[...row]
			.map((letter, x) => {
				if (letter === '.') return letter;
				const at = (y * image.w + x) * 4,
					[red, green, blue] = data.subarray(at, at + 3);
				if (green === image.data[at + 1]) return 'TS'.includes(letter) ? 'x' : letter;
				return red > blue ? 'T' : 'S';
			})
			.join('')
	);
	expect(seen).toEqual(rows);
});

test('clothes in other colors get no Shirt and Shorts', async () => {
	const { project, body } = await dressed(
		greenShirt.map((row) => row.replace('SSSSSSS', 'ggdddgg'))
	);
	expect(await splitBase(project)).toMatchObject({ changed: 0, dirty: false });
	expect(body.regions).toBeUndefined();
	deriveMaterials(project);
	expect(project.manifest.materials.map(({ label }) => label)).toContain('Green');
	expect(project.manifest.materials.map(({ label }) => label)).not.toContain('Shirt');
});

test('a new frame takes the marks the rest of its body has', async () => {
	// A body split before the details had a mark keeps its two materials; its next move must not need a third one.
	for (const split of [
		{ regions: 'shirt-shorts' },
		{ regions: 'shirt-shorts', bareGrays: true }
	] as const) {
		const { project, body, image, walk } = await dressed(inShorts, split);
		const fixed = regionMarker(project, 'walk')!('south', 0, image);
		await splitBase(project, 'walk');
		const eye = (2 * image.w + 5) * 4;
		expect(fixed.data[eye]).toBe((GRAY >> 16) + ('bareGrays' in split ? 1 : 0));
		expect(project.images.get(walk())!.data).toEqual(fixed.data);
		expect(body.bareGrays).toBe('bareGrays' in split ? true : undefined);
	}
});
