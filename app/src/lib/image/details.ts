// Per-color presence of a reference's details in a frame: item G15 (items.ts) and body-move QA (rig/clips.ts).
import type { Img } from './png.ts';

export const colors = (im: Img) => {
	const s = new Set<number>();
	for (let i = 0; i < im.data.length; i += 4)
		if (im.data[i + 3]) s.add((im.data[i] << 16) | (im.data[i + 1] << 8) | im.data[i + 2]);
	return [...s];
};
export const cdist = (a: number, b: number) =>
	Math.max(
		Math.abs((a >> 16) - (b >> 16)),
		Math.abs(((a >> 8) & 255) - ((b >> 8) & 255)),
		Math.abs((a & 255) - (b & 255))
	);
/**
 * G15: a color of the dressed design that is gone from a posed frame (a lost or recolored emblem or buckle in its own color).
 * A presence test per color, not a placement match: a detail that shares any shade with other parts, a recolor into a nearby
 * shade, a motif under `minPx` and 1 px line art cannot be seen. Colors the body also has are skipped (skin the provider drew
 * inside the item can rightly vanish: bench b-tunic). Actions are judged only for the authored slash on items drawn over the
 * body: the only attack the bench covers (0 of 72 helmet, tunic and boot frames flagged; worst nearest color 14). Capes and
 * hair swing to their darker side (bench a-cape slash/north/3; hair by analogy), and casts, deaths and described moves can
 * turn the front away. Review note only. On the frozen bench it flags 0 of 400 judged frames; no real frame above 128 px
 * was available (an upscale reproduces the 1x verdict by construction) (2026-11-07).
 */
const DETAIL = { minPx: 4, tol: 32, bodyTol: 13 };
/** Patch size that counts as a detail: `DETAIL.minPx` at a 64 px cell, scaled with the cell area. */
export const detailMinPx = (im: Img) =>
	Math.max(DETAIL.minPx, Math.round((DETAIL.minPx * (im.w * im.h)) / (64 * 64)));
/** Colors of the layer's same-color 4-connected patches of at least `minPx` px, with the largest patch size. */
export function detailColors(im: Img, minPx = detailMinPx(im)): Map<number, number> {
	const rgb = (p: number) =>
		(im.data[p * 4] << 16) | (im.data[p * 4 + 1] << 8) | im.data[p * 4 + 2];
	const seen = new Uint8Array(im.w * im.h),
		out = new Map<number, number>();
	for (let p = 0; p < seen.length; p++) {
		if (seen[p] || !im.data[p * 4 + 3]) continue;
		const c = rgb(p),
			stack = [p];
		let n = 0;
		seen[p] = 1;
		while (stack.length) {
			const q = stack.pop()!,
				x = q % im.w,
				y = (q / im.w) | 0;
			n++;
			for (const [X, Y] of [
				[x - 1, y],
				[x + 1, y],
				[x, y - 1],
				[x, y + 1]
			]) {
				const r = Y * im.w + X;
				if (
					X >= 0 &&
					Y >= 0 &&
					X < im.w &&
					Y < im.h &&
					!seen[r] &&
					im.data[r * 4 + 3] &&
					rgb(r) === c
				) {
					seen[r] = 1;
					stack.push(r);
				}
			}
		}
		if (n >= minPx) out.set(c, Math.max(out.get(c) ?? 0, n));
	}
	return out;
}
/** Design detail colors (from detailColors) with no color within `tol` in the frame layer, skipping colors within `bodyTol`
 * of the frame's body. */
export function lostDetails(
	design: Map<number, number>,
	layer: Img,
	body?: Img,
	tol = DETAIL.tol,
	bodyTol = DETAIL.bodyTol
): { color: number; px: number }[] {
	const frame = colors(layer),
		skin = body ? colors(body) : [];
	return [...design]
		.filter(
			([c]) => !frame.some((f) => cdist(c, f) <= tol) && !skin.some((b) => cdist(c, b) <= bodyTol)
		)
		.map(([color, px]) => ({ color, px }));
}
