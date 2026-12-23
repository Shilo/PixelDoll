// Joint follow (docs/architecture/joint-follow.md): an item without frames for a move or State shows its Standing art
// moved, and optionally turned, with its slot's joint in each missing frame. Nothing is stored: a view of the project fills
// the gaps, and Play mode and every export read that same view, so engines keep reading ordinary cells. Drawn frames and
// authored transparency always win. A clip and facing fills completely or not at all: one frame without a joint to follow
// leaves the item hidden there, as before, instead of blinking.
import { cellHash, humanoidBody, type AnchorId, type Keypoint, type Rig } from '../rig/rig.ts';
import { ANCHOR_LABELS } from '../rig/skeleton.ts';
import { handsAsDrawn, keypointsAt, standingMove } from '../equipment/refit.ts';
import { kpAt } from '../items/items.ts';
import {
	cellImg,
	compareDraws,
	layerCell,
	layerFrame,
	missingCells,
	resolveZ
} from '../runtime/paperdoll.js';
import { makeImg, type Img } from '../image/png.ts';
import { matchBody } from './bodyMatch.ts';
import { frontHeldPieces } from './split.ts';
import { replayable } from '../frames/history.ts';
import type {
	CellKey,
	DirectionName,
	Item,
	Layer,
	Manifest,
	Project,
	Sha256,
	Slot
} from '../store/manifest.ts';

export type FollowMode = NonNullable<Item['follow']>;
/** Why a followed frame needs a look: the bone points at the camera, so the Standing angle was kept ('angle'); part of
 *  the item left its canvas ('clipped'); or a moved (not turned) item no longer sits on the body ('body'). */
export type FollowCheck = 'angle' | 'clipped' | 'body';
export interface FollowedItem {
	/** Filled cells, in clip, facing and cell order (mirrored facings read their source's). */
	readonly cells: readonly CellKey[];
	/** Checks that failed per filled cell. Works out the followed pixels on first read. */
	readonly checks: Readonly<Partial<Record<CellKey, readonly FollowCheck[]>>>;
}

/** Slots that follow by default (owner decisions 2026-12-03); every other slot hides its gaps until switched on. */
const DEFAULTS: Readonly<Record<string, FollowMode>> = {
	main_hand: 'turn',
	off_hand: 'turn',
	head: 'move',
	face_acc: 'move',
	facial_hair: 'move',
	// Followed hair matched real walk and slash frames within 0.6 px on the offline bench.
	hair: 'move',
	neck: 'move',
	// A backpack, quiver or cape staying on the back beats vanishing; torso turns are too small to be worth turning.
	back: 'move'
};
/** Turns smaller than this stay at the Standing angle: short bones make small angles noise. */
export const FOLLOW_DEAD_BAND = 15;
/** Turns snap to this step so a clip reuses a few clean angles. */
export const FOLLOW_STEP = 22.5;
/** A target bone shorter than this share of its Standing length points at the camera; its angle is noise. */
const FORESHORTENED = 0.5;
/** Share of the item's pixels over the body in Standing that must stay over or beside it (refit's limits). */
const KEPT_ON_BODY = 0.7,
	KEPT_REACH = 2;
/** A joint items can follow: a slot anchor, or the derived back point between the neck and the hips. */
export type FollowJoint = AnchorId | 'back';
export const FOLLOW_JOINTS: readonly FollowJoint[] = [
	'head',
	'neck',
	'back',
	'hip',
	'hand_r',
	'hand_l',
	'foot_r',
	'foot_l'
];
const HIPS = ['LEFT HIP', 'RIGHT HIP'];
/** Where the back joint sits from the neck toward the hip midpoint: the fraction the live walk and cape benches used
 *  (docs/research/2026-12-07-weapon-holstering/live-tests-2). Follow is move only, so it only sets how much torso lean
 *  carries into the item. */
export const BACK_SHARE = 0.35;
/** Each joint as a weighted blend of slot anchors; only the back joint mixes two. */
const PARTS: Readonly<Record<FollowJoint, readonly (readonly [AnchorId, number])[]>> = {
	head: [['head', 1]],
	neck: [['neck', 1]],
	back: [
		['neck', 1 - BACK_SHARE],
		['hip', BACK_SHARE]
	],
	hip: [['hip', 1]],
	hand_r: [['hand_r', 1]],
	hand_l: [['hand_l', 1]],
	foot_r: [['foot_r', 1]],
	foot_l: [['foot_l', 1]]
};
/** The bone that turns each joint: from its parent joint to the joint. */
const BONES: Readonly<Record<FollowJoint, readonly [string[], string[]]>> = {
	hand_r: [['RIGHT ELBOW'], ['RIGHT ARM']],
	hand_l: [['LEFT ELBOW'], ['LEFT ARM']],
	foot_r: [['RIGHT KNEE'], ['RIGHT LEG']],
	foot_l: [['LEFT KNEE'], ['LEFT LEG']],
	head: [['NECK'], ANCHOR_LABELS.head],
	neck: [HIPS, ['NECK']],
	back: [HIPS, ['NECK']],
	hip: [HIPS, ['NECK']]
};

export const isFollowJoint = (joint: string | undefined): joint is FollowJoint =>
	FOLLOW_JOINTS.includes(joint as FollowJoint);
/** The joint a slot follows unless a custom category picks another: the back point for the back profile (capes, packs and
 *  quivers hang from the back, built-in and custom copies alike), else the slot's attachment anchor. */
export const defaultFollowJoint = (slot: Slot | undefined): FollowJoint | undefined => {
	const joint = (slot?.profile ?? slot?.id) === 'back' ? 'back' : slot?.anchor;
	return isFollowJoint(joint) ? joint : undefined;
};
/** The joint a slot's items follow: its own choice (custom categories), else its default. */
export const followJoint = (slot: Slot | undefined): FollowJoint | undefined => {
	const own = slot?.joint;
	return isFollowJoint(own) ? own : defaultFollowJoint(slot);
};

/** What a slot's items do by default where they have no frames. A custom category follows the built-in it copies; plain
 *  accessories ("Over basic clothing") hide; a held category turns with its hand. On a four-legged body everything worn
 *  follows: a blanket or armor lies on a trunk that hardly bends, and gear whose place does not show in the body's pixels
 *  (leg wraps) stays hidden anyway (placePairs). */
export function followDefault(slot: Slot | undefined, rig: Pick<Rig, 'template'>): FollowMode {
	if (!slot || !followJoint(slot)) return 'off';
	if (slot.class === 'held') return 'turn';
	return DEFAULTS[slot.profile ?? slot.id] ?? (humanoidBody(rig) ? 'off' : 'move');
}

/** The joint available to a fitted item that owns its follow setting. */
export function itemFollowJoint(m: Pick<Manifest, 'slots' | 'rig'>, item: Item) {
	if (
		item.id === m.rig.baseItem ||
		item.unfitted ||
		item.variantOf ||
		item.baseHash !== m.rig.baseHash
	)
		return undefined;
	return followJoint(m.slots.find(({ id }) => id === item.slot));
}

/** Store a choice only when it differs from the category default. */
export const followOverride = (mode: FollowMode | 'category', categoryDefault: FollowMode) =>
	mode === 'category' || mode === categoryDefault ? undefined : mode;

/** An item's effective mode: its own choice, else its slot's default. The body, unfitted copies (worn as drawn for another
 *  body, never extended) and items drawn for an earlier body never follow. */
export function followMode(m: Pick<Manifest, 'slots' | 'items' | 'rig'>, item: Item): FollowMode {
	const owner = item.variantOf ? (m.items.find((it) => it.id === item.variantOf) ?? item) : item;
	if (owner.id === m.rig.baseItem || owner.unfitted || owner.baseHash !== m.rig.baseHash)
		return 'off';
	const slot = m.slots.find((s) => s.id === owner.slot);
	if (!followJoint(slot)) return 'off';
	return owner.follow ?? followDefault(slot, m.rig);
}

type Point = { x: number; y: number };
const point = (k: Keypoint[] | undefined, labels: readonly string[], cell: Rig['cell']) => {
	const p = kpAt(k, [...labels], cell, 0);
	return p && { x: p[0], y: p[1] };
};
/** The patch-tracked anchor of a cell at its pixel center; a mirrored facing without its own row reflects its source's. */
function trackedAt(rig: Rig, anchor: AnchorId, clip: string, dir: DirectionName, cell: number) {
	const track = rig.anchors?.[anchor]?.[clip];
	const own = track?.[dir]?.[cell];
	if (own?.every(Number.isFinite)) return { x: own[0] + 0.5, y: own[1] + 0.5 };
	const mirror = rig.directions.find((d) => d.id === dir)?.mirrorOf;
	const src = mirror ? track?.[mirror]?.[cell] : undefined;
	return src?.every(Number.isFinite)
		? { x: rig.cell.w - 1 - src[0] + 0.5, y: src[1] + 0.5 }
		: undefined;
}
/** The weighted blend of a joint's parts, or undefined when one part has no place. */
function blend(
	parts: readonly (readonly [AnchorId, number])[],
	at: (anchor: AnchorId) => Point | undefined
) {
	let x = 0,
		y = 0;
	for (const [anchor, weight] of parts) {
		const p = at(anchor);
		if (!p) return undefined;
		x += p.x * weight;
		y += p.y * weight;
	}
	return { x, y };
}
/** A joint's place (body px) and its parent-to-joint bone in the source and target cells, or undefined without both places.
 *  Both cells use the same kind of point, so a systematic offset between kinds never becomes a shift: the back joint uses
 *  tracked neck and hip anchors only when both exist in both cells, else observed keypoints, never a mix. */
export function jointPair(
	m: Manifest,
	joint: FollowJoint,
	dir: DirectionName,
	from: [string, number],
	to: [string, number]
) {
	const { rig } = m;
	const parts = PARTS[joint];
	const ks = keypointsAt(m, from[0], dir, from[1]),
		kt = keypointsAt(m, to[0], dir, to[1]);
	const bone = (k: Keypoint[] | undefined): Point | undefined => {
		const [parent, child] = BONES[joint];
		const p = point(k, parent, rig.cell),
			c = point(k, child, rig.cell);
		return p && c ? { x: c.x - p.x, y: c.y - p.y } : undefined;
	};
	const tracked = ([clip, cell]: [string, number]) =>
		blend(parts, (anchor) => trackedAt(rig, anchor, clip, dir, cell));
	const observed = (k: Keypoint[] | undefined) =>
		blend(parts, (anchor) => point(k, ANCHOR_LABELS[anchor], rig.cell));
	const ts = tracked(from),
		tt = tracked(to);
	const ps = ts && tt ? ts : observed(ks),
		pt = ts && tt ? tt : observed(kt);
	return ps && pt
		? { source: { at: ps, bone: bone(ks) }, target: { at: pt, bone: bone(kt) } }
		: undefined;
}

const wrap = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;
/** The snapped turn from the source bone to the target bone, and whether the target bone was too short to trust. */
export function followAngle(source?: Point, target?: Point): { angle: number; check?: 'angle' } {
	if (!source || !target) return { angle: 0, check: 'angle' };
	const ls = Math.hypot(source.x, source.y),
		lt = Math.hypot(target.x, target.y);
	if (!ls || lt < ls * FORESHORTENED) return { angle: 0, check: 'angle' };
	const delta = wrap(
		((Math.atan2(target.y, target.x) - Math.atan2(source.y, source.x)) * 180) / Math.PI
	);
	if (Math.abs(delta) < FOLLOW_DEAD_BAND) return { angle: 0 };
	// Rounded half away from zero, so a facing and its mirror turn by the same amount in opposite directions.
	const steps = Math.sign(delta) * Math.round(Math.abs(delta) / FOLLOW_STEP);
	const snapped = wrap(steps * FOLLOW_STEP);
	return { angle: snapped === -180 ? 180 : snapped };
}

/** Exact sine and cosine on quarter turns, so 90 degree multiples swap pixels without floating point drift. */
function trig(deg: number): [number, number] {
	const q = ((deg % 360) + 360) % 360;
	if (q === 0) return [0, 1];
	if (q === 90) return [1, 0];
	if (q === 180) return [0, -1];
	if (q === 270) return [-1, 0];
	const r = (deg * Math.PI) / 180;
	return [Math.sin(r), Math.cos(r)];
}

/**
 * The source image turned by `angle` degrees about the pivot pixel and moved by (dx, dy). y points down, so a positive
 * angle turns clockwise. Nearest neighbor: every output pixel is an exact copy of a source pixel. `clipped` counts opaque
 * source pixels whose new place falls off the canvas.
 */
export function followPixels(
	src: Img,
	pivot: readonly [number, number],
	dx: number,
	dy: number,
	angle: number
): { image: Img; clipped: number } {
	const out: Img = { w: src.w, h: src.h, data: new Uint8ClampedArray(src.data.length) };
	const [sin, cos] = trig(angle);
	const [px, py] = pivot;
	let clipped = 0;
	for (let y = 0; y < src.h; y++)
		for (let x = 0; x < src.w; x++) {
			if (!src.data[(y * src.w + x) * 4 + 3]) continue;
			const u = x - px,
				v = y - py;
			const X = px + dx + Math.floor(u * cos - v * sin + 0.5),
				Y = py + dy + Math.floor(u * sin + v * cos + 0.5);
			if (X < 0 || Y < 0 || X >= src.w || Y >= src.h) clipped++;
		}
	for (let Y = 0; Y < out.h; Y++)
		for (let X = 0; X < out.w; X++) {
			const u = X - px - dx,
				v = Y - py - dy;
			const x = px + Math.floor(u * cos + v * sin + 0.5),
				y = py + Math.floor(-u * sin + v * cos + 0.5);
			if (x < 0 || y < 0 || x >= src.w || y >= src.h) continue;
			const s = (y * src.w + x) * 4;
			if (!src.data[s + 3]) continue;
			out.data.set(src.data.subarray(s, s + 4), (Y * out.w + X) * 4);
		}
	return { image: out, clipped };
}

/** Transformed images by source image and transform: rebuilding a view (every recolor or edit) reuses them. */
const transformed = new WeakMap<Img, Map<string, { image: Img; clipped: number }>>();
export function cachedPixels(
	src: Img,
	pivot: [number, number],
	dx: number,
	dy: number,
	angle: number
) {
	let byTransform = transformed.get(src);
	if (!byTransform) transformed.set(src, (byTransform = new Map()));
	const key = `${pivot}:${dx},${dy}:${angle}`;
	let hit = byTransform.get(key);
	if (!hit) byTransform.set(key, (hit = followPixels(src, pivot, dx, dy, angle)));
	return hit;
}

/** A project's images (read through, never copied, so later loads show) plus followed images worked out on first read, so
 *  a view costs nothing for clips never drawn. */
export class FollowImages extends Map<string, Img> {
	readonly recipes = new Map<string, () => Img>();
	constructor(private readonly base: Map<string, Img>) {
		super();
	}
	override get(key: string) {
		const known = super.get(key) ?? this.base.get(key);
		if (known || !this.recipes.has(key)) return known;
		const image = this.recipes.get(key)!();
		this.recipes.delete(key);
		super.set(key, image);
		return image;
	}
	override has(key: string) {
		return super.has(key) || this.base.has(key) || this.recipes.has(key);
	}
	override get size() {
		return this.base.size + super.size + this.recipes.size;
	}
	private settle() {
		for (const key of [...this.recipes.keys()]) this.get(key);
	}
	override *entries(): MapIterator<[string, Img]> {
		this.settle();
		yield* this.base.entries();
		yield* super.entries();
	}
	override *keys(): MapIterator<string> {
		for (const [key] of this.entries()) yield key;
	}
	override *values(): MapIterator<Img> {
		for (const [, value] of this.entries()) yield value;
	}
	override forEach(fn: (value: Img, key: string, map: Map<string, Img>) => void, self?: unknown) {
		for (const [key, value] of this.entries()) fn.call(self, value, key, this);
	}
	override [Symbol.iterator]() {
		return this.entries();
	}
}

const FOLLOW_KEY = 'follow:';
const views = new WeakMap<Project, Project>();
const infos = new WeakMap<Project, Map<string, FollowedItem>>();

/** The followed cells of each item in a view made by followView or materializeFollow (none for any other project). */
export const followInfo = (view: Project): ReadonlyMap<string, FollowedItem> =>
	infos.get(view) ?? new Map();

const opaqueAt = (im: Img | null | undefined, x: number, y: number) =>
	!!im && x >= 0 && y >= 0 && x < im.w && y < im.h && im.data[(y * im.w + x) * 4 + 3] > 0;

type BodyCells = { frame: ReturnType<typeof layerFrame>; image: Img | null }[] | undefined;
/** The body's layers in a cell, as Play reads them. */
const bodyAt = (project: Project, clip: string, dir: DirectionName, i: number): BodyCells => {
	const { rig } = project.manifest;
	return project.manifest.items
		.find((it) => it.id === rig.baseItem)
		?.layers.map((layer) => ({
			frame: layerFrame(rig, layer),
			image: cellImg(project, layer, clip, dir, i)
		}));
};
/** Share of the body's height, from its top, whose opaque columns place the outline point: the head and shoulders, which
 *  swinging arms and legs barely reach. */
const OUTLINE_BAND = 0.4;
const outlines = new WeakMap<Project, Map<string, Point | null>>();
/** A free, deterministic body point from the cell's opaque pixels alone (body px): the median column of the top
 *  OUTLINE_BAND of the body at its top row. Only differences between two cells of one facing mean anything, so it stands in
 *  for a joint where a clip has none (jointless). */
function outlineAt(project: Project, clip: string, dir: DirectionName, i: number) {
	let memo = outlines.get(project);
	if (!memo) outlines.set(project, (memo = new Map()));
	const key = `${clip}/${dir}/${i}`;
	if (memo.has(key)) return memo.get(key) ?? undefined;
	const { rig } = project.manifest;
	const pixels: [number, number][] = [];
	for (const { frame, image } of bodyAt(project, clip, dir, i) ?? [])
		for (let y = 0; image && y < image.h; y++)
			for (let x = 0; x < image.w; x++)
				if (image.data[(y * image.w + x) * 4 + 3])
					pixels.push([x - frame.x + rig.pivot.x, y - frame.y + rig.pivot.y]);
	let found: Point | null = null;
	if (pixels.length) {
		let top = Infinity,
			bottom = -Infinity;
		for (const [, y] of pixels) {
			top = Math.min(top, y);
			bottom = Math.max(bottom, y);
		}
		const below = top + Math.max(1, Math.round((bottom - top + 1) * OUTLINE_BAND));
		const xs = pixels
			.filter(([, y]) => y < below)
			.map(([x]) => x)
			.sort((a, b) => a - b);
		found = { x: xs[(xs.length - 1) >> 1] + 0.5, y: top + 0.5 };
	}
	memo.set(key, found);
	return found ?? undefined;
}
type JointPair = NonNullable<ReturnType<typeof jointPair>>;
const jointlessClips = new WeakMap<Manifest, Map<string, boolean>>();
/** Whether a clip records no joint at all in a facing: no keypoints or measured joints in any cell, not even a set too
 *  incomplete to use (keypointsAt ignores those), and no tracked anchors. Only there may the body outline stand in for a
 *  joint, whatever other clips have: making a held item finds Standing's joints alone. */
function jointless(m: Manifest, clip: string, dir: DirectionName) {
	let memo = jointlessClips.get(m);
	if (!memo) jointlessClips.set(m, (memo = new Map()));
	const key = `${clip}/${dir}`,
		known = memo.get(key);
	if (known !== undefined) return known;
	const { rig } = m;
	const drawn = rig.directions.find((d) => d.id === dir)?.mirrorOf ?? dir,
		source = rig.animations.find((a) => a.id === clip)?.sources?.[drawn];
	const found =
		!Object.values(rig.anchors ?? {}).some((track) => track?.[clip]?.[drawn]?.length) &&
		![...(source?.keypoints ?? []), ...(source?.measured ?? [])].some((joints) => joints?.length);
	memo.set(key, found);
	return found;
}
/** The whole pixels a pair moves an item by. */
export const pairShift = ({ source, target }: JointPair) => ({
	dx: Math.round(target.at.x - source.at.x),
	dy: Math.round(target.at.y - source.at.y)
});
/**
 * Where an item moves from its Standing cell `from` into each cell of `to`: the joint's pairs when every cell has one.
 * With `worn`, the item's own layers, a move-only follow is then corrected by the body's pixels under it (matchBody).
 * Without a joint in the whole clip and facing (jointless) those pixels place it alone, `approximate`; where they do not
 * match, `outline` falls back to the body outline (outlineAt). Neither goes into a State, whose pose (sitting, lying) draws
 * the body anew and moves the outline far from the back. Never a mix within one clip and facing, so a kind change never
 * jumps. Undefined when nothing places every cell (all or nothing).
 */
export function placePairs(
	project: Project,
	joint: FollowJoint,
	dir: DirectionName,
	from: [string, number],
	to: readonly [string, number][],
	outline: boolean,
	worn?: readonly Layer[]
): { pairs: JointPair[]; approximate: boolean } | undefined {
	const m = project.manifest;
	const joints = to.map((cell) => jointPair(m, joint, dir, from, cell));
	const jointed = joints.every((pair): pair is JointPair => !!pair);
	if (
		to.some(([clip]) => m.rig.animations.find((a) => a.id === clip)?.kind === 'state') ||
		(!jointed && to.some(([clip]) => !jointless(m, clip, dir)))
	)
		return jointed ? { pairs: joints, approximate: false } : undefined;
	const matched =
		worn && matchBody(project, worn, dir, from, to, jointed ? joints.map(pairShift) : undefined);
	if (matched) {
		const middle = { x: m.rig.cell.w / 2, y: m.rig.cell.h / 2 };
		return {
			pairs: matched.map(({ dx, dy }, n) => {
				const source = joints[n]?.source ?? { at: middle, bone: undefined };
				return {
					source,
					target: { at: { x: source.at.x + dx, y: source.at.y + dy }, bone: undefined }
				};
			}),
			approximate: !jointed
		};
	}
	if (jointed) return { pairs: joints, approximate: false };
	// The outline reads the top of the body as head and shoulders: right for an upright body only.
	if (!outline || !humanoidBody(m.rig)) return undefined;
	const at = outlineAt(project, from[0], dir, from[1]);
	const pairs = to.map(([clip, i]): JointPair | undefined => {
		const target = outlineAt(project, clip, dir, i);
		return at && target
			? { source: { at, bone: undefined }, target: { at: target, bone: undefined } }
			: undefined;
	});
	return pairs.every((pair): pair is JointPair => !!pair)
		? { pairs, approximate: true }
		: undefined;
}
/** Whether a body pixel (or one within `reach` of it) is opaque in any of the body's layers. */
const onBody = (rig: Rig, bodies: BodyCells, x: number, y: number, reach: number) =>
	!!bodies?.some(({ frame, image }) => {
		for (let b = -reach; b <= reach; b++)
			for (let a = -reach; a <= reach; a++)
				if (opaqueAt(image, x + a - rig.pivot.x + frame.x, y + b - rig.pivot.y + frame.y))
					return true;
		return false;
	});
/** Of an item's pixels over the body in the source cell, whether enough stay over or beside the body once moved: a moved
 *  (not turned) item should stay where it sat. `sources` and `outs` are per layer of `layers`. */
export function keptOnBody(
	project: Project,
	layers: readonly Layer[],
	sources: readonly (Img | null)[],
	from: [string, DirectionName, number],
	to: [string, DirectionName, number],
	outs: readonly (Img | null)[]
) {
	const { rig } = project.manifest;
	const before = bodyAt(project, ...from),
		after = bodyAt(project, ...to);
	let over = 0,
		kept = 0;
	layers.forEach((layer, n) => {
		const src = sources[n],
			out = outs[n];
		if (!src || !out) return;
		const f = layerFrame(rig, layer);
		for (let y = 0; y < src.h; y++)
			for (let x = 0; x < src.w; x++)
				if (
					src.data[(y * src.w + x) * 4 + 3] &&
					onBody(rig, before, x - f.x + rig.pivot.x, y - f.y + rig.pivot.y, 0)
				)
					over++;
		for (let y = 0; y < out.h; y++)
			for (let x = 0; x < out.w; x++)
				if (
					out.data[(y * out.w + x) * 4 + 3] &&
					onBody(rig, after, x - f.x + rig.pivot.x, y - f.y + rig.pivot.y, KEPT_REACH)
				)
					kept++;
	});
	return !over || Math.min(kept, over) / over >= KEPT_ON_BODY;
}

/**
 * Held art split before 2026-12-07 kept the off-body part of a piece that crosses the body in its back layer, under every
 * worn layer, so trousers or a robe cut a bat drawn across the legs. Every stored held cell whose halves share a canvas
 * reads as splitFgBg splits now (frontHeldPieces), worked out when first read; cells with nothing to move keep their pixels.
 * Mirrored facings read their source's cells. A frame whose back half still holds a Fix frames edit of it keeps the split
 * the user drew. Returns the project itself when no held item has both halves.
 */
/** Whether a stored held cell has a piece in both halves (a back pixel beside a front pixel), by its stored images: alpha
 *  is the same in every recolor. Cells without one keep their stored art, so a project whose held art is already split this
 *  way is its own view. */
const spanning = new WeakMap<Img, WeakMap<Img, boolean>>();
function spans(fg: string, bg: string, project: Project) {
	const f = project.images.get(fg),
		b = project.images.get(bg);
	if (!f || !b || f.w !== b.w || f.h !== b.h) return false;
	let byFront = spanning.get(b);
	if (!byFront) spanning.set(b, (byFront = new WeakMap()));
	let hit = byFront.get(f);
	if (hit === undefined) {
		hit = false;
		search: for (let y = 0; y < b.h; y++)
			for (let x = 0; x < b.w; x++) {
				if (!b.data[(y * b.w + x) * 4 + 3]) continue;
				for (let dy = -1; dy <= 1; dy++)
					for (let dx = -1; dx <= 1; dx++)
						if ((dx || dy) && opaqueAt(f, x + dx, y + dy)) {
							hit = true;
							break search;
						}
			}
		byFront.set(f, hit);
	}
	return hit;
}
/** frontHeldPieces by the exact images, so rebuilt views (each dress or color change) reuse earlier results. */
const frontedBy = new WeakMap<Img, WeakMap<Img, ReturnType<typeof frontHeldPieces>>>();
function fronted(fg: Img | null, bg: Img) {
	if (!fg) return null;
	let byFront = frontedBy.get(bg);
	if (!byFront) frontedBy.set(bg, (byFront = new WeakMap()));
	if (!byFront.has(fg)) byFront.set(fg, frontHeldPieces(fg, bg));
	return byFront.get(fg)!;
}
/** Whether a facing that mirrors `dir` has its own row in only one half of a held item in a clip. It reads the other half
 *  from `dir`, so a pixel moved between the halves there would be lost or doubled in it. */
const halfMirrored = (rig: Rig, front: Layer, back: Layer, clip: string, dir: DirectionName) =>
	rig.directions.some(
		(d) => d.mirrorOf === dir && !front.cells?.[clip]?.[d.id] !== !back.cells?.[clip]?.[d.id]
	);
function heldFront(project: Project): Project {
	const m = project.manifest;
	let images: FollowImages | undefined;
	let layerImages: Project['layerImages'];
	const items = m.items.map((item) => {
		if (m.slots.find((s) => s.id === item.slot)?.class !== 'held') return item;
		const fgOf = item.layers.findIndex((l) => l.role === 'fg'),
			bgOf = item.layers.findIndex((l) => l.role === 'bg');
		if (fgOf < 0 || bgOf < 0) return item;
		const [front, back] = [item.layers[fgOf], item.layers[bgOf]];
		const [ff, fb] = [layerFrame(m.rig, front), layerFrame(m.rig, back)];
		if (ff.w !== fb.w || ff.h !== fb.h || ff.x !== fb.x || ff.y !== fb.y) return item;
		// Frames whose back layer still holds a Fix frames edit that changed it: the user drew that split.
		const edited = new Set(
			(item.frameEdits ?? [])
				.filter(replayable)
				.flatMap((edit) =>
					edit.frames
						.filter((f) =>
							f.layers.some(
								(l) =>
									l.id === back.id &&
									l.before !== l.after &&
									back.cells?.[edit.anim]?.[f.dir]?.[f.cell] === l.after
							)
						)
						.map((f) => `${edit.anim}/${f.dir}/${f.cell}`)
				)
		);
		// Only art that is loaded: a missing image keeps its stored hash, so the cell stays invalid as before.
		const loaded = (layer: Layer, hash: string) =>
			!!project.layerImages?.get(layer)?.has(hash) || project.images.has(hash);
		const rows = [{ ...front.cells }, { ...back.cells }];
		let changed = false;
		for (const [clip, dirs] of Object.entries(front.cells ?? {})) {
			for (const [dir, fgRow] of Object.entries(dirs ?? {}) as [
				DirectionName,
				(Sha256 | null)[]
			][]) {
				const bgRow = back.cells?.[clip]?.[dir];
				if (!fgRow || !bgRow || halfMirrored(m.rig, front, back, clip, dir)) continue;
				const next = [fgRow.slice(), bgRow.slice()];
				fgRow.forEach((f, i) => {
					const b = bgRow[i];
					if (
						!f ||
						!b ||
						edited.has(`${clip}/${dir}/${i}`) ||
						!loaded(front, f) ||
						!loaded(back, b) ||
						!spans(f, b, project)
					)
						return;
					const key = `${FOLLOW_KEY}front/${item.id}/${clip}/${dir}/${i}`;
					let split: { fg: Img; bg: Img } | undefined;
					const made = () => {
						if (!split) {
							const [fi, bi] = [front, back].map((l) => cellImg(project, l, clip, dir, i));
							split = (bi && fronted(fi, bi)) || {
								fg: fi ?? makeImg(ff.w, ff.h),
								bg: bi ?? makeImg(fb.w, fb.h)
							};
						}
						return split;
					};
					images ??= new FollowImages(project.images);
					images.recipes.set(`${key}>fg`, () => made().fg);
					images.recipes.set(`${key}>bg`, () => made().bg);
					next[0][i] = `${key}>fg` as Sha256;
					next[1][i] = `${key}>bg` as Sha256;
					changed = true;
				});
				rows[0][clip] = { ...rows[0][clip], [dir]: next[0] };
				rows[1][clip] = { ...rows[1][clip], [dir]: next[1] };
			}
		}
		if (!changed) return item;
		const layers = item.layers.map((layer, n) => {
			if (n !== fgOf && n !== bgOf) return layer;
			const next: Layer = { ...layer, cells: rows[n === fgOf ? 0 : 1] };
			const owned = project.layerImages?.get(layer);
			if (owned) (layerImages ??= new Map(project.layerImages)).set(next, owned);
			return next;
		});
		return { ...item, layers };
	});
	if (!images) return project;
	return {
		...project,
		manifest: { ...m, items },
		images,
		...(layerImages ? { layerImages } : {})
	};
}

/**
 * The project with every following item's gaps filled from its Standing art. Returns the project itself when nothing
 * follows. Pure: the input is never changed. Followed pixels are worked out when first read and get `follow:` keys
 * (exports call materializeFollow for content hashes).
 */
export function followView(authored: Project): Project {
	const known = views.get(authored);
	if (known) return known;
	const project = heldFront(authored);
	const m = project.manifest,
		{ rig } = m;
	const info = new Map<string, FollowedItem>();
	const images = new FollowImages(project.images);
	let layerImages: Project['layerImages'];
	const read = (layer: Layer, clip: string, dir: DirectionName, i: number) =>
		layerCell(project, layer, clip, dir, i);
	const body = m.items.find((it) => it.id === rig.baseItem);
	/**
	 * A followed held item's back pixels that now lie over the body, moved under its front layer. The Standing split only
	 * fits the Standing body: a blade or shield swung over a leg kept the pixels that were beside the body in Standing
	 * behind it, so the leg cut through it. Front pixels stay in front, so gear drawn between the two layers (armor, the
	 * other hand's item) keeps its order with them. A back pixel under a front pixel stays behind: every output pixel stays
	 * an exact copy of a source pixel (exact palettes and recolor). `clipped`: the front canvas cannot hold every pixel
	 * that belongs in front.
	 */
	const promoteOver = (
		fg: Img | null,
		bg: Img,
		frames: readonly [ReturnType<typeof layerFrame>, ReturnType<typeof layerFrame>],
		to: [string, DirectionName, number],
		between: readonly number[]
	) => {
		const bodies = bodyAt(project, ...to)?.filter((_, n) => between.includes(n));
		const [ff, fb] = frames;
		const front = fg ? { ...fg, data: new Uint8ClampedArray(fg.data) } : makeImg(ff.w, ff.h),
			back = makeImg(bg.w, bg.h);
		let clipped = false;
		for (let y = 0; y < bg.h; y++)
			for (let x = 0; x < bg.w; x++) {
				const s = (y * bg.w + x) * 4;
				if (!bg.data[s + 3]) continue;
				const bx = x - fb.x + rig.pivot.x,
					by = y - fb.y + rig.pivot.y;
				const X = bx - rig.pivot.x + ff.x,
					Y = by - rig.pivot.y + ff.y;
				const covers = onBody(rig, bodies, bx, by, 0),
					fits = X >= 0 && Y >= 0 && X < ff.w && Y < ff.h,
					d = (Y * ff.w + X) * 4;
				if (covers && fits && !front.data[d + 3]) front.data.set(bg.data.subarray(s, s + 4), d);
				else {
					if (covers && !fits) clipped = true;
					back.data.set(bg.data.subarray(s, s + 4), s);
				}
			}
		// Back pixels of a piece now partly in front join it, as splitFgBg keeps held pieces whole.
		const whole = frontHeldPieces(front, back, ff.x - fb.x, ff.y - fb.y);
		return {
			fg: whole?.fg ?? front,
			bg: whole?.bg ?? back,
			clipped: clipped || !!whole?.clipped
		};
	};
	const drawOrder = compareDraws(m);
	/** The body layers drawn between an item's back and front layers in a cell (layer depths can vary by cell). */
	const bodyBetween = (
		item: Item,
		back: Layer,
		front: Layer,
		[clip, dir, i]: [string, DirectionName, number]
	) => {
		const slotOf = (it: Item) => m.slots.find((s) => s.id === it.slot);
		const draw = (it: Item, layer: Layer) => ({
			item: it,
			layer,
			z: resolveZ(slotOf(it), layer, clip, dir, i)
		});
		const b = draw(item, back),
			f = draw(item, front);
		return (body?.layers ?? []).flatMap((layer, n) => {
			const d = draw(body!, layer);
			return drawOrder(b, d) < 0 && drawOrder(d, f) < 0 ? [n] : [];
		});
	};
	/** Promotions by the moved back image's key and the target body's cells: frames sharing both share one result. */
	const promoted = new Map<string, ReturnType<typeof promoteOver>>();
	const swappedHands = handsAsDrawn(m) === false;
	const items = m.items.map((item, at) => {
		const mode = followMode(m, item);
		const slot = m.slots.find((s) => s.id === item.slot);
		const joint = followJoint(slot);
		// A held item sits in front of the body wherever it covers it, as in its Standing art.
		const fgOf = slot?.class === 'held' ? item.layers.findIndex((l) => l.role === 'fg') : -1,
			bgOf = fgOf < 0 ? -1 : item.layers.findIndex((l) => l.role === 'bg');
		// A skeleton whose hand labels are swapped holds the item at the other label (the orientation refit refuses
		// to refit across).
		const anchor: FollowJoint | undefined =
			swappedHands && (joint === 'hand_r' || joint === 'hand_l')
				? joint === 'hand_r'
					? 'hand_l'
					: 'hand_r'
				: joint;
		if (mode === 'off' || !anchor || !item.layers.length || item.variantOf) return item;
		const pending = new Set(item.pending ?? []);
		const coverage = item.coverage && new Set(item.coverage);
		// Filled rows per layer: clip -> facing -> cells, copied on first write.
		const rows = item.layers.map(() => new Map<string, Map<DirectionName, (Sha256 | null)[]>>());
		const followed: CellKey[] = [];
		const lazyChecks: (() => [CellKey, FollowCheck[]] | undefined)[] = [];
		let cuts: Item['baseCut'];
		for (const clip of rig.animations) {
			const cells = [...new Set(clip.frames.map((f) => f.cell))];
			if (!cells.length) continue;
			for (const { id: dir, mirrorOf } of rig.directions) {
				// A mirrored facing without its own rows reads its source's, which is filled in its own turn. One whose layers
				// only partly have own rows stays as it is: a new row would stop the other layers reading the source.
				if (mirrorOf && !item.layers.every((l) => l.cells?.[clip.id]?.[dir])) continue;
				const missing = missingCells(m, item, clip.id, dir, cells, read);
				// A running draft's cells are on their way; its facing keeps loading rather than following.
				if (!missing.length || missing.some((i) => pending.has(`${clip.id}/${dir}/${i}`))) continue;
				// Nothing to follow onto where the body itself is not drawn (joints may outlive its frames).
				if (!body || missingCells(m, body, clip.id, dir, cells, read).length) continue;
				// The item's own Standing clip when it records one and is drawn there, else the character's.
				const standing = [item.standing, standingMove(m, dir)].find(
					(id): id is string =>
						!!id &&
						id !== clip.id &&
						rig.animations.some((a) => a.id === id && a.cells === 1) &&
						!missingCells(m, item, id, dir, [0], read).length
				);
				if (!standing) continue;
				// All or nothing: one frame without a joint keeps the item hidden in this clip and facing, as before. A cape or
				// pack moved with the back falls back to the body outline in a clip with no joints in this facing, outside States
				// (placePairs; approximate, like every followed frame).
				// Without joints there is no angle to turn by, so a turned item moves there like the others.
				const moves = mode === 'move' || jointless(m, clip.id, dir);
				const placed = placePairs(
					project,
					anchor,
					dir,
					[standing, 0],
					missing.map((i) => [clip.id, i]),
					anchor === 'back' && moves,
					moves && slot?.class !== 'held' ? item.layers : undefined
				);
				if (!placed) continue;
				const plans = missing.map((i, n) => ({ i, pair: placed.pairs[n] }));
				const joined = item.layers.map((layer) => cellImg(project, layer, standing, dir, 0));
				let stored: typeof joined | undefined;
				const mirroredHalf =
					bgOf >= 0 && halfMirrored(rig, item.layers[fgOf], item.layers[bgOf], clip.id, dir);
				for (const { i, pair } of plans) {
					const { source, target } = pair!;
					const turn = mode === 'turn' ? followAngle(source.bone, target.bone) : { angle: 0 };
					const { dx, dy } = pairShift(pair!);
					const key: CellKey = `${clip.id}/${dir}/${i}`;
					// A layer with its own reviewed art here keeps it: only the layers missing this frame follow.
					const kept = item.layers.map((layer) => {
						const own = read(layer, clip.id, dir, i);
						return (
							own.valid &&
							(!coverage ||
								coverage.has(key) ||
								(!!own.source && coverage.has(`${clip.id}/${own.source}/${i}`)))
						);
					});
					// Where this frame or a mirrored facing reads only one followed half, both halves keep their stored Standing
					// split: a pixel joined to the other half would be lost or doubled.
					const asStored = mirroredHalf || (bgOf >= 0 && kept[fgOf] !== kept[bgOf]);
					const sources = asStored
						? (stored ??= authored.manifest.items[at].layers.map((layer) =>
								cellImg(authored, layer, standing, dir, 0)
							))
						: joined;
					const recipes: (() => { image: Img; clipped: number } | null)[] = [];
					const made: (
						{ make: () => { image: Img; clipped: number }; hash: string } | undefined
					)[] = [];
					const cellRows: (Sha256 | null)[][] = [];
					item.layers.forEach((layer, n) => {
						if (kept[n]) {
							recipes[n] = () => null;
							return;
						}
						const src = sources[n];
						if (src) {
							const frame = layerFrame(rig, layer);
							const pivot: [number, number] = [
								Math.floor(source.at.x) - rig.pivot.x + frame.x,
								Math.floor(source.at.y) - rig.pivot.y + frame.y
							];
							made[n] = {
								make: () => cachedPixels(src, pivot, dx, dy, turn.angle),
								hash: `${FOLLOW_KEY}${item.id}/${layer.id}/${standing}/${dir}:${pivot}:${dx},${dy}:${turn.angle}${
									asStored && (n === fgOf || n === bgOf) ? ':stored' : ''
								}`
							};
						}
						let byClip = rows[n].get(clip.id);
						if (!byClip) rows[n].set(clip.id, (byClip = new Map()));
						let row = byClip.get(dir);
						if (!row) {
							const stored = layer.cells?.[clip.id]?.[dir];
							row = stored ? stored.slice() : new Array<Sha256 | null>(clip.cells);
							byClip.set(dir, row);
						}
						cellRows[n] = row;
					});
					const fg = made[fgOf],
						bg = made[bgOf];
					// Promotion moves pixels between layers, not across the frame, so body contact is scored before it.
					const moved = made.slice();
					const between =
						bg && cellRows[fgOf] && !asStored
							? bodyBetween(item, item.layers[bgOf], item.layers[fgOf], [clip.id, dir, i])
							: [];
					// Both layers follow here and the body draws between them; an empty Standing front (art all beside the body)
					// still takes promoted pixels. Only the body layers drawn between them hide back pixels.
					if (bg && between.length) {
						const bodyCells = between.map((n) => body!.layers[n].cells?.[clip.id]?.[dir]?.[i]);
						// The layer indexes too: layers sharing an image can have different canvases.
						const onto = bodyCells.every(Boolean) ? bodyCells.join('+') : `${clip.id}/${i}`;
						const memo = `${bg.hash}@${onto}#${between}`;
						const result = () => {
							let hit = promoted.get(memo);
							if (!hit)
								promoted.set(
									memo,
									(hit = promoteOver(
										fg?.make().image ?? null,
										bg.make().image,
										[layerFrame(rig, item.layers[fgOf]), layerFrame(rig, item.layers[bgOf])],
										[clip.id, dir, i],
										between
									))
								);
							return hit;
						};
						made[fgOf] = {
							make: () => ({
								image: result().fg,
								clipped: (fg?.make().clipped ?? 0) + Number(result().clipped)
							}),
							hash: `${memo}>${item.layers[fgOf].id}`
						};
						made[bgOf] = {
							make: () => ({ image: result().bg, clipped: bg.make().clipped }),
							hash: memo
						};
					}
					item.layers.forEach((_, n) => {
						if (!cellRows[n]) return;
						const piece = made[n];
						if (piece && !images.has(piece.hash))
							images.recipes.set(piece.hash, () => piece.make().image);
						recipes[n] = piece ? piece.make : () => null;
						// Art outside the item's coverage (unreviewed or rejected) is hidden today; the followed art replaces it.
						cellRows[n][i] = (piece?.hash ?? null) as Sha256 | null;
					});
					// A followed cell never cuts the body. Cuts are only cleared inside existing rows: creating a cut record
					// would make the item a body cover and add body variants. A mirrored facing keeps its source's cuts: export
					// cut rows and body variants exist only for drawn facings (known-issues.md).
					if (item.baseCut?.[clip.id]?.[dir]) {
						cuts ??= structuredClone(item.baseCut);
						cuts[clip.id]![dir]![i] = null;
					}
					followed.push(key);
					lazyChecks.push(() => {
						const outs = recipes.map((make) => make());
						const found: FollowCheck[] = turn.check ? [turn.check] : [];
						if (outs.some((o) => o?.clipped)) found.push('clipped');
						// A turned item swings off the body on purpose; a moved one should stay where it sat.
						if (
							mode === 'move' &&
							!keptOnBody(
								project,
								item.layers,
								sources,
								[standing, dir, 0],
								[clip.id, dir, i],
								moved.map((piece) => piece?.make().image ?? null)
							)
						)
							found.push('body');
						return found.length ? [key, found] : undefined;
					});
				}
			}
		}
		if (!followed.length) return item;
		let checks: FollowedItem['checks'] | undefined;
		info.set(item.id, {
			cells: followed,
			get checks() {
				return (checks ??= Object.fromEntries(
					lazyChecks.map((check) => check()).filter((entry) => !!entry)
				));
			}
		});
		const layers = item.layers.map((layer, n) => {
			const cellsOut = { ...layer.cells };
			for (const [clip, byDir] of rows[n]) {
				const dirs = { ...cellsOut[clip] };
				for (const [dir, row] of byDir) dirs[dir] = row;
				cellsOut[clip] = dirs;
			}
			const next: Layer = { ...layer, cells: cellsOut };
			const owned = project.layerImages?.get(layer);
			if (owned) (layerImages ??= new Map(project.layerImages)).set(next, owned);
			return next;
		});
		return {
			...item,
			layers,
			...(item.coverage ? { coverage: [...item.coverage, ...followed] } : {}),
			...(cuts ? { baseCut: cuts } : {})
		};
	});
	if (!info.size) {
		views.set(authored, project);
		views.set(project, project);
		return project;
	}
	const view: Project = {
		...project,
		manifest: { ...m, items },
		images,
		...(layerImages ? { layerImages } : {})
	};
	views.set(authored, view);
	views.set(view, view);
	infos.set(view, info);
	return view;
}

/** followView with content hashes, for exports: every file and validator sees ordinary sha256 cells. */
export async function materializeFollow(project: Project): Promise<Project> {
	// A view is its own followView; its worked-out cells (`follow:` keys) get content hashes here.
	const view = followView(project);
	const rename = new Map<string, Sha256 | null>();
	const images = new Map<string, Img>();
	for (const [hash, image] of view.images) {
		if (!hash.startsWith(FOLLOW_KEY)) {
			images.set(hash, image);
			continue;
		}
		// A followed image left with no pixels (all moved off its canvas, or a held item's front with nothing over the
		// body) is stored as authored transparency, as generated layers store an empty half.
		if (!image.data.some((v, i) => i % 4 === 3 && v > 0)) {
			rename.set(hash, null);
			continue;
		}
		const real = await cellHash(image);
		rename.set(hash, real);
		if (!images.has(real)) images.set(real, image);
	}
	// No pixels to store, but the view may still cover more cells than the project: an empty half that follows.
	if (!rename.size) return view;
	const info = followInfo(view);
	let layerImages = view.layerImages;
	const items = view.manifest.items.map((item) =>
		item.layers.some((layer) =>
			Object.values(layer.cells ?? {}).some((dirs) =>
				Object.values(dirs ?? {}).some((row) => row?.some((h) => !!h && rename.has(h)))
			)
		)
			? {
					...item,
					layers: item.layers.map((layer) => {
						const next: Layer = {
							...layer,
							cells: Object.fromEntries(
								Object.entries(layer.cells ?? {}).map(([clip, dirs]) => [
									clip,
									Object.fromEntries(
										Object.entries(dirs).map(([dir, row]) => [
											dir,
											row?.map((h) => (h && rename.has(h) ? (rename.get(h) ?? null) : h))
										])
									)
								])
							)
						};
						// Owner-local recolors stay with the layer.
						const owned = view.layerImages?.get(layer);
						if (owned) (layerImages = new Map(layerImages)).set(next, owned);
						return next;
					})
				}
			: item
	);
	const result: Project = {
		...view,
		manifest: { ...view.manifest, items },
		images,
		...(layerImages ? { layerImages } : {})
	};
	infos.set(result, info as Map<string, FollowedItem>);
	return result;
}
