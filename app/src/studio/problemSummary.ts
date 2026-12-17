// A failure in plain words: a short title and one next step (catalog `problem.title` and `problem.next`) by kind, with the
// detailed text one tap away. Free of the i18n runtime. Kinds come from typed facts only (a paid step's failure, an error's
// catalog key in the explicit map below, an API error kind), never from message text or key names. A catalog message not
// mapped is `stated`: written for the user, so its own words are the notice. Anything else (an uncatalogued Error) is
// `unexpected`, which keeps its detailed text in view.
import { ApiError, isNetwork, type ErrorKind } from '../lib/pixellab/client.ts';
import {
	PaidStepError,
	RequestStoppedError,
	type PaidFailure
} from '../lib/pixellab/paid-results.ts';
import { LocalizedError, type Message } from '../lib/message.ts';
import type { JobRec } from '../lib/pixellab/queue.ts';

export type ProblemKind =
	| PaidFailure
	| 'quality'
	| 'changed'
	| 'missing'
	| 'uncertain'
	| 'poses'
	| 'method'
	| 'quote'
	| 'browser'
	| 'exportId'
	| 'plan'
	| 'credits'
	| 'key'
	| 'busy'
	| 'offline'
	| 'declined'
	| 'stated'
	| 'unexpected'
	| 'unfinished'
	| 'unfinishedFree';

/** Every catalog key with a kind. A key is the error's typed code; add one here when its next step is known. */
const KEYS: Readonly<Record<string, ProblemKind>> = {
	'create.errors.replacementFailsQa': 'quality',
	'create.errors.newMoveFailsQa': 'quality',
	// Changed under the user: review again (nothing here suggests a paid retry).
	'setup.errors.bodyChanged': 'changed',
	'setup.errors.referenceChanged': 'changed',
	'setup.errors.characterChanged': 'changed',
	'create.errors.cachedJointResultsChanged': 'changed',
	'create.errors.characterChangedSinceJoint': 'changed',
	'create.errors.jointCheckOutcomeChanged': 'changed',
	'create.errors.pendingJointChecksChanged': 'changed',
	'create.errors.characterItemPriceChanged': 'changed',
	'create.errors.itemFramesChangedGeneration': 'changed',
	'create.errors.itemChangedWasRemoved': 'changed',
	'create.errors.characterChangedAnotherTab': 'changed',
	'create.errors.characterChangedAnotherTab2': 'changed',
	'create.errors.moveDirectionsChanged': 'changed',
	'create.errors.bodyFramesTheirQuality': 'changed',
	'moveSheet.startFrom.changed': 'changed',
	'itemRoute.errors.reviewChanged': 'changed',
	'itemRoute.errors.paletteReviewChanged': 'changed',
	'itemRoute.errors.paletteSaveChanged': 'changed',
	'itemRoute.errors.itemMoveSaveConflict': 'changed',
	'itemRoute.errors.itemMoveSaveConflictAlso': 'changed',
	'fixFrames.errors.changed': 'changed',
	'adjustFrame.errors.changed': 'changed',
	'moveSheet.checkpoint.changed': 'changed',
	'stateGeneration.changed': 'changed',
	'stateCapture.concurrentEdit': 'changed',
	'wardrobe.itemMoveChanged': 'changed',
	'moveRemoval.selectedCharacterChanged': 'changed',
	'create.errors.characterColorRepairPolicy': 'changed',
	'create.errors.reviewChoiceInvalid': 'changed',
	'create.errors.reviewedJointChecksDo': 'changed',
	'state.finishedFramesChanged': 'changed',
	'state.theCharacterChangedMeanwhileTryAgain': 'changed',
	'state.theBodyColorCorrectionsChangedReviewTheir': 'changed',
	'state.thePendingJointChecksChangedReviewTheir': 'changed',
	'state.theseBodyFramesOrTheirQualityChecks': 'changed',
	'state.thisOperationChangedReviewTheBodyColors': 'changed',
	'state.thisOperationChangedReviewTheBodyFrames': 'changed',
	'state.thisOperationChangedReviewTheJointChecks': 'changed',
	// Saved results this device no longer has; nothing paid is at risk of being bought twice without a review.
	'itemRoute.errors.savedFramesUnavailable': 'missing',
	'itemRoute.errors.savedFrameMissing': 'missing',
	'create.errors.originalCompletedMotionUnavailable': 'missing',
	'create.errors.cachedRecoveryImageMissing': 'missing',
	'moveSheet.checkpoint.missingFrames': 'missing',
	'fixFrames.errors.originalsMissing': 'missing',
	// A paid result that may be lost or may have charged: never suggest a retry that could charge twice.
	'create.errors.resultMissingStorage': 'uncertain',
	'activity.error.jobMissing': 'uncertain',
	'activity.error.malformed': 'uncertain',
	'activity.error.download': 'uncertain',
	'create.errors.moveMissingInvalidStored': 'poses',
	'create.errors.moveItemMissingStored': 'poses',
	'itemRoute.errors.skeletonUnavailable': 'method',
	'stateGeneration.quoteUnavailable': 'quote',
	'stateGeneration.flashSizesUnavailable': 'quote',
	'stateGeneration.locksUnavailable': 'browser',
	'renameSheet.characterIdConflict': 'exportId',
	'setup.errors.jointsMissing': 'joints',
	'activity.planWait.tier': 'plan',
	'create.errors.requestStopped': 'stopped',
	'create.errors.requestStoppedResume': 'stopped',
	'generation.outcome.stopped': 'stopped',
	'generation.outcome.callStopped': 'stopped',
	'generation.outcome.callError': 'stopped',
	'generation.outcome.noFrames': 'empty',
	'itemRoute.errors.noUsableFrames': 'empty',
	'itemRoute.errors.gridStopped': 'stopped',
	'itemRoute.errors.poseStopped': 'stopped',
	'itemRoute.errors.requestLost': 'uncertain',
	'itemRoute.errors.poseFramesMalformed': 'frame-count',
	'itemRoute.errors.poseFrameSize': 'frame-count',
	'generation.outcome.standingFrames': 'frame-count',
	'genCard.declined': 'declined',
	// Internal checks that only a bug can fail: Report it.
	'create.errors.rigValid': 'unexpected',
	'create.errors.standingViewsDoFit': 'unexpected',
	'create.errors.completedJointCheckInvalid': 'unexpected',
	'create.errors.creationAttemptSavedFingerprint': 'unexpected',
	'create.errors.jointCheckRecoveryIntent': 'unexpected',
	'create.errors.bodyColorRepairIntent': 'unexpected',
	'create.errors.reviewedJointCheckHashes': 'unexpected',
	'create.sheet.declined': 'declined'
};

const API_KINDS: Readonly<Record<ErrorKind, ProblemKind>> = {
	auth: 'key',
	credits: 'credits',
	policy: 'declined',
	// Every request is built by the app, so a refusal of its shape is a bug to report, not a setting to change.
	invalid: 'unexpected',
	retry: 'busy',
	notfound: 'unexpected',
	other: 'unexpected'
};

const keyKind = (key: string): ProblemKind => (Object.hasOwn(KEYS, key) ? KEYS[key] : 'stated');
const catalogKey = (error: unknown) =>
	error instanceof LocalizedError
		? error.translation.key
		: error && typeof error === 'object' && typeof (error as Message).key === 'string'
			? (error as Message).key
			: undefined;

/** The person chose not to send it at the storage warning: nothing failed, so there is no failure to sound or report. */
export const notSentByChoice = (error: unknown) => catalogKey(error) === 'storageRisk.canceled';

/** The kind whose plain title (`problem.title.<kind>`) and next step (`problem.next.<kind>`) describe a failure; undefined
 *  only when there is no failure. */
export function problemKind(error: unknown): ProblemKind | undefined {
	if (!error) return undefined;
	if (error instanceof PaidStepError) return error.paid.failure;
	if (error instanceof ApiError) return isNetwork(error) ? 'offline' : API_KINDS[error.kind];
	const key = catalogKey(error);
	return key ? keyKind(key) : 'unexpected';
}

/** Whether a paid try again is the way on that leads. Not for a bug (Report it), a choice the user must change first, a
 *  request that may already have charged, an account to fix first (credits, token), or missing joints, where a free Keep may
 *  be offered and a joint check repeats the same answer on the same frames. A decline leads: in a live test a refused
 *  hair item passed unchanged on its next seed (issue 25, 2026-12-14). */
export const paidRetryLeads = (kind: ProblemKind | undefined) =>
	kind !== 'unexpected' &&
	kind !== 'joints' &&
	kind !== 'stated' &&
	kind !== 'method' &&
	kind !== 'uncertain' &&
	kind !== 'credits' &&
	kind !== 'key';

/** A request Activity lists as failed or lost, by what is known of it: a lost request may have charged; a refusal says why. */
export function recordProblemKind(
	record: Pick<JobRec, 'jobs' | 'state' | 'errorKind'> &
		Partial<Pick<JobRec, 'gens' | 'usd' | 'costUnknown'>>
): ProblemKind {
	if (record.jobs.some((job) => job.policy)) return 'declined';
	if (record.state === 'lost') return 'uncertain';
	// PixelLab accepted it and then reported a failure, such as a timeout: its own reason is shown, with what it charged.
	if (record.state === 'failed' && record.jobs.some((job) => job.failedAtProvider))
		return record.costUnknown || record.gens || record.usd ? 'unfinished' : 'unfinishedFree';
	// A refusal explains a record only while nothing was accepted; a submitted job may have charged.
	if (!record.jobs.length && record.errorKind && record.errorKind !== 'retry')
		return API_KINDS[record.errorKind];
	return 'stopped';
}

/** Read the request that stopped this attempt. A retry can share an Activity scope with earlier failures. */
export function requestFailure(jobs: readonly JobRec[], error: unknown) {
	if (!(error instanceof RequestStoppedError)) return undefined;
	const record = jobs.find((r) => r.id === error.recordId);
	const kind = record && recordProblemKind(record);
	return record && (kind === 'unfinished' || kind === 'unfinishedFree')
		? { record, kind }
		: undefined;
}
