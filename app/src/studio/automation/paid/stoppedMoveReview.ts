import * as db from '../../../lib/store/db.ts';
import type { StoredProject } from '../../../lib/store/project.ts';
import { savedItemFramesUsable, type MoveSpec } from '../../create.ts';
import {
	keepMoveBody,
	moveInProgress,
	moving,
	paidStudioReady,
	startMove,
	stoppedMove,
	stoppedMoveDetails
} from '../../state.svelte.ts';
import { queue } from '../../../lib/pixellab/queue.ts';
import { AgentError, checkAbort, MOVE_ADMISSION_ACTION, type ToolResult } from '../contract.ts';
import { planEvidence } from '../evidence.ts';
import type { StoredReceipt } from './ledger.ts';
import { settlesSoon } from './paidReview.ts';

type ReviewReceipt = Pick<
	StoredReceipt,
	'activityId' | 'characterId' | 'moveId' | 'reportedGenerations' | 'mayHaveUnknownCharge'
>;
const PREVIEW_FRAMES = 8;

function stoppedMoveSource(receipt: ReviewReceipt, signal: AbortSignal) {
	const { activityId, characterId, moveId } = receipt;
	const spec = moving.spec;
	const snapshot = JSON.stringify(spec);
	const requireCurrent = () => {
		checkAbort(signal);
		if (!paidStudioReady())
			throw new AgentError(
				'Studio is not ready to review the stopped Move. Check get_activity.',
				'not_ready'
			);
		if (
			!spec ||
			spec.activityScope !== activityId ||
			spec.id !== moveId ||
			moving.projectId !== characterId ||
			moving.spec !== spec ||
			!stoppedMove() ||
			moveInProgress() ||
			JSON.stringify(moving.spec) !== snapshot
		)
			throw new AgentError('The stopped Move changed. Check get_activity again.', 'not_ready');
		const details = stoppedMoveDetails(queue.snapshot().jobs);
		if (details.repairReviewPending)
			throw new AgentError(MOVE_ADMISSION_ACTION.move_review, 'needs_user');
		return details;
	};
	const checkStagedReview = async () => {
		const record = await db.get<StoredProject>('projects', characterId);
		requireCurrent();
		if (!record) throw new AgentError('The saved character is unavailable.', 'not_found');
		const staged = moveId && record.moveReviews?.[moveId];
		if (staged)
			throw new AgentError(
				staged.spec?.activityScope === activityId
					? 'Review the staged Move with render_frames, then accept_new_move or delete_new_move.'
					: 'A separate review is pending for this Move. Resolve it in Studio first.',
				'not_ready'
			);
	};
	requireCurrent();
	return { requireCurrent, checkStagedReview, spec: JSON.parse(snapshot) as MoveSpec };
}

export async function reviewStoppedMove(
	receipt: ReviewReceipt,
	args: Record<string, unknown>,
	signal: AbortSignal
): Promise<ToolResult> {
	if (args.frameOffset !== undefined && args.direction === undefined)
		throw new AgentError('Choose a direction when using frameOffset.');
	const { activityId, characterId, moveId } = receipt;
	const { requireCurrent, checkStagedReview, spec } = stoppedMoveSource(receipt, signal);
	await checkStagedReview();
	const { reviewMoveRecovery } = await import('../../create.ts');
	requireCurrent();
	const { keep, recovery, colorRepair, unavailable } = await reviewMoveRecovery(characterId, spec);
	await checkStagedReview();
	const details = requireCurrent();
	const summary = {
		characterId,
		activityId,
		moveId: moveId ?? null,
		partialResultSaved: details.partialResultSaved,
		mayHaveUnknownCharge: Boolean(receipt.mayHaveUnknownCharge || details.mayHaveUnknownCharge),
		reportedGenerations: receipt.reportedGenerations ?? null,
		jointChecks: recovery ? { count: recovery.checks, generations: recovery.gens } : null,
		colorRepairAvailable: !!colorRepair,
		unavailable: unavailable?.slice(0, 1200) ?? null,
		reviewId: keep?.qaHash ?? null,
		replacesBody: Boolean(spec.replace),
		cachedBody: keep
			? keep.directions.map(({ dir, frames, warnings }) => ({
					direction: dir,
					frameCount: frames.length,
					warnings: warnings.slice(0, 8)
				}))
			: null,
		nextAction:
			keep && !moving.queued.length
				? 'Review the cached frames, then resolve_stopped_move action keep with reviewId saves the body. For the other ways on, use review_paid_attempt.'
				: 'See the ways on with review_paid_attempt, or resolve_stopped_move action dismiss.'
	};
	if (!keep || args.direction === undefined) return { data: summary };
	const direction = keep.directions.find(({ dir }) => dir === args.direction);
	if (!direction) throw new AgentError('No cached body frames for that facing.', 'not_found');
	const offset = Number(args.frameOffset ?? 0);
	const frames = direction.frames.slice(offset, offset + PREVIEW_FRAMES);
	if (!frames.length) throw new AgentError('Choose frameOffset below the cached frame count.');
	const frame = {
		w: Math.max(...frames.map(({ w }) => w)),
		h: Math.max(...frames.map(({ h }) => h))
	};
	const [{ meta, spec: page }] = planEvidence(
		[
			{
				label: 'Cached Move body',
				kind: 'frames',
				axes: { rows: 'facing', columns: 'frame' },
				columns: frames.map((_, index) => String(offset + index)),
				rows: [{ label: direction.dir, cells: frames.map((image) => ({ image, covered: true })) }]
			}
		],
		frame,
		3
	);
	const nextOffset = offset + page.columns.length;
	return {
		data: {
			...summary,
			preview: {
				direction: direction.dir,
				frameOffset: offset,
				nextFrameOffset: nextOffset < direction.frames.length ? nextOffset : null,
				evidence: [meta]
			}
		},
		images: [{ label: meta.label, width: meta.width, height: meta.height, scale: meta.scale, page }]
	};
}

export async function keepStoppedMove(
	receipt: ReviewReceipt,
	reviewId: string,
	signal: AbortSignal
) {
	const { requireCurrent, checkStagedReview, spec } = stoppedMoveSource(receipt, signal);
	const admit = (changedWhileSaving?: boolean) => {
		requireCurrent();
		if (changedWhileSaving)
			throw new AgentError('The stopped Move changed. Review it again.', 'not_ready');
		if (moving.queued.length || queue.role === 'follower')
			throw new AgentError(
				'Use the Studio tab managing generation to keep this Move while other work is queued or this tab is following.',
				'needs_user'
			);
	};
	admit();
	await checkStagedReview();
	admit();
	await keepMoveBody(receipt.characterId, spec, { qaHash: reviewId }, admit);
}

/** Use saved frames: finishes a stopped equipment run from the frames it already bought, with no new request. */
export async function reuseSavedItemFrames(receipt: ReviewReceipt, signal: AbortSignal) {
	const { activityId, characterId } = receipt;
	const spec = moving.spec;
	if (
		!spec ||
		spec.activityScope !== activityId ||
		moving.projectId !== characterId ||
		!stoppedMove() ||
		moveInProgress()
	)
		throw new AgentError('The stopped run changed. Check get_activity again.', 'not_ready');
	if (queue.role === 'follower')
		throw new AgentError('Use the PixelDoll tab that runs generation jobs.', 'busy');
	if (!savedItemFramesUsable(spec, moving.error, queue.snapshot().jobs))
		throw new AgentError(
			'This run has no saved frames to finish from. See its other options with review_paid_attempt.',
			'not_ready'
		);
	checkAbort(signal);
	const finished = await settlesSoon(
		startMove(characterId, {
			...(JSON.parse(JSON.stringify(spec)) as MoveSpec),
			reuseItemFrames: true
		})
	);
	return {
		data: {
			characterId,
			activityId,
			started: true,
			...(finished && { finished: true }),
			nextAction:
				'This reuses frames already paid for and sends no request. Follow get_activity with this activityId until its outcome settles.'
		}
	};
}
