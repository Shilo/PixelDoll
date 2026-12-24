// The pair's timing in Play (playStep.ts, mounts.ts): a flying mount never stops flapping, at its clip's own pace hovering
// and cruising and faster with a faster speed (a sprint), a ground
// mount's Walk keeps pace with travel and its Idle with the clock, and on a mount the rider never plays its own Jump.
// Then who flies and attacks: the character on foot, or the mount that carries it.
import { readFile } from 'node:fs/promises';
import { beforeAll, expect, test } from 'vitest';
import { loadFixture } from '../../src/lib/compose/fixture.ts';
import { sampleTimeline } from '../../src/lib/runtime/timeline.js';
import { characterMountView } from '../../src/studio/experience/characterMount.ts';
import { MOTION } from '../../src/studio/experience/config.ts';
import type { LiveRoleChoices } from '../../src/lib/store/playChoices.ts';
import { liveClips } from '../../src/studio/experience/liveRoles.ts';
import { mountClockDelta, sampleMountFrame } from '../../src/studio/experience/mounts.ts';
import type { MountResolution } from '../../src/studio/experience/mountSource.ts';
import { travelSpeed } from '../../src/studio/experience/movement.ts';
import {
	mountFacing,
	playCarrier,
	PlayStep,
	type PlayScene
} from '../../src/studio/experience/playStep.ts';
import { buildPresentation, withDerivedClips } from '../../src/studio/experience/presentation.ts';
import type { DirectionName, Project } from '../../src/lib/store/manifest.ts';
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

/** The folder fixture with moves of its own named `ids`, each showing the walk's art. */
function moves(...ids: string[]) {
	const made = structuredClone(project);
	const { rig, items } = made.manifest;
	const walk = rig.animations.find(({ id }) => id === 'walk')!;
	for (const id of ids) {
		rig.animations.push({ ...walk, id });
		for (const { layers } of items) layers[0].cells![id] = layers[0].cells!.walk;
	}
	return made;
}
const riding = (mount: Project, roles?: LiveRoleChoices): MountResolution => ({
	kind: 'character',
	mount: { id: 'horse', name: 'Horse', project: mount, items: scene.items, roles }
});
/** Play with this character on foot, or on `source`, as the stage and scripts set it up. */
const cast = (of: Project, source?: MountResolution, mountAttacks = false): PlayScene => {
	const roles = liveClips(of.manifest.rig.animations);
	return {
		...scene,
		availability: withDerivedClips(buildPresentation(of), roles),
		roles,
		...playCarrier(of, undefined, source, mountAttacks)
	};
};

test('a mount that is not there yet, or no longer, leaves the character flying and attacking on foot', () => {
	const own = playCarrier(project, undefined, null);
	expect(own).toMatchObject({ mounted: false, mountAttacks: false, fly: ['idle', 'default'] });
	expect(own.lift).toBeGreaterThan(0);
	for (const kind of ['loading', 'missing', 'unreadable', 'none'] as const)
		expect(playCarrier(project, undefined, { kind }, true)).toEqual(own);
	// Once it carries the rider, the mount decides: flight needs its own art or a chosen clip, and its attack its own.
	expect(playCarrier(project, undefined, riding(project), true)).toMatchObject({
		mounted: true,
		mountAttacks: false,
		lift: 0,
		fly: undefined
	});
	expect(playCarrier(project, undefined, riding(project, { fly: 'rest' })).lift).toBe(own.lift);
	expect(playCarrier(project, undefined, riding(moves('soar', 'kick')), true)).toMatchObject({
		mountAttacks: true,
		lift: own.lift
	});
	expect(playCarrier(moves('soar'), { fly: '-' }, null)).toMatchObject({ lift: 0 });
});

test('on foot, a character without flight art rises in its Idle, travels and hops from there, and lands', () => {
	const play = new PlayStep(),
		foot = cast(moves('default')),
		east = { x: 1, y: 0 };
	const step = (velocity: { x: number; y: number }, flying: boolean) =>
		play.advance(foot, { velocity, flying }, TICK);
	const run = (count: number, velocity: { x: number; y: number }, flying: boolean) =>
		Array.from({ length: count }, () => step(velocity, flying));
	expect(step(still, false).altitude).toBe(0);
	const rise = run(30, still, true).map(({ altitude }) => altitude);
	expect(rise).toEqual([...rise].sort((a, b) => a - b));
	expect(rise[0]).toBeLessThan(foot.lift! / 2);
	expect(rise.at(-1)).toBe(foot.lift);

	// Travel covers the walk's distance, in the flight clip rather than the walk.
	const from = play.position.x;
	const travel = run(60, east, true);
	expect(play.position.x - from).toBeCloseTo(travelSpeed('topdown'), 0);
	expect(new Set(travel.map(({ presentation }) => presentation.clip))).toEqual(
		new Set(['default'])
	);
	expect(travel.at(-1)!.presentation.direction).toBe('east');

	// A jump rises above the flight, keeping its height and clip, and comes back to it.
	play.actions.holdJump('key');
	play.actions.releaseJump('key');
	const hop = run(10, east, true);
	expect(play.actions.jump.height).toBeGreaterThan(0);
	expect(hop.every(({ altitude, action }) => altitude === foot.lift && !action)).toBe(true);
	run(60, east, true);
	expect(play.actions.grounded).toBe(true);

	const land = run(30, east, false);
	expect(land.at(-1)).toMatchObject({ altitude: 0, presentation: { clip: 'walk' } });
});

test('on foot, flight art flaps at its own pace, faster sprinting, and never restarts on a stop or hop', () => {
	const play = new PlayStep(),
		winged = cast(moves('soar'));

	const sequence = winged.availability.animations.get('soar')!.get('east')!;
	// Off the frame boundaries, so rounding never decides the frame.
	let clock = 1;
	const fly = (count: number, velocity: { x: number; y: number }, sprinting = false) => {
		for (let i = 0; i < count; i++) {
			const frame = play.advance(winged, { velocity, sprinting, flying: true }, TICK);
			clock += TICK * (sprinting ? MOTION.sprintMultiplier : 1);
			expect(frame.presentation.clip).toBe('soar');
			expect(frame.cell).toBe(sampleTimeline(sequence.frames, clock % sequence.duration));
		}
	};
	for (const dt of [0, clock]) play.advance(winged, { velocity: still, flying: true }, dt);
	fly(20, { x: 1, y: 0 });
	fly(20, still);
	play.actions.holdJump('key');
	play.actions.releaseJump('key');
	fly(20, { x: 1, y: 0 });
	fly(20, { x: 1, y: 0 }, true);
});

test('mounting and stepping off in the air glide between the two heights, and land on a mount that cannot fly', () => {
	const play = new PlayStep(),
		foot = cast(project),
		// A taller mount: it flies higher than its rider does alone.
		tall = { ...cast(project, riding(moves('soar'))), lift: foot.lift! + 8 };
	const heights = (of: PlayScene) =>
		Array.from(
			{ length: 40 },
			() => play.advance(of, { velocity: still, flying: true }, TICK).altitude
		);
	heights(foot);
	const up = heights(tall),
		down = heights(foot),
		landed = heights(cast(project, riding(project)));
	for (const [run, from, to] of [
		[up, foot.lift!, tall.lift],
		[down, tall.lift, foot.lift!],
		[landed, foot.lift!, 0]
	] as const) {
		expect(run.at(-1)).toBe(to);
		// No visible jump: never more than a couple of pixels between frames.
		for (const [i, height] of run.entries())
			expect(Math.abs(height - (i ? run[i - 1] : from))).toBeLessThan(2.5);
	}
});

test('stepping off lets go of every held attack and jump, and ends the mount’s own swing', () => {
	const play = new PlayStep(),
		mounted = cast(project, riding(moves('kick')), true),
		foot = cast(project);
	const step = (of: PlayScene) => play.advance(of, { velocity: still }, TICK);
	step(mounted);
	play.actions.hold('mouse', () => ({ x: 1, y: 0 }));
	play.actions.holdJump('key');
	expect(step(mounted).mountMotion.attack).toMatchObject({ clip: 'kick' });
	step(foot);
	expect(play.actions).toMatchObject({ attack: null, holding: false, jumping: false });
	// So does another mount taking its place, even with the same moves.
	step(mounted);
	play.actions.hold('mouse', () => ({ x: 1, y: 0 }));
	step(mounted);
	step({ ...mounted, mount: { ...mounted.mount!, id: 'other' } });
	expect(play.actions).toMatchObject({ attack: null, holding: false });
	// Mounting keeps them: a key held through it still means what it did.
	play.reset();
	step(foot);
	play.actions.holdJump('key');
	step(mounted);
	expect(play.actions.jumping).toBe(true);
});

test.each([false, true])(
	'with Attack with: Mount, the mount plays its own Attack the way it faces, at full speed (flying %s)',
	(flying) => {
		const beast = moves('soar', 'kick');
		const kick = beast.manifest.rig.animations.find(({ id }) => id === 'kick')!;
		const play = new PlayStep(),
			mounted = cast(project, riding(beast), true),
			east = { x: 1, y: 0 };
		const step = () => {
			const frame = play.advance(mounted, { velocity: east, flying }, TICK);
			const view = characterMountView(mounted.mount!, 'east', play.mountMotion(frame));
			if (!view.ok) throw new Error(view.reason);
			return { frame, view: view.view, cell: play.mountFrame(view.view, frame, TICK) };
		};
		for (let i = 0; i < 60; i++) step();
		const before = step(),
			from = play.position.x;
		// Aimed the other way: the mount still attacks where it is going, and the rider keeps its seat and pose.
		play.actions.hold('mouse', () => ({ x: -1, y: 0 }));
		play.actions.release('mouse');
		const swing = Array.from(
			{ length: Math.floor(kick.frames.reduce((sum, { ms }) => sum + ms, 0) / TICK) },
			step
		);
		for (const { frame, view } of swing) {
			expect(view).toMatchObject({
				clip: 'kick',
				direction: 'east',
				attacking: true,
				lift: before.view.lift
			});
			expect(frame).toMatchObject({ action: undefined, travelRate: before.frame.travelRate });
			expect(frame.presentation.clip).toBe(before.frame.presentation.clip);
		}
		// Every frame of its own Attack, in order, once.
		const cells = swing.map(({ cell }) => cell);
		expect([...new Set(cells)]).toEqual([0, 1, 2]);
		expect(cells).toEqual([...cells].sort());
		expect(play.position.x - from).toBeCloseTo(
			(travelSpeed('topdown', true) * TICK * swing.length) / 1000,
			6
		);
		expect(step().view.attacking).toBeUndefined();
	}
);

/** Moves of its own, of which only `everywhere` have art beyond south. */
function southern(everywhere: string[], ...ids: string[]) {
	const made = moves('default', ...ids);
	for (const { layers } of made.manifest.items)
		for (const id of ['walk', ...ids])
			if (!everywhere.includes(id)) layers[0].cells![id] = { south: layers[0].cells![id].south };
	return made;
}

test.each([
	// Walking east, the mount could swing with its Walk there; flying east it has nothing to swing with.
	['on the ground', false, southern.bind(null, ['walk'], 'kick'), 'walk'],
	['in flight', true, southern.bind(null, ['soar'], 'soar', 'kick'), 'soar']
] as const)(
	'a mount that turns in its swing %s finishes it as it started, with its rider, then faces the new way',
	(_, flying, build, gait) => {
		const beast = build();
		const kick = beast.manifest.rig.animations.find(({ id }) => id === 'kick')!;
		const play = new PlayStep(),
			mounted = cast(project, riding(beast), true);
		const step = (velocity: { x: number; y: number }) => {
			const frame = play.advance(mounted, { velocity, flying }, TICK);
			const facing = mountFacing(frame.loco, 'south');
			const view = characterMountView(mounted.mount!, facing, play.mountMotion(frame));
			if (!view.ok) throw new Error(view.reason);
			return { frame, facing, view: view.view, cell: play.mountFrame(view.view, frame, TICK) };
		};
		for (let i = 0; i < 30; i++) step(still);
		play.actions.request(still);
		expect(step(still).frame.attack).toMatchObject({
			sequence: { clip: 'kick', direction: 'south' }
		});
		const from = play.position.x;
		const swing = Array.from(
			{ length: Math.floor(kick.frames.reduce((sum, { ms }) => sum + ms, 0) / TICK) - 1 },
			() => step({ x: 1, y: 0 })
		);
		for (const { frame, facing, view } of swing) {
			expect(view).toMatchObject({ clip: 'kick', direction: 'south', attacking: true });
			expect(facing).toBe('south');
			expect(frame.presentation.direction).toBe('south');
		}
		expect([...new Set(swing.map(({ cell }) => cell))]).toEqual([0, 1, 2]);
		expect(play.position.x - from).toBeCloseTo(
			(travelSpeed('topdown', true) * TICK * swing.length) / 1000,
			6
		);
		step({ x: 1, y: 0 });
		const after = step({ x: 1, y: 0 });
		expect(after.view).toMatchObject({ clip: gait, direction: 'east' });
		expect(after.frame.presentation.direction).toBe('east');
	}
);

test.each([
	['on foot, in the air', true, () => cast(project)],
	['on a mount in the air', true, () => cast(project, riding(moves('soar', 'kick')), true)],
	['on a standing mount', false, () => cast(project, riding(moves('kick')), true)]
] as const)('turned from outside %s, Play faces what it reports', (_, flying, build) => {
	const play = new PlayStep(),
		of = build(),
		{ directions } = of.availability;
	/** The facing drawn: the character's, and its mount's when it rides. */
	const step = () => {
		const frame = play.advance(of, { velocity: still, flying }, TICK),
			rider = frame.presentation.direction!;
		if (!of.mount) return [rider];
		const facing = mountFacing(frame.loco, 'south');
		const view = characterMountView(of.mount, facing, play.mountMotion(frame));
		if (!view.ok) throw new Error(view.reason);
		play.mountFrame(view.view, frame, TICK);
		return [rider, view.view.direction];
	};
	const facing = (direction: DirectionName) => (of.mount ? [direction, direction] : [direction]);
	for (let i = 0; i < 40; i++) step();
	const height = play.altitude;
	expect(height > 0).toBe(flying);
	expect(play.face(directions, of, 'east')).toBe('east');
	expect(step()).toEqual(facing('east'));
	expect(step()).toEqual(facing('east'));
	// Turning never ends the flight.
	expect(play.altitude).toBe(height);
	if (!of.mountAttacks) return;
	// A mount's swing keeps its facing, as travel does, and the result says so.
	play.actions.request(still);
	step();
	expect(play.actions.attack).not.toBeNull();
	expect(play.face(directions, of, 'west')).toBe('east');
	while (play.actions.attack) expect(step()).toEqual(facing('east'));
	expect(step()).toEqual(facing(play.face(directions, of)!));
	expect(play.face(directions, of, 'west')).toBe('west');
	expect(step()).toEqual(facing('west'));
});

test('a mount’s swing ends once its frames are gone, so none is reported that is not drawn', () => {
	const play = new PlayStep(),
		whole = cast(project, riding(moves('kick')), true),
		// The Kick keeps its frames facing south only.
		removed = cast(project, riding(southern([], 'kick')), true);
	const step = (of: PlayScene) =>
		play.advance({ ...of, facing: 'east' }, { velocity: still }, TICK);
	step(whole);
	play.actions.request(still);
	expect(step(whole).mountMotion.attack).toMatchObject({ clip: 'kick', direction: 'east' });
	const after = step(removed);
	expect(after.mountAttackPhase).toBeNull();
	expect(after.mountMotion).not.toHaveProperty('attack');
});

test('a mount asked to turn and attack at once swings the new way', () => {
	const play = new PlayStep(),
		mounted = cast(project, riding(moves('kick')), true);
	const step = (velocity: { x: number; y: number }) => {
		const frame = play.advance(mounted, { velocity }, TICK);
		const view = characterMountView(
			mounted.mount!,
			mountFacing(frame.loco, 'south'),
			play.mountMotion(frame)
		);
		if (!view.ok) throw new Error(view.reason);
		play.mountFrame(view.view, frame, TICK);
		return { frame, view: view.view };
	};
	step(still);
	play.actions.request(still);
	const { frame, view } = step({ x: 1, y: 0 });
	expect(frame.attack).toMatchObject({ sequence: { clip: 'kick', direction: 'east' } });
	expect(view).toMatchObject({ clip: 'kick', direction: 'east' });
});

test('toward a facing its Attack lacks, a mount swings with its walk; with neither it says so, never its rider', () => {
	const attack = (walkEast: boolean) => {
		const beast = moves('default', 'kick');
		const [{ cells }] = beast.manifest.items.find(
			({ id }) => id === beast.manifest.rig.baseItem
		)!.layers;
		cells!.kick = { south: cells!.walk.south };
		if (!walkEast) cells!.walk = { south: cells!.walk.south };
		const play = new PlayStep(),
			mounted = { ...cast(project, riding(beast), true), facing: 'east' as const };
		const settle = play.advance(mounted, { velocity: still }, TICK);
		const view = characterMountView(mounted.mount!, 'east', play.mountMotion(settle));
		if (!view.ok) throw new Error(view.reason);
		play.mountFrame(view.view, settle, TICK);
		play.actions.request({ x: 1, y: 0 });
		return play.advance(mounted, { velocity: still }, TICK);
	};
	expect(attack(true)).toMatchObject({
		action: undefined,
		attack: { sequence: { derived: 'walk~attack', direction: 'east' } },
		mountMotion: { attack: { derived: 'walk~attack', direction: 'east' } }
	});
	const refused = attack(false);
	expect(refused).toMatchObject({
		action: undefined,
		attack: { failure: { kind: 'no-direction', move: 'kick', direction: 'east' } }
	});
	expect(refused.mountMotion).not.toHaveProperty('attack');
});
