// A free breath for a character without an Idle, made from its one Standing frame (derivedClips.ts plays it). Whole rows
// of pixels move down by 1 px, so no color changes, nothing blurs, nothing passes the frame's top and the feet stay.
// Every layer moves the same rows: Play mode moves the joined frame, exports move each layer, and both look the same.
// Two rare limits: a game tucks hair by the moved hat, so a brim pixel alone on a fold row changes that column of hair,
// and a line one pixel high exactly on the `waist` row, such as a thin belt, is covered while the chest is down.
import { keypointsAt } from '../equipment/refit.ts';
import { makeImg, type Img } from '../image/png.ts';
import { kpAt } from '../items/items.ts';
import { opaqueBox } from '../rig/normalize.ts';
import { humanoidBody, type DirectionName } from '../rig/rig.ts';
import type { Project } from '../store/manifest.ts';
import { cellImg } from './compose.ts';

/** Rows of the rig cell: the chest is from `neck` down to `waist`, the head above it. */
export interface BreathRows {
	/** -Infinity without joints: everything above `waist` moves as one. */
	neck: number;
	waist: number;
}
/** Where the chest ends, as a share of the way from the neck to the hips. */
const CHEST = 0.6;
/** Without joints, or on four legs, the body folds in the middle, or in the upper legs. */
const PERSON_FOLD = 0.55,
	ANIMAL_FOLD = 0.78;

/** The rows of the body's frame in a facing; undefined where it is not drawn. */
export function breathRows(
	p: Project,
	clip: string,
	dir: DirectionName,
	cell: number
): BreathRows | undefined {
	const { rig, items } = p.manifest;
	const boxes = (items.find(({ id }) => id === rig.baseItem)?.layers ?? []).flatMap((layer) => {
		const image = cellImg(p, layer, clip, dir, cell);
		return (image && opaqueBox(image)) || [];
	});
	if (!boxes.length) return undefined;
	const top = Math.min(...boxes.map(({ y0 }) => y0)),
		feet = Math.max(...boxes.map(({ y1 }) => y1));
	const person = humanoidBody(rig);
	if (person) {
		const joints = keypointsAt(p.manifest, clip, dir, cell);
		const row = (labels: string[]) => kpAt(joints, labels, rig.cell, 0)?.[1];
		const neck = row(['NECK']),
			hips = row(['LEFT HIP', 'RIGHT HIP']);
		if (neck !== undefined && hips !== undefined && top < neck && neck + 2 < hips && hips < feet)
			return { neck: Math.round(neck), waist: Math.round(neck + (hips - neck) * CHEST) };
	}
	return {
		neck: -Infinity,
		waist: Math.round(top + (feet - top) * (person ? PERSON_FOLD : ANIMAL_FOLD))
	};
}

/** Whether a row stands 1 px lower in a step of the breath: 0 is Standing, in 1 the chest sinks, in 2 the head has
 *  followed it, in 3 the chest is back up and the head still low. */
export const breathMoves = ({ neck, waist }: BreathRows, step: number, row: number) =>
	step === 1 ? row >= neck && row < waist : step === 2 ? row < waist : step === 3 && row < neck;

/** `image` in a step of the breath. `top`: the image's first row in the rig cell (a held item's canvas is larger). */
export function breathe(image: Img, rows: BreathRows, step: number, top = 0): Img {
	const row = image.w * 4;
	let out: Img | undefined;
	for (let y = 0; y < image.h; y++) {
		// A row that nothing moves onto keeps its pixels even when they also moved down: the neck stretches over its gap.
		if (!breathMoves(rows, step, y - 1 + top)) continue;
		if (!out) {
			out = makeImg(image.w, image.h);
			out.data.set(image.data);
		}
		if (y) out.data.set(image.data.subarray((y - 1) * row, y * row), y * row);
		else out.data.fill(0, 0, row);
	}
	return out ?? image;
}

/** Hidden body pixels (indices into a cell `width` wide) in a step of the breath. */
export function breatheCut(cut: readonly number[], rows: BreathRows, step: number, width: number) {
	const out = new Set<number>();
	for (const pixel of cut) {
		const y = Math.floor(pixel / width);
		if (breathMoves(rows, step, y)) out.add(pixel + width);
		if (!breathMoves(rows, step, y - 1)) out.add(pixel);
	}
	return [...out].sort((a, b) => a - b);
}
