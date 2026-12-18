import { expect, test } from 'vitest';
import { layout } from '../../src/studio/experience/geometry.ts';
import { bodyScale, guideFrame, unbornPlacement } from '../../src/studio/creation/unborn.ts';

const onCharacters = (w: number, h: number) =>
	layout(w, h, 'creation', 0, true, 'right', true, 0, { characters: true });

test('every body size stands on the feet line at the same painted height, as Characters stands made characters', () => {
	const g = onCharacters(1440, 900),
		hero = 150;
	for (const body of [48, 64, 96, 128]) {
		const fit = unbornPlacement(g, bodyScale(hero, body), { width: body, height: body });
		expect(fit.top + fit.height).toBeCloseTo(g.feet.y);
		expect(fit.left + fit.width / 2).toBeCloseTo(g.feet.x);
		// The guide reserves 1/16 of the canvas for headroom.
		expect(fit.height * (45 / 48)).toBeCloseTo(hero);
	}
});

test('a reference image keeps its own size at the body’s scale', () => {
	const g = onCharacters(1440, 900);
	const fit = unbornPlacement(g, bodyScale(150, 64), { width: 32, height: 64 });
	expect(fit.width * 2).toBeCloseTo(fit.height);
	expect(fit.top + fit.height).toBeCloseTo(g.feet.y);
});

test('reducing body size keeps an attached reference below the toolbar and inside the stage', () => {
	const phone = onCharacters(390, 780);
	const scale = bodyScale(100, 32);
	for (const art of [
		{ width: 40, height: 80 },
		{ width: 256, height: 48 }
	]) {
		const fit = unbornPlacement(phone, scale, art);
		expect(fit.top).toBeGreaterThanOrEqual(phone.stage.t + 4);
		expect(fit.left).toBeGreaterThanOrEqual(phone.stage.l + phone.edge);
		expect(fit.left + fit.width).toBeLessThanOrEqual(phone.stage.r - phone.edge);
		expect(fit.top + fit.height).toBeCloseTo(phone.feet.y);
		expect(fit.width / fit.height).toBeCloseTo(art.width / art.height);
	}
});

test('the measured frame can approach the toolbar but never cross it or the controls below', () => {
	const phone = onCharacters(390, 780);
	const fit = unbornPlacement(phone, bodyScale(100, 64), { width: 64, height: 64 });
	const box = guideFrame(phone, fit, 64, 124)!;
	expect(fit.top + box.top).toBeCloseTo(phone.headerBottom + 5);
	expect(box.size).toBeCloseTo(124 * fit.scale);
	expect(fit.top + box.top + box.size).toBeLessThan(phone.sheetTop);
	expect(guideFrame(phone, fit, 64, 128)).toBeUndefined();

	// At this scale the small body's auto frame fits the stage but reaches into the nameplate.
	const desktop = onCharacters(1440, 900);
	const small = unbornPlacement(desktop, bodyScale(400, 32), { width: 32, height: 32 });
	expect(guideFrame(desktop, small, 32, 48)).toBeUndefined();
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
