import { expect, test } from 'vitest';
import {
	balancePlan,
	cancelPlan,
	characterZipPlan,
	createPlan,
	draftQueueIds,
	itemPlan,
	libraryPlan,
	movePlan,
	setupPeekPlan
} from '../../src/studio/apiPlans.ts';
import { bodyAction } from '../../src/studio/create.ts';
import { estimate, moveEstimate, moveFrames } from '../../src/studio/movePricing.ts';
import { basePrompt } from '../../src/studio/model.ts';
import { itemRoute } from '../../src/studio/itemRoute.ts';
import { rerollFailed, type Draft, type RigCtx } from '../../src/lib/items/run.ts';
import type { JobRec } from '../../src/lib/pixellab/queue.ts';
import type { SetupPlan } from '../../src/lib/rig/setup.ts';
import { equipmentFixture } from './equipment-fixture.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { DIRECTIONS } from '../../src/lib/rig/rig.ts';
import { makeImg } from '../../src/lib/image/png.ts';

test.each([4, 8] as const)(
	'create preflight baseline matches the %i-direction estimate and lists only the draw',
	(n) => {
		const directions = (n === 8 ? DIRECTIONS : (['south', 'east', 'north', 'west'] as const)).map(
			(id) => ({ id })
		);
		const spec = { description: 'friendly dwarf', name: 'Dwarf', size: 48, seed: 123, directions };
		const plan = createPlan(spec),
			total = plan.reduce((sum, call) => sum + (call.generations ?? 0), 0);
		expect(total).toBeCloseTo(estimate(spec).gens);
		// Default-first: idle and walk (with their measurements) are priced by movePlan when added from Moves.
		expect(plan.filter((c) => !c.background).map((c) => c.path)).toEqual(['/create-character-v3']);
		expect(plan[0].body).toEqual({
			description: basePrompt(spec.description),
			image_size: { width: 48, height: 48 },
			view: 'low top-down',
			template_id: 'mannequin',
			seed: 123,
			no_background: true
		});
		expect(plan.filter((c) => c.background).every((c) => c.method === 'GET')).toBe(true);
		expect(createPlan(spec, true)[0].body).not.toHaveProperty('seed');
	}
);

test('custom creator preflight uses exact text, camera and eight originals without animation calls', () => {
	const spec = {
		description: 'Exact raw prompt.\nBuild: Broad',
		name: 'Custom',
		size: 96,
		frame: 160,
		seed: 123,
		exactPrompt: true,
		view: 'side' as const,
		directions: [{ id: 'east' as const, mirrorOf: 'west' as const }, { id: 'west' as const }]
	};
	const plan = createPlan(spec);
	expect(plan[0].body).toMatchObject({
		description: spec.description,
		view: 'side',
		image_size: { width: 96, height: 96 }
	});
	expect(plan[0].generations).toBe(3);
	expect(plan.filter((c) => c.path === '/animate-with-skeleton-v3')).toEqual([]);
	expect(plan.reduce((sum, c) => sum + (c.generations ?? 0), 0)).toBeCloseTo(estimate(spec).gens);
});
test('authored moves count frames from an available unique rest view when south is absent', async () => {
	const { manifest } = await equipmentFixture(),
		r = manifest.rig;
	r.directions = [{ id: 'east', mirrorOf: 'west' }, { id: 'west' }];
	r.rest = {
		west: {
			image: manifest.items[0].layers[0].cells!.rest!.south![0]!,
			keypoints: LABELS.map((label) => ({ label, x: 0.5, y: 0.5 }))
		}
	};
	expect(moveFrames(manifest, { action: 'idle', frames: 8 })).toBe(4);
	expect(moveFrames(manifest, { action: 'walk', frames: 4 })).toBe(8);
});

test('item preflight contains only the requested plan and no automatic paid fallback', async () => {
	const project = await equipmentFixture(),
		rec = { id: 'fixture', savedAt: '', origin: 'studio' as const, manifest: project.manifest };
	const points = LABELS.map((label) => ({ label, x: 0.5, y: 0.5 })),
		reference = project.manifest.items[0].layers[0].cells!.rest!.south![0]!;
	project.manifest.rig.rest = { south: { image: reference, keypoints: points } };
	project.manifest.rig.animations[0].sources = {
		south: { route: 'skeleton-v3', reference, keypoints: [points], provenance: [] }
	};
	const ctx: RigCtx = { rec, project },
		input = { name: 'Hood', slot: 'head', prompt: 'brown hood' };
	const plan = itemPlan(ctx, input),
		expected = itemRoute.plan(project.manifest.rig, ctx, input);
	const baseline = plan.filter((c) => c.method === 'POST');
	expect(baseline).toHaveLength(expected.calls);
	expect(baseline.map((c) => c.path)).toEqual(['/edit-image-pro-flash']);
	expect(baseline.reduce((sum, call) => sum + (call.generations ?? 0), 0)).toBe(expected.gens);
	expect(baseline[0].body).toHaveProperty('description');
	expect(baseline[0].body).not.toHaveProperty('frames');
	expect(plan.find((c) => c.path === '/inpaint-v3')).toBeUndefined();
	expect(itemPlan(null, input)).toEqual([]);
});

test.each([
	['east only', 64, 5, 10],
	['mirrored west', 64, 5, 10],
	['mirrored east', 64, 5, 10],
	['drawn west', 64, 10, 10],
	['east only', 48, 5, 10],
	['east only', 80, 5, 10],
	['mirrored west', 128, 6, 10],
	['mirrored west', 208, 6, 25],
	['east only', 256, 9, 25]
] as const)(
	'standing equipment quotes and drafts the same endpoint for %s at %i px',
	async (mode, size, gens, proGens) => {
		const project = await equipmentFixture();
		const { manifest } = project;
		const rig = manifest.rig;
		rig.cell = { w: size, h: size };
		rig.directions = [{ id: 'east' }];
		if (mode === 'mirrored west') rig.directions.push({ id: 'west', mirrorOf: 'east' });
		if (mode === 'mirrored east')
			rig.directions = [{ id: 'east', mirrorOf: 'west' }, { id: 'west' }];
		if (mode === 'drawn west') rig.directions.push({ id: 'west' });
		const layer = manifest.items[0].layers[0];
		const rest = layer.cells!.rest!;
		rest.east = rest.south;
		rest.west = rest.south;
		const ctx: RigCtx = {
			rec: { id: 'fixture', savedAt: '', origin: 'studio', manifest },
			project
		};
		const input = { name: 'Hat', slot: 'head', prompt: 'red wizard hat' };
		const independent = mode === 'drawn west';
		const quote = itemRoute.plan(rig, ctx, input);
		const draft = itemRoute.draft(ctx, input, []);
		expect(quote.gens).toBe(gens);
		expect(quote.minimumTier).toBe(1);
		expect(draft.calls).toHaveLength(1);
		expect(draft.calls[0].cells).toHaveLength(independent ? 2 : 1);
		expect(itemPlan(ctx, input)[0].path).toBe(
			gens === 10 ? '/edit-animation-v2' : '/edit-image-pro-flash'
		);
		expect(itemPlan(ctx, input)[0].generations).toBe(quote.gens);
		const pro = { ...input, model: 'pro' as const };
		expect(itemPlan(ctx, pro)[0]).toMatchObject({
			path: '/edit-animation-v2',
			generations: proGens
		});
		const flash = { ...input, model: 'pro-flash' as const };
		expect(() =>
			itemRoute.draft(
				ctx,
				{ ...flash, reference: { base64: 'aW1hZ2U=', width: 16, height: 16 } },
				[]
			)
		).toThrow(
			expect.objectContaining({
				translation: expect.objectContaining({
					key: independent ? 'modelPicker.itemStanding.viewLimit' : 'modelPicker.removePicture'
				})
			})
		);
		if (gens === 10) {
			expect(() => itemRoute.draft(ctx, flash, [])).toThrow(/Pro Flash/);
		} else {
			expect(itemPlan(ctx, flash)[0]).toMatchObject({
				path: '/edit-image-pro-flash',
				generations: gens
			});
			const retry = rerollFailed(itemRoute.draft(ctx, flash, []), [0], rig);
			expect(retry.gens).toBe(gens);
			expect(retry.draft.calls[0].flashGens).toBe(gens);
		}
	}
);

test.each([
	[66, 66],
	[260, 260],
	[64, 80]
])('standing equipment keeps edit-animation-v2 off Pro Flash sizes at %ix%i px', async (w, h) => {
	const project = await equipmentFixture();
	const { manifest } = project;
	manifest.rig.cell = { w, h };
	manifest.rig.directions = [{ id: 'east' }];
	const rest = manifest.items[0].layers[0].cells!.rest!;
	rest.east = rest.south;
	const ctx: RigCtx = { rec: { id: 'fixture', savedAt: '', origin: 'studio', manifest }, project };
	const input = { name: 'Hat', slot: 'head', prompt: 'red wizard hat' };
	expect(itemPlan(ctx, input)[0].path).toBe('/edit-animation-v2');
	expect(() => itemRoute.draft(ctx, { ...input, model: 'pro-flash' }, [])).toThrow(
		expect.objectContaining({
			translation: expect.objectContaining({ key: 'modelPicker.itemStanding.sizeLimit' })
		})
	);
});

test('described move lists each generated direction and measurement at the displayed baseline cost', async () => {
	const project = await equipmentFixture(),
		rec = { manifest: project.manifest, character: { id: 'managed-id', looks: 'friendly dwarf' } };
	const spec = { id: 'jump', text: 'jump in place', frames: 8, items: [], seed: 72 };
	const plan = movePlan(rec, spec);
	expect(plan.reduce((sum, call) => sum + (call.generations ?? 0), 0)).toBeCloseTo(
		moveEstimate(project.manifest, spec).gens
	);
	expect(plan[0].body).toMatchObject({
		character_id: 'managed-id',
		mode: 'pixminimax',
		action_description: 'jump in place, unarmed, no weapon, no props, no other people, no effects',
		seed: 72,
		frame_count: 8,
		keep_first_frame: false
	});
	expect(plan.filter((c) => c.path === '/estimate-skeleton')).toHaveLength(16);
	// the frozen body render sends the move label, never the description (its prop words reach the body)
	const render = plan.find((c) => c.path === '/animate-with-skeleton-v3');
	expect((render!.body as { action: string }).action).toBe('jump');
	expect(bodyAction({ ...spec, poseStyle: 'visible-side-v1' })).toBe(
		'jump, empty hands, no weapon, no props, no effects'
	);
	expect(bodyAction({ id: 'idle' })).toBe('breathing idle');
});

test('a four-legged native move lists no joint checks, as its price has none', async () => {
	const project = await equipmentFixture(),
		rec = { manifest: project.manifest, character: { id: 'managed-id', looks: 'gray wolf' } };
	project.manifest.rig.template = 'lion';
	const spec = {
		id: 'trot',
		text: 'trot in place',
		frames: 8,
		items: [],
		seed: 72,
		animation: { model: 'pixminimax' as const, frameCount: 8 }
	};
	const plan = movePlan(rec, spec);
	expect(plan.some((c) => c.path === '/estimate-skeleton')).toBe(false);
	expect(plan.reduce((sum, call) => sum + (call.generations ?? 0), 0)).toBeCloseTo(
		moveEstimate(project.manifest, spec).gens
	);
});

test('ride body render asks for a seated rider with no mount, animal, saddle or props', () => {
	const seated =
		'seated astride, empty hands, no mount, no animal, no saddle, no props, no effects';
	expect(bodyAction({ id: 'custom-ride', action: 'ride' })).toBe(seated);
	expect(bodyAction({ id: 'custom-ride', action: 'ride', poseStyle: 'visible-side-v1' })).toBe(
		seated
	);
	expect(bodyAction({ id: 'ride', action: 'wave' })).not.toBe(seated);
});

test('setup preflight prices each unique measurement and registration without inventing image data', () => {
	const plan: SetupPlan = {
		frames: new Map([
			['sha256:a', makeImg(64, 64)],
			['sha256:b', makeImg(64, 64)]
		]),
		restAnim: 'rest',
		fixedRest: false,
		rest: {},
		registrationDirections: 8,
		skipped: [],
		gens: 0.45,
		warnings: [],
		reconnect: false
	};
	const calls = setupPeekPlan(plan, 'existing blue body');
	expect(calls.reduce((sum, call) => sum + (call.generations ?? 0), 0)).toBeCloseTo(0.45);
	expect(calls[2].body).toMatchObject({
		description: 'existing blue body',
		n_directions: 8,
		no_background: true
	});
	expect(calls[2].body).not.toHaveProperty('reference_image');
});

test('read plans retain exact query values and public ZIP UUID normalization', () => {
	const id = '12345678-1234-1234-1234-123456789abc';
	expect(balancePlan()[0]).toMatchObject({ method: 'GET', path: '/balance' });
	expect(libraryPlan(40)[0].path).toBe('/characters?limit=20&offset=40');
	expect(characterZipPlan(`https://pixellab.ai/characters/${id}`)[0].path).toBe(
		`/characters/${id}/zip`
	);
	expect(characterZipPlan('invalid')[0].path).toContain('{character_id}');
});

test('cancellation depends on actual queue state and generation history retains replaced attempts', () => {
	const queued = { state: 'queued', jobs: [] } as unknown as JobRec;
	expect(cancelPlan(queued)).toEqual([]);
	const running = {
		state: 'running',
		jobs: [
			{ id: 'pending/id', done: false },
			{ id: 'remote-done', done: false, remoteDone: true },
			{ id: 'done', done: true }
		]
	} as unknown as JobRec;
	expect(cancelPlan(running)).toEqual([
		{
			method: 'DELETE',
			path: '/background-jobs/pending%2Fid',
			label: 'Stop submitted generation',
			note: expect.any(String)
		}
	]);
	const draft = {
		calls: [{ recId: 'current', old: ['paid-first', 'paid-reroll', 'grid'] }]
	} as Draft;
	expect(draftQueueIds(draft)).toEqual(['current', 'paid-first', 'paid-reroll', 'grid']);
});
