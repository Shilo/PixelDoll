// Base color regions (B15, architecture §6): shirt vs shorts on the base body. PixelLab draws both garments from one gray
// ramp (M4), so no exact-color material can tell them apart. Here the base's garment px are split by POSITION (per garment
// component, above / below the waist) and the answer is written into the pixels: shirt grays get an even blue channel,
// shorts grays an odd one (a 1/255 nudge, invisible). Everything downstream stays exact-color: Shirt = even garment grays,
// Shorts = odd ones, Skin = the rest; ramps are disjoint (spec inv. 5), engine swap shaders keep working.
// The same grays also draw what is not cloth: eye whites, gray hair, shading on hands and feet, the light parts of the
// outline. Those get an odd red channel (cloth an even one) and form their own material, so dyeing a garment leaves them.
// Idempotent: garment-ness is judged with both bits cleared, so splitting a split cell changes nothing.
import { components } from '../image/chroma.ts';
import type { Img } from '../image/png.ts';
import { opaqueBox } from '../rig/normalize.ts';
import {
	baseHashOf,
	cellHash,
	DEFAULT_MOVE,
	storedCellHashes,
	type DirectionName,
	type Sha256
} from '../rig/rig.ts';
import type { Item, Project } from '../store/manifest.ts';
import { getDecoded, rememberDecoded } from '../store/project.ts';
import { lab } from './palette.ts';

/** Garment grays: low chroma (skin is warm, C ≥ 0.09; eye whites 0.044) and not the near-black outline (B15 probe on S4 rig). */
export const GARMENT = { minL: 0.18, maxC: 0.04 };
/** Shorts start ~1.3 px above the hip keypoint (S4 rig, south/east/north): px at or below hip − CUT along the body axis. */
const CUT = 1.5;
const memo = new Map<number, boolean>();
/** The marks in a gray: the lowest red bit (not cloth) and the lowest blue one (shorts). */
const MARKS = 0x010001;
export function isGarment(c: number): boolean {
	c &= ~MARKS;
	let v = memo.get(c);
	if (v === undefined) {
		const [L, a, b] = lab(c);
		memo.set(c, (v = L >= GARMENT.minL && Math.hypot(a, b) < GARMENT.maxC));
	}
	return v;
}
/** The part a garment gray belongs to. Without `bareGrays` the red bit is just the color. */
export const regionOf = (c: number, base: Pick<Item, 'bareGrays'>) =>
	base.bareGrays && c & 0x010000 ? 'bare' : c & 1 ? 'shorts' : 'shirt';

/** The marks a split body's grays carry. */
export const marksOf = (base: Pick<Item, 'bareGrays'>) => (base.bareGrays ? MARKS : 1);
export const unmarked = (c: number, marks = MARKS) => (isGarment(c) ? c & ~marks : c);
/** The cell without its region marks: one body's pixels are the same however a split marked them. */
export function withoutRegions(im: Img, marks = MARKS): Img {
	const data = new Uint8ClampedArray(im.data);
	for (let i = 0; i < data.length; i += 4)
		if (data[i + 3]) {
			const c = unmarked((data[i] << 16) | (data[i + 1] << 8) | data[i + 2], marks);
			data[i] = c >> 16;
			data[i + 2] = c & 255;
		}
	return { w: im.w, h: im.h, data };
}

/** Which parts of the body wear gray cloth, from its standing pictures: one answer for the whole body, so that no pixel changes
 *  its material between two frames. `legs`: the shorts are trousers that go on below the knee. */
interface Worn {
	shirt: boolean;
	shorts: boolean;
	legs: boolean;
}
/** Hip (and neck: the body axis, so a falling body splits along itself) in pixel indices of the cell. */
interface BodyLine {
	hip: [number, number];
	neck?: [number, number];
	/** How far the neck is above the hip when there is no keypoint for it. */
	torso?: number;
}
/** A direction's standing figure: its height and how much of that lies below the hip. */
interface Stance {
	height: number;
	legs: number;
}
/** S4 rig: hip at 60 % of the figure's height (41.4 vs keypoint 41.2 S, 41.8 vs 43.3 E), neck at 28 %. */
const LEGS = 0.4,
	TORSO = 0.32;
/** No keypoints (a fixture, or a move that is not ready for items): the hip as far above the feet as in the standing frame,
 * less in a figure that is lower than that. Art over the head, such as a raised weapon, does not move it. */
function guessLine(im: Img, standing?: Stance): BodyLine | null {
	const b = opaqueBox(im);
	if (!b) return null;
	const full = standing?.height ?? b.y1 - b.y0,
		height = Math.min(b.y1 - b.y0, full),
		line: BodyLine = { hip: [(b.x0 + b.x1) / 2, b.y1 - (standing?.legs ?? LEGS) * height] };
	// A much lower figure can lie down: its head can be anywhere.
	return height < 0.75 * full ? line : { ...line, torso: TORSO * height };
}

const rgbAt = (im: Img, p: number) =>
	(im.data[p * 4] << 16) | (im.data[p * 4 + 1] << 8) | im.data[p * 4 + 2];
/** The garment color of every pixel without its region marks, −1 where there is no garment. */
function garmentColors(im: Img): Int32Array {
	const colors = new Int32Array(im.w * im.h).fill(-1);
	for (let p = 0; p < colors.length; p++) {
		const c = rgbAt(im, p);
		if (im.data[p * 4 + 3] && isGarment(c)) colors[p] = c & ~MARKS;
	}
	return colors;
}
/** A pixel's place on the body: how far below the hip along the body axis, and how far beside that axis. */
function bodyAxis(w: number, { hip: [hx, hy], neck }: BodyLine) {
	const [nx, ny] = neck ?? [hx, hy - 1],
		len = Math.hypot(hx - nx, hy - ny) || 1,
		ax = (hx - nx) / len,
		ay = (hy - ny) / len;
	return {
		down: (p: number) => ((p % w) - hx) * ax + (((p / w) | 0) - hy) * ay,
		beside: (p: number) => Math.abs(((p % w) - hx) * ay - (((p / w) | 0) - hy) * ax)
	};
}
/** Whether a pixel lies on the shorts' side of a waist this far below the hip. */
const belowWaist =
	({ down }: ReturnType<typeof bodyAxis>, waist: number) =>
	(p: number) =>
		down(p) >= waist - CUT;
/** How much garment a line cuts through: a pair of neighbors of one shade counts whole, a change of shade half. */
function crossing(colors: Int32Array, w: number, pixels: number[], below: (p: number) => boolean) {
	let cost = 0;
	const pair = (p: number, q: number) => {
		if (colors[q] >= 0 && below(p) !== below(q)) cost += colors[p] === colors[q] ? 1 : 0.5;
	};
	for (const p of pixels) {
		if ((p + 1) % w) pair(p, p + 1);
		if (p + w < colors.length) pair(p, p + w);
	}
	return cost;
}

/** A piece with at most this share of its px past a line stays whole. */
const WHOLE = 0.2;
const shareOf = (piece: number[], test: (p: number) => boolean) =>
	piece.filter(test).length / piece.length;
/** Skin, or cloth in another color than gray: neither a garment gray nor the outline. */
const isColored = (c: number) => lab(c)[0] >= GARMENT.minL && !isGarment(c);
/** Half the width of the head, in torso lengths: a sleeve raised beside the head is still cloth. */
const HEAD = 0.5;
/** From this height above the hip, in torso lengths, hair that runs into the shirt is cut from it: well above the neck, which
 *  a bent body can have lower than the line says. */
const HAIR = 1.35;
/** Shorts end at this part of the way from the waist to the lowest pixel. */
const KNEE = 0.45;
/** At most this many gray px alone on skin are shading, such as knuckles, not cloth. */
const SPECK = 8;
/** Which gray px are not cloth: pieces on the head, on the uncovered part of the legs, and specks on skin. */
function bareGrays(
	im: Img,
	colors: Int32Array,
	pieces: number[][],
	line: BodyLine,
	waist: number,
	worn: Worn
) {
	const { w, h, data: d } = im,
		{ down, beside } = bodyAxis(w, line),
		bare = new Uint8Array(w * h);
	const torso = line.neck
		? Math.hypot(line.hip[0] - line.neck[0], line.hip[1] - line.neck[1])
		: (line.torso ?? Infinity);
	let sole = 0;
	for (let p = 0; p < bare.length; p++) if (d[p * 4 + 3]) sole = Math.max(sole, down(p));
	const onHead = (p: number) => down(p) < -torso && beside(p) <= HEAD * torso,
		onHair = (p: number) => onHead(p) && down(p) < -HAIR * torso,
		onLeg = (p: number) => down(p) > waist + KNEE * (sole - waist);
	const speck = (piece: number[]) => {
		if (piece.length > SPECK) return false;
		const around = new Set(
			piece.flatMap((p) => [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1].map((step) => p + step))
		);
		let colored = 0,
			outlines = 0;
		for (const p of around) {
			if (piece.includes(p) || !d[p * 4 + 3]) continue;
			if (colors[p] >= 0) return false;
			if (isColored(rgbAt(im, p))) colored++;
			else outlines++;
		}
		return colored > 0 && colored >= outlines;
	};
	for (const piece of pieces) {
		if (
			shareOf(piece, onHead) > 0.5 ||
			(!worn.legs && torso < Infinity && shareOf(piece, onLeg) >= 1 - WHOLE) ||
			speck(piece)
		)
			for (const p of piece) bare[p] = 1;
		else if (shareOf(piece, onHair) > WHOLE) for (const p of piece) bare[p] = +onHair(p);
	}
	return bare;
}

/** Split one base cell. Garment px form 4-connected components (outlines and skin separate shirt from shorts); a component
 * with nearly all its px on one side keeps that region; one that straddles the line (no outline in between, or an outline
 * with a gap) is cut px by px. `worn`: also tell cloth from the other grays. */
function splitCell(im: Img, line: BodyLine, waist: number, worn?: Worn): Img {
	const { w, h, data: d } = im,
		colors = garmentColors(im),
		below = belowWaist(bodyAxis(w, line), waist),
		pieces = components(
			Uint8Array.from(colors, (color) => +(color >= 0)),
			w,
			h,
			true
		),
		bare = worn && bareGrays(im, colors, pieces, line, waist, worn);
	const out: Img = { w, h, data: new Uint8ClampedArray(d) };
	for (const piece of pieces) {
		const share = shareOf(piece, below),
			all = share >= 1 - WHOLE ? 1 : share <= WHOLE ? 0 : -1;
		for (const p of piece) {
			const i = p * 4,
				shorts = all < 0 ? below(p) : all === 1,
				isBare = !!worn && (!!bare![p] || !(shorts ? worn.shorts : worn.shirt));
			out.data[i + 2] = shorts && !isBare ? d[i + 2] | 1 : d[i + 2] & ~1;
			if (worn) out.data[i] = isBare ? d[i] | 1 : d[i] & ~1;
		}
	}
	return out;
}

/** Clothes count as gray when at least this share of their part of the body is gray, or this share a light gray: small white
 *  clothes. A brown or green garment has some gray shadows too, but dark ones. No standing picture at all counts as gray. */
const GRAY = 0.5,
	LIGHT = { share: 0.15, minL: 0.55 };
/** The hip line of every base frame (its keypoints, or a guess from the direction's standing frame) and what the body wears. */
function bodyLines(p: Project) {
	const { anchors, baseItem } = p.manifest.rig,
		cells = p.manifest.items.find((i) => i.id === baseItem)?.layers[0].cells?.[DEFAULT_MOVE],
		stances = new Map<DirectionName, Stance>(),
		[torso, thighs, calves] = [0, 0, 0].map(() => ({ gray: 0, light: 0, all: 0 }));
	for (const [dir, hashes] of Object.entries(cells ?? {}) as [DirectionName, (Sha256 | null)[]][]) {
		const im = hashes[0] && p.images.get(hashes[0]),
			b = im && opaqueBox(im);
		if (!b) continue;
		const hip = anchors?.hip?.[DEFAULT_MOVE]?.[dir]?.[0],
			height = b.y1 - b.y0,
			legs = hip ? (b.y1 - hip[1]) / height : LEGS,
			waist = b.y1 - legs * height;
		for (let q = Math.max(0, Math.ceil(waist - TORSO * height)) * im.w; q < im.w * im.h; q++) {
			const c = rgbAt(im, q),
				gray = isGarment(c),
				y = Math.floor(q / im.w);
			if (!im.data[q * 4 + 3] || !(gray || isColored(c))) continue;
			const part = y < waist - CUT ? torso : y < waist + KNEE * legs * height ? thighs : calves;
			part.all++;
			if (gray) part.gray++;
			if (gray && lab(c)[0] >= LIGHT.minL) part.light++;
		}
		stances.set(dir, { height, legs });
	}
	const isGray = ({ gray, all }: typeof torso) => gray >= GRAY * all,
		isCloth = (part: typeof torso) => isGray(part) || part.light >= LIGHT.share * part.all;
	const worn: Worn = { shirt: isCloth(torso), shorts: isCloth(thighs), legs: isGray(calves) };
	const lineAt = (anim: string, dir: DirectionName, i: number, im: Img): BodyLine | null => {
		const hip = anchors?.hip?.[anim]?.[dir]?.[i],
			neck = anchors?.neck?.[anim]?.[dir]?.[i],
			standing = stances.get(dir);
		if (!hip) return guessLine(im, standing);
		return neck || !standing ? { hip, neck } : { hip, torso: TORSO * standing.height };
	};
	return { lineAt, worn };
}

/** Least share of a figure's garment px on each side of a line for it to be a waist. */
const SIDE = 0.08;
/**
 * The waist nearest to the hip keypoint, in px below it: the line moves up to 6 px up / 4 px down to where it cuts through the
 * least garment. That is the outline between shirt and shorts, gaps in it included, or else the change of shade between them.
 * A tracked hip can sit 4 px off (8-dir rig, walk/east/1), and the garments share their grays, so neither the keypoint nor
 * a color says alone where the shorts start.
 */
function waistOf(im: Img, line: BodyLine): number {
	const colors = garmentColors(im),
		axis = bodyAxis(im.w, line),
		pixels = [...colors.keys()].filter((p) => colors[p] >= 0);
	let best = 0,
		least = Infinity;
	for (const t of [0, -1, 1, -2, 2, -3, 3, -4, 4, -5, -6]) {
		const below = belowWaist(axis, t),
			share = shareOf(pixels, below);
		if (!(share >= SIDE && share <= 1 - SIDE)) continue;
		const cost = crossing(colors, im.w, pixels, below);
		if (cost < least) {
			best = t;
			least = cost;
		}
	}
	return best;
}

/** Region marks for new frames of a split body (Fix frames), each split on its own fitted line, like splitBase. Undefined
 *  for an unsplit body. */
export function regionMarker(p: Project, anim: string) {
	const base = p.manifest.items.find((i) => i.id === p.manifest.rig.baseItem);
	if (base?.regions !== 'shirt-shorts') return undefined;
	const { lineAt, worn } = bodyLines(p),
		marks = base.bareGrays && worn;
	return (dir: DirectionName, cell: number, im: Img): Img => {
		const line = lineAt(anim, dir, cell, im);
		return line ? splitCell(im, line, waistOf(im, line), marks) : im;
	};
}

/**
 * Split every base cell of `p` in place (Studio rigs: hip/neck anchor tracks; fixtures: guessLine; each line fitted to
 * the waist, waistOf), mark the base `regions: 'shirt-shorts'` and `bareGrays`, move baseHash (and the items made for the old
 * base) when pixels changed, and drop the base's materials when they predate the split so deriveMaterials makes Shirt /
 * Shorts / Skin / Details. `images`: the new cell images; `dirty`: something to persist (saveSplit). Idempotent: no line
 * sees the region marks. `only`: a move just added to a body that is already split. Only its frames are written: a frame that
 * items and other characters' copies were matched against must keep its pixels.
 */
const SPLITS_KEPT = 32; // characters; past it the least recently opened are split again when opened
const splits = new Map<string, Sha256[]>();
export async function splitBase(
	p: Project,
	only?: string
): Promise<{ changed: number; dirty: boolean; oldHash: Sha256; images: Map<Sha256, Img> }> {
	const m = p.manifest,
		rig = m.rig,
		base = m.items.find((i) => i.id === rig.baseItem),
		oldHash = rig.baseHash;
	const images = new Map<Sha256, Img>();
	let changed = 0;
	// The shirt and shorts line runs between a humanoid's hip and neck; a four-legged body has neither garment.
	if (!base || (rig.template && rig.template !== 'mannequin'))
		return { changed, dirty: false, oldHash, images };
	const kept = base.regions === 'shirt-shorts' ? only : undefined,
		{ lineAt, worn } = bodyLines(p),
		marks = kept === undefined || base.bareGrays ? worn : undefined;
	// Clothes in other colors: their grays are shading, and the ramps of the whole body name its materials better.
	if (kept === undefined && !worn.shirt && !worn.shorts)
		return { changed, dirty: false, oldHash, images };
	const jobs: { cells: (Sha256 | null)[]; i: number; im: Img; line: BodyLine }[] = [];
	for (const l of base.layers)
		for (const [anim, dirs] of Object.entries(l.cells ?? {})) {
			if (kept !== undefined && anim !== kept) continue;
			for (const [dir, cells] of Object.entries(dirs ?? {}) as [DirectionName, (Sha256 | null)[]][])
				for (const [i, h] of cells.entries()) {
					const im = h && p.images.get(h),
						line = im && lineAt(anim, dir, i, im);
					if (im && line) jobs.push({ cells, i, im, line });
				}
		}
	// The split follows from the cells and their lines alone, so reopening a character reuses it instead of redoing the
	// pixel work (the demo, rebuilt unsplit on every open, included).
	const key = `${JSON.stringify(marks)} ${jobs.map((j) => `${j.cells[j.i]} ${JSON.stringify(j.line)}`).join('|')}`;
	const hashes = splits.get(key);
	let outs = hashes?.map((hash) => p.images.get(hash) ?? getDecoded(hash));
	let outputHashes = hashes;
	if (outs?.every((image) => image !== undefined))
		splits.delete(key); // most recent last
	else {
		outs = [];
		outputHashes = [];
		const unique = new Map(p.images);
		for (const { im, line } of jobs) {
			const out = splitCell(im, line, waistOf(im, line), marks);
			const hash = await cellHash(out);
			const image = unique.get(hash) ?? getDecoded(hash) ?? out;
			unique.set(hash, image);
			rememberDecoded(hash, image);
			outputHashes.push(hash);
			outs.push(image);
		}
	}
	splits.set(key, outputHashes!);
	for (const [n] of splits) {
		if (splits.size <= SPLITS_KEPT) break;
		splits.delete(n);
	}
	for (const [n, { cells, i }] of jobs.entries()) {
		const k = outputHashes![n],
			out = outs![n]!;
		if (k === cells[i]) continue;
		p.images.set(k, out);
		images.set(k, out);
		cells[i] = k;
		changed++;
	}
	if (changed) {
		rig.baseHash = await baseHashOf(rig, storedCellHashes(rig, base.layers[0].cells));
		for (const it of m.items) if (it.baseHash === oldHash) it.baseHash = rig.baseHash;
	}
	const dirty = !!changed || base.regions !== 'shirt-shorts' || (!!marks && !base.bareGrays);
	if (dirty) {
		base.regions = 'shirt-shorts';
		if (marks) base.bareGrays = true;
		m.materials = m.materials.filter((x) => x.owner !== base.id);
		base.materials = [];
	}
	return { changed, dirty, oldHash, images };
}

export async function selfTest() {
	// 1 x 12 column: skin head, gray shirt (rows 2-5), outline row 6, gray shorts (rows 7-9) sharing the shirt's grays, skin legs
	const gray = [0x9eacb1, 0x6d7c87, 0x5f6162],
		col = [0xc96e4e, 0xc96e4e, ...gray, 0x9eacb1, 0x000000, ...gray, 0xc96e4e, 0xc96e4e];
	const im: Img = {
		w: 1,
		h: col.length,
		data: new Uint8ClampedArray(col.flatMap((c) => [c >> 16, (c >> 8) & 255, c & 255, 255]))
	};
	const at = (x: Img, y: number) =>
		(x.data[y * 4] << 16) | (x.data[y * 4 + 1] << 8) | x.data[y * 4 + 2];
	const isShorts = (c: number) => (c & 1) === 1;
	const line = { hip: [0, 8.5] as [number, number], neck: [0, 1] as [number, number] },
		worn = { shirt: true, shorts: true, legs: false };
	const s = splitCell(im, line, 0, worn);
	console.assert(
		[2, 3, 4, 5].every((y) => !isShorts(at(s, y))) && [7, 8, 9].every((y) => isShorts(at(s, y))),
		'shirt even, shorts odd'
	);
	console.assert(
		at(s, 0) === 0xc96e4e &&
			at(s, 6) === 0 &&
			[2, 7].every((y) => Math.abs(at(s, y) - at(im, y)) <= 1),
		'skin / outline untouched, garments nudged by <= 1'
	);
	console.assert(splitCell(s, line, 0, worn).data.join() === s.data.join(), 'idempotent');
	console.assert(
		isGarment(0x9eacb1) &&
			isGarment(0x31323d) &&
			!isGarment(0x000000) &&
			!isGarment(0xc96e4e) &&
			!isGarment(0xf9e7c9),
		'garment grays'
	);
	// shirt and shorts touching (no outline): cut px by px at the line; a sleeve dipping below the line stays shirt
	const col2 = [...gray, ...gray, 0x9eacb1];
	const im2: Img = {
		w: 1,
		h: 7,
		data: new Uint8ClampedArray(col2.flatMap((c) => [c >> 16, (c >> 8) & 255, c & 255, 255]))
	};
	const s2 = splitCell(im2, { hip: [0, 5] }, 0);
	console.assert(
		[0, 1, 2].every((y) => !isShorts(at(s2, y))) && [4, 5, 6].every((y) => isShorts(at(s2, y))),
		'straddling component cut at hip - 1.5'
	);
	const s3 = splitCell(im2, { hip: [0, 7.5] }, 0);
	console.assert(
		[0, 1, 2, 3, 4, 5, 6].every((y) => !isShorts(at(s3, y))),
		'a component mostly above the line stays shirt'
	);
	// splitBase: a light shirt over dark shorts touching (one component); cell 3's hip anchor sits 3 px too low, the change
	// of shade pulls its line up (B15 live walk/east/1)
	const light = 0x9eacb0,
		dark = 0x403f44,
		colImg = (n: number) => {
			const c = [...Array(4).fill(light), ...Array(n).fill(dark)];
			return {
				w: 1,
				h: c.length,
				data: new Uint8ClampedArray(c.flatMap((x) => [x >> 16, (x >> 8) & 255, x & 255, 255]))
			} as Img;
		};
	const proj = {
		images: new Map<string, Img>(['a', 'b', 'c', 'd'].map((k) => [`sha256:${k}`, colImg(4)])),
		manifest: {
			rig: {
				baseItem: 'b',
				baseHash: 'sha256:0',
				directions: [{ id: 'south' }],
				animations: [{ id: 'walk', cells: 4 }],
				anchors: {
					hip: {
						walk: {
							south: [
								[0, 5],
								[0, 5],
								[0, 5],
								[0, 8]
							]
						}
					},
					neck: {
						walk: {
							south: [
								[0, 0],
								[0, 0],
								[0, 0],
								[0, 3]
							]
						}
					}
				}
			},
			materials: [],
			items: [
				{
					id: 'b',
					baseHash: 'sha256:0',
					materials: [],
					layers: [{ cells: { walk: { south: ['sha256:a', 'sha256:b', 'sha256:c', 'sha256:d'] } } }]
				}
			]
		}
	} as unknown as Project;
	const r = await splitBase(proj);
	{
		const cells = proj.manifest.items[0].layers[0].cells!.walk.south!.map((h) =>
			proj.images.get(h!)!
		);
		console.assert(
			r.changed === 4 &&
				proj.manifest.items[0].regions === 'shirt-shorts' &&
				proj.manifest.rig.baseHash !== 'sha256:0',
			'splitBase marks and rehashes'
		);
		console.assert(
			cells.every(
				(c) =>
					[0, 1, 2, 3].every((y) => !isShorts(at(c, y))) &&
					[4, 5, 6, 7].every((y) => isShorts(at(c, y)))
			),
			'the low anchor of cell 3 is pulled up to the change of shade'
		);
	}
	console.assert(
		guessLine(im)!.hip[1] === 6.6 &&
			guessLine({ w: 1, h: 1, data: new Uint8ClampedArray(4) }) === null,
		'guessLine'
	);
}
