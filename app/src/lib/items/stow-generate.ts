// Stowed look generation (docs/research/2026-12-07-weapon-holstering/plan-v2.md, "Generation route"): one Pro Flash text
// edit per group of at most three drawn facings, on the chroma copies of the body's Standing views with the held item's own
// Standing art pasted as a sidecar panel at the right (live-tests-2: the sidecar keeps identity best, one packed call keeps
// the hilt on one shoulder). Each facing is cut back out with production extractCell, snapped to the held item's colors so
// its material ramps recolor it, and checked. Checks only flag ("Needs a look"); a failed facing simply has no cell.
import { heldStanding, isStowTarget, STOW_TARGETS } from '../compose/stow.ts';
import { handSide, layerFrame, over } from '../compose/compose.ts';
import { keypointsAt, standingMove } from '../equipment/refit.ts';
import { bodyOf } from '../equipment/compatibility.ts';
import { components, KEY_NAME, toChroma, type Key } from '../image/chroma.ts';
import { encodePngBytes } from '../image/pngraw.ts';
import { bytesToBase64, decodePng, makeImg, type Img } from '../image/png.ts';
import { colorCounts } from '../dress/palette.ts';
import { message } from '../message.ts';
import { getBlob } from '../store/db.ts';
import { queue, type JobRec } from '../pixellab/queue.ts';
import { reportedUsage } from '../pixellab/activity.ts';
import { STANDING_ITEM_FLASH_MINIMUM_TIER } from '../pixellab/plans.ts';
import { frameOrder, png, proFlashImageGens, routes, type Req } from '../pixellab/routes.ts';
import { opaqueBox, type Box } from '../rig/normalize.ts';
import { fromApi } from '../rig/poses.ts';
import { cellHash, cellKey, type DirectionName, type Rig, type Sha256 } from '../rig/rig.ts';
import type {
	CellKey,
	Item,
	ItemStow,
	Layer,
	Project,
	Provenance,
	Slot,
	StowCheck,
	StowTargetId
} from '../store/manifest.ts';
import { extractCell } from './items.ts';
import { toProv } from './run.ts';
import { requireSlot } from './slots.ts';

/** Pro Flash edits: custom canvases from 32 to 256 px in 4 px steps (GET /pro-flash/capabilities, 2026-12-04). */
const FLASH = { min: 32, max: 256, step: 4 } as const;
/** live-tests-2 Q3: five facings on one canvas lost the per-view placement for thin items; three held in 9 of 9 cells. */
export const STOW_MAX_FACINGS = 3;
/** Thresholds of the flag-only checks, set from live-tests-2 (see the log's "Generation" section for each reason). */
export const STOW_CHECKS = {
	/** `detached`: parts more than this many px (Chebyshev gap) from the main part (Q7 near rule, flag only). */
	detachedGap: 2,
	/** `small`: fewer opaque px than this for a 48 px tall body, scaled linearly by body height (a peeking hilt is a thin
	 *  line: 19 to 33 px at 48, 96 at 121; daggers at the hip, 16 to 20 px at 60, read as specks). */
	smallAt48: 16,
	/** `length`: back views only (the whole item shows); principal axis against the held art's. */
	length: [0.8, 1.2],
	/** `palette`: mean RGB snap error above this (good routes 8 to 16, a cape-blended blade 17 to 19, text only 27 to 42). */
	paletteMean: 20,
	/** `side`: how far the top end may sit on the wrong side of NECK before it flags: this share of the body height or of
	 *  the held item's width across its axis, whichever is more, so a shield centered on the back passes (its rim peeks 3 to 6 px off NECK)
	 *  while a sword on the wrong shoulder (9 to 13 px off) flags. */
	side: { body: 0.06, width: 0.25 }
} as const;
/** Every compass facing in packing order: front, side and back views of one side first, then the rest. */
const PACK_ORDER: DirectionName[] = [
	'south',
	'east',
	'north',
	'west',
	'south-east',
	'north-east',
	'north-west',
	'south-west'
];
const VIEW: Record<DirectionName, string> = {
	south: 'facing the viewer',
	'south-east': 'three-quarter front facing right',
	east: 'in side view facing right',
	'north-east': 'three-quarter back facing right',
	north: 'seen from behind',
	'north-west': 'three-quarter back facing left',
	west: 'in side view facing left',
	'south-west': 'three-quarter front facing left'
};
const NUMBER = ['', 'one', 'two', 'three'];
const ceil4 = (n: number) => Math.ceil(n / FLASH.step) * FLASH.step;
const floor4 = (n: number) => Math.floor(n / FLASH.step) * FLASH.step;
const isBack = (dir: DirectionName) => dir.startsWith('north');
const isFront = (dir: DirectionName) => dir.startsWith('south');

// ---------- source ----------
export interface StowFacing {
	/** The body's Standing move for this facing; the stowed cell is stored at cell 0 of it. */
	standing: string;
	/** The body's Standing cell 0 (rig cell). Worn items are never drawn on it: the chroma copy shows the body only. */
	body: Img;
	/** NECK in rig-cell px, for the side check; absent when the facing has no joints. */
	neck?: { x: number; y: number };
	/** The held item's Standing art (all its layers) on its own layer canvas, when it has art in this facing. */
	held?: Img;
}
export interface StowSource {
	itemId: string;
	item: Pick<Item, 'name' | 'prompt'>;
	slot: Slot;
	hand: 'left' | 'right';
	/** Where it is stowed: the item's current target when it has a stowed look, else the back. */
	target: StowTargetId;
	key: Key;
	cell: Rig['cell'];
	/** The held layer canvas the stowed layer shares (padOf): its cell and pivot, its size and where the rig cell sits on
	 *  it (any canvas, not only one grown evenly on every side). */
	frame: {
		cell?: Layer['cell'];
		pivot?: Layer['pivot'];
		size: { w: number; h: number };
		offset: { x: number; y: number };
		z: number;
	};
	/** Drawn facings in packing order. Mirrored facings flip, as the character's do. */
	facings: Partial<Record<DirectionName, StowFacing>>;
}

/** Why a stowed look cannot be drawn, for the caller to localize; the message is plain English for logs. */
export type StowStop =
	'missing' | 'notHeld' | 'unfitted' | 'stale' | 'noArt' | 'frameHeight' | 'tooWide';
export class StowError extends Error {
	constructor(
		readonly reason: StowStop,
		text: string
	) {
		super(text);
		this.name = 'StowError';
	}
}

/** Everything a stowed look is generated from, read from the loaded project (original pixels, never a recolor). */
export function stowSource(p: Project, itemId: string): StowSource {
	const m = p.manifest,
		item = m.items.find((entry) => entry.id === itemId);
	if (!item) throw new StowError('missing', `Item ${itemId} is not on this character.`);
	const slot = requireSlot(m, item.slot);
	const hand = handSide(m, item.slot);
	if (slot.class !== 'held' || !hand || item.variantOf)
		throw new StowError('notHeld', 'Only held items in a hand can be stowed.');
	// Worn as drawn for another body, it never moves with this one, so a stowed look would show in Standing only.
	if (item.unfitted)
		throw new StowError('unfitted', `${item.name} is worn as drawn for another character.`);
	// Made for an earlier body, it does not move with this one either (stowView's `follows`): fit it first.
	if (item.baseHash !== m.rig.baseHash)
		throw new StowError('stale', `${item.name} was made for another body.`);
	const main = item.layers[0];
	if (!main) throw new StowError('noArt', `${item.name} has no artwork.`);
	const frame = layerFrame(m.rig, main);
	const body = bodyOf(m)?.layers[0];
	const facings: StowSource['facings'] = {};
	for (const dir of PACK_ORDER) {
		if (!m.rig.directions.some((d) => d.id === dir && !d.mirrorOf)) continue;
		const standing = standingMove(m, dir),
			bodyCell = standing && cellAt(p, body, standing, dir);
		if (!standing || !bodyCell) continue;
		const neck = fromApi(keypointsAt(m, standing, dir, 0) ?? [], m.rig.cell).NECK;
		facings[dir] = {
			standing,
			body: bodyCell,
			...(neck ? { neck: { x: neck.x, y: neck.y } } : {}),
			...heldArt(p, item, item.standing ?? standing, dir)
		};
	}
	return {
		itemId,
		item: { name: item.name, prompt: item.prompt },
		slot,
		hand,
		target: item.stow && isStowTarget(item.stow.target) ? item.stow.target : 'back',
		key: item.key ?? 'green',
		cell: m.rig.cell,
		frame: {
			...(main.cell ? { cell: main.cell } : {}),
			...(main.pivot ? { pivot: main.pivot } : {}),
			size: { w: frame.w, h: frame.h },
			offset: { x: frame.x - m.rig.pivot.x, y: frame.y - m.rig.pivot.y },
			z: main.z
		},
		facings
	};
}
const cellAt = (p: Project, layer: Layer | undefined, anim: string, dir: DirectionName) => {
	const hash = layer?.cells?.[anim]?.[dir]?.[0];
	return (hash && p.images.get(hash)) || undefined;
};
function heldArt(p: Project, item: Item, anim: string, dir: DirectionName) {
	const layers = [...item.layers].sort((a, b) => a.z - b.z);
	const cells = layers.map((layer) => cellAt(p, layer, anim, dir));
	const first = cells.find(Boolean);
	if (!first) return {};
	const held = makeImg(first.w, first.h);
	for (const cell of cells) if (cell) over(held, cell);
	return { held };
}

// ---------- plan ----------
export interface StowCall {
	dirs: DirectionName[];
	/** Width of each facing's window (rig-cell columns), and where it starts in that facing's cell. */
	window: number;
	x: Partial<Record<DirectionName, number>>;
	/** Sidecar panel width, and where the held art sits in it. */
	panel: number;
	ref: { x: number; y: number };
	w: number;
	/** Canvas height: the frame height, padded with transparent rows below to Pro Flash's 4 px steps and 32 px minimum. */
	h: number;
	gens: number;
}
export interface StowPlan {
	calls: StowCall[];
	/** The held facing shown in the sidecar (south when it has art). */
	reference: DirectionName;
	gens: number;
}

const crop = (im: Img, b: Box): Img => {
	const w = b.x1 - b.x0 + 1,
		h = b.y1 - b.y0 + 1,
		o = makeImg(w, h);
	for (let y = 0; y < h; y++)
		o.data.set(
			im.data.subarray(((b.y0 + y) * im.w + b.x0) * 4, ((b.y0 + y) * im.w + b.x1 + 1) * 4),
			y * w * 4
		);
	return o;
};
/** Nearest-neighbor scale to `h` px tall (pixel art keeps its colors, so the palette snap still matches). */
function scaleToHeight(im: Img, h: number): Img {
	const w = Math.max(1, Math.round((im.w * h) / im.h)),
		o = makeImg(w, h);
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			const from =
				(Math.floor(((y + 0.5) * im.h) / h) * im.w + Math.floor(((x + 0.5) * im.w) / w)) * 4;
			o.data.set(im.data.subarray(from, from + 4), (y * w + x) * 4);
		}
	return o;
}
/** The held art cut to its opaque box: what the sidecar shows. Held art taller than the frame (a spear on its padded
 *  canvas) is scaled down to the frame height, so the model sees the whole item instead of a clipped one. */
export function stowReference(src: StowSource): { dir: DirectionName; art: Img } {
	const dirs = Object.keys(src.facings) as DirectionName[];
	for (const dir of ['south' as const, ...dirs]) {
		const held = src.facings[dir]?.held,
			box = held && opaqueBox(held);
		if (!box) continue;
		const art = crop(held, box);
		return { dir, art: art.h > src.cell.h ? scaleToHeight(art, src.cell.h) : art };
	}
	throw new StowError('noArt', `${src.item.name} has no Standing art to show.`);
}

/** The calls of a stowed look: at most three drawn facings each, on the cheapest native Pro Flash canvas that holds the
 *  body with a margin, widened for free up to the edge of that price step. With `only`, just those facings are drawn
 *  (a look's missing views); the sidecar still shows the same held facing. */
export function planStow(src: StowSource, only?: readonly DirectionName[]): StowPlan {
	const { w: cw, h: frameH } = src.cell;
	if (frameH > FLASH.max || cw < FLASH.step)
		throw new StowError(
			'frameHeight',
			`Stowed looks need a frame height of at most 256 px, not ${frameH} px.`
		);
	// Rows below the frame pad it to a canvas size Pro Flash takes; splitStow cuts them back off.
	const h = Math.max(FLASH.min, ceil4(frameH));
	const ref = stowReference(src);
	const panel = ceil4(Math.max(16, ref.art.w + 4));
	const dirs = PACK_ORDER.filter((dir) => src.facings[dir] && (!only || only.includes(dir)));
	if (!dirs.length)
		throw new StowError(
			'noArt',
			`${src.item.name}: the character has no Standing view to stow it on.`
		);
	const boxes = new Map(dirs.map((dir) => [dir, opaqueBox(src.facings[dir]!.body)]));
	const size = (d: DirectionName, axis: 'x' | 'y') => {
		const b = boxes.get(d);
		return b ? (axis === 'x' ? b.x1 - b.x0 : b.y1 - b.y0) + 1 : 0;
	};
	const bodyH = Math.max(...dirs.map((d) => size(d, 'y')));
	const margin = Math.max(4, Math.ceil(bodyH * 0.1));
	const bodyW = (group: DirectionName[]) => Math.max(...group.map((d) => size(d, 'x')));
	const width = (k: number, win: number) => k * win + panel;
	const calls: StowCall[] = [];
	for (let i = 0; i < dirs.length;) {
		// One canvas sees every view at once, which keeps the shoulder consistent (live-tests-2 Q2), so the margin shrinks
		// to 2 px a side before a facing moves to another call.
		let group = dirs.slice(i, i + STOW_MAX_FACINGS),
			window = 0;
		for (;;) {
			const k = group.length;
			window = Math.min(
				floor4(cw),
				ceil4(bodyW(group) + 2 * margin),
				floor4((FLASH.max - panel) / k)
			);
			if (window >= Math.min(floor4(cw), ceil4(bodyW(group) + 4))) break;
			if (k === 1)
				throw new StowError(
					'tooWide',
					`${src.item.name}: this character is too wide for a stowed look.`
				);
			group = group.slice(0, -1);
		}
		const k = group.length;
		const price = (win: number) => proFlashImageGens(Math.max(width(k, win), h));
		const gens = price(window);
		while (
			window + FLASH.step <= floor4(cw) &&
			width(k, window + FLASH.step) <= FLASH.max &&
			price(window + FLASH.step) === gens
		)
			window += FLASH.step;
		const x: StowCall['x'] = {};
		for (const dir of group) {
			const b = boxes.get(dir);
			const cx = b ? Math.round((b.x0 + b.x1 + 1) / 2) : cw / 2;
			// side views leave more room behind the body, where the item hangs (live-tests-2 layout)
			const back = dir.endsWith('east')
				? Math.round(window * 0.1)
				: dir.endsWith('west')
					? -Math.round(window * 0.1)
					: 0;
			x[dir] = Math.max(0, Math.min(cw - window, Math.round(cx - window / 2) - back));
		}
		const w = Math.max(FLASH.min, width(k, window));
		const refAt = {
			x: k * window + Math.floor((panel - ref.art.w) / 2),
			y: Math.max(0, Math.min(frameH - ref.art.h, Math.round(frameH * 0.3)))
		};
		calls.push({ dirs: group, window, x, panel: w - k * window, ref: refAt, w, h, gens });
		i += k;
	}
	return { calls, reference: ref.dir, gens: calls.reduce((n, c) => n + c.gens, 0) };
}

// ---------- request ----------
const join = (parts: string[]) =>
	parts.length < 3 ? parts.join(' and ') : `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1)}`;
/** Where the item sits in one facing, by the shoulder its placement names (right hand: right shoulder). */
function hint(dir: DirectionName, hand: 'left' | 'right'): string {
	const near = hand === 'right' ? "viewer's left" : "viewer's right",
		far = hand === 'right' ? "viewer's right" : "viewer's left",
		facing = dir.endsWith('east') ? 'right' : 'left';
	if (dir === 'east' || dir === 'west')
		return `Side view facing ${facing}: the top end sticks up behind the neck and the rest runs down along the back.`;
	if (isFront(dir))
		return `${dir === 'south' ? 'Front view' : `Three-quarter front view facing ${facing}`}: it is behind the body, so only its top end peeks out above the ${hand} shoulder, on the ${near}.`;
	return dir === 'north'
		? `Back view: all of it lies across the back, top end over the ${hand} shoulder on the ${far}.`
		: `Three-quarter back view facing ${facing}: it lies across the back, top end above the ${hand} shoulder on the ${far}.`;
}
/** The live-tests-2 winning prompt (FAs), with the item's own description, the target's placement by hand side and one
 *  hint per packed facing. */
export function stowPrompt(
	src: Pick<StowSource, 'item' | 'hand' | 'key' | 'target'>,
	dirs: DirectionName[]
): string {
	const words = (src.item.prompt.trim() || src.item.name.trim()).replace(/[.\s]+$/, '');
	const item = words.length > 300 ? `${words.slice(0, 300).replace(/\s+\S*$/, '')}` : words;
	const intro =
		dirs.length === 1
			? `The first panel shows a pixel-art character ${VIEW[dirs[0]]}.`
			: `The first ${NUMBER[dirs.length]} panels show the same pixel-art character ${join(dirs.map((d) => VIEW[d]))}.`;
	return [
		intro,
		`The last panel (far right) shows the item: ${item}.`,
		`Draw that exact item on the character in every character panel.`,
		'Copy its shape, parts, colors and length exactly; do not design a different one.',
		`Put it ${STOW_TARGETS[src.target].placement[src.hand]}.`,
		...dirs.map((dir) => hint(dir, src.hand)),
		'It is the same item in every view. Leave the last panel unchanged.',
		`The ${KEY_NAME[src.key]} mannequin color is a chroma key. Keep it out of the item and preserve every other pixel, the pose, outline, position and transparent background.`
	].join(' ');
}
/** The canvas a call sends: each facing's window of its chroma copy side by side, then the sidecar panel. */
export function stowCanvas(src: StowSource, call: StowCall): Img {
	const o = makeImg(call.w, call.h);
	call.dirs.forEach((dir, i) => {
		const chroma = toChroma(src.facings[dir]!.body, src.key),
			x0 = call.x[dir]!;
		for (let y = 0; y < chroma.h; y++)
			o.data.set(
				chroma.data.subarray((y * chroma.w + x0) * 4, (y * chroma.w + x0 + call.window) * 4),
				(y * o.w + i * call.window) * 4
			);
	});
	over(o, stowReference(src).art, call.ref.x, call.ref.y);
	return o;
}
export async function stowRequest(src: StowSource, call: StowCall, seed: number): Promise<Req> {
	return routes.editImageProFlash({
		image: png(bytesToBase64(await encodePngBytes(stowCanvas(src, call)))),
		method: 'text',
		description: stowPrompt(src, call.dirs),
		seed,
		no_background: true
	});
}

// ---------- result ----------
/** One facing's output cell: its chroma copy with the window replaced by what the call returned there. */
export function splitStow(
	src: StowSource,
	call: StowCall,
	out: Img
): Partial<Record<DirectionName, Img>> {
	if (out.w !== call.w || out.h !== call.h)
		throw new Error(`Expected a ${call.w} x ${call.h} result, got ${out.w} x ${out.h}.`);
	return Object.fromEntries(
		call.dirs.map((dir, i) => {
			const cell = toChroma(src.facings[dir]!.body, src.key),
				x0 = call.x[dir]!;
			for (let y = 0; y < cell.h; y++)
				cell.data.set(
					out.data.subarray(
						(y * out.w + i * call.window) * 4,
						(y * out.w + (i + 1) * call.window) * 4
					),
					(y * cell.w + x0) * 4
				);
			return [dir, cell];
		})
	);
}

/** The held item's colors over every facing of its Standing art: the colors its material ramps recolor. */
export const heldPalette = (src: StowSource) => [
	...colorCounts(Object.values(src.facings).flatMap((f) => (f?.held ? [f.held] : []))).keys()
];
/** Snap every opaque px to the nearest held color (RGB), so recolor reaches all of them; returns the mean error. */
export function snapToPalette(
	im: Img,
	palette: readonly number[]
): { image: Img; meanError: number } {
	if (!palette.length) throw new Error('The held item has no colors to match.');
	const rgb = palette.map((c) => [c >> 16, (c >> 8) & 255, c & 255]);
	const data = im.data.slice(),
		memo = new Map<number, [number, number]>();
	let error = 0,
		count = 0;
	for (let i = 0; i < data.length; i += 4) {
		if (!data[i + 3]) continue;
		const color = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
		let hit = memo.get(color);
		if (!hit) {
			hit = [0, Infinity];
			for (const [k, [r, g, b]] of rgb.entries()) {
				const d = Math.hypot(data[i] - r, data[i + 1] - g, data[i + 2] - b);
				if (d < hit[1]) hit = [k, d];
			}
			memo.set(color, hit);
		}
		data.set(rgb[hit[0]], i);
		error += hit[1];
		count++;
	}
	return { image: { w: im.w, h: im.h, data }, meanError: count ? error / count : 0 };
}

/** Extent (px) of the opaque px along their principal axis (`length`) and across it (`width`). */
export function axisExtent(im: Img): { length: number; width: number } {
	const xs: number[] = [],
		ys: number[] = [];
	for (let p = 0; p < im.w * im.h; p++)
		if (im.data[p * 4 + 3]) {
			xs.push(p % im.w);
			ys.push((p / im.w) | 0);
		}
	if (xs.length < 2) return { length: xs.length, width: xs.length };
	const mx = xs.reduce((a, b) => a + b, 0) / xs.length,
		my = ys.reduce((a, b) => a + b, 0) / ys.length;
	let xx = 0,
		xy = 0,
		yy = 0;
	for (let i = 0; i < xs.length; i++) {
		const u = xs[i] - mx,
			v = ys[i] - my;
		xx += u * u;
		xy += u * v;
		yy += v * v;
	}
	const th = 0.5 * Math.atan2(2 * xy, xx - yy),
		along = xs.map((x, i) => (x - mx) * Math.cos(th) + (ys[i] - my) * Math.sin(th)),
		across = xs.map((x, i) => (ys[i] - my) * Math.cos(th) - (x - mx) * Math.sin(th));
	const span = (t: number[]) => Math.max(...t) - Math.min(...t) + 1;
	return { length: span(along), width: span(across) };
}
const maskOf = (im: Img) => {
	const m = new Uint8Array(im.w * im.h);
	for (let p = 0; p < m.length; p++) m[p] = im.data[p * 4 + 3] ? 1 : 0;
	return m;
};
/** Opaque px farther than `gap` px from the largest part, joined part by part (Q7 near rule). Flagged, never removed:
 *  the rule deleted 57 px of real shield edge in the live tests. */
export function detachedPx(im: Img, gap: number = STOW_CHECKS.detachedGap): number {
	const parts = components(maskOf(im), im.w, im.h).sort((a, b) => b.length - a.length);
	const near = (a: number[], b: number[]) =>
		a.some((p) =>
			b.some(
				(q) =>
					Math.max(
						Math.abs((p % im.w) - (q % im.w)),
						Math.abs(((p / im.w) | 0) - ((q / im.w) | 0))
					) <=
					gap + 1
			)
		);
	const kept = parts.slice(0, 1);
	let rest = parts.slice(1);
	for (let grew = true; grew;) {
		grew = false;
		const joined = rest.find((part) => kept.some((k) => near(k, part)));
		if (joined) {
			kept.push(joined);
			rest = rest.filter((part) => part !== joined);
			grew = true;
		}
	}
	return rest.reduce((n, part) => n + part.length, 0);
}
/** The column of the middle of the top row, relative to NECK: < 0 on the viewer's left. */
function topEnd(im: Img, neckX: number): number | undefined {
	const box = opaqueBox(im);
	if (!box) return undefined;
	let lo = im.w,
		hi = -1;
	for (let x = 0; x < im.w; x++)
		if (im.data[(box.y0 * im.w + x) * 4 + 3]) {
			lo = Math.min(lo, x);
			hi = Math.max(hi, x);
		}
	return (lo + hi) / 2 - neckX;
}
export interface StowFacingMetrics {
	area: number;
	detached: number;
	length: number;
	snapError: number;
	topEndVsNeck?: number;
}
/** The held art's largest extent over its facings: what the `length` and `side` checks compare against. */
function heldExtent(src: StowSource) {
	const extents = Object.values(src.facings).flatMap((f) => (f?.held ? [axisExtent(f.held)] : []));
	return {
		length: Math.max(0, ...extents.map((e) => e.length)),
		width: Math.max(0, ...extents.map((e) => e.width))
	};
}
const bodyHeight = (src: StowSource, facing: StowFacing) => {
	const box = opaqueBox(facing.body);
	return box ? box.y1 - box.y0 + 1 : src.cell.h;
};
/** The flag-only checks of one facing (cell-space layer, after the snap). */
export function stowChecks(
	src: Pick<StowSource, 'hand'>,
	dir: DirectionName,
	layer: Img,
	o: {
		neck?: { x: number };
		bodyHeight: number;
		/** The held art's extent (largest over its facings): `length` for the length check, `width` for the side check. */
		held: { length: number; width: number };
		snapError: number;
	}
): { checks: StowCheck[]; metrics: StowFacingMetrics } {
	const checks: StowCheck[] = [];
	let area = 0;
	for (let i = 3; i < layer.data.length; i += 4) if (layer.data[i]) area++;
	const top = o.neck ? topEnd(layer, o.neck.x) : undefined;
	// Right hand only (a left-hand placement may sit centered, like a shield), and front and back views only: in profile
	// both shoulders line up, and a correct greatsword's hilt sat 6 px in front of NECK (live-tests-2 FBs-greatsword east).
	if (top !== undefined && src.hand === 'right' && dir !== 'east' && dir !== 'west') {
		// the top end hangs behind the right shoulder: viewer's left from the front, viewer's right from behind
		const sign = isBack(dir) ? 1 : -1;
		const tolerance = Math.max(
			STOW_CHECKS.side.body * o.bodyHeight,
			STOW_CHECKS.side.width * o.held.width
		);
		if (top * sign < -tolerance) checks.push('side');
	}
	const detached = detachedPx(layer);
	if (detached) checks.push('detached');
	if (area < (STOW_CHECKS.smallAt48 * o.bodyHeight) / 48) checks.push('small');
	const { length } = axisExtent(layer);
	if (
		isBack(dir) &&
		o.held.length > 0 &&
		(length < STOW_CHECKS.length[0] * o.held.length ||
			length > STOW_CHECKS.length[1] * o.held.length)
	)
		checks.push('length');
	if (o.snapError > STOW_CHECKS.paletteMean) checks.push('palette');
	return {
		checks,
		metrics: {
			area,
			detached,
			length: +length.toFixed(1),
			snapError: +o.snapError.toFixed(1),
			...(top !== undefined ? { topEndVsNeck: +top.toFixed(1) } : {})
		}
	};
}

export interface StowCallResult {
	/** The decoded result image, or undefined when the call failed (its facings get no cell). */
	image?: Img;
	provenance?: Provenance;
}
export interface StowResult {
	/** The stowed look to save on the item, or undefined when no facing produced art. */
	stow?: ItemStow;
	/** Its new cell images by hash, saved like any item's cells (saveItem). */
	images: Map<Sha256, Img>;
	/** Drawn facings without art: hidden while stowed, regenerated alone later. */
	missing: DirectionName[];
	metrics: Partial<Record<DirectionName, StowFacingMetrics>>;
}
/** A rig-cell image placed on the held layer's canvas, so its size always matches the stowed layer's frame. */
function onFrame(im: Img, frame: StowSource['frame']): Img {
	const { size, offset } = frame;
	if (!offset.x && !offset.y && size.w === im.w && size.h === im.h) return im;
	const o = makeImg(size.w, size.h);
	over(o, im, offset.x, offset.y);
	return o;
}
/** Turn the calls' results into the stowed look: split, extract, snap and check every facing. */
export async function finishStow(
	src: StowSource,
	plan: StowPlan,
	results: readonly StowCallResult[]
): Promise<StowResult> {
	const palette = heldPalette(src);
	const held = heldExtent(src);
	const images = new Map<Sha256, Img>(),
		cells: NonNullable<Layer['cells']> = {},
		checks: ItemStow['checks'] = {},
		metrics: StowResult['metrics'] = {},
		missing: DirectionName[] = [];
	for (const [k, call] of plan.calls.entries()) {
		const image = results[k]?.image;
		// a result of another size is a failed call: its facings get no cell, like any failed call
		const split = image?.w === call.w && image.h === call.h ? splitStow(src, call, image) : {};
		for (const dir of call.dirs) {
			const facing = src.facings[dir]!,
				out = split[dir];
			// the chroma route keeps every non-key px wherever it is; the band only scores out-of-band px, unused here
			const cell = out
				? extractCell({
						key: cellKey(facing.standing, dir, 0),
						call: k,
						base: facing.body,
						out,
						route: src.key,
						band: { x: 0, y: 0, w: src.cell.w, h: src.cell.h }
					})
				: undefined;
			if (!cell?.area) {
				missing.push(dir);
				continue;
			}
			const { image: snapped, meanError } = snapToPalette(cell.layer, palette);
			const result = stowChecks(src, dir, snapped, {
				neck: facing.neck,
				bodyHeight: bodyHeight(src, facing),
				held,
				snapError: meanError
			});
			const stored = onFrame(snapped, src.frame),
				hash = await cellHash(stored);
			images.set(hash, stored);
			(cells[facing.standing] ??= {})[dir] = [hash];
			metrics[dir] = result.metrics;
			if (result.checks.length) checks[dir] = result.checks;
		}
	}
	// each receipt names only the cells that landed; a failed call keeps its receipt for the recorded cost
	const landed = new Set(
		Object.entries(cells).flatMap(([clip, dirs]) =>
			Object.keys(dirs).map((dir) => `${clip}/${dir}/0`)
		)
	);
	const provenance = results.flatMap((r) =>
		r.provenance
			? [{ ...r.provenance, produced: r.provenance.produced.filter((key) => landed.has(key)) }]
			: []
	);
	if (!images.size) return { images, missing, metrics };
	const target = STOW_TARGETS[src.target];
	return {
		stow: {
			target: src.target,
			layer: {
				id: 'stow',
				role: target.role,
				z: src.frame.z,
				cells,
				...(src.frame.cell ? { cell: src.frame.cell } : {}),
				...(src.frame.pivot ? { pivot: src.frame.pivot } : {})
			},
			...(Object.keys(checks).length ? { checks } : {}),
			provenance
		},
		images,
		missing,
		metrics
	};
}

/** The free checks of facing `dir` of item `itemId`'s saved stowed look, run again on its saved pixels (after an edit),
 *  or undefined when that facing has no saved art or the item can no longer be checked (no longer a held item). */
export function recheckStow(
	p: Project,
	itemId: string,
	dir: DirectionName
): StowCheck[] | undefined {
	const stow = p.manifest.items.find((entry) => entry.id === itemId)?.stow;
	let src: StowSource;
	try {
		src = stowSource(p, itemId);
	} catch (error) {
		if (error instanceof StowError) return undefined;
		throw error;
	}
	const facing = src.facings[dir],
		hash = facing && stow?.layer.cells?.[facing.standing]?.[dir]?.[0],
		stored = hash && p.images.get(hash),
		palette = heldPalette(src);
	if (!facing || !stored || !palette.length) return undefined;
	// back from the held layer canvas to the rig cell the checks were made in (onFrame's inverse)
	const layer = makeImg(src.cell.w, src.cell.h);
	over(layer, stored, -src.frame.offset.x, -src.frame.offset.y);
	return stowChecks(src, dir, layer, {
		neck: facing.neck,
		bodyHeight: bodyHeight(src, facing),
		held: heldExtent(src),
		snapError: snapToPalette(layer, palette).meanError
	}).checks;
}

// ---------- run ----------
const newSeed = () => 1 + Math.floor(Math.random() * 2_000_000);
/** Send every call once through the queue (Activity lists them), wait for them and build the stowed look. A failed call,
 *  or one whose result image is missing from storage, leaves its facings without a cell; nothing is ever resent
 *  automatically. Canceling stops sending further calls, but calls already queued are still collected (the queue cancels
 *  those not yet sent; a sent one is paid) and returned with `canceled`, so the caller saves what landed. A later call that
 *  fails to queue (a changed token, a lost connection) does the same and returns its error as `failed`. Canceled or failed
 *  before anything was queued, it throws. The caller has shown the estimate and collected consent, then saves `stow` and
 *  `images` on the item as an undoable edit. */
export async function generateStow(
	p: Project,
	itemId: string,
	o: {
		signal?: AbortSignal;
		seed?: number;
		activityScope?: string;
		/** Draw only these facings (planStow's `only`). */
		dirs?: readonly DirectionName[];
	} = {}
): Promise<StowResult & { plan: StowPlan; canceled?: true; failed?: unknown }> {
	const src = stowSource(p, itemId),
		plan = planStow(src, o.dirs);
	const seed = o.seed ?? newSeed();
	const records: JobRec[] = [];
	let failed: unknown;
	for (const [k, call] of plan.calls.entries()) {
		if (o.signal?.aborted) break;
		try {
			const req = await stowRequest(src, call, seed);
			records.push(
				await queue.enqueue(req, {
					signal: o.signal,
					label: `stow ${itemId} call ${k + 1}/${plan.calls.length} (${call.dirs.join(', ')})`,
					title: message('activity.titleStowCall', {
						name: src.item.name,
						index: k + 1,
						total: plan.calls.length
					}),
					activityScope: o.activityScope ?? `stow:${itemId}`,
					minimumTier: STANDING_ITEM_FLASH_MINIMUM_TIER,
					bindSubmitCredential: true
				})
			);
		} catch (error) {
			// enqueue refuses to publish once canceled; any other refusal stops sending too. Either way the calls queued so far
			// (possibly paid) are still collected below.
			if (!o.signal?.aborted) {
				if (!records.length) throw error;
				failed = error;
			}
			break;
		}
	}
	if (!records.length) o.signal?.throwIfAborted();
	const results: StowCallResult[] = [];
	for (const [k, rec] of records.entries()) {
		// no signal: a canceled flow still waits for what it queued, so a paid result is never thrown away
		const r = await queue.settled(rec.id);
		const sha =
			r.state === 'done' ? [...(r.jobs[0]?.results ?? [])].sort(frameOrder)[0]?.sha : undefined;
		const blob = sha ? await getBlob(sha) : undefined;
		if (sha && !blob)
			console.error(
				'stow',
				`call ${k + 1}: result ${sha} is missing from storage; its facings get no art`
			);
		// a failed call that PixelLab billed still counts in the recorded cost
		const provenance =
			r.state === 'done' || reportedUsage(r)
				? toProv(r, {
						cells: plan.calls[k].dirs.map((d) => stowCell(src, d)),
						seed,
						rerolls: 0,
						old: []
					})
				: undefined;
		results.push({
			...(blob ? { image: await decodePng(blob) } : {}),
			...(provenance ? { provenance } : {})
		});
	}
	const finished = await finishStow(src, plan, results);
	// What it was drawn from, so a later change to the held art flags it (stowStale).
	const item = p.manifest.items.find((entry) => entry.id === itemId)!;
	if (finished.stow)
		finished.stow.from = {
			dir: plan.reference,
			cells: heldStanding(p.manifest, item, plan.reference)
		};
	return {
		...finished,
		plan,
		...(o.signal?.aborted ? { canceled: true as const } : {}),
		...(failed === undefined ? {} : { failed })
	};
}
const stowCell = (src: StowSource, dir: DirectionName) =>
	cellKey(src.facings[dir]!.standing, dir, 0) as CellKey;
