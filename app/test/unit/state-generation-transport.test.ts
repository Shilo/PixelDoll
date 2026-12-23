import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import { sha256 } from '../../src/lib/image/hash.ts';
import { base64ToBytes, bytesToBase64, makeImg } from '../../src/lib/image/png.ts';
import { decodePngBytes, encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { png, type B64Image } from '../../src/lib/pixellab/routes.ts';
import { queue, type JobRec } from '../../src/lib/pixellab/queue.ts';
import { DEFAULT_MOVE, DIRECTIONS, type Rig } from '../../src/lib/rig/rig.ts';
import {
	planStateGeneration,
	type StateGenerationInput
} from '../../src/studio/stateGenerationPlan.ts';
import { beginStandingCorrection } from '../../src/lib/rig/standing-correction.ts';
import type { StandingRevision } from '../../src/lib/rig/standing-revision.ts';
import * as db from '../../src/lib/store/db.ts';
import { CURRENT_FORMAT, type Project } from '../../src/lib/store/manifest.ts';
import * as projects from '../../src/lib/store/project.ts';
import * as create from '../../src/studio/create.ts';
import * as itemFit from '../../src/studio/itemJointFit.ts';
import { ridingStateJoints, ridingStatePlan } from '../../src/studio/ridingStatePlan.ts';
import {
	continueState,
	prepareState,
	quoteStateContinuation,
	quoteStateModels,
	startState,
	type PreparedState
} from '../../src/studio/stateGeneration.ts';
import {
	stateGenerationSource,
	type StateGenerationSource
} from '../../src/studio/stateGenerationSource.ts';
import { decodeStateBatch, stateRequests } from '../../src/studio/stateGenerationTransport.ts';
import { equipmentFixture } from './equipment-fixture.ts';

vi.mock('../../src/studio/state.svelte.ts', () => ({
	doc: { id: 'rig-test' },
	assertSetupIdle: vi.fn(),
	flushSave: vi.fn(async () => undefined),
	pendingBodyMoveName: vi.fn(async () => false),
	// Model an operation that entered with ownership and lost it before its Web Lock callback.
	withPaidStateOwnership: (run: () => Promise<unknown>) => run()
}));
vi.mock('../../src/lib/app.svelte.ts', () => ({
	app: { key: 'test-account', keyRejected: false, balance: null },
	getKeyRevision: () => 1,
	refreshBalance: vi.fn(async () => undefined)
}));

const square = (side: number) => ({ width: side, height: side });
const description = 'Add a silver crown';
const controls = { seed: 41, no_background: true };
const encoded = expect.objectContaining({
	type: 'base64',
	format: 'png',
	base64: expect.any(String)
});

function setup(input: StateGenerationInput) {
	const plan = planStateGeneration(input);
	if (plan.kind !== 'ready') throw new Error(plan.reason);
	const source: StateGenerationSource = {
		size: input.cellSize,
		version: 'frozen',
		views: input.facingIds.map((direction, index) => {
			const image = makeImg(input.cellSize.width, input.cellSize.height);
			image.data.set([10, 20, 30, 0, 40, 50, 60, index + 1]);
			image.data.set([70, 80, 90, 255], image.data.length - 4);
			return { direction, image, hash: `sha256:${direction}` };
		})
	};
	return { plan, source };
}

async function makeReference() {
	const image = makeImg(32, 36);
	image.data.set([9, 8, 7, 255]);
	return { width: image.w, height: image.h, base64: bytesToBase64(await encodePngBytes(image)) };
}

const referenceSize = ({ width, height }: { width: number; height: number }) => ({ width, height });

test('State generation and continuation recheck local ownership before preparing any paid work', async () => {
	const cost = { kind: 'fixed', minGenerations: 2, maxGenerations: 2 } as const;
	const prepared: PreparedState = {
		projectId: 'rig-test',
		source: { clip: DEFAULT_MOVE, frame: 0 },
		id: 'state',
		description,
		model: 'pro',
		sourceVersion: 'frozen',
		keyRevision: 1,
		cost
	};
	const role = queue.role;
	queue.role = 'follower';
	try {
		const changed = { translation: { key: 'stateGeneration.changed' } };
		await expect(startState(prepared)).rejects.toMatchObject(changed);
		await expect(startState({ ...prepared, guided: true }, true)).rejects.toMatchObject(changed);
		await expect(
			continueState({
				projectId: prepared.projectId,
				token: 'interrupted',
				keyRevision: prepared.keyRevision,
				missing: [1],
				keptViews: 1,
				remainingViews: 1,
				lostViews: [],
				cost
			})
		).rejects.toMatchObject(changed);
	} finally {
		queue.role = role;
	}
});

test('after the first State batch fails, fresh approval buys only the unsent view', async () => {
	const facingIds = ['south', 'east'] as const;
	const { plan, source } = setup({ model: 'pixen', cellSize: square(160), facingIds });
	const project = await equipmentFixture();
	const { rig, items } = project.manifest;
	rig.cell = { w: 160, h: 160 };
	rig.directions = facingIds.map((id) => ({ id }));
	for (const { direction, image, hash } of source.views) {
		project.images.set(hash, image);
		items[0].layers[0].cells!.rest[direction] = [hash];
	}
	const frame = { clip: 'rest', frame: 0 };
	const rec: projects.StoredProject = {
		id: 'rig-test',
		savedAt: '',
		origin: 'studio',
		manifest: project.manifest,
		stateGenerations: {
			attempt: {
				token: 'attempt',
				id: 'crowned',
				source: frame,
				sourceVersion: stateGenerationSource(project, frame)!.version,
				plan: { ...plan, cost: plan.cost! },
				continuation: {
					model: 'pixen',
					description,
					seed: controls.seed,
					credential: await sha256('attempt:test-account'),
					unqueued: [1]
				}
			}
		}
	};
	const failed: JobRec = {
		id: 'south',
		label: 'State',
		tag: 'studio-state',
		activityScope: 'state:attempt:0',
		method: 'POST',
		endpoint: plan.endpoint,
		requestHash: 'south',
		state: 'failed',
		params: {},
		inputs: [],
		jobs: [],
		attempts: 1,
		nextAt: 0,
		createdAt: 0,
		gens: 1,
		usd: 0
	};
	const jobs = [failed];
	let holdingStateLock = false;
	vi.stubGlobal('navigator', {
		locks: {
			async request(_name: string, _options: unknown, run: (lock: object) => unknown) {
				holdingStateLock = true;
				try {
					return await run({});
				} finally {
					holdingStateLock = false;
				}
			}
		}
	});
	vi.spyOn(projects, 'loadProject').mockResolvedValue({ project, rec });
	vi.spyOn(db, 'all').mockResolvedValue(jobs);
	vi.spyOn(create, 'imagesOf').mockResolvedValue([{ label: '0', img: source.views[1].image }]);
	const draw = vi.spyOn(create, 'run').mockImplementation(async (...args) => {
		const done: JobRec = {
			...failed,
			id: 'east',
			requestHash: 'east',
			activityScope: args[6],
			state: 'done'
		};
		args[8]!.admit(rec, jobs, done);
		jobs.push(done);
		return done;
	});
	try {
		const quote = await quoteStateContinuation(rec.id, 'attempt');
		expect(quote).toMatchObject({
			missing: [1],
			keptViews: 0,
			remainingViews: 1,
			lostViews: ['south'],
			cost: { kind: 'fixed', minGenerations: 1, maxGenerations: 1 }
		});
		const lostControl = new Error('Another connection owns this State now.');
		await expect(
			continueState(quote, 'paid:continuation', async () => {
				expect(holdingStateLock).toBe(true);
				throw lostControl;
			})
		).rejects.toBe(lostControl);
		expect(draw).not.toHaveBeenCalled();
		await expect(continueState({ ...quote, missing: [0, 1] })).rejects.toMatchObject({
			translation: { key: 'stateGeneration.changed' }
		});
		expect(draw).not.toHaveBeenCalled();
		const review = await continueState(quote);
		expect(draw).toHaveBeenCalledTimes(1);
		expect(jobs[1].activityScope).toBe('state:attempt:1');
		expect(review.views.map(({ direction }) => direction)).toEqual(['east']);
		expect(review.missing).toEqual(['south']);

		// A paid view that came back but cannot be read is lost; the view never sent can still be bought.
		rec.stateGenerations!.attempt.continuation!.unqueued = [1];
		jobs.splice(0, jobs.length, { ...failed, state: 'done' });
		draw.mockClear();
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const read = vi.spyOn(create, 'imagesOf').mockImplementation(async (record) => {
			if (record.id === 'south') throw new Error('The stored artwork cannot be decoded.');
			return [{ label: '0', img: source.views[1].image }];
		});
		const recovery = await quoteStateContinuation(rec.id, 'attempt');
		expect(recovery).toMatchObject({
			missing: [1],
			keptViews: 0,
			remainingViews: 1,
			lostViews: ['south']
		});
		const recovered = await continueState(recovery);
		expect(draw).toHaveBeenCalledTimes(1);
		expect(jobs.map(({ id }) => id)).toEqual(['south', 'east']);
		expect(recovered.views.map(({ direction }) => direction)).toEqual(['east']);
		expect(recovered.missing).toEqual(['south']);
		read.mockRestore();
	} finally {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	}
});

test('a new State prices joint checks on a humanoid body only', async () => {
	const { source } = setup({ model: 'pixen', cellSize: square(64), facingIds: ['south', 'east'] });
	const project = await equipmentFixture();
	const { rig, items } = project.manifest;
	rig.cell = { w: 64, h: 64 };
	rig.directions = [{ id: 'south' }, { id: 'east' }];
	for (const { direction, image, hash } of source.views) {
		project.images.set(hash, image);
		items[0].layers[0].cells!.rest[direction] = [hash];
	}
	const rec: projects.StoredProject = {
		id: 'rig-test',
		savedAt: '',
		origin: 'studio',
		manifest: project.manifest
	};
	const load = vi.spyOn(projects, 'loadProject').mockResolvedValue({ project, rec });
	try {
		const frame = { clip: 'rest', frame: 0 };
		const quote = async () => {
			const prepared = await prepareState('rig-test', frame, 'sitting', 'Sit down', 'pixen');
			const listed = await quoteStateModels('rig-test', frame, 'Sit down', undefined, ['pixen']);
			// The Model list and the button name one price.
			expect(listed.pixen).toEqual(prepared.cost);
			return prepared;
		};
		const human = await quote();
		expect(human.measureJoints).toBe(0.2);
		rig.template = 'horse';
		const horse = await quote();
		expect(horse.measureJoints).toBeUndefined();
		expect(human.cost.maxGenerations - horse.cost.maxGenerations).toBeCloseTo(0.2);
	} finally {
		load.mockRestore();
	}
});

test('managed States request a child from the parent, not local images', async () => {
	const cellSize = square(64);
	const { plan, source } = setup({
		model: 'pro',
		cellSize,
		facingIds: DIRECTIONS.slice(0, 3),
		managedParent: { id: 'provider-parent', size: cellSize, facingCount: 8 }
	});
	expect(await stateRequests(plan, source, 'crowned', description, controls.seed)).toEqual([
		{
			method: 'POST',
			path: '/create-character-state',
			body: {
				character_id: 'provider-parent',
				state_name: 'crowned',
				edit_description: description,
				...controls
			}
		}
	]);
	expect(() => decodeStateBatch(plan, plan.batches[0], [])).toThrow('child character');
});

test('Pro image edits use native dimensions and the exact text or reference body', async () => {
	const cellSize = square(64);
	const facingIds = DIRECTIONS.slice(0, 2);
	const text = setup({ model: 'pro', cellSize, facingIds });
	const edit_images = facingIds.map(() => ({ image: encoded, ...cellSize }));
	const common = { edit_images, image_size: cellSize, description, ...controls };
	const reference = await makeReference();
	const guided = setup({
		model: 'pro',
		cellSize,
		facingIds,
		referenceSize: referenceSize(reference)
	});
	const { base64, ...size } = reference;
	for (const [state, ref, body] of [
		[text, undefined, { ...common, method: 'edit_with_text' }],
		[
			guided,
			reference,
			{ ...common, method: 'edit_with_reference', reference_image: { image: png(base64), ...size } }
		]
	] as const) {
		expect(
			await stateRequests(state.plan, state.source, 'crowned', description, controls.seed, ref)
		).toEqual([{ method: 'POST', path: '/edit-images-v2', body }]);
	}
	await expect(
		stateRequests(guided.plan, guided.source, 'crowned', description, controls.seed)
	).rejects.toThrow('planned method');
	await expect(
		stateRequests(guided.plan, guided.source, 'crowned', description, controls.seed, {
			...reference,
			width: 36
		})
	).rejects.toThrow('planned dimensions');
});

test.each(['/edit-animation-v2', '/transfer-outfit-v2'] as const)(
	'%s sends balanced native frame batches with the correct prompt field',
	async (endpoint) => {
		const reference = endpoint === '/transfer-outfit-v2' ? await makeReference() : undefined;
		const cellSize = square(171);
		const { plan, source } = setup({
			model: 'pro',
			cellSize,
			facingIds: DIRECTIONS.slice(0, 5),
			referenceSize: reference && referenceSize(reference)
		});
		const requests = await stateRequests(
			plan,
			source,
			'crowned',
			description,
			controls.seed,
			reference
		);
		expect(requests).toEqual(
			[3, 2].map((count, index) => ({
				method: 'POST',
				path: endpoint,
				body: {
					frames: Array.from({ length: count }, () => ({ image: encoded, size: cellSize })),
					image_size: cellSize,
					...controls,
					seed: controls.seed + index,
					...(reference
						? {
								reference_image: {
									image: png(reference.base64),
									size: { width: reference.width, height: reference.height }
								},
								additional_instructions: description
							}
						: { description })
				}
			}))
		);
	}
);

test.each(['text', 'reference'] as const)(
	'Flash %s sends a single native image',
	async (method) => {
		const reference = method === 'reference' ? await makeReference() : undefined;
		const cellSize = square(64);
		const { plan, source } = setup({
			model: 'pro-flash',
			cellSize,
			facingIds: ['south'],
			flashNativeShapes: [cellSize],
			referenceSize: reference && referenceSize(reference)
		});
		expect(
			await stateRequests(plan, source, 'crowned', description, controls.seed, reference)
		).toEqual([
			{
				method: 'POST',
				path: '/edit-image-pro-flash',
				body: {
					image: encoded,
					method,
					...controls,
					...(reference ? { reference_image: png(reference.base64) } : { description })
				}
			}
		]);
	}
);

test('Pixen packs in planned row-major order with transparent padding and crops back exact pixels', async () => {
	const { plan, source } = setup({
		model: 'pixen',
		cellSize: { width: 97, height: 127 },
		facingIds: ['north', 'west', 'south']
	});
	const original = [...source.views];
	source.views.reverse();
	const [request] = await stateRequests(plan, source, 'crowned', description, controls.seed);
	expect(request).toEqual({
		method: 'POST',
		path: '/edit-image-pixen',
		body: { image: encoded, width: 196, height: 256, description, ...controls }
	});
	const { image } = request.body as { image: B64Image };
	const sheet = await decodePngBytes(base64ToBytes(image.base64));
	const pixel = (x: number, y: number) =>
		Array.from(sheet.data.subarray((y * sheet.w + x) * 4, (y * sheet.w + x) * 4 + 4));
	expect(pixel(98, 0)).toEqual([40, 50, 60, 2]);
	expect(pixel(1, 127)).toEqual([40, 50, 60, 3]);
	expect(pixel(98, 127)).toEqual([0, 0, 0, 0]);
	expect(pixel(195, 255)).toEqual([0, 0, 0, 0]);
	expect(decodeStateBatch(plan, plan.batches[0], [sheet])).toEqual(
		original.map(({ direction, image }) => ({ direction, image }))
	);
	const paddingOnly = makeImg(sheet.w, sheet.h);
	paddingOnly.data.set([9, 8, 7, 255], paddingOnly.data.length - 4);
	// Pixels in the padding are no facing's art, so every facing reads as blank and is left out.
	expect(decodeStateBatch(plan, plan.batches[0], [paddingOnly])).toEqual([]);
});

test('batch decoding rejects missing, extra and malformed provider results and leaves out blank facings', () => {
	const cellSize = square(64);
	const { plan, source } = setup({ model: 'pro', cellSize, facingIds: ['south', 'north'] });
	const [batch] = plan.batches;
	const [south, north] = source.views.map(({ image }) => image);
	expect(decodeStateBatch(plan, batch, [south, north])).toEqual([
		{ direction: 'south', image: south },
		{ direction: 'north', image: north }
	]);
	expect(() => decodeStateBatch(plan, batch, [south])).toThrow('2 State result');
	expect(() => decodeStateBatch(plan, batch, [south, north, south])).toThrow('2 State result');
	expect(() => decodeStateBatch(plan, batch, [south, makeImg(64, 65)])).toThrow('RGBA image');
	expect(() =>
		decodeStateBatch(plan, batch, [south, { ...north, data: north.data.slice(4) }])
	).toThrow('RGBA image');
	expect(decodeStateBatch(plan, batch, [south, makeImg(64, 64)])).toEqual([
		{ direction: 'south', image: south }
	]);
});

test('Riding sends one transparent guided pose per drawn facing and retains one cell', async () => {
	for (const body of ['A', 'C', 'N']) {
		const { rig } = JSON.parse(
			readFileSync(new URL(`../fixtures/bench/body${body}.json`, import.meta.url), 'utf8')
		) as { rig: Rig };
		rig.animations.unshift({
			id: DEFAULT_MOVE,
			cells: 1,
			loop: false,
			frames: [{ cell: 0, ms: 100 }]
		});
		const { source } = setup({
			model: 'pro',
			cellSize: { width: rig.cell.w, height: rig.cell.h },
			facingIds: ['south', 'east']
		});
		for (const view of source.views) view.hash = rig.rest![view.direction]!.image;
		const frame = { clip: DEFAULT_MOVE, frame: 0 };
		const record = { id: 'rig-rider', manifest: { rig } };
		const plan = ridingStatePlan(record, frame, source)!;
		expect(plan.cost).toEqual({ kind: 'estimate', minGenerations: 4, maxGenerations: 4 });
		const [south, east] = await stateRequests(plan, source, 'riding', description, controls.seed);
		expect(south).toMatchObject({
			method: 'POST',
			path: '/animate-with-skeleton-v3',
			body: { ...controls, action: description, direction: 'south', first_frame: encoded }
		});
		expect(east.body).toMatchObject({ direction: 'east', seed: controls.seed + 1 });
		const target = plan.guides[0].poses;
		expect(target).toEqual([target[0], target[0], target[0]]);
		const joints = Object.fromEntries(target[0].map((joint) => [joint.label, joint]));
		expect(joints['RIGHT LEG'].x).toBeLessThan(joints['RIGHT KNEE'].x);
		expect(joints['LEFT LEG'].x).toBeGreaterThan(joints['LEFT KNEE'].x);
		expect(joints['LEFT LEG'].y).toBeGreaterThan(joints['LEFT KNEE'].y);
		expect(joints['LEFT LEG'].y * rig.cell.h).toBeLessThanOrEqual(rig.cell.h - 2.99);
		const length = (a: string, b: string) =>
			Math.hypot(joints[a].x - joints[b].x, joints[a].y - joints[b].y);
		const torso = (joints['LEFT HIP'].y + joints['RIGHT HIP'].y) / 2 - joints.NECK.y;
		expect(length('LEFT HIP', 'LEFT KNEE') + length('LEFT KNEE', 'LEFT LEG')).toBeLessThanOrEqual(
			torso * 1.7
		);
		const image = source.views[0].image;
		expect(decodeStateBatch(plan, plan.batches[0], [image, image, image])).toEqual([
			{ direction: 'south', image }
		]);
		expect(ridingStatePlan(record, { ...frame, clip: 'riding' }, source)).toBeUndefined();
	}
});

test('Riding prepares only drawn Standing views without joints for their exact saved artwork', () => {
	const { rig } = JSON.parse(
		readFileSync(new URL('../fixtures/bench/bodyA.json', import.meta.url), 'utf8')
	) as { rig: Rig };
	const { source } = setup({
		model: 'pro',
		cellSize: { width: rig.cell.w, height: rig.cell.h },
		facingIds: ['south', 'east', 'north']
	});
	const [south, east, north] = source.views;
	const rest = rig.rest!;
	const southJoints = rest.south!.keypoints;
	const eastRest = rest.east!;
	const northJoints = rest.north!.keypoints;
	south.hash = rest.south!.image;
	north.hash = rest.north!.image;
	rest.south = { image: south.hash, keypoints: [] };
	const standing: Rig['animations'][number] = {
		id: DEFAULT_MOVE,
		cells: 1,
		loop: false,
		frames: [{ cell: 0, ms: 100 }],
		sources: {
			east: {
				route: 'import',
				reference: eastRest.image,
				measured: [eastRest.keypoints],
				provenance: []
			}
		}
	};
	rig.animations.unshift(standing);
	const frame = { clip: DEFAULT_MOVE, frame: 0 };
	const record = { id: 'rig-rider', manifest: { rig } };
	expect(ridingStateJoints(record, frame, source)).toMatchObject({
		missing: [
			{ ...south, measure: south.hash },
			{ ...east, measure: east.hash }
		],
		fitted: [{ ...north, joints: northJoints }]
	});
	expect(ridingStatePlan(record, frame, source)).toBeUndefined();
	rest.south.keypoints = southJoints;
	standing.sources!.east!.reference = east.hash;
	expect(ridingStatePlan(record, frame, source)?.guides.map(({ reference }) => reference)).toEqual([
		south.hash,
		east.hash,
		north.hash
	]);
});

test('Riding binds guided and unfitted facings to the exact reviewed Standing inputs', () => {
	const { rig } = JSON.parse(
		readFileSync(new URL('../fixtures/bench/bodyA.json', import.meta.url), 'utf8')
	) as { rig: Rig };
	const { source } = setup({
		model: 'pro',
		cellSize: { width: rig.cell.w, height: rig.cell.h },
		facingIds: ['south', 'east', 'north']
	});
	const [south, east, north] = source.views;
	// South is the color-prepared version of its rest art. East needs an estimate on new art.
	const southRest = rig.rest!.south!;
	const northRest = rig.rest!.north!;
	north.hash = northRest.image;
	east.edited = true;
	const standing: Rig['animations'][number] = {
		id: DEFAULT_MOVE,
		cells: 1,
		loop: false,
		frames: [{ cell: 0, ms: 100 }],
		sources: {
			south: {
				route: 'import',
				motion: 'imported-rest',
				reference: southRest.image,
				measured: [southRest.keypoints],
				provenance: []
			},
			north: {
				route: 'skeleton-v3',
				reference: north.hash,
				measured: [northRest.keypoints],
				provenance: []
			}
		}
	};
	rig.animations.unshift(standing);
	const frame = { clip: DEFAULT_MOVE, frame: 0 };
	const id = 'rig-rider';
	const head = (direction: 'south' | 'north', revisionId: string): StandingRevision => {
		const rest = rig.rest![direction]!;
		const point = rest.keypoints.find(({ label }) => label === 'NECK')!;
		const measurement = beginStandingCorrection(rig, direction, rest.image)!.measurement;
		return {
			version: 1,
			id: revisionId,
			parentId: null,
			image: rest.image,
			target: { projectId: id, direction },
			measurement,
			before: [],
			after: [{ label: point.label, x: point.x + 0.015, y: point.y }]
		};
	};
	const record = { id, manifest: { rig } };
	const southHead = head('south', 'south-revision');
	const revised = { ...record, standingRevisions: { south: southHead } };
	const original = ridingStateJoints(record, frame, source)!;
	const reviewed = ridingStateJoints(revised, frame, source)!;
	expect(reviewed.binding).not.toBe(original.binding);
	expect(reviewed.missing).toEqual([{ ...east, measure: east.hash }]);
	expect(
		reviewed.fitted.find(({ direction }) => direction === south.direction)?.joints
	).toContainEqual(expect.objectContaining(southHead.after[0]));
	expect(ridingStatePlan(revised, frame, source)).toBeUndefined();

	const historicalHead = {
		...revised,
		standingRevisions: { south: southHead, north: head('north', 'north-revision') }
	};
	expect(ridingStateJoints(historicalHead, frame, source)?.binding).toBe(reviewed.binding);
	expect(
		ridingStateJoints(
			{
				...record,
				standingRevisions: { south: { ...southHead, id: 'another-head' } }
			},
			frame,
			source
		)?.binding
	).not.toBe(reviewed.binding);

	expect(
		ridingStateJoints(
			{
				...record,
				standingRevisions: { south: { ...southHead, measurement: 'stale measurement' } }
			},
			frame,
			source
		)
	).toBeUndefined();

	standing.sources!.east = {
		route: 'import',
		reference: east.hash,
		measured: [rig.rest!.east!.keypoints],
		provenance: []
	};
	const plan = ridingStatePlan(historicalHead, frame, source)!;
	expect(plan.guides.find(({ direction }) => direction === south.direction)?.joints).toContainEqual(
		expect.objectContaining(southHead.after[0])
	);
	expect(plan.guides.find(({ direction }) => direction === north.direction)?.joints).toEqual(
		northRest.keypoints
	);
});

test.each(['estimate admission', 'State attempt write'])(
	'Riding detects a corrected facing during %s even with the same partial artwork and price',
	async (boundary) => {
		const { rig } = JSON.parse(
			readFileSync(new URL('../fixtures/bench/bodyA.json', import.meta.url), 'utf8')
		) as { rig: Rig };
		const frame = { clip: DEFAULT_MOVE, frame: 0 };
		const { source } = setup({
			model: 'pro',
			cellSize: { width: rig.cell.w, height: rig.cell.h },
			facingIds: ['south', 'east']
		});
		const [south, east] = source.views;
		const joints = rig.rest!.east!.keypoints;
		south.hash = rig.rest!.south!.image;
		east.hash = rig.rest!.east!.image;
		rig.rest!.east = { image: east.hash, keypoints: [] };
		rig.directions = [{ id: 'south' }, { id: 'east' }];
		rig.animations = [
			{
				id: DEFAULT_MOVE,
				cells: 1,
				loop: false,
				frames: [{ cell: 0, ms: 100 }]
			}
		];
		const project: Project = {
			images: new Map(source.views.map(({ hash, image }) => [hash, image])),
			manifest: {
				format: CURRENT_FORMAT,
				app: 'test',
				name: 'Rider',
				rig,
				materials: [],
				presets: [],
				slots: [],
				items: [
					{
						id: rig.baseItem,
						name: 'Rider',
						prompt: 'Rider',
						slot: 'body',
						status: 'accepted',
						baseHash: rig.baseHash,
						mirror: 'flip',
						materials: [],
						provenance: [],
						layers: [
							{
								id: 'main',
								role: 'fg',
								z: 0,
								cells: {
									[DEFAULT_MOVE]: { south: [south.hash], east: [east.hash] }
								}
							}
						]
					}
				]
			}
		};
		const id = 'rig-test';
		const rec: projects.StoredProject = {
			id,
			savedAt: '',
			origin: 'studio',
			manifest: project.manifest
		};
		const point = rig.rest!.south!.keypoints.find(({ label }) => label === 'NECK')!;
		const revised: projects.StoredProject = {
			...rec,
			standingRevisions: {
				south: {
					version: 1,
					id: 'new-head',
					parentId: null,
					target: { projectId: id, direction: 'south' },
					image: south.hash,
					measurement: beginStandingCorrection(rig, 'south', south.hash)!.measurement,
					before: [],
					after: [{ label: point.label, x: point.x + 0.01, y: point.y }]
				}
			}
		};
		const record: JobRec = {
			id: 'fit-receipt',
			label: 'Fit east joints',
			method: 'POST',
			endpoint: '/estimate-skeleton',
			requestHash: 'estimate-east',
			params: {},
			inputs: [],
			jobs: [],
			attempts: 1,
			nextAt: 0,
			createdAt: 0,
			gens: 0.15,
			usd: 0,
			state: 'done',
			response: { keypoints: joints }
		};
		vi.stubGlobal('navigator', {
			locks: {
				request: (_name: string, _options: unknown, run: (lock: object) => unknown) => run({})
			}
		});
		const load = vi.spyOn(projects, 'loadProject').mockResolvedValue({ project, rec });
		const quote = vi.spyOn(itemFit, 'quoteItemJoints').mockResolvedValue({
			attempt: 0,
			generations: 0.15,
			checks: [{ hash: east.hash, requestHash: record.requestHash, status: 'new' }]
		});
		const estimate = vi
			.spyOn(itemFit, 'measureItemJoints')
			.mockImplementation(
				async (_project, _hashes, _quote, _scope, _current, _signal, _requireAll, admission) => {
					admission!.admit(boundary === 'estimate admission' ? revised : rec, [], record);
					return new Map([[east.hash, { keypoints: joints, record }]]);
				}
			);
		const draw = vi.spyOn(create, 'run').mockRejectedValue(new Error('Unexpected State draw'));
		const publish = vi
			.spyOn(db, 'updateCharacter')
			.mockImplementation(async (_id, _blobs, update) => {
				update(revised as Parameters<typeof update>[0]);
			});
		try {
			const prepared = await prepareState(id, frame, 'riding', description, 'pro', undefined, true);
			await expect(startState(prepared, true)).rejects.toMatchObject({
				translation: { key: 'stateGeneration.changed' }
			});
			expect(estimate).toHaveBeenCalledTimes(1);
			expect(publish).toHaveBeenCalledTimes(boundary === 'State attempt write' ? 1 : 0);
			expect(revised.stateGenerations).toBeUndefined();
			expect(draw).not.toHaveBeenCalled();
		} finally {
			publish.mockRestore();
			draw.mockRestore();
			estimate.mockRestore();
			quote.mockRestore();
			load.mockRestore();
			vi.unstubAllGlobals();
		}
	}
);
