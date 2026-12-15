import { binaryAlpha, makeImg, type Img } from '../lib/image/png.ts';
import { png, routes } from '../lib/pixellab/routes.ts';
import { opaqueBox } from '../lib/rig/normalize.ts';
import { isHorizontalFacing, southDiagonal, type HorizontalFacing } from '../lib/rig/sideFacing.ts';
import type { RigDirection } from '../lib/rig/rig.ts';

export const ROTATION_FRAMES = 4;
// Every size in this set uses the four-frame minimum price verified for PixMiniMax.
const canvases = [32, 48, 64, 80, 96, 112, 128, 144, 160, 192, 224, 256];
export const FACING_ROTATION_GENS = 1;

export const sideRotationDirections = (directions: readonly RigDirection[]) =>
	directions.flatMap(({ id, mirrorOf }) => (!mirrorOf && isHorizontalFacing(id) ? [id] : []));

/** Keep the native pixel grid and bottom edge, even if the two returned canvases differ. */
export function rotationAnchors(first: Img, last: Img): [Img, Img] {
	const extent = Math.max(first.w, first.h, last.w, last.h);
	const size = canvases.find((n) => n >= extent);
	if (!size) throw new Error('Facing rotation anchors exceed the 256 px canvas.');
	const pad = (image: Img) => {
		if (image.w === size && image.h === size) return image;
		const padded = makeImg(size, size);
		const left = Math.floor((size - image.w) / 2);
		for (let y = 0; y < image.h; y++)
			padded.data.set(
				image.data.subarray(y * image.w * 4, (y + 1) * image.w * 4),
				((size - image.h + y) * size + left) * 4
			);
		return padded;
	};
	return [pad(first), pad(last)];
}

export function facingRotationRequest(
	direction: HorizontalFacing,
	first: string,
	last: string,
	seed?: number
) {
	const end = southDiagonal(direction).replace('-', '');
	return routes.animatePixminimax({
		first_frame: png(first),
		last_frame: png(last),
		description: `In one continuous shot, the view arcs evenly 45 degrees from the ${direction}-facing profile to the ${end}-facing three-quarter view. Only the viewing angle changes. The figurine holds the same standing pose. Keep the source pixel palette, camera elevation, scale, and feet pivot on the transparent canvas.`,
		frame_count: ROTATION_FRAMES,
		no_background: true,
		enhance_prompt: false,
		direction,
		view: 'side',
		subject_description: 'One pixel-art figurine',
		initial_pose: 'Standing still with feet planted',
		...(seed === undefined ? {} : { seed: seed & 0x7fffffff })
	});
}

/** A temporal midpoint is the nominal angle. Check the image before using it as a standing reference. */
export function rotationMidpoint(
	frames: readonly Img[],
	first: Img,
	last: Img,
	fits: (frame: Img) => boolean = () => true
): Img | undefined {
	if (frames.length !== ROTATION_FRAMES + 1) return undefined;
	const middle = ROTATION_FRAMES / 2;
	const usable = (frame: Img) => {
		const checked = checkedRotationFrame(frame, first, last);
		return checked && fits(checked) ? checked : undefined;
	};
	const midpoint = usable(frames[middle]);
	if (midpoint) return midpoint;
	// The video can ease into an anchor. If the temporal midpoint fails, compare only its interior neighbors.
	const neighbors = [frames[middle - 1], frames[middle + 1]]
		.map(usable)
		.filter((frame): frame is Img => !!frame);
	if (neighbors.length < 2) return neighbors[0];
	const width = (frame: Img) => {
		const box = opaqueBox(frame)!;
		return box.x1 - box.x0 + 1;
	};
	const desired = (width(first) + width(last)) / 2;
	return neighbors.sort((a, b) => Math.abs(width(a) - desired) - Math.abs(width(b) - desired))[0];
}

function checkedRotationFrame(frame: Img, first: Img, last: Img): Img | undefined {
	const candidate = binaryAlpha(frame);
	const startBox = opaqueBox(first),
		endBox = opaqueBox(last),
		box = opaqueBox(candidate);
	if (
		candidate.w !== first.w ||
		candidate.h !== first.h ||
		!startBox ||
		!endBox ||
		!box ||
		(box.x0 === 0 && startBox.x0 !== 0 && endBox.x0 !== 0) ||
		(box.y0 === 0 && startBox.y0 !== 0 && endBox.y0 !== 0) ||
		(box.x1 === candidate.w - 1 && startBox.x1 !== box.x1 && endBox.x1 !== box.x1) ||
		(box.y1 === candidate.h - 1 && startBox.y1 !== box.y1 && endBox.y1 !== box.y1)
	)
		return undefined;
	const slack = Math.max(2, Math.round(first.h * 0.06));
	const plausible = (actual: number, start: number, end: number) =>
		actual >= Math.min(start, end) - slack && actual <= Math.max(start, end) + slack;
	if (
		!plausible(box.x0, startBox.x0, endBox.x0) ||
		!plausible(box.x1, startBox.x1, endBox.x1) ||
		!plausible(box.y0, startBox.y0, endBox.y0) ||
		!plausible(box.y1, startBox.y1, endBox.y1)
	)
		return undefined;
	const startWidth = startBox.x1 - startBox.x0 + 1;
	const endWidth = endBox.x1 - endBox.x0 + 1;
	const width = box.x1 - box.x0 + 1;
	const widthDelta = Math.abs(startWidth - endWidth);
	if (
		widthDelta >= 4 &&
		(width <= Math.min(startWidth, endWidth) || width >= Math.max(startWidth, endWidth))
	)
		return undefined;
	const area = (image: Img) => {
		let count = 0;
		for (let i = 3; i < image.data.length; i += 4) if (image.data[i] >= 128) count++;
		return count;
	};
	const startArea = area(first);
	const endArea = area(last);
	const visibleArea = area(candidate);
	if (
		visibleArea < 0.75 * Math.min(startArea, endArea) ||
		visibleArea > 1.25 * Math.max(startArea, endArea)
	)
		return undefined;
	// Compare the silhouettes in their own bounds to reject a shifted or recolored endpoint.
	const silhouetteChanged = (anchor: Img, anchorBox: typeof box) => {
		const w = Math.max(width, anchorBox.x1 - anchorBox.x0 + 1);
		const h = Math.max(box.y1 - box.y0, anchorBox.y1 - anchorBox.y0) + 1;
		let differing = 0;
		let union = 0;
		for (let y = 0; y < h; y++)
			for (let x = 0; x < w; x++) {
				const ax = box.x0 + x,
					ay = box.y0 + y;
				const bx = anchorBox.x0 + x,
					by = anchorBox.y0 + y;
				const a =
					ax <= box.x1 && ay <= box.y1 && candidate.data[(ay * candidate.w + ax) * 4 + 3] > 0;
				const b =
					bx <= anchorBox.x1 &&
					by <= anchorBox.y1 &&
					anchor.data[(by * anchor.w + bx) * 4 + 3] >= 128;
				if (a || b) union++;
				if (a !== b) differing++;
			}
		return differing / union >= 0.025;
	};
	if (!silhouetteChanged(first, startBox) || !silhouetteChanged(last, endBox)) return undefined;
	const pixelsChanged = (anchor: Img) => {
		let changed = 0;
		let visible = 0;
		for (let i = 0; i < candidate.data.length; i += 4) {
			const a = candidate.data[i + 3] !== 0;
			const b = anchor.data[i + 3] >= 128;
			if (!a && !b) continue;
			visible++;
			if (
				a !== b ||
				candidate.data[i] !== anchor.data[i] ||
				candidate.data[i + 1] !== anchor.data[i + 1] ||
				candidate.data[i + 2] !== anchor.data[i + 2]
			)
				changed++;
		}
		return changed / visible;
	};
	return pixelsChanged(first) >= 0.025 && pixelsChanged(last) >= 0.025 ? candidate : undefined;
}
