import * as db from './db.ts';
import { characterDeletionKey } from './character-deletion.ts';
import { rebindCharacterStandingRevisions } from './standing-archive.ts';
import { outfitOnlyItem } from '../equipment/outfit-items.ts';
import { sameSlotDefinition } from '../equipment/compatibility.ts';
import { putItem } from '../items/items.ts';
import { carryTryOnLooks } from '../items/look-version.ts';
import { LocalizedError } from '../message.ts';
import { restoreRemoved, type DressedRecord, type StoredProject } from './project.ts';
import { artworkRefs, pruneHistory } from './workspace.ts';
import { restoreMove } from '../rig/moves.ts';
import { stableStringify } from '../image/hash.ts';
import { reconcileItemSlots } from '../dress/project.ts';
import { defaultCharacterExportId, restoredItemExportId } from './identity.ts';
import {
	retargetShopBatches,
	shopCandidateKey,
	validShopBatch,
	type ShopBatch
} from './shop-batches.ts';
import type { Preset } from './manifest.ts';
import {
	RECENTLY_DELETED_PREFIX,
	claimedId,
	expired,
	lineageOf,
	isShopKind,
	readShopBatches,
	shopBatchIds,
	shopArtHashes,
	shopConflict,
	readEntry,
	restoreDeletedDrafts,
	type RecentlyDeleted
} from './recently-deleted.ts';

/** Permanently delete one entry, with the child entries of a character (they could never be restored without it). Its
 *  artwork is released by the next idle sweep, which is where every delete leaves it. */
export async function deleteForever(id: string): Promise<RecentlyDeleted | undefined> {
	if (!id.startsWith(RECENTLY_DELETED_PREFIX)) throw new Error('Not a recently deleted entry.');
	let removed: RecentlyDeleted | undefined;
	await db.deleteProjectRecords((values) => {
		const entry = readEntry(values.find((value) => claimedId(value) === id));
		removed = entry;
		const doomed = new Set([id]);
		if (entry?.kind === 'character' && !entry.retainedAfterRevival)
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
	return removed;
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

export const wrongKind = () =>
	new LocalizedError(
		'That deleted item belongs to a character. Restore the character first.',
		'recentlyDeleted.errors.wrongKind'
	);

type AssetWriteGuard = (entry: RecentlyDeleted, current: StoredProject) => void;

function requireLineage(
	entry: RecentlyDeleted,
	record: StoredProject | undefined
): asserts record is StoredProject {
	if (!record?.manifest || entry.projectId !== record.id || entry.lineageId !== lineageOf(record))
		throw new LocalizedError('This character is no longer saved.', 'detailsSheet.notSaved');
}

export async function restoreParts(
	id: string,
	checkWrite?: AssetWriteGuard
): Promise<{
	items: number;
	outfits: number;
	skipped: number;
	worn: { slot: string; item: string }[];
	variants: Preset['variants'];
	name: string;
	projectId: string;
}> {
	const entry = readEntry(await db.get<unknown>('projects', id));
	if (!entry) throw gone(id);
	if (entry.kind === 'character' || isShopKind(entry.kind)) throw wrongKind();
	if (expired(entry)) throw expiredError();
	const batchIds = shopBatchIds(entry.scope);
	const project = batchIds.length
		? await db.get<StoredProject>('projects', entry.projectId)
		: undefined;
	const folderIds = batchIds.map((batchId) => project?.shopTrashFolders?.[batchId]);
	const lookOnly = !!entry.scope.shopLooks && !entry.scope.itemIds?.length;
	const has = lookOnly ? undefined : await availableArtwork(entry);
	let out:
		| {
				items: number;
				outfits: number;
				skipped: number;
				worn: { slot: string; item: string }[];
				variants: Preset['variants'];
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
			if (expired(e)) throw expiredError();
			if (e.kind === 'character' || isShopKind(e.kind)) throw wrongKind();
			requireLineage(e, rec);
			checkWrite?.(e, rec);
			if (e.scope.shopLooks) {
				if (stableStringify(shopBatchIds(e.scope)) !== stableStringify(batchIds))
					throw shopConflict();
				restoreShopBatches(rec, e, folderIds, related);
			}
			if (!has) {
				rec.savedAt = new Date().toISOString();
				out = {
					items: 0,
					outfits: 0,
					skipped: 0,
					worn: [],
					variants: {},
					name: e.name,
					projectId: e.projectId
				};
				return rec;
			}
			pruneHistory(e.before.manifest, has);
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
		[id, ...folderIds.filter((key): key is string => !!key)],
		undefined,
		[id]
	);
	if (!out) throw gone(id);
	return out;
}

/** Restore a deleted move or state: its clip and every row scoped to it, if the character still fits it. */
export async function restoreMoveEntry(id: string, checkWrite?: AssetWriteGuard) {
	const entry = readEntry(await db.get<unknown>('projects', id));
	if (!entry) throw gone(id);
	if (expired(entry)) throw expiredError();
	if (!entry.scope.moveId) throw gone(id);
	await availableArtwork(entry);
	const live = await db.get<StoredProject>('projects', entry.projectId);
	requireLineage(entry, live);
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
			const fresh = readEntry(related(id));
			if (!fresh) throw gone(id);
			if (expired(fresh)) throw expiredError();
			requireLineage(fresh, rec);
			checkWrite?.(fresh, rec);
			if (fresh.kind !== entry.kind || fresh.scope.moveId !== entry.scope.moveId) throw gone(id);
			if (stableStringify([rec.manifest, rec.skeletons ?? null, rec.rigQa ?? null]) !== version)
				throw new LocalizedError(
					'This character changed before the move could be restored. Try again.',
					'moveRemoval.concurrentEdit'
				);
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
	return { name: entry.name, projectId: entry.projectId, clipId: entry.scope.moveId };
}

/** Put a deleted outfit back on its character as it is now: an item deleted since is left out, one moved to another
 *  category is worn there, and colors of palettes gone since are dropped. */
export async function restoreOutfitEntry(
	id: string,
	checkWrite?: AssetWriteGuard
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
			if (expired(fresh)) throw expiredError();
			requireLineage(fresh, rec);
			checkWrite?.(fresh, rec);
			if (fresh.kind !== entry.kind || fresh.scope.presetId !== entry.scope.presetId)
				throw gone(id);
			if (rec.manifest.presets.some((p) => p.id === preset.id))
				throw new LocalizedError(
					'This outfit is already on the character.',
					'recentlyDeleted.errors.outfitPresent'
				);
			const back = structuredClone(preset);
			const archived = fresh.before.manifest;
			for (const item of archived.items) {
				if (!outfitOnlyItem(item) || rec.manifest.items.some(({ id }) => id === item.id)) continue;
				const slot = archived.slots.find(({ id }) => id === item.slot);
				const current = rec.manifest.slots.find(({ id }) => id === item.slot);
				if (
					!slot ||
					item.baseHash !== rec.manifest.rig.baseHash ||
					(current && !sameSlotDefinition(current, slot))
				)
					throw new LocalizedError(
						'This character changed after the outfit was removed.',
						'history.changed'
					);
				putItem(
					rec.manifest,
					{ ...item, exportId: restoredItemExportId(rec.manifest.items, item) },
					[slot]
				);
				rec.manifest.materials.push(...archived.materials.filter(({ owner }) => owner === item.id));
			}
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
	const batchIds = shopBatchIds(entry.scope);
	const project = await db.get<StoredProject>('projects', entry.projectId);
	const folderIds = batchIds.map((batchId) => project?.shopTrashFolders?.[batchId]);
	let name = entry.name;
	await db.update<StoredProject>(
		'projects',
		entry.projectId,
		(rec, related) => {
			const fresh = readEntry(related(id));
			if (
				!fresh ||
				fresh.kind !== entry.kind ||
				stableStringify(shopBatchIds(fresh.scope)) !== stableStringify(batchIds)
			)
				throw gone(id);
			if (expired(fresh)) throw expiredError();
			if (!rec?.manifest || fresh.projectId !== rec.id || fresh.lineageId !== lineageOf(rec))
				throw new LocalizedError('This character is no longer saved.', 'detailsSheet.notSaved');
			restoreShopBatches(rec, fresh, folderIds, related);
			rec.savedAt = new Date().toISOString();
			name = fresh.name;
			return rec;
		},
		entry.kind === 'shop-draft' ? [id, ...folderIds.filter((key): key is string => !!key)] : [id],
		undefined,
		[id]
	);
	return { name, projectId: entry.projectId };
}

/** A plan apart from its version, which follows every edit to the character. */
const paidPlan = ({ plan: { version: _version, ...plan } }: ShopBatch) => plan;

function restoreShopBatches(
	rec: StoredProject,
	fresh: RecentlyDeleted,
	folderIds: readonly (string | undefined)[],
	related: db.RelatedRecord
) {
	for (const [index, { trashedBody, ...snapshot }] of readShopBatches(fresh)!.entries()) {
		const batchId = snapshot.id;
		const folderId = folderIds[index];
		if (rec.shopTrashFolders?.[batchId] !== folderId) throw shopConflict();
		if (fresh.kind !== 'shop-folder') {
			const folder = folderId ? readEntry(related(folderId)) : undefined;
			if (
				folder?.kind === 'shop-folder' &&
				shopBatchIds(folder.scope).includes(batchId) &&
				folder.projectId === fresh.projectId &&
				folder.lineageId === fresh.lineageId &&
				!expired(folder)
			)
				throw new LocalizedError(
					'Restore the folder first, then restore this draft.',
					'itemDrafts.restoreFolderFirst'
				);
		}
		const current = rec.itemVariations?.[batchId];
		const keys = Array.from({ length: snapshot.plan.count }, (_, i) =>
			shopCandidateKey(batchId, i)
		);
		const selected =
			fresh.kind !== 'shop-folder'
				? (fresh.scope.shopLooks?.[batchId]?.ids ?? fresh.scope.shopCandidateIds!)
				: keys.filter(
						(key) => !snapshot.accepted.includes(key) && !snapshot.discarded?.includes(key)
					);
		const wardrobe = rec.manifest.items;
		if (selected.some((key) => wardrobe.some((item) => item.id === key))) throw shopConflict();
		if (fresh.kind === 'shop-folder') {
			if (current || folderId !== fresh.id) throw shopConflict();
		} else {
			const art = fresh.scope.shopLooks?.[batchId]?.art ?? shopArtHashes(fresh.scope);
			if (current) {
				if (
					!validShopBatch(current, batchId, rec.id) ||
					current.receiptId !== snapshot.receiptId ||
					stableStringify([current.input, paidPlan(current)]) !==
						stableStringify([snapshot.input, paidPlan(snapshot)]) ||
					selected.some((key) => !current.discarded?.includes(key)) ||
					art.some(
						(hash) => current.acceptedArt?.includes(hash) && !snapshot.acceptedArt?.includes(hash)
					)
				)
					throw shopConflict();
				current.discarded = current.discarded?.filter((key) => !selected.includes(key));
				current.discardedArt = current.discardedArt?.filter((hash) => !art.includes(hash));
				for (const { draft } of Object.values(snapshot.finishes))
					if (draft.variation?.plan.version === snapshot.plan.version)
						draft.variation.plan.version = current.plan.version;
				Object.assign(current.finishes, snapshot.finishes);
			} else {
				// Missing siblings can be restored separately from their own entries. Accepted siblings stay accepted.
				snapshot.discarded = keys.filter(
					(key) => !selected.includes(key) && !snapshot.accepted.includes(key)
				);
				snapshot.discardedArt = snapshot.discardedArt?.filter((hash) => !art.includes(hash));
			}
		}
		(rec.itemVariations ??= {})[batchId] = current ?? snapshot;
		// The character may have changed while these looks were in Trash.
		if (!current && trashedBody) {
			const looks = { [batchId]: snapshot };
			carryTryOnLooks(
				{ ...rec, ...trashedBody, itemVariations: looks },
				{ ...rec, itemVariations: looks }
			);
		}
		if (rec.shopTrashFolders) delete rec.shopTrashFolders[batchId];
	}
}

export interface RestoredCharacter {
	/** The key it is saved under now: its own, or a new one when that key was taken meanwhile. */
	id: string;
	name: string;
	copied: boolean;
	drafts: number;
}

/** Restore a deleted character: under its own key, or as a copy when that key is taken, together with the drafts its
 *  delete removed and the child entries that belong to it. One transaction: all of it comes back or none does. */
export async function restoreCharacter(
	id: string,
	options: { copyName: (name: string) => string; checkWrite?: () => void }
): Promise<RestoredCharacter> {
	const entry = readEntry(await db.get<unknown>('projects', id));
	if (!entry) throw gone(id);
	if (entry.kind !== 'character') throw wrongKind();
	if (expired(entry)) throw expiredError();
	const has = await availableArtwork(entry);
	let out: RestoredCharacter | undefined;
	await db.editIdleCharacter(entry.projectId, 'restore', (projects, records) => {
		options.checkWrite?.();
		const e = readEntry(records.find((r) => r?.id === id));
		if (!e) throw gone(id);
		if (e.kind !== 'character') throw wrongKind();
		if (expired(e)) throw expiredError();
		const taken = e.retainedAfterRevival || records.some((r) => r?.id === e.projectId),
			next = taken ? `rig-${crypto.randomUUID()}` : e.projectId;
		const record = structuredClone(e.before);
		pruneHistory(record.manifest, has);
		record.id = next;
		// The key is a fresh one, so the character is a copy from here on: it says so, and its name says why.
		if (taken) {
			retargetShopBatches(record, next);
			rebindCharacterStandingRevisions(record, next);
			record.manifest.name = options.copyName(record.manifest.name);
			record.manifest.exportId = defaultCharacterExportId(
				record.manifest.name,
				db.libraryCharacterExportIds(records)
			);
			record.restoredFrom = {
				id: e.lineageId,
				fingerprint: e.before.restoredFrom?.fingerprint ?? '',
				at: new Date().toISOString(),
				build: e.before.restoredFrom?.build ?? ''
			};
		}
		record.savedAt = new Date().toISOString();
		projects.put(record, next);
		projects.delete(characterDeletionKey(next));
		projects.delete(id);
		// Child entries belong to the character's lineage: point them at where it lives now, before record included, or
		// readEntry would reject them against their new key and they would vanish from the list.
		for (const r of records) {
			const child = readEntry(r);
			if (
				e.retainedAfterRevival ||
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
		const drafts = restoreDeletedDrafts(
			projects,
			records,
			e.drafts ?? [],
			record.manifest.items,
			taken ? next : undefined
		);
		out = { id: next, name: record.manifest.name, copied: taken, drafts };
	});
	if (!out) throw gone(id);
	return out;
}
