// The only part of sync that knows PixelDoll's data: which records sync, which fields stay on this device, how a
// character's artwork is found and verified, and how a remote change is written (through the same idle-character write
// as local edits, refused while generation work holds the character).
import { hasCompleteCells } from '../dress/dress.ts';
import { stableStringify } from '../image/hash.ts';
import { LocalizedError } from '../message.ts';
import { decodePngBytes } from '../image/pngraw.ts';
import { cellHash } from '../rig/rig.ts';
import * as db from '../store/db.ts';
import { blobReferences } from '../store/incompatible.ts';
import { manifestShape } from '../store/import.ts';
import { CURRENT_FORMAT, supportedFormat } from '../store/manifest.ts';
import type { StoredProject } from '../store/project.ts';
import { retainShopDirectionSource } from '../store/shop-batches.ts';
import {
	deletedEntry,
	listEntries,
	pruneKeys,
	restoreDeletedDrafts,
	RECENTLY_DELETED_PREFIX,
	type RecentlyDeleted
} from '../store/recently-deleted.ts';
import {
	characterArtworkRefs,
	DEVICE_LOCAL_CHARACTER_FIELDS,
	studioCharacter
} from '../store/workspace.ts';
import type { Library } from './core/engine.ts';
import type { Path } from './core/merge.ts';
import { studioHooks } from './connection.ts';
import { characterViewLock, unsavedDressKey } from './character-view.ts';

/** Manual backups can sanitize completed Shop looks with the local job ledger. Sync keeps those batches here. */
const LOCAL_FIELDS = [...DEVICE_LOCAL_CHARACTER_FIELDS, 'itemVariations', 'savedAt'] as const;

export function syncedBody(record: StoredProject): Record<string, unknown> {
	const body: Record<string, unknown> = { ...record };
	for (const field of LOCAL_FIELDS) delete body[field];
	return body;
}

const formatNumber = (format: unknown) =>
	typeof format === 'string' ? Number(/^pixeldoll\/(\d+)$/.exec(format)?.[1] ?? NaN) : NaN;

class Refused extends Error {}

function hasUnloadSnapshot(id: string): boolean {
	try {
		return localStorage.getItem(unsavedDressKey(id)) !== null;
	} catch {
		return false; // storage is unavailable, so the tab could not keep an unload snapshot
	}
}

export const pixeldollLibrary: Library = {
	async read() {
		const { projects } = await db.readWorkspaceSnapshot(
			(key, value) => studioCharacter(key, value) || key.startsWith(RECENTLY_DELETED_PREFIX),
			() => new Map()
		);
		const bodies = new Map<string, unknown>(),
			deleted = new Set<string>();
		for (const [key, value] of projects) {
			if (key.startsWith(RECENTLY_DELETED_PREFIX)) {
				const entry = value as Partial<RecentlyDeleted>;
				if (entry.kind === 'character' && typeof entry.projectId === 'string')
					deleted.add(entry.projectId);
			} else if (supportedFormat((value as StoredProject).manifest?.format))
				bodies.set(key, syncedBody(value as StoredProject));
		}
		return { bodies, deleted };
	},
	// The artwork a character shows, the same set a backup carries: other hashes in a record (baseHash, provenance) name
	// no stored image.
	refs(body) {
		const out = new Set<string>();
		const record = body as StoredProject | null;
		// Conflict values (an item, a whole other version) are only uploaded: every hash in them that has a stored image.
		if (!record?.manifest) return [...blobReferences([body])];
		for (const [hash] of characterArtworkRefs(record)) {
			const hex = typeof hash === 'string' && /^(?:sha256:)?([a-f0-9]{64})$/.exec(hash)?.[1];
			if (hex) out.add(hex);
		}
		return [...out];
	},
	async blob(hash) {
		const blob = await db.getBlob(hash);
		return blob ? new Uint8Array(await blob.arrayBuffer()) : undefined;
	},
	async verify(hash, bytes) {
		try {
			return (await cellHash(await decodePngBytes(bytes))) === `sha256:${hash}`;
		} catch {
			return false; // not a readable PNG: never stored
		}
	},
	async apply(id, expected, next, art) {
		if (!studioHooks.mayWrite(id)) return false;
		if (
			next !== undefined &&
			((next as Partial<StoredProject> | null)?.id !== id || pixeldollLibrary.check(next) !== 'ok')
		)
			return false;
		const blobs = new Map(
			[...art].map(([hash, bytes]) => [
				hash,
				new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' })
			])
		);
		const write = () =>
			db.editIdleCharacter(
				id,
				'restore',
				(projects, records) => {
					const current = records.find((r) => r?.id === id) as StoredProject | undefined;
					const now = current && studioCharacter(id, current) ? syncedBody(current) : undefined;
					if (stableStringify(now) !== stableStringify(expected)) throw new Refused();
					if (next === undefined) {
						// Deleted on another device: keep it in Recently deleted here too, as a delete on this device would. The
						// entry also makes the delete stick (read() reports it), so the cloud copy does not come back.
						if (current) {
							const entry = deletedEntry({
								kind: 'character',
								record: current,
								name: current.manifest.name,
								context: '',
								scope: {},
								drafts: records.flatMap((record) => db.takenDrafts(record, id))
							});
							for (const gone of pruneKeys(records)) projects.delete(gone);
							projects.put(entry, entry.id);
						}
						projects.delete(id);
						for (const record of records) {
							const change = db.withoutCharacters(record, new Set([id]));
							if (change) projects.put(change, record.id);
						}
						return;
					}
					// When a pull revives a character, carry its local recovery data forward in the same
					// transaction. Its shared data comes from the winning revision.
					const revived = current
						? []
						: listEntries(records).filter(
								(entry) => entry.kind === 'character' && entry.projectId === id
							);
					const local = current ?? revived[0]?.before;
					const pulled = next as StoredProject;
					if (local) {
						// The local link action also waits for pending reviews before changing ownership.
						if (
							Object.keys(local.moveReviews ?? {}).length &&
							local.character?.id !== pulled.character?.id
						)
							throw new Refused();
						if (
							stableStringify(local.manifest.rig.directions) !==
							stableStringify(pulled.manifest.rig.directions)
						)
							retainShopDirectionSource(local.itemVariations, local);
					}
					const kept: Record<string, unknown> = {};
					for (const field of LOCAL_FIELDS)
						if (local?.[field] !== undefined) kept[field] = local[field];
					if (revived.length) {
						restoreDeletedDrafts(
							projects,
							records,
							revived.flatMap((entry) => entry.drafts ?? []),
							pulled.manifest.items
						);
						for (const entry of revived) projects.delete(entry.id);
					}
					projects.put({ ...syncedBody(pulled), ...kept, savedAt: new Date().toISOString() }, id);
				},
				blobs
			);
		try {
			if (next !== undefined) await write();
			else {
				// Keep remote deletes deferred on browsers without cross-tab locks, and while any view is open,
				// even hidden. An unload may have left a snapshot after the browser released the view's lock.
				if (!navigator.locks) return false;
				return await navigator.locks.request(
					characterViewLock(id),
					{ ifAvailable: true },
					async (lock) => {
						if (!lock || hasUnloadSnapshot(id)) return false;
						await write();
						return true;
					}
				);
			}
		} catch (error) {
			// Busy (generation work holds it) or changed since the sync read it: the next sync tries again.
			if (error instanceof Refused || error instanceof LocalizedError) return false;
			throw error;
		}
		return true;
	},
	check(body) {
		const record = body as Partial<StoredProject> | null;
		const manifest = record?.manifest;
		if (!supportedFormat(manifest?.format))
			return formatNumber(manifest?.format) > formatNumber(CURRENT_FORMAT) ? 'newer' : 'invalid';
		if (typeof record?.id !== 'string' || !studioCharacter(record.id, record)) return 'invalid';
		try {
			manifestShape(manifest);
			if (record.directionVersions !== undefined) {
				if (!Array.isArray(record.directionVersions)) return 'invalid';
				for (const version of record.directionVersions) {
					if (typeof version?.savedAt !== 'string' || !Number.isFinite(Date.parse(version.savedAt)))
						return 'invalid';
					manifestShape(version.manifest);
				}
			}
			for (const [hash] of characterArtworkRefs(record as StoredProject))
				if (hash != null && (typeof hash !== 'string' || !/^(?:sha256:)?[a-f0-9]{64}$/.test(hash)))
					return 'invalid';
			const items = new Set(manifest.items.map((item) => item.id));
			for (const preset of manifest.presets ?? [])
				for (const id of Object.values(preset.items ?? {}))
					if (id && !items.has(id)) return 'invalid';
			return 'ok';
		} catch {
			return 'invalid';
		}
	},
	policy: {
		// What a character wears right now: the latest pick wins, it is never worth a question.
		quiet: (path: Path) => path.length === 1 && path[0] === 'dress'
	}
};
	checkMerge(body, a, b) {
		const { manifest: merged, dress } = body as StoredProject;
		const parents = [a as StoredProject | undefined, b as StoredProject | undefined];
		const base = merged.items.find(({ id }) => id === merged.rig.baseItem);
		for (const clip of merged.rig.animations) {
			for (const { id: direction } of merged.rig.directions) {
				if (base && hasCompleteCells(merged, base, clip.id, direction)) continue;
				if (
					parents.some((parent) => {
						const manifest = parent?.manifest;
						const source = manifest?.items.find(({ id }) => id === manifest.rig.baseItem);
						const sourceClip = manifest?.rig.animations.find(({ id }) => id === clip.id);
						return (
							manifest &&
							source &&
							sourceClip?.cells === clip.cells &&
							hasCompleteCells(manifest, source, clip.id, direction)
						);
					})
				)
					return false;
			}
		}
		// Deleting the last saved outfit can prune shared gear that another device has just equipped.
		return Object.values(dress?.current?.items ?? {}).every(
			(id) =>
				!id ||
				merged.items.some((item) => item.id === id) ||
				!parents.some((parent) => parent?.manifest.items.some((item) => item.id === id))
		);
	},
