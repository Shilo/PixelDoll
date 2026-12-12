// Where New character's unborn subject stands on Characters' stage. Pure, so unit tests can check it without a browser.
import type { Layout } from '../experience/geometry.ts';
import { ANGLES } from '../characterConfig.ts';
import type { DirectionName } from '../../lib/rig/rig.ts';

/** The mannequin is the demo's base body (public/fixtures/s2), its 48 px body canvas in each 64 px walk cell: south's first
 *  cell (row 0), east's (row 1) and north's (row 2). Its body canvas spans x 8 to 56 and y 16 to 64 of the cell, and
 *  its painted body the bottom 45 of those 48 rows. */
export const MANNEQUIN = {
	sheet: 'fixtures/s2/layers/body/base/main/walk.png',
	cell: 64,
	body: { x: 8, y: 16, size: 48 },
	painted: 45 / 48,
	rows: { south: 0, east: 1, north: 2 }
} as const;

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
}

/**
 * CSS px per art px for a subject whose painted body is `painted` art px tall: Characters draws every finished character's
 * painted standing body `hero` px tall (groundedThumb), whatever its size or frame, so the chosen body size changes pixel
 * density, not height. The mannequin's painted body is its share of the body canvas; a reference image takes the body's
 * scale, keeping its own size in art px; the made character is measured.
 */
export const paintedScale = (hero: number, painted: number) => hero / Math.max(1, painted);
export const bodyScale = (hero: number, body: number) =>
	paintedScale(hero, body * MANNEQUIN.painted);

/** The subject's art box, its bottom on the layout's feet, and its facing ring; on a sheet layout the ring stays above the
 *  sheet's top. */
export function unbornPlacement(
	g: Layout,
	scale: number,
	art: { width: number; height: number }
): UnbornPlacement {
	const width = art.width * scale,
		height = art.height * scale;
	const stageWidth = Math.max(0, g.stage.r - g.stage.l);
	// Just wider than the mannequin's arms, so the facing marks clear the body.
	const rx = Math.round(Math.min(stageWidth * 0.3, Math.max(48, Math.min(width, height) * 0.45)));
	const floor = g.sheetHeight ? Math.max(8, g.sheetTop - g.feet.y - 12) : Infinity;
	return {
		scale,
		left: g.feet.x - width / 2,
		top: g.feet.y - height,
		width,
		height,
		rx,
		ry: Math.min(Math.round(Math.max(14, rx * 0.2)), floor)
	};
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
