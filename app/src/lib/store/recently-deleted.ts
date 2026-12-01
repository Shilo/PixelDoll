// Recently deleted: one durable entry per deletion, written in the same transaction as the delete. It holds the saved
// record exactly as it was (JSON and artwork hashes only, never pixel copies), so a restore can put back what was removed
// after a reload, a later delete or an accidental tap. The entry is a projects-store record, and blobs are kept alive by
// reference (gcBlobs scans every record), so the artwork a restore needs cannot be swept while the entry lives.
import * as db from './db.ts';
import { LocalizedError } from '../message.ts';
import type { StoredProject } from './project.ts';
import { restoreRemoved, type DressedRecord } from './project.ts';
import { supportedFormat } from './manifest.ts';
import { artworkRefs, pruneHistory } from './workspace.ts';
import { restoreMove } from '../rig/moves.ts';
import { stableStringify } from '../image/hash.ts';
import { reconcileItemSlots } from '../dress/project.ts';
import { itemExportIdTaken } from './identity.ts';
import type { Preset } from './manifest.ts';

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
	shopCandidateIds?: string[];
	shopArt?: string;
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
const isShopKind = (kind: DeletedKind | undefined): kind is 'shop-draft' | 'shop-folder' =>
	kind === 'shop-draft' || kind === 'shop-folder';
type ShopBatch = NonNullable<StoredProject['itemVariations']>[string];

/** A character's lineage: the original it was restored from, or itself. */
export const lineageOf = (record: StoredProject) => record.restoredFrom?.id ?? record.id;

export const entryKey = () => `${RECENTLY_DELETED_PREFIX}${crypto.randomUUID()}`;

export const shopCandidateKey = (batchId: string, index: number) =>
	`draft_${batchId.replaceAll('-', '')}_${index}`;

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
	if (isShopKind(entry.kind) && !readShopBatch(entry)) throw shopConflict();
	return entry;
}

/** Keep only what this kind's inverse reads, so an entry does not pin the frame history of everything else on the
 *  character (which Adjust frame and Fix frames replace, doubling storage for no restore value). */
function trimBefore(record: StoredProject, kind: DeletedKind, scope: DeletedScope): StoredProject {
	if (isShopKind(kind)) {
		const { id, savedAt, origin, restoredFrom, manifest } = record;
		const { format, name, app, rig } = manifest;
		const batch = scope.shopBatchId && record.itemVariations?.[scope.shopBatchId];
		const itemVariations: StoredProject['itemVariations'] = {};
		if (batch) {
			const snapshot = structuredClone(batch);
			if (kind === 'shop-draft') {
				const ids = new Set(scope.shopCandidateIds);
				snapshot.finishes = Object.fromEntries(
					Object.entries(snapshot.finishes).filter(([id]) => ids.has(id))
				);
			}
			itemVariations[batch.id] = snapshot;
		}
		return {
			id,
			savedAt,
			origin,
			restoredFrom,
			itemVariations,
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
	delete trimmed.itemVariations;
	delete trimmed.shopTrashFolders;
	if (kind === 'outfit') {
		// An outfit is only its saved choices: its items and their artwork stay live on the character.
		m.items = [];
		m.presets = m.presets.filter((preset) => preset.id === scope.presetId);
		return trimmed;
	}
	if (kind === 'move') {
		m.items = m.items.map((item) => {
			const copy = structuredClone(item);
			for (const layer of copy.layers)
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
	return !isShopKind(entry.kind) || readShopBatch(entry) ? entry : undefined;
}

const stringList = (value: unknown): value is string[] =>
	Array.isArray(value) && value.every((entry) => typeof entry === 'string');

function shopCandidateIndex(batch: ShopBatch, id: string): number {
	const index = Number(id.split('_').at(-1));
	return Number.isInteger(index) &&
		index >= 0 &&
		index < batch.plan.count &&
		shopCandidateKey(batch.id, index) === id
		? index
		: -1;
}

function validShopBatch(
	batch: ShopBatch | undefined,
	id: string,
	projectId: string
): batch is ShopBatch {
	if (
		!batch ||
		batch.id !== id ||
		!batch.receiptId ||
		typeof batch.receiptId !== 'string' ||
		batch.plan?.rigId !== projectId ||
		!Number.isSafeInteger(batch.plan.count) ||
		batch.plan.count < 1 ||
		!batch.plan.spec ||
		typeof batch.plan.spec.slot !== 'string' ||
		batch.input?.slot !== batch.plan.spec.slot ||
		batch.input.count !== batch.plan.count ||
		!stringList(batch.accepted) ||
		(batch.discarded !== undefined && !stringList(batch.discarded)) ||
		(batch.acceptedArt !== undefined && !stringList(batch.acceptedArt)) ||
		(batch.discardedArt !== undefined && !stringList(batch.discardedArt)) ||
		!batch.finishes ||
		typeof batch.finishes !== 'object' ||
		Array.isArray(batch.finishes)
	)
		return false;
	const removed = [...batch.accepted, ...(batch.discarded ?? [])];
	return (
		removed.length === new Set(removed).size &&
		removed.every((candidate) => shopCandidateIndex(batch, candidate) >= 0) &&
		Object.entries(batch.finishes).every(([candidate, finish]) => {
			const index = shopCandidateIndex(batch, candidate);
			const draft = finish?.draft;
			return (
				index >= 0 &&
				!removed.includes(candidate) &&
				draft?.spec?.id === candidate &&
				draft.rigId === projectId &&
				draft.variation?.index === index &&
				draft.variation.plan?.rigId === projectId &&
				Array.isArray(draft.calls) &&
				draft.calls[0]?.recId === batch.receiptId &&
				draft.calls.every(
					(call) =>
						call &&
						(call.recId === undefined || typeof call.recId === 'string') &&
						stringList(call.old)
				)
			);
		})
	);
}

function readShopBatch(entry: RecentlyDeleted): ShopBatch | undefined {
	const { shopBatchId: id, shopCandidateIds: candidates, shopArt: art } = entry.scope;
	if (typeof id !== 'string' || !id) return;
	const batches = entry.before.itemVariations;
	if (!batches || Object.keys(batches).length !== 1) return;
	const batch = batches[id];
	if (!validShopBatch(batch, id, entry.projectId)) return;
	if (entry.kind === 'shop-folder') return batch;
	if (
		stringList(candidates) &&
		candidates.length > 0 &&
		new Set(candidates).size === candidates.length &&
		typeof art === 'string' &&
		art.length > 0 &&
		candidates.every(
			(candidate) =>
				shopCandidateIndex(batch, candidate) >= 0 &&
				!batch.accepted.includes(candidate) &&
				!batch.discarded?.includes(candidate)
		) &&
		Object.keys(batch.finishes).every((candidate) => candidates.includes(candidate))
	)
		return batch;
}

export const expired = (e: RecentlyDeleted, now = Date.now()) =>
	Date.parse(e.deletedAt) + KEEP_MS <= now;

/** The entries to show, newest first, with anything this version cannot read left out of restores by readEntry. */
export function listEntries(values: readonly unknown[], now = Date.now()): RecentlyDeleted[] {
	return readable(values)
		.filter((e) => !expired(e, now))
		.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

const readable = (values: readonly unknown[]) =>
	values.map(readEntry).filter((e): e is RecentlyDeleted => !!e);

/** The key an entry claims, even when the rest of it is unreadable: a record this version cannot open must still expire,
 *  or a format change would pin a whole library's artwork forever. */
const claimedId = (value: unknown) => {
	const id = (value as { id?: unknown })?.id;
	return typeof id === 'string' && id.startsWith(RECENTLY_DELETED_PREFIX) ? id : undefined;
};
const claimedAt = (value: unknown) => {
	const at = Date.parse((value as { deletedAt?: unknown })?.deletedAt as string);
	return Number.isFinite(at) ? at : undefined;
};

/** Keys to remove before writing one more entry: expired ones (readable or not), the oldest while at the cap, and the
 *  child entries of a character entry that goes, which could never be restored once their character is gone. */
export function pruneKeys(values: readonly unknown[], now = Date.now(), room = 1): string[] {
	const all = readable(values).sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
	const kept = all.filter((e) => !expired(e, now)).slice(0, Math.max(0, MAX_ENTRIES - room));
	const keep = new Set(kept.map((e) => e.id));
	const doomed = all.filter((e) => !keep.has(e.id));
	const gone = new Set(doomed.map((e) => e.id));
	for (const value of values) {
		const id = claimedId(value);
		if (!id || keep.has(id)) continue;
		const at = claimedAt(value);
		if (at !== undefined && at + KEEP_MS <= now) gone.add(id);
	}
	// A child entry is useless without the character it came from, so it leaves with it rather than lingering as an error.
	// Only entries of the same saved character: a copy restored under a new key keeps its own children.
	for (const e of all) {
		if (e.kind === 'character') continue;
		if (isShopKind(e.kind)) {
			// Cap eviction during an archive uses a preflight snapshot. Only the atomic sweep can check
			// whether the parent was restored in the meantime.
			if (room > 0) continue;
			const hasCharacter = values.some((value) => {
				const project = value as StoredProject | undefined;
				return (
					project?.id === e.projectId && !!project.manifest && lineageOf(project) === e.lineageId
				);
			});
			const recoverableCharacter = kept.some(
				(parent) =>
					parent.kind === 'character' &&
					parent.projectId === e.projectId &&
					parent.lineageId === e.lineageId
			);
			if (!hasCharacter && !recoverableCharacter) gone.add(e.id);
			continue;
		}
		if (
			doomed.some(
				(d) => d.kind === 'character' && d.projectId === e.projectId && d.lineageId === e.lineageId
			)
		)
			gone.add(e.id);
	}
	for (const value of values) {
		const child = value as { kind?: unknown; projectId?: unknown };
		if (child?.kind === 'character' || typeof child?.projectId !== 'string') continue;
		const id = claimedId(value);
		if (!id || keep.has(id)) continue;
		if (doomed.some((d) => d.kind === 'character' && d.projectId === child.projectId)) gone.add(id);
	}
	return [...gone];
}

export async function readDeleted(): Promise<RecentlyDeleted[]> {
	return listEntries(await db.all<unknown>('projects'));
}

/** Entries a new one would push out, so a delete can remove them in its own transaction. */
export async function keysToPrune(): Promise<string[]> {
	return pruneKeys(await db.all<unknown>('projects'));
}

/** Permanently delete one entry, with the child entries of a character (they could never be restored without it). Its
 *  artwork is released by the next idle sweep, which is where every delete leaves it. */
export async function deleteForever(id: string): Promise<void> {
	if (!id.startsWith(RECENTLY_DELETED_PREFIX)) throw new Error('Not a recently deleted entry.');
	await db.deleteProjectRecords((values) => {
		const entry = readEntry(values.find((value) => claimedId(value) === id));
		const doomed = new Set([id]);
		if (entry?.kind === 'character')
			for (const value of values) {
				const child = readEntry(value);
				const loose = value as { kind?: unknown; projectId?: unknown };
				const projectId = child?.projectId ?? loose?.projectId;
				const kind = child?.kind ?? loose?.kind;
				if (kind === 'character' || projectId !== entry.projectId) continue;
				if (child && child.lineageId !== entry.lineageId) continue;
				const childId = child?.id ?? claimedId(value);
				if (childId && childId !== entry.id) doomed.add(childId);
			}
		return doomed;
	});
}

const artworkHexes = (e: RecentlyDeleted) => {
	const hexes = new Set<string>();
	for (const [hash] of artworkRefs(e.before.manifest)) {
		const hex =
			typeof hash === 'string' ? /^(?:sha256:)?([0-9a-f]{64})$/.exec(hash)?.[1] : undefined;
		if (hex) hexes.add(hex);
	}
	return hexes;
};

/** Drop the entry's Undo history whose artwork is no longer on this device, then refuse it when artwork it shows is gone too.
 *  History is never drawn or exported, while a reference to absent artwork would break Undo and Adjust frame on the restored
 *  character. Returns what is stored, so the restore can drop the same history from the entry its transaction reads. */
async function availableArtwork(e: RecentlyDeleted): Promise<(hex: string) => boolean> {
	const hexes = artworkHexes(e);
	const { stored } = hexes.size ? await db.readCharacters([...hexes]) : { stored: new Set() };
	const has = (hex: string) => stored.has(hex);
	pruneHistory(e.before.manifest, has);
	const away = [...artworkHexes(e)].filter((hex) => !has(hex)).length;
	if (away) throw missingArtworkError(e.name, away);
	return has;
}

export const gone = (key: string) =>
	new LocalizedError('This is no longer in Trash.', 'recentlyDeleted.errors.gone', {
		key
	}) as LocalizedError & { key: string };

export const expiredError = () =>
	new LocalizedError(
		'Deleted items are kept for 30 days. This one has expired.',
		'recentlyDeleted.errors.expired'
	);

export const missingArtworkError = (name: string, count: number) =>
	new LocalizedError(
		'Some saved artwork for this is no longer on this device, so it cannot be restored.',
		'recentlyDeleted.errors.missingArtwork',
		{ name, count }
	);

export const quotaError = () =>
	new LocalizedError(
		'Your browser is out of space, so nothing was deleted. Restore or permanently delete something in Recently deleted, then try again.',
		'recentlyDeleted.errors.full'
	);

export const wrongKind = () =>
	new LocalizedError(
		'That deleted item belongs to a character. Restore the character first.',
		'recentlyDeleted.errors.wrongKind'
	);

const shopConflict = () =>
	new LocalizedError(
		'This draft or folder conflicts with saved Shop drafts or Wardrobe items.',
		'itemDrafts.restoreConflict'
	);

export async function restoreParts(id: string): Promise<{
	items: number;
	outfits: number;
	skipped: number;
	worn: { slot: string; item: string }[];
	name: string;
	projectId: string;
}> {
	const entry = readEntry(await db.get<unknown>('projects', id));
	if (!entry) throw gone(id);
	if (entry.kind === 'character' || isShopKind(entry.kind)) throw wrongKind();
	if (expired(entry)) throw expiredError();
	const has = await availableArtwork(entry);
	let out:
		| {
				items: number;
				outfits: number;
				skipped: number;
				worn: { slot: string; item: string }[];
				name: string;
				projectId: string;
		  }
		| undefined;
	await db.update<DressedRecord>(
		'projects',
		entry.projectId,
		(rec, related) => {
			const e = readEntry(related(id));
			if (!e) throw gone(id);
			if (e.kind === 'character' || isShopKind(e.kind)) throw wrongKind();
			pruneHistory(e.before.manifest, has);
			if (!rec?.manifest)
				throw new LocalizedError('This character is no longer saved.', 'detailsSheet.notSaved');
			const restored = restoreRemoved(rec, e.before as DressedRecord, {
				itemIds: e.scope.itemIds ?? [],
				slot: e.scope.slot
			});
			out = { ...restored, name: e.name, projectId: e.projectId };
			if (restored.refused === 'geometry')
				throw new LocalizedError(
					"This character's frame size or directions changed after this went to the Trash, so it can no longer line up.",
					'recentlyDeleted.errors.partsGeometry'
				);
			return rec;
		},
		[id],
		undefined,
		[id]
	);
	if (!out) throw gone(id);
	return out;
}

/** Restore a deleted move or state: its clip and every row scoped to it, if the character still fits it. */
export async function restoreMoveEntry(id: string): Promise<{ name: string; projectId: string }> {
	const entry = readEntry(await db.get<unknown>('projects', id));
	if (!entry) throw gone(id);
	if (expired(entry)) throw expiredError();
	if (!entry.scope.moveId) throw gone(id);
	await availableArtwork(entry);
	const live = await db.get<StoredProject>('projects', entry.projectId);
	if (!live?.manifest)
		throw new LocalizedError('This character is no longer saved.', 'detailsSheet.notSaved');
	// The frame hash is work done outside the transaction; the write below refuses if the character changed meanwhile.
	const version = stableStringify([live.manifest, live.skeletons ?? null, live.rigQa ?? null]);
	const next = structuredClone(live);
	const result = await restoreMove(next, entry.before, entry.scope.moveId);
	if (result === 'exists')
		throw new LocalizedError(
			'This move is already on the character.',
			'recentlyDeleted.errors.movePresent'
		);
	if (result === 'missing') throw gone(id);
	if (result === 'itemsMissing')
		throw new LocalizedError(
			'One of this move’s items is deleted. Restore that item first, then this move.',
			'recentlyDeleted.errors.moveItemsMissing'
		);
	if (result === 'geometry')
		throw new LocalizedError(
			"This character's frame size or directions changed after this move went to the Trash, so it can no longer line up.",
			'recentlyDeleted.errors.moveGeometry'
		);
	await db.update<StoredProject>(
		'projects',
		entry.projectId,
		(rec, related) => {
			if (!rec?.manifest)
				throw new LocalizedError('This character is no longer saved.', 'detailsSheet.notSaved');
			if (stableStringify([rec.manifest, rec.skeletons ?? null, rec.rigQa ?? null]) !== version)
				throw new LocalizedError(
					'This character changed before the move could be restored. Try again.',
					'moveRemoval.concurrentEdit'
				);
			if (!readEntry(related(id))) throw gone(id);
			rec.manifest = next.manifest;
			rec.skeletons = next.skeletons;
			rec.rigQa = next.rigQa;
			rec.savedAt = new Date().toISOString();
			return rec;
		},
		[id],
		undefined,
		[id]
	);
	return { name: entry.name, projectId: entry.projectId };
}

/** Put a deleted outfit back on its character as it is now: an item deleted since is left out, one moved to another
 *  category is worn there, and colors of palettes gone since are dropped. */
export async function restoreOutfitEntry(
	id: string
): Promise<{ name: string; projectId: string; preset: Preset }> {
	const entry = readEntry(await db.get<unknown>('projects', id));
	if (!entry) throw gone(id);
	if (expired(entry)) throw expiredError();
	const preset = entry.before.manifest.presets.find((p) => p.id === entry.scope.presetId);
	if (!preset) throw gone(id);
	let restored: Preset | undefined;
	await db.update<StoredProject>(
		'projects',
		entry.projectId,
		(rec, related) => {
			const fresh = readEntry(related(id));
			if (!fresh) throw gone(id);
			// The key may now hold another character (this one restored as a copy elsewhere): only its own lineage takes it.
			if (!rec?.manifest || fresh.projectId !== rec.id || fresh.lineageId !== lineageOf(rec))
				throw new LocalizedError('This character is no longer saved.', 'detailsSheet.notSaved');
			if (rec.manifest.presets.some((p) => p.id === preset.id))
				throw new LocalizedError(
					'This outfit is already on the character.',
					'recentlyDeleted.errors.outfitPresent'
				);
			const back = structuredClone(preset);
			reconcileItemSlots(
				back.items,
				new Map(rec.manifest.items.map((item) => [item.id, item.slot]))
			);
			const materials = new Set(rec.manifest.materials.map((material) => material.id));
			for (const material of Object.keys(back.variants))
				if (!materials.has(material)) delete back.variants[material];
			rec.manifest.presets = [...rec.manifest.presets, back];
			rec.savedAt = new Date().toISOString();
			restored = back;
			return rec;
		},
		[id],
		undefined,
		[id]
	);
	return { name: entry.name, projectId: entry.projectId, preset: restored! };
}

/** Restore just what's in the entry. The shared paid preview keeps its original indices. */
export async function restoreShopEntry(id: string): Promise<{ name: string; projectId: string }> {
	const entry = readEntry(await db.get<unknown>('projects', id));
	if (!entry || !isShopKind(entry.kind)) throw gone(id);
	if (expired(entry)) throw expiredError();
	const batchId = entry.scope.shopBatchId!;
	const project = await db.get<StoredProject>('projects', entry.projectId);
	const folderId = project?.shopTrashFolders?.[batchId];
	let name = entry.name;
	await db.update<StoredProject>(
		'projects',
		entry.projectId,
		(rec, related) => {
			const fresh = readEntry(related(id));
			if (!fresh || fresh.kind !== entry.kind || fresh.scope.shopBatchId !== batchId)
				throw gone(id);
			if (expired(fresh)) throw expiredError();
			if (!rec?.manifest || fresh.projectId !== rec.id || fresh.lineageId !== lineageOf(rec))
				throw new LocalizedError('This character is no longer saved.', 'detailsSheet.notSaved');
			if (rec.shopTrashFolders?.[batchId] !== folderId) throw shopConflict();
			if (fresh.kind === 'shop-draft') {
				const folder = folderId ? readEntry(related(folderId)) : undefined;
				if (
					folder?.kind === 'shop-folder' &&
					folder.scope.shopBatchId === batchId &&
					folder.projectId === fresh.projectId &&
					folder.lineageId === fresh.lineageId &&
					!expired(folder)
				)
					throw new LocalizedError(
						'Restore the folder first, then restore this draft.',
						'itemDrafts.restoreFolderFirst'
					);
			}
			const snapshot = readShopBatch(fresh)!;
			const current = rec.itemVariations?.[batchId];
			const keys = Array.from({ length: snapshot.plan.count }, (_, i) =>
				shopCandidateKey(batchId, i)
			);
			const selected =
				fresh.kind === 'shop-draft'
					? fresh.scope.shopCandidateIds!
					: keys.filter(
							(key) => !snapshot.accepted.includes(key) && !snapshot.discarded?.includes(key)
						);
			const wardrobe = rec.manifest.items;
			if (
				selected.some(
					(key) => wardrobe.some((item) => item.id === key) || itemExportIdTaken(wardrobe, key, key)
				)
			)
				throw shopConflict();
			if (fresh.kind === 'shop-folder') {
				if (current || folderId !== id) throw shopConflict();
			} else {
				const art = fresh.scope.shopArt!;
				if (current) {
					if (
						!validShopBatch(current, batchId, rec.id) ||
						current.receiptId !== snapshot.receiptId ||
						stableStringify([current.input, current.plan]) !==
							stableStringify([snapshot.input, snapshot.plan]) ||
						selected.some((key) => !current.discarded?.includes(key)) ||
						(current.acceptedArt?.includes(art) && !snapshot.acceptedArt?.includes(art))
					)
						throw shopConflict();
					current.discarded = current.discarded?.filter((key) => !selected.includes(key));
					current.discardedArt = current.discardedArt?.filter((hash) => hash !== art);
					Object.assign(current.finishes, snapshot.finishes);
				} else {
					// Missing siblings can be restored separately from their own entries. Accepted siblings stay accepted.
					snapshot.discarded = keys.filter(
						(key) => !selected.includes(key) && !snapshot.accepted.includes(key)
					);
					snapshot.discardedArt = snapshot.discardedArt?.filter((hash) => hash !== art);
				}
			}
			(rec.itemVariations ??= {})[batchId] = current ?? snapshot;
			if (rec.shopTrashFolders) delete rec.shopTrashFolders[batchId];
			rec.savedAt = new Date().toISOString();
			name = fresh.name;
			return rec;
		},
		entry.kind === 'shop-draft' && folderId ? [id, folderId] : [id],
		undefined,
		[id]
	);
	return { name, projectId: entry.projectId };
}

export interface RestoredCharacter {
	/** The key it is saved under now: its own, or a new one when that key was taken meanwhile. */
	id: string;
	name: string;
	copied: boolean;
	drafts: number;
}

const draftId = (d: any) =>
	d?.draft?.spec?.id ?? d?.id ?? (typeof d === 'object' && d ? JSON.stringify(d) : String(d));

function retargetShopBatches(record: StoredProject, rigId: string): void {
	for (const batch of Object.values(record.itemVariations ?? {})) {
		batch.plan.rigId = rigId;
		for (const { draft } of Object.values(batch.finishes)) {
			draft.rigId = rigId;
			if (draft.variation) draft.variation.plan.rigId = rigId;
		}
	}
}

/** Restore a deleted character: under its own key, or as a copy when that key is taken, together with the drafts its
 *  delete removed and the child entries that belong to it. One transaction: all of it comes back or none does. */
export async function restoreCharacter(
	id: string,
	options: { copyName: (name: string) => string }
): Promise<RestoredCharacter> {
	const entry = readEntry(await db.get<unknown>('projects', id));
	if (!entry) throw gone(id);
	if (entry.kind !== 'character') throw wrongKind();
	if (expired(entry)) throw expiredError();
	const has = await availableArtwork(entry);
	let out: RestoredCharacter | undefined;
	await db.editIdleCharacter(entry.projectId, 'restore', (projects, records) => {
		const e = readEntry(records.find((r) => r?.id === id));
		if (!e) throw gone(id);
		if (expired(e)) throw expiredError();
		const taken = records.some((r) => r?.id === e.projectId),
			next = taken ? `rig-${crypto.randomUUID()}` : e.projectId;
		const record = structuredClone(e.before);
		pruneHistory(record.manifest, has);
		record.id = next;
		// The key is a fresh one, so the character is a copy from here on: it says so, and its name says why.
		if (taken) {
			retargetShopBatches(record, next);
			record.manifest.name = options.copyName(record.manifest.name);
			record.restoredFrom = {
				id: e.lineageId,
				fingerprint: e.before.restoredFrom?.fingerprint ?? '',
				at: new Date().toISOString(),
				build: e.before.restoredFrom?.build ?? ''
			};
		}
		record.savedAt = new Date().toISOString();
		projects.put(record, next);
		projects.delete(id);
		// Child entries belong to the character's lineage: point them at where it lives now, before record included, or
		// readEntry would reject them against their new key and they would vanish from the list.
		for (const r of records) {
			const child = readEntry(r);
			if (
				!child ||
				child.kind === 'character' ||
				child.projectId !== e.projectId ||
				child.lineageId !== e.lineageId
			)
				continue;
			child.projectId = child.before.id = next;
			if (taken) retargetShopBatches(child.before, next);
			projects.put(child, child.id);
		}
		let drafts = 0;
		if (e.drafts?.length) {
			const remap = (d: any) => {
				if (!taken || !d || typeof d !== 'object') return d;
				if (d.draft) return { ...d, draft: { ...d.draft, rigId: next } };
				return 'rigId' in d ? { ...d, rigId: next } : d;
			};
			for (const list of ['gens', 'drafts'] as const) {
				const key = list === 'gens' ? 'studio-drafts' : 'm3-drafts';
				const fresh = e.drafts.filter((d) => d.list === list).map((d) => remap(d.entry));
				if (!fresh.length) continue;
				const saved = records.find((r) => r?.id === key) as any;
				const known = new Set((saved?.[list] ?? []).map(draftId));
				const add = fresh.filter((d) => !known.has(draftId(d)));
				if (!add.length) continue;
				projects.put(
					{ ...(saved ?? { id: key }), [list]: [...(saved?.[list] ?? []), ...add] },
					key
				);
				drafts += add.length;
			}
		}
		out = { id: next, name: record.manifest.name, copied: taken, drafts };
	});
	if (!out) throw gone(id);
	return out;
}
