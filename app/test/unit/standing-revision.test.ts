import { expect, test } from 'vitest';
import { LABELS } from '../../src/lib/rig/poses.ts';
import type { Rig, Sha256 } from '../../src/lib/rig/rig.ts';
import { editStandingJoint } from '../../src/lib/rig/standing-correction.ts';
import { readStandingInput } from '../../src/lib/rig/standing-input.ts';
import {
	applyStandingRevision,
	effectiveStandingCalibration,
	prepareStandingRevision,
	standingGuideUpdates,
	type StandingRevisionDraft,
	type StandingRevisionInput
} from '../../src/lib/rig/standing-revision.ts';
import { equipmentFixture } from './equipment-fixture.ts';

const image: Sha256 = `sha256:${'1'.repeat(64)}`;
const replacement: Sha256 = `sha256:${'2'.repeat(64)}`;

function fixture() {
	const keypoints = LABELS.map((label) => ({ label, x: 0.25, y: 0.5, depth: 128 }));
	const rig: Rig = {
		cell: { w: 64, h: 64 },
		pivot: { x: 32, y: 60 },
		baseHash: image,
		baseItem: 'base',
		directions: [{ id: 'east' }, { id: 'south' }, { id: 'west', mirrorOf: 'east' }],
		rest: {
			east: { image, keypoints },
			south: { image, keypoints: structuredClone(keypoints) }
		},
		animations: [
			{
				id: 'walk',
				cells: 1,
				frames: [{ cell: 0, ms: 100 }],
				loop: true,
				sources: {
					east: {
						route: 'skeleton-v3',
						reference: image,
						referenceKeypoints: structuredClone(keypoints),
						keypoints: [structuredClone(keypoints)],
						measured: [structuredClone(keypoints)],
						provenance: []
					}
				}
			}
		]
	};
	const input = {
		rig,
		target: { projectId: 'hero', direction: 'east' },
		image
	} satisfies StandingRevisionInput;
	return { rig, input };
}

function change(input: StandingRevisionInput, x: number, label = 'NOSE'): StandingRevisionDraft {
	const draft = prepareStandingRevision(input)!;
	return { ...draft, correction: editStandingJoint(input.rig, draft.correction, label, { x })! };
}

function accept(input: StandingRevisionInput, draft: StandingRevisionDraft, id: string) {
	const result = applyStandingRevision(input, draft, id);
	expect(result.status).toBe('applied');
	if (result.status !== 'applied') throw new Error('Expected an accepted standing revision.');
	return result.revision;
}

test('future inputs pin the effective correction and distinguish stale heads from missing measurements', async () => {
	const { rig, input } = fixture();
	const { manifest } = await equipmentFixture();
	manifest.rig = rig;
	const record = { id: input.target.projectId, manifest };
	const revision = accept(input, change(input, 0.75, 'NOSE'), 'a');
	const corrected = { ...record, standingRevisions: { east: revision } };
	expect(readStandingInput(record, 'east')).toMatchObject({
		status: 'ready',
		stamp: { image, revisionId: null }
	});
	const effective = readStandingInput(corrected, 'east');
	expect(effective).toMatchObject({
		status: 'ready',
		stamp: { image, measurement: revision.measurement, revisionId: 'a' }
	});
	if (effective.status !== 'ready') throw new Error('Expected valid standing input.');
	expect(effective.points.find(({ label }) => label === 'NOSE')?.x).toBe(0.75);
	expect(rig.rest!.east!.keypoints[0].x).toBe(0.25);
	expect(readStandingInput(corrected, 'west')).toEqual({ status: 'missing' });
	const malformed = { ...corrected, standingRevisions: JSON.parse('{"east":null}') };
	expect(readStandingInput(malformed, 'east')).toEqual({ status: 'stale' });
	rig.rest!.east!.image = replacement;
	expect(readStandingInput(corrected, 'east')).toEqual({ status: 'stale' });
});

test('repeated saves retain one prior step and returning to provider coordinates keeps a new head', () => {
	const { rig, input } = fixture();
	const original = structuredClone(rig);
	const a = accept(input, change(input, 0.75), 'a');
	const withA = { ...input, current: a };
	const b = accept(withA, change(withA, 0.125), 'b');
	expect(b).toMatchObject({
		version: 1,
		id: 'b',
		parentId: 'a',
		target: input.target,
		image,
		measurement: a.measurement,
		before: [{ label: 'NOSE', x: 0.75, y: 0.5 }],
		after: [{ label: 'NOSE', x: 0.125, y: 0.5 }]
	});
	const withB = { ...input, current: JSON.parse(JSON.stringify(b)) as typeof b };
	const effective = effectiveStandingCalibration(withB)!;
	expect(effective).toMatchObject({ revisionId: 'b', image, measurement: b.measurement });
	expect(effective.points[0]).toEqual({ ...original.rest!.east!.keypoints[0], x: 0.125 });
	effective.points[0].y = 1;

	const c = accept(withB, change(withB, 0.25), 'c');
	expect(c).toMatchObject({ parentId: 'b', before: b.after, after: [] });
	const withC = { ...input, current: c };
	expect(effectiveStandingCalibration(withC)).toMatchObject({
		revisionId: 'c',
		points: original.rest!.east!.keypoints
	});
	expect(applyStandingRevision(withC, change(input, 0.5), 'stale')).toEqual({
		status: 'conflict'
	});
	expect(applyStandingRevision(withC, change(withC, 0.25), 'd')).toEqual({
		status: 'unchanged'
	});
	expect(rig).toEqual(original);
});

test('checks the addressed head, even when projects or facings share the same image and measurement', () => {
	const { input } = fixture();
	const awaitingSave = change(input, 0.75);
	const south = { ...input, target: { ...input.target, direction: 'south' as const } };
	const otherProject = { ...input, target: { ...input.target, projectId: 'other' } };
	expect(applyStandingRevision(south, awaitingSave, 'south')).toEqual({ status: 'conflict' });
	expect(applyStandingRevision(otherProject, awaitingSave, 'other')).toEqual({
		status: 'conflict'
	});

	const southRevision = accept(south, change(south, 0.75), 'south');
	expect(effectiveStandingCalibration({ ...input, current: southRevision })).toBeUndefined();
	const eastRevision = accept(input, awaitingSave, 'east');
	const newerEast = { ...input, current: eastRevision };
	expect(applyStandingRevision(newerEast, change(input, 1, 'NECK'), 'later')).toEqual({
		status: 'conflict'
	});
	expect(effectiveStandingCalibration({ ...south, current: southRevision })?.revisionId).toBe(
		'south'
	);
});

test('revalidates the resolved image and original measurement when saving and reading a head', () => {
	const { input, rig } = fixture();
	const a = accept(input, change(input, 0.75), 'a');
	const withA = { ...input, current: a };
	const draft = change(withA, 0.875);
	const remeasured = structuredClone(rig);
	remeasured.rest!.east!.keypoints[0].depth = 255;
	const repainted = structuredClone(rig);
	repainted.rest!.east!.image = replacement;

	for (const stale of [
		{ ...withA, image: replacement },
		{ ...withA, rig: repainted, image: replacement },
		{ ...withA, rig: remeasured }
	]) {
		expect(effectiveStandingCalibration(stale)).toBeUndefined();
		expect(prepareStandingRevision(stale)).toBeUndefined();
		expect(applyStandingRevision(stale, draft, 'b')).toEqual({ status: 'stale-binding' });
	}

	const firstDraft = change(input, 0.75);
	expect(applyStandingRevision({ ...input, rig: remeasured }, firstDraft, 'a')).toEqual({
		status: 'stale-binding'
	});
	expect(
		applyStandingRevision({ ...input, rig: repainted, image: replacement }, firstDraft, 'a')
	).toEqual({ status: 'stale-binding' });
});

test('stages only the guides for bound static artwork and preserves unedited axes and depth', async () => {
	const { rig, input } = fixture();
	const { manifest } = await equipmentFixture();
	const [body] = manifest.items;
	rig.baseItem = body.id;
	manifest.rig = rig;
	rig.animations.push({ id: 'stand', cells: 1, frames: [{ cell: 0, ms: 100 }], loop: true });
	body.layers[0].cells = { walk: { east: [image] }, stand: { east: [image] } };
	const revision = accept(input, change(input, 0.75, 'RIGHT ARM'), 'a');
	const previous = {
		'stand/east/0': { 'RIGHT ARM': { x: 16, y: 28, z: 119 }, NOSE: { x: 6, y: 8, z: 3 } }
	};
	const untouched = structuredClone(manifest);
	const updates = standingGuideUpdates(manifest, previous, revision);
	expect(
		updates?.map(({ key, skeleton, anchors }) => ({ key, wrist: skeleton['RIGHT ARM'], anchors }))
	).toEqual([
		{
			key: 'stand/east/0',
			wrist: { x: 48, y: 28, z: 119 },
			anchors: [{ anchor: 'hand_r', point: [48, 28] }]
		},
		{
			key: 'stand/west/0',
			wrist: { x: 16, y: 32, z: 0 },
			anchors: [{ anchor: 'hand_r', point: [16, 32] }]
		}
	]);
	expect(updates?.[0].skeleton.NOSE).toEqual(previous['stand/east/0'].NOSE);
	expect(manifest).toEqual(untouched);
});

test('rejects invalid edits before publishing a revision', () => {
	const { input } = fixture();
	const draft = change(input, 0.75);
	const invalid = {
		...draft,
		correction: {
			...draft.correction,
			edits: [...draft.correction.edits, ...draft.correction.edits]
		}
	};
	expect(applyStandingRevision(input, invalid, 'a')).toEqual({ status: 'invalid-edit' });
});
