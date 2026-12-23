// render_play_sequence runs the Play step the stage runs (playStep.ts). These checks hold a scripted run equal to driving
// the step frame by frame as the stage does, pin what the script does, and check the tool's refusals and output.
import { readFile } from 'node:fs/promises';
import { beforeAll, expect, onTestFinished, test, vi } from 'vitest';
import { loadFixture } from '../../src/lib/compose/fixture.ts';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import { opaqueBox } from '../../src/lib/rig/normalize.ts';
import { cellHash } from '../../src/lib/rig/rig.ts';
import { DEFAULT_MOUNT, mountId } from '../../src/lib/rig/mount-link.ts';
import type { DirectionName, Project } from '../../src/lib/store/manifest.ts';
import { crop } from '../../src/studio/model.ts';
import { mountedRider, pairHoldsItem } from '../../src/studio/experience/castMount.ts';
import { liveClips } from '../../src/studio/experience/liveRoles.ts';
import {
	resolveMount,
	setMountMotion,
	setMountResolver
} from '../../src/studio/experience/mountSource.ts';
import { MOTION } from '../../src/studio/experience/config.ts';
import {
	MOUNT_MISSING_REASON,
	MOUNT_UNREADABLE_REASON
} from '../../src/studio/experience/mountPlacement.ts';
import { exportMountPair } from '../../src/studio/mountExportPair.ts';
import { loadedMount, mountCharacter, mountChoices } from '../../src/studio/mountLink.svelte.ts';
import { ProjectNotFoundError } from '../../src/lib/store/project.ts';
import { characterMountView } from '../../src/studio/experience/characterMount.ts';
import { playCarrier, PlayStep, type PlayScene } from '../../src/studio/experience/playStep.ts';
import { experience } from '../../src/studio/experience/state.svelte.ts';
import { travelSpeed, type Vector } from '../../src/studio/experience/movement.ts';
import { framePosition } from '../../src/studio/experience/bounds.ts';
import {
	buildPresentation,
	holdsItem,
	renderPresentation,
	withDerivedClips
} from '../../src/studio/experience/presentation.ts';
import {
	checkScript,
	renderPlaySequence,
	runScript,
	type PlayScriptStep
} from '../../src/studio/automation/playSequence.ts';
import { renderMounted } from '../../src/studio/automation/playTools.ts';
import { folderExportFixture } from './export-folder-fixture.ts';

const s = vi.hoisted(() => {
	Object.assign(globalThis, { $state: <T>(value: T) => value });
	return {
		project: null as unknown,
		/** The character list as refreshProjects leaves it: only the demos when storage could not be read. */
		projects: [] as { id: string; name: string; demo?: boolean }[],
		reads: 0,
		saves: {} as Record<string, number>,
		openSource: vi.fn()
	};
});
vi.mock('../../src/lib/dress/project.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/dress/project.ts')>()),
	openSource: s.openSource
}));
// Records the rate each scripted step hands a flying mount's clock (mountClockDelta), passing the call through.
const flaps = vi.hoisted(() => ({ rates: [] as { lift: number; rate: number | undefined }[] }));
vi.mock('../../src/studio/experience/mounts.ts', async (original) => {
	const real = await original<typeof import('../../src/studio/experience/mounts.ts')>();
	return {
		...real,
		mountClockDelta: (...args: Parameters<typeof real.mountClockDelta>) => {
			flaps.rates.push({ lift: args[0].lift ?? 0, rate: args[3] });
			return real.mountClockDelta(...args);
		}
	};
});
vi.mock('../../src/studio/state.svelte.ts', () => ({
	activeStoredProject: () => undefined,
	ui: { dir: 'south' },
	store: s,
	linkedRevision: (id: string) =>
		s.projects.some((ref) => ref.id === id) ? '0' : `unlisted ${s.saves[id] ?? 0} ${s.reads}`
}));
vi.mock('../../src/studio/automation/freeTools.ts', () => ({
	look: async () => {
		const project = s.project as Project;
		return {
			id: 'rig-1',
			open: false,
			project,
			outfit: project.manifest.presets[0]?.items ?? { body: project.manifest.rig.baseItem }
		};
	}
}));

let project: Project, scene: PlayScene;
beforeAll(async () => {
	project = await folderExportFixture();
	s.project = project;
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
const script: PlayScriptStep[] = [
	{ action: 'walk', direction: 'east', durationMs: 500 },
	{ action: 'attack', direction: 'north', travel: 'east', durationMs: 400 },
	{ action: 'jump', durationMs: 600 },
	{ action: 'run', direction: 'west', durationMs: 300 },
	{ action: 'idle', durationMs: 200 }
];

test('a mounted idle script keeps its idle art open in Preview or Play', async () => {
	const horse = await folderExportFixture();
	const body = horse.manifest.items.find(({ id }) => id === horse.manifest.rig.baseItem)!;
	const layer = body.layers[0];
	const original = horse.images.get(layer.cells!.walk.south![0]!)!;
	const changed = {
		...original,
		data: original.data.map((value, index) => (index % 4 === 0 ? 255 - value : value))
	};
	const hash = await cellHash(changed);
	horse.images.set(hash, changed);
	layer.cells!.walk.south = [hash, hash, hash];
	const mount = {
		kind: 'character' as const,
		mount: { id: 'horse', name: 'Horse', project: horse, items: { body: body.id } }
	};
	const idle: PlayScriptStep[] = [{ action: 'idle', durationMs: 200 }];
	const mounted = { ...scene, mounted: true };
	const mode = experience.mode;
	try {
		experience.mode = 'preview';
		const preview = runScript(project, mounted, idle, 100, undefined, false, mount);
		experience.mode = 'topdown';
		const play = runScript(project, mounted, idle, 100, undefined, false, mount);
		expect(preview).toEqual(play);
		expect(play[0]).toMatchObject({ mountClip: 'rest', image: expect.any(Object) });
		const walking = runScript(
			project,
			mounted,
			[{ action: 'walk', direction: 'south', durationMs: 200 }],
			100,
			undefined,
			false,
			mount
		);
		expect(walking[0]).toMatchObject({ mountClip: 'walk' });
		expect(walking[0].image?.data).not.toEqual(play[0].image?.data);
		const actions = runScript(
			project,
			mounted,
			[
				{ action: 'attack', direction: 'north', durationMs: 200 },
				{ action: 'attack', direction: 'north', travel: 'south', durationMs: 200 },
				{ action: 'jump', durationMs: 600 },
				{ action: 'run', direction: 'south', durationMs: 600 }
			],
			100,
			undefined,
			false,
			mount
		);
		expect(actions.filter(({ step }) => step === 0).map(({ mountClip }) => mountClip)).toEqual([
			'rest',
			'rest'
		]);
		expect(actions.filter(({ step }) => step === 1).map(({ mountClip }) => mountClip)).toEqual([
			'walk',
			'walk'
		]);
		expect(actions.filter(({ step }) => step === 2).map(({ mountClip }) => mountClip)).toContain(
			'walk~jump'
		);
		expect(actions.at(-1)?.mountClip).toBe('walk');

		const authored = { ...horse, manifest: structuredClone(horse.manifest) };
		const gait = authored.manifest.rig.animations.find(({ id }) => id === 'walk')!;
		const art = authored.manifest.items.find(({ id }) => id === body.id)!.layers[0].cells!;
		for (const id of ['run', 'jump']) {
			authored.manifest.rig.animations.push({ ...gait, id });
			art[id] = art.walk;
		}
		const authoredShots = runScript(
			project,
			mounted,
			[
				{ action: 'run', direction: 'south', durationMs: 200 },
				{ action: 'jump', durationMs: 200 }
			],
			100,
			undefined,
			false,
			{ ...mount, mount: { ...mount.mount, project: authored } }
		);
		expect(authoredShots.map(({ mountClip }) => mountClip)).toEqual(['run', 'run', 'jump', 'jump']);
	} finally {
		experience.mode = mode;
	}
});

test('a scripted flight flaps at its own pace walking and faster running, as Play does', async () => {
	const griffin = await loadFixture((path) =>
		readFile(new URL(`../../public/fixtures/griffin/${path}`, import.meta.url))
	);
	const mount = {
		kind: 'character' as const,
		mount: {
			id: 'griffin',
			name: 'Griffin',
			project: griffin,
			items: { body: griffin.manifest.rig.baseItem }
		}
	};
	const mounted = { ...scene, ...playCarrier(project, undefined, mount) };
	setMountMotion((moving) => ({ moving, flying: true }));
	const mode = experience.mode;
	try {
		experience.mode = 'topdown';
		// The saved Preview preference is only the default: a step that says otherwise is on the ground.
		const [grounded] = runScript(
			project,
			mounted,
			[{ action: 'walk', direction: 'east', flying: false, durationMs: 100 }],
			100,
			undefined,
			false,
			mount
		);
		expect(grounded).toMatchObject({ mountClip: 'walk', lift: 0 });
		const flight = (action: 'walk' | 'run') => {
			flaps.rates.length = 0;
			const shots = runScript(
				project,
				mounted,
				[{ action, direction: 'east', durationMs: 600 }],
				1000 / 30,
				undefined,
				false,
				mount
			);
			const lifted = flaps.rates.filter(({ lift }) => lift > 0);
			expect(lifted.length).toBeGreaterThan(0);
			return { shots, rates: lifted.map(({ rate }) => rate) };
		};
		const walk = flight('walk'),
			run = flight('run');
		expect(walk.shots[0]).toMatchObject({ mountClip: 'fly' });
		expect(new Set(walk.rates)).toEqual(new Set([1]));
		for (const rate of run.rates) expect(rate).toBeCloseTo(MOTION.sprintMultiplier, 9);
		// The pair drawn differs once the faster wingbeat pulls ahead.
		expect(run.shots.map((shot) => shot.image?.data)).not.toEqual(
			walk.shots.map((shot) => shot.image?.data)
		);
	} finally {
		experience.mode = mode;
		setMountMotion((moving) => ({ moving, flying: false }));
	}
});

test('a scripted character on foot flies in the steps that say so, landing and taking off between them', async () => {
	// Tall enough for a jump to show: the fixture's body is one pixel.
	const tall = await folderExportFixture();
	const [drawn] = tall.manifest.items[0].layers[0].cells!.rest.south!;
	for (let y = 10; y < 56; y++)
		tall.images.get(drawn!)!.data.set([180, 120, 90, 255], (y * 64 + 30) * 4);
	const foot = {
		...scene,
		...playCarrier(tall, undefined, null),
		availability: withDerivedClips(buildPresentation(tall), scene.roles)
	};
	const lifts = (steps: PlayScriptStep[]) => {
		const shots = runScript(tall, foot, steps, 50);
		return steps.map((_, i) => shots.filter(({ step }) => step === i).map(({ lift }) => lift));
	};
	const [hover, land, rise, hop] = lifts([
		{ action: 'idle', flying: true, durationMs: 200 },
		{ action: 'walk', direction: 'east', durationMs: 600 },
		{ action: 'walk', direction: 'west', flying: true, durationMs: 600 },
		{ action: 'jump', flying: true, durationMs: 300 }
	]);
	// A script that starts in the air starts at its height, so its first frame is not a takeoff.
	expect(new Set(hover)).toEqual(new Set([foot.lift]));
	expect(land[0]).toBeGreaterThan(0);
	expect(land[0]).toBeLessThan(foot.lift!);
	expect(land.at(-1)).toBe(0);
	expect(rise[0]).toBeLessThan(foot.lift!);
	expect(rise.at(-1)).toBe(foot.lift);
	expect(Math.max(...hop)).toBeGreaterThan(foot.lift!);
	// Without the choice it stays down, whatever the mount's saved preference says.
	setMountMotion((moving) => ({ moving, flying: true }));
	try {
		expect(lifts([{ action: 'walk', direction: 'east', durationMs: 200 }])).toEqual([[0, 0, 0, 0]]);
	} finally {
		setMountMotion((moving) => ({ moving, flying: false }));
	}
});

test('a standing character turns where Play is told to, and travel keeps its own facing', () => {
	const east = { x: 1, y: 0 },
		still = { x: 0, y: 0 };
	const directions = scene.availability.directions;
	for (const mounted of [false, true]) {
		const play = new PlayStep();
		// The rider's facing, once its mount is seen to face the same way.
		const step = (velocity: Vector) => {
			const frame = play.advance({ ...scene, mounted }, { velocity }, TICK),
				facing = frame.loco.intendedDirection!;
			if (!mounted) return facing;
			const mount = {
				id: 'horse',
				name: 'Horse',
				project,
				items: { body: project.manifest.rig.baseItem }
			};
			const result = characterMountView(mount, facing, {
				...play.mountMotion(frame),
				flying: false
			});
			if (!result.ok) throw new Error(result.reason);
			play.mountFrame(result.view, frame, TICK);
			expect(result.view.direction).toBe(facing);
			return facing;
		};
		step(east);
		// Walking: the facing is the travel's.
		expect(play.face(directions, scene, 'south')).toBe('east');
		expect(step(east)).toBe('east');
		expect(step(still)).toBe('east');
		// Standing: it turns, though the view already started in that facing, and stays turned.
		expect(play.face(directions, scene)).toBe('east');
		expect(play.face(directions, scene, 'south')).toBe('south');
		expect([step(still), step(still)]).toEqual(['south', 'south']);
		// The keys take over again at once.
		play.face(directions, scene, 'north');
		expect(step(east)).toBe('east');
	}
	// Side-scroller starts to the right and turns only left or right.
	const side = { ...scene, side: true },
		play = new PlayStep();
	expect(play.face(directions, side)).toBe('east');
	expect(play.face(directions, side, 'west')).toBe('west');
	expect(play.advance(side, { velocity: still }, TICK).loco.direction).toBe('west');
	expect(play.face(directions, side, 'south')).toBe('west');
	play.reset();
	expect(play.face(directions, side)).toBe('east');
});

test('a scripted run draws the frames the stage draws for the same inputs', () => {
	const frameMs = 1000 / 12;
	const shots = runScript(project, scene, script, frameMs);
	// The stage: inputs pressed and released as a person would, the step advanced once per 60 Hz frame.
	const play = new PlayStep(),
		drawn: { clip: string | null; direction: string | null; cell: number; data: number[] }[] = [];
	let t = 0,
		next = frameMs;
	for (const step of script) {
		const attack = step.action === 'attack';
		if (attack) play.actions.hold('mouse', () => ({ x: 0, y: 1 }));
		if (step.action === 'jump') play.actions.holdJump('key');
		const travel = attack ? step.travel : step.action === 'idle' ? undefined : step.direction;
		const velocity =
			travel === 'east' ? { x: 1, y: 0 } : travel === 'west' ? { x: -1, y: 0 } : { x: 0, y: 0 };
		for (let n = Math.round(step.durationMs / TICK); n > 0; n--) {
			t += TICK;
			const frame = play.advance(scene, { velocity, sprinting: step.action === 'run' }, TICK);
			const result = renderPresentation(
				scene.availability,
				scene.items,
				frame.presentation,
				frame.cell,
				undefined,
				frame.lower
			);
			if (frame.lower) play.rendered(result);
			if (t < next - 1e-6) continue;
			next += frameMs;
			drawn.push({
				clip: frame.action?.derived ?? frame.presentation.clip,
				direction: frame.presentation.direction,
				cell: frame.cell,
				data: [...(result.image?.data ?? [])]
			});
		}
		if (attack) play.actions.release('mouse');
		if (step.action === 'jump') play.actions.releaseJump('key');
	}
	expect(shots).toHaveLength(drawn.length);
	expect(shots.map(({ clip, direction, cell }) => ({ clip, direction, cell }))).toEqual(
		drawn.map(({ clip, direction, cell }) => ({ clip, direction, cell }))
	);
	shots.forEach((shot, i) => expect([...(shot.image?.data ?? [])]).toEqual(drawn[i].data));
	// The script is deterministic: the same inputs draw the same frames again.
	expect(runScript(project, scene, script, frameMs)).toEqual(shots);
});

test('the script walks, attacks, jumps and stands as Play does', () => {
	const play = new PlayStep();
	const shots = runScript(project, scene, script.slice(0, 1), 1000 / 12, play);
	// Walking east for half a second covers half a second of Top-down walking speed.
	expect(play.position.x).toBeCloseTo(travelSpeed('topdown') / 2, 0);
	expect(shots.at(-1)).toMatchObject({ clip: 'walk', direction: 'east', lift: 0 });
	const all = runScript(project, scene, script, 1000 / 12);
	const of = (step: number) => all.filter((shot) => shot.step === step);
	// The attack is made from Walk's frames, aimed north.
	expect(of(1)[0]).toMatchObject({ clip: 'walk~attack', direction: 'north' });
	expect(of(3).at(-1)).toMatchObject({ direction: 'west' });
	// A jump leaves the ground and lands.
	const jumping = new PlayStep();
	runScript(project, scene, [{ action: 'jump', durationMs: 150 }], 50, jumping);
	expect(jumping.actions.jump.height).toBeGreaterThan(0);
	runScript(project, scene, [{ action: 'idle', durationMs: 1000 }], 50, jumping);
	expect(jumping.actions.grounded).toBe(true);
});

test('a stowed script plays the same clips with held items put away, attacks included', async () => {
	// The fixture's hat, made a held item: it has no stowed look, so Stow hides it.
	const held = await folderExportFixture();
	held.manifest.slots.find(({ id }) => id === 'head')!.class = 'held';
	const roles = liveClips(held.manifest.rig.animations);
	const holding: PlayScene = {
		...scene,
		availability: withDerivedClips(buildPresentation(held), roles),
		roles
	};
	expect(holdsItem(held.manifest, holding.items)).toBe(true);
	const steps = script.slice(0, 2),
		frameMs = 1000 / 12;
	const inHand = runScript(held, holding, steps, frameMs),
		away = runScript(held, holding, steps, frameMs, undefined, true);
	// Stow changes what is drawn, never what plays: an attack keeps held items away.
	const played = (shots: typeof inHand) =>
		shots.map(({ clip, direction, cell }) => [clip, direction, cell]);
	expect(played(away)).toEqual(played(inHand));
	expect(inHand.every((shot) => !shot.stowHidden.length)).toBe(true);
	expect(away.every((shot) => shot.stowHidden.join() === 'hat')).toBe(true);
	expect(
		away.every((shot, i) => [...shot.image!.data].join() !== [...inHand[i].image!.data].join())
	).toBe(true);
});

test('Stow is offered for what the mount holds too, only while the character is mounted', async () => {
	const mount = await folderExportFixture();
	mount.manifest.slots.find(({ id }) => id === 'head')!.class = 'held';
	const rider = structuredClone(project);
	rider.manifest.rig.mount = { character: 'rig-mount' };
	const { experience } = await import('../../src/studio/experience/state.svelte.ts');
	const before = experience.mountShown;
	setMountResolver(
		() => ({
			kind: 'character',
			mount: { id: 'rig-mount', name: 'Mount', project: mount, items: scene.items }
		}),
		() => 0
	);
	try {
		expect(holdsItem(rider.manifest, scene.items)).toBe(false);
		experience.mountShown = false;
		expect(pairHoldsItem(rider, scene.items)).toBe(false);
		experience.mountShown = true;
		expect(pairHoldsItem(rider, scene.items)).toBe(true);
	} finally {
		experience.mountShown = before;
		setMountResolver(
			() => ({ kind: 'loading' }),
			() => 0
		);
	}
});

test('every view of a linked mount agrees, and only storage can say it was deleted', async () => {
	const mount = await folderExportFixture();
	// Its hat is held and has no stowed look.
	mount.manifest.slots.find(({ id }) => id === 'head')!.class = 'held';
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const rider = structuredClone(project);
	s.project = rider;
	// The Studio's own resolver, which the other tests replace.
	setMountResolver(
		(of) => mountCharacter(mountId(of.manifest.rig.mount)),
		() => 0
	);
	const demos = [{ id: 'fixture:s2', name: 'Adventurer (demo)', demo: true }];
	const list = (id?: string) => {
		s.projects = [...demos, ...(id ? [{ id, name: 'Mount' }] : [])];
		s.reads++;
	};
	const play = async () => {
		const { data } = await renderPlaySequence(
			{
				characterId: 'rig-1',
				mode: 'topdown',
				mounted: true,
				stowed: true,
				steps: [{ action: 'idle', durationMs: 200 }]
			},
			new AbortController().signal
		);
		return (data as { steps: unknown[] }).steps[0];
	};
	const exported = () => exportMountPair(rider, scene.items);
	const link = (id: string) => {
		rider.manifest.rig.mount = { character: id };
	};
	try {
		// Without a link it rides the bundled Griffin, and exports the pair as if linked to it.
		list();
		s.openSource.mockResolvedValue({ project: mount, current: { items: scene.items } });
		expect(await exported()).toMatchObject({ mount: expect.anything() });
		expect(s.openSource).toHaveBeenLastCalledWith(DEFAULT_MOUNT);
		expect(resolveMount(rider).kind).toBe('character');

		// The list could not be read, but the mount itself can: the link is good everywhere.
		link('rig-good');
		list();
		s.openSource.mockResolvedValue({ project: mount, current: { items: scene.items } });
		expect(resolveMount(rider)).toEqual({ kind: 'loading' });
		await vi.waitFor(() => expect(resolveMount(rider).kind).toBe('character'));
		expect(mountChoices(resolveMount(rider)).map(({ id }) => id)).toEqual([
			'fixture:s2',
			'rig-good'
		]);
		expect(await play()).toMatchObject({
			stowHidden: [],
			mountStowHidden: ['hat'],
			problems: []
		});
		expect(await exported()).toMatchObject({ mount: expect.anything() });

		// Another tab saves it while it is still not listed: the stage and the next export read it again.
		const edited = structuredClone(mount);
		edited.manifest.name = 'Edited mount';
		s.openSource.mockResolvedValue({ project: edited, current: { items: scene.items } });
		s.saves['rig-good'] = 1;
		expect(await exported()).toMatchObject({ mount: { name: 'Edited mount' } });
		s.openSource.mockResolvedValue({ project: mount, current: { items: scene.items } });
		s.saves['rig-good'] = 2;
		resolveMount(rider);
		await vi.waitFor(() =>
			expect(resolveMount(rider)).toMatchObject({ mount: { name: mount.manifest.name } })
		);

		// Nothing can be read: still not a deletion, until a later read confirms one.
		link('rig-unread');
		s.openSource.mockRejectedValue(new Error('IndexedDB unavailable'));
		expect(await play()).toMatchObject({ problems: [MOUNT_UNREADABLE_REASON] });
		expect(resolveMount(rider)).toEqual({ kind: 'unreadable' });
		expect(await exported()).toBe('unreadable');
		s.openSource.mockRejectedValue(new ProjectNotFoundError('gone'));
		list('rig-good');
		resolveMount(rider);
		await vi.waitFor(() => expect(resolveMount(rider)).toEqual({ kind: 'missing' }));
		expect(await play()).toMatchObject({ mountStowHidden: [], problems: [MOUNT_MISSING_REASON] });
		expect(await exported()).toBe('missing');

		// A script and an export draw the mount they loaded, whatever the link answers by then.
		link('rig-good');
		s.openSource.mockResolvedValue({ project: mount, current: { items: scene.items } });
		expect((await loadedMount(rider)).kind).toBe('character');
		const pair = await exported();
		expect(pair).toMatchObject({ mount: expect.anything() });
		setMountResolver(
			() => ({ kind: 'missing' }),
			() => 0
		);
		expect(await play()).toMatchObject({ mountStowHidden: ['hat'], problems: [] });
		expect(await exported()).toEqual(pair);
	} finally {
		warn.mockRestore();
		s.project = project;
		setMountResolver(
			() => ({ kind: 'loading' }),
			() => 0
		);
	}
});

test('a script Play cannot run is refused before drawing', () => {
	const refuse =
		(steps: PlayScriptStep[], side = false) =>
		() =>
			checkScript(steps, side);
	expect(refuse([{ action: 'walk', durationMs: 100 }])).toThrow('needs a direction');
	expect(refuse([{ action: 'idle', direction: 'east', durationMs: 100 }])).toThrow(
		'takes no direction'
	);
	expect(refuse([{ action: 'attackUp', durationMs: 100 }])).toThrow('Side-scroller action');
	expect(refuse([{ action: 'walk', direction: 'north', durationMs: 100 }], true)).toThrow(
		'east or west'
	);
	expect(refuse([{ action: 'run', direction: 'east', travel: 'east', durationMs: 100 }])).toThrow(
		'travel is for attacks'
	);
	expect(refuse(Array.from({ length: 5 }, () => ({ action: 'idle', durationMs: 5000 })))).toThrow(
		'within 20000 ms'
	);
	expect(checkScript([{ action: 'attackUp', durationMs: 100 }], true)).toBe(100);
});

test('a wide stowed look never moves a mounted rider off the seat, worn in the hands or not', async () => {
	const wide = await folderExportFixture();
	const griffin = await loadFixture((path) =>
		readFile(new URL(`../../public/fixtures/griffin/${path}`, import.meta.url))
	);
	setMountResolver(
		() => ({
			kind: 'character',
			mount: {
				id: DEFAULT_MOUNT,
				name: 'Griffin',
				project: griffin,
				items: { body: griffin.manifest.rig.baseItem }
			}
		}),
		() => 0
	);
	onTestFinished(() =>
		setMountResolver(
			() => ({ kind: 'loading' }),
			() => 0
		)
	);
	// A tall body, so the mount has a seat to measure.
	const [drawn] = wide.manifest.items[0].layers[0].cells!.rest.south!;
	const body = wide.images.get(drawn!)!;
	for (let y = 10; y < 56; y++) body.data.set([180, 120, 90, 255], (y * 64 + 30) * 4);
	const canvas = makeImg(104, 96);
	canvas.data.set([9, 9, 9, 255], (40 * 104 + 50) * 4);
	const look = await cellHash(canvas);
	wide.images.set(look, canvas);
	wide.manifest.slots.find(({ id }) => id === 'head')!.class = 'held';
	const hat = wide.manifest.items.find(({ id }) => id === 'hat')!;
	const narrow = structuredClone(wide.manifest);
	hat.stow = {
		target: 'back',
		layer: {
			id: 'stow',
			role: 'fg',
			z: 0,
			cell: { w: 104, h: 96 },
			pivot: { x: 60, y: 72 },
			cells: { rest: { south: [look], north: [look], east: [look], west: [look] } }
		},
		provenance: []
	};
	const ride = (project: Project, stowed = false) =>
		runScript(
			project,
			{
				...scene,
				availability: withDerivedClips(buildPresentation(project), scene.roles),
				mounted: true
			},
			[{ action: 'idle', durationMs: 200 }],
			50,
			new PlayStep(),
			stowed
		);
	// Painted pixels from the ground point, which every host draws at the mount's feet.
	const painted = ({ image, ground }: ReturnType<typeof runScript>[number]) => {
		const out: string[] = [];
		for (let y = 0; y < image!.h; y++)
			for (let x = 0; x < image!.w; x++) {
				const i = (y * image!.w + x) * 4;
				if (image!.data[i + 3])
					out.push(`${x - ground.x},${y - ground.y}:${image!.data.slice(i, i + 4)}`);
			}
		return out.sort();
	};
	const expected = ride({ ...wide, manifest: narrow }).map(painted);
	expect(expected[0]?.length).toBeGreaterThan(500); // the mount is drawn
	expect(ride(wide).map(painted)).toEqual(expected);
	// Stowed, the mount and the body stay exactly where they were.
	const bare = ride({ ...wide, manifest: narrow }, true).map(painted);
	for (const [index, shot] of ride(wide, true).entries())
		expect(painted(shot)).toEqual(expect.arrayContaining(bare[index]));
});

/** Links the script's character to `beast`, saved as `id`, and plays scripts mounted on it. */
function rideOn(beast: Project, id: string) {
	const rider = structuredClone(project);
	rider.manifest.rig.mount = { character: id };
	s.project = rider;
	s.projects = [{ id, name: 'Beast' }];
	s.openSource.mockResolvedValue({ project: beast, current: { items: scene.items } });
	setMountResolver(
		(of) => mountCharacter(mountId(of.manifest.rig.mount)),
		() => 0
	);
	onTestFinished(() => {
		s.project = project;
		s.projects = [];
		setMountResolver(
			() => ({ kind: 'loading' }),
			() => 0
		);
	});
	return async (steps: PlayScriptStep[], options: Record<string, unknown> = {}) => {
		const { data } = await renderPlaySequence(
			{ characterId: 'rig-1', mode: 'topdown', mounted: true, steps, ...options },
			new AbortController().signal
		);
		return data as Record<string, unknown> & { steps: Record<string, unknown>[] };
	};
}
/** The fixture with a Kick drawn like its walk. */
async function kicking() {
	const beast = await folderExportFixture();
	const { rig, items } = beast.manifest;
	rig.animations.push({ ...rig.animations.find(({ id }) => id === 'walk')!, id: 'kick' });
	for (const { layers } of items) layers[0].cells!.kick = layers[0].cells!.walk;
	return beast;
}

test('render_play_sequence flies, refuses what cannot, and lets the mount attack', async () => {
	const play = rideOn(await kicking(), 'rig-beast');
	const fly: PlayScriptStep = { action: 'idle', flying: true, durationMs: 200 };
	expect((await play([fly, { ...fly, flying: false }], { mounted: false })).steps).toMatchObject([
		{ flying: true },
		{ flying: false }
	]);
	// The mount has no flight art and no chosen clip: say which step, and how to let it.
	await expect(play([{ ...fly, flying: false }, fly])).rejects.toThrow(
		/Step 2 cannot fly.*mountFly/
	);
	expect((await play([{ ...fly, flying: false }])).steps).toMatchObject([{ problems: [] }]);

	// The mount attacks with its own clip once chosen; until then its rider does.
	const attack: PlayScriptStep = { action: 'attack', durationMs: 200 };
	expect((await play([attack])).steps[0]).not.toHaveProperty('attacker');
	(s.project as Project).manifest.play = { mountAttacks: true };
	expect((await play([attack])).steps).toMatchObject([
		{ attacker: 'mount', mountClips: ['kick'], problems: [] }
	]);
});

test('what the mount wears is reported when its move has no art for it, also when kept in the hand', async () => {
	const beast = await kicking();
	const { items, slots } = beast.manifest;
	const hat = items.find(({ id }) => id === 'hat')!;
	slots.find(({ id }) => id === hat.slot)!.class = 'held';
	hat.keepInHand = true;
	// The hat was only ever drawn standing.
	delete hat.layers[0].cells!.walk;
	delete hat.layers[0].cells!.kick;
	hat.coverage = hat.coverage?.filter((cell) => !/^(walk|kick)\//.test(cell));
	const play = rideOn(beast, 'rig-hatted');
	(s.project as Project).manifest.play = { mountAttacks: true };
	const steps: PlayScriptStep[] = [
		{ action: 'idle', durationMs: 200 },
		{ action: 'walk', direction: 'south', durationMs: 400 },
		{ action: 'attack', durationMs: 200 }
	];
	for (const stowed of [false, true])
		expect((await play(steps, { stowed })).steps).toMatchObject([
			{ mountHiddenItems: [] },
			{ mountClips: ['walk'], mountHiddenItems: ['hat'] },
			{ mountClips: ['kick'], mountHiddenItems: ['hat'] }
		]);
	expect((await play(steps, { mounted: false })).steps[1]).not.toHaveProperty('mountHiddenItems');
});

test('an aim is accepted while the mount attacks, and its step says that it steered nothing', async () => {
	const play = rideOn(await kicking(), 'rig-aimed');
	const steps: PlayScriptStep[] = [
		{ action: 'attack', direction: 'north', durationMs: 200 },
		{ action: 'attack', durationMs: 200 }
	];
	for (const { note } of (await play(steps)).steps) expect(note).toBeUndefined();
	(s.project as Project).manifest.play = { mountAttacks: true };
	const aimed = await play(steps);
	expect(aimed.steps[0]).toMatchObject({
		attacker: 'mount',
		direction: 'north',
		note: expect.stringContaining('the way it faces')
	});
	expect(aimed.steps[1]).not.toHaveProperty('note');
	expect(
		(await play([{ action: 'attackUp', durationMs: 200 }], { mode: 'side' })).steps
	).toMatchObject([{ attacker: 'mount', note: expect.stringContaining('the way it faces') }]);
});

test('a refused attack is a problem of the step that asked, though no drawn frame or only a later step shows it', async () => {
	const beast = await kicking();
	const { rig, items } = beast.manifest;
	rig.animations.push({ ...rig.animations.find(({ id }) => id === 'walk')!, id: 'default' });
	for (const { layers } of items) {
		const cells = layers[0].cells!;
		// It stands every way, but walks and kicks only south.
		cells.default = cells.walk;
		cells.walk = cells.kick = { south: cells.walk.south };
	}
	const play = rideOn(beast, 'rig-south');
	(s.project as Project).manifest.play = { mountAttacks: true };
	// Side-scroller faces east. Its two frames are drawn at 250 and 500 ms.
	const { steps } = await play(
		[
			{ action: 'idle', durationMs: 300 },
			{ action: 'attack', durationMs: 180 },
			{ action: 'idle', durationMs: 120 }
		],
		{ mode: 'side', fps: 4 }
	);
	expect(steps).toMatchObject([
		{ frames: 1, problems: [] },
		{ frames: 0, problems: ['the mount has no kick facing east'] },
		{ frames: 1, problems: [] }
	]);
	// The second attack waits out the gap after the first, so its answer only comes while the next step plays.
	const waited = await play(
		[
			{ action: 'attack', durationMs: 100 },
			{ action: 'attack', durationMs: 50 },
			{ action: 'idle', durationMs: 350 }
		],
		{ mode: 'side' }
	);
	const refused = { problems: ['the mount has no kick facing east'] };
	expect(waited.steps).toMatchObject([refused, refused, { problems: [] }]);
});

test('a mounted script whose mount is gone or unreadable plays on foot and says so', async () => {
	const steps: PlayScriptStep[] = [{ action: 'idle', durationMs: 200 }];
	const there = await rideOn(await kicking(), 'rig-there')(steps);
	expect(there).toMatchObject({ mounted: true });
	expect(there).not.toHaveProperty('mountProblem');
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	onTestFinished(() => warn.mockRestore());
	for (const [id, error, reason] of [
		['rig-gone', new ProjectNotFoundError('gone'), MOUNT_MISSING_REASON],
		['rig-locked', new Error('IndexedDB unavailable'), MOUNT_UNREADABLE_REASON]
	] as const) {
		const play = rideOn(project, id);
		s.openSource.mockRejectedValue(error);
		expect(await play(steps)).toMatchObject({
			mounted: false,
			mountProblem: expect.stringContaining(reason)
		});
	}
});

test('frames of several directions stand on one ground and keep the art, on foot and mounted', async () => {
	const load = (name: string) =>
		loadFixture((path) =>
			readFile(new URL(`../../public/fixtures/${name}/${path}`, import.meta.url))
		);
	const [demo, griffin] = await Promise.all([load('s2'), load('griffin')]);
	const items = demo.manifest.presets[0].items;
	s.project = demo;
	s.openSource.mockResolvedValue({
		project: griffin,
		current: { items: { body: griffin.manifest.rig.baseItem } }
	});
	setMountResolver(
		(of) => mountCharacter(mountId(of.manifest.rig.mount)),
		() => 0
	);
	onTestFinished(() => {
		s.project = project;
		setMountResolver(
			() => ({ kind: 'loading' }),
			() => 0
		);
	});
	const mount = await loadedMount(demo);
	/** Each cell shows its drawing unchanged, on the pixels the stage gives it at 1x around one ground point. */
	const check = (
		cells: Img[],
		drawings: { image: Img | null; ground: Vector; lift?: number }[]
	) => {
		expect(cells).toHaveLength(drawings.length);
		const points = cells.map((cell, i) => {
			const { image, ground, lift = 0 } = drawings[i];
			expect([cell.w, cell.h].every(Number.isInteger)).toBe(true);
			expect(crop(cell)).toEqual(crop(image!));
			const [put, art] = [opaqueBox(cell)!, opaqueBox(image!)!],
				at = framePosition({ x: ground.x, y: ground.y + lift }, { x: 0, y: 0 }, 1);
			return `${put.x0 - art.x0 - at.x}, ${put.y0 - art.y0 - at.y}`;
		});
		expect(new Set(points).size).toBe(1);
	};
	type Rendered = { images?: { page: { rows: { cells: { image: unknown }[] }[] } }[] };
	const cellsOf = ({ images }: Rendered) =>
		images!.flatMap(({ page }) =>
			page.rows.flatMap(({ cells }) => cells.flatMap(({ image }) => (image ? [image as Img] : [])))
		);

	// The demo stands between two pixels facing south, east and west, and on a whole one facing north.
	const facings: DirectionName[] = ['south', 'east', 'north', 'west'];
	const riders = facings.map((facing) => {
		const rider = mountedRider(demo, items, { facing, mount });
		if (!rider || typeof rider === 'string') throw new Error('The demo rides the Griffin.');
		return rider;
	});
	expect(riders.map(({ ground }) => ground.x % 1)).toEqual([0.5, 0.5, 0, 0.5]);
	check(cellsOf(await renderMounted('rig-1', demo, items, facings, 2)), riders);

	const roles = liveClips(demo.manifest.rig.animations);
	const steps: PlayScriptStep[] = [
		{ action: 'walk', direction: 'east', durationMs: 200 },
		{ action: 'walk', direction: 'north', durationMs: 200 },
		{ action: 'jump', durationMs: 200 },
		{ action: 'walk', direction: 'west', flying: true, durationMs: 200 }
	];
	for (const mounted of [false, true]) {
		const shots = runScript(
			demo,
			{
				...scene,
				availability: withDerivedClips(buildPresentation(demo), roles),
				roles,
				items,
				...playCarrier(demo, undefined, mounted ? mount : null),
				// As the tool runs a character that is not open: no facing on screen to start from.
				facing: undefined
			},
			steps,
			100,
			undefined,
			false,
			mounted ? mount : undefined
		);
		// In the air at the end, on foot (lifted) as on the Griffin (whose own drawing stands above its ground).
		const last = shots.at(-1)!;
		expect(last.mountClip).toBe(mounted ? 'fly' : undefined);
		if (!mounted) expect(last.lift).toBeGreaterThan(0);
		const args = { characterId: 'rig-1', mode: 'topdown', mounted, steps, fps: 10 };
		check(cellsOf(await renderPlaySequence(args, new AbortController().signal)), shots);
	}
});

test('render_play_sequence returns labeled frames with each step reported', async () => {
	const signal = new AbortController().signal;
	await expect(
		renderPlaySequence({ mode: 'topdown', steps: script, delivery: 'folder' }, signal)
	).rejects.toThrow('save a GIF');
	await expect(
		renderPlaySequence({ mode: 'topdown', steps: script, output: 'gif', scale: 5 }, signal)
	).rejects.toThrow('GIF scale');
	// Without a characterId it plays the open character, and says which one that was.
	const { data, images } = await renderPlaySequence(
		{ mode: 'topdown', steps: script, fps: 10 },
		signal
	);
	const facts = data as Record<string, unknown> & { steps: Record<string, unknown>[] };
	expect(facts).toMatchObject({
		characterId: 'rig-1',
		mode: 'topdown',
		fps: 10,
		frames: 20,
		durationMs: 2000
	});
	expect(facts.steps[0]).toMatchObject({ action: 'walk', frames: 5, firstFrame: 0 });
	expect(facts.steps[1]).toMatchObject({ shown: expect.arrayContaining(['walk~attack north']) });
	expect(images?.length).toBeGreaterThan(0);
	expect(images![0].page).toMatchObject({ axes: { rows: 'step', columns: 'frame' } });
	expect(images![0].page.rows.map((row) => row.label)).toEqual([
		'1 walk east',
		'2 attack north',
		'3 jump',
		'4 run west',
		'5 idle'
	]);
});
