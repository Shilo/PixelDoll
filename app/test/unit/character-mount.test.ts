import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import { loadFixture } from '../../src/lib/compose/fixture.ts';
import type { RigAnimation } from '../../src/lib/rig/rig.ts';
import {
	backSeat,
	characterMountView,
	flightLift,
	footFlight,
	mountAttackClip,
	mountClips,
	saddleItem,
	saddleSeat
} from '../../src/studio/experience/characterMount.ts';
import { previewBounds } from '../../src/studio/experience/bounds.ts';
import { NO_FLIGHT } from '../../src/studio/experience/liveRoles.ts';
import {
	MOUNT_MISSING_REASON,
	MOUNT_UNREADABLE_REASON,
	mountPlacement
} from '../../src/studio/experience/mountPlacement.ts';
import { setMountResolver } from '../../src/studio/experience/mountSource.ts';
import { buildPresentation, resolveLive } from '../../src/studio/experience/presentation.ts';

const clip = (id: string, extra: Partial<RigAnimation> = {}): RigAnimation => ({
	id,
	cells: 1,
	loop: true,
	frames: [{ cell: 0, ms: 100 }],
	...extra
});
const fill = (image: Img, x0: number, y0: number, x1: number, y1: number) => {
	for (let y = y0; y < y1; y++)
		for (let x = x0; x < x1; x++) image.data[(y * image.w + x) * 4 + 3] = 255;
};

describe('mountClips', () => {
	it('keeps flight out of the ground clips and flies with one clip, still or moving, the hover covering its gaps', () => {
		const clips = mountClips([
			clip('default'),
			clip('walk'),
			clip('flying', { kind: 'state' }),
			clip('fly', { name: 'Flap wings' }),
			clip('hover-in-place')
		]);
		expect(clips.ground.walk[0]).toBe('walk');
		expect(clips.ground.idle).not.toContain('fly');
		expect(clips.air).toEqual({
			idle: ['fly', 'hover-in-place'],
			walk: ['fly', 'hover-in-place']
		});
	});

	it('never travels on a flying attack or jump, nor counts one as flight', () => {
		const attack = clip('wing-attack'),
			kick = clip('move-2', { name: 'Flying kick' });
		expect(mountClips([clip('default'), attack, kick, clip('glide')]).air).toEqual({
			idle: ['glide', 'glide'],
			walk: ['glide', 'glide']
		});
		const grounded = mountClips([clip('default'), attack, kick]);
		expect(grounded.air).toBeNull();
		expect(grounded.ground.idle).not.toContain('wing-attack');
		expect(mountClips([clip('default'), clip('flying-bite')]).air).toBeNull();
	});

	it('walks with the clip chosen in the mount’s own Play settings', () => {
		const animations = [clip('default'), clip('walk'), clip('trot')];
		expect(mountClips(animations, { walk: 'trot' }).ground.walk[0]).toBe('trot');
	});

	it('flies with the only flight clip and reports no flight without one', () => {
		expect(mountClips([clip('default'), clip('soaring')]).air).toEqual({
			idle: ['soaring', 'soaring'],
			walk: ['soaring', 'soaring']
		});
		expect(mountClips([clip('default'), clip('walk'), clip('gallop')]).air).toBeNull();
	});

	it('flies with its chosen Fly clip whatever its name, hovering in place with it too', () => {
		const animations = [clip('default'), clip('walk'), clip('ascend'), clip('hover')];
		const clips = mountClips(animations, { fly: 'ascend' });
		expect(clips.fly).toEqual(['ascend', 'hover', 'idle', 'default']);
		expect(clips.air).toEqual({ idle: ['ascend', 'hover'], walk: ['ascend', 'hover'] });
		expect(clips.ground.walk).not.toContain('ascend');
		// Without a hover clip, nothing covers its gaps.
		expect(mountClips([clip('default'), clip('ascend')], { fly: 'ascend' }).air).toEqual({
			idle: ['ascend', 'ascend'],
			walk: ['ascend', 'ascend']
		});
		// A trashed choice flies with Automatic, as other roles do.
		expect(mountClips(animations, { fly: 'gone' }).air?.walk[0]).toBe('hover');
		// The chosen clip can still walk on the ground, by its id or by the mount's own Walk choice.
		expect(mountClips([clip('default'), clip('walk')], { fly: 'walk' }).ground.walk[0]).toBe(
			'walk'
		);
		const gallop = [clip('default'), clip('gallop'), clip('hover')];
		expect(mountClips(gallop, { walk: 'gallop', fly: 'gallop' }).ground.walk[0]).toBe('gallop');
		// Standing is a choice too: a mount without flight art flies upright.
		const upright = mountClips([clip('default'), clip('walk')], { fly: 'default' });
		expect(upright.air).toEqual({ idle: ['default', 'default'], walk: ['default', 'default'] });
		expect(upright.ground.walk[0]).toBe('walk');
	});

	it('lets any character fly on foot: its flight clips, then Idle, then Standing', () => {
		const fly = (ids: string[], roles?: Parameters<typeof footFlight>[1]) =>
			footFlight(
				ids.map((id) => clip(id)),
				roles
			);
		expect(fly(['default', 'walk', 'fly', 'hover'])).toBe('fly');
		expect(fly(['default', 'walk', 'breathing-idle'])).toBe('breathing-idle');
		expect(fly(['default', 'walk'])).toBe('default');
		// A trashed choice flies the same way; Don't fly does not.
		expect(fly(['default', 'walk'], { fly: 'gone' })).toBe('default');
		expect(fly(['default', 'walk', 'fly'], { fly: NO_FLIGHT })).toBeUndefined();
	});

	it('attacks with a chosen or named Attack, never one made from its walk', () => {
		const animations = [clip('default'), clip('walk'), clip('kick'), clip('bite')];
		expect(mountAttackClip(animations)).toBe('kick');
		expect(mountAttackClip(animations, { attack: 'bite' })).toBe('bite');
		expect(mountAttackClip(animations, { attack: 'gone' })).toBe('kick');
		expect(mountAttackClip(animations.slice(0, 2))).toBeUndefined();
		expect(mountAttackClip([clip('fly'), clip('leap'), clip('rear-up')])).toBe('rear-up');
	});

	it('stays on the ground when its Fly choice turns flight off, walking with flight-named clips', () => {
		const clips = mountClips([clip('default'), clip('wing-walk'), clip('fly')], { fly: NO_FLIGHT });
		expect(clips.air).toBeNull();
		expect(clips.ground.walk[0]).toBe('wing-walk');
	});
});

describe('mount seat', () => {
	it('takes the item in the Saddle category for the seat, before one that only talks about a saddle', () => {
		const item = (id: string, slot: string, name: string) => ({ id, slot, name, layers: [] });
		const project = {
			manifest: {
				rig: { baseItem: 'base' },
				slots: [],
				items: [
					item('blanket', 'back', 'saddle blanket'),
					item('bags', 'back', 'leather saddlebags'),
					item('howdah', 'saddle', 'wooden tower')
				]
			}
		} as unknown as Parameters<typeof saddleItem>[0];
		expect(saddleItem(project, { back: 'blanket', saddle: 'howdah' })?.id).toBe('howdah');
		expect(saddleItem(project, { back: 'blanket' })?.id).toBe('blanket');
		expect(saddleItem(project, { back: 'bags' })).toBeUndefined();
	});

	it('seats the rider on the middle of the saddle top', () => {
		const points = [];
		for (let x = 10; x < 20; x++) for (let y = 30; y < 34; y++) points.push({ x, y });
		// a raised cantle at the back must not lift the seat
		points.push({ x: 10, y: 26 }, { x: 10, y: 27 });
		expect(saddleSeat(points)).toEqual({ x: 15, y: 31 });
		expect(saddleSeat([{ x: 0, y: 0 }])).toBeNull();
	});

	it('uses the back, not a raised head or tail, without a saddle', () => {
		const body = makeImg(40, 40);
		fill(body, 5, 20, 35, 32); // torso
		fill(body, 30, 6, 36, 20); // head
		fill(body, 4, 10, 6, 20); // tail
		expect(backSeat(body, 20)).toEqual({ x: 20, height: 32 - 21 });
		// a pivot beside the drawing still finds the back
		expect(backSeat(body, 60)).toEqual({ x: 20, height: 32 - 21 });
		expect(backSeat(makeImg(4, 4), 2)).toBeNull();
	});
});

describe('mount layering and flight', () => {
	it('seats the rider steadily on the bundled Griffin, behind its head only when it faces the viewer', async () => {
		const project = await loadFixture((path) =>
			readFile(new URL(`../../public/fixtures/griffin/${path}`, import.meta.url))
		);
		const mount = {
			id: 'griffin',
			name: 'Griffin',
			project,
			items: { body: project.manifest.rig.baseItem }
		};
		const drawn = (image: Img) => image.data.some((value) => value > 0);
		for (const facing of ['south', 'east', 'north', 'west'] as const) {
			const seats = (moving: boolean, flying: boolean) => {
				const result = characterMountView(mount, facing, { moving, flying });
				if (!result.ok) throw new Error(result.reason);
				for (const { back, front } of result.view.frames) {
					expect(drawn(front)).toBe(facing === 'south');
					expect(drawn(back)).toBe(facing !== 'south');
				}
				return result.view.frames.map(({ seat }) => seat);
			};
			const [stood] = seats(false, false);
			// From behind, the head stands above the back: the rider sits on the back, not on the head (63).
			expect(stood.y).toBeGreaterThanOrEqual(78);
			// The head and tail cross the back while it walks north; the seat once followed them 28 px up.
			for (const { x, y } of seats(true, false)) {
				expect(x).toBe(stood.x);
				expect(Math.abs(y - stood.y)).toBeLessThanOrEqual(6);
			}
			// In the air it follows the body, never jumping between frames.
			const air = seats(true, true);
			air.forEach(({ y }, i) =>
				expect(Math.abs(y - air[(i + 1) % air.length].y)).toBeLessThanOrEqual(17)
			);
		}
	});

	it('keeps the seat where it was when a mount wears gear', async () => {
		const project = await loadFixture((path) =>
			readFile(new URL(`../../public/fixtures/s2/${path}`, import.meta.url))
		);
		const { rig, items } = project.manifest;
		const body = { body: rig.baseItem };
		const dressed = Object.fromEntries(
			items.filter(({ variantOf }) => !variantOf).map(({ slot, id }) => [slot, id])
		);
		const seats = (worn: Record<string, string>, facing: 'south' | 'east' | 'north') => {
			const result = characterMountView(
				{ id: 'rider', name: 'Adventurer', project, items: { ...worn, ...body } },
				facing,
				{ moving: true, flying: false }
			);
			if (!result.ok) throw new Error(result.reason);
			return result.view.frames.map(({ seat }) => seat);
		};
		for (const facing of ['south', 'east', 'north'] as const)
			expect(seats(dressed, facing)).toEqual(seats({}, facing));
	});

	it('puts the mount’s held gear away with its rider’s, without moving the seat', async () => {
		const project = await loadFixture((path) =>
			readFile(new URL(`../../public/fixtures/s2/${path}`, import.meta.url))
		);
		const { items, slots, rig } = project.manifest;
		const held = items.find((item) => {
			const slot = slots.find(({ id }) => id === item.slot);
			return !item.variantOf && slot?.class === 'held';
		})!;
		const mount = {
			id: 'rider',
			name: 'Adventurer',
			project,
			items: { body: rig.baseItem, [held.slot]: held.id }
		};
		const bare = { ...mount, items: { body: rig.baseItem } };
		const frames = (of: typeof mount | typeof bare, stowed: boolean) => {
			const result = characterMountView(of, 'east', { moving: true, flying: false, stowed });
			if (!result.ok) throw new Error(result.reason);
			return result.view.frames;
		};
		const art = (shown: ReturnType<typeof frames>) => shown.map(({ back }) => [...back.data]);
		expect(art(frames(mount, true))).not.toEqual(art(frames(mount, false)));
		expect(frames(mount, true).map(({ seat }) => seat)).toEqual(
			frames(mount, false).map(({ seat }) => seat)
		);
		expect(frames(bare, true).map(({ seat }) => seat)).toEqual(
			frames(mount, true).map(({ seat }) => seat)
		);
	});

	it('lifts a flying mount by a third of its standing height in every facing, however large its frame', async () => {
		expect(flightLift(120)).toBe(40);
		expect(flightLift(6)).toBe(4);
		const project = await loadFixture((path) =>
			readFile(new URL(`../../public/fixtures/griffin/${path}`, import.meta.url))
		);
		const mount = {
			id: 'griffin',
			name: 'Griffin',
			project,
			items: { body: project.manifest.rig.baseItem }
		};
		const lifts = (['south', 'east', 'north', 'west'] as const).map((facing) => {
			const result = characterMountView(mount, facing, { moving: true, flying: true });
			if (!result.ok) throw new Error(result.reason);
			return result.view.lift;
		});
		// It stands 56 px tall in a 152 px frame.
		expect(lifts).toEqual([19, 19, 19, 19]);
	});

	it('hovers in Idle toward a facing its chosen Fly clip has no art for, so turning never drops it', async () => {
		const project = await loadFixture((path) =>
			readFile(new URL(`../../public/fixtures/griffin/${path}`, import.meta.url))
		);
		const { rig, items } = project.manifest;
		rig.animations.push({ ...rig.animations.find(({ id }) => id === 'walk')!, id: 'ascend' });
		const body = items.find(({ id }) => id === rig.baseItem)!.layers[0];
		body.cells!.ascend = { north: body.cells!.walk.north };
		const mount = {
			id: 'griffin',
			name: 'Griffin',
			project,
			items: { body: rig.baseItem },
			roles: { fly: 'ascend' }
		};
		const views = (['north', 'south'] as const).map((facing) => {
			const result = characterMountView(mount, facing, { moving: true, flying: true });
			if (!result.ok) throw new Error(result.reason);
			const { clip, lift, standIn } = result.view;
			return { clip, lift, standIn };
		});
		expect(views[0]).toEqual({ clip: 'ascend', lift: 19 });
		// Marked, because an export has no flight to write there (mount-export.test.ts).
		expect(views[1]).toEqual({ clip: 'default', lift: 19, standIn: true });
	});
});

it('says why nothing carries the rider: a mount that is gone or unreadable', async () => {
	const griffin = await loadFixture((path) =>
		readFile(new URL(`../../public/fixtures/griffin/${path}`, import.meta.url))
	);
	const live = resolveLive(buildPresentation(griffin), {
		velocity: { x: 0, y: 0 },
		riding: true,
		defaultDirection: 'south',
		items: {}
	});
	const reason = () => {
		const place = mountPlacement(griffin, 'south', live, previewBounds(griffin));
		return place && !place.view && place.failure.reason;
	};
	griffin.manifest.rig.mount = { character: 'horse' };
	try {
		for (const [kind, text] of [
			['missing', MOUNT_MISSING_REASON],
			['unreadable', MOUNT_UNREADABLE_REASON]
		] as const) {
			setMountResolver(
				() => ({ kind }),
				() => 0
			);
			expect(reason()).toBe(text);
		}
	} finally {
		setMountResolver(
			() => ({ kind: 'loading' }),
			() => 0
		);
	}
});
