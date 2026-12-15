import { stableStringify } from '../image/hash.ts';
import { fromApi, hasAll } from './poses.ts';
import type { DirectionName, Keypoint, Rig, Sha256 } from './rig.ts';
import { flipSkeleton, type Skeleton } from './skeleton.ts';

type JointPosition = Pick<Keypoint, 'x' | 'y'>;
type JointEdit = Pick<Keypoint, 'label' | 'x' | 'y'>;
type StandingRig = Pick<Rig, 'cell' | 'directions' | 'rest'>;

/** A serializable override candidate. The measurement stamp is compared against the current rig on use. */
export interface StandingCorrectionDraft {
	readonly direction: DirectionName;
	readonly image: Sha256;
	readonly measurement: string;
	readonly edits: readonly Readonly<JointEdit>[];
}

function standingMeasurement(rig: StandingRig, direction: DirectionName, image: Sha256) {
	const facing = rig.directions.find((d) => d.id === direction);
	const rest = rig.rest?.[direction];
	if (!facing || facing.mirrorOf || !rest || rest.registrationOnly || rest.image !== image)
		return undefined;
	return hasAll(rest.keypoints) ? rest.keypoints : undefined;
}

const measurementStamp = (rig: StandingRig, keypoints: Keypoint[]) =>
	stableStringify({ cell: rig.cell, keypoints });

/** Use the hash of the standing artwork the editor actually opened. */
export function beginStandingCorrection(
	rig: StandingRig,
	direction: DirectionName,
	image: Sha256
): StandingCorrectionDraft | undefined {
	const measured = standingMeasurement(rig, direction, image);
	if (!measured) return undefined;
	return { direction, image, measurement: measurementStamp(rig, measured), edits: [] };
}

const normalized = (value: number) => Number.isFinite(value) && value >= 0 && value <= 1;

/** Revalidate against the latest rig before previewing or accepting the override. */
export function standingCorrectionKeypoints(
	rig: StandingRig,
	draft: StandingCorrectionDraft
): Keypoint[] | undefined {
	const measured = standingMeasurement(rig, draft.direction, draft.image);
	if (!measured || measurementStamp(rig, measured) !== draft.measurement) return undefined;

	const edits = new Map<string, JointPosition>();
	const labels = new Set(measured.map(({ label }) => label));
	for (const { label, x, y } of draft.edits) {
		if (!labels.has(label) || edits.has(label) || !normalized(x) || !normalized(y))
			return undefined;
		edits.set(label, { x, y });
	}
	return measured.map((point) => ({ ...point, ...edits.get(point.label) }));
}

/** Apply only the supplied axes. Returning to the measured position removes the edit. */
export function editStandingJoint(
	rig: StandingRig,
	draft: StandingCorrectionDraft,
	label: string,
	position: Partial<JointPosition>
): StandingCorrectionDraft | undefined {
	const current = standingCorrectionKeypoints(rig, draft)?.find((point) => point.label === label);
	const measured = rig.rest?.[draft.direction]?.keypoints.find((point) => point.label === label);
	if (!current || !measured) return undefined;
	const { x = current.x, y = current.y } = position;
	if (!normalized(x) || !normalized(y)) return undefined;
	if (x === current.x && y === current.y) return draft;

	const edits = draft.edits.filter((edit) => edit.label !== label);
	if (x !== measured.x || y !== measured.y) edits.push({ label, x, y });
	return { ...draft, edits };
}

/** Pixel-edge coordinates for display on the standing artwork or one of its derived mirrors. */
export function standingCorrectionSkeleton(
	rig: StandingRig,
	draft: StandingCorrectionDraft,
	direction: DirectionName
): Skeleton | undefined {
	const mirror = direction !== draft.direction;
	if (mirror && !rig.directions.some((d) => d.id === direction && d.mirrorOf === draft.direction))
		return undefined;
	const points = standingCorrectionKeypoints(rig, draft);
	if (!points) return undefined;
	const skeleton = fromApi(points, rig.cell);
	return mirror ? flipSkeleton(skeleton, rig.cell.w) : skeleton;
}
