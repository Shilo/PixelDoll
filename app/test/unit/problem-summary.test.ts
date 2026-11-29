import { expect, test } from 'vitest';
import {
	problemKind,
	recordProblemKind,
	requestFailure,
	type ProblemKind
} from '../../src/studio/problemSummary.ts';
import { PaidStepError, RequestStoppedError } from '../../src/lib/pixellab/paid-results.ts';
import { ApiError } from '../../src/lib/pixellab/client.ts';
import { LocalizedError, message } from '../../src/lib/message.ts';
import type { JobRec } from '../../src/lib/pixellab/queue.ts';
import en from '../../src/locales/en.json';

const kind = problemKind;
const paid = (failure: ConstructorParameters<typeof PaidStepError>[3]['failure']) =>
	new PaidStepError('x', 'create.errors.motionExceedsPxFrame', undefined, {
		step: 'motion',
		failure
	});
const coded = (key: string) => new LocalizedError('x', key as never);

test('a paid step failure is summarized by its failure kind, never by its text', () => {
	for (const failure of [
		'overflow',
		'frame-count',
		'empty',
		'dropped',
		'joints',
		'stopped'
	] as const)
		expect(kind(paid(failure))).toBe(failure);
});

test('translated failures are grouped by an explicit map of their catalog codes, never by key names', () => {
	expect(kind(coded('create.errors.characterChangedAnotherTab'))).toBe('changed');
	expect(kind(coded('itemRoute.errors.itemMoveSaveConflict'))).toBe('changed');
	expect(kind(coded('itemRoute.errors.savedFramesUnavailable'))).toBe('missing');
	expect(kind(coded('activity.planWait.tier'))).toBe('plan');
	expect(kind(coded('create.errors.newMoveFailsQa'))).toBe('quality');
	expect(kind(coded('create.errors.requestStoppedResume'))).toBe('stopped');
	expect(kind(message('generation.outcome.noFrames'))).toBe('empty');
	// ordinary provider glitches in item posing and repair get a plain next step, not "Report it"
	expect(kind(coded('itemRoute.errors.noUsableFrames'))).toBe('empty');
	expect(kind(coded('itemRoute.errors.gridStopped'))).toBe('stopped');
	expect(kind(coded('itemRoute.errors.poseFramesMalformed'))).toBe('frame-count');
	expect(kind(coded('itemRoute.errors.poseFrameSize'))).toBe('frame-count');
	expect(kind(coded('itemRoute.errors.poseStopped'))).toBe('stopped');
	expect(kind(coded('itemRoute.errors.requestLost'))).toBe('uncertain');
	expect(kind(coded('setup.errors.jointsMissing'))).toBe('joints');
	expect(kind(coded('create.errors.moveMissingInvalidStored'))).toBe('poses');
	expect(kind(coded('itemRoute.errors.skeletonUnavailable'))).toBe('method');
	// a paid result that may be lost or may have charged never suggests a retry
	expect(kind(coded('create.errors.resultMissingStorage'))).toBe('uncertain');
	expect(kind(message('activity.error.jobMissing'))).toBe('uncertain');
	expect(kind(coded('stateGeneration.locksUnavailable'))).toBe('browser');
	expect(kind(coded('stateGeneration.quoteUnavailable'))).toBe('quote');
	expect(kind(coded('stateGeneration.flashSizesUnavailable'))).toBe('quote');
	expect(kind(coded('renameSheet.characterIdConflict'))).toBe('exportId');
	// a catalog message with no kind of its own is stated in its own words, even when the key name looks like a known kind
	expect(kind(coded('create.errors.describeMove'))).toBe('stated');
	expect(kind(coded('adjustFrame.errors.missingArtwork'))).toBe('stated');
	// "changed" codes the old name pattern caught keep their review-again step
	expect(kind(coded('stateGeneration.changed'))).toBe('changed');
	expect(kind(coded('moveSheet.checkpoint.changed'))).toBe('changed');
});

test('account, network and unanticipated failures get their own plain words', () => {
	expect(kind(new ApiError(401, 'auth', 'x'))).toBe('key');
	expect(kind(new ApiError(402, 'credits', 'x'))).toBe('credits');
	expect(kind(new ApiError(422, 'policy', 'x'))).toBe('declined');
	// Flipped on purpose: every request is app-built, so a 422 is a bug to report, not settings for the user to change.
	expect(kind(new ApiError(422, 'invalid', 'x'))).toBe('unexpected');
	expect(kind(new ApiError(503, 'retry', 'x'))).toBe('busy');
	expect(kind(new ApiError(0, 'retry', 'x', { network: true }))).toBe('offline');
	expect(kind(new TypeError('Failed to fetch'))).toBe('unexpected');
	expect(kind(new Error('boom'))).toBe('unexpected');
	expect(kind('raw English')).toBe('unexpected');
	expect(kind('')).toBeUndefined();
});

test('Activity names a refused request by why it was refused, and a lost one as possibly charged', () => {
	const record = (fields: Partial<JobRec>) =>
		({ jobs: [], state: 'failed', ...fields }) as unknown as JobRec;
	expect(recordProblemKind(record({ errorKind: 'auth' }))).toBe('key');
	expect(recordProblemKind(record({ errorKind: 'credits' }))).toBe('credits');
	expect(recordProblemKind(record({ errorKind: 'invalid' }))).toBe('unexpected');
	expect(recordProblemKind(record({ errorKind: 'policy' }))).toBe('declined');
	expect(recordProblemKind(record({ jobs: [{ policy: true }] as JobRec['jobs'] }))).toBe(
		'declined'
	);
	expect(recordProblemKind(record({ state: 'lost', errorKind: 'retry' }))).toBe('uncertain');
	expect(recordProblemKind(record({}))).toBe('stopped');
	// Accepted, then failed at PixelLab (such as a timeout): its own reason is shown, and a zero charge is said.
	const provider = [{ failedAtProvider: true, done: true }] as JobRec['jobs'];
	expect(recordProblemKind(record({ jobs: provider, gens: 0, usd: 0 }))).toBe('unfinishedFree');
	expect(recordProblemKind(record({ jobs: provider, gens: 0, usd: 0, costUnknown: true }))).toBe(
		'unfinished'
	);
	expect(recordProblemKind(record({ jobs: provider, gens: 25, usd: 0 }))).toBe('unfinished');
});

test("a move's failure screen takes PixelLab's report and charge from the request that stopped it", () => {
	const provider = [{ failedAtProvider: true, done: true }] as JobRec['jobs'];
	const rec = (fields: Partial<JobRec>) =>
		({ jobs: [], state: 'failed', gens: 0, usd: 0, createdAt: 1, ...fields }) as unknown as JobRec;
	const timeout = rec({ id: 'b', activityScope: 'walk', jobs: provider, createdAt: 2 });
	const jobs = [
		rec({ id: 'a', activityScope: 'walk', jobs: provider, gens: 15, createdAt: 3 }),
		timeout,
		rec({ id: 'c', activityScope: 'idle', jobs: provider, gens: 10, createdAt: 3 })
	];
	const stopped = (recordId: string) =>
		new RequestStoppedError('x', 'create.errors.requestStoppedResume', undefined, recordId);
	expect(requestFailure(jobs, stopped('b'))).toEqual({ record: timeout, kind: 'unfinishedFree' });
	expect(requestFailure(jobs, stopped('a'))?.kind).toBe('unfinished');
	expect(requestFailure(jobs, stopped('missing'))).toBeUndefined();
	// A failure PixelLab did not report keeps the kind of the move's own error.
	expect(
		requestFailure([rec({ id: 'refusal', errorKind: 'credits' })], stopped('refusal'))
	).toBeUndefined();
});

test('a local retry failure leaves an earlier charge in Activity even when the seed and scope are reused', () => {
	const previous = {
		id: 'previous',
		activityScope: 'walk',
		state: 'failed',
		jobs: [{ failedAtProvider: true, done: true }],
		gens: 15,
		createdAt: 1
	} as JobRec;
	const local = coded('create.errors.characterItemPriceChanged');
	expect(requestFailure([previous], local)).toBeUndefined();
	expect(requestFailure([previous], new Error('Could not save the reviewed move'))).toBeUndefined();
});

test('every kind has a title and one next step in the catalog', () => {
	const kinds: ProblemKind[] = [
		'frame-count',
		'overflow',
		'empty',
		'dropped',
		'joints',
		'stopped',
		'quality',
		'changed',
		'missing',
		'uncertain',
		'poses',
		'method',
		'quote',
		'browser',
		'exportId',
		'plan',
		'credits',
		'key',
		'busy',
		'offline',
		'declined',
		'unexpected',
		'unfinished',
		'unfinishedFree'
	];
	const problem = en.problem as unknown as Record<'title' | 'next', Record<string, string>>;
	for (const k of kinds) {
		expect(problem.title[k], k).toBeTruthy();
		expect(problem.next[k], k).toBeTruthy();
	}
});
