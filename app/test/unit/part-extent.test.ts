import { describe, expect, test, vi } from 'vitest';
import {
	beyondExtent,
	limbsMatch,
	partExtent,
	PAST,
	WIDER
} from '../../src/lib/items/part-extent.ts';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import type { Skeleton } from '../../src/lib/rig/skeleton.ts';
import type { Item } from '../../src/lib/store/manifest.ts';
import { EXTRA_PARTS_EDIT, editedFrames } from '../../src/lib/frames/history.ts';
import { prepareExtraParts } from '../../src/lib/frames/save.ts';

const stored = vi.hoisted(() => ({ project: undefined as unknown }));
vi.mock('../../src/lib/store/project.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/store/project.ts')>()),
	loadProject: async (id: string) => ({
		rec: { id, manifest: (stored.project as { manifest: unknown }).manifest },
		project: stored.project
	})
}));

// A 64 px side-view stand-in: head at the top, torso, arms hanging, legs down to the ankles at y 56.
const skeleton = (armX = 32): Skeleton => {
	const k = (x: number, y: number) => ({ x, y, z: 0 });
	return {
		NOSE: k(33, 8),
		NECK: k(32, 16),
		'RIGHT SHOULDER': k(30, 18),
		'LEFT SHOULDER': k(34, 18),
		'RIGHT ELBOW': k(armX - 2, 27),
		'LEFT ELBOW': k(armX + 2, 27),
		'RIGHT ARM': k(armX - 2, 35),
		'LEFT ARM': k(armX + 2, 35),
		'RIGHT HIP': k(30, 36),
		'LEFT HIP': k(34, 36),
		'RIGHT KNEE': k(30, 46),
		'LEFT KNEE': k(34, 46),
		'RIGHT LEG': k(30, 56),
		'LEFT LEG': k(34, 56)
	};
};
const rect = (im: Img, x0: number, y0: number, x1: number, y1: number) => {
	for (let y = y0; y < y1; y++)
		for (let x = x0; x < x1; x++) im.data.set([40, 40, 60, 255], (y * im.w + x) * 4);
	return im;
};
const count = (m: Uint8Array, kind = PAST) => m.reduce((a, b) => a + (b === kind ? 1 : 0), 0);
const pants = () => rect(makeImg(64, 64), 27, 34, 38, 55);
const extentOf = (design: Img, s = skeleton()) => partExtent(design, s, 2.7)!;

test('pants keep their own legs but boots drawn below the hem are past them', () => {
	const extent = extentOf(pants());
	expect(count(beyondExtent(pants(), skeleton(), extent, 2))).toBe(0);
	const boots = rect(pants(), 26, 55, 42, 62);
	const extra = beyondExtent(boots, skeleton(), extent, 2);
	// Rows 55-56 are the hem plus tolerance; the boot below it and its toe in front are past the shins.
	expect(count(extra)).toBeGreaterThan(40);
	for (let y = 34; y < 55; y++) for (let x = 27; x < 38; x++) expect(extra[y * 64 + x]).toBe(0);
});

test('pants drawn under a jacket that ends at the waist are past it', () => {
	const jacket = () => rect(makeImg(64, 64), 26, 16, 39, 37),
		extent = extentOf(jacket());
	expect(
		count(beyondExtent(rect(jacket(), 27, 37, 38, 56), skeleton(), extent, 2))
	).toBeGreaterThan(100);
	expect(count(beyondExtent(jacket(), skeleton(), extent, 2))).toBe(0);
});

test('sleeves follow a raised arm, and a pistol past the hand is past the forearm', () => {
	const shirt = rect(rect(makeImg(64, 64), 27, 16, 38, 37), 28, 18, 36, 35),
		extent = extentOf(shirt);
	// Pose: the right arm points forward at shoulder height.
	const pose = skeleton();
	pose['RIGHT ELBOW'] = { x: 40, y: 19, z: 0 };
	pose['RIGHT ARM'] = { x: 48, y: 19, z: 0 };
	const layer = rect(rect(makeImg(64, 64), 27, 16, 38, 37), 30, 17, 49, 21);
	expect(count(beyondExtent(layer, pose, extent, 2))).toBe(0);
	const pistol = rect(rect(layer, 49, 15, 62, 19), 52, 19, 55, 23);
	// Off the body, but past the forearm.
	expect(
		count(beyondExtent(pistol, pose, extent, 2, rect(makeImg(64, 64), 28, 4, 37, 58)))
	).toBeGreaterThan(40);
});

test('a long coat flaring sideways in a stride is only wider, never past', () => {
	const coat = () => rect(makeImg(64, 64), 26, 16, 39, 47),
		extent = extentOf(coat());
	const flared = rect(coat(), 39, 36, 45, 47),
		kind = beyondExtent(flared, skeleton(), extent, 2);
	expect(count(kind)).toBe(0);
	expect(count(kind, WIDER)).toBeGreaterThan(20);
	// A tail swinging behind the legs, off the body, is only wider even below the jacket's own hem.
	const jacket = rect(makeImg(64, 64), 26, 16, 39, 37),
		tail = rect(rect(makeImg(64, 64), 26, 16, 39, 37), 18, 37, 26, 50);
	expect(count(beyondExtent(tail, skeleton(), extentOf(jacket), 2))).toBeGreaterThan(50);
	expect(
		count(beyondExtent(tail, skeleton(), extentOf(jacket), 2, rect(makeImg(64, 64), 28, 4, 37, 58)))
	).toBe(0);
});

test('a missing joint judges nothing, and a stretched limb fails the match', () => {
	const pose = skeleton();
	delete pose['LEFT HIP'];
	expect(partExtent(pants(), pose, 2.7)).toBeUndefined();
	expect(count(beyondExtent(pants(), pose, {}, 2))).toBe(0);
	const stretched = skeleton();
	stretched['RIGHT LEG'] = { x: 30, y: 63, z: 0 };
	expect(limbsMatch(skeleton(), skeleton())).toBe(true);
	expect(limbsMatch(skeleton(), stretched)).toBe(false);
});

describe('trimBeyondDesign', async () => {
	const { extractCell, inputCell, trimBeyondDesign, dirGate, slotOf, bandOf } =
		await import('../../src/lib/items/items.ts');
	const { LABELS, toApi } = await import('../../src/lib/rig/poses.ts');
	const joints = skeleton(),
		points = toApi(Object.fromEntries(LABELS.map((l) => [l, joints[l] ?? joints.NOSE])), {
			w: 64,
			h: 64
		});
	const rig = (frames = 2) =>
		({
			cell: { w: 64, h: 64 },
			directions: [{ id: 'east' }],
			rest: { east: { keypoints: points } },
			animations: [
				{
					id: 'walk',
					cells: frames,
					sources: {
						east: { keypoints: Array(frames).fill(points), measured: Array(frames).fill(points) }
					}
				}
			]
		}) as never;
	const body = rect(makeImg(64, 64), 28, 4, 37, 58);
	for (let p = 0; p < body.data.length; p += 4)
		if (body.data[p + 3]) body.data.set([170, 120, 90], p);
	const jacket = () => rect(makeImg(64, 64), 26, 16, 39, 37);
	const frame = (i: number, pantsTo: number, pantsX = 35) =>
		extractCell({
			key: `walk/east/${i}`,
			call: 0,
			base: body,
			out: rect(rect(inputCell(body, 'green'), 26, 16, 39, 37), 30, 37, pantsX, pantsTo),
			route: 'green',
			band: bandOf('torso_outer', skeleton(), 64, 'repair'),
			posed: true
		});
	const mask = (c: ReturnType<typeof frame>, y0: number, y1: number) => {
		let n = 0;
		for (let y = y0; y < y1; y++) for (let x = 26; x < 39; x++) n += c.mask[y * 64 + x];
		return n;
	};

	test('removes pants drawn under a jacket from every frame of the clip, and asks for a look', () => {
		const stub = () => frame(1, 41, 32),
			below = (c: ReturnType<typeof frame>) => mask(c, 39, 56);
		// A 2 px wide stub (the rest hidden behind the body) is too small to remove on its own...
		const alone = [{ ...stub(), key: 'walk/east/0' as const }];
		trimBeyondDesign(rig(1), slotOf('torso_outer'), alone, { east: jacket() }, { east: joints });
		expect(below(alone[0])).toBeGreaterThan(0);
		// ...but goes with the full pants frame 0 shows, so the clip does not flicker.
		const cells = [frame(0, 56), stub()];
		expect(
			trimBeyondDesign(rig(), slotOf('torso_outer'), cells, { east: jacket() }, { east: joints })
		).toBeGreaterThanOrEqual(90);
		for (const c of cells) {
			expect(below(c)).toBe(0);
			expect(mask(c, 17, 36)).toBe(19 * 13);
		}
		expect(cells[0].beyond).toMatchObject({ left: 0 });
		expect(cells[0].beyond!.share).toBeGreaterThan(0.2);
		const warnings = dirGate(slotOf('torso_outer'), cells, { east: jacket() }, rig()).warnings;
		expect(warnings).toContainEqual(expect.stringContaining('G18 walk/east/0'));
		expect(warnings.some((w) => w.startsWith('G18 walk/east/1'))).toBe(false);
	});

	test('keeps a tail that is mostly wider and brushes a bare thigh with a few px', () => {
		// Behind the legs off the body (wider), touching the thigh with a 1 x 2 px corner (past).
		const tail = extractCell({
			key: 'walk/east/0',
			call: 0,
			base: body,
			out: rect(
				rect(rect(inputCell(body, 'green'), 26, 16, 39, 37), 16, 37, 28, 50),
				28,
				41,
				29,
				43
			),
			route: 'green',
			band: bandOf('torso_outer', skeleton(), 64, 'repair'),
			posed: true
		});
		expect(
			trimBeyondDesign(rig(1), slotOf('torso_outer'), [tail], { east: jacket() }, { east: joints })
		).toBe(0);
		expect(dirGate(slotOf('torso_outer'), [tail], { east: jacket() }, rig(1)).warnings).toEqual([]);
	});

	test('a part on the thighs does not remove a small part on the shins of another frame', () => {
		const thighs = frame(0, 45),
			shin = extractCell({
				key: 'walk/east/1',
				call: 0,
				base: body,
				out: rect(rect(inputCell(body, 'green'), 26, 16, 39, 37), 31, 50, 33, 53),
				route: 'green',
				band: bandOf('torso_outer', skeleton(), 64, 'repair'),
				posed: true
			});
		trimBeyondDesign(
			rig(),
			slotOf('torso_outer'),
			[thighs, shin],
			{ east: jacket() },
			{ east: joints }
		);
		expect(mask(thighs, 39, 45)).toBe(0);
		expect(mask(shin, 50, 53)).toBe(6);
	});

	test('notes a part one frame keeps whole while its clip loses it elsewhere', () => {
		// Frame 1: pants on the thigh run off the body behind it, about half past and half wider, so it is kept whole.
		const half = extractCell({
			key: 'walk/east/1',
			call: 0,
			base: body,
			out: rect(rect(inputCell(body, 'green'), 26, 16, 39, 37), 30, 38, 47, 43),
			route: 'green',
			band: bandOf('torso_outer', skeleton(), 64, 'repair'),
			posed: true
		});
		const cells = [frame(0, 56), half];
		trimBeyondDesign(rig(), slotOf('torso_outer'), cells, { east: jacket() }, { east: joints });
		expect(mask(cells[0], 39, 56)).toBe(0);
		expect(mask(half, 38, 43)).toBeGreaterThan(0);
		expect(half.beyond).toMatchObject({ removed: 0, flicker: true });
		expect(half.beyond!.left).toBeGreaterThan(0);
		expect(
			dirGate(slotOf('torso_outer'), cells, { east: jacket() }, rig()).warnings
		).toContainEqual(expect.stringContaining('G18 walk/east/1'));
	});

	test('notes a trimmed clip that keeps frames from an earlier run', () => {
		const cells = [frame(0, 45)];
		trimBeyondDesign(
			rig(1),
			slotOf('torso_outer'),
			cells,
			{ east: jacket() },
			{ east: joints },
			0,
			new Set(['walk/east'])
		);
		expect(cells[0].beyond).toMatchObject({ flicker: true });
		expect(
			dirGate(slotOf('torso_outer'), cells, { east: jacket() }, rig(1)).warnings
		).toContainEqual(expect.stringContaining('G18 walk/east/0'));
	});

	test('leaves belts, accessories and frames on mismatched joints alone', () => {
		const belt = [frame(0, 56)];
		expect(
			trimBeyondDesign(rig(1), slotOf('waist'), belt, { east: jacket() }, { east: joints })
		).toBe(0);
		const stretched = toApi(
			Object.fromEntries(
				LABELS.map((l) => [
					l,
					l === 'RIGHT LEG' ? { x: 30, y: 63, z: 0 } : (joints[l] ?? joints.NOSE)
				])
			),
			{ w: 64, h: 64 }
		);
		const bad = rig(1) as { animations: { sources: { east: Record<string, unknown[]> } }[] };
		bad.animations[0].sources.east.keypoints = [stretched];
		bad.animations[0].sources.east.measured = [stretched];
		expect(
			trimBeyondDesign(
				bad as never,
				slotOf('torso_outer'),
				[frame(0, 56)],
				{ east: jacket() },
				{ east: joints }
			)
		).toBe(0);
		// Joints only requested, not measured on the drawn frame: kept as drawn.
		const requested = rig(1) as { animations: { sources: { east: Record<string, unknown> } }[] };
		delete requested.animations[0].sources.east.measured;
		expect(
			trimBeyondDesign(
				requested as never,
				slotOf('torso_outer'),
				[frame(0, 56)],
				{ east: jacket() },
				{ east: joints }
			)
		).toBe(0);
	});

	test('notes a frame that keeps a part the rest of its clip lost', () => {
		const r = rig() as { animations: { sources: { east: { measured: unknown[] } } }[] };
		r.animations[0].sources.east.measured = [points, undefined];
		const cells = [frame(0, 45), frame(1, 45)];
		trimBeyondDesign(
			r as never,
			slotOf('torso_outer'),
			cells,
			{ east: jacket() },
			{ east: joints }
		);
		expect(mask(cells[0], 39, 45)).toBe(0);
		expect(mask(cells[1], 39, 45)).toBeGreaterThan(0);
		const warnings = dirGate(slotOf('torso_outer'), cells, { east: jacket() }, r as never).warnings;
		expect(warnings).toContainEqual(expect.stringContaining('G18 walk/east/1'));
	});
});

describe('extraPartsMoves', async () => {
	const { extraPartsCell, extraPartsMoves, extraPartsSheets } =
		await import('../../src/lib/items/extra-parts.ts');
	const { LABELS, toApi } = await import('../../src/lib/rig/poses.ts');
	const joints = skeleton(),
		points = toApi(Object.fromEntries(LABELS.map((l) => [l, joints[l] ?? joints.NOSE])), {
			w: 64,
			h: 64
		});
	const body = rect(makeImg(64, 64), 28, 4, 37, 58);
	for (let p = 0; p < body.data.length; p += 4)
		if (body.data[p + 3]) body.data.set([170, 120, 90], p);
	const jacket = () => rect(makeImg(64, 64), 26, 16, 39, 37);
	// Saved before the cleanup existed: the walk frames gained pants and one white px at the jacket's hem.
	const walked = () => {
		const im = rect(jacket(), 30, 37, 35, 56);
		im.data.set([255, 255, 255, 255], (37 * 64 + 37) * 4);
		return im;
	};
	const project = (status = 'accepted') => {
		const images = new Map<string, Img>([
			['b', body],
			['j', jacket()],
			['w', walked()]
		]);
		const cells = (h: string) => ({ default: { east: ['j'] }, walk: { east: [h, h] } });
		return {
			images,
			manifest: {
				slots: [],
				rig: {
					cell: { w: 64, h: 64 },
					pivot: { x: 32, y: 62 },
					baseItem: 'base',
					baseHash: 'bh',
					directions: [{ id: 'east' }, { id: 'west', mirrorOf: 'east' }],
					rest: { east: { keypoints: points } },
					animations: [
						{ id: 'default', cells: 1, sources: { east: { keypoints: [points] } } },
						{
							id: 'walk',
							cells: 2,
							sources: { east: { keypoints: [points, points], measured: [points, points] } }
						}
					]
				},
				items: [
					{
						id: 'base',
						slot: 'body',
						status: 'accepted',
						layers: [
							{ id: 'main', cells: { default: { east: ['b'] }, walk: { east: ['b', 'b'] } } }
						]
					},
					{
						id: 'coat',
						slot: 'torso_outer',
						status,
						baseHash: 'bh',
						dressed: { east: 'j' },
						layers: [{ id: 'main', cells: cells('w') }]
					}
				]
			}
		} as never;
	};
	const alpha = (im: Img, x: number, y: number) => im.data[(y * im.w + x) * 4 + 3];

	test('judges an item again only when its record, the body, the rig or the images change', () => {
		const p = project() as { manifest: { items: Item[] } };
		const first = extraPartsMoves(p as never, 'coat');
		expect(extraPartsMoves({ ...p, manifest: { ...p.manifest } } as never, 'coat')).toBe(first);
		p.manifest.items[1] = { ...p.manifest.items[1] };
		expect(extraPartsMoves(p as never, 'coat')).not.toBe(first);
	});

	test('removes the pants and the white hem px from every saved frame, mirrored row included', () => {
		const [move, ...rest] = extraPartsMoves(project(), 'coat');
		expect(rest).toEqual([]);
		expect(move).toMatchObject({ anim: 'walk', frames: 2 });
		// The pants row touching the jacket hem stays (the documented 1 px band); the 18 rows below it go.
		expect(move.px).toBe(2 * (5 * 18 + 1));
		const sheet = extraPartsSheets(project(), 'coat', move)[0].image;
		expect([sheet.w, sheet.h]).toEqual([128, 128]);
		for (const col of [0, 64]) {
			expect(alpha(sheet, col + 32, 45)).toBe(0); // pants gone
			expect(alpha(sheet, col + 37, 37)).toBe(0); // white px gone
			expect(alpha(sheet, col + 32, 25)).toBe(255); // jacket kept
			expect(alpha(sheet, col + 63 - 32, 64 + 45)).toBe(0); // west follows east
			expect(alpha(sheet, col + 63 - 32, 64 + 25)).toBe(255);
		}
	});

	test.each([
		['the user painted', 'e1'],
		// The cleanup runs once on a frame, as dropLoneWhite does on extraction.
		['an earlier cleanup changed', `${EXTRA_PARTS_EDIT}1`]
	])('keeps a frame %s as it is', (label, id) => {
		const p = project() as { manifest: { items: Item[] } };
		p.manifest.items[1].frameEdits = [
			{
				version: 'frames-v1',
				id,
				anim: 'walk',
				frames: [
					{
						dir: 'east',
						cell: 1,
						layers: [{ id: 'main', before: 'j', after: 'w' }],
						cut: { before: null, after: null }
					}
				]
			}
		] as never;
		const [move] = extraPartsMoves(p as never, 'coat');
		expect(move).toMatchObject({ anim: 'walk', frames: 1 });
		const sheet = extraPartsSheets(p as never, 'coat', move)[0].image;
		expect(alpha(sheet, 64 + 32, 45)).toBe(255);
		// Fix frames marks only the user's own edits "Edited by you".
		const m = p.manifest as never,
			coat = p.manifest.items[1];
		expect([...editedFrames(m, coat, 'walk')]).toEqual(['east/1']);
		expect([...editedFrames(m, coat, 'walk', true)]).toEqual(
			label === 'the user painted' ? ['east/1'] : []
		);
		expect(alpha(sheet, 32, 45)).toBe(0);
	});

	test('leaves a frame a frozen-frame grid redrew, as extraction does', () => {
		const p = project() as { manifest: { items: Item[] } };
		p.manifest.items[1].provenance = [
			{ endpoint: '/animate-with-skeleton-v3', produced: ['walk/east/0', 'walk/east/1'] },
			{ endpoint: '/inpaint-v3', produced: ['walk/east/1'] }
		] as never;
		const [move] = extraPartsMoves(p as never, 'coat');
		expect(move).toMatchObject({ anim: 'walk', frames: 1 });
		expect(alpha(extraPartsSheets(p as never, 'coat', move)[0].image, 64 + 32, 45)).toBe(255);
	});

	test('judges an older anchored item against its own standing move', () => {
		const p = project() as { manifest: { items: (Item & { layers: { cells: unknown }[] })[] } };
		const coat = p.manifest.items[1];
		Object.assign(coat, { route: 'ea2-anchor', standing: 'walk' });
		// Its Default frame shows the pants, so only the standing design (walk frame 0) tells them apart. That Default frame
		// was posed like any move, so it is cleaned too.
		coat.layers[0].cells = { default: { east: ['w'] }, walk: { east: ['j', 'w'] } } as never;
		const moves = extraPartsMoves(p as never, 'coat');
		expect(moves.map((m) => [m.anim, [...m.gone.keys()]])).toEqual([
			['default', ['east/0']],
			['walk', ['east/1']]
		]);
	});

	test('never changes the design frame itself', () => {
		const p = project() as {
			images: Map<string, Img>;
			manifest: { items: (Item & { layers: { cells: unknown }[] })[] };
		};
		const coat = p.manifest.items[1];
		Object.assign(coat, { route: 'ea2-anchor', standing: 'walk' });
		// The design has a white px at its hem, which the white px pass would otherwise take.
		const design = jacket();
		design.data.set([255, 255, 255, 255], (37 * 64 + 37) * 4);
		p.images.set('d', design);
		coat.layers[0].cells = { default: { east: ['j'] }, walk: { east: ['d', 'w'] } } as never;
		const [move] = extraPartsMoves(p as never, 'coat');
		expect([...move.gone.keys()]).toEqual(['east/1']);
	});

	test('saves the exact px of the layers the cut reaches, soft alpha included', () => {
		const p = project() as { images: Map<string, Img> };
		p.images.get('w')!.data[(20 * 64 + 27) * 4 + 3] = 100;
		const [move] = extraPartsMoves(p as never, 'coat');
		const east = extraPartsCell(p as never, 'coat', move, 'main', 'east', 1)!,
			west = extraPartsCell(p as never, 'coat', move, 'main', 'west', 1)!;
		expect([alpha(east, 27, 20), alpha(east, 32, 45)]).toEqual([100, 0]);
		expect([alpha(west, 63 - 27, 20), alpha(west, 63 - 32, 45)]).toEqual([100, 0]);
		// A layer frame the cut takes nothing from is not saved again.
		expect(
			extraPartsCell(p as never, 'coat', { ...move, gone: new Map() }, 'main', 'east', 1)
		).toBe(undefined);
	});

	test('prepares one cleanup edit that saves the exact cleaned px of every cut frame', async () => {
		const p = project() as { images: Map<string, Img> };
		p.images.get('w')!.data[(20 * 64 + 27) * 4 + 3] = 100;
		stored.project = p;
		const prepared = (await prepareExtraParts('rig-a', 'coat'))!;
		expect(prepared.frames).toBe(2);
		const layer = prepared.item.layers[0] as { cells: Record<string, Record<string, string[]>> };
		for (const hash of layer.cells.walk.east) {
			const im = prepared.images.get(hash as never)!;
			// Soft alpha the plan would round stays as it was; the pants are gone.
			expect([alpha(im, 27, 20), alpha(im, 32, 45), alpha(im, 32, 25)]).toEqual([100, 0, 255]);
		}
		expect(layer.cells.default.east).toEqual(['j']);
		expect(prepared.item.frameEdits?.at(-1)?.id.startsWith(EXTRA_PARTS_EDIT)).toBe(true);
	});

	test('leaves items that are not accepted, and clean ones, alone', () => {
		expect(extraPartsMoves(project('draft'), 'coat')).toEqual([]);
		const clean = project() as { images: Map<string, Img> };
		clean.images.set('w', jacket());
		expect(extraPartsMoves(clean as never, 'coat')).toEqual([]);
	});
});
