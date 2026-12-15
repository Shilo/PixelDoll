import { expect, test } from 'vitest';
import { planBodyEdit } from '../../src/lib/frames/body-edit.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { flipH } from '../../src/lib/rig/mirror.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { cellHash, DEFAULT_MOVE } from '../../src/lib/rig/rig.ts';
import type { Item } from '../../src/lib/store/manifest.ts';
import { equipmentFixture } from './equipment-fixture.ts';

const target = { clip: 'walk', direction: 'east', cell: 1 } as const;
const pose = (x: number) => LABELS.map((label) => ({ label, x, y: 0.5 }));

async function fixture() {
	const project = await equipmentFixture();
	const { items, rig } = project.manifest;
	const [body, hat] = items;
	const original = body.layers[0].cells!.rest.south![0]!;
	const before = project.images.get(original)!;
	const mirrorBefore = await cellHash(flipH(before));
	project.images.set(mirrorBefore, flipH(before));
	rig.directions = [{ id: 'east' }, { id: 'west', mirrorOf: 'east' }, { id: 'south' }];
	const measured = pose(0.25);
	rig.animations = [
		{ id: DEFAULT_MOVE, cells: 1, frames: [{ cell: 0, ms: 100 }], loop: true },
		{
			id: 'walk',
			cells: 2,
			frames: [1, 0, 1].map((cell) => ({ cell, ms: 100 })),
			loop: true,
			sources: {
				east: {
					route: 'skeleton-v3',
					reference: original,
					keypoints: [pose(0.5), pose(0.5)],
					measured: [[], measured],
					provenance: []
				}
			}
		}
	];
	rig.rest = { east: { image: original, keypoints: pose(0.5) } };
	rig.anchors = {
		head: {
			walk: {
				east: [
					[2, 3],
					[20, 24]
				],
				west: [
					[61, 3],
					[43, 24]
				]
			}
		},
		neck: { walk: { east: [[22, 27]] } },
		hip: {
			walk: {
				east: [
					[2, 40],
					[10, 40]
				]
			}
		}
	};
	body.layers[0].cells = {
		[DEFAULT_MOVE]: { east: [original] },
		walk: {
			east: [original, original],
			west: [mirrorBefore, mirrorBefore],
			south: [original, original]
		}
	};
	const art = hat.layers[0].cells!.rest.south![0]!;
	hat.coverage = ['walk/east/1'];
	hat.layers[0].cells = { walk: { east: [null, art] } };
	hat.anchorCell = 'walk/east/1';
	hat.baseCut = { walk: { east: [null, [20]] } };
	const wardrobe = (id: string): Item => ({ ...structuredClone(hat), id });
	const transparent = wardrobe('transparent');
	transparent.layers[0].cells!.walk.east![1] = null;
	transparent.layers.push({ id: 'bg', role: 'bg', z: 0, cells: { walk: { east: [null, null] } } });
	const stale = wardrobe('stale');
	stale.status = 'stale';
	const oldBody = wardrobe('old-body');
	oldBody.baseHash = original;
	const uncovered = wardrobe('uncovered');
	uncovered.coverage = ['walk/east/0'];
	const missing = wardrobe('missing');
	missing.layers.push({ id: 'bg', role: 'bg', z: 0, cells: { walk: { east: [null] } } });
	items.push(transparent, stale, oldBody, uncovered, missing, {
		...wardrobe('draft'),
		status: 'draft'
	});
	const after = { ...before, data: before.data.slice() };
	// RGB-only edit at the first visible pixel; keep a separate native partial-alpha pixel.
	after.data[(50 * 64 + 20) * 4]++;
	after.data.set([15, 55, 5, 127], 0);
	return { project, before, after, original, mirrorBefore, measured };
}

test('plans exact native body and baked-mirror writes for one source cell', async () => {
	const { project, before, after, original, mirrorBefore } = await fixture();
	const snapshot = structuredClone(project);
	const flipped = flipH(after);
	const edited = await cellHash(after);
	const reflected = await cellHash(flipped);
	const plan = (await planBodyEdit(project, target, before, after))!;
	expect(plan.writes).toEqual([
		{ key: 'walk/east/1', layerId: 'main', before: original, after: edited },
		{ key: 'walk/west/1', layerId: 'main', before: mirrorBefore, after: reflected }
	]);
	expect(plan.images.get(edited)).toEqual(after);
	expect(plan.images.get(reflected)).toEqual(flipped);
	expect(plan.emptyBody).toBe(false);
	after.data.fill(0);
	expect(plan.images.get(edited)?.data.subarray(0, 4)).toEqual(
		new Uint8ClampedArray([15, 55, 5, 127])
	);
	expect(project).toEqual(snapshot);
});

test('reviews current wardrobe coverage for an RGB diff and retains stale and missing states', async () => {
	const { project, before, after } = await fixture();
	after.data.set(before.data.subarray(0, 4));
	const plan = (await planBodyEdit(project, target, before, after))!;
	for (const frame of plan.impact) {
		expect(frame.fitting.map(({ itemId, impact }) => [itemId, impact])).toEqual([
			['hat', 'review'],
			['transparent', 'review'],
			['stale', 'stale'],
			['old-body', 'stale'],
			['uncovered', 'missing'],
			['missing', 'missing']
		]);
		const [, transparent] = frame.fitting;
		expect(transparent.coverage).toBe('walk/east/1');
		expect(transparent.layers.map(({ hash }) => hash)).toEqual([null, null]);
	}
	expect(plan.impact[0].fitting[0]).toMatchObject({
		anchorCell: 'walk/east/1',
		cut: { source: 'east', before: [20] }
	});
});

test('reports a virtual mirror and its effective guides without creating a mirror row', async () => {
	const { project, before, after, mirrorBefore, measured } = await fixture();
	delete project.manifest.items[0].layers[0].cells!.walk.west;
	const plan = (await planBodyEdit(project, target, before, after))!;
	expect(plan.writes.map(({ key }) => key)).toEqual(['walk/east/1']);
	expect(plan.impact).toMatchObject([
		{
			observation: { direction: 'east', basis: 'measured', points: measured },
			anchors: [
				{ anchor: 'head', source: 'east', point: [20, 24] },
				{ anchor: 'hip', source: 'east', point: [10, 40] }
			]
		},
		{
			key: 'walk/west/1',
			mirrorOf: 'east',
			storedBefore: undefined,
			before: mirrorBefore,
			after: await cellHash(flipH(after)),
			observation: { direction: 'east', basis: 'measured', points: measured },
			anchors: [
				{ anchor: 'head', source: 'west', point: [43, 24] },
				{ anchor: 'hip', source: 'east', point: [10, 40] }
			]
		}
	]);
	const fallback = (await planBodyEdit(project, { ...target, cell: 0 }, before, after))!;
	expect(fallback.impact[0].observation).toMatchObject({ basis: 'requested', points: pose(0.5) });
});

test('reports a reviewed rider seat and skips writes where a baked mirror already matches', async () => {
	const { project, before, after, original } = await fixture();
	const { rig, items } = project.manifest;
	const clip = rig.animations[1];
	clip.cells = 1;
	clip.frames = [{ cell: 0, ms: 100 }];
	const reference = flipH(before);
	rig.rest!.east!.image = await cellHash(reference);
	const seat = { x: 24, y: 30, body: original, source: 'east' } as const;
	clip.seatPoints = { east: seat };
	const flipped = flipH(after);
	const mirrorHash = await cellHash(flipped);
	project.images.set(mirrorHash, flipped);
	items[0].layers[0].cells!.walk = { east: [original], west: [mirrorHash] };
	const plan = (await planBodyEdit(project, { ...target, cell: 0 }, before, after))!;
	expect(plan.writes.map(({ key }) => key)).toEqual(['walk/east/0']);
	expect(plan.impact[0].seat).toEqual(seat);
	expect(plan.impact[1]).toMatchObject({ before: mirrorHash, after: mirrorHash, fitting: [] });
});

test('rejects Standing, mirror addresses and outdated pixels, and flags fully erased body art', async () => {
	const { project, before, after } = await fixture();
	await expect(
		planBodyEdit(project, { ...target, clip: DEFAULT_MOVE, cell: 0 }, before, after)
	).rejects.toThrow(/non-Standing body source cell/);
	await expect(
		planBodyEdit(project, { ...target, direction: 'west' }, before, after)
	).rejects.toThrow(/non-Standing body source cell/);
	const staticClip = project.manifest.rig.animations[1];
	staticClip.cells = 1;
	await expect(planBodyEdit(project, { ...target, cell: 0 }, before, after)).rejects.toThrow(
		/non-Standing body source cell/
	);
	staticClip.cells = 2;
	await expect(planBodyEdit(project, target, after, before)).rejects.toThrow(/stored source/);
	await expect(planBodyEdit(project, target, before, makeImg(1, 1))).rejects.toThrow(/dimensions/);
	await expect(planBodyEdit(project, target, before, before)).resolves.toBeNull();
	const empty = makeImg(before.w, before.h);
	const plan = (await planBodyEdit(project, target, before, empty))!;
	expect(plan.emptyBody).toBe(true);
	expect(plan.images.get(plan.writes[0].after)).toEqual(empty);
	before.data[0]++;
	await expect(planBodyEdit(project, target, before, after)).rejects.toThrow(/stored hash/);
});
