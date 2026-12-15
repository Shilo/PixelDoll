import type { Img } from '../image/png.ts';
import { LocalizedError } from '../message.ts';
import { FLOOR, normalize, opaqueBox } from '../rig/normalize.ts';

/** An imported picture on a w×h cell, never rescaled: a picture of that size stays where it is; any other has its visible
 *  pixels centered across, and either centered down ('center', gear) or standing FLOOR px above the cell's bottom ('floor',
 *  a body), as the character import places art. It is only a starting place: the drawing surface opens on it to line it
 *  up. Alpha is made binary, as every stored cell is. */
export function placeImage(src: Img, w: number, h: number, align: 'center' | 'floor'): Img {
	const box = opaqueBox(src);
	if (!box)
		throw new LocalizedError(
			'This image has no visible artwork. Choose a different file.',
			'reference.noArtwork'
		);
	if (src.w === w && src.h === h) return normalize(src, w, h, 128, h, 0, [0, 0]).img;
	const bw = box.x1 - box.x0 + 1,
		bh = box.y1 - box.y0 + 1;
	if (bw > w || bh > h)
		throw new LocalizedError(
			`This image is larger than the ${w}×${h} frame. Choose a smaller image.`,
			'drawing.error.tooLarge',
			{ width: w, height: h }
		);
	const x = Math.floor((w - bw) / 2) - box.x0;
	const y =
		align === 'floor' ? Math.max(0, h - FLOOR - bh) - box.y0 : Math.floor((h - bh) / 2) - box.y0;
	return normalize(src, w, h, 128, h, 0, [x, y]).img;
}
