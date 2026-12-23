// Dragging in Preview turns the character: a turntable on it, an orbit beside it.
import { describe, expect, it } from 'vitest';
import type { DirectionName } from '../../src/lib/rig/rig.ts';
import { DragTurn } from '../../src/studio/experience/dragTurn.ts';

const FOUR: DirectionName[] = ['south', 'east', 'north', 'west'];
const EIGHT: DirectionName[] = [...FOUR, 'south-east', 'north-east', 'north-west', 'south-west'];
/** Points on a circle around the origin; 0 degrees is below the character and 90 is to its right. */
const at = (degrees: number, radius = 200) => ({
	x: Math.sin((degrees * Math.PI) / 180) * radius,
	y: Math.cos((degrees * Math.PI) / 180) * radius
});
/** The facings a drag through these points passes, without repeats. */
function facings(turn: DragTurn<DirectionName>, points: { x: number; y: number }[], all = EIGHT) {
	const seen: DirectionName[] = [];
	for (const point of points) {
		const facing = turn.move(point, all);
		if (facing !== seen.at(-1)) seen.push(facing);
	}
	return seen;
}
const arc = (from: number, to: number) =>
	Array.from({ length: Math.abs(to - from) / 5 + 1 }, (_, i) =>
		at(from + i * 5 * Math.sign(to - from))
	);

describe('dragging beside the character', () => {
	it('leads it around in the direction of the drag, past a full circle', () => {
		const turn = new DragTurn<DirectionName>('south', at(0), { x: 0, y: 0 });
		expect(facings(turn, arc(0, 400))).toEqual([
			'south',
			'south-east',
			'east',
			'north-east',
			'north',
			'north-west',
			'west',
			'south-west',
			'south',
			'south-east'
		]);
	});
	it('turns by the change since the press, wherever the drag starts', () => {
		const turn = new DragTurn<DirectionName>('west', at(170), { x: 0, y: 0 });
		expect(turn.move(at(190), FOUR)).toBe('west');
		expect(turn.move(at(260), FOUR)).toBe('south');
		expect(turn.move(at(170), FOUR)).toBe('west');
	});
	it('waits while the pointer crosses the center, where a bearing means nothing', () => {
		const turn = new DragTurn<DirectionName>('south', at(0), { x: 0, y: 0 });
		expect(turn.move({ x: 3, y: -2 }, EIGHT)).toBe('south');
		expect(turn.move(at(5), EIGHT)).toBe('south');
	});
});

describe('dragging on the character', () => {
	it('spins it like a turntable, the front following the pointer', () => {
		const turn = () => new DragTurn<DirectionName>('south', { x: 0, y: 0 }, null);
		expect(turn().move({ x: 45, y: 300 }, EIGHT)).toBe('south-east');
		expect(turn().move({ x: -90, y: 0 }, FOUR)).toBe('west');
		expect(turn().move({ x: 180, y: 0 }, FOUR)).toBe('north');
	});
	it('holds a facing until the drag is clearly past the midpoint, so a shaky hand never flickers', () => {
		const turn = new DragTurn<DirectionName>('south', { x: 0, y: 0 }, null);
		expect(turn.move({ x: 26, y: 0 }, EIGHT)).toBe('south');
		expect(turn.move({ x: 29, y: 0 }, EIGHT)).toBe('south-east');
		expect(turn.move({ x: 20, y: 0 }, EIGHT)).toBe('south-east');
		expect(turn.move({ x: 16, y: 0 }, EIGHT)).toBe('south');
	});
	it('stops only at facings the character has', () => {
		const turn = new DragTurn<DirectionName>('south', { x: 0, y: 0 }, null);
		expect(
			facings(
				turn,
				[0, 60, 120, 180, 240, 300].map((x) => ({ x, y: 0 })),
				['south', 'east']
			)
		).toEqual(['south', 'east', 'south']);
	});
});
