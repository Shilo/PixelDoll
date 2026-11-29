import { afterEach, expect, test, vi } from 'vitest';
import {
	bodyAction,
	createCharacter,
	missingItemMoves,
	reservedMove,
	type CreateSpec,
	type MoveSpec
} from '../../src/studio/create.ts';
import { estimate, moveEstimate } from '../../src/studio/movePricing.ts';
import { movePlan } from '../../src/studio/apiPlans.ts';
import { coverage } from '../../src/studio/itemRoute.ts';
import { queue, type JobRec } from '../../src/lib/pixellab/queue.ts';
import * as db from '../../src/lib/store/db.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import {
	DIRECTIONS,
	cellKeys,
	validateRig,
	type DirectionName,
	type Keypoint,
	type Sha256
} from '../../src/lib/rig/rig.ts';
import { rigReady } from '../../src/lib/rig/setup.ts';
import { planItem } from '../../src/lib/items/items.ts';
import type { RigCtx } from '../../src/lib/items/run.ts';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import { decodePngBytes, encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { exportFiles } from '../../src/lib/export/export.ts';
import {
	buildPresentation,
	resolveLive,
	resolvePreview
} from '../../src/studio/experience/presentation.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import type { Project } from '../../src/lib/store/manifest.ts';

/** Top-down 4: three generated views with west mirrored from east. */
const TOP_DOWN_4: CreateSpec['directions'] = [
	{ id: 'south' },
	{ id: 'east' },
	{ id: 'north' },
	{ id: 'west', mirrorOf: 'east' }
];
afterEach(() => vi.restoreAllMocks());
const points = (i: number): Keypoint[] =>
	LABELS.map((label, k) => ({ label, x: 0.3 + k * 0.01 + i * 0.001, y: 0.3 + k * 0.02 }));

/** Runs createCharacter offline: draw, re-import and standing joints answer from memory; anything else is a test failure. */
async function create(spec: CreateSpec) {
	const view = (i: number) => {
		const im = makeImg(spec.size, spec.size);
		for (let y = 8; y < spec.size - 4; y++)
			for (let x = 18; x < 28; x++)
				im.data.set([60 + i * 20, 90, 120, 255], (y * spec.size + x) * 4);
		return im;
	};
	const pngs = new Map(
		await Promise.all(
			DIRECTIONS.map(
				async (d, i) =>
					[
						d,
						new Blob([(await encodePngBytes(view(i))) as Uint8Array<ArrayBuffer>], {
							type: 'image/png'
						})
					] as const
			)
		)
	);
	const refs = Object.fromEntries(
		DIRECTIONS.map((d, i) => [
			d,
			{ keypoints: Object.fromEntries(points(i).map(({ label, x, y }) => [label, { x, y }])) }
		])
	);
	vi.spyOn(db, 'get').mockResolvedValue(undefined);
	vi.spyOn(db, 'getBlob').mockImplementation(async (sha) => pngs.get(sha as DirectionName));
	vi.spyOn(db, 'askPersist').mockImplementation(() => {});
	let saved!: { rec: StoredProject; blobs: Map<string, Blob> };
	vi.spyOn(db, 'putCharacter').mockImplementation(async (_id, rec, blobs) => {
		saved = { rec: rec as StoredProject, blobs };
	});
	const done = (req: { path: string; body?: unknown }, extra: object) =>
		({
			state: 'done',
			endpoint: req.path,
			params: req.body,
			requestHash: req.path,
			createdAt: 0,
			gens: 0,
			usd: 0,
			jobs: [],
			...extra
		}) as unknown as JobRec;
	const enqueue = vi.spyOn(queue, 'enqueue').mockImplementation(async (req) => {
		if (
			req.path === '/create-character-v3' &&
			!(req.body as { reference_image?: unknown }).reference_image
		)
			return done(req, { jobs: [{ results: DIRECTIONS.map((label) => ({ label, sha: label })) }] });
		if (req.path === '/create-character-v3')
			return done(req, { response: { character_id: 'managed' } });
		if (req.path === '/characters/managed')
			return done(req, { response: { skeletons: { '2d_references': refs } } });
		throw new Error(`Creation must not send ${req.path}`);
	});
	const views: { id: DirectionName; img: Img }[][] = [];
	await createCharacter(
		spec,
		() => {},
		(v) => views.push(v)
	);
	const images = new Map<string, Img>(
		await Promise.all(
			[...saved.blobs].map(
				async ([h, b]) =>
					[`sha256:${h}`, await decodePngBytes(new Uint8Array(await b.arrayBuffer()))] as [
						string,
						Img
					]
			)
		)
	);
	const project: Project = { manifest: saved.rec.manifest, images };
	return { rec: saved.rec, project, views, paths: enqueue.mock.calls.map(([req]) => req.path) };
}

test('creation publishes a Default-only rig that items, moves, exports and live modes accept', async () => {
	const { rec, project, views, paths } = await create({
		name: 'Default',
		description: 'body',
		size: 48,
		seed: 7,
		directions: TOP_DOWN_4,
		projectId: 'rig-default-first'
	});
	// two v3 creates and one free skeleton read: no animation, motion or estimate calls
	expect(paths).toEqual(['/create-character-v3', '/create-character-v3', '/characters/managed']);
	const rig = rec.manifest.rig,
		base = rec.manifest.items[0].layers[0];
	expect(rig.directions).toEqual([
		{ id: 'south' },
		{ id: 'east' },
		{ id: 'north' },
		{ id: 'west', mirrorOf: 'east' }
	]);
	expect(views).toHaveLength(1);
	expect(views[0].map((v) => v.id)).toEqual(rig.directions.map((d) => d.id));
	expect(rig.animations.map(({ sources: _, ...a }) => a)).toEqual([
		{ id: 'default', cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] }
	]);
	for (const d of ['south', 'east', 'north'] as const) {
		expect(rig.animations[0].sources![d]).toMatchObject({
			motion: 'imported-rest',
			reference: rig.rest![d]!.image,
			keypoints: [rig.rest![d]!.keypoints]
		});
		expect(base.cells!.default![d]).toEqual([rig.rest![d]!.image]); // the cell is the standing view itself, so dressed views fit it
	}
	expect(rig.pivot).toEqual({ x: expect.any(Number), y: expect.any(Number) });
	expect(
		validateRig(
			rig,
			Object.fromEntries(
				cellKeys(rig).map((k) => {
					const [a, d, i] = k.split('/');
					return [k, base.cells![a][d as DirectionName]![+i]!];
				})
			) as Record<string, Sha256>
		)
	).toEqual([]);
	expect(Object.keys(rec.skeletons!).sort()).toEqual(cellKeys(rig).sort());
	expect(rigReady(rec)).toBe(true);
	// an item is dressed only: Default reuses the dressed standing view, nothing to pose yet
	const plan = planItem(rig, {
		...coverage({ rec } as RigCtx),
		method: 'skel',
		key: 'green',
		slot: 'back'
	});
	expect(plan.map((c) => c.kind)).toEqual(['dress']);
	// live modes and Preview show the Default move while idle and walk are missing
	const a = buildPresentation(project);
	expect(resolveLive(a, { velocity: { x: 0, y: 0 } })).toMatchObject({
		kind: 'animation',
		clip: 'default',
		direction: 'south'
	});
	expect(resolveLive(a, { velocity: { x: 1, y: 0 } })).toMatchObject({
		kind: 'animation',
		clip: 'default',
		direction: 'east'
	});
	expect(resolvePreview(a, { clip: 'default', direction: 'west' })).toMatchObject({
		kind: 'animation',
		clip: 'default',
		issue: null
	});
	// every exporter accepts a one-frame move
	const exported = await exportFiles(project, {
		engines: ['generic', 'godot', 'phaser', 'unity', 'aseprite', 'gdevelop'],
		baked: true
	});
	expect(exported.errors).toEqual([]);
	expect(exported.entries.some((e) => e.name.includes('default'))).toBe(true);
});

test('the Idle and Walk presets keep their request counts and estimates', async () => {
	const { rec } = await create({
		name: 'Default',
		description: 'body',
		size: 48,
		seed: 7,
		directions: TOP_DOWN_4,
		projectId: 'rig-default-moves'
	});
	const specs: MoveSpec[] = [
		{ id: 'idle', action: 'idle', frames: 8, items: [], seed: 7, poseStyle: 'visible-side-v1' },
		{ id: 'walk', action: 'walk', frames: 8, items: [], seed: 7, poseStyle: 'visible-side-v1' }
	];
	// Creation + idle + walk = the pre-Default-first creation estimate (35.25 gens for Top-down 4).
	expect(
		estimate({ size: 48, directions: TOP_DOWN_4 }).gens +
			specs.reduce((n, s) => n + moveEstimate(rec.manifest, s).gens, 0)
	).toBeCloseTo(35.25);
	const calls = specs.flatMap((s) => movePlan(rec, s));
	expect(calls.filter((c) => c.path === '/animate-with-skeleton-v3')).toHaveLength(3 * 2);
	expect(calls.filter((c) => c.path === '/characters/animations')).toHaveLength(3);
	expect(calls.filter((c) => c.path === '/estimate-skeleton')).toHaveLength(3 * (4 + 8 + 8));
	expect(
		calls
			.filter((c) => c.path === '/animate-with-skeleton-v3')
			.map((c) => c.body as { action: string; seed: number })
	).toEqual(
		specs.flatMap((spec) =>
			Array(3).fill(expect.objectContaining({ action: bodyAction(spec), seed: 108 }))
		)
	);
});

test('an item saved before idle and walk existed gets items-only poses for exactly the moves it lacks', async () => {
	const { rec } = await create({
		name: 'Default',
		description: 'body',
		size: 48,
		seed: 7,
		directions: TOP_DOWN_4,
		projectId: 'rig-default-extend'
	});
	const m = rec.manifest,
		dirs = m.rig.directions.filter((d) => !d.mirrorOf).map((d) => d.id);
	const cells = (n: number) =>
		Object.fromEntries(dirs.map((d) => [d, Array.from({ length: n }, () => 'x' as Sha256)]));
	m.rig.animations.push({
		id: 'walk',
		cells: 8,
		loop: true,
		frames: [],
		sources: Object.fromEntries(
			dirs.map((d) => [
				d,
				{
					route: 'skeleton-v3',
					reference: 'r' as Sha256,
					keypoints: Array.from({ length: 8 }, () => points(0)),
					motion: 'managed-skeleton-v3:walking-8-frames'
				}
			])
		)
	});
	const covered = (anim: string, n: number) =>
		dirs.flatMap((d) => Array.from({ length: n }, (_, i) => `${anim}/${d}/${i}`));
	const cape = {
		id: 'cape',
		name: 'Cape',
		slot: 'back',
		status: 'accepted',
		route: 'skeleton-pose',
		key: 'green',
		// Posing starts from the item's standing design in each view.
		dressed: Object.fromEntries(dirs.map((d) => [d, 'x' as Sha256])),
		baseHash: m.rig.baseHash,
		layers: [{ cells: { default: cells(1) } }],
		coverage: covered('default', 1)
	};
	m.items.push(cape as never);
	const base = m.items.find((i) => i.id === m.rig.baseItem)!.layers[0];
	base.cells = { ...base.cells, walk: { ...cells(8), [dirs[0]]: [] } }; // the body lacks walk facing the first direction
	// the Default move (standing views) is never re-posed; walk is, with this item only, where the body has frames
	expect(missingItemMoves(m, 'cape', 'skeleton', 9)).toEqual([
		{
			id: 'walk',
			frames: 8,
			items: ['cape'],
			dirs: dirs.slice(1),
			itemsOnly: true,
			fitItem: true,
			seed: 9
		}
	]);
	expect(missingItemMoves(m, 'cape', 'anchor', 9)).toMatchObject([
		{ id: 'walk', dirs: dirs.slice(1), itemMethod: 'anchor' }
	]);
	cape.layers[0].cells = { default: cells(1), walk: cells(8) } as never;
	cape.coverage = [...covered('default', 1), ...covered('walk', 8)];
	expect(missingItemMoves(m, 'cape', 'anchor', 9)).toEqual([]);
	expect(missingItemMoves(m, 'no-such-item', 'anchor', 9)).toEqual([]);
	// Without stored keypoints, the saved rest design can still be redrawn on the existing frames.
	cape.layers[0].cells = { default: cells(1) } as never;
	cape.coverage = covered('default', 1);
	for (const src of Object.values(m.rig.animations.find((a) => a.id === 'walk')!.sources!))
		src!.keypoints = [];
	expect(missingItemMoves(m, 'cape', 'skeleton', 9)).toMatchObject([
		{ id: 'walk', dirs: dirs.slice(1), itemMethod: 'anchor' }
	]);
});

test('Standing and its saved key are reserved move names', () => {
	expect(reservedMove('default')?.message).toMatch(/Standing is reserved for the standing state/);
	expect(reservedMove('standing')?.message).toMatch(/Standing is reserved for the standing state/);
	expect(reservedMove('dance')).toBeUndefined();
});
