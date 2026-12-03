import { layerFrame } from '../compose/compose.ts';
import { stableStringify } from '../image/hash.ts';
import { hasAll, LABELS } from '../rig/poses.ts';
import {
	DEFAULT_MOVE,
	matchesStanding,
	type AnimationJointObservation,
	type DirectionName,
	type Keypoint
} from '../rig/rig.ts';
import type { CellKey, Manifest } from '../store/manifest.ts';
import type { StoredProject } from '../store/project.ts';
import { isBodyGuideInvalidated, type BodyFitting } from './body-fit-record.ts';

export interface AnimationJointAddress {
	readonly clip: string;
	readonly direction: DirectionName;
	readonly cell: number;
}

export interface AnimationJointDraft {
	readonly projectId: string;
	readonly target: AnimationJointAddress;
	readonly image: AnimationJointObservation['image'];
	readonly binding: string;
	readonly parentId: string | null;
	readonly edits: AnimationJointObservation['edits'];
}

export type AnimationJointRecord = Pick<StoredProject, 'id' | 'manifest' | 'bodyFitting'>;

/** Resolve the saved observation used by selected-frame generation. Requested poses are separate. */
export function bodyFrameMeasurement(
	manifest: Manifest,
	fitting: BodyFitting | undefined,
	{ clip: id, direction, cell }: AnimationJointAddress
) {
	const { rig } = manifest;
	const clip = rig.animations.find((entry) => entry.id === id);
	if (!clip || !Number.isInteger(cell) || cell < 0 || cell >= clip.cells) return;
	const body = manifest.items.find((item) => item.id === rig.baseItem);
	if (body?.layers.length !== 1) return;
	const [layer] = body.layers;
	const image = layer.cells?.[id]?.[direction]?.[cell];
	if (!image) return;
	const key: CellKey = `${id}/${direction}/${cell}`;
	const denied = isBodyGuideInvalidated(manifest, fitting, key, 'pose', key);
	const source = clip.sources?.[direction];
	const points = source?.measured?.[cell];
	// Older edits can exist without a recorded denial. A one-cell State measures its reference image.
	const edited =
		!(clip.cells === 1 && source?.reference === image) &&
		body.frameEdits?.some(
			(edit) =>
				edit.anim === id &&
				edit.frames.some(
					(frame) =>
						frame.dir === direction &&
						frame.cell === cell &&
						frame.layers.some(({ before, after }) => before !== after && after === image)
				)
		);
	return {
		image,
		points: !denied && !edited && hasAll(points) ? points : undefined,
		denied,
		clip,
		layer,
		source
	};
}

function animationMeasurement(
	manifest: Manifest,
	fitting: BodyFitting | undefined,
	target: AnimationJointAddress
) {
	const frame = bodyFrameMeasurement(manifest, fitting, target);
	const { rig } = manifest;
	const { direction, cell } = target;
	const facing = rig.directions.find(({ id }) => id === direction);
	if (
		!frame?.points ||
		!facing ||
		facing.mirrorOf ||
		frame.clip.id === DEFAULT_MOVE ||
		(cell === 0 && frame.source?.motion === 'imported-rest') ||
		matchesStanding(rig, frame.clip, direction, frame.image)
	)
		return;
	const { image, points, source, layer, clip } = frame;
	const geometry = layerFrame(rig, layer);
	if (
		geometry.w !== rig.cell.w ||
		geometry.h !== rig.cell.h ||
		geometry.x !== rig.pivot.x ||
		geometry.y !== rig.pivot.y
	)
		return;
	const binding = stableStringify({
		address: [clip.id, direction, cell],
		cell: rig.cell,
		pivot: rig.pivot,
		view: rig.view,
		base: rig.baseItem,
		layer: layer.id,
		route: source?.route,
		reference: source?.reference,
		motion: source?.motion,
		provenance: source?.provenance,
		points
	});
	return { image, binding, points, head: clip.jointObservations?.[direction]?.[cell] };
}

type Measurement = NonNullable<ReturnType<typeof animationMeasurement>>;

export function applyJointPositions(
	points: readonly Keypoint[],
	edits: AnimationJointObservation['edits']
): Keypoint[] | undefined {
	if (!Array.isArray(edits) || edits.length > LABELS.length) return;
	const changes = new Map<string, Pick<Keypoint, 'x' | 'y'>>();
	for (const edit of edits) {
		if (
			!edit ||
			!LABELS.includes(edit.label) ||
			changes.has(edit.label) ||
			![edit.x, edit.y].every((value) => Number.isFinite(value) && value >= 0 && value <= 1)
		)
			return;
		changes.set(edit.label, { x: edit.x, y: edit.y });
	}
	return points.map((point) => ({ ...point, ...changes.get(point.label) }));
}

function acceptedPoints({ image, binding, points, head }: Measurement) {
	if (
		head?.version !== 1 ||
		typeof head.id !== 'string' ||
		!head.id ||
		(head.parentId !== null &&
			(typeof head.parentId !== 'string' || !head.parentId || head.parentId === head.id)) ||
		head.image !== image ||
		head.binding !== binding
	)
		return;
	return applyJointPositions(points, head.edits);
}

export function animationJointObservation(
	manifest: Manifest,
	fitting: BodyFitting | undefined,
	target: AnimationJointAddress
) {
	const measurement = animationMeasurement(manifest, fitting, target);
	if (!measurement?.head) return;
	const points = acceptedPoints(measurement);
	if (points) return { id: measurement.head.id, image: measurement.image, points };
}

/** Rebind an accepted correction after a lossless transform of both pixels and measurements. */
export function reframeAnimationJointObservation(
	before: Pick<AnimationJointRecord, 'manifest' | 'bodyFitting'>,
	after: Pick<AnimationJointRecord, 'manifest' | 'bodyFitting'>,
	target: AnimationJointAddress,
	transform: (points: Keypoint[]) => Keypoint[]
): AnimationJointObservation | undefined {
	const original = animationMeasurement(before.manifest, before.bodyFitting, target);
	if (!original?.head || !acceptedPoints(original)) return;
	const current = animationMeasurement(after.manifest, after.bodyFitting, target);
	const edits = transform([...original.head.edits]).map(({ label, x, y }) => ({ label, x, y }));
	if (!current || !applyJointPositions(current.points, edits))
		throw new Error('Could not carry the accepted joint correction into the adjusted frame.');
	return { ...original.head, image: current.image, binding: current.binding, edits };
}

export function animationJointDraft(record: AnimationJointRecord, target: AnimationJointAddress) {
	const current = animationMeasurement(record.manifest, record.bodyFitting, target);
	if (!current) return;
	const { image, binding, points, head } = current;
	const accepted = acceptedPoints(current);
	const draft: AnimationJointDraft = {
		projectId: record.id,
		target: { ...target },
		image,
		binding,
		parentId: typeof head?.id === 'string' ? head.id : null,
		edits: accepted && head ? structuredClone(head.edits) : []
	};
	return { draft, measured: points };
}

export const sameJointPosition = (a: Pick<Keypoint, 'x' | 'y'>, b: Pick<Keypoint, 'x' | 'y'>) =>
	a.x === b.x && a.y === b.y;

export function prepareAnimationJointObservation(
	baseline: AnimationJointRecord,
	final: AnimationJointRecord,
	draft: AnimationJointDraft,
	id: string
):
	| { status: 'applied'; observation: AnimationJointObservation }
	| { status: 'conflict' | 'stale-binding' | 'invalid-edit' | 'unchanged' } {
	if (draft.projectId !== baseline.id || draft.projectId !== final.id)
		return { status: 'conflict' };
	const before = animationMeasurement(baseline.manifest, baseline.bodyFitting, draft.target);
	const after = animationMeasurement(final.manifest, final.bodyFitting, draft.target);
	if (
		!before ||
		!after ||
		before.image !== draft.image ||
		after.image !== draft.image ||
		before.binding !== draft.binding ||
		after.binding !== draft.binding
	)
		return { status: 'stale-binding' };
	if (
		(before.head?.id ?? null) !== draft.parentId ||
		stableStringify(before.head) !== stableStringify(after.head)
	)
		return { status: 'conflict' };
	const points = applyJointPositions(after.points, draft.edits);
	if (!id || id === draft.parentId || !points) return { status: 'invalid-edit' };
	const previous = acceptedPoints(before) ?? before.points;
	if (points.every((point, i) => sameJointPosition(point, previous[i])))
		return { status: 'unchanged' };
	return {
		status: 'applied',
		observation: {
			version: 1,
			id,
			parentId: draft.parentId,
			image: after.image,
			binding: after.binding,
			edits: points.flatMap(({ label, x, y }, i) =>
				sameJointPosition({ x, y }, after.points[i]) ? [] : [{ label, x, y }]
			)
		}
	};
}
