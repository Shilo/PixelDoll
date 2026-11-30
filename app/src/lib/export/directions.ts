import { activeDirectionIds } from '../rig/directions.ts';
import { extendGameFacings } from '../rig/gameFacings.ts';
import { flipH, flipX } from '../rig/mirror.ts';
import { reviewedSeatPoint, riderSeatArt } from '../rig/riderSeat.ts';
import { cellHash, DIRECTIONS, type Keypoint, type RigDirection } from '../rig/rig.ts';
import { cutAt } from '../runtime/paperdoll.js';
import type {
	CellKey,
	DirectionName,
	Layer,
	Manifest,
	Project,
	Sha256
} from '../store/manifest.ts';
import type { Img } from '../image/png.ts';

export function exportDirectionRows(manifest: Manifest, remap: boolean) {
	const active = new Set(activeDirectionIds(manifest));
	const supplied = manifest.gameFacings;
	const explicit = Object.values(supplied ?? {});
	const mapping =
		explicit.every((id) => DIRECTIONS.includes(id)) && new Set(explicit).size === explicit.length
			? extendGameFacings(
					manifest.rig.directions.map(({ id }) => id),
					supplied
				)
			: supplied;
	const targetOf = (id: DirectionName) => (remap && mapping?.[id]) || id;
	const rows = manifest.rig.directions
		.filter(({ id }) => active.has(id))
		.map((source) => ({
			source,
			target: targetOf(source.id),
			mirror:
				source.mirrorOf && active.has(source.mirrorOf) ? targetOf(source.mirrorOf) : undefined,
			bakeMirror: source.mirrorOf && !active.has(source.mirrorOf) ? source.mirrorOf : undefined
		}));
	if (
		rows.length !== manifest.rig.directions.length ||
		rows.some(({ source, target }) => source.id !== target)
	)
		rows.sort((a, b) => DIRECTIONS.indexOf(a.target) - DIRECTIONS.indexOf(b.target));
	return rows;
}

type DirectionRows = ReturnType<typeof exportDirectionRows>;
type FacingValues<T> = Partial<Record<DirectionName, T>>;
const flipPose = (pose: Keypoint[]) => pose.map((point) => ({ ...point, x: 1 - point.x }));

/** Prepare engine rows from the original addresses in one pass, including swaps and longer cycles. */
export async function projectExportDirections(src: Project, rows: DirectionRows): Promise<Project> {
	const m = src.manifest;
	if (m.activeDirections === undefined && m.gameFacings === undefined) return src;
	const targets = new Map(rows.map(({ source, target }) => [source.id, target]));
	const directly = <T>(values: FacingValues<T> | undefined): FacingValues<T> | undefined =>
		values &&
		Object.fromEntries(
			rows.flatMap(({ source, target }) => {
				const value = values[source.id];
				return value == null ? [] : [[target, value] as const];
			})
		);
	const cellKeys = (
		keys: CellKey[] | undefined,
		canFollow?: (clip: string, dir: DirectionName) => boolean
	): CellKey[] | undefined => {
		if (!keys) return;
		const projected = new Set<CellKey>();
		for (const key of keys) {
			const [clip, dir, cell] = key.split('/') as [string, DirectionName, string];
			for (const { source, target, bakeMirror } of rows)
				if (dir === source.id || (dir === bakeMirror && (!canFollow || canFollow(clip, source.id))))
					projected.add(`${clip}/${target}/${Number(cell)}`);
		}
		return [...projected];
	};
	const manifest = structuredClone(m);
	delete manifest.activeDirections;
	delete manifest.gameFacings;
	const images = new Map(src.images);
	const layerImages = src.layerImages && new Map<Layer, Map<string, Img>>();
	const mirrored = new WeakMap<Img, Promise<{ hash: Sha256; image: Img }>>();
	const flipped = (original: Img) => {
		let result = mirrored.get(original);
		if (!result) {
			const image = flipH(original);
			result = cellHash(image).then((hash) => ({ hash, image }));
			mirrored.set(original, result);
		}
		return result;
	};
	const width = m.rig.cell.w;
	const { rig } = manifest;
	rig.directions = rows.map(({ target, mirror }): RigDirection =>
		mirror ? { id: target, mirrorOf: mirror } : { id: target }
	);
	rig.rest = directly(rig.rest);
	rig.artOffset = directly(rig.artOffset);
	rig.mountSeatOffsets = directly(rig.mountSeatOffsets);
	for (const track of Object.values(rig.anchors ?? {}))
		for (const [clip, original] of Object.entries(track)) {
			const projected = directly(original)!;
			for (const { source, target, bakeMirror } of rows) {
				const fallback = bakeMirror && original[bakeMirror];
				if (fallback)
					projected[target] = fallback.map(
						([x, y], cell) => original[source.id]?.[cell] ?? [flipX(x, width), y]
					);
			}
			track[clip] = projected;
		}
	for (const a of rig.animations) {
		const sources = a.sources;
		a.sources = directly(sources);
		for (const { target, bakeMirror } of rows) {
			const from = bakeMirror && sources?.[bakeMirror];
			if (from && !a.sources?.[target])
				(a.sources ??= {})[target] = {
					...from,
					measured: from.measured?.map(flipPose),
					keypoints: from.keypoints?.map(flipPose)
				};
		}
		if (a.directions)
			a.directions = rows
				.filter(({ source }) => a.directions!.includes(source.id))
				.map(({ target }) => target);
		delete a.seatPoints;
		delete a.riderSeat;
	}
	for (const slot of manifest.slots)
		if (slot.zOverrides)
			slot.zOverrides = slot.zOverrides.flatMap((entry) => {
				if (!entry.dir) return [entry];
				const dir = targets.get(entry.dir);
				return dir ? [{ ...entry, dir }] : [];
			});
	for (const [index, item] of manifest.items.entries()) {
		const original = m.items[index];
		item.dressed = directly(item.dressed);
		item.coverage = cellKeys(item.coverage, (clip, dir) =>
			original.layers.every((layer) => !layer.cells?.[clip]?.[dir])
		);
		item.pending = cellKeys(item.pending);
		item.anchorCell = cellKeys(item.anchorCell && [item.anchorCell])?.[0];
		if (item.baseCut) {
			for (const [clip, track] of Object.entries(item.baseCut)) {
				const projected = directly(track)!;
				for (const { source, target, bakeMirror } of rows) {
					const fallback = bakeMirror && track[bakeMirror];
					if (fallback && !track[source.id])
						projected[target] = fallback.map(
							(_, cell) => cutAt(m, original, clip, source.id, cell)?.sort((a, b) => a - b) ?? null
						);
				}
				if (Object.keys(projected).length) item.baseCut[clip] = projected;
				else delete item.baseCut[clip];
			}
			if (!Object.keys(item.baseCut).length) delete item.baseCut;
		}
		for (const [layerIndex, layer] of item.layers.entries()) {
			const local = src.layerImages?.get(original.layers[layerIndex]);
			const projectedLocal = local && new Map(local);
			if (projectedLocal) layerImages!.set(layer, projectedLocal);
			for (const [clip, track] of Object.entries(layer.cells ?? {})) {
				const projected = directly(track)!;
				for (const { source, target, bakeMirror } of rows) {
					const fallback = bakeMirror && track[bakeMirror];
					if (!fallback || track[source.id]) continue;
					projected[target] = await Promise.all(
						fallback.map(async (hash) => {
							if (!hash) return null;
							const base = await flipped(src.images.get(hash)!);
							images.set(base.hash, base.image);
							const override = local?.get(hash);
							if (override) projectedLocal!.set(base.hash, (await flipped(override)).image);
							return base.hash;
						})
					);
				}
				layer.cells![clip] = projected;
			}
		}
	}
	for (const [index, clip] of rig.animations.entries())
		for (const { source, target } of rows) {
			const point = reviewedSeatPoint(m, m.rig.animations[index], source.id);
			const art = point && riderSeatArt(manifest, clip, target);
			if (point && art) (clip.seatPoints ??= {})[target] = { ...point, ...art };
		}
	return { manifest, images, layerImages };
}
