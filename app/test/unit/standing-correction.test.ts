import { expect, test } from 'vitest';
import { LABELS } from '../../src/lib/rig/poses.ts';
import type { Keypoint, Rig, Sha256 } from '../../src/lib/rig/rig.ts';
import {
	beginStandingCorrection,
	editStandingJoint,
	standingCorrectionKeypoints,
	standingCorrectionSkeleton
} from '../../src/lib/rig/standing-correction.ts';

const image: Sha256 = `sha256:${'1'.repeat(64)}`;
const otherImage: Sha256 = `sha256:${'2'.repeat(64)}`;

function fixture(): Rig {
	const keypoints: Keypoint[] = LABELS.map((label, i) => ({
		label,
		x: 0.125 + i / 100,
		y: 0.314159,
		depth: 100 + i,
		z_index: -i
	})).reverse();
	return {
		cell: { w: 64, h: 64 },
		pivot: { x: 32, y: 60 },
		directions: [{ id: 'east' }, { id: 'west', mirrorOf: 'east' }, { id: 'south' }],
		baseItem: 'base',
		baseHash: image,
		rest: {
			east: { image, keypoints },
			west: { image: otherImage, keypoints: structuredClone(keypoints) },
			south: { image: otherImage, keypoints: structuredClone(keypoints), registrationOnly: true }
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
}

test('only the exact standing artwork of a drawn direction with a complete pose can be edited', () => {
	const rig = fixture();
	expect(beginStandingCorrection(rig, 'east', image)).toBeDefined();
	expect(beginStandingCorrection(rig, 'east', otherImage)).toBeUndefined();
	expect(beginStandingCorrection(rig, 'west', otherImage)).toBeUndefined();
	expect(beginStandingCorrection(rig, 'south', otherImage)).toBeUndefined();
	expect(beginStandingCorrection(rig, 'north', image)).toBeUndefined();
	rig.rest!.east!.keypoints.pop();
	expect(beginStandingCorrection(rig, 'east', image)).toBeUndefined();
});

test('a serialized draft changes only specified axes and leaves provider and clip data intact', () => {
	const rig = fixture();
	const original = structuredClone(rig);
	const draft = beginStandingCorrection(rig, 'east', image)!;
	const updated = editStandingJoint(rig, draft, 'NOSE', { x: 1 })!;
	const corrected = standingCorrectionKeypoints(rig, JSON.parse(JSON.stringify(updated)))!;
	expect(corrected).toEqual(
		original.rest!.east!.keypoints.map((point) =>
			point.label === 'NOSE' ? { ...point, x: 1 } : point
		)
	);
	corrected[0].y = 0;
	expect(rig).toEqual(original);
	expect(draft.edits).toEqual([]);
	expect(editStandingJoint(rig, updated, 'NOSE', { x: 0.125 })?.edits).toEqual([]);
});

test.each([NaN, Infinity, -Infinity, -0.00004, 1.00004])(
	'rejects an out-of-range or nonfinite coordinate %s during editing and acceptance',
	(x) => {
		const rig = fixture();
		const draft = beginStandingCorrection(rig, 'east', image)!;
		expect(editStandingJoint(rig, draft, 'NOSE', { x })).toBeUndefined();
		expect(
			standingCorrectionKeypoints(rig, { ...draft, edits: [{ label: 'NOSE', x, y: 0 }] })
		).toBeUndefined();
	}
);

test('rejects edits with unknown or duplicate labels', () => {
	const rig = fixture();
	const draft = beginStandingCorrection(rig, 'east', image)!;
	const edit = { label: 'NOSE', x: 0, y: 1 };
	expect(editStandingJoint(rig, draft, 'unknown', { x: 0 })).toBeUndefined();
	expect(standingCorrectionKeypoints(rig, { ...draft, edits: [edit, edit] })).toBeUndefined();
	expect(
		standingCorrectionKeypoints(rig, { ...draft, edits: [{ ...edit, label: 'unknown' }] })
	).toBeUndefined();
});

test('replacement artwork or a changed provider measurement invalidates a draft', () => {
	const rig = fixture();
	const draft = editStandingJoint(rig, beginStandingCorrection(rig, 'east', image)!, 'NOSE', {
		y: 0
	})!;
	const replaced = structuredClone(rig);
	replaced.rest!.east!.image = otherImage;
	expect(standingCorrectionKeypoints(replaced, draft)).toBeUndefined();
	const remeasured = structuredClone(rig);
	remeasured.rest!.east!.keypoints[0].x = 0.32;
	expect(standingCorrectionKeypoints(remeasured, draft)).toBeUndefined();
	expect(editStandingJoint(remeasured, draft, 'NOSE', { x: 0 })).toBeUndefined();
	const updatedDepth = structuredClone(rig);
	updatedDepth.rest!.east!.keypoints[0].depth = 255;
	expect(standingCorrectionKeypoints(updatedDepth, draft)).toBeUndefined();
	expect(standingCorrectionKeypoints(structuredClone(rig), draft)).toBeDefined();
});

test('derived mirrors reflect continuous pixel coordinates and retain joint labels', () => {
	const rig = fixture();
	const draft = editStandingJoint(rig, beginStandingCorrection(rig, 'east', image)!, 'RIGHT ARM', {
		x: 0,
		y: 0.25
	})!;
	expect(standingCorrectionSkeleton(rig, draft, 'east')?.['RIGHT ARM']).toEqual({
		x: 0,
		y: 16,
		z: 0
	});
	expect(standingCorrectionSkeleton(rig, draft, 'west')?.['RIGHT ARM']).toEqual({
		x: 64,
		y: 16,
		z: 0
	});
	expect(standingCorrectionSkeleton(rig, draft, 'south')).toBeUndefined();
});
