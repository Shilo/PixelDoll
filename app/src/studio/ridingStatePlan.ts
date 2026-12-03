import { stableStringify } from '../lib/image/hash.ts';
import { authoredPoses, fromApi, hasAll, toApi } from '../lib/rig/poses.ts';
import { DEFAULT_MOVE, matchesStanding, type Keypoint, type Rig } from '../lib/rig/rig.ts';
import { readStandingInput } from '../lib/rig/standing-input.ts';
import type { StoredProject } from '../lib/store/project.ts';
import { artFacing } from '../lib/rig/sideFacing.ts';
import type { StateGenerationSource, StateSourceFrame } from './stateGenerationSource.ts';
import { ridingStateCost, type StateGenerationPlan } from './stateGenerationPlan.ts';

type RidingRecord = Pick<StoredProject, 'id' | 'standingRevisions'> & {
	manifest: Pick<StoredProject['manifest'], 'rig'>;
};

function standingCell(rig: Rig, frame: StateSourceFrame) {
	if (
		frame.clip !== DEFAULT_MOVE ||
		frame.frame !== 0 ||
		(rig.template && rig.template !== 'mannequin')
	)
		return;
	const standing = rig.animations.find(({ id }) => id === DEFAULT_MOVE);
	if (standing?.cells === 1 && standing.frames[0]?.cell === 0) return standing;
}

/** The guided route works from Standing even when it has yet to have any joints fitted. */
export const canGuideRidingState = (rig: Rig, frame: StateSourceFrame) =>
	!!standingCell(rig, frame);

export function ridingStateJoints(
	record: RidingRecord,
	frame: StateSourceFrame,
	source: StateGenerationSource
) {
	const { rig } = record.manifest;
	const standing = standingCell(rig, frame);
	if (!standing) return;
	type View = StateGenerationSource['views'][number];
	const missing: (View & { measure: View['hash'] })[] = [];
	const fitted: (View & { joints: Keypoint[] })[] = [];
	// A partial quote still approves the exact fitted joints and the artwork each estimate will use.
	const bindings = [];
	for (const view of source.views) {
		const { direction, hash } = view;
		const rest = rig.rest?.[direction];
		const saved = standing.sources?.[direction];
		const measured = saved?.reference === hash ? saved.measured?.[0] : undefined;
		// Garment color preparation preserves the original pose through the saved Standing binding.
		const original =
			rest &&
			!rest.registrationOnly &&
			(rest.image === hash || (!view.edited && matchesStanding(rig, standing, direction, hash)))
				? rest
				: undefined;
		// Explicit generated clip poses and measurements on distinct artwork remain bound to that artwork.
		const calibration =
			original && (!saved || saved.route === 'import')
				? readStandingInput(record, direction)
				: undefined;
		if (calibration?.status === 'stale') return;
		const standingInput = calibration?.status === 'ready' ? calibration : undefined;
		const joints = standingInput?.stamp.revisionId
			? standingInput.points
			: hasAll(measured)
				? measured
				: (standingInput?.points ?? original?.keypoints);
		if (joints && hasAll(joints)) {
			fitted.push({ ...view, joints });
			bindings.push({ direction, hash, joints, standing: standingInput?.stamp });
		} else {
			const measure = original?.image ?? hash;
			missing.push({ ...view, measure });
			bindings.push({ direction, hash, measure });
		}
	}
	return { fitted, missing, binding: stableStringify({ view: rig.view, bindings }) };
}

/** Only guide a Standing cell when its joints describe that exact saved art. */
export function ridingStatePlan(
	record: RidingRecord,
	frame: StateSourceFrame,
	source: StateGenerationSource
): Extract<StateGenerationPlan, { endpoint: '/animate-with-skeleton-v3' }> | undefined {
	const input = ridingStateJoints(record, frame, source);
	if (!input || input.missing.length) return;
	const { rig } = record.manifest;
	const guides: NonNullable<ReturnType<typeof ridingStatePlan>>['guides'][number][] = [];
	for (const { direction, hash, joints } of input.fitted) {
		const artDirection = artFacing(rig, direction);
		const [pose] = authoredPoses(
			'ride',
			fromApi(joints, rig.cell),
			artDirection,
			rig.cell.w,
			'riding-state'
		);
		const torso = Math.hypot(
			(pose['RIGHT HIP'].x + pose['LEFT HIP'].x) / 2 - pose.NECK.x,
			(pose['RIGHT HIP'].y + pose['LEFT HIP'].y) / 2 - pose.NECK.y
		);
		// The projection measured on the stocky rider overextends long legs. Limit their projected length
		// relative to the torso, then fit the chain inside the frame without changing either angle.
		for (const side of ['LEFT', 'RIGHT']) {
			for (const [root, middle, end] of [
				['HIP', 'KNEE', 'LEG'],
				['SHOULDER', 'ELBOW', 'ARM']
			]) {
				const start = pose[side + ' ' + root];
				const chain = [pose[side + ' ' + middle], pose[side + ' ' + end]];
				const length =
					Math.hypot(chain[0].x - start.x, chain[0].y - start.y) +
					Math.hypot(chain[1].x - chain[0].x, chain[1].y - chain[0].y);
				let scale = root === 'HIP' && length > 0 ? Math.min(1, (torso * 1.65) / length) : 1;
				for (const point of chain) {
					const dx = point.x - start.x;
					const dy = point.y - start.y;
					if (point.x < 1) scale = Math.min(scale, (1 - start.x) / dx);
					if (point.x > rig.cell.w - 2) scale = Math.min(scale, (rig.cell.w - 2 - start.x) / dx);
					if (point.y < 1) scale = Math.min(scale, (1 - start.y) / dy);
					if (point.y > rig.cell.h - 3) scale = Math.min(scale, (rig.cell.h - 3 - start.y) / dy);
				}
				if (scale <= 0) return;
				for (const joint of chain) {
					joint.x = start.x + (joint.x - start.x) * scale;
					joint.y = start.y + (joint.y - start.y) * scale;
				}
			}
		}
		const target = toApi(pose, rig.cell);
		guides.push({
			direction,
			...(artDirection !== direction && { artDirection }),
			reference: hash,
			joints,
			poses: [target, target, target]
		});
	}
	return {
		kind: 'ready',
		endpoint: '/animate-with-skeleton-v3',
		method: 'text',
		view: rig.view ?? 'low top-down',
		cellSize: source.size,
		batches: guides.map(({ direction }) => ({ transport: 'cells', facingIds: [direction] })),
		guides,
		warnings: [],
		cost: ridingStateCost(guides.length)
	};
}
