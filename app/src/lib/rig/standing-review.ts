import { stableStringify } from '../image/hash.ts';
import type { StoredProject } from '../store/project.ts';
import { hasAll } from './poses.ts';
import { DEFAULT_MOVE, type DirectionName, type RestView } from './rig.ts';
import { readStandingInput, type StandingInputStamp } from './standing-input.ts';

type StandingRecord = Pick<StoredProject, 'id' | 'manifest' | 'standingRevisions'>;

export interface StandingReviewBinding extends StandingInputStamp {
	readonly projectId: string;
	readonly direction: DirectionName;
}

export const STANDING_REVIEW_CHANGED =
	'The Standing input changed. Review the move again before continuing. Nothing was sent.';

/** Imports can have Standing artwork and its own measured pose before they have a rest view. */
export function implicitStandingView(
	{ rig, items }: StandingRecord['manifest'],
	direction: DirectionName
): RestView | undefined {
	const rest = rig.rest?.[direction];
	if (rest && !rest.registrationOnly) return rest;
	const layers = items.find((item) => item.id === rig.baseItem)?.layers;
	const image =
		layers?.length === 1 ? layers[0].cells?.[DEFAULT_MOVE]?.[direction]?.[0] : undefined;
	const standing = rig.animations.find((clip) => clip.id === DEFAULT_MOVE);
	const source = standing?.sources?.[direction];
	const points = source?.reference === image ? source?.measured?.[0] : undefined;
	return image ? { image, keypoints: hasAll(points) ? points! : [] } : undefined;
}

export function standingReviewBinding(
	project: StandingRecord,
	direction: DirectionName
): StandingReviewBinding | undefined {
	const { rig } = project.manifest;
	if (!rig.directions.some((facing) => facing.id === direction && !facing.mirrorOf)) return;
	const input = readStandingInput(project, direction);
	if (input.status === 'stale') return;
	const view = implicitStandingView(project.manifest, direction);
	if (!view) return;
	const stamp =
		input.status === 'ready'
			? input.stamp
			: {
					image: view.image,
					measurement: stableStringify({ cell: rig.cell, keypoints: view.keypoints }),
					revisionId: null
				};
	return { projectId: project.id, direction, ...stamp };
}

export function sameStandingReview(
	a: StandingReviewBinding | undefined,
	b: StandingReviewBinding | undefined
): boolean {
	return (
		a === b ||
		(!!a &&
			!!b &&
			a.projectId === b.projectId &&
			a.direction === b.direction &&
			a.image === b.image &&
			a.measurement === b.measurement &&
			a.revisionId === b.revisionId)
	);
}
