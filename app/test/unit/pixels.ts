import { expect } from 'vitest';
import type { Img } from '../../src/lib/image/png.ts';

/** Same check as toEqual on an Img, as one byte compare: toEqual walks typed arrays element by element (seconds per sheet). */
export function expectPixels(
	actual: Img | null | undefined,
	expected: Img | null | undefined,
	label = 'pixels'
) {
	if (!expected || !actual) return expect(actual, label).toEqual(expected); // empty cells are null
	expect([actual.w, actual.h], `${label} size`).toEqual([expected.w, expected.h]);
	expectBytes(actual.data, expected.data, label);
}

export function expectBytes(
	actual: Uint8ClampedArray | Uint8Array,
	expected: Uint8ClampedArray | Uint8Array,
	label = 'bytes'
) {
	expect(actual.constructor, `${label} array type`).toBe(expected.constructor);
	const a = Buffer.from(actual.buffer, actual.byteOffset, actual.byteLength),
		b = Buffer.from(expected.buffer, expected.byteOffset, expected.byteLength);
	if (a.equals(b)) return;
	const at = a.findIndex((v, i) => v !== b[i]);
	expect.fail(
		`${label} differ at byte ${at < 0 ? Math.min(a.length, b.length) : at} (lengths ${a.length} and ${b.length})`
	);
}

/** Build the expected mirror independently of the production flip. */
export function expectMirrored(actual: Img, image: Img, label: string) {
	const pixels = new Uint8ClampedArray(image.data.length);
	for (let y = 0; y < image.h; y++)
		for (let x = 0; x < image.w; x++) {
			const source = (y * image.w + x) * 4;
			pixels.set(image.data.subarray(source, source + 4), (y * image.w + image.w - 1 - x) * 4);
		}
	expectPixels(actual, { w: image.w, h: image.h, data: pixels }, label);
}
