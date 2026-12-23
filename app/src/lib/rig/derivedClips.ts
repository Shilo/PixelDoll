// Clips made from another clip's frames: when a character has no clip for an action, Play mode plays one built from the
// clip that action falls back to (an attack or jump made from the walk). A recipe names gait poses (gait.ts), so it never
// assumes a frame count, frame timing or starting pose. Every equipped item already has art for those frames, so nothing
// new is drawn. Studio plays the frames directly; exports ship each one as an ordinary clip, so every runtime plays it
// with no new code. Breathing is made from Standing's one frame, with its rows moved (breath.ts).
import {
	breathe,
	breatheCut,
	breathMoves,
	breathRows,
	type BreathRows
} from '../compose/breath.ts';
import { FollowImages } from '../compose/follow.ts';
import { layerFrame } from '../runtime/paperdoll.js';
import { playbackClips } from '../runtime/timeline.js';
import { gaitPoses, timeline, type Gait } from './gait.ts';
import { cellHash, DEFAULT_MOVE, type DirectionName, type RigAnimation } from './rig.ts';
import type { CellKey, Layer, Project, Sha256 } from '../store/manifest.ts';

export type GaitPose = Exclude<keyof Gait, 'guessed'>;

export interface ClipRecipe {
	/** The gait pose each frame shows, in playing order. */
	poses: readonly GaitPose[];
	/** Each frame's share of the duration, in the same order. */
	shares: readonly number[];
	/** Total milliseconds, from the source clip's cycle length. */
	duration: (cycleMs: number) => number;
	/** Frame i is step i of a breath, played in a loop. */
	breath?: true;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The feet-together pose before a stride is the wind-up, the stride is the strike or the leap, and the feet-together
 *  pose after it recovers: the gait's own order, so the three frames read as one motion. */
export const CLIP_RECIPES = {
	/** A quick wind-up, a held strike and a short recovery. Half the walk cycle, kept between 280 and 360 ms so a slow
	 *  walk never makes a sluggish attack, nor a fast one a twitch. */
	attack: {
		poses: ['rest', 'strideA', 'passing'],
		shares: [0.3, 0.45, 0.25],
		duration: (cycleMs) => clamp(Math.round(cycleMs / 2), 280, 360)
	},
	/** Takeoff, the stride held through the flight, landing. Play mode fits it to the time in the air; 400 ms is that time
	 *  (jump.ts FLIGHT_SECONDS), so exported runtimes playing it at its own speed land with it. */
	jump: {
		poses: ['rest', 'strideA', 'passing'],
		shares: [0.2, 0.6, 0.2],
		duration: () => 400
	},
	/** Standing, held a little longer breathed in and breathed out than on the way between them. */
	breathing: {
		poses: ['rest', 'rest', 'rest', 'rest'],
		shares: [5, 3, 5, 3],
		duration: () => 1600,
		breath: true
	}
} as const satisfies Record<string, ClipRecipe>;
export type RecipeName = keyof typeof CLIP_RECIPES;

const SEPARATOR = '~';
/** The id of `source` played through a recipe. Never an editable clip id: those cannot hold "~". */
export const derivedClipId = (source: string, recipe: RecipeName) =>
	`${source}${SEPARATOR}${recipe}`;
export function parseDerivedClipId(id: string): { source: string; recipe: RecipeName } | undefined {
	const at = id.lastIndexOf(SEPARATOR);
	const recipe = id.slice(at + 1);
	return at > 0 && Object.hasOwn(CLIP_RECIPES, recipe)
		? { source: id.slice(0, at), recipe: recipe as RecipeName }
		: undefined;
}

/** Idle's choice of a free breath instead of a clip (breath.ts). */
export const BREATHING = derivedClipId(DEFAULT_MOVE, 'breathing');
/** Whether Standing holds one pose, so it can breathe: one that moves is an idle of its own. */
export const canBreathe = (animations: readonly RigAnimation[]) =>
	new Set(animations.find(({ id }) => id === DEFAULT_MOVE)?.frames.map(({ cell }) => cell)).size ===
	1;

export interface DerivedClip {
	id: string;
	source: string;
	recipe: RecipeName;
	/** Playback over the recipe's frames: frame i shows `cells[direction][i]` of the source clip. */
	frames: { cell: number; ms: number }[];
	/** The source clip's cell for each recipe frame, per facing. */
	cells: Partial<Record<DirectionName, number[]>>;
	/** The rows a breath moves, per facing: frame i is step i. */
	breath?: Partial<Record<DirectionName, BreathRows>>;
}

/** Whole milliseconds per share that add up to `total` exactly. */
function split(total: number, shares: readonly number[]) {
	const sum = shares.reduce((a, b) => a + b, 0);
	let used = 0,
		acc = 0;
	return shares.map((share) => {
		acc += share;
		const end = Math.round((acc / sum) * total);
		const ms = Math.max(1, end - used);
		used += ms;
		return ms;
	});
}

/** `id` (see derivedClipId) for every facing of the rig, or undefined when it names no recipe or no playable clip. Mirrored
 *  facings take their source facing's poses, as their frames are its frames flipped. */
export function deriveClip(p: Project, id: string): DerivedClip | undefined {
	const parsed = parseDerivedClipId(id);
	const rig = p.manifest.rig;
	const source = parsed && rig.animations.find((a) => a.id === parsed.source);
	if (!parsed || !source?.frames.length || source.frames.some((f) => !(f.ms > 0))) return;
	const recipe: ClipRecipe = CLIP_RECIPES[parsed.recipe];
	if (recipe.breath && !(source.id === DEFAULT_MOVE && canBreathe(rig.animations))) return;
	const ms = split(recipe.duration(timeline(source).total), recipe.shares);
	const poses = new Map<DirectionName, Gait>();
	const cells: DerivedClip['cells'] = {},
		breath: NonNullable<DerivedClip['breath']> = {};
	for (const { id: direction, mirrorOf } of rig.directions) {
		const from = mirrorOf ?? direction;
		if (recipe.breath) {
			const { cell } = source.frames[0];
			const rows = breathRows(p, source.id, from, cell);
			if (!rows) continue;
			breath[direction] = rows;
			cells[direction] = recipe.poses.map(() => cell);
			continue;
		}
		let gait = poses.get(from);
		if (!gait) poses.set(from, (gait = gaitPoses(p, source, from)));
		cells[direction] = recipe.poses.map((pose) => gait[pose]);
	}
	return {
		id,
		source: source.id,
		recipe: parsed.recipe,
		frames: ms.map((ms, cell) => ({ cell, ms })),
		cells,
		...(recipe.breath && { breath })
	};
}

/** The source clip's frames a derived clip plays in one facing, for drawing it straight from the source's art. */
export const sourceFrames = (clip: DerivedClip, direction: DirectionName) => {
	const cells = clip.cells[direction];
	return cells && clip.frames.map((f) => ({ cell: cells[f.cell], ms: f.ms }));
};

/** `p` with each derived clip added as an ordinary clip whose frames are copies of its source's cells (same
 *  artwork hashes, so no image is duplicated), for every item, mask, depth override and anchor the source has. A breath's
 *  frames are its source's moved row by row, so those are new images. Returns the clip id each derived id became: a valid,
 *  unused id named after the source's public id ("walk-attack"). */
export async function addDerivedClips(
	p: Project,
	clips: readonly DerivedClip[]
): Promise<{ project: Project; ids: Map<string, string> }> {
	const ids = new Map<string, string>();
	if (!clips.length) return { project: p, ids };
	const m = structuredClone(p.manifest);
	const publicIds = new Map(playbackClips(m.rig.animations).map(({ key, id }) => [key, id]));
	const taken = new Set(m.rig.animations.flatMap((a) => [a.id, a.exportId ?? a.id]));
	// Read through, so a view's images that nothing draws are never worked out.
	const images = clips.some(({ breath }) => breath) ? new FollowImages(p.images) : p.images;
	// Render-only palettes are keyed by layer object: carry them over to the copied layers.
	const layerImages: NonNullable<Project['layerImages']> = new Map();
	p.manifest.items.forEach((item, i) =>
		item.layers.forEach((layer, j) => {
			const owned = p.layerImages?.get(layer);
			if (owned) layerImages.set(m.items[i].layers[j], new Map(owned));
		})
	);
	/** `layer`'s art of a breath's source with each frame moved to its step, stored beside the art it came from. */
	const breathed = async (
		layer: Layer,
		art: Partial<Record<DirectionName, (Sha256 | null)[]>>,
		breath: NonNullable<DerivedClip['breath']>
	) => {
		const top = m.rig.pivot.y - layerFrame(m.rig, layer).y,
			owned = layerImages.get(layer);
		for (const [dir, row] of Object.entries(art) as [DirectionName, (Sha256 | null)[]][])
			for (const [step, hash] of row.entries()) {
				if (!hash) continue;
				const image = owned?.get(hash) ?? images.get(hash);
				const moved = image && breathe(image, breath[dir]!, step, top);
				if (!moved || moved === image) continue;
				const key = await cellHash(moved);
				(owned?.has(hash) ? owned : images).set(key, moved);
				row[step] = key;
			}
	};
	for (const clip of clips) {
		const source = m.rig.animations.find((a) => a.id === clip.source);
		if (!source || ids.has(clip.id)) continue;
		const stem = `${publicIds.get(source.id) ?? source.id}-${clip.recipe}`;
		let id = stem;
		for (let n = 2; taken.has(id); n++) id = `${stem}_${n}`;
		taken.add(id);
		ids.set(clip.id, id);
		const count = clip.frames.length;
		const animation: RigAnimation = {
			id,
			kind: 'move',
			cells: count,
			// Play mode plays a made attack or jump once, whatever its source's loop setting.
			loop: !!clip.breath,
			frames: clip.frames.map((f) => ({ ...f }))
		};
		m.rig.animations.push(animation);
		/** The derived clip's value per facing, from the source's per-cell values. */
		const remap = <T>(byDir: Partial<Record<DirectionName, T[]>> | undefined) => {
			if (!byDir) return undefined;
			const out: Partial<Record<DirectionName, T[]>> = {};
			for (const [dir, values] of Object.entries(byDir) as [DirectionName, T[]][]) {
				const cells = clip.cells[dir];
				if (!cells || !Array.isArray(values)) continue;
				// A missing source cell stays a hole: an explicit entry would read as authored transparency once baked.
				const row: T[] = new Array(cells.length);
				for (const [i, c] of cells.entries()) if (Object.hasOwn(values, c)) row[i] = values[c];
				out[dir] = row;
			}
			return out;
		};
		for (const item of m.items) {
			for (const layer of item.layers) {
				const art = remap(layer.cells?.[source.id]);
				if (art && clip.breath) await breathed(layer, art, clip.breath);
				if (art && layer.cells) layer.cells[id] = art;
			}
			const cut = remap(item.baseCut?.[source.id]);
			if (cut && clip.breath)
				for (const [dir, cells] of Object.entries(cut) as [DirectionName, (number[] | null)[]][])
					cut[dir] = cells.map(
						(pixels, step) => pixels && breatheCut(pixels, clip.breath![dir]!, step, m.rig.cell.w)
					);
			if (cut && item.baseCut) item.baseCut[id] = cut;
			if (item.coverage) {
				const covered = new Set(item.coverage);
				const added: CellKey[] = [];
				for (const [dir, cells] of Object.entries(clip.cells) as [DirectionName, number[]][])
					cells.forEach((c, i) => {
						if (covered.has(`${source.id}/${dir}/${c}`)) added.push(`${id}/${dir}/${i}`);
					});
				item.coverage = [...item.coverage, ...added];
			}
		}
		for (const slot of m.slots) {
			const extra = (slot.zOverrides ?? []).flatMap((o) => {
				if (o.anim !== source.id) return [];
				if (o.cell === undefined) return [{ ...o, anim: id }];
				const dirs = o.dir ? [o.dir] : (Object.keys(clip.cells) as DirectionName[]);
				return dirs.flatMap((dir) =>
					(clip.cells[dir] ?? []).flatMap((c, i) =>
						c === o.cell ? [{ ...o, anim: id, dir, cell: i }] : []
					)
				);
			});
			if (extra.length) slot.zOverrides = [...(slot.zOverrides ?? []), ...extra];
		}
		for (const track of Object.values(m.rig.anchors ?? {})) {
			const moved = track && remap(track[source.id]);
			if (moved && clip.breath)
				for (const [dir, points] of Object.entries(moved) as [DirectionName, [number, number][]][])
					moved[dir] = points.map(([x, y], step) => [
						x,
						y + Number(breathMoves(clip.breath![dir]!, step, y))
					]);
			if (moved) track[id] = moved;
		}
	}
	return {
		project: { ...p, manifest: m, images, layerImages: p.layerImages && layerImages },
		ids
	};
}
