// Where New character's unborn subject stands on Characters' stage. Pure, so unit tests can check it without a browser.
import type { Layout } from '../experience/geometry.ts';
import { ANGLES } from '../characterConfig.ts';
import { guideHeight } from './sizeGuide.ts';
import type { DirectionName } from '../../lib/rig/rig.ts';
import { canvasLift } from '../../lib/rig/reframe.ts';
import { FLOOR } from '../../lib/rig/normalize.ts';

export interface UnbornPlacement {
	/** CSS px per art px: the painted body stands as tall as Characters draws every finished character's. */
	scale: number;
	/** The art's box, its bottom on the layout's feet. */
	left: number;
	top: number;
	width: number;
	height: number;
	/** The floor ring of facing marks around the feet. */
	rx: number;
	ry: number;
	/** First label or control below the ring, or the top of the sheet. */
	plateTop: number;
}

/**
 * CSS px per art px for a subject whose painted body is `painted` art px tall: Characters draws every finished character's
 * painted standing body `hero` px tall (groundedThumb), whatever its size or frame, so the chosen body size changes pixel
 * density, not height. The guide keeps headroom; a reference image takes the body's
 * scale, keeping its own size in art px; the made character is measured.
 */
export const paintedScale = (hero: number, painted: number) => hero / Math.max(1, painted);
export const bodyScale = (hero: number, body: number) => paintedScale(hero, body * guideHeight);

/** The subject's art box, its bottom on the layout's feet, and its facing ring; on a sheet layout the ring stays above the
 *  sheet's top. */
export function unbornPlacement(
	g: Layout,
	requestedScale: number,
	art: { width: number; height: number }
): UnbornPlacement {
	// A reference can outgrow the body after a preset change. Keep the whole image
	// visible without moving its feet or changing the source sent for generation.
	const halfWidth = Math.min(g.feet.x - g.stage.l, g.stage.r - g.feet.x) - g.edge;
	const scale = Math.min(
		requestedScale,
		Math.max(0, g.feet.y - g.stage.t - 4) / art.height,
		Math.max(0, 2 * halfWidth) / art.width
	);
	const width = art.width * scale,
		height = art.height * scale;
	const stageWidth = Math.max(0, g.stage.r - g.stage.l);
	// Just wider than the silhouette's arms, so the facing marks clear the body.
	const rx = Math.round(Math.min(stageWidth * 0.3, Math.max(48, Math.min(width, height) * 0.45)));
	const floor = g.sheetHeight ? Math.max(8, g.sheetTop - g.feet.y - 12) : Infinity;
	const ry = Math.min(Math.round(Math.max(14, rx * 0.2)), floor);
	return {
		scale,
		left: g.feet.x - width / 2,
		top: g.feet.y - height,
		width,
		height,
		rx,
		ry,
		plateTop: g.sheet ? g.sheetTop : g.feet.y + ry + 14
	};
}

/** The measured frame must fit at the body's exact scale, clear of the header, panel and nameplate. */
export function guideFrame(g: Layout, fit: UnbornPlacement, body: number, frame: number) {
	if (frame < body) return;
	const size = frame * fit.scale;
	const left = (fit.width - size) / 2;
	const below = Math.min(FLOOR, frame - body) + canvasLift(body, frame);
	const top = fit.height + below * fit.scale - size;
	if (
		fit.top + top < g.stage.t + 4 ||
		fit.top + top + size > fit.plateTop - 4 ||
		fit.left + left < g.stage.l + g.edge ||
		fit.left + left + size > g.stage.r - g.edge
	)
		return;
	return { left, top, size };
}

/** A facing's place on the floor ring, from the feet: east to the right, south toward the viewer. */
export function facingMark(direction: DirectionName, rx: number, ry: number) {
	const angle = ((ANGLES[direction] - 90) * Math.PI) / 180;
	return {
		x: rx * Math.cos(angle),
		y: ry * Math.sin(angle),
		/** Degrees to point an outward mark, flattened like the ring. */
		rotate: (Math.atan2(Math.sin(angle) * (ry / rx), Math.cos(angle)) * 180) / Math.PI
	};
}
