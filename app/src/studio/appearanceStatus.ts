import { message } from '../lib/message.ts';
import { appearanceAttemptScope } from '../lib/pixellab/activity.ts';
import { live, type JobRec } from '../lib/pixellab/queue.ts';
import type { AppearanceAttempt } from './appearanceEdit.ts';

export function appearanceReceipts(attempt: AppearanceAttempt, ledger: readonly JobRec[]) {
	return attempt.plan.batches.flatMap((batch, index) => {
		const hash = attempt.batchHashes?.[index];
		const matches = ledger.filter(({ activityScope, requestHash }) =>
			hash ? requestHash === hash : activityScope === appearanceAttemptScope(attempt, index)
		);
		const [record] = matches;
		if (
			matches.length !== 1 ||
			record.tag !== 'studio-appearance' ||
			record.method !== 'POST' ||
			record.endpoint !== attempt.plan.endpoint
		)
			return [];
		return [{ batch, record }];
	});
}

/** Where an edited copy stands, from its paid requests: Activity, the character list and the Wardrobe say the same. Without
 *  a request (the ledger is still loading, or the first one is being sent) it only leads to the review, which reads more. */
export function appearanceStatus(attempt: AppearanceAttempt, ledger: readonly JobRec[]) {
	const records = appearanceReceipts(attempt, ledger).map(({ record }) => record);
	if (!records.length) return { running: false, text: message('appearance.review') };
	if (records.some(live)) return { running: true, text: message('activity.inProgress') };
	const drawn = records.some(
		({ state, jobs }) => state === 'done' && jobs.some(({ results }) => results.length)
	);
	return {
		running: false,
		text: message(drawn ? 'activity.readyToReview' : 'generation.status.needsAttention')
	};
}
