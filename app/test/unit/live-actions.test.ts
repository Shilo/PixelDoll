import { describe, expect, test } from 'vitest';
import type { DirectionName, RigAnimation } from '../../src/lib/store/manifest.ts';
import {
	actionArc,
	actionBox,
	actionScale,
	CLUSTER_BOTTOM,
	scaledActions
} from '../../src/studio/experience/actionArc.ts';
import { layout, TOUCH_CLUSTER_WIDTH } from '../../src/studio/experience/geometry.ts';
import { attackSector, heldAttack, resolveAttack } from '../../src/studio/experience/attack.ts';
import { MOTION } from '../../src/studio/experience/config.ts';
import { project, unproject, type RenderOptions } from '../../src/studio/experience/ground.ts';
import {
	airborne,
	FLIGHT_SECONDS,
	flightHeight,
	flightPhase,
	GROUNDED,
	JUMP,
	jumpReflection,
	launch,
	stepJump
} from '../../src/studio/experience/jump.ts';
import {
	ATTACK_GAP_MS,
	JUMP_BUFFER_MS,
	LiveActions
} from '../../src/studio/experience/liveActions.ts';
import { liveClips } from '../../src/studio/experience/liveRoles.ts';
import type {
	BodySequence,
	PresentationAvailability
} from '../../src/studio/experience/presentation.ts';

const sequence = (clip: string, direction: DirectionName, ms = 100): BodySequence => ({
	clip,
	direction,
	frames: [
		{ cell: 0, ms },
		{ cell: 1, ms }
	],
	duration: 2 * ms
});
/** Just what attack resolution reads: which clips have art in which facings. */
function availability(
	directions: DirectionName[],
	clips: Record<string, DirectionName[]>
): PresentationAvailability {
	return {
		directions,
		animations: new Map(
			Object.entries(clips).map(([clip, facings]) => [
				clip,
				new Map(facings.map((facing) => [facing, sequence(clip, facing)]))
			])
		)
	} as unknown as PresentationAvailability;
}
const animations = (...ids: string[]) =>
	ids.map((id) => ({ id, cells: 2, loop: true, frames: [] }) as unknown as RigAnimation);

describe('jump', () => {
	test('peaks at the tuned height and lands on the floor at any frame rate', () => {
		// The scene steps at most 50 ms at a time (WorldStage), so 20 fps is the slowest step.
		for (const fps of [20, 30, 60, 144]) {
			let state = launch(GROUNDED),
				peak = 0,
				seconds = 0;
			while (airborne(state) && seconds < 2) {
				state = stepJump(state, 1 / fps);
				seconds += 1 / fps;
				peak = Math.max(peak, state.height);
			}
			expect(state).toEqual(GROUNDED);
			// The sampled peak is within one step of the apex, falling at most at the stronger falling gravity.
			const fall = ((2 * JUMP.height) / JUMP.apexSeconds ** 2) * JUMP.fallGravity;
			expect(peak).toBeLessThanOrEqual(JUMP.height + 1e-9);
			expect(peak).toBeGreaterThanOrEqual(JUMP.height - fall / fps ** 2 / 2);
			expect(seconds).toBeGreaterThanOrEqual(FLIGHT_SECONDS - 1e-9);
			expect(seconds).toBeLessThan(FLIGHT_SECONDS + 1 / fps + 1e-9);
		}
	});

	test('falls faster than it rises, and a jump in flight cannot jump again', () => {
		const apex = stepJump(launch(GROUNDED), JUMP.apexSeconds);
		expect(apex.height).toBeCloseTo(JUMP.height, 9);
		expect(flightPhase(apex)).toBeCloseTo(JUMP.apexSeconds / FLIGHT_SECONDS, 9);
		expect(FLIGHT_SECONDS - JUMP.apexSeconds).toBeLessThan(JUMP.apexSeconds);
		expect(launch(apex)).toBe(apex);
		expect(stepJump(GROUNDED, 1)).toBe(GROUNDED);
	});

	test('flight rises and lands smoothly within half a second, at the same pace at any frame rate', () => {
		const after = (from: number, to: number, seconds: number, fps: number) => {
			let height = from;
			for (let i = 0; i < Math.round(seconds * fps); i++) {
				const next = flightHeight(height, to, 1 / fps);
				expect(Math.abs(next - to)).toBeLessThanOrEqual(Math.abs(height - to));
				height = next;
			}
			return height;
		};
		for (const fps of [20, 60, 144]) {
			// A quarter of a second is a whole number of frames at each rate.
			expect(after(0, 19, 0.25, fps)).toBeCloseTo(after(0, 19, 0.25, 1000), 6);
			// Exactly there, not merely close: the floor counts as standing again.
			expect(after(0, 19, 0.5, fps)).toBe(19);
			expect(after(19, 0, 0.5, fps)).toBe(0);
		}
	});
});

describe('directional attack', () => {
	const clips = liveClips(animations('punch', 'uppercut'), { attackUp: 'uppercut' });

	test('top-down faces the nearest authored facing within 90° of the aim, never behind', () => {
		const a = availability(['south', 'east', 'north', 'west'], { punch: ['south', 'east'] });
		const facing = (aim: { x: number; y: number }) => {
			const choice = resolveAttack(a, clips, aim, { side: false, facing: 'west' });
			return 'sequence' in choice ? choice.sequence.direction : choice.failure;
		};
		expect(facing({ x: 1, y: -0.2 })).toBe('east');
		expect(facing({ x: 0.2, y: -1 })).toBe('south');
		expect(facing({ x: -1, y: 0 })).toEqual({
			kind: 'no-direction',
			move: 'punch',
			direction: 'west'
		});
		// No aim attacks along the facing it was given.
		expect(resolveAttack(a, clips, { x: 0, y: 0 }, { side: false, facing: 'east' })).toMatchObject({
			sequence: { direction: 'east' }
		});
		expect(
			resolveAttack(
				availability(['south'], {}),
				liveClips([]),
				{ x: 1, y: 0 },
				{
					side: false,
					facing: 'south'
				}
			)
		).toEqual({ failure: { kind: 'no-attack' } });
	});

	test('side-scroller keeps a side profile and plays Attack up when aimed up', () => {
		const a = availability(['east', 'west'], { punch: ['east', 'west'], uppercut: ['east'] });
		const attack = (aim: { x: number; y: number }, facing: DirectionName = 'east') =>
			resolveAttack(a, clips, aim, { side: true, facing });
		expect(attack({ x: 0.3, y: 1 })).toMatchObject({
			sequence: { clip: 'uppercut', direction: 'east' }
		});
		// Straight up keeps the last horizontal facing; the up clip has no west art, so Attack plays instead.
		expect(attack({ x: 0, y: 1 }, 'west')).toMatchObject({
			sequence: { clip: 'punch', direction: 'west' }
		});
		expect(attack({ x: -1, y: 0.2 })).toMatchObject({
			sequence: { clip: 'punch', direction: 'west' }
		});
		// Side view never shows a diagonal sprite for a level attack.
		const diagonal = availability(['east', 'north-east'], { punch: ['north-east'] });
		expect(resolveAttack(diagonal, clips, { x: 1, y: 0 }, { side: true, facing: 'east' })).toEqual({
			failure: { kind: 'no-direction', move: 'punch', direction: 'east' }
		});
		// A south-only rig aimed east names east, the aimed direction, not a facing it has.
		expect(
			resolveAttack(
				availability(['south'], { punch: ['south'] }),
				clips,
				{ x: 1, y: 0 },
				{
					side: false,
					facing: 'south'
				}
			)
		).toEqual({ failure: { kind: 'no-direction', move: 'punch', direction: 'east' } });
		expect(attackSector({ x: 1, y: -2 })).toBe('down');
		expect(attackSector({ x: 1, y: 1 })).toBe('level');
		// A turning attack keeps its sector near the 45° boundary, and changes once the aim clearly leaves it.
		const at = (degrees: number) => ({
			x: Math.cos((degrees * Math.PI) / 180),
			y: Math.sin((degrees * Math.PI) / 180)
		});
		expect(attackSector(at(50), 'level')).toBe('level');
		expect(attackSector(at(40), 'up')).toBe('up');
		expect(attackSector(at(55), 'level')).toBe('up');
		expect(attackSector(at(35), 'up')).toBe('level');
		expect(attackSector(at(-50), 'up')).toBe('down');
	});
});

describe('live actions', () => {
	test('one press is one attack; extra presses during it are ignored', () => {
		const actions = new LiveActions();
		actions.request({ x: 1, y: 0 });
		expect(actions.step(16)).toEqual({ x: 1, y: 0 });
		actions.start(sequence('punch', 'east'));
		actions.request({ x: -1, y: 0 });
		expect(actions.step(100)).toBeNull();
		expect(actions.attackCell()).toBe(1);
		expect(actions.step(100)).toBeNull();
		expect(actions.attack).toBeNull();
		expect(actions.step(100)).toBeNull();
	});

	test('a held attack repeats with fresh aim after each finished attack and the minimum gap', () => {
		const actions = new LiveActions();
		let aim = { x: 1, y: 0 };
		actions.hold('key', () => aim);
		expect(actions.step(0)).toEqual({ x: 1, y: 0 });
		actions.start(sequence('punch', 'east', 40));
		aim = { x: 0, y: 1 };
		expect(actions.step(80)).toBeNull(); // finished, but within the gap
		expect(actions.step(ATTACK_GAP_MS - 80)).toEqual({ x: 0, y: 1 });
		actions.refused();
		actions.release('key');
		expect(actions.step(ATTACK_GAP_MS)).toBeNull();
	});

	test('a held attack turns mid-swing from the same point, keeping the first swing length', () => {
		const actions = new LiveActions();
		actions.hold('mouse', () => ({ x: 1, y: 0 }));
		actions.step(0);
		actions.start(sequence('punch', 'east'));
		actions.step(100);
		expect(actions.attackCell()).toBe(1);
		// A slower clip in the new facing plays from the same share of its own timeline.
		actions.turn(sequence('punch', 'west', 200), 'level');
		expect(actions.attack?.sequence.direction).toBe('west');
		expect(actions.attackCell()).toBe(1);
		expect(actions.heldAim()).toEqual({ x: 1, y: 0 });
		actions.step(100);
		expect(actions.attack).toBeNull();
		actions.release('mouse');
		expect(actions.heldAim()).toBeNull();
	});

	test('a held jump takes off at once and again on every landing; a quick tap jumps once', () => {
		const actions = new LiveActions();
		actions.holdJump('key');
		actions.releaseJump('key');
		expect(actions.grounded).toBe(false);
		for (let i = 0; i < 60; i++) actions.step(16);
		expect(actions.grounded).toBe(true);
		actions.holdJump('button');
		let landings = 0,
			grounded = false;
		for (let i = 0; i < 120; i++) {
			actions.step(16);
			if (actions.grounded) grounded = true;
			else if (grounded) {
				grounded = false;
				landings++;
			}
		}
		// Each landing bounced straight back up: never a frame on the floor.
		expect(landings).toBe(0);
		expect(actions.grounded).toBe(false);
		actions.letGo();
		for (let i = 0; i < 60; i++) actions.step(16);
		expect(actions.grounded).toBe(true);
	});

	test('a jump asked for just before landing takes off on landing; asked too early, it is dropped', () => {
		const flightMs = FLIGHT_SECONDS * 1000;
		const landsWithin = (askedBeforeLanding: number) => {
			const actions = new LiveActions();
			actions.takeOff();
			let t = 0;
			for (; t + 10 <= flightMs - askedBeforeLanding; t += 10) actions.step(10);
			// A tap: asked and let go at once, in the air.
			actions.holdJump('button');
			actions.releaseJump('button');
			for (; t <= flightMs + 50; t += 10) actions.step(10);
			return !actions.grounded;
		};
		expect(landsWithin(100)).toBe(true);
		expect(landsWithin(JUMP_BUFFER_MS + 60)).toBe(false);
		// Letting go of everything (lost focus) drops a buffered jump too.
		const actions = new LiveActions();
		actions.takeOff();
		actions.step(200);
		actions.holdJump('key');
		actions.letGo();
		for (let i = 0; i < 60; i++) actions.step(16);
		expect(actions.grounded).toBe(true);
	});

	test('letting go stops repeats but the playing attack and jump finish; a paused scene holds still', () => {
		const actions = new LiveActions();
		actions.hold('mouse', () => ({ x: 1, y: 0 }));
		actions.step(0);
		actions.start(sequence('punch', 'east'));
		actions.takeOff();
		actions.letGo();
		const before = actions.jump;
		actions.step(0);
		expect(actions.jump).toEqual(before);
		expect(actions.grounded).toBe(false);
		actions.step(150);
		expect(actions.attack).not.toBeNull();
		for (let i = 0; i < 40; i++) actions.step(16);
		expect(actions.attack).toBeNull();
		expect(actions.grounded).toBe(true);
		expect(actions.step(ATTACK_GAP_MS)).toBeNull();
	});
});

describe('click to walk', () => {
	test('a clicked screen point maps back to the floor point drawn there', () => {
		for (const mode of ['topdown', 'side'] as const) {
			const options: RenderOptions = {
				width: 1280,
				height: 800,
				dpr: 1,
				theme: 'dark',
				mode,
				anchor: { x: 640, y: 620 },
				camera: { x: 30, y: 12 },
				eye: 300,
				zoom: { value: 1.5, anchor: { x: 600, y: 500 }, offset: { x: 10, y: -4 } }
			};
			const floor = { x: 140, y: mode === 'side' ? 12 : -60 };
			const back = unproject(project(floor, options), options, floor.y)!;
			expect(back.x).toBeCloseTo(floor.x, 6);
			expect(back.y).toBeCloseTo(floor.y, 6);
		}
		const above = unproject(
			{ x: 0, y: -10_000 },
			{
				width: 1280,
				height: 800,
				dpr: 1,
				theme: 'dark',
				mode: 'topdown',
				anchor: { x: 640, y: 620 },
				camera: { x: 0, y: 0 },
				eye: 300
			}
		);
		expect(above).toBeNull();
	});
});

describe('jump reflection', () => {
	test('the reflection fades with the distance below the floor', () => {
		expect(jumpReflection(0, 0.7)).toBe(1);
		expect(jumpReflection(JUMP.height, 0.7)).toBeCloseTo(0.5);
		expect(jumpReflection(1, 0.7)).toBe(0);
		expect(jumpReflection(Number.NaN, 0.7)).toBe(1);
	});
});

describe('touch action arc', () => {
	const order = ['jump', 'fly', 'sprint', 'mount', 'stow'] as const;
	// The space between each pair of neighbors' rims along the arc, from Jump to Stow.
	const rimGaps = (arc: ReturnType<typeof actionArc>) =>
		order.slice(1).map((id, i) => {
			const a = arc[order[i]],
				b = arc[id];
			return Math.hypot(a.x - b.x, a.y - b.y) - a.size / 2 - b.size / 2;
		});
	test('Jump, Fly, Sprint, Mount and Stow sit on one arc the same gap from the Attack stick, evenly spaced', () => {
		const arc = actionArc(),
			{ buttons, gap, stick } = MOTION.actions,
			radius = stick.base / 2;
		for (const { size, x, y } of Object.values(arc))
			expect(Math.hypot(x, y) - radius - size / 2).toBeCloseTo(gap);
		// Counterclockwise from the top right: Jump and Fly first, Stow (shown only with a held item) last.
		expect(Object.keys(buttons).sort()).toEqual([...order].sort());
		const angles = order.map((id) => buttons[id].angle);
		expect(angles).toEqual([...angles].sort((a, b) => a - b));
		// A thumb's 44 px, Material's 8 px between rims, and the same gap within a tenth of a pixel (8.3 px).
		for (const { size } of Object.values(arc)) expect(size).toBeGreaterThanOrEqual(44);
		const gaps = rimGaps(arc);
		for (const gap of gaps) expect(gap).toBeCloseTo(8.3, 1);
		expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.1);
		// Nothing reaches past the stick's right or bottom edge, so the cluster stays in the stick's corner.
		for (const { size, x, y } of Object.values(arc)) {
			expect(x + size / 2).toBeLessThanOrEqual(radius);
			expect(y + size / 2).toBeLessThanOrEqual(radius);
		}
		// Jump's right edge lines up with the stick's, and Stow's bottom with the stick's.
		expect(arc.jump.x + arc.jump.size / 2).toBeCloseTo(radius, 2);
		expect(arc.stow.y + arc.stow.size / 2).toBeCloseTo(radius, 2);
	});
	test('the cluster box counts every slot and matches what the notes leave for it', () => {
		const { width, height } = actionBox();
		// As wide as before Fly, so the camera leaves it the same room, and no taller.
		expect(Math.round(width)).toBe(168);
		expect(Math.round(height)).toBe(168);
		expect(TOUCH_CLUSTER_WIDTH).toBe(Math.round(width));
	});
	test('on a stage too short for it the cluster shrinks uniformly to fit below the view tabs', () => {
		const stage = (w: number, h: number) => {
			const { stage } = layout(w, h, 'studio', 0, false);
			return stage.b - stage.t;
		};
		for (const [w, h] of [
			[390, 844],
			[360, 780],
			[844, 390],
			[568, 320]
		] as const)
			expect(actionScale(stage(w, h)), `${w}x${h}`).toBe(1);
		// 320×240: a 148 px stage under the view tabs.
		const height = stage(320, 240),
			scale = actionScale(height);
		expect(height).toBe(148);
		expect(scale).toBeLessThan(1);
		const actions = scaledActions(scale),
			box = actionBox(actions),
			full = actionBox();
		expect(box.height + CLUSTER_BOTTOM).toBeLessThanOrEqual(height - 4 + 1e-9);
		expect(box.width / full.width).toBeCloseTo(scale);
		expect(box.height / full.height).toBeCloseTo(scale);
		// Same angles and proportions: every gap and size scales by the same factor.
		const fullGaps = rimGaps(actionArc());
		rimGaps(actionArc(actions)).forEach((gap, i) => expect(gap).toBeCloseTo(fullGaps[i] * scale));
		const arc = actionArc(actions);
		// No fit keeps 40 px there (the floor), so fitting wins: 35 px buttons, 36 px Jump.
		expect(Math.round(arc.fly.size)).toBe(35);
		expect(Math.round(arc.jump.size)).toBe(36);
		for (const { size, x, y } of Object.values(arc)) {
			expect(x + size / 2).toBeLessThanOrEqual(actions.stick.base / 2 + 1e-9);
			expect(y + size / 2).toBeLessThanOrEqual(actions.stick.base / 2 + 1e-9);
		}
	});
});

test('an attack with no clip to play holds the pose shown for an attack’s length', () => {
	const walking = {
		kind: 'animation',
		clip: 'walk',
		direction: 'east',
		cell: 0,
		sequence: { clip: 'walk', direction: 'east', frames: [], duration: 800 }
	} as unknown as Parameters<typeof heldAttack>[0];
	// Walk's 800 ms cycle makes a 360 ms attack (derivedClips.ts), held on the frame showing now.
	expect(heldAttack(walking, 5)).toEqual({
		clip: 'walk',
		direction: 'east',
		frames: [{ cell: 5, ms: 360 }],
		duration: 360,
		held: true
	});
	// Standing has no cycle: the shortest attack.
	const standing = {
		kind: 'still',
		clip: 'default',
		direction: 'south',
		cell: 0
	} as unknown as Parameters<typeof heldAttack>[0];
	expect(heldAttack(standing, 0)?.duration).toBe(280);
	expect(heldAttack({ ...standing, direction: null }, 0)).toBeUndefined();
});
