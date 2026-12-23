// Preview's facing lineup: on a wide stage the selected facing stands beside other facings of the same character,
// all at one shared whole-pixel scale, so an outfit can be judged from several sides at once.
import type { DirectionName } from '../../lib/rig/rig.ts';
import type { Frame } from '../../lib/compose/compose.ts';
import { PAIRS } from '../characterConfig.ts';
import { actorScale, snapActorScale } from './bounds.ts';

/** Which facings join the selected one, best first: front and back, then the east side. West-side facings are
 * usually mirrors of their east twins, so they come last, and a facing never stands beside its own twin. */
const PICK: DirectionName[] = [
	'south',
	'north',
	'east',
	'south-east',
	'north-east',
	'west',
	'south-west',
	'north-west'
];
/** Turnaround order, front to back; a west-side facing takes its twin's place. */
const ROW: DirectionName[] = [
	'south',
	'south-east',
	'south-west',
	'east',
	'west',
	'north-east',
	'north-west',
	'north'
];
export const MAX_FACINGS = 5;
/** A lineup is only worth it while every facing keeps at least this share of the single facing's scale. */
export const MIN_SHARE = 0.5;
/** Nor below 2 screen pixels per sprite pixel, where pixel art stops reading on small screens. */
const MIN_SCALE = 2;
/** Space between neighbors, as a share of the body's width. */
const GAP = 0.25;
/** Clear space kept at each side of the stage. */
const MARGIN = 16;

/** Where the selected facing stands: the center of an odd row, left of center in an even one. */
export const focalSlot = (count: number) => Math.floor((count - 1) / 2);

const twin = (d: DirectionName) => PAIRS.find((p) => p.includes(d))?.find((v) => v !== d);

/** Up to `count` facings left to right, always including `selected`; never a facing with its horizontal twin.
 * The turnaround is rotated so the selected facing stands at the focal slot (`focalSlot`), the others continuing
 * around it in turnaround order: selecting a neighbor turns the row like a turntable. */
export function pickFacings(
	available: readonly DirectionName[],
	selected: DirectionName,
	count: number
): DirectionName[] {
	if (!available.includes(selected)) return [selected];
	const shown = [selected];
	for (const d of PICK) {
		if (shown.length >= count) break;
		const other = twin(d);
		if (available.includes(d) && !shown.includes(d) && !(other && shown.includes(other)))
			shown.push(d);
	}
	shown.sort((a, b) => ROW.indexOf(a) - ROW.indexOf(b));
	const turn = shown.indexOf(selected) - focalSlot(shown.length);
	return shown.map((_, i) => shown[(i + turn + shown.length) % shown.length]);
}

export interface Lineup {
	facings: DirectionName[];
	scale: number;
	/** Each facing's pivot, in px from the stage's feet point. */
	offsets: number[];
}

/** A side rail only changes width. Its open slots fit at both endpoints, so keep their order
 * and move directly between the endpoint scales. The world uses the continuous fit. */
export function slideLineup(open: Lineup, closed: Lineup, progress: number, dpr: number) {
	const fit = closed.scale + (open.scale - closed.scale) * progress;
	// Endpoint scales are already snapped. Multiplying a fractional-DPR fit again can fall just below its pixel.
	const scale = fit === open.scale || fit === closed.scale ? fit : snapActorScale(fit, dpr);
	return {
		fit,
		lineup:
			scale === open.scale || !open.scale
				? open
				: {
						facings: open.facings,
						scale,
						offsets: open.offsets.map(
							(offset) => Math.round((offset * scale * dpr) / open.scale) / dpr
						)
					}
	};
}

export function inspectionLineup(options: {
	available: readonly DirectionName[];
	selected: DirectionName;
	body: Frame;
	reach: Frame;
	scale: number;
}): Lineup {
	const { available, selected, body, reach, scale } = options;
	const facings = pickFacings(available, selected, MAX_FACINGS);
	const focal = facings.indexOf(selected);
	return {
		facings,
		scale,
		offsets: facings.map((_, index) => (index - focal) * (reach.w + body.w * GAP) * scale)
	};
}

/** How many facings fit and at what shared scale. Height fitting uses the bare body (`body`), as for a single
 * facing; widths use `reach`, the room any of the character's items can need (bounds.ts reachFrame), so no outfit
 * crosses a neighbor or the stage edge and equipping gear never resizes the lineup. */
export function planLineup(options: {
	available: readonly DirectionName[];
	selected: DirectionName;
	body: Frame;
	reach: Frame;
	room: { above: number; side: number; below: number };
	/** Stage width in px. */
	width: number;
	dpr?: number;
	/** A change in visible facings can remove companions, never resize the selected actor. */
	fixedScale?: number;
}): Lineup {
	const { available, selected, body, reach, room, dpr = 1 } = options;
	const single = options.fixedScale ?? actorScale(body, room, dpr),
		density = Math.max(1, dpr),
		width = Math.max(0, options.width - 2 * MARGIN);
	const alone = { facings: [selected], scale: single, offsets: [0] };
	// Only a stage with floor to spare beside the facing gets a lineup: when the width already limits the single
	// facing, the stage is full.
	const tall = Math.min(
		body.y > 0 ? room.above / body.y : Infinity,
		body.h > body.y ? room.below / (body.h - body.y) : Infinity
	);
	if (room.side / Math.max(1, body.x, body.w - body.x) < tall) return alone;
	const candidates = pickFacings(available, selected, MAX_FACINGS);
	for (let n = candidates.length; n >= 2; n--) {
		const centered = options.fixedScale !== undefined;
		const gap = body.w * GAP,
			fit =
				width /
				Math.max(
					1,
					(centered ? 2 * Math.floor(n / 2) : n - 1) * (reach.w + gap) +
						2 * Math.max(reach.x, reach.w - reach.x)
				),
			scale = Math.min(
				single,
				options.fixedScale === undefined ? snapActorScale(fit, density) : fit
			);
		if (options.fixedScale !== undefined && scale < single) continue;
		if (scale < Math.max(MIN_SCALE, MIN_SHARE * single)) continue;
		const facings = pickFacings(available, selected, n);
		return {
			facings,
			scale,
			offsets: facings.map(
				(_, index) =>
					Math.round(
						(index - (centered ? focalSlot(n) : (n - 1) / 2)) * (reach.w + gap) * scale * density
					) / density
			)
		};
	}
	return alone;
}
