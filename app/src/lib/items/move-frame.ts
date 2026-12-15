import { layerFrame } from '../runtime/paperdoll.js';
import { type Img, makeImg } from '../image/png.ts';
import type { Rig } from '../rig/rig.ts';
import type { Item } from '../store/manifest.ts';
import { LocalizedError } from '../message.ts';

type Frame = ReturnType<typeof layerFrame>;

/** Symmetric margin that contains every saved layer around the body pivot. */
export function itemMovePaddingNeeded(rig: Rig, item: Pick<Item, 'layers'>) {
	return Math.max(
		0,
		...item.layers.flatMap((layer) => {
			const { w, h, x, y } = layerFrame(rig, layer);
			return [
				x - rig.pivot.x,
				y - rig.pivot.y,
				w - rig.cell.w - x + rig.pivot.x,
				h - rig.cell.h - y + rig.pivot.y
			];
		})
	);
}

export function itemMovePad(rig: Rig, item: Pick<Item, 'layers'>) {
	const available = Math.max(0, Math.floor((256 - Math.max(rig.cell.w, rig.cell.h)) / 2));
	return Math.min(available, itemMovePaddingNeeded(rig, item));
}

export function itemMoveFrame(
	rig: Rig,
	item: Pick<Item, 'layers'>,
	pad = itemMovePad(rig, item)
): Frame {
	return {
		w: rig.cell.w + 2 * pad,
		h: rig.cell.h + 2 * pad,
		x: rig.pivot.x + pad,
		y: rig.pivot.y + pad
	};
}

/** Copy raw RGBA at the same coordinates relative to the pivot. A smaller destination may discard transparent area. */
export function alignItemFrame(image: Img, from: Frame, to: Frame): Img {
	if (image.w !== from.w || image.h !== from.h)
		throw new Error('Artwork size differs from its saved frame.');
	const dx = to.x - from.x,
		dy = to.y - from.y;
	if (!Number.isInteger(dx) || !Number.isInteger(dy))
		throw new Error('The artwork cannot be aligned to whole pixels.');
	if (!dx && !dy && from.w === to.w && from.h === to.h) return image;
	const result = makeImg(to.w, to.h);
	for (let y = 0; y < image.h; y++) {
		for (let x = 0; x < image.w; x++) {
			const offset = (y * image.w + x) * 4,
				tx = x + dx,
				ty = y + dy;
			if (tx < 0 || tx >= to.w || ty < 0 || ty >= to.h) {
				if (image.data[offset + 3])
					throw new LocalizedError(
						'The animation canvas would cut painted pixels. Your saved artwork is intact and no item generation was requested.',
						'itemRoute.errors.canvasWouldCutArtwork'
					);
				continue;
			}
			result.data.set(image.data.subarray(offset, offset + 4), (ty * to.w + tx) * 4);
		}
	}
	return result;
}
