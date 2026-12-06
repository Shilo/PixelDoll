import * as db from '../../../lib/store/db.ts';
import type { StoredProject } from '../../../lib/store/project.ts';
import type { MoveSpec } from '../../create.ts';
import {
	moveInProgress,
	moving,
	paidStudioReady,
	stoppedMove,
	stoppedMoveDetails
} from '../../state.svelte.ts';
import { queue } from '../../../lib/pixellab/queue.ts';
import { AgentError, checkAbort, type ToolResult } from '../contract.ts';
import { planEvidence } from '../evidence.ts';
import type { StoredReceipt } from './ledger.ts';

type ReviewReceipt = Pick<
	StoredReceipt,
	'activityId' | 'characterId' | 'moveId' | 'reportedGenerations' | 'mayHaveUnknownCharge'
>;
const PREVIEW_FRAMES = 8;

export async function reviewStoppedMove(
	receipt: ReviewReceipt,
	args: Record<string, unknown>,
	signal: AbortSignal
): Promise<ToolResult> {
	const { activityId, characterId, moveId } = receipt;
	const spec = moving.spec;
	const snapshot = JSON.stringify(spec);
	const requireCurrent = () => {
		checkAbort(signal);
		if (
			!spec ||
			spec.activityScope !== activityId ||
			spec.id !== moveId ||
			moving.projectId !== characterId ||
			moving.spec !== spec ||
			!paidStudioReady() ||
			!stoppedMove() ||
			moveInProgress() ||
			JSON.stringify(moving.spec) !== snapshot
		)
			throw new AgentError('The stopped Move changed. Check get_activity again.', 'not_ready');
		const details = stoppedMoveDetails(queue.snapshot().jobs);
		if (details.repairReviewPending)
			throw new AgentError('Resolve the pending Move repair review in Studio.', 'needs_user');
		if (details.hasPendingJobs)
			throw new AgentError(
				'Wait for this Move to finish its pending jobs. Check get_activity.',
				'busy'
			);
		return details;
	};
	requireCurrent();
	const record = await db.get<StoredProject>('projects', characterId);
	requireCurrent();
	if (!record) throw new AgentError('The saved character is unavailable.', 'not_found');
	if (moveId && record?.moveReviews?.[moveId])
		throw new AgentError(
			'Review the staged Move with render_frames, then accept_move or discard_move.',
			'not_ready'
		);
	const { reviewMoveRecovery } = await import('../../create.ts');
	requireCurrent();
	const { keep, recovery, colorRepair, unavailable } = await reviewMoveRecovery(
		characterId,
		JSON.parse(snapshot) as MoveSpec
	);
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
		cachedBody: keep
			? keep.directions.map(({ dir, frames, warnings }) => ({
					direction: dir,
					frameCount: frames.length,
					warnings: warnings.slice(0, 8)
				}))
			: null,
		nextAction:
			keep && !moving.queued.length
				? 'Review a facing’s cached frames, then use Keep body in Studio to save them.'
				: 'Check Studio for the remaining recovery options.'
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
	const pages = planEvidence(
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
	return {
		data: {
			...summary,
			preview: {
				direction: direction.dir,
				frameOffset: offset,
				nextFrameOffset:
					offset + frames.length < direction.frames.length ? offset + frames.length : null,
				evidence: pages.map(({ meta }) => meta)
			}
		},
		images: pages.map(({ meta, spec: page }) => ({ ...meta, page }))
	};
}
