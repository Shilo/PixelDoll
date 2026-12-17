import { withoutDamagedStow } from '../compose/stow.ts';
import { sha256, stableStringify } from '../image/hash.ts';
import { LocalizedError } from '../message.ts';
import * as db from '../store/db.ts';
import type { StoredProject } from '../store/project.ts';
import type { UnifiedJointDraft } from './unified-joints.ts';
import type { UnifiedRasterEdit } from './unified-save.ts';

interface DraftSnapshot {
	edits: readonly UnifiedRasterEdit[];
	joints: Readonly<Record<string, unknown>>;
}

interface StoredDraft {
	session: string;
	revision: string;
	owner: string;
	binding: string;
	updatedAt: number;
	edits: (Omit<UnifiedRasterEdit, 'pieces'> & {
		pieces: { id: string; w: number; h: number; rgba: Blob }[];
	})[];
	joints: DraftSnapshot['joints'];
	preview?: Blob;
	previewSize?: { width: number; height: number };
}

interface Receipt {
	session: string;
	revision: string;
	publication: string;
}

interface DraftBucket {
	key: string;
	drafts: StoredDraft[];
	receipts: Receipt[];
}

type DraftRef = Pick<StoredDraft, 'session' | 'revision'>;

function editedJointLabel(joints: DraftSnapshot['joints']): string | undefined {
	const labels = new Set<string>();
	for (const value of Object.values(joints)) {
		const entry = value as UnifiedJointDraft | undefined;
		const edits =
			entry?.kind === 'standing'
				? entry.draft?.correction?.edits
				: entry?.kind === 'animation'
					? entry.draft?.edits
					: undefined;
		if (Array.isArray(edits)) {
			for (const edit of edits) if (typeof edit?.label === 'string') labels.add(edit.label);
		}
	}
	return labels.size === 1 ? labels.values().next().value : undefined;
}

const maxDraftBytes = 64 * 1024 * 1024;
const maxDrafts = 8;
const unavailable = () =>
	new LocalizedError('The saved editor draft has changed.', 'imageEditor.unified.draftConflict');
const tooLarge = () =>
	new LocalizedError(
		'This edit is too large to recover automatically.',
		'imageEditor.unified.draftLimit'
	);

function bucketOf(key: string, record: unknown): DraftBucket {
	if (record === undefined) return { key, drafts: [], receipts: [] };
	const bucket = record as DraftBucket;
	if (bucket?.key !== key || !Array.isArray(bucket.drafts) || !Array.isArray(bucket.receipts))
		throw unavailable();
	return bucket;
}

/** A recovery snapshot is only offered for the same accepted artwork and guides. A damaged stowed look counts as none, as
 *  loadProject leaves it out of the copy the editor opens while the stored record keeps it. */
export const unifiedDraftContent = (record: StoredProject) =>
	stableStringify([
		record.manifest.rig,
		record.manifest.items.map(({ exportId: _exportId, ...item }) => withoutDamagedStow(item)),
		record.bodyFitting,
		record.skeletons,
		record.standingRevisions
	]);

export const unifiedDraftBinding = (record: StoredProject) => sha256(unifiedDraftContent(record));

export function unifiedDraftStore(projectId: string) {
	// Keep this storage key so drafts made before the editor was renamed still reopen.
	const key = `dress-unified-frame-editor:${projectId}`;
	const owner = crypto.randomUUID();
	const lockPrefix = `${key}:owner:`;

	async function update(change: (bucket: DraftBucket) => DraftBucket) {
		return db.update<DraftBucket>(
			'projects',
			key,
			(previous, related) => {
				if (related<StoredProject>(projectId)?.id !== projectId) throw unavailable();
				return change(bucketOf(key, previous));
			},
			[projectId]
		);
	}

	function find(bucket: DraftBucket, ref: DraftRef, owned = true) {
		const draft = bucket.drafts.find(
			(draft) => draft.session === ref.session && draft.revision === ref.revision
		);
		if (!draft || (owned && draft.owner !== owner)) throw unavailable();
		return draft;
	}

	function replace(bucket: DraftBucket, draft: StoredDraft) {
		const drafts = [...bucket.drafts.filter(({ session }) => session !== draft.session), draft];
		let bytes = 0;
		for (const draft of drafts) {
			bytes += new TextEncoder().encode(stableStringify(draft.joints)).byteLength;
			for (const edit of draft.edits) for (const { rgba } of edit.pieces) bytes += rgba.size;
		}
		if (drafts.length > maxDrafts || bytes > maxDraftBytes) throw tooLarge();
		return { ...bucket, drafts };
	}

	async function remove(ref: DraftRef, owned: boolean) {
		await update((bucket) => {
			find(bucket, ref, owned);
			return {
				...bucket,
				drafts: bucket.drafts.filter(({ session }) => session !== ref.session)
			};
		});
	}

	return {
		/** Browser-managed presence disappears when an editor closes or its tab exits. */
		holdOwner(signal: AbortSignal) {
			const locks = navigator.locks;
			if (!locks || signal.aborted) return;
			void locks
				.request(
					lockPrefix + owner,
					{ signal },
					() =>
						new Promise<void>((release) => {
							if (signal.aborted) release();
							else signal.addEventListener('abort', () => release(), { once: true });
						})
				)
				.catch(() => {});
		},
		async liveOwners() {
			try {
				const live = await navigator.locks?.query();
				return (
					live?.held &&
					new Set(
						live.held
							.map(({ name }) => name ?? '')
							.filter((name) => name.startsWith(lockPrefix))
							.map((name) => name.slice(lockPrefix.length))
					)
				);
			} catch {
				return undefined;
			}
		},
		async list(binding: string) {
			const { drafts } = bucketOf(key, await db.get<DraftBucket>('projects', key));
			return drafts
				.sort((a, b) => b.updatedAt - a.updatedAt)
				.map(({ session, revision, owner, updatedAt, binding: saved, edits, joints, preview }) => ({
					session,
					revision,
					owner,
					updatedAt,
					stale: saved !== binding,
					hasPreview: !!preview,
					hasArtwork: edits.length > 0,
					hasJoints: Object.keys(joints).length > 0,
					jointLabel: editedJointLabel(joints),
					artworkClip: edits.every(({ clip }) => clip === edits[0]?.clip)
						? edits[0]?.clip
						: undefined,
					artworkFacing: edits.every(({ facing }) => facing === edits[0]?.facing)
						? edits[0]?.facing
						: undefined
				}));
		},
		async write(binding: string, snapshot: DraftSnapshot, expected?: DraftRef): Promise<DraftRef> {
			const draft: StoredDraft = {
				session: expected?.session ?? crypto.randomUUID(),
				revision: crypto.randomUUID(),
				owner,
				binding,
				updatedAt: Date.now(),
				joints: snapshot.joints,
				edits: snapshot.edits.map(({ pieces, ...address }) => ({
					...address,
					pieces: [...pieces].map(([id, { w, h, data }]) => ({
						id,
						w,
						h,
						rgba: new Blob([Uint8ClampedArray.from(data)])
					}))
				}))
			};
			await update((bucket) => {
				if (expected) find(bucket, expected);
				return replace(bucket, draft);
			});
			return { session: draft.session, revision: draft.revision };
		},
		async cachePreview(
			entry: DraftRef,
			{ png: preview, width, height }: { png: Blob; width: number; height: number }
		) {
			if (preview.size > 96 * 1024 || preview.type !== 'image/png') return;
			await update((bucket) => {
				const draft = find(bucket, entry);
				return {
					...bucket,
					drafts: bucket.drafts.map((record) =>
						record === draft ? { ...draft, preview, previewSize: { width, height } } : record
					)
				};
			});
		},
		async preview(entry: DraftRef) {
			const draft = find(bucketOf(key, await db.get('projects', key)), entry, false);
			if (!draft.preview) return null;
			return draft.previewSize ? { png: draft.preview, ...draft.previewSize } : draft.preview;
		},
		async resume(binding: string, expected: DraftRef) {
			const draft = find(bucketOf(key, await db.get('projects', key)), expected, false);
			if (draft.binding !== binding) throw unavailable();
			const edits = await Promise.all(
				draft.edits.map(async ({ pieces, ...address }): Promise<UnifiedRasterEdit> => ({
					...address,
					pieces: new Map(
						await Promise.all(
							pieces.map(async ({ id, w, h, rgba }) => {
								if (rgba.size !== w * h * 4) throw unavailable();
								return [
									id,
									{ w, h, data: new Uint8ClampedArray(await rgba.arrayBuffer()) }
								] as const;
							})
						)
					)
				}))
			);
			const revision = crypto.randomUUID();
			await update((bucket) =>
				replace(bucket, { ...find(bucket, expected, false), owner, revision })
			);
			return { edits, joints: draft.joints, ref: { session: draft.session, revision } };
		},
		async recoverable(ref: DraftRef, binding: string) {
			const [stored, project] = await Promise.all([
				db.get('projects', key),
				db.get<StoredProject>('projects', projectId)
			]);
			if (!project || (await unifiedDraftBinding(project)) !== binding) return false;
			const bucket = bucketOf(key, stored);
			return bucket.drafts.some(
				(draft) =>
					draft.session === ref.session && draft.revision === ref.revision && draft.owner === owner
			);
		},
		clear: (ref: DraftRef) => remove(ref, true),
		// A user-confirmed discard names the listed revision. A tab that resumed or replaced it wins.
		discard: (ref: DraftRef) => remove(ref, false),
		checkpoint(ref: DraftRef, publication: string) {
			const receipt = { ...ref, publication };
			const matches = (record: unknown) =>
				(record as DraftBucket | undefined)?.key === key &&
				bucketOf(key, record).receipts.some(
					(saved) =>
						saved.session === receipt.session &&
						saved.revision === receipt.revision &&
						saved.publication === receipt.publication
				);
			return {
				key,
				isApplied: (records: readonly unknown[]) => records.some(matches),
				async wasApplied() {
					return matches(await db.get('projects', key));
				},
				update(record: unknown) {
					const bucket = bucketOf(key, record);
					find(bucket, ref);
					return {
						...bucket,
						drafts: bucket.drafts.filter(({ session }) => session !== ref.session),
						receipts: [...bucket.receipts.slice(-31), receipt]
					};
				}
			} satisfies db.CharacterCheckpoint & {
				isApplied(records: readonly unknown[]): boolean;
				wasApplied(): Promise<boolean>;
			};
		}
	};
}
