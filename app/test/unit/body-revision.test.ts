import { expect, test } from 'vitest';
import { planBodyEdit } from '../../src/lib/frames/body-edit.ts';
import { applyBodyEdit } from '../../src/lib/frames/body-revision.ts';
import { editedHistory } from '../../src/lib/frames/history.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { flipH } from '../../src/lib/rig/mirror.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { cellHash } from '../../src/lib/rig/rig.ts';
import type { Project } from '../../src/lib/store/manifest.ts';
import { equipmentFixture } from './equipment-fixture.ts';

const target = { clip: 'walk', direction: 'east', cell: 1 } as const;
const pose = (x: number) => LABELS.map((label) => ({ label, x, y: 0.5 }));

async function fixture() {
	const project = await equipmentFixture();
	const { items, rig } = project.manifest;
	const [body, hat] = items;
	const original = body.layers[0].cells!.rest.south![0]!;
	const before = project.images.get(original)!;
	const reflected = flipH(before);
	const mirror = await cellHash(reflected);
	project.images.set(mirror, reflected);
	const after = { ...before, data: before.data.slice() };
	after.data[(50 * 64 + 20) * 4]++;

	rig.directions.push({ id: 'east' }, { id: 'west', mirrorOf: 'east' });
	rig.animations.push({
		id: 'walk',
		cells: 2,
		frames: [1, 0, 1].map((cell) => ({ cell, ms: 100 })),
		loop: true,
		sources: {
			east: {
				route: 'skeleton-v3',
				reference: original,
				keypoints: [pose(0.5), pose(0.5)],
				measured: [pose(0.24), pose(0.25)],
				provenance: [0]
			}
		}
	});
	rig.anchors = {
		hip: {
			walk: {
				east: [
					[24, 26],
					[25, 26]
				]
			}
		}
	};
	body.provenance = [
		{
			endpoint: 'animate-with-skeleton-v3',
			params: {},
			requestHash: original,
			seed: 1,
			createdAt: '2026-11-01T00:00:00Z',
			produced: ['walk/east/0', 'walk/east/1']
		}
	];
	body.layers[0].cells!.walk = { east: [original, original], west: [mirror, mirror] };
	const art = hat.layers[0].cells!.rest.south![0]!;
	hat.layers[0].cells!.walk = { east: [null, art] };
	hat.coverage!.push('walk/east/1');
	hat.baseCut = { walk: { east: [null, [1]] } };
	items.push(
		{ ...structuredClone(hat), id: 'stale', status: 'stale' },
		{ ...structuredClone(hat), id: 'missing', coverage: ['walk/east/0'] }
	);
	return { project, original, before, after, mirror };
}

test('stages linked native body cells and history while retaining gear and paid records', async () => {
	const { project, before, after, original, mirror } = await fixture();
	const plan = (await planBodyEdit(project, target, before, after))!;
	const snapshot = structuredClone(project);
	const staged = await applyBodyEdit(project, plan, 'body-r1');
	const [body, ...gear] = staged.manifest.items;
	const edited = await cellHash(after);
	const flipped = await cellHash(flipH(after));
	expect(body.layers[0].cells!.walk).toEqual({ east: [original, edited], west: [mirror, flipped] });
	expect(staged.images).toEqual(
		new Map([
			[edited, after],
			[flipped, flipH(after)]
		])
	);
	expect(staged.manifest.rig.baseHash).toBe(body.baseHash);
	expect(body.baseHash).not.toBe(snapshot.manifest.rig.baseHash);
	expect(body.provenance).toEqual(snapshot.manifest.items[0].provenance);
	expect(staged.manifest.rig.animations).toEqual(snapshot.manifest.rig.animations);
	expect(gear).toEqual(snapshot.manifest.items.slice(1));
	expect(editedHistory(staged.manifest, body).map(({ latest }) => latest.layers[0])).toEqual([
		{ id: 'main', before: original, after: edited },
		{ id: 'main', before: mirror, after: flipped }
	]);
	expect(staged.unresolvedFitting).toEqual(
		[
			{ key: 'walk/east/1', beforeBody: original, afterBody: edited },
			{ key: 'walk/west/1', beforeBody: mirror, afterBody: flipped }
		].flatMap((frame) => [
			{ ...frame, itemId: 'hat', priorFit: 'review' },
			{ ...frame, itemId: 'stale', priorFit: 'stale' },
			{ ...frame, itemId: 'missing', priorFit: 'missing' }
		])
	);
	expect(project).toEqual(snapshot);
});

test('rebases over a separate body cell edit and unrelated wardrobe and playback changes', async () => {
	const { project, before, after } = await fixture();
	delete project.manifest.items[0].layers[0].cells!.walk.west;
	const plan = (await planBodyEdit(project, target, before, after))!;
	const other = (await planBodyEdit(project, { ...target, cell: 0 }, before, after))!;
	const staged = await applyBodyEdit(project, other, 'body-r0');
	const fresh = {
		manifest: staged.manifest,
		images: new Map([...project.images, ...staged.images])
	};
	const { manifest } = fresh;
	const hat = (manifest.items[1] = structuredClone(manifest.items[1]));
	hat.coverage!.push('walk/east/0');
	hat.name = 'New hat name';
	manifest.items.reverse();
	manifest.rig = structuredClone(manifest.rig);
	manifest.rig.animations[1].frames[0].ms = 150;
	manifest.rig.animations[1].sources!.east!.measured![0][0].x = 0.3;
	const result = await applyBodyEdit(fresh, plan, 'body-r1');
	const body = result.manifest.items.find(({ id }) => id === manifest.rig.baseItem)!;
	const edited = await cellHash(after);
	expect(body.layers[0].cells!.walk).toEqual({ east: [edited, edited] });
	expect(body.frameEdits?.map(({ id }) => id)).toEqual(['body-r0', 'body-r1']);
	expect(result.manifest.items.find(({ id }) => id === hat.id)).toEqual(hat);
	expect(result.manifest.rig.animations).toEqual(manifest.rig.animations);
	expect(result.unresolvedFitting).toContainEqual({
		itemId: 'hat',
		key: 'walk/west/1',
		beforeBody: await cellHash(flipH(before)),
		afterBody: await cellHash(flipH(after)),
		priorFit: 'stale'
	});
});

test('carries fitting evidence across successive revisions and linked mirror cells', async () => {
	const { project, before, after, original, mirror } = await fixture();
	const [body, hat] = project.manifest.items;
	const art = hat.layers[0].cells!.walk.east![1];
	hat.layers[0].cells!.walk.east![0] = art;
	hat.coverage!.push('walk/east/0');
	const reloaded = (
		start: Project,
		revision: Awaited<ReturnType<typeof applyBodyEdit>>
	): Project => ({
		manifest: structuredClone(revision.manifest),
		images: new Map([...start.images, ...revision.images])
	});

	const first = await applyBodyEdit(
		project,
		(await planBodyEdit(project, target, before, after))!,
		'first'
	);
	const fresh = reloaded(project, first);
	const other = { ...target, cell: 0 };
	const second = await applyBodyEdit(
		fresh,
		(await planBodyEdit(fresh, other, before, after))!,
		'second',
		structuredClone(first.bodyFitting)
	);
	const accepted = reloaded(fresh, second);
	const third = await applyBodyEdit(
		accepted,
		(await planBodyEdit(accepted, target, after, before))!,
		'third',
		structuredClone(second.bodyFitting)
	);
	expect(third.bodyFitting.revisionId).toBe('third');
	expect(third.bodyFitting.carried.map(({ itemId }) => itemId)).toEqual(['hat', 'missing']);
	expect(third.bodyFitting.carried[0]).toMatchObject({
		itemId: hat.id,
		baseHash: body.baseHash,
		pending: [
			{ key: 'walk/east/1', revisionId: 'third', afterBody: original },
			{ key: 'walk/west/1', revisionId: 'third', afterBody: mirror },
			{ key: 'walk/east/0', revisionId: 'second' },
			{ key: 'walk/west/0', revisionId: 'second' }
		]
	});
	expect(third.bodyFitting.carried[1].pending).toEqual(
		expect.arrayContaining([expect.objectContaining({ key: 'walk/east/1', revisionId: 'third' })])
	);
	expect(third.manifest.items[1]).toEqual(hat);
	expect(first.bodyFitting.carried[0].pending.map(({ revisionId }) => revisionId)).toEqual([
		'first',
		'first'
	]);

	const proposed = (await planBodyEdit(accepted, target, after, before))!;
	await expect(applyBodyEdit(accepted, proposed, 'third', first.bodyFitting)).rejects.toThrow(
		'no longer matches'
	);
});

const conflicts: [name: string, change: (project: Project) => void][] = [
	[
		'source artwork',
		({ manifest: { items } }) => {
			items[0].layers[0].cells!.walk.east![1] = null;
		}
	],
	[
		'native pivot',
		({ manifest: { rig } }) => {
			rig.pivot.x++;
		}
	],
	[
		'rig geometry behind explicit layer dimensions',
		({ manifest: { items, rig } }) => {
			for (const item of items) {
				for (const layer of item.layers) {
					layer.cell ??= { ...rig.cell };
					layer.pivot ??= { ...rig.pivot };
				}
			}
			rig.cell.w++;
		}
	],
	[
		'mirror relation',
		({ manifest: { rig } }) => {
			delete rig.directions[2].mirrorOf;
		}
	],
	[
		'mirror artwork',
		({ images, manifest: { items } }) => {
			const hash = items[0].layers[0].cells!.walk.west![1]!;
			images.get(hash)!.data[0]++;
		}
	],
	[
		'measured pose',
		({ manifest: { rig } }) => {
			rig.animations[1].sources!.east!.measured![1][0].x = 0.4;
		}
	],
	[
		'anchor point',
		({ manifest: { rig } }) => {
			rig.anchors!.hip!.walk.east![1][0]++;
		}
	],
	[
		'coverage',
		({ manifest: { items } }) => {
			items[1].coverage!.pop();
		}
	],
	[
		'cut',
		({ manifest: { items } }) => {
			items[1].baseCut!.walk.east![1] = [2];
		}
	],
	[
		'gear artwork',
		({ manifest: { items } }) => {
			items[1].layers[0].cells!.walk.east![1] = null;
		}
	],
	[
		'wardrobe membership',
		({ manifest: { items } }) => {
			items.push({ ...structuredClone(items[1]), id: 'new' });
		}
	]
];

test.each(conflicts)('refuses changed %s at apply time', async (_name, change) => {
	const { project, before, after } = await fixture();
	const plan = (await planBodyEdit(project, target, before, after))!;
	change(project);
	await expect(applyBodyEdit(project, plan, 'body-r1')).rejects.toThrow(/dependencies changed/);
});

test('refuses an erased body cell', async () => {
	const { project, before } = await fixture();
	const plan = (await planBodyEdit(project, target, before, makeImg(before.w, before.h)))!;
	await expect(applyBodyEdit(project, plan, 'body-r1')).rejects.toThrow(/cannot be empty/);
});
