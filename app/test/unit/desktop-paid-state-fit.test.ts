import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { JobRec } from '../../src/lib/pixellab/queue.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import type { Json } from '../../src/studio/automation/contract.ts';
import { nextSteps } from '../../src/studio/automation/next.ts';
import {
	answerApproval,
	subscribeApproval,
	type Approval
} from '../../src/studio/automation/paid/approval.ts';
import {
	paidActivity,
	paidTools,
	revokePaidSession
} from '../../src/studio/automation/paid/index.ts';
import { receiptView } from '../../src/studio/automation/paid/ledger.ts';
import { stateFitOutcome } from '../../src/studio/automation/paid/stateOutcome.ts';

const fixture = vi.hoisted(() => ({
	records: new Map<string, unknown>(),
	jobs: [] as Partial<JobRec>[],
	app: { key: 'fake-credential', keyRejected: false, balance: null },
	authorize: vi.fn(),
	target: vi.fn(),
	quote: vi.fn(),
	measure: vi.fn(),
	save: vi.fn(),
	standingPose: vi.fn(),
	generated: true,
	template: undefined as string | undefined,
	characterId: 'rig-fixture',
	doc: { id: 'rig-fixture' }
}));
const { characterId } = fixture;

vi.mock('../../src/lib/app.svelte.ts', () => ({
	app: fixture.app,
	getKeyRevision: () => 0
}));
vi.mock('../../src/lib/pixellab/queue.ts', () => ({
	authorizePaidScope: fixture.authorize,
	live: (job?: { state: string }) => job?.state === 'running' || job?.state === 'queued',
	queue: {
		key: fixture.app.key,
		role: 'leader',
		snapshot: () => ({ jobs: fixture.jobs }),
		subscribe: () => () => {}
	}
}));
vi.mock('../../src/lib/store/db.ts', () => ({
	get: async (_store: string, key: string) => structuredClone(fixture.records.get(key)),
	update: async (_store: string, key: string, update: (value: unknown) => unknown) => {
		const result = update(structuredClone(fixture.records.get(key)));
		fixture.records.set(key, structuredClone(result));
		return structuredClone(result);
	}
}));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	paidStudioReady: () => true,
	doc: fixture.doc,
	openingProjectId: () => undefined,
	creates: [],
	gens: [],
	moving: {}
}));
// Studio's quote, measurement and save are stubbed; the fitted-facing rule the outcome reads is the real one.
vi.mock('../../src/studio/stateJointFit.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../src/studio/stateJointFit.ts')>()),
	isGeneratedState: () => fixture.generated,
	stateJointFitTarget: fixture.target,
	quoteStateJointFit: fixture.quote,
	measureStateJoints: fixture.measure,
	saveStateJointFit: fixture.save,
	standingPoseFacings: fixture.standingPose
}));
vi.mock('../../src/studio/automation/paid/plans.ts', async () => {
	const { AgentError } = await import('../../src/studio/automation/contract.ts');
	const stub = () => ({ blocked: {} });
	return {
		characterPlan: stub,
		itemPlan: stub,
		movePlan: stub,
		equipmentPlan: stub,
		text: (value: unknown) => (typeof value === 'string' ? value.trim() : ''),
		changed: () => new AgentError('The character or price changed. Review a new dry run.', 'busy'),
		characterTarget: async (args: { characterId?: string }) => ({
			id: args.characterId,
			rec: {
				manifest: {
					name: 'Ranger',
					rig: {
						template: fixture.template,
						animations: [{ id: 'angry', kind: 'state', cells: 1, frames: [] }]
					}
				}
			},
			project: {}
		})
	};
});

type Status = 'new' | 'queued' | 'running' | 'done' | 'stopped';
function quoted(statuses: Status[] = ['new', 'new', 'new'], manifestVersion = 'manifest-1') {
	const directions = ['south', 'east', 'north'];
	return {
		projectId: characterId,
		stateId: 'angry',
		manifestVersion,
		keyRevision: 0,
		// Random per quote in Studio: it must never change the quote an agent reviews.
		attempt: Math.random(),
		checks: statuses.map((status, index) => ({
			direction: directions[index],
			hash: `hash-${index}`,
			status
		})),
		generations: +(
			statuses.filter((status) => status === 'new' || status === 'queued').length * 0.1
		).toFixed(2)
	};
}

const signal = () => new AbortController().signal;
const args = { characterId, stateId: 'angry' };
async function fit(
	extra: Record<string, unknown> = {},
	requestId = 'a5c8a3b2-6d4e-4f1a-9b7c-2e3d4c5b6a71'
) {
	const input: Record<string, unknown> = { requestId, ...args, ...extra };
	if (input.dryRun !== true && !('expectedQuote' in input)) {
		const { data } = await paidTools.fit_state_joints(
			{ ...input, dryRun: true },
			signal(),
			'client-a'
		);
		input.expectedQuote = (data as { quote: string }).quote;
	}
	return paidTools.fit_state_joints(input, signal(), 'client-a');
}
let visible: Approval | null;
let unsubscribe: () => void;

beforeEach(() => {
	fixture.records.clear();
	fixture.jobs = [];
	fixture.generated = true;
	fixture.template = undefined;
	fixture.doc.id = characterId;
	fixture.target.mockReset().mockResolvedValue({
		stateId: 'angry',
		views: [{ direction: 'south' }, { direction: 'east' }, { direction: 'north' }],
		fitted: []
	});
	fixture.quote.mockReset().mockImplementation(async () => quoted());
	fixture.measure.mockReset().mockResolvedValue({ views: [{ direction: 'south' }] });
	fixture.save.mockReset().mockResolvedValue(undefined);
	fixture.standingPose.mockReset().mockReturnValue([]);
	fixture.authorize
		.mockReset()
		.mockImplementation(() => () => ({ postInvoked: true, postCount: 3 }));
	vi.stubGlobal('window', Object.assign({}, { top: undefined }));
	Object.assign(window, { top: window });
	unsubscribe = subscribeApproval((approval) => (visible = approval));
});
afterEach(() => {
	revokePaidSession('client-a');
	unsubscribe();
	vi.unstubAllGlobals();
});

async function approve(generations = 5) {
	await paidTools.request_budget({ generations, purpose: 'Fit joints' }, signal(), 'client-a');
	answerApproval(visible!.id, true);
	await vi.waitFor(async () =>
		expect((await paidActivity('client-a')).budget).toMatchObject({ active: true })
	);
}

test('a dry run prices one Estimate Skeleton check per facing and explains the cost and the alternative', async () => {
	const { data } = await fit({ dryRun: true });
	expect(data).toMatchObject({
		started: false,
		dryRun: true,
		stateId: 'angry',
		endpoint: '/estimate-skeleton',
		directions: ['south', 'east', 'north'],
		unchecked: [],
		generations: 0.3,
		maxGenerations: 0.3,
		quote: expect.stringMatching(/^[0-9a-f]{64}$/),
		requestId: expect.any(String),
		modelGuidance: {
			intent: expect.stringMatching(/worn items that follow a joint show on it/),
			routes: [expect.objectContaining({ model: 'Estimate Skeleton' })],
			purpose: expect.stringMatching(/line up with the body/),
			cost: expect.stringMatching(/0\.1 generations per facing/),
			alternative: expect.stringMatching(/^Skip it: nothing is charged, .*stay hidden/),
			dryRun: { submitsGeneration: false, remoteVerification: expect.any(String) }
		}
	});
	expect(data).not.toHaveProperty('samePoseWarning');
	expect(fixture.quote).toHaveBeenCalledWith(characterId, 'angry');
	expect(fixture.measure).not.toHaveBeenCalled();
	expect(fixture.records.size).toBe(0);
});

test('a dry run warns when every facing keeps the Standing pose, such as an expression-only State', async () => {
	fixture.standingPose.mockReturnValue(['south', 'east']);
	expect((await fit({ dryRun: true })).data).not.toHaveProperty('samePoseWarning');
	fixture.standingPose.mockReturnValue(['south', 'east', 'north']);
	expect((await fit({ dryRun: true })).data).toMatchObject({
		samePoseWarning: expect.stringMatching(/only the expression.*facingGates.*pose_equipment/)
	});
});

test('a fit that saves nothing keeps the failing check per facing on its receipt and in next', async () => {
	const { StateJointsUnusable } = await import('../../src/studio/stateJointFit.ts');
	await approve();
	fixture.measure.mockRejectedValue(
		new StateJointsUnusable('south', {
			south: 'the joint check did not find every joint',
			east: 'the joint check did not finish'
		})
	);
	const { activityId } = (await fit()).data as { activityId: string };
	fixture.jobs = [job(activityId, 'failed')];
	let work: Json[] = [];
	await vi.waitFor(async () => {
		work = (await paidActivity('client-a', [activityId])).agentWork.filter(
			(entry) => (entry as { activityId?: string }).activityId === activityId
		);
		expect(work).toEqual([
			expect.objectContaining({
				activityId,
				outcome: 'failed',
				facingGates: {
					south: 'the joint check did not find every joint',
					east: 'the joint check did not finish'
				}
			})
		]);
	});
	expect(nextSteps('get_activity', {}, { matched: work }, () => true)).toEqual([
		expect.objectContaining({
			tool: 'render_frames',
			why: expect.stringMatching(
				/south: the joint check did not find every joint; east: the joint check did not finish.*pose_equipment/
			)
		})
	]);
	expect(fixture.save).not.toHaveBeenCalled();
});

test('checks that already finished are free and a stopped check is left out of the price', async () => {
	fixture.quote.mockImplementation(async () => quoted(['done', 'new', 'stopped']));
	const { data } = await fit({ dryRun: true });
	expect(data).toMatchObject({
		directions: ['south', 'east'],
		unchecked: ['north'],
		maxGenerations: 0.1
	});
});

test('a State that needs no fit returns nothing to measure and spends nothing', async () => {
	fixture.target.mockResolvedValue({ stateId: 'angry', views: [], fitted: ['south', 'east'] });
	const dry = await fit({ dryRun: true });
	expect(dry.data).toMatchObject({
		started: false,
		stateId: 'angry',
		nothingToMeasure: true,
		generations: 0,
		reason: expect.stringMatching(/already has joints/)
	});
	fixture.generated = false;
	const start = await fit({ expectedQuote: 'f'.repeat(64) });
	expect(start.data).toMatchObject({ started: false, nothingToMeasure: true });
	fixture.generated = true;
	fixture.template = 'horse';
	expect((await fit({ dryRun: true })).data).toMatchObject({
		nothingToMeasure: true,
		generations: 0,
		reason: expect.stringMatching(/four-legged/)
	});
	expect(fixture.quote).not.toHaveBeenCalled();
	expect(fixture.measure).not.toHaveBeenCalled();
	expect(fixture.authorize).not.toHaveBeenCalled();
	expect(fixture.records.size).toBe(0);
});

test('the quote binds the State and its checks, and a changed one returns quote_changed', async () => {
	const first = (await fit({ dryRun: true })).data as { quote: string };
	// A new Studio attempt id alone does not change the quote.
	expect(((await fit({ dryRun: true })).data as { quote: string }).quote).toBe(first.quote);
	await approve();
	// The State's art changed after the dry run: same price, different checks.
	fixture.quote.mockImplementation(async () => quoted(undefined, 'manifest-2'));
	const { data } = await fit({ expectedQuote: first.quote });
	expect(data).toMatchObject({ started: false, status: 'quote_changed', maxGenerations: 0.3 });
	expect((data as { quote: string }).quote).not.toBe(first.quote);
	expect(fixture.measure).not.toHaveBeenCalled();
	const fresh = await fit({ expectedQuote: undefined });
	expect(fresh.data).toMatchObject({ started: true, maxGenerations: 0.3 });
});

test('a start measures and saves under its receipt, a repeat replays it, and the outcome is saved', async () => {
	await approve();
	let resolve!: () => void;
	fixture.save.mockReturnValue(new Promise<void>((r) => (resolve = r)));
	const first = await fit();
	expect(first.data).toMatchObject({
		started: true,
		kind: 'stateFit',
		stateId: 'angry',
		maxGenerations: 0.3
	});
	const { activityId } = first.data as { activityId: string };
	expect(activityId).toMatch(/^paid:/);
	await vi.waitFor(() => expect(fixture.save).toHaveBeenCalledTimes(1));
	// Studio's checks run under the paid scope, so the queue fences them with this approval.
	expect(fixture.measure).toHaveBeenCalledWith(
		expect.objectContaining({ stateId: 'angry' }),
		undefined,
		activityId
	);
	expect(fixture.save).toHaveBeenCalledWith({ views: [{ direction: 'south' }] });
	expect(fixture.authorize).toHaveBeenCalledWith(
		activityId,
		expect.any(Function),
		undefined,
		expect.objectContaining({ clientName: 'AI app', maximum: expect.any(Number) })
	);

	const again = await fit();
	expect(again.data).toMatchObject({ activityId, repeated: true });
	expect(fixture.measure).toHaveBeenCalledTimes(1);

	fixture.records.set(characterId, fitted('hash-0'));
	fixture.jobs = [job(activityId, 'done')];
	resolve();
	await vi.waitFor(async () =>
		expect((await paidActivity('client-a', [activityId])).agentWork).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					activityId,
					kind: 'stateFit',
					stateId: 'angry',
					outcome: 'saved',
					reportedGenerations: 0.1
				})
			])
		)
	);
});

const job = (activityScope: string, state: string) =>
	({
		activityScope,
		method: 'POST',
		endpoint: '/estimate-skeleton',
		state,
		gens: 0.1,
		jobs: []
	}) as unknown as JobRec;
/** A saved State whose south facing has joints measured on the art hash given. */
function fitted(reference: string, art = 'hash-0') {
	return {
		manifest: {
			items: [
				{
					id: 'body',
					provenance: [],
					layers: [{ cells: { angry: { south: [art], east: ['hash-1'] } } }]
				}
			],
			rig: {
				baseItem: 'body',
				animations: [
					{
						id: 'angry',
						kind: 'state',
						sources: {
							south: {
								route: 'import',
								reference,
								measured: [LABELS.map((label) => ({ x: 0.5, y: 0.5, label }))]
							}
						}
					}
				]
			}
		}
	};
}

test('maps the saved State and the fit jobs to the receipt outcome', () => {
	type Record = Parameters<typeof stateFitOutcome>[0];
	const scope = 'paid:1';
	const record = (reference: string) => fitted(reference) as unknown as Record;
	const facings = ['south', 'east'] as const;
	const outcome = (reference: string, states: string[], running = false) =>
		stateFitOutcome(
			record(reference),
			'angry',
			facings,
			states.map((state) => job(scope, state)),
			running
		);
	expect(outcome('hash-0', ['done'])).toBe('saved');
	// Joints measured on older art are not this fit.
	expect(outcome('old', ['done'], true)).toBeUndefined();
	expect(outcome('old', ['running'])).toBeUndefined();
	// Finished checks never saved (a reload, a changed character) are fitted again at no charge.
	expect(outcome('old', ['done', 'failed'])).toBe('stopped');
	expect(outcome('old', ['failed'])).toBe('failed');
	// A finished check Studio recorded as giving no usable joints failed.
	const unusable = record('old');
	unusable!.manifest.items[0].provenance = [
		{ requestHash: 'sha256:check-1', produced: ['angry/south/0'] }
	] as never;
	expect(
		stateFitOutcome(
			unusable,
			'angry',
			facings,
			[{ ...job(scope, 'done'), requestHash: 'check-1' }, job(scope, 'failed')],
			false
		)
	).toBe('failed');
	// Lost or canceled checks, or none sent here: the shared rules decide.
	expect(outcome('old', ['done', 'lost'])).toBeUndefined();
	expect(outcome('old', ['canceled'])).toBeUndefined();
	expect(outcome('old', [])).toBeUndefined();
	expect(stateFitOutcome(record('hash-0'), 'angry', ['east'], [], false)).toBeUndefined();
});

test('next starts the fit after accept_new_state, then shows the State, saves finished checks or retries', () => {
	const all = () => true;
	const saved = { saved: true, characterId, stateId: 'angry' };
	expect(
		nextSteps('accept_new_state', args, { ...saved, jointFitNeeded: true }, all).map(
			({ tool, args }) => [tool, args]
		)
	).toEqual([
		['fit_state_joints', { characterId, stateId: 'angry' }],
		['render_frames', { characterId, clipId: 'angry' }]
	]);
	expect(
		nextSteps('accept_new_state', args, { ...saved, jointFitNeeded: false }, all).map(
			({ tool }) => tool
		)
	).toEqual(['render_frames']);
	type Settled = 'saved' | 'failed' | 'stopped' | 'canceled';
	const entry = (outcome: Settled) =>
		receiptView({
			fingerprint: 'f',
			activityId: 'paid:1',
			kind: 'stateFit',
			characterId,
			targetId: 'angry',
			name: 'angry',
			startedAt: '2026-12-01T00:00:00.000Z',
			started: true,
			outcome,
			price: { stateId: 'angry', directions: ['south'] }
		}) as unknown as Json;
	const activity = (outcome: Settled) =>
		nextSteps('get_activity', {}, { matched: [entry(outcome)] }, all);
	// No pose step: it could not name a real itemId, so the why says where to get one.
	expect(activity('saved')).toEqual([
		expect.objectContaining({
			tool: 'render_frames',
			args: { characterId, clipId: 'angry' },
			why: expect.stringMatching(/follow a joint.*pose_equipment with its itemId/)
		})
	]);
	// Finished checks that were never saved: a free dry run saves them, with no general stop warning.
	expect(activity('stopped')).toEqual([
		expect.objectContaining({
			tool: 'fit_state_joints',
			args: { characterId, stateId: 'angry', dryRun: true },
			why: expect.stringContaining('at no charge')
		})
	]);
	// A retry already knows the State.
	expect(activity('canceled')).toEqual([
		expect.objectContaining({
			tool: 'fit_state_joints',
			args: { characterId, stateId: 'angry' },
			why: expect.not.stringContaining('adding')
		})
	]);
	expect(activity('failed')).toEqual([
		expect.objectContaining({
			tool: 'render_frames',
			why: expect.stringMatching(/do not resend the fit/)
		})
	]);
});

test('finished checks save at no charge without a budget, and running checks are waited for', async () => {
	fixture.quote.mockImplementation(async () => quoted(['done', 'done', 'stopped']));
	const { data } = await fit({ dryRun: true });
	expect(data).toMatchObject({ started: false, stateId: 'angry', saved: true, generations: 0 });
	expect(fixture.measure).toHaveBeenCalledWith(expect.objectContaining({ generations: 0 }));
	expect(fixture.save).toHaveBeenCalledOnce();
	expect(fixture.authorize).not.toHaveBeenCalled();
	expect(fixture.records.size).toBe(0);
	expect(nextSteps('fit_state_joints', args, data as Json, () => true)).toEqual([
		expect.objectContaining({ tool: 'render_frames', args: { characterId, clipId: 'angry' } })
	]);

	fixture.measure.mockClear();
	fixture.quote.mockImplementation(async () => quoted(['done', 'running', 'done']));
	const running = (await fit({ dryRun: true })).data as Json;
	expect(running).toMatchObject({ checksRunning: true, generations: 0 });
	expect(fixture.measure).not.toHaveBeenCalled();
	expect(nextSteps('fit_state_joints', args, running, () => true)).toEqual([
		expect.objectContaining({ tool: 'get_activity' })
	]);
	// Nothing to measure also leads to seeing the State.
	fixture.target.mockResolvedValue({ stateId: 'angry', views: [], fitted: ['south'] });
	const nothing = (await fit({ dryRun: true })).data as Json;
	expect(nextSteps('fit_state_joints', args, nothing, () => true)).toEqual([
		expect.objectContaining({ tool: 'render_frames', args: { characterId, clipId: 'angry' } })
	]);
});

test('a State whose checks all stopped is refused with the true next step, and another open character is named', async () => {
	const { LocalizedError } = await import('../../src/lib/message.ts');
	fixture.quote.mockRejectedValue(new LocalizedError('unfinished', 'stateGeneration.unfinished'));
	await expect(fit({ dryRun: true })).rejects.toMatchObject({
		code: 'unsupported',
		message: expect.stringMatching(/cannot be measured again here or in Studio.*pose_equipment/)
	});
	fixture.doc.id = 'rig-other';
	await expect(fit({ dryRun: true })).rejects.toMatchObject({
		code: 'not_ready',
		message: expect.stringContaining('open_character')
	});
});
