// The sync engine: immutable, content-addressed files in the user's cloud folder plus one small "heads" file per device
// that only that device writes. A lagging listing only delays a sync. Providers with atomic writes publish the files
// and heads together.
// Port of the research proof of concept (docs/research/2026-11-22-storage-sync/poc/engine.ts), with its state kept in
// IndexedDB, item-level merging, ZIP packs and pixel-hash verification. Remote layout:
//
//   pixeldoll-sync.json                               format marker
//   packs/<sha>.zip, packs/<sha>.json.gz              artwork: stored ZIP of <hash>.png (≤ 4 MB) and its hash list
//   objects/<sha>.json.gz                             one item, shared by every revision that has it
//   revs/<record>/<depth>.<rev>.<parents>.json.gz     one revision of one character, or its deletion
//   devices/<device>.json                             this device's head revision per character
//
// Revisions form a graph per character. Several heads are concurrent edits, merged three ways against their nearest
// common ancestor. Merges are deterministic, so two devices that merge the same heads write the same revision.
import { sha256, jsonStableStringify as stableStringify } from '../../image/hash.ts';
import { unzip, zip } from '../../store/zip.ts';
import { conflictChoices, merge3, type Conflict, type MergePolicy } from './merge.ts';
import type { SyncStore } from './store.ts';
import {
	SyncError,
	type FileChange,
	type Provider,
	type SyncErrorCode
} from '../providers/types.ts';

export const FORMAT = 'pixeldoll-sync/1';
const MARKER = 'pixeldoll-sync.json';
const PACK_LIMIT = 4 << 20;
const ART_READ_BATCH = 4;

// Keep decoded pixels bounded and wait for the whole batch before any failure leaves the sync.
async function* artworkReads<T>(hashes: string[], read: (hash: string) => Promise<T>) {
	for (let offset = 0; offset < hashes.length; offset += ART_READ_BATCH) {
		const batch = hashes.slice(offset, offset + ART_READ_BATCH);
		const results = await Promise.allSettled(
			batch.map(async (hash) => [hash, await read(hash)] as const)
		);
		for (const result of results) if (result.status === 'rejected') throw result.reason;
		for (const result of results) if (result.status === 'fulfilled') yield result.value;
	}
}

export interface ConflictNote extends Conflict {
	aRev: string;
	bRev: string;
}

export type ConflictChoice = 'live' | 'other' | { copy: (body: unknown, id: string) => unknown };

export interface Rev {
	id: string;
	record: string;
	parents: string[];
	depth: number;
	deleted: boolean;
	body: unknown;
	conflicts: ConflictNote[];
	device: string;
	at: number;
	/** Known to be in the cloud (read from it, or uploaded): a revision made here without it is queued again, even if a
	 *  closed tab lost the pending list it was in. */
	up?: boolean;
}

/** What the engine needs from the app: its records as synced bodies, their artwork, and a safe way to write. */
export interface Library {
	/** Synced bodies and the unique intent token for each character deliberately deleted on this device.
	 *  A record missing without a local deletion intent is restored from the cloud. */
	read(): Promise<{ bodies: Map<string, unknown>; deleted: Map<string, string> }>;
	/** Artwork hashes (hex) a body references. */
	refs(body: unknown): string[];
	/** Stored artwork bytes (PNG), or undefined. */
	blob(hash: string): Promise<Uint8Array | undefined>;
	/** Whether downloaded bytes really are artwork `hash`. */
	verify(hash: string, bytes: Uint8Array): Promise<boolean>;
	/** Replace record `id` with `next` (undefined removes it) while its synced body still equals `expected` (undefined:
	 *  absent), storing `art` with it. False when it cannot now (generation work, unsaved edits, changed meanwhile): the
	 *  next sync tries again. */
	apply(
		id: string,
		expected: unknown,
		next: unknown,
		art: Map<string, Uint8Array>,
		options?: {
			expectedDeletion?: string | null;
			localDelete?: boolean;
			recovery?: 'restore' | 'copy';
			restoresLocalDeletion?: boolean;
		}
	): Promise<boolean>;
	/** 'newer': made by a newer build (this device must update); 'invalid': breaks the format's own rules. */
	check(body: unknown): 'ok' | 'invalid' | 'newer';
	/** Whether a structurally valid merge preserves the relationships between fields in its two parents. */
	checkMerge?(body: unknown, a: unknown, b: unknown): boolean;
	checkOutfitSlots?(body: unknown): boolean;
	/** Validate an edited or synthesized body against its verified artwork before publishing it. */
	checkMergeArtwork?(body: unknown, load: () => Promise<Map<string, Uint8Array>>): Promise<boolean>;
	/** Compare live bodies from unrelated histories while preserving their stored metadata. */
	independentContent?(body: unknown): unknown;
	policy: MergePolicy;
}

/** One saved version of a character; `current` is the one this device shows now. */
export interface Version {
	id: string;
	depth: number;
	current: boolean;
	at?: number;
	deleted?: boolean;
}

export interface RecoveryVersion {
	id: string;
	at: number;
	body: unknown;
}

export type RecoveryResult =
	'restored' | 'stale' | 'incompatible' | 'occupied' | 'unavailable' | 'alreadyCopied';

export class RecoveryOccupiedError extends Error {}

export type Status =
	'idle' | 'syncing' | 'synced' | 'conflict' | Exclude<SyncErrorCode, 'failed'> | 'failed';

interface Baseline {
	base: string | null;
	/** Digest of the body and notes the base gave this device; a different digest now means a local change. */
	digest: string | null;
	conflicts: ConflictNote[];
	/** The base has shared history with a verified head, even if the heads file is later lost. */
	shared?: boolean;
	/** The local deletion intent this destination has already reconciled. */
	acknowledgedDeletion?: string;
	/** Other devices' heads already merged into the base: skipped next time, so a device that stopped syncing costs no
	 *  requests. */
	seen?: string[];
}

interface RecordMeta extends Baseline {
	/** The library and sync metadata are written in separate transactions. */
	applying?: { input: Baseline; result: Baseline };
}
interface State {
	device: string;
	records: Record<string, RecordMeta>;
	/** Revisions made here and not yet uploaded. */
	pending: string[];
	/** Displaced artwork hashes by pending revision. Bytes live separately from the sync state. */
	stagedArt?: Record<string, string[]>;
	/** Heads files read, by path. */
	devices: Record<string, { etag?: string; heads: Record<string, string> }>;
	/** Remote packs this device knows, with the artwork each holds. */
	packs: Record<string, string[]>;
	/** Item objects known to be uploaded. */
	objects: string[];
	/** The next push lists what exists instead of trusting what it believed was uploaded (after a lost folder). */
	verifying: boolean;
	/** The cloud folder vanished: nothing syncs until the user confirms a rebuild. */
	missing?: boolean;
}

export interface EngineOptions {
	/** False for read-only sync or import: read a folder into the library, write nothing to it. */
	writes?: boolean;
	/** Stable destination identity. Each destination has its own device and revision history. */
	account?: string;
	onTransfer?: (direction: 'uploaded' | 'downloaded', files: number) => void;
}

interface UploadBatch {
	files: FileChange[];
	revisions: Rev[];
}

const enc = new TextEncoder(),
	dec = new TextDecoder();
async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream) {
	return new Uint8Array(
		await new Response(
			new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(stream)
		).arrayBuffer()
	);
}
const gzip = (bytes: Uint8Array) => pipe(bytes, new CompressionStream('gzip'));
const gunzip = (bytes: Uint8Array) => pipe(bytes, new DecompressionStream('gzip'));
const packJson = async (value: unknown) => gzip(enc.encode(JSON.stringify(value)));
const unpackJson = async (bytes: Uint8Array) => JSON.parse(dec.decode(await gunzip(bytes)));
const revId = (r: Pick<Rev, 'record' | 'parents' | 'deleted' | 'body' | 'conflicts'>) =>
	sha256(
		stableStringify({
			r: r.record,
			p: [...r.parents].sort(),
			d: r.deleted,
			b: r.body,
			c: r.conflicts
		})
	);
const digestOf = (body: unknown, conflicts: ConflictNote[]) =>
	body === undefined ? Promise.resolve(null) : sha256(stableStringify({ b: body, c: conflicts }));
const noteKey = (note: ConflictNote) => stableStringify([note.path, note.aRev, note.bRev]);
const revisionPath = (rev: Rev) =>
	'revs/' + rev.record + '/' + [rev.depth, rev.id, ...rev.parents].join('.') + '.json.gz';
const hex = /^[0-9a-f]{64}$/;
const safeRecord = /^[a-z0-9-]{1,80}$/;
const invalidPath = Symbol();

class IncompleteRecord extends Error {}

const ITEM_DOWNLOAD_BATCH = 6;

const folderGone = () => new SyncError('missing', 'The cloud folder is gone.');

export function newDevice(): string {
	return crypto.randomUUID().replace(/-/g, '');
}

export class Engine {
	status: Status = 'idle';
	error?: string;
	failedRecord?: string;
	private state!: State;
	private formatChecked = false;
	/** Revision graphs listed during this sync. */
	private dag = new Map<string, Map<string, { depth: number; parents: string[]; path: string }>>();
	/** Packs downloaded during this sync. */
	private art = new Map<string, Promise<Map<string, Uint8Array>>>();
	private remoteObjects = new Set<string>();
	private failures = new Map<string, string>();
	private uploaded = 0;
	private downloaded = 0;
	private readonly onTransfer?: EngineOptions['onTransfer'];

	constructor(
		private store: SyncStore,
		private remote: Provider,
		private library: Library,
		options: EngineOptions = {}
	) {
		this.writes = options.writes ?? true;
		this.account = options.account ?? '';
		this.onTransfer = options.onTransfer;
	}
	private writes: boolean;
	private readonly account: string;

	async sync(): Promise<Status> {
		this.status = 'syncing';
		this.uploaded = 0;
		this.downloaded = 0;
		this.error = undefined;
		this.failedRecord = undefined;
		this.dag.clear();
		this.art.clear();
		this.failures.clear();
		let loaded = false;
		try {
			this.state = await this.load();
			loaded = true;
			this.remoteObjects = new Set(this.state.objects);
			// A vanished folder is rebuilt only after the user confirms. Re-read the marker while it is missing so an
			// actually restored folder (or a restored snapshot) resumes by itself, without pulling the whole folder.
			if (this.state.missing) this.formatChecked = false;
			await this.remote.refresh?.();
			const needsMarker = await this.checkFormat();
			if (this.state.missing) return (this.status = 'missing');
			if (needsMarker && !this.remote.commitBatch) {
				await this.put(MARKER, this.formatMarker());
				this.formatChecked = true;
			}
			const heads = await this.pull();
			await this.reconcile(heads);
			if (this.writes) {
				if (this.remote.commitBatch) await this.pushAtomic(needsMarker);
				else await this.push();
				await this.releaseStagedArt();
			}
			const failure = this.failures.entries().next().value;
			if (failure) [this.failedRecord, this.error] = failure;
			const conflicted = Object.values(this.state.records).some((m) => m.conflicts.length);
			this.status = this.failures.size ? 'failed' : conflicted ? 'conflict' : 'synced';
		} catch (error) {
			this.error = error instanceof Error ? error.message : String(error);
			const code = error instanceof SyncError ? error.code : 'failed';
			if (code === 'missing' && loaded) this.state.missing = true;
			this.status = code;
			if (!(error instanceof SyncError)) console.error('Cloud Sync failed', error);
		} finally {
			// Another tab may have updated storage since this engine last ran.
			if (loaded) {
				this.state.objects = [...this.remoteObjects];
				await this.save();
			}
		}
		return this.status;
	}

	/** The user confirmed rebuilding a vanished cloud folder: upload everything this device has again. */
	async rebuild() {
		this.state = await this.load();
		this.state.missing = false;
		this.formatChecked = false;
		this.forgetRemote();
		await this.save();
	}

	/** Open conflict notes per character. */
	async conflicts(): Promise<Map<string, ConflictNote[]>> {
		const state = await this.load();
		return new Map(
			Object.entries(state.records)
				.filter(([, meta]) => meta.conflicts.length)
				.map(([id, meta]) => [id, meta.conflicts])
		);
	}

	/** Settle one note. 'live' leaves the body as it is; 'other' puts the other value back at the note's path.
	 *  A transform edits the original record. A copy saves the other whole body under a separate ID. */
	async resolve(
		record: string,
		note: ConflictNote,
		keep: ConflictChoice,
		transform?: (body: unknown) => unknown
	) {
		const state = (this.state = await this.load());
		const meta = state.records[record];
		const saved = meta?.conflicts.find((n) => noteKey(n) === noteKey(note));
		if (!saved || meta.applying) return false;
		const { bodies, deleted } = await this.library.read();
		const current = bodies.get(record);
		let target = record;
		let expected = current;
		let next = current;
		if (typeof keep === 'object') {
			const other = conflictChoices(saved).other;
			if (saved.path.length || saved.a === undefined || current === undefined || other == null)
				return false;
			if (this.library.check(other) !== 'ok') return false;
			// A library write can finish before the sync metadata does. Reuse its ID on retry,
			// including if the user has since edited or deleted the copy.
			const id = `rig-${await sha256(stableStringify([record, noteKey(saved)]))}`;
			if (!bodies.has(id) && !deleted.has(id)) {
				await this.remote.refresh?.();
				const published = await this.pull();
				const copyHeads = published.get(id);
				if (copyHeads) {
					for (const head of copyHeads) if (!(await this.rev(id, head))) return false;
				} else {
					target = id;
					expected = undefined;
					next = keep.copy(structuredClone(other), id);
					if (next == null) return false;
				}
			}
		} else if (transform) next = transform(structuredClone(current));
		else if (keep === 'other') next = setAt(current, saved.path, conflictChoices(saved).other);
		if (
			next === invalidPath ||
			(next !== undefined &&
				(next === null ||
					this.library.check(next) !== 'ok' ||
					(next !== expected && this.library.checkOutfitSlots?.(next) === false)))
		)
			return false;
		if (next !== expected) {
			if (next !== undefined && !(await this.checkMergeArtwork(next))) return false;
			const art =
				next === undefined
					? new Map()
					: await this.download(this.library.refs(next), typeof keep === 'object');
			if (!art || (keep === 'other' && !(await this.preserveDisplaced(record, current))))
				return false;
			const options =
				typeof keep === 'object' ? { expectedDeletion: null } : { localDelete: next === undefined };
			if (!(await this.library.apply(target, expected, next, art, options))) return false;
		}
		const resolved = state.records[record];
		resolved.conflicts = resolved.conflicts.filter((n) => noteKey(n) !== noteKey(saved));
		await this.save();
		return true;
	}

	/** Verified versions of a character, newest first. A live version needs all of its artwork to be restorable. */
	async history(record: string): Promise<Version[]> {
		if (!safeRecord.test(record)) return [];
		this.state = await this.load();
		await this.remote.refresh?.();
		this.dag.clear();
		this.art.clear();
		const graph = await this.graph(record);
		const meta = this.state.records[record];
		const { bodies } = await this.library.read();
		const localDigest = await digestOf(bodies.get(record), meta?.conflicts ?? []);
		const current = localDigest === meta?.digest ? meta?.base : undefined;
		const local = await this.cachedAncestry(
			meta?.base ? [meta.base, ...this.state.pending] : this.state.pending
		);
		const ids = new Set(graph.keys());
		for (const rev of local.values()) if (rev.record === record) ids.add(rev.id);
		const out: Version[] = [];
		const verified = new Map<string, boolean>();
		let index: Promise<Map<string, string[]>> | undefined;
		const verify = async (hash: string) => {
			if ((await this.verifiedLocalArt(hash)) || (await this.verifiedStagedArt(hash))) return true;
			index ??= this.loadPacks().then(() => this.packIndex());
			return !!(await this.packedArt(hash, (await index).get(hash)));
		};
		for (const id of ids) {
			const rev = await this.rev(record, id).catch((error: unknown) => {
				if (error instanceof SyncError && error.code === 'update') return undefined;
				throw error;
			});
			if (!rev || (!rev.deleted && this.library.check(rev.body) !== 'ok')) continue;
			const hashes = [...new Set(rev.deleted ? [] : this.library.refs(rev.body))];
			if (hashes.some((hash) => verified.get(hash) === false)) continue;
			let restorable = true;
			for await (const [hash, valid] of artworkReads(
				hashes.filter((hash) => !verified.has(hash)),
				verify
			)) {
				verified.set(hash, valid);
				if (!valid) {
					restorable = false;
					break;
				}
			}
			if (restorable)
				out.push({
					id,
					depth: rev.depth,
					current: id === current,
					at: rev.at,
					deleted: rev.deleted
				});
		}
		return out.sort((x, y) => y.depth - x.depth || (x.id < y.id ? 1 : -1));
	}

	/** Discover deletions from published heads, including on a device with no local Trash. */
	async recoveryRecords() {
		const { heads, incomplete } = await this.recoveryHeads();
		const { bodies } = await this.library.read();
		let partial = incomplete;
		const deleted: { record: string; at: number; body?: unknown }[] = [];
		for (const [record, ids] of heads) {
			if (bodies.has(record)) continue;
			const head = await this.recoveryHead(record, ids);
			if (!head) {
				partial = true;
				continue;
			}
			if (!head.deleted) continue;
			const page = await this.recoveryPage(record, head, 0, 1);
			partial ||= page.incomplete;
			deleted.push({ record, at: head.at, body: page.versions[0]?.body });
		}
		return {
			records: deleted.sort((a, b) => b.at - a.at || a.record.localeCompare(b.record)),
			incomplete: partial
		};
	}

	/** Expand a page of reachable snapshots, leaving artwork verification to the selected restore. */
	async recoveryVersions(record: string, offset: number, reviewedHead?: string) {
		if (!safeRecord.test(record)) return;
		const { heads, incomplete } = await this.recoveryHeads();
		const head = await this.recoveryHead(record, heads.get(record));
		const meta = this.state.records[record];
		if (
			!head ||
			meta?.applying ||
			meta?.base !== head.id ||
			(reviewedHead && head.id !== reviewedHead)
		)
			return;
		const { bodies } = await this.library.read();
		const current = bodies.get(record);
		if (head.deleted === (current !== undefined)) return;
		const page = await this.recoveryPage(record, head, offset, 8);
		return { ...page, incomplete: incomplete || page.incomplete, head: head.id, current };
	}

	async recover(
		record: string,
		reviewedHead: string,
		revision: string,
		action:
			| { kind: 'character' }
			| { kind: 'part'; apply: (current: unknown, before: unknown) => Promise<unknown> }
			| { kind: 'copy'; apply: (before: unknown, id: string) => unknown }
	): Promise<RecoveryResult> {
		if (!this.writes || !safeRecord.test(record) || !hex.test(revision)) return 'stale';
		const { heads, blocked, knownDevices } = await this.recoveryHeads(record);
		if (blocked) return 'stale';
		const head = await this.recoveryHead(record, heads.get(record));
		const meta = this.state.records[record];
		if (!head || head.id !== reviewedHead || meta?.applying || meta?.base !== head.id)
			return 'stale';
		const { bodies, deleted } = await this.library.read();
		const current = bodies.get(record);
		if (head.deleted === (current !== undefined)) return 'stale';
		if ((action.kind === 'character' && !head.deleted) || (action.kind === 'part' && head.deleted))
			return 'stale';
		const ancestry = await this.recoveryAncestry(record, head);
		if (!ancestry?.depths.has(revision)) return 'unavailable';
		const rev = await this.rev(record, revision);
		if (!rev || rev.deleted || this.library.check(rev.body) !== 'ok') return 'unavailable';

		const target =
			action.kind === 'copy'
				? 'rig-' + (await sha256(stableStringify(['recovery', record, revision])))
				: record;
		if (action.kind === 'copy' && (bodies.has(target) || deleted.has(target) || heads.has(target)))
			return 'alreadyCopied';
		const next =
			action.kind === 'part'
				? await action.apply(structuredClone(current), structuredClone(rev.body))
				: action.kind === 'copy'
					? action.apply(structuredClone(rev.body), target)
					: rev.body;
		if (
			next == null ||
			this.library.check(next) !== 'ok' ||
			this.library.checkOutfitSlots?.(next) === false
		)
			return 'incompatible';
		// Even a local blob can be swept while it is referenced only by the version we are recovering.
		const art = await this.download(this.library.refs(next), true);
		if (!art) return 'unavailable';
		if ((await this.library.checkMergeArtwork?.(next, async () => art)) === false)
			return 'incompatible';

		// Recheck the publication after potentially slow downloads. A later remote edit still goes
		// through the normal merge. The local character, deletion intent and blobs commit together.
		const { heads: latest, blocked: changed } = await this.recoveryHeads(record, knownDevices);
		if (changed || (await this.recoveryHead(record, latest.get(record)))?.id !== head.id)
			return 'stale';
		if (action.kind === 'copy' && latest.has(target)) return 'alreadyCopied';
		try {
			const applied = await this.library.apply(
				target,
				target === record ? current : undefined,
				next,
				art,
				{
					expectedDeletion: deleted.get(target) ?? null,
					recovery: action.kind === 'copy' ? 'copy' : 'restore'
				}
			);
			return applied ? 'restored' : 'stale';
		} catch (error) {
			if (error instanceof RecoveryOccupiedError) return 'occupied';
			throw error;
		}
	}

	private async recoveryHeads(record?: string, reviewedDevices?: ReadonlySet<string>) {
		this.state = await this.load();
		const knownDevices = new Set(reviewedDevices);
		const rememberDevices = () => {
			if (record === undefined) return;
			for (const [path, file] of Object.entries(this.state.devices))
				if (file.heads && Object.hasOwn(file.heads, record)) knownDevices.add(path);
		};
		rememberDevices();
		this.formatChecked = false;
		this.dag.clear();
		this.art.clear();
		this.failures.clear();
		await this.remote.refresh?.();
		let incomplete = false;
		let blocked = false;
		const heads = (await this.checkFormat())
			? new Map<string, Set<string>>()
			: await this.pull((path, missing, invalidRecord) => {
					incomplete = true;
					// An unrelated malformed file leaves independently verified history recoverable.
					blocked ||=
						missing ||
						(invalidRecord === undefined ? knownDevices.has(path) : invalidRecord === record);
				}, knownDevices);
		rememberDevices();
		return { heads, incomplete, blocked, knownDevices };
	}

	private async recoveryHead(record: string, ids?: ReadonlySet<string>) {
		if (!ids?.size || this.failures.has(record)) return;
		const revisions: Rev[] = [];
		for (const id of ids) {
			const revision = await this.rev(record, id);
			if (!revision) return;
			revisions.push(revision);
		}
		const frontier: Rev[] = [];
		for (const rev of revisions) {
			let older = false;
			for (const other of revisions) {
				if (rev !== other && (await this.isAncestor(record, rev, other))) {
					older = true;
					break;
				}
			}
			if (!older) frontier.push(rev);
		}
		// Let normal sync reconcile competing heads before enabling a restore.
		return frontier.length === 1 ? frontier[0] : undefined;
	}

	private async recoveryAncestry(record: string, head: Rev) {
		try {
			return await this.ancestors(record, head);
		} catch (error) {
			if (error instanceof IncompleteRecord) return undefined;
			throw error;
		}
	}

	private async recoveryPage(record: string, head: Rev, offset: number, limit: number) {
		const ancestry = await this.recoveryAncestry(record, head);
		if (!ancestry) return { versions: [], more: undefined, incomplete: true };
		const { depths, missingDepth } = ancestry;
		const order = [...depths].sort(([a, ad], [b, bd]) => bd - ad || a.localeCompare(b));
		const versions: RecoveryVersion[] = [];
		let incomplete = missingDepth > 0;
		let i = offset;
		// Bound reads even if a long stretch of this character's history is missing or deleted.
		for (; i < order.length && i < offset + limit * 3 && versions.length < limit; i++) {
			const rev = await this.rev(record, order[i][0]);
			if (!rev || (!rev.deleted && this.library.check(rev.body) !== 'ok')) incomplete = true;
			else if (!rev.deleted) versions.push({ id: rev.id, at: rev.at, body: rev.body });
		}
		return { versions, more: i < order.length ? i : undefined, incomplete };
	}

	/** Make revision `id` the character's current version: an ordinary edit on top of what is there now. */
	async restore(record: string, id: string) {
		if (!safeRecord.test(record) || !hex.test(id)) return false;
		this.state = await this.load();
		if (this.state.records[record]?.applying) return false;
		await this.remote.refresh?.();
		this.dag.clear();
		this.art.clear();
		const rev = await this.rev(record, id);
		if (!rev || rev.deleted || this.library.check(rev.body) !== 'ok') return false;
		const { bodies } = await this.library.read();
		const art = await this.download(this.library.refs(rev.body));
		if (!art) return false;
		const current = bodies.get(record);
		if (!(await this.preserveDisplaced(record, current))) return false;
		return this.library.apply(record, current, structuredClone(rev.body), art);
	}

	/** Preserve the working version before replacing it through a restore or a conflict choice. */
	private async preserveDisplaced(record: string, current: unknown): Promise<boolean> {
		const meta = this.state.records[record];
		const conflicts = meta?.conflicts ?? [];
		const digest = await digestOf(current, conflicts);
		const changed = digest !== meta?.digest;
		if (
			current !== undefined &&
			(changed || (meta?.base && this.state.pending.includes(meta.base)))
		) {
			// check() repairs what it validates; the caller still applies against the stored body.
			const checked = structuredClone(current);
			if (this.library.check(checked) !== 'ok') return false;
			const base = meta?.base ? await this.rev(record, meta.base) : undefined;
			if (meta?.base && !base) return false;
			// Persist the version about to be displaced, even if the last local edit has not synced.
			const previous =
				!changed && base ? base : await this.make(record, base ? [base] : [], checked, conflicts);
			if (this.writes && this.state.pending.includes(previous.id)) await this.stageArt(previous);
			this.state.records[record] = { ...meta, base: previous.id, digest, conflicts };
			await this.save();
		}
		return true;
	}

	// ---- state ----

	private get stateKey() {
		return `state:${this.account}`;
	}

	/** Delete local metadata for this cloud copy after the provider confirms its deletion. */
	async forgetDestination() {
		this.state = await this.load();
		await this.releaseStagedArt(new Set());
		return this.store.del('kv', this.stateKey);
	}

	private async load(): Promise<State> {
		return (
			(await this.store.get<State>('kv', this.stateKey)) ?? {
				device: newDevice(),
				records: {},
				pending: [],
				devices: {},
				packs: {},
				objects: [],
				verifying: false
			}
		);
	}

	private save() {
		return this.store.put('kv', this.stateKey, this.state);
	}
	private forgetRemote() {
		this.state.devices = {};
		this.verifyRemote();
	}

	private verifyRemote() {
		const state = this.state;
		state.packs = {};
		state.objects = [];
		this.remoteObjects.clear();
		state.verifying = true;
		// Queue every revision the local heads need, so the next push re-uploads anything missing.
		state.pending = [
			...new Set([
				...state.pending,
				...Object.values(state.records)
					.map((meta) => meta.base)
					.filter((base): base is string => !!base)
			])
		];
	}

	private pushedHere() {
		return !!this.state.devices[`devices/${this.state.device}.json`];
	}

	private formatMarker() {
		return enc.encode(JSON.stringify({ format: FORMAT }));
	}

	private async checkFormat() {
		if (this.formatChecked && !this.remote.refresh) return false;
		const marker = await this.remote.get(MARKER);
		if (marker) {
			let format: unknown;
			try {
				format = JSON.parse(dec.decode(marker)).format;
			} catch {
				format = undefined;
			}
			if (format !== FORMAT)
				throw new SyncError('update', 'The cloud copy was made by a newer PixelDoll.');
			this.state.missing = false;
		} else if (this.writes) {
			// This device wrote to this account before and the whole folder is gone (trashed or wiped): ask first.
			if (this.pushedHere()) throw folderGone();
			return true;
		} else if (this.remote.kind === 'github' && Object.keys(this.state.devices).length) {
			throw folderGone();
		}
		this.formatChecked = true;
		return false;
	}

	// ---- pull: read changed heads files, then the head revisions this device lacks ----

	private async pull(
		onIncomplete?: (path: string, missing: boolean, invalidRecord?: string) => void,
		recoveryDevices?: ReadonlySet<string>
	) {
		const state = this.state,
			heads = new Map<string, Set<string>>();
		const listed = await this.remote.list('devices/');
		const mine = `devices/${state.device}.json`;
		// A delayed listing can hide our last successful write, including a lost first receipt.
		const unlisted = new Map<string, Uint8Array>();
		if (
			this.writes &&
			(state.devices[mine] || state.pending.length) &&
			!listed.some((entry) => entry.path === mine)
		) {
			const bytes = await this.remote.get(mine);
			if (bytes) unlisted.set(mine, bytes);
			else if (state.devices[mine]) {
				if (!(await this.remote.get(MARKER))) throw folderGone();
				this.forgetRemote();
			}
		}
		if (recoveryDevices?.size) {
			const paths = new Set(listed.map((entry) => entry.path));
			// Drive listings can lag. Check a previously relevant peer by path before trusting the frontier.
			for (const path of recoveryDevices) {
				if (path === mine || paths.has(path)) continue;
				const bytes = await this.remote.get(path);
				if (bytes) unlisted.set(path, bytes);
			}
		}
		for (const [path, bytes] of unlisted) listed.push({ path, etag: '', size: bytes.byteLength });
		for (const entry of listed) {
			let file = state.devices[entry.path];
			if (!file || file.etag !== entry.etag || unlisted.has(entry.path)) {
				const bytes = unlisted.get(entry.path) ?? (await this.remote.get(entry.path));
				if (!bytes) {
					onIncomplete?.(entry.path, true);
					continue; // listed but gone: next time
				}
				try {
					const json = JSON.parse(dec.decode(bytes));
					if (typeof json?.format !== 'string') throw new SyntaxError('Malformed device heads');
					if (json.format !== FORMAT)
						throw new SyncError('update', 'A device uses a newer PixelDoll.');
					if (!json.heads || typeof json.heads !== 'object' || Array.isArray(json.heads))
						throw new SyntaxError('Malformed device heads');
					const previous = file;
					file = { etag: entry.etag, heads: json.heads };
					if (
						this.writes &&
						entry.path === mine &&
						previous &&
						stableStringify(previous.heads) !== stableStringify(file.heads)
					)
						this.verifyRemote(); // A restored snapshot can still contain our heads file.
				} catch (error) {
					if (error instanceof SyncError) throw error;
					onIncomplete?.(entry.path, false);
					if (this.writes && entry.path === mine && state.devices[mine]) {
						if (!(await this.remote.get(MARKER))) throw folderGone();
						delete state.devices[mine];
						this.verifyRemote();
					}
					continue; // Only the owner can restore an unreadable device file.
				}
				state.devices[entry.path] = file;
			}
			if (!file.heads || typeof file.heads !== 'object' || Array.isArray(file.heads)) {
				onIncomplete?.(entry.path, false);
				continue;
			}
			for (const [record, rev] of Object.entries(file.heads)) {
				if (!safeRecord.test(record) || typeof rev !== 'string' || !hex.test(rev)) {
					onIncomplete?.(entry.path, false, record);
					continue;
				}
				if (!heads.has(record)) heads.set(record, new Set());
				heads.get(record)!.add(rev);
			}
		}
		// Read all heads before changing the library so a newer format still pauses the sync.
		for (const [record, set] of heads)
			for (const id of set)
				if (!(await this.rev(record, id)))
					this.failures.set(
						record,
						'A character in the cloud has an invalid or incomplete revision.'
					);
		return heads;
	}

	/** One listing gives a character's whole graph: names carry depth and parents. */
	private async graph(record: string) {
		let graph = this.dag.get(record);
		if (!graph) {
			graph = new Map();
			const prefix = `revs/${record}/`;
			for (const entry of await this.remote.list(prefix)) {
				const [depth, id, ...parents] = entry.path
					.slice(prefix.length, -'.json.gz'.length)
					.split('.');
				if (
					entry.path.endsWith('.json.gz') &&
					/^[1-9][0-9]*$/.test(depth) &&
					Number.isSafeInteger(Number(depth)) &&
					hex.test(id) &&
					parents.every((p) => hex.test(p))
				)
					graph.set(id, { depth: Number(depth), parents, path: entry.path });
			}
			this.dag.set(record, graph);
		}
		return graph;
	}

	private cachedRevision(id: string) {
		return this.store.get<Rev>('revs', `${this.state.device}:${id}`);
	}

	private cacheRevision(revision: Rev) {
		return this.store.put('revs', `${this.state.device}:${revision.id}`, revision);
	}

	private async cachedAncestry(roots: Iterable<string>) {
		const stack = [...roots];
		const revisions = new Map<string, Rev>();
		const seen = new Set<string>();
		while (stack.length) {
			const id = stack.pop()!;
			if (seen.has(id)) continue;
			seen.add(id);
			const rev = await this.cachedRevision(id);
			if (!rev) continue;
			revisions.set(id, rev);
			stack.push(...rev.parents);
		}
		return revisions;
	}

	private async node(record: string, id: string) {
		const known = await this.cachedRevision(id);
		if (known) return known.record === record ? known : undefined;
		return (await this.graph(record)).get(id);
	}

	/** A revision with its items expanded, from this device's cache or the cloud (verified against its id). */
	private async rev(record: string, id: string): Promise<Rev | undefined> {
		const cached = await this.cachedRevision(id);
		if (cached) {
			if (cached.record !== record) return undefined;
			try {
				const body = await this.expand(cached.body, cached.up);
				// check() repairs what it validates; repair a cached body the same way as a fresh read.
				if (!cached.deleted && body != null) this.library.check(body);
				return { ...cached, body };
			} catch (error) {
				if (error instanceof IncompleteRecord) return undefined;
				throw error;
			}
		}
		const node = await this.node(record, id);
		if (!node || !('path' in node)) return undefined;
		const read = await this.readRevision(record, id, node.path as string);
		if (!read) return undefined;
		await this.cacheRevision({ ...read.file, up: true });
		return read.full;
	}

	private async readRevision(record: string, id: string, path: string) {
		const bytes = await this.remote.get(path);
		if (!bytes) return undefined;
		let rev: Rev;
		try {
			rev = await unpackJson(bytes);
		} catch {
			return undefined; // corrupt gzip or JSON
		}
		if (
			rev?.record !== record ||
			rev.id !== id ||
			typeof rev.deleted !== 'boolean' ||
			!Array.isArray(rev.parents) ||
			!rev.parents.every((parent) => typeof parent === 'string' && hex.test(parent)) ||
			!Array.isArray(rev.conflicts) ||
			!rev.conflicts.every((note) => Array.isArray(note?.path)) ||
			!Number.isSafeInteger(rev.depth) ||
			rev.depth < 1 ||
			!Number.isFinite(rev.at) ||
			revisionPath(rev) !== path
		)
			return undefined;
		let body: unknown;
		try {
			body = await this.expand(rev.body, true);
		} catch (error) {
			if (error instanceof IncompleteRecord) return undefined;
			throw error;
		}
		const full = { ...rev, body };
		if ((await revId(full)) !== id && !(await this.legacyRevId(full, id))) return undefined;
		if (!rev.deleted) {
			if (body == null) return undefined;
			const validity = this.library.check(body);
			if (validity === 'newer')
				throw new SyncError('update', 'A character was saved by a newer PixelDoll.');
			if (validity === 'invalid') return undefined;
		}
		return { file: rev, full };
	}

	/** Revisions uploaded before ids were hashed as JSON hashed an array hole as nothing, while their JSON holds null.
	 *  Holes only ever stood for absent anchor cells (import turns a null cell of `rig.anchors` into one), so the old id
	 *  hashes a null inside `rig.anchors` as nothing and every other null as null. Conflict notes held holes when the old
	 *  app made them, or nulls when it carried a note on from a newer app's revision, so both readings are tried. */
	private async legacyRevId(rev: Rev, id: string) {
		const write = (v: unknown, key: string | number | undefined, anchors: boolean): string => {
			if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
			if (Array.isArray(v))
				return `[${v.map((x) => (anchors && x === null ? '' : write(x, undefined, anchors))).join(',')}]`;
			const o = v as Record<string, unknown>;
			return `{${Object.keys(o)
				.filter((k) => o[k] !== undefined)
				.sort()
				.map(
					(k) =>
						`${JSON.stringify(k)}:${write(o[k], k, anchors || (key === 'rig' && k === 'anchors'))}`
				)
				.join(',')}}`;
		};
		const { record: r, parents, deleted: d, body: b } = rev;
		const rest = `"b":${write(b, undefined, false)},`;
		const head = `"d":${JSON.stringify(d)},"p":${write([...parents].sort(), undefined, false)},"r":${JSON.stringify(r)}`;
		const note = (n: ConflictNote, holes: boolean) => {
			const anchors = holes && n.path.some((k, i) => k === 'anchors' && n.path[i - 1] === 'rig');
			const at = n.path.at(-1);
			const { base, a, b: other, ...fields } = n;
			return `{${Object.entries({ ...fields, a, b: other, base })
				.filter(([, value]) => value !== undefined)
				.sort(([x], [y]) => (x < y ? -1 : 1))
				.map(([k, value]) => {
					const side = holes && (k === 'a' || k === 'b' || k === 'base');
					// Raw reading: a carried note is written as JSON wrote it, nulls and all.
					return `${JSON.stringify(k)}:${side ? write(value, at, anchors) : stableStringify(value)}`;
				})
				.join(',')}}`;
		};
		// Each note is read either way; only notes whose two readings differ multiply the tries, which stay few.
		const readings = rev.conflicts.map((n) => [...new Set([note(n, true), note(n, false)])]);
		const open = readings.flatMap((options, i) => (options.length > 1 ? [i] : []));
		if (open.length > 8) return false;
		for (let mask = 0; mask < 1 << open.length; mask++) {
			const c = readings.map((options, i) => {
				const bit = open.indexOf(i);
				return bit < 0 ? options[0] : options[(mask >> bit) & 1];
			});
			if ((await sha256(`{${rest}"c":[${c.join(',')}],${head}}`)) === id) return true;
		}
		return false;
	}

	// ---- items as their own content-addressed objects: a small edit uploads only the item it changed ----

	private async flatten(body: unknown) {
		const value = body as { manifest?: { items?: unknown[] } } | null;
		if (!Array.isArray(value?.manifest?.items)) return body;
		const items: string[] = [];
		for (const item of value.manifest.items) {
			const hash = await sha256(stableStringify(item));
			await this.store.put('objects', hash, item);
			items.push(`obj:${hash}`);
		}
		return { ...value, manifest: { ...value.manifest, items } };
	}
	private async remoteItem(hash: string): Promise<unknown> {
		const bytes = await this.remote.get(`objects/${hash}.json.gz`);
		if (!bytes) return undefined;
		try {
			const item: unknown = await unpackJson(bytes);
			return (await sha256(stableStringify(item))) === hash ? item : undefined;
		} catch {
			return undefined;
		}
	}

	private async expand(body: unknown, remote = false) {
		const value = body as { manifest?: { items?: unknown[] } } | null;
		if (!Array.isArray(value?.manifest?.items)) return body;
		const hashes = value.manifest.items.map((ref) => {
			const hash = typeof ref === 'string' && ref.startsWith('obj:') ? ref.slice(4) : '';
			if (!hex.test(hash)) throw new IncompleteRecord('Invalid item reference.');
			return hash;
		});
		const items = new Map<string, unknown>();
		const unique = [...new Set(hashes)];
		const load = async (hash: string) => {
			let item = await this.store.get('objects', hash);
			if (item === undefined) {
				if (!remote) throw new IncompleteRecord('An item is missing on this device.');
				item = await this.remoteItem(hash);
				if (item === undefined)
					throw new IncompleteRecord('An item in the cloud is missing or damaged.');
				await this.store.put('objects', hash, item);
				this.remoteObjects.add(hash);
				if (this.status === 'syncing') this.onTransfer?.('downloaded', ++this.downloaded);
			}
			items.set(hash, item);
		};
		// Settle every request in a batch before returning an error or moving on to the next character.
		for (let offset = 0; offset < unique.length; offset += ITEM_DOWNLOAD_BATCH) {
			const results = await Promise.allSettled(
				unique.slice(offset, offset + ITEM_DOWNLOAD_BATCH).map(load)
			);
			for (const result of results) if (result.status === 'rejected') throw result.reason;
		}
		return {
			...value,
			manifest: { ...value.manifest, items: hashes.map((hash) => items.get(hash)) }
		};
	}

	// ---- graph walks ----

	private async isAncestor(record: string, x: Rev, of: Rev): Promise<boolean> {
		const stack = [...of.parents],
			seen = new Set<string>();
		while (stack.length) {
			const id = stack.pop()!;
			if (id === x.id) return true;
			if (seen.has(id)) continue;
			seen.add(id);
			const node = await this.node(record, id);
			if (node && node.depth > x.depth) stack.push(...node.parents);
		}
		return false;
	}
	private async ancestors(record: string, head: Rev) {
		const depths = new Map<string, number>();
		const stack = [{ id: head.id, limit: head.depth }];
		let missingDepth = 0;
		while (stack.length) {
			const { id, limit } = stack.pop()!;
			if (depths.has(id)) continue;
			const node = id === head.id ? head : await this.node(record, id);
			if (!node) {
				missingDepth = Math.max(missingDepth, limit);
				continue;
			}
			if (node.depth > limit || (node.depth === 1 && node.parents.length))
				throw new IncompleteRecord('A character has invalid revision ancestry.');
			depths.set(id, node.depth);
			for (const parent of node.parents) stack.push({ id: parent, limit: node.depth - 1 });
		}
		return { depths, missingDepth };
	}
	/** Nearest common ancestor: the deepest shared revision, ties broken by id so every device picks the same one. */
	private async lca(record: string, a: Rev, b: Rev) {
		const A = await this.ancestors(record, a),
			B = await this.ancestors(record, b);
		let best: string | undefined;
		let bestDepth = 0;
		for (const [id, depth] of A.depths) {
			if (B.depths.has(id) && (depth > bestDepth || (depth === bestDepth && best && id > best))) {
				best = id;
				bestDepth = depth;
			}
		}
		const missingDepth = Math.max(A.missingDepth, B.missingDepth);
		// A gap at or above the chosen depth can hide the real common base or change the tie-break.
		if (missingDepth && missingDepth >= bestDepth)
			throw new IncompleteRecord('The cloud is missing part of a character’s revision history.');
		if (!best) return undefined;
		const base = await this.rev(record, best);
		if (!base) throw new IncompleteRecord('A common revision is missing or damaged.');
		return base;
	}

	private async make(
		record: string,
		parents: Rev[],
		body: unknown,
		conflicts: ConflictNote[]
	): Promise<Rev> {
		const deleted = body === undefined;
		const fields = {
			record,
			parents: parents.map((p) => p.id).sort(),
			deleted,
			body: deleted ? null : body,
			conflicts
		};
		const id = await revId(fields);
		const known = await this.cachedRevision(id);
		if (known) {
			if (!known.up && !this.state.pending.includes(id)) this.state.pending.push(id);
			return { ...known, body: fields.body };
		}
		const rev: Rev = {
			...fields,
			id,
			depth: 1 + Math.max(0, ...parents.map((p) => p.depth)),
			device: this.state.device,
			at: Date.now()
		};
		await this.cacheRevision({ ...rev, body: await this.flatten(rev.body) });
		this.state.pending.push(id);
		return rev;
	}

	private async merge(record: string, x: Rev, y: Rev): Promise<Rev> {
		const [a, b] = x.id > y.id ? [x, y] : [y, x];
		const base = await this.lca(record, a, b);
		const value = (r: Rev | undefined) => (r && !r.deleted ? r.body : undefined);
		const found: Conflict[] = [];
		const left = value(a);
		const right = value(b);
		// Neither unrelated histories nor a shared deletion provides a live base for blending two versions.
		const independent = (!base || base.deleted) && left !== undefined && right !== undefined;
		const content = (body: unknown) =>
			this.library.independentContent ? this.library.independentContent(body) : body;
		const independentConflict =
			independent && stableStringify(content(left)) !== stableStringify(content(right));
		let body = independent
			? left
			: merge3(value(base), left, right, this.library.policy, [], found);
		if (
			independentConflict ||
			(body !== undefined &&
				(this.library.check(body) !== 'ok' ||
					this.library.checkMerge?.(body, left, right) === false ||
					(body !== left && body !== right && !(await this.checkMergeArtwork(body)))))
		) {
			// Keep both versions whole when a field merge cannot preserve their intent.
			found.length = 0;
			found.push({ path: [], base: value(base), a: value(a), b: value(b) });
			body = value(a) ?? value(b);
		}
		// Notes merge three ways too: one the ancestor had that a side no longer has was settled there.
		const keys = (r: Rev | undefined) => new Set((r?.conflicts ?? []).map(noteKey));
		const [K0, KA, KB] = [keys(base), keys(a), keys(b)];
		const notes = new Map<string, ConflictNote>();
		for (const note of [
			...a.conflicts,
			...b.conflicts,
			...found.map((c) => ({ ...c, aRev: a.id, bRev: b.id }))
		]) {
			const key = noteKey(note);
			if (!(K0.has(key) && (!KA.has(key) || !KB.has(key)))) notes.set(key, note);
		}
		return this.make(record, [a, b], body, [...notes.values()]);
	}

	// ---- reconcile: one revision per character that includes every head and any local change ----

	/** Only a published head can establish shared history. Cached orphan revisions can outlive a failed first push. */
	private async hasSharedBaseline(base: Rev, seen: string[]) {
		const heads = new Set(seen);
		for (const device of Object.values(this.state.devices)) {
			const head = device.heads[base.record];
			if (head) heads.add(head);
		}
		if (heads.has(base.id)) return true;
		for (const id of (await this.cachedAncestry([base.id])).keys()) if (heads.has(id)) return true;
		// If a heads write landed but its response was lost, another device may already have built on it.
		for (const id of heads) {
			const head = await this.rev(base.record, id);
			if (head && (await this.lca(base.record, base, head))) return true;
		}
		return false;
	}

	private async reconcile(remoteHeads: Map<string, Set<string>>) {
		const state = this.state;
		const { bodies, deleted } = await this.library.read();
		const records = new Set([
			...remoteHeads.keys(),
			...Object.keys(state.records),
			...bodies.keys()
		]);
		for (const record of records) {
			if (!safeRecord.test(record) || this.failures.has(record)) continue;
			try {
				await this.reconcileRecord(
					record,
					remoteHeads.get(record) ?? [],
					bodies.get(record),
					deleted.get(record)
				);
			} catch (error) {
				if (!(error instanceof IncompleteRecord)) throw error;
				this.failures.set(record, error.message);
			}
		}
	}

	private async reconcileRecord(
		record: string,
		remoteHeads: Iterable<string>,
		local: unknown,
		deletion: string | undefined
	) {
		const state = this.state;
		let saved: RecordMeta | undefined = state.records[record];
		const empty: Baseline = { base: null, digest: null, conflicts: [] };
		const { applying, ...previous } = saved ?? empty;
		let baseline = previous;
		let meta = baseline;
		const candidates = new Map<string, Rev>();
		if (applying) {
			const { input, result } = applying;
			if ((await digestOf(local, result.conflicts)) === result.digest) {
				meta = result;
			} else {
				// The write may have been interrupted before applying, or a user edit may have followed it.
				// Reconcile the working copy from the pre-apply input and retain the proposed merge as a candidate.
				const staged = result.base && (await this.rev(record, result.base));
				if (!staged)
					throw new IncompleteRecord('An interrupted character revision is unavailable.');
				candidates.set(staged.id, staged);
				meta = input;
			}
		}
		const locallyDeleted = local === undefined && deletion !== undefined;
		let base = meta.base ? await this.rev(record, meta.base) : undefined;
		if (meta.base && !base)
			throw new IncompleteRecord('The previous character revision is unavailable.');
		if (
			locallyDeleted &&
			base &&
			!meta.shared &&
			!(await this.hasSharedBaseline(base, meta.seen ?? []))
		) {
			// A failed first upload can leave staged revisions, or even orphan files, without publishing a head.
			// The local delete in that case cancels the unpublished character for this destination.
			const pending = await Promise.all(state.pending.map((id) => this.cachedRevision(id)));
			const discarded = new Set(pending.flatMap((rev) => (rev?.record === record ? [rev.id] : [])));
			state.pending = state.pending.filter((id) => !discarded.has(id));
			delete state.records[record];
			saved = base = undefined;
			meta = baseline = empty;
			candidates.clear();
		}
		const seen = new Set(meta.seen ?? []);
		for (const id of remoteHeads) {
			if (seen.has(id)) continue;
			const rev = await this.rev(record, id);
			if (!rev)
				throw new IncompleteRecord(
					'A character in the cloud has an invalid or incomplete revision.'
				);
			candidates.set(id, rev);
		}
		if (base) candidates.set(base.id, base);
		let input = meta;
		const acknowledgesDeletion = locallyDeleted && !!base;
		const removed =
			acknowledgesDeletion && deletion !== meta.acknowledgedDeletion && base?.deleted === false;
		// check() repairs what it validates (it drops a damaged stowed look, for example). Compare and write against what
		// this device stores, so a repair is saved here once instead of uploading again on every sync.
		let stored = local;
		if (local !== undefined || removed) {
			const digest = await digestOf(local, meta.conflicts);
			if (digest !== meta.digest) {
				stored = structuredClone(local);
				if (!removed && (local === null || this.library.check(local) !== 'ok'))
					throw new IncompleteRecord('A character on this device has an invalid record.');
				const mine = await this.make(record, base ? [base] : [], local, meta.conflicts);
				candidates.set(mine.id, mine);
				input = { ...meta, base: mine.id, digest };
			}
		}
		let heads = [...candidates.values()];
		const dropped = new Set<string>();
		for (const x of heads)
			for (const y of heads)
				if (x !== y && !dropped.has(y.id) && (await this.isAncestor(record, x, y)))
					dropped.add(x.id);
		heads = heads.filter((h) => !dropped.has(h.id)).sort((p, q) => (p.id < q.id ? 1 : -1));
		if (!heads.length) return;
		let result = heads[0];
		for (const head of heads.slice(1)) result = await this.merge(record, result, head);
		const next = result.deleted ? undefined : result.body;
		const changed = stableStringify(next) !== stableStringify(stored);
		const art =
			next !== undefined && (changed || (result.up && result.id !== base?.id))
				? await this.download(this.library.refs(next))
				: new Map<string, Uint8Array>();
		if (!art)
			throw new IncompleteRecord('A character in the cloud has missing or damaged artwork.');
		// Every head was merged into the result, so each one is now an ancestor of the base.
		const pulledHeads = [...remoteHeads];
		const merged = pulledHeads.filter((id) => id !== result.id);
		const nextMeta = {
			base: result.id,
			digest: await digestOf(next, result.conflicts),
			conflicts: result.conflicts,
			...(meta.shared || acknowledgesDeletion || pulledHeads.length ? { shared: true } : {}),
			...(acknowledgesDeletion ? { acknowledgedDeletion: deletion } : {}),
			...(merged.length ? { seen: merged } : {})
		};
		if (changed) {
			if (local !== undefined && input.base && state.pending.includes(input.base)) {
				const displaced = await this.rev(record, input.base);
				if (displaced) await this.stageArt(displaced);
			}
			// Save both sides and the pending queue before the working copy can overwrite the local input.
			state.records[record] = {
				...baseline,
				applying: { input, result: nextMeta }
			};
			await this.save();
		}
		if (
			(changed || art.size) &&
			!(await this.library.apply(
				record,
				stored,
				next === undefined ? undefined : structuredClone(next),
				art,
				{
					expectedDeletion: deletion ?? null,
					restoresLocalDeletion: locallyDeleted && !base
				}
			))
		) {
			if (saved) state.records[record] = saved;
			else delete state.records[record];
			return; // busy or changed meanwhile: merge it next time
		}
		state.records[record] = nextMeta;
		if (changed || saved?.applying) await this.save();
	}

	private async checkMergeArtwork(body: unknown) {
		return (
			this.library.checkMergeArtwork?.(body, async () => {
				const art = await this.download(this.library.refs(body), true);
				if (!art)
					throw new IncompleteRecord('A character in the cloud has missing or damaged artwork.');
				return art;
			}) ?? true
		);
	}

	/** Verified artwork to store with an applied revision, or undefined when a required image is unavailable. */
	private async download(
		hashes: string[],
		includeLocal = false
	): Promise<Map<string, Uint8Array> | undefined> {
		const out = new Map<string, Uint8Array>();
		const missing: string[] = [];
		for await (const [hash, { local, staged }] of artworkReads(
			[...new Set(hashes)],
			async (hash) => {
				const local = await this.verifiedLocalArt(hash);
				const staged = local ? undefined : await this.verifiedStagedArt(hash);
				return { local, staged };
			}
		)) {
			if (local) {
				if (includeLocal) out.set(hash, local);
			} else if (staged) out.set(hash, staged);
			else missing.push(hash);
		}
		if (!missing.length) return out;
		await this.loadPacks();
		const index = this.packIndex();
		for await (const [hash, data] of artworkReads(missing, (hash) =>
			this.packedArt(hash, index.get(hash))
		)) {
			if (!data) return undefined;
			out.set(hash, data);
		}
		return out;
	}

	private async verifiedLocalArt(hash: string) {
		const bytes = await this.library.blob(hash);
		return bytes && (await this.library.verify(hash, bytes)) ? bytes : undefined;
	}

	private stagedArtKey(hash: string) {
		return `art:${this.state.device}:${hash}`;
	}

	private async verifiedStagedArt(hash: string) {
		if (!this.state.stagedArt) return undefined;
		const bytes = await this.store.get<Uint8Array>('objects', this.stagedArtKey(hash));
		return bytes && (await this.library.verify(hash, bytes)) ? bytes : undefined;
	}

	private async stageArt(revision: Rev) {
		const hashes = [...new Set(this.library.refs(revision.body))];
		if (!hashes.length) return;
		// Record the keys before storing any bytes so interrupted restores can still reclaim them.
		(this.state.stagedArt ??= {})[revision.id] = hashes;
		await this.save();
		for (const hash of hashes) {
			if (await this.verifiedStagedArt(hash)) continue;
			const bytes = await this.verifiedLocalArt(hash);
			if (bytes) await this.store.put('objects', this.stagedArtKey(hash), bytes);
		}
	}

	private async releaseStagedArt(pending = new Set(this.state.pending)) {
		const staged = this.state.stagedArt;
		if (!staged) return;
		const keep = new Set<string>();
		const released = new Set<string>();
		for (const [rev, hashes] of Object.entries(staged))
			for (const hash of hashes) (pending.has(rev) ? keep : released).add(hash);
		for (const hash of released)
			if (!keep.has(hash)) await this.store.del('objects', this.stagedArtKey(hash));
		for (const rev of Object.keys(staged)) if (!pending.has(rev)) delete staged[rev];
		if (!Object.keys(staged).length) delete this.state.stagedArt;
	}

	private packIndex() {
		const index = new Map<string, string[]>();
		for (const [pack, hashes] of Object.entries(this.state.packs)) {
			for (const hash of hashes) {
				if (!index.has(hash)) index.set(hash, []);
				index.get(hash)!.push(pack);
			}
		}
		return index;
	}

	private async readPack(pack: string) {
		const files = new Map<string, Uint8Array>();
		const bytes = await this.remote.get(`packs/${pack}.zip`);
		if (bytes && (await sha256(bytes)) === pack) {
			try {
				for (const [name, data] of await unzip(bytes)) files.set(name.replace(/\.png$/, ''), data);
			} catch {
				// The ZIP itself is unreadable. Try any other pack that carries the same artwork.
			}
		}
		return files;
	}

	private async packedArt(hash: string, packs: string[] = []) {
		for (const pack of packs) {
			let reading = this.art.get(pack);
			if (!reading) {
				reading = this.readPack(pack);
				this.art.set(pack, reading);
			}
			const files = await reading.catch((error: unknown) => {
				if (this.art.get(pack) === reading) this.art.delete(pack);
				throw error;
			});
			const data = files.get(hash);
			if (data && (await this.library.verify(hash, data))) return data;
		}
		return undefined;
	}

	/** Learn which artwork the cloud holds: packs this device has not seen yet, from their small hash lists. */
	private async loadPacks() {
		const listed = new Set<string>();
		for (const entry of await this.remote.list('packs/')) {
			const match = /^packs\/([0-9a-f]{64})\.json\.gz$/.exec(entry.path);
			if (!match) continue;
			listed.add(match[1]);
			if (this.state.packs[match[1]]) continue;
			const bytes = await this.remote.get(entry.path);
			if (!bytes) continue;
			try {
				const list = await unpackJson(bytes);
				if (Array.isArray(list) && list.every((h) => typeof h === 'string' && hex.test(h)))
					this.state.packs[match[1]] = list;
			} catch {
				// An unreadable list only hides that pack's artwork until it is written again.
			}
		}
		return listed;
	}

	// ---- push: artwork first, then items, then revisions, then this device's heads file ----

	private async pushAtomic(needsMarker: boolean) {
		const batch: UploadBatch = { files: [], revisions: [] };
		if (needsMarker) batch.files.push({ path: MARKER, bytes: this.formatMarker() });

		// Reconciliation may already have updated the local library. Keep that local baseline
		// and pending queue across reloads, with the remote bookkeeping from before the push.
		const before = this.state;
		const remoteObjects = new Set(this.remoteObjects);
		this.state = structuredClone(before);
		try {
			await this.push(batch);
			if (batch.files.length) {
				await this.store.put('kv', this.stateKey, { ...before, objects: [...remoteObjects] });
				await this.remote.commitBatch!(batch.files);
			}
		} catch (error) {
			this.state = before;
			this.remoteObjects = remoteObjects;
			throw error;
		}
		for (const rev of batch.revisions) await this.cacheRevision({ ...rev, up: true });
	}

	private async put(path: string, bytes: Uint8Array, batch?: UploadBatch) {
		if (batch) {
			batch.files.push({ path, bytes });
			return;
		}
		const entry = await this.remote.put(path, bytes);
		this.onTransfer?.('uploaded', ++this.uploaded);
		return entry;
	}

	private async pushedRevision(rev: Rev, batch?: UploadBatch) {
		if (batch) batch.revisions.push(rev);
		else await this.cacheRevision({ ...rev, up: true });
		this.state.pending = this.state.pending.filter((id) => id !== rev.id);
	}

	private async recoverMissingParents(pending: Map<string, Rev>, history: Set<string>) {
		const checked = new Set<string>();
		for (const rev of [...pending.values()]) {
			if (!rev.parents.length || this.failures.has(rev.record)) continue;
			const graph = await this.graph(rev.record);
			const parents = [...rev.parents];
			while (parents.length) {
				const id = parents.pop()!;
				if (checked.has(id)) continue;
				const published = graph.get(id);
				const cached = pending.get(id) ?? (published ? undefined : await this.cachedRevision(id));
				if (!published && cached?.record !== rev.record) continue;
				if (!published && cached && !pending.has(id)) {
					pending.set(id, cached);
					history.add(id);
				}
				checked.add(id);
				parents.push(...(published?.parents ?? cached?.parents ?? []));
			}
		}
	}

	private async push(batch?: UploadBatch) {
		const state = this.state;
		const pending = new Map<string, Rev>();
		const history = new Set<string>();
		if (state.verifying || state.pending.length) {
			const heads = new Set(
				Object.values(state.records).flatMap(({ base }) => (base ? [base] : []))
			);
			const roots = new Set<string>();
			for (const id of state.pending) {
				const rev = await this.cachedRevision(id);
				if (!rev) continue;
				pending.set(id, rev);
				const head = state.records[rev.record]?.base;
				if (head && head !== id) roots.add(head);
			}
			// Ancestors still connect the graph when their historical artwork has been removed.
			for (const rev of (await this.cachedAncestry(state.verifying ? heads : roots)).values()) {
				if (state.verifying) pending.set(rev.id, rev);
				if (pending.has(rev.id) && !heads.has(rev.id)) history.add(rev.id);
			}
			if (state.verifying) {
				const queued = new Set(state.pending);
				for (const rev of (await this.cachedAncestry(state.pending)).values()) {
					pending.set(rev.id, rev);
					if (!heads.has(rev.id) && (rev.up || !queued.has(rev.id))) history.add(rev.id);
				}
			}
		}
		if (pending.size) {
			if (!state.verifying) await this.recoverMissingParents(pending, history);
			const required = new Map<Rev, string[]>();
			const existing = new Set<string>();
			const optional = new Set<string>();
			const blocked = (rev: Rev) => this.failures.has(rev.record) && !history.has(rev.id);
			for (const rev of [...pending.values()].sort((a, b) => a.depth - b.depth)) {
				if (blocked(rev)) continue;
				try {
					const published =
						(batch || state.verifying) && (await this.graph(rev.record)).get(rev.id);
					if (published) {
						// Two teammates can make the same revision, or a ref update can succeed without a response.
						if (await this.readRevision(rev.record, rev.id, published.path)) existing.add(rev.id);
						else if (batch)
							throw new IncompleteRecord('A revision in the team library is damaged.');
					}
					const body = rev.deleted ? undefined : await this.expand(rev.body, rev.up);
					if (!rev.deleted && (body == null || this.library.check(body) !== 'ok'))
						throw new IncompleteRecord('A character on this device has an invalid record.');
					required.set(rev, rev.deleted ? [] : this.library.refs(body));
					for (const conflict of rev.conflicts)
						for (const hash of this.library.refs([conflict.a, conflict.b])) optional.add(hash);
				} catch (error) {
					if (!(error instanceof IncompleteRecord)) throw error;
					if (history.has(rev.id)) state.pending = state.pending.filter((id) => id !== rev.id);
					else this.failures.set(rev.record, error.message);
				}
			}
			const needed = new Set<string>();
			for (const [rev, hashes] of required)
				if (!blocked(rev)) for (const hash of hashes) needed.add(hash);
			const available = await this.uploadArt(needed, optional, batch);
			for (const [rev, hashes] of required)
				if (!history.has(rev.id) && !blocked(rev) && hashes.some((hash) => !available.has(hash)))
					this.failures.set(rev.record, 'A character is missing verified artwork.');

			if (!state.verifying && [...required.keys()].some((rev) => !blocked(rev))) {
				const listed = new Set<string>();
				for (const entry of await this.remote.list('objects/')) {
					const match = /^objects\/([0-9a-f]{64})\.json\.gz$/.exec(entry.path);
					if (match) listed.add(match[1]);
				}
				// A pending edit must not reuse a reference to a cloud file that was removed.
				for (const hash of this.remoteObjects)
					if (!listed.has(hash)) this.remoteObjects.delete(hash);
				if (batch) for (const hash of listed) this.remoteObjects.add(hash);
			}
			for (const rev of required.keys()) {
				if (blocked(rev)) continue;
				const refs = (rev.body as { manifest?: { items?: string[] } } | null)?.manifest?.items;
				const items = Array.isArray(refs) ? refs : [];
				for (const ref of items) {
					const hash = ref.slice(4);
					// The listing and earlier writes in this push let shared items be uploaded once.
					if (this.remoteObjects.has(hash)) continue;
					if (!state.verifying || (await this.remoteItem(hash)) === undefined)
						await this.put(
							`objects/${hash}.json.gz`,
							await packJson(await this.store.get('objects', hash)),
							batch
						);
					this.remoteObjects.add(hash);
				}
				if (!existing.has(rev.id)) {
					const { up: _up, ...file } = rev;
					await this.put(revisionPath(rev), await packJson(file), batch);
				}
				await this.pushedRevision(rev, batch);
				if (!batch) await this.save(); // An interrupted non-atomic push resumes here.
			}
		}
		if (!this.failures.size) state.verifying = false;
		const path = `devices/${state.device}.json`;
		const published = state.devices[path]?.heads;
		const heads: Record<string, string> = {};
		for (const [record, meta] of Object.entries(state.records)) {
			const head = this.failures.has(record) ? published?.[record] : meta.base;
			if (head) heads[record] = head;
		}
		if (stableStringify(published) !== stableStringify(heads)) {
			const entry = await this.put(
				path,
				enc.encode(JSON.stringify({ format: FORMAT, device: state.device, heads })),
				batch
			);
			// For a batch, the next snapshot supplies the ETag after the heads are published.
			state.devices[path] = { etag: entry?.etag, heads };
		}
		for (const [record, head] of Object.entries(heads))
			if (state.records[record]?.base === head) state.records[record].shared = true;
	}

	private async uploadArt(
		required: ReadonlySet<string>,
		optional: ReadonlySet<string>,
		upload?: UploadBatch
	) {
		const available = new Set<string>();
		if (!required.size && !optional.size) return available;
		const listed = await this.loadPacks();
		const index = this.packIndex();
		let batch: { name: string; data: Uint8Array }[] = [],
			size = 0;
		const flush = async () => {
			if (!batch.length) return;
			const bytes = await zip(batch);
			const name = await sha256(bytes);
			const list = batch.map((entry) => entry.name.slice(0, -4));
			await this.put(`packs/${name}.zip`, bytes, upload);
			await this.put(`packs/${name}.json.gz`, await packJson(list), upload);
			this.state.packs[name] = list;
			if (!upload) await this.save();
			batch = [];
			size = 0;
		};
		for await (const [hash, result] of artworkReads(
			[...new Set([...required, ...optional])],
			async (hash) => {
				const packs = index.get(hash);
				if (packs && (!required.has(hash) || (await this.packedArt(hash, packs))))
					return { remote: true };
				return {
					data: (await this.verifiedLocalArt(hash)) ?? (await this.verifiedStagedArt(hash))
				};
			}
		)) {
			if (result.remote) {
				available.add(hash);
				continue;
			}
			if (!result.data) continue;
			batch.push({ name: `${hash}.png`, data: result.data });
			available.add(hash);
			size += result.data.length;
			if (size >= PACK_LIMIT) await flush();
		}
		await flush();
		// A cached index can locate artwork even when that index is gone from the provider.
		// Rebuild it from the verified archive so a fresh device can find the same artwork.
		for (const [pack, reading] of this.art) {
			if (listed.has(pack)) continue;
			const files = await reading;
			if (!files.size) continue;
			const hashes = [...files.keys()].filter((hash) => hex.test(hash));
			if (hashes.length) {
				await this.put(`packs/${pack}.json.gz`, await packJson(hashes), upload);
				this.state.packs[pack] = hashes;
			}
		}
		return available;
	}
}

function setAt(body: unknown, path: (string | number)[], value: unknown): unknown {
	if (!path.length) return structuredClone(value);
	const copy = structuredClone(body) as Record<string, unknown>;
	let node: Record<string, unknown> | unknown[] = copy;
	for (let i = 0; i < path.length; i++) {
		const key = path[i];
		const last = i === path.length - 1;
		if (!node || typeof node !== 'object' || key === '__proto__') return invalidPath;
		if (Array.isArray(node)) {
			const index = node.findIndex((entry) => (entry as { id?: unknown })?.id === key);
			if (last) {
				if (value === undefined) {
					if (index >= 0) node.splice(index, 1);
				} else if (index >= 0) node[index] = structuredClone(value);
				else node.push(structuredClone(value));
				return copy;
			}
			node = node[index] as Record<string, unknown>;
		} else {
			if (last) {
				if (value === undefined) delete node[key];
				else node[key] = structuredClone(value);
				return copy;
			}
			if (!Object.hasOwn(node, key)) return invalidPath;
			node = node[key] as Record<string, unknown>;
		}
	}
	return copy;
}
