import {
	bakedFrame,
	cellImg,
	equipped,
	hiddenSlots,
	layerFrame,
	rigFrame,
	unionFrame,
	shownItems,
	type Frame
} from '../../lib/compose/compose.ts';
import { followView } from '../../lib/compose/follow.ts';
import { stowView } from '../../lib/compose/stow.ts';
import type { Img } from '../../lib/image/png.ts';
import { opaqueBox } from '../../lib/rig/normalize.ts';
import { DEFAULT_MOVE } from '../../lib/rig/rig.ts';
import type { DirectionName, Preset, Project } from '../../lib/store/manifest.ts';

interface Pixels {
	left: number;
	top: number;
	right: number;
	bottom: number;
}
// Images are immutable project assets. Replacing an image invalidates its entry
// naturally; palette copies have their own identities. Null means transparent.
const pixels = new WeakMap<Img, Pixels | null | false>();
export function paintedPixels(image: Img): Pixels | null | false {
	const cached = pixels.get(image);
	if (cached !== undefined) return cached;
	const { w, h, data } = image;
	if (
		!Number.isInteger(w) ||
		!Number.isInteger(h) ||
		w <= 0 ||
		h <= 0 ||
		!data ||
		data.length !== w * h * 4
	) {
		pixels.set(image, false);
		return false;
	}
	const box = opaqueBox({ w, h, data });
	const bounds = box ? { left: box.x0, top: box.y0, right: box.x1 + 1, bottom: box.y1 + 1 } : null;
	pixels.set(image, bounds);
	return bounds;
}
const validFrame = (frame: Frame): boolean =>
	Number.isInteger(frame.w) &&
	frame.w > 0 &&
	Number.isInteger(frame.h) &&
	frame.h > 0 &&
	Number.isFinite(frame.x) &&
	Number.isFinite(frame.y);

/** Stable painted union of every pose of the current visible outfit, including
 * original body rests. Frame.x/y locate the pivot within this union, exactly as
 * bakedFrame does. Use only for fitting; render/export still use the full frame.
 * With a direction, only that facing's poses count (a mirrored facing as its source, flipped).
 * Call on project/outfit changes, never once per animation frame. */
export function paintedFrame(
	project: Project,
	items: Preset['items'],
	direction?: DirectionName,
	timeline?: { clip: string; cells: readonly number[] },
	/** Held items count their stowed look, as the runtime's shownItems draws them while stowed. */
	stowed = false
): Frame {
	const m = project.manifest;
	const baked = bakedFrame(m),
		rig = rigFrame(m.rig);
	// If even the baked metadata is broken, keep a finite rig-sized fallback.
	const fallback = validFrame(baked)
		? baked
		: validFrame(rig)
			? rig
			: { w: 64, h: 64, x: 32, y: 64 };
	if (!validFrame(baked) || !validFrame(rig)) return fallback;
	const mirrored = !direction && m.rig.directions.some((d) => !!d.mirrorOf),
		source = direction && m.rig.directions.find((d) => d.id === direction)?.mirrorOf;
	const on = equipped(m, items),
		hidden = hiddenSlots(m, on);
	let left = Infinity,
		top = Infinity,
		right = -Infinity,
		bottom = -Infinity;
	function include(image: Img | undefined, frame: Frame, flip: boolean): boolean {
		if (!image || image.w !== frame.w || image.h !== frame.h || !validFrame(frame)) return false;
		const bounds = paintedPixels(image);
		if (bounds === false) return false;
		if (!bounds) return true;
		const x0 = flip
			? frame.w - bounds.right
			: mirrored
				? Math.min(bounds.left, frame.w - bounds.right)
				: bounds.left;
		const x1 = flip
			? frame.w - bounds.left
			: mirrored
				? Math.max(bounds.right, frame.w - bounds.left)
				: bounds.right;
		left = Math.min(left, x0 - frame.x);
		right = Math.max(right, x1 - frame.x);
		top = Math.min(top, bounds.top - frame.y);
		bottom = Math.max(bottom, bounds.bottom - frame.y);
		return true;
	}
	for (const item of shownItems(m, on, stowed)) {
		if (hidden.has(item.slot)) continue;
		if (!m.slots.some((slot) => slot.id === item.slot)) return fallback;
		for (const layer of item.layers) {
			const frame = layerFrame(m.rig, layer);
			if (!validFrame(frame)) return fallback;
			if (direction && timeline) {
				for (const cell of new Set(timeline.cells)) {
					const image = cellImg(project, layer, timeline.clip, direction, cell);
					if (image && !include(image, frame, false)) return fallback;
				}
				continue;
			}
			for (const directions of Object.values(layer.cells ?? {})) {
				if (!directions || typeof directions !== 'object' || Array.isArray(directions))
					return fallback;
				const own = direction && directions[direction],
					mirror = source && directions[source];
				const lists: [unknown, boolean][] = !direction
					? Object.values(directions).map((cells) => [cells, false])
					: own
						? [[own, false]]
						: mirror
							? [[mirror, true]]
							: [];
				for (const [cells, flip] of lists) {
					if (!Array.isArray(cells)) return fallback;
					for (const hash of cells) {
						if (hash === null) continue; // Authored transparent cell.
						if (
							typeof hash !== 'string' ||
							!include(
								project.layerImages?.get(layer)?.get(hash) ?? project.images.get(hash),
								frame,
								flip
							)
						)
							return fallback;
					}
				}
			}
		}
	}
	return Number.isFinite(left)
		? { w: right - left, h: bottom - top, x: left === 0 ? 0 : -left, y: top === 0 ? 0 : -top }
		: fallback;
}

/** Painted union of the bare body and every item the character owns, each worn alone: the room any outfit can
 * need. It does not depend on what is worn, so fitting by it never changes when gear is equipped. Call on project
 * changes, never once per animation frame. With a direction, only that facing counts. */
export function reachFrame(project: Project, direction?: DirectionName): Frame {
	let left = Infinity,
		top = Infinity,
		right = -Infinity,
		bottom = -Infinity;
	const include = (f: Frame) => {
		left = Math.min(left, -f.x);
		top = Math.min(top, -f.y);
		right = Math.max(right, f.w - f.x);
		bottom = Math.max(bottom, f.h - f.y);
	};
	include(paintedFrame(project, {}, direction));
	const m = project.manifest;
	for (const item of m.items)
		if (item.id !== m.rig.baseItem)
			include(paintedFrame(project, { [item.slot]: item.id }, direction));
	// A stowed look is one more way a held item is worn (Stow, R), and it can reach past the hand art.
	if (m.items.some((item) => item.stow)) {
		const stowed = stowView(followView(project));
		for (const item of m.items)
			if (item.stow)
				include(paintedFrame(stowed, { [item.slot]: item.id }, direction, undefined, true));
	}
	return { w: right - left, h: bottom - top, x: -left, y: -top };
}

export function framePosition(
	frame: Pick<Frame, 'x' | 'y'>,
	point: { x: number; y: number },
	scale: number,
	dpr = 1
) {
	return {
		x: Math.round((point.x - frame.x * scale) * dpr) / dpr,
		y: Math.round((point.y - frame.y * scale) * dpr) / dpr
	};
}

function measuredStandingFrame(project: Project, direction: DirectionName): Frame | null {
	const rig = project.manifest.rig;
	const mirror = rig.directions.find((entry) => entry.id === direction)?.mirrorOf;
	const authored = rig.rest?.[direction];
	const own = authored?.registrationOnly ? undefined : authored;
	const reference = own ?? (mirror ? rig.rest?.[mirror] : undefined);
	const source = reference && project.images.get(reference.image);
	const base = project.manifest.items.find(({ id }) => id === rig.baseItem)?.layers[0];
	const image = source ?? (base ? cellImg(project, base, DEFAULT_MOVE, direction, 0) : null);
	const pixels =
		image && image.w === rig.cell.w && image.h === rig.cell.h ? paintedPixels(image) : null;
	const flip = !!source && !own && !!mirror;
	return pixels
		? {
				w: pixels.right - pixels.left,
				h: pixels.bottom - pixels.top,
				x: rig.pivot.x - (flip ? rig.cell.w - pixels.right : pixels.left),
				y: rig.pivot.y - pixels.top
			}
		: null;
}

export function standingFrame(project: Project, direction: DirectionName, body?: Frame): Frame {
	return measuredStandingFrame(project, direction) ?? body ?? paintedFrame(project, {}, direction);
}

export function characterBodySize(project: Project): { w: number; h: number } | null {
	const { rig, items } = project.manifest;
	const base = items.find(({ id }) => id === rig.baseItem)?.layers[0];
	const directions = rig.directions.map(({ id }) => id);
	for (const direction of new Set<DirectionName>(['south', ...directions])) {
		const standing = measuredStandingFrame(project, direction);
		if (standing) return { w: standing.w, h: standing.h };
		if (!base) continue;
		for (const animation of rig.animations) {
			for (const { cell } of animation.frames) {
				const image = cellImg(project, base, animation.id, direction, cell);
				const bounds = image && paintedPixels(image);
				if (bounds) return { w: bounds.right - bounds.left, h: bounds.bottom - bounds.top };
			}
		}
	}
	return null;
}

export function previewBounds(project: Project) {
	const rig = project.manifest.rig;
	const bodies: Frame[] = [];
	const facings = new Map<
		DirectionName,
		{ x: number; y: number; standingHeight: number; reach: Frame }
	>();
	for (const direction of rig.directions) {
		const body = paintedFrame(project, {}, direction.id);
		const referenceFrame = standingFrame(project, direction.id, body);
		const x = referenceFrame.w / 2 - referenceFrame.x;
		const y = referenceFrame.h - referenceFrame.y;
		const reach = unionFrame([reachFrame(project, direction.id), referenceFrame]);
		facings.set(direction.id, {
			x,
			y,
			standingHeight: referenceFrame.h,
			reach: { ...reach, x: reach.x + x, y: reach.y + y }
		});
		const fitted = unionFrame([body, referenceFrame]);
		bodies.push({ ...fitted, x: fitted.x + x, y: fitted.y + y });
	}
	return {
		body: bodies.length ? unionFrame(bodies) : paintedFrame(project, {}),
		reach: facings.size
			? unionFrame([...facings.values()].map((facing) => facing.reach))
			: reachFrame(project),
		facings
	};
}

/** Fit the complete pivot-relative frame into the room around the feet: `above` the pivot (the hero's share of
 * the free stage height), `side` px each way from it and `below` it. Oversize gear and large imported sprites must
 * not cross controls. Prefer whole device pixels; a source larger than the room is minified with nearest-neighbor
 * sampling. */
export function actorScale(
	frame: { w: number; h: number; x: number; y: number },
	room: { above: number; side: number; below: number },
	dpr = 1
): number {
	const fit = Math.max(
		0,
		Math.min(
			room.side / Math.max(1, frame.x),
			room.side / Math.max(1, frame.w - frame.x),
			frame.y > 0 ? room.above / frame.y : Infinity,
			frame.h - frame.y > 0 ? room.below / (frame.h - frame.y) : Infinity
		)
	);
	return snapActorScale(fit, dpr);
}

/** Whole device pixels for magnified artwork, nearest-neighbor minification below one device pixel. */
export function snapActorScale(fit: number, dpr: number) {
	const density = Math.max(1, dpr);
	return fit * density < 1 ? fit : Math.floor(fit * density) / density;
}
