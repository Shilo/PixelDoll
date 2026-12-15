import { afterEach, expect, test, vi } from 'vitest';
import { fixedFacingLocomotion, importedPoseIssues } from '../../src/lib/rig/pose-review.ts';
import { hasAll, LABELS } from '../../src/lib/rig/poses.ts';
import type { DirectionName, Keypoint, Rig } from '../../src/lib/rig/rig.ts';
import type { Item } from '../../src/lib/store/manifest.ts';
import {
	draftMinimumTier,
	newDraft,
	runItem,
	type Draft,
	type RigCtx
} from '../../src/lib/items/run.ts';
import {
	itemPlanMinimumTier,
	itemPoseGens,
	planGens,
	poseFitIssues
} from '../../src/lib/items/items.ts';
import { queue } from '../../src/lib/pixellab/queue.ts';
import { itemMoveOffer, moveMinimumTier, reviewItemMove } from '../../src/studio/create.ts';
import { moveEstimate } from '../../src/studio/movePricing.ts';
import { CURRENT_FORMAT } from '../../src/lib/store/manifest.ts';
import { movePlan } from '../../src/studio/apiPlans.ts';

afterEach(() => vi.restoreAllMocks());

const rest = (): Keypoint[] =>
	LABELS.map((label) => {
		const side = label.startsWith('LEFT') ? -1 : label.startsWith('RIGHT') ? 1 : 0;
		const joint = label.replace(/^(LEFT|RIGHT) /, '');
		const [spread, y] = (
			{
				NOSE: [0, 0.2],
				NECK: [0, 0.35],
				SHOULDER: [0.15, 0.35],
				ELBOW: [0.2, 0.5],
				ARM: [0.22, 0.65],
				HIP: [0.1, 0.62],
				KNEE: [0.11, 0.77],
				LEG: [0.12, 0.93],
				EYE: [0.06, 0.17],
				EAR: [0.12, 0.19]
			} as Record<string, number[]>
		)[joint];
		return { label, x: 0.5 + side * spread, y };
	});
const badPose = () =>
	rest().map((p) => {
		if (/SHOULDER|HIP/.test(p.label)) return { ...p, x: 1 - p.x };
		if (p.label === 'LEFT EAR') return { ...p, x: 0.62 };
		return p;
	});
function rig(dir: DirectionName = 'south', anim = 'walking'): Rig {
	return {
		cell: { w: 80, h: 80 },
		pivot: { x: 40, y: 78 },
		baseItem: 'base',
		baseHash: 'sha256:fixture',
		directions: [{ id: dir }],
		rest: { [dir]: { image: 'sha256:reference', keypoints: rest() } },
		animations: [
			{
				id: anim,
				cells: 3,
				loop: true,
				frames: [],
				sources: {
					[dir]: {
						route: 'import',
						reference: 'sha256:reference',
						keypoints: [rest(), badPose(), rest()],
						provenance: []
					}
				}
			}
		]
	};
}

test('reports corroborated bad imported estimates with a useful frame number without rewriting them', () => {
	const r = rig(),
		before = structuredClone(r);
	expect(hasAll(badPose())).toBe(true);
	expect(importedPoseIssues(r)).toEqual([
		expect.stringContaining('walking/south frame 2: suspicious estimated joints')
	]);
	expect(importedPoseIssues(r)[0]).toContain('ear joints collapse');
	expect(r).toEqual(before);
	expect(importedPoseIssues(r, { anims: ['idle'] })).toEqual([]);
	expect(importedPoseIssues(r, { dirs: ['north'] })).toEqual([]);
	expect(importedPoseIssues(r, { dirs: ['south'], clipDirs: { walking: ['north'] } })).toEqual([]);
	expect(importedPoseIssues(r, { cells: ['walking/south/0'] })).toEqual([]);
	expect(importedPoseIssues(r, { cells: ['walking/south/1'] })).toHaveLength(1);
});

test('does not infer bad measurements from a torso reversal alone or ordinary walking', () => {
	const r = rig(),
		source = r.animations[0].sources!.south!;
	source.keypoints = [rest(), rest().map((p) => ({ ...p, x: 1 - p.x })), rest()];
	expect(importedPoseIssues(r)).toEqual([]);
	source.keypoints = [rest(), rest().map((p) => ({ ...p, y: p.y + 0.015 })), rest()];
	expect(importedPoseIssues(r)).toEqual([]);
});

test('limits diagnostics to imported fixed-facing front/back locomotion with a meaningful standing width', () => {
	expect(importedPoseIssues(rig('north'))).toHaveLength(1);
	for (const dir of ['east', 'west', 'south-east', 'north-west'] as const)
		expect(importedPoseIssues(rig(dir))).toEqual([]);
	for (const anim of ['slash', 'death', 'walking-turn-around', 'idle-turn'])
		expect(importedPoseIssues(rig('south', anim))).toEqual([]);
	const r = rig();
	r.animations[0].sources!.south!.route = 'skeleton-v3';
	expect(importedPoseIssues(r)).toEqual([]);
	r.animations[0].sources!.south!.route = 'import';
	r.rest!.south!.keypoints = rest().map((p) =>
		/SHOULDER|HIP/.test(p.label) ? { ...p, x: 0.5 } : p
	);
	expect(importedPoseIssues(r)).toEqual([]);
	expect(
		['walk', 'walking', 'run', 'running', 'idle', 'breathing-idle', 'walking-8-frames'].every(
			fixedFacingLocomotion
		)
	).toBe(true);
});

test('does not replace structural validation for invalid estimates', () => {
	const r = rig();
	r.animations[0].sources!.south!.keypoints![1][0].x = NaN;
	expect(hasAll(r.animations[0].sources!.south!.keypoints![1])).toBe(false);
	expect(importedPoseIssues(r)).toEqual([]);
});

function context(): RigCtx {
	const manifest: RigCtx['rec']['manifest'] = {
		format: CURRENT_FORMAT,
		app: 'synthetic test',
		name: 'Synthetic character',
		rig: rig(),
		materials: [],
		items: [],
		slots: [],
		presets: []
	};
	return {
		rec: { id: 'rig-test', savedAt: '', origin: 'studio', manifest },
		project: { manifest, images: new Map() }
	};
}
const spec = {
	id: 'robe',
	name: 'Robe',
	slot: 'torso_inner',
	prompt: 'a long robe',
	key: 'green' as const,
	method: 'skel' as const,
	anims: ['walking'],
	dirs: ['south' as const]
};

test('new worn drafts plan and price frozen-grid dressing instead of unsafe skeleton targets before any request', () => {
	const ctx = context(),
		enqueue = vi.spyOn(queue, 'enqueue').mockRejectedValue(new Error('Unexpected paid request'));
	for (const draft of [newDraft(ctx, spec), newDraft(ctx, { ...spec, method: undefined })]) {
		expect(draft.calls.map((c) => c.kind)).toEqual(['dress', 'grid']);
		expect(draftMinimumTier(draft, ctx.rec.manifest.rig)).toBe(2);
		expect(draft.calls[1]).toMatchObject({
			frozen: true,
			cells: ['walking/south/0', 'walking/south/1', 'walking/south/2']
		});
		expect(planGens(draft.calls as Parameters<typeof planGens>[0], ctx.rec.manifest.rig.cell)).toBe(
			20
		);
	}
	// Where the grid cannot dress them, the valid measured joints are posed (priced as usual) with the findings disclosed.
	const rig = ctx.rec.manifest.rig;
	const held = newDraft(ctx, { ...spec, slot: 'main_hand' });
	expect(held.calls.map((c) => c.kind)).toEqual(['dress', 'pose']);
	expect(poseFitIssues(rig, held.calls)).toEqual([
		expect.stringContaining('walking/south frame 2: suspicious estimated joints')
	]);
	ctx.rec.manifest.rig.cell = { w: 160, h: 160 };
	expect(newDraft(ctx, spec).calls.map((c) => c.kind)).toEqual(['dress', 'pose']);
	expect(enqueue).not.toHaveBeenCalled();
});

test('an obsolete unsafe pose plan stops before any unreviewed route or paid request', async () => {
	const ctx = context(),
		enqueue = vi.spyOn(queue, 'enqueue').mockRejectedValue(new Error('Unexpected paid request'));
	const draft: Draft = {
		rigId: ctx.rec.id,
		spec,
		calls: [
			{ kind: 'dress', cells: ['rest/south/0'], seed: 1, rerolls: 0, old: [] },
			{
				kind: 'pose',
				cells: ['walking/south/0', 'walking/south/1', 'walking/south/2'],
				seed: 2,
				rerolls: 0,
				old: []
			}
		],
		log: []
	};
	await expect(runItem(draft, ctx)).rejects.toThrow('Review a new priced attempt');
	expect(draft.calls[1].kind).toBe('pose');
	expect(enqueue).not.toHaveBeenCalled();
	expect(draft.calls[0].recId).toBeUndefined();
});

test('accepted equipment estimates the actual safe route and prices held targets on their measured joints', () => {
	const ctx = context(),
		enqueue = vi.spyOn(queue, 'enqueue').mockRejectedValue(new Error('Unexpected paid request'));
	const item: Item = {
		id: 'robe',
		name: 'Robe',
		slot: 'torso_inner',
		prompt: 'a long robe',
		status: 'accepted',
		mirror: 'generate',
		materials: [],
		baseHash: ctx.rec.manifest.rig.baseHash,
		key: 'green',
		route: 'skeleton-pose',
		dressed: { south: 'sha256:design' },
		layers: [{ id: 'main', role: 'fg', z: 40, cells: {} }],
		provenance: []
	};
	expect(itemPoseGens(ctx.rec.manifest.rig, item, 'walking', 3, ['south'])).toBe(10);
	ctx.rec.manifest.items.push({ ...item, id: ctx.rec.manifest.rig.baseItem }, item);
	const offer = reviewItemMove(ctx.rec.manifest, {
		id: 'walking',
		frames: 3,
		items: [item.id],
		dirs: ['south'],
		itemsOnly: true,
		seed: 1
	});
	expect(offer.itemReview!.gens).toBe(10);
	expect(moveEstimate(ctx.rec.manifest, offer).items).toBe(10);
	expect(moveMinimumTier(ctx.rec.manifest, offer)).toBe(1);
	expect(moveMinimumTier(ctx.rec.manifest, { ...offer, items: [] })).toBe(0);
	expect(() => moveMinimumTier(ctx.rec.manifest, { ...offer, replace: true })).toThrow(
		'The saved move or its frame count changed'
	);
	const replacement = {
		...offer,
		id: 'walking',
		action: 'walk',
		itemsOnly: undefined,
		itemReview: undefined,
		replace: true
	};
	expect(moveMinimumTier(ctx.rec.manifest, replacement)).toBe(0);
	expect(moveEstimate(ctx.rec.manifest, replacement).items).toBe(3);
	expect(movePlan(ctx.rec, replacement).filter((call) => call.label?.startsWith('Robe '))).toEqual([
		expect.objectContaining({ path: '/animate-with-skeleton-v3', generations: 3 })
	]);
	expect(moveMinimumTier(ctx.rec.manifest, { ...offer, reuseItemFrames: true })).toBe(0);
	ctx.rec.manifest.rig.cell = { w: 128, h: 128 };
	ctx.rec.manifest.rig.animations[0].cells = 15;
	expect(moveMinimumTier(ctx.rec.manifest, { ...offer, frames: 15 })).toBe(2);
	ctx.rec.manifest.rig.cell = { w: 80, h: 80 };
	ctx.rec.manifest.rig.animations[0].cells = 3;
	// Suspicious joints used to refuse a held item here; it is now posed on them like any other held item.
	expect(
		itemPoseGens(ctx.rec.manifest.rig, { ...item, slot: 'main_hand' }, 'walking', 3, ['south'])
	).toBe(
		planGens([{ kind: 'pose', cells: ['walking/south/0', 'walking/south/1', 'walking/south/2'] }])
	);
	item.slot = 'main_hand';
	const held = itemMoveOffer(ctx.rec.manifest, [offer]);
	expect(held.error).toBe('');
	expect(held.specs).toHaveLength(1);
	// The priced fit names the frames it will follow before it is bought.
	expect(held.poseIssues).toEqual([
		expect.stringContaining('walking/south frame 2: suspicious estimated joints')
	]);
	expect(enqueue).not.toHaveBeenCalled();
});

test('equipment preflight does not block independently selected clean moves', () => {
	const ctx = context(),
		clean = rig('south', 'idle').animations[0];
	clean.sources!.south!.keypoints = [rest(), rest(), rest()];
	ctx.rec.manifest.rig.animations.push(clean);
	expect(newDraft(ctx, { ...spec, anims: ['idle'] }).calls.map((c) => c.kind)).toEqual([
		'dress',
		'pose'
	]);
	expect(newDraft(ctx, { ...spec, anims: ['walking', 'idle'] }).calls.map((c) => c.kind)).toEqual([
		'dress',
		'grid',
		'pose'
	]);
});

test('item workflow tiers distinguish edits, unrestricted poses and actual mandatory grid layouts', () => {
	const ctx = context();
	expect(draftMinimumTier(newDraft(ctx, { ...spec, method: 'anchor' }), ctx.rec.manifest.rig)).toBe(
		1
	);
	const cells = ['walking/south/0', 'walking/south/1', 'walking/south/2'];
	expect(itemPlanMinimumTier([{ kind: 'edit', cells }], { w: 64, h: 64 })).toBe(1);
	expect(itemPlanMinimumTier([{ kind: 'dress', cells }], { w: 64, h: 64 })).toBe(1);
	expect(itemPlanMinimumTier([{ kind: 'pose', cells }], { w: 128, h: 128 })).toBe(0);
	expect(itemPlanMinimumTier([{ kind: 'grid', cells }], { w: 64, h: 64 })).toBe(1);
	expect(itemPlanMinimumTier([{ kind: 'grid', cells }], { w: 80, h: 80 })).toBe(2);
	expect(itemPlanMinimumTier([{ kind: 'grid', cells }], { w: 80, h: 80 }, true)).toBe(1);
});
