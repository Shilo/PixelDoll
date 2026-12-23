// Turning the Preview character with a drag. A press on the character spins it like a turntable; a press on the floor
// beside it leads it around, by the change of the pointer's bearing around the body since the press.
import { facingVector } from '../../lib/runtime/facing.js';
import { nearestDirection, type Vector } from './movement.ts';

type Point = { x: number; y: number };
/** On the character, one screen pixel turns it by a degree, so a phone's width is about a full turn. */
const RADIANS_PER_PX = Math.PI / 180;
/** The bearing swings wildly this close to the center, in px, so the turn waits there. A drag straight across it comes out
 *  facing the other way, as one around it does. */
const CENTER_PX = 12;
/** How far past the midpoint between two facings the turn goes before it changes, so a shaky hand never flickers. */
const STICKY = (5 * Math.PI) / 180;

/** Signed angle from `a` to `b`, the short way round. */
const between = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
/** Seen from above with the front toward the viewer: 0 is south, a quarter turn is east. */
const bearing = (v: Vector) => Math.atan2(v.x, -v.y);

export class DragTurn<T extends string> {
	#facing: T;
	#angle: number;
	#last: Point;
	#center: Point | null;

	/** `center` is the body's center for a press beside the character, null for a press on it. */
	constructor(facing: T, press: Point, center: Point | null) {
		this.#facing = facing;
		this.#angle = bearing(facingVector(facing) ?? { x: 0, y: -1 });
		this.#last = press;
		this.#center = center;
	}
	#around(p: Point) {
		const c = this.#center!;
		return { x: p.x - c.x, y: c.y - p.y };
	}
	/** Follows the pointer and returns the facing among `directions` the character has turned to. */
	move(point: Point, directions: readonly T[]): T {
		if (!this.#center) this.#angle += (point.x - this.#last.x) * RADIANS_PER_PX;
		else {
			const to = this.#around(point);
			if (Math.hypot(to.x, to.y) < CENTER_PX) return this.#facing;
			this.#angle += between(bearing(this.#around(this.#last)), bearing(to));
		}
		this.#last = point;
		const vector = { x: Math.sin(this.#angle), y: -Math.cos(this.#angle) };
		const next = nearestDirection(directions, vector, this.#facing);
		const off = (facing: T) =>
			Math.abs(between(this.#angle, bearing(facingVector(facing) ?? vector)));
		if (next && off(this.#facing) - off(next) > STICKY * 2) this.#facing = next;
		return this.#facing;
	}
}
