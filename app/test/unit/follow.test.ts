import { expect, test } from 'vitest';
import {
	BACK_SHARE,
	followAngle,
	followDefault,
	followInfo,
	followJoint,
	followMode,
	followPixels,
	followView,
	jointPair,
	materializeFollow
} from '../../src/lib/compose/follow.ts';
import { cellImg, composeCell, layerCell, missingCells } from '../../src/lib/runtime/paperdoll.js';
import { coverageGaps } from '../../src/studio/automation/coverageGaps.ts';
import { coverageOf } from '../../src/studio/automation/evidence.ts';
import { shownMissingNote } from '../../src/studio/model.ts';
import { decodePng, makeImg, type Img } from '../../src/lib/image/png.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { cellHash, DEFAULT_MOVE, type Keypoint, type Rig } from '../../src/lib/rig/rig.ts';
import { exportFiles } from '../../src/lib/export/export.ts';
import { recolor } from '../../src/lib/dress/dress.ts';
import { SLOTS } from '../../src/lib/items/slots.ts';
import {
	CURRENT_FORMAT,
	type DirectionName,
	type Item,
	type Layer,
	type Manifest,
	type Project,
	type Sha256,
	type Slot
} from '../../src/lib/store/manifest.ts';

type Px = [number, number];
const POSE: Record<string, Px> = {
	NOSE: [32, 14],
	NECK: [32, 20],
	'RIGHT SHOULDER': [28, 22],
	'RIGHT ELBOW': [27, 30],
	'RIGHT ARM': [27, 36],
	'LEFT SHOULDER': [36, 22],
	'LEFT ELBOW': [37, 30],
	'LEFT ARM': [37, 36],
	'RIGHT HIP': [30, 40],
	'RIGHT KNEE': [30, 48],
	'RIGHT LEG': [30, 56],
	'LEFT HIP': [34, 40],
	'LEFT KNEE': [34, 48],
	'LEFT LEG': [34, 56],
	'RIGHT EYE': [30, 13],
	'LEFT EYE': [34, 13],
	'RIGHT EAR': [28, 14],
	'LEFT EAR': [36, 14]
};
/** POSE moved by (dx, dy) with some joints elsewhere, as normalized keypoints. */
const pose = (dx = 0, dy = 0, at: Record<string, Px> = {}): Keypoint[] =>
	LABELS.map((label) => {
		const [x, y] = at[label] ?? POSE[label];
		return { label, x: (x + dx + 0.5) / 64, y: (y + dy + 0.5) / 64 };
	});
const fill = (im: Img, x0: number, y0: number, w: number, h: number, rgba: number[]) => {
	for (let y = y0; y < y0 + h; y++)
		for (let x = x0; x < x0 + w; x++) im.data.set(rgba, (y * im.w + x) * 4);
};
const opaque = (im: Img) => {
	const out: string[] = [];
	for (let i = 0; i < im.w * im.h; i++)
		if (im.data[i * 4 + 3]) out.push(`${i % im.w},${Math.floor(i / im.w)}`);
	return out.sort();
};
const h = (c: string) => `sha256:${c.repeat(64)}` as Sha256;

/** A 64 px character: south drawn, east drawn and west mirroring east; a standing Default and a two-frame walk whose second
 *  frame moves the body 3 px right and 2 px down and raises the right forearm to horizontal. A held sword (1 x 12 blade
 *  above a 3 px guard) and a hat on the head have Standing art only. */
function character(o: { follow?: Item['follow']; slot?: string; walk1?: Record<string, Px> } = {}) {
	const images = new Map<string, Img>();
	const body = makeImg(64, 64);
	fill(body, 26, 12, 12, 48, [180, 120, 90, 255]);
	images.set(h('b'), body);
	const sword = makeImg(64, 64);
	fill(sword, 27, 24, 1, 12, [200, 200, 210, 255]);
	fill(sword, 26, 36, 3, 1, [90, 60, 30, 255]);
	images.set(h('s'), sword);
	const walk = [pose(), pose(3, 2, o.walk1 ?? { 'RIGHT ELBOW': [21, 34], 'RIGHT ARM': [27, 34] })];
	const rest = pose();
	const rig: Rig = {
		cell: { w: 64, h: 64 },
		pivot: { x: 32, y: 60 },
		directions: [{ id: 'south' }, { id: 'east' }, { id: 'west', mirrorOf: 'east' }],
		animations: [
			{ id: DEFAULT_MOVE, cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] },
			{
				id: 'walk',
				cells: 2,
				loop: true,
				frames: [
					{ cell: 0, ms: 100 },
					{ cell: 1, ms: 100 }
				],
				sources: {
					south: { route: 'skeleton-v3', reference: h('b'), keypoints: walk, provenance: [] },
					east: { route: 'skeleton-v3', reference: h('b'), keypoints: walk, provenance: [] }
				}
			}
		],
		baseItem: 'base',
		baseHash: h('0'),
		rest: {
			south: { image: h('b'), keypoints: rest },
			east: { image: h('b'), keypoints: rest }
		}
	} as Rig;
	const slot = o.slot ?? 'main_hand';
	const items: Item[] = [
		{
			id: 'base',
			name: 'Body',
			slot: 'body',
			status: 'accepted',
			mirror: 'flip',
			materials: [],
			prompt: '',
			baseHash: h('0'),
			provenance: [],
			layers: [
				{
					id: 'main',
					role: 'fg',
					z: 10,
					cells: {
						[DEFAULT_MOVE]: { south: [h('b')], east: [h('b')] },
						walk: { south: [h('b'), h('b')], east: [h('b'), h('b')] }
					}
				}
			]
		},
		{
			id: 'sword',
			name: 'Sword',
			slot,
			status: 'accepted',
			mirror: 'flip',
			materials: [],
			prompt: '',
			baseHash: h('0'),
			provenance: [],
			coverage: [`${DEFAULT_MOVE}/south/0`, `${DEFAULT_MOVE}/east/0`],
			...(o.follow ? { follow: o.follow } : {}),
			layers: [
				{
					id: 'main',
					role: 'fg',
					z: 150,
					cells: { [DEFAULT_MOVE]: { south: [h('s')], east: [h('s')] } }
				}
			]
		}
	];
	const project: Project = {
		manifest: {
			format: 1,
			rig,
			slots: SLOTS.map((s) => ({ ...s })),
			items,
			materials: [],
			presets: []
		} as unknown as Project['manifest'],
		images
	};
	return project;
}
const cellOf = (p: Project, clip: string, dir: 'south' | 'east' | 'west', i: number) => {
	const sword = p.manifest.items.find((it) => it.id === 'sword')!;
	return layerCell(p, sword.layers[0], clip, dir, i);
};

test('defaults: held turns, head, hair and back move, worn hides, a custom slot follows what it copies', () => {
	const slot = (id: string) => SLOTS.find((s) => s.id === id)!;
	const byDefault = (of: Slot) => followDefault(of, {});
	expect(byDefault(slot('main_hand'))).toBe('turn');
	expect(byDefault(slot('off_hand'))).toBe('turn');
	expect(byDefault(slot('head'))).toBe('move');
	expect(byDefault(slot('back'))).toBe('move');
	expect(byDefault(slot('hair'))).toBe('move');
	expect(byDefault(slot('torso_outer'))).toBe('off');
	expect(byDefault({ ...slot('head'), id: 'crown', profile: 'head' })).toBe('move');
	expect(
		byDefault({ id: 'pouch', z: 55, class: 'worn', anchor: 'neck', profile: 'accessory' })
	).toBe('off');
	expect(byDefault({ ...slot('main_hand'), id: 'lantern', profile: 'off_hand' })).toBe('turn');
	expect(byDefault(slot('body'))).toBe('off');
	// A four-legged body: whatever it wears follows; nothing is held.
	expect(followDefault(slot('torso_outer'), { template: 'horse' })).toBe('move');
	expect(followDefault(slot('body'), { template: 'horse' })).toBe('off');
});

test('the body never follows and an explicit choice beats the slot default', () => {
	const p = character({ follow: 'off' });
	const m = p.manifest;
	expect(followMode(m, m.items[0])).toBe('off');
	expect(followMode(m, m.items[1])).toBe('off');
	expect(followView(p)).toBe(p);
});

test('move: the Standing art is copied exactly, shifted by the joint, in every drawn and mirrored facing', () => {
	const p = character({ follow: 'move', walk1: {} });
	const view = followView(p);
	expect(view).not.toBe(p);
	const standing = p.images.get(h('s'))!;
	const first = cellOf(view, 'walk', 'south', 0);
	expect(first.valid).toBe(true);
	expect(opaque(first.image!)).toEqual(opaque(standing));
	const second = cellOf(view, 'walk', 'south', 1);
	const shifted = opaque(standing).map((s) => {
		const [x, y] = s.split(',').map(Number);
		return `${x + 3},${y + 2}`;
	});
	expect(opaque(second.image!)).toEqual(shifted.sort());
	// West mirrors east: the filled east row is read, so the whole clip is drawn there too.
	const sword = view.manifest.items[1];
	const read = (l: Layer, c: string, d: DirectionName, i: number) => layerCell(view, l, c, d, i);
	for (const dir of ['south', 'east', 'west'] as const)
		expect(missingCells(view.manifest, sword, 'walk', dir, [0, 1], read)).toEqual([]);
	expect(sword.coverage).toContain('walk/east/1');
	expect(followInfo(view).get('sword')!.cells).toEqual([
		'walk/south/0',
		'walk/south/1',
		'walk/east/0',
		'walk/east/1'
	]);
	// The source project is unchanged and the view is memoized.
	expect(p.manifest.items[1].layers[0].cells!.walk).toBeUndefined();
	expect(followView(p)).toBe(view);
	expect(followView(view)).toBe(view);
});

test('turn: the item turns with the forearm about the wrist; a straight-down to horizontal forearm turns 90 degrees', () => {
	const p = character({ follow: 'turn' });
	const view = followView(p);
	const turned = cellOf(view, 'walk', 'south', 1).image!;
	// Standing forearm points down (elbow 27,30 to wrist 27,36); frame 1 points right (21,34 to 27,34): -90 degrees.
	// The blade (27, 24..35) above the wrist at (27, 36) turns counterclockwise to the left of the new wrist (30, 36).
	const blade = opaque(turned).filter((s) => s.endsWith(',36') && +s.split(',')[0] < 30);
	expect(blade.length).toBeGreaterThanOrEqual(12);
	expect(followInfo(view).get('sword')!.checks).toEqual({});
});

test('a skeleton with swapped hand labels follows the hand that holds the item', () => {
	// The holding hand rises 6 px in walk frame 1 while the body moves (3, 2), and its labels name it the left hand.
	const p = character({ follow: 'move', walk1: { 'RIGHT ARM': [27, 30] } });
	const swap = (k: Keypoint[]) =>
		k.map((point) => ({
			...point,
			label: point.label.startsWith('RIGHT ')
				? point.label.replace('RIGHT ', 'LEFT ')
				: point.label.replace('LEFT ', 'RIGHT ')
		}));
	const { rig } = p.manifest;
	for (const source of Object.values(rig.animations[1].sources!))
		source!.keypoints = source!.keypoints!.map(swap);
	for (const rest of Object.values(rig.rest!)) rest!.keypoints = swap(rest!.keypoints);
	const standing = opaque(p.images.get(h('s'))!);
	const moved = opaque(cellOf(followView(p), 'walk', 'south', 1).image!);
	expect(moved).toEqual(
		standing
			.map((at) => {
				const [x, y] = at.split(',').map(Number);
				return `${x + 3},${y - 4}`;
			})
			.sort()
	);
});

test('turn: angles inside the dead band stay put, larger ones snap to 22.5 degree steps, a foreshortened bone keeps Standing', () => {
	expect(followAngle({ x: 0, y: 6 }, { x: 1, y: 6 })).toEqual({ angle: 0 });
	expect(followAngle({ x: 0, y: 6 }, { x: 6, y: 0 }).angle).toBe(-90);
	expect(followAngle({ x: 0, y: 6 }, { x: -6, y: 0 }).angle).toBe(90);
	expect(followAngle({ x: 0, y: 6 }, { x: 0, y: -6 }).angle).toBe(180);
	expect(followAngle({ x: 0, y: 6 }, { x: 3, y: 5 }).angle).toBe(-22.5);
	expect(followAngle({ x: 0, y: 6 }, { x: 0, y: 2 })).toEqual({ angle: 0, check: 'angle' });
	expect(followAngle(undefined, { x: 0, y: 6 })).toEqual({ angle: 0, check: 'angle' });
});

test('pixels: quarter turns are exact swaps, every output pixel is a source pixel, and clipping is counted', () => {
	const src = makeImg(8, 8);
	fill(src, 4, 1, 1, 3, [10, 20, 30, 255]);
	fill(src, 4, 4, 1, 1, [40, 50, 60, 255]);
	// y points down, so a positive angle turns clockwise: the stick above the pivot ends up to its right.
	const quarter = followPixels(src, [4, 4], 0, 0, 90);
	expect(opaque(quarter.image)).toEqual(['4,4', '5,4', '6,4', '7,4']);
	expect(followPixels(src, [4, 4], 0, 0, 180).image.data[(7 * 8 + 4) * 4 + 3]).toBe(255);
	const colors = new Set<string>();
	const odd = followPixels(src, [4, 4], 0, 0, 22.5).image;
	for (let i = 0; i < 64; i++)
		if (odd.data[i * 4 + 3]) colors.add(odd.data.slice(i * 4, i * 4 + 3).join());
	expect([...colors].every((c) => c === '10,20,30' || c === '40,50,60')).toBe(true);
	expect(followPixels(src, [4, 4], 0, 6, 0).clipped).toBeGreaterThan(0);
	expect(followPixels(src, [4, 4], 0, 0, 0).clipped).toBe(0);
});

test('drawn frames and authored transparency win; one frame without joints keeps the whole facing hidden', () => {
	const p = character({ follow: 'move' });
	const sword = p.manifest.items[1];
	sword.layers[0].cells!.walk = { south: [null] };
	sword.coverage!.push('walk/south/0');
	// No joints for the second walk frame facing east.
	const east = p.manifest.rig.animations[1].sources!.east!;
	delete east.keypoints;
	east.measured = [pose(), []];
	const view = followView(p);
	expect(cellOf(view, 'walk', 'south', 0)).toEqual({ valid: true, source: 'south' });
	expect(cellOf(view, 'walk', 'south', 1).valid).toBe(true);
	expect(cellOf(view, 'walk', 'east', 1).valid).toBe(false);
	const read = (l: Layer, c: string, d: DirectionName, i: number) => layerCell(view, l, c, d, i);
	// All or nothing: the east walk keeps hiding the item instead of showing it in one frame.
	expect(missingCells(view.manifest, view.manifest.items[1], 'walk', 'east', [0, 1], read)).toEqual(
		[0, 1]
	);
	expect(followInfo(view).get('sword')!.cells).toEqual(['walk/south/1']);
});

test('a layer with its own art in a frame keeps it; only the layer missing there follows', () => {
	const p = character({ follow: 'move' });
	const sword = p.manifest.items[1];
	const drawn = makeImg(64, 64);
	fill(drawn, 40, 20, 2, 2, [10, 200, 10, 255]);
	p.images.set(h('f'), drawn);
	// The front layer has its walk frames; the back layer only Standing art.
	sword.layers[0].cells!.walk = { south: [h('f'), h('f')] };
	sword.coverage!.push('walk/south/0', 'walk/south/1');
	sword.layers.push({
		id: 'bg',
		role: 'bg',
		z: 5,
		cells: { [DEFAULT_MOVE]: { south: [h('s')], east: [h('s')] } }
	});
	const view = followView(p);
	const followed = view.manifest.items[1];
	expect(followed.layers[0].cells!.walk!.south).toEqual([h('f'), h('f')]);
	const back = layerCell(view, followed.layers[1], 'walk', 'south', 0);
	expect(back.valid).toBe(true);
	expect(opaque(back.image!)).toEqual(opaque(p.images.get(h('s'))!));
	expect(followInfo(view).get('sword')!.cells).toContain('walk/south/0');
});

/** The sword as a held item split on its Standing body: `front` over the body, `back` beside it (both 64 px unless a
 *  layer frame is given, with its art drawn in that frame). Walk frame 1 moves the hand 3 px right over the same body. */
function split(
	front: Img | null,
	back: Img,
	o: { follow?: Item['follow']; frontLayer?: Partial<Layer>; backLayer?: Partial<Layer> } = {}
) {
	const p = character({ follow: o.follow, walk1: {} });
	if (front) p.images.set(h('f'), front);
	p.images.set(h('k'), back);
	const sword = p.manifest.items[1];
	const f = front ? h('f') : null;
	sword.layers[0] = {
		...sword.layers[0],
		...o.frontLayer,
		cells: { [DEFAULT_MOVE]: { south: [f], east: [f] } }
	};
	sword.layers.push({
		id: 'bg',
		role: 'bg',
		z: 1,
		...o.backLayer,
		cells: { [DEFAULT_MOVE]: { south: [h('k')], east: [h('k')] } }
	});
	return p;
}
const px = (im: Img, x: number, y: number) =>
	Array.from(im.data.slice((y * im.w + x) * 4, (y * im.w + x) * 4 + 4));
const BLADE = [200, 200, 210, 255],
	GUARD = [90, 60, 30, 255];

test('a followed held item stays whole where its back pixels swing over the body', () => {
	// Standing: the guard over the body is in front, the blade beside the body (x 20 to 25) is behind it.
	const front = makeImg(64, 64),
		back = makeImg(64, 64);
	fill(front, 26, 36, 3, 1, GUARD);
	fill(back, 20, 36, 6, 1, BLADE);
	const p = split(front, back, { follow: 'move' });
	// Frame 1: blade pixels 26 to 28 now lie over the body.
	const view = followView(p);
	const frame = composeCell(view, { main_hand: 'sword' }, 'walk', 'south', 1);
	for (const x of [23, 24, 25, 26, 27, 28]) expect(px(frame, x, 38)).toEqual(BLADE);
	// The blade is one piece with the guard, so none of it stays behind for gear between the layers to cut.
	const followed = view.manifest.items[1];
	const [ahead, behind] = followed.layers.map(
		(layer) => layerCell(view, layer, 'walk', 'south', 1).image!
	);
	expect(opaque(ahead)).toHaveLength(9);
	expect(opaque(behind)).toEqual([]);
});

test('held art saved with the earlier split draws each piece that crosses the body whole in front, in every facing', async () => {
	// Saved split: the guard over the body in front, the blade beside it behind; a separate tip (x 10, not touching the
	// guard) was drawn behind the body and stays behind.
	const front = makeImg(64, 64),
		back = makeImg(64, 64);
	fill(front, 26, 36, 3, 1, GUARD);
	fill(back, 20, 36, 6, 1, BLADE);
	fill(back, 10, 36, 2, 1, BLADE);
	const p = split(front, back, { follow: 'off' });
	const view = followView(p);
	const [fg, bg] = view.manifest.items[1].layers;
	for (const dir of ['south', 'east', 'west'] as const) {
		expect(opaque(layerCell(view, fg, DEFAULT_MOVE, dir, 0).image!)).toHaveLength(9);
		expect(opaque(layerCell(view, bg, DEFAULT_MOVE, dir, 0).image!)).toHaveLength(2);
	}
	expect(opaque(layerCell(view, bg, DEFAULT_MOVE, 'south', 0).image!)).toEqual(['10,36', '11,36']);
	// The stored project is untouched, and exports bake the same pixels with content hashes.
	expect(p.manifest.items[1].layers[1].cells![DEFAULT_MOVE]!.south![0]).toBe(h('k'));
	const exported = await materializeFollow(p);
	expect(exported.manifest.items[1].layers[0].cells![DEFAULT_MOVE]!.south![0]).toMatch(/^sha256:/);
	expect(composeCell(exported, { main_hand: 'sword' }, DEFAULT_MOVE, 'south', 0).data).toEqual(
		composeCell(view, { main_hand: 'sword' }, DEFAULT_MOVE, 'south', 0).data
	);
});

test('a held frame that still holds a Fix frames edit keeps the split the user drew', () => {
	const front = makeImg(64, 64),
		back = makeImg(64, 64);
	fill(front, 26, 36, 3, 1, GUARD);
	fill(back, 20, 36, 6, 1, BLADE);
	const p = split(front, back, { follow: 'off' });
	p.manifest.items[1].frameEdits = [
		{
			version: 'frames-v1',
			id: 'edit',
			anim: DEFAULT_MOVE,
			frames: [
				{
					dir: 'south',
					cell: 0,
					layers: [
						{ id: 'main', before: null, after: h('f') },
						{ id: 'bg', before: null, after: h('k') }
					],
					cut: { before: null, after: null }
				}
			]
		}
	];
	const view = followView(p);
	const [fg, bg] = view.manifest.items[1].layers;
	expect(opaque(layerCell(view, bg, DEFAULT_MOVE, 'south', 0).image!)).toHaveLength(6);
	expect(opaque(layerCell(view, fg, DEFAULT_MOVE, 'east', 0).image!)).toHaveLength(9);
});

test('an edit that leaves the back half unchanged does not keep the old split', () => {
	const front = makeImg(64, 64),
		back = makeImg(64, 64);
	fill(front, 26, 36, 3, 1, GUARD);
	fill(back, 20, 36, 6, 1, BLADE);
	const p = split(front, back, { follow: 'off' });
	// Fix frames records every layer with a row; this one only touched the front.
	p.manifest.items[1].frameEdits = [
		{
			version: 'frames-v1',
			id: 'edit',
			anim: DEFAULT_MOVE,
			frames: [
				{
					dir: 'south',
					cell: 0,
					layers: [
						{ id: 'main', before: h('e'), after: h('f') },
						{ id: 'bg', before: h('k'), after: h('k') }
					],
					cut: { before: null, after: null }
				}
			]
		}
	];
	const view = followView(p);
	expect(
		opaque(layerCell(view, view.manifest.items[1].layers[0], DEFAULT_MOVE, 'south', 0).image!)
	).toHaveLength(9);
});

test('a mirrored facing with its own row in only one half keeps its pixels', () => {
	const front = makeImg(64, 64),
		back = makeImg(64, 64);
	fill(front, 26, 36, 3, 1, GUARD);
	fill(back, 20, 36, 6, 1, BLADE);
	const p = split(front, back, { follow: 'off' });
	// West mirrors east; its front has an own row (the guard alone) while its back reads east's.
	const own = makeImg(64, 64);
	fill(own, 35, 36, 3, 1, GUARD);
	p.images.set(h('w'), own);
	p.manifest.items[1].layers[0].cells![DEFAULT_MOVE]!.west = [h('w')];
	const view = followView(p);
	const [fg, bg] = view.manifest.items[1].layers;
	expect(opaque(layerCell(view, bg, DEFAULT_MOVE, 'west', 0).image!)).toHaveLength(6);
	expect(opaque(layerCell(view, fg, DEFAULT_MOVE, 'west', 0).image!)).toHaveLength(3);
});

test('held art already split with whole pieces is its own view, so nothing is copied', () => {
	// The guard sits over the body in front; a separate blade end (x 20 to 22) was drawn behind the body.
	const front = makeImg(64, 64),
		back = makeImg(64, 64);
	fill(front, 26, 36, 3, 1, GUARD);
	fill(back, 20, 36, 3, 1, BLADE);
	const p = split(front, back, { follow: 'off' });
	expect(followView(p)).toBe(p);
});

test('a held cell whose artwork is missing stays missing', () => {
	const front = makeImg(64, 64),
		back = makeImg(64, 64);
	fill(front, 26, 36, 3, 1, GUARD);
	fill(back, 20, 36, 6, 1, BLADE);
	const p = split(front, back, { follow: 'off' });
	p.images.delete(h('k'));
	const view = followView(p);
	const bg = view.manifest.items[1].layers[1];
	expect(layerCell(view, bg, DEFAULT_MOVE, 'south', 0).valid).toBe(false);
});

test('front pixels of a followed held item stay in front even where they leave the body', () => {
	// The guard's right end (35 to 37) moves to 38 to 40, beside the body: still in front of gear drawn between the layers.
	const front = makeImg(64, 64),
		back = makeImg(64, 64);
	fill(front, 35, 36, 3, 1, GUARD);
	fill(back, 20, 36, 1, 1, BLADE);
	const view = followView(split(front, back, { follow: 'move' }));
	const fg = layerCell(view, view.manifest.items[1].layers[0], 'walk', 'south', 1).image!;
	expect(opaque(fg)).toEqual(['38,38', '39,38', '40,38']);
});

test('a held item drawn wholly beside the body in Standing comes in front where it swings over the body', async () => {
	// No front art at all (stored as authored transparency); the back layer is padded to 80 px around a moved pivot, and
	// the item uses its slot's default (turn, within the dead band here).
	const back = makeImg(80, 80);
	fill(back, 20 + 8, 36 + 10, 6, 1, BLADE);
	const p = split(null, back, {
		backLayer: { cell: { w: 80, h: 80 }, pivot: { x: 40, y: 70 } }
	});
	const view = followView(p);
	const frame = composeCell(view, { main_hand: 'sword' }, 'walk', 'south', 1);
	for (const x of [23, 24, 25, 26, 27, 28]) expect(px(frame, x, 38)).toEqual(BLADE);
	expect(followInfo(view).get('sword')!.checks).toEqual({});
	// Exports bake the same pixels; a front with nothing over the body is stored as authored transparency.
	const exported = await materializeFollow(p);
	const row = exported.manifest.items[1].layers[0].cells!.walk!.south!;
	expect(row[0]).toBeNull();
	expect(row[1]).toMatch(/^sha256:/);
	expect(composeCell(exported, { main_hand: 'sword' }, 'walk', 'south', 1).data).toEqual(
		frame.data
	);
});

test('promotion follows each frame body, even where the hand does not move', () => {
	// Both walk frames keep the Standing pose, but frame 1's body also covers x 20 to 25 (a raised knee).
	const back = makeImg(64, 64);
	fill(back, 20, 36, 6, 1, BLADE);
	const p = split(null, back, { follow: 'move' });
	const knee = makeImg(64, 64);
	fill(knee, 20, 12, 18, 48, [180, 120, 90, 255]);
	p.images.set(h('n'), knee);
	const walk = p.manifest.rig.animations.find((a) => a.id === 'walk')!;
	walk.sources!.south!.keypoints = [pose(), pose()];
	p.manifest.items[0].layers[0].cells!.walk!.south = [h('b'), h('n')];
	const view = followView(p);
	const [fg, bg] = view.manifest.items[1].layers;
	expect(opaque(layerCell(view, fg, 'walk', 'south', 0).image!)).toEqual([]);
	expect(opaque(layerCell(view, bg, 'walk', 'south', 0).image!)).toHaveLength(6);
	expect(opaque(layerCell(view, fg, 'walk', 'south', 1).image!)).toHaveLength(6);
	expect(opaque(layerCell(view, bg, 'walk', 'south', 1).image!)).toEqual([]);
});

test('a back pixel under a front pixel stays behind, so every pixel stays an exact source copy', () => {
	// Imported layers may overlap: a translucent front pixel over a back pixel, both over the body.
	const front = makeImg(64, 64),
		back = makeImg(64, 64);
	fill(front, 27, 36, 1, 1, [255, 0, 0, 128]);
	fill(back, 27, 36, 1, 1, [0, 0, 255, 255]);
	const view = followView(split(front, back, { follow: 'move' }));
	const [fg, bg] = view.manifest.items[1].layers;
	expect(px(layerCell(view, fg, 'walk', 'south', 1).image!, 30, 38)).toEqual([255, 0, 0, 128]);
	expect(px(layerCell(view, bg, 'walk', 'south', 1).image!, 30, 38)).toEqual([0, 0, 255, 255]);
});

test('nothing is promoted where the back layer already draws above the body', () => {
	const back = makeImg(64, 64);
	fill(back, 20, 36, 6, 1, BLADE);
	const p = split(null, back, { follow: 'move', backLayer: { z: 20 } });
	// The slot's own depth overrides would put the back layer under the body again.
	p.manifest.slots.find((s) => s.id === 'main_hand')!.zOverrides = [];
	const view = followView(p);
	const [fg, bg] = view.manifest.items[1].layers;
	expect(opaque(layerCell(view, fg, 'walk', 'south', 1).image ?? makeImg(64, 64))).toEqual([]);
	expect(opaque(layerCell(view, bg, 'walk', 'south', 1).image!)).toHaveLength(6);
});

test('only body layers drawn between the item layers pull back pixels forward', () => {
	// The body also has a back layer (z 0, under the item's back layer) reaching x 20 to 25: the blade already covers it.
	// The blade lands on x 20 to 22 in frame 1, over that back layer only.
	const back = makeImg(64, 64);
	fill(back, 17, 36, 3, 1, BLADE);
	const p = split(null, back, { follow: 'move' });
	const under = makeImg(64, 64);
	fill(under, 20, 12, 6, 48, [60, 40, 30, 255]);
	p.images.set(h('u'), under);
	const base = p.manifest.items[0];
	base.layers.push({
		...base.layers[0],
		id: 'bg',
		role: 'bg',
		z: 0,
		cells: JSON.parse(JSON.stringify(base.layers[0].cells).replaceAll(h('b'), h('u')))
	});
	const view = followView(p);
	const [fg, bg] = view.manifest.items[1].layers;
	expect(opaque(layerCell(view, fg, 'walk', 'south', 1).image ?? makeImg(64, 64))).toEqual([]);
	expect(opaque(layerCell(view, bg, 'walk', 'south', 1).image!)).toEqual([
		'20,38',
		'21,38',
		'22,38'
	]);
});

test('a moved held item whose back pixels come forward still counts as kept on the body', () => {
	// No front art; the blade lies over the body in Standing and stays over it in frame 1, now in the front layer.
	const back = makeImg(64, 64);
	fill(back, 26, 36, 6, 1, BLADE);
	const view = followView(split(null, back, { follow: 'move' }));
	expect(
		opaque(layerCell(view, view.manifest.items[1].layers[0], 'walk', 'south', 1).image!)
	).toHaveLength(6);
	expect(followInfo(view).get('sword')!.checks).toEqual({});
});

test('a promoted pixel the front canvas cannot hold stays behind and flags the frame', () => {
	// The front canvas covers body x 32 to 37 only, so blade pixels landing on 26 to 28 cannot move into it.
	const back = makeImg(64, 64);
	fill(back, 20, 36, 6, 1, BLADE);
	const view = followView(
		split(null, back, {
			follow: 'move',
			frontLayer: { cell: { w: 6, h: 64 }, pivot: { x: 0, y: 60 } }
		})
	);
	const behind = layerCell(view, view.manifest.items[1].layers[1], 'walk', 'south', 1).image!;
	expect(opaque(behind)).toEqual(['23,38', '24,38', '25,38', '26,38', '27,38', '28,38']);
	expect(followInfo(view).get('sword')!.checks['walk/south/1']).toContain('clipped');
});

test.each([
	['one pixel lower', { w: 64, h: 64 }, { x: 32, y: 61 }],
	['padded', { w: 80, h: 80 }, { x: 40, y: 70 }]
])(
	'a back half on its own canvas (%s) comes forward whole, each pixel where it was drawn',
	(_, cell, pivot) => {
		// Every blade pixel has its own color. In frame 1 the blade reaches x 20 to 28: 26 to 28 lie over the body, the rest
		// just beyond it.
		const front = makeImg(64, 64),
			back = makeImg(cell.w, cell.h);
		const shade = (n: number) => [100 + n, 10 * n, 200, 255];
		fill(front, 26, 36, 3, 1, GUARD);
		for (let n = 0; n < 9; n++)
			fill(back, 17 + n + pivot.x - 32, 36 + pivot.y - 60, 1, 1, shade(n));
		const view = followView(split(front, back, { follow: 'move', backLayer: { cell, pivot } }));
		const [ahead, behind] = view.manifest.items[1].layers.map(
			(layer) => layerCell(view, layer, 'walk', 'south', 1).image!
		);
		expect(opaque(ahead)).toEqual(Array.from({ length: 12 }, (_, n) => `${20 + n},38`));
		for (let n = 0; n < 9; n++) expect(px(ahead, 20 + n, 38)).toEqual(shade(n));
		expect(opaque(behind)).toEqual([]);
		expect(followInfo(view).get('sword')!.checks).toEqual({});
	}
);

test('the rest of a promoted piece that the front canvas cannot hold stays behind and flags the frame', () => {
	// The front canvas starts at body x 26: the blade's pixels over the body fit, those beside it (23 to 25) do not.
	const back = makeImg(64, 64);
	fill(back, 20, 36, 6, 1, BLADE);
	const view = followView(
		split(null, back, {
			follow: 'move',
			frontLayer: { cell: { w: 12, h: 64 }, pivot: { x: 6, y: 60 } }
		})
	);
	const [ahead, behind] = view.manifest.items[1].layers.map(
		(layer) => layerCell(view, layer, 'walk', 'south', 1).image!
	);
	expect(opaque(ahead)).toEqual(['0,38', '1,38', '2,38']);
	expect(opaque(behind)).toEqual(['23,38', '24,38', '25,38']);
	expect(followInfo(view).get('sword')!.checks['walk/south/1']).toContain('clipped');
});

/** The split sword with west's walk drawn in one half only (`own`: 0 front, 1 back); the other half reads east's. */
function halfMirrored(own: 0 | 1, withGuard: boolean) {
	const front = makeImg(64, 64),
		back = makeImg(64, 64);
	fill(front, 26, 36, 3, 1, GUARD);
	fill(back, 20, 36, 6, 1, BLADE);
	const p = split(withGuard ? front : null, back, { follow: 'move' });
	const drawn = makeImg(64, 64);
	fill(drawn, 40, 20, 2, 1, GUARD);
	p.images.set(h('w'), drawn);
	p.manifest.items[1].layers[own].cells!.walk = { west: [h('w'), h('w')] };
	p.manifest.items[1].coverage!.push('walk/west/0', 'walk/west/1');
	return p;
}
/** The frames of a walk facing that Play mode would leave the sword out of. */
const missingWalk = (p: Project, dir: DirectionName) =>
	missingCells(p.manifest, p.manifest.items[1], 'walk', dir, [0, 1], (layer, clip, facing, i) =>
		layerCell(p, layer, clip, facing, i)
	);
const row38 = (x: number, n: number) => Array.from({ length: n }, (_, i) => `${x + i},38`);

test.each([
	// Own front: the blade it reads from east stays whole. Own back: the front gains no copy of a blade drawn there.
	{ own: 0, withGuard: true, reads: row38(35, 6) },
	{ own: 0, withGuard: false, reads: row38(35, 6) },
	{ own: 1, withGuard: true, reads: row38(32, 3) },
	{ own: 1, withGuard: false, reads: [] }
] as const)(
	'a facing that draws only one half of a move reads the other as Standing splits it (layer $own, guard $withGuard)',
	({ own, withGuard, reads }) => {
		const view = followView(halfMirrored(own, withGuard));
		const { layers } = view.manifest.items[1];
		const read = cellImg(view, layers[1 - own], 'walk', 'west', 1);
		expect(opaque(read ?? makeImg(64, 64))).toEqual(reads);
		expect(missingWalk(view, 'west')).toEqual([]);
		// No facing mirrors south, so its blade still comes forward.
		const south = layerCell(view, layers[0], 'walk', 'south', 1).image!;
		expect(opaque(south)).toEqual(row38(23, withGuard ? 9 : 6));
	}
);

/** The split sword with walk south frame 0 kept in one half only (`own`: 0 front, 1 back), as drawn art or left empty. */
function halfDrawn(own: 0 | 1, art: Sha256 | null) {
	const front = makeImg(64, 64),
		back = makeImg(64, 64);
	fill(front, 26, 36, 3, 1, GUARD);
	fill(back, 20, 36, 6, 1, BLADE);
	const p = split(front, back, { follow: 'move' });
	const drawn = makeImg(64, 64);
	fill(drawn, 40, 20, 2, 1, GUARD);
	p.images.set(h('w'), drawn);
	p.manifest.items[1].layers[own].cells!.walk = { south: [art, null] };
	p.manifest.items[1].coverage!.push('walk/south/0');
	return p;
}
const pixelsOf = (view: Project, layer: 0 | 1, i: number) =>
	opaque(
		cellImg(view, view.manifest.items[1].layers[layer], 'walk', 'south', i) ?? makeImg(64, 64)
	);

test.each([
	{ own: 0, art: h('w'), kept: ['40,20', '41,20'], x: 20, count: 6 },
	{ own: 0, art: null, kept: [], x: 20, count: 6 },
	{ own: 1, art: h('w'), kept: ['40,20', '41,20'], x: 26, count: 3 },
	{ own: 1, art: null, kept: [], x: 26, count: 3 }
] as const)(
	'a frame that keeps one half follows the other as Standing stores it (layer $own, art $art)',
	({ own, art, kept, x, count }) => {
		const view = followView(halfDrawn(own, art));
		expect(pixelsOf(view, own, 0)).toEqual(kept);
		expect(pixelsOf(view, own === 0 ? 1 : 0, 0)).toEqual(
			Array.from({ length: count }, (_, n) => `${x + n},36`)
		);
		// The next frame has an empty cell outside the coverage, so both halves follow there as one piece.
		expect(pixelsOf(view, 0, 1)).toEqual(row38(23, 9));
		expect(pixelsOf(view, 1, 1)).toEqual([]);
		expect(missingWalk(view, 'south')).toEqual([]);
	}
);

test('an empty half of an item without a coverage record is kept, and the other follows as stored', () => {
	const p = halfDrawn(0, null);
	delete p.manifest.items[1].coverage;
	const view = followView(p);
	expect([0, 1].map((i) => pixelsOf(view, 0, i))).toEqual([[], []]);
	expect(pixelsOf(view, 1, 1)).toEqual(row38(23, 6));
});

test('a move with a half-drawn facing shares no image with another move at the same joint', () => {
	const p = halfMirrored(0, true);
	const { rig, items, slots } = p.manifest;
	const walk = rig.animations.find((a) => a.id === 'walk')!;
	rig.animations.push({ ...walk, id: 'run' });
	items[0].layers[0].cells!.run = items[0].layers[0].cells!.walk;
	// Run draws both halves over the body, so nothing is promoted there and only the Standing halves differ.
	slots.find((s) => s.id === 'main_hand')!.zOverrides = [{ layer: 'bg', anim: 'run', z: 20 }];
	const view = followView(p);
	const [fg, bg] = view.manifest.items[1].layers;
	const count = (layer: Layer, clip: string) =>
		opaque(layerCell(view, layer, clip, 'east', 1).image!).length;
	expect([count(fg, 'walk'), count(bg, 'walk')]).toEqual([3, 6]);
	expect([count(fg, 'run'), count(bg, 'run')]).toEqual([9, 0]);
});

test('frames whose body layers share an image on different canvases keep their own split', () => {
	// The body's second layer reuses the image 12 px to the right (x 38 to 49). Cell 0 draws the first layer between the
	// item's halves, cell 1 the second, and the hand stays put: only cell 1 has body under the blade (x 40 to 45).
	const back = makeImg(64, 64);
	fill(back, 40, 36, 6, 1, BLADE);
	const p = split(null, back, { follow: 'move' });
	const { rig, items, slots } = p.manifest;
	rig.animations.find((a) => a.id === 'walk')!.sources!.south!.keypoints = [pose(), pose()];
	const main = items[0].layers[0];
	items[0].layers.push({ ...main, id: 'bg', role: 'bg', z: 0, pivot: { x: 20, y: 60 } });
	slots.find((s) => s.id === 'body')!.zOverrides = [
		{ layer: 'fg', anim: 'walk', cell: 1, z: 0 },
		{ layer: 'bg', anim: 'walk', cell: 1, z: 10 }
	];
	const view = followView(p);
	const fg = view.manifest.items[1].layers[0];
	const ahead = [0, 1].map((i) => opaque(layerCell(view, fg, 'walk', 'south', i).image!).length);
	expect(ahead).toEqual([0, 6]);
});

test('a running draft keeps its pending facing loading, and unfitted or stale items never follow', () => {
	const p = character({ follow: 'move' });
	p.manifest.items[1].pending = ['walk/south/1'];
	const view = followView(p);
	expect(cellOf(view, 'walk', 'south', 0).valid).toBe(false);
	expect(cellOf(view, 'walk', 'east', 1).valid).toBe(true);
	const unfitted = character({ follow: 'move' });
	unfitted.manifest.items[1].unfitted = [];
	expect(followView(unfitted)).toBe(unfitted);
	const stale = character({ follow: 'move' });
	stale.manifest.items[1].baseHash = h('9');
	expect(followView(stale)).toBe(stale);
});

test('an item pushed off the body is flagged for a look', () => {
	const p = character({ follow: 'move', walk1: {} });
	// The body does not move in the second walk frame while the wrist moves 3 px right and 2 px down; push it further.
	p.manifest.rig.animations[1].sources!.south!.keypoints = [pose(), pose(20, 0)];
	const view = followView(p);
	expect(followInfo(view).get('sword')!.checks['walk/south/1']).toContain('body');
	expect(followInfo(view).get('sword')!.checks['walk/south/0']).toBeUndefined();
});

test('a followed cell never cuts the body', () => {
	const p = character({ follow: 'move' });
	p.manifest.items[1].baseCut = { walk: { south: [[100], [101]] } };
	const view = followView(p);
	expect(view.manifest.items[1].baseCut!.walk!.south).toEqual([null, null]);
	expect(p.manifest.items[1].baseCut!.walk!.south).toEqual([[100], [101]]);
});

test('a followed cell in a mirrored facing never adds a cut row there, which exports refuse', () => {
	const p = character({ follow: 'move' });
	const sword = p.manifest.items[1];
	// West mirrors east but has its own first walk frame and lacks the second, which follows.
	sword.layers[0].cells!.walk = { east: [h('s'), h('s')], west: [h('s')] };
	sword.coverage!.push('walk/east/0', 'walk/east/1', 'walk/west/0');
	sword.baseCut = { walk: { east: [[100], [101]] } };
	const view = followView(p);
	expect(followInfo(view).get('sword')!.cells).toContain('walk/west/1');
	expect(Object.keys(view.manifest.items[1].baseCut!.walk!)).toEqual(['east']);
});

test('patch-tracked anchors are preferred over keypoints when both cells have them', () => {
	const p = character({ follow: 'move' });
	p.manifest.rig.anchors = {
		hand_r: {
			[DEFAULT_MOVE]: { south: [[27, 36]] },
			walk: {
				south: [
					[27, 36],
					[37, 30]
				]
			}
		}
	};
	const view = followView(p);
	const moved = opaque(cellOf(view, 'walk', 'south', 1).image!);
	expect(moved).toContain(`${27 + 10},${24 - 6}`);
});

test('the composed frame draws the followed item over the body, and exports get ordinary hashes', async () => {
	const p = character({ follow: 'move' });
	const view = followView(p);
	const frame = composeCell(view, { main_hand: 'sword' }, 'walk', 'south', 1);
	expect(Array.from(frame.data.slice((24 * 64 + 27 + 3) * 4, (24 * 64 + 27 + 3) * 4 + 4))).toEqual([
		200, 200, 210, 255
	]);
	const exported = await materializeFollow(p);
	const row = exported.manifest.items[1].layers[0].cells!.walk!.south!;
	expect(row.every((hash) => typeof hash === 'string' && hash.startsWith('sha256:'))).toBe(true);
	expect(row.every((hash) => exported.images.has(hash!))).toBe(true);
	// A view that already follows bakes the same.
	const fromView = await materializeFollow(followView(p));
	expect(fromView.manifest.items[1].layers[0].cells!.walk!.south).toEqual(row);
	expect(followInfo(exported).get('sword')!.cells).toHaveLength(4);
	const again = composeCell(exported, { main_hand: 'sword' }, 'walk', 'south', 1);
	expect(again.data).toEqual(frame.data);
});

/** The character with content hashes, as a saved project has them. */
async function saved(p: Project): Promise<Project> {
	const rename = new Map<string, Sha256>();
	for (const [hash, image] of p.images) rename.set(hash, await cellHash(image));
	const text = JSON.stringify(p.manifest).replace(
		/sha256:[0-9a-z]{64}/g,
		(hash) => rename.get(hash) ?? hash
	);
	return {
		manifest: JSON.parse(text),
		images: new Map([...p.images].map(([hash, image]) => [rename.get(hash)!, image]))
	};
}

/** The clip facings an exported manifest leaves an item out of. */
const omitted = (manifest: Manifest, id: string) =>
	(manifest.export?.omissions ?? [])
		.filter((row) => row.items.includes(id))
		.map((row) => `${row.clip}/${row.direction}`);

test('exports bake the followed frames into ordinary cells, note them, and drop the setting', async () => {
	const p = await saved(character({ follow: 'turn' }));
	Object.assign(p.manifest, { format: CURRENT_FORMAT, name: 'Hero', app: 'test' });
	p.manifest.presets = [
		{ id: 'default', name: 'Default', items: { body: 'base', main_hand: 'sword' }, variants: {} }
	];
	const result = await exportFiles(p, { engines: ['phaser'], baked: false });
	expect(result.errors).toEqual([]);
	expect(result.warnings).toContain('Sword: Follows the body in walk (approximate frames).');
	const manifest = JSON.parse(
		new TextDecoder().decode(
			result.entries.find(({ name }) => name.endsWith('manifest.json'))!.data
		)
	);
	const sword = manifest.items.find((item: Item) => item.name === 'Sword');
	expect(sword.follow).toBeUndefined();
	expect(sword.layers[0].sheets.walk).toBeTruthy();
	expect(omitted(manifest, sword.id)).toEqual([]);
	// The source project keeps the setting and no derived cells.
	expect(p.manifest.items[1].layers[0].cells!.walk).toBeUndefined();
});

test('XP reports a followed passing pose that Standard does not bake', async () => {
	const fixture = character({ follow: 'turn' });
	const { rig, items } = fixture.manifest;
	rig.directions.push({ id: 'north' });
	const body = items[0].layers[0].cells!;
	body[DEFAULT_MOVE].north = body[DEFAULT_MOVE].south;
	const walk = rig.animations.find(({ id }) => id === 'walk')!;
	walk.exportId = 'stride';
	walk.cells = 4;
	walk.frames = Array.from({ length: 4 }, (_, cell) => ({ cell, ms: 100 }));
	// East and mirrored west stride at 0 and 2, so only XP bakes cell 1.
	walk.sources!.east!.keypoints = [
		pose(0, 0, { 'LEFT LEG': [45, 56] }),
		pose(),
		pose(0, 0, { 'LEFT LEG': [25, 56] }),
		pose()
	];
	for (const direction of ['south', 'east', 'north'] as const)
		body.walk[direction] = Array.from({ length: 4 }, () => h('b'));
	const sword = items[1];
	sword.exportId = 'blade';
	sword.layers[0].cells!.walk = {
		south: [h('s'), h('s'), h('s'), h('s')],
		east: [h('s'), null, h('s'), h('s')]
	};
	for (const { cell } of walk.frames) {
		sword.coverage!.push(`walk/south/${cell}`);
		if (cell !== 1) sword.coverage!.push(`walk/east/${cell}`);
	}
	const p = await saved(fixture);
	Object.assign(p.manifest, { format: CURRENT_FORMAT, name: 'Hero', app: 'test' });
	p.manifest.presets = [
		{ id: 'default', name: 'Default', items: { body: 'base', main_hand: 'sword' }, variants: {} }
	];
	expect(followInfo(followView(p)).get(sword.id)?.cells).toEqual(['walk/east/1']);
	const warning = 'Sword: Follows the body in stride (approximate frames).';
	for (const [engine, sheet, expected] of [
		['rpg-maker-xp', 'Hero.png', true],
		['rpg-maker', '$Hero.png', false]
	] as const) {
		const result = await exportFiles(p, { engines: [engine], baked: true });
		expect(result.errors).toEqual([]);
		expect(result.entries.some(({ name }) => name === sheet)).toBe(true);
		const readme = result.entries.find(({ name }) => name === 'README.txt')!;
		expect(new TextDecoder().decode(readme.data).includes(warning)).toBe(expected);
	}
});

test('an item whose followed half is empty still exports its drawn half and its follow note', async () => {
	// The front is drawn for every walk frame; the back is empty in Standing, so following adds no pixels at all.
	const p = character({ follow: 'move' });
	const sword = p.manifest.items[1];
	sword.layers[0].id = 'fg';
	sword.layers[0].cells!.walk = { south: [h('s'), h('s')], east: [h('s'), h('s')] };
	sword.coverage!.push('walk/south/0', 'walk/south/1', 'walk/east/0', 'walk/east/1');
	sword.layers.push({
		id: 'bg',
		role: 'bg',
		z: 1,
		cells: { [DEFAULT_MOVE]: { south: [null], east: [null] } }
	});
	Object.assign(p.manifest, { format: CURRENT_FORMAT, name: 'Hero', app: 'test' });
	p.manifest.presets = [
		{ id: 'default', name: 'Default', items: { body: 'base', main_hand: 'sword' }, variants: {} }
	];
	const stored = await saved(p);
	const result = await exportFiles(stored, { engines: ['phaser'], baked: false });
	expect(result.errors).toEqual([]);
	const file = (end: string) => result.entries.find(({ name }) => name.endsWith(end))!.data;
	const manifest = JSON.parse(new TextDecoder().decode(file('manifest.json')));
	const item = manifest.items.find((it: Item) => it.name === 'Sword');
	expect(omitted(manifest, item.id)).toEqual([]);
	// The delivered front sheet: south and east rows, both frames, hold the drawn sword.
	const front = item.layers.find((layer: Layer) => layer.role === 'fg');
	const sheet = await decodePng(file(front.sheets.walk));
	const art = opaque(p.images.get(h('s'))!).map((at) => at.split(',').map(Number));
	for (const [x, y] of art)
		for (const column of [0, 1])
			for (const row of [0, 1])
				expect(px(sheet, x + 64 * column, y + 64 * row)).toEqual(px(p.images.get(h('s'))!, x, y));
	expect(result.warnings).toContain('Sword: Follows the body in walk (approximate frames).');
});

test('nothing follows where the body itself has no frames, even with joints there', () => {
	const p = character({ follow: 'move' });
	delete p.manifest.items[0].layers[0].cells!.walk!.east;
	const cells = followInfo(followView(p)).get('sword')!.cells;
	expect(cells).toEqual(['walk/south/0', 'walk/south/1']);
});

test('follow notes name a renamed move by the ID the package ships', async () => {
	const p = await saved(character({ follow: 'turn' }));
	Object.assign(p.manifest, { format: CURRENT_FORMAT, name: 'Hero', app: 'test' });
	p.manifest.presets = [
		{ id: 'default', name: 'Default', items: { body: 'base', main_hand: 'sword' }, variants: {} }
	];
	p.manifest.rig.animations.find((a) => a.id === 'walk')!.exportId = 'stride';
	const result = await exportFiles(p, { engines: ['phaser'], baked: false });
	expect(result.errors).toEqual([]);
	expect(result.warnings).toContain('Sword: Follows the body in stride (approximate frames).');
});

test('the back slot, built in or copied, follows the back joint unless a category picks another', () => {
	const back = SLOTS.find((s) => s.id === 'back')!;
	expect(followJoint(back)).toBe('back');
	expect(followJoint({ ...back, id: 'quiver', profile: 'back' })).toBe('back');
	expect(followJoint({ ...back, id: 'quiver', profile: 'back', joint: 'neck' })).toBe('neck');
	expect(followJoint(SLOTS.find((s) => s.id === 'neck'))).toBe('neck');
});

test('the back joint sits between the neck and the hip midpoint, from keypoints', () => {
	// The neck leans 10 px right in walk frame 1 and the hips stay: the back point moves 0.65 of that.
	const p = character({ walk1: { NECK: [42, 20] } });
	const pair = jointPair(p.manifest, 'back', 'south', [DEFAULT_MOVE, 0], ['walk', 1])!;
	const neck = jointPair(p.manifest, 'neck', 'south', [DEFAULT_MOVE, 0], ['walk', 1])!;
	const hip = jointPair(p.manifest, 'hip', 'south', [DEFAULT_MOVE, 0], ['walk', 1])!;
	const along = (a: { x: number; y: number }, b: { x: number; y: number }) => ({
		x: a.x + BACK_SHARE * (b.x - a.x),
		y: a.y + BACK_SHARE * (b.y - a.y)
	});
	expect(pair.source.at).toEqual(along(neck.source.at, hip.source.at));
	expect(pair.target.at).toEqual(along(neck.target.at, hip.target.at));
	expect(pair.target.at.x - pair.source.at.x).toBeCloseTo(3 + 10 * (1 - BACK_SHARE));
});

test('the back joint uses tracked neck and hip anchors only when both cells have both, never a mix', () => {
	const p = character({ walk1: {} });
	const track = (a: [number, number], b: [number, number]) => ({
		[DEFAULT_MOVE]: { south: [a] },
		walk: { south: [a, b] }
	});
	p.manifest.rig.anchors = { neck: track([32, 20], [42, 20]), hip: track([32, 40], [32, 40]) };
	const tracked = jointPair(p.manifest, 'back', 'south', [DEFAULT_MOVE, 0], ['walk', 1])!;
	// Tracked: the neck moved 10, the hips 0 (keypoints say both moved 3).
	expect(tracked.target.at.x - tracked.source.at.x).toBeCloseTo(10 * (1 - BACK_SHARE));
	// Without the hip track in the target cell, both cells read keypoints.
	p.manifest.rig.anchors.hip!.walk!.south = [[32, 40]];
	const observed = jointPair(p.manifest, 'back', 'south', [DEFAULT_MOVE, 0], ['walk', 1])!;
	expect(observed.target.at.x - observed.source.at.x).toBeCloseTo(3);
	// A mirrored facing reflects its source's tracked anchors, as other joints do.
	p.manifest.rig.anchors = {
		neck: {
			[DEFAULT_MOVE]: { east: [[30, 20]] },
			walk: {
				east: [
					[30, 20],
					[36, 20]
				]
			}
		},
		hip: {
			[DEFAULT_MOVE]: { east: [[30, 40]] },
			walk: {
				east: [
					[30, 40],
					[30, 40]
				]
			}
		}
	};
	const west = jointPair(p.manifest, 'back', 'west', [DEFAULT_MOVE, 0], ['walk', 1])!;
	expect(west.target.at.x - west.source.at.x).toBeCloseTo(-6 * (1 - BACK_SHARE));
});

test('without any joints, a cape follows the body outline, approximately; a held item still hides', () => {
	// A rig like the bundled demo's copy: no rest view, no move keypoints, no anchors. Walk frame 1 draws the body 3 px
	// right and 2 px down.
	const strip = (p: Project) => {
		delete p.manifest.rig.rest;
		delete p.manifest.rig.animations[1].sources;
		const shiftedBody = makeImg(64, 64);
		fill(shiftedBody, 29, 14, 12, 48, [180, 120, 90, 255]);
		p.images.set(h('c'), shiftedBody);
		p.manifest.items[0].layers[0].cells!.walk = {
			south: [h('b'), h('c')],
			east: [h('b'), h('c')]
		};
		return p;
	};
	const p = strip(character({ slot: 'back' }));
	const view = followView(p);
	expect(opaque(cellOf(view, 'walk', 'south', 1).image!)).toEqual(
		opaque(p.images.get(h('s'))!)
			.map((at) => at.split(',').map(Number))
			.map(([x, y]) => `${x + 3},${y + 2}`)
			.sort()
	);
	expect(opaque(cellOf(view, 'walk', 'south', 0).image!)).toEqual(opaque(p.images.get(h('s'))!));
	expect(followInfo(view).get('sword')!.cells).toEqual([
		'walk/south/0',
		'walk/south/1',
		'walk/east/0',
		'walk/east/1'
	]);
	// A held item turns with its forearm, which the outline cannot give: it keeps hiding there.
	const held = followView(strip(character()));
	expect(cellOf(held, 'walk', 'south', 1).valid).toBe(false);
	expect(followInfo(held).get('sword')).toBeUndefined();
});

/** character() with a striped shirt on its body, so the pixels show where each part went. In the walk's second frame the body
 *  moves by `body` and its shirt by `shirt` (else with the body), painted `color`. */
function striped(o: {
	slot: string;
	follow?: Item['follow'];
	body: Px;
	shirt?: Px;
	color?: number[];
	joints?: boolean;
}) {
	const p = character({ slot: o.slot, follow: o.follow });
	const paint = ([bx, by]: Px, [sx, sy]: Px, color: number[]) => {
		const im = makeImg(64, 64);
		fill(im, 26 + bx, 12 + by, 12, 48, [180, 120, 90, 255]);
		for (let y = 22; y < 40; y += 3) fill(im, 26 + sx, y + sy, 12, 2, color);
		return im;
	};
	const green = [20, 90, 40, 255];
	p.images.set(h('b'), paint([0, 0], [0, 0], green));
	p.images.set(h('c'), paint(o.body, o.shirt ?? o.body, o.color ?? green));
	const row = [h('b'), h('c')];
	p.manifest.items[0].layers[0].cells!.walk = { south: row, east: row };
	if (!o.joints) {
		delete p.manifest.rig.rest;
		delete p.manifest.rig.animations[1].sources;
	}
	return p;
}
/** Where the item went in the walk's second frame, or undefined where it hides. */
const moved = (p: Project): Px | undefined => {
	const image = cellOf(followView(p), 'walk', 'south', 1).image;
	const at = image && opaque(image)[0].split(',').map(Number);
	return at && [at[0] - 26, at[1] - 36];
};

test('the body under a worn item corrects its joint; a held item and a State keep the joint', () => {
	// The joint says 3 right and 2 down, the drawn body went 3 and 1.
	const drawn = { body: [3, 1] as Px, joints: true };
	expect(moved(striped({ slot: 'head', ...drawn }))).toEqual([3, 1]);
	// The hand's own joint, which its raised forearm moved 3 right only.
	expect(moved(striped({ slot: 'main_hand', follow: 'move', ...drawn }))).toEqual([3, 0]);
	const state = striped({ slot: 'head', ...drawn });
	state.manifest.rig.animations[1].kind = 'state';
	expect(moved(state)).toEqual([3, 2]);
});

test('on a four-legged body without joints, worn items follow the body under them or hide', () => {
	const horse = (o: Omit<Parameters<typeof striped>[0], 'slot'>) => {
		const p = striped({ slot: 'torso_inner', ...o });
		p.manifest.rig.template = 'horse';
		return p;
	};
	// The shirt (a saddle's place) moves apart from the rest of the body.
	expect(moved(horse({ body: [1, 0], shirt: [1, 3] }))).toEqual([1, 3]);
	// Turn needs a joint's angle; without one the item still moves instead of hiding.
	const turned = horse({ follow: 'turn', body: [1, 0], shirt: [1, 3] });
	expect(moved(turned)).toEqual([1, 3]);
	expect([...followInfo(followView(turned)).values()].map(({ checks }) => checks)).toEqual([{}]);
	// That part of the body no longer shows, as when a leg swings away under its wrap: the whole facing hides.
	const gone = horse({ body: [1, 0], color: [250, 250, 250, 255] });
	expect(moved(gone)).toBeUndefined();
	expect(cellOf(followView(gone), 'walk', 'south', 0).valid).toBe(false);
	// The outline finds an upright body's shoulders; on an animal it would lift a saddle onto its head or wings.
	const pack = () => striped({ slot: 'back', body: [1, 0], color: [250, 250, 250, 255] });
	expect(moved(pack())).toEqual([1, 0]);
	const saddle = pack();
	saddle.manifest.rig.template = 'horse';
	expect(moved(saddle)).toBeUndefined();
	// A humanoid's clothes stay hidden unless the user lets them follow.
	expect(moved(striped({ slot: 'torso_inner', body: [1, 0] }))).toBeUndefined();
	expect(moved(striped({ slot: 'torso_inner', follow: 'move', body: [1, 0] }))).toEqual([1, 0]);
});

test('without joints an item glides on the body instead of jumping to a place that looks alike', () => {
	const p = striped({ slot: 'torso_inner', body: [0, 0] });
	p.manifest.rig.template = 'horse';
	const spot = (im: Img, x: number, color: number[]) => (fill(im, x, 36, 2, 2, color), im);
	const trunk = () => {
		const im = makeImg(64, 64);
		fill(im, 8, 8, 36, 54, [40, 30, 20, 255]);
		return im;
	};
	p.images.set(h('s'), spot(makeImg(64, 64), 26, [200, 200, 210, 255]));
	p.images.set(h('b'), spot(trunk(), 26, [200, 180, 160, 255]));
	// For one frame the spot under the item is a little darker, and one 4 px beside it has its exact color.
	p.images.set(h('c'), spot(spot(trunk(), 26, [170, 150, 130, 255]), 30, [200, 180, 160, 255]));
	expect(moved(p)).toEqual([0, 0]);
});

test('a dye never moves a followed item', () => {
	const p = striped({ slot: 'head', body: [0, 0], shirt: [0, 4] });
	const { manifest } = p;
	manifest.materials = [
		{
			id: 'shirt',
			label: 'Shirt',
			owner: 'base',
			ramp: ['#145a28'],
			variants: { bare: ['#b4785a'] }
		}
	];
	manifest.items[0].materials = ['shirt'];
	// Dyed like the skin, the shirt no longer shows where it went.
	const dyed = recolor(p, { shirt: 'bare' });
	expect(dyed.images.get(h('c'))).not.toBe(p.images.get(h('c')));
	expect(moved(p)).toEqual([0, 4]);
	expect(moved(dyed)).toEqual([0, 4]);
});

test('a cape hides in a State without joints, on a rig with joints elsewhere or none, instead of following the outline', () => {
	// A one-cell lying State (an older State without joint fitting): the body is a strip at the canvas bottom, so the
	// outline's top row would move the cape far off the back.
	const lying = (p: Project) => {
		const strip = makeImg(64, 64);
		fill(strip, 8, 48, 48, 12, [180, 120, 90, 255]);
		p.images.set(h('l'), strip);
		p.manifest.rig.animations.push({
			id: 'sleep',
			kind: 'state',
			cells: 1,
			loop: true,
			frames: [{ cell: 0, ms: 100 }]
		} as Rig['animations'][number]);
		p.manifest.items[0].layers[0].cells!.sleep = { south: [h('l')], east: [h('l')] };
		return p;
	};
	const jointed = followView(lying(character({ slot: 'back' })));
	for (const dir of ['south', 'east', 'west'] as const)
		expect(cellOf(jointed, 'sleep', dir, 0).valid).toBe(false);
	expect(
		followInfo(jointed)
			.get('sword')!
			.cells.some((k) => k.startsWith('sleep/'))
	).toBe(false);
	// Even a rig without any joints keeps a State hidden.
	const bare = lying(character({ slot: 'back' }));
	delete bare.manifest.rig.rest;
	delete bare.manifest.rig.animations[1].sources;
	const view = followView(bare);
	expect(cellOf(view, 'sleep', 'south', 0).valid).toBe(false);
	expect(cellOf(view, 'walk', 'south', 1).valid).toBe(true);
});

test('the back joint uses the one hip it has, and hides without any', () => {
	// The Standing rest view lost its right hip (stored keypoint sets of moves are complete or ignored).
	const p = character({ walk1: { NECK: [42, 20] } });
	const rest = p.manifest.rig.rest!.south!;
	const without = (labels: string[]) =>
		(rest.keypoints = rest.keypoints!.filter((q) => !labels.includes(q.label)));
	without(['RIGHT HIP']);
	const one = jointPair(p.manifest, 'back', 'south', [DEFAULT_MOVE, 0], ['walk', 1])!;
	// Neck 32 -> 45, the hips' middle 34 (left hip alone) -> 35.
	expect(one.target.at.x - one.source.at.x).toBeCloseTo(13 * (1 - BACK_SHARE) + BACK_SHARE);
	without(['LEFT HIP']);
	expect(jointPair(p.manifest, 'back', 'south', [DEFAULT_MOVE, 0], ['walk', 1])).toBeUndefined();
});

test('a cape in the back slot moves with the back joint, not the neck', () => {
	const p = character({ slot: 'back', walk1: { NECK: [42, 20] } });
	const view = followView(p);
	const standing = opaque(p.images.get(h('s'))!);
	const moved = opaque(cellOf(view, 'walk', 'south', 1).image!);
	const pair = jointPair(p.manifest, 'back', 'south', [DEFAULT_MOVE, 0], ['walk', 1])!;
	const dx = Math.round(pair.target.at.x - pair.source.at.x),
		dy = Math.round(pair.target.at.y - pair.source.at.y);
	expect(dx).toBe(10);
	expect(moved).toEqual(
		standing
			.map((at) => at.split(',').map(Number))
			.map(([x, y]) => `${x + dx},${y + dy}`)
			.sort()
	);
});

test('agent coverage reads the followed view: a followed facing is covered, not missing', () => {
	const p = character();
	const m = p.manifest,
		sword = m.items.find((it) => it.id === 'sword')!;
	const view = followView(p);
	// Without the shown view every facing reads as a gap, as before.
	expect([...coverageGaps(m, sword, 'walk').keys()]).not.toContain('followed');
	expect(coverageGaps(m, sword, 'walk', view.manifest)).toEqual(
		new Map([['followed', ['south', 'east', 'west']]])
	);
	expect(shownMissingNote(p, sword)).toBe('');
	const worn = { outfit: { main_hand: 'sword' } };
	expect(coverageOf(m, worn, 'walk', 'south')(1)).toEqual({ covered: true, missing: ['sword'] });
	const shown = followView(p);
	// The mirrored west facing reads its source's followed cells.
	for (const dir of ['south', 'west'] as const)
		expect(coverageOf(shown.manifest, worn, 'walk', dir, followInfo(shown))(1)).toEqual({
			covered: true,
			followed: ['sword']
		});
	// An item switched off keeps its gaps: nothing shows it there.
	const off = character({ follow: 'off' });
	const offSword = off.manifest.items.find((it) => it.id === 'sword')!;
	expect(
		coverageGaps(off.manifest, offSword, 'walk', followView(off).manifest).has('followed')
	).toBe(false);
});
