import { describe, expect, test } from 'vitest';
import { actorScale } from '../../src/studio/experience/bounds.ts';
import { actionBox, actionScale } from '../../src/studio/experience/actionArc.ts';
import {
	EYE,
	heroRoom,
	heroScale,
	layout,
	liveFeetY,
	liveFrame,
	liveNoteRoom,
	liveNotesBeside,
	liveRoom,
	liveTouchRight,
	PLAYBACK_BUTTON,
	placeStillWorld,
	placeWorld,
	ringRise,
	slideStage,
	TOUCH_CLUSTER_WIDTH
} from '../../src/studio/experience/geometry.ts';
import { worldArt } from '../../src/studio/experience/config.ts';
import { projection } from '../../src/studio/experience/ground.ts';
import { travelSpeed } from '../../src/studio/experience/movement.ts';

describe('conservative floor ring rise', () => {
	test('uses visible standing height and rounds down only in device pixels', () => {
		expect(ringRise(64, 1, 20)).toBe(2);
		expect(ringRise(48, 1, 20)).toBe(1);
		expect(ringRise(48, 1, 20, 2)).toBe(1.5);
		expect(ringRise(16, 0.5, 20, 2)).toBe(0);
		expect(ringRise(63, 2, 20)).toBe(3);
		expect(ringRise(64, 2, 20)).toBe(4);
	});

	test('caps the rise at half the ellipse depth without forcing a minimum', () => {
		expect(ringRise(256, 4, 7, 2)).toBe(3.5);
		expect(ringRise(64, 2, 0.5)).toBe(0);
		expect(ringRise(0, 2, 20)).toBe(0);
	});

	for (const [density, scale] of [
		[1, 0.35],
		[1.5, 1],
		[2, 1.75],
		[1.5, 4.2]
	] as const)
		test(`preserves conservative bounds and upscale equivalence at ${density} DPR, ${scale} scale`, () => {
			const rise = ringRise(63, scale, 9, density);
			expect(rise).toBeGreaterThanOrEqual(0);
			expect(rise).toBeLessThanOrEqual((63 * scale) / 32);
			expect(rise).toBeLessThanOrEqual(4.5);
			expect(rise * density).toBeCloseTo(Math.round(rise * density));
			expect(ringRise(126, scale / 2, 9, density)).toBe(rise);
		});
});

describe('immersive stage frame fitting', () => {
	for (const frame of [
		{ w: 96, h: 96, x: 48, y: 80 },
		{ w: 256, h: 256, x: 128, y: 252 },
		{ w: 384, h: 192, x: 300, y: 100 }
	]) {
		test(`complete ${frame.w}×${frame.h} frame stays inside a short phone stage`, () => {
			const room = { above: 57, side: 148, below: 17 },
				scale = actorScale(frame, room);
			expect(scale).toBeGreaterThan(0);
			expect(frame.x * scale).toBeLessThanOrEqual(room.side + 0.001);
			expect((frame.w - frame.x) * scale).toBeLessThanOrEqual(room.side + 0.001);
			expect(frame.y * scale).toBeLessThanOrEqual(room.above + 0.001);
			expect((frame.h - frame.y) * scale).toBeLessThanOrEqual(room.below + 0.001);
		});
	}
	test('uses integer physical pixel scale when sufficient space exists', () => {
		const density = 1.5,
			scale = actorScale(
				{ w: 96, h: 96, x: 48, y: 80 },
				{ above: 400, side: 450, below: 120 },
				density
			);
		expect(Number.isInteger(scale * density)).toBe(true);
	});
});

const SIZES = [
	[1920, 1080],
	[2560, 1080],
	[1440, 900],
	[1280, 720],
	[1024, 768],
	[768, 1024],
	[390, 844],
	[844, 390],
	[320, 568],
	[320, 400],
	[568, 320],
	[3840, 1080],
	[1000, 250],
	[200, 600],
	[240, 240]
] as const;

describe('scene geometry', () => {
	for (const height of [54, 146])
		test(`reserves a measured ${height}px playback bar above the panel`, () => {
			for (const [width, viewportHeight] of [
				[500, 700],
				[1000, 700],
				[844, 390]
			]) {
				const before = layout(width, viewportHeight, 'studio');
				const after = layout(width, viewportHeight, 'studio', height);
				expect(after.playbackHeight).toBe(height);
				if (after.sheet) {
					// A portrait sheet yields to extra rows so the same 2x character stays in view.
					expect(after.sheetHeight).toBe(before.sheetHeight - (height - before.playbackHeight));
					expect(after.playbackTop + height).toBe(after.sheetTop - 10);
					expect(after.feet).toEqual(before.feet);
					expect(heroRoom(after).above).toBeGreaterThanOrEqual(128);
					continue;
				}
				expect(after.playbackTop + after.playbackHeight).toBe(
					before.playbackTop + before.playbackHeight
				);
				expect(after.feet.y).toBe(before.feet.y - (height - before.playbackHeight));
				expect(after.stage).toEqual(before.stage);
				expect(heroRoom(after).above).toBeLessThanOrEqual(heroRoom(before).above);
				// The bar is measured only once a character shows, which must not move the world.
				expect(after.world).toEqual(before.world);
			}
		});

	test('a wrapped playback bar keeps the feet on the floor below the still horizon', () => {
		for (const [w, h] of [
			[320, 568],
			[360, 640],
			[375, 553],
			[375, 667],
			[390, 844],
			// Short landscape, with the panel beside the stage.
			[642, 320],
			[667, 320],
			[768, 320]
		])
			for (const bar of [54, 100, 146]) {
				const g = layout(w, h, 'studio', bar);
				expect(g.feet.y - g.world.eye, `${w}×${h}, ${bar} px bar`).toBeGreaterThanOrEqual(24);
			}
	});

	test('unmeasured controls and hidden Preview controls use the single-row baseline', () => {
		expect(layout(500, 700, 'studio', 0)).toEqual(layout(500, 700, 'studio'));
		expect(layout(500, 700, 'characters', 146)).toEqual(layout(500, 700, 'characters'));
	});

	test('uses a single-pane editor when wrapped controls leave too little room for a split', () => {
		const before = layout(320, 400, 'studio');
		const wrapped = layout(320, 400, 'studio', 146);
		expect(before.sheetHeight).toBe(200);
		expect(wrapped.sheet).toBe(true);
		expect(wrapped.sheetHeight).toBe(0);
		expect(wrapped.panelOnly).toBe(true);
		expect(wrapped.stage.r).toBe(before.stage.r);
		expect(wrapped.playbackTop + wrapped.playbackHeight).toBeLessThanOrEqual(400);
		expect(wrapped.feet.y).toBeGreaterThan(wrapped.stage.t);
	});

	for (const [w, h] of [
		[320, 400],
		[568, 320],
		[390, 844],
		[768, 1024],
		[1440, 900],
		[2560, 1080]
	])
		test(`${w}×${h}: vanishing line on the character, feet below the horizon, no gaps`, () => {
			for (const screen of ['characters', 'studio'] as const)
				for (const theme of ['dark', 'light'] as const) {
					const at = `${screen} ${theme}`;
					const g = layout(w, h, screen),
						art = worldArt(theme);
					expect(g.stage.r - g.stage.l, at).toBeGreaterThan(0);
					expect(g.feet.y, at).toBeGreaterThan(g.stage.t);
					expect(g.feet.y, at).toBeLessThanOrEqual(g.stage.b);
					if (screen === 'studio') expect(g.feet.y, at).toBeLessThan(g.playbackTop);
					const p = placeStillWorld(g, art);
					// One scale for both axes: the image is never stretched.
					const width = p.scale * art.width,
						height = p.scale * art.height;
					expect(width / height, at).toBeCloseTo(art.width / art.height, 9);
					// The feet stand on the floor below the image horizon, and nothing but the window moves or rescales it:
					// Characters, Customize and its closed panel share it.
					expect(p.eye, at).toBeLessThan(g.feet.y);
					expect(p.eye, at).toBeGreaterThan(g.headerBottom);
					for (const other of [
						layout(w, h, 'characters'),
						layout(w, h, 'studio'),
						layout(w, h, 'studio', 0, false, 'left')
					]) {
						const { eye, scale } = placeStillWorld(other, art);
						expect({ eye, scale }, at).toEqual({ eye: p.eye, scale: p.scale });
					}
					expect(p.y + p.scale * art.horizon * art.height, at).toBeCloseTo(p.eye, 6);
					// No gap: it covers the viewport.
					expect(p.x, at).toBeLessThanOrEqual(0);
					expect(p.y, at).toBeLessThanOrEqual(0.001);
					expect(p.x + width, at).toBeGreaterThanOrEqual(w - 0.001);
					expect(p.y + height, at).toBeGreaterThanOrEqual(h - 0.001);
					// The vanishing line (image x 0.5) stays on the character unless that needs over 1.3x; then the
					// image is clamped to the viewport edge on the far side instead.
					if (p.centered) expect(p.x + 0.5 * width, at).toBeCloseTo(g.feet.x, 6);
					else expect(p.x === 0 || Math.abs(p.x + width - w) < 0.001, at).toBe(true);
				}
		});

	for (const [w, h] of [
		[320, 400],
		[844, 390],
		[768, 1024],
		[1440, 900]
	])
		test(`${w}×${h} at DPR 2: the hero scale is whole device pixels and stays inside its room`, () => {
			const g = layout(w, h, 'studio'),
				room = heroRoom(g),
				frame = { w: 64, h: 64, x: 32, y: 62 },
				scale = actorScale(frame, room, 2);
			expect(scale).toBeGreaterThan(0);
			if (scale * 2 >= 1) expect(Number.isInteger(scale * 2)).toBe(true);
			expect(frame.y * scale).toBeLessThanOrEqual(room.above + 0.001);
			expect(g.feet.y - frame.y * scale).toBeGreaterThanOrEqual(g.stage.t);
		});

	test('the world scale and position change continuously while the window is resized', () => {
		// Before: past the 1.3x limit the scale dropped back to the base, so the world jumped near 1250 px at short heights.
		for (const h of [400, 500, 540, 720, 900])
			for (const theme of ['dark', 'light'] as const) {
				const art = worldArt(theme);
				let last: { scale: number; x: number; w: number } | null = null;
				for (let w = 900; w <= 1700; w += 1) {
					const g = layout(w, h, 'studio'),
						prev = layout(w - 1, h, 'studio');
					// Layout breakpoints (sheet, margins, rail width) step on purpose; the world must not jump between them.
					if (prev.sheet !== g.sheet || prev.edge !== g.edge || Math.abs(prev.rail - g.rail) > 1)
						last = null;
					const p = placeStillWorld(g, art);
					if (last) {
						expect(Math.abs(p.scale - last.scale) / last.scale, `${w}×${h} scale`).toBeLessThan(
							0.01
						);
						expect(Math.abs(p.x - last.x), `${w}×${h} x`).toBeLessThan(4);
					}
					last = { scale: p.scale, x: p.x, w };
				}
			}
	});

	test('a window too short for a bottom sheet never gets an unusable panel, and the bar stays between the tabs and the feet', () => {
		for (const [w, h] of [
			[240, 240],
			[320, 240],
			[400, 240],
			[568, 320],
			[600, 300],
			[320, 400],
			[1000, 200],
			[1000, 250],
			[390, 200],
			[568, 200]
		] as const)
			for (const screen of ['studio', 'characters'] as const) {
				const g = layout(w, h, screen),
					at = `${w}×${h} ${screen}`;
				expect(g.sheetTop, at).toBeLessThanOrEqual(h);
				expect(g.stage.r - g.stage.l, at).toBeGreaterThan(0);
				expect(g.feet.y, at).toBeGreaterThan(g.stage.t);
				// A sheet is tall enough to use or hidden (0) until the window grows; never a 1-199 px sliver.
				if (g.sheet) expect(g.sheetHeight === 0 || g.sheetHeight >= 200, at).toBe(true);
				else expect(g.sheetHeight, at).toBe(0);
				if (screen !== 'studio') continue;
				// The playback bar starts below the header and the phone's floating view tabs (the stage top), ends inside
				// the window and above any sheet, and the feet stand above it.
				expect(g.playbackTop, at).toBeGreaterThanOrEqual(g.stage.t);
				expect(g.playbackTop + g.playbackHeight, at).toBeLessThanOrEqual(g.sheetTop);
				expect(g.feet.y, at).toBeLessThan(g.playbackTop);
			}
		// A phone held sideways gets the side rail rather than a 70 px sheet.
		expect(layout(568, 320, 'studio').sheet).toBe(false);
		expect(layout(320, 400, 'studio').sheetHeight).toBe(200);
		// 320×240 has no room for a usable sheet under the stage, so the panel hides.
		expect(layout(320, 240, 'studio').sheetHeight).toBe(0);
	});

	test('the playback bar is always one row; stages under 300 px cycle facing with one button', () => {
		for (const [w, h] of SIZES) {
			const g = layout(w, h, 'studio');
			expect(g.playbackHeight).toBe(54);
			expect(g.cycleFacing, `${w}×${h}`).toBe(g.stage.r - g.stage.l < 300);
		}
		expect(layout(568, 320, 'studio').cycleFacing).toBe(true);
		expect(layout(320, 568, 'studio').cycleFacing).toBe(false);
	});

	test('Characters fills the same share of the free height on ultrawide as on 1920×1080', () => {
		const share = (w: number, h: number) => {
			const g = layout(w, h, 'characters');
			return { scale: heroScale(g, 50, 48), free: g.feet.y - g.stage.t };
		};
		const wide = share(2560, 1080);
		expect(wide.scale).toBe(share(1920, 1080).scale);
		// The height term limits it (a whole-pixel floor of 60% of the room above the feet), never the width.
		expect((50 * wide.scale) / wide.free).toBeGreaterThan(0.54);
	});

	test('the vanishing line stays on the character except beside a short landscape rail', () => {
		const shifted = SIZES.filter(([w, h]) => {
			const g = layout(w, h, 'studio');
			return !placeStillWorld(g, worldArt('dark')).centered;
		});
		// Short landscape rails (844×390, 1000×250): the character stands far left of the window center beside the
		// rail; centering would need >1.3x.
		expect(shifted).toEqual([
			[844, 390],
			[1000, 250]
		]);
	});

	test('panel rules: sheets on phones and portrait tablets, a rail beside short landscape', () => {
		expect(layout(390, 844, 'studio').sheet).toBe(true);
		expect(layout(768, 1024, 'studio').sheet).toBe(true);
		expect(layout(844, 390, 'studio').sheet).toBe(false);
		expect(layout(1024, 768, 'studio').sheet).toBe(false);
		expect(layout(1920, 1080, 'studio').edge).toBe(32);
		expect(layout(1440, 900, 'studio').rail).toBeCloseTo(475.2);
		expect(layout(2560, 1080, 'studio').rail).toBe(480);
		expect(layout(1024, 768, 'studio').rail).toBe(320);
	});

	test('a short phone uses the sheet, so the stage never has a negative width', () => {
		for (const [w, h] of [
			[320, 400],
			[360, 480],
			[600, 500]
		] as const) {
			const g = layout(w, h, 'studio');
			expect(g.sheet).toBe(true);
			expect(g.stage.r - g.stage.l).toBe(w);
			expect(g.sheetTop).toBeGreaterThan(g.stage.t);
		}
	});

	for (const [w, h] of [
		[320, 568],
		[568, 320]
	] as const)
		test(`${w}×${h} keeps a 2x whole-pixel hero with grounded feet`, () => {
			const g = layout(w, h, 'studio'),
				// The demo's painted outfit stands about 62 px above its pivot in a 64 px frame.
				scale = actorScale({ w: 64, h: 64, x: 32, y: 62 }, heroRoom(g));
			expect(scale).toBeGreaterThanOrEqual(2);
			expect(g.feet.y).toBeLessThan(g.playbackTop);
			expect(g.feet.y).toBeLessThan(g.sheetTop);
			// The whole hero stays below the header and the floating view tabs.
			expect(g.feet.y - 62 * scale).toBeGreaterThanOrEqual(g.stage.t);
		});

	test('side-scroller floor horizon sits on the eye line', () => {
		const g = layout(1440, 900, 'studio'),
			eye = placeWorld(g, worldArt('dark'), g.feet, g.feet.y - EYE * 400).eye;
		const p = projection({
			width: 1440,
			height: 900,
			dpr: 1,
			theme: 'dark',
			mode: 'side',
			anchor: g.feet,
			camera: { x: 0, y: 0 },
			eye
		});
		expect(p.horizon).toBeCloseTo(eye, 6);
		const topdown = projection({
			width: 1440,
			height: 900,
			dpr: 1,
			theme: 'dark',
			mode: 'topdown',
			anchor: g.feet,
			camera: { x: 0, y: 0 },
			eye
		});
		const ratio =
			(travelSpeed('side') * p.focal) /
			p.depth /
			((travelSpeed('topdown') * topdown.focal) / topdown.depth);
		expect(ratio).toBeGreaterThan(0.8);
		expect(ratio).toBeLessThan(1.3);
	});
});

test('panel disclosure frees the reserved area, and left docking mirrors the scene bounds', () => {
	const desktop = layout(1440, 900, 'studio');
	const left = layout(1440, 900, 'studio', 0, true, 'left');
	const closed = layout(1440, 900, 'studio', 0, false, 'left');
	expect(left.stage.l).toBeCloseTo(desktop.w - desktop.stage.r);
	expect(left.stage.r).toBe(desktop.w);
	expect(closed.stage).toEqual({ l: 0, r: 1440, t: desktop.stage.t, b: 900 });

	const phone = layout(390, 844, 'studio', 0, false);
	expect(phone.sheetHeight).toBe(0);
	expect(phone.stage.b).toBe(phone.h);
	expect(layout(320, 300, 'studio').panelOnly).toBe(true);
	expect(layout(320, 300, 'studio', 0, false).panelOnly).toBe(false);
});

describe('creation screen', () => {
	test('keeps the Studio panel box, stage and feet on side panels, on either side, closed or open', () => {
		for (const [w, h] of [
			[1920, 1080],
			[1440, 900],
			[1280, 800],
			[1024, 768],
			[844, 390],
			[568, 320]
		])
			for (const side of ['right', 'left'] as const) {
				const studio = layout(w, h, 'studio', 58, true, side);
				const creation = layout(w, h, 'creation', 58, false, side);
				expect(creation.sheet).toBe(false);
				expect(creation.panelOnly).toBe(false);
				expect({ ...creation, screen: 'studio' }).toEqual(studio);
			}
	});

	test('shares the portrait sheet target with Studio, which reserves room for tabs and playback', () => {
		for (const [w, h, studioSheet, creationSheet] of [
			[768, 1024, 635, 635],
			[430, 932, 578, 578],
			[390, 844, 515, 523],
			[390, 780, 451, 484],
			[320, 568, 239, 316],
			[390, 500, 200, 248]
		]) {
			const studio = layout(w, h, 'studio');
			const creation = layout(w, h, 'creation');
			expect(studio.sheetHeight).toBe(studioSheet);
			expect(layout(w, h, 'studio', 0, true, 'left', false).sheetHeight).toBe(studioSheet);
			expect(studio.stage.t).toBe(studio.headerBottom + 40);
			expect(studio.stage.b).toBe(studio.sheetTop);
			expect(studio.feet.y).toBe(studio.playbackTop - 14);
			expect(studio.playbackTop + studio.playbackHeight).toBe(studio.sheetTop - 10);
			const scale = actorScale({ w: 64, h: 64, x: 32, y: 64 }, heroRoom(studio));
			expect(scale).toBeGreaterThanOrEqual(h >= 568 ? 2 : 1);
			expect(studio.feet.y - 64 * scale).toBeGreaterThanOrEqual(studio.stage.t + 16);
			expect(creation.sheetHeight).toBe(creationSheet);
			expect(creation.sheetTop).toBe(h - creationSheet);
			expect(creation.panelOnly).toBe(false);
			expect(creation.stage).toEqual({
				l: 0,
				r: w,
				t: creation.headerBottom,
				b: h - creationSheet
			});
			expect(creation.feet.y).toBe(h - creationSheet - 44);
			expect(creation.playbackHeight).toBe(0);
			expect(creation.sheetHeight).toBeLessThanOrEqual(h - creation.headerBottom);
			expect(creation.toastTop).toBe(creation.headerBottom + 8);
			// The creation screen stands in the Studio's still world, and that world covers the stage down under the sheet's
			// top edge, below the feet.
			expect(creation.world).toEqual(studio.world);
			const art = worldArt('dark'),
				world = placeStillWorld(creation, art);
			expect(world).toEqual(placeStillWorld(studio, art));
			expect(world.eye).toBeLessThan(creation.feet.y);
			const bottom = world.y + world.scale * art.height;
			expect(bottom).toBeGreaterThanOrEqual(creation.sheetTop + 24);
			expect(bottom).toBeGreaterThan(creation.feet.y);
			expect(world.y).toBeLessThanOrEqual(0);
		}
	});

	test('fills everything under the header when less than 300 px remain or the sheet would be too short', () => {
		for (const [w, h] of [
			[320, 256],
			[390, 340],
			[390, 360]
		]) {
			const creation = layout(w, h, 'creation');
			expect(creation.panelOnly).toBe(true);
			expect(creation.sheetHeight).toBe(0);
			expect(creation.stage.t).toBe(creation.headerBottom);
			expect(creation.toastTop).toBe(creation.headerBottom + 8 + 44);
		}
	});

	test('New character keeps Characters’ panel box and feet line on side panels', () => {
		for (const [w, h] of [
			[1920, 1080],
			[1440, 900],
			[1024, 768],
			[844, 390]
		]) {
			const characters = layout(w, h, 'characters');
			const creation = layout(w, h, 'creation', 0, true, 'right', true, 0, { characters: true });
			expect(creation.sheet).toBe(false);
			expect(creation.screen).toBe('creation');
			expect(creation.feet).toEqual(characters.feet);
			expect(creation.feet.y).toBe(h - characters.edge - 100);
			expect([creation.rail, creation.railTop]).toEqual([characters.rail, characters.railTop]);
			expect(creation.stage).toEqual(characters.stage);
		}
	});

	test('Characters and New character mirror onto a left panel, and sheets ignore the side', () => {
		for (const [w, h] of [
			[1920, 1080],
			[1440, 900],
			[1024, 768],
			[844, 390]
		]) {
			const right = layout(w, h, 'characters');
			const left = layout(w, h, 'characters', 0, true, 'left');
			expect(left.sheet).toBe(false);
			expect(Math.abs(left.stage.l - (w - right.stage.r))).toBeLessThanOrEqual(1);
			expect(Math.abs(left.stage.r - (w - right.stage.l))).toBeLessThanOrEqual(1);
			expect(Math.abs(left.feet.x - (w - right.feet.x))).toBeLessThanOrEqual(1);
			expect(left.feet.y).toBe(right.feet.y);
			expect([left.rail, left.railTop]).toEqual([right.rail, right.railTop]);
			expect(heroScale(left, 50, 48)).toBe(heroScale(right, 50, 48));
			// Toasts follow the stage's column, mirrored with it.
			if (!left.short) {
				expect(Math.abs(left.column.l - (w - right.column.r))).toBeLessThanOrEqual(1);
				expect(Math.abs(left.column.r - (w - right.column.l))).toBeLessThanOrEqual(1);
			}
			const creation = layout(w, h, 'creation', 0, true, 'left', true, 0, { characters: true });
			expect(creation.stage).toEqual(left.stage);
			expect(creation.feet).toEqual(left.feet);
		}
		for (const [w, h] of [
			[390, 844],
			[768, 1024],
			[320, 256]
		]) {
			expect(layout(w, h, 'characters', 0, true, 'left')).toEqual(layout(w, h, 'characters'));
			const creation = layout(w, h, 'creation', 0, true, 'left', true, 0, { characters: true });
			expect(creation).toEqual(
				layout(w, h, 'creation', 0, true, 'right', true, 0, { characters: true })
			);
			expect(creation.sheet).toBe(true);
		}
		expect(
			layout(320, 256, 'creation', 0, true, 'left', true, 0, { characters: true }).panelOnly
		).toBe(true);
	});

	test('New character on a sheet layout takes the creation sheet with the hero above it', () => {
		for (const [w, h] of [
			[390, 844],
			[768, 1024],
			[320, 568]
		])
			expect(layout(w, h, 'creation', 0, true, 'right', true, 0, { characters: true })).toEqual(
				layout(w, h, 'creation')
			);
	});

	test('lays New character out in the visible part of a window a phone keyboard covers', () => {
		// 390 x 844 with a keyboard leaving 340 px: too short for a sheet, so the panel fills the room under the header.
		const typing = layout(390, 844, 'creation', 0, true, 'right', true, 0, {
			characters: true,
			visible: 340
		});
		expect(typing).toEqual(layout(390, 340, 'creation'));
		expect(typing.panelOnly).toBe(true);
		expect(typing.h).toBe(340);
		// A visible height as tall as the window changes nothing.
		expect(layout(390, 844, 'creation', 0, true, 'right', true, 0, { visible: 844 })).toEqual(
			layout(390, 844, 'creation')
		);
	});
});

test('an extra playback button (Stow) makes the bar compact sooner instead of wrapping', () => {
	// 800×600 leaves a 468 px stage beside the panel: the usual bar fits, one more button would wrap it.
	const usual = layout(800, 600, 'studio');
	expect(usual.stage.r - usual.stage.l).toBe(468);
	expect(usual.compactPlayback).toBe(false);
	expect(layout(800, 600, 'studio', 0, true, 'right', true, PLAYBACK_BUTTON).compactPlayback).toBe(
		true
	);
	expect(layout(1280, 720, 'studio', 0, true, 'right', true, PLAYBACK_BUTTON).compactPlayback).toBe(
		false
	);
});

test('eight directions share one button only where their wrapped rows would cover a side-by-side stage', () => {
	const shared = (w: number, h: number, bar = 0, open = true) =>
		layout(w, h, 'studio', bar, open).cycleManyFacings;
	expect(shared(844, 250)).toBe(true);
	// The choice sets the bar's height, so it must not follow from it.
	expect(shared(844, 250, 146)).toBe(true);
	// Enough height for the wrapped rows, or enough width not to need them.
	expect(shared(667, 320)).toBe(false);
	expect(shared(844, 250, 0, false)).toBe(false);
	// A bottom sheet gives way to the bar instead.
	expect(shared(320, 400)).toBe(false);
});

test('touch Stow takes no room from the live notes; the mouse bar’s does', () => {
	// The live stage room as Experience.svelte passes it to WorldStage.
	const room = (w: number, h: number) => {
		const g = layout(w, h, 'studio', 0, false);
		return g.stage.r - g.stage.l - 2 * g.edge;
	};
	// Stow's slot is on the arc inside the cluster's box, so even 320×240 keeps the notes beside a cluster with Stow.
	for (const [w, h] of [
		[320, 240],
		[360, 780],
		[390, 844],
		[844, 390]
	] as const) {
		expect(liveNoteRoom(room(w, h), true, true), `${w}x${h}`).toBe(
			liveNoteRoom(room(w, h), true, false)
		);
		expect(liveNotesBeside(room(w, h), true, true), `${w}x${h}`).toBe(true);
	}
	// The mouse bar's Stow is one more button; on the smallest stage it moves the notes above the bar.
	expect(liveNotesBeside(room(320, 240), false, true)).toBe(false);
	// A cluster shrunk for a short stage leaves the notes that much more room.
	expect(liveNoteRoom(room(320, 240), true, true, 0.75)).toBe(
		liveNoteRoom(room(320, 240), true, true) +
			TOUCH_CLUSTER_WIDTH -
			Math.ceil(TOUCH_CLUSTER_WIDTH * 0.75)
	);
});

describe('live view framing', () => {
	const sizes = [
		[1280, 800],
		[390, 844],
		[844, 390],
		[1920, 1080],
		[320, 568]
	] as const;
	// A 45 px body with a tall hat (to 70 px), the jump's apex (35%) and 2 px below the feet.
	const reach = { above: 70 + 45 * 0.35, body: 45, below: 2 };
	const frame = { x: 16, w: 32 };

	test('an open portrait sheet keeps the whole outfit beside full-size touch controls and releases the space on close', () => {
		const outfit = { x: 34, w: 65 };
		for (const [w, h] of [
			[320, 568],
			[390, 780],
			[430, 932],
			[768, 1024]
		]) {
			const open = layout(w, h, 'studio');
			const closed = layout(w, h, 'studio', 0, false);
			const cluster = actionScale(open.stage.b - open.stage.t);
			expect(cluster).toBe(1);
			const right = liveTouchRight(open, cluster)!;
			expect(right).toBeLessThan(w - open.edge - actionBox().width);
			const scale = actorScale(liveFrame(outfit, reach), liveRoom(open, right), 2);
			expect(scale).toBeGreaterThanOrEqual(1.5);
			expect(outfit.w * scale).toBeLessThanOrEqual(right - open.edge);
			const midway = slideStage(open, closed, 0.5);
			expect(liveTouchRight(midway, cluster, 0.5)).toBeGreaterThan(right);
			expect(liveTouchRight(closed, cluster)).toBeNull();
			expect(heroRoom(slideStage(open, closed, 0))).toEqual(heroRoom(closed));
		}
		expect(liveTouchRight(layout(844, 390, 'studio'), 1)).toBeNull();
	});

	test('the default fit stands the body at the stage middle with the whole reach inside, below Preview', () => {
		for (const [w, h] of sizes) {
			const g = layout(w, h, 'studio');
			const scale = actorScale(liveFrame(frame, reach), liveRoom(g));
			const feet = liveFeetY(g, {
				above: reach.above * scale,
				body: reach.body * scale,
				below: reach.below * scale
			});
			const bodyMiddle = feet - (reach.body * scale) / 2;
			expect(Math.abs(bodyMiddle - (g.stage.t + g.stage.b) / 2)).toBeLessThanOrEqual(1);
			expect(feet - reach.above * scale).toBeGreaterThanOrEqual(g.stage.t + 16 - 1);
			expect(feet + reach.below * scale).toBeLessThanOrEqual(g.stage.b - 16 + 1);
			expect(feet).toBeLessThanOrEqual(g.feet.y);
		}
	});

	test('a reach too tall to center keeps its top in view, and past the stage keeps the feet in view', () => {
		const g = layout(1280, 800, 'studio');
		const tall = { above: 540, body: 300, below: 0 };
		// Centering the 300 px body would cut the 540 px reach, so the top rests on the inset.
		expect(liveFeetY(g, tall)).toBe(g.stage.t + 16 + 540);
		// Zoomed in past the stage: the feet and what is below them stay in view, the reach's top goes first.
		expect(liveFeetY(g, { above: 2000, body: 600, below: 10 })).toBe(g.stage.b - 16 - 10);
		expect(liveFeetY(g, { above: Number.NaN, body: 10, below: 0 })).toBe(g.feet.y);
	});
});
