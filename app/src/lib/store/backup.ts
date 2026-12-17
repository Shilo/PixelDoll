// Character backups: a private ZIP of saved Studio characters and their artwork, and a restore that adds them back without
// overwriting anything.
import { sha256, stableStringify } from '../image/hash.ts';
import { LocalizedError } from '../message.ts';
import * as db from './db.ts';
import { defaultCharacterExportId, savedCharacterExportId } from './identity.ts';
import { incompatibleKind, RETAINED_ARCHIVE_PREFIX as retainedPrefix } from './incompatible.ts';
import {
	incompatibleIndexPath,
	inspectIncompatible,
	inspectIncompatibleFiles,
	packIncompatible
} from './incompatible-archive.ts';
import { supportedFormat } from './manifest.ts';
import { itemsWithValidMirrorOwnership } from './import.ts';
import type { RestoredFrom, StoredProject } from './project.ts';
import {
	rebindCopiedCharacter,
	rebindStandingRevisions,
	validateStandingRevisions
} from './standing-archive.ts';
import {
	archiveBuild,
	characterArtworkRefs,
	DEVICE_LOCAL_CHARACTER_FIELDS,
	packArchive,
	parseIndex,
	readArchiveFiles,
	studioCharacter,
	type ArchiveErrors,
	type CopyArchive
} from './workspace.ts';
import { MAX_ZIP_BYTES, unzip } from './zip.ts';
import { DEBUG_FOLDER } from '../debug/flags.ts';
import type { JobRec } from '../pixellab/queue.ts';
import { backupLooks, lookArtworkRefs } from './backup-looks.ts';
import { retargetShopBatches } from './shop-batches.ts';

export const BACKUP_FORMAT = 'pixeldoll-backup/1';
const indexPath = 'backup.json';
const maxRecords = 500;
const archivePath = /^archives\/([a-f0-9]{64})\.zip$/;

interface ArchivePack {
	id: string;
	data: Uint8Array;
	count: number;
}

export async function listArchiveDownloads() {
	let localCount = 0;
	const { retainedIds } = await db.readWorkspaceSnapshot(
		(_key, value) => {
			if (incompatibleKind(value)) localCount++;
			return false;
		},
		() => new Map()
	);
	return { localCount, retainedIds };
}

const invalidArchive = () =>
	new LocalizedError(
		'The archived data could not be preserved safely.',
		'incompatible.error.invalid'
	);

async function retainedArchive(id: string, keys: readonly string[]) {
	const digest = id.slice(retainedPrefix.length);
	if (!id.startsWith(retainedPrefix) || !/^[a-f0-9]{64}$/.test(digest)) throw invalidArchive();
	const pack = await db.get<Partial<ArchivePack>>('projects', id);
	if (
		!pack ||
		pack.id !== id ||
		!(pack.data instanceof Uint8Array) ||
		pack.data.length > MAX_ZIP_BYTES ||
		(await sha256(pack.data)) !== digest
	)
		throw invalidArchive();
	const { missing } = await inspectIncompatible(pack.data, keys);
	return { digest, data: pack.data, missing: missing.length };
}

async function archiveEntries(keys: readonly string[]) {
	const { retainedIds } = await listArchiveDownloads();
	const local = await packIncompatible(keys);
	const entries = new Map<string, Uint8Array>();
	let size = 0;
	let hasOmissions = Boolean(local?.missing);
	function include(digest: string, data: Uint8Array) {
		if (entries.has(digest)) return;
		size += data.length;
		if (size > MAX_ZIP_BYTES) throw backupErrors.tooLarge();
		entries.set(digest, data);
	}
	if (local) include(await sha256(local.bytes), local.bytes);
	for (const id of retainedIds) {
		const { digest, data, missing } = await retainedArchive(id, keys);
		include(digest, data);
		hasOmissions ||= missing > 0;
	}
	return {
		files: [...entries].map(([digest, data]) => ({ name: `archives/${digest}.zip`, data })),
		hasOmissions
	};
}

export async function downloadArchivedBackup(keys: readonly string[], id?: string) {
	return id === undefined
		? (await packIncompatible(keys))?.bytes
		: (await retainedArchive(id, keys)).data;
}

interface BackupIndex {
	format: typeof BACKUP_FORMAT;
	build: string;
	characters: [string, unknown][];
	/** Artwork hashes (hex) the characters reference that could not be included. */
	missing: string[];
	/** Characters left out because they failed validation. */
	omitted?: number;
}

const invalid = () =>
	new LocalizedError('This backup is damaged or invalid.', 'backup.error.invalid');
const backupErrors: ArchiveErrors = {
	invalidIndex: invalid,
	duplicateRecord: invalid,
	missingFiles: invalid,
	unexpectedFile: invalid,
	tooLarge: () =>
		new LocalizedError(
			'This backup exceeds the ZIP size or artwork limit. Use individual character ZIPs instead.',
			'backup.error.tooLarge'
		),
	containsKey: () =>
		new LocalizedError(
			'A saved character contains the connected or remembered PixelLab key. Remove it before backing up.',
			'backup.error.containsKey'
		)
};

/** Saved Studio characters and completed Try on looks with their artwork, read in one snapshot. Preferences, the demo
 *  outfit, export settings, unfinished drafts, the job ledger and credentials stay out. `keys`: the connected and
 *  remembered PixelLab keys, refused if any saved field holds one. hasOmissions: some saved data failed verification. */
export async function exportBackup(
	keys: readonly string[],
	debug: readonly { name: string; data: Uint8Array }[] = []
) {
	const archives = await archiveEntries(keys);
	const { bytes, hasOmissions, records } = await packArchive(
		studioCharacter,
		keys,
		backupErrors,
		({ projects, missing, omitted }) => [
			indexPath,
			{
				format: BACKUP_FORMAT,
				build: archiveBuild(),
				characters: [...projects],
				missing,
				...(omitted && { omitted: omitted.characters })
			} satisfies BackupIndex
		],
		[...archives.files, ...debug]
	);
	return { bytes, hasOmissions: hasOmissions || archives.hasOmissions, characters: records };
}

export interface RestoreSource {
	/** The build that made the file. */
	build: string;
	/** Validated saved Studio characters, in file order. */
	characters: Map<string, StoredProject>;
	/** Verified artwork by hex hash. */
	blobs: Map<string, Blob>;
	/** Characters the file left out or that failed validation here. */
	unreadable: number;
	/** Characters read without Undo history the file lacks or that was malformed. History is never drawn or exported, so they
	 *  are otherwise whole. */
	trimmed: number;
	archives?: ArchivePack[];
	missing?: string[];
}

/** A bounded backup ZIP, validated. Throws a LocalizedError when the file as a whole cannot be read. */
export async function readRestoreSource(
	bytes: Uint8Array,
	keys: readonly string[] = []
): Promise<RestoreSource> {
	const files = await unzip(bytes);
	if (!files.has(indexPath) && files.has(incompatibleIndexPath)) {
		const { build, counts } = inspectIncompatibleFiles(files, keys);
		return {
			build,
			characters: new Map(),
			blobs: new Map(),
			unreadable: 0,
			trimmed: 0,
			archives: [
				{ id: `${retainedPrefix}${await sha256(bytes)}`, data: bytes.slice(), count: counts.total }
			]
		};
	}
	return readRestoreFiles(files, keys);
}

async function readRestoreFiles(
	files: Map<string, Uint8Array>,
	keys: readonly string[]
): Promise<RestoreSource> {
	const json = files.get(indexPath);
	if (!json)
		throw new LocalizedError(
			'Choose a PixelDoll backup ZIP, not a character ZIP.',
			'backup.error.notBackup'
		);
	const index = parseIndex(json, backupErrors) as Partial<BackupIndex> | null;
	if (index?.format !== BACKUP_FORMAT)
		throw new LocalizedError(
			'This backup file version is not supported.',
			'backup.error.unsupportedVersion'
		);
	const omitted = index.omitted ?? 0;
	if (
		typeof index.build !== 'string' ||
		index.build.length > 100 ||
		!Number.isInteger(omitted) ||
		omitted < 0 ||
		omitted > maxRecords
	)
		throw invalid();
	const counts = { characters: omitted };
	// Debugging details (lib/debug/bundle.ts) are for whoever helps the user, never restored.
	for (const path of [...files.keys()]) if (path.startsWith(DEBUG_FOLDER)) files.delete(path);
	const archives: ArchivePack[] = [];
	for (const [path, data] of files) {
		const digest = archivePath.exec(path)?.[1];
		if (!digest) continue;
		if ((await sha256(data)) !== digest) throw invalid();
		const { counts } = await inspectIncompatible(data, keys);
		archives.push({ id: `${retainedPrefix}${digest}`, data: data.slice(), count: counts.total });
		files.delete(path);
	}
	const { projects, blobs, missing, trimmed } = await readArchiveFiles(
		files,
		indexPath,
		index.characters,
		index.missing,
		counts,
		(key) => key.startsWith('rig-'),
		backupErrors
	);
	return {
		build: index.build,
		characters: projects as Map<string, StoredProject>,
		blobs,
		missing,
		unreadable: counts.characters,
		trimmed,
		...(archives.length && { archives })
	};
}

export async function readBackupCopy(bytes: Uint8Array): Promise<CopyArchive> {
	const source = await readRestoreFiles(await unzip(bytes), []);
	return {
		build: source.build,
		projects: source.characters,
		blobs: source.blobs,
		missing: source.missing ?? [],
		...(source.unreadable && { omitted: source.unreadable })
	};
}

/** What describes the character itself: not where or when it was saved, what it wears right now, internal receipts, where it
 *  was restored from or its Undo history (which an archive may lack). */
function canonical(
	record: StoredProject & { dress?: unknown },
	jobs?: ReadonlyMap<string, JobRec>
) {
	const {
		id: _id,
		savedAt: _savedAt,
		itemVariations: _itemVariations,
		restoredFrom: _restoredFrom,
		dress: _dress,
		origin: _origin,
		standingRevisions,
		...content
	} = record;
	for (const field of DEVICE_LOCAL_CHARACTER_FIELDS) delete content[field];
	const canonicalManifest = (manifest: StoredProject['manifest']) => ({
		...manifest,
		// Riding itself is the same content whatever its ID.
		...(manifest.rig.mount?.character === record.id && {
			rig: { ...manifest.rig, mount: { character: '' } }
		}),
		items: itemsWithValidMirrorOwnership(manifest).map(
			({ frameEdits: _frameEdits, paletteRepairs: _paletteRepairs, ...item }) => item
		)
	});
	const normalizedHeads = (
		revisions: StoredProject['standingRevisions'],
		rig: StoredProject['manifest']['rig']
	) => {
		if (revisions === undefined) return;
		const heads = validateStandingRevisions(revisions, rig, record.id);
		// The character's own ID changes on a fork. A stale binding remains distinct.
		return heads ? { bound: rebindStandingRevisions(heads, '') } : { stale: revisions };
	};
	const normalized = {
		...content,
		manifest: canonicalManifest(content.manifest),
		standingRevisions: normalizedHeads(standingRevisions, content.manifest.rig),
		directionVersions: content.directionVersions?.map((version) => ({
			...version,
			manifest: canonicalManifest(version.manifest),
			standingRevisions: normalizedHeads(version.standingRevisions, version.manifest.rig)
		})),
		itemVariations: backupLooks(record, jobs ?? new Map()).batches
	};
	if (normalized.itemVariations) {
		normalized.itemVariations = structuredClone(normalized.itemVariations);
		retargetShopBatches(normalized, '');
	}
	return stableStringify(normalized);
}

/** Equal for two characters with the same content, whatever their IDs. */
export const characterFingerprint = async (
	record: StoredProject,
	jobs?: ReadonlyMap<string, JobRec>
) => `sha256:${await sha256(canonical(record, jobs))}`;

/** Every input of a plan's decision about a saved record; synchronous, so a restore checks it inside its transaction. */
const stateKey = (record: unknown, jobs?: ReadonlyMap<string, JobRec>) =>
	supportedFormat((record as Partial<StoredProject> | undefined)?.manifest?.format)
		? stableStringify({
				...(record as object),
				savedAt: undefined,
				dress: undefined,
				itemVariations: backupLooks(record as StoredProject, jobs ?? new Map()).batches
			})
		: 'unsupported';

const hexHash = /^(?:sha256:)?([a-f0-9]{64})$/;
const refsOf = (record: StoredProject) => [
	...new Set(
		[...characterArtworkRefs(record), ...lookArtworkRefs(record)].flatMap(([hash]) => {
			const hex = typeof hash === 'string' && hexHash.exec(hash)?.[1];
			return hex ? [hex] : [];
		})
	)
];

export interface RestoreEntry {
	/** The character's ID in the file. */
	id: string;
	name: string;
	fingerprint: string;
	/** add: under its own ID. copy: under a new ID, because its ID holds different content here, an earlier restored copy
	 *  of it changed, or the saved one rides another mount than the one restored with it. skip: saved here unchanged, under
	 *  its ID or as a restored copy of it. blocked: see blockers. */
	action: 'add' | 'copy' | 'skip' | 'blocked';
	/** skip: the saved character with the same content. */
	match?: string;
}

export type RestoreWarning =
	/** Characters the file left out or that failed validation: the rest can still be restored. */
	| { code: 'unreadable'; count: number }
	/** Characters restored without Undo history the file lacks. */
	| { code: 'trimmedHistory'; count: number }
	/** `copies` were restored from character `id` before and differ from this file's version now (edited since, or restored
	 *  from another version): restoring adds another copy instead of skipping it, which the person should know first. */
	| { code: 'editedRestore'; id: string; copies: string[] };

/** A character that cannot be restored: `count` artwork files it shows are neither in the file nor saved here. It is skipped;
 *  the other characters still restore. */
export type RestoreBlocker = { code: 'missingArtwork'; id: string; count: number };

export interface RestorePlan {
	source: RestoreSource;
	/** One per character in the file, in file order. */
	entries: RestoreEntry[];
	warnings: RestoreWarning[];
	blockers: RestoreBlocker[];
	/** What the plan was decided against: saved records by ID, and each file character's artwork. restoreCharacters writes only
	 *  while the records are unchanged. */
	basis: { records: Map<string, string>; refs: Map<string, string[]>; exportIds: Set<string> };
}

/** Preview a restore against the characters saved now. It writes nothing. */
export async function planRestore(source: RestoreSource): Promise<RestorePlan> {
	const characters = await Promise.all(
		[...source.characters].map(async ([id, record]) => ({
			id,
			record,
			fingerprint: await characterFingerprint(record),
			refs: refsOf(record),
			lookRefs: [...lookArtworkRefs(record)].map(([hash]) => hash)
		}))
	);
	const borrowed = [
		...new Set(
			characters.flatMap(({ refs, lookRefs }) => [
				...refs.filter((hash) => !source.blobs.has(hash)),
				...lookRefs
			])
		)
	];
	const includeJobs = characters.some(({ lookRefs }) => lookRefs.length > 0);
	const { records, stored, jobs } = await db.readCharacters(borrowed, includeJobs);
	const local = new Map<
		string,
		{ fingerprint?: string; restoredFrom?: RestoredFrom; mount?: string }
	>();
	const basis: RestorePlan['basis'] = {
		records: new Map(),
		refs: new Map(),
		exportIds: db.libraryCharacterExportIds(records.values())
	};
	for (const [id, value] of records) {
		basis.records.set(id, stateKey(value, jobs));
		const record = value as StoredProject;
		const from = record?.restoredFrom;
		local.set(id, {
			fingerprint:
				studioCharacter(id, record) && supportedFormat(record.manifest?.format)
					? await characterFingerprint(record, jobs)
					: undefined,
			restoredFrom:
				typeof from?.id === 'string' && typeof from.fingerprint === 'string' ? from : undefined,
			mount: record?.manifest?.rig?.mount?.character
		});
	}
	const plan: RestorePlan = { source, entries: [], warnings: [], blockers: [], basis };
	if (source.unreadable) plan.warnings.push({ code: 'unreadable', count: source.unreadable });
	if (source.trimmed) plan.warnings.push({ code: 'trimmedHistory', count: source.trimmed });
	const saved = new Map(
		characters.map(({ id, record, fingerprint, refs, lookRefs }) => {
			// Only the same character counts: its original ID, or a copy restored from it. Equal content under another ID is an
			// intentional clone and is restored too.
			const lineage = [...local].filter(
				([localId, { restoredFrom }]) => localId === id || restoredFrom?.id === id
			);
			const same = lookRefs.every((hash) => stored.has(hash))
				? lineage.filter(
						([, here]) =>
							here.fingerprint === fingerprint ||
							(here.restoredFrom?.fingerprint === fingerprint &&
								here.fingerprint !== undefined &&
								here.fingerprint === here.restoredFrom.copyFingerprint)
					)
				: [];
			return [
				id,
				{
					lineage,
					matches: new Set(same.map(([match]) => match)),
					known: same.length > 0,
					missing: refs.filter((hash) => !source.blobs.has(hash) && !stored.has(hash)).length,
					mount: record.manifest.rig.mount?.character
				}
			];
		})
	);
	// A saved rider is the file's rider only while it rides the file's mount too. One whose mount comes back as a copy comes
	// back beside it, since saved characters are never edited, and so do its own riders: repeat until nothing changes.
	const paired = (rider: string, mount: string) => {
		const restored = saved.get(mount)!,
			rides = local.get(rider)!.mount;
		if (restored.known) return rides !== undefined && restored.matches.has(rides);
		// A mount that cannot be restored is no reason to add its rider again.
		if (restored.missing) return true;
		return !restored.lineage.length && rides === mount;
	};
	for (let changed = true; changed;) {
		changed = false;
		for (const [id, { matches, missing, mount }] of saved)
			if (mount !== undefined && mount !== id && saved.has(mount) && !missing)
				for (const match of matches)
					if (!paired(match, mount)) changed = matches.delete(match) || changed;
	}
	for (const { id, record, fingerprint, refs } of characters) {
		basis.refs.set(id, refs);
		const entry = { id, name: record.manifest.name, fingerprint };
		const { lineage, matches, known, missing } = saved.get(id)!;
		const [match] = matches;
		if (match) {
			plan.entries.push({ ...entry, action: 'skip', match });
			continue;
		}
		if (missing) {
			plan.entries.push({ ...entry, action: 'blocked' });
			plan.blockers.push({ code: 'missingArtwork', id, count: missing });
			continue;
		}
		const copies = lineage
			.filter(([, { restoredFrom }]) => restoredFrom?.id === id)
			.map(([copy]) => copy);
		if (copies.length && !known) plan.warnings.push({ code: 'editedRestore', id, copies });
		// A changed restored copy keeps its lineage even when the original ID is free: the file's version is another copy.
		plan.entries.push({ ...entry, action: lineage.length ? 'copy' : 'add' });
	}
	return plan;
}

/** The saved characters changed after the preview: nothing was written, and `plan` is the refreshed preview to confirm. */
export class RestoreChangedError extends LocalizedError {
	constructor(readonly plan: RestorePlan) {
		super(
			'Your saved characters changed. Review the updated restore preview.',
			'backup.error.changed'
		);
	}
}

export interface RestoreResult {
	/** Each added character: its ID in the file and its saved ID. */
	added: { from: string; id: string }[];
}

/** Add a plan's add and copy entries and the artwork they need in one transaction: all of them or, on any failure such as a
 *  full disk, none. Blocked entries are skipped, and nothing saved is overwritten or removed. Throws RestoreChangedError when
 *  saved characters changed since the plan. */
export async function restoreCharacters(
	plan: RestorePlan,
	options?: {
		keepArchived: boolean;
		keys: readonly string[];
		copyName: (name: string) => string;
		beforeWrite?: () => void;
	}
): Promise<RestoreResult> {
	const { source, basis } = plan;
	const writes = plan.entries.filter(({ action }) => action === 'add' || action === 'copy');
	const opaque = new Map<string, ArchivePack>();
	if (options?.keepArchived)
		for (const pack of source.archives ?? []) {
			await inspectIncompatible(pack.data, options.keys);
			opaque.set(pack.id, pack);
		}
	if (!writes.length && !opaque.size) return { added: [] };
	// Each record is finished and hashed first. The transaction below checks that this exact library is still current.
	// Export IDs stay unique in the library: an added character keeps its own unless another saved character holds it, and
	// is then saved under a new one like a copy (keeping its name), so restoring the same file again still skips it.
	const taken = new Set(basis.exportIds);
	const renamed = new Set<string>();
	for (const { id, action } of writes) {
		if (action !== 'add') continue;
		const { name, exportId } = source.characters.get(id)!.manifest;
		const alias = savedCharacterExportId(id, name, exportId);
		if (taken.has(alias)) renamed.add(id);
		else taken.add(alias);
	}
	// Where each character of the file lives once restored, so a rider keeps the mount it came with, not a local character
	// that only shares its ID.
	const restoredIds = new Map<string, string>();
	for (const { id, action, match } of plan.entries)
		if (action === 'copy') {
			let copy: string;
			do copy = `rig-${crypto.randomUUID()}`;
			while (basis.records.has(copy));
			restoredIds.set(id, copy);
		} else if (action === 'skip') restoredIds.set(id, match!);
		// A blocked one stays out: its rider may wait for it, but must not ride a different character saved under its ID.
		else if (action === 'add' || !basis.records.has(id)) restoredIds.set(id, id);
	const at = new Date().toISOString();
	const records: StoredProject[] = [];
	for (const { id: from, fingerprint, action } of writes) {
		const id = restoredIds.get(from)!;
		const record = structuredClone(source.characters.get(from)!);
		record.id = id;
		if (id !== from) rebindCopiedCharacter(record, from, id);
		retargetShopBatches(record, id);
		const { manifest } = record;
		const rode = manifest.rig.mount?.character;
		// A mount the file does not hold keeps its link, as does this character riding itself under its new ID.
		const rides =
			rode !== undefined && source.characters.has(rode) && rode !== id
				? restoredIds.get(rode)
				: rode;
		const relinked = rides !== rode;
		if (rides && relinked) manifest.rig.mount = { character: rides };
		else if (relinked) delete manifest.rig.mount;
		const named = action === 'copy' || renamed.has(from);
		if (named) {
			if (action === 'copy') manifest.name = options?.copyName(manifest.name) ?? manifest.name;
			manifest.exportId = defaultCharacterExportId(manifest.name, taken);
			taken.add(manifest.exportId);
		}
		for (const field of DEVICE_LOCAL_CHARACTER_FIELDS) delete record[field];
		records.push({
			...record,
			savedAt: at,
			origin: 'studio',
			restoredFrom: {
				id: from,
				fingerprint,
				at,
				build: source.build,
				...((named || relinked) && { copyFingerprint: await characterFingerprint(record) })
			}
		});
	}
	const hashes = [...new Set(writes.flatMap(({ id }) => basis.refs.get(id)!))];
	const stale = new Error('The saved characters changed since the restore plan.');

	try {
		await db.addCharacters(
			hashes,
			({ records: current, stored, jobs }) => {
				if (
					current.size !== basis.records.size ||
					[...current].some(([id, record]) => basis.records.get(id) !== stateKey(record, jobs)) ||
					hashes.some((hash) => !source.blobs.has(hash) && !stored.has(hash))
				)
					throw stale;
				const out = {
					records: new Map<string, unknown>(records.map((record) => [record.id, record])),
					blobs: new Map<string, Blob>()
				};
				for (const hash of hashes) {
					const blob = source.blobs.get(hash);
					if (blob && !stored.has(hash)) out.blobs.set(hash, blob);
				}
				options?.beforeWrite?.();
				return out;
			},
			opaque,
			[...source.characters.values()].some((record) => !!record.itemVariations)
		);
	} catch (error) {
		if (error === stale) throw new RestoreChangedError(await planRestore(source));
		throw error;
	}
	db.askPersist();
	return { added: writes.map(({ id }) => ({ from: id, id: restoredIds.get(id)! })) };
}
