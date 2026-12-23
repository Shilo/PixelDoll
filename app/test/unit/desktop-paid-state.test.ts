import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { LocalizedError } from '../../src/lib/message.ts';
import type { JobRec } from '../../src/lib/pixellab/queue.ts';
import { creditUsd } from '../../src/lib/pixellab/plans.ts';
import type { Balance } from '../../src/lib/pixellab/routes.ts';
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
import { stateOutcome } from '../../src/studio/automation/paid/stateOutcome.ts';
import { keptStateReceiptKey } from '../../src/lib/store/project.ts';
import type { Json } from '../../src/studio/automation/contract.ts';
import { nextSteps } from '../../src/studio/automation/next.ts';

const fixture = vi.hoisted(() => ({
	records: new Map<string, unknown>(),
	jobs: [] as Partial<JobRec>[],
	app: { key: 'fake-credential', keyRejected: false, balance: null as Balance | null },
	prepare: vi.fn(),
	generate: vi.fn(),
	quoteContinuation: vi.fn(),
	continueRun: vi.fn(),
	referenceFromZip: vi.fn(),
	authorize: vi.fn(),
	defaultModel: 'pro',
	template: undefined as string | undefined,
	characterId: 'rig-fixture'
}));
const { characterId } = fixture;

vi.mock('../../src/lib/app.svelte.ts', () => ({
	app: fixture.app,
	getKeyRevision: () => 0
}));
vi.mock('../../src/lib/pixellab/queue.ts', () => ({
	authorizePaidScope: fixture.authorize,
	live: (job?: { state: string }) => job?.state === 'running' || job?.state === 'queued',
	managedStateSubmitChildId: () => undefined,
	queue: {
		key: fixture.app.key,
		role: 'leader',
		snapshot: () => ({ jobs: fixture.jobs }),
		subscribe: (listener: (snapshot: unknown) => void) => {
			listener({});
			return () => {};
		}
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
	doc: { id: fixture.characterId },
	openingProjectId: () => undefined,
	creates: [],
	gens: [],
	moving: {}
}));
vi.mock('../../src/studio/moveActions.svelte.ts', () => ({
	stateId: (name: string) => name.trim().toLowerCase()
}));
vi.mock('../../src/studio/creationSettings.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../src/studio/creationSettings.ts')>()),
	openingCreationSettings: () => ({ model: fixture.defaultModel })
}));
vi.mock('../../src/studio/automation/stateTools.ts', () => ({
	stateActivityCandidate: async () => 'state-candidate'
}));
vi.mock('../../src/studio/stateGeneration.ts', () => ({
	withStateLock: vi.fn(async (_token: string, work: () => Promise<unknown>) => work()),
	prepareState: fixture.prepare,
	quoteStateContinuation: fixture.quoteContinuation,
	// Studio's rule (stateModelInput): Pro Flash with a reference drops the prompt and Pixen takes no reference.
	stateModelInput: (model: string, description: string, reference?: unknown) => ({
		description: model === 'pro-flash' && reference ? '' : description.trim(),
		reference: model === 'pixen' ? undefined : reference
	})
}));
vi.mock('../../src/studio/stateJobs.svelte.ts', () => ({
	generateState: fixture.generate,
	continueStateRun: fixture.continueRun
}));
vi.mock('../../src/studio/stateGenerationSource.ts', () => ({
	stateGenerationSource: () => ({
		size: { width: 64, height: 64 },
		version: 'source-1',
		views: [{ direction: 'south' }, { direction: 'east' }, { direction: 'north' }]
	})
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
		referenceFromZip: fixture.referenceFromZip,
		characterTarget: async (args: { characterId?: string }) => ({
			id: args.characterId,
			rec: {
				stateGenerations: (
					fixture.records.get(args.characterId ?? '') as { stateGenerations?: unknown }
				)?.stateGenerations,
				manifest: {
					name: 'Ranger',
					rig: {
						template: fixture.template,
						animations: [{ id: 'default', frames: [{ cell: 0, ms: 100 }] }]
					}
				}
			},
			project: {}
		})
	};
});

const facings = ['south', 'east', 'north'];
/** Studio's quote for each model: Pro in one request, Pro Flash in one sheet, Pixen split in two requests. */
const quotes: Record<string, { endpoint: string; batches: number; min: number; max: number }> = {
	pro: { endpoint: '/create-character-state', batches: 1, min: 10, max: 20 },
	'pro-flash': { endpoint: '/edit-image-pro-flash', batches: 1, min: 6, max: 6 },
	pixen: { endpoint: '/edit-image-pixen', batches: 2, min: 2, max: 4 }
};
function prepared(model: string, sourceVersion = 'source-1') {
	const { endpoint, batches, min, max } = quotes[model];
	return {
		projectId: characterId,
		id: 'angry',
		model,
		sourceVersion,
		keyRevision: 0,
		plan: {
			kind: 'ready',
			endpoint,
			batches:
				batches === 1
					? [{ facingIds: facings }]
					: [{ facingIds: ['south'] }, { facingIds: ['east', 'north'] }]
		},
		cost: { kind: 'estimate', minGenerations: min, maxGenerations: max },
		unmeasured: true
	};
}

const signal = () => new AbortController().signal;
const args = { characterId, name: 'Angry', prompt: 'Arms crossed, scowling' };
async function create(
	extra: Record<string, unknown> = {},
	requestId = 'f5c8a3b2-6d4e-4f1a-9b7c-2e3d4c5b6a71'
) {
	const input: Record<string, unknown> = { requestId, ...args, ...extra };
	if (input.dryRun !== true && !('expectedQuote' in input)) {
		const { data } = await paidTools.create_state({ ...input, dryRun: true }, signal(), 'client-a');
		input.expectedQuote = (data as { quote: string }).quote;
	}
	return paidTools.create_state(input, signal(), 'client-a');
}
let visible: Approval | null;
let unsubscribe: () => void;

beforeEach(() => {
	fixture.records.clear();
	fixture.jobs = [];
	fixture.app.balance = null;
	fixture.defaultModel = 'pro';
	fixture.template = undefined;
	fixture.prepare
		.mockReset()
		.mockImplementation(async (...call: unknown[]) => prepared(call[4] as string));
	fixture.generate.mockReset().mockResolvedValue({ token: 't', finished: Promise.resolve() });
	fixture.authorize
		.mockReset()
		.mockImplementation(() => () => ({ postInvoked: true, postCount: 1 }));
	vi.stubGlobal('window', Object.assign({}, { top: undefined }));
	Object.assign(window, { top: window });
	unsubscribe = subscribeApproval((approval) => (visible = approval));
});
afterEach(() => {
	revokePaidSession('client-a');
	revokePaidSession('client-b');
	unsubscribe();
	vi.unstubAllGlobals();
});

async function approve(generations = 50) {
	await paidTools.request_budget({ generations, purpose: 'An angry State' }, signal(), 'client-a');
	answerApproval(visible!.id, true);
	await vi.waitFor(async () =>
		expect((await paidActivity('client-a')).budget).toMatchObject({ active: true })
	);
}

test('a State for a character that is not open names open_character, not a changed price', async () => {
	const dryRun = paidTools.create_state(
		{ ...args, characterId: 'rig-other', dryRun: true },
		signal(),
		'client-a'
	);
	await expect(dryRun).rejects.toMatchObject({
		code: 'not_ready',
		message: expect.stringMatching(/"rig-other" is not the open character\. Call open_character/)
	});
	expect(fixture.prepare).not.toHaveBeenCalled();
});

test('the owner approval names joint fitting after the State is kept', async () => {
	fixture.app.balance = {
		credits: { type: 'usd', usd: 1 },
		subscription: {
			type: 'generations',
			status: 'active',
			plan: 'Tier 2',
			generations: 0,
			total: 100
		}
	};
	const { data: plan } = await create({ dryRun: true });
	expect(plan).toMatchObject({
		approxMaxUsd: creditUsd(20.3, 3),
		modelGuidance: {
			options: expect.arrayContaining([
				expect.objectContaining({
					default: true,
					generations: 20.3,
					approxMaxUsd: creditUsd(20.3, 3)
				})
			])
		}
	});
	await create({ requestId: crypto.randomUUID() });
	expect(visible?.purpose).toMatchObject({
		vars: {
			work: {
				key: 'desktop.generationPurpose.chained',
				vars: { parts: [{ key: 'desktop.generationPurpose.jointsAfterKeep' }] }
			},
			usd: { key: 'desktop.usdCreditEstimate' }
		}
	});
	expect(visible?.generations).toBe(20.3);
	expect(visible?.usd).toBeCloseTo(creditUsd(20.3, 3), 6);
	expect(visible?.usdBasis).toBe('credits');
});
test('a dry run prices every State model with the picker copy and explains the default', async () => {
	const { data } = await create({ dryRun: true });
	expect(data).toMatchObject({
		started: false,
		dryRun: true,
		stateId: 'angry',
		model: 'pro',
		endpoint: '/create-character-state',
		minGenerations: 10,
		generations: 20.3,
		maxGenerations: 20.3,
		jointsAfterReview: { generations: 0.3 },
		jointsMeasured: false,
		modelGuidance: {
			choice: { id: 'pro', model: 'Pro', recommended: true },
			selection: {
				eligible: true,
				resolvedModels: ['Pro'],
				default: { source: 'stateSettings', reason: expect.stringMatching(/Settings for States/) }
			},
			joints: expect.stringMatching(/included in this quote.*after explicit keep/),
			dryRun: { submitsGeneration: false, remoteVerification: expect.any(String) },
			options: [
				expect.objectContaining({
					id: 'pro',
					default: true,
					eligible: true,
					generations: 20.3,
					minGenerations: 10,
					bestFor: expect.any(String),
					tradeoff: expect.any(String),
					retry: { ...args, model: 'pro', dryRun: true }
				}),
				expect.objectContaining({
					id: 'pro-flash',
					model: 'Pro Flash',
					eligible: true,
					generations: 6.3
				}),
				// Several requests are bought under one quote, as Studio's single approval does.
				expect.objectContaining({ id: 'pixen', eligible: true, generations: 4.3 })
			]
		}
	});
	// Each model is priced by Studio's planner without the joint measurement Studio buys on save.
	expect(fixture.prepare).toHaveBeenCalledTimes(3);
	for (const call of fixture.prepare.mock.calls)
		expect(call).toEqual([
			characterId,
			{ clip: 'default', frame: 0 },
			'angry',
			args.prompt,
			expect.any(String),
			undefined,
			false,
			false
		]);
	expect(fixture.generate).not.toHaveBeenCalled();
	expect(fixture.records.size).toBe(0);
});

test('a four-legged State buys no joint checks, asked for or not', async () => {
	fixture.template = 'horse';
	const { data } = await create({ dryRun: true, fitJoints: true });
	expect(data).toMatchObject({
		generations: 20,
		jointsFit: false,
		modelGuidance: { joints: expect.stringMatching(/four-legged body is not measured/) }
	});
	expect(data).not.toHaveProperty('jointsAfterReview');
});

/** Studio's saved attempt after a Pixen State's first request finished and the run stopped before the second. */
function stoppedRecord(scope: string) {
	return {
		manifest: { items: [], rig: { animations: [] } },
		stateGenerations: {
			t: {
				token: 't',
				id: 'angry',
				scope,
				batchHashes: ['hash-0', 'hash-1'],
				source: { clip: 'default', frame: 0 },
				plan: {
					endpoint: '/edit-image-pixen',
					batches: [{ facingIds: ['south'] }, { facingIds: ['east', 'north'] }]
				},
				continuation: { unqueued: [1] }
			}
		}
	};
}

test('a State in several requests is bought under one quote and refunds what a stopped run did not spend', async () => {
	await approve();
	const { data: dry } = await create({ dryRun: true, model: 'pixen' });
	expect(dry).toMatchObject({ model: 'pixen', requests: 2, maxGenerations: 4.3 });
	let stop!: (error: Error) => void;
	fixture.generate.mockResolvedValue({
		token: 't',
		finished: new Promise<void>((_, reject) => (stop = reject))
	});
	const first = await create({ model: 'pixen', expectedQuote: (dry as { quote: string }).quote });
	expect(first.data).toMatchObject({ started: true, kind: 'state', requests: 2 });
	const { activityId } = first.data as { activityId: string };
	await vi.waitFor(() => expect(fixture.generate).toHaveBeenCalledTimes(1));
	expect(fixture.generate.mock.calls[0][0]).toMatchObject({ model: 'pixen', scope: activityId });

	// The first request finished (2 generations); the run stopped before it sent the second.
	fixture.records.set(characterId, stoppedRecord(activityId));
	fixture.jobs = [
		{
			activityScope: activityId,
			requestHash: 'hash-0',
			tag: 'studio-state',
			method: 'POST',
			endpoint: '/edit-image-pixen',
			state: 'done',
			submittedAt: 1,
			gens: 2,
			usd: 0,
			jobs: []
		}
	];
	vi.spyOn(console, 'error').mockImplementation(() => {});
	stop(new Error('PixelLab stopped the run.'));
	await vi.waitFor(async () =>
		expect((await paidActivity('client-a', [activityId])).agentWork).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					activityId,
					outcome: 'stopped',
					stoppedState: {
						keptViews: ['south'],
						remainingViews: ['east', 'north'],
						continuable: true
					},
					reportedGenerations: 2
				})
			])
		)
	);
	// The budget reserved all 4 and keeps only the 2 charged.
	const activity = await paidActivity('client-a', [activityId]);
	expect(activity.budget).toMatchObject({ remaining: 48 });
	// get_activity points to continue_state, not to a warning against resending.
	expect(nextSteps('get_activity', {}, activity as unknown as Json, () => true)).toEqual([
		expect.objectContaining({
			tool: 'continue_state',
			args: { characterId, stateId: 'angry' }
		})
	]);
});

test('continue_state prices the unsent views, starts under its own receipt and replays a repeated requestId', async () => {
	await approve();
	let stop!: (error: Error) => void;
	fixture.generate.mockResolvedValue({
		token: 't',
		finished: new Promise<void>((_, reject) => (stop = reject))
	});
	vi.spyOn(console, 'error').mockImplementation(() => {});
	const first = await create({ model: 'pixen' });
	const original = (first.data as { activityId: string }).activityId;
	fixture.records.set(characterId, stoppedRecord(original));
	fixture.jobs = [
		{
			activityScope: original,
			requestHash: 'hash-0',
			tag: 'studio-state',
			method: 'POST',
			endpoint: '/edit-image-pixen',
			state: 'done',
			gens: 2,
			usd: 0,
			jobs: []
		}
	];
	stop(new Error('PixelLab stopped the run.'));
	await vi.waitFor(async () =>
		expect((await paidActivity('client-a', [original])).agentWork).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ activityId: original, outcome: 'stopped' })
			])
		)
	);
	const quote = {
		projectId: characterId,
		token: 't',
		keyRevision: 0,
		missing: [1],
		keptViews: 1,
		remainingViews: 2,
		lostViews: [] as string[],
		cost: { kind: 'fixed', minGenerations: 2, maxGenerations: 2 }
	};
	fixture.quoteContinuation.mockReset().mockResolvedValue(quote);
	fixture.continueRun.mockReset().mockResolvedValue(undefined);
	const proceed = (extra: Record<string, unknown>, session = 'client-a') =>
		paidTools.continue_state({ characterId, stateId: 'angry', ...extra }, signal(), session);

	const { data: dry } = await proceed({ dryRun: true });
	expect(dry).toMatchObject({
		dryRun: true,
		stateId: 'angry',
		continuation: true,
		continuationOf: original,
		keptViews: ['south'],
		remainingViews: ['east', 'north'],
		requests: 1,
		maxGenerations: 2,
		quote: expect.stringMatching(/^[0-9a-f]{64}$/),
		requestId: expect.any(String)
	});
	expect(fixture.quoteContinuation).toHaveBeenCalledWith(characterId, 't');
	// A paid view whose artwork cannot be read is not reported as kept.
	fixture.quoteContinuation.mockResolvedValueOnce({
		...quote,
		keptViews: 0,
		lostViews: ['south']
	});
	expect((await proceed({ dryRun: true })).data).toMatchObject({
		keptViews: [],
		lostViews: ['south'],
		remainingViews: ['east', 'north']
	});
	// Only the connection that started the State may continue it.
	await expect(proceed({ dryRun: true }, 'client-b')).rejects.toThrow(/another connection started/);

	const { quote: expectedQuote, requestId } = dry as { quote: string; requestId: string };
	await expect(proceed({ requestId: 'not-a-uuid', expectedQuote })).rejects.toThrow(/UUID v4/);
	const started = await proceed({ expectedQuote, requestId });
	expect(started.data).toMatchObject({ started: true, kind: 'state', continuation: true });
	const { activityId } = started.data as { activityId: string };
	expect(activityId).not.toBe(original);
	await vi.waitFor(() =>
		expect(fixture.continueRun).toHaveBeenCalledWith(
			quote,
			'angry',
			activityId,
			expect.any(Function)
		)
	);
	const again = await proceed({ expectedQuote, requestId });
	expect(again.data).toMatchObject({ activityId, repeated: true });
	expect(fixture.continueRun).toHaveBeenCalledTimes(1);
	const takeover = () =>
		paidTools.request_operation_control({ characterId, activityId }, signal(), 'client-b');
	vi.mocked(
		(await import('../../src/studio/stateGeneration.ts')).withStateLock
	).mockRejectedValueOnce(new LocalizedError('In use.', 'stateGeneration.unfinished'));
	const contended = takeover();
	await vi.waitFor(() => expect(visible?.kind).toBe('control'));
	answerApproval(visible!.id, true);
	await expect(contended).rejects.toMatchObject({ code: 'busy' });
	const takeOver = takeover();
	await vi.waitFor(() => expect(visible?.kind).toBe('control'));
	answerApproval(visible!.id, true);
	await expect(takeOver).resolves.toMatchObject({
		data: { activityId: original, control: 'granted' }
	});
	const recheckOwner = fixture.continueRun.mock.calls[0][3];
	await expect(recheckOwner()).rejects.toThrow(/another connection started/);
	await expect(proceed({ dryRun: true }, 'client-b')).resolves.toMatchObject({
		data: { continuationOf: original }
	});
	expect((await paidActivity('client-a', [activityId])).agentWork).toContainEqual(
		expect.objectContaining({
			activityId,
			requestId,
			stateControl: { activityId: original, ownedByThisConnection: false }
		})
	);
	expect((await paidActivity('client-b', [activityId], [activityId])).agentWork).toContainEqual(
		expect.objectContaining({
			activityId,
			ownedByThisConnection: false,
			stateControl: { activityId: original, ownedByThisConnection: true }
		})
	);
	fixture.records.set(characterId, {
		manifest: { rig: { animations: [{ id: 'angry', kind: 'state' }] } }
	});
	fixture.records.set(keptStateReceiptKey(original), { characterId, stateId: 'angry' });
	for (const [session, id] of [
		['client-b', original],
		['client-a', activityId]
	])
		expect((await paidActivity(session, [id])).agentWork).toContainEqual(
			expect.objectContaining({ activityId: id, outcome: 'saved' })
		);
});

test('a reference ZIP is sent as Studio sends it and makes the prompt optional, except for Pixen', async () => {
	const reference = { base64: 'cG5n', width: 32, height: 32 };
	fixture.referenceFromZip.mockReset().mockResolvedValue(reference);
	const referenceZip = { fileName: 'pose.zip', archiveSha256: 'a'.repeat(64) };
	const { data } = await create({ dryRun: true, prompt: '', referenceZip });
	expect(fixture.referenceFromZip).toHaveBeenCalledWith(
		referenceZip,
		{ width: 512, height: 512 },
		undefined,
		expect.any(AbortSignal)
	);
	expect(fixture.prepare).toHaveBeenCalledWith(
		characterId,
		expect.anything(),
		'angry',
		'',
		'pro',
		reference,
		false,
		false
	);
	expect(fixture.prepare).not.toHaveBeenCalledWith(
		...Array(4).fill(expect.anything()),
		'pixen',
		...Array(3).fill(expect.anything())
	);
	expect(data).toMatchObject({
		modelGuidance: {
			options: expect.arrayContaining([
				expect.objectContaining({
					eligible: false,
					ineligibleReason: expect.stringMatching(/no reference image/)
				})
			])
		}
	});
	await expect(create({ dryRun: true, prompt: '' })).rejects.toThrow(/Describe the State/);
});

test('the quote binds the model and the plan, and a changed plan returns quote_changed', async () => {
	const pro = (await create({ dryRun: true })).data as { quote: string };
	const flash = (await create({ dryRun: true, model: 'pro-flash' })).data as { quote: string };
	expect(pro.quote).toMatch(/^[0-9a-f]{64}$/);
	expect(flash.quote).not.toBe(pro.quote);
	await approve();
	// The source frame changed after the dry run: Studio's plan differs, so the start prices it again.
	fixture.prepare.mockImplementation(async (...call: unknown[]) =>
		prepared(call[4] as string, 'source-2')
	);
	const { data } = await create({ expectedQuote: pro.quote });
	expect(data).toMatchObject({ started: false, status: 'quote_changed', maxGenerations: 20.3 });
	expect((data as { quote: string }).quote).not.toBe(pro.quote);
	expect(fixture.generate).not.toHaveBeenCalled();
});

test('a start buys the State under its receipt and a repeat replays it instead of spending again', async () => {
	await approve();
	let resolve!: () => void;
	fixture.generate.mockResolvedValue({
		token: 't',
		finished: new Promise<void>((r) => (resolve = r))
	});
	const first = await create();
	expect(first.data).toMatchObject({
		started: true,
		kind: 'state',
		stateId: 'angry',
		maxGenerations: 20.3
	});
	const { activityId } = first.data as { activityId: string };
	expect(activityId).toMatch(/^paid:/);
	await vi.waitFor(() => expect(fixture.generate).toHaveBeenCalledTimes(1));
	// Studio's attempt carries the paid scope, so the queue fences its one request with this approval.
	expect(fixture.generate.mock.calls[0]).toEqual([
		expect.objectContaining({ id: 'angry', model: 'pro', unmeasured: true, scope: activityId }),
		false
	]);
	expect(fixture.authorize).toHaveBeenCalledWith(
		activityId,
		expect.any(Function),
		undefined,
		expect.objectContaining({ clientName: 'AI app', maximum: expect.any(Number) })
	);

	const again = await create();
	expect(again.data).toMatchObject({ activityId, repeated: true });
	expect(fixture.generate).toHaveBeenCalledTimes(1);

	// The views are back: Studio saved the attempt under this scope and its job finished.
	fixture.records.set(characterId, {
		manifest: { items: [], rig: { animations: [] } },
		stateGenerations: {
			t: {
				token: 't',
				id: 'angry',
				scope: activityId,
				source: { clip: 'default', frame: 0 },
				plan: { endpoint: '/edit-images-v2', batches: [{ facingIds: facings }] }
			}
		}
	});
	fixture.jobs = [
		{
			activityScope: activityId,
			tag: 'studio-state',
			method: 'POST',
			endpoint: '/edit-images-v2',
			state: 'done',
			gens: 18,
			jobs: []
		}
	];
	resolve();
	await vi.waitFor(async () =>
		expect((await paidActivity('client-a', [activityId])).agentWork).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					activityId,
					kind: 'state',
					stateId: 'angry',
					outcome: 'review',
					candidateId: 'state-candidate',
					reportedGenerations: 18
				})
			])
		)
	);
});

test('Studio errors that are not about the model refuse the call', async () => {
	fixture.prepare.mockRejectedValue(
		new LocalizedError('That State name is unavailable.', 'stateCapture.takenName')
	);
	await expect(create({ dryRun: true })).rejects.toThrow(/already used or pending/);
	fixture.prepare.mockRejectedValue(
		new LocalizedError(
			'Connect to PixelLab to check the route and price.',
			'stateGeneration.connect'
		)
	);
	await expect(create({ dryRun: true })).rejects.toMatchObject({ code: 'needs_user' });
	await expect(create({ dryRun: true, frame: 3 })).rejects.toThrow(
		/Choose a frame of "default" as render_frames numbers it: 0\./
	);
	await expect(create({ dryRun: true, model: 'legacy' })).rejects.toThrow(/Choose a State model/);
});

test('maps the saved attempt and its job to the receipt outcome', () => {
	const scope = 'paid:1';
	const attempt = {
		token: 't',
		id: 'angry',
		scope,
		source: { clip: 'default', frame: 0 },
		plan: { endpoint: '/edit-images-v2', batches: [{ facingIds: ['south'] }] }
	};
	const record = (withAttempt: boolean, saved = false) =>
		({
			manifest: { rig: { animations: saved ? [{ id: 'angry', kind: 'state' }] : [] } },
			stateGenerations: withAttempt ? { t: attempt } : {}
		}) as unknown as Parameters<typeof stateOutcome>[0];
	const job = (state: string) =>
		[
			{
				activityScope: scope,
				tag: 'studio-state',
				method: 'POST',
				endpoint: '/edit-images-v2',
				state
			}
		] as JobRec[];
	expect(stateOutcome(record(true), scope, job('running'), false)).toBe('running');
	expect(stateOutcome(record(true), scope, job('done'), true)).toBe('running');
	expect(stateOutcome(record(true), scope, job('done'), false)).toBe('review');
	expect(stateOutcome(record(true), scope, job('failed'), false)).toBe('failed');
	// A clip or attempt that reused the same name has no evidence this attempt was kept.
	expect(stateOutcome(record(false, true), scope, [], false)).toBeUndefined();
	expect(stateOutcome(record(false), scope, [], false)).toBeUndefined();
	expect(stateOutcome(record(true), 'paid:2', job('done'), false)).toBeUndefined();
	// A failed attempt that is gone was discarded, so get_activity stops recommending delete_new_state.
	expect(stateOutcome(record(false), scope, [], false, 'failed')).toBe('discarded');
	expect(stateOutcome(record(false), scope, [], true, 'failed')).toBeUndefined();
	expect(stateOutcome(null, scope, [], false, 'failed')).toBeUndefined();
});
