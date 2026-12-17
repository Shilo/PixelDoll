import { readFileSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';
import {
	axisExtent,
	detachedPx,
	extractMaster,
	finishSentStow,
	finishStow,
	generateStow,
	heldPalette,
	planStow,
	recheckStow,
	snapToPalette,
	stowCanvas,
	stowChecks,
	stowPrompt,
	stowRequest,
	stowSource,
	type StowPlan,
	type StowSource,
	type StowTicket
} from '../../src/lib/items/stow-generate.ts';
import {
	bakeStow,
	edgeView,
	hiltUp,
	isWide,
	masterLayout,
	masterParts,
	resize,
	rotsprite,
	STOW_BAKE,
	type Point
} from '../../src/lib/items/stow-bake.ts';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import { decodePngBytes, encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { colorCounts } from '../../src/lib/dress/palette.ts';
import { opaqueBox } from '../../src/lib/rig/normalize.ts';
import { cellHash, type DirectionName, type Keypoint } from '../../src/lib/rig/rig.ts';
import { proFlashImageGens } from '../../src/lib/pixellab/routes.ts';
import { queue, type JobRec } from '../../src/lib/pixellab/queue.ts';
import * as db from '../../src/lib/store/db.ts';
import type { Item, Manifest, Project, Slot } from '../../src/lib/store/manifest.ts';

vi.mock('../../src/lib/pixellab/queue.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/pixellab/queue.ts')>()),
	queue: { enqueue: vi.fn(), settled: vi.fn(), subscribe: vi.fn(() => () => undefined) }
}));
vi.mock('../../src/lib/store/db.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/store/db.ts')>()),
	getBlob: vi.fn()
}));

// ---------- bench bodies (app/test/fixtures/bench): A 48 px in 64, B 60 px in 80 with 8 directions ----------
interface Bench {
	rig: {
		cell: { w: number; h: number };
		directions: { id: DirectionName; mirrorOf?: DirectionName }[];
		rest: Record<string, { keypoints: Keypoint[] }>;
		baseHash: string;
	};
	rows: DirectionName[];
}
const FIX = new URL('../fixtures/bench/', import.meta.url);
const bench = (name: 'A' | 'B') => {
	const j = JSON.parse(readFileSync(new URL(`body${name}.json`, FIX), 'utf8')) as Bench;
	return {
		...j,
		sheet: decodePngBytes(new Uint8Array(readFileSync(new URL(`body${name}.png`, FIX))))
	};
};
const crop = (im: Img, x0: number, y0: number, w: number, h: number) => {
	const o = makeImg(w, h);
	for (let y = 0; y < h; y++)
		o.data.set(
			im.data.subarray(((y0 + y) * im.w + x0) * 4, ((y0 + y) * im.w + x0 + w) * 4),
			y * w * 4
		);
	return o;
};
const set = (im: Img, x: number, y: number, c: number[]) => {
	if (x >= 0 && y >= 0 && x < im.w && y < im.h) im.data.set([...c, 255], (y * im.w + x) * 4);
};
const area = (im: Img) => {
	let n = 0;
	for (let i = 3; i < im.data.length; i += 4) if (im.data[i]) n++;
	return n;
};
const BLADE = [190, 192, 200],
	EDGE = [120, 122, 134],
	GRIP = [104, 62, 30],
	WOOD = [140, 90, 40],
	RIM = [70, 70, 80];
const shifted = (c: number[], d: number) => c.map((v) => Math.min(255, v + d));
/** A straight vertical sword `len` px long, grip on top, two px across, drawn at (x, y0) of `im`. */
function drawSword(im: Img, x: number, y0: number, len: number, shift = 0) {
	for (let i = 0; i < len; i++) {
		set(im, x, y0 + i, shifted(i < 6 ? GRIP : BLADE, shift));
		set(im, x + 1, y0 + i, shifted(i < 6 ? GRIP : EDGE, shift));
	}
	return im;
}
/** The held sword on a `size` px layer canvas. */
const sword = (size: number, len: number) =>
	drawSword(makeImg(size, size), Math.round(size * 0.7), Math.round(size * 0.25), len);
/** A round shield face, `d` px across, rim and wood. */
function shield(d: number) {
	const im = makeImg(d, d),
		r = d / 2;
	for (let y = 0; y < d; y++)
		for (let x = 0; x < d; x++) {
			const dist = Math.hypot(x + 0.5 - r, y + 0.5 - r);
			if (dist <= r) set(im, x, y, dist > r - 2 ? RIM : WOOD);
		}
	return im;
}
const pointsOf = (k: Keypoint[], cell: { w: number; h: number }) =>
	Object.fromEntries(k.map((p) => [p.label, { x: p.x * cell.w, y: p.y * cell.h }])) as Record<
		string,
		Point
	>;
/** The facings of a bench body as the bake gets them, with or without keypoints. */
async function facingsOf(name: 'A' | 'B', o: { joints?: boolean } = {}) {
	const b = bench(name),
		{ w, h } = b.rig.cell,
		sheet = await b.sheet;
	return Object.fromEntries(
		b.rows.map((dir, row) => [
			dir,
			{
				body: crop(sheet, 0, row * h, w, h),
				...(o.joints === false ? {} : { points: pointsOf(b.rig.rest[dir].keypoints, b.rig.cell) })
			}
		])
	) as Partial<Record<DirectionName, { body: Img; points?: Record<string, Point> }>>;
}
const center = (f: { sprite: Img; at: Point }) => ({
	x: f.at.x + f.sprite.w / 2,
	y: f.at.y + f.sprite.h / 2
});
const backJoint = (points: Record<string, Point>) => {
	const hx = (points['LEFT HIP'].x + points['RIGHT HIP'].x) / 2,
		hy = (points['LEFT HIP'].y + points['RIGHT HIP'].y) / 2;
	return {
		x: points.NECK.x + STOW_BAKE.back * (hx - points.NECK.x),
		y: points.NECK.y + STOW_BAKE.back * (hy - points.NECK.y)
	};
};

describe('bake', () => {
	test('a sword hangs from the hand-side shoulder: as drawn from behind, mirrored from the front, edge-on in profile', async () => {
		const facings = await facingsOf('B'),
			master = drawSword(makeImg(2, 34), 0, 0, 34);
		const baked = bakeStow(master, 'right', facings);
		expect(Object.keys(baked)).toEqual(Object.keys(facings));
		for (const [dir, f] of Object.entries(baked) as [
			DirectionName,
			NonNullable<(typeof baked)['south']>
		][]) {
			const shoulder = facings[dir]!.points!['RIGHT SHOULDER'];
			if (dir === 'east') {
				// edge-on: no wider than the edge share of its length
				expect(f.sprite.w).toBeLessThanOrEqual(Math.max(3, Math.round(STOW_BAKE.edge * 34)));
				continue;
			}
			// the top end rises above the shoulder by the `up` share, at most `upMax` of the body
			const up = Math.min(STOW_BAKE.up * 34, STOW_BAKE.upMax * 60);
			expect(Math.abs(f.at.y - (shoulder.y - up))).toBeLessThanOrEqual(2);
			// and sits just outside that shoulder, away from the back joint
			const side = Math.sign(shoulder.x - backJoint(facings[dir]!.points!).x);
			expect(Math.sign(center(f).x - shoulder.x) * side).toBeGreaterThanOrEqual(0);
		}
		// one size all around
		expect(new Set(Object.values(baked).map((f) => f!.sprite.h)).size).toBe(1);
		// from the front the far side shows: the drawn master mirrored
		expect([...baked.south!.sprite.data.slice(0, 4)]).toEqual([...master.data.slice(4, 8)]);
	});

	test('a left hand hangs it behind the other shoulder', async () => {
		const facings = await facingsOf('A'),
			master = drawSword(makeImg(2, 30), 0, 0, 30);
		const right = bakeStow(master, 'right', facings),
			left = bakeStow(master, 'left', facings);
		for (const dir of ['south', 'north'] as const) {
			const joint = backJoint(facings[dir]!.points!).x;
			expect(Math.sign(center(right[dir]!).x - joint)).toBe(
				-Math.sign(center(left[dir]!).x - joint)
			);
		}
	});

	test('a shield is wide: centered on the back joint from front and behind, its edge outside the back in profile', async () => {
		const facings = await facingsOf('B'),
			master = shield(27);
		expect(isWide(master)).toBe(true);
		const baked = bakeStow(master, 'left', facings);
		for (const dir of ['south', 'south-east', 'north-east', 'north'] as const) {
			const joint = backJoint(facings[dir]!.points!);
			// in a diagonal it sits toward the back: the viewer's left when the body faces right
			const turn = dir.endsWith('-east') ? STOW_BAKE.turn * 27 : 0;
			expect(Math.abs(center(baked[dir]!).x + turn - joint.x)).toBeLessThanOrEqual(1);
			expect(Math.abs(center(baked[dir]!).y - joint.y)).toBeLessThanOrEqual(1);
		}
		expect(baked.east!.sprite.w).toBe(Math.round(STOW_BAKE.wideEdge * 27));
		expect(baked.east!.sprite.h).toBe(27);
		// round corners, not a plank
		expect(area(crop(baked.east!.sprite, 0, 0, 1, 1))).toBe(0);
		expect(area(crop(baked.east!.sprite, 0, 1, 1, 1))).toBe(1);
		// a sword stowed too, centered on the back's edge, leaves the shield's rim in sight (west mirrors east)
		const blade = bakeStow(drawSword(makeImg(2, 34), 0, 0, 34), 'right', facings).east!;
		expect(blade.at.x - baked.east!.at.x).toBeGreaterThanOrEqual(2);
	});

	test('an item longer than the long share of the body leans until it fits, centered on the back joint', async () => {
		const facings = await facingsOf('A'),
			master = drawSword(makeImg(2, 60), 0, 0, 60);
		const baked = bakeStow(master, 'right', facings),
			north = baked.north!;
		expect(north.sprite.w).toBeGreaterThan(10);
		expect(north.sprite.h).toBeLessThan(60);
		const joint = backJoint(facings.north!.points!);
		expect(Math.abs(center(north).x - joint.x)).toBeLessThanOrEqual(1);
		// a right hand leans the top toward the right shoulder seen from behind
		const top = opaqueBox(crop(north.sprite, 0, 0, north.sprite.w, 2))!;
		expect(top.x0).toBeGreaterThan(north.sprite.w / 2);
		// profile keeps the same height
		expect(baked.east!.sprite.h).toBe(north.sprite.h);
	});

	test('a sword that would hang past the knees leans across the back instead; a shorter one hangs', async () => {
		const facings = await facingsOf('A'),
			bodyTop = opaqueBox(facings.north!.body)!.y0,
			bodyH = 46;
		// 0.75 of body A: hung from the shoulder its tip would reach the ankles
		const long = bakeStow(drawSword(makeImg(2, 35), 0, 0, 35), 'right', facings);
		const north = long.north!;
		expect(north.sprite.w).toBeGreaterThan(10);
		expect(north.at.y + north.sprite.h).toBeLessThanOrEqual(bodyTop + STOW_BAKE.drop * bodyH + 1);
		const joint = backJoint(facings.north!.points!);
		expect(Math.abs(center(north).x - joint.x)).toBeLessThanOrEqual(1);
		// at least the smallest lean, top toward the right shoulder from behind
		const top = opaqueBox(crop(north.sprite, 0, 0, north.sprite.w, 2))!;
		expect(top.x0).toBeGreaterThan(north.sprite.w / 2);
		expect(north.sprite.h).toBeLessThan(35 * Math.cos((STOW_BAKE.lean - 5) * (Math.PI / 180)) + 4);
		// 0.65 of the body fits above the drop row: it hangs straight
		const short = bakeStow(drawSword(makeImg(2, 30), 0, 0, 30), 'right', facings);
		expect(short.north!.sprite.w).toBe(2);
	});

	test('a kite or tower shield is wide by its mean row span; a crossguard or axe head is not', () => {
		const kite = makeImg(20, 40);
		for (let y = 0; y < 40; y++) {
			const half = y < 14 ? 10 : Math.max(1, Math.round(10 * (1 - (y - 14) / 26)));
			for (let x = 10 - half; x < 10 + half; x++) set(kite, x, y, WOOD);
		}
		expect(isWide(kite)).toBe(true);
		const tower = makeImg(20, 40);
		for (let y = 0; y < 40; y++) for (let x = 0; x < 20; x++) set(tower, x, y, WOOD);
		expect(isWide(tower)).toBe(true);
		// a sword with a 12 px crossguard and an axe with a 13 px head on a 30 px haft
		const sword = drawSword(makeImg(12, 34), 5, 0, 34);
		for (let x = 0; x < 12; x++) set(sword, x, 6, GRIP);
		expect(isWide(sword)).toBe(false);
		const axe = drawSword(makeImg(13, 30), 0, 0, 30);
		for (let y = 0; y < 10; y++) for (let x = 2; x < 13; x++) set(axe, x, y, EDGE);
		expect(isWide(axe)).toBe(false);
	});

	test('a rig without keypoints places it by the body outline', async () => {
		const joints = await facingsOf('A'),
			outline = await facingsOf('A', { joints: false }),
			master = drawSword(makeImg(2, 30), 0, 0, 30);
		const a = bakeStow(master, 'right', joints),
			b = bakeStow(master, 'right', outline);
		for (const dir of ['south', 'east', 'north'] as const) {
			expect(Math.abs(b[dir]!.at.x - a[dir]!.at.x)).toBeLessThanOrEqual(5);
			expect(Math.abs(b[dir]!.at.y - a[dir]!.at.y)).toBeLessThanOrEqual(5);
		}
	});

	test('rotation, resize and the edge view keep only the source colors', () => {
		const master = drawSword(makeImg(2, 40), 0, 0, 40);
		const colors = new Set(colorCounts([master]).keys());
		for (const im of [rotsprite(master, 37), resize(master, 3, 55), edgeView(shield(20), 3)])
			for (const c of colorCounts([im]).keys())
				expect(colors.has(c) || colorCounts([shield(20)]).has(c)).toBe(true);
	});
});

// ---------- source, plan and result ----------
async function project(slot: Slot, name: 'A' | 'B' = 'A'): Promise<Project> {
	const b = bench(name),
		W = b.rig.cell.w;
	const images = new Map<string, Img>();
	const put = async (im: Img) => {
		const h = await cellHash(im);
		images.set(h, im);
		return h;
	};
	const bodyCells: Record<string, (string | null)[]> = {},
		fg: Record<string, (string | null)[]> = {};
	for (const dir of b.rows) {
		bodyCells[dir] = [await put(crop(await b.sheet, 0, b.rows.indexOf(dir) * W, W, W))];
		fg[dir] = [await put(sword(W + 32, Math.round(W * 0.5)))];
	}
	const item = {
		id: 'blade',
		name: 'Blade',
		slot: slot.id,
		prompt: 'a steel blade',
		route: 'skeleton-pose',
		baseHash: b.rig.baseHash,
		materials: [],
		layers: [
			{
				id: 'main',
				role: 'fg',
				z: 150,
				cell: { w: W + 32, h: W + 32 },
				pivot: { x: W / 2 + 16, y: Math.round(W * 0.875) + 16 },
				cells: { default: fg }
			}
		]
	} as unknown as Item;
	const manifest = {
		rig: {
			...b.rig,
			pivot: { x: W / 2, y: Math.round(W * 0.875) },
			baseItem: 'body',
			animations: [{ id: 'default', cells: 1, loop: true, frames: [{ cell: 0 }] }]
		},
		slots: [{ id: 'body', z: 10, class: 'base' }, slot],
		materials: [],
		items: [
			{
				id: 'body',
				slot: 'body',
				layers: [{ id: 'main', role: 'fg', z: 10, cells: { default: bodyCells } }]
			},
			item
		]
	} as unknown as Manifest;
	return { manifest, images };
}
const held = { id: 'main_hand', z: 150, class: 'held', anchor: 'hand_r' } as const;

/** What a good call returns: the input canvas with the item drawn upright, `len` px, in the empty right panel. */
function drawn(plan: StowPlan, len: number, o: { shift?: number; speck?: boolean } = {}) {
	const out = stowCanvas(plan),
		x = plan.layout.w - Math.round(plan.layout.h / 2);
	drawSword(out, x, Math.round((plan.layout.h - len) / 2), len, o.shift ?? 4);
	if (o.speck) set(out, plan.layout.w - 2, 1, BLADE);
	return out;
}

describe('plan and request', () => {
	test('one Pro Flash text edit: the held art in the left panel, an empty right panel, priced by the canvas', async () => {
		const p = await project(held),
			src = stowSource(p, 'blade'),
			plan = planStow(src);
		expect(plan.reference).toBe('south');
		expect([plan.art.w, plan.art.h]).toEqual([2, 32]);
		expect(plan.layout).toEqual(masterLayout(plan.art));
		expect(plan.gens).toBe(proFlashImageGens(Math.max(plan.layout.w, plan.layout.h)));
		const canvas = stowCanvas(plan),
			box = opaqueBox(canvas)!;
		// the art sits in the left panel only
		expect(box.x1).toBeLessThan(plan.layout.w - plan.layout.h);
		const req = await stowRequest(src, plan, 7);
		expect(req.path).toBe('/edit-image-pro-flash');
		expect(req.body).toMatchObject({ method: 'text', seed: 7, no_background: true });
		expect((req.body as { description: string }).description).toBe(stowPrompt(src));
		expect(stowPrompt(src)).toContain('a steel blade');
		expect(stowPrompt(src)).toContain('hilt at the top');
	});

	test('a long description is cut; an item too long for the canvas is shown scaled down', () => {
		const prompt = stowPrompt({ item: { name: 'X', prompt: 'word '.repeat(100) } });
		expect(prompt.match(/\bword\b/g)!.length).toBeLessThanOrEqual(60);
		const long = masterLayout({ w: 20, h: 300 });
		expect(long.scale).toBeLessThan(1);
		expect(long.w).toBeLessThanOrEqual(256);
		expect(long.h).toBeLessThanOrEqual(256);
	});

	test('wide held art is shown smaller so the empty panel keeps its full side', () => {
		for (const ref of [
			{ w: 250, h: 20 },
			{ w: 200, h: 30 },
			{ w: 120, h: 120 }
		]) {
			const l = masterLayout(ref);
			expect(l.w).toBeLessThanOrEqual(256);
			// the art fits in the left panel and the right panel is a full square as long as the scaled item
			const left = l.w - l.h;
			expect(l.ref.x).toBeGreaterThanOrEqual(0);
			expect(l.ref.x + Math.round(ref.w * l.scale)).toBeLessThanOrEqual(left);
			expect(l.h).toBeGreaterThanOrEqual(Math.hypot(ref.w, ref.h) * l.scale);
		}
		expect(masterLayout({ w: 250, h: 20 }).scale).toBeLessThan(0.6);
	});

	test('no Standing art anywhere stops with a typed reason', async () => {
		const p = await project(held);
		const src = stowSource(p, 'blade');
		for (const f of Object.values(src.facings)) delete f!.held;
		expect(() => planStow(src)).toThrow(expect.objectContaining({ reason: 'noArt' }));
	});
});

describe('result', () => {
	test('the master is what changed in the right panel: the reference panel and far specks are dropped', async () => {
		const p = await project(held),
			plan = planStow(stowSource(p, 'blade'));
		const master = extractMaster(plan, drawn(plan, 34, { speck: true }))!;
		expect([master.w, master.h]).toEqual([2, 34]);
		// a result 1 px off in size is scaled back to the canvas sent, not thrown away
		const off = resize(drawn(plan, 34), plan.layout.w + 1, plan.layout.h - 1);
		expect(extractMaster(plan, off)!.h).toBeGreaterThanOrEqual(33);
		// nothing drawn: no master
		expect(extractMaster(plan, stowCanvas(plan))).toBeUndefined();
		// only the reference panel repainted: the held art is not taken for an upright look
		const canvas = stowCanvas(plan),
			ref = opaqueBox(canvas)!,
			repainted = makeImg(canvas.w, canvas.h);
		drawSword(repainted, ref.x0, ref.y0, ref.y1 - ref.y0 + 1, 6);
		expect(extractMaster(plan, repainted)).toBeUndefined();
		// a part kept close to the item stays
		const out = makeImg(10, 10);
		drawSword(out, 2, 0, 8);
		set(out, 6, 4, BLADE);
		expect(area(masterParts(out, makeImg(10, 10)))).toBe(17);
	});

	test('only a clear crossguard low on the master turns it hilt up; right ways up are never turned', () => {
		/** An item from its rows top to bottom: [how many, how wide]. */
		const item = (...parts: [number, number][]) => {
			const spans = parts.flatMap(([rows, width]) => Array<number>(rows).fill(width));
			const im = makeImg(Math.max(...spans), spans.length);
			for (const [y, width] of spans.entries())
				for (let x = 0; x < width; x++)
					set(im, Math.floor((im.w - width) / 2) + x, y, y < im.h / 2 ? GRIP : BLADE);
			return im;
		};
		const down = item([28, 5], [3, 11], [9, 3]),
			turned = hiltUp(down);
		expect(opaqueBox(crop(turned, 0, 9, 1, 3))).toBeDefined();
		// turned, not mirrored: the colors move to the other end too
		expect([...turned.data.subarray(5 * 4, 5 * 4 + 3)]).toEqual(BLADE);
		const upright = {
			sword: item([9, 3], [3, 11], [28, 5]),
			'dagger with a long grip': item([2, 3], [8, 2], [2, 8], [6, 3]),
			'sword with a broad tip': item([8, 3], [2, 7], [16, 4], [12, 7], [2, 3]),
			'spear with a counterweight': item([5, 3], [41, 2], [4, 5]),
			'staff with a shod foot': item([50, 2], [4, 4]),
			'cleaver with a long handle': item([18, 3], [12, 9]),
			mace: item([9, 9], [19, 3], [2, 4]),
			'double-headed axe': item([7, 10], [26, 3], [7, 10]),
			'plain blade': item([40, 4]),
			shield: shield(30)
		};
		for (const [name, im] of Object.entries(upright)) expect(hiltUp(im), name).toBe(im);
	});

	test('an item drawn upright over the reference is the master; a sword left undrawn is not', () => {
		// a broad slanted sword, whose rows are as wide as a shield's, and one held upright with its grip hidden by the hand
		const broad = makeImg(5, 24),
			gripped = drawSword(makeImg(2, 24), 0, 0, 24);
		for (let x = 0; x < 5; x++) for (let y = 0; y < 24; y++) set(broad, x, y, BLADE);
		for (let y = 2; y < 8; y++) gripped.data.fill(0, y * 8, y * 8 + 8);
		const slanted = rotsprite(broad, 45);
		expect(isWide(slanted)).toBe(true);
		for (const art of [slanted, gripped]) {
			const plan = { layout: masterLayout(art), art },
				sent = stowCanvas(plan),
				ref = opaqueBox(sent)!;
			expect(extractMaster(plan, sent)).toBeUndefined();
			const out = makeImg(sent.w, sent.h);
			drawSword(out, Math.round((ref.x0 + ref.x1) / 2), ref.y0, 24, 4);
			const master = extractMaster(plan, out)!;
			expect([master.w, master.h]).toEqual([2, 24]);
			// the same item still cut by the hand, or only part of it, is not a whole one
			const cut = { ...out, data: out.data.slice() };
			cut.data.fill(0, (ref.y0 + 9) * out.w * 4, (ref.y0 + 12) * out.w * 4);
			expect(extractMaster(plan, cut)).toBeUndefined();
			const half = { ...out, data: out.data.slice() };
			half.data.fill(0, (ref.y0 + 14) * out.w * 4);
			expect(extractMaster(plan, half)).toBeUndefined();
		}
	});

	test('a shield left undrawn uses its held art, at full size', async () => {
		const face = shield(26),
			plan = { layout: masterLayout(face), art: face };
		const master = extractMaster(plan, stowCanvas(plan))!;
		expect([...master.data]).toEqual([...face.data]);
		const big = shield(200),
			scaled = { layout: masterLayout(big), art: big };
		expect(scaled.layout.scale).toBeLessThan(1);
		expect(Math.abs(extractMaster(scaled, stowCanvas(scaled))!.h - 200)).toBeLessThanOrEqual(2);
	});

	test('a speck or half an item beside the reference is never the master', () => {
		const at = (art: Img) => {
			const plan = { layout: masterLayout(art), art };
			return { plan, out: stowCanvas(plan), x: plan.layout.w - Math.round(plan.layout.h / 2) };
		};
		// undrawn plus a speck: a shield keeps its held art, a slanted sword has no look
		const face = shield(26),
			round = at(face);
		set(round.out, round.plan.layout.w - 2, 1, BLADE);
		expect([...extractMaster(round.plan, round.out)!.data]).toEqual([...face.data]);
		const slanted = rotsprite(drawSword(makeImg(2, 34), 0, 0, 34), 45),
			blade = at(slanted);
		set(blade.out, blade.x, 5, BLADE);
		expect(extractMaster(blade.plan, blade.out)).toBeUndefined();
		// half the sword
		const half = at(slanted);
		drawSword(half.out, half.x, 3, 17);
		expect(extractMaster(half.plan, half.out)).toBeUndefined();
		// a whole item drawn over the reference wins over a speck beside it
		const over = at(slanted),
			ref = opaqueBox(over.out)!;
		over.out.data.fill(0);
		drawSword(over.out, (ref.x0 + ref.x1) >> 1, 3, 34, 4);
		set(over.out, over.plan.layout.w - 2, 1, BLADE);
		const master = extractMaster(over.plan, over.out)!;
		expect([master.w, master.h]).toEqual([2, 34]);
	});

	test('a reference panel kept but lightly repainted is not taken for the master', async () => {
		const p = await project(held),
			plan = planStow(stowSource(p, 'blade'));
		// the left panel comes back re-shaded (larger than the new item), the item is drawn in the right panel
		const out = makeImg(plan.layout.w, plan.layout.h),
			canvas = stowCanvas(plan),
			ref = opaqueBox(canvas)!;
		drawSword(out, ref.x0, ref.y0, ref.y1 - ref.y0 + 1, 6);
		drawSword(out, plan.layout.w - 20, 10, 24, 4);
		const master = extractMaster(plan, out)!;
		expect(master.h).toBe(24);
	});

	test('finishStow snaps, bakes every facing on the held pad and records what it produced', async () => {
		const p = await project(held, 'B'),
			src = stowSource(p, 'blade'),
			plan = planStow(src);
		const r = await finishStow(src, plan, {
			image: drawn(plan, 42),
			provenance: { endpoint: '/edit-image-pro-flash', produced: [] } as never
		});
		const dirs = Object.keys(src.facings);
		expect(dirs).toEqual(['south', 'east', 'north', 'south-east', 'north-east']);
		expect(Object.keys(r.stow!.layer.cells!.default)).toEqual(dirs);
		expect(r.stow!.checks).toBeUndefined();
		expect(r.stow!.outer).toBeUndefined();
		expect(r.stow!.layer).toMatchObject({
			id: 'stow',
			z: 150,
			cell: { w: 112, h: 112 },
			pivot: { x: src.pivot.x + 16, y: src.pivot.y + 16 }
		});
		expect(r.stow!.provenance[0].produced).toEqual(dirs.map((dir) => `default/${dir}/0`));
		// every stored px is a held color, so material ramps recolor all of it
		const colors = new Set(heldPalette(src));
		for (const im of r.images.values()) {
			expect(await cellHash(im)).toBeDefined();
			for (const c of colorCounts([im]).keys()) expect(colors.has(c)).toBe(true);
		}
	});

	test('a master drawn at the wrong size is scaled to the held length and flagged in every facing', async () => {
		const p = await project(held),
			src = stowSource(p, 'blade'),
			plan = planStow(src);
		const r = await finishStow(src, plan, { image: drawn(plan, 20) });
		for (const dir of ['south', 'east', 'north'] as const)
			expect(r.stow!.checks?.[dir]).toContain('length');
		expect(r.metrics.north!.length).toBeCloseTo(Math.round(32 * 1.05), -0.5);
	});

	test('a wide master is marked outer; a far-off color flags palette and still snaps', async () => {
		const p = await project(held, 'B'),
			src = stowSource(p, 'blade'),
			plan = planStow(src);
		const out = stowCanvas(plan),
			face = shield(30);
		for (let y = 0; y < 30; y++)
			for (let x = 0; x < 30; x++) {
				const i = (y * 30 + x) * 4;
				if (face.data[i + 3]) set(out, plan.layout.w - 40 + x, 5 + y, [0, 200, 0]);
			}
		const r = await finishStow(src, plan, { image: out });
		expect(r.stow!.outer).toBe(true);
		expect(r.stow!.checks?.north).toContain('palette');
	});

	test('an item that sticks out of the cell grows the pad; px cut at the frame flag it', async () => {
		const p = await project(held),
			src = stowSource(p, 'blade'),
			plan = planStow(src);
		const big = { ...plan, layout: { ...plan.layout, w: 200, h: 200 } };
		// a held staff as long as the drawn one, so it is not scaled back to size
		const facings = Object.fromEntries(
			Object.entries(src.facings).map(([dir, f]) => [dir, { ...f!, held: sword(200, 170) }])
		);
		const r = await finishStow({ ...src, heldPad: 0, facings }, big, {
			image: drawSword(stowCanvas(big), 150, 10, 180)
		});
		expect(r.stow!.layer.cell!.w).toBeGreaterThan(64);
		expect(r.stow!.layer.cell!.w).toBeLessThanOrEqual(256);
		expect(r.stow!.checks).toBeUndefined();
		expect(
			stowChecks('north', makeImg(4, 4), { heldLength: 0, snapError: 0, clipped: 3 }).checks
		).toEqual(['frame']);
	});

	test('no usable result: no stowed look', async () => {
		const p = await project(held),
			src = stowSource(p, 'blade'),
			plan = planStow(src);
		const r = await finishStow(src, plan, {});
		expect(r.stow).toBeUndefined();
		expect(r.images.size).toBe(0);
	});

	test('an unpadded held item still gets a small pad for joint follow', async () => {
		const p = await project(held),
			src = stowSource(p, 'blade'),
			plan = planStow(src);
		const r = await finishStow({ ...src, heldPad: 0 }, plan, { image: drawn(plan, 34) });
		expect(r.stow!.layer.cell).toEqual({ w: 64 + 8, h: 64 + 8 });
	});

	test('checks: a detached speck is flagged and kept; length skips profile views', () => {
		const im = makeImg(20, 40);
		drawSword(im, 2, 0, 30);
		set(im, 15, 38, BLADE);
		const north = stowChecks('north', im, { heldLength: 34, snapError: 0, clipped: 0 });
		expect(north.checks).toEqual(['detached']);
		expect(north.metrics.detached).toBe(1);
		expect(stowChecks('north', im, { heldLength: 60, snapError: 0, clipped: 0 }).checks).toContain(
			'length'
		);
		expect(
			stowChecks('east', im, { heldLength: 60, snapError: 0, clipped: 0 }).checks
		).not.toContain('length');
	});

	test('snap and detachment helpers', () => {
		const im = makeImg(4, 1);
		set(im, 0, 0, [10, 10, 10]);
		set(im, 3, 0, [250, 0, 0]);
		const { image, meanError } = snapToPalette(im, [0x000000, 0xff0000]);
		expect([...image.data.slice(0, 4)]).toEqual([0, 0, 0, 255]);
		expect([...image.data.slice(12, 16)]).toEqual([255, 0, 0, 255]);
		expect(meanError).toBeCloseTo((Math.hypot(10, 10, 10) + 5) / 2);
		expect(detachedPx(im, 2)).toBe(0); // gap of 2 px: joined
		expect(detachedPx(im, 1)).toBe(1);
		expect(axisExtent(drawSword(makeImg(4, 20), 0, 0, 20)).length).toBe(20);
	});
});

describe('source and run', () => {
	test('a custom held category in the left hand stows by its hand side, with the held pad and keypoints', async () => {
		const p = await project({ id: 'custom_torch', z: 150, class: 'held', anchor: 'hand_l' });
		const src = stowSource(p, 'blade');
		expect(src.hand).toBe('left');
		expect(src.heldPad).toBe(16);
		expect(Object.keys(src.facings)).toEqual(['south', 'east', 'north']);
		expect(src.facings.north!.points!.NECK).toBeDefined();
		expect(src.facings.south!.held!.w).toBe(96);
		// a canvas not grown evenly has no shared pad
		p.manifest.items[1].layers[0].pivot = { x: 40, y: 80 };
		expect(stowSource(p, 'blade').heldPad).toBe(0);
	});

	test('worn, unfitted and stale items are refused with typed reasons; an existing stowed look keeps its target', async () => {
		const worn = await project({ id: 'hat', z: 120, class: 'worn' });
		expect(() => stowSource(worn, 'blade')).toThrow(expect.objectContaining({ reason: 'notHeld' }));
		const p = await project(held);
		const blade = p.manifest.items[1];
		blade.unfitted = [];
		expect(() => stowSource(p, 'blade')).toThrow(expect.objectContaining({ reason: 'unfitted' }));
		delete blade.unfitted;
		blade.baseHash = 'sha256:other';
		expect(() => stowSource(p, 'blade')).toThrow(expect.objectContaining({ reason: 'stale' }));
		blade.baseHash = p.manifest.rig.baseHash;
		blade.stow = { target: 'constructor' as never, layer: blade.layers[0], provenance: [] };
		expect(stowSource(p, 'blade').target).toBe('back');
	});

	/** The queue mocked to return a drawn master; `o.blob` false loses the result from storage, `o.after` runs once
	 *  the call is queued (a cancel, say). */
	function mockQueue(plan: StowPlan, o: { blob?: boolean; after?: () => void } = {}) {
		const enqueue = vi.mocked(queue.enqueue),
			settled = vi.mocked(queue.settled),
			getBlob = vi.mocked(db.getBlob);
		for (const fn of [enqueue, settled, getBlob]) fn.mockReset();
		let rec: JobRec & { png: Uint8Array };
		enqueue.mockImplementation(async (req, meta) => {
			rec = {
				id: 'r0',
				label: meta?.label ?? '',
				method: 'POST',
				endpoint: (req as { path: string }).path,
				params: { seed: (req.body as { seed: number }).seed },
				requestHash: 'abc',
				state: 'done',
				createdAt: 0,
				gens: plan.gens,
				usd: 0,
				jobs: [
					{
						id: 'job',
						status: 'completed',
						done: true,
						results: [{ label: 'image/0', sha: 'sha0' }]
					}
				],
				png: await encodePngBytes(drawn(plan, 34))
			} as unknown as JobRec & { png: Uint8Array };
			o.after?.();
			return rec;
		});
		settled.mockImplementation(async () => rec);
		getBlob.mockImplementation(async () =>
			o.blob === false
				? undefined
				: new Blob([rec.png as Uint8Array<ArrayBuffer>], { type: 'image/png' })
		);
		return { enqueue, settled };
	}

	test('generateStow sends one call through the queue and builds the stowed look from it', async () => {
		const p = await project(held);
		const plan = planStow(stowSource(p, 'blade'));
		const { enqueue } = mockQueue(plan);
		const r = await generateStow(p, 'blade', { seed: 5 });
		expect(enqueue).toHaveBeenCalledTimes(1);
		expect(enqueue.mock.calls[0][1]).toMatchObject({
			// Its own scope per order: the request hash alone can repeat.
			activityScope: expect.stringMatching(/^stow:[0-9a-f-]{36}$/),
			minimumTier: 1,
			title: { key: 'activity.titleStowCall', vars: { name: 'Blade' } }
		});
		expect(r.canceled).toBeUndefined();
		expect(r.plan.gens).toBe(plan.gens);
		expect(r.stow!.from).toMatchObject({ dir: 'south' });
		expect(r.stow!.provenance).toEqual([
			expect.objectContaining({
				endpoint: '/edit-image-pro-flash',
				seed: 5,
				produced: ['default/south/0', 'default/east/0', 'default/north/0']
			})
		]);

		// an edited facing is checked again on its saved pixels
		p.manifest.items[1].stow = r.stow;
		for (const [hash, im] of r.images) p.images.set(hash, im);
		for (const dir of ['south', 'east', 'north'] as const)
			expect(recheckStow(p, 'blade', dir)).toEqual(r.stow!.checks?.[dir] ?? []);
		const north = p.images.get(r.stow!.layer.cells!.default.north![0]!)!;
		const edited = { ...north, data: north.data.slice() };
		set(edited, 1, 1, BLADE);
		const hash = await cellHash(edited);
		p.images.set(hash, edited);
		r.stow!.layer.cells!.default.north = [hash];
		expect(recheckStow(p, 'blade', 'north')).toContain('detached');
		expect(recheckStow(p, 'blade', 'west')).toBeUndefined();
	});

	test('canceled once queued, the paid result is still collected and returned', async () => {
		const p = await project(held);
		const plan = planStow(stowSource(p, 'blade'));
		const cancel = new AbortController();
		const { enqueue, settled } = mockQueue(plan, { after: () => cancel.abort() });
		const r = await generateStow(p, 'blade', { seed: 5, signal: cancel.signal });
		expect(enqueue).toHaveBeenCalledTimes(1);
		expect(settled).toHaveBeenCalledWith('r0');
		expect(r.canceled).toBe(true);
		expect(r.stow).toBeDefined();
	});

	test('a drawing sent before a reload is finished from its ledger record, whatever the item is now', async () => {
		const p = await project(held);
		const plan = planStow(stowSource(p, 'blade'));
		const { enqueue, settled } = mockQueue(plan);
		let ticket: StowTicket | undefined;
		const live = await generateStow(p, 'blade', {
			seed: 5,
			keep: async (kept) => {
				expect(enqueue).not.toHaveBeenCalled();
				ticket = kept;
			}
		});
		const rec = { ...(await settled('r0')), inputs: ['input'] };
		const result = vi.mocked(db.getBlob).getMockImplementation()!;
		const canvas = new Blob([(await encodePngBytes(stowCanvas(plan))) as Uint8Array<ArrayBuffer>]);
		vi.mocked(db.getBlob).mockImplementation(async (sha) =>
			sha === 'input' ? canvas : result(sha)
		);
		expect((await finishSentStow(p, 'blade', ticket!, rec)).stow).toEqual(live.stow);
		// The held art changed meanwhile: the look still comes from the canvas that was sent, and is flagged by `from`.
		const art = p.manifest.items[1].layers[0].cells!.default.south!,
			full = p.images.get(art[0]!)!,
			shorter = { ...full, data: full.data.slice() };
		shorter.data.fill(0, 0, (full.h >> 1) * full.w * 4);
		const hash = await cellHash(shorter);
		p.images.set(hash, shorter);
		p.manifest.items[1].layers[0].cells!.default.south = [hash];
		expect(planStow(stowSource(p, 'blade')).layout).not.toEqual(plan.layout);
		const late = await finishSentStow(p, 'blade', ticket!, rec);
		expect(late.stow!.from).toEqual(live.stow!.from);
		expect(late.stow!.layer.cells).toEqual(live.stow!.layer.cells);
		expect(enqueue).toHaveBeenCalledTimes(1);
	});

	test('a result missing from storage gives no stowed look, and nothing is resent', async () => {
		const p = await project(held);
		const plan = planStow(stowSource(p, 'blade'));
		const { enqueue } = mockQueue(plan, { blob: false });
		const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const r = await generateStow(p, 'blade', { seed: 5 });
		expect(enqueue).toHaveBeenCalledTimes(1);
		expect(r.stow).toBeUndefined();
		expect(error).toHaveBeenCalledWith('stow', expect.stringContaining('sha0'));
		error.mockRestore();
	});
});
