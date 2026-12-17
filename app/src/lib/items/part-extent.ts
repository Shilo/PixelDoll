import type { Img } from '../image/png.ts';
import type { Skeleton } from '../rig/skeleton.ts';

/** Body segments, left and right merged: a side view hides one limb behind the other in the standing design (so a pad drawn
 *  on one knee never trims the other knee either). The head is measured so its px are never judged as another part. */
const SEGMENTS = [
	['head', 'NOSE', 'NECK'],
	['torso', 'NECK', 'HIPS'],
	['upper arm', 'RIGHT SHOULDER', 'RIGHT ELBOW'],
	['upper arm', 'LEFT SHOULDER', 'LEFT ELBOW'],
	['forearm', 'RIGHT ELBOW', 'RIGHT ARM'],
	['forearm', 'LEFT ELBOW', 'LEFT ARM'],
	['thigh', 'RIGHT HIP', 'RIGHT KNEE'],
	['thigh', 'LEFT HIP', 'LEFT KNEE'],
	['shin', 'RIGHT KNEE', 'RIGHT LEG'],
	['shin', 'LEFT KNEE', 'LEFT LEG']
] as const;
type Part = (typeof SEGMENTS)[number][0];
export const PARTS = [...new Set(SEGMENTS.map(([part]) => part))];
type Seg = { part: Part; ax: number; ay: number; dx: number; dy: number; len: number };
/** Where a design covers each part: the span along the segment (0 = its root joint, 1 = its far joint) and the distance from it. */
export type PartExtent = Partial<Record<Part, { t0: number; t1: number; d: number }>>;

function segments(s: Skeleton): Seg[] | undefined {
	const l = s['LEFT HIP'],
		r = s['RIGHT HIP'];
	if (!l || !r) return undefined;
	const at = (label: string) =>
		label === 'HIPS' ? { x: (l.x + r.x) / 2, y: (l.y + r.y) / 2 } : s[label];
	const out: Seg[] = [];
	for (const [part, a, b] of SEGMENTS) {
		const A = at(a),
			B = at(b);
		if (!A || !B || ![A.x, A.y, B.x, B.y].every(Number.isFinite)) return undefined;
		const dx = B.x - A.x,
			dy = B.y - A.y;
		out.push({ part, ax: A.x, ay: A.y, dx, dy, len: Math.max(1, Math.hypot(dx, dy)) });
	}
	return out;
}
/** A px's position along a segment (unclamped) and its distance from it. */
function measure(seg: Seg, x: number, y: number) {
	const t = ((x - seg.ax) * seg.dx + (y - seg.ay) * seg.dy) / (seg.len * seg.len),
		c = Math.max(0, Math.min(1, t));
	return { t, d: Math.hypot(x - seg.ax - c * seg.dx, y - seg.ay - c * seg.dy) };
}
const MIN_PX = 3;
/** The parts a standing design covers. A px counts for every part within `margin` px of its nearest one: an arm hanging over
 *  the torso is nearest to the torso's edge px, which still belong to the torso once the arm moves away. Parts with fewer than
 *  3 px count as bare. */
export function partExtent(design: Img, rest: Skeleton, margin: number): PartExtent | undefined {
	const segs = segments(rest);
	if (!segs) return undefined;
	const seen = new Map<Part, { n: number; t0: number; t1: number; d: number }>();
	for (let y = 0; y < design.h; y++)
		for (let x = 0; x < design.w; x++) {
			if (!design.data[(y * design.w + x) * 4 + 3]) continue;
			const m = segs.map((seg) => measure(seg, x + 0.5, y + 0.5)),
				near = Math.min(...m.map((v) => v.d));
			for (const [i, seg] of segs.entries()) {
				const { t, d } = m[i];
				if (d > near + margin) continue;
				const e = seen.get(seg.part) ?? { n: 0, t0: Infinity, t1: -Infinity, d: 0 };
				e.n++;
				e.t0 = Math.min(e.t0, t);
				e.t1 = Math.max(e.t1, t);
				e.d = Math.max(e.d, d);
				seen.set(seg.part, e);
			}
		}
	return Object.fromEntries(
		[...seen].filter(([, e]) => e.n >= MIN_PX).map(([p, { t0, t1, d }]) => [p, { t0, t1, d }])
	);
}
/** Inside the design's reach (or a head px, never judged). */
export const INSIDE = 0;
/** Only wider than the design reaches across its part: a coat or skirt flaring in a stride. Never removed on its own. */
export const WIDER = 1;
/** On a part the design leaves bare, or past the end of the span it covers, over the body or past a forearm: boots below a
 *  pants hem, pants below a jacket, a pistol past a sleeve (Dead Zone report 2026-12-16; the user's script cut these by hand).
 *  Off the body elsewhere it is only WIDER: a long coat's tail swinging behind the legs. */
export const PAST = 2;
/**
 * Classifies each posed layer px against the standing design's extent once the pose moves it (INSIDE, WIDER, PAST). A px is
 * inside when some part the design covers spans it within `tol` px along and across that part. `body` is the posed body frame.
 */
export function beyondExtent(
	layer: Img,
	pose: Skeleton,
	extent: PartExtent,
	tol: number,
	body?: Img,
	/** Filled with each judged px's nearest part, as its index in PARTS. */
	nearestPart?: Uint8Array
) {
	if (body && (body.w !== layer.w || body.h !== layer.h))
		throw new Error('Part extent needs the body and the layer on the same canvas.');
	const segs = segments(pose),
		out = new Uint8Array(layer.w * layer.h);
	if (!segs) return out;
	for (let y = 0; y < layer.h; y++)
		for (let x = 0; x < layer.w; x++) {
			const p = y * layer.w + x;
			if (!layer.data[p * 4 + 3]) continue;
			const m = segs.map((seg) => measure(seg, x + 0.5, y + 0.5)),
				nearest = m.reduce((b, v, i) => (v.d < m[b].d ? i : b), 0);
			// Head px are never judged: hoods and collars reach it, and worn items do not draw heads.
			if (segs[nearest].part === 'head') continue;
			const within = (i: number) => {
				const e = extent[segs[i].part],
					slack = tol / segs[i].len;
				return !!e && m[i].t >= e.t0 - slack && m[i].t <= e.t1 + slack;
			};
			if (segs.some((seg, i) => within(i) && m[i].d <= extent[seg.part]!.d + tol)) continue;
			if (nearestPart) nearestPart[p] = PARTS.indexOf(segs[nearest].part);
			out[p] =
				within(nearest) || (body && !body.data[p * 4 + 3] && segs[nearest].part !== 'forearm')
					? WIDER
					: PAST;
		}
	return out;
}
/** Whether every limb of a pose keeps its length within `ratio` of the design's: a misplaced measured joint moves the parts. */
export function limbsMatch(design: Skeleton, pose: Skeleton, ratio = 1.5) {
	const a = segments(design),
		b = segments(pose);
	return (
		!!a &&
		!!b &&
		// A limb seen end-on (under 2 px) gives no direction to measure along.
		a.every(
			(seg, i) =>
				seg.part === 'head' ||
				(seg.len >= 2 &&
					b[i].len >= 2 &&
					b[i].len <= seg.len * ratio &&
					b[i].len * ratio >= seg.len)
		)
	);
}
