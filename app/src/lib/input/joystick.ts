/** Screen coordinates in CSS pixels: x points right, y points down. */
export interface Point {
	readonly x: number;
	readonly y: number;
}
/** 'x' locks the stick to a horizontal track (side-scrolling). */
export type JoystickAxis = 'xy' | 'x';
/** Outer diameters of the base ring and the thumb, and the ring's stroke width. */
export interface JoystickSize {
	readonly base: number;
	readonly thumb: number;
	readonly stroke: number;
}
/**
 * A raised lane above a horizontal track: sliding the thumb up out of the track lifts it into the lane, which latches
 * `lifted` until it sinks back. The stick only reports the lift; what it does is the host's (Side-scroller jumps).
 * Only a deliberate rise climbs: over the last LIFT_PATH px of finger path, a rise at angle θ from horizontal climbs the
 * thumb by sin²θ of it and carries the whole track up by the rest, so a thumb's natural arc on a long sideways sweep
 * moves the track instead of lifting. Moving down re-baselines, and a finger past the lane carries the track up with it,
 * so letting go of a lift is always the same short way down. A stick that keeps its base at rest counts the climb from
 * there, so a press far enough above its rest lifts at once.
 */
export interface JoystickLift {
	/** Climb in CSS px that lifts; the lane is this deep. */
	readonly enter: number;
	/** Climb in CSS px below which a lift lets go and re-arms. */
	readonly exit: number;
}
/** Finger path in CSS px that a rise's direction is judged over, so fast and slow pointers behave the same. */
const LIFT_PATH = 10;
/** The longest finger step in CSS px the lift is worked out over; a longer pointer move is walked in steps this short. */
const LIFT_STEP = 1;
/** A climb this small is drawn as none, so the share of a thumb's arc that does climb (about 4 px over a full sweep,
 * undone by sweeping back down) never wobbles the thumb. */
const LIFT_SLACK = 6;
/**
 * Engine-agnostic stick logic; the host forwards pointer input and draws the snapshot however it likes. The two motion
 * flags combine into the classic types (JOYSTICK_TYPES) and their hybrids: a stick that rests in a corner, centers on
 * the press and then follows the finger is `{ rest, centerOnPress: true, follow: true }`.
 */
export interface JoystickOptions {
	readonly axis: JoystickAxis;
	/** Thumb-center throw in CSS pixels that gives full output. */
	readonly travel: number;
	/** Radial neutral zone in CSS pixels; output is rescaled so it still rises smoothly from zero. */
	readonly deadZone: number;
	/** Drag the base along when the finger passes full throw, so reversing never has to undo an overshoot. */
	readonly follow: boolean;
	/** Center the base on the press point, so a press starts at zero output. Off keeps the base at rest. Default on. */
	readonly centerOnPress?: boolean;
	/** Where the base waits while idle, and returns on release. Without one the stick shows only while pressed. */
	readonly rest?: Point | null;
	/** Distance from `rest` that accepts a press. Defaults to `travel` with a rest point; without one, anywhere. */
	readonly activationRadius?: number;
	/** A raised lane above an 'x' track (JoystickLift). */
	readonly lift?: JoystickLift;
}
export interface JoystickSnapshot {
	readonly pointerId: number | null;
	/** The base center: the rest point (or null) while idle, the press point or rest while pressed, moved by `follow`. */
	readonly origin: Point | null;
	/** Thumb-center displacement from the origin, clamped to a circle of radius `travel`; on a lifting track, y is the
	 *  drawn climb (negative, 0 to -enter). */
	readonly offset: Point;
	/** Analog output in screen space, magnitude 0 to 1. */
	readonly value: Point;
	/** The thumb is up in the lift lane (JoystickLift). */
	readonly lifted: boolean;
}

/** The reference VirtualJoystick's types, as flag presets. */
export const JOYSTICK_TYPES = {
	/** Centers on the press: the most intuitive for new players. */
	dynamic: { centerOnPress: true, follow: false },
	/** Stays where it is: the most precise for experienced players. */
	fixed: { centerOnPress: false, follow: false },
	/** A finger past the rim drags the stick along: fluid. */
	follow: { centerOnPress: false, follow: true }
} as const satisfies Record<string, Pick<JoystickOptions, 'centerOnPress' | 'follow'>>;

const ZERO: Point = Object.freeze({ x: 0, y: 0 });
export const IDLE: JoystickSnapshot = Object.freeze({
	pointerId: null,
	origin: null,
	offset: ZERO,
	value: ZERO,
	lifted: false
});
const finite = (p: Point) => Number.isFinite(p.x) && Number.isFinite(p.y);

/** At full throw the thumb's edge meets the inside of the ring, so the thumb never leaves its base. */
export const joystickTravel = (size: JoystickSize): number =>
	(size.base - size.thumb) / 2 - size.stroke;

/** One stick, driven by one pointer from press until it lifts. */
export class Joystick {
	readonly options: JoystickOptions;
	readonly #idle: JoystickSnapshot;
	#state: JoystickSnapshot;
	/** The lift's recent finger path, newest last, spanning about LIFT_PATH px. */
	#path: Point[] = [];

	constructor(options: JoystickOptions) {
		const { axis, travel, deadZone, rest, activationRadius, lift } = options;
		if (
			!Number.isFinite(travel) ||
			!Number.isFinite(deadZone) ||
			deadZone < 0 ||
			deadZone >= travel ||
			(rest && !finite(rest)) ||
			(activationRadius !== undefined && !(activationRadius >= 0)) ||
			(lift &&
				!(axis === 'x' && lift.exit > 0 && lift.enter > lift.exit && Number.isFinite(lift.enter)))
		)
			throw new RangeError(
				`Invalid joystick geometry: axis ${axis}, travel ${travel}, dead zone ${deadZone}, activation ${activationRadius}, lift ${lift?.enter}/${lift?.exit}`
			);
		this.options = { ...options };
		this.#idle = rest ? Object.freeze({ ...IDLE, origin: { x: rest.x, y: rest.y } }) : IDLE;
		this.#state = this.#idle;
	}

	get snapshot(): JoystickSnapshot {
		return this.#state;
	}
	get pressed(): boolean {
		return this.#state.pointerId !== null;
	}

	/** Whether a press here would take the stick: within the activation radius of its rest point. */
	contains(point: Point): boolean {
		const { rest, activationRadius, travel } = this.options;
		if (!finite(point)) return false;
		if (!rest) return true;
		const reach = activationRadius ?? travel;
		return Math.hypot(point.x - rest.x, point.y - rest.y) <= reach;
	}

	/** Takes the stick for this pointer, unless another pointer holds it or the press is outside its area. */
	begin(pointerId: number, point: Point): JoystickSnapshot {
		if (this.pressed || !this.contains(point)) return this.#state;
		const { rest, centerOnPress = true } = this.options;
		const origin = centerOnPress || !rest ? { x: point.x, y: point.y } : rest;
		this.#path = [{ x: point.x, y: point.y }];
		this.#state = { pointerId, origin, offset: ZERO, value: ZERO, lifted: false };
		// A stick that keeps its base gives output from the press itself, as if dragged there.
		return origin === rest ? this.move(pointerId, point) : this.#state;
	}

	move(pointerId: number, point: Point): JoystickSnapshot {
		const { origin } = this.#state;
		if (this.#state.pointerId !== pointerId || !origin) return this.#state;
		if (!finite(point)) return this.cancel();
		const { axis, travel, deadZone, follow, lift } = this.options;
		let dx = point.x - origin.x,
			dy = axis === 'x' ? 0 : point.y - origin.y;
		const length = Math.hypot(dx, dy);
		let next = origin;
		if (length > travel) {
			const keep = travel / length;
			if (follow) next = { x: origin.x + dx * (1 - keep), y: origin.y + dy * (1 - keep) };
			dx *= keep;
			dy *= keep;
		}
		const reach = Math.min(length, travel),
			strength = Math.max(0, (reach - deadZone) / (travel - deadZone));
		const value = strength > 0 ? { x: (dx / reach) * strength, y: (dy / reach) * strength } : ZERO;
		let lifted = false;
		if (lift) {
			// The climb is drawn, never output: a lifting track still only steers along x.
			const raised = this.#lift(lift, point, origin.y);
			next = { x: next.x, y: raised.base };
			dy = raised.drawn;
			lifted = raised.lifted;
		}
		this.#state = { pointerId, origin: next, offset: { x: dx, y: dy }, value, lifted };
		return this.#state;
	}

	/** The track's new center y, the drawn climb (negative) and the latch, for the finger at `point` (JoystickLift). */
	#lift({ enter, exit }: JoystickLift, point: Point, baseY: number) {
		const path = this.#path,
			from = path.at(-1) ?? point,
			// Walked in short steps, so one coarse pointer event splits its rise as finely as many small ones would.
			steps = Math.ceil(Math.hypot(point.x - from.x, point.y - from.y) / LIFT_STEP);
		let base = baseY;
		for (let step = 1; step <= steps; step++) {
			const before = path.at(-1)!,
				at = {
					x: from.x + ((point.x - from.x) * step) / steps,
					y: from.y + ((point.y - from.y) * step) / steps
				};
			path.push(at);
			let i = path.length - 1,
				length = 0;
			while (i > 0 && length < LIFT_PATH) {
				length += Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.y - path[i - 1]!.y);
				i--;
			}
			path.splice(0, i);
			// A finger back where it was 10 px of path ago (a reversal) has no direction: count the rise in full.
			const span = { x: at.x - path[0]!.x, y: at.y - path[0]!.y },
				squared = span.x ** 2 + span.y ** 2,
				vertical = squared ? span.y ** 2 / squared : 1;
			const rise = before.y - at.y;
			if (rise > 0) base -= rise * (1 - vertical);
			// Never below the finger (down re-baselines) and never more than the lane above it (the finger carries it).
			base = Math.min(Math.max(base, at.y), at.y + enter);
		}
		const climb = Math.max(0, base - point.y),
			lifted = this.#state.lifted ? climb >= exit : climb >= enter;
		return { base, drawn: lifted || climb >= LIFT_SLACK ? -climb : 0, lifted };
	}

	end(pointerId: number): JoystickSnapshot {
		return this.#state.pointerId === pointerId ? this.cancel() : this.#state;
	}

	/** Lets go: back at rest (or hidden) with zero output. */
	cancel(): JoystickSnapshot {
		this.#state = this.#idle;
		return this.#idle;
	}
}
