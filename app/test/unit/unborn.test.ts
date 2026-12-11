import { expect, test } from 'vitest';
import { layout } from '../../src/studio/experience/geometry.ts';
import { bodyScale, unbornPlacement } from '../../src/studio/creation/unborn.ts';

const onCharacters = (w: number, h: number) =>
	layout(w, h, 'creation', 0, true, 'right', true, 0, { characters: true });

test('every body size stands on the feet line at the same painted height, as Characters stands made characters', () => {
	const g = onCharacters(1440, 900),
		hero = 150;
	for (const body of [48, 64, 96, 128]) {
		const fit = unbornPlacement(g, bodyScale(hero, body), { width: body, height: body });
		expect(fit.top + fit.height).toBeCloseTo(g.feet.y);
		expect(fit.left + fit.width / 2).toBeCloseTo(g.feet.x);
		// The mannequin's painted body is the bottom 45 of its 48 rows.
		expect(fit.height * (45 / 48)).toBeCloseTo(hero);
	}
});

test('a reference image keeps its own size at the body’s scale', () => {
	const g = onCharacters(1440, 900);
	const fit = unbornPlacement(g, bodyScale(150, 64), { width: 32, height: 64 });
	expect(fit.width * 2).toBeCloseTo(fit.height);
	expect(fit.top + fit.height).toBeCloseTo(g.feet.y);
});

test('on a sheet layout the facing ring stays above the sheet’s top edge', () => {
	for (const [w, h] of [
		[390, 844],
		[320, 568]
	]) {
		const g = onCharacters(w, h);
		expect(g.sheetHeight).toBeGreaterThan(0);
		for (const body of [48, 128]) {
			const fit = unbornPlacement(g, bodyScale(120, body), { width: body, height: body });
			expect(g.feet.y + fit.ry).toBeLessThan(g.sheetTop);
		}
	}
});
