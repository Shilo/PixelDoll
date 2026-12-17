import { expect, test } from 'vitest';
import { splitFgBg } from '../../src/lib/compose/split.ts';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import { splitFront } from '../../src/lib/items/items.ts';
import { createSlot, slotOf } from '../../src/lib/items/slots.ts';
import type { Rig } from '../../src/lib/rig/rig.ts';

// 10 × 10 cell. The bare body covers columns 3..6 on every row.
const body = (): Img => {
	const im = makeImg(10, 10);
	for (let y = 0; y < 10; y++)
		for (let x = 3; x <= 6; x++) im.data.set([90, 60, 40, 255], (y * 10 + x) * 4);
	return im;
};
const item = (pixels: [number, number][]): Img => {
	const im = makeImg(10, 10);
	for (const [x, y] of pixels) im.data.set([150, 100, 50, 255], (y * 10 + x) * 4);
	return im;
};
const at = (im: Img, x: number, y: number) => im.data[(y * 10 + x) * 4 + 3] > 0;
// A bat drawn across the legs: row 4 from x 0 to x 9, crossing the body. A blade drawn behind the body: its two ends show
// beside the body on row 7 (x 0..2 and x 7..9) and its middle is hidden by the body.
const bat = Array.from({ length: 10 }, (_, x) => [x, 4] as [number, number]);
const behind = [0, 1, 2, 7, 8, 9].map((x) => [x, 7] as [number, number]);

test('a held item crossing the body in front stays whole in front, so trousers wider than the body cannot cut it', () => {
	const { fg, bg } = splitFgBg(item(bat), body(), 'held');
	for (let x = 0; x < 10; x++) {
		expect(at(fg, x, 4)).toBe(true);
		expect(at(bg, x, 4)).toBe(false);
	}
});

test('held pieces with no pixel on the body stay behind, so worn gear still covers an item passing behind', () => {
	const { fg, bg } = splitFgBg(item([...bat, ...behind]), body(), 'held');
	for (const [x, y] of behind) {
		expect(at(bg, x, y)).toBe(true);
		expect(at(fg, x, y)).toBe(false);
	}
	// Without the held rule the bat's ends lie behind the body, where trousers drew over them.
	const plain = splitFgBg(item(bat), body());
	expect(at(plain.bg, 2, 4) && at(plain.bg, 7, 4)).toBe(true);
});

test('the held split still recomposes exactly: bg → base → fg reproduces base + layer', () => {
	const b = body(),
		l = item([...bat, ...behind]),
		{ fg, bg } = splitFgBg(l, b, 'held');
	for (let p = 0; p < 100; p++) {
		const want = l.data[p * 4 + 3]
			? l.data.subarray(p * 4, p * 4 + 4)
			: b.data.subarray(p * 4, p * 4 + 4);
		const got = fg.data[p * 4 + 3]
			? fg.data.subarray(p * 4, p * 4 + 4)
			: b.data[p * 4 + 3]
				? b.data.subarray(p * 4, p * 4 + 4)
				: bg.data.subarray(p * 4, p * 4 + 4);
		expect([...got]).toEqual([...want]);
	}
});

test.each([slotOf('main_hand'), slotOf('off_hand'), createSlot('two_handed', 'main_hand')])(
	'every split of $id art (generation, review and appearance edits) uses the held rule',
	(slot) => {
		expect(splitFront(slot, { cell: { w: 10, h: 10 } } as Rig, 'default/east/0')).toBe('held');
	}
);
