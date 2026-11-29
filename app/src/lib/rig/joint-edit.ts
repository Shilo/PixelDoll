import { LocalizedError } from '../message.ts';
import type { StoredProject } from '../store/project.ts';
import { hasAll } from './poses.ts';
import {
	ANCHORS,
	cellKey,
	matchesStanding,
	type DirectionName,
	type Keypoint,
	type Rig
} from './rig.ts';
import { anchorsOf, flipSkeleton, parseSkeleton } from './skeleton.ts';

export type JointEdits = Partial<Record<DirectionName, Keypoint[]>>;

/** Include mirrored previews only when their drawn source has a complete standing pose. */
export function standingJointViews(rig: Rig) {
	return rig.directions.flatMap((direction) => {
		const source = direction.mirrorOf ?? direction.id;
		const rest = rig.rest?.[source];
		return rest && !rest.registrationOnly && hasAll(rest.keypoints)
			? [{ ...direction, source, rest }]
			: [];
	});
}

/** Preserve subpixel estimates on axes that were not edited and keep provider-specific hints. */
export function moveJoint(
	pose: Keypoint[],
	label: string,
	coordinates: { x: number; y: number }
): Keypoint[] {
	if (!Number.isFinite(coordinates.x) || !Number.isFinite(coordinates.y)) return pose;
	return pose.map((point) =>
		point.label === label
			? {
					...point,
					x: Math.max(0, Math.min(1, coordinates.x)),
					y: Math.max(0, Math.min(1, coordinates.y))
				}
			: point
	);
}

/** Correct only standing calibration and the static frames bound to its exact artwork. */
export function editStandingJoints(record: StoredProject, edits: JointEdits): StoredProject {
	const next = structuredClone(record);
	const { rig, items } = next.manifest;
	const body = items.find((item) => item.id === rig.baseItem)?.layers[0]?.cells;
	const views = standingJointViews(rig);
	for (const [direction, points] of Object.entries(edits)) {
		const view = views.find(({ id }) => id === direction);
		if (!view || view.mirrorOf || !hasAll(points))
			throw new LocalizedError('Review the standing joints and try again.', 'jointEditor.invalid');
		const before = view.rest.keypoints;
		// Only XY can be edited. Keep the original ordering, depth and draw-order hints.
		const corrected = before.map((point) => {
			const changed = points.find(({ label }) => label === point.label)!;
			return { ...point, x: changed.x, y: changed.y };
		});
		const moved = new Map(
			corrected
				.filter(({ x, y }, index) => x !== before[index].x || y !== before[index].y)
				.map(({ label, x, y }) => [label, { x, y }])
		);
		if (!moved.size) continue;
		view.rest.keypoints = corrected;

		const applyTo = (pose?: Keypoint[]) =>
			hasAll(pose) ? pose!.map((point) => ({ ...point, ...moved.get(point.label) })) : corrected;
		const skeleton = (pose: Keypoint[]) =>
			parseSkeleton(
				pose.map((point) => ({ ...point, z_index: point.z_index ?? 0 })),
				rig.cell.w,
				rig.cell.h
			);
		const original = skeleton(before);
		const revised = skeleton(corrected);
		for (const move of rig.animations) {
			if (!matchesStanding(rig, move, view.id, body?.[move.id]?.[view.id]?.[0])) continue;
			const clip = move.sources?.[view.id];
			if (clip && clip.route !== 'import') continue;
			// The fitted pose of an imported standing frame has no generation request to preserve.
			if (clip) {
				clip.keypoints = [applyTo(clip.keypoints?.[0])];
				clip.measured = [applyTo(clip.measured?.[0])];
			}
			for (const facing of views.filter(({ source }) => source === view.id)) {
				const key = cellKey(move.id, facing.id, 0);
				const previous =
					next.skeletons?.[key] ??
					(facing.mirrorOf ? flipSkeleton(original, rig.cell.w) : original);
				const positions = facing.mirrorOf ? flipSkeleton(revised, rig.cell.w) : revised;
				const pose = { ...positions, ...previous };
				for (const label of moved.keys()) {
					const { x, y } = positions[label];
					pose[label] = { ...positions[label], ...previous[label], x, y };
				}
				(next.skeletons ??= {})[key] = pose;
				const oldAnchors = anchorsOf(previous);
				const newAnchors = anchorsOf(pose);
				for (const anchor of ANCHORS) {
					const point = newAnchors[anchor]!;
					if (point[0] === oldAnchors[anchor]?.[0] && point[1] === oldAnchors[anchor]?.[1])
						continue;
					const track = ((rig.anchors ??= {})[anchor] ??= {});
					(track[move.id] ??= {})[facing.id] = [point];
				}
			}
		}
	}
	return next;
}
