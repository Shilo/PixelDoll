import { stableStringify } from '../image/hash.ts';
import {
	asLoaded,
	editIdleCharacter,
	IdleCharacterWorkError,
	withoutCharacters,
	type CharacterCheckpoint
} from '../store/db.ts';
import { supportedFormat } from '../store/manifest.ts';
import type { StoredProject } from '../store/project.ts';
import type { DirectionName } from './rig.ts';
import {
	applyStandingRevision,
	effectiveStandingCalibration,
	standingGuideUpdates,
	type StandingRevision,
	type StandingRevisionDraft,
	type StandingRevisionInput,
	type StandingRevisionResult
} from './standing-revision.ts';

export type StandingSaveResult =
	StandingRevisionResult | { readonly status: 'active-work' | 'overlap' };

function hasRetainedWork(record: StoredProject, records: unknown[]) {
	const projectIds = new Set([record.id]);
	return (
		Object.keys(record.moveReviews ?? {}).length > 0 ||
		Object.keys(record.stateGenerations ?? {}).length > 0 ||
		Object.keys(record.appearanceEdits ?? {}).length > 0 ||
		records.some((entry) => withoutCharacters(entry, projectIds))
	);
}

function standingInput(
	record: StoredProject,
	direction: DirectionName
): StandingRevisionInput | undefined {
	const { rig } = record.manifest;
	const image = rig.rest?.[direction]?.image;
	if (image)
		return {
			rig,
			target: { projectId: record.id, direction },
			image,
			current: record.standingRevisions?.[direction]
		};
}

function stageGuides(record: StoredProject, revision: StandingRevision) {
	const updates = standingGuideUpdates(record.manifest, record.skeletons, revision);
	if (!updates) return undefined;
	const { rig, items } = record.manifest;
	const body = items.find(({ id }) => id === rig.baseItem);
	const cells = body?.layers.find(({ id }) => id === 'main')?.cells;
	const source = revision.target.direction;
	const stamp = stableStringify({
		base: rig.baseItem,
		guides: updates
			.toSorted((a, b) => a.key.localeCompare(b.key))
			.map(({ key, clip, direction, anchors }) => ({
				key,
				sourceImage: cells?.[clip]?.[source]?.[0],
				displayImage: cells?.[clip]?.[direction]?.[0],
				skeleton: record.skeletons?.[key],
				anchors: anchors.map(({ anchor }) => [
					anchor,
					rig.anchors?.[anchor]?.[clip]?.[direction]?.[0]
				])
			}))
	});
	return { updates, stamp };
}

type StandingAcceptance = { readonly result: StandingSaveResult; readonly next?: StoredProject };

interface PreparedStandingSave {
	readonly status: 'ready';
	readonly id: string;
	readonly accept: (live: StoredProject | undefined, records: unknown[]) => StandingAcceptance;
}

/** Capture the binding, parent and guide inputs the draft was reviewed against. */
export function prepareStandingSave(
	baseline: StoredProject,
	draft: StandingRevisionDraft,
	commitId: string
): PreparedStandingSave | StandingSaveResult {
	const { id } = baseline;
	const { direction } = draft.target;
	if (draft.target.projectId !== id) return { status: 'conflict' };
	const input = standingInput(baseline, direction);
	if (!input) return { status: 'stale-binding' };
	const prepared = applyStandingRevision(input, draft, commitId);
	if (prepared.status !== 'applied') return prepared;
	const { revision } = prepared;
	const guides = stageGuides(baseline, revision);
	if (!guides) return { status: 'stale-binding' };
	const parentStamp = stableStringify(input.current);
	const revisionStamp = stableStringify(revision);
	const proposed: StandingRevisionDraft = {
		target: revision.target,
		parentId: revision.parentId,
		correction: {
			direction,
			image: revision.image,
			measurement: revision.measurement,
			edits: revision.after
		}
	};

	return {
		status: 'ready',
		id,
		accept(live, records) {
			if (!live || !supportedFormat(live.manifest?.format))
				return { result: { status: 'stale-binding' } };
			const current = standingInput(live, direction);
			if (!current) return { result: { status: 'stale-binding' } };
			if (
				stableStringify(current.current) === revisionStamp &&
				effectiveStandingCalibration(current)
			)
				return { result: prepared };

			const accepted = applyStandingRevision(current, proposed, commitId);
			if (accepted.status !== 'applied') return { result: accepted };
			if (stableStringify(current.current) !== parentStamp)
				return { result: { status: 'conflict' } };
			if (stageGuides(live, accepted.revision)?.stamp !== guides.stamp)
				return { result: { status: 'overlap' } };

			// Retained reviews can still publish work prepared against the earlier guides.
			if (hasRetainedWork(live, records)) return { result: { status: 'active-work' } };

			const next = structuredClone(live);
			(next.standingRevisions ??= {})[direction] = revision;
			for (const guide of guides.updates) {
				(next.skeletons ??= {})[guide.key] = guide.skeleton;
				for (const { anchor, point } of guide.anchors) {
					const tracks = ((next.manifest.rig.anchors ??= {})[anchor] ??= {});
					const track = ((tracks[guide.clip] ??= {})[guide.direction] ??= []);
					track[0] = point;
				}
			}
			next.savedAt = new Date().toISOString();
			return { result: prepared, next };
		}
	};
}

export type StandingSaveChange = {
	readonly before: StoredProject;
	readonly after: StoredProject;
	readonly blobs: ReadonlyMap<string, Blob>;
};

/** Check and stage the standing save with any paired artwork inside the idle character transaction. */
export async function publishStandingSave(
	prepared: PreparedStandingSave,
	options?: {
		checkpoint?: CharacterCheckpoint;
		onCommitted?: (change: StandingSaveChange) => void;
		artwork?: {
			blobs: Map<string, Blob>;
			merge: (live: StoredProject, staged: StoredProject) => void;
		};
	}
): Promise<StandingSaveResult> {
	const { id } = prepared;
	const { artwork, checkpoint } = options ?? {};
	let change: StandingSaveChange | undefined;
	let result: StandingSaveResult = { status: 'stale-binding' };
	try {
		await editIdleCharacter(
			id,
			'calibrate',
			(projects, records) => {
				const live = records.find((record) => record?.id === id) as StoredProject | undefined;
				const accepted = prepared.accept(live, records);
				result = accepted.result;
				if (!accepted.next || !live) {
					// An already-applied head alone cannot confirm an artwork write or draft checkpoint.
					if ((artwork || checkpoint) && result.status === 'applied')
						result = { status: 'conflict' };
					return false;
				}
				artwork?.merge(live, accepted.next);
				projects.put(accepted.next, id);
				if (options?.onCommitted)
					change = { before: live, after: accepted.next, blobs: artwork?.blobs ?? new Map() };
			},
			artwork?.blobs,
			false,
			checkpoint
		);
	} catch (error) {
		if (error instanceof IdleCharacterWorkError) return { status: 'active-work' };
		throw error;
	}
	if (change) options?.onCommitted?.(change);
	return result;
}

/** Save from the record the draft was reviewed against. Reuse the same fresh commit ID on retry. */
export async function saveStandingCalibration(
	baseline: StoredProject,
	draft: StandingRevisionDraft,
	commitId: string,
	checkpoint?: CharacterCheckpoint,
	onCommitted?: (change: StandingSaveChange) => void
): Promise<StandingSaveResult> {
	const prepared = prepareStandingSave(baseline, draft, commitId);
	return prepared.status === 'ready'
		? publishStandingSave(prepared, { checkpoint, onCommitted })
		: prepared;
}

/** Reverse the whole saved edit under the same work guard as forward publication. */
export async function restoreStandingSave(
	expected: StoredProject,
	replacement: StoredProject,
	blobs: Map<string, Blob>
): Promise<'applied' | 'conflict' | 'active-work'> {
	const { id } = expected;
	if (replacement.id !== id) return 'conflict';
	const version = stableStringify(asLoaded(expected));
	let result: 'applied' | 'conflict' | 'active-work' = 'conflict';
	try {
		await editIdleCharacter(
			id,
			'calibrate',
			(projects, records) => {
				const live = asLoaded(
					records.find((record) => record?.id === id) as StoredProject | undefined
				);
				if (!live || stableStringify(live) !== version) return false;
				if (hasRetainedWork(live, records)) {
					result = 'active-work';
					return false;
				}
				projects.put(replacement, id);
				result = 'applied';
			},
			blobs
		);
	} catch (error) {
		if (error instanceof IdleCharacterWorkError) return 'active-work';
		throw error;
	}
	return result;
}
