// Free cleanup of an item's saved posed frames with the checks new frames get on extraction: parts posed past the standing
// design (trimBeyondDesign) and lone white mannequin px (dropLoneWhite). Items made before those checks keep the extra boots,
// pants and guns PixelLab drew (Dead Zone report 2026-12-16, whose 103 items all predated them); this removes them from the
// stored art without a generation. Pure: no DOM, IndexedDB or PixelLab. The result goes through Fix frames (planFrames), so
// it saves as one undoable edit that Restore originals also reverses.
import { cellImg, layerFrame } from '../compose/compose.ts';
import { makeImg, type Img } from '../image/png.ts';
import { editedHistory } from '../frames/history.ts';
import { flipH } from '../rig/mirror.ts';
import { fromApi } from '../rig/poses.ts';
import { DEFAULT_MOVE, type DirectionName, type Rig } from '../rig/rig.ts';
import type { Skeleton } from '../rig/skeleton.ts';
import type { Item, Project } from '../store/manifest.ts';
import {
	dropLoneWhite,
	observedKeypoints,
	trimBeyondDesign,
	trimsBeyondDesign,
	type CellOut
} from './items.ts';
import { requireSlot } from './slots.ts';

export interface ExtraPartsMove {
	anim: string;
	/** Source-direction frames that lose px, and the px each loses (`dir/cell` → mask). */
	gone: Map<string, Uint8Array>;
	frames: number;
	px: number;
}

/** Whether an item's saved frames can be cleaned up: a saved, unpadded body-hugging item dressed on the current body (not a
 *  copy worn as drawn for another body, whose frames were never judged against this one). */
export function cleansExtraParts(p: Project, item: Item) {
	const m = p.manifest;
	if (
		item.id === m.rig.baseItem ||
		item.variantOf ||
		item.status !== 'accepted' ||
		item.baseHash !== m.rig.baseHash ||
		!item.dressed ||
		item.unfitted ||
		item.refit?.length
	)
		return false;
	let slot;
	try {
		slot = requireSlot(m, item.slot);
	} catch {
		return false;
	}
	const { w, h } = m.rig.cell,
		{ x, y } = m.rig.pivot;
	return (
		trimsBeyondDesign(slot) &&
		item.layers.every((layer) => {
			const f = layerFrame(m.rig, layer);
			return f.w === w && f.h === h && f.x === x && f.y === y;
		})
	);
}

const merged = (
	p: Project,
	layers: Item['layers'],
	anim: string,
	dir: DirectionName,
	cell: number
) => {
	const { w, h } = p.manifest.rig.cell,
		out = makeImg(w, h);
	let any = false;
	for (const layer of layers) {
		const im = cellImg(p, layer, anim, dir, cell);
		if (!im) continue;
		any = true;
		for (let q = 0; q < im.data.length; q += 4)
			if (im.data[q + 3]) out.data.set(im.data.subarray(q, q + 4), q);
	}
	return any ? out : null;
};

// Source pixels, never the recolored layerImages (as Fix frames downloads them).
const sourceOf = (project: Project): Project => ({
	manifest: project.manifest,
	images: project.images
});

// The item pane asks on every store change (a recolor, a dress change): the answer only changes with the item record (its
// cells and edits), the body's, the rig (replaced with its baseHash) or the images, each replaced when it changes. A save
// loads the project afresh, so it judges again.
const memo = new WeakMap<
	Item,
	{ base?: Item; rig: Rig; images: Project['images']; moves: ExtraPartsMove[] }
>();
/** The moves whose saved frames would lose px; empty when nothing would change. */
export function extraPartsMoves(project: Project, itemId: string): ExtraPartsMove[] {
	const m = project.manifest,
		item = m.items.find((i) => i.id === itemId),
		base = m.items.find((i) => i.id === m.rig.baseItem);
	if (!item) return [];
	const hit = memo.get(item);
	if (hit && hit.base === base && hit.rig === m.rig && hit.images === project.images)
		return hit.moves;
	const moves = judgeExtraParts(project, itemId);
	memo.set(item, { base, rig: m.rig, images: project.images, moves });
	return moves;
}
function judgeExtraParts(project: Project, itemId: string): ExtraPartsMove[] {
	const p = sourceOf(project),
		m = p.manifest,
		{ rig } = m,
		item = m.items.find((i) => i.id === itemId),
		base = m.items.find((i) => i.id === rig.baseItem);
	if (!item || !base || !cleansExtraParts(p, item)) return [];
	const slot = requireSlot(m, item.slot),
		{ w, h } = rig.cell,
		sources = rig.directions.filter((d) => !d.mirrorOf),
		// Frames the user painted keep their art and stay out of the clip's judgment, and so do frames this cleanup already
		// changed: it runs once on a frame, as dropLoneWhite does on extraction.
		edited = new Set(
			editedHistory(m, item).map((e) => `${e.anim}/${e.latest.dir}/${e.latest.cell}`)
		),
		keys: Partial<Record<DirectionName, Img>> = {},
		designs: Partial<Record<DirectionName, Skeleton>> = {};
	// The design each move was posed from, on the joints it was drawn on (run.ts dressedKeys and savedDesignBody): an older
	// anchored item's own standing move, otherwise the saved Default frame on the rest view. A design the user painted is
	// what they want the moves to match (users erase the extra parts from the standing view first), so it is the design.
	const anchored = item.route === 'ea2-anchor' && item.standing ? item.standing : undefined,
		designMove = anchored ?? DEFAULT_MOVE;
	for (const { id } of sources) {
		const design = merged(p, item.layers, designMove, id, 0),
			joints = anchored ? observedKeypoints(rig, anchored, id, 0) : rig.rest?.[id]?.keypoints;
		if (design && joints?.length) [keys[id], designs[id]] = [design, fromApi(joints, rig.cell)];
	}
	// Frames a frozen-frame grid redrew last are not judged, as on extraction (run.ts leaves its gridded cells out).
	const source = new Map<string, string>();
	for (const prov of item.provenance ?? [])
		for (const key of prov.produced) source.set(key, prov.endpoint);
	const out: ExtraPartsMove[] = [];
	// Default is the design itself, except on an older anchored item, whose Default frame was posed like any move.
	for (const a of rig.animations) {
		const cells: CellOut[] = [];
		for (const { id } of sources)
			for (let i = 0; i < a.cells; i++) {
				const key = `${a.id}/${id}/${i}`;
				// The design frame is the reference, not a frame to fix.
				if (
					(a.id === designMove && i === 0) ||
					edited.has(key) ||
					source.get(key)?.includes('inpaint')
				)
					continue;
				const layer = merged(p, item.layers, a.id, id, i),
					body = merged(p, base.layers, a.id, id, i);
				if (!layer || !body) continue;
				const mask = new Uint8Array(w * h);
				let area = 0;
				for (let q = 0; q < mask.length; q++) if (layer.data[q * 4 + 3]) area += mask[q] = 1;
				// Only what the cleanup reads: the rest of an extraction record is not stored with the art.
				cells.push({ key, posed: true, layer, mask, area, base: body, stray: 0 } as CellOut);
			}
		if (!cells.length) continue;
		const before = cells.map((c) => c.mask.slice());
		for (const c of cells) dropLoneWhite(c.layer, c.mask, c.base);
		trimBeyondDesign(rig, slot, cells, keys, designs);
		const gone = new Map<string, Uint8Array>();
		let px = 0;
		cells.forEach((c, k) => {
			const cut = before[k].map((v, q) => (v && !c.mask[q] ? 1 : 0));
			const n = cut.reduce((s, v) => s + v, 0);
			if (!n) return;
			px += n;
			gone.set(c.key.split('/').slice(1).join('/'), cut);
		});
		if (gone.size) out.push({ anim: a.id, gone, frames: gone.size, px });
	}
	return out;
}

/** One layer's frame of `dir` with the cut px cleared, as saved (a mirrored direction flips its source); undefined when the
 *  cut takes nothing from this layer. */
export function extraPartsCell(
	project: Project,
	itemId: string,
	move: ExtraPartsMove,
	layerId: string,
	dir: DirectionName,
	cell: number
): Img | undefined {
	const p = sourceOf(project),
		from = p.manifest.rig.directions.find((d) => d.id === dir)?.mirrorOf ?? dir,
		layer = p.manifest.items.find((i) => i.id === itemId)?.layers.find((l) => l.id === layerId),
		cut = move.gone.get(`${from}/${cell}`),
		im = layer && cellImg(p, layer, move.anim, from, cell);
	if (!im || !cut || !cut.some((v, q) => v && im.data[q * 4 + 3])) return undefined;
	const out = { ...im, data: im.data.slice() };
	for (let q = 0; q < cut.length; q++) if (cut[q]) out.data.fill(0, q * 4, q * 4 + 4);
	return dir === from ? out : flipH(out);
}
/** A move's cleaned sheets in Fix frames layout (rows = rig.directions, columns = cells): every layer loses the move's gone
 *  px, and a mirrored row follows its cleaned source (planFrames keeps independent mirror art as it is). */
export function extraPartsSheets(project: Project, itemId: string, move: ExtraPartsMove) {
	const p = sourceOf(project),
		{ rig } = p.manifest,
		{ w, h } = rig.cell,
		item = p.manifest.items.find((i) => i.id === itemId)!,
		cells = rig.animations.find((a) => a.id === move.anim)!.cells;
	return item.layers.map((layer) => {
		const sheet = makeImg(cells * w, rig.directions.length * h);
		rig.directions.forEach((d, row) => {
			const from = d.mirrorOf ?? d.id;
			for (let i = 0; i < cells; i++) {
				const raw = cellImg(p, layer, move.anim, from, i);
				if (!raw) continue;
				const im =
					extraPartsCell(project, itemId, move, layer.id, d.id, i) ??
					(d.mirrorOf ? flipH(raw) : raw);
				for (let y = 0; y < h; y++)
					sheet.data.set(
						im.data.subarray(y * w * 4, (y + 1) * w * 4),
						((row * h + y) * sheet.w + i * w) * 4
					);
			}
		});
		return { layerId: layer.id, image: sheet };
	});
}
