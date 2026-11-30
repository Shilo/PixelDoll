import { isBodyGuideInvalidated } from '../frames/body-fit-record.ts';
import { bodyMoveReviewMatches, type BodyMoveReview } from '../frames/body-move-input.ts';
import { stableStringify } from '../image/hash.ts';
import { LocalizedError } from '../message.ts';
import type { CellKey } from '../store/manifest.ts';
import type { StoredProject } from '../store/project.ts';
import { hasAll } from './poses.ts';
import { DEFAULT_MOVE, type DirectionName, type RestView } from './rig.ts';
import { readStandingInput, type StandingInputStamp } from './standing-input.ts';

type StandingRecord = Pick<StoredProject, 'id' | 'manifest' | 'standingRevisions' | 'bodyFitting'>;

export interface StandingReviewBinding extends StandingInputStamp {
	readonly kind?: never;
	readonly projectId: string;
	readonly direction: DirectionName;
}

export interface EquipmentBodyGuide {
	readonly key: CellKey;
	readonly guide: 'pose' | 'skeleton';
	readonly source?: CellKey;
}

export interface EquipmentStandingReview {
	readonly kind: 'equipment';
	readonly projectId: string;
	readonly standing: string;
	readonly facings: Readonly<Partial<Record<DirectionName, StandingInputStamp>>>;
	readonly bodyGuides?: readonly EquipmentBodyGuide[];
}

export type RequestStandingReview =
	StandingReviewBinding | EquipmentStandingReview | BodyMoveReview;

export const STANDING_REVIEW_CHANGED =
	'The Standing input changed. Review the move again before continuing. Nothing was sent.';
export const ITEM_STANDING_REVIEW_CHANGED =
	'This character or item changed. Reopen it and review the attempt before generating.';
export const ITEM_STANDING_REVIEW_KEY = 'state.thisCharacterOrItemChangedReopenIt';

export class ItemStandingChangedError extends LocalizedError {
	constructor() {
		super(ITEM_STANDING_REVIEW_CHANGED, ITEM_STANDING_REVIEW_KEY);
	}
}

/** Imports can have Standing artwork and its own measured pose before they have a rest view. */
export function implicitStandingView(
	{ rig, items }: StandingRecord['manifest'],
	direction: DirectionName,
	clip: string = DEFAULT_MOVE
): RestView | undefined {
	const rest = rig.rest?.[direction];
	if (rest && !rest.registrationOnly) return rest;
	const layers = items.find((item) => item.id === rig.baseItem)?.layers;
	const image = layers?.length === 1 ? layers[0].cells?.[clip]?.[direction]?.[0] : undefined;
	const standing = rig.animations.find((entry) => entry.id === clip);
	const source = standing?.sources?.[direction];
	const points = source?.reference === image ? source?.measured?.[0] : undefined;
	return image ? { image, keypoints: hasAll(points) ? points! : [] } : undefined;
}

export function standingReviewBinding(
	project: StandingRecord,
	direction: DirectionName
): StandingReviewBinding | undefined {
	const stamp = standingReviewStamp(project, direction);
	return stamp && { projectId: project.id, direction, ...stamp };
}

export function standingReviewStamp(
	project: StandingRecord,
	direction: DirectionName,
	clip: string = DEFAULT_MOVE
): StandingInputStamp | undefined {
	const { rig } = project.manifest;
	if (!rig.directions.some((facing) => facing.id === direction && !facing.mirrorOf)) return;
	const input = readStandingInput(project, direction);
	if (input.status === 'stale') return;
	const view = implicitStandingView(project.manifest, direction, clip);
	if (!view) return;
	return input.status === 'ready'
		? input.stamp
		: {
				image: view.image,
				measurement: stableStringify({ cell: rig.cell, keypoints: view.keypoints }),
				revisionId: null
			};
}

export function sameStandingReview(
	a: RequestStandingReview | undefined,
	b: RequestStandingReview | undefined
): boolean {
	if (a?.kind || b?.kind) return a?.kind === b?.kind && stableStringify(a) === stableStringify(b);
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

export function equipmentBodyGuidesMatch(
	project: Pick<StandingRecord, 'manifest' | 'bodyFitting'>,
	guides: readonly EquipmentBodyGuide[]
) {
	return guides.every(
		({ key, guide, source }) =>
			!isBodyGuideInvalidated(project.manifest, project.bodyFitting, key, guide, source)
	);
}

export function matchesStandingReview(
	project: StandingRecord | undefined,
	review: RequestStandingReview
): boolean {
	if (!project || project.id !== review.projectId) return false;
	if (review.kind === 'body-frame') return bodyMoveReviewMatches(project, review);
	if (review.kind !== 'equipment')
		return sameStandingReview(review, standingReviewBinding(project, review.direction));
	if (typeof review.standing !== 'string' || !review.facings) return false;
	const directions = Object.keys(review.facings) as DirectionName[];
	return (
		(directions.length > 0 || !!review.bodyGuides?.length) &&
		(!review.bodyGuides || equipmentBodyGuidesMatch(project, review.bodyGuides)) &&
		directions.every((direction) => {
			const current = standingReviewStamp(project, direction, review.standing);
			return !!current && stableStringify(current) === stableStringify(review.facings[direction]);
		})
	);
}
