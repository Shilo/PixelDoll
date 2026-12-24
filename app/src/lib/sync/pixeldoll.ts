import { validAnimationJointObservations } from '../store/animation-joint-archive.ts';
import { validateStandingRevisions } from '../store/standing-archive.ts';
// The only part of sync that knows PixelDoll's data: which records sync, which fields stay on this device, how a
// character's artwork is found and verified, and how a remote change is written (through the same idle-character write
// as local edits, refused while generation work holds the character).
import { hasCompleteCells } from '../dress/dress.ts';
import { stableStringify } from '../image/hash.ts';
import { LocalizedError } from '../message.ts';
import { decodePngBytes } from '../image/pngraw.ts';
import { carryTryOnLooks } from '../items/look-version.ts';
import { prepareRigSetupLooks } from '../items/variations.ts';
import { cellHash } from '../rig/rig.ts';
import * as db from '../store/db.ts';
import {
	CHARACTER_DELETION_PREFIX,
	characterDeletion,
	characterDeletionKey,
	deletionToken
} from '../store/character-deletion.ts';
import { addedCharacterExportId } from '../store/identity.ts';
import { blobReferences } from '../store/incompatible.ts';
import { manifestShape } from '../store/import.ts';
import { CURRENT_FORMAT, supportedFormat } from '../store/manifest.ts';
import { DEFAULT_LIVE_LAYERING } from '../store/playChoices.ts';
import type { DressedRecord, StoredProject } from '../store/project.ts';
import { retainShopDirectionSource, shopDirectionSource } from '../store/shop-batches.ts';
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
	fittingValid,
	DEVICE_LOCAL_CHARACTER_FIELDS,
	studioCharacter
} from '../store/workspace.ts';
import { RecoveryOccupiedError, type Library } from './core/engine.ts';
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

const PLAY_DEFAULTS: Record<string, Record<string, unknown> | undefined> = {
	'manifest/play': {},
	'manifest/play/roles': {},
	'manifest/play/layering': { ...DEFAULT_LIVE_LAYERING }
};

const revivedCharacters = (records: readonly unknown[], id: string) =>
	listEntries(records).filter(
		(entry) => entry.kind === 'character' && entry.projectId === id && !entry.retainedAfterRevival
	);

function setupRegistrations(record: StoredProject) {
	const base = record.manifest.items.find(({ id }) => id === record.manifest.rig.baseItem);
	if (!Array.isArray(base?.provenance)) return [];
	// Setup registers existing views and appends the call; linking an existing registration adds no call.
	return base.provenance.flatMap((call) =>
		call?.endpoint === '/create-character-v3' &&
		call.params?.template_id === 'mannequin' &&
		call.params?.direction_images &&
		typeof call.requestHash === 'string'
			? [call.requestHash]
			: []
	);
}

async function readSetupSource(id: string, reviving: boolean) {
	if (!reviving) return db.get<StoredProject>('projects', id);
	const { projects } = await db.readWorkspaceSnapshot(
		(key, value) =>
			key.startsWith(RECENTLY_DELETED_PREFIX) &&
			(value as Partial<RecentlyDeleted> | null)?.projectId === id,
		() => new Map()
	);
	return revivedCharacters([...projects.values()], id)[0]?.before;
}

const directionsChanged = (before: StoredProject, after: StoredProject) =>
	stableStringify(before.manifest.rig.directions) !==
	stableStringify(after.manifest.rig.directions);

async function preparePulledSetup(id: string, expected: unknown, pulled: StoredProject) {
	const registration = pulled.character?.id;
	if (
		!registration ||
		(expected as StoredProject | undefined)?.character?.id === registration ||
		(pulled.manifest.rig.template !== 'mannequin' &&
			!(pulled.manifest.rig.template === undefined && pulled.character?.verifyStanding)) ||
		pulled.manifest.rig.artOffset
	)
		return;
	const registrations = setupRegistrations(pulled);
	if (!registrations.length) return;

	// Web Crypto must finish before opening the write transaction.
	const before = await readSetupSource(id, expected === undefined);
	const oldRegistrations = new Set(before && setupRegistrations(before));
	const updateLooks =
		before &&
		before.character?.id !== registration &&
		registrations.some((hash) => !oldRegistrations.has(hash))
			? await prepareRigSetupLooks(
					before,
					// A direction edit pins the old pose for review. Only the registration changes in that view.
					directionsChanged(before, pulled) ? { ...pulled, ...shopDirectionSource(before) } : pulled
				)
			: undefined;
	const snapshot =
		before && stableStringify({ body: syncedBody(before), looks: before.itemVariations });
	return (local: StoredProject | undefined) => {
		// Paid data can change without invalidating the engine's shared-body comparison.
		if (
			(local && stableStringify({ body: syncedBody(local), looks: local.itemVariations })) !==
			snapshot
		)
			throw new Refused();
		return updateLooks;
	};
}

function hasUnloadSnapshot(id: string): boolean {
	try {
		return localStorage.getItem(unsavedDressKey(id)) !== null;
	} catch {
		return false; // storage is unavailable, so the tab could not keep an unload snapshot
	}
}

/** The pieces of a move that share one coordinate system and one set of body frames. */
function moveArt(record: StoredProject) {
	const { rig, items } = record.manifest;
	const base = items.find(({ id }) => id === rig.baseItem);
	const skeletons = new Map<string, Record<string, unknown>>();
	for (const [key, pose] of Object.entries(record.skeletons ?? {})) {
		const move = key.split('/', 1)[0];
		const poses = skeletons.get(move) ?? {};
		poses[key] = pose;
		skeletons.set(move, poses);
	}
	return new Map(
		rig.animations.map((clip) => [
			clip.id,
			stableStringify([
				clip.cells,
				clip.source,
				clip.sources,
				clip.jointObservations,
				base?.layers.map((layer) => [layer.id, layer.cells?.[clip.id]]),
				Object.fromEntries(
					Object.entries(rig.anchors ?? {}).map(([name, track]) => [name, track?.[clip.id]])
				),
				skeletons.get(clip.id)
			])
		])
	);
}

// Cross-slot moves and outfit edits can both be valid in isolation but incompatible together.
function checkOutfitSlots(body: unknown) {
	const { manifest, dress } = body as DressedRecord;
	const slots = new Map(manifest.items.map(({ id, slot }) => [id, slot]));
	return [...manifest.presets, dress?.current].every((outfit) =>
		Object.entries(outfit?.items ?? {}).every(([slot, id]) => !id || slots.get(id) === slot)
	);
}

export const pixeldollLibrary: Library = {
	async read() {
		const { projects } = await db.readWorkspaceSnapshot(
			(key, value) => studioCharacter(key, value) || key.startsWith(CHARACTER_DELETION_PREFIX),
			() => new Map()
		);
		const bodies = new Map<string, unknown>(),
			deleted = new Map<string, string>();
		for (const [key, value] of projects) {
			if (key.startsWith(CHARACTER_DELETION_PREFIX)) {
				const token = deletionToken(value, key);
				if (token) deleted.set(key.slice(CHARACTER_DELETION_PREFIX.length), token);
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
	async apply(id, expected, next, art, options) {
		if (!studioHooks.mayWrite(id)) {
			if (options?.recovery)
				throw new LocalizedError(
					'Finish saving this character before recovery.',
					'cloudRecovery.finishSaving'
				);
			return false;
		}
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
		const pulled = next as StoredProject | undefined;
		const write = (checkSetupSource?: Awaited<ReturnType<typeof preparePulledSetup>>) =>
			db.editIdleCharacter(
				id,
				'restore',
				(projects, records) => {
					const current = records.find((r) => r?.id === id) as StoredProject | undefined;
					// Recovery must never take over an ID occupied by a record outside Cloud Sync.
					const now = current && studioCharacter(id, current) ? syncedBody(current) : undefined;
					if (
						options?.recovery &&
						current &&
						expected === undefined &&
						(!now || !supportedFormat(current.manifest?.format))
					)
						throw new RecoveryOccupiedError();
					if (stableStringify(now) !== stableStringify(expected)) throw new Refused();
					const deletionKey = characterDeletionKey(id);
					if (
						options?.expectedDeletion !== undefined &&
						(deletionToken(
							records.find((r) => r?.id === deletionKey),
							deletionKey
						) ?? null) !== options.expectedDeletion
					)
						throw new Refused();
					if (!pulled) {
						// Remote deletes get the same local recovery snapshot as a deliberate delete.
						if (current) {
							if (options?.localDelete) {
								const deletion = characterDeletion(id);
								projects.put(deletion, deletion.id);
							}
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
					const revived = current ? [] : revivedCharacters(records, id);
					const local = current ?? revived[0]?.before;
					// The local link action also waits for pending reviews before changing ownership.
					if (
						local &&
						Object.keys(local.moveReviews ?? {}).length &&
						local.character?.id !== pulled.character?.id
					)
						throw new Refused();
					const updateLooks = checkSetupSource?.(local);
					const kept: Record<string, unknown> = {};
					for (const field of LOCAL_FIELDS)
						if (local?.[field] !== undefined) kept[field] = local[field];
					const updated = {
						...syncedBody(pulled),
						...kept,
						id,
						savedAt: new Date().toISOString()
					} as StoredProject;
					if (local && directionsChanged(local, pulled))
						retainShopDirectionSource(updated.itemVariations, local);
					if (options?.recovery === 'copy')
						updated.manifest.exportId = addedCharacterExportId(
							id,
							updated.manifest.name,
							updated.manifest.exportId,
							db.libraryCharacterExportIds(records)
						);
					updateLooks?.(updated);
					if (local) carryTryOnLooks(local, updated);
					if (revived.length) {
						restoreDeletedDrafts(
							projects,
							records,
							revived.flatMap((entry) => entry.drafts ?? []),
							pulled.manifest.items
						);
						const version = stableStringify(syncedBody(pulled));
						// A cloud revival can predate an edit made on this device before deletion.
						// Keep that Trash snapshot available as a copy after the shared character returns.
						for (const entry of revived) {
							if (stableStringify(syncedBody(entry.before)) === version) projects.delete(entry.id);
							else {
								// Its drafts are back on the live character and must not be restored a second time.
								const { drafts: _drafts, ...snapshot } = entry;
								projects.put({ ...snapshot, retainedAfterRevival: true }, entry.id);
							}
						}
					}
					projects.put(updated, id);
					projects.delete(deletionKey);
				},
				blobs
			);
		try {
			if (pulled) await write(await preparePulledSetup(id, expected, pulled));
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
			if (error instanceof Refused || (error instanceof LocalizedError && !options?.recovery))
				return false;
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
			if (
				manifest.rig.directions.some((direction) => typeof direction?.id !== 'string') ||
				manifest.rig.animations.some((clip) => typeof clip.id !== 'string')
			)
				return 'invalid';
			const validStandingHeads = (
				heads: StoredProject['standingRevisions'],
				rig: StoredProject['manifest']['rig']
			) => heads === undefined || !!validateStandingRevisions(heads, rig, record.id);
			if (
				!validStandingHeads(record.standingRevisions, manifest.rig) ||
				!validAnimationJointObservations(manifest, record.bodyFitting)
			)
				return 'invalid';
			if (record.directionVersions !== undefined) {
				if (!Array.isArray(record.directionVersions)) return 'invalid';
				for (const version of record.directionVersions) {
					if (typeof version?.savedAt !== 'string' || !Number.isFinite(Date.parse(version.savedAt)))
						return 'invalid';
					manifestShape(version.manifest);
					if (
						!validStandingHeads(version.standingRevisions, version.manifest.rig) ||
						!validAnimationJointObservations(version.manifest, undefined)
					)
						return 'invalid';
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
	independentContent(body) {
		const { restoredFrom: _provenance, ...content } = body as StoredProject;
		return content;
	},
	checkMerge(body, a, b) {
		if (body === a || body === b) return true;
		const record = body as DressedRecord;
		const { manifest: merged } = record;
		const parents = [a as StoredProject | undefined, b as StoredProject | undefined];
		const previousArt = parents.map((parent) => parent && moveArt(parent));
		for (const [clip, art] of moveArt(record))
			if (!previousArt.some((source) => source?.get(clip) === art)) return false;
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
		return checkOutfitSlots(record);
	},
	checkOutfitSlots,
	async checkMergeArtwork(body, load) {
		const record = body as StoredProject;
		if (record.bodyFitting === undefined) return true;
		const art = await load();
		return fittingValid(record, (hash) => art.get(hash));
	},
	policy: {
		// Keep independent outfit changes. Prefer an edit over an absent dress snapshot,
		// and resolve competing transient selections deterministically. A Play choice is one tap to change again.
		quiet: (path: Path) =>
			(path[0] === 'dress' && (path.length === 1 || path[1] === 'current')) ||
			(path[0] === 'manifest' && path[1] === 'play'),
		// Choices at their defaults are not stored: one device clearing the last of them keeps the other's new ones.
		absent: (path: Path) => PLAY_DEFAULTS[path.join('/')]
	}
};
