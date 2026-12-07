// What a stopped item draft already bought stays usable: re-roll only its failed calls, or keep the frames that finished.
// GenCard shows this review and AI apps choose from it (review_paid_attempt), so both offer the same ways on.
import {
	availableGaps,
	draftMinimumTier,
	failedCalls,
	finishedPart,
	gensOf,
	incompleteCoverage,
	rerollFailed,
	unknownCostsOf,
	type Draft,
	type ItemResult
} from '../lib/items/run.ts';
import { message } from '../lib/message.ts';
import type { PaidOption, PaidReview } from '../lib/pixellab/paid-results.ts';
import type { JobRec } from '../lib/pixellab/queue.ts';
import type { Rig } from '../lib/rig/rig.ts';
import { directionNames } from './directionKeys.ts';
import { rerollLeads } from './generationStatus.ts';
import { moveName } from './model.ts';

export type DraftPaidReview = PaidReview & { calls: number[]; tier: number };

/** Null when the draft offers no way on. `retryLeads`: whether a paid retry may lead (paidRetryLeads of its problem). */
export function draftPaidReview(
	draft: Draft,
	result: ItemResult | null | undefined,
	rig: Rig,
	jobs: JobRec[],
	retryLeads: boolean
): DraftPaidReview | null {
	const calls = failedCalls(draft, result ?? null),
		reroll = calls.length ? rerollFailed(draft, calls, rig) : undefined,
		finished = result && incompleteCoverage(draft, rig, result) && finishedPart(draft, rig, result),
		gaps = result ? availableGaps(draft, rig, result) : undefined,
		// Keeping the available frames is offered when it keeps more than the finished moves would.
		available =
			!!gaps?.length &&
			(!finished ||
				!!result?.cells.some((cell) => !finished.spec.anims.includes(cell.key.split('/')[0])));
	const options: PaidOption[] = [
		...(reroll
			? [
					{
						id: 'reroll-calls' as const,
						label: message('genCard.rerollFailed'),
						detail: message('genCard.rerollFailedDetail'),
						gens: reroll.gens,
						paid: reroll.gens > 0,
						primary:
							retryLeads &&
							rerollLeads(
								draft.calls.map((call) => call.recId),
								calls,
								jobs
							)
					}
				]
			: []),
		...(available
			? [
					{
						id: 'keep-available' as const,
						label: message('genCard.keepAvailable'),
						detail: message('genCard.keepAvailableDetail', {
							views: gaps!.map((gap) =>
								message('genCard.missingFrames', {
									move: moveName(gap.anim, rig.animations),
									direction: message(directionNames[gap.dir]),
									missing: gap.missing,
									total: gap.total
								})
							)
						}),
						gens: 0,
						paid: false
					}
				]
			: finished
				? [
						{
							id: 'keep-finished' as const,
							label: message('genCard.keepFinished'),
							detail: message('genCard.keepFinishedDetail'),
							gens: 0,
							paid: false
						}
					]
				: [])
	];
	if (!options.length) return null;
	// Free first: a keep of what was paid for leads, and the paid re-roll follows it.
	const keep = options.find((option) => !option.paid && option.id !== 'reroll-calls');
	if (keep)
		options.splice(
			0,
			options.length,
			{ ...keep, primary: true },
			...options
				.filter((option) => option !== keep)
				.map((option) => ({ ...option, primary: false }))
		);
	return {
		views: [],
		spent: +gensOf(draft, jobs).toFixed(2),
		spentUnknown: unknownCostsOf(draft, jobs) > 0,
		recordIds: draft.calls.flatMap((c) => (c.recId ? [c.recId] : [])),
		options,
		calls,
		tier: reroll ? draftMinimumTier(reroll.draft, rig) : 0
	};
}
