import { stableStringify } from '../image/hash.ts';
import { editIdleCharacter, IdleCharacterWorkError, withoutCharacters } from '../store/db.ts';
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

/** Save from the record the draft was reviewed against. Reuse the same fresh commit ID on retry. */
export async function saveStandingCalibration(
	baseline: StoredProject,
	draft: StandingRevisionDraft,
	commitId: string
): Promise<StandingSaveResult> {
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

	let result: StandingSaveResult = { status: 'stale-binding' };
	try {
		await editIdleCharacter(id, 'calibrate', (projects, records) => {
			const live = records.find((record) => record?.id === id) as StoredProject | undefined;
			if (!live || !supportedFormat(live.manifest?.format)) return;
			const current = standingInput(live, direction);
			if (!current) return;
			if (
				stableStringify(current.current) === revisionStamp &&
				effectiveStandingCalibration(current)
			) {
				result = prepared;
				return;
			}

			const accepted = applyStandingRevision(current, proposed, commitId);
			if (accepted.status !== 'applied') {
				result = accepted;
				return;
			}
			if (stableStringify(current.current) !== parentStamp) {
				result = { status: 'conflict' };
				return;
			}
			if (stageGuides(live, accepted.revision)?.stamp !== guides.stamp) {
				result = { status: 'overlap' };
				return;
			}

			// Retained reviews can still publish work prepared against the earlier guides.
			const projectIds = new Set([id]);
			if (
				Object.keys(live.moveReviews ?? {}).length ||
				Object.keys(live.stateGenerations ?? {}).length ||
				Object.keys(live.appearanceEdits ?? {}).length ||
				records.some((record) => withoutCharacters(record, projectIds))
			) {
				result = { status: 'active-work' };
				return;
			}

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
			projects.put(next, id);
			result = prepared;
		});
	} catch (error) {
		if (error instanceof IdleCharacterWorkError) return { status: 'active-work' };
		throw error;
	}
	return result;
}
