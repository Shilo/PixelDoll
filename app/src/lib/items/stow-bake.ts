// Stowed look bake (docs/research/2026-12-07-weapon-holstering/upright/design.md): one whole, upright "master" of the held
// item, drawn alone by PixelLab, turned into each drawn facing's Standing cell for free. Seen from behind the item shows as
// drawn; from the front its far side (mirrored, mostly hidden by the body); in profile edge-on. It is placed on the back by
// the Standing keypoints (the body outline where the rig has none), and joint follow moves it in every other move. Pure:
// no PixelLab, storage or project types, so the research benches run it on their own bodies.
import { components } from '../image/chroma.ts';
import { makeImg, type Img } from '../image/png.ts';
import { opaqueBox } from '../rig/normalize.ts';
import type { DirectionName } from '../store/manifest.ts';

/** Placement constants, tuned on bench bodies A (48 px), B (80 px) and N (128 px class) in upright/phase2.md. */
export const STOW_BAKE = {
	/** Master's mean row span at or above this share of its height: a shield. Centered on the back and drawn outside other
	 *  stowed items (a shield's face points outward). The mean, not the widest row or the box: a 20 by 40 kite or tower
	 *  shield measures 0.34 to 0.5 and a round one 0.76, while a crossguard or an axe head widens only a few rows (every
	 *  phase 1 and 2 sword, axe and bow master: 0.09 to 0.19; their widest rows reach 0.4, a kite's 0.5). */
	wide: 0.25,
	/** A crossguard (hiltUp): rows wider than `guard` times the usual row, over at most `guardRows` of the length, centered
	 *  between these shares of it from the top when the hilt is down. */
	guard: 1.7,
	guardRows: 0.125,
	guardDown: [0.64, 0.9],
	/** How far the top end rises above the hand-side shoulder: this share of the item's length, at most `upMax` of the
	 *  body's height (a staff's top stays near the head instead of far above it). */
	up: 0.3,
	upMax: 0.15,
	/** Columns the top end sits outside the hand-side shoulder, clear of the head. */
	out: 1,
	/** Items longer than this share of the body's height lean, at most `maxTilt` degrees, until their height fits it
	 *  (staffs, greatswords). */
	long: 0.8,
	maxTilt: 50,
	/** Lowest row, as a share of the body's height, a hanging item's bottom end may reach (below the knees): an item that
	 *  would hang past it leans instead, so a default sword (0.75 to 0.8 of the body) no longer hangs to the ankles. */
	drop: 0.85,
	/** Smallest lean in degrees: a leaning item crosses the back from beside the head toward the far hip. Leaning from
	 *  the shoulder instead pushes the blade out past the body (phase 2 rebake). */
	lean: 30,
	/** Width of the edge-on (profile) view: this share of the item's length, at least 3 px. */
	edge: 0.12,
	/** A wide item from the side: its edge is this share of its length and sits just outside the body's back edge, so a
	 *  thin item strapped under it stays visible beside it. */
	wideEdge: 0.16,
	/** Diagonal views: a wide item sits this share of its width toward the back, away from the way the body faces. */
	turn: 0.08,
	/** Back joint: this share of the way from NECK to the hip midpoint (follow.ts BACK_SHARE). */
	back: 0.35,
	/** Joint-less rigs: the shoulders' and back joint's height below the top of the body, as a share of its height. */
	shoulderRow: 0.33,
	backRow: 0.43
} as const;

export interface Point {
	x: number;
	y: number;
}
/** One drawn facing: the body's Standing cell (rig cell) and its keypoints in rig-cell px, absent on a joint-less rig. */
export interface BakeFacing {
	body: Img;
	points?: Readonly<Record<string, Point | undefined>>;
}
export interface BakedFacing {
	/** The view drawn in this facing. */
	sprite: Img;
	/** Its top-left corner in rig-cell px. */
	at: Point;
}

const px = (im: Img, x: number, y: number) => (y * im.w + x) * 4;
const opaque = (im: Img, x: number, y: number) =>
	x >= 0 && y >= 0 && x < im.w && y < im.h && im.data[px(im, x, y) + 3] > 0;
export const isBack = (dir: DirectionName) => dir.startsWith('north');
export const isProfile = (dir: DirectionName) => dir === 'east' || dir === 'west';

export function flipH(im: Img): Img {
	const o = makeImg(im.w, im.h);
	for (let y = 0; y < im.h; y++)
		for (let x = 0; x < im.w; x++)
			o.data.set(im.data.subarray(px(im, x, y), px(im, x, y) + 4), px(o, im.w - 1 - x, y));
	return o;
}
/** The image cut to its opaque box (an empty image stays as it is). */
export function trim(im: Img): Img {
	const b = opaqueBox(im);
	if (!b) return im;
	const o = makeImg(b.x1 - b.x0 + 1, b.y1 - b.y0 + 1);
	for (let y = 0; y < o.h; y++)
		o.data.set(im.data.subarray(px(im, b.x0, b.y0 + y), px(im, b.x1 + 1, b.y0 + y)), y * o.w * 4);
	return o;
}
/** Nearest-neighbor resize: every pixel is a copy of a source pixel, so the palette stays exact. */
export function resize(im: Img, w: number, h: number): Img {
	const o = makeImg(w, h);
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			const s = px(im, Math.floor(((x + 0.5) * im.w) / w), Math.floor(((y + 0.5) * im.h) / h));
			o.data.set(im.data.subarray(s, s + 4), px(o, x, y));
		}
	return o;
}

/** When shrinking the extracted master, a thin stroke can fall between samples. Project its source pixels into
 *  still-empty cells only. Keep ordinary sampling for the reference panel so the request artwork stays unchanged. */
export function resizeMaster(im: Img, w: number, h: number): Img {
	const out = resize(im, w, h);
	if (w >= im.w && h >= im.h) return out;
	for (let y = 0; y < im.h; y++)
		for (let x = 0; x < im.w; x++) {
			const s = px(im, x, y);
			if (!im.data[s + 3]) continue;
			const dest = px(out, Math.floor(((x + 0.5) * w) / im.w), Math.floor(((y + 0.5) * h) / im.h));
			if (!out.data[dest + 3]) out.data.set(im.data.subarray(s, s + 4), dest);
		}
	return out;
}

const same = (im: Img, i: number, j: number) =>
	im.data[i] === im.data[j] &&
	im.data[i + 1] === im.data[j + 1] &&
	im.data[i + 2] === im.data[j + 2] &&
	im.data[i + 3] === im.data[j + 3];
/** Scale2x (EPX): the edge-aware 2x upscale RotSprite builds on. */
function scale2x(im: Img): Img {
	const o = makeImg(im.w * 2, im.h * 2);
	const at = (x: number, y: number) =>
		px(im, Math.max(0, Math.min(im.w - 1, x)), Math.max(0, Math.min(im.h - 1, y)));
	for (let y = 0; y < im.h; y++)
		for (let x = 0; x < im.w; x++) {
			const P = at(x, y),
				A = at(x, y - 1),
				B = at(x + 1, y),
				C = at(x - 1, y),
				D = at(x, y + 1);
			const quad = [
				same(im, C, A) && !same(im, C, D) && !same(im, A, B) ? A : P,
				same(im, A, B) && !same(im, A, C) && !same(im, B, D) ? B : P,
				same(im, D, C) && !same(im, D, B) && !same(im, C, A) ? C : P,
				same(im, B, D) && !same(im, B, A) && !same(im, D, C) ? D : P
			];
			quad.forEach((s, k) =>
				o.data.set(im.data.subarray(s, s + 4), px(o, 2 * x + (k & 1), 2 * y + (k >> 1)))
			);
		}
	return o;
}
/** RotSprite: turn by `deg` (clockwise on screen) at 8x after three Scale2x passes, sampled at each output pixel's center.
 *  Clean diagonal lines, and only the source's colors (recolor by material ramps still reaches every pixel). */
export function rotsprite(im: Img, deg: number): Img {
	const big = scale2x(scale2x(scale2x(im)));
	const r = (deg * Math.PI) / 180,
		cs = Math.cos(r),
		sn = Math.sin(r);
	const W = Math.ceil(Math.abs(im.w * cs) + Math.abs(im.h * sn)) + 2,
		H = Math.ceil(Math.abs(im.w * sn) + Math.abs(im.h * cs)) + 2;
	const o = makeImg(W, H);
	for (let y = 0; y < H; y++)
		for (let x = 0; x < W; x++) {
			const u = x + 0.5 - W / 2,
				v = y + 0.5 - H / 2;
			const bx = Math.floor((im.w / 2 + u * cs + v * sn) * 8),
				by = Math.floor((im.h / 2 - u * sn + v * cs) * 8);
			if (bx < 0 || by < 0 || bx >= big.w || by >= big.h) continue;
			const s = px(big, bx, by);
			if (big.data[s + 3]) o.data.set(big.data.subarray(s, s + 4), px(o, x, y));
		}
	return trim(o);
}
/** The item seen edge-on: each row keeps at most `width` of its outer pixels (its outline and rim from both ends), centered
 *  on the item's middle column. A flat item strapped to the back shows only its edge in profile; a rotation cannot make
 *  that view and a squash draws an oval face (phase 1). Rows already that narrow stay as they are. `rounded` narrows the two end
 *  rows, so a shield's edge has round corners instead of reading as a plank. */
export function edgeView(im: Img, width: number, rounded = false): Img {
	const o = makeImg(Math.min(im.w, width), im.h);
	for (let y = 0; y < im.h; y++) {
		const w = rounded && (y === 0 || y === im.h - 1) ? Math.max(1, o.w - 2) : o.w;
		const xs: number[] = [];
		for (let x = 0; x < im.w; x++) if (opaque(im, x, y)) xs.push(x);
		const keep =
			xs.length <= w
				? xs
				: [...xs.slice(0, Math.ceil(w / 2)), ...xs.slice(xs.length - Math.floor(w / 2))];
		const x0 = Math.floor((o.w - keep.length) / 2);
		keep.forEach((x, k) =>
			o.data.set(im.data.subarray(px(im, x, y), px(im, x, y) + 4), px(o, x0 + k, y))
		);
	}
	return o;
}

/** Whether a master is wide (a shield): its mean row span against its height. Centered on the back and outside other
 *  stowed items. */
export function isWide(master: Img): boolean {
	const box = opaqueBox(master);
	if (!box) return false;
	let sum = 0,
		rows = 0;
	for (let y = box.y0; y <= box.y1; y++) {
		const span = rowSpan(master, y);
		if (span) ((sum += span[1] - span[0] + 1), rows++);
	}
	return sum / rows >= STOW_BAKE.wide * (box.y1 - box.y0 + 1);
}
/** The master with its hilt up. PixelLab sometimes draws a sword the other way up, whatever the prompt says. Only a clear
 *  crossguard turns it half way round: one thin band much wider than every other row, about two thirds of the way down or
 *  lower, with a grip under it narrower than the blade above. Everything else stays as drawn, since a wrong turn is worse
 *  than a missed one: a wide end can be a head drawn down, or a cleaver's blade, a broad tip or a staff's foot drawn right. */
export function hiltUp(master: Img): Img {
	const spans = Array.from({ length: master.h }, (_, y) => {
		const span = rowSpan(master, y);
		return span ? span[1] - span[0] + 1 : 0;
	});
	const median = (rows: number[]) => [...rows].sort((a, b) => a - b)[rows.length >> 1] ?? 0;
	const wide = STOW_BAKE.guard * median(spans),
		first = spans.findIndex((span) => span > wide),
		end = spans.findLastIndex((span) => span > wide) + 1;
	const middle = (first + end) / 2 / master.h,
		[from, to] = STOW_BAKE.guardDown;
	if (
		first < 0 ||
		end - first > Math.max(3, STOW_BAKE.guardRows * master.h) ||
		middle < from ||
		middle > to ||
		median(spans.slice(end)) >= median(spans.slice(0, first))
	)
		return master;
	const o = makeImg(master.w, master.h);
	for (let y = 0; y < master.h; y++)
		for (let x = 0; x < master.w; x++)
			o.data.set(
				master.data.subarray(px(master, x, y), px(master, x, y) + 4),
				px(o, master.w - 1 - x, master.h - 1 - y)
			);
	return o;
}
/** The middle of the top row: the end that hangs at the shoulder. */
function topEnd(im: Img): Point {
	for (let y = 0; y < im.h; y++) {
		let lo = -1,
			hi = -1;
		for (let x = 0; x < im.w; x++)
			if (opaque(im, x, y)) {
				if (lo < 0) lo = x;
				hi = x;
			}
		if (lo >= 0) return { x: (lo + hi) / 2, y };
	}
	return { x: im.w / 2, y: 0 };
}
/** The body's opaque columns in row `y` (rig cell), or undefined when the row is empty. */
function rowSpan(body: Img, y: number): [number, number] | undefined {
	const row = Math.max(0, Math.min(body.h - 1, Math.round(y)));
	let lo = -1,
		hi = -1;
	for (let x = 0; x < body.w; x++)
		if (opaque(body, x, row)) {
			if (lo < 0) lo = x;
			hi = x;
		}
	return lo < 0 ? undefined : [lo, hi];
}

/**
 * The view and place of the master in each drawn facing. Height and lean are worked out once for every facing, from the
 * tallest body, so the item has one size and angle all around. `hand` names the shoulder the top end hangs behind;
 * mirrored facings are not passed (they flip their source, as the character's do).
 */
export function bakeStow(
	master: Img,
	hand: 'left' | 'right',
	facings: Partial<Record<DirectionName, BakeFacing>>
): Partial<Record<DirectionName, BakedFacing>> {
	const entries = Object.entries(facings) as [DirectionName, BakeFacing][];
	const boxes = entries.map(([, f]) => opaqueBox(f.body));
	const bodyH = Math.max(1, ...boxes.map((b) => (b ? b.y1 - b.y0 + 1 : 0)));
	const wide = isWide(master),
		length = master.h;
	const up = Math.min(STOW_BAKE.up * length, STOW_BAKE.upMax * bodyH);
	// Where each facing's body puts the item: its back joint and hand-side shoulder (the body outline on a joint-less rig).
	const places = entries.map(([, { body, points = {} }], k) => {
		const box = boxes[k];
		if (!box) return undefined;
		const h = box.y1 - box.y0 + 1;
		const neck = points.NECK,
			left = points['LEFT HIP'],
			right = points['RIGHT HIP'];
		const backY = box.y0 + STOW_BAKE.backRow * h,
			span = rowSpan(body, backY);
		const backPt =
			neck && left && right
				? {
						x: neck.x + STOW_BAKE.back * ((left.x + right.x) / 2 - neck.x),
						y: neck.y + STOW_BAKE.back * ((left.y + right.y) / 2 - neck.y)
					}
				: { x: span ? (span[0] + span[1] + 1) / 2 : (box.x0 + box.x1 + 1) / 2, y: backY };
		const shoulder = points[hand === 'right' ? 'RIGHT SHOULDER' : 'LEFT SHOULDER'];
		const shoulderY = shoulder?.y ?? box.y0 + STOW_BAKE.shoulderRow * h;
		// Height the item may hang from its top end down to the lowest row it may reach.
		const room = box.y0 + STOW_BAKE.drop * h - (shoulderY - up);
		return { box, backPt, shoulder, shoulderY, room };
	});
	// An item that would hang from the shoulder past the drop row in any facing (or is long) leans, centered on the back
	// joint, at least `lean` degrees and as far as a long item needs to fit: seen from behind, a right hand leans the top
	// right. One angle for every facing.
	const long = length > STOW_BAKE.long * bodyH;
	const leans = !wide && (long || places.some((p) => p && length > p.room));
	const tilt = leans
		? Math.min(
				STOW_BAKE.maxTilt,
				Math.max(
					STOW_BAKE.lean,
					long ? (Math.acos((STOW_BAKE.long * bodyH) / length) * 180) / Math.PI : 0
				)
			)
		: 0;
	const centered = wide || leans;
	const back = tilt ? rotsprite(master, hand === 'right' ? tilt : -tilt) : master;
	const edge = edgeView(
		master,
		Math.max(3, Math.round((wide ? STOW_BAKE.wideEdge : STOW_BAKE.edge) * length)),
		wide
	);
	const profile = tilt ? resize(edge, edge.w, Math.max(1, Math.round(back.h))) : edge;
	const out: Partial<Record<DirectionName, BakedFacing>> = {};
	for (const [k, [dir, { body }]] of entries.entries()) {
		const place = places[k];
		if (!place) continue;
		const { backPt, shoulder, shoulderY } = place;
		let sprite: Img, at: Point;
		if (isProfile(dir)) {
			// At the back's edge in the back joint's row (east faces right, so its back is the left edge): a thin item centered
			// on it, a wide one just outside it, where no other stowed item covers it.
			sprite = dir === 'east' ? profile : flipH(profile);
			const edgeSpan = rowSpan(body, backPt.y);
			const cx = edgeSpan ? (dir === 'east' ? edgeSpan[0] : edgeSpan[1] + 1) : backPt.x;
			// Round the middle column outward on both sides. An odd-width profile otherwise buries its
			// one-pixel shaft under the east-facing body, leaving only the wider ends visible.
			const outside = wide ? sprite.w : Math.ceil(sprite.w / 2);
			at = {
				x: Math.round(cx) + (dir === 'east' ? -outside : outside - sprite.w),
				y: Math.round(centered ? backPt.y - sprite.h / 2 : shoulderY - up)
			};
		} else {
			// Seen from behind the item shows as drawn; from the front its far side shows, mirrored.
			sprite = isBack(dir) ? back : flipH(back);
			if (centered) {
				const away = dir.endsWith('-east') ? -1 : dir.endsWith('-west') ? 1 : 0;
				at = {
					x: Math.round(backPt.x - sprite.w / 2 + (wide ? away * STOW_BAKE.turn * sprite.w : 0)),
					y: Math.round(backPt.y - sprite.h / 2)
				};
			} else {
				// The hand-side shoulder: its keypoint, else the body's edge on that side at shoulder height (from the front a
				// right shoulder is on the viewer's left).
				const onLeft = (hand === 'right') !== isBack(dir);
				const shoulderSpan = rowSpan(body, shoulderY);
				const sx =
					shoulder?.x ??
					(shoulderSpan ? (onLeft ? shoulderSpan[0] : shoulderSpan[1] + 1) : backPt.x);
				const side = Math.sign(sx - backPt.x) || (onLeft ? -1 : 1);
				const top = topEnd(sprite);
				at = {
					x: Math.round(sx + side * STOW_BAKE.out - top.x),
					y: Math.round(shoulderY - up - top.y)
				};
			}
		}
		out[dir] = { sprite, at };
	}
	return out;
}

/** How far the baked sprites stick out of the rig cell on any side (0 when every one fits). */
export function overhang(
	baked: Partial<Record<DirectionName, BakedFacing>>,
	cell: { w: number; h: number }
) {
	let n = 0;
	for (const f of Object.values(baked))
		if (f)
			n = Math.max(n, -f.at.x, -f.at.y, f.at.x + f.sprite.w - cell.w, f.at.y + f.sprite.h - cell.h);
	return Math.max(0, Math.ceil(n));
}

/** The master's parts: drop any part PixelLab left unchanged from the input (the reference panel kept as it was) and
 *  every part mostly inside the reference art's box (the reference panel lightly repainted, usually the largest part).
 *  With `overRef` those count too: the caller looks there when nothing was drawn beside them. Then keep the largest part
 *  and every part within `gap` px of it, so a pommel just off the grip stays and stray specks go. */
export function masterParts(out: Img, input: Img, gap = 4, overRef = false): Img {
	const mask = new Uint8Array(out.w * out.h);
	for (let p = 0; p < mask.length; p++) mask[p] = out.data[p * 4 + 3] >= 128 ? 1 : 0;
	const kept = (part: number[]) =>
		part.filter((p) => {
			const x = p % out.w,
				y = (p / out.w) | 0;
			if (x >= input.w || y >= input.h) return false;
			const i = p * 4,
				j = px(input, x, y);
			return (
				input.data[j + 3] && out.data.subarray(i, i + 3).every((v, c) => v === input.data[j + c])
			);
		}).length;
	const ref = opaqueBox(input);
	const inRef = (part: number[]) =>
		!!ref &&
		part.filter((p) => {
			const x = p % out.w,
				y = (p / out.w) | 0;
			return x >= ref.x0 && x <= ref.x1 && y >= ref.y0 && y <= ref.y1;
		}).length >=
			0.5 * part.length;
	const changed = components(mask, out.w, out.h).filter((part) => kept(part) < 0.8 * part.length);
	const parts = changed
		.filter((part) => overRef || !inRef(part))
		.sort((a, b) => b.length - a.length);
	const o = makeImg(out.w, out.h);
	if (!parts.length) return o;
	const chosen = [parts[0]];
	let rest = parts.slice(1);
	const near = (a: number[], b: number[]) =>
		a.some((p) =>
			b.some(
				(q) =>
					Math.max(
						Math.abs((p % out.w) - (q % out.w)),
						Math.abs(((p / out.w) | 0) - ((q / out.w) | 0))
					) <=
					gap + 1
			)
		);
	for (let grew = true; grew;) {
		grew = false;
		const next = rest.find((part) => chosen.some((c) => near(c, part)));
		if (next) {
			chosen.push(next);
			rest = rest.filter((part) => part !== next);
			grew = true;
		}
	}
	for (const part of chosen)
		for (const p of part) {
			o.data.set(out.data.subarray(p * 4, p * 4 + 3), p * 4);
			o.data[p * 4 + 3] = 255;
		}
	return o;
}

// ---------- master request ----------
/** Pro Flash edits: custom canvases from 32 to 256 px in 4 px steps (GET /pro-flash/capabilities, 2026-12-04). */
export const FLASH = { min: 32, max: 256, step: 4 } as const;
const ceil4 = (n: number) => Math.ceil(n / FLASH.step) * FLASH.step;
export interface MasterCanvas {
	w: number;
	h: number;
	/** Where the (scaled) held art sits in the left panel. */
	ref: Point;
	/** Held art scale on the canvas: below 1 only when the item is too long or too wide for a 256 px canvas (the master is
	 *  scaled back). */
	scale: number;
}
/** The two-panel canvas of the master call (phase 1 T1): the held art in the left panel, an empty right panel as tall as
 *  the item's full length. Both square while they fit; a long item keeps its square right panel and a left panel just
 *  wide enough for its art. The empty panel always keeps its full side: held art too wide for both is shown smaller (a
 *  bow or spear held across), rather than crowd out the panel the item is drawn in. */
export function masterLayout(ref: { w: number; h: number }): MasterCanvas {
	const length = Math.hypot(ref.w, ref.h) + 6;
	const fit = (scale: number) => {
		const w0 = Math.max(1, Math.round(ref.w * scale)),
			h0 = Math.max(1, Math.round(ref.h * scale));
		const side = Math.min(FLASH.max, Math.max(FLASH.min, ceil4(length * scale)));
		return { scale, w0, h0, side, left: 2 * side <= FLASH.max ? side : ceil4(w0 + 4) };
	};
	let f = fit(Math.min(1, (FLASH.max - FLASH.step) / length));
	while (f.left + f.side > FLASH.max) f = fit(f.scale * 0.97);
	return {
		w: f.left + f.side,
		h: f.side,
		ref: { x: Math.floor((f.left - f.w0) / 2), y: Math.floor((f.side - f.h0) / 2) },
		scale: f.scale
	};
}
export function masterCanvas(ref: Img, layout: MasterCanvas): Img {
	const art =
		layout.scale < 1
			? resize(
					ref,
					Math.max(1, Math.round(ref.w * layout.scale)),
					Math.max(1, Math.round(ref.h * layout.scale))
				)
			: ref;
	const o = makeImg(layout.w, layout.h);
	for (let y = 0; y < art.h; y++)
		o.data.set(
			art.data.subarray(y * art.w * 4, (y + 1) * art.w * 4),
			px(o, layout.ref.x, layout.ref.y + y)
		);
	return o;
}
/** The master prompt: the item's own words, upright the way each kind hangs strapped on a back (an axe head up reads as
 *  carried; head down reads as a tool on the belt, phase 2). */
export function masterPrompt(words: string): string {
	const text = words.trim().replace(/[.\s]+$/, '');
	const item = text.length > 300 ? text.slice(0, 300).replace(/\s+\S*$/, '') : text;
	return [
		`Two panels. The left panel shows this item as a character holds it: ${item}. The hand may hide part of its grip or handle.`,
		'In the empty right panel, draw that same item alone and whole, including any part the hand hid, standing straight up and down the way it hangs strapped on a back.',
		'The top end: a sword or dagger has its hilt at the top; an axe, hammer, mace, spear or staff has its head at the top and its handle pointing down; a bow stands on one tip; a shield stands upright with its front face toward the viewer.',
		'Keep the same length in pixels, the same colors, outline and shading.',
		'Draw nothing else: no hand, no character, no strap, no shadow, no background. Leave the left panel unchanged.'
	].join(' ');
}
