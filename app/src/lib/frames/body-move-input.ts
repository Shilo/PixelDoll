import { stableStringify } from '../image/hash.ts';
import type { DirectionName, RestView } from '../rig/rig.ts';
import { lastPlaybackCell } from '../runtime/timeline.js';
import type { Manifest } from '../store/manifest.ts';
import type { StoredProject } from '../store/project.ts';
import { animationJointObservation, bodyFrameMeasurement } from './animation-joints.ts';
import type { BodyFitting } from './body-fit-record.ts';

export type BodyMoveSelection = { clip: string; cell?: number };
export type BodyMoveView = RestView & { guideInvalidated?: true; jointObservationId?: string };
type BodyMoveRecord = Pick<StoredProject, 'id' | 'manifest' | 'bodyFitting'>;

export const bodyMoveGeometry = ({ rig }: Manifest) =>
	stableStringify([rig.cell, rig.pivot, rig.directions, rig.view]);

export function selectedBodyMoveFrame({ rig }: Manifest, selection: BodyMoveSelection) {
	const clip = rig.animations.find((entry) => entry.id === selection.clip);
	return { clip, cell: selection.cell ?? (clip && lastPlaybackCell(clip)) };
}

export function bodyMoveView(
	manifest: Manifest,
	fitting: BodyFitting | undefined,
	{ clip, cell }: ReturnType<typeof selectedBodyMoveFrame>,
	direction: DirectionName
): BodyMoveView | undefined {
	if (!clip || cell === undefined) return;
	const target = { clip: clip.id, direction, cell };
	const frame = bodyFrameMeasurement(manifest, fitting, target);
	if (!frame) return;
	const { image, denied, points } = frame;
	if (denied) return { image, keypoints: [], guideInvalidated: true };
	const correction =
		frame.clip.jointObservations?.[direction]?.[cell] &&
		animationJointObservation(manifest, fitting, target);
	if (correction) return { image, keypoints: correction.points, jointObservationId: correction.id };
	return { image, keypoints: points ?? [] };
}

/** The saved frame input used by one view of a queued generation request. */
export interface BodyMoveReview {
	readonly kind: 'body-frame';
	readonly projectId: string;
	readonly selection: BodyMoveSelection;
	readonly direction: DirectionName;
	readonly cell: number;
	readonly geometry: string;
	readonly view: BodyMoveView;
}

export function bodyMoveReviewBinding(
	record: BodyMoveRecord,
	selection: BodyMoveSelection,
	direction: DirectionName
): BodyMoveReview | undefined {
	const { id, manifest, bodyFitting } = record;
	const frame = selectedBodyMoveFrame(manifest, selection);
	const view = bodyMoveView(manifest, bodyFitting, frame, direction);
	if (frame.cell === undefined || !view) return;
	return {
		kind: 'body-frame',
		projectId: id,
		selection: { clip: selection.clip, cell: selection.cell },
		direction,
		cell: frame.cell,
		geometry: bodyMoveGeometry(manifest),
		view
	};
}

export function bodyMoveReviewMatches(record: BodyMoveRecord, review: BodyMoveReview): boolean {
	if (!review.selection || typeof review.selection.clip !== 'string') return false;
	const current = bodyMoveReviewBinding(record, review.selection, review.direction);
	return !!current && stableStringify(current) === stableStringify(review);
}
