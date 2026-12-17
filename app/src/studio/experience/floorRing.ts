import { ringRadius, ringRise, type Layout } from './geometry.ts';
import { floorFlatness } from './reflection.ts';

export const RING_GAP = 12;
export const RING_STROKE = 1.5;

export function floorRing(
	bodyWidth: number,
	standingHeight: number,
	scale: number,
	magnification: number,
	belowHorizon: number,
	focal: number,
	dpr: number
) {
	const rx = ringRadius(bodyWidth, scale, magnification);
	const ry = rx * floorFlatness(belowHorizon, focal);
	const rise =
		ringRise(standingHeight, scale * magnification, ry * magnification, dpr) / magnification;
	return { rx, ry, rise, stroke: RING_STROKE / magnification };
}

/** How far a lineup rises so the floor ring under its feet clears the playback bar. */
export function lineupLift(
	place: Pick<Layout, 'playbackTop' | 'feet'>,
	bodyWidth: number,
	scale: number,
	world: { eye: number; scale: number; focal: number },
	dpr: number
): number {
	const below =
		ringRadius(bodyWidth, scale) *
		floorFlatness(place.feet.y - world.eye, world.scale * world.focal);
	return Math.max(
		0,
		below + RING_STROKE / 2 + 1 / dpr + RING_GAP - (place.playbackTop - place.feet.y)
	);
}
