import { expect, test } from 'vitest';
import { makeImg } from '../../src/lib/image/png.ts';
import type { Hex } from '../../src/lib/dress/palette.ts';
import type { Project } from '../../src/lib/store/manifest.ts';
import { shownShades } from '../../src/studio/shownShades.ts';

const grays = (count: number) =>
	Array.from(
		{ length: count },
		(_, i): Hex => `#${(i + 1).toString(16).padStart(2, '0').repeat(3)}`
	);
/** A character whose standing design uses each gray as often as `uses` says, and whose walk uses only the first gray. */
const project = (uses: number[]) => {
	const image = (counts: number[]) => {
		const shades = counts.flatMap((count, i) => Array<number>(count).fill(i + 1));
		const im = makeImg(shades.length, 1);
		shades.forEach((v, i) => im.data.set([v, v, v, 255], i * 4));
		return im;
	};
	return {
		manifest: {
			items: [
				{
					id: 'base',
					layers: [{ cells: { default: { south: ['rest'] }, walk: { south: ['step'] } } }]
				}
			]
		},
		images: new Map([
			['rest', image(uses)],
			['step', image([99])]
		])
	} as unknown as Project;
};

test('a long ramp shows the shades its standing design uses most, in ramp order', () => {
	const often = [3, 7, 11, 20, 21, 40, 41, 60, 61, 80, 81, 90];
	const p = project(
		Array.from({ length: 100 }, (_, i) => (often.includes(i) ? 5 : i === 0 ? 0 : 1))
	);
	expect(shownShades(p, { owner: 'base', ramp: grays(100) })).toEqual(often);
});

test('a short ramp, and one the standing design does not use, show every shade', () => {
	const every = (count: number) => Array.from({ length: count }, (_, i) => i);
	expect(shownShades(project([1]), { owner: 'base', ramp: grays(12) })).toEqual(every(12));
	expect(shownShades(project([]), { owner: 'base', ramp: grays(13) })).toEqual(every(13));
});
