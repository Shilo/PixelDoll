import { LABELS } from './poses.ts';
import type { Manifest } from '../store/manifest.ts';
import { ANCHORS, cellKey, matchesStanding, type DirectionName, type Sha256 } from './rig.ts';
import { anchorsOf, flipSkeleton, parseSkeleton, type Skeleton } from './skeleton.ts';
import {
	beginStandingCorrection,
	standingCorrectionKeypoints,
	type StandingCorrectionDraft
} from './standing-correction.ts';

type JointEdits = StandingCorrectionDraft['edits'];

export interface StandingRevisionTarget {
	readonly projectId: string;
	readonly direction: DirectionName;
}

/** One head per drawn facing. Keep the original measurement on the rig and only one step here. */
export interface StandingRevision {
	readonly version: 1;
	readonly id: string;
	readonly parentId: string | null;
	readonly target: StandingRevisionTarget;
	readonly image: Sha256;
	readonly measurement: string;
	readonly before: JointEdits;
	readonly after: JointEdits;
}

export interface StandingRevisionInput {
	readonly rig: Parameters<typeof beginStandingCorrection>[0];
	readonly target: StandingRevisionTarget;
	/** Hash of the currently resolved standing artwork for this address. */
	readonly image: Sha256;
	/** Read the head for this exact address, including heads with no remaining overrides. */
	readonly current?: StandingRevision;
}

export interface StandingRevisionDraft {
	readonly target: StandingRevisionTarget;
	readonly parentId: string | null;
	readonly correction: StandingCorrectionDraft;
}

const sameTarget = (a: StandingRevisionTarget | null | undefined, b: StandingRevisionTarget) =>
	a?.projectId === b.projectId && a?.direction === b.direction;

const copyEdits = (edits: JointEdits): JointEdits =>
	edits.map(({ label, x, y }) => ({ label, x, y }));

function validatedPoints(rig: StandingRevisionInput['rig'], correction: StandingCorrectionDraft) {
	const { edits } = correction;
	if (
		!Array.isArray(edits) ||
		edits.length > LABELS.length ||
		edits.some((edit) => !edit || typeof edit !== 'object')
	)
		return undefined;
	return standingCorrectionKeypoints(rig, correction);
}

function resolveStanding(input: StandingRevisionInput) {
	const { rig, target, image, current } = input;
	const measurement = beginStandingCorrection(rig, target.direction, image);
	if (!measurement) return undefined;
	if (
		current !== undefined &&
		(!current ||
			current.version !== 1 ||
			typeof current.id !== 'string' ||
			!current.id ||
			!sameTarget(current.target, target) ||
			current.image !== image ||
			current.measurement !== measurement.measurement)
	)
		return undefined;
	const correction = current ? { ...measurement, edits: current.after } : measurement;
	const points = validatedPoints(rig, correction);
	if (!points) return undefined;
	return { correction, points, revisionId: current?.id ?? null };
}

/** For previews and future requests. Include image, measurement and revisionId in input checks. */
export function effectiveStandingCalibration(input: StandingRevisionInput) {
	const resolved = resolveStanding(input);
	if (!resolved) return undefined;
	const { correction, points, revisionId } = resolved;
	return { image: correction.image, measurement: correction.measurement, revisionId, points };
}

/** Edit the returned correction with editStandingJoint and carry the captured parent into Save. */
export function prepareStandingRevision(
	input: StandingRevisionInput
): StandingRevisionDraft | undefined {
	const resolved = resolveStanding(input);
	if (!resolved) return undefined;
	const { correction, revisionId } = resolved;
	return {
		target: { ...input.target },
		parentId: revisionId,
		correction: { ...correction, edits: copyEdits(correction.edits) }
	};
}

export type StandingRevisionResult =
	| { readonly status: 'applied'; readonly revision: StandingRevision }
	| { readonly status: 'conflict' | 'stale-binding' | 'invalid-edit' | 'unchanged' };

/** Pass freshly read inputs at publication. The caller supplies a fresh ID and stores the result atomically. */
export function applyStandingRevision(
	input: StandingRevisionInput,
	draft: StandingRevisionDraft,
	id: string
): StandingRevisionResult {
	const { target, current, rig } = input;
	if (!sameTarget(target, draft.target) || (current?.id ?? null) !== draft.parentId)
		return { status: 'conflict' };
	const resolved = resolveStanding(input);
	if (!resolved) return { status: 'stale-binding' };
	const { correction, points } = resolved;
	const edited = draft.correction;
	if (
		edited.direction !== correction.direction ||
		edited.image !== correction.image ||
		edited.measurement !== correction.measurement
	)
		return { status: 'stale-binding' };

	const after = validatedPoints(rig, edited);
	if (!id || id === draft.parentId || !after) return { status: 'invalid-edit' };
	if (after.every(({ x, y }, i) => x === points[i].x && y === points[i].y))
		return { status: 'unchanged' };

	// Validation fixes the order to that of the provider points. Store only deviations.
	const measured = rig.rest![target.direction]!.keypoints;
	return {
		status: 'applied',
		revision: {
			version: 1,
			id,
			parentId: draft.parentId,
			target: { ...target },
			image: correction.image,
			measurement: correction.measurement,
			before: copyEdits(correction.edits),
			after: after.flatMap(({ label, x, y }, i) =>
				x === measured[i].x && y === measured[i].y ? [] : [{ label, x, y }]
			)
		}
	};
}

/** Stage current guides for static artwork bound to this standing reference. Generated poses stay historical. */
export function standingGuideUpdates(
	manifest: Pick<Manifest, 'rig' | 'items'>,
	skeletons: Readonly<Record<string, Skeleton>> | undefined,
	revision: StandingRevision
) {
	const { rig, items } = manifest;
	const { direction } = revision.target;
	const input = { rig, target: revision.target, image: revision.image };
	const before = effectiveStandingCalibration({
		...input,
		current: { ...revision, after: revision.before }
	});
	const after = effectiveStandingCalibration({ ...input, current: revision });
	if (!before || !after) return undefined;
	const body = items.find(({ id }) => id === rig.baseItem);
	const layer = body?.layers.find(({ id }) => id === 'main');
	const facings = rig.directions.filter(
		({ id, mirrorOf }) => id === direction || mirrorOf === direction
	);
	const { w, h } = rig.cell;
	const asSkeleton = (points: typeof before.points) =>
		parseSkeleton(
			points.map((p) => ({ ...p, z_index: p.z_index ?? 0 })),
			w,
			h
		);
	const original = asSkeleton(before.points);
	const revised = asSkeleton(after.points);
	return rig.animations.flatMap((clip) => {
		const rows = layer?.cells?.[clip.id];
		const source = clip.sources?.[direction];
		if (
			(source && source.route !== 'import') ||
			!matchesStanding(rig, clip, direction, rows?.[direction]?.[0])
		)
			return [];
		return facings.flatMap(({ id, mirrorOf }) => {
			if (mirrorOf && (clip.sources?.[id] || (rows?.[id] && !rows[id]?.[0]))) return [];
			const key = cellKey(clip.id, id, 0);
			const from = mirrorOf ? flipSkeleton(original, w) : original;
			const to = mirrorOf ? flipSkeleton(revised, w) : revised;
			const previous = skeletons?.[key] ?? from;
			const next = { ...previous };
			for (const label of LABELS) {
				const { x, y } = to[label];
				const old = from[label];
				if (x === old.x && y === old.y) continue;
				const point = previous[label] ?? old;
				next[label] = { ...point, x: x === old.x ? point.x : x, y: y === old.y ? point.y : y };
			}
			const oldAnchors = anchorsOf(previous);
			const newAnchors = anchorsOf(next);
			return [
				{
					key,
					clip: clip.id,
					direction: id,
					skeleton: next,
					anchors: ANCHORS.flatMap((anchor) => {
						const point = newAnchors[anchor];
						const old = oldAnchors[anchor];
						return point && (point[0] !== old?.[0] || point[1] !== old?.[1])
							? [{ anchor, point }]
							: [];
					})
				}
			];
		});
	});
}
