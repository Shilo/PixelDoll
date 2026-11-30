import { stableStringify } from '../image/hash.ts';
import { hasAll } from '../rig/poses.ts';
import type { DirectionName, RestView } from '../rig/rig.ts';
import { lastPlaybackCell } from '../runtime/timeline.js';
import type { CellKey, Manifest } from '../store/manifest.ts';
import type { StoredProject } from '../store/project.ts';
import { isBodyGuideInvalidated, type BodyFitting } from './body-fit-record.ts';

export type BodyMoveSelection = { clip: string; cell?: number };
export type BodyMoveView = RestView & { guideInvalidated?: true };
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
	if (!clip || cell === undefined || !Number.isInteger(cell) || cell < 0 || cell >= clip.cells)
		return;
	const body = manifest.items.find((item) => item.id === manifest.rig.baseItem);
	const layers = body?.layers;
	if (layers?.length !== 1) return;
	const image = layers[0].cells?.[clip.id]?.[direction]?.[cell];
	if (!image) return;

	const key: CellKey = `${clip.id}/${direction}/${cell}`;
	if (isBodyGuideInvalidated(manifest, fitting, key, 'pose', key))
		return { image, keypoints: [], guideInvalidated: true };

	const source = clip.sources?.[direction];
	const keypoints = source?.measured?.[cell];
	// Older edits can exist without an explicit denial. A one-cell State measures its reference image.
	const measuredHere = clip.cells === 1 && source?.reference === image;
	const edited =
		!measuredHere &&
		body?.frameEdits?.some(
			(edit) =>
				edit.anim === clip.id &&
				edit.frames.some(
					(frame) =>
						frame.dir === direction &&
						frame.cell === cell &&
						frame.layers.some(({ before, after }) => before !== after && after === image)
				)
		);
	return { image, keypoints: !edited && hasAll(keypoints) ? keypoints! : [] };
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
