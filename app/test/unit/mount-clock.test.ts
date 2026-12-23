// The pair's timing in Play (playStep.ts, mounts.ts): a flying mount never stops flapping, at its clip's own pace hovering
// and cruising and faster with a faster speed (a sprint), a ground
// mount's Walk keeps pace with travel and its Idle with the clock, and on a mount the rider never plays its own Jump.
import { readFile } from 'node:fs/promises';
import { beforeAll, expect, test } from 'vitest';
import { loadFixture } from '../../src/lib/compose/fixture.ts';
import { characterMountView } from '../../src/studio/experience/characterMount.ts';
import { MOTION } from '../../src/studio/experience/config.ts';
import { liveClips } from '../../src/studio/experience/liveRoles.ts';
import { mountClockDelta, sampleMountFrame } from '../../src/studio/experience/mounts.ts';
import { PlayStep, type PlayScene } from '../../src/studio/experience/playStep.ts';
import { buildPresentation, withDerivedClips } from '../../src/studio/experience/presentation.ts';
import type { Project } from '../../src/lib/store/manifest.ts';
import { folderExportFixture } from './export-folder-fixture.ts';

let project: Project, scene: PlayScene;
beforeAll(async () => {
	project = await folderExportFixture();
	const roles = liveClips(project.manifest.rig.animations);
	scene = {
		availability: withDerivedClips(buildPresentation(project), roles),
		roles,
		side: false,
		mounted: false,
		items: project.manifest.presets[0]?.items ?? { body: project.manifest.rig.baseItem },
		layering: { on: true, waist: 0 },
		facing: 'south'
	};
});

const TICK = 1000 / 60;
const still = { x: 0, y: 0 };

test.each([
	[false, 'south', { x: 0, y: -1 }],
	[false, 'north', { x: 0, y: 1 }],
	[false, 'east', { x: 1, y: 0 }],
	[false, 'west', { x: -1, y: 0 }],
	[true, 'east', { x: 1, y: 0 }],
	[true, 'west', { x: -1, y: 0 }]
] as const)(
	'a fresh mount takes the stopped rider facing in side view %s (%s)',
	(side, facing, velocity) => {
		const play = new PlayStep();
		const rider = { ...scene, side, facing: 'south' as const };
		play.advance(rider, { velocity }, TICK);
		play.advance(rider, { velocity: still }, TICK);
		const mounted = play.advance({ ...rider, mounted: true }, { velocity: still }, TICK);
		const mount = {
			id: 'horse',
			name: 'Horse',
			project,
			items: scene.items,
			roles: { fly: 'walk' }
		};
		for (const flying of [false, true]) {
			const view = characterMountView(mount, mounted.loco.intendedDirection!, {
				...play.mountMotion(mounted),
				flying
			});
			expect(view.ok && view.view.direction).toBe(facing);
			if (view.ok) expect(!!view.view.lift).toBe(flying);
		}
	}
);

test('a replacement mount starts from the rider facing even while the old mount has history', () => {
	const play = new PlayStep();
	const mount = { id: 'horse', name: 'Horse', project, items: scene.items };
	const walkWest = play.advance({ ...scene, mounted: true }, { velocity: { x: -1, y: 0 } }, TICK);
	const west = characterMountView(mount, 'west', { ...play.mountMotion(walkWest), flying: false });
	if (!west.ok) throw new Error(west.reason);
	play.mountFrame(west.view, walkWest, TICK);
	const stopped = play.advance({ ...scene, mounted: true }, { velocity: still }, TICK);
	const replaced = characterMountView({ ...mount, id: 'new' }, 'east', {
		...play.mountMotion(stopped),
		flying: false
	});
	expect(replaced.ok && replaced.view.direction).toBe('east');
});

test('a fresh mount keeps the rider facing when travel is between two facings', () => {
	const play = new PlayStep();
	play.advance(scene, { velocity: { x: 0, y: 1 } }, TICK);
	const input = { velocity: { x: -1, y: 1 } };
	play.advance(scene, input, TICK);
	const mounted = play.advance({ ...scene, mounted: true }, input, TICK);
	expect(mounted.loco.intendedDirection).toBe('north');
	const mount = { id: 'horse', name: 'Horse', project, items: scene.items };
	const view = characterMountView(mount, 'north', {
		...play.mountMotion(mounted),
		flying: false
	});
	expect(view.ok && view.view.direction).toBe('north');
});

test('a side-facing mount uses real travel and remembers its own facing through a diagonal tie', () => {
	const horse = structuredClone(project);
	horse.manifest.rig.directions = [{ id: 'east' }, { id: 'west' }];
	const mount = { id: 'horse', name: 'Horse', project: horse, items: scene.items };
	const west = characterMountView(mount, 'west', {
		moving: true,
		flying: false,
		travel: { velocity: { x: -1, y: 0 } }
	});
	if (!west.ok) throw new Error(west.reason);
	const motion = {
		moving: true,
		flying: false,
		travel: { velocity: { x: -1, y: -1 } }
	};
	const diagonal = characterMountView(mount, 'south', motion);
	expect(diagonal.ok && diagonal.view.direction).toBe('west');
	const perpendicular = characterMountView(mount, 'south', {
		...motion,
		travel: { velocity: { x: 0, y: -1 }, previous: west.view.gait }
	});
	expect(perpendicular.ok && perpendicular.view.direction).toBe('west');
});

test('a mount advances its underlying gait while Jump art plays', () => {
	const play = new PlayStep();
	const mount = { id: 'horse', name: 'Horse', project, items: scene.items };
	const step = play.advance({ ...scene, mounted: true }, { velocity: { x: 1, y: 0 } }, 0);
	const motion = { ...play.mountMotion(step), flying: false };
	const view = characterMountView(mount, 'east', motion);
	const jump = characterMountView(mount, 'east', { ...motion, jumping: true });
	if (!view.ok || !jump.ok) throw new Error('Expected mount artwork');
	expect(jump.view.jumping).toBe(true);
	expect(play.mountFrame(view.view, step, 0)).toBe(0);
	expect(play.mountFrame(jump.view, { ...step, jumpPhase: 0.5 }, 120 / step.travelRate)).toBe(1);
	expect(play.mountFrame(view.view, step, 0)).toBe(1);
});

test('a flying mount flaps at its own pace hovering and cruising, and faster sprinting', () => {
	for (const side of [false, true]) {
		const play = new PlayStep();
		const mounted = { ...scene, side, mounted: true };
		const rate = (velocity: { x: number; y: number }, sprinting = false) => {
			const frame = play.advance(mounted, { velocity, sprinting }, TICK);
			const delta = mountClockDelta({ lift: 6 }, frame.mountDelta, TICK, frame.flightRate);
			expect(delta).toBeCloseTo(TICK * frame.flightRate, 9);
			return frame.flightRate;
		};
		// Hovering, a weak or a full stick: the clip's own pace, in both modes (not the Walk's travel rate).
		expect(rate(still)).toBe(1);
		expect(rate({ x: 0.15, y: 0 })).toBe(1);
		expect(rate({ x: 0.6, y: 0.2 })).toBe(1);
		expect(rate({ x: 1, y: 0 })).toBe(1);
		// Sprinting: faster with the speed past cruising, up to the sprint multiplier at a full stick.
		expect(rate({ x: 1, y: 0 }, true)).toBeCloseTo(MOTION.sprintMultiplier, 9);
		expect(rate({ x: 0.8, y: 0 }, true)).toBeCloseTo(0.8 * MOTION.sprintMultiplier, 9);
		expect(rate({ x: 0.5, y: 0 }, true)).toBe(1);
		expect(rate(still, true)).toBe(1);
		// A stick value movement rejects leaves it hovering, at its own pace.
		expect(rate({ x: Number.POSITIVE_INFINITY, y: 0 }, true)).toBe(1);
		expect(rate({ x: Number.NaN, y: 0 }, true)).toBe(1);
		// Paused, it hovers at its own pace.
		const paused = play.advance(
			mounted,
			{ velocity: { x: 1, y: 0 }, sprinting: true, paused: true },
			TICK
		);
		expect(paused.flightRate).toBe(1);
	}
	expect(mountClockDelta({ lift: 6 }, 0, Number.NaN, 1.5)).toBe(0);
	expect(mountClockDelta({ lift: 6 }, 0, -5, 1.5)).toBe(0);
	expect(mountClockDelta({ lift: 6 }, 0, TICK, Number.NaN)).toBe(TICK);
	expect(mountClockDelta({ lift: 6 }, 0, TICK, 0.2)).toBe(TICK);
	// On the ground the rate does nothing: its Walk keeps pace with travel.
	expect(mountClockDelta({ lift: 0 }, 7, TICK, 1.5)).toBe(7);
});

test('arriving at a clicked spot while sprinting keeps the sprint flap on the last step', () => {
	const play = new PlayStep();
	const mounted = { ...scene, mounted: true };
	const frame = play.advance(
		mounted,
		{ velocity: { x: 1, y: 0 }, goal: { x: 0.01, y: 0 }, sprinting: true },
		TICK
	);
	expect(frame.arrived).toBe(true);
	expect(frame.flightRate).toBeCloseTo(MOTION.sprintMultiplier, 9);
});

test('a ground mount walks with travel, idles at its own pace and holds through a jump', () => {
	const play = new PlayStep();
	const mounted = { ...scene, mounted: true };
	const idle = play.advance(mounted, { velocity: still }, TICK);
	expect(mountClockDelta({ lift: 0 }, idle.mountDelta, TICK)).toBe(TICK);
	expect(mountClockDelta({}, idle.mountDelta, TICK)).toBe(TICK);
	const slow = play.advance(mounted, { velocity: { x: 0.25, y: 0 } }, TICK);
	const fast = play.advance(mounted, { velocity: { x: 1, y: 0 } }, TICK);
	expect(slow.mountDelta).toBeGreaterThan(0);
	expect(fast.mountDelta).toBeCloseTo(slow.mountDelta * 4, 6);
	play.actions.holdJump('key');
	const air = play.advance(mounted, { velocity: still }, TICK);
	play.actions.releaseJump('key');
	expect(play.actions.grounded).toBe(false);
	expect(air.mountDelta).toBe(0);
});

test('on a mount the rider keeps its riding pose through a jump; on foot it plays its Jump', () => {
	const jumpOf = (s: PlayScene) => {
		const play = new PlayStep();
		const before = play.advance(s, { velocity: { x: 1, y: 0 } }, TICK);
		play.actions.holdJump('key');
		const frames = [];
		for (let i = 0; i < 12; i++) frames.push(play.advance(s, { velocity: { x: 1, y: 0 } }, TICK));
		play.actions.releaseJump('key');
		expect(play.actions.grounded).toBe(false);
		return { before, frames };
	};
	const walking = jumpOf(scene);
	expect(walking.frames.at(-1)!.action?.clip).toBe('walk');
	expect(walking.frames.at(-1)!.presentation.clip).toBe('walk');
	expect(walking.frames.at(-1)!.actionCell).not.toBeNull();

	const riding = jumpOf({ ...scene, mounted: true });
	for (const frame of riding.frames) {
		expect(frame.action).toBeUndefined();
		expect(frame.actionCell).toBeNull();
		expect(frame.presentation).toBe(frame.loco);
		expect(frame.presentation.clip).toBe(riding.before.presentation.clip);
		// The riding pose holds in the air, as the mount does.
		expect(frame.cell).toBe(riding.frames[0].cell);
	}
});

test('a mount keeps its gait phase through turns and samples Jump on a separate clock', () => {
	const mount = {
		id: 'mount',
		name: 'Mount',
		project,
		items: { body: project.manifest.rig.baseItem }
	};
	const result = characterMountView(mount, 'south', { moving: true, flying: false });
	if (!result.ok) throw new Error(result.reason);
	const gait = {
		...result.view,
		travelPace: false,
		frames: [50, 100, 50].map((ms) => ({ ...result.view.frames[0], ms }))
	};
	const turn = {
		...gait,
		direction: 'east' as const,
		frames: gait.frames.map((frame) => ({ ...frame, ms: frame.ms * 2 }))
	};
	const jump = { ...turn, clip: 'jump', jumping: true };
	const play = new PlayStep();
	const frame = play.advance({ ...scene, mounted: true }, { velocity: { x: 1, y: 0 } }, TICK);
	expect(play.mountFrame(gait, frame, 70)).toBe(0);
	expect(play.mountFrame(gait, frame, 70)).toBe(1);
	expect(play.mountFrame(turn, frame, 0)).toBe(1);
	expect(play.mountFrame(turn, { ...frame, jumpPhase: 0.9 }, 200)).toBe(1);
	expect(play.mountFrame(jump, { ...frame, jumpPhase: 0.9 }, 200)).toBe(2);
	expect(play.mountFrame(turn, frame, 40)).toBe(1);
	expect(play.mountFrame({ ...turn, clip: 'run' }, frame, 40)).toBe(0);
});

test('the bundled Griffin flaps through its Fly clip at one pace hovering, at a weak or full stick and stopping, and faster sprinting', async () => {
	const griffin = await loadFixture((path) =>
		readFile(new URL(`../../public/fixtures/griffin/${path}`, import.meta.url))
	);
	const mount = {
		id: 'griffin',
		name: 'Griffin',
		project: griffin,
		items: { body: griffin.manifest.rig.baseItem }
	};
	const view = (moving: boolean) => {
		const result = characterMountView(mount, 'east', { moving, flying: true });
		if (!result.ok) throw new Error(result.reason);
		return result.view;
	};
	// One clip, every frame, still or moving: hovering is flying in place.
	const [hover, travel] = [view(false), view(true)];
	expect(hover.clip).toBe('fly');
	expect(travel).toBe(hover);
	expect(hover.lift).toBeGreaterThan(0);
	expect(hover.frames.map((frame) => frame.ms)).toEqual(travel.frames.map((frame) => frame.ms));
	expect(hover.frames.length).toBeGreaterThan(1);

	// Play as the stage does: the clock picks the frame from the view each step shows.
	const play = new PlayStep();
	const mounted = { ...scene, mounted: true };
	let elapsed = 0;
	const shown: number[] = [];
	const inputs = [still, { x: 0.1, y: 0 }, { x: 1, y: 0 }, { x: 0.4, y: 0.3 }, still];
	for (const velocity of inputs)
		for (let i = 0; i < 30; i++) {
			const frame = play.advance(mounted, { velocity }, TICK);
			const at = view(frame.loco.moving);
			elapsed += mountClockDelta(at, frame.mountDelta, TICK);
			shown.push(sampleMountFrame(at, elapsed));
		}
	// Equal time, equal frames: exactly what the clip's own timing shows after as long, whatever the stick did.
	let clock = 0;
	const expected = shown.map(() => sampleMountFrame(hover, (clock += TICK)));
	expect(shown).toEqual(expected);

	// A full sprint runs the same clip by the sprint multiplier: after as long, it is that much further on.
	const sprint = new PlayStep();
	let sprinted = 0;
	const fast: number[] = [];
	for (let i = 0; i < 60; i++) {
		const frame = sprint.advance(mounted, { velocity: { x: 1, y: 0 }, sprinting: true }, TICK);
		sprinted += mountClockDelta(view(true), frame.mountDelta, TICK, frame.flightRate);
		fast.push(sampleMountFrame(travel, sprinted));
	}
	expect(sprinted).toBeCloseTo(60 * TICK * MOTION.sprintMultiplier, 6);
	clock = 0;
	expect(fast).toEqual(
		fast.map(() => sampleMountFrame(travel, (clock += TICK * MOTION.sprintMultiplier)))
	);
	expect(fast).not.toEqual(expected.slice(0, 60));
});
