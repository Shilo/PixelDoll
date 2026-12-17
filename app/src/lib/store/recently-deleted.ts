import {
	shopCandidateIndex,
	shopCandidateKey,
	shopDirectionSource,
	stringList,
	validShopBatch,
	type ShopBatch
} from './shop-batches.ts';
export { shopCandidateKey } from './shop-batches.ts';
// Recently deleted: one durable entry per deletion, written in the same transaction as the delete. It holds the saved
// record exactly as it was (JSON and artwork hashes only, never pixel copies), so a restore can put back what was removed
// after a reload, a later delete or an accidental tap. The entry is a projects-store record, and blobs are kept alive by
// reference (gcBlobs scans every record), so the artwork a restore needs cannot be swept while the entry lives.
import * as db from './db.ts';
import { outfitOnlyItem } from '../equipment/outfit-items.ts';
import { LocalizedError } from '../message.ts';
import type { StoredProject } from './project.ts';
import { supportedFormat } from './manifest.ts';
import { stableStringify } from '../image/hash.ts';
import { itemExportId } from './identity.ts';
import { itemArtLayers } from './artwork.ts';
import type { Item } from './manifest.ts';

export const RECENTLY_DELETED_PREFIX = 'recently-deleted:';
/** How long an entry stays restorable. */
export const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
/** How many entries are kept, newest first: the oldest goes when a new one would exceed this. */
export const MAX_ENTRIES = 50;

/** What was deleted. `character` removes a whole saved character; the rest are parts of one. */
export type DeletedKind =
	'character' | 'items' | 'category' | 'move' | 'outfit' | 'shop-draft' | 'shop-folder';

/** Exactly what was removed inside the character record. */
export interface DeletedScope {
	itemIds?: string[];
	slot?: string;
	moveId?: string;
	presetId?: string;
	shopBatchId?: string;
	shopBatchIds?: string[];
	shopCandidateIds?: string[];
	shopArt?: string | string[];
	shopLooks?: Record<string, DeletedLooks>;
}

interface DeletedLooks {
	ids: string[];
	art: string[];
}

/** One removed draft entry, with the shared list it came from. */
export interface DeletedDraft {
	list: 'gens' | 'drafts';
	entry: unknown;
}

export interface RecentlyDeleted {
	id: string;
	version: 1;
	kind: DeletedKind;
	/** The projects key it was removed from. */
	projectId: string;
	/** The character's lineage, kept when a restore has to use a new key: child entries follow it. */
	lineageId: string;
	/** The deleted thing's own name. */
	name: string;
	/** The character it belonged to, for the list ("from Knight"). Empty for a character. */
	context: string;
	deletedAt: string;
	scope: DeletedScope;
	/** The saved character record as it was just before the delete, trimmed to the scope of this entry. */
	before: StoredProject;
	/** A character's unkept item drafts, which its delete removed with it. */
	drafts?: DeletedDraft[];
	/** The original already returned through sync. Restore this snapshot as a separate copy. */
	retainedAfterRevival?: true;
}

const KIND_NAMES: readonly DeletedKind[] = [
	'character',
	'items',
	'category',
	'move',
	'outfit',
	'shop-draft',
	'shop-folder'
];
export const isShopKind = (kind: DeletedKind | undefined): kind is 'shop-draft' | 'shop-folder' =>
	kind === 'shop-draft' || kind === 'shop-folder';

/** A character's lineage: the original it was restored from, or itself. */
export const lineageOf = (record: StoredProject) => record.restoredFrom?.id ?? record.id;

export const entryKey = () => `${RECENTLY_DELETED_PREFIX}${crypto.randomUUID()}`;

/** The ledger record ids a deleted character entry's drafts still need, so pruning never sweeps the paid results they
 *  resolve to while the entry can still bring the drafts back. */
export function draftCallIds(entry: RecentlyDeleted): string[] {
	const out = new Set<string>();
	const walk = (value: unknown, seen = new Set<object>()): void => {
		if (!value || typeof value !== 'object' || seen.has(value)) return;
		seen.add(value);
		if (Array.isArray(value)) {
			for (const item of value) walk(item, seen);
			return;
		}
		for (const [key, child] of Object.entries(value)) {
			if (key === 'recId' && typeof child === 'string') out.add(child);
			else if (key === 'old' && Array.isArray(child)) {
				for (const id of child) if (typeof id === 'string') out.add(id);
			} else walk(child, seen);
		}
	};
	for (const draft of entry.drafts ?? []) walk(draft.entry);
	return [...out];
}

export const shopBatchIds = (scope: DeletedScope) =>
	scope.shopLooks
		? Object.keys(scope.shopLooks)
		: (scope.shopBatchIds ?? (scope.shopBatchId ? [scope.shopBatchId] : []));
export const shopArtHashes = (scope: DeletedScope) =>
	typeof scope.shopArt === 'string' ? [scope.shopArt] : (scope.shopArt ?? []);

/** Build the entry for a deletion. `record` is the character exactly as it was before the delete. */
export function deletedEntry(o: {
	kind: DeletedKind;
	record: StoredProject;
	name: string;
	context: string;
	scope: DeletedScope;
	drafts?: DeletedDraft[];
}): RecentlyDeleted {
	const entry: RecentlyDeleted = {
		id: entryKey(),
		version: 1,
		kind: o.kind,
		projectId: o.record.id,
		lineageId: lineageOf(o.record),
		name: o.name,
		context: o.context,
		deletedAt: new Date().toISOString(),
		scope: o.scope,
		before:
			o.kind === 'character' ? structuredClone(o.record) : trimBefore(o.record, o.kind, o.scope),
		...(o.drafts?.length ? { drafts: structuredClone(o.drafts) } : {})
	};
	if ((isShopKind(entry.kind) || entry.scope.shopLooks) && !readShopBatches(entry))
		throw shopConflict();
	return entry;
}

function snapshotShopBatches(record: StoredProject, kind: DeletedKind, scope: DeletedScope) {
	const itemVariations: StoredProject['itemVariations'] = {};
	for (const id of shopBatchIds(scope)) {
		const batch = record.itemVariations?.[id];
		if (!batch) continue;
		const snapshot = structuredClone(batch);
		snapshot.trashedBody = {
			...shopDirectionSource(record),
			character: structuredClone(record.character)
		};
		if (kind !== 'shop-folder') {
			const ids = new Set(scope.shopLooks?.[id]?.ids ?? scope.shopCandidateIds);
			snapshot.finishes = Object.fromEntries(
				Object.entries(snapshot.finishes).filter(([id]) => ids.has(id))
			);
		}
		itemVariations[batch.id] = snapshot;
	}
	return itemVariations;
}

/** Keep only what this kind's inverse reads, so an entry does not pin the frame history of everything else on the
 *  character (which Adjust frame and Fix frames replace, doubling storage for no restore value). */
function trimBefore(record: StoredProject, kind: DeletedKind, scope: DeletedScope): StoredProject {
	if (isShopKind(kind)) {
		const { id, savedAt, origin, restoredFrom, manifest } = record;
		const { format, name, app, rig } = manifest;

		return {
			id,
			savedAt,
			origin,
			restoredFrom,
			itemVariations: snapshotShopBatches(record, kind, scope),
			manifest: {
				format,
				name,
				app,
				items: [],
				slots: [],
				materials: [],
				presets: [],
				rig: {
					cell: rig.cell,
					pivot: rig.pivot,
					directions: [],
					animations: [],
					baseItem: rig.baseItem,
					baseHash: rig.baseHash
				}
			}
		};
	}
	const trimmed = structuredClone(record),
		m = trimmed.manifest,
		ids = new Set(scope.itemIds ?? []);
	if (scope.shopLooks) trimmed.itemVariations = snapshotShopBatches(record, kind, scope);
	else delete trimmed.itemVariations;
	delete trimmed.shopTrashFolders;
	if (kind === 'outfit') {
		m.presets = m.presets.filter((preset) => preset.id === scope.presetId);
		const worn = new Set(m.presets.flatMap((preset) => Object.values(preset.items)));
		m.items = m.items.filter((item) => outfitOnlyItem(item) && worn.has(item.id));
		const owners = new Set(m.items.map(({ id }) => id));
		const slots = new Set(m.items.map(({ slot }) => slot));
		m.materials = m.materials.filter(({ owner }) => owners.has(owner));
		m.slots = m.slots.filter(({ id }) => slots.has(id));
		m.rig = { ...m.rig, rest: undefined, animations: [] };
		delete trimmed.directionVersions;
		return trimmed;
	}
	if (kind === 'move') {
		m.items = m.items.map((item) => {
			const copy = structuredClone(item);
			for (const layer of itemArtLayers(copy))
				for (const key of ['cells', 'sheets', 'sourceSheets'] as const) {
					const only = layer[key]?.[scope.moveId!];
					const target = (layer[key] ??= {}) as Record<string, unknown>;
					for (const name of Object.keys(target)) delete target[name];
					if (only !== undefined) target[scope.moveId!] = only;
				}
			copy.baseCut = copy.baseCut?.[scope.moveId!]
				? { [scope.moveId!]: copy.baseCut[scope.moveId!] }
				: undefined;
			copy.coverage = copy.coverage?.filter((cell) => cell.split('/')[0] === scope.moveId);
			copy.pending = copy.pending?.filter((cell) => cell.split('/')[0] === scope.moveId);
			copy.refit = copy.refit?.filter((note) => note.anim === scope.moveId);
			if (copy.anchorCell && copy.anchorCell.split('/')[0] !== scope.moveId) delete copy.anchorCell;
			if (copy.standing !== scope.moveId) delete copy.standing;
			if (copy.qa) {
				copy.qa.clips = Object.fromEntries(
					Object.entries(copy.qa.clips).filter(([key]) => key.split('/')[0] === scope.moveId)
				);
				copy.qa.cells = Object.fromEntries(
					Object.entries(copy.qa.cells).filter(([key]) => key.split('/')[0] === scope.moveId)
				);
				if (copy.qa.inherited)
					copy.qa.inherited.clips = copy.qa.inherited.clips.filter(
						(key) => key.split('/')[0] === scope.moveId
					);
			}
			delete copy.frameEdits;
			delete copy.paletteRepairs;
			return copy;
		});
		for (const slot of m.slots)
			slot.zOverrides = slot.zOverrides?.filter(
				(entry) => !entry.anim || entry.anim === scope.moveId
			);
		m.rig.animations = m.rig.animations.filter((clip) => clip.id === scope.moveId);
		for (const track of Object.values(m.rig.anchors ?? {}))
			for (const key of Object.keys(track)) if (key !== scope.moveId) delete track[key];
		trimmed.skeletons = Object.fromEntries(
			Object.entries(trimmed.skeletons ?? {}).filter(([key]) => key.split('/')[0] === scope.moveId)
		);
		const qa = trimmed.rigQa as
			{ clips?: Record<string, unknown>; warnings?: string[] } | undefined;
		if (qa) {
			qa.clips = Object.fromEntries(
				Object.entries(qa.clips ?? {}).filter(([key]) => key.split('/')[0] === scope.moveId)
			);
			qa.warnings = (qa.warnings ?? []).filter(
				(warning) =>
					warning.startsWith(`${scope.moveId}/`) || warning.startsWith(`${scope.moveId} `)
			);
		}
	} else {
		// The scoped items whole, the others as identity only: their `hides` and `clips` edges name the restored category,
		// but their artwork is still live in the record and must not be pinned here.
		m.items = m.items.map((item) =>
			ids.has(item.id)
				? structuredClone(item)
				: {
						...structuredClone(item),
						layers: [],
						coverage: undefined,
						pending: undefined,
						frameEdits: undefined,
						paletteRepairs: undefined,
						baseCut: undefined,
						refit: undefined,
						qa: undefined
					}
		);
		// Materials stay whole: a surviving material may link into one of these, and restore puts that link back.
	}
	return trimmed;
}

/** An entry this version can restore, or undefined for anything else (an older or damaged record is still listed for
 *  Delete forever, but is never opened). */
export function readEntry(value: unknown): RecentlyDeleted | undefined {
	if (!value || typeof value !== 'object') return undefined;
	const e = value as Partial<RecentlyDeleted>;
	if (
		e.version !== 1 ||
		typeof e.id !== 'string' ||
		!e.id.startsWith(RECENTLY_DELETED_PREFIX) ||
		typeof e.kind !== 'string' ||
		!KIND_NAMES.includes(e.kind as DeletedKind) ||
		typeof e.projectId !== 'string' ||
		!e.projectId.startsWith('rig-') ||
		typeof e.lineageId !== 'string' ||
		typeof e.name !== 'string' ||
		typeof e.context !== 'string' ||
		typeof e.deletedAt !== 'string' ||
		!Number.isFinite(Date.parse(e.deletedAt)) ||
		!e.scope ||
		typeof e.scope !== 'object' ||
		!e.before ||
		typeof e.before !== 'object' ||
		e.before.id !== e.projectId ||
		!supportedFormat(e.before.manifest?.format) ||
		!Array.isArray(e.before.manifest?.items) ||
		!Array.isArray(e.before.manifest?.slots) ||
		(e.drafts !== undefined &&
			(!Array.isArray(e.drafts) ||
				e.drafts.some(
					(d) => !d || typeof d !== 'object' || !['gens', 'drafts'].includes(d.list as string)
				)))
	)
		return undefined;
	const entry = e as RecentlyDeleted;
	return (!isShopKind(entry.kind) && entry.scope.shopLooks === undefined) || readShopBatches(entry)
		? entry
		: undefined;
}

export function readShopBatches(entry: RecentlyDeleted): ShopBatch[] | undefined {
	const ids = shopBatchIds(entry.scope);
	const batches = entry.before.itemVariations;
	if (
		!stringList(ids) ||
		!ids.length ||
		new Set(ids).size !== ids.length ||
		!batches ||
		Object.keys(batches).length !== ids.length
	)
		return;
	const snapshots = [];
	for (const id of ids) {
		const batch = batches[id];
		if (!validShopBatch(batch, id, entry.projectId)) return;
		snapshots.push(batch);
	}
	if (entry.kind === 'shop-folder') return snapshots;
	if (entry.scope.shopLooks !== undefined) {
		if (entry.kind !== 'items' || !entry.scope.shopLooks || Array.isArray(entry.scope.shopLooks))
			return;
		return snapshots.every((batch) => {
			const group = entry.scope.shopLooks?.[batch.id];
			return group && validDeletedLooks(batch, group.ids, group.art);
		})
			? snapshots
			: undefined;
	}
	const [batch] = snapshots;
	if (
		ids.length === 1 &&
		validDeletedLooks(batch, entry.scope.shopCandidateIds, shopArtHashes(entry.scope))
	)
		return snapshots;
}

function validDeletedLooks(batch: ShopBatch, candidates: unknown, art: unknown) {
	return (
		stringList(candidates) &&
		candidates.length > 0 &&
		new Set(candidates).size === candidates.length &&
		stringList(art) &&
		art.length > 0 &&
		candidates.every(
			(candidate) =>
				shopCandidateIndex(batch, candidate) >= 0 &&
				!batch.accepted.includes(candidate) &&
				!batch.discarded?.includes(candidate)
		) &&
		Object.keys(batch.finishes).every((candidate) => candidates.includes(candidate))
	);
}

export const expired = (e: RecentlyDeleted, now = Date.now()) =>
	Date.parse(e.deletedAt) + KEEP_MS <= now;

/** The entries to show, newest first, with anything this version cannot read left out of restores by readEntry. */
export function listEntries(values: readonly unknown[], now = Date.now()): RecentlyDeleted[] {
	return readable(values)
		.filter((e) => !expired(e, now))
		.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

export const hasTrashRoom = (values: readonly unknown[], now = Date.now()) =>
	listEntries(values, now).length < MAX_ENTRIES;

const readable = (values: readonly unknown[]) =>
	values.map(readEntry).filter((e): e is RecentlyDeleted => !!e);

/** The key an entry claims, even when the rest of it is unreadable: a record this version cannot open must still expire,
 *  or a format change would pin a whole library's artwork forever. */
export const claimedId = (value: unknown) => {
	const id = (value as { id?: unknown })?.id;
	return typeof id === 'string' && id.startsWith(RECENTLY_DELETED_PREFIX) ? id : undefined;
};
const claimedAt = (value: unknown) => {
	const at = Date.parse((value as { deletedAt?: unknown })?.deletedAt as string);
	return Number.isFinite(at) ? at : undefined;
};

function expiredTrashKeys(values: readonly unknown[], now: number): string[] {
	return values.flatMap((value) => {
		const id = claimedId(value);
		const at = claimedAt(value);
		return id && at !== undefined && at + KEEP_MS <= now ? [id] : [];
	});
}

/** Expire old entries and apply the cap and character cascades against the current transaction's records. */
export function pruneKeys(values: readonly unknown[], now = Date.now()): string[] {
	const all = readable(values).sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
	const kept = all.filter((e) => !expired(e, now)).slice(0, MAX_ENTRIES);
	const keep = new Set(kept.map((e) => e.id));
	const doomed = all.filter((e) => !keep.has(e.id));
	const removedCharacters = doomed.filter((e) => e.kind === 'character' && !e.retainedAfterRevival);
	const gone = new Set([...doomed.map((e) => e.id), ...expiredTrashKeys(values, now)]);
	// A child entry is useless without the character it came from, so it leaves with it rather than lingering as an error.
	// Only entries of the same saved character: a copy restored under a new key keeps its own children.
	for (const e of all) {
		if (e.kind === 'character') continue;
		if (isShopKind(e.kind)) {
			const hasCharacter = values.some((value) => {
				const project = value as StoredProject | undefined;
				return (
					project?.id === e.projectId && !!project.manifest && lineageOf(project) === e.lineageId
				);
			});
			const recoverableCharacter = kept.some(
				(parent) =>
					parent.kind === 'character' &&
					!parent.retainedAfterRevival &&
					parent.projectId === e.projectId &&
					parent.lineageId === e.lineageId
			);
			if (!hasCharacter && !recoverableCharacter) gone.add(e.id);
			continue;
		}
		if (removedCharacters.some((d) => d.projectId === e.projectId && d.lineageId === e.lineageId))
			gone.add(e.id);
	}
	for (const value of values) {
		const child = value as { kind?: unknown; projectId?: unknown };
		if (child?.kind === 'character' || typeof child?.projectId !== 'string') continue;
		const id = claimedId(value);
		if (!id || keep.has(id)) continue;
		if (removedCharacters.some((d) => d.projectId === child.projectId)) gone.add(id);
	}
	return [...gone];
}

export async function readDeleted(): Promise<RecentlyDeleted[]> {
	return listEntries(await db.all<unknown>('projects'));
}

export const shopConflict = () =>
	new LocalizedError(
		'This draft or folder conflicts with saved Shop drafts or Wardrobe items.',
		'itemDrafts.restoreConflict'
	);

export const quotaError = () =>
	new LocalizedError(
		'Your browser is out of space, so nothing was deleted. Restore or permanently delete something in Recently deleted, then try again.',
		'recentlyDeleted.errors.full'
	);

type SavedDraft = {
	id?: string;
	rigId?: string;
	spec?: { id?: string };
	draft?: { rigId?: string; spec?: { id?: string } };
};
const draftId = (d: SavedDraft) => d?.draft?.spec?.id ?? d?.spec?.id ?? d?.id;

/** Reattach a deleted character's local drafts inside the same transaction that brings back the character. */
export function restoreDeletedDrafts(
	projects: { put(value: unknown, key: string): void },
	records: readonly { id?: string }[],
	drafts: readonly DeletedDraft[],
	items: readonly Item[],
	copyId?: string
): number {
	let count = 0;
	const itemIds = new Set(items.flatMap((item) => [item.id, itemExportId(item)]));
	for (const list of ['gens', 'drafts'] as const) {
		const key = list === 'gens' ? 'studio-drafts' : 'm3-drafts';
		const saved = records.find((r) => r?.id === key) as
			({ id: string } & Partial<Record<typeof list, SavedDraft[]>>) | undefined;
		const existing = saved?.[list] ?? [];
		const known = new Set(existing.map(draftId));
		const seen = new Set(existing.map(stableStringify));
		const add: unknown[] = [];
		for (const draft of drafts) {
			if (draft.list !== list) continue;
			let entry = draft.entry as SavedDraft;
			if (copyId && entry && typeof entry === 'object') {
				if (entry.draft) entry = { ...entry, draft: { ...entry.draft, rigId: copyId } };
				else if ('rigId' in entry) entry = { ...entry, rigId: copyId };
			}
			const fingerprint = stableStringify(entry);
			if (seen.has(fingerprint)) continue;
			seen.add(fingerprint);
			// A draft name can be reused while it is in Trash. Give the recovered draft a free item
			// id without changing its paid call IDs or request metadata.
			let id = draftId(entry);
			if (id) {
				while (known.has(id) || itemIds.has(id)) id += '_2';
				known.add(id);
				if (id !== draftId(entry)) {
					if (entry.draft?.spec)
						entry = { ...entry, draft: { ...entry.draft, spec: { ...entry.draft.spec, id } } };
					else if (entry.spec) entry = { ...entry, spec: { ...entry.spec, id } };
					else entry = { ...entry, id };
				}
			}
			add.push(entry);
		}
		if (!add.length) continue;
		projects.put({ ...(saved ?? { id: key }), [list]: [...existing, ...add] }, key);
		count += add.length;
	}
	return count;
}
