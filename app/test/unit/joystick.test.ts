import { describe, expect, test } from 'vitest';
import {
	IDLE,
	Joystick,
	JOYSTICK_TYPES,
	joystickTravel,
	type JoystickOptions
} from '../../src/lib/input/joystick.ts';

const options: JoystickOptions = { axis: 'xy', travel: 40, deadZone: 8, follow: false };
const started = (overrides: Partial<JoystickOptions> = {}) => {
	const stick = new Joystick({ ...options, ...overrides });
	stick.begin(1, { x: 100, y: 100 });
	return stick;
};
const length = (p: { x: number; y: number }) => Math.hypot(p.x, p.y);

describe('joystick', () => {
	test('full throw stops with the thumb edge inside the ring stroke', () => {
		expect(joystickTravel({ base: 144, thumb: 48, stroke: 2 })).toBe(46);
		expect(joystickTravel({ base: 128, thumb: 44, stroke: 2 })).toBe(40);
	});

	test('the thumb stays inside a circle, not a square, at every angle', () => {
		const stick = started();
		for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 12) {
			const s = stick.move(1, { x: 100 + Math.cos(angle) * 90, y: 100 + Math.sin(angle) * 90 });
			expect(length(s.offset)).toBeCloseTo(40);
			expect(length(s.value)).toBeCloseTo(1);
		}
		// The old per-axis clamp put a diagonal thumb 56.6 px out.
		const diagonal = stick.move(1, { x: 140, y: 140 });
		expect(diagonal.offset.x).toBeCloseTo(28.28, 2);
		expect(diagonal.offset.y).toBeCloseTo(28.28, 2);
		expect(diagonal.origin).toEqual({ x: 100, y: 100 });
	});

	test('the radial dead zone is rescaled so speed rises from zero to full', () => {
		const stick = started(),
			at = (x: number) => stick.move(1, { x: 100 + x, y: 100 }).value.x;
		expect(at(0)).toBe(0);
		expect(at(8)).toBe(0);
		expect(at(9)).toBeCloseTo(1 / 32);
		expect(at(24)).toBeCloseTo(0.5);
		expect(at(40)).toBe(1);
		expect(at(400)).toBe(1);
		const below = stick.move(1, { x: 103, y: 105 });
		expect(below.value).toEqual({ x: 0, y: 0 });
		expect(below.offset).toEqual({ x: 3, y: 5 });
		// Screen space: dragging up gives negative y.
		expect(stick.move(1, { x: 100, y: 60 }).value).toEqual({ x: 0, y: -1 });
	});

	test('follow drags the base past full throw so reversing takes at most one throw', () => {
		const stick = started({ follow: true });
		const far = stick.move(1, { x: 200, y: 100 });
		expect(far.origin).toEqual({ x: 160, y: 100 });
		expect(far.offset).toEqual({ x: 40, y: 0 });
		expect(stick.move(1, { x: 200, y: 100 }).origin).toEqual({ x: 160, y: 100 });
		// Back across the moved center: full speed the other way after one throw, not after the 100 px overshoot.
		expect(stick.move(1, { x: 120, y: 100 }).value.x).toBe(-1);
		expect(stick.snapshot.origin).toEqual({ x: 160, y: 100 });
	});

	test('a horizontal track ignores vertical drag for direction, strength and following', () => {
		const stick = started({ axis: 'x', follow: true });
		expect(stick.move(1, { x: 100, y: 300 }).value).toEqual({ x: 0, y: 0 });
		const half = stick.move(1, { x: 124, y: -500 });
		expect(half.value.x).toBeCloseTo(0.5);
		expect(half.value.y).toBe(0);
		expect(half.offset.y).toBe(0);
		expect(stick.move(1, { x: 300, y: 900 }).origin).toEqual({ x: 260, y: 100 });
	});

	test('only the owning pointer drives it, and lifting or invalid input stops it', () => {
		const stick = started();
		expect(stick.begin(2, { x: 0, y: 0 }).pointerId).toBe(1);
		stick.move(1, { x: 140, y: 100 });
		expect(stick.move(2, { x: 0, y: 0 }).value.x).toBe(1);
		expect(stick.end(2).pointerId).toBe(1);
		expect(stick.end(1)).toBe(IDLE);
		expect(stick.cancel()).toBe(IDLE);
		expect(stick.begin(3, { x: NaN, y: 0 })).toBe(IDLE);
		stick.begin(3, { x: 0, y: 0 });
		expect(stick.move(3, { x: Infinity, y: 0 })).toBe(IDLE);
	});

	test('a resting stick takes presses only within its activation radius and returns to rest', () => {
		const rest = { x: 300, y: 500 };
		// The touch Attack stick: centers on the press, follows past the rim, snaps back on release.
		const stick = new Joystick({ ...options, rest, activationRadius: 56, follow: true });
		expect(stick.snapshot).toEqual({ ...IDLE, origin: rest });
		expect(stick.contains({ x: 300, y: 557 })).toBe(false);
		expect(stick.begin(1, { x: 360, y: 500 }).pointerId).toBeNull();
		const pressed = stick.begin(1, { x: 320, y: 510 });
		expect(pressed).toMatchObject({
			pointerId: 1,
			origin: { x: 320, y: 510 },
			value: { x: 0, y: 0 }
		});
		expect(stick.pressed).toBe(true);
		expect(stick.move(1, { x: 420, y: 510 }).origin).toEqual({ x: 380, y: 510 });
		expect(stick.end(1)).toEqual({ ...IDLE, origin: rest });
		expect(stick.pressed).toBe(false);
		// Without its own radius, a resting stick accepts presses within its throw.
		expect(new Joystick({ ...options, rest }).contains({ x: 341, y: 500 })).toBe(false);
	});

	test('a fixed stick keeps its base at rest and gives output from the press itself', () => {
		const rest = { x: 100, y: 100 };
		const fixed = new Joystick({ ...options, ...JOYSTICK_TYPES.fixed, rest, activationRadius: 60 });
		const pressed = fixed.begin(1, { x: 140, y: 100 });
		expect(pressed.origin).toEqual(rest);
		expect(pressed.value).toEqual({ x: 1, y: 0 });
		expect(fixed.move(1, { x: 300, y: 100 }).origin).toEqual(rest);
		// The follow type drags the same resting base along instead.
		const follow = new Joystick({
			...options,
			...JOYSTICK_TYPES.follow,
			rest,
			activationRadius: 60
		});
		follow.begin(1, { x: 140, y: 100 });
		expect(follow.move(1, { x: 300, y: 100 }).origin).toEqual({ x: 260, y: 100 });
	});

	describe('lift lane', () => {
		// The Side-scroller Move rail: travel 46, lifts at 28 px and lets go below 16 px (config.ts MOTION.joystick).
		const lift = { enter: 28, exit: 16 };
		const rail = () => {
			const stick = new Joystick({ axis: 'x', travel: 46, deadZone: 8, follow: true, lift });
			stick.begin(1, { x: 100, y: 300 });
			return stick;
		};
		/** Drags in steps of at most `step` px along a straight line, like a pointer's move events. */
		const drag = (stick: Joystick, to: { x: number; y: number }, step = 2) => {
			const from = stick.snapshot.origin!,
				at = { x: from.x + stick.snapshot.offset.x, y: from.y + stick.snapshot.offset.y };
			// Continue from the finger, which may be past the drawn thumb.
			const start = finger ?? at;
			const n = Math.max(1, Math.ceil(Math.hypot(to.x - start.x, to.y - start.y) / step));
			for (let i = 1; i <= n; i++)
				stick.move(1, {
					x: start.x + ((to.x - start.x) * i) / n,
					y: start.y + ((to.y - start.y) * i) / n
				});
			finger = to;
			return stick.snapshot;
		};
		let finger: { x: number; y: number } | null = null;
		const pressed = () => {
			finger = { x: 100, y: 300 };
			return rail();
		};

		test('a straight slide up climbs the thumb, lifts at the lane and lets go only below the exit', () => {
			const stick = pressed();
			let s = drag(stick, { x: 100, y: 285 });
			expect(s.offset.y).toBeCloseTo(-15);
			expect(s.lifted).toBe(false);
			expect(s.origin).toEqual({ x: 100, y: 300 });
			s = drag(stick, { x: 100, y: 272 });
			expect(s.lifted).toBe(true);
			expect(s.offset.y).toBeCloseTo(-28);
			// Sinking but still above the exit keeps the lift, drawn where the finger is.
			s = drag(stick, { x: 100, y: 282 });
			expect(s.lifted).toBe(true);
			expect(s.offset.y).toBeCloseTo(-18);
			s = drag(stick, { x: 100, y: 285 });
			expect(s.lifted).toBe(false);
			// Re-arming takes the whole lane again.
			expect(drag(stick, { x: 100, y: 275 }).lifted).toBe(false);
			expect(drag(stick, { x: 100, y: 272 }).lifted).toBe(true);
			// The climb is drawn, never output: steering stays horizontal.
			expect(stick.snapshot.value).toEqual({ x: 0, y: 0 });
		});

		test('lifts the moment the finger is a lane above the track, at any angle, speed or event size', () => {
			// 45° up-left, 60° up-right, one coarse event, and quarter-pixel events.
			for (const [to, step] of [
				[{ x: 72, y: 272 }, 2],
				[{ x: 116, y: 272 }, 2],
				[{ x: 128, y: 272 }, 100],
				[{ x: 100, y: 272 }, 0.25]
			] as const) {
				const stick = pressed();
				expect(drag(stick, { x: to.x, y: 273 }, step).lifted).toBe(false);
				expect(drag(stick, to, step).lifted).toBe(true);
			}
			// A fractional press still lifts exactly at the lane's top.
			const stick = new Joystick({ axis: 'x', travel: 46, deadZone: 8, follow: true, lift });
			stick.begin(1, { x: 100, y: 240.3 });
			expect(stick.move(1, { x: 100, y: 212.3 }).lifted).toBe(true);
		});

		test('a finger past the lane carries the track up with the thumb at its top, and every try is the same', () => {
			const stick = pressed();
			const high = drag(stick, { x: 100, y: 250 });
			expect(high.origin!.y).toBe(278);
			expect(high.offset.y).toBe(-28);
			expect(high.lifted).toBe(true);
			// Letting go is the same short way down from the carried track.
			expect(drag(stick, { x: 100, y: 262 }).lifted).toBe(true);
			expect(drag(stick, { x: 100, y: 263 }).lifted).toBe(false);
			// Dropping back and rising again lifts on every try.
			for (let i = 0; i < 5; i++) {
				expect(drag(stick, { x: 100, y: 285 }).lifted).toBe(false);
				expect(drag(stick, { x: 100, y: 250 }).lifted).toBe(true);
			}
		});

		test('down re-baselines, so the lift is always measured from where the track is drawn', () => {
			const stick = pressed();
			drag(stick, { x: 100, y: 360 });
			expect(stick.snapshot.origin!.y).toBe(360);
			expect(drag(stick, { x: 100, y: 333 }).lifted).toBe(false);
			expect(drag(stick, { x: 100, y: 332 }).lifted).toBe(true);
		});

		test("without a guard a thumb's rising arc on a long run lifts; the 'sideways' guard carries the track instead", () => {
			// A left thumb running 160 px right curves 40 px up, steepest (about 30°) at the end.
			const sweep = (stick: Joystick) => {
				let lifted = false;
				for (let x = 0; x <= 160; x += 2)
					lifted ||= stick.move(1, { x: 100 + x, y: 300 - 40 * (x / 160) ** 2 }).lifted;
				finger = { x: 260, y: 260 };
				return lifted;
			};
			expect(sweep(pressed())).toBe(true);
			const guarded = () => {
				finger = { x: 100, y: 300 };
				const stick = new Joystick({
					axis: 'x',
					travel: 46,
					deadZone: 8,
					follow: true,
					lift: { ...lift, guard: 'sideways' }
				});
				stick.begin(1, { x: 100, y: 300 });
				return stick;
			};
			const stick = guarded();
			expect(sweep(stick)).toBe(false);
			// The track visibly rose with the run, and a slide up from it still lifts.
			expect(stick.snapshot.origin!.y).toBeLessThan(275);
			expect(drag(stick, { x: 262, y: stick.snapshot.origin!.y - 28 }).lifted).toBe(true);
			expect(stick.snapshot.value.x).toBe(1);
			// Within the track's reach the guard does nothing: a shallow diagonal climbs in full.
			expect(drag(guarded(), { x: 140, y: 272 }).lifted).toBe(true);
		});

		test('releasing clears the lift', () => {
			const stick = pressed();
			drag(stick, { x: 100, y: 270 });
			expect(stick.end(1)).toBe(IDLE);
			expect(stick.begin(1, { x: 50, y: 50 }).lifted).toBe(false);
		});
	});

	test('invalid geometry fails loudly', () => {
		const lift = { enter: 28, exit: 16 };
		expect(() => new Joystick({ ...options, lift })).toThrow(RangeError);
		expect(() => new Joystick({ ...options, axis: 'x', lift: { enter: 16, exit: 16 } })).toThrow(
			RangeError
		);
		expect(() => new Joystick({ ...options, axis: 'x', lift: { enter: 28, exit: 0 } })).toThrow(
			RangeError
		);
		expect(
			() =>
				new Joystick({
					...options,
					axis: 'x',
					lift: { enter: 28, exit: 16, guard: 'arc' as 'sideways' }
				})
		).toThrow(RangeError);
		expect(() => new Joystick({ ...options, rest: { x: NaN, y: 0 } })).toThrow(RangeError);
		expect(() => new Joystick({ ...options, activationRadius: -1 })).toThrow(RangeError);
		expect(() => new Joystick({ ...options, deadZone: 40 })).toThrow(RangeError);
		expect(() => new Joystick({ ...options, travel: NaN })).toThrow(RangeError);
		expect(() => new Joystick({ ...options, deadZone: -1 })).toThrow(RangeError);
	});
});
