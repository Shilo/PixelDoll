// Review tools for an item fix an AI app bought with pose_equipment that ended in review. They show and decide Studio's
// own repair review (the Move sheet's compare view) with resolveRepairReview; nothing here sends a request or charges.
// A review Studio started, or paid work another connection started, stays with them.
import { sha256, stableStringify } from '../../lib/image/hash.ts';
import { displayMessage } from '../../lib/i18n.ts';
import { queue } from '../../lib/pixellab/queue.ts';
import { cellHash } from '../../lib/rig/rig.ts';
import { plainReason } from '../model.ts';
import { moveInProgress, moving, resolveRepairReview } from '../state.svelte.ts';
import { ready, waitForDecision } from './activity.ts';
import { AgentError, checkAbort, type ToolHandler } from './contract.ts';
import { planEvidence } from './evidence.ts';
import { jobError } from './jobError.ts';

type Review = NonNullable<typeof moving.repairReview>;

/** This connection's pending item fix review for the named activity. */
async function ownFix(args: Record<string, unknown>, session?: string) {
	const activityId = typeof args.activityId === 'string' ? args.activityId : '';
	const characterId = typeof args.characterId === 'string' ? args.characterId : '';
	const { spec, repairReview: review } = moving;
	const studio =
		'This item fix was started in Studio. Ask the user to compare and decide it there.';
	if (!review || !spec || spec.activityScope !== activityId || moving.projectId !== characterId)
		throw review && !spec?.activityScope?.startsWith('paid:')
			? new AgentError(studio, 'unsupported')
			: new AgentError(
					`No item fix waits for review in activity "${activityId}" on "${characterId}". Check get_activity.`,
					'not_found'
				);
	if (!activityId.startsWith('paid:')) throw new AgentError(studio, 'unsupported');
	const { requireDraftOwner } = await import('./paid/index.ts');
	await requireDraftOwner(activityId, session);
	return { activityId, characterId, spec, review };
}

/** Binds a decision to the exact frames reviewed: a fix that changed since is refused. */
export async function fixCandidateId(activityId: string, review: Review) {
	const hashes = (images: Review['current']) => Promise.all(images.map(cellHash));
	return sha256(
		stableStringify({
			activityId,
			itemId: review.clip.out.id,
			current: await hashes(review.current),
			replacement: await hashes(review.replacement),
			views: review.views ?? null,
			kept: review.kept ?? null,
			skipped: review.skipped ?? null,
			failed: review.failed ?? null
		})
	);
}

const review_item_fix: ToolHandler = async (args, signal, session) => {
	await ready(signal);
	const { activityId, characterId, spec, review } = await ownFix(args, session);
	const candidateId = await fixCandidateId(activityId, review);
	checkAbort(signal);
	const rows = review.replacement.map((image, index) => {
		const view = review.views?.[index];
		const frame = (view?.index ?? index) + 1;
		return {
			label: view ? `${view.dir} ${frame}` : `frame ${frame}`,
			cells: [
				{ image: review.current[index] ?? null, covered: !!review.current[index] },
				{ image, covered: true }
			]
		};
	});
	const requested = Number(args.scale ?? 4);
	const scale = Number.isInteger(requested) ? Math.min(16, Math.max(1, requested)) : 4;
	const sheets = planEvidence(
		[
			{
				label: `${review.clip.out.name} on ${spec.id}: current and fixed`,
				kind: 'frames',
				axes: { rows: 'frame', columns: 'version' },
				columns: ['current', 'fixed'],
				rows
			}
		],
		{
			w: Math.max(...review.replacement.map(({ w }) => w)),
			h: Math.max(...review.replacement.map(({ h }) => h))
		},
		scale
	);
	const failed = review.failed ?? [];
	return {
		data: {
			characterId,
			activityId,
			itemId: review.clip.out.id,
			moveId: spec.id,
			candidateId,
			alreadySaved: moving.repairApplied,
			findings: review.findings.map(plainReason),
			// Frames a stopped batch left as they were, and why it stopped.
			keptCurrentFrames: review.kept?.map((index) => index + 1) ?? [],
			stoppedBy: review.stoppedBy ? jobError(displayMessage(review.stoppedBy)) : null,
			skippedViews: review.skipped ?? [],
			failedViews: failed,
			// With failed views, keep saves only the views that passed; keepFailedViews also saves the failed ones.
			keepNeedsFailedViews: !!failed.length && !review.passClip,
			evidence: sheets.map(({ meta }) => meta)
		},
		images: sheets.map(({ meta, spec: page }) => ({
			label: meta.label,
			width: meta.width,
			height: meta.height,
			scale: meta.scale,
			page
		}))
	};
};

const accept_or_delete_item_fix: ToolHandler = async (args, signal, session) => {
	await ready(signal);
	if (args.decision === 'keep') await waitForDecision(undefined, signal, moveInProgress);
	const { activityId, characterId, spec, review } = await ownFix(args, session);
	if ((await fixCandidateId(activityId, review)) !== args.candidateId)
		throw new AgentError('This item fix changed. Look at it again with review_item_fix.', 'busy');
	const keep = args.decision === 'keep';
	const keepFailed = args.keepFailedViews === true;
	if (!keep && moving.repairApplied)
		throw new AgentError(
			'The fix is already saved. Pass decision keep to finish the review.',
			'not_ready'
		);
	if (keep && !moving.repairApplied && review.failed?.length && !review.passClip && !keepFailed)
		throw new AgentError(
			`No view passed the checks (${review.failed.join(', ')}). Keep it only if the user agrees, with keepFailedViews true; otherwise delete it.`
		);
	if (queue.role === 'follower')
		throw new AgentError('Decide it in the PixelDoll tab that runs the jobs.', 'needs_user');
	if (moveInProgress()) throw new AgentError('Studio is busy. Check get_activity.', 'busy');
	checkAbort(signal);
	// Studio starts Moves the user queued behind this review once it is decided; each runs under its own approval.
	const queuedMoves = moving.queued.length;
	if (!(await resolveRepairReview(keep, keepFailed)))
		throw new AgentError(
			!keep && moving.repairApplied
				? 'The fix is already saved. Pass decision keep to finish the review.'
				: (jobError(moving.error) ?? 'The item fix review was not decided. Check get_activity.'),
			'busy'
		);
	const outcome = keep ? 'saved' : 'discarded';
	const { recordFixDecision } = await import('./paid/index.ts');
	await recordFixDecision(activityId, outcome);
	return {
		data: {
			characterId,
			activityId,
			itemId: review.clip.out.id,
			moveId: spec.id,
			outcome,
			...(keep && keepFailed && review.failed?.length && { keptFailedViews: review.failed }),
			...(queuedMoves && {
				resumedQueuedMoves: queuedMoves,
				note: `Studio now starts the ${queuedMoves === 1 ? 'Move' : `${queuedMoves} Moves`} already queued behind this review. They were approved separately; follow them with get_activity.`
			})
		}
	};
};

export const itemFixReviewTools: Record<string, ToolHandler> = {
	review_item_fix,
	accept_or_delete_item_fix
};
