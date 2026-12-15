import { describe, expect, it } from 'vitest';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import type { RigAnimation } from '../../src/lib/rig/rig.ts';
import {
	backSeat,
	flightLift,
	frontRows,
	mountClips,
	saddleSeat
} from '../../src/studio/experience/characterMount.ts';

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
	it('keeps flight out of the ground clips and pairs a hover with a flight', () => {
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
			idle: ['hover-in-place', 'fly'],
			walk: ['fly', 'hover-in-place']
		});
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
});

describe('mount seat', () => {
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
		expect(backSeat(body)).toEqual({ x: 20, y: 21 });
		expect(backSeat(makeImg(4, 4))).toBeNull();
	});
});

describe('mount layering and flight', () => {
	it('puts the mount front over the rider only when facing the viewer', () => {
		expect(frontRows('south')).toBe('below-seat');
		expect(frontRows('north')).toBe('none');
		expect(frontRows('east')).toBe('none');
	});

	it('lifts a flying mount by a third of its height', () => {
		expect(flightLift(120)).toBe(40);
		expect(flightLift(6)).toBe(4);
	});
});
