import type { Img } from '../image/png.ts';
import type { DirectionName } from '../rig/rig.ts';
import * as db from '../store/db.ts';
import type { StoredProject } from '../store/project.ts';

export interface EquipmentFrameDraftScope {
	projectId: string;
	itemId: string;
	clip: string;
	sourceFacing: DirectionName;
}

/** Logical cell index to edited native layer images, in source-facing coordinates. */
export type EquipmentFrameDraftEdits = ReadonlyMap<number, ReadonlyMap<string, Img>>;

export interface EquipmentFrameDraftRef {
	sessionId: string;
	revision: string;
}

export interface EquipmentFrameDraftInfo extends EquipmentFrameDraftRef {
	baselineStamp: string;
	updatedAt: number;
	cellIndices: number[];
}

export class EquipmentFrameDraftError extends Error {
	constructor(readonly code: 'conflict' | 'baseline' | 'project' | 'limit' | 'invalid') {
		super(`Equipment frame draft: ${code}`);
	}
}

interface StoredLayer {
	id: string;
	w: number;
	h: number;
	rgba: Blob;
}

interface StoredCell {
	cell: number;
	layers: StoredLayer[];
}

interface StoredDraft extends EquipmentFrameDraftRef {
	owner: string;
	baselineStamp: string;
	updatedAt: number;
	cells: StoredCell[];
}

interface DraftBucket {
	version: 1;
	drafts: StoredDraft[];
}

const maxDrafts = 8;
const maxBytes = 64 * 1024 * 1024;
let tabId: string | undefined;
const owner = () => (tabId ??= crypto.randomUUID());

function draftKey({ projectId, itemId, clip, sourceFacing }: EquipmentFrameDraftScope) {
	if (!projectId.startsWith('rig-')) throw new EquipmentFrameDraftError('project');
	// Dress side records participate in Delete local work and stay outside character archives. In an
	// opened backup the same db helpers use the workspace copy's isolated, in-memory records.
	return `dress-frame-editor:${JSON.stringify([projectId, itemId, clip, sourceFacing])}`;
}

function draftsOf(bucket: DraftBucket | undefined) {
	if (bucket === undefined) return [];
	if (bucket?.version !== 1 || !Array.isArray(bucket.drafts))
		throw new EquipmentFrameDraftError('invalid');
	return bucket.drafts;
}

function findDraft(drafts: StoredDraft[], { sessionId, revision }: EquipmentFrameDraftRef) {
	const draft = drafts.find((candidate) => candidate.sessionId === sessionId);
	if (!draft || draft.revision !== revision) throw new EquipmentFrameDraftError('conflict');
	return draft;
}

function draftInfo({ sessionId, revision, baselineStamp, updatedAt, cells }: StoredDraft) {
	return {
		sessionId,
		revision,
		baselineStamp,
		updatedAt,
		cellIndices: cells.map(({ cell }) => cell)
	};
}

function snapshotEdits(edits: EquipmentFrameDraftEdits) {
	if (!edits.size) throw new EquipmentFrameDraftError('invalid');
	let bytes = 0;
	return [...edits].map(([cell, parts]): StoredCell => {
		if (!Number.isSafeInteger(cell) || cell < 0 || !parts.size)
			throw new EquipmentFrameDraftError('invalid');
		const layers = [...parts].map(([id, { w, h, data }]): StoredLayer => {
			if (
				!id ||
				!Number.isSafeInteger(w) ||
				!Number.isSafeInteger(h) ||
				w < 1 ||
				h < 1 ||
				data.byteLength !== w * h * 4
			)
				throw new EquipmentFrameDraftError('invalid');
			bytes += data.byteLength;
			if (bytes > maxBytes) throw new EquipmentFrameDraftError('limit');
			// Blob snapshots the view's exact byte range and avoids expanding RGBA in debugging JSON.
			return { id, w, h, rgba: new Blob([new Uint8ClampedArray(data)]) };
		});
		return { cell, layers };
	});
}

async function updateDrafts(
	scope: EquipmentFrameDraftScope,
	change: (drafts: StoredDraft[]) => StoredDraft[],
	requireProject = true
) {
	const { projectId } = scope;
	return db.update<DraftBucket>(
		'projects',
		draftKey(scope),
		(previous, related) => {
			if (requireProject && related<StoredProject>(projectId)?.id !== projectId)
				throw new EquipmentFrameDraftError('project');
			return { version: 1, drafts: change(draftsOf(previous)) };
		},
		requireProject ? [projectId] : []
	);
}

function withDraft(drafts: StoredDraft[], draft: StoredDraft) {
	const next = [...drafts.filter(({ sessionId }) => sessionId !== draft.sessionId), draft];
	let bytes = 0;
	for (const entry of next)
		for (const cell of entry.cells) for (const layer of cell.layers) bytes += layer.rgba.size;
	if (next.length > maxDrafts || bytes > maxBytes) throw new EquipmentFrameDraftError('limit');
	return next;
}

/** Recoverable session metadata, most recent first. Opening a cell alone never claims a draft. */
export async function listEquipmentFrameDrafts(
	scope: EquipmentFrameDraftScope
): Promise<EquipmentFrameDraftInfo[]> {
	const bucket = await db.get<DraftBucket>('projects', draftKey(scope));
	return draftsOf(bucket)
		.map(draftInfo)
		.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Persist the first edits in a fresh session. Other tabs can keep drafts for the same source facing. */
export async function createEquipmentFrameDraft(
	scope: EquipmentFrameDraftScope,
	baselineStamp: string,
	edits: EquipmentFrameDraftEdits
) {
	const draft: StoredDraft = {
		sessionId: crypto.randomUUID(),
		revision: crypto.randomUUID(),
		owner: owner(),
		baselineStamp,
		updatedAt: Date.now(),
		cells: snapshotEdits(edits)
	};
	await updateDrafts(scope, (drafts) => withDraft(drafts, draft));
	return draftInfo(draft);
}

/** Replace the entire dirty-cell snapshot. Queue autosaves and retain the revision returned by each. */
export async function saveEquipmentFrameDraft(
	scope: EquipmentFrameDraftScope,
	ref: EquipmentFrameDraftRef,
	baselineStamp: string,
	edits: EquipmentFrameDraftEdits
) {
	const expected = { ...ref };
	const cells = snapshotEdits(edits);
	const revision = crypto.randomUUID();
	const bucket = await updateDrafts(scope, (drafts) => {
		const draft = findDraft(drafts, expected);
		if (draft.owner !== owner()) throw new EquipmentFrameDraftError('conflict');
		return withDraft(drafts, { ...draft, baselineStamp, revision, updatedAt: Date.now(), cells });
	});
	return draftInfo(findDraft(bucket.drafts, { sessionId: expected.sessionId, revision }));
}

/** Explicitly transfer a matching recovery session to this tab. A previous writer's revision becomes stale. */
export async function resumeEquipmentFrameDraft(
	scope: EquipmentFrameDraftScope,
	ref: EquipmentFrameDraftRef,
	baselineStamp: string
) {
	const target = { ...scope };
	const expected = { ...ref };
	const bucket = await db.get<DraftBucket>('projects', draftKey(target));
	const draft = findDraft(draftsOf(bucket), expected);
	if (draft.baselineStamp !== baselineStamp) throw new EquipmentFrameDraftError('baseline');
	const edits = new Map<number, Map<string, Img>>();
	for (const { cell, layers } of draft.cells) {
		const parts = new Map<string, Img>();
		for (const { id, w, h, rgba } of layers) {
			const data = new Uint8ClampedArray(await rgba.arrayBuffer());
			parts.set(id, { w, h, data });
		}
		edits.set(cell, parts);
	}
	const claimed = { ...draft, owner: owner(), revision: crypto.randomUUID() };
	await updateDrafts(target, (drafts) => {
		findDraft(drafts, expected);
		return withDraft(drafts, claimed);
	});
	return { draft: draftInfo(claimed), edits };
}

function withoutDraft(
	drafts: StoredDraft[],
	expected: EquipmentFrameDraftRef,
	requireOwner = false
) {
	const draft = findDraft(drafts, expected);
	if (requireOwner && draft.owner !== owner()) throw new EquipmentFrameDraftError('conflict');
	return drafts.filter(({ sessionId }) => sessionId !== expected.sessionId);
}

/** Consume the exact owned autosave beside the accepted item and its artwork. */
export function equipmentFrameCheckpoint(
	scope: EquipmentFrameDraftScope,
	ref: EquipmentFrameDraftRef
): db.CharacterCheckpoint {
	const expected = { ...ref };
	return {
		key: draftKey(scope),
		update: (record) =>
			({
				version: 1,
				drafts: withoutDraft(draftsOf(record as DraftBucket | undefined), expected, true)
			}) satisfies DraftBucket
	};
}

/** Clear exactly the saved revision for a no-op or explicit discard. An older autosave cannot resurrect it. */
export async function clearEquipmentFrameDraft(
	scope: EquipmentFrameDraftScope,
	ref: EquipmentFrameDraftRef
) {
	const expected = { ...ref };
	await updateDrafts(scope, (drafts) => withoutDraft(drafts, expected), false);
}
