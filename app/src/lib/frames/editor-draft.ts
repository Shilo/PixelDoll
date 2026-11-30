import type { Img } from '../image/png.ts';
import { LABELS } from '../rig/poses.ts';
import { DIRECTIONS, type DirectionName } from '../rig/rig.ts';
import { prepareStandingRevision, type StandingRevisionDraft } from '../rig/standing-revision.ts';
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

export interface EquipmentFrameDraftSnapshot {
	edits: EquipmentFrameDraftEdits;
	standing?: StandingRevisionDraft;
}

export interface EquipmentFrameDraftRef {
	sessionId: string;
	revision: string;
}

export interface EquipmentFrameDraftInfo extends EquipmentFrameDraftRef {
	baselineStamp: string;
	updatedAt: number;
	cellIndices: number[];
}

export interface EquipmentFrameDraftSnapshotInfo extends EquipmentFrameDraftInfo {
	hasStanding: boolean;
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
	standing?: StandingRevisionDraft;
}

type DraftBucket =
	| { version: 1; drafts: Omit<StoredDraft, 'standing'>[] }
	| { version: 2; key: string; drafts: StoredDraft[] };

const maxDrafts = 8;
const maxBytes = 64 * 1024 * 1024;
const maxMeasurementLength = 16 * 1024;
const maxParentLength = 256;
let tabId: string | undefined;
const owner = () => (tabId ??= crypto.randomUUID());

function draftKey({ projectId, itemId, clip, sourceFacing }: EquipmentFrameDraftScope) {
	if (typeof projectId !== 'string' || !projectId.startsWith('rig-'))
		throw new EquipmentFrameDraftError('project');
	if (!validString(itemId) || !validString(clip) || !DIRECTIONS.includes(sourceFacing))
		throw new EquipmentFrameDraftError('invalid');
	// Dress side records participate in Delete local work and stay outside character archives. In an
	// opened backup the same db helpers use the workspace copy's isolated, in-memory records.
	return `dress-frame-editor:${JSON.stringify([projectId, itemId, clip, sourceFacing])}`;
}

function draftsOf(bucket: DraftBucket | undefined, scope: EquipmentFrameDraftScope, key: string) {
	if (bucket === undefined) return [];
	if (
		!bucket ||
		(bucket.version !== 1 && (bucket.version !== 2 || bucket.key !== key)) ||
		!Array.isArray(bucket.drafts)
	)
		throw new EquipmentFrameDraftError('invalid');
	if (bucket.drafts.length > maxDrafts) throw new EquipmentFrameDraftError('limit');
	const sessions = new Set<string>();
	const drafts = Array.from(bucket.drafts as StoredDraft[], (draft) => {
		if (
			!draft ||
			!validString(draft.sessionId) ||
			sessions.has(draft.sessionId) ||
			!validString(draft.revision) ||
			!validString(draft.owner) ||
			typeof draft.baselineStamp !== 'string' ||
			!Number.isFinite(draft.updatedAt) ||
			!Array.isArray(draft.cells) ||
			(draft.standing === undefined ? !draft.cells.length : bucket.version === 1)
		)
			throw new EquipmentFrameDraftError('invalid');
		sessions.add(draft.sessionId);
		return draft.standing === undefined
			? draft
			: { ...draft, standing: snapshotStanding(scope, draft.standing) };
	});
	checkBudget(drafts);
	return drafts;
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

const validString = (value: unknown): value is string =>
	typeof value === 'string' && value.length > 0;
const validCell = (cell: number) => Number.isSafeInteger(cell) && cell >= 0;
const validAxis = (value: number) => Number.isFinite(value) && value >= 0 && value <= 1;
const validImageSize = (w: number, h: number, length: number) =>
	Number.isSafeInteger(w) && Number.isSafeInteger(h) && w > 0 && h > 0 && length === w * h * 4;

function snapshotStanding(
	{ projectId, sourceFacing }: EquipmentFrameDraftScope,
	value: StandingRevisionDraft
): StandingRevisionDraft {
	const { target, parentId, correction } = value ?? {};
	if (
		!target ||
		!correction ||
		(parentId !== null && (!validString(parentId) || parentId.length > maxParentLength)) ||
		typeof correction.image !== 'string' ||
		!/^sha256:[0-9a-f]{64}$/.test(correction.image) ||
		!validString(correction.measurement) ||
		correction.measurement.length > maxMeasurementLength ||
		!Array.isArray(correction.edits) ||
		correction.edits.length > LABELS.length
	)
		throw new EquipmentFrameDraftError('invalid');
	if (
		target.projectId !== projectId ||
		target.direction !== sourceFacing ||
		correction.direction !== sourceFacing
	)
		throw new EquipmentFrameDraftError('baseline');
	const labels = new Set<string>();
	const edits = Array.from(correction.edits, (edit) => {
		if (
			!edit ||
			!LABELS.includes(edit.label) ||
			labels.has(edit.label) ||
			!validAxis(edit.x) ||
			!validAxis(edit.y)
		)
			throw new EquipmentFrameDraftError('invalid');
		const { label, x, y } = edit;
		labels.add(label);
		return { label, x, y };
	});
	return {
		target: { projectId, direction: sourceFacing },
		parentId,
		correction: {
			direction: sourceFacing,
			image: correction.image,
			measurement: correction.measurement,
			edits
		}
	};
}

function matchesStandingBaseline(draft: StandingRevisionDraft, baseline?: StandingRevisionDraft) {
	return (
		baseline?.target.projectId === draft.target.projectId &&
		baseline.target.direction === draft.target.direction &&
		baseline.parentId === draft.parentId &&
		baseline.correction.direction === draft.correction.direction &&
		baseline.correction.image === draft.correction.image &&
		baseline.correction.measurement === draft.correction.measurement
	);
}

function checkStandingBaseline(
	{ projectId, itemId, clip, sourceFacing }: EquipmentFrameDraftScope,
	draft: StandingRevisionDraft,
	project: StoredProject | undefined
) {
	if (!project) throw new EquipmentFrameDraftError('project');
	const { rig, items } = project.manifest;
	if (!items.some(({ id }) => id === itemId) || !rig.animations.some(({ id }) => id === clip))
		throw new EquipmentFrameDraftError('baseline');
	const image = rig.rest?.[sourceFacing]?.image;
	const baseline =
		image &&
		prepareStandingRevision({
			rig,
			target: { projectId, direction: sourceFacing },
			image,
			current: project.standingRevisions?.[sourceFacing]
		});
	if (!matchesStandingBaseline(draft, baseline)) throw new EquipmentFrameDraftError('baseline');
}

function snapshotEdits(edits: EquipmentFrameDraftEdits) {
	if (!(edits instanceof Map)) throw new EquipmentFrameDraftError('invalid');
	let bytes = 0;
	return [...edits].map(([cell, parts]): StoredCell => {
		if (!validCell(cell) || !(parts instanceof Map) || !parts.size)
			throw new EquipmentFrameDraftError('invalid');
		const layers = [...parts].map(([id, image]): StoredLayer => {
			const { w, h, data } = image ?? {};
			if (
				!validString(id) ||
				!(data instanceof Uint8ClampedArray) ||
				!validImageSize(w, h, data.byteLength)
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

function snapshotContents(
	scope: EquipmentFrameDraftScope,
	baselineStamp: string,
	snapshot: EquipmentFrameDraftSnapshot
) {
	if (!snapshot || typeof baselineStamp !== 'string') throw new EquipmentFrameDraftError('invalid');
	const { edits, standing } = snapshot;
	const standingCopy = standing === undefined ? undefined : snapshotStanding(scope, standing);
	const cells = snapshotEdits(edits);
	if (!cells.length && !standingCopy) throw new EquipmentFrameDraftError('invalid');
	return { baselineStamp, cells, standing: standingCopy };
}

function updateDrafts(
	scope: EquipmentFrameDraftScope,
	change: (drafts: StoredDraft[], project: StoredProject | undefined) => StoredDraft[],
	requireProject = true
) {
	const { projectId } = scope;
	const target = { ...scope };
	const key = draftKey(target);
	return db.update<DraftBucket>(
		'projects',
		key,
		(previous, related) => {
			const project = related<StoredProject>(projectId);
			if (requireProject && project?.id !== projectId)
				throw new EquipmentFrameDraftError('project');
			return { version: 2, key, drafts: change(draftsOf(previous, target, key), project) };
		},
		requireProject ? [projectId] : []
	);
}

function withDraft(drafts: StoredDraft[], draft: StoredDraft) {
	const next = [...drafts.filter(({ sessionId }) => sessionId !== draft.sessionId), draft];
	checkBudget(next);
	return next;
}

function checkBudget(drafts: StoredDraft[]) {
	if (drafts.length > maxDrafts) throw new EquipmentFrameDraftError('limit');
	let bytes = 0;
	for (const { cells, standing } of drafts) {
		if (standing) bytes += new TextEncoder().encode(JSON.stringify(standing)).byteLength;
		const indices = new Set<number>();
		for (const cell of cells) {
			if (
				!cell ||
				!validCell(cell.cell) ||
				indices.has(cell.cell) ||
				!Array.isArray(cell.layers) ||
				!cell.layers.length
			)
				throw new EquipmentFrameDraftError('invalid');
			indices.add(cell.cell);
			const layerIds = new Set<string>();
			for (const layer of cell.layers) {
				if (
					!layer ||
					!validString(layer.id) ||
					layerIds.has(layer.id) ||
					!(layer.rgba instanceof Blob) ||
					!validImageSize(layer.w, layer.h, layer.rgba.size)
				)
					throw new EquipmentFrameDraftError('invalid');
				layerIds.add(layer.id);
				bytes += layer.rgba.size;
				if (bytes > maxBytes) throw new EquipmentFrameDraftError('limit');
			}
		}
		if (bytes > maxBytes) throw new EquipmentFrameDraftError('limit');
	}
}

/** Recoverable session metadata, most recent first. Opening a cell alone never claims a draft. */
export async function listEquipmentFrameDrafts(
	scope: EquipmentFrameDraftScope
): Promise<EquipmentFrameDraftInfo[]> {
	return (await readDrafts(scope)).filter(({ standing }) => !standing).map(draftInfo);
}

export async function listEquipmentFrameDraftSnapshots(
	scope: EquipmentFrameDraftScope
): Promise<EquipmentFrameDraftSnapshotInfo[]> {
	return (await readDrafts(scope)).map((entry) => ({
		...draftInfo(entry),
		hasStanding: entry.standing !== undefined
	}));
}

async function readDrafts(scope: EquipmentFrameDraftScope) {
	const target = { ...scope };
	const key = draftKey(target);
	return draftsOf(await db.get<DraftBucket>('projects', key), target, key).sort(
		(a, b) => b.updatedAt - a.updatedAt
	);
}

/** Persist the first edits in a fresh session. Other tabs can keep drafts for the same source facing. */
export async function createEquipmentFrameDraft(
	scope: EquipmentFrameDraftScope,
	baselineStamp: string,
	edits: EquipmentFrameDraftEdits
) {
	return createEquipmentFrameDraftSnapshot(scope, baselineStamp, { edits });
}

/** Persist one editor session in its equipment source scope. */
export async function createEquipmentFrameDraftSnapshot(
	scope: EquipmentFrameDraftScope,
	baselineStamp: string,
	snapshot: EquipmentFrameDraftSnapshot
) {
	const target = { ...scope };
	const draft: StoredDraft = {
		...snapshotContents(target, baselineStamp, snapshot),
		sessionId: crypto.randomUUID(),
		revision: crypto.randomUUID(),
		owner: owner(),
		updatedAt: Date.now()
	};
	await updateDrafts(target, (drafts, project) => {
		if (draft.standing) checkStandingBaseline(target, draft.standing, project);
		return withDraft(drafts, draft);
	});
	return draftInfo(draft);
}

/** Replace the entire dirty-cell snapshot. Queue autosaves and retain the revision returned by each. */
export async function saveEquipmentFrameDraft(
	scope: EquipmentFrameDraftScope,
	ref: EquipmentFrameDraftRef,
	baselineStamp: string,
	edits: EquipmentFrameDraftEdits
) {
	return replaceDraft(scope, ref, baselineStamp, { edits }, false);
}

/** Replace both halves at once, using the revision returned by the previous write. */
export async function saveEquipmentFrameDraftSnapshot(
	scope: EquipmentFrameDraftScope,
	ref: EquipmentFrameDraftRef,
	baselineStamp: string,
	snapshot: EquipmentFrameDraftSnapshot
) {
	return replaceDraft(scope, ref, baselineStamp, snapshot, true);
}

async function replaceDraft(
	scope: EquipmentFrameDraftScope,
	ref: EquipmentFrameDraftRef,
	baselineStamp: string,
	snapshot: EquipmentFrameDraftSnapshot,
	allowStanding: boolean
) {
	const target = { ...scope };
	const expected = { ...ref };
	const contents = snapshotContents(target, baselineStamp, snapshot);
	const revision = crypto.randomUUID();
	const bucket = await updateDrafts(target, (drafts, project) => {
		const draft = findDraft(drafts, expected);
		if (draft.owner !== owner()) throw new EquipmentFrameDraftError('conflict');
		if (draft.standing && !allowStanding) throw new EquipmentFrameDraftError('baseline');
		if (contents.standing) checkStandingBaseline(target, contents.standing, project);
		return withDraft(drafts, { ...draft, ...contents, revision, updatedAt: Date.now() });
	});
	return draftInfo(findDraft(bucket.drafts, { sessionId: expected.sessionId, revision }));
}

/** Explicitly transfer a matching recovery session to this tab. A previous writer's revision becomes stale. */
export async function resumeEquipmentFrameDraft(
	scope: EquipmentFrameDraftScope,
	ref: EquipmentFrameDraftRef,
	baselineStamp: string
) {
	const { draft, edits } = await resumeEquipmentFrameDraftSnapshot(scope, ref, baselineStamp);
	return { draft, edits };
}

/** Claim and decode the entire snapshot. Pass the Standing baseline prepared for the open editor. */
export async function resumeEquipmentFrameDraftSnapshot(
	scope: EquipmentFrameDraftScope,
	ref: EquipmentFrameDraftRef,
	baselineStamp: string,
	standingBaseline?: StandingRevisionDraft
) {
	const target = { ...scope };
	const expected = { ...ref };
	const openStanding = standingBaseline && snapshotStanding(target, standingBaseline);
	const draft = findDraft(await readDrafts(target), expected);
	if (draft.baselineStamp !== baselineStamp) throw new EquipmentFrameDraftError('baseline');
	const { standing } = draft;
	if (standing && !matchesStandingBaseline(standing, openStanding))
		throw new EquipmentFrameDraftError('baseline');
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
	await updateDrafts(target, (drafts, project) => {
		findDraft(drafts, expected);
		if (standing) checkStandingBaseline(target, standing, project);
		return withDraft(drafts, claimed);
	});
	return { draft: draftInfo(claimed), edits, standing };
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
	const target = { ...scope };
	const key = draftKey(target);
	const expected = { ...ref };
	return {
		key,
		update: (record) =>
			({
				version: 2,
				key,
				drafts: withoutDraft(
					draftsOf(record as DraftBucket | undefined, target, key),
					expected,
					true
				)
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
