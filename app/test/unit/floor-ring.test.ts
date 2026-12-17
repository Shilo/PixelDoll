import { describe, expect, test } from 'vitest';
import { floorRing } from '../../src/studio/experience/floorRing.ts';

describe('shared floor ring', () => {
	test('keeps the minimum radius and stroke fixed in screen pixels', () => {
		const ring = floorRing(4, 50, 1, 2, 100, 200, 2);
		expect(ring).toEqual({ rx: 6, ry: 3, rise: 1.5, stroke: 0.75 });
	});
});
