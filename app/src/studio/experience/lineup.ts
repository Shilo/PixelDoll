// Preview's facing lineup: on a wide stage the selected facing stands beside other facings of the same character,
// all at one shared whole-pixel scale, so an outfit can be judged from several sides at once.
import type { DirectionName } from '../../lib/rig/rig.ts';
import type { Frame } from '../../lib/compose/compose.ts';
import { PAIRS } from '../characterConfig.ts';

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
	const scale = closed.scale + (open.scale - closed.scale) * progress;
	if (scale === open.scale || !open.scale) return open;
	return {
		facings: open.facings,
		scale,
		offsets: open.offsets.map((offset) => Math.round((offset * scale * dpr) / open.scale) / dpr)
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

/** Keep the selected facing centered. Wider artwork consumes slots, never scale. */
export function planLineup(options: {
	available: readonly DirectionName[];
	selected: DirectionName;
	body: Frame;
	reach: Frame;
	/** Stage width in px. */
	width: number;
	dpr?: number;
	/** A change in visible facings can remove companions, never resize the selected actor. */
	fixedScale: number;
}): Lineup {
	const { available, selected, body, reach, fixedScale: scale, dpr = 1 } = options;
	const density = Math.max(1, dpr);
	const half = options.width / 2 - MARGIN;
	const stride = (reach.w + body.w * GAP) * scale;
	const candidates = pickFacings(available, selected, MAX_FACINGS);
	for (let n = candidates.length; n >= 2; n--) {
		const facings = pickFacings(available, selected, n);
		const offsets = facings.map(
			(_, index) => Math.round((index - focalSlot(n)) * stride * density) / density
		);
		if (
			offsets[0] - reach.x * scale >= -half &&
			offsets[n - 1] + (reach.w - reach.x) * scale <= half
		)
			return { facings, scale, offsets };
	}
	return { facings: [selected], scale, offsets: [0] };
}
