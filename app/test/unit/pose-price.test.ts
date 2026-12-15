import { expect, test } from 'vitest';
import { poseCallGens, poseGensFor } from '../../src/lib/rig/clips.ts';

// Live receipts (2026-12-04): 4, 12, 13 and 14 frames billed 3 gens, 15 frames 4.
test('one pose price everywhere', () => {
	expect([1, 3, 4, 8, 12, 13, 14, 15].map(poseCallGens)).toEqual([2, 2, 3, 3, 3, 3, 3, 4]);
	expect(poseGensFor(12)).toBe(3);
	expect(poseGensFor(16)).toBe(6);
});
