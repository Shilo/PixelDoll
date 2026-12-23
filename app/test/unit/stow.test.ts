import { expect, test } from 'vitest';
import { readFile } from 'node:fs/promises';
import { loadFixture } from '../../src/lib/compose/fixture.ts';
import {
	materializeStow,
	stowZ,
	stowGaps,
	stowInfo,
	heldStanding,
	stowReach,
	stowStale,
	stowView,
	validStow
} from '../../src/lib/compose/stow.ts';
import { recolor } from '../../src/lib/runtime/colors.js';
import { validate } from '../../src/lib/export/generic.ts';
import { jointPair } from '../../src/lib/compose/follow.ts';
import { layerCell, missingCells, resolveZ } from '../../src/lib/runtime/paperdoll.js';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import { bakeStow, resizeMaster } from '../../src/lib/items/stow-bake.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { cellHash, DEFAULT_MOVE, type Keypoint, type Rig } from '../../src/lib/rig/rig.ts';
import { exportFiles } from '../../src/lib/export/export.ts';
import { followView } from '../../src/lib/compose/follow.ts';
import { readAseprite } from '../../src/lib/export/aseprite.ts';
import { copyShell } from '../../src/lib/equipment/copy.ts';
import { retainItemMoves } from '../../src/lib/rig/moves.ts';
import { artworkRefs, itemArtHashes, itemArtLayers } from '../../src/lib/store/artwork.ts';
import { SLOTS } from '../../src/lib/items/slots.ts';
import { hasCells } from '../../src/lib/dress/dress.ts';
import {
	buildPresentation,
	holdsItem,
	renderPresentation,
	resolvePreview
} from '../../src/studio/experience/presentation.ts';
import { reachFrame } from '../../src/studio/experience/bounds.ts';
import { mergeStow, stowOffer } from '../../src/studio/stowOffer.ts';
import { message } from '../../src/lib/message.ts';
import {
	CURRENT_FORMAT,
	type Item,
	type Manifest,
	type Project,
	type Provenance,
	type Sha256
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
const pose = (dx = 0, dy = 0, without: string[] = []): Keypoint[] =>
	LABELS.filter((label) => !without.includes(label)).map((label) => {
		const [x, y] = POSE[label];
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
const shifted = (points: string[], dx: number, dy: number) =>
	points
		.map((at) => at.split(',').map(Number))
		.map(([x, y]) => `${x + dx},${y + dy}`)
		.sort();
const h = (c: string) => `sha256:${c.repeat(64)}` as Sha256;
const BLADE = [200, 200, 210, 255];

test('one-pixel stowed shafts stay visible along either edge of the body, including below a wider tip', () => {
	const body = makeImg(32, 32);
	fill(body, 12, 2, 8, 28, [80, 60, 40, 255]);
	const master = makeImg(3, 14);
	fill(master, 0, 0, 3, 2, BLADE);
	fill(master, 1, 2, 1, 12, BLADE);
	const baked = bakeStow(master, 'right', { east: { body }, west: { body } });
	for (const dir of ['east', 'west'] as const) {
		const { sprite, at } = baked[dir]!;
		const x = (dir === 'east' ? 11 : 20) - at.x;
		for (let y = 0; y < master.h; y++)
			expect([...sprite.data.slice((y * sprite.w + x) * 4, (y * sprite.w + x + 1) * 4)]).toEqual(
				BLADE
			);
	}
});

test('shrinking a thin curved master keeps every occupied row in profile without filling real gaps', () => {
	const bow = makeImg(4, 24);
	for (let y = 0; y < bow.h; y++)
		if (y !== 12 && y !== 13)
			fill(bow, Math.min(3, Math.floor(Math.min(y, 23 - y) / 3)), y, 1, 1, BLADE);
	const body = makeImg(32, 32);
	fill(body, 12, 2, 8, 28, [80, 60, 40, 255]);
	const { sprite } = bakeStow(resizeMaster(bow, 2, 12), 'right', { east: { body } }).east!;
	const rows = new Set(opaque(sprite).map((pixel) => Number(pixel.split(',')[1])));
	expect(rows).toEqual(new Set([0, 1, 2, 3, 4, 5, 7, 8, 9, 10, 11]));
});

/** A 64 px character facing south, east, west (mirroring east) and north (no frames), with a standing Default and a
 *  two-frame walk whose second frame moves the body 3 px right and 2 px down. A sword in the main hand has hand art in
 *  Default only and a stowed look drawn on the back in Default south and east. */
function character(o: { slot?: string; walkEast?: Keypoint[][] } = {}) {
	const images = new Map<string, Img>();
	const body = makeImg(64, 64);
	fill(body, 26, 12, 12, 48, [180, 120, 90, 255]);
	images.set(h('b'), body);
	const sword = makeImg(64, 64);
	fill(sword, 27, 24, 1, 12, BLADE);
	images.set(h('s'), sword);
	const stowed = makeImg(64, 64);
	fill(stowed, 33, 16, 2, 12, BLADE);
	fill(stowed, 32, 15, 4, 1, [90, 60, 30, 255]);
	images.set(h('t'), stowed);
	const walk = [pose(), pose(3, 2)];
	const rig: Rig = {
		cell: { w: 64, h: 64 },
		pivot: { x: 32, y: 60 },
		directions: [
			{ id: 'south' },
			{ id: 'east' },
			{ id: 'west', mirrorOf: 'east' },
			{ id: 'north' }
		],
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
					east: {
						route: 'skeleton-v3',
						reference: h('b'),
						keypoints: o.walkEast ?? walk,
						provenance: []
					}
				}
			}
		],
		baseItem: 'base',
		baseHash: h('0'),
		rest: {
			south: { image: h('b'), keypoints: pose() },
			east: { image: h('b'), keypoints: pose() }
		}
	} as Rig;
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
			slot: o.slot ?? 'main_hand',
			status: 'accepted',
			mirror: 'flip',
			materials: [],
			prompt: '',
			baseHash: h('0'),
			provenance: [],
			follow: 'off',
			coverage: [`${DEFAULT_MOVE}/south/0`, `${DEFAULT_MOVE}/east/0`],
			layers: [
				{
					id: 'main',
					role: 'fg',
					z: 150,
					cells: { [DEFAULT_MOVE]: { south: [h('s')], east: [h('s')] } }
				}
			],
			stow: {
				target: 'back',
				layer: {
					id: 'stow',
					role: 'fg',
					z: 0,
					cells: { [DEFAULT_MOVE]: { south: [h('t')], east: [h('t')] } }
				},
				provenance: []
			}
		}
	];
	return {
		manifest: {
			format: CURRENT_FORMAT,
			name: 'Hero',
			app: 'test',
			rig,
			slots: SLOTS.map((s) => ({ ...s })),
			items,
			materials: [],
			presets: [
				{
					id: 'default',
					name: 'Default',
					items: { body: 'base', main_hand: 'sword' },
					variants: {}
				}
			]
		} as unknown as Manifest,
		images
	} satisfies Project;
}
const variantOf = (p: Project) => p.manifest.items.find((it) => it.id === 'sword@stowed')!;
const stowCell = (p: Project, dir: 'south' | 'east' | 'west' | 'north', i: number, clip = 'walk') =>
	layerCell(p, variantOf(p).layers[0], clip, dir, i);

test('a held item with a stowed look gets an "@stowed" variant moved with the back joint in every move', () => {
	const p = character();
	const view = stowView(p);
	expect(stowView(p)).toBe(view);
	const variant = variantOf(view);
	expect(variant).toMatchObject({
		variantOf: 'sword',
		stowed: true,
		slot: 'main_hand',
		materials: [],
		name: 'Sword'
	});
	expect(variant.layers).toHaveLength(1);
	expect(variant.layers[0]).toMatchObject({ id: 'main', role: 'stow_back', z: 6 });
	// The input is unchanged: no variant, no derived depth.
	expect(p.manifest.items.some((it) => it.stowed)).toBe(false);
	expect(
		p.manifest.slots
			.find((s) => s.id === 'main_hand')!
			.zOverrides?.some((o) => o.layer === 'stow_back')
	).toBeFalsy();
	const standing = opaque(p.images.get(h('t'))!);
	expect(opaque(stowCell(view, 'south', 0).image!)).toEqual(standing);
	// Frame 1 moves the whole body 3 right and 2 down; the stowed look moves with it, pixel for pixel.
	const moved = stowCell(view, 'south', 1).image!;
	expect(opaque(moved)).toEqual(shifted(standing, 3, 2));
	expect(Array.from(moved.data.slice((18 * 64 + 36) * 4, (18 * 64 + 36) * 4 + 4))).toEqual(BLADE);
	// A mirrored facing reads its source's moved row, flipped.
	const west = stowCell(view, 'west', 1);
	expect(west.valid).toBe(true);
	expect(west.source).toBe('east');
	expect(
		missingCells(view.manifest, variant, 'walk', 'south', [0, 1], (l, c, d, i) =>
			layerCell(view, l, c, d, i)
		)
	).toEqual([]);
	const info = stowInfo(view).get('sword')!;
	expect(info.cells).toEqual(['walk/south/0', 'walk/south/1', 'walk/east/0', 'walk/east/1']);
	expect(info.hidden).toEqual([]);
	expect(info.checks).toEqual({});
});

test('the stowed look moves with the back point, not the neck or the hips', () => {
	// The neck leans 10 px right in walk frame 1 while the hips stay.
	const lean = pose().map((k) => (k.label === 'NECK' ? { ...k, x: k.x + 10 / 64 } : k));
	const p = character();
	p.manifest.rig.animations[1].sources!.south!.keypoints = [pose(), lean];
	const view = stowView(p);
	const pair = jointPair(p.manifest, 'back', 'south', [DEFAULT_MOVE, 0], ['walk', 1])!;
	const dx = Math.round(pair.target.at.x - pair.source.at.x);
	// 0.65 of the neck's 10 px, where the neck would move 10 and the hips 0.
	expect(dx).toBe(7);
	expect(opaque(stowCell(view, 'south', 1).image!)).toEqual(
		shifted(opaque(p.images.get(h('t'))!), 7, 0)
	);
});

test('drawn stowed frames win; a frame without joints hides that facing of the move on a rig with joints', () => {
	const p = character({ walkEast: [pose(), pose(3, 2, ['NECK'])] });
	// A stowed frame drawn for walk south, frame 0 only.
	p.manifest.items[1].stow!.layer.cells!.walk = { south: [h('d')] };
	p.images.set(h('d'), makeImg(64, 64));
	const view = stowView(p);
	expect(variantOf(view).layers[0].cells!.walk!.south![0]).toBe(h('d'));
	// East frame 1 has no neck while frame 0 records every joint: the whole east facing (and mirrored west) hides, never a
	// mix of joint and outline frames, and never the outline. South, whose joints place it, still shows it.
	expect(stowCell(view, 'south', 1).valid).toBe(true);
	expect(stowCell(view, 'east', 0).valid).toBe(false);
	expect(stowCell(view, 'east', 1).valid).toBe(false);
	expect(stowCell(view, 'west', 1).valid).toBe(false);
	const info = stowInfo(view).get('sword')!;
	expect(info.cells).toEqual(['walk/south/1']);
	expect(info.hidden).toEqual([{ clip: 'walk', direction: 'east' }]);
	// The details and export notes name the same facing.
	expect(stowReach(p, 'sword', { south: DEFAULT_MOVE, east: DEFAULT_MOVE }).hidden).toEqual(
		info.hidden
	);
});

test('the demo copy shows the stowed look per facing and names no hidden view where the body has no art (Cross punch)', async () => {
	// The bundled demo (Adventurer copy's source) with a Standing move and a stowed look drawn south, east and north. Its
	// rig has no joints; the body outline places the look in Cross punch south (the hilt over the shoulder, walkthrough
	// 24). Cross punch has no body art east or north (null cells, which missingCells reads as drawn), so there is nothing
	// to hide there: stowReach (details, price), the view and its notes agree that nothing hides.
	const p = await loadFixture(
		async (path) =>
			new Uint8Array(await readFile(new URL(`../../public/fixtures/s2/${path}`, import.meta.url)))
	);
	const m = p.manifest;
	for (const layer of m.items.find((it) => it.id === m.rig.baseItem)!.layers)
		layer.cells![DEFAULT_MOVE] = Object.fromEntries(
			Object.entries(layer.cells!.walk!).map(([dir, row]) => [dir, [row![0]]])
		);
	const look = makeImg(64, 64);
	fill(look, 36, 8, 2, 32, BLADE);
	const hash = await cellHash(look);
	p.images.set(hash, look);
	const owner = m.items.find((it) => it.id === 'sword_steel')!;
	const planned = { south: DEFAULT_MOVE, east: DEFAULT_MOVE, north: DEFAULT_MOVE };
	const reach = stowReach(p, owner.id, planned);
	owner.stow = {
		target: 'back',
		layer: {
			id: 'stow',
			role: 'fg',
			z: 0,
			cells: { [DEFAULT_MOVE]: { south: [hash], east: [hash], north: [hash] } }
		},
		provenance: []
	};
	const view = stowView(p);
	const variant = view.manifest.items.find((it) => it.id === 'sword_steel@stowed')!;
	const shows = (clip: string) =>
		m.rig.directions.some(({ id }) =>
			Array.from({ length: m.rig.animations.find((a) => a.id === clip)!.cells }, (_, i) => i).some(
				(i) => layerCell(view, variant.layers[0], clip, id, i).valid
			)
		);
	expect(shows('cross-punch')).toBe(true);
	expect(shows('walk')).toBe(true);
	const body = m.items.find((it) => it.id === m.rig.baseItem)!;
	expect((['east', 'north'] as const).map((dir) => hasCells(m, body, 'cross-punch', dir))).toEqual([
		false,
		false
	]);
	const hidden = stowInfo(view).get(owner.id)!.hidden;
	expect(hidden.filter((h) => h.clip === 'cross-punch')).toEqual([]);
	expect(reach.hidden).toEqual(hidden);
	expect(stowGaps(m.rig, reach.hidden).flatMap((g) => g.moves)).not.toContain('cross-punch');
	// The export bakes the same: Cross punch south only.
	const exported = (await materializeStow(p)).manifest.items.find((it) => it.id === variant.id)!;
	const baked = exported.layers[0].cells!['cross-punch'] ?? {};
	expect(baked.south?.some(Boolean)).toBe(true);
	expect([...(baked.east ?? []), ...(baked.north ?? [])].some(Boolean)).toBe(false);
});

test('a lying State without joints hides the stowed look on a jointed rig, and says so before paying', () => {
	const p = character();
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
	const view = stowView(p);
	for (const dir of ['south', 'east', 'west'] as const)
		expect(stowCell(view, dir, 0, 'sleep').valid).toBe(false);
	expect(stowInfo(view).get('sword')!.hidden).toEqual([
		{ clip: 'sleep', direction: 'south' },
		{ clip: 'sleep', direction: 'east' }
	]);
	expect(stowCell(view, 'south', 1).valid).toBe(true);
	expect(stowReach(p, 'sword', { south: DEFAULT_MOVE, east: DEFAULT_MOVE })).toEqual({
		hidden: [
			{ clip: 'sleep', direction: 'south' },
			{ clip: 'sleep', direction: 'east' }
		],
		approximate: []
	});
});

test('a rig without joints (the demo copy) carries the stowed look in every move by the body outline', () => {
	// Like "Adventurer copy": no rest view, no move keypoints, no anchors. Walk frame 1 draws the body 3 px right, 2 down.
	const p = character();
	delete p.manifest.rig.rest;
	delete p.manifest.rig.animations[1].sources;
	const body = makeImg(64, 64);
	fill(body, 29, 14, 12, 48, [180, 120, 90, 255]);
	p.images.set(h('c'), body);
	p.manifest.items[0].layers[0].cells!.walk = { south: [h('b'), h('c')], east: [h('b'), h('c')] };
	// Before paying: every move shows, walk approximately.
	const look = p.manifest.items[1].stow!;
	delete p.manifest.items[1].stow;
	const planned = { south: DEFAULT_MOVE, east: DEFAULT_MOVE };
	expect(stowReach(p, 'sword', planned)).toEqual({ hidden: [], approximate: ['walk'] });
	const offer = stowOffer(p, 'sword');
	expect('gens' in offer && offer.reach).toEqual({ hidden: [], approximate: ['walk'] });
	// Drawn: the look moves with the body's outline, pixel for pixel, in every frame and facing.
	p.manifest.items[1].stow = look;
	const view = stowView(p);
	const standing = opaque(p.images.get(h('t'))!);
	expect(opaque(stowCell(view, 'south', 0).image!)).toEqual(standing);
	expect(opaque(stowCell(view, 'south', 1).image!)).toEqual(shifted(standing, 3, 2));
	expect(opaque(stowCell(view, 'east', 1).image!)).toEqual(shifted(standing, 3, 2));
	expect(stowCell(view, 'west', 1).valid).toBe(true);
	const info = stowInfo(view).get('sword')!;
	expect(info.hidden).toEqual([]);
	expect(Object.values(info.checks).every((list) => list?.includes('approximate'))).toBe(true);
	expect(Object.keys(info.checks)).toHaveLength(4);
	// The outline is for an upright body. On another one the body under the drawn look places it, and its details agree.
	p.manifest.rig.template = 'horse';
	expect(stowInfo(stowView({ ...p })).get('sword')!.hidden).toEqual([]);
	expect(stowReach(p, 'sword', planned)).toEqual({ hidden: [], approximate: ['walk'] });
	delete p.manifest.rig.template;
	// An owner drawn for an earlier body cannot move: the price says it shows only in Standing.
	p.manifest.items[1].baseHash = h('9');
	expect(stowReach(p, 'sword', planned)).toEqual({
		hidden: [
			{ clip: 'walk', direction: 'south' },
			{ clip: 'walk', direction: 'east' }
		],
		approximate: []
	});
});

test('a move without joints shows the look and a cape by the body outline when only Standing has joints', () => {
	// Making a held item on an imported character finds Standing's joints alone. Walk frame 1 draws the body 3 px right, 2
	// down.
	const p = character();
	delete p.manifest.rig.animations[1].sources;
	const body = makeImg(64, 64);
	fill(body, 29, 14, 12, 48, [180, 120, 90, 255]);
	p.images.set(h('c'), body);
	p.manifest.items[0].layers[0].cells!.walk = { south: [h('b'), h('c')], east: [h('b'), h('c')] };
	p.manifest.items.push({
		...p.manifest.items[1],
		id: 'cape',
		slot: 'back',
		follow: 'move',
		stow: undefined
	});
	expect(stowReach(p, 'sword', { south: DEFAULT_MOVE, east: DEFAULT_MOVE })).toEqual({
		hidden: [],
		approximate: ['walk']
	});
	const view = stowView(followView(p));
	const standing = opaque(p.images.get(h('t'))!);
	for (const dir of ['south', 'east'] as const) {
		expect(opaque(stowCell(view, dir, 0).image!)).toEqual(standing);
		expect(opaque(stowCell(view, dir, 1).image!)).toEqual(shifted(standing, 3, 2));
	}
	const info = stowInfo(view).get('sword')!;
	expect(info.hidden).toEqual([]);
	expect(Object.values(info.checks).every((list) => list?.includes('approximate'))).toBe(true);
	const cape = view.manifest.items.find((it) => it.id === 'cape')!;
	expect(cape.layers[0].cells!.walk!.south!.every(Boolean)).toBe(true);
});

test('held slots get the target depth per facing in the view only: over from behind, under elsewhere', () => {
	const p = character();
	const view = stowView(p);
	const slot = view.manifest.slots.find((s) => s.id === 'main_hand')!;
	const layer = variantOf(view).layers[0];
	expect(resolveZ(slot, layer, 'walk', 'north', 0)).toBe(95);
	for (const dir of ['south', 'east', 'west'] as const)
		expect(resolveZ(slot, layer, 'walk', dir, 0)).toBe(6);
	// A wide look (a shield) hangs outside the others: over them from behind, under them elsewhere.
	const wide = character();
	wide.manifest.items[1].stow!.outer = true;
	const outerView = stowView(wide),
		outerSlot = outerView.manifest.slots.find((s) => s.id === 'main_hand')!,
		outerLayer = variantOf(outerView).layers[0];
	expect(resolveZ(outerSlot, outerLayer, 'walk', 'north', 0)).toBe(96);
	expect(resolveZ(outerSlot, outerLayer, 'walk', 'south', 0)).toBe(5);
	// Per item: an unworn shield in the sword's slot used to push the worn sword outside too, over a worn shield. The image
	// editor reads the same depth (unified-projection.ts).
	const shared = character();
	shared.manifest.items.push({
		...shared.manifest.items[1],
		id: 'buckler',
		stow: { ...shared.manifest.items[1].stow!, outer: true }
	});
	const both = stowView(shared),
		sharedSlot = both.manifest.slots.find((s) => s.id === 'main_hand')!;
	const look = (id: string) =>
		both.manifest.items.find((it) => it.id === `${id}@stowed`)!.layers[0];
	for (const [id, north, south] of [
		['sword', 95, 6],
		['buckler', 96, 5]
	] as const) {
		expect(resolveZ(sharedSlot, look(id), 'walk', 'north', 0)).toBe(north);
		expect(resolveZ(sharedSlot, look(id), 'walk', 'south', 0)).toBe(south);
		const { stow } = shared.manifest.items.find((it) => it.id === id)!;
		expect([stowZ(stow!, 'north'), stowZ(stow!, 'south')]).toEqual([north, south]);
	}
	// Hand art keeps its own depth; other slots are untouched.
	const hand = view.manifest.items.find((it) => it.id === 'sword')!.layers[0];
	expect(resolveZ(slot, hand, 'walk', 'north', 0)).toBe(hand.z);
	expect(view.manifest.slots.find((s) => s.id === 'off_hand')).toBe(
		p.manifest.slots.find((s) => s.id === 'off_hand')
	);
});

test('nothing changes without a stowed look or outside a held slot', () => {
	const plain = character();
	delete plain.manifest.items[1].stow;
	expect(stowView(plain)).toBe(plain);
	const worn = character({ slot: 'head' });
	expect(stowView(worn)).toBe(worn);
});

test('damaged stowed looks make no variant and never throw', () => {
	// a target named like an Object.prototype member is unknown, not a crash
	const odd = character();
	odd.manifest.items[1].stow!.target = 'constructor' as never;
	expect(stowView(odd)).toBe(odd);
	expect(validStow(odd.manifest.items[1].stow)).toBe(false);
	expect(validStow({ target: 'back', layer: [] })).toBe(false);
	// A look saved before it had its own layer ID would resolve Undo history to the hand layer: left out instead.
	expect(validStow({ target: 'back', layer: { id: 'main', role: 'stow_back', z: 0 } })).toBe(false);
	expect(validStow(character().manifest.items[1].stow)).toBe(true);
	// none of its images loaded: no empty variant omitted everywhere
	const lost = character();
	lost.images.delete(h('t'));
	expect(stowView(lost)).toBe(lost);
	// a missing layer adds nothing to the shared art walk
	const bare = character().manifest.items[1];
	bare.stow = { target: 'back' } as never;
	expect(itemArtLayers(bare)).toEqual(bare.layers);
});

test('an unfitted owner shows only its drawn stowed cells and names every other move as hidden while stowed', () => {
	const p = character();
	p.manifest.items[1].unfitted = [];
	const view = stowView(p);
	expect(stowCell(view, 'south', 0).valid).toBe(false);
	expect(stowCell(view, 'south', 0, DEFAULT_MOVE).valid).toBe(true);
	expect(stowInfo(view).get('sword')!.hidden).toEqual(
		expect.arrayContaining([
			{ clip: 'walk', direction: 'south' },
			{ clip: 'walk', direction: 'east' }
		])
	);
});

test('the stowed look recolors with the item, moved frames included', () => {
	const p = character();
	p.manifest.materials = [
		{
			id: 'blade',
			owner: 'sword',
			label: 'Blade',
			ramp: ['#c8c8d2'],
			variants: { red: ['#ff0000'] }
		}
	] as never;
	p.manifest.items[1].materials = ['blade'];
	const view = stowView(recolor(p, { blade: 'red' }));
	const moved = stowCell(view, 'south', 1).image!;
	const colors = new Set<string>();
	for (let i = 0; i < moved.data.length; i += 4)
		if (moved.data[i + 3]) colors.add(moved.data.slice(i, i + 3).join());
	expect(colors.has('255,0,0')).toBe(true);
	expect(colors.has(BLADE.slice(0, 3).join())).toBe(false);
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
const manifestOf = (result: Awaited<ReturnType<typeof exportFiles>>) =>
	JSON.parse(
		new TextDecoder().decode(
			result.entries.find(({ name }) => name.endsWith('manifest.json'))!.data as Uint8Array
		)
	) as Manifest;

test('exports bake the stowed variant into ordinary cells and derived depth, and drop the saved field', async () => {
	const full = await saved(character());
	const baked = await materializeStow(full);
	const row = variantOf(baked).layers[0].cells!.walk!.south!;
	expect(row.every((hash) => typeof hash === 'string' && hash.startsWith('sha256:'))).toBe(true);
	expect(row.every((hash) => baked.images.has(hash!))).toBe(true);
	expect(baked.manifest.items.some((it) => it.stow)).toBe(false);
	// No stowed art facing east: it hides facing east only, in every move, and the note names that facing.
	const unsaved = character();
	delete unsaved.manifest.items[1].stow!.layer.cells![DEFAULT_MOVE].east;
	const p = await saved(unsaved);
	const result = await exportFiles(p, { engines: ['phaser'], baked: false });
	expect(result.errors).toEqual([]);
	expect(result.warnings).toContainEqual(
		expect.stringMatching(/^Sword: Hidden while stowed facing east in .*walk\.$/)
	);
	const m = manifestOf(result);
	const sword = m.items.find((it) => it.name === 'Sword' && !it.variantOf)!;
	const variant = m.items.find((it) => it.stowed)!;
	expect(sword.stow).toBeUndefined();
	expect(variant).toMatchObject({ id: `${sword.id}@stowed`, variantOf: sword.id, stowed: true });
	expect(variant.layers[0].role).toBe('stow_back');
	expect(variant.layers[0].sheets!.walk).toBeTruthy();
	expect(m.slots.find((s) => s.id === sword.slot)!.zOverrides).toContainEqual({
		layer: 'stow_back',
		z: 95,
		dir: 'north'
	});
	// Exported games hide the stowed variant where it has no frames, as any item: east only.
	expect(m.export!.omissions).toContainEqual(
		expect.objectContaining({
			clip: 'walk',
			direction: 'east',
			items: expect.arrayContaining([variant.id])
		})
	);
	expect(
		m.export!.omissions?.some(
			(row) => row.clip === 'walk' && row.direction === 'south' && row.items.includes(variant.id)
		)
	).toBe(false);
	// The source project is unchanged.
	expect(p.manifest.items[1].stow).toBeDefined();
	// A stowed variant must belong to a shipped held item.
	expect(validate(baked).filter((e) => e.includes('stowed'))).toEqual([]);
	const orphan = {
		...baked,
		manifest: {
			...baked.manifest,
			items: baked.manifest.items.filter((it) => it.id !== 'sword')
		}
	};
	expect(validate(orphan)).toContain('sword@stowed: invalid stowed variant');
});

test('Aseprite keeps the stowed look as a hidden layer; baked frames say they show the hand look', async () => {
	const p = await saved(character());
	const result = await exportFiles(p, { engines: ['aseprite'], baked: false });
	expect(result.errors).toEqual([]);
	const file = result.entries.find(({ name }) => name.endsWith('.aseprite'))!;
	const { layers } = await readAseprite(file.data as Uint8Array);
	const stowLayer = layers.find((layer) => layer.name.includes('@stowed'))!;
	expect(stowLayer.visible).toBe(false);
	expect(layers.find((layer) => layer.name.endsWith('.sword'))!.visible).toBe(true);
	const flat = await exportFiles(p, { engines: ['generic'], baked: true });
	expect(flat.warnings).toContain(
		'Sword: Baked frames show it in hand; only layered exports can stow it.'
	);
});

test('the shared art walk lists stowed look blobs; trimming moves trims them; copies to another body drop them', () => {
	const p = character();
	const sword = p.manifest.items[1];
	expect(itemArtHashes(sword)).toEqual(expect.arrayContaining([h('s'), h('t')]));
	expect([...artworkRefs(p.manifest)].map(([hash]) => hash)).toContain(h('t'));
	const trimmed = structuredClone(sword);
	retainItemMoves(trimmed, new Set(['walk']));
	expect(trimmed.stow!.layer.cells).toEqual({});
	const { item } = copyShell(p.manifest, sword, {}, p.manifest, []);
	expect(item.stow).toBeUndefined();
	expect(sword.stow).toBeDefined();
});

test('Studio stowed view: the look draws on the back, a held item without one is named as hidden while stowed', () => {
	const p = character();
	const a = buildPresentation(p);
	const outfit = { body: 'base', main_hand: 'sword' };
	const south = resolvePreview(a, { clip: DEFAULT_MOVE, direction: 'south' });
	const inHand = renderPresentation(a, outfit, south);
	const stowed = renderPresentation(a, outfit, south, undefined, undefined, undefined, true);
	const at = (im: Img | null, x: number, y: number) => im && im.data[(y * im.w + x) * 4 + 3];
	const frame = stowed.frame,
		dx = frame.x - 32,
		dy = frame.y - 60;
	// The blade leaves the hand (27, 30) for the back (33, 20); mount occlusion recomposes with the same flag.
	expect(at(inHand.image, 27 + dx, 30 + dy)).toBe(255);
	expect(at(stowed.image, 33 + dx, 20 + dy)).toBe(255);
	expect(stowed.composition?.stowed).toBe(true);
	expect(stowed.stowHidden).toBeUndefined();
	expect(inHand.stowHidden).toBeUndefined();
	// Without a stowed look the sword hides while stowed, named for the notice, never as missing frames.
	const bare = character();
	delete bare.manifest.items[1].stow;
	const b = buildPresentation(bare);
	const hidden = renderPresentation(
		b,
		outfit,
		resolvePreview(b, { clip: DEFAULT_MOVE, direction: 'south' }),
		undefined,
		undefined,
		undefined,
		true
	);
	expect(hidden.stowHidden?.map((item) => item.id)).toEqual(['sword']);
	expect(hidden.hiddenItems).toEqual([]);
	expect(holdsItem(p.manifest, outfit)).toBe(true);
	expect(holdsItem(p.manifest, { body: 'base' })).toBe(false);
	// An off-hand item alone offers Stow too.
	const offHand = structuredClone(p.manifest);
	offHand.items[1].slot = 'off_hand';
	expect(holdsItem(offHand, { body: 'base', off_hand: 'sword' })).toBe(true);
});

test('an item kept in the hand looks the same stowed or not, in Studio and in games, while its look waits', async () => {
	const p = character();
	const sword = p.manifest.items[1];
	sword.keepInHand = true;
	const a = buildPresentation(p);
	const outfit = { body: 'base', main_hand: 'sword' };
	const shown = (clip: string, stowed: boolean) =>
		renderPresentation(
			a,
			outfit,
			resolvePreview(a, { clip, direction: 'south' }),
			undefined,
			undefined,
			undefined,
			stowed
		);
	const stowed = shown(DEFAULT_MOVE, true);
	expect(stowed.composition?.stowed).toBe(true);
	expect(stowed.stowHidden).toBeUndefined();
	expect(stowed.image!.data).toEqual(shown(DEFAULT_MOVE, false).image!.data);
	// It has no walk frames: that is missing art, stowed or not, never an item that Stow hides.
	const walk = shown('walk', true);
	expect(walk.hiddenItems.map(({ id }) => id)).toEqual(['sword']);
	expect(walk.stowHidden).toBeUndefined();

	const result = await exportFiles(await saved(p), { engines: ['javascript'], baked: false });
	expect(result.errors).toEqual([]);
	expect(result.warnings.filter((text) => text.includes('stowed'))).toEqual([]);
	const m = manifestOf(result);
	const owner = m.items.find((it) => it.name === 'Sword' && !it.variantOf)!;
	expect(owner).not.toHaveProperty('keepInHand');
	const { Paperdoll } = await import(
		`data:text/javascript;base64,${Buffer.from(
			result.entries.find(({ name }) => name === 'javascript/paperdoll.mjs')!.data as Uint8Array
		).toString('base64')}`
	);
	const doll = new Paperdoll({ manifest: m }, { items: { [owner.slot]: owner.id }, variants: {} });
	doll.play(m.rig.animations[0].id, 'south');
	const drawn = () =>
		doll
			.layers()
			.map(({ item, layer, z }: { item: string; layer: string; z: number }) => [item, layer, z]);
	const inHand = drawn();
	doll.setStowed(true);
	expect(drawn()).toEqual(
		inHand.map(([item, ...rest]: [string]) => [
			item === owner.id ? `${owner.id}@stowed` : item,
			...rest
		])
	);
	const sheet = (id: string) =>
		result.entries.find(
			({ name }) =>
				name === m.items.find((it) => it.id === id)!.layers[0].sheets![m.rig.animations[0].id]
		)!.data;
	expect(sheet(`${owner.id}@stowed`)).toEqual(sheet(owner.id));

	// Copies keep the choice; the look itself stays with the body it was drawn on.
	expect(copyShell(p.manifest, sword, {}, p.manifest, []).item.keepInHand).toBe(true);
});

test('a redrawn stowed look replaces the saved one whole; earlier receipts stay, marked replaced', () => {
	const old = character().manifest.items[1].stow!;
	old.checks = { east: ['length'] };
	const receipt = (jobId: string, produced: string[]) =>
		({ endpoint: '/edit-image-pro-flash', jobId, produced }) as unknown as Provenance;
	old.provenance = [
		{ ...receipt('first', [`${DEFAULT_MOVE}/south/0`]), replaced: true },
		receipt('second', [`${DEFAULT_MOVE}/south/0`, `${DEFAULT_MOVE}/east/0`])
	];
	const next = receipt('third', [`${DEFAULT_MOVE}/south/0`]);
	const fresh = {
		...structuredClone(old),
		layer: { ...old.layer, cells: { [DEFAULT_MOVE]: { south: [h('n')] } } },
		checks: { south: ['palette' as const] },
		from: { dir: 'south' as const, cells: [h('s')] },
		provenance: [next]
	};
	const merged = mergeStow(old, fresh);
	expect(merged.layer).toBe(fresh.layer);
	expect(merged.checks).toEqual({ south: ['palette'] });
	expect(merged.from).toEqual(fresh.from);
	expect(merged.provenance).toEqual([
		old.provenance[0],
		{ ...old.provenance[1], replaced: true },
		next
	]);
	expect(mergeStow(undefined, fresh)).toBe(fresh);
});

test('a stowed look drawn from held art the item no longer has is flagged, and exports say so', async () => {
	const p = character();
	const sword = p.manifest.items[1];
	expect(stowStale(p.manifest, sword)).toBe(false);
	sword.stow!.from = { dir: 'south', cells: heldStanding(p.manifest, sword, 'south') };
	expect(stowStale(p.manifest, sword)).toBe(false);
	// The sword is redrawn (or repainted): its Standing art is another image now.
	sword.layers[0].cells![DEFAULT_MOVE].south = [h('r')];
	const redrawn = structuredClone(p.images.get(h('s'))!);
	fill(redrawn, 30, 30, 1, 1, BLADE);
	p.images.set(h('r'), redrawn);
	expect(stowStale(p.manifest, sword)).toBe(true);
	const result = await exportFiles(await saved(p), { engines: ['phaser'], baked: false });
	expect(result.warnings).toContain(
		'Sword: The stowed look was drawn from earlier art of the item.'
	);
});

test('the reach Preview and Play frame by counts a stowed look that reaches past the hand art', () => {
	const p = character();
	const tall = structuredClone(p.images.get(h('t'))!);
	fill(tall, 33, 2, 1, 1, BLADE);
	p.images.set(h('t'), tall);
	const stowed = reachFrame(p);
	delete p.manifest.items[1].stow;
	expect(stowed.y).toBeGreaterThan(reachFrame(p).y);
});

test('the Add stowed look button names why an item cannot be stowed instead of throwing', () => {
	const p = character();
	expect(stowOffer(p, 'base')).toEqual({
		error: message('itemPane.stow.errors.notHeld', { name: 'Body' })
	});
	// Any frame size draws: the master's canvas follows the held art, not the frame.
	const odd = character();
	odd.manifest.rig.cell = { w: 64, h: 66 };
	expect('gens' in stowOffer(odd, 'sword')).toBe(true);
	// An item made for an earlier body cannot follow this one: fit it first instead of paying for a Standing-only look.
	const stale = character();
	stale.manifest.items[1].baseHash = h('9');
	expect(stowOffer(stale, 'sword')).toEqual({
		error: message('itemPane.stow.errors.stale', { name: 'Sword' })
	});
	const unfitted = character();
	unfitted.manifest.items[1].unfitted = [];
	expect(stowOffer(unfitted, 'sword')).toEqual({
		error: message('itemPane.stow.errors.unfitted', { name: 'Sword' })
	});
	const offer = stowOffer(p, 'sword');
	expect('gens' in offer && offer.gens).toBeGreaterThan(0);
	expect(stowOffer(p, 'gone')).toEqual({
		error: message('itemPane.stow.errors.missing', { name: 'gone' })
	});
	// One call draws every facing, so a look missing one costs the same as the first draw.
	delete p.manifest.items[1].stow!.layer.cells![DEFAULT_MOVE].east;
	const partial = stowOffer(p, 'sword');
	expect('gens' in partial && partial.gens).toBe('gens' in offer && offer.gens);
	// The details describe the saved look: hidden facing east, as Play shows it.
	expect('gens' in partial && partial.reach.hidden).toEqual(
		stowInfo(stowView(p)).get('sword')!.hidden
	);
	expect('gens' in partial && partial.reach.hidden.every((gap) => gap.direction === 'east')).toBe(
		true
	);
});
