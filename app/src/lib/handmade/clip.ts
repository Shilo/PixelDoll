// A move or State drawn by hand. It joins the character through the free same-body move import (lib/rig/moveImport.ts), so
// it is checked, named and published exactly like a move brought from another copy of this character.
import { binaryAlpha, type Img } from '../image/png.ts';
import { directionAlignment } from '../rig/directions.ts';
import { flipX } from '../rig/mirror.ts';
import { hasPixels } from '../rig/normalize.ts';
import { hasAll } from '../rig/poses.ts';
import {
	ANCHORS,
	cellHash,
	DEFAULT_MOVE,
	defaultMs,
	matchesStanding,
	playlist,
	type AnchorId,
	type Rig,
	type RigAnimation
} from '../rig/rig.ts';
import { importedClipSource } from '../rig/setup.ts';
import type { ImportedCharacter } from '../store/import.ts';
import type { DirectionName, Sha256 } from '../store/manifest.ts';
import type { StoredProject } from '../store/project.ts';
import { drawnFacings, drawSomething, noLongerFits } from './item.ts';

export interface DrawnClip {
	id: string;
	name: string;
	kind: 'move' | 'state';
	/** Body frames per drawn facing, each the size of the character's cell; every facing has the same count. */
	frames: ReadonlyMap<DirectionName, readonly Img[]>;
}

export const DRAWN_MOVE_FRAMES = { min: 1, max: 16 };

const same = (a: Img, b: Img) =>
	a.w === b.w && a.h === b.h && a.data.every((value, index) => value === b.data[index]);

/** The facings worth keeping: drawn ones whose frames are not all still the Standing art they started from. A State left
 *  as Standing would only repeat it, and a move frozen in Standing would look broken, so such facings are left out. */
export function changedFacings(
	frames: ReadonlyMap<DirectionName, readonly Img[]>,
	standing: (facing: DirectionName) => Img | undefined
): Map<DirectionName, Img[]> {
	const kept = new Map<DirectionName, Img[]>();
	for (const [facing, row] of frames) {
		const cells = row.map((frame) => binaryAlpha(frame));
		const start = standing(facing);
		if (cells.some(hasPixels) && (!start || cells.some((cell) => !same(cell, start))))
			kept.set(facing, cells);
	}
	return kept;
}

/** How long each frame of a drawn clip shows, while drawing and once saved. */
export const drawnFrameMs = (kind: DrawnClip['kind'], id: string) =>
	kind === 'move' ? defaultMs(id) : 100;

/** Only a translation of every visible Standing pixel proves where its joints went. A mixed row stays
 *  untracked as a whole so it can still use the jointless move fallback for back items. */
function carryStandingPose(
	rig: Rig,
	clip: RigAnimation,
	dir: DirectionName,
	hash: Sha256,
	standing: Img,
	row: readonly Img[]
) {
	const original = rig.animations.find((a) => a.id === DEFAULT_MOVE && a.cells === 1);
	if (!original) return;
	const shifts = [];
	for (const cell of row) {
		const shift = directionAlignment(standing, cell);
		if (!shift || shift.different) return;
		shifts.push(shift);
	}
	const { w, h } = rig.cell;
	const rest = rig.rest?.[dir];
	const source = original.sources?.[dir];
	const measured = source?.measured?.[0];
	const points = hasAll(measured)
		? measured
		: !hasAll(source?.keypoints?.[0]) &&
			  rest &&
			  !rest.registrationOnly &&
			  matchesStanding(rig, original, dir, hash)
			? rest.keypoints
			: undefined;
	if (points && hasAll(points)) {
		const poses = shifts.map(({ dx, dy }) =>
			points.map((p) => ({ ...p, x: p.x + dx / w, y: p.y + dy / h }))
		);
		if (poses.every(hasAll))
			(clip.sources ??= {})[dir] = importedClipSource(rest?.image ?? hash, poses, []);
	}
	const tracks = new Map<AnchorId, [number, number][]>();
	for (const id of ANCHORS) {
		const anchor = rig.anchors?.[id]?.[DEFAULT_MOVE]?.[dir]?.[0];
		if (!anchor) continue;
		const shifted = shifts.map<[number, number]>(({ dx, dy }) => [anchor[0] + dx, anchor[1] + dy]);
		if (shifted.every(([x, y]) => x >= 0 && x < w && y >= 0 && y < h)) tracks.set(id, shifted);
	}
	// Even one track disables the outline fallback for a move. Keep it unless the back can follow too.
	if (clip.kind === 'move' && !clip.sources?.[dir] && !(tracks.has('neck') && tracks.has('hip')))
		return;
	for (const [id, shifted] of tracks) {
		const track = rig.anchors![id]!;
		const rows = (track[clip.id] = { ...track[clip.id], [dir]: shifted });
		for (const d of rig.directions)
			if (d.mirrorOf === dir) rows[d.id] = shifted.map(([x, y]) => [flipX(x, w), y]);
	}
}

/** The character as saved plus one hand-drawn clip, as the move import reads a character ZIP. Facings left out show as
 *  missing frames there, as an imported move missing a direction does. A name already in use gets its own id here, so the
 *  import keeps both instead of mixing the drawing with the saved clip's timing, joints and equipment. */
export async function withDrawnClip(
	rec: StoredProject,
	images: ReadonlyMap<string, Img>,
	{ id: wanted, name, kind, frames }: DrawnClip
): Promise<ImportedCharacter & { clipId: string }> {
	const manifest = structuredClone(rec.manifest);
	const { rig } = manifest;
	const body = manifest.items.find((item) => item.id === rig.baseItem)?.layers[0];
	if (!body) throw new Error('This character has no base body.');
	const used = new Set(rig.animations.map((clip) => clip.id));
	let id = wanted;
	for (let n = 2; used.has(id); n++) id = `${wanted}-${n}`;
	const facings = drawnFacings(manifest);
	const counts = new Set([...frames.values()].map((row) => row.length));
	if (counts.size !== 1 || [...counts][0] < 1) throw drawSomething();
	const cells = [...counts][0];
	const out = new Map<string, Img>(images);
	const rows: Partial<Record<DirectionName, Sha256[]>> = {};
	for (const [facing, row] of frames) {
		if (!facings.includes(facing)) throw noLongerFits();
		rows[facing] = await Promise.all(
			row.map(async (frame) => {
				if (frame.w !== rig.cell.w || frame.h !== rig.cell.h) throw noLongerFits();
				const hash = await cellHash(frame);
				out.set(hash, frame);
				return hash;
			})
		);
	}
	const clip: RigAnimation = {
		id,
		name,
		kind,
		cells,
		loop: kind === 'move',
		frames: playlist(cells, drawnFrameMs(kind, wanted))
	};
	for (const [dir, row] of frames) {
		const hash = body.cells?.[DEFAULT_MOVE]?.[dir]?.[0];
		const standing = hash && images.get(hash);
		if (hash && standing) carryStandingPose(rig, clip, dir, hash, standing, row);
	}
	rig.animations.push(clip);
	(body.cells ??= {})[id] = rows;
	return {
		clipId: id,
		project: { manifest, images: out },
		extra: {
			character: rec.character,
			skeletons: rec.skeletons,
			rigQa: rec.rigQa,
			standingRevisions: rec.standingRevisions,
			bodyFitting: rec.bodyFitting
		},
		warnings: []
	};
}
