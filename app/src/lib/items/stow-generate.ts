// Stowed look generation (docs/research/2026-12-07-weapon-holstering/upright/design.md): one Pro Flash text edit draws the
// held item alone, whole and upright (the "master") beside its own Standing art. It is snapped to the held item's colors,
// so its material ramps recolor it, then baked for free into every drawn facing's Standing cell on the back (stow-bake.ts).
// No body is ever in the canvas, so the stored art has no body-shaped gaps wherever joint follow moves it. Checks only
// flag ("Needs a look"); a facing with no body art to place it on simply has no cell.
import { heldStanding, isStowTarget, STOW_TARGETS } from '../compose/stow.ts';
import { handSide, layerFrame, over } from '../compose/compose.ts';
import { keypointsAt, standingMove } from '../equipment/refit.ts';
import { bodyOf } from '../equipment/compatibility.ts';
import { components } from '../image/chroma.ts';
import { encodePngBytes } from '../image/pngraw.ts';
import { bytesToBase64, decodePng, makeImg, type Img } from '../image/png.ts';
import { colorCounts } from '../dress/palette.ts';
import { message } from '../message.ts';
import { getBlob } from '../store/db.ts';
import { queue, requestIdentity, type JobRec } from '../pixellab/queue.ts';
import { reportedUsage } from '../pixellab/activity.ts';
import { STANDING_ITEM_FLASH_MINIMUM_TIER } from '../pixellab/plans.ts';
import { frameOrder, png, proFlashImageGens, routes, type Req } from '../pixellab/routes.ts';
import { opaqueBox } from '../rig/normalize.ts';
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
import { toProv } from './run.ts';
import { requireSlot } from './slots.ts';
import {
	bakeStow,
	FLASH,
	hiltUp,
	isProfile,
	isWide,
	masterCanvas,
	masterLayout,
	masterParts,
	masterPrompt,
	overhang,
	resize,
	resizeMaster,
	trim,
	type MasterCanvas,
	type Point
} from './stow-bake.ts';

/** Thresholds of the flag-only checks (upright/phase2.md). */
export const STOW_CHECKS = {
	/** `detached`: parts separated from the main part by a gap of more than this many empty px (flag only, never
	 *  removed). */
	detachedGap: 2,
	/** `length`: the item's length against the held art's, outside profile views (edge-on, a leaning item is shorter
	 *  there). The master restores the grip the hand hid, so about 1.05 is exact (phase 1: 0.94 to 1.08). */
	length: [0.8, 1.25],
	/** `palette`: mean RGB snap error above this (phase 1 masters 4 to 12; the chroma route 8 to 16). */
	paletteMean: 20
} as const;
/** What counts as the item in a result with an empty right panel (`instead`): at most `upright` degrees of tilt (every
 *  stored master: under 9), at least `length` of the held art's length, and at most `alike` of its silhouette shared; or a
 *  shield's held art, which fills at least `shield` of its length squared (round ones 0.63 to 0.74, every sword, axe and
 *  bow at most 0.25). */
const STOW_OVER = { upright: 10, length: 0.9, alike: 0.8, shield: 0.3 } as const;
/** The least of the held art's length and opaque area an item drawn beside it has: less is a speck or a part, which the
 *  size correction would enlarge into a block. Every stored whole item: at least 0.98 of both. */
const STOW_BESIDE = { length: 0.6, area: 0.5 } as const;
/** The master's length against the held art's when the hand hid none of it: what an off-size master is scaled to. */
const STOW_GRIP = 1.05;
/** Pixels kept around the rig cell for joint follow to move the look into, beyond what the bake needs; also the smallest
 *  pad, so a move that lifts the back joint does not cut a look baked flush to the cell of an unpadded held item. */
const STOW_MARGIN = 4;
/** Every compass facing, front first. */
const FACINGS: DirectionName[] = [
	'south',
	'east',
	'north',
	'west',
	'south-east',
	'north-east',
	'north-west',
	'south-west'
];

// ---------- source ----------
export interface StowFacing {
	/** The body's Standing move for this facing; the stowed cell is stored at cell 0 of it. */
	standing: string;
	/** The body's Standing cell 0 (rig cell): what the bake places the item on. */
	body: Img;
	/** The Standing keypoints in rig-cell px; absent when the rig has none there (the body outline places the item). */
	points?: Record<string, Point>;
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
	cell: Rig['cell'];
	pivot: Rig['pivot'];
	/** Depth of the held item's main layer, which the stowed layer keeps. */
	z: number;
	/** The pad the held layer canvas has on every side (padOf; 0 when it is not grown evenly): the stowed layer's
	 *  smallest pad, so it never enlarges the character's frame for an item that fits. */
	heldPad: number;
	/** Drawn facings. Mirrored facings flip, as the character's do. */
	facings: Partial<Record<DirectionName, StowFacing>>;
}

/** Why a stowed look cannot be drawn, for the caller to localize; the message is plain English for logs. */
export type StowStop = 'missing' | 'notHeld' | 'unfitted' | 'stale' | 'noArt';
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
	const pads = [
		frame.x - m.rig.pivot.x,
		frame.y - m.rig.pivot.y,
		frame.w - m.rig.cell.w - (frame.x - m.rig.pivot.x),
		frame.h - m.rig.cell.h - (frame.y - m.rig.pivot.y)
	];
	const body = bodyOf(m)?.layers[0];
	const facings: StowSource['facings'] = {};
	for (const dir of FACINGS) {
		if (!m.rig.directions.some((d) => d.id === dir && !d.mirrorOf)) continue;
		const standing = standingMove(m, dir),
			bodyCell = standing && cellAt(p, body, standing, dir);
		if (!standing || !bodyCell) continue;
		const keypoints = keypointsAt(m, standing, dir, 0);
		facings[dir] = {
			standing,
			body: bodyCell,
			...(keypoints?.length ? { points: fromApi(keypoints, m.rig.cell) } : {}),
			...heldArt(p, item, item.standing ?? standing, dir)
		};
	}
	return {
		itemId,
		item: { name: item.name, prompt: item.prompt },
		slot,
		hand,
		target: item.stow && isStowTarget(item.stow.target) ? item.stow.target : 'back',
		cell: m.rig.cell,
		pivot: m.rig.pivot,
		z: main.z,
		heldPad: pads.every((pad) => pad === pads[0]) ? Math.max(0, pads[0]) : 0,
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

// ---------- plan and request ----------
export interface StowPlan {
	/** The held facing shown in the left panel (south when it has art). */
	reference: DirectionName;
	/** The held art there, cut to its opaque box at full scale. */
	art: Img;
	layout: MasterCanvas;
	gens: number;
}
/** The one call of a stowed look: the held art beside an empty panel, priced by Pro Flash's canvas steps. */
export function planStow(src: StowSource): StowPlan {
	if (!Object.keys(src.facings).length)
		throw new StowError(
			'noArt',
			`${src.item.name}: the character has no Standing view to stow it on.`
		);
	for (const dir of ['south' as const, ...(Object.keys(src.facings) as DirectionName[])]) {
		const art = src.facings[dir]?.held;
		if (!art || !opaqueBox(art)) continue;
		const cut = trim(art),
			layout = masterLayout(cut);
		return {
			reference: dir,
			art: cut,
			layout,
			gens: proFlashImageGens(Math.max(layout.w, layout.h))
		};
	}
	throw new StowError('noArt', `${src.item.name} has no Standing art to show.`);
}
export const stowPrompt = (src: Pick<StowSource, 'item'>) =>
	masterPrompt(src.item.prompt.trim() || src.item.name);
/** The canvas a plan sends, or sent: a drawing finished after a reload reads it back from the request. */
type SentCanvas = Pick<StowPlan, 'layout'> & ({ art: Img } | { canvas: Img });
export const stowCanvas = (plan: SentCanvas) =>
	'canvas' in plan ? plan.canvas : masterCanvas(plan.art, plan.layout);
export async function stowRequest(src: StowSource, plan: StowPlan, seed: number): Promise<Req> {
	return routes.editImageProFlash({
		image: png(bytesToBase64(await encodePngBytes(stowCanvas(plan)))),
		method: 'text',
		description: stowPrompt(src),
		seed,
		no_background: true
	});
}

// ---------- result ----------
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

/** Extent (px) of the opaque px along their principal axis (`length`) and across it (`width`), and that axis's degrees
 *  from upright (`tilt`). */
export function axisExtent(im: Img): { length: number; width: number; tilt: number } {
	const xs: number[] = [],
		ys: number[] = [];
	for (let p = 0; p < im.w * im.h; p++)
		if (im.data[p * 4 + 3]) {
			xs.push(p % im.w);
			ys.push((p / im.w) | 0);
		}
	if (xs.length < 2) return { length: xs.length, width: xs.length, tilt: 0 };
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
	return {
		length: span(along),
		width: span(across),
		tilt: 90 - Math.abs((th * 180) / Math.PI)
	};
}
const maskOf = (im: Img) => {
	const m = new Uint8Array(im.w * im.h);
	for (let p = 0; p < m.length; p++) m[p] = im.data[p * 4 + 3] ? 1 : 0;
	return m;
};
/** Opaque px farther than `gap` px from the largest part, joined part by part. Flagged, never removed. */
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
export interface StowFacingMetrics {
	area: number;
	detached: number;
	length: number;
	snapError: number;
	/** Opaque px of the baked view that fell outside the stowed layer's frame. */
	clipped: number;
}
/** The held art's largest length over its facings: what the `length` check compares against. */
const heldLength = (src: StowSource) =>
	Math.max(
		0,
		...Object.values(src.facings).flatMap((f) => (f?.held ? [axisExtent(f.held).length] : []))
	);
/** The flag-only checks of one facing's stored cell. */
export function stowChecks(
	dir: DirectionName,
	layer: Img,
	o: { heldLength: number; snapError: number; clipped: number }
): { checks: StowCheck[]; metrics: StowFacingMetrics } {
	const checks: StowCheck[] = [];
	let area = 0;
	for (let i = 3; i < layer.data.length; i += 4) if (layer.data[i]) area++;
	const detached = detachedPx(layer);
	if (detached) checks.push('detached');
	const { length } = axisExtent(layer);
	if (
		!isProfile(dir) &&
		o.heldLength > 0 &&
		(length < STOW_CHECKS.length[0] * o.heldLength || length > STOW_CHECKS.length[1] * o.heldLength)
	)
		checks.push('length');
	if (o.snapError > STOW_CHECKS.paletteMean) checks.push('palette');
	if (o.clipped) checks.push('frame');
	return {
		checks,
		metrics: {
			area,
			detached,
			length: +length.toFixed(1),
			snapError: +o.snapError.toFixed(1),
			clipped: o.clipped
		}
	};
}

export interface StowCallResult {
	/** The decoded result image, or undefined when the call failed. */
	image?: Img;
	provenance?: Provenance;
}
export interface StowResult {
	/** The stowed look to save on the item, or undefined when the call produced no usable item. */
	stow?: ItemStow;
	/** Its new cell images by hash, saved like any item's cells (saveItem). */
	images: Map<Sha256, Img>;
	metrics: Partial<Record<DirectionName, StowFacingMetrics>>;
	/** No look, and PixelLab may still have drawn and charged one: the request was lost, or its image is gone. */
	unconfirmed?: true;
}
/** The share of both silhouettes the two images have in common, from their top-left corners. */
function alike(a: Img, b: Img): number {
	let both = 0,
		either = 0;
	for (let y = 0; y < Math.max(a.h, b.h); y++)
		for (let x = 0; x < Math.max(a.w, b.w); x++) {
			const inA = x < a.w && y < a.h && a.data[(y * a.w + x) * 4 + 3] > 0,
				inB = x < b.w && y < b.h && b.data[(y * b.w + x) * 4 + 3] > 0;
			if (inA && inB) both++;
			if (inA || inB) either++;
		}
	return either ? both / either : 1;
}
const opaqueArea = (im: Img) => {
	let n = 0;
	for (let i = 3; i < im.data.length; i += 4) if (im.data[i]) n++;
	return n;
};
/** Whether an item drawn beside the held art is enough of it to be the master (STOW_BESIDE). */
const isWhole = (item: Img, held: Img) =>
	axisExtent(item).length >= STOW_BESIDE.length * axisExtent(held).length &&
	opaqueArea(item) >= STOW_BESIDE.area * opaqueArea(held);
/** Whether a trimmed item has an empty row inside: cut in two where the hand hid it. */
const isCut = (im: Img) =>
	Array.from({ length: im.h }, (_, y) => im.data.subarray(y * im.w * 4, (y + 1) * im.w * 4)).some(
		(row) => !row.some((value, i) => i % 4 === 3 && value)
	);
/** The master of a result with no whole item beside the held art, so a paid call is not wasted. PixelLab draws some items
 *  over the reference panel instead: standing upright and whole, with the part the hand hid filled in or in another shape
 *  than the held art (a repainted reference keeps its shape and its gap). Failing that, a shield is held whole and upright, facing the viewer, which is the view asked for, so its
 *  held art serves; its fill tells it, as a slanted sword's rows are wide too. Undefined for anything else. */
function instead(out: Img, sent: Img): Img | undefined {
	const held = trim(sent),
		over = trim(masterParts(out, sent, undefined, true));
	const was = axisExtent(held),
		now = axisExtent(over);
	if (
		now.tilt <= STOW_OVER.upright &&
		now.length >= STOW_OVER.length * was.length &&
		!isCut(over) &&
		(isCut(held) || alike(over, held) <= STOW_OVER.alike)
	)
		return over;
	return opaqueArea(held) >= STOW_OVER.shield * was.length ** 2 ? held : undefined;
}
/** The item alone from the call's result: what PixelLab drew in the empty panel (the reference panel ignored), cut to
 *  its box at the held art's scale. A result of another size is scaled to the canvas sent (a paid call is never thrown
 *  away for a pixel); the length check still flags one drawn off-size. One drawn upside down is turned. Undefined when nothing usable came back. */
export function extractMaster(plan: SentCanvas, result: Img): Img | undefined {
	const { w, h } = plan.layout;
	const out = result.w === w && result.h === h ? result : resize(result, w, h);
	const sent = stowCanvas(plan);
	const beside = trim(masterParts(out, sent));
	const found = isWhole(beside, trim(sent)) ? beside : instead(out, sent);
	if (!found) return undefined;
	const master = hiltUp(found);
	const s = plan.layout.scale;
	return s < 1
		? resize(master, Math.max(1, Math.round(master.w / s)), Math.max(1, Math.round(master.h / s)))
		: master;
}
/** Turn the call's result into the stowed look: extract and snap the master, bake it into every facing, check them. */
export async function finishStow(
	src: StowSource,
	plan: SentCanvas,
	result: StowCallResult
): Promise<StowResult> {
	const facingDirs = Object.keys(src.facings) as DirectionName[];
	const raw = result.image && extractMaster(plan, result.image);
	if (!raw) return { images: new Map(), metrics: {} };
	const snapped = snapToPalette(raw, heldPalette(src)),
		meanError = snapped.meanError;
	// A master drawn at the wrong size (tiny bodies came back 1.4x long) is scaled to the held art's length plus the grip
	// the hand hid, and flagged in every facing, since nearest-neighbor scaling roughens pixel art.
	const length = heldLength(src),
		drawn = axisExtent(snapped.image).length,
		offSize =
			length > 0 &&
			(drawn < STOW_CHECKS.length[0] * length || drawn > STOW_CHECKS.length[1] * length);
	const fit = offSize ? (STOW_GRIP * length) / drawn : 1;
	const master = offSize
		? resizeMaster(
				snapped.image,
				Math.max(1, Math.round(snapped.image.w * fit)),
				Math.max(1, Math.round(snapped.image.h * fit))
			)
		: snapped.image;
	const baked = bakeStow(master, src.hand, src.facings);
	// One pad on every side, so a mirrored facing flips about the same pivot (centeredMirrorFrame); capped at a 256 px canvas.
	const cap = Math.max(0, Math.floor((FLASH.max - Math.max(src.cell.w, src.cell.h)) / 2));
	const beyond = overhang(baked, src.cell);
	const pad = Math.min(cap, Math.max(src.heldPad, beyond + STOW_MARGIN));
	const size = { w: src.cell.w + 2 * pad, h: src.cell.h + 2 * pad };
	const images = new Map<Sha256, Img>(),
		cells: NonNullable<Layer['cells']> = {},
		checks: ItemStow['checks'] = {},
		metrics: StowResult['metrics'] = {};
	for (const dir of facingDirs) {
		const facing = src.facings[dir]!,
			view = baked[dir];
		if (!view) continue;
		const stored = makeImg(size.w, size.h);
		over(stored, view.sprite, view.at.x + pad, view.at.y + pad);
		let total = 0;
		for (let i = 3; i < view.sprite.data.length; i += 4) if (view.sprite.data[i]) total++;
		const kept = stored.data.reduce((n, v, i) => n + (i % 4 === 3 && v ? 1 : 0), 0);
		if (!kept) continue;
		const result = stowChecks(dir, stored, {
			heldLength: length,
			snapError: meanError,
			clipped: total - kept
		});
		if (offSize && !result.checks.includes('length')) result.checks.push('length');
		const hash = await cellHash(stored);
		images.set(hash, stored);
		(cells[facing.standing] ??= {})[dir] = [hash];
		metrics[dir] = result.metrics;
		if (result.checks.length) checks[dir] = result.checks;
	}
	if (!images.size) return { images, metrics };
	const produced = Object.entries(cells).flatMap(([clip, dirs]) =>
		Object.keys(dirs).map((dir) => `${clip}/${dir}/0` as CellKey)
	);
	const target = STOW_TARGETS[src.target];
	return {
		stow: {
			target: src.target,
			layer: {
				id: 'stow',
				role: target.inner.role,
				z: src.z,
				cells,
				...(pad
					? {
							cell: size,
							pivot: { x: src.pivot.x + pad, y: src.pivot.y + pad }
						}
					: {})
			},
			...(isWide(master) ? { outer: true as const } : {}),
			...(Object.keys(checks).length ? { checks } : {}),
			provenance: result.provenance ? [{ ...result.provenance, produced }] : []
		},
		images,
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
	return stowChecks(dir, stored, {
		heldLength: heldLength(src),
		snapError: snapToPalette(stored, palette).meanError,
		clipped: 0
	}).checks;
}

// ---------- run ----------
const newSeed = () => 1 + Math.floor(Math.random() * 2_000_000);
/** What finishing a sent drawing needs beyond its ledger record, kept by the caller from before the request is queued, so
 *  a reload loses nothing that was paid for (finishSentStow). */
export interface StowTicket {
	/** The request's activity scope. Every order has its own, so with the hash it names one ledger record: the hash alone can
	 *  repeat (the same art and seed on a copied character). */
	scope: string;
	requestHash: string;
	layout: MasterCanvas;
	/** What it is drawn from, so a later change to the held art flags it (stowStale). */
	from: NonNullable<ItemStow['from']>;
}
/** Send the call once through the queue (Activity lists it), wait for it and build the stowed look. Nothing is ever
 *  resent automatically. Canceled before it was queued, it throws; once queued, a canceled flow still waits for the result
 *  (a sent call is paid) and returns it with `canceled`, so the caller saves what landed. The caller has shown the estimate
 *  and collected consent, stores the ticket in `keep` (a failure there stops before anything is sent), then saves `stow`
 *  and `images` on the item as an undoable edit. */
export async function generateStow(
	p: Project,
	itemId: string,
	o: {
		signal?: AbortSignal;
		seed?: number;
		activityScope?: string;
		keep?: (ticket: StowTicket) => Promise<unknown>;
	} = {}
): Promise<StowResult & { plan: StowPlan; canceled?: true }> {
	const src = stowSource(p, itemId),
		plan = planStow(src);
	const req = await stowRequest(src, plan, o.seed ?? newSeed());
	const item = p.manifest.items.find((entry) => entry.id === itemId)!;
	const from = {
		dir: plan.reference,
		cells: heldStanding(p.manifest, item, plan.reference)
	};
	const scope = o.activityScope ?? `stow:${crypto.randomUUID()}`;
	await o.keep?.({
		scope,
		requestHash: (await requestIdentity(req)).requestHash,
		layout: plan.layout,
		from
	});
	const rec = await queue.enqueue(req, {
		signal: o.signal,
		label: `stow ${itemId}`,
		title: message('activity.titleStowCall', { name: src.item.name }),
		activityScope: scope,
		minimumTier: STANDING_ITEM_FLASH_MINIMUM_TIER,
		bindSubmitCredential: true
	});
	// no signal: a canceled flow still waits for what it queued, so a paid result is never thrown away
	const finished = await settledStow(src, plan, from, await queue.settled(rec.id));
	return { ...finished, plan, ...(o.signal?.aborted ? { canceled: true as const } : {}) };
}
/** Build the look a drawing sent earlier bought, from its settled ledger record `r`: no request is ever made here. `p` is
 *  the character as saved now. */
export async function finishSentStow(
	p: Project,
	itemId: string,
	ticket: StowTicket,
	r: JobRec
): Promise<StowResult> {
	const input = r.inputs[0] ? await getBlob(r.inputs[0]) : undefined;
	if (!input) throw new Error('The stowed look request has no saved input image.');
	return settledStow(
		stowSource(p, itemId),
		{ layout: ticket.layout, canvas: await decodePng(input) },
		ticket.from,
		r
	);
}
async function settledStow(
	src: StowSource,
	sent: SentCanvas,
	from: StowTicket['from'],
	r: JobRec
): Promise<StowResult> {
	const sha =
		r.state === 'done' ? [...(r.jobs[0]?.results ?? [])].sort(frameOrder)[0]?.sha : undefined;
	const blob = sha ? await getBlob(sha) : undefined;
	if (sha && !blob) console.error('stow', `result ${sha} is missing from storage`);
	const cells = Object.entries(src.facings).map(([dir, f]) =>
		cellKey(f!.standing, dir as DirectionName, 0)
	);
	const seed = (r.params as { seed: number }).seed;
	// a failed call that PixelLab billed still counts in the recorded cost
	const provenance =
		r.state === 'done' || reportedUsage(r)
			? toProv(r, { cells, seed, rerolls: 0, old: [] })
			: undefined;
	const finished = await finishStow(src, sent, {
		...(blob ? { image: await decodePng(blob) } : {}),
		...(provenance ? { provenance } : {})
	});
	if (finished.stow) finished.stow.from = from;
	if (r.state === 'lost' || (sha && !blob)) finished.unconfirmed = true;
	return finished;
}
