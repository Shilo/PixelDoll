import { beforeEach, describe, expect, test, vi } from 'vitest';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import { stableStringify } from '../../src/lib/image/hash.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { cellHash, type Keypoint, type Sha256 } from '../../src/lib/rig/rig.ts';
import { CURRENT_FORMAT, type Project } from '../../src/lib/store/manifest.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import type { JobRec } from '../../src/lib/pixellab/queue.ts';
import { moveSourceMissingViews, resolveMoveSource } from '../../src/studio/moveSource.ts';
import { matchingMoveStates, moveStartingPose } from '../../src/studio/moveStartingPose.ts';
import { measureJoints, measurementInput, missingItemMoves } from '../../src/studio/create.ts';
import { loadProject } from '../../src/lib/store/project.ts';
import { queue } from '../../src/lib/pixellab/queue.ts';
import * as db from '../../src/lib/store/db.ts';
import {
	applyStateJointFit,
	measureStateJoints,
	quoteStateJointFit,
	saveStateJointFit,
	stateJointFitTarget
} from '../../src/studio/stateJointFit.ts';

vi.mock('../../src/studio/state.svelte.ts', () => ({
	doc: { id: 'rig-test' },
	directionEditsBlocked: vi.fn(() => ''),
	flushSave: vi.fn(async () => undefined),
	openProject: vi.fn(async () => undefined)
}));
vi.mock('../../src/lib/app.svelte.ts', () => ({
	app: { key: 'key', keyRejected: false, balanceError: '', balance: null },
	getKeyRevision: () => 1,
	refreshBalance: vi.fn(async () => undefined)
}));
vi.mock('../../src/lib/pixellab/plans.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/pixellab/plans.ts')>()),
	planRestriction: () => null
}));
vi.mock('../../src/lib/store/project.ts', () => ({ loadProject: vi.fn() }));
vi.mock('../../src/lib/store/db.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/store/db.ts')>()),
	update: vi.fn()
}));
vi.mock('../../src/lib/pixellab/queue.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/pixellab/queue.ts')>()),
	queue: { snapshot: vi.fn(() => ({ jobs: [] })), subscribe: vi.fn(() => () => undefined) }
}));
vi.mock('../../src/studio/create.ts', async (original) => ({
	...(await original<typeof import('../../src/studio/create.ts')>()),
	measureJoints: vi.fn()
}));

const pose = (shift = 0): Keypoint[] =>
	LABELS.map((label, index) => ({ label, x: 0.3 + index / 100 + shift, y: 0.2 + index / 40 }));

describe('move starting pose guidance', () => {
	test.each([
		['While seated, wave one hand', false, 'sitting'],
		['Start already mounted, then look around', false, 'riding'],
		['From a lying down position, roll over', false, 'lying'],
		['Start already climbing, then reach up', false, 'climbing'],
		['Start seated, then wave', false, 'sitting'],
		['From a prone position, crawl forward', false, 'prone'],
		['Ride forward', false, 'uncertain'],
		['Climb a ladder', false, 'uncertain'],
		['Start climbing, then reach up', false, 'uncertain'],
		['While seated on a horse, wave one hand', false, 'uncertain'],
		['Getting up from the ground', false, 'uncertain'],
		['Getting up from the ground', true, undefined],
		['Start from a standing pose, then sit', false, undefined],
		['Sit down, then wave while seated', false, undefined],
		['Lie down and stretch', false, undefined],
		['Mount a horse, then ride away', false, undefined],
		['Walk while holding a staff. Do not sit or climb.', false, undefined],
		['Walk while holding a staff and do not sit or climb.', false, undefined],
		['Do not start seated, then wave one hand.', false, undefined],
		['Start seated: Actually start standing, then sit.', false, 'uncertain'],
		['Start seated, but start standing first.', false, 'uncertain'],
		['Start seated, but actually the character starts standing.', false, 'uncertain'],
		['Start standing. Actually start seated, then wave.', false, 'uncertain'],
		['Start seated, or start standing and wave.', false, 'uncertain'],
		['Start seated? No, walk upright.', false, 'uncertain'],
		['Start seated and then wave one hand.', false, 'sitting'],
		['Start seated, then start running.', false, 'sitting'],
		['Start from sitting then stand up or start from standing', false, 'uncertain'],
		['Start seated, then stand and walk.', false, 'sitting'],
		['Start seated, but then start walking.', false, 'sitting'],
		['Wave one hand', false, undefined]
	] as const)('interprets %s (built-in motion: %s)', (prompt, builtIn, expected) => {
		expect(moveStartingPose(prompt, builtIn)).toBe(expected);
	});

	test('only offers a matching State with fitted joints and art for all requested views', async () => {
		const project = await fixture();
		const { manifest, images } = project;
		const [, state] = manifest.rig.animations;
		const cells = manifest.items[0].layers[0].cells!.glow;
		const south = cells.south![0]!;
		state.name = 'Seated';
		state.sources = {
			south: { route: 'skeleton-v3', reference: south, measured: [pose()], provenance: [] }
		};
		expect(matchingMoveStates(project, 'sitting', ['south', 'east'])).toEqual([]);
		expect(matchingMoveStates(project, 'sitting', ['south'])).toEqual([state]);
		expect(matchingMoveStates(project, 'riding', ['south'])).toEqual([]);
		images.set(south, makeImg(64, 64));
		expect(matchingMoveStates(project, 'sitting', ['south'])).toEqual([]);
		images.delete(south);
		expect(matchingMoveStates(project, 'sitting', ['south'])).toEqual([]);
		images.set(south, body(140));
		state.kind = 'move';
		expect(matchingMoveStates(project, 'sitting', ['south'])).toEqual([]);
	});
});

function body(color: number): Img {
	const image = makeImg(64, 64);
	for (let y = 20; y < 56; y++)
		for (let x = 24; x < 40; x++) image.data.set([color, 90, 60, 255], (y * 64 + x) * 4);
	return image;
}

async function fixture(endpoint = '/edit-animation-v2'): Promise<Project> {
	const images = [body(100), body(110), body(140), body(150), body(160)];
	const [restSouth, restEast, south, east, west] = await Promise.all(images.map(cellHash));
	const rest = pose();
	return {
		images: new Map(
			[restSouth, restEast, south, east, west].map((hash, index) => [hash, images[index]])
		),
		manifest: {
			format: CURRENT_FORMAT,
			name: 'Fixture',
			app: 'test',
			rig: {
				cell: { w: 64, h: 64 },
				pivot: { x: 32, y: 56 },
				baseHash: `sha256:${'a'.repeat(64)}`,
				baseItem: 'base',
				directions: [{ id: 'south' }, { id: 'east' }, { id: 'west', mirrorOf: 'east' }],
				rest: {
					south: { image: restSouth, keypoints: rest },
					east: { image: restEast, keypoints: rest }
				},
				animations: [
					{ id: 'default', kind: 'state', cells: 1, loop: false, frames: [{ cell: 0, ms: 100 }] },
					{
						id: 'glow',
						kind: 'state',
						cells: 1,
						loop: false,
						frames: [{ cell: 0, ms: 100 }],
						source: { endpoint }
					}
				]
			},
			items: [
				{
					id: 'base',
					name: 'base',
					slot: 'body',
					status: 'accepted',
					baseHash: `sha256:${'a'.repeat(64)}`,
					prompt: 'base',
					mirror: 'flip',
					materials: [],
					provenance: [],
					layers: [
						{
							id: 'main',
							role: 'fg',
							z: 10,
							cells: {
								default: { south: [restSouth], east: [restEast], west: [restEast] },
								glow: { south: [south], east: [east], west: [west] }
							}
						}
					]
				}
			],
			materials: [],
			slots: [{ id: 'body', class: 'base', z: 10 }],
			presets: []
		}
	};
}

const receipt = (requestHash: string, state: JobRec['state'] = 'done') =>
	({
		id: requestHash,
		requestHash,
		state,
		endpoint: '/estimate-skeleton',
		params: {},
		jobs: [],
		createdAt: 1
	}) as unknown as JobRec;

describe('State joint fit target', () => {
	test('measures only exact drawn facings of generated State art', async () => {
		const project = await fixture();
		const target = await stateJointFitTarget(project, 'glow');
		expect(target?.views.map(({ direction }) => direction)).toEqual(['south', 'east']);
		expect(await stateJointFitTarget(await fixture('local'), 'glow')).toBeUndefined();
		expect(await stateJointFitTarget(project, 'default')).toBeUndefined();
	});

	test('skips fitted facings and measures a frame edit on its new art', async () => {
		const project = await fixture();
		const { rig } = project.manifest;
		const cells = project.manifest.items[0].layers[0].cells!.glow;
		const before = `sha256:${'b'.repeat(64)}` as Sha256;
		rig.animations[1].sources = {
			south: { route: 'import', reference: cells.south![0]!, measured: [pose()], provenance: [] },
			east: { route: 'import', reference: before, measured: [pose()], provenance: [] }
		};
		project.manifest.items[0].frameEdits = [
			{
				version: 'frames-v1',
				id: 'edit',
				anim: 'glow',
				frames: [
					{
						dir: 'east',
						cell: 0,
						layers: [{ id: 'main', before, after: cells.east![0]! }],
						cut: { before: null, after: null }
					}
				]
			}
		];
		// Joints measured before the edit do not fit the edited art.
		expect(
			resolveMoveSource(project.manifest, { clip: 'glow', cell: 0 }, ['east'])
		).toBeUndefined();
		const target = await stateJointFitTarget(project, 'glow');
		expect(target?.fitted).toEqual(['south']);
		expect(target?.views.map(({ direction, hash }) => [direction, hash])).toEqual([
			['east', cells.east![0]]
		]);
		// Joints fitted on the edited art make it a Move source.
		const { manifest } = applyStateJointFit(
			project.manifest,
			{},
			{
				stateId: 'glow',
				views: [{ direction: 'east', hash: cells.east![0]!, keypoints: pose(), qa: {} as never }],
				provenance: [
					{
						endpoint: '/estimate-skeleton',
						params: {},
						seed: 0,
						requestHash: `sha256:${'c'.repeat(64)}`,
						createdAt: new Date(0).toISOString(),
						produced: []
					}
				]
			}
		);
		expect(resolveMoveSource(manifest, { clip: 'glow', cell: 0 }, ['east'])?.views.east).toEqual({
			image: cells.east![0],
			keypoints: pose()
		});
	});

	test('a State saved without a facing fits the facings it has but never starts a Move there', async () => {
		const project = await fixture();
		const glow = project.manifest.items[0].layers[0].cells!.glow;
		delete glow.east;
		delete glow.west;
		const target = await stateJointFitTarget(project, 'glow');
		expect(target?.views.map(({ direction }) => direction)).toEqual(['south']);
		const { manifest } = applyStateJointFit(
			project.manifest,
			{},
			{
				stateId: 'glow',
				views: [{ direction: 'south', hash: glow.south![0]!, keypoints: pose(), qa: {} as never }],
				provenance: [
					{
						endpoint: '/estimate-skeleton',
						params: {},
						seed: 0,
						requestHash: `sha256:${'c'.repeat(64)}`,
						createdAt: new Date(0).toISOString(),
						produced: []
					}
				]
			}
		);
		const selection = { clip: 'glow', cell: 0 };
		expect(resolveMoveSource(manifest, selection, ['south'])).toBeDefined();
		// A full-direction Move cannot start from it, and the sheet can say which facing is missing.
		expect(resolveMoveSource(manifest, selection, ['south', 'east'])).toBeUndefined();
		expect(moveSourceMissingViews(manifest, selection, ['south', 'east'])).toEqual(['east']);
		expect(moveSourceMissingViews(manifest, selection, ['south'])).toEqual([]);
	});

	test('refuses art whose stored pixels do not match their hash', async () => {
		const project = await fixture();
		const hash = project.manifest.items[0].layers[0].cells!.glow.south![0]!;
		project.images.set(hash, body(1));
		expect(await stateJointFitTarget(project, 'glow')).toBeUndefined();
	});
});

test('applying a reviewed fit makes the State a Move source without touching gear binding', async () => {
	const project = await fixture();
	const target = (await stateJointFitTarget(project, 'glow'))!;
	const before = stableStringify(project.manifest);
	const provenance = target.views.map((_, index) => ({
		endpoint: '/estimate-skeleton',
		params: {},
		seed: 0,
		requestHash: `sha256:${String(index).repeat(64)}` as Sha256,
		createdAt: new Date(0).toISOString(),
		produced: []
	}));
	const views = target.views.map(({ direction, hash }, index) => ({
		direction,
		hash,
		keypoints: pose(index / 100)
	}));
	const { manifest, skeletons } = applyStateJointFit(
		project.manifest,
		{ other: {} },
		{
			stateId: 'glow',
			views: views.map((view) => ({ ...view, qa: {} as never })),
			provenance
		}
	);
	expect(stableStringify(project.manifest)).toBe(before);
	expect(manifest.items[0].provenance).toEqual(provenance);
	expect(manifest.rig.baseHash).toBe(project.manifest.rig.baseHash);
	expect(manifest.items[0].layers).toEqual(project.manifest.items[0].layers);
	const sources = manifest.rig.animations[1].sources!;
	expect(sources.east).toMatchObject({ reference: views[1].hash, provenance: [1] });
	expect(sources.west).toBeUndefined();
	expect(Object.keys(skeletons).sort()).toEqual([
		'glow/east/0',
		'glow/south/0',
		'glow/west/0',
		'other'
	]);
	expect(skeletons['glow/west/0']['LEFT HIP'].x).toBeCloseTo(
		64 - skeletons['glow/east/0']['LEFT HIP'].x
	);
	expect(resolveMoveSource(manifest, { clip: 'glow', cell: 0 }, ['south', 'east'])?.views).toEqual({
		south: { image: views[0].hash, keypoints: views[0].keypoints },
		east: { image: views[1].hash, keypoints: views[1].keypoints }
	});
});

test('a generated State can redraw missing gear immediately and reuse it after its joints are saved', async () => {
	const project = await fixture();
	const { manifest } = project;
	const standing = manifest.items[0].layers[0].cells!.default;
	manifest.slots.push({ id: 'cape', class: 'worn', z: 20 });
	manifest.items.push({
		...structuredClone(manifest.items[0]),
		id: 'cape',
		name: 'cape',
		slot: 'cape',
		route: 'skeleton-pose',
		key: 'green',
		dressed: { south: standing.south![0]!, east: standing.east![0]! },
		layers: [{ id: 'main', role: 'fg', z: 20, cells: { default: standing } }]
	});
	expect(missingItemMoves(manifest, 'cape', 'skeleton', 9)).toMatchObject([
		{ id: 'glow', dirs: ['south', 'east'], itemMethod: 'anchor' }
	]);

	const target = (await stateJointFitTarget(project, 'glow'))!;
	const { manifest: fitted } = applyStateJointFit(manifest, undefined, {
		stateId: 'glow',
		views: target.views.map(({ direction, hash }) => ({
			direction,
			hash,
			keypoints: pose(),
			qa: {} as never
		})),
		provenance: target.views.map(() => ({
			endpoint: '/estimate-skeleton',
			params: {},
			seed: 0,
			requestHash: `sha256:${'c'.repeat(64)}` as Sha256,
			createdAt: new Date(0).toISOString(),
			produced: []
		}))
	});
	expect(missingItemMoves(fitted, 'cape', 'skeleton', 9)).toEqual([
		{
			id: 'glow',
			frames: 1,
			items: ['cape'],
			dirs: ['south', 'east'],
			itemsOnly: true,
			fitItem: true,
			seed: 9
		}
	]);
});

describe('State joint fit service', () => {
	let record: StoredProject;
	let project: Project;
	beforeEach(async () => {
		vi.clearAllMocks();
		project = await fixture();
		record = {
			id: 'rig-test',
			savedAt: '',
			origin: 'studio',
			manifest: structuredClone(project.manifest)
		} as StoredProject;
		// Like the real loader, the loaded copy gains a default export id the stored record lacks.
		vi.mocked(loadProject).mockImplementation(async () => {
			const rec = structuredClone(db.asLoaded(record)!);
			return { rec, project: { ...project, manifest: structuredClone(rec.manifest) } };
		});
		vi.mocked(db.update).mockImplementation(async (_store, _id, update) => {
			record = update(structuredClone(record)) as StoredProject;
			return record;
		});
		vi.mocked(queue.snapshot).mockReturnValue({ jobs: [] } as never);
	});

	test('quotes new checks, measures for review without writing, then saves atomically', async () => {
		const target = (await stateJointFitTarget(project, 'glow'))!;
		const done = (await measurementInput(target.views[0].image)).hash;
		vi.mocked(queue.snapshot).mockReturnValue({ jobs: [receipt(done)] } as never);
		const quote = await quoteStateJointFit('rig-test', 'glow');
		expect(quote.checks.map(({ status }) => status)).toEqual(['done', 'new']);
		expect(quote.generations).toBe(0.1);

		vi.mocked(measureJoints).mockImplementation(async (image) => ({
			keypoints: pose(),
			record: receipt(await cellHash(image))
		}));
		const review = await measureStateJoints(quote);
		expect(db.update).not.toHaveBeenCalled();
		expect(review.notFitted).toEqual([]);
		expect(review.views.map(({ direction }) => direction)).toEqual(['south', 'east']);

		await saveStateJointFit(review);
		expect(db.update).toHaveBeenCalledTimes(1);
		expect(record.manifest.rig.animations[1].sources?.south?.measured).toEqual([pose()]);
		expect(record.manifest.items[0].provenance).toHaveLength(2);
		expect(Object.keys(record.skeletons ?? {})).toHaveLength(3);
	});

	test('a stopped check is left unchecked and never resent; the other facings are still measured', async () => {
		const target = (await stateJointFitTarget(project, 'glow'))!;
		const lost = (await measurementInput(target.views[1].image)).hash;
		vi.mocked(queue.snapshot).mockReturnValue({ jobs: [receipt(lost, 'lost')] } as never);
		const quote = await quoteStateJointFit('rig-test', 'glow');
		expect(quote.checks.map(({ status }) => status)).toEqual(['new', 'stopped']);
		expect(quote.generations).toBe(0.1);
		vi.mocked(measureJoints).mockImplementation(async (image) => ({
			keypoints: pose(),
			record: receipt(await cellHash(image))
		}));
		const review = await measureStateJoints(quote);
		expect(measureJoints).toHaveBeenCalledTimes(1);
		expect(review.views.map(({ direction }) => direction)).toEqual(['south']);
		expect(review.unchecked).toEqual(['east']);
		// Every check stopped: nothing to measure, and nothing is resent.
		const south = (await measurementInput(target.views[0].image)).hash;
		vi.mocked(queue.snapshot).mockReturnValue({
			jobs: [receipt(lost, 'lost'), receipt(south, 'failed')]
		} as never);
		await expect(quoteStateJointFit('rig-test', 'glow')).rejects.toThrow('No request was resent');
	});

	test('a measurement that fails keeps the facings measured beside it', async () => {
		const target = (await stateJointFitTarget(project, 'glow'))!;
		const east = target.views[1].hash;
		vi.mocked(measureJoints).mockImplementation(async (image) => {
			const hash = await cellHash(image);
			if (hash === east) throw new Error('Offline fixture: the estimate failed.');
			return { keypoints: pose(), record: receipt(hash) };
		});
		const review = await measureStateJoints(await quoteStateJointFit('rig-test', 'glow'));
		expect(review.views.map(({ direction }) => direction)).toEqual(['south']);
		expect(review.unchecked).toEqual(['east']);
		expect(review.notFitted).toEqual([]);
	});

	test('queued checks are priced but a quote cannot replace a check that vanished', async () => {
		const target = (await stateJointFitTarget(project, 'glow'))!;
		const hash = (await measurementInput(target.views[0].image)).hash;
		vi.mocked(queue.snapshot).mockReturnValue({ jobs: [receipt(hash, 'queued')] } as never);
		const quote = await quoteStateJointFit('rig-test', 'glow');
		expect(quote.checks.map(({ status }) => status)).toEqual(['queued', 'new']);
		expect(quote.generations).toBe(0.2);
		vi.mocked(queue.snapshot).mockReturnValue({ jobs: [] } as never);
		await expect(measureStateJoints(quote)).rejects.toThrow('changed');
		expect(measureJoints).not.toHaveBeenCalled();
	});

	test('closing the sheet aborts the measurement scope and cannot produce a review', async () => {
		const quote = await quoteStateJointFit('rig-test', 'glow');
		const sheet = new AbortController();
		vi.mocked(measureJoints).mockImplementation(async (_image, _resume, signal) => {
			sheet.abort();
			signal?.throwIfAborted();
			throw new Error('Expected the sheet abort to reach the measurement');
		});
		await expect(measureStateJoints(quote, sheet.signal)).rejects.toMatchObject({
			name: 'AbortError'
		});
		expect(db.update).not.toHaveBeenCalled();
	});

	test('a manifest change after review blocks the save', async () => {
		vi.mocked(measureJoints).mockImplementation(async (image) => ({
			keypoints: pose(),
			record: receipt(await cellHash(image))
		}));
		const review = await measureStateJoints(await quoteStateJointFit('rig-test', 'glow'));
		record.manifest.name = 'Renamed';
		await expect(saveStateJointFit(review)).rejects.toThrow('changed');
		expect(db.update).not.toHaveBeenCalled();
	});

	test('a facing without joints is reported as not fitted and the measured ones are saved', async () => {
		const target = (await stateJointFitTarget(project, 'glow'))!;
		const south = target.views[0].hash;
		vi.mocked(measureJoints).mockImplementation(async (image) => {
			const hash = await cellHash(image);
			return { keypoints: hash === south ? undefined : pose(), record: receipt(hash) };
		});
		const review = await measureStateJoints(await quoteStateJointFit('rig-test', 'glow'));
		expect(review.views.map(({ direction }) => direction)).toEqual(['east']);
		expect(review.notFitted).toEqual(['south']);
		expect(review.provenance).toHaveLength(1);

		await saveStateJointFit(review);
		const sources = record.manifest.rig.animations[1].sources!;
		expect(sources.east?.measured).toEqual([pose()]);
		expect(sources.south).toBeUndefined();
		expect(Object.keys(record.skeletons ?? {}).sort()).toEqual(['glow/east/0', 'glow/west/0']);
		// The facing left unfitted is still offered for measuring.
		const { project: saved } = await loadProject('rig-test');
		expect(
			(await stateJointFitTarget(saved, 'glow'))?.views.map(({ direction }) => direction)
		).toEqual(['south']);
	});

	test('a reviewed facing whose art changed before saving blocks the save', async () => {
		vi.mocked(measureJoints).mockImplementation(async (image) => ({
			keypoints: pose(),
			record: receipt(await cellHash(image))
		}));
		const review = await measureStateJoints(await quoteStateJointFit('rig-test', 'glow'));
		const tampered = {
			...review,
			views: [{ ...review.views[0], hash: `sha256:${'d'.repeat(64)}` as Sha256 }],
			provenance: [review.provenance[0]]
		};
		await expect(saveStateJointFit(tampered)).rejects.toThrow('changed');
		expect(db.update).not.toHaveBeenCalled();
	});

	test('missing joints on every facing fail measurement instead of producing a review', async () => {
		vi.mocked(measureJoints).mockImplementation(async (image) => ({
			keypoints: undefined,
			record: receipt(await cellHash(image))
		}));
		await expect(measureStateJoints(await quoteStateJointFit('rig-test', 'glow'))).rejects.toThrow(
			'no valid joints'
		);
	});
});
