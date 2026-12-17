import { layerFrame } from '../compose/compose.ts';
import { validFrameEdits } from '../dress/item-palette.ts';
import { artLayer, replayable, type FrameEdit } from '../frames/history.ts';
import { pinnedArtwork } from '../rig/rig.ts';
import type {
	Item,
	ItemFrameEdit,
	ItemPaletteRepair,
	Layer,
	Manifest,
	Sha256
} from './manifest.ts';

export const artworkHashPattern = /^(?:sha256:)?([a-f0-9]{64})$/;
type FrameSize = { w: number; h: number };

const object = (value: unknown): Record<string, unknown> | undefined =>
	value !== null && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;

export const matchesArtworkSize = (actual: FrameSize, expected?: FrameSize) =>
	!expected || (actual.w === expected.w && actual.h === expected.h);

/** Every stored art layer of an item: its own layers and its stowed look's layer, which lives outside `layers`. A stowed
 *  look without a layer object (damaged data) contributes nothing, so loading and scans never trip on it. */
export const itemArtLayers = (item: Item): Layer[] =>
	object(item.stow?.layer) ? [...item.layers, item.stow!.layer] : item.layers;

/** Image blobs an item's current art references: every art layer's cells and its dressed references. */
export function itemArtHashes(item: Item): Sha256[] {
	const refs = new Set<Sha256>();
	for (const h of Object.values(item.dressed ?? {})) if (h) refs.add(h);
	for (const l of itemArtLayers(item))
		for (const ds of Object.values(l.cells ?? {}))
			for (const cs of Object.values(ds ?? {})) for (const h of cs ?? []) if (h) refs.add(h);
	return [...refs];
}

export const DROPPED_EDIT_HISTORY =
	'Some edit history could not be kept. This can limit restoring original artwork.';

function* frameEditRefs(
	manifest: Manifest,
	item: Item,
	frame: FrameEdit,
	layerSizes = true
): Generator<[Sha256, FrameSize | undefined]> {
	if (frame.rest != null) yield [frame.rest, manifest.rig.cell];
	for (const entry of frame.layers) {
		const layer = layerSizes ? artLayer(item, entry.id) : undefined;
		const size = layer ? layerFrame(manifest.rig, layer) : undefined;
		if (entry.before != null) yield [entry.before, size];
		if (entry.after != null) yield [entry.after, size];
	}
}

/** The original and intermediate artwork cited by valid Fix frames records. */
export function* frameHistoryRefs(manifest: Manifest) {
	for (const item of manifest.items)
		if (validFrameEdits(item.frameEdits))
			for (const edit of item.frameEdits!)
				for (const frame of edit.frames) yield* frameEditRefs(manifest, item, frame);
}

/** Every artwork reference of a character, Undo history included, with the frame size it must have when the reference fixes
 *  one. */
export function* artworkRefs(manifest: Manifest): Generator<[unknown, FrameSize | undefined]> {
	for (const pose of Object.values(manifest.rig.rest ?? {})) yield [pose?.image, manifest.rig.cell];
	for (const hash of pinnedArtwork(manifest.rig)) yield [hash, manifest.rig.cell];
	for (const item of manifest.items) {
		for (const hash of Object.values(item.dressed ?? {})) yield [hash, undefined];
		for (const layer of itemArtLayers(item)) {
			const frame = layerFrame(manifest.rig, layer);
			for (const dirs of Object.values(layer.cells ?? {}))
				for (const cells of Object.values(dirs ?? {}))
					for (const hash of cells ?? []) yield [hash, frame];
		}
		for (const edit of item.frameEdits ?? [])
			for (const frame of edit.frames) yield* frameEditRefs(manifest, item, frame, false);
		for (const repair of item.paletteRepairs ?? [])
			for (const frame of repair.frames)
				for (const layer of frame.layers) {
					yield [layer.before, undefined];
					yield [layer.after, undefined];
				}
	}
}

/** Drop the Undo history (Fix frames edits and palette repairs) that is malformed or whose artwork `has` lacks, frame by frame.
 *  Compose and export never read it, so a character stays whole without it, while a reference to absent artwork would leave
 *  every later archive of the character incomplete. Returns whether anything was dropped. */
export function pruneHistory(
	manifest: Manifest,
	has: (hex: string, size?: FrameSize) => boolean
): boolean {
	const available = (hash: unknown, size?: FrameSize) => {
		const hex = typeof hash === 'string' && artworkHashPattern.exec(hash)?.[1];
		return !!hex && has(hex, size);
	};
	const layers = (value: unknown, kept: (layer: Record<string, unknown>) => boolean) =>
		Array.isArray(value) && value.every((layer) => !!object(layer) && kept(object(layer)!));
	let dropped = false;
	function prune<T extends { frames: unknown[] }>(
		list: unknown,
		valid: (entry: T) => boolean,
		keep: (frame: T['frames'][number]) => boolean
	): T[] | undefined {
		if (list === undefined) return undefined;
		const entries = Array.isArray(list) ? (list as unknown[]) : [];
		const out: T[] = [];
		for (const value of entries) {
			const entry = value as T;
			if (!object(value) || !Array.isArray(entry.frames) || !valid(entry)) continue;
			const frames = entry.frames.filter(keep);
			if (frames.length)
				out.push(frames.length === entry.frames.length ? entry : { ...entry, frames });
		}
		dropped ||=
			!Array.isArray(list) ||
			out.length !== entries.length ||
			out.some((entry, index) => entry !== entries[index]);
		return out;
	}
	for (const item of manifest.items) {
		const edits = prune<ItemFrameEdit>(
			item.frameEdits,
			replayable,
			(frame) =>
				layers(frame.layers, () => true) &&
				[...frameEditRefs(manifest, item, frame)].every(([hash, size]) => available(hash, size))
		);
		const repairs = prune<ItemPaletteRepair>(
			item.paletteRepairs,
			() => true,
			(frame) =>
				!!object(frame) &&
				layers(frame.layers, (layer) => available(layer.before) && available(layer.after))
		);
		if (edits) item.frameEdits = edits;
		if (repairs) item.paletteRepairs = repairs;
	}
	return dropped;
}
