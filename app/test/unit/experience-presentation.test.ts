import { describe, expect, test } from 'vitest';
import { makeImg } from '../../src/lib/image/png.ts';
import type {
	DirectionName,
	Item,
	Layer,
	Manifest,
	Project,
	Sha256
} from '../../src/lib/store/manifest.ts';
import {
	advancePlayback,
	availablePlaybackClips,
	buildPresentation,
	livePlaybackDelta,
	liveActionFallback,
	renderPresentation,
	itemsHiddenIn,
	resolveLive,
	resolvePreview,
	portraitStill
} from '../../src/studio/experience/presentation.ts';
import { ALL_DIRECTIONS, buildShareMedia } from '../../src/studio/shareMedia.ts';
import { integrateMovement, keyboardVector } from '../../src/studio/experience/movement.ts';
import { Joystick } from '../../src/lib/input/joystick.ts';
import { CURRENT_FORMAT } from '../../src/lib/store/manifest.ts';

const bodyHash: Sha256 = 'sha256:body',
	gearHash: Sha256 = 'sha256:gear';
function fixture(
	directions: DirectionName[] = ['south', 'east', 'north', 'west'],
	clips = ['walk', 'idle']
): Project {
	const body = makeImg(2, 1);
	body.data.set([40, 0, 0, 255]);
	const gear = makeImg(2, 1);
	gear.data.set([90, 0, 0, 255], 4);
	const layers: Layer[] = [
		{
			id: 'main',
			role: 'fg',
			z: 1,
			cells: Object.fromEntries(
				clips.map((clip) => [
					clip,
					Object.fromEntries(directions.map((dir) => [dir, [bodyHash, bodyHash]]))
				])
			)
		}
	];
	const item = (id: string, slot: string, ls: Layer[]): Item => ({
		id,
		slot,
		layers: ls,
		name: id,
		prompt: '',
		baseHash: bodyHash,
		status: 'accepted',
		mirror: 'flip',
		materials: [],
		provenance: []
	});
	const manifest: Manifest = {
		format: CURRENT_FORMAT,
		name: 'Offline character',
		app: '',
		materials: [],
		presets: [],
		rig: {
			cell: { w: 2, h: 1 },
			pivot: { x: 1, y: 1 },
			baseItem: 'base',
			baseHash: bodyHash,
			directions: directions.map((id) => ({ id })),
			animations: clips.map((id) => ({
				id,
				cells: 2,
				loop: true,
				frames: [
					{ cell: 0, ms: 100 },
					{ cell: 1, ms: 200 }
				]
			}))
		},
		slots: [
			{ id: 'body', z: 1, class: 'base' },
			{ id: 'head', z: 2, class: 'rigid' }
		],
		items: [
			item('base', 'body', layers),
			{
				...item('hat', 'head', [
					{
						id: 'main',
						role: 'fg',
						z: 2,
						cells: { walk: { south: [gearHash, null] }, idle: { south: [gearHash, gearHash] } }
					}
				]),
				coverage: ['walk/south/0', 'walk/south/1', 'idle/south/0', 'idle/south/1']
			}
		]
	};
	return {
		manifest,
		images: new Map([
			[bodyHash, body],
			[gearHash, gear]
		])
	};
}
const moving = { x: 1, y: 1 };

describe('production body presentation', () => {
	test('active facings mask playback and fallback while keeping inactive mirror sources and covered transparent gear', () => {
		const project = fixture(['east', 'west', 'south'], ['walk', 'idle', 'slash']);
		const { manifest } = project;
		manifest.activeDirections = ['west'];
		manifest.rig.directions[1].mirrorOf = 'east';
		const [body, hat] = manifest.items;
		const art = body.layers[0].cells!;
		delete art.walk.west;
		delete art.idle.west;
		delete art.idle.east;
		delete art.slash.west;
		delete art.slash.east;
		hat.layers[0].cells!.walk.east = [null, null];
		hat.coverage!.push('walk/east/0', 'walk/east/1');
		const a = buildPresentation(project);
		const walking = resolvePreview(a, { clip: 'walk', direction: 'west' });
		expect(a.directions).toEqual(['west']);
		expect(availablePlaybackClips(a).map(({ key }) => key)).toEqual(['walk']);
		expect(walking).toMatchObject({ kind: 'animation', clip: 'walk', direction: 'west' });
		expect(renderPresentation(a, { head: 'hat' }, walking, 1).hiddenItems).toEqual([]);
		expect(resolvePreview(a, { clip: 'walk', direction: 'east' }).kind).toBe('unavailable');
		expect(resolvePreview(a, { clip: 'slash', direction: 'west' }).notice).toMatchObject({
			kind: 'missing-direction',
			move: 'slash',
			direction: 'west'
		});
		expect(buildShareMedia(a, {}, 'walk', 'east', false).empty).toBe(true);
		const shared = buildShareMedia(a, {}, 'walk', ALL_DIRECTIONS, false).still;
		expect([shared.w, shared.data[0], shared.data[4]]).toEqual([2, 0, 40]);
		const editing = buildPresentation(project, { includeInactiveDirections: true });
		expect(availablePlaybackClips(editing).map(({ key }) => key)).toContain('slash');

		delete art.walk.east;
		const loading = buildPresentation(project, { loading: true });
		expect(
			resolveLive(loading, {
				velocity: { x: 0, y: 0 },
				defaultDirection: 'east',
				previous: { ...walking, kind: 'still', direction: 'south' }
			})
		).toMatchObject({ kind: 'unavailable', intendedDirection: 'west', direction: null });
		expect(resolveLive(buildPresentation(project), { velocity: { x: 0, y: 0 } }).kind).toBe(
			'unavailable'
		);
	});

	test('live views play the chosen Idle and Walk, and the walk gait follows travel', () => {
		const a = buildPresentation(fixture(['east', 'west'], ['walk', 'idle', 'stroll', 'rest']));
		const clips = { idle: ['rest', 'default'], walk: ['stroll', 'rest', 'default'] };
		const walking = resolveLive(a, { velocity: { x: 1, y: 0 }, clips });
		expect(walking).toMatchObject({ clip: 'stroll', requestedClip: 'stroll', issue: null });
		expect(livePlaybackDelta(walking, { x: 0.5, y: 0 }, 100, 1, 'stroll')).toBe(50);
		expect(resolveLive(a, { velocity: { x: 0, y: 0 }, clips, previous: walking })).toMatchObject({
			clip: 'rest',
			direction: 'east',
			issue: null
		});
	});

	test('mounted movement uses the matching Ride view or standing art, never the walking cycle', () => {
		const project = fixture(['east', 'west'], ['walk', 'idle', 'ride']);
		delete project.manifest.items[0].layers[0].cells!.ride.west;
		const a = buildPresentation(project);
		const east = resolveLive(a, { velocity: { x: 1, y: 0 }, riding: true });
		expect(east).toMatchObject({ direction: 'east', clip: 'ride', moving: true, issue: null });
		expect(livePlaybackDelta(east, { x: 0, y: 0 }, 100)).toBe(0);
		expect(livePlaybackDelta(east, { x: 0.5, y: 0 }, 100)).toBe(50);
		expect(
			resolveLive(a, { velocity: { x: 0, y: 0 }, previous: east, riding: true })
		).toMatchObject({ direction: 'east', clip: 'ride', moving: false });
		expect(resolveLive(a, { velocity: { x: -1, y: 0 }, riding: true })).toMatchObject({
			direction: 'west',
			clip: 'idle',
			moving: true,
			issue: null
		});
		expect(resolveLive(a, { velocity: { x: 1, y: 0 } })).toMatchObject({
			direction: 'east',
			clip: 'walk'
		});
	});

	test('a rider pose holds its exact facing while riding and names a missing one instead of borrowing a neighbor', () => {
		const project = fixture(['east', 'west', 'south'], ['walk', 'idle', 'ride', 'seated']);
		const seated = project.manifest.rig.animations.find((clip) => clip.id === 'seated')!;
		Object.assign(seated, { kind: 'state', cells: 1, loop: false, frames: [{ cell: 0, ms: 100 }] });
		const body = project.manifest.items[0].layers[0].cells!;
		body.seated = { east: [bodyHash] };
		project.manifest.rig.directions = [
			{ id: 'east' },
			{ id: 'west', mirrorOf: 'east' },
			{ id: 'south' }
		];
		const a = buildPresentation(project);
		const ride = (x: number, y: number) =>
			resolveLive(a, { velocity: { x, y }, riding: true, riderPose: 'seated' });
		expect(ride(1, 0)).toMatchObject({ direction: 'east', clip: 'seated', issue: null });
		expect(ride(-1, 0)).toMatchObject({ direction: 'west', clip: 'seated', issue: null });
		// A Move chosen as the pose plays its animation while riding.
		const walking = resolveLive(a, {
			velocity: { x: 1, y: 0 },
			riding: true,
			riderPose: 'walk'
		});
		expect(walking).toMatchObject({
			direction: 'east',
			clip: 'walk',
			kind: 'animation',
			issue: null
		});
		const walkStart = advancePlayback(walking, null, 0);
		expect(advancePlayback(walking, walkStart, 150).cell).not.toBe(walkStart.cell);
		const south = ride(0, -1);
		expect(south).toMatchObject({ direction: 'south', clip: 'ride', requestedClip: 'seated' });
		expect(south.notice).toMatchObject({ kind: 'missing-direction', move: 'seated' });
		// Ride reached as a fallback still follows travel: it stands still when the rider does.
		expect(livePlaybackDelta(south, { x: 0, y: 0 }, 100)).toBe(0);
		// Dismounted, the pose is ignored and walking resumes.
		expect(resolveLive(a, { velocity: { x: 1, y: 0 }, riderPose: 'seated' })).toMatchObject({
			clip: 'walk'
		});
	});

	test('riding picks the chosen State, then the Ride Move, the Riding State, Idle and Standing', () => {
		const project = fixture(['east', 'south', 'north'], ['idle', 'ride', 'riding', 'sitting']);
		for (const id of ['riding', 'sitting'])
			Object.assign(
				project.manifest.rig.animations.find((clip) => clip.id === id)!,
				{
					kind: 'state',
					cells: 1,
					loop: false,
					frames: [{ cell: 0, ms: 100 }]
				}
			);
		const body = project.manifest.items[0].layers[0].cells!;
		body.ride = { east: [bodyHash, bodyHash] };
		body.riding = { east: [bodyHash], south: [bodyHash] };
		body.sitting = { east: [bodyHash] };
		const a = buildPresentation(project);
		const facing = (x: number, y: number, riderPose?: string) =>
			resolveLive(a, { velocity: { x, y }, riding: true, riderPose }).clip;
		// Automatic: Ride Move, then the Riding State, then Idle.
		expect([facing(1, 0), facing(0, -1), facing(0, 1)]).toEqual(['ride', 'riding', 'idle']);
		// A chosen State comes first and falls back through the same order.
		expect([facing(1, 0, 'sitting'), facing(0, -1, 'sitting'), facing(0, 1, 'sitting')]).toEqual([
			'sitting',
			'riding',
			'idle'
		]);
		expect(resolveLive(a, { velocity: { x: 0, y: -1 }, riding: true }).issue).toBeNull();
	});

	test('riding stands in with the Idle or Standing that shows the worn outfit, never hiding a riding pose', () => {
		// Items are drawn on Standing first; this hat was never posed onto Idle, Ride or the chosen State.
		const project = fixture(['south', 'east'], ['default', 'idle', 'ride', 'sitting']);
		Object.assign(
			project.manifest.rig.animations.find((clip) => clip.id === 'sitting')!,
			{
				kind: 'state',
				cells: 1,
				loop: false,
				frames: [{ cell: 0, ms: 100 }]
			}
		);
		const body = project.manifest.items[0].layers[0].cells!;
		body.ride = { east: [bodyHash, bodyHash] };
		body.sitting = { east: [bodyHash] };
		const hat = project.manifest.items[1];
		hat.layers[0].cells = { default: { south: [gearHash, gearHash], east: [gearHash, gearHash] } };
		hat.coverage = ['default/south/0', 'default/south/1', 'default/east/0', 'default/east/1'];
		const a = buildPresentation(project);
		const outfit = { body: 'base', head: 'hat' };
		const ride = (
			x: number,
			y: number,
			items?: Record<string, string | null>,
			riderPose?: string
		) => resolveLive(a, { velocity: { x, y }, riding: true, riderPose, items });
		// No Ride facing south: Standing shows the hat where Idle would hide it, with no notice.
		const south = ride(0, -1, outfit);
		expect(south).toMatchObject({ clip: 'default', direction: 'south', issue: null });
		expect(renderPresentation(a, outfit, south).hiddenItems).toEqual([]);
		// Nothing worn keeps Idle, and a real riding pose is never swapped to hide a gap.
		expect(ride(0, -1, { body: 'base' }).clip).toBe('idle');
		expect(ride(1, 0, outfit).clip).toBe('ride');
		expect(ride(1, 0, outfit, 'sitting').clip).toBe('sitting');
		// A chosen pose missing this facing still names the gap while the outfit stays on.
		const missing = ride(0, -1, outfit, 'sitting');
		expect(missing).toMatchObject({ clip: 'default', requestedClip: 'sitting' });
		expect(missing.notice).toMatchObject({ kind: 'missing-direction', move: 'sitting' });
		// Mount settings names what a chosen pose hides.
		expect(itemsHiddenIn(a, outfit, 'sitting').map((item) => item.id)).toEqual(['hat']);
		expect(itemsHiddenIn(a, outfit, 'default')).toEqual([]);
		expect(itemsHiddenIn(a, { body: 'base' }, 'sitting')).toEqual([]);
	});

	test('intentional E/W directions retain remembered vertical facing without missing-coverage warnings', () => {
		const a = buildPresentation(fixture(['east', 'west']));
		const east = resolveLive(a, { velocity: moving });
		const north = resolveLive(a, { velocity: { x: 0, y: 1 }, previous: east });
		const south = resolveLive(a, { velocity: { x: 0, y: -1 }, previous: north });
		expect([east.direction, north.direction, south.direction]).toEqual(['east', 'east', 'east']);
		expect([east.issue, north.issue, south.issue]).toEqual([null, null, null]);
		const west = resolveLive(a, { velocity: { x: -1, y: 0 } });
		expect(resolveLive(a, { velocity: { x: 0, y: 1 }, previous: west }).direction).toBe('west');
	});

	test('one-direction quantization is normal, while an unexpected reverse-facing gait falls back to Idle', () => {
		const one = buildPresentation(fixture(['north']));
		expect(resolveLive(one, { velocity: { x: 0, y: -1 } })).toMatchObject({
			direction: 'north',
			clip: 'walk',
			issue: null
		});
		const project = fixture(['south', 'north']);
		delete project.manifest.items[0].layers[0].cells!.walk.south;
		const a = buildPresentation(project),
			presentation = resolveLive(a, { velocity: { x: 0, y: -1 } });
		expect(presentation).toMatchObject({
			moving: true,
			intendedDirection: 'south',
			direction: 'south',
			clip: 'idle',
			issueKey: 'walk:south'
		});
	});

	test('an eight-direction missing diagonal chooses a stable neighbor with a stable coverage identity', () => {
		const project = fixture([
			'south',
			'south-east',
			'east',
			'north-east',
			'north',
			'north-west',
			'west',
			'south-west'
		]);
		delete project.manifest.items[0].layers[0].cells!.walk['north-west'];
		const a = buildPresentation(project);
		const west = resolveLive(a, { velocity: { x: -1, y: 0 } });
		const northwest = resolveLive(a, { velocity: { x: -1, y: 1 }, previous: west });
		expect(northwest).toMatchObject({
			direction: 'west',
			intendedDirection: 'north-west',
			issueKey: 'walk:north-west'
		});
		const nearNorth = resolveLive(a, { velocity: { x: -0.9, y: 1 }, previous: northwest });
		expect(nearNorth.direction).toBe('north');
		expect(nearNorth.issueKey).toBe(northwest.issueKey);
	});

	test('missing locomotion moves with Idle, stops never loop Walk, and Idle comes before Default', () => {
		const idleOnly = buildPresentation(fixture(['south'], ['idle']));
		expect(resolveLive(idleOnly, { velocity: { x: 0, y: -1 } })).toMatchObject({
			moving: true,
			clip: 'idle',
			issueKey: 'walk:all'
		});
		const project = fixture(['south'], ['walk']);
		const a = buildPresentation(project),
			moving = resolveLive(a, { velocity: { x: 0, y: -1 } });
		const stopped = resolveLive(a, { velocity: { x: 0, y: 0 }, previous: moving });
		expect(stopped).toMatchObject({
			moving: false,
			kind: 'still',
			direction: 'south',
			clip: 'walk',
			cell: 0,
			issueKey: 'idle:all'
		});
		const rendered = renderPresentation(a, { head: 'hat' }, stopped);
		expect(rendered.hiddenItems).toEqual([]);
		expect([rendered.image?.data[0], rendered.image?.data[4]]).toEqual([40, 90]);
		expect(
			resolveLive(buildPresentation(fixture(['south'], ['default', 'idle'])), {
				velocity: { x: 0, y: 0 }
			})
		).toMatchObject({ kind: 'animation', clip: 'idle', issue: null });
		expect(
			resolveLive(buildPresentation(fixture(['south'], ['default', 'walk'])), {
				velocity: { x: 0, y: 0 }
			})
		).toMatchObject({ kind: 'animation', clip: 'default', issue: null });
	});

	test('Preview preserves requested clip and exact declared facing across gaps and never substitutes another direction', () => {
		const project = fixture(['south', 'north'], ['walk', 'default']);
		delete project.manifest.items[0].layers[0].cells!.walk.north;
		let a = buildPresentation(project);
		expect(resolvePreview(a, { clip: 'walk', direction: 'north' })).toMatchObject({
			requestedClip: 'walk',
			intendedDirection: 'north',
			direction: 'north',
			kind: 'still',
			clip: 'default'
		});
		delete project.manifest.items[0].layers[0].cells!.default.north;
		a = buildPresentation(project);
		expect(resolvePreview(a, { clip: 'walk', direction: 'north' })).toMatchObject({
			requestedClip: 'walk',
			intendedDirection: 'north',
			direction: null,
			kind: 'unavailable'
		});
		expect(resolvePreview(a, { clip: 'walk', direction: 'south' }).kind).toBe('animation');
	});

	test('short playlists, missing referenced image blobs, and invalid cells never certify animation coverage', () => {
		const project = fixture(['south'], ['walk']);
		project.manifest.items[0].layers[0].cells!.walk.south = [bodyHash];
		let a = buildPresentation(project);
		expect(a.animations.get('walk')?.size).toBe(0);
		expect(resolveLive(a, { velocity: { x: 0, y: -1 } }).kind).toBe('still');
		project.manifest.items[0].layers[0].cells!.walk.south = [bodyHash, 'sha256:absent'];
		a = buildPresentation(project);
		expect(a.animations.get('walk')?.size).toBe(0);
		project.manifest.rig.animations[0].frames[1].cell = 8;
		expect(buildPresentation(project).animations.get('walk')?.size).toBe(0);
		project.images.delete(bodyHash);
		expect(resolveLive(buildPresentation(project), { velocity: moving }).kind).toBe('unavailable');
	});

	test('authorized mirrors resolve resources and coverage, while cycles terminate without invented artwork', () => {
		const project = fixture(['east', 'west'], ['walk']);
		project.manifest.rig.directions[1].mirrorOf = 'east';
		delete project.manifest.items[0].layers[0].cells!.walk.west;
		let a = buildPresentation(project);
		const west = resolveLive(a, { velocity: { x: -1, y: 0 } });
		expect(west).toMatchObject({ direction: 'west', kind: 'animation', issue: null });
		expect(renderPresentation(a, {}, west).image?.data[4]).toBe(40);
		delete project.manifest.items[0].layers[0].cells!.walk.east;
		project.manifest.rig.directions[0].mirrorOf = 'west';
		a = buildPresentation(project);
		expect(a.metadataIssues).toContain('Cyclic mirror: east');
		expect(resolveLive(a, { velocity: { x: -1, y: 0 } }).kind).toBe('unavailable');
		expect(renderPresentation(a, {}, resolveLive(a, { velocity: moving })).image).toBeNull();
	});

	test('phase carries across facing and timeline durations while export-only once choices keep previewing in a loop', () => {
		const project = fixture(['south', 'east']);
		project.manifest.rig.animations[0].loop = false;
		const a = buildPresentation(project);
		const south = resolvePreview(a, { clip: 'walk', direction: 'south' });
		let clock = advancePlayback(south, null, 500);
		expect(clock.cell).toBe(0);
		clock = advancePlayback(south, clock, 150);
		expect(clock.cell).toBe(1);
		const east = resolvePreview(a, { clip: 'walk', direction: 'east' });
		const stretched = {
			...east,
			sequence: {
				...east.sequence!,
				duration: 600,
				frames: [
					{ cell: 1, ms: 200 },
					{ cell: 0, ms: 400 }
				]
			}
		};
		const carried = advancePlayback(stretched, clock, 0);
		expect(carried).toMatchObject({ elapsedMs: 300, cell: 0 });
		expect(
			advancePlayback(resolvePreview(a, { clip: 'idle', direction: 'south' }), carried, 0).elapsedMs
		).toBe(0);
		expect(advancePlayback(south, advancePlayback(south, null, 0), 9999)).toMatchObject({
			elapsedMs: 99,
			cell: 0
		});
		const live = resolveLive(a, { velocity: moving });
		expect(advancePlayback(live, advancePlayback(live, null, 0), 9999)).toMatchObject({
			elapsedMs: 99,
			cell: 0
		});
	});

	test('half-strength analog movement advances both ground travel and walking gait by half without changing full keyboard speed', () => {
		const a = buildPresentation(fixture());
		const sample = (velocity: { x: number; y: number }, rate = 1) => {
			const p = resolveLive(a, { velocity });
			let clock = advancePlayback(p, null, 0),
				position = { x: 0, y: 0 },
				camera = { x: 0, y: 0 };
			for (let i = 0; i < 4; i++) {
				({ position, camera } = integrateMovement(position, camera, velocity, 0.05, 100 * rate));
				clock = advancePlayback(p, clock, livePlaybackDelta(p, velocity, 50, rate));
			}
			return { distance: Math.hypot(position.x, position.y), clock };
		};
		const stick = new Joystick({ axis: 'xy', travel: 40, deadZone: 0, follow: false });
		stick.begin(1, { x: 0, y: 0 });
		const full = sample(stick.move(1, { x: 40, y: 0 }).value),
			half = sample(stick.move(1, { x: 20, y: 0 }).value);
		expect(full.distance).toBe(20);
		expect(full.clock).toMatchObject({ elapsedMs: 200, cell: 1 });
		expect(half.distance).toBe(10);
		expect(half.clock).toMatchObject({ elapsedMs: 100, cell: 1 });
		for (const keys of [['d'], ['w', 'd']]) {
			const keyboard = sample(keyboardVector(new Set(keys)));
			expect(keyboard.distance).toBeCloseTo(full.distance);
			expect(keyboard.clock.elapsedMs).toBeCloseTo(full.clock.elapsedMs);
		}
		const side = sample({ x: 1, y: 0 }, 0.5);
		expect(side.distance).toBeCloseTo(full.distance * 0.5);
		expect(side.clock.elapsedMs).toBeCloseTo(full.clock.elapsedMs * 0.5);
		expect(
			livePlaybackDelta(resolveLive(a, { velocity: { x: 0, y: 0 } }), { x: 0, y: 0 }, 100, 0.5)
		).toBe(100);
	});

	test('analog changes carry walking phase while stop, resume, preview and nonlocomotion fallbacks keep their timing contracts', () => {
		const a = buildPresentation(fixture()),
			full = { x: 1, y: 0 },
			half = { x: 0.5, y: 0 };
		const walk = resolveLive(a, { velocity: full });
		let clock = advancePlayback(
			walk,
			advancePlayback(walk, null, 0),
			livePlaybackDelta(walk, full, 50)
		);
		const slower = resolveLive(a, { velocity: half, previous: walk });
		clock = advancePlayback(slower, clock, livePlaybackDelta(slower, half, 50));
		expect(clock.elapsedMs).toBe(75);
		const facing = resolveLive(a, { velocity: { x: 0, y: 0.5 }, previous: slower });
		clock = advancePlayback(facing, clock, livePlaybackDelta(facing, { x: 0, y: 0.5 }, 50));
		expect(clock.elapsedMs).toBe(100);
		const idle = resolveLive(a, { velocity: { x: 0, y: 0 }, previous: facing });
		clock = advancePlayback(idle, clock, livePlaybackDelta(idle, { x: 0, y: 0 }, 50));
		expect(clock.elapsedMs).toBe(0);
		clock = advancePlayback(idle, clock, livePlaybackDelta(idle, { x: 0, y: 0 }, 50));
		expect(clock.elapsedMs).toBe(50);
		clock = advancePlayback(walk, clock, livePlaybackDelta(walk, full, 50));
		expect(clock.elapsedMs).toBe(0);
		const fallback = resolveLive(buildPresentation(fixture(['east'], ['idle'])), {
			velocity: half
		});
		expect(fallback).toMatchObject({ moving: true, clip: 'idle' });
		expect(livePlaybackDelta(fallback, half, 50)).toBe(50);
		expect(
			livePlaybackDelta(resolvePreview(a, { clip: 'walk', direction: 'east' }), half, 50)
		).toBe(50);
		const attack = resolvePreview(buildPresentation(fixture(['east'], ['slash'])), {
			clip: 'slash',
			direction: 'east'
		});
		expect(livePlaybackDelta(attack, half, 50)).toBe(50);
	});

	test('walking cadence clamps excessive strength and cannot advance on invalid input or invalid elapsed time', () => {
		const walk = resolveLive(buildPresentation(fixture()), { velocity: { x: 1, y: 0 } });
		expect(livePlaybackDelta(walk, { x: 2, y: 2 }, 50)).toBe(50);
		expect(livePlaybackDelta(walk, { x: 0, y: 0 }, 50)).toBe(0);
		for (const velocity of [
			{ x: NaN, y: 1 },
			{ x: Infinity, y: 0 }
		])
			expect(livePlaybackDelta(walk, velocity, 50)).toBe(0);
		for (const dt of [-10, NaN, Infinity])
			expect(livePlaybackDelta(walk, { x: 0.5, y: 0 }, dt)).toBe(0);
	});

	test('pending loading suppresses missing coverage diagnostics', () => {
		const a = buildPresentation(fixture(['south'], []), { loading: true });
		expect(resolveLive(a, { velocity: moving })).toMatchObject({
			kind: 'unavailable',
			loading: true,
			issue: null,
			issueKey: null
		});
	});

	test('partial loading retains existing valid artwork until the requested sequence becomes available', () => {
		const project = fixture(['south', 'north']);
		const previous = resolveLive(buildPresentation(project), { velocity: { x: 0, y: -1 } });
		delete project.manifest.items[0].layers[0].cells!.walk.north;
		const a = buildPresentation(project, { loading: true });
		expect(resolveLive(a, { velocity: { x: 0, y: 1 }, previous })).toMatchObject({
			direction: 'south',
			clip: 'walk',
			intendedDirection: 'north',
			issue: null
		});
		expect(
			resolveLive(buildPresentation(project), { velocity: { x: 0, y: 1 }, previous })
		).toMatchObject({ direction: 'north', clip: 'idle', issueKey: 'walk:north' });
	});

	test('invalid input stops simulation presentation safely and reports an input issue', () => {
		const a = buildPresentation(fixture());
		expect(resolveLive(a, { velocity: { x: NaN, y: Infinity } })).toMatchObject({
			moving: false,
			clip: 'idle',
			issueKey: 'invalid-velocity'
		});
	});
});

describe('synchronized production equipment', () => {
	test('authored transparent cells are covered, incomplete sequences hide the entire item, and repair restores it', () => {
		const project = fixture(['south']);
		let a = buildPresentation(project),
			walk = resolvePreview(a, { clip: 'walk', direction: 'south' });
		expect(renderPresentation(a, { head: 'hat' }, walk, 0).image?.data[7]).toBe(255);
		expect(renderPresentation(a, { head: 'hat' }, walk, 1).hiddenItems).toEqual([]);
		delete project.manifest.items[1].layers[0].cells!.walk.south![1];
		a = buildPresentation(project);
		walk = resolvePreview(a, { clip: 'walk', direction: 'south' });
		const first = renderPresentation(a, { head: 'hat' }, walk, 0),
			second = renderPresentation(a, { head: 'hat' }, walk, 1);
		expect(first.hiddenItems.map((item) => item.id)).toEqual(['hat']);
		// Incomplete in every view this character has: no facing is named, since turning would not bring it back.
		expect(first.issue).toBe('1 item hidden — missing walk frames');
		expect(first.image?.data[7]).toBe(0);
		expect(first.issueKey).toBe(second.issueKey);
		expect(
			renderPresentation(
				a,
				{ head: 'hat' },
				resolvePreview(a, { clip: 'idle', direction: 'south' })
			).hiddenItems
		).toEqual([]);
		expect(project.manifest.items[1].id).toBe('hat');
	});

	test('explicit item coverage controls transparent cells and resolves authorized source-direction coverage', () => {
		const project = fixture(['south']);
		const hat = project.manifest.items[1];
		hat.coverage = ['walk/south/0'];
		let a = buildPresentation(project),
			result = resolvePreview(a, { clip: 'walk', direction: 'south' });
		expect(renderPresentation(a, { head: 'hat' }, result).hiddenItems).toHaveLength(1);
		hat.coverage.push('walk/south/1');
		a = buildPresentation(project);
		result = resolvePreview(a, { clip: 'walk', direction: 'south' });
		expect(renderPresentation(a, { head: 'hat' }, result).hiddenItems).toHaveLength(0);
	});

	test('outfit thumbnails use the current south composite and preserve production pivots and oversized layers', () => {
		const project = fixture(['south']);
		const big = makeImg(4, 3);
		big.data.set([123, 0, 0, 255], (1 * 4 + 3) * 4);
		project.images.set(gearHash, big);
		Object.assign(project.manifest.items[1].layers[0], {
			cell: { w: 4, h: 3 },
			pivot: { x: 2, y: 2 }
		});
		const a = buildPresentation(project),
			thumbnail = portraitStill(a);
		expect(thumbnail.kind).toBe('still');
		const dressed = renderPresentation(a, { head: 'hat' }, thumbnail),
			bare = renderPresentation(a, {}, thumbnail);
		expect(dressed.frame).toEqual({ w: 4, h: 3, x: 2, y: 2 });
		expect(dressed.image?.data[(1 * 4 + 3) * 4]).toBe(123);
		expect(bare.image?.data[(1 * 4 + 3) * 4]).toBe(0);
	});

	test('portrait thumbnails prefer the dressed Default pose over Idle and fall back when Default is missing', () => {
		const project = fixture(['south'], ['walk', 'idle', 'default']);
		const hat = project.manifest.items[1];
		hat.layers[0].cells!.default = { south: [gearHash, gearHash] };
		hat.coverage = ['default/south/0', 'default/south/1'];
		const assets = buildPresentation(project);
		const portrait = portraitStill(assets);
		expect(portrait).toMatchObject({ kind: 'still', clip: 'default', direction: 'south', cell: 0 });
		expect(renderPresentation(assets, { head: 'hat' }, portrait).image?.data[4]).toBe(90);
		delete project.manifest.items[0].layers[0].cells!.default;
		expect(portraitStill(buildPresentation(project)).clip).toBe('idle');
	});

	test('a character without a south view still gets a portrait, in its most front-facing view', () => {
		// A PixelLab side-scroller is drawn east and west only; its thumbnails used to come out empty.
		expect(portraitStill(buildPresentation(fixture(['east', 'west'])))).toMatchObject({
			kind: 'still',
			direction: 'east'
		});
		expect(portraitStill(buildPresentation(fixture(['north', 'west'])))).toMatchObject({
			kind: 'still',
			direction: 'west'
		});
	});

	test('a worn draft still generating a view shows as loading, never as a hidden or transparent item', () => {
		const project = fixture(['south', 'east', 'west'], ['walk']);
		project.manifest.rig.directions = [
			{ id: 'south' },
			{ id: 'east' },
			{ id: 'west', mirrorOf: 'east' }
		];
		// the draft's preview: south landed, east (and so the mirrored west) still on its way, its entries null
		project.manifest.items.push({
			id: 'sword',
			name: 'Sword',
			slot: 'head',
			prompt: '',
			baseHash: bodyHash,
			status: 'draft',
			mirror: 'flip',
			materials: [],
			provenance: [],
			layers: [
				{
					id: 'main',
					role: 'fg',
					z: 2,
					cells: { walk: { south: [gearHash, gearHash], east: [null, null] } }
				}
			],
			coverage: ['walk/south/0', 'walk/south/1'],
			pending: ['walk/east/0', 'walk/east/1']
		});
		const a = buildPresentation(project),
			at = (direction: DirectionName) =>
				renderPresentation(a, { head: 'sword' }, resolvePreview(a, { clip: 'walk', direction }));
		expect(at('south')).toMatchObject({ loading: null, hiddenItems: [], issue: null });
		expect(at('south').image?.data[4]).toBe(90);
		for (const direction of ['east', 'west'] as const) {
			expect(at(direction)).toMatchObject({
				loading: 'Sword loading — East',
				loadingItems: [{ name: 'Sword', directions: ['east'] }],
				hiddenItems: [],
				issue: null
			});
			expect(at(direction).image?.data[4]).toBe(0);
		}
		// the same gap after generating stopped is missing: hidden and reported, not drawn as authored transparency
		delete project.manifest.items.at(-1)!.pending;
		const done = buildPresentation(project),
			east = renderPresentation(
				done,
				{ head: 'sword' },
				resolvePreview(done, { clip: 'walk', direction: 'east' })
			);
		expect(east.loading).toBeNull();
		expect(east.hiddenItems.map((item) => item.id)).toEqual(['sword']);
		expect(east.issue).toBe('1 item hidden — missing walk / East frames'); // south has it
	});
});

test('moving actions require the selected walk and same-facing grounded locomotion', () => {
	const a = buildPresentation(fixture(['south', 'east'], ['walk', 'slash']));
	const walk = resolveLive(a, { velocity: { x: 1, y: 0 } });
	const east = resolvePreview(a, { clip: 'slash', direction: 'east' });
	const south = resolvePreview(a, { clip: 'slash', direction: 'south' });
	expect(liveActionFallback(true, true, false, walk, east, 'walk')).toBeNull();
	expect(liveActionFallback(true, true, false, walk, south, 'walk')).toBe('direction');
	expect(liveActionFallback(false, true, false, walk, east, 'walk')).toBe('disabled');
	expect(liveActionFallback(true, false, false, walk, east, 'walk')).toBe('airborne');
	expect(liveActionFallback(true, true, true, walk, east, 'walk')).toBe('mounted');
	expect(liveActionFallback(true, true, false, walk, east, 'run')).toBe('not-walking');
});

test('a rider retains westward intent at rest after a south-facing attack', () => {
	const project = fixture(['south', 'west'], ['default', 'ride', 'slash']);
	project.manifest.items[0].layers[0].cells!.ride = { south: [bodyHash, bodyHash] };
	project.manifest.items[0].layers[0].cells!.default = { south: [bodyHash, bodyHash] };
	const a = buildPresentation(project);
	const riding = resolveLive(a, { velocity: { x: -1, y: 0 }, riding: true });
	const attack = resolvePreview(a, { clip: 'slash', direction: 'south' });
	expect(riding.intendedDirection).toBe('west');
	expect(riding.direction).toBe('south');
	expect(attack.direction).toBe('south');
	const retained = resolveLive(a, { velocity: { x: 0, y: 0 }, riding: true, previous: riding });
	expect(retained.intendedDirection).toBe('west');
});
