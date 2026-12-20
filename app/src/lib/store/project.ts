// IndexedDB project records: projects/rig-<unique id> = { id, savedAt, manifest, skeletons, rigQa }.
// Cell PNGs live in `blobs` keyed by the RGBA sha256 hex (without "sha256:"). M3 adds accepted items to the same record.
import { validStow } from '../compose/stow.ts';
import { decodePng, type Img } from '../image/png.ts';
import { encodePngBytes } from '../image/pngraw.ts';
import { copyMissingArtwork } from './workspace-mode.ts';
import type { BodyFitting } from '../frames/body-fit-record.ts';
import type { Skeleton } from '../rig/skeleton.ts';
import type { StandingRevision } from '../rig/standing-revision.ts';
import { pinnedArtwork, type DirectionName } from '../rig/rig.ts';
import * as db from './db.ts';
import type { Item, Manifest, Preset, Project, Sha256, Slot } from './manifest.ts';
import { supportedFormat } from './manifest.ts';
import { itemArtLayers } from './artwork.ts';
import { putItem } from '../items/items.ts';
import {
	savedCharacterExportId,
	newItemExportId,
	restoredItemExportId,
	withDefaultItemExportIds
} from './identity.ts';
import { stableStringify } from '../image/hash.ts';
import { retainItemMoves } from '../rig/moves.ts';
import { RECENTLY_DELETED_PREFIX } from './recently-deleted.ts';

export const keptMoveReceiptKey = (activityId: string) => `studio-kept-move:${activityId}`;
export interface KeptMoveReceipt {
	characterId: string;
	moveId: string;
	reviewId: string;
}

export const keptStateReceiptKey = (activityId: string) => `studio-kept-state:${activityId}`;
export interface KeptStateReceipt {
	characterId: string;
	stateId: string;
}

export interface StoredProject {
	id: string;
	savedAt: string;
	creationSpec?: string; // internal creation-attempt fingerprint; never exported or used as clone identity
	setupReceipt?: string; // internal receipt written with the rig so a restored attempt can finish without republishing it
	moveReviews?: Record<string, import('../../studio/replaceMove.ts').MoveCandidate>;
	/** Unsaved State attempts by token. */
	stateGenerations?: Record<string, import('../../studio/stateGeneration.ts').StateAttempt>;
	itemVariations?: Record<
		string,
		import('../../studio/itemVariations.svelte.ts').StoredVariationBatch
	>;
	directionVersions?: {
		manifest: Manifest;
		skeletons?: Record<string, Skeleton>;
		savedAt: string;
		standingRevisions?: StoredProject['standingRevisions'];
	}[];
	/** The current Trash entry for each archived Shop folder. */
	shopTrashFolders?: Record<string, string>;
	appearanceEdits?: Record<string, import('../../studio/appearanceEdit.ts').AppearanceAttempt>;
	managedStates?: Record<string, string>;
	moveRecovery?: {
		id: string;
		originalRigVersion: string;
		bodyRigVersion: string;
		specHash: string;
	}; // internal atomic body-publication receipt; never exported
	manifest: Manifest;
	skeletons?: Record<string, Skeleton>; // cell key -> keypoints (mirrored cells flipped)
	/** Internal accepted Standing calibration heads, keyed by drawn facing. */
	standingRevisions?: Partial<Record<DirectionName, StandingRevision>>;
	bodyFitting?: BodyFitting;
	rigQa?: unknown;
	character?: { id: string; looks: string; verifyStanding?: true };
	/** Set by a restore: the backup's character ID and content fingerprint, so restoring that backup again can tell an
	 *  untouched copy (skipped) from one edited since (explained before another copy is added). */
	restoredFrom?: RestoredFrom;
	origin: 'studio' | 'dev'; // T2: who made it; the Studio's character menu lists only 'studio' rigs (dev rigs: dev pages)
}

export interface RestoredFrom {
	id: string;
	fingerprint: string;
	copyFingerprint?: string;
	/** When it was restored, and the build that made the file. */
	at: string;
	build: string;
}

export const OUTDATED =
	'This character was saved by an earlier preview version and is no longer supported.';
export class ProjectNotFoundError extends Error {}

export const listProjects = async () =>
	(await db.all<StoredProject>('projects')).filter(
		(p) => supportedFormat(p?.manifest?.format) && p.id?.startsWith('rig-')
	);

// Decoded cells by content hash, shared by every read: a character's thumbnail and its later open (and every reopen) decode
// each cell once. Safe because a hash names exact pixels and cells are never changed in place (edits make new images). Past
// the budget the least recently used are dropped and decoded again when needed.
const DECODED_BUDGET = 96 * 1024 * 1024;
const decoded = new Map<Sha256, Img>();
let decodedBytes = 0;
/** Also for cells made and saved here, so the next load does not read them back. */
export function rememberDecoded(h: Sha256, image: Img) {
	if (decoded.delete(h)) decodedBytes -= image.data.length;
	decoded.set(h, image);
	decodedBytes += image.data.length;
	for (const [k, old] of decoded) {
		if (decodedBytes <= DECODED_BUDGET) break;
		decoded.delete(k);
		decodedBytes -= old.data.length;
	}
}
export function getDecoded(h: Sha256): Img | undefined {
	const image = decoded.get(h);
	if (image) rememberDecoded(h, image);
	return image;
}
/** Shared work keeps going for other callers; an abandoned caller stops waiting for it at once. */
export function untilAborted<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
	if (!signal) return work;
	signal.throwIfAborted();
	return new Promise<T>((resolve, reject) => {
		const stop = () => reject(signal.reason);
		signal.addEventListener('abort', stop, { once: true });
		work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
	});
}
// Loads that need the same cell at once share one read; one no load still waits for stops before decoding.
const cellReads = new Map<Sha256, { work: Promise<Img>; waiting: number }>();
async function decodeCell(h: Sha256, owner: string, signal?: AbortSignal): Promise<Img> {
	const known = getDecoded(h);
	if (known) return known;
	let read = cellReads.get(h);
	if (!read) {
		const started = { work: Promise.resolve() as unknown as Promise<Img>, waiting: 0 };
		started.work = (async () => {
			const b = await db.getBlob(h.slice(7));
			if (!started.waiting) {
				// Retire it now, so a load arriving before this rejection settles starts a fresh read.
				if (cellReads.get(h) === started) cellReads.delete(h);
				throw new DOMException('No load needs this cell any more', 'AbortError');
			}
			if (!b) throw new Error(`${owner}: cell blob ${h.slice(0, 19)} missing`);
			const image = await decodePng(b);
			rememberDecoded(h, image);
			return image;
		})().finally(() => {
			if (cellReads.get(h) === started) cellReads.delete(h);
		});
		// Every waiting load reports a failure; one all of them abandoned has no one to tell.
		started.work.catch(() => undefined);
		cellReads.set(h, started);
		read = started;
	}
	read.waiting++;
	try {
		return await untilAborted(read.work, signal);
	} finally {
		read.waiting--;
	}
}

/** Decode one stored image a loaded project leaves out (Fix frames and palette history). */
export const readStoredImage = (h: Sha256) => decodeCell(h, 'saved artwork');

/** Decode every cell referenced by the manifest's layers (and the v1.3 rest views) into Project.images. */
export async function loadProject(
	id: string,
	signal?: AbortSignal,
	{ allowMissingImages = false } = {}
): Promise<{ rec: StoredProject; project: Project; missingImages?: number }> {
	signal?.throwIfAborted();
	const rec = await db.get<StoredProject>('projects', id);
	signal?.throwIfAborted();
	if (!rec) throw new ProjectNotFoundError(`project ${id} not found`);
	return loadProjectRecord(rec, signal, { allowMissingImages });
}

export async function loadProjectRecord(
	rec: StoredProject,
	signal?: AbortSignal,
	{ allowMissingImages = false } = {}
): Promise<{ rec: StoredProject; project: Project; missingImages?: number }> {
	const { id } = rec;
	if (!supportedFormat(rec.manifest?.format)) throw new Error(OUTDATED);
	rec.manifest.exportId = savedCharacterExportId(id, rec.manifest.name, rec.manifest.exportId);
	rec.manifest.items = withDefaultItemExportIds(rec.manifest.items);
	const images = new Map<string, Img>();
	const missing = new Set<string>();
	let damagedTrack = false;
	const add = async (h: Sha256 | null | undefined, owner: string) => {
		signal?.throwIfAborted();
		if (!h || images.has(h) || missing.has(h)) return;
		if (copyMissingArtwork.has(h)) {
			missing.add(h);
			return;
		}
		let image: Img;
		try {
			image = await decodeCell(h, owner, signal);
		} catch (error) {
			if (!allowMissingImages || signal?.aborted) throw error;
			console.warn('Could not read saved artwork for export', error);
			missing.add(h);
			return;
		}
		signal?.throwIfAborted();
		images.set(h, image);
	};
	for (const v of Object.values(rec.manifest.rig.rest ?? {})) await add(v?.image, 'rest view');
	for (const hash of pinnedArtwork(rec.manifest.rig)) await add(hash, 'move source');
	for (const it of rec.manifest.items) {
		// A damaged stowed look is optional art: it is left out (hidden while stowed) instead of failing the character.
		if (it.stow !== undefined && !validStow(it.stow)) {
			console.warn(`Left out a damaged stowed look of ${it.id}`);
			delete it.stow;
		}
		// So is one whose images cannot be read.
		if (it.stow)
			try {
				for (const dirs of Object.values(it.stow.layer.cells ?? {}))
					for (const cells of Object.values(dirs ?? {}))
						for (const h of Array.isArray(cells) ? cells : []) await add(h, `${it.id} stowed look`);
			} catch (error) {
				if (signal?.aborted) throw error;
				console.warn(`Left out a stowed look of ${it.id} whose images could not be read`, error);
				delete it.stow;
			}
		for (const h of Object.values(it.dressed ?? {})) await add(h, `${it.id} dressed view`);
		if (allowMissingImages && !Array.isArray(it.layers)) {
			damagedTrack = true;
			continue;
		}
		for (const l of itemArtLayers(it))
			for (const dirs of Object.values(l.cells ?? {}))
				for (const cells of Object.values(dirs ?? {})) {
					if (allowMissingImages && cells != null && !Array.isArray(cells)) {
						damagedTrack = true;
						continue;
					}
					for (const h of cells ?? []) await add(h, it.id);
				}
	}
	signal?.throwIfAborted();
	return {
		rec,
		project: { manifest: rec.manifest, images },
		...(missing.size || damagedTrack ? { missingImages: missing.size + Number(damagedTrack) } : {})
	};
}

/**
 * Add or replace an item (same id) in the project record, store its cell PNGs, and insert its slot (ladder order) if missing.
 * Publish blobs and references in one transaction, so garbage collection cannot sweep the gap between them. `encoded`: those
 * PNGs already encoded (pngBlobs), so they are not encoded twice.
 */
export async function saveItem(
	id: string,
	item: Item,
	images: Map<Sha256, Img>,
	ladder: Slot[],
	check?: (rec: StoredProject) => void,
	stored?: Parameters<typeof db.updateCharacter>[3],
	encoded?: Map<string, Blob>,
	checkpoint?: db.CharacterCheckpoint
): Promise<void> {
	await db.updateCharacter<StoredProject>(
		id,
		encoded ?? (await pngBlobs(images)),
		(rec) => {
			if (!rec) throw new Error(`project ${id} not found`);
			rec.manifest.items = withDefaultItemExportIds(rec.manifest.items);
			check?.(rec);
			const previous = rec.manifest.items.find((entry) => entry.id === item.id);
			const next = {
				...item,
				name: previous?.name ?? item.name,
				exportId: previous?.exportId ?? newItemExportId(rec.manifest.items, item)
			};
			putItem(rec.manifest, next, ladder);
			rec.savedAt = new Date().toISOString();
			return rec;
		},
		stored,
		checkpoint
	);
}

/** Images as the PNG blobs a save stores, keyed by hash hex. */
export async function pngBlobs(images: Map<Sha256, Img>): Promise<Map<string, Blob>> {
	const blobs = new Map<string, Blob>();
	for (const [h, im] of images)
		blobs.set(
			h.slice(7),
			new Blob([(await encodePngBytes(im)) as Uint8Array<ArrayBuffer>], { type: 'image/png' })
		);
	return blobs;
}

/** Called by a free artwork edit once its change is planned and before it writes: the record it starts from, the record
 *  as it will be saved, and the new images the save stores (pngBlobs). */
export type BeforeWrite = (
	sides: { before: StoredProject; after: StoredProject },
	written: Map<string, Blob>
) => Promise<void>;

/** `rec` with `item` in place of its saved item of the same id: the record a saveItem of `item` over `rec` leaves, for that
 *  item's content (saveItem keeps the saved name and export ID). */
export function withItem(rec: StoredProject, item: Item): StoredProject {
	const next = structuredClone(rec);
	next.manifest.items = next.manifest.items.map((entry) =>
		entry.id === item.id ? structuredClone(item) : entry
	);
	return next;
}

export type DressedRecord = StoredProject & {
	dress?: { current?: Pick<Preset, 'items' | 'variants'> };
};

/** Remove items with their materials (links to them dropped), outfit entries and color choices. The base is never removed. */
export function removeItems(rec: DressedRecord, itemIds: ReadonlySet<string>) {
	removeManifestItems(rec.manifest, itemIds, rec.dress?.current);
	rec.savedAt = new Date().toISOString();
}

export function removeManifestItems(
	m: Manifest,
	itemIds: ReadonlySet<string>,
	current?: Pick<Preset, 'items' | 'variants'>
) {
	const materials = new Set(m.materials.filter((x) => itemIds.has(x.owner)).map((x) => x.id));
	m.items = m.items.filter((i) => i.id === m.rig.baseItem || !itemIds.has(i.id));
	m.materials = m.materials.filter((x) => !materials.has(x.id));
	for (const mat of m.materials) if (mat.linkTo && materials.has(mat.linkTo)) delete mat.linkTo;
	for (const preset of [...m.presets, ...(current ? [current] : [])]) {
		for (const slot of Object.keys(preset.items))
			if (itemIds.has(preset.items[slot]!)) preset.items[slot] = null;
		for (const material of materials) delete preset.variants[material];
	}
}

/** Point outfits and the current look at a replacement item, so removing the old one keeps them dressed. */
export async function repointItem(id: string, from: string, to: string) {
	let replaced = false;
	await db.update<DressedRecord>('projects', id, (rec) => {
		if (!rec) throw new Error(`project ${id} not found`);
		const source = rec.manifest.items.find((item) => item.id === from);
		const target = rec.manifest.items.find((item) => item.id === to);
		if (!source || !target || source.slot !== target.slot) return rec;
		for (const preset of [
			...rec.manifest.presets,
			...(rec.dress?.current ? [rec.dress.current] : [])
		])
			for (const slot of Object.keys(preset.items))
				if (preset.items[slot] === from) preset.items[slot] = to;
		rec.savedAt = new Date().toISOString();
		replaced = true;
		return rec;
	});
	return replaced;
}

export type KeptDeletion<T> = { key: string; entry: T };

const kept = <T>(out: KeptDeletion<T> | undefined) =>
	out && { key: out.key, record: out.entry as unknown };

/** Put back items and their category from a record as it was before the delete. A category that is gone is restored
 *  first (at its old place, shown again), so an item never comes back into nowhere. Materials, links, outfit entries and
 *  color choices come back too, but only where nothing newer holds that spot: an outfit slot another item took is left
 *  alone, and so is a color choice made since. Returns how many items and outfits came back. */
export function restoreRemoved(
	rec: DressedRecord,
	before: DressedRecord,
	scope: { itemIds: readonly string[]; slot?: string; preserveCurrent?: boolean }
): {
	items: number;
	outfits: number;
	skipped: number;
	worn: { slot: string; item: string }[];
	variants: Preset['variants'];
	refused: 'geometry' | '';
} {
	const m = rec.manifest,
		b = before.manifest,
		wanted = scope.itemIds.filter((id) => b.items.some((it) => it.id === id));
	// Frames saved at another frame size or direction set cannot line up with this character any more.
	if (
		m.rig.cell.w !== b.rig.cell.w ||
		m.rig.cell.h !== b.rig.cell.h ||
		stableStringify(m.rig.pivot) !== stableStringify(b.rig.pivot) ||
		stableStringify(m.rig.directions) !== stableStringify(b.rig.directions)
	)
		return {
			items: 0,
			outfits: 0,
			skipped: wanted.length,
			worn: [],
			variants: {},
			refused: 'geometry'
		};
	// The category first: its definition, its place in the ladder, and the references other categories had to it.
	const categories = new Set<string>(
		scope.slot ? [scope.slot] : wanted.map((id) => b.items.find((it) => it.id === id)!.slot)
	);
	for (const key of categories) {
		if (m.slots.some((s) => s.id === key)) continue;
		const from = b.slots.find((s) => s.id === key);
		if (!from) continue;
		const at = Math.min(b.slots.indexOf(from), m.slots.length);
		// Its own visibility comes back as it was: a category that had items and was hidden stays hidden.
		m.slots.splice(at, 0, structuredClone(from));
	}
	for (const slot of scope.preserveCurrent ? [] : m.slots) {
		const was = b.slots.find((s) => s.id === slot.id);
		if (!was) continue;
		for (const field of ['hides', 'clips'] as const) {
			const back = (was[field] ?? []).filter(
				(key) => categories.has(key) && !(slot[field] ?? []).includes(key)
			);
			if (back.length) slot[field] = [...(slot[field] ?? []), ...back];
		}
	}
	// A category can also be hidden by an item, and the delete stripped those edges from the other items.
	for (const item of scope.preserveCurrent ? [] : m.items) {
		const was = b.items.find((it) => it.id === item.id);
		for (const field of ['hides', 'untucks'] as const) {
			const back = (was?.[field] ?? []).filter(
				(key) => categories.has(key) && !(item[field] ?? []).includes(key)
			);
			if (back.length) item[field] = [...(item[field] ?? []), ...back];
		}
	}
	// The items, at the place they held, with an export ID nothing here uses.
	let items = 0,
		skipped = 0;
	for (const id of wanted) {
		const item = b.items.find((it) => it.id === id)!;
		if (!m.slots.some((s) => s.id === item.slot)) {
			skipped++;
			continue;
		}
		// Something already holds this ID: report it rather than pretend the item came back.
		if (m.items.some((it) => it.id === id)) {
			skipped++;
			continue;
		}
		const copy = structuredClone(item);
		if (!copy.variantOf) copy.exportId = restoredItemExportId(m.items, copy);
		const at = b.items.findIndex((it) => it.id === id);
		m.items.splice(Math.min(at, m.items.length), 0, copy);
		// Frames for a move deleted since this item are dead weight: meet the moves the character still has.
		retainItemMoves(copy, new Set(m.rig.animations.map((clip) => clip.id)));
		// Fitted to this body, not the one it was deleted against: exports treat a stale hash as out of date.
		copy.baseHash = m.rig.baseHash;
		items++;
	}
	const back = new Set(wanted.filter((id) => m.items.some((it) => it.id === id)));
	// Their materials, then the links between materials that still exist.
	for (const mat of b.materials) {
		if (!back.has(mat.owner) || m.materials.some((x) => x.id === mat.id)) continue;
		m.materials.push(structuredClone(mat));
	}
	const present = new Set(m.materials.map((x) => x.id));
	for (const mat of scope.preserveCurrent ? [] : m.materials) {
		const was = b.materials.find((x) => x.id === mat.id);
		if (was?.linkTo && !mat.linkTo && present.has(was.linkTo)) mat.linkTo = was.linkTo;
	}
	// Outfits: only where the preset still exists and nothing newer holds that slot, and only color choices that are unset.
	const wasCurrent = before.dress?.current,
		nowCurrent = rec.dress?.current;
	type Outfit = Pick<Preset, 'items' | 'variants'>;
	let outfits = 0,
		worn: { slot: string; item: string }[] = [];
	const variants: Preset['variants'] = {};
	const presets: [Outfit | undefined, Outfit | undefined][] = scope.preserveCurrent
		? []
		: [
				...m.presets.map((preset): [Outfit | undefined, Outfit] => [
					b.presets.find((x) => x.id === preset.id),
					preset
				]),
				[wasCurrent, nowCurrent]
			];
	for (const [was, now] of presets) {
		if (!now) continue;
		let changed = false;
		for (const id of back) {
			const item = m.items.find((it) => it.id === id)!;
			// Only a slot this outfit actually wore comes back: an occupied one is a real conflict, and says so.
			if (was?.items?.[item.slot] !== id) continue;
			const held = now.items[item.slot];
			if (held === id) continue;
			if (held) {
				skipped++;
				continue;
			}
			now.items[item.slot] = id;
			changed = true;
			if (now === nowCurrent) worn.push({ slot: item.slot, item: id });
		}
		for (const mat of m.materials) {
			if (!back.has(mat.owner) || now.variants[mat.id] != null) continue;
			const variant = was?.variants[mat.id];
			if (variant != null) {
				now.variants[mat.id] = variant;
				if (now === nowCurrent) variants[mat.id] = variant;
				changed = true;
			}
		}
		if (changed) outfits++;
	}
	rec.savedAt = new Date().toISOString();
	return { items, outfits, skipped, worn, variants, refused: '' };
}

export async function deleteItem<T>(
	id: string,
	itemId: string,
	keep?: (rec: DressedRecord) => KeptDeletion<T> | undefined
): Promise<T | undefined> {
	let keptOut: T | undefined;
	await db.update<DressedRecord>(
		'projects',
		id,
		(rec) => {
			if (!rec) throw new Error(`project ${id} not found`);
			if (itemId !== rec.manifest.rig.baseItem) removeItems(rec, new Set([itemId]));
			return rec;
		},
		[],
		keep
			? (previous) => {
					if (!previous || itemId === previous.manifest.rig.baseItem) return undefined;
					const out = keep(previous);
					if (!out) return undefined;
					keptOut = out.entry;
					return kept(out);
				}
			: undefined
	);
	return keptOut;
}

/** Delete exactly these items and finish the change in one transaction: nothing is written unless every item is still saved
 *  (and none is the base) and `finish` accepts the record, so a refusal leaves every item in place. `keep` returns the
 *  recovery entry, written in the same transaction. */
export async function deleteItems<T>(
	id: string,
	itemIds: readonly string[],
	finish: (rec: DressedRecord, related: db.RelatedRecord) => void,
	keep?: (rec: DressedRecord) => KeptDeletion<T>,
	relatedKeys: readonly string[] = [],
	checkWrite?: db.CharacterRemovalGuard
): Promise<T | undefined> {
	let keptOut: T | undefined;
	await db.update<DressedRecord>(
		'projects',
		id,
		(rec, related) => {
			if (!rec) throw new Error(`project ${id} not found`);
			const m = rec.manifest,
				saved = new Set(m.items.map((i) => i.id));
			if (itemIds.some((i) => i === m.rig.baseItem || !saved.has(i)))
				throw new Error(
					'Its items changed meanwhile. Review it again before moving it to the Trash.'
				);
			removeItems(rec, new Set(itemIds));
			finish(rec, related);
			return rec;
		},
		relatedKeys,
		keep
			? (previous, trash) => {
					checkWrite?.(previous, trash);
					if (!previous) return undefined;
					const out = keep(previous);
					keptOut = out.entry;
					return kept(out);
				}
			: undefined,
		[],
		checkWrite ? RECENTLY_DELETED_PREFIX : undefined
	);
	return keptOut;
}
