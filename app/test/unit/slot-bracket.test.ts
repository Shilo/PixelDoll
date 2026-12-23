import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import { loadFixture } from '../../src/lib/compose/fixture.ts';
import { splitBase } from '../../src/lib/dress/regions.ts';
import { DEFAULT_MOVE } from '../../src/lib/rig/rig.ts';
import { regionBox, slotBracket, slotRegion } from '../../src/studio/creation/slotBracket.ts';
import { layout } from '../../src/studio/experience/geometry.ts';
import { slotLabelPosition } from '../../src/studio/experience/slotMark.ts';
import type { Keypoint } from '../../src/lib/rig/rig.ts';

const cell = { w: 64, h: 64 };
// A standing front view in cell pixels (the character's right on the viewer's left).
const points: Record<string, [number, number]> = {
	NOSE: [32, 20],
	'RIGHT EYE': [30, 18],
	'LEFT EYE': [34, 18],
	'RIGHT EAR': [28, 19],
	'LEFT EAR': [36, 19],
	NECK: [32, 27],
	'RIGHT SHOULDER': [26, 29],
	'LEFT SHOULDER': [38, 29],
	'RIGHT ELBOW': [24, 36],
	'LEFT ELBOW': [40, 36],
	'RIGHT ARM': [23, 42],
	'LEFT ARM': [41, 42],
	'RIGHT HIP': [29, 42],
	'LEFT HIP': [35, 42],
	'RIGHT KNEE': [29, 51],
	'LEFT KNEE': [35, 51],
	'RIGHT LEG': [29, 59],
	'LEFT LEG': [35, 59]
};
const standing: Keypoint[] = Object.entries(points).map(([label, [x, y]]) => ({
	label,
	x: x / cell.w,
	y: y / cell.h
}));

test('every standing view of the demo character marks an empty slot', async () => {
	// The demo has no joints: its landmarks are stored by the hash of each standing picture, split for recoloring.
	const project = await loadFixture((path) =>
		readFile(new URL(`../../public/fixtures/s2/${path}`, import.meta.url))
	);
	await splitBase(project);
	for (const { id } of project.manifest.rig.directions)
		expect(slotBracket(project.manifest, 'head', DEFAULT_MOVE, id, 0), id).toBeDefined();
});

describe('slot brackets from rig keypoints', () => {
	test('the full-size label stays clear of phone tabs and floating controls after zoom', () => {
		const { stage } = layout(390, 844, 'studio');
		const head = { x: 195, y: 156 };
		const camera = { anchor: { x: 195, y: 200 }, value: 1, offset: { x: 0, y: 0 } };
		const area = {
			stage,
			camera,
			obstacles: [{ l: 324, t: stage.t + 4, r: 374, b: stage.t + 54 }]
		};
		const label = (width = 48) => slotLabelPosition(area, head, 120, { width, height: 26 });
		expect(label()).toEqual({ x: 171, y: 118 });
		camera.value = 0.5;
		expect(label()).toBeUndefined();
		// The projected head still clears the tabs, but the text would sit inside their row.
		camera.value = 2;
		expect(label()).toBeUndefined();
		camera.offset.y = 44;
		expect(label()).toEqual({ x: 171, y: 118 });
		camera.offset.x = 110;
		expect(label()).toBeUndefined();
		camera.offset.x = 0;
		expect(label(400)).toBeUndefined();
	});

	test('the head box sits over the face and above the neck', () => {
		const box = regionBox('head', standing, cell)!;
		expect(box.y1).toBeLessThanOrEqual(points.NECK[1]);
		expect(box.y0).toBeLessThan(points['RIGHT EYE'][1]);
		expect(box.x0).toBeLessThan(points['RIGHT EAR'][0]);
		expect(box.x1).toBeGreaterThan(points['LEFT EAR'][0]);
	});
	test('feet sit around the ankles, clipped to the cell', () => {
		const box = regionBox('feet', standing, cell)!;
		expect(box.y0).toBeLessThan(59);
		expect(box.y1).toBeLessThanOrEqual(64);
		expect(box.x0).toBeLessThan(29);
		expect(box.x1).toBeGreaterThan(35);
	});
	test('a held item marks its own hand only', () => {
		const right = regionBox('hand_r', standing, cell)!;
		expect(right.x0).toBeLessThan(23);
		expect(right.x1).toBeLessThan(points['LEFT ARM'][0]);
		const left = regionBox('hand_l', standing, cell)!;
		expect(left.x0).toBeGreaterThan(points['RIGHT ARM'][0]);
	});
	test('the body boxes run from the neck down to the hips', () => {
		const box = regionBox('torso_inner', standing, cell)!;
		expect(box.y0).toBe(27);
		expect(box.labelCenter).toBe(points.NOSE[0]);
		expect(box.labelTop).toBe(regionBox('head', standing, cell)!.y0);
		expect(box.y1).toBeGreaterThan(42);
		expect(box.y1).toBeLessThan(51);
	});
	test('missing joints draw no box rather than a guessed one', () => {
		expect(regionBox('head', undefined, cell)).toBeUndefined();
		expect(regionBox('head', [], cell)).toBeUndefined();
		const noAnkles = standing.filter(({ label }) => !label.endsWith(' LEG'));
		expect(regionBox('feet', noAnkles, cell)).toBeUndefined();
		const noNeck = standing.filter(({ label }) => label !== 'NECK');
		expect(regionBox('torso_inner', noNeck, cell)).toBeUndefined();
	});
	test('slots map to regions: held items to their hand, custom categories to their joint, Base to none', () => {
		const slots = [
			{ id: 'trinket', z: 5, class: 'worn' as const, anchor: 'hip', profile: 'accessory' as const },
			{ id: 'aura', z: 6, class: 'worn' as const, profile: 'accessory' as const }
		];
		expect(slotRegion({ slots: [] }, 'head')).toBe('head');
		expect(slotRegion({ slots: [] }, 'main_hand')).toBe('hand_r');
		expect(slotRegion({ slots: [] }, 'off_hand')).toBe('hand_l');
		expect(slotRegion({ slots }, 'trinket')).toBe('waist');
		expect(slotRegion({ slots }, 'aura')).toBeUndefined();
		expect(slotRegion({ slots: [] }, 'body')).toBeUndefined();
	});
});
