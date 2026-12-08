import { readFileSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';
import {
	axisExtent,
	detachedPx,
	finishStow,
	generateStow,
	heldPalette,
	planStow,
	recheckStow,
	snapToPalette,
	splitStow,
	stowCanvas,
	stowChecks,
	stowPrompt,
	stowReference,
	stowRequest,
	stowSource,
	type StowCall,
	type StowSource
} from '../../src/lib/items/stow-generate.ts';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import { decodePngBytes, encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { toChroma } from '../../src/lib/image/chroma.ts';
import { opaqueBox } from '../../src/lib/rig/normalize.ts';
import { cellHash, type DirectionName, type Keypoint } from '../../src/lib/rig/rig.ts';
import { STOW_TARGETS } from '../../src/lib/compose/stow.ts';
import { over } from '../../src/lib/compose/compose.ts';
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

// ---------- bench bodies (app/test/fixtures/bench): A 48 px in 64, B 60 px in 80 with 8 directions, N 121 px in 160 ----------
interface Bench {
	rig: {
		cell: { w: number; h: number };
		directions: { id: DirectionName; mirrorOf?: DirectionName }[];
		rest: Record<string, { keypoints: Keypoint[] }>;
	};
	rows: DirectionName[];
}
const FIX = new URL('../fixtures/bench/', import.meta.url);
const bench = (name: string) => {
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
const BLADE = [190, 192, 200],
	EDGE = [120, 122, 134],
	GRIP = [104, 62, 30];
/** A straight sword on the held canvas (vertical, `len` px), three colors. */
function sword(size: number, len: number) {
	const im = makeImg(size, size),
		x = Math.round(size * 0.7),
		y0 = Math.round(size * 0.25);
	for (let i = 0; i < len; i++) {
		set(im, x, y0 + i, i < 6 ? GRIP : BLADE);
		set(im, x + 1, y0 + i, i < 6 ? GRIP : EDGE);
	}
	return im;
}
async function source(
	name: 'A' | 'B' | 'N',
	hand: 'left' | 'right' = 'right'
): Promise<StowSource> {
	const b = await bench(name),
		{ w, h } = b.rig.cell,
		pad = Math.max(0, Math.min(16, Math.floor((256 - w) / 2)));
	const held = sword(w + 2 * pad, Math.round(b.rig.cell.h * 0.5));
	const facings: StowSource['facings'] = {};
	for (const dir of b.rows) {
		const neck = b.rig.rest[dir].keypoints.find((k) => k.label === 'NECK')!;
		facings[dir] = {
			standing: 'default',
			body: crop(await b.sheet, 0, b.rows.indexOf(dir) * h, w, h),
			neck: { x: neck.x * w, y: neck.y * h },
			held
		};
	}
	return {
		itemId: 'sword',
		item: { name: 'Sword', prompt: 'a straight steel sword with a brown leather grip' },
		slot: {
			id: 'main_hand',
			z: 150,
			bgZ: 1,
			class: 'held',
			anchor: hand === 'right' ? 'hand_r' : 'hand_l'
		},
		hand,
		target: 'back',
		key: 'green',
		cell: b.rig.cell,
		frame: {
			cell: { w: w + 2 * pad, h: h + 2 * pad },
			pivot: { x: 32 + pad, y: 56 + pad },
			size: { w: w + 2 * pad, h: h + 2 * pad },
			offset: { x: pad, y: pad },
			z: 150
		},
		facings
	};
}
const shifted = (c: number[], d: number) => c.map((v) => Math.min(255, v + d));
/** Paint cell-space px of one facing into the call's canvas (what a model drew there). */
function paint(canvas: Img, call: StowCall, dir: DirectionName, px: [number, number, number[]][]) {
	const i = call.dirs.indexOf(dir);
	for (const [x, y, c] of px) {
		const cx = x - call.x[dir]!;
		if (cx >= 0 && cx < call.window) set(canvas, i * call.window + cx, y, c);
	}
}
/** A stowed sword drawn per facing the way the route should: diagonal over the back, hilt behind the hand's shoulder. */
function stowedSword(
	src: StowSource,
	dir: DirectionName,
	len: number,
	o: { side?: 1 | -1; colorShift?: number } = {}
) {
	const f = src.facings[dir]!,
		n = f.neck!;
	const front = dir.startsWith('south'),
		right = src.hand === 'right';
	// screen side of the top end: viewer's left for the right shoulder from the front, mirrored from behind
	const s =
		(o.side ?? 1) *
		(dir === 'east' ? -1 : dir === 'west' ? 1 : (front ? -1 : 1) * (right ? 1 : -1));
	// a front view shows only the hilt; sizes scale with the frame, as a real body's do
	const scale = src.cell.h / 64,
		grip = Math.round(9 * scale),
		thick = Math.max(2, Math.round(2 * scale));
	const x0 = Math.round(n.x + s * 6 * scale),
		y0 = Math.round(n.y - 4 * scale);
	const shift = o.colorShift ?? 6;
	const px: [number, number, number[]][] = [];
	const count = front ? Math.min(len, grip) : len;
	for (let i = 0; i < count; i++)
		for (let t = 0; t < thick; t++)
			px.push([
				x0 - s * Math.round(i * 0.5) + t,
				y0 + i,
				shifted(i < grip ? GRIP : t ? EDGE : BLADE, shift)
			]);
	return px;
}

describe('canvas packing', () => {
	test.each([
		['A', [['south', 'east', 'north']], [6]],
		[
			'B',
			[
				['south', 'east', 'north'],
				['south-east', 'north-east']
			],
			[6, 5]
		],
		['N', [['south', 'east', 'north']], [9]]
	] as const)(
		'body %s packs at most three drawn facings per native canvas',
		async (name, groups, gens) => {
			const src = await source(name),
				plan = planStow(src);
			expect(plan.calls.map((c) => c.dirs)).toEqual(groups);
			expect(plan.calls.map((c) => c.gens)).toEqual(gens);
			for (const call of plan.calls) {
				expect(call.w % 4 || call.h % 4).toBe(0);
				expect(call.w).toBeLessThanOrEqual(256);
				expect(call.w).toBeGreaterThanOrEqual(32);
				expect(call.h).toBe(src.cell.h);
				expect(call.w).toBe(call.dirs.length * call.window + call.panel);
				// every body fits its window, with the sidecar right of the windows
				for (const dir of call.dirs) {
					const box = opaqueBox(src.facings[dir]!.body)!;
					expect(box.x0).toBeGreaterThanOrEqual(call.x[dir]!);
					expect(box.x1).toBeLessThan(call.x[dir]! + call.window);
				}
				expect(call.ref.x).toBeGreaterThanOrEqual(call.dirs.length * call.window);
			}
		}
	);

	test.each(['A', 'B', 'N'] as const)(
		'body %s: a result equal to the input splits back to the chroma cells',
		async (name) => {
			const src = await source(name),
				plan = planStow(src);
			for (const call of plan.calls) {
				const canvas = stowCanvas(src, call);
				// the sidecar shows the held art on the right
				const ref = crop(canvas, call.dirs.length * call.window, 0, call.panel, call.h);
				expect(opaqueBox(ref)).not.toBeNull();
				const cells = splitStow(src, call, canvas);
				for (const dir of call.dirs)
					expect(cells[dir]!.data).toEqual(toChroma(src.facings[dir]!.body, 'green').data);
			}
		}
	);

	test('a frame height off the 4 px steps pads the canvas below and splits back to the frame', async () => {
		const src = await source('A');
		const tall = { ...src.cell, h: src.cell.h + 2 };
		for (const facing of Object.values(src.facings)) {
			const body = makeImg(tall.w, tall.h);
			over(body, facing!.body);
			facing!.body = body;
		}
		const plan = planStow({ ...src, cell: tall });
		for (const call of plan.calls) {
			expect(call.h).toBe(tall.h + 2);
			const canvas = stowCanvas({ ...src, cell: tall }, call);
			// the padding rows are transparent; the frame splits back unchanged
			expect(canvas.data.subarray(tall.h * call.w * 4).some((v) => v > 0)).toBe(false);
			const cells = splitStow({ ...src, cell: tall }, call, canvas);
			for (const dir of call.dirs)
				expect(cells[dir]!.data).toEqual(toChroma(src.facings[dir]!.body, 'green').data);
		}
	});

	test('the request is a Pro Flash text edit with no background', async () => {
		const src = await source('A'),
			[call] = planStow(src).calls;
		const req = await stowRequest(src, call, 7);
		expect(req).toMatchObject({
			method: 'POST',
			path: '/edit-image-pro-flash',
			body: {
				method: 'text',
				no_background: true,
				seed: 7,
				image: { type: 'base64', format: 'png' }
			}
		});
		const sent = await decodePngBytes(
			Uint8Array.from(atob((req.body as { image: { base64: string } }).image.base64), (c) =>
				c.charCodeAt(0)
			)
		);
		expect([sent.w, sent.h]).toEqual([call.w, call.h]);
	});
});

describe('prompt', () => {
	test('right hand: the winning wording with the right shoulder, per packed facing', async () => {
		const src = await source('A'),
			text = stowPrompt(src, ['south', 'east', 'north']);
		expect(text).toContain(
			'The first three panels show the same pixel-art character facing the viewer, in side view facing right, and seen from behind.'
		);
		expect(text).toContain(
			'The last panel (far right) shows the item: a straight steel sword with a brown leather grip.'
		);
		expect(text).toContain(`Put it ${STOW_TARGETS.back.placement.right}.`);
		expect(text).toContain(
			"only its top end peeks out above the right shoulder, on the viewer's left."
		);
		expect(text).toContain("top end over the right shoulder on the viewer's right.");
		expect(text).toContain('The bright green mannequin color is a chroma key.');
		expect(text).not.toContain('against the back'); // the only wording the content filter refused (live-tests-2)
		expect(text.length).toBeLessThanOrEqual(2000);
	});

	test('left hand: the left shoulder and the shield wording', async () => {
		const src = await source('B', 'left'),
			text = stowPrompt(src, ['south-east', 'north-east']);
		expect(text).toContain(
			'The first two panels show the same pixel-art character three-quarter front facing right and three-quarter back facing right.'
		);
		expect(text).toContain(`Put it ${STOW_TARGETS.back.placement.left}.`);
		expect(text).toContain("above the left shoulder, on the viewer's right.");
		expect(text).toContain("top end above the left shoulder on the viewer's left.");
	});

	test('a long description is cut, and a magenta key is named', async () => {
		const src = { ...(await source('A')), key: 'magenta' as const };
		src.item = { name: 'Sword', prompt: 'word '.repeat(400) };
		const text = stowPrompt(src, ['north']);
		expect(text).toContain('The first panel shows a pixel-art character seen from behind.');
		expect(text).toContain('The magenta mannequin color');
		expect(text.length).toBeLessThanOrEqual(2000);
	});
});

describe('estimate', () => {
	// GET /pro-flash/cost, 2026-12-08 (docs/research/2026-12-07-weapon-holstering/live-tests-2/quotes.json)
	const quotes = JSON.parse(
		readFileSync(
			new URL(
				'../../../docs/research/2026-12-07-weapon-holstering/live-tests-2/quotes.json',
				import.meta.url
			),
			'utf8'
		)
	).cost as Record<string, number>;
	test.each([
		['A', 6],
		['B', 11],
		['N', 9]
	] as const)('body %s costs %i generations, as live-tests-2 priced it', async (name, gens) => {
		const plan = planStow(await source(name));
		expect(plan.gens).toBe(gens);
		// the quote steps agree with PixelLab's own quotes for the same longest side
		for (const call of plan.calls) {
			const side = Math.max(call.w, call.h);
			const same = Object.entries(quotes).find(
				([k]) => k.startsWith('edit ') && Math.max(...k.slice(5).split('x').map(Number)) === side
			);
			if (same) expect(call.gens).toBe(same[1]);
		}
	});
});

describe('extraction, snap and checks', () => {
	async function run(
		src: StowSource,
		draw: (dir: DirectionName) => [number, number, number[]][],
		fail: number[] = []
	) {
		const plan = planStow(src);
		const results = plan.calls.map((call, k) => {
			if (fail.includes(k)) return {};
			const canvas = stowCanvas(src, call);
			for (const dir of call.dirs) paint(canvas, call, dir, draw(dir));
			return { image: canvas };
		});
		return { plan, ...(await finishStow(src, plan, results)) };
	}
	const len = (src: StowSource) => axisExtent(src.facings.south!.held!).length;

	test.each(['A', 'B', 'N'] as const)(
		'body %s: every facing lands snapped to the held colors, with no flags',
		async (name) => {
			const src = await source(name),
				r = await run(src, (dir) => stowedSword(src, dir, Math.round(len(src))));
			const drawn = Object.keys(src.facings);
			expect(r.missing).toEqual([]);
			expect(r.stow?.target).toBe('back');
			expect(r.stow?.layer).toMatchObject({
				id: 'stow',
				role: 'stow_back',
				cell: src.frame.cell,
				pivot: src.frame.pivot
			});
			expect(Object.keys(r.stow!.layer.cells!.default)).toEqual(expect.arrayContaining(drawn));
			expect(r.stow?.checks).toBeUndefined();
			const palette = new Set(heldPalette(src));
			for (const dir of drawn) {
				const hash = r.stow!.layer.cells!.default[dir as DirectionName]![0]!,
					im = r.images.get(hash)!;
				expect([im.w, im.h]).toEqual([src.frame.cell!.w, src.frame.cell!.h]);
				expect(await cellHash(im)).toBe(hash);
				// recolor maps exact held colors, so every stowed px must be one
				let px = 0;
				for (let i = 0; i < im.data.length; i += 4)
					if (im.data[i + 3]) {
						px++;
						expect(palette.has((im.data[i] << 16) | (im.data[i + 1] << 8) | im.data[i + 2])).toBe(
							true
						);
					}
				expect(px).toBeGreaterThan(0);
				expect(r.metrics[dir as DirectionName]!.snapError).toBeGreaterThan(0);
			}
		}
	);

	test('the hilt on the wrong shoulder flags side', async () => {
		const src = await source('A'),
			r = await run(src, (dir) =>
				stowedSword(src, dir, len(src), { side: dir === 'north' ? -1 : 1 })
			);
		expect(r.stow?.checks).toEqual({ north: ['side'] });
	});

	test('a left-hand placement skips the side check (it may sit centered, like a shield)', async () => {
		const src = await source('A', 'left'),
			r = await run(src, (dir) => stowedSword(src, dir, len(src)));
		expect(r.stow?.checks).toBeUndefined();
		const either = await run(src, (dir) => stowedSword({ ...src, hand: 'right' }, dir, len(src)));
		expect(either.stow?.checks).toBeUndefined();
		expect(either.metrics.north!.topEndVsNeck).toBeDefined();
	});

	test('a detached speck is flagged and kept', async () => {
		const src = await source('A');
		const speck = (dir: DirectionName): [number, number, number[]][] =>
			dir === 'north'
				? [
						[Math.round(src.facings.north!.neck!.x) + 12, 50, BLADE],
						[Math.round(src.facings.north!.neck!.x) + 13, 50, BLADE]
					]
				: [];
		const r = await run(src, (dir) => [...stowedSword(src, dir, len(src)), ...speck(dir)]);
		expect(r.stow?.checks).toEqual({ north: ['detached'] });
		expect(r.metrics.north!.detached).toBe(2);
	});

	test('a speck-sized stowed look is flagged small, scaled by the body', async () => {
		const src = await source('N'),
			n = src.facings.south!.neck!;
		const r = await run(src, (dir) =>
			dir === 'south'
				? [
						[Math.round(n.x) - 6, Math.round(n.y) - 4, GRIP],
						[Math.round(n.x) - 5, Math.round(n.y) - 4, GRIP]
					]
				: stowedSword(src, dir, len(src))
		);
		expect(r.stow?.checks?.south).toEqual(['small']);
	});

	test('a back view much shorter than the held item flags length', async () => {
		const src = await source('A'),
			r = await run(src, (dir) =>
				stowedSword(src, dir, dir === 'north' ? Math.round(len(src) * 0.5) : len(src))
			);
		expect(r.stow?.checks).toEqual({ north: ['length'] });
	});

	test('colors far from the held palette flag palette, and still snap', async () => {
		const src = await source('A'),
			r = await run(src, (dir) =>
				stowedSword(src, dir, len(src), { colorShift: dir === 'east' ? 40 : 6 })
			);
		expect(r.stow?.checks).toEqual({ east: ['palette'] });
		expect(r.metrics.east!.snapError).toBeGreaterThan(20);
	});

	test('a failed call leaves its facings without cells; the other call still lands', async () => {
		const src = await source('B'),
			r = await run(src, (dir) => stowedSword(src, dir, len(src)), [1]);
		expect(r.missing).toEqual(['south-east', 'north-east']);
		expect(Object.keys(r.stow!.layer.cells!.default).sort()).toEqual(['east', 'north', 'south']);
	});

	test('an unchanged result is a failed facing, and nothing at all gives no stowed look', async () => {
		const src = await source('A'),
			r = await run(src, () => []);
		expect(r.stow).toBeUndefined();
		expect(r.missing).toEqual(['south', 'east', 'north']);
		expect(r.images.size).toBe(0);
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
	});
});

describe('checks on the live-tests-2 layers (recorded responses)', () => {
	const LIVE = new URL(
		'../../../docs/research/2026-12-07-weapon-holstering/live-tests-2/',
		import.meta.url
	);
	const layer = async (name: string) =>
		decodePngBytes(new Uint8Array(readFileSync(new URL(name, LIVE))));
	/** The held art the call showed: body A's real sword is thin (2 to 4 px across); B and N used the H-* Pixen art. */
	const heldOf = async (id: string) => {
		const kind = /^F[BN]s-(\w+?)2?$/.exec(id)?.[1];
		if (!kind) return { length: 0, width: 3 };
		return axisExtent(await layer(`H-${id[1]}-${kind}-item.png`));
	};
	test.each([
		['FAs7', 'A', 'right', []],
		['FAs11', 'A', 'right', []],
		['FAs23', 'A', 'right', []],
		['FNs-sword', 'N', 'right', []],
		['FBs-greatsword', 'B', 'right', []],
		['FBs-sword', 'B', 'right', ['north-east', 'north']],
		['FBs-bow2', 'B', 'right', ['north-east', 'north']],
		['FBs-shield', 'B', 'left', []]
	] as const)('%s on body %s (%s hand): side flags %j', async (id, name, hand, wrong) => {
		const src = await source(name, hand),
			held = { ...(await heldOf(id)), length: 0 },
			flagged: DirectionName[] = [];
		for (const [dir, f] of Object.entries(src.facings) as [
			DirectionName,
			StowSource['facings']['south']
		][]) {
			const im = await layer(`${id}-${dir}-layer.png`);
			const box = opaqueBox(f!.body)!;
			if (!opaqueBox(im)) continue; // the call drew nothing there (a failed facing)
			const { checks } = stowChecks(src, dir, im, {
				neck: f!.neck,
				bodyHeight: box.y1 - box.y0 + 1,
				held,
				snapError: 0
			});
			if (checks.includes('side')) flagged.push(dir);
		}
		expect(flagged).toEqual(wrong);
	});

	test('a dagger at the hip reads small; a peeking hilt does not', async () => {
		const small = async (id: string, name: 'A' | 'B', dir: DirectionName) => {
			const src = await source(name),
				box = opaqueBox(src.facings[dir]!.body)!;
			return stowChecks(src, dir, await layer(`${id}-${dir}-layer.png`), {
				bodyHeight: box.y1 - box.y0 + 1,
				held: { length: 0, width: 0 },
				snapError: 0
			}).checks.includes('small');
		};
		expect(await small('FBs-dagger', 'B', 'south')).toBe(true);
		for (const id of ['FAs7', 'FAs11', 'FAs23']) expect(await small(id, 'A', 'south')).toBe(false);
	});
});

describe('source and run', () => {
	async function project(slot: Slot, name: 'A' | 'B' = 'A'): Promise<Project> {
		const b = await bench(name),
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
			fg[dir] = [await put(sword(96, 32))];
		}
		const item = {
			id: 'blade',
			name: 'Blade',
			slot: slot.id,
			prompt: 'a steel blade',
			key: 'green',
			route: 'skeleton-pose',
			baseHash: (b.rig as { baseHash?: string }).baseHash,
			materials: [],
			layers: [
				{
					id: 'main',
					role: 'fg',
					z: 150,
					cell: { w: 96, h: 96 },
					pivot: { x: 48, y: 72 },
					cells: { default: fg }
				}
			]
		} as unknown as Item;
		const manifest = {
			rig: {
				...b.rig,
				pivot: { x: 32, y: 56 },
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

	test('a custom held category in the left hand stows by its hand side, on the held canvas', async () => {
		const p = await project({ id: 'custom_torch', z: 150, class: 'held', anchor: 'hand_l' });
		const src = stowSource(p, 'blade');
		expect(src.hand).toBe('left');
		expect(src.frame).toEqual({
			cell: { w: 96, h: 96 },
			pivot: { x: 48, y: 72 },
			size: { w: 96, h: 96 },
			offset: { x: 16, y: 16 },
			z: 150
		});
		expect(Object.keys(src.facings)).toEqual(['south', 'east', 'north']);
		expect(src.facings.north!.neck).toBeDefined();
		expect(src.facings.south!.held!.w).toBe(96);
	});

	test('a worn item cannot be stowed', async () => {
		const p = await project({ id: 'hat', z: 120, class: 'worn' });
		expect(() => stowSource(p, 'blade')).toThrow('held items');
	});

	/** The queue mocked to draw a stowed sword in every call; `o.blob` decides which results storage still has, `o.after`
	 *  runs once a call is queued (a cancel, say). */
	function mockQueue(
		src: StowSource,
		plan: ReturnType<typeof planStow>,
		o: {
			blob?: (k: number) => boolean;
			after?: (k: number) => void;
			refuse?: (k: number) => boolean;
		} = {}
	) {
		const enqueue = vi.mocked(queue.enqueue),
			settled = vi.mocked(queue.settled),
			getBlob = vi.mocked(db.getBlob);
		for (const fn of [enqueue, settled, getBlob]) fn.mockReset();
		const sent: (JobRec & { canvas: Uint8Array })[] = [];
		enqueue.mockImplementation(async (req, meta) => {
			const k = sent.length,
				call = plan.calls[k];
			if (o.refuse?.(k)) throw new Error('Queue disconnected');
			const canvas = stowCanvas(src, call);
			for (const dir of call.dirs) paint(canvas, call, dir, stowedSword(src, dir, 30));
			const rec = {
				id: `r${k}`,
				label: meta?.label ?? '',
				method: 'POST',
				endpoint: (req as { path: string }).path,
				params: { seed: (req.body as { seed: number }).seed },
				requestHash: 'abc',
				state: 'done',
				createdAt: 0,
				gens: 6,
				usd: 0,
				jobs: [
					{
						id: 'job',
						status: 'completed',
						done: true,
						results: [{ label: 'image/0', sha: `sha${k}` }]
					}
				],
				canvas: await encodePngBytes(canvas)
			} as unknown as JobRec & { canvas: Uint8Array };
			sent.push(rec);
			o.after?.(k);
			return rec;
		});
		settled.mockImplementation(async (id) => sent.find((r) => r.id === id)!);
		getBlob.mockImplementation(async (sha) => {
			const k = sent.findIndex((r) => r.jobs[0].results[0].sha === sha);
			if (o.blob && !o.blob(k)) return undefined;
			return new Blob([sent[k].canvas as Uint8Array<ArrayBuffer>], { type: 'image/png' });
		});
		return { enqueue, settled };
	}
	const held = { id: 'main_hand', z: 150, class: 'held', anchor: 'hand_r' } as const;

	test('generateStow sends each call once through the queue and builds the stowed look', async () => {
		const p = await project(held);
		const src = stowSource(p, 'blade'),
			plan = planStow(src);
		const { enqueue } = mockQueue(src, plan);
		const r = await generateStow(p, 'blade', { seed: 5 });
		expect(enqueue).toHaveBeenCalledTimes(plan.calls.length);
		expect(enqueue.mock.calls[0][1]).toMatchObject({ activityScope: 'stow:blade', minimumTier: 1 });
		expect(r.missing).toEqual([]);
		expect(r.canceled).toBeUndefined();
		expect(r.stow?.provenance).toEqual([
			expect.objectContaining({
				endpoint: '/edit-image-pro-flash',
				seed: 5,
				produced: ['default/south/0', 'default/east/0', 'default/north/0']
			})
		]);
	});

	test('drawing only missing views sends just those facings; an edited facing is checked again on its saved pixels', async () => {
		const p = await project(held);
		const src = stowSource(p, 'blade'),
			plan = planStow(src),
			only = planStow(src, ['north']);
		expect(only.calls.map((call) => call.dirs)).toEqual([['north']]);
		expect(only.reference).toBe(plan.reference);
		mockQueue(src, only);
		const partial = await generateStow(p, 'blade', { seed: 5, dirs: ['north'] });
		expect(Object.keys(partial.stow!.layer.cells!.default)).toEqual(['north']);

		mockQueue(src, plan);
		const full = await generateStow(p, 'blade', { seed: 5 });
		p.manifest.items[1].stow = full.stow;
		for (const [hash, im] of full.images) p.images.set(hash, im);
		for (const dir of ['south', 'east', 'north'] as const)
			expect(recheckStow(p, 'blade', dir)).toEqual(full.stow!.checks?.[dir] ?? []);
		// an edit that leaves a speck flags it
		const speck = makeImg(96, 96);
		set(speck, 48, 40, BLADE);
		const hash = await cellHash(speck);
		p.images.set(hash, speck);
		full.stow!.layer.cells!.default.north = [hash];
		expect(recheckStow(p, 'blade', 'north')).toContain('small');
		expect(recheckStow(p, 'blade', 'west')).toBeUndefined();
	});

	test('a result missing from storage fails only its own call; the other paid call is still saved', async () => {
		const p = await project(held, 'B');
		const src = stowSource(p, 'blade'),
			plan = planStow(src);
		expect(plan.calls.length).toBe(2);
		const { enqueue } = mockQueue(src, plan, { blob: (k) => k !== 0 });
		const r = await generateStow(p, 'blade', { seed: 5 });
		expect(enqueue).toHaveBeenCalledTimes(2);
		expect(r.missing).toEqual(plan.calls[0].dirs);
		expect(Object.keys(r.stow!.layer.cells!.default).sort()).toEqual(
			[...plan.calls[1].dirs].sort()
		);
		// both receipts stay for the recorded cost; the lost call names no cell
		expect(r.stow!.provenance.map((prov) => prov.produced.length)).toEqual([
			0,
			plan.calls[1].dirs.length
		]);
	});

	test('canceling after a call was queued sends nothing more but still collects and returns what was queued', async () => {
		const p = await project(held, 'B');
		const src = stowSource(p, 'blade'),
			plan = planStow(src);
		const cancel = new AbortController();
		const { enqueue, settled } = mockQueue(src, plan, { after: () => cancel.abort() });
		const r = await generateStow(p, 'blade', { seed: 5, signal: cancel.signal });
		expect(enqueue).toHaveBeenCalledTimes(1);
		// waited for without the canceled signal, so the paid result is not dropped
		expect(settled).toHaveBeenCalledWith('r0');
		expect(r.canceled).toBe(true);
		expect(Object.keys(r.stow!.layer.cells!.default).sort()).toEqual(
			[...plan.calls[0].dirs].sort()
		);
		expect(r.missing).toEqual(plan.calls[1].dirs);
		// canceled before anything was queued: nothing to collect, the abort is thrown
		const early = new AbortController();
		early.abort();
		await expect(generateStow(p, 'blade', { signal: early.signal })).rejects.toThrow();
		expect(enqueue).toHaveBeenCalledTimes(1);
	});

	test('a later call that fails to queue stops sending, and the queued call is still collected and returned', async () => {
		const p = await project(held, 'B');
		const src = stowSource(p, 'blade'),
			plan = planStow(src);
		const { enqueue, settled } = mockQueue(src, plan, { refuse: (k) => k === 1 });
		const r = await generateStow(p, 'blade', { seed: 5 });
		expect(enqueue).toHaveBeenCalledTimes(2);
		expect(settled).toHaveBeenCalledWith('r0');
		expect((r.failed as Error).message).toBe('Queue disconnected');
		expect(r.canceled).toBeUndefined();
		expect(Object.keys(r.stow!.layer.cells!.default).sort()).toEqual(
			[...plan.calls[0].dirs].sort()
		);
		expect(r.missing).toEqual(plan.calls[1].dirs);
		// the first call failing to queue sends and pays nothing: the error is thrown
		mockQueue(src, plan, { refuse: () => true });
		await expect(generateStow(p, 'blade')).rejects.toThrow('Queue disconnected');
	});

	test('an unfitted item is refused with a typed reason; an existing stowed look keeps its target', async () => {
		const p = await project(held);
		const blade = p.manifest.items[1];
		blade.unfitted = [];
		expect(() => stowSource(p, 'blade')).toThrow(expect.objectContaining({ reason: 'unfitted' }));
		delete blade.unfitted;
		blade.stow = { target: 'constructor' as never, layer: blade.layers[0], provenance: [] };
		expect(stowSource(p, 'blade').target).toBe('back');
	});

	test('the stowed image always matches the held canvas, also one not grown evenly on every side', async () => {
		const p = await project(held);
		const main = p.manifest.items[1].layers[0];
		main.cell = { w: 100, h: 90 };
		main.pivot = { x: 40, y: 80 };
		const src = stowSource(p, 'blade'),
			plan = planStow(src);
		expect(src.frame.offset).toEqual({ x: 8, y: 24 });
		mockQueue(src, plan);
		const r = await generateStow(p, 'blade', { seed: 5 });
		for (const [hash, im] of r.images) {
			expect([im.w, im.h]).toEqual([100, 90]);
			expect(await cellHash(im)).toBe(hash);
		}
		expect(r.stow!.layer).toMatchObject({ cell: { w: 100, h: 90 }, pivot: { x: 40, y: 80 } });
	});
});

describe('tall held art', () => {
	test('a sidecar taller than the frame is scaled down to fit, never clipped', async () => {
		const src = await source('A');
		const tall = sword(96, 70);
		for (const f of Object.values(src.facings)) f!.held = tall;
		const ref = stowReference(src);
		expect(ref.art.h).toBe(src.cell.h);
		const call = planStow(src).calls[0];
		const panel = crop(
			stowCanvas(src, call),
			call.dirs.length * call.window,
			0,
			call.panel,
			call.h
		);
		const box = opaqueBox(panel)!;
		expect(box.y1 - box.y0 + 1).toBe(src.cell.h);
		// the scaled art keeps only the held colors, so the palette snap still matches it
		const colors = new Set(heldPalette(src));
		for (let i = 0; i < ref.art.data.length; i += 4)
			if (ref.art.data[i + 3])
				expect(
					colors.has((ref.art.data[i] << 16) | (ref.art.data[i + 1] << 8) | ref.art.data[i + 2])
				).toBe(true);
	});
});
