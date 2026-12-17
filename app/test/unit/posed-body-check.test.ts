import { expect, test } from 'vitest';
import { extractCell } from '../../src/lib/items/items.ts';
import { makeImg } from '../../src/lib/image/png.ts';

// A body at x 4-19 from row 2 down to `end`; the item covers rows `item`. `lost` says which body px the posed stand-in is missing.
const posed = (
	lost: (x: number, y: number) => boolean,
	end = 22,
	item: [number, number] = [16, 22]
) => {
	const base = makeImg(24, 24),
		out = makeImg(24, 24);
	for (let y = 2; y < end; y++)
		for (let x = 4; x < 20; x++) {
			base.data.set([200, 150, 120, 255], (y * 24 + x) * 4);
			if (y >= item[0] && y < item[1]) out.data.set([60, 40, 20, 255], (y * 24 + x) * 4);
			else if (!lost(x, y)) out.data.set([40, 220, 40, 255], (y * 24 + x) * 4);
		}
	return extractCell({
		key: 'walk/east/1',
		call: 0,
		base,
		out,
		route: 'green',
		band: { x: 0, y: 14, w: 24, h: 10 },
		posed: true
	});
};
const strip = (y0: number, y1: number) => (x: number, y: number) => y >= y0 && y < y1 && x < 6;

test('a posed stand-in drifting away from the item is not counted as changed body px; next to the item it is', () => {
	// Live: a 2 px strip along the back of the torso failed G2 ("Some body pixels were changed") on pants.
	const far = posed(strip(3, 11)),
		near = posed(strip(9, 16));
	expect(far.keyLost).toBe(0);
	expect(near.keyLost).toBeGreaterThan(0);
	expect(far.keyChecked).toBe(near.keyChecked);
});

test('thick loss away from the item counts, without pulling in a drift strip it touches', () => {
	// 5x5 erased patch at x 10-14, y 4-8: tol 1 leaves its 3x3 center lost, a hole, so those 9 px count
	const patch = (x: number, y: number) => x >= 10 && x < 15 && y >= 4 && y < 9;
	expect(posed(patch).keyLost).toBe(9);
	// a 2 px drift strip (x 4-5) joined to the patch by a diagonal thin bridge stays forgiven
	const joined = posed(
		(x, y) => patch(x, y) || strip(3, 11)(x, y) || (y === 9 && x >= 4 && x < 11)
	);
	expect(joined.keyLost).toBe(9);
});

test('at the frame edge, a drift strip stays forgiven and a real erasure still counts', () => {
	// Feet on the bottom row (padded rigs), a hat at rows 2-5: a 2 row drift strip above the kept bottom row is thin
	const feet = (y0: number) => (x: number, y: number) => y >= y0 && x >= 8 && x < 15;
	expect(posed(feet(21), 24, [2, 6]).keyLost).toBe(0);
	expect(posed((x, y) => feet(20)(x, y) && y < 23, 24, [2, 6]).keyLost).toBe(0);
	// the stand-in lost rows 20-23 there: the loss reaches the edge, rows 21-22 hold holes, so it counts
	expect(posed(feet(20), 24, [2, 6]).keyLost).toBeGreaterThan(0);
});
