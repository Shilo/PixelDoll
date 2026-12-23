// Gait poses of a looping clip (a walk), found by time so any frame count, frame timing or starting pose works: the two
// strides and the two feet-together poses between them. RPG Maker sheets take their columns from them, and Play mode builds
// an attack or jump out of them when a character has no clip for that action (derivedClips.ts).
import type { Img } from '../image/png.ts';
import { composeCell } from '../compose/compose.ts';
import type { DirectionName, RigAnimation } from './rig.ts';
import type { Manifest, Project } from '../store/manifest.ts';

/** Playback order: (cell, start ms) per playlist entry, and the loop length. */
export function timeline(a: RigAnimation): { at: { cell: number; t: number }[]; total: number } {
	let t = 0;
	const at = a.frames.map((f) => {
		const e = { cell: f.cell, t };
		t += f.ms;
		return e;
	});
	return { at, total: t };
}
/** The cell on screen at time t (wrapping), so a held frame wins over a short one starting near t. */
export const atTime = (tl: ReturnType<typeof timeline>, t: number) => {
	const want = ((t % tl.total) + tl.total) % tl.total;
	return tl.at.findLast((e) => e.t <= want)!.cell;
};

/** Screen direction a view faces: a stride shows as the leading ankle ahead along it. */
const FORWARD: Partial<Record<DirectionName, [number, number]>> = {
	east: [1, 0],
	west: [-1, 0],
	south: [0, 1],
	north: [0, -1]
};
/** Left ankle ahead of the right along the view's facing, in px per cell, from the keypoints measured on the frames when they
 *  have both ankles on every cell, else the requested ones; undefined when neither does. */
function leads(m: Manifest, walk: RigAnimation, dir: DirectionName): number[] | undefined {
	const f = FORWARD[dir],
		src = walk.sources?.[dir];
	if (!f) return;
	// a clip drawn without joints (a four-legged body) can hold an empty entry per frame
	const of = (keys?: ({ label: string; x: number; y: number }[] | null)[]) => {
		if (keys?.length !== walk.cells) return;
		const out = keys.map((k) => {
			const l = k?.find((q) => q.label === 'LEFT LEG'),
				r = k?.find((q) => q.label === 'RIGHT LEG');
			return l && r ? (l.x - r.x) * f[0] * m.rig.cell.w + (l.y - r.y) * f[1] * m.rig.cell.h : NaN;
		});
		return out.some(Number.isNaN) ? undefined : out;
	};
	return of(src?.measured) ?? of(src?.keypoints);
}

/** One frame of the bare body (the body layer alone, so capes and weapons cannot change a measure); undefined without one. */
export function bare(p: Project, anim: string, dir: DirectionName, cell: number): Img | undefined {
	const m = p.manifest,
		base = m.items.find((i) => i.id === m.rig.baseItem);
	return base && composeCell(p, { [base.slot]: base.id }, anim, dir, cell);
}

/** The bare body's feet per walk cell in one view: `span` is their width near the ground (a side view's step: feet apart),
 *  `lift` the height difference between the lowest pixels left and right of the pivot (a front or back view's step, where the
 *  width stays square). Undefined on an empty cell or without a body. */
function feet(
	p: Project,
	walk: RigAnimation,
	dir: DirectionName
): { span: number[]; lift: number[] } | undefined {
	const m = p.manifest,
		rows = Math.max(3, Math.round((m.rig.cell.h * 6) / 64)),
		pivot = Math.round(m.rig.pivot.x),
		span: number[] = [],
		lift: number[] = [];
	for (let cell = 0; cell < walk.cells; cell++) {
		const im = bare(p, walk.id, dir, cell);
		if (!im) return;
		let bottom = -1,
			left = im.w,
			right = -1,
			lowL = -1,
			lowR = -1;
		for (let y = 0; y < im.h; y++)
			for (let x = 0; x < im.w; x++)
				if (im.data[(y * im.w + x) * 4 + 3]) {
					bottom = y;
					if (x < pivot) lowL = y;
					else lowR = y;
				}
		if (bottom < 0) return;
		for (let y = Math.max(0, bottom - rows + 1); y <= bottom; y++)
			for (let x = 0; x < im.w; x++)
				if (im.data[(y * im.w + x) * 4 + 3]) {
					left = Math.min(left, x);
					right = Math.max(right, x);
				}
		span.push(right - left + 1);
		lift.push(lowL < 0 || lowR < 0 ? 0 : Math.abs(lowL - lowR));
	}
	return { span, lift };
}

/** When a signal that peaks at both steps (twice per cycle) first peaks: the phase of that twice-per-cycle rhythm, fitted over
 *  every frame weighted by its time on screen, so one odd frame (a hem near the ground, a held pose) cannot win on its own as
 *  the widest frame would. Undefined when the rhythm is under half a pixel (no usable signal). */
function stepTime(tl: ReturnType<typeof timeline>, v: number[]): number | undefined {
	const ms = (i: number) => (tl.at[i + 1]?.t ?? tl.total) - tl.at[i].t;
	// the signal's mean is no rhythm: with uneven frame times it would otherwise leak into the fit
	const mean = tl.at.reduce((sum, e, i) => sum + v[e.cell] * ms(i), 0) / tl.total;
	let c = 0,
		s = 0;
	tl.at.forEach((e, i) => {
		const a = (4 * Math.PI * (e.t + ms(i) / 2)) / tl.total,
			w = (v[e.cell] - mean) * ms(i);
		c += w * Math.cos(a);
		s += w * Math.sin(a);
	});
	if ((2 * Math.hypot(c, s)) / tl.total < 0.5) return;
	const t = (Math.atan2(s, c) / (4 * Math.PI)) * tl.total;
	return ((t % (tl.total / 2)) + tl.total / 2) % (tl.total / 2);
}

export type Gait = {
	strideA: number;
	passing: number;
	strideB: number;
	rest: number;
	guessed: boolean;
};
/** Walk frames by time: stride A, then the frames on screen a quarter (passing), half (stride B) and three quarters (the other
 *  feet-together pose) of a cycle later. Stride A, best evidence first:
 *  1. the view's own keypoints (measured, else requested): the frame whose left-ankle lead along the facing most exceeds the
 *     lead half a cycle later. Ankle gaps alone misread front and back views, where a square stance looks wide and a stride
 *     overlaps (7 of 12 bench views; the signed lead got all 12, 2026-11-08). Views of one managed template share a gait phase
 *     per frame, so they take the side view's lead, about 4x stronger;
 *  2. the side view's keypoint lead, when the walk's views share one gait phase (a template or one managed motion);
 *  3. without keypoints, the bare body's feet fitted by `stepTime`: on a phase-shared walk the side view's foot span (steps at
 *     2 and 6 on the demo and every bench, cycle and template walk tested); otherwise each view's own signal, span for side
 *     views and foot lift for front and back (an import's back view stepped at 3 and 7 while its side view stepped at 0 and 4);
 *  4. the first frame, flagged as a guess.
 *  Mirrored views use their source view's choice. */
export function gaitPoses(p: Project, walk: RigAnimation, dir: DirectionName): Gait {
	const m = p.manifest,
		tl = timeline(walk),
		half = tl.total / 2,
		quarter = tl.total / 4,
		src = walk.sources ?? {};
	const motions = Object.values(src).map((s) => s?.motion);
	const aligned =
		walk.source?.mode === 'template' ||
		(motions.length > 0 && motions.every((x) => !!x?.startsWith('managed-') && x === motions[0]));
	const keyed = (['east', 'west'] as const).find((d) => leads(m, walk, d));
	const motion = src[dir]?.motion,
		shared = !!keyed && !!motion?.startsWith('managed-') && src[keyed]?.motion === motion;
	const L =
		leads(m, walk, shared ? keyed! : dir) ?? (keyed && aligned ? leads(m, walk, keyed) : undefined);
	let start: { cell: number; t: number } | undefined;
	if (L)
		start = tl.at.reduce((best, e) =>
			L[e.cell] - L[atTime(tl, e.t + half)] > L[best.cell] - L[atTime(tl, best.t + half)] ? e : best
		);
	else {
		const side = (['east', 'west'] as const).find((d) =>
			m.rig.directions.some((x) => x.id === d && !x.mirrorOf)
		);
		const view = aligned ? (side ?? dir) : dir,
			f = feet(p, walk, view);
		const t = f && stepTime(tl, view === 'east' || view === 'west' ? f.span : f.lift);
		if (t !== undefined) start = tl.at.findLast((e) => e.t <= t);
	}
	const s = start ?? tl.at[0];
	return {
		strideA: s.cell,
		passing: atTime(tl, s.t + quarter),
		strideB: atTime(tl, s.t + half),
		rest: atTime(tl, s.t + 3 * quarter),
		guessed: !start
	};
}
