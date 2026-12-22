import { describe, expect, test } from 'vitest';
import { followView, placePairs } from '../../src/lib/compose/follow.ts';
import { cellImg } from '../../src/lib/runtime/paperdoll.js';
import { SLOTS } from '../../src/lib/items/slots.ts';
import { changedFacings, withDrawnClip } from '../../src/lib/handmade/clip.ts';
import {
	facingFromName,
	facingsOfFiles,
	standingArchive
} from '../../src/lib/handmade/character.ts';
import {
	drawingFits,
	extractItemPixels,
	handItem,
	savedLookArtwork,
	savedLookSelection
} from '../../src/lib/handmade/item.ts';
import { placeImage } from '../../src/lib/handmade/place.ts';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import { applyMoveImport, planMoveImport } from '../../src/lib/rig/moveImport.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { cellHash, type Keypoint } from '../../src/lib/rig/rig.ts';
import { readCharacterZip } from '../../src/lib/store/import.ts';
import { CURRENT_FORMAT, type Manifest, type Project } from '../../src/lib/store/manifest.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';

const SIZE = 32;

function rect(x0: number, y0: number, x1: number, y1: number, rgb = [200, 150, 120], size = SIZE) {
	const im = makeImg(size, size);
	for (let y = y0; y <= y1; y++)
		for (let x = x0; x <= x1; x++) im.data.set([...rgb, 255], (y * size + x) * 4);
	return im;
}
const bodyArt = () => rect(12, 8, 19, 30);
const joints = (): Keypoint[] => LABELS.map((label, i) => ({ label, x: 0.4 + i / 100, y: 0.5 }));

/** South and East drawn, West mirrors East: Standing only. */
async function hero(): Promise<Project> {
	const stand = bodyArt();
	const hash = await cellHash(stand);
	const manifest: Manifest = {
		format: CURRENT_FORMAT,
		app: 'PixelDoll',
		name: 'Hero',
		rig: {
			cell: { w: SIZE, h: SIZE },
			pivot: { x: 16, y: 31 },
			baseItem: 'base',
			baseHash: hash,
			directions: [{ id: 'south' }, { id: 'east' }, { id: 'west', mirrorOf: 'east' }],
			rest: {
				south: { image: hash, keypoints: joints() },
				east: { image: hash, keypoints: joints() }
			},
			animations: [{ id: 'default', cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] }]
		},
		slots: [{ id: 'body', z: 10, class: 'base' }],
		items: [
			{
				id: 'base',
				name: 'Body',
				slot: 'body',
				status: 'accepted',
				mirror: 'generate',
				materials: [],
				prompt: '',
				provenance: [],
				baseHash: hash,
				layers: [
					{
						id: 'main',
						role: 'fg',
						z: 10,
						cells: { default: { south: [hash], east: [hash] } }
					}
				]
			}
		],
		materials: [],
		presets: []
	};
	return { manifest, images: new Map([[hash, stand]]) };
}

const record = (p: Project): StoredProject =>
	({ id: 'hero', savedAt: '', manifest: p.manifest }) as StoredProject;

describe('hand-drawn items', () => {
	test('a mask keeps only selected item pixels from the Standing source', async () => {
		const { manifest } = await hero();
		const source = makeImg(SIZE, SIZE);
		source.data.set([29, 64, 154, 255, 60, 70, 90, 180, 30, 40, 50, 127, 0, 0, 0, 0]);
		const mask = makeImg(SIZE, SIZE);
		for (const i of [1, 2, 3]) mask.data.set([255, 0, 255, 255], i * 4);
		const selected = extractItemPixels(source, mask);
		expect([...selected.data.slice(0, 16)]).toEqual([
			0, 0, 0, 0, 60, 70, 90, 255, 0, 0, 0, 0, 0, 0, 0, 0
		]);
		expect(source.data[7]).toBe(180);
		const empty = extractItemPixels(undefined, mask);
		const { item, images } = await handItem(manifest, {
			id: 'gear-1',
			name: 'Hat',
			slot: 'head',
			art: new Map([
				['south', selected],
				['east', empty]
			])
		});
		const [hash] = images.keys();
		expect(images.get(hash)).toEqual(selected);
		expect(item.layers[0].cells?.default).toEqual({ south: [hash], east: [null] });
	});

	test('become an accepted Standing item in every drawn facing, a blank facing kept empty', async () => {
		const { manifest } = await hero();
		const hat = rect(12, 4, 19, 7, [40, 40, 200]);
		const { item, images } = await handItem(manifest, {
			id: 'gear-1',
			name: 'Hat',
			slot: 'head',
			art: new Map([['south', hat]])
		});
		expect(item).toMatchObject({
			id: 'gear-1',
			name: 'Hat',
			slot: 'head',
			status: 'accepted',
			baseHash: manifest.rig.baseHash,
			coverage: ['default/south/0', 'default/east/0']
		});
		const [hash] = images.keys();
		expect(item.layers.map((layer) => layer.cells!.default)).toEqual([
			{ south: [hash], east: [null] }
		]);
	});

	test('in a held slot, the drawing is in front and the behind piece starts empty', async () => {
		const { manifest } = await hero();
		const { item } = await handItem(manifest, {
			id: 'gear-2',
			name: 'Sword',
			slot: 'main_hand',
			art: new Map([['east', rect(20, 10, 22, 25)]])
		});
		expect(item.layers.map(({ id, role }) => [id, role])).toEqual([
			['fg', 'fg'],
			['bg', 'bg']
		]);
		expect(item.layers[1].cells!.default).toEqual({ south: [null], east: [null] });
	});

	test('a saved held look keeps selected pixels in both native frames and preserves the displayed recolor', async () => {
		const project = await hero();
		const { manifest, images } = project;
		const slot = { ...SLOTS.find(({ id }) => id === 'main_hand')!, id: 'custom_held' };
		manifest.slots.push(slot);
		const front = rect(2, 10, 20, 10, [200, 40, 10], 48);
		const back = rect(10, 13, 16, 13, [30, 70, 150], 48);
		const frame = { w: 48, h: 48, x: 22, y: 38 };
		const backFrame = { w: 48, h: 48, x: 18, y: 41 };
		const original = await handItem(manifest, {
			id: 'original',
			name: 'Saved prop',
			slot: slot.id,
			frame,
			art: new Map([['south', front]]),
			back: { frame: backFrame, art: new Map([['south', back]]) }
		});
		manifest.items.push(original.item);
		for (const [hash, image] of original.images) images.set(hash, image);
		const frontLayer = original.item.layers[0];
		const visible = rect(2, 10, 20, 10, [50, 180, 80], 48);
		const view = {
			...project,
			layerImages: new Map([
				[frontLayer, new Map([[frontLayer.cells!.default.south![0]!, visible]])]
			])
		};
		const source = savedLookArtwork(view, original.item, 'south')!;
		expect(source.frame).toEqual({ w: 52, h: 51, x: 22, y: 41 });
		const pixel = (image: Img, x: number, y: number) => [
			...image.data.subarray((y * image.w + x) * 4, (y * image.w + x) * 4 + 4)
		];
		expect(pixel(source.guide, 2, 13)).toEqual([50, 180, 80, 255]);
		expect(pixel(source.guide, 20, 13)).toEqual([50, 180, 80, 255]);
		const mask = makeImg(source.frame.w, source.frame.h);
		for (const x of [2, 20]) mask.data[(13 * mask.w + x) * 4 + 3] = 255;
		const selection = {
			id: 'extracted',
			name: 'Extracted prop',
			slot: slot.id,
			...savedLookSelection(source, extractItemPixels(source.guide, mask))
		};
		const saved = await handItem(manifest, selection);
		await expect(
			handItem({ ...manifest, rig: { ...manifest.rig, pivot: { x: 17, y: 31 } } }, selection)
		).rejects.toMatchObject({ translation: { key: 'drawing.error.noLongerFits' } });
		await expect(
			handItem(
				{
					...manifest,
					slots: manifest.slots.map((category) =>
						category.id === slot.id ? { ...category, bgZ: slot.bgZ! - 1 } : category
					)
				},
				selection
			)
		).rejects.toMatchObject({ translation: { key: 'drawing.error.lookSlotChanged' } });
		await expect(
			handItem({ ...manifest, slots: manifest.slots.filter(({ id }) => id !== slot.id) }, selection)
		).rejects.toMatchObject({ translation: { key: 'drawing.error.lookSlotChanged' } });
		expect(saved.item.layers.map(({ role, z, cell, pivot }) => ({ role, z, cell, pivot }))).toEqual(
			[
				{ role: 'fg', z: slot.z, cell: { w: 48, h: 48 }, pivot: { x: 22, y: 38 } },
				{ role: 'bg', z: slot.bgZ, cell: { w: 48, h: 48 }, pivot: { x: 18, y: 41 } }
			]
		);
		const [savedFront, savedBack] = saved.item.layers.map((layer) =>
			saved.images.get(layer.cells!.default.south![0]!)!
		);
		expect(pixel(savedFront, 2, 10)).toEqual([50, 180, 80, 255]);
		expect(pixel(savedFront, 20, 10)).toEqual([50, 180, 80, 255]);
		expect(pixel(savedFront, 19, 10)).toEqual([0, 0, 0, 0]);
		expect(pixel(savedBack, 16, 13)).toEqual([30, 70, 150, 255]);
		expect(pixel(savedBack, 15, 13)).toEqual([0, 0, 0, 0]);
		expect(saved.item.layers.map((layer) => layer.cells!.default.east)).toEqual([[null], [null]]);
	});

	test('art in a facing the character no longer draws is refused, not dropped', async () => {
		const { manifest } = await hero();
		const art = new Map([['west', rect(12, 4, 19, 7)] as const]);
		const refused = { translation: { key: 'drawing.error.noLongerFits' } };
		await expect(
			handItem(manifest, { id: 'x', name: 'Hat', slot: 'head', art })
		).rejects.toMatchObject(refused);
	});

	test('nothing drawn is refused', async () => {
		const { manifest } = await hero();
		await expect(
			handItem(manifest, { id: 'x', name: 'Hat', slot: 'head', art: new Map() })
		).rejects.toMatchObject({ translation: { key: 'drawing.error.empty' } });
	});
});

test('a drawing no longer fits once its frame or one of its facings is gone', async () => {
	const { manifest } = await hero();
	const changed = (edit: (rig: Manifest['rig']) => void) => {
		const next = structuredClone(manifest);
		edit(next.rig);
		return next;
	};
	expect(drawingFits(manifest, manifest)).toBe(true);
	const more = changed((rig) => (rig.directions = [...rig.directions, { id: 'north' }]));
	expect(drawingFits(manifest, more)).toBe(true);
	expect(drawingFits(more, manifest)).toBe(false);
	expect(
		drawingFits(
			manifest,
			changed((rig) => (rig.cell = { w: 64, h: 64 }))
		)
	).toBe(false);
});

describe('hand-drawn moves and States', () => {
	test('an incomplete Standing track cannot disable outline placement for back gear in a move', async () => {
		const project = await hero();
		const rig = project.manifest.rig;
		rig.anchors = { head: { default: { south: [[16, 9]] } } };
		rig.rest!.south!.keypoints = [];
		const drawn = await withDrawnClip(record(project), project.images, {
			id: 'hop',
			name: 'Hop',
			kind: 'move',
			frames: new Map([['south', [bodyArt(), rect(14, 5, 21, 27)]]])
		});
		const placed = placePairs(
			drawn.project,
			'back',
			'south',
			['default', 0],
			[
				['hop', 0],
				['hop', 1]
			],
			true
		);
		expect(placed?.approximate).toBe(true);
	});

	test('a hat follows a translated Standing move and State after import, without changing the originals', async () => {
		const project = await hero();
		const { manifest, images } = project;
		manifest.slots.push(SLOTS.find((s) => s.id === 'head')!);
		manifest.rig.anchors = { head: { default: { east: [[16, 9]] } } };
		manifest.rig.rest!.east!.keypoints = [];
		const hat = rect(12, 4, 19, 7);
		const drawn = await handItem(manifest, {
			id: 'hat',
			name: 'Hat',
			slot: 'head',
			art: new Map([
				['south', hat],
				['east', hat]
			])
		});
		manifest.items.push(drawn.item);
		for (const [hash, im] of drawn.images) images.set(hash, im);
		const before = structuredClone(manifest);
		const target = { record: { manifest }, images };
		for (const kind of ['move', 'state'] as const) {
			const dir = kind === 'move' ? 'south' : 'east';
			const shifted = rect(14, 5, 21, 27);
			const imported = await withDrawnClip(record(project), images, {
				id: 'up',
				name: 'Up',
				kind,
				frames: new Map([[dir, kind === 'move' ? [bodyArt(), shifted] : [shifted]]])
			});
			const plan = await planMoveImport(target, imported, {
				label: (id) => id,
				idOf: (name) => name.toLowerCase()
			});
			const next = await applyMoveImport(target, plan, ['up']);
			const view = followView({
				manifest: next.record.manifest,
				images: new Map([...images, ...next.images])
			});
			const layer = view.manifest.items.find((it) => it.id === 'hat')!.layers[0];
			if (kind === 'move') expect(cellImg(view, layer, 'up', dir, 0)).toEqual(hat);
			else expect(view.manifest.rig.anchors?.head?.up?.west).toEqual([[13, 6]]);
			expect(cellImg(view, layer, 'up', dir, kind === 'move' ? 1 : 0)).toEqual(rect(14, 1, 21, 4));
			expect(manifest).toEqual(before);
		}
	});

	test('facings left as Standing or blank are left out', () => {
		const stand = bodyArt();
		const kept = changedFacings(
			new Map([
				['south', [stand, rect(12, 9, 19, 31)]],
				['east', [stand, stand]],
				['north', [makeImg(SIZE, SIZE), makeImg(SIZE, SIZE)]]
			]),
			() => stand
		);
		expect([...kept.keys()]).toEqual(['south']);
	});

	test('a drawn move joins its character through the free same-body import', async () => {
		const project = await hero();
		const frames = [rect(12, 9, 19, 31), rect(12, 8, 19, 30, [190, 140, 110])];
		const imported = await withDrawnClip(record(project), project.images, {
			id: 'hop',
			name: 'Hop',
			kind: 'move',
			frames: new Map([['south', frames]])
		});
		const target = { record: { manifest: project.manifest }, images: project.images };
		const plan = await planMoveImport(target, imported, {
			label: (id) => id,
			idOf: (name) => name.toLowerCase()
		});
		expect(plan.fit).toMatchObject({ same: true });
		expect(plan.rows).toMatchObject([{ id: 'hop', action: 'add' }]);
		const { record: next } = await applyMoveImport(target, plan, ['hop']);
		const hop = next.manifest.rig.animations.find(({ id }) => id === 'hop');
		expect(hop).toMatchObject({ name: 'Hop', kind: 'move', cells: 2, loop: true });
		// A matching first frame cannot qualify a facing whose next frame was repainted.
		expect(hop?.sources?.south).toBeUndefined();
		const cells = next.manifest.items[0].layers[0].cells!.hop!;
		expect(Object.keys(cells)).toEqual(['south']);
		expect(cells.south).toEqual(await Promise.all(frames.map(cellHash)));
	});

	test('a drawn move named like a saved one keeps its own frames and timing', async () => {
		const project = await hero();
		const target = { record: { manifest: project.manifest }, images: project.images };
		const options = { label: (id: string) => id, idOf: (name: string) => name.toLowerCase() };
		const draw = async (frames: Img[]) => {
			const drawn = await withDrawnClip(
				{ ...record(project), manifest: target.record.manifest },
				target.images,
				{ id: 'walk', name: 'walk', kind: 'move', frames: new Map([['south', frames]]) }
			);
			const plan = await planMoveImport(target, drawn, options);
			return applyMoveImport(target, plan, [drawn.clipId]);
		};
		const first = await draw([rect(12, 9, 19, 31), rect(12, 8, 19, 29), rect(11, 8, 19, 30)]);
		target.record = { manifest: first.record.manifest };
		target.images = new Map([...target.images, ...first.images]);
		const second = [rect(12, 8, 20, 30)];
		const { record: next, added } = await draw(second);
		expect(added).toHaveLength(1);
		const { animations } = next.manifest.rig;
		expect(animations.find(({ id }) => id === 'walk')).toMatchObject({ cells: 3 });
		expect(animations.find(({ id }) => id === added[0].id)).toMatchObject({ cells: 1 });
		expect(next.manifest.items[0].layers[0].cells![added[0].id]!.south).toEqual([
			await cellHash(second[0])
		]);
	});
});

describe('hand-drawn and imaged characters', () => {
	test('facings are read from file names, longest first', () => {
		expect(facingFromName('hero_south-east.png')).toBe('south-east');
		expect(facingFromName('North West.png')).toBe('north-west');
		expect(facingFromName('east.png')).toBe('east');
		expect(facingFromName('Southeast.webp')).toBe('south-east');
		expect(facingFromName('hero.png')).toBeUndefined();
		expect(facingsOfFiles(['hero.png'])).toEqual(['south']);
		expect(facingsOfFiles(['hero.png'], 'east')).toEqual(['east']);
		expect(facingsOfFiles(['a-south.png', 'a-east.png'])).toEqual(['south', 'east']);
		expect(() => facingsOfFiles(['a.png', 'b-east.png'])).toThrow(/Name each image/);
		expect(() => facingsOfFiles(['south.png', 'hero south.png'])).toThrow(/one image for each/);
	});

	test('a drawn character is read back by the character import', async () => {
		const views = new Map<'south' | 'east', Img>([
			['south', rect(24, 16, 39, 59, [200, 150, 120], 64)],
			['east', rect(26, 16, 37, 59, [200, 150, 120], 64)]
		]);
		const read = await readCharacterZip(await standingArchive('Knight', views, 'side'));
		expect(read.project.manifest.name).toBe('Knight');
		expect(read.project.manifest.rig.directions.map(({ id }) => id).sort()).toEqual([
			'east',
			'south'
		]);
	});
});

describe('placing an imported picture', () => {
	test('centers or stands it in the frame, keeps a same-size picture where it is', () => {
		const small = rect(0, 0, 3, 5, [9, 9, 9], 8);
		const centered = placeImage(small, SIZE, SIZE, 'center');
		const floor = placeImage(small, SIZE, SIZE, 'floor');
		const box = (im: Img) => {
			let top = Infinity,
				left = Infinity;
			for (let i = 3; i < im.data.length; i += 4)
				if (im.data[i]) {
					const p = (i - 3) / 4;
					top = Math.min(top, Math.floor(p / im.w));
					left = Math.min(left, p % im.w);
				}
			return { top, left };
		};
		expect(box(centered)).toEqual({ left: 14, top: 13 });
		expect(box(floor)).toEqual({ left: 14, top: SIZE - 4 - 6 });
		const same = bodyArt();
		expect(placeImage(same, SIZE, SIZE, 'floor').data).toEqual(same.data);
	});

	test('a picture too large or blank is refused', () => {
		expect(() => placeImage(rect(0, 0, 40, 40, [1, 2, 3], 48), SIZE, SIZE, 'center')).toThrow(
			expect.objectContaining({
				translation: expect.objectContaining({ key: 'drawing.error.tooLarge' })
			})
		);
		expect(() => placeImage(makeImg(8, 8), SIZE, SIZE, 'center')).toThrow(
			expect.objectContaining({
				translation: expect.objectContaining({ key: 'reference.noArtwork' })
			})
		);
	});
});
