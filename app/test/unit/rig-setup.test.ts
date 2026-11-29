import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { loadFixture } from '../../src/lib/compose/fixture.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { readCharacterZip } from '../../src/lib/store/import.ts';
import { zip } from '../../src/lib/store/zip.ts';
import {
	attachImportedRig,
	importedClipSource,
	rigReady,
	setupPlan
} from '../../src/lib/rig/setup.ts';
import {
	LABELS,
	ACTIONS,
	AUTHORED,
	authoredPoses,
	fromApi,
	hasAll
} from '../../src/lib/rig/poses.ts';
import { DIRECTIONS, cellHash, validateRig, type Keypoint } from '../../src/lib/rig/rig.ts';
import { riderContact } from '../../src/studio/experience/mounts.ts';
import { flipSkeleton } from '../../src/lib/rig/skeleton.ts';
import { editStandingJoints, moveJoint, standingJointViews } from '../../src/lib/rig/joint-edit.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import { flipH, planDirections } from '../../src/lib/rig/mirror.ts';
import { paddedPoses, poseBatches, rawClip } from '../../src/lib/rig/clips.ts';
import { itemRoute, padOf, planItem, posable } from '../../src/lib/items/items.ts';
import { baseCell, defaultMethod } from '../../src/lib/items/run.ts';
import { coverage } from '../../src/studio/itemRoute.ts';
import { setupRecoveryChoices } from '../../src/studio/setup.ts';
import { Queue, type JobRec } from '../../src/lib/pixellab/queue.ts';

const pose = (dx = 0): Keypoint[] =>
	LABELS.map((label, i) => ({
		label,
		x: (25 + dx + (i % 4)) / 64,
		y: (12 + Math.floor(i / 4) * 8) / 64
	}));
async function source() {
	const im = makeImg(64, 64);
	for (let y = 10; y < 60; y++)
		for (let x = 25; x < 38; x++) im.data.set([180, 100, 90, 255], (y * 64 + x) * 4);
	const png = await encodePngBytes(im);
	return (
		await readCharacterZip(
			await zip([
				{
					name: 'metadata.json',
					data: new TextEncoder().encode(
						JSON.stringify({
							name: 'Red-haired hero',
							prompt: 'red hair, blue coat and boots',
							view: 'side'
						})
					)
				},
				...['south', 'east', 'north', 'west'].map((dir) => ({
					name: `rotations/${dir}.png`,
					data: png
				})),
				...Array.from({ length: 16 }, (_, i) => ({
					name: `animations/walk/south/frame_${i}.png`,
					data: png
				})),
				...Array.from({ length: 2 }, (_, i) => ({
					name: `animations/blink/south/frame_${i}.png`,
					data: png
				}))
			])
		)
	).project;
}

test('standing corrections update fitting for matching artwork and its mirror without rewriting generated poses', async () => {
	const { manifest } = await source();
	const { rig } = manifest;
	const body = manifest.items.find((item) => item.id === rig.baseItem)!.layers[0].cells!;
	const image = body.default.east![0]!;
	const points = pose().map((point) => ({ ...point, depth: 123, z_index: -1 }));
	rig.rest = { east: { image, keypoints: points } };
	rig.directions = [{ id: 'east' }, { id: 'west', mirrorOf: 'east' }];
	const standing = rig.animations.find(({ id }) => id === 'default')!;
	standing.sources = { east: importedClipSource(image, [points], [], true) };
	const measured = moveJoint(points, 'NECK', { x: 0.36, y: 0.225 });
	standing.sources.east!.measured = [measured];
	const move = rig.animations.find(({ id }) => id === 'walk')!;
	move.sources = {
		east: { route: 'skeleton-v3', reference: image, keypoints: [points], provenance: [] }
	};
	const original = fromApi(points, rig.cell);
	const record: StoredProject = {
		id: 'rig-test',
		savedAt: '',
		origin: 'studio',
		manifest,
		skeletons: { 'default/east/0': { ...original, NECK: { x: 29, y: 18, z: 1 } } }
	};
	expect(standingJointViews(rig).map(({ id, source }) => [id, source])).toEqual([
		['east', 'east'],
		['west', 'east']
	]);
	const edited = moveJoint(points, 'RIGHT ARM', { x: 30 / rig.cell.w, y: 0.75 });
	const after = editStandingJoints(record, { east: edited });
	const next = after.manifest.rig;
	expect(next.rest!.east!.keypoints).toEqual(edited);
	expect(next.animations.find(({ id }) => id === 'default')?.sources?.east).toMatchObject({
		keypoints: [edited],
		measured: [moveJoint(measured, 'RIGHT ARM', { x: 30 / rig.cell.w, y: 0.75 })]
	});
	expect(next.animations.find(({ id }) => id === 'walk')).toEqual(move);
	expect(after.skeletons?.['default/east/0'].NECK).toEqual({ x: 29, y: 18, z: 1 });
	expect(next.anchors?.hand_r?.default?.east).toEqual([[30, 60]]);
	expect(next.anchors?.hand_r?.default?.west).toEqual([[50, 60]]);
	expect(next.anchors?.neck).toEqual(rig.anchors?.neck);
	expect(after.manifest.items).toEqual(manifest.items);
	expect(next.baseHash).toBe(rig.baseHash);
	expect(rig.rest.east?.keypoints).toEqual(points);
	expect(() => editStandingJoints(record, { west: edited })).toThrow(/Review the standing joints/);
	expect(() => editStandingJoints(record, { east: edited.slice(1) })).toThrow(
		/Review the standing joints/
	);
	expect(moveJoint(points, 'RIGHT ARM', { x: -10, y: 2 })).toContainEqual({
		label: 'RIGHT ARM',
		x: 0,
		y: 1,
		depth: 123,
		z_index: -1
	});
});

test('standing recovery rejects alternatives that retain any of the failed images', async () => {
	const project = await source();
	const { animations } = project.manifest.rig;
	const cells = project.manifest.items[0].layers[0].cells!;
	const first = cells.default.south![0]!;
	const variant = async (red: number) => {
		const image = structuredClone(project.images.get(first)!);
		const pixel = image.data.findIndex((value, i) => i % 4 === 3 && value === 255);
		image.data[pixel - 3] = red;
		const hash = await cellHash(image);
		project.images.set(hash, image);
		return hash;
	};
	const second = await variant(125),
		clear = await variant(150);
	cells.default.east = [second];
	for (const [id, east] of [
		['partial-fix', second],
		['clear-pose', clear]
	] as const) {
		animations.push({ id, kind: 'state', cells: 1, loop: false, frames: [{ cell: 0, ms: 100 }] });
		cells[id] = { south: [clear], east: [east], north: [clear], west: [clear] };
	}
	await expect(
		setupRecoveryChoices(project, ['partial-fix', 'clear-pose'], [first, second])
	).resolves.toEqual(['clear-pose']);
	project.manifest.rig.rest = { east: { image: second, keypoints: [] } };
	await expect(setupRecoveryChoices(project, ['clear-pose'], [second])).resolves.toEqual([]);
});

test('setting up an import keeps the exact generated move poses, skeletons, and anchors', async () => {
	const project = await source();
	const { m, images } = { m: project.manifest, images: project.images };
	const walk = m.rig.animations.find(({ id }) => id === 'walk')!;
	const hash = m.items[0].layers[0].cells!.walk.south![0]!;
	const requested = Array.from({ length: walk.cells }, () => pose(2));
	const generated = {
		route: 'skeleton-v3',
		reference: hash,
		referenceKeypoints: pose(),
		motion: 'authored:walk',
		keypoints: requested,
		measured: requested.map(() => pose()),
		provenance: []
	} as const;
	walk.sources = { south: { ...generated, provenance: [] } };
	const anchors: [number, number][] = Array.from({ length: walk.cells }, () => [9, 11]);
	m.rig.anchors = { hand_r: { walk: { south: anchors } } };
	const skeleton = fromApi(pose(3), m.rig.cell);
	const plan = await setupPlan(project);
	expect(images.has(hash)).toBe(true);
	expect(plan.frames.has(hash)).toBe(false);
	const measurements = new Map([...plan.frames.keys()].map((key) => [key, pose()]));
	const attached = await attachImportedRig(project, plan, measurements, [], {
		skeletons: { 'walk/south/0': skeleton }
	});
	expect(attached.manifest.rig.animations.find(({ id }) => id === 'walk')?.sources?.south).toEqual(
		generated
	);
	expect(attached.manifest.rig.anchors?.hand_r?.walk?.south).toEqual(anchors);
	expect(attached.skeletons['walk/south/0']).toEqual(skeleton);
	expect(attached.manifest.items[0].layers[0].cells).toEqual(m.items[0].layers[0].cells);
});

test('standing items bought before setup reuse their dressed references only for the exact registered standing body', async () => {
	const project = await source(),
		m = project.manifest,
		base = m.items[0],
		plan = await setupPlan(project);
	const dressed = Object.fromEntries(
		m.rig.directions.map((d) => [d.id, base.layers[0].cells!.default![d.id]![0]!])
	);
	const item = {
		...structuredClone(base),
		id: 'bought-hat',
		slot: 'head',
		route: 'ea2-anchor' as const,
		key: 'green' as const,
		standing: 'default',
		dressed
	};
	m.items.push(item);
	const result = await attachImportedRig(
		project,
		plan,
		new Map([...plan.frames].map(([h]) => [h, pose()])),
		[]
	);
	expect(result.manifest.items[1].route).toBe('skeleton-pose');
	expect(result.manifest.items[1].dressed).toEqual(dressed);
	expect(posable(result.manifest).map((i) => i.id)).toEqual(['bought-hat']);
	expect(item.route).toBe('ea2-anchor'); // the source is immutable
	item.standing = 'walk'; // an animated clip is never promoted, even if its first frame happens to match
	const wrong = await attachImportedRig(
		project,
		plan,
		new Map([...plan.frames].map(([h]) => [h, pose()])),
		[]
	);
	expect(wrong.manifest.items[1].route).toBe('ea2-anchor');
	item.standing = 'default';
	item.dressed = { south: dressed.south };
	const incomplete = await attachImportedRig(
		project,
		plan,
		new Map([...plan.frames].map(([h]) => [h, pose()])),
		[]
	);
	expect(incomplete.manifest.items[1].route).toBe('ea2-anchor');
});

test('setup attaches measured poses, anchors, independent QA and provenance without repainting pixels', async () => {
	const project = await source(),
		original = structuredClone(project.manifest);
	const plan = await setupPlan(project);
	expect(plan.frames.size).toBe(1); // identical images reuse a cached estimate
	expect(plan.gens).toBe(0.35);
	const measurements = new Map([...plan.frames].map(([h]) => [h, pose()]));
	const result = await attachImportedRig(project, plan, measurements, []);
	expect(project.manifest).toEqual(original);
	expect(result.manifest.rig.baseHash).toBe(original.rig.baseHash);
	expect(result.manifest.items[0].layers).toEqual(original.items[0].layers);
	expect(result.manifest.rig.view).toBe('side');
	expect(result.manifest.rig.directions.every((d) => !d.mirrorOf)).toBe(true);
	expect(result.manifest.rig.rest?.west?.keypoints).toEqual(pose());
	const qa = result.rigQa as { clips: Record<string, { adherence: number | null }> };
	expect(qa.clips['walk/south'].adherence).toBeNull(); // never self-score an estimated original as perfectly followed
	expect(result.skeletons['walk/south/15']).toBeDefined();
	expect(result.manifest.rig.anchors?.neck?.walk?.south).toHaveLength(16);
	expect(result.manifest.rig.anchors?.neck?.walk?.west).toBeUndefined(); // preserve sparse coverage
	const rec = {
		id: 'rig-fixture',
		savedAt: '',
		origin: 'studio' as const,
		manifest: result.manifest,
		character: { id: 'managed-fixture', looks: 'red hair, blue coat and boots' }
	};
	expect(rigReady(rec)).toBe(true);
	const ctx = { rec, project: { manifest: result.manifest, images: result.images } },
		selected = coverage(ctx);
	expect(defaultMethod(ctx, selected)).toBe('skel');
	expect(padOf('main_hand', defaultMethod(ctx, selected))).toBe(16);
	const calls = planItem(result.manifest.rig, {
		...selected,
		method: 'skel',
		slot: 'main_hand',
		key: 'green'
	});
	expect(calls.filter((c) => c.kind === 'pose').every((c) => c.cells.length <= 15)).toBe(true);
	expect(calls.filter((c) => c.kind === 'pose').flatMap((c) => c.cells)).toHaveLength(18);
	expect(calls.some((c) => c.kind === 'pose' && c.cells.some((k) => k.startsWith('rest/')))).toBe(
		false
	);
	expect(baseCell(ctx, 'walk/south/15')).toEqual(
		project.images.get(await cellHash([...plan.frames.values()][0]))
	);
});

test('draw-only setup checks a trusted grayscale standing alias once and fits its displayed frame', async () => {
	const project = await source();
	const { rig, items } = project.manifest;
	const standing = rig.animations.find(({ id }) => id === 'default')!;
	const original = items[0].layers[0].cells!.default.east![0]!;
	const gray = structuredClone(project.images.get(original)!);
	for (let i = 0; i < gray.data.length; i += 4)
		if (gray.data[i + 3]) gray.data.set([125, 125, 125], i);
	const rendered = await cellHash(gray);
	project.images.set(rendered, gray);
	rig.directions = [{ id: 'east' }];
	rig.animations = [standing];
	rig.rest = Object.fromEntries(DIRECTIONS.map((dir) => [dir, { image: original, keypoints: [] }]));
	standing.sources = { east: importedClipSource(original, [], [], true) };
	items[0].layers[0].cells = { default: { east: [rendered] } };

	const plan = await setupPlan(project);
	expect(plan.gens).toBe(0.35);
	expect([...plan.frames.keys()]).toEqual([original]);
	const result = await attachImportedRig(project, plan, new Map([[original, pose()]]), []);
	expect(result.manifest.items[0].layers[0].cells).toEqual({ default: { east: [rendered] } });
	expect(result.manifest.rig.rest?.east).toEqual({ image: original, keypoints: pose() });
	expect(result.manifest.rig.animations[0].sources?.east).toMatchObject({
		reference: original,
		motion: 'imported-rest',
		keypoints: [pose()]
	});
	expect(result.skeletons['default/east/0']).toEqual(fromApi(pose(), rig.cell));
	expect(result.manifest.rig.anchors?.neck?.default?.east).toHaveLength(1);

	// The same differently colored pixels without the standing binding still need their own check.
	delete standing.sources;
	const independent = await setupPlan(project);
	expect(independent.gens).toBe(0.45);
	expect([...independent.frames.keys()]).toEqual([original, rendered]);
	const separate = await attachImportedRig(
		project,
		independent,
		new Map([
			[original, pose()],
			[rendered, pose(2)]
		]),
		[]
	);
	expect(separate.manifest.rig.animations[0].sources?.east?.motion).toBe('estimated:frozen-import');
	expect(separate.skeletons['default/east/0']).toEqual(fromApi(pose(2), rig.cell));
});

test('a move with an unmeasured frame is skipped and marked to make again; the rest of the rig is ready', async () => {
	const project = await source(),
		base = project.manifest.items[0].layers[0],
		odd = makeImg(64, 64);
	for (let y = 12; y < 60; y++)
		for (let x = 26; x < 38; x++) odd.data.set([170, 90, 80, 255], (y * 64 + x) * 4);
	const oddHash = await cellHash(odd);
	project.images.set(oddHash, odd);
	base.cells!.walk.south![3] = oddHash;
	const plan = await setupPlan(project);
	// PixelLab found no joints on the walk's odd frame only
	const measurements = new Map(
		[...plan.frames].filter(([hash]) => hash !== oddHash).map(([hash]) => [hash, pose()])
	);
	const result = await attachImportedRig(project, plan, measurements, []);
	const walk = result.manifest.rig.animations.find((a) => a.id === 'walk')!,
		blink = result.manifest.rig.animations.find((a) => a.id === 'blink')!;
	expect(walk.sources).toBeUndefined();
	expect(blink.sources?.south?.keypoints).toHaveLength(2);
	expect(result.rigQa).toMatchObject({ redo: ['walk'] });
	expect((result.rigQa as { warnings: string[] }).warnings).toContain(
		'walk was skipped: PixelLab could not find valid joints on one of its frames. Make it again to animate items on it.'
	);
	const rec = {
		manifest: result.manifest,
		character: { id: 'managed-fixture', looks: 'red hair' }
	};
	expect(rigReady({ ...rec, rigQa: result.rigQa })).toBe(true);
	expect(rigReady(rec)).toBe(false); // without the mark, an unposed move still blocks
	// pivot and anchors come from the measured standing move; the skipped move has none
	const neck = result.manifest.rig.anchors?.neck;
	expect(neck?.[plan.restAnim]).toBeDefined();
	expect(neck?.blink?.south).toHaveLength(2);
	expect(neck?.walk).toBeUndefined();
});

test('a later unmeasured frame of the standing move skips that move; its reference frame stays required', async () => {
	const project = await source(),
		odd = makeImg(64, 64);
	for (let y = 12; y < 60; y++)
		for (let x = 26; x < 38; x++) odd.data.set([170, 90, 80, 255], (y * 64 + x) * 4);
	const oddHash = await cellHash(odd);
	project.images.set(oddHash, odd);
	project.manifest.items[0].layers[0].cells!.walk.south![3] = oddHash;
	// walk is the standing move here: only its first frame is the reference
	const plan = { ...(await setupPlan(project)), restAnim: 'walk' };
	const measurements = new Map(
		[...plan.frames].filter(([hash]) => hash !== oddHash).map(([hash]) => [hash, pose()])
	);
	const result = await attachImportedRig(project, plan, measurements, []);
	const walk = result.manifest.rig.animations.find((a) => a.id === 'walk')!;
	expect(walk.sources).toBeUndefined();
	expect(result.rigQa).toMatchObject({ redo: ['walk'], pivotFrom: 'walk/south/0' });
	expect(result.manifest.rig.anchors?.neck?.walk).toBeUndefined();
	expect(result.manifest.rig.anchors?.neck?.blink?.south).toHaveLength(2);
	expect(rigReady({ ...result, character: { id: 'managed', looks: 'red hair' } })).toBe(true);
	// Consumers that read per-move anchors find none for the skipped standing move and fall back.
	expect(validateRig(result.manifest.rig)).toEqual([]);
	expect(
		riderContact(result.manifest.rig, { x: 32, y: 60 }, 'walk', 'south', 0, { x: 32, y: 60 }, 40)
			.source
	).toBe('estimate');

	// Its reference frame without joints still stops setup.
	const first = project.manifest.items[0].layers[0].cells!.walk.south![0]!;
	project.manifest.items[0].layers[0].cells!.walk.south![0] = oddHash;
	project.manifest.items[0].layers[0].cells!.walk.south![3] = first;
	await expect(attachImportedRig(project, plan, measurements, [])).rejects.toMatchObject({
		translation: { key: 'setup.errors.jointsMissing' }
	});
});

test('the pivot and anchors come only from the standing reference frames, not later standing frames', async () => {
	const project = await source(),
		odd = makeImg(64, 64);
	for (let y = 12; y < 60; y++)
		for (let x = 26; x < 38; x++) odd.data.set([170, 90, 80, 255], (y * 64 + x) * 4);
	const oddHash = await cellHash(odd);
	project.images.set(oddHash, odd);
	project.manifest.items[0].layers[0].cells!.walk.south![3] = oddHash;
	const plan = { ...(await setupPlan(project)), restAnim: 'walk' };
	const all = new Map([...plan.frames].map(([hash]) => [hash, pose()]));
	const measured = await attachImportedRig(project, plan, all, []);
	// Moving the later frame's joints, or losing them, leaves the pivot and the other moves' anchors as they were.
	const moved = await attachImportedRig(
		project,
		plan,
		new Map([...all].map(([hash, k]) => [hash, hash === oddHash ? pose(6) : k])),
		[]
	);
	const lost = await attachImportedRig(
		project,
		plan,
		new Map([...all].filter(([hash]) => hash !== oddHash)),
		[]
	);
	for (const result of [moved, lost]) {
		expect(result.manifest.rig.pivot).toEqual(measured.manifest.rig.pivot);
		expect(result.manifest.rig.rest).toEqual(measured.manifest.rig.rest);
		expect((result.rigQa as { pivotFrom: string }).pivotFrom).toBe('walk/south/0');
		expect(result.manifest.rig.anchors?.neck?.blink).toEqual(
			measured.manifest.rig.anchors?.neck?.blink
		);
	}
});

test('setup skips a move with an empty frame before measuring it; standing and Default stay required', async () => {
	const project = await source(),
		odd = makeImg(64, 64);
	for (let y = 12; y < 60; y++)
		for (let x = 26; x < 38; x++) odd.data.set([170, 90, 80, 255], (y * 64 + x) * 4);
	const oddHash = await cellHash(odd);
	project.images.set(oddHash, odd);
	const cells = project.manifest.items[0].layers[0].cells!;
	cells.blink.south = [oddHash, null];
	const plan = await setupPlan(project);
	expect(plan.skipped).toEqual(['blink']);
	// Nothing is spent measuring a move that is skipped.
	expect(plan.frames.has(oddHash)).toBe(false);
	const result = await attachImportedRig(
		project,
		plan,
		new Map([...plan.frames].map(([hash]) => [hash, pose()])),
		[]
	);
	expect(result.manifest.rig.animations.find((a) => a.id === 'blink')?.sources).toBeUndefined();
	expect(result.manifest.rig.animations.find((a) => a.id === 'walk')?.sources?.south).toBeDefined();
	expect(result.rigQa).toMatchObject({ redo: ['blink'] });
	expect((result.rigQa as { warnings: string[] }).warnings).toContain(
		'blink was skipped: one of its frames is empty. Fix that frame or make the move again to animate items on it.'
	);
	// A later empty frame skips the standing move too, but its reference frame stays required.
	for (const d of ['east', 'north', 'west'] as const) cells.walk[d] = [...cells.walk.south!];
	cells.walk.south![5] = null;
	const walking = await setupPlan(project, 'walk');
	expect(walking.skipped.toSorted()).toEqual(['blink', 'walk']);
	expect(walking.frames.size).toBe(1); // the reference frame alone is measured
	cells.walk.south![5] = cells.walk.east![5];
	cells.walk.south![0] = null;
	await expect(setupPlan(project, 'walk')).rejects.toMatchObject({
		translation: { key: 'setup.errors.noStandingReference' }
	});
	// Default is never skipped.
	const standing = project.manifest.rig.animations.find((a) => a.id === 'default')!;
	standing.cells = 2;
	standing.frames = [
		{ cell: 0, ms: 100 },
		{ cell: 1, ms: 100 }
	];
	cells.default.south = [cells.default.south![0], null];
	await expect(setupPlan(project)).rejects.toMatchObject({
		translation: { key: 'setup.errors.emptyBodyFrame' }
	});
});

test('a stored blank Default row stops setup before spending, while a missing row is sparse', async () => {
	const project = await source(),
		{ rig } = project.manifest,
		cells = project.manifest.items[0].layers[0].cells!,
		blank = makeImg(64, 64),
		blankHash = await cellHash(blank);
	project.images.set(blankHash, blank);
	// Saved standing originals, so the standing reference does not come from Default.
	rig.rest = Object.fromEntries(
		(['south', 'east', 'north', 'west'] as const).map((d) => [
			d,
			{ image: cells.default[d]![0]!, keypoints: pose() }
		])
	);
	delete cells.walk.south;
	const sparse = await setupPlan(project, 'default');
	expect(sparse.skipped).not.toContain('walk');
	cells.default.south = [blankHash];
	await expect(setupPlan(project, 'default')).rejects.toMatchObject({
		translation: { key: 'setup.errors.emptyBodyFrame' }
	});
	// A stored blank row of another move skips that move for its empty frame.
	cells.default.south = [rig.rest.south!.image];
	cells.walk.south = [blankHash];
	expect((await setupPlan(project, 'default')).skipped).toContain('walk');
});

test('setup refuses missing or invalid measurements and rejects unsupported input before spending', async () => {
	const p = await source(),
		plan = await setupPlan(p);
	await expect(attachImportedRig(p, plan, new Map(), [])).rejects.toThrow('valid joints');
	const bad = pose();
	bad[0].x = NaN;
	expect(hasAll(bad)).toBe(false);
	// a move is named in the user's words the studio passes, not by its id
	await expect(setupPlan(p, 'walk', (id) => `Shown ${id}`)).rejects.toMatchObject({
		translation: { key: 'setup.errors.noStandingReference', vars: { move: 'Shown walk' } }
	});
	p.manifest.rig.template = 'cat';
	await expect(setupPlan(p)).rejects.toThrow('humanoid');
	// preconditions are translated stops, not raw English
	await expect(setupPlan(p)).rejects.toMatchObject({
		translation: { key: 'setup.errors.humanoidOnly' }
	});
	p.manifest.rig.template = 'mannequin';
	p.manifest.rig.directions.pop();
	await expect(setupPlan(p)).rejects.toThrow('cardinal views');
});

test('skeleton batches cover every original frame once and obey PixelLab limits', () => {
	for (const n of [1, 2, 3, 15, 16, 29, 31, 120]) {
		const batches = poseBatches(n);
		expect(batches.flatMap((b) => Array.from({ length: b.count }, (_, i) => b.start + i))).toEqual(
			Array.from({ length: n }, (_, i) => i)
		);
		for (const b of batches)
			expect(
				paddedPoses(Array.from({ length: b.count }, () => pose())).length
			).toBeGreaterThanOrEqual(3);
		expect(batches.every((b) => b.count <= 15)).toBe(true);
	}
	const request = itemRoute.pose({
		keyframePngB64: 'fixture',
		rest: pose(),
		poses: [pose(), pose(1)],
		item: 'sword',
		slot: 'main_hand',
		key: 'green',
		anim: 'blink',
		dir: 'west',
		seed: 1,
		cell: { w: 64, h: 64 },
		pad: 16,
		view: 'side'
	}).body as { view: string; keypoints: Keypoint[][] };
	expect(request.view).toBe('side');
	expect(request.keypoints).toHaveLength(3);
	expect(
		(
			rawClip({
				first: 'fixture',
				rest: pose(),
				keypoints: [pose(), pose(), pose()],
				description: 'existing coat',
				action: 'idle',
				dir: 'west',
				seed: 1,
				view: 'high top-down'
			}).body as { view: string }
		).view
	).toBe('high top-down');
});

test('independent western authored moves use reflected math on their own rest skeleton', () => {
	const west = fromApi(pose(3), { w: 64, h: 64 });
	const expected = ACTIONS.slash(flipSkeleton(west, 64), 'east').map((p) => flipSkeleton(p, 64));
	expect(authoredPoses('slash', west, 'west')).toEqual(expected);
	expect(authoredPoses('slash', west, 'west')).not.toEqual(ACTIONS.slash(west, 'south'));
});

test('authored actions are invariant to frame padding in every direction', () => {
	const rest = fromApi(pose(), { w: 64, h: 64 });
	const padded = Object.fromEntries(
		Object.entries(rest).map(([label, k]) => [label, { ...k, x: k.x + 48, y: k.y + 48 }])
	);
	for (const action of Object.keys(ACTIONS))
		for (const dir of DIRECTIONS) {
			const a = authoredPoses(action, rest, dir),
				b = authoredPoses(action, padded, dir, 160);
			for (let i = 0; i < a.length; i++)
				for (const label of LABELS) {
					expect(b[i][label].x - a[i][label].x).toBeCloseTo(48);
					expect(b[i][label].y - a[i][label].y).toBeCloseTo(48);
				}
		}
});

const rideRest = () => {
	const rest = fromApi(pose(), { w: 64, h: 64 });
	for (const [side, x] of [
		['RIGHT', 26],
		['LEFT', 38]
	] as const) {
		rest[`${side} HIP`] = { x, y: 34, z: 0 };
		rest[`${side} KNEE`] = { x, y: 46, z: 0 };
		rest[`${side} LEG`] = { x, y: 58, z: 0 };
	}
	return rest;
};
const length = (a: { x: number; y: number }, b: { x: number; y: number }) =>
	Math.hypot(a.x - b.x, a.y - b.y);
const bend = (
	h: { x: number; y: number },
	k: { x: number; y: number },
	a: { x: number; y: number }
) =>
	(Math.acos(
		((h.x - k.x) * (a.x - k.x) + (h.y - k.y) * (a.y - k.y)) / (length(h, k) * length(k, a))
	) *
		180) /
	Math.PI;

test('ride is three equal seated frames with bent knees, stable hips and feet, and finite joints', () => {
	const rest = rideRest(),
		frames = authoredPoses('ride', rest, 'south', 64);
	expect(AUTHORED).toContain('ride');
	expect(frames).toHaveLength(3);
	for (const f of frames)
		for (const label of LABELS)
			expect(Number.isFinite(f[label].x) && Number.isFinite(f[label].y)).toBe(true);
	for (const f of frames.slice(1)) expect(f).toEqual(frames[0]);
	for (const side of ['RIGHT', 'LEFT'] as const) {
		expect(frames[0][`${side} HIP`]).toEqual(rest[`${side} HIP`]);
		for (const joint of ['KNEE', 'LEG'] as const)
			expect(frames[0][`${side} ${joint}`]).not.toEqual(rest[`${side} ${joint}`]);
		expect(length(frames[0][`${side} HIP`], frames[0][`${side} KNEE`])).toBeCloseTo(
			length(rest[`${side} HIP`], rest[`${side} KNEE`])
		);
		expect(length(frames[0][`${side} KNEE`], frames[0][`${side} LEG`])).toBeCloseTo(
			length(rest[`${side} KNEE`], rest[`${side} LEG`])
		);
		const knee = bend(
			frames[0][`${side} HIP`],
			frames[0][`${side} KNEE`],
			frames[0][`${side} LEG`]
		);
		expect(knee).toBeGreaterThan(30);
		expect(knee).toBeLessThan(140);
	}
	expect(frames[0]['RIGHT KNEE'].x).toBeLessThan(frames[0]['RIGHT HIP'].x);
	expect(frames[0]['LEFT KNEE'].x).toBeGreaterThan(frames[0]['LEFT HIP'].x);
	expect(frames[0]['RIGHT LEG'].y).toBeCloseTo(frames[0]['LEFT LEG'].y);
});

test('ride keeps its proportions when scaled and mirrors east to west and south to north', () => {
	const rest = rideRest(),
		scaled = Object.fromEntries(
			Object.entries(rest).map(([label, k]) => [label, { ...k, x: k.x * 2, y: k.y * 2 }])
		),
		south = authoredPoses('ride', rest, 'south', 64),
		large = authoredPoses('ride', scaled, 'south', 128);
	for (let i = 0; i < south.length; i++)
		for (const label of LABELS) {
			expect(large[i][label].x).toBeCloseTo(south[i][label].x * 2);
			expect(large[i][label].y).toBeCloseTo(south[i][label].y * 2);
		}
	for (const dir of DIRECTIONS)
		for (const f of authoredPoses('ride', rest, dir, 64))
			for (const side of ['RIGHT', 'LEFT'] as const) {
				const knee = bend(f[`${side} HIP`], f[`${side} KNEE`], f[`${side} LEG`]);
				expect(knee).toBeGreaterThan(30);
				expect(knee).toBeLessThan(140);
			}
	expect(authoredPoses('ride', rest, 'west', 64)).toEqual(
		ACTIONS.ride(flipSkeleton(rest, 64), 'east').map((p) => flipSkeleton(p, 64))
	);
	const north = authoredPoses('ride', rest, 'north', 64);
	for (const side of ['RIGHT', 'LEFT'] as const)
		for (const joint of ['KNEE', 'LEG'] as const) {
			expect(north[0][`${side} ${joint}`].x - north[0][`${side} HIP`].x).toBeCloseTo(
				-(south[0][`${side} ${joint}`].x - south[0][`${side} HIP`].x)
			);
			expect(north[0][`${side} ${joint}`].y - north[0][`${side} HIP`].y).toBeCloseTo(
				south[0][`${side} ${joint}`].y - south[0][`${side} HIP`].y
			);
		}
	expect(authoredPoses('ride', rest, 'east', 64)[0]['RIGHT KNEE']).not.toEqual(
		south[0]['RIGHT KNEE']
	);
});

test('death keeps each leg length when the large body falls and kneels at its own floor', () => {
	const rest = fromApi(pose(), { w: 64, h: 64 });
	for (const side of ['RIGHT', 'LEFT']) {
		rest[`${side} HIP`] = { x: 80, y: 95, z: 0 };
		rest[`${side} KNEE`] = { x: 80, y: 120, z: 0 };
		rest[`${side} LEG`] = { x: 80, y: 148, z: 0 };
	}
	const frames = authoredPoses('death', rest, 'south', 160);
	expect(frames[2]['RIGHT KNEE'].y).toBeCloseTo(122.8);
	expect(frames[2]['RIGHT LEG'].y).toBe(148);
	for (const p of frames.slice(5))
		for (const side of ['RIGHT', 'LEFT']) {
			const h = p[`${side} HIP`],
				k = p[`${side} KNEE`],
				a = p[`${side} LEG`];
			expect(Math.hypot(k.x - h.x, k.y - h.y)).toBeCloseTo(25);
			expect(Math.hypot(a.x - k.x, a.y - k.y)).toBeCloseTo(28);
		}
});

test('custom directions reconnect with retained originals at 160px without inventing missing views', async () => {
	const p = await source(),
		im = makeImg(160, 160);
	for (let y = 40; y < 148; y++)
		for (let x = 70; x < 90; x++) im.data.set([180, 100, 90, 255], (y * 160 + x) * 4);
	const hash = await cellHash(im);
	p.images.set(hash, im);
	const rig = p.manifest.rig;
	rig.cell = { w: 160, h: 160 };
	rig.directions = [{ id: 'east', mirrorOf: 'west' }, { id: 'west' }];
	rig.animations = [{ id: 'rest', cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] }];
	rig.rest = Object.fromEntries(DIRECTIONS.map((d) => [d, { image: hash, keypoints: [] }]));
	p.manifest.items[0].layers[0].cells = { rest: { east: [hash], west: [hash] } };
	const plan = await setupPlan(p);
	expect(plan.registrationDirections).toBe(8);
	expect(plan.frames.size).toBe(1);
	const result = await attachImportedRig(p, plan, new Map([[hash, pose()]]), []);
	expect(Object.keys(result.manifest.rig.rest!)).toHaveLength(8);
	expect(result.manifest.rig.rest?.south?.image).toBe(hash);
	expect(result.skeletons['rest/east/0']).toEqual(
		flipSkeleton(result.skeletons['rest/west/0'], 160)
	);
	delete rig.rest.south;
	await expect(setupPlan(p)).rejects.toThrow('cardinal views');
});

test('repair keeps saved reference pixels and declares them fixed for compatible equipment', async () => {
	const p = await source(),
		plan = await setupPlan(p);
	const changed = structuredClone(plan.rest.south!);
	changed.data[1000] = 99;
	const h = await cellHash(changed);
	p.images.set(h, changed);
	p.manifest.rig.rest = Object.fromEntries(
		p.manifest.rig.directions.map((d) => [d.id, { image: h, keypoints: pose() }])
	);
	const repair = await setupPlan(p, 'blink');
	expect(repair.fixedRest).toBe(true);
	expect(repair.rest.south).toEqual(changed);
});

test('the bundled demo can register its mirrored west without buying a separate joint check', async () => {
	const project = await loadFixture((path) =>
		readFile(new URL(`../../public/fixtures/s2/${path}`, import.meta.url))
	);
	const plan = await setupPlan(project, 'walk');
	expect(plan.registrationDirections).toBe(4);
	expect(plan.rest.west).toEqual(flipH(plan.rest.east!));
	expect(plan.frames.has(await cellHash(plan.rest.west!))).toBe(false);
});

test('rig repair can register a missing mirrored cardinal from measured standing artwork', async () => {
	const project = await source(),
		rig = project.manifest.rig,
		plan = await setupPlan(project),
		east = structuredClone(plan.rest.east!);
	east.data[(10 * east.w + 25) * 4] = 99;
	const hash = await cellHash(east);
	project.images.set(hash, east);
	rig.directions = rig.directions.map((direction) =>
		direction.id === 'west' ? { ...direction, mirrorOf: 'east' } : direction
	);
	rig.rest = { east: { image: hash, keypoints: pose(), registrationOnly: true } };
	await expect(setupPlan(project)).rejects.toThrow('cardinal views');
	delete rig.rest.east!.registrationOnly;
	const repair = await setupPlan(project, 'default');
	expect(repair.registrationDirections).toBe(4);
	expect(repair.rest.west).toEqual(flipH(east));
	expect(repair.frames.size).toBe(plan.frames.size);
	expect(repair.known?.get(hash)).toEqual(pose());
	expect(repair.frames.has(await cellHash(repair.rest.west!))).toBe(false);
});

test('rig repair keeps eight-view registration when measured mirrors fill the missing views', async () => {
	const project = await source(),
		rig = project.manifest.rig,
		initial = await setupPlan(project),
		east = initial.rest.east!,
		hash = await cellHash(east);
	rig.directions = planDirections('8', ['south', 'south-east', 'east', 'north-east', 'north']).dirs;
	rig.rest = Object.fromEntries(
		rig.directions
			.filter(({ mirrorOf }) => !mirrorOf)
			.map(({ id }) => [id, { image: hash, keypoints: pose() }])
	);
	const repair = await setupPlan(project);
	expect(repair.registrationDirections).toBe(8);
	for (const direction of ['west', 'north-west', 'south-west'] as const)
		expect(repair.rest[direction]).toEqual(flipH(east));
	expect(repair.frames.size).toBe(initial.frames.size - 1);
	expect(repair.known?.get(hash)).toEqual(pose());
});

test('reload-safe setup never replaces a lost or failed paid request', async () => {
	const records = new Map<string, JobRec>();
	let sent = 0;
	const deps = {
		put: async (id: string, r: JobRec) => {
			records.set(id, structuredClone(r));
		},
		all: async () => [...records.values()].map((r) => structuredClone(r)),
		claimEstimate: async (record: JobRec, choose: (records: JobRec[]) => JobRec | undefined) => {
			const current = choose([...records.values()].map((value) => structuredClone(value)));
			if (current) return current;
			records.set(record.id, structuredClone(record));
			return record;
		},
		api: async <T>() => {
			sent++;
			return {} as T;
		}
	};
	for (const state of ['lost', 'failed', 'canceled'] as const) {
		const q = new Queue(deps),
			req = { method: 'POST' as const, path: '/estimate-skeleton', body: { fixture: state } };
		const prior = await q.enqueue(req);
		prior.state = state;
		await deps.put(prior.id, prior);
		const reload = new Queue(deps);
		await reload.load();
		reload.key = 'test-only';
		expect((await reload.enqueue(req, { cache: true, resumeSafe: true })).id).toBe(prior.id);
		await reload.tick();
		expect(sent).toBe(0);
	}
});
