// The pair's timing in Play (playStep.ts, mounts.ts): a flying mount flaps at its clip's own pace at all times, a ground
// mount's Walk keeps pace with travel and its Idle with the clock, and on a mount the rider never plays its own Jump.
import { readFile } from 'node:fs/promises';
import { beforeAll, expect, test } from 'vitest';
import { loadFixture } from '../../src/lib/compose/fixture.ts';
import { characterMountView } from '../../src/studio/experience/characterMount.ts';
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

test('a flying mount runs at its own pace standing still, at any stick strength and sprinting', () => {
	const play = new PlayStep();
	const mounted = { ...scene, mounted: true };
	for (const [velocity, sprinting] of [
		[still, false],
		[{ x: 0.15, y: 0 }, false],
		[{ x: 0.6, y: 0.2 }, false],
		[{ x: 1, y: 0 }, false],
		[{ x: 1, y: 0 }, true]
	] as const) {
		const frame = play.advance(mounted, { velocity, sprinting }, TICK);
		expect(mountClockDelta({ lift: 6 }, frame.mountDelta, TICK)).toBe(TICK);
	}
	expect(mountClockDelta({ lift: 6 }, 0, Number.NaN)).toBe(0);
	expect(mountClockDelta({ lift: 6 }, 0, -5)).toBe(0);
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

test('the bundled Griffin flaps through its Fly clip at one pace: hovering, at a weak or full stick, and stopping', async () => {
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
	expect(travel.clip).toBe('fly');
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
});
