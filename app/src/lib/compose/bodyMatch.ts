// Body match (docs/architecture/joint-follow.md): where a worn item drawn over one frame of the body belongs on another
// frame, read from the body's own pixels. It needs no joints, so it also works on bodies the 18 humanoid joints do not fit.
import { flipH } from '../rig/mirror.ts';
import { layerCell, layerFrame, over } from '../runtime/paperdoll.js';
import { makeImg, type Img } from '../image/png.ts';
import type { DirectionName, Layer, Project } from '../store/manifest.ts';

/** The body within this many pixels of the item says where it sits. */
const UNDER = 2;
/** Mean color difference (0 to 255) one pixel of distance from the start is worth, so an evenly colored body does not let
 *  the item drift. */
const PULL = 0.15;
/** Fewer body pixels under the item than this say nothing about its place. */
const FEWEST = 12;
/** An even share of this many pixels under an item places it as well as all of them; the whole body takes four times as
 *  many. */
const ENOUGH = 240;
/** How far a match may lie from its start, as a share of the frame height: from a joint, and from the whole body's own shift
 *  where a clip has no joint. */
const NEAR = 1 / 32,
	FAR = 1 / 12;
/** A search reaching farther than this reads every second or third pixel first and then looks around the best place, so a
 *  large frame takes no longer than a 96 px one. */
const FINE = 8;
/** The largest mean color difference (0 to 255, a pixel off the body counts as 255) still read as the same part of the body.
 *  Measured against 438 drawn walk and slash frames: up to 80 a match was as close as the joint or closer, above 90 it was
 *  wrong. On a horse's and a griffin's walk it keeps head and back gear and refuses leg wraps. */
const SAME = 80;
/** Without a joint: what each squared pixel costs, in the same measure, that an item moves on the body between two frames, so
 *  it glides instead of jumping between places that look alike. Too little to move a hat, hair, pack or chest piece on the
 *  drawn frames. */
const GLIDE = 0.4;
/** Without a joint: a place this much worse than a frame's best one still counts, and at most this many of them. */
const MARGIN = 12,
	PLACES = 100;

/** The authored artwork of a recolored image, so a dye never moves an item (recolor in lib/dress/dress.ts records it). */
export const authoredPixels = new WeakMap<Img, Img>();

export type MatchCell = readonly [clip: string, index: number];
export interface Shift {
	dx: number;
	dy: number;
}
interface Match extends Shift {
	/** `error` and what the distance from the start adds to it. */
	cost: number;
	/** Mean color difference. */
	error: number;
	/** On the border of the search, where a better place may lie outside it. */
	border: boolean;
}

const ids = new WeakMap<Img, number>();
let nextId = 0;
const idOf = (im: Img) => {
	let id = ids.get(im);
	if (id === undefined) ids.set(im, (id = nextId++));
	return id;
};
interface Piece {
	image: Img;
	flipped: boolean;
	/** Where the body canvas starts on this layer's canvas. */
	x: number;
	y: number;
}
/** The authored pixels of some layers in a cell, on the body canvas. */
interface Pieces {
	list: Piece[];
	key: string;
}
function piecesAt(
	project: Project,
	layers: readonly Layer[],
	dir: DirectionName,
	[clip, index]: MatchCell
): Pieces {
	const { rig } = project.manifest;
	const list: Piece[] = [];
	for (const layer of layers) {
		const cell = layerCell(project, layer, clip, dir, index);
		if (!cell.image) continue;
		const frame = layerFrame(rig, layer);
		list.push({
			image: authoredPixels.get(cell.image) ?? cell.image,
			flipped: cell.source !== dir,
			x: frame.x - rig.pivot.x,
			y: frame.y - rig.pivot.y
		});
	}
	return {
		list,
		key: list.map((p) => `${idOf(p.image)}${p.flipped ? '-' : '+'}${p.x},${p.y}`).join(' ')
	};
}
/** The pieces drawn on one canvas of the body's size. */
function flatten({ list }: Pieces, w: number, h: number): Img {
	const upright = list.map((p) => ({ ...p, image: p.flipped ? flipH(p.image) : p.image }));
	const [only] = upright;
	if (upright.length === 1 && !only.x && !only.y && only.image.w === w && only.image.h === h)
		return only.image;
	const out = makeImg(w, h);
	for (const p of upright) over(out, p.image, -p.x, -p.y);
	return out;
}

const rings = new Map<number, (readonly [number, number, number])[]>();
/** Every offset within `reach` per axis, nearest first, so a good match early ends the bad ones early. */
function offsets(reach: number) {
	let all = rings.get(reach);
	if (!all) {
		const made: [number, number, number][] = [];
		for (let y = -reach; y <= reach; y++)
			for (let x = -reach; x <= reach; x++) made.push([x, y, Math.hypot(x, y)]);
		rings.set(reach, (all = made.sort((a, b) => a[2] - b[2])));
	}
	return all;
}
/** x, y, red, green and blue of the pixels of `body` near `mark` (all over it without one). */
function pointsUnder(body: Img, mark?: Img): Int16Array {
	const { w, h } = body;
	const near = new Uint8Array(w * h);
	if (!mark) near.fill(1);
	else
		for (let y = 0; y < h; y++)
			for (let x = 0; x < w; x++)
				if (mark.data[(y * w + x) * 4 + 3])
					for (let b = Math.max(0, y - UNDER); b <= Math.min(h - 1, y + UNDER); b++)
						near.fill(1, b * w + Math.max(0, x - UNDER), b * w + Math.min(w, x + UNDER + 1));
	const at: number[] = [];
	for (let i = 0; i < near.length; i++) if (near[i] && body.data[i * 4 + 3]) at.push(i);
	const step = Math.max(1, at.length / (mark ? ENOUGH : 4 * ENOUGH)),
		points: number[] = [];
	for (let n = 0; n < at.length; n += step) {
		const i = at[Math.floor(n)];
		points.push(i % w, Math.floor(i / w), ...body.data.subarray(i * 4, i * 4 + 3));
	}
	return Int16Array.from(points);
}
/** The shifts that make `points` look like `to`, within `margin` of the best one found so far, which comes last. */
function places(
	points: Int16Array,
	{ w, h, data }: Img,
	start: Shift,
	reach: number,
	margin: number
): Match[] {
	const values = (points.length / 5) * 3,
		step = Math.ceil(reach / FINE),
		out: Match[] = [];
	if (values < FEWEST * 3) return out;
	let least = Infinity;
	for (const [ax, ay, distance] of offsets(reach)) {
		if (ax % step || ay % step) continue;
		const dx = start.dx + ax,
			dy = start.dy + ay,
			limit = (least + margin - PULL * distance) * values;
		let sum = 0;
		for (let k = 0; k < points.length && sum < limit; k += 5) {
			const x = points[k] + dx,
				y = points[k + 1] + dy,
				at = (y * w + x) * 4;
			if (x < 0 || y < 0 || x >= w || y >= h || !data[at + 3]) sum += 765;
			else
				sum +=
					Math.abs(points[k + 2] - data[at]) +
					Math.abs(points[k + 3] - data[at + 1]) +
					Math.abs(points[k + 4] - data[at + 2]);
		}
		if (sum >= limit) continue;
		const error = sum / values,
			cost = error + PULL * distance;
		least = Math.min(least, cost);
		out.push({ dx, dy, cost, error, border: Math.max(Math.abs(ax), Math.abs(ay)) > reach - step });
	}
	return out;
}
/** The best place around one that a wide search found. */
const refine = (points: Int16Array, to: Img, found: Match, reach: number): Match =>
	reach > FINE
		? { ...places(points, to, found, Math.ceil(reach / FINE), 0).at(-1)!, border: found.border }
		: found;
/** One place per frame, chosen together so the item glides on the body (`starts` are the body's own shifts). The frames are
 *  read three times in a row and the middle is kept, so a loop closes as smoothly as it plays. */
function glide(frames: readonly Match[][], starts: readonly Shift[]): Match[] | undefined {
	const n = frames.length;
	if (frames.some((all) => !all.length)) return undefined;
	const near = frames.map((all) => {
		const [best] = all.sort((a, b) => a.cost - b.cost);
		return all.filter(({ cost }) => cost <= best.cost + MARGIN).slice(0, PLACES);
	});
	let total = near[0].map((place) => place.cost);
	const before: number[][] = [];
	for (let t = 1; t < 3 * n; t++) {
		const last = starts[(t - 1) % n],
			start = starts[t % n],
			from: number[] = [];
		total = near[t % n].map((place, s) => {
			let low = Infinity;
			near[(t - 1) % n].forEach((prior, p) => {
				const x = place.dx - start.dx - prior.dx + last.dx,
					y = place.dy - start.dy - prior.dy + last.dy,
					cost = total[p] + GLIDE * (x * x + y * y);
				if (cost < low) {
					low = cost;
					from[s] = p;
				}
			});
			return low + place.cost;
		});
		before.push(from);
	}
	let s = total.indexOf(Math.min(...total));
	const out: Match[] = [];
	for (let t = 3 * n - 1; t >= n; t--) {
		if (t < 2 * n) out.unshift(near[t - n][s]);
		s = before[t - 1][s];
	}
	return out;
}

const known = new WeakMap<Img, Map<string, unknown>>();
/** Results kept per cell. A wardrobe needs far fewer; editing an item again and again would otherwise pile up old ones. */
const KEPT = 500;
/** What `make` worked out for a cell's artwork, kept while that artwork lives: every dress or color change builds a new
 *  view. */
function remember<T>(anchor: Img, key: string, make: () => T): T {
	let memo = known.get(anchor);
	if (!memo) known.set(anchor, (memo = new Map()));
	if (memo.has(key)) return memo.get(key) as T;
	const made = make();
	if (memo.size >= KEPT) memo.clear();
	memo.set(key, made);
	return made;
}
interface Source {
	key: string;
	points: () => Int16Array;
}
/** The best place in a cell, remembered. */
const cellMatch = (
	source: Source,
	to: Pieces,
	{ w, h }: { w: number; h: number },
	start: Shift,
	reach: number
) =>
	to.list.length
		? remember(to.list[0].image, `${source.key}|${to.key}|${start.dx},${start.dy}|${reach}`, () => {
				const points = source.points(),
					image = flatten(to, w, h),
					found = places(points, image, start, reach, 0).at(-1);
				return found && refine(points, image, found, reach);
			})
		: undefined;

/**
 * Where an item's `layers`, drawn over the body in cell `from`, belong in each cell of `to`. `starts` are the shifts its
 * joint gives, which the match only corrects; without them it starts at the whole body's own shift. Undefined unless every
 * cell shows the same part of the body (all or nothing, so a clip never mixes two ways of placing).
 */
export function matchBody(
	project: Project,
	layers: readonly Layer[],
	dir: DirectionName,
	from: MatchCell,
	to: readonly MatchCell[],
	starts?: readonly Shift[]
): readonly Shift[] | undefined {
	const { rig, items } = project.manifest;
	const body = items.find((it) => it.id === rig.baseItem)?.layers ?? [];
	const mark = piecesAt(project, layers, dir, from);
	if (!mark.list.length) return undefined;
	const before = piecesAt(project, body, dir, from);
	const { w, h } = rig.cell;
	const within = (share: number) => Math.max(3, Math.round(h * share));
	/** The Standing body's pixels to look for, worked out only when a cell is not remembered. */
	const pixels = (under?: Pieces) => {
		let points: Int16Array | undefined;
		return {
			key: `${before.key}|${under?.key ?? ''}`,
			points: () => (points ??= pointsUnder(flatten(before, w, h), under && flatten(under, w, h)))
		};
	};
	const whole = pixels(),
		covered = pixels(mark);
	const after = to.map((cell) => piecesAt(project, body, dir, cell));
	let found: readonly (Match | undefined)[] | undefined;
	if (starts)
		found = after.map((cell, n) => cellMatch(covered, cell, rig.cell, starts[n], within(NEAR)));
	else if (after.length && after.every((cell) => cell.list.length)) {
		const still = { dx: 0, dy: 0 };
		found = remember(
			after[0].list[0].image,
			`${covered.key}|${after.map((cell) => cell.key).join('|')}`,
			() => {
				const reach = within(FAR),
					starts = after.map((cell) => cellMatch(whole, cell, rig.cell, still, reach) ?? still);
				const points = covered.points(),
					images = after.map((cell) => flatten(cell, w, h));
				return glide(
					images.map((image, n) => places(points, image, starts[n], reach, MARGIN)),
					starts
				)?.map((place, n) => refine(points, images[n], place, reach));
			}
		);
	}
	return found?.every((m): m is Match => !!m && !m.border && m.error <= SAME) ? found : undefined;
}
