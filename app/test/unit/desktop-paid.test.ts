import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { deferred } from './deferred.ts';
import { authorizePaidScope, type JobRec } from '../../src/lib/pixellab/queue.ts';
import * as debug from '../../src/lib/debug/log.ts';
import { sha256, stableStringify } from '../../src/lib/image/hash.ts';
import { keptMoveReceiptKey } from '../../src/lib/store/project.ts';
import { message } from '../../src/lib/message.ts';
import { APPROVE_FIELD, bindContext } from '../../src/studio/automation/callContext.ts';
import { confirmRequest } from '../../src/studio/automation/confirmRequest.ts';
import { presentResult } from '../../src/studio/automation/presentResult.ts';
import { openStudioAssistant } from '../../src/studio/automation/assistant.ts';
import {
	AgentError,
	errorData,
	MoveAdmissionError,
	SENT_CHARGE_NOTE,
	UUID_V4,
	WorkAdmissionError
} from '../../src/studio/automation/contract.ts';
import {
	answerApproval,
	askApproval,
	confirmIrreversible,
	failApproval,
	subscribeApproval,
	type Approval
} from '../../src/studio/automation/paid/approval.ts';
import {
	GRANT_DURATION_MS,
	Grant,
	type StoredReceipt
} from '../../src/studio/automation/paid/ledger.ts';
import {
	paidActivity,
	paidBudget,
	paidTools,
	reconcilePaidActivity,
	recordFixDecision,
	requireDraftOwner,
	revokePaidSession,
	startReviewedFit
} from '../../src/studio/automation/paid/index.ts';

const fixture = vi.hoisted(() => ({
	revision: 0,
	records: new Map<string, unknown>(),
	jobs: [] as JobRec[],
	gens: [] as {
		draft: { rigId: string; spec: { id: string }; activityScope?: string };
		phase: string;
	}[],
	beforeUpdate: undefined as (() => void) | undefined,
	beforeCharacterPlan: undefined as (() => Promise<void>) | undefined,
	read: vi.fn(),
	onCommit: undefined as (() => void) | undefined,
	failedWrite: false,
	postInvoked: true,
	cancelScope: vi.fn(),
	cancelQueuedScope: vi.fn(),
	dismissStoppedMove: vi.fn(),
	dismissStoppedSetup: vi.fn(),
	stoppedSetup: null as { projectId: string; activityScope: string } | null,
	reviewMoveRecovery: vi.fn(),
	keepMoveBody: vi.fn(),
	reuseEquipment: vi.fn(),
	savedItemFramesUsable: vi.fn(),
	moving: {
		projectId: '',
		spec: null as { id: string; activityScope: string } | null,
		queued: [] as { projectId: string; spec: { id: string; activityScope?: string } }[]
	},
	/** The paid start Studio holds in its Move queue, as queueMoves received it. */
	queued: undefined as import('../../src/studio/state.svelte.ts').PaidMoveWork | undefined,
	queueMoves: vi.fn(),
	cancelQueuedPaidMoves: vi.fn(),
	scopeCanceled: false,
	remainingStopped: false,
	admit: vi.fn(),
	/** Stands in for a Studio default, such as the Move model, that the next plan resolves. */
	model: 'skeleton-v3',
	warnings: false,
	start: vi.fn(
		async (_options?: {
			setTarget(id: string): Promise<void>;
			receipt?: { activityId: string };
		}) => {}
	),
	state: { key: 'fake-credential', keyRejected: false, balance: null },
	paused: null as string | null,
	queueCancel: vi.fn(async (_id: string) => {}),
	resume: vi.fn(),
	review: {
		reviewPaidAttempt: vi.fn(),
		runFreeChoice: vi.fn(),
		downloadPaidChoice: vi.fn(),
		discardFailedCreate: vi.fn(),
		choiceRun: vi.fn(async () => {})
	},
	listeners: new Set<(snapshot: { role: string }) => void>()
}));
vi.mock('../../src/studio/automation/paid/hostForms.ts', () => ({
	approvalForm: () => ({
		mode: 'form',
		message: 'Approve spending',
		requestedSchema: { type: 'object', required: ['approve'], properties: {} }
	})
}));
vi.mock('../../src/desktop/approvals.ts', () => ({ installApprovals: () => () => {} }));
vi.mock('../../src/studio/automation/freeTools.ts', () => ({ freeTools: {} }));
vi.mock('../../src/lib/app.svelte.ts', () => ({
	app: fixture.state,
	getKeyRevision: () => fixture.revision
}));
vi.mock('../../src/lib/pixellab/queue.ts', () => ({
	authorizePaidScope: vi.fn(() => () => ({
		postInvoked: fixture.postInvoked,
		postCount: Number(fixture.postInvoked),
		canceledBeforeSubmit: fixture.scopeCanceled ? true : undefined,
		remainingSubmissionsStopped: fixture.remainingStopped ? true : undefined
	})),
	stopPaidScopeSubmissions: fixture.cancelScope,
	live: (job?: JobRec) =>
		!!job && (job.state === 'queued' || job.state === 'submitting' || job.state === 'running'),
	queue: {
		key: fixture.state.key,
		cancelQueuedPaidScope: fixture.cancelQueuedScope,
		role: 'leader',
		snapshot: () => ({ jobs: fixture.jobs, paused: fixture.paused }),
		cancel: fixture.queueCancel,
		resume: fixture.resume,
		subscribe: (listener: (snapshot: { role: string }) => void) => {
			fixture.listeners.add(listener);
			return () => fixture.listeners.delete(listener);
		}
	}
}));
vi.mock('../../src/lib/store/db.ts', () => ({
	get: async (store: string, key: string) => {
		fixture.read(store, key);
		return structuredClone(fixture.records.get(key));
	},
	update: async (
		_store: string,
		key: string,
		update: (value: unknown, related: (key: string) => unknown) => unknown,
		relatedKeys: string[] = [],
		_preserve?: unknown,
		consume: string[] = []
	) => {
		if (fixture.failedWrite) throw new Error('Mock storage unavailable');
		fixture.beforeUpdate?.();
		const result = update(structuredClone(fixture.records.get(key)), (relatedKey) =>
			relatedKeys.includes(relatedKey)
				? structuredClone(fixture.records.get(relatedKey))
				: undefined
		);
		for (const consumed of consume) fixture.records.delete(consumed);
		fixture.records.set(key, structuredClone(result));
		fixture.onCommit?.();
		return structuredClone(result);
	}
}));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	paidStudioReady: () => true,
	creates: [],
	gens: fixture.gens,
	moving: fixture.moving,
	stoppedMove: () => !!fixture.moving.spec,
	moveInProgress: () => false,
	stoppedMoveDetails: () => ({
		partialResultSaved: false,
		hasPendingJobs: false,
		mayHaveUnknownCharge: false
	}),
	dismissStoppedMove: fixture.dismissStoppedMove,
	dismissStoppedSetup: fixture.dismissStoppedSetup,
	queueMoves: fixture.queueMoves,
	cancelQueuedPaidMoves: fixture.cancelQueuedPaidMoves,
	stoppedSetup: () => fixture.stoppedSetup,
	keepMoveBody: fixture.keepMoveBody,
	startMove: fixture.reuseEquipment,
	settingUp: {}
}));
vi.mock('../../src/studio/create.ts', () => ({
	reviewMoveRecovery: fixture.reviewMoveRecovery,
	savedItemFramesUsable: fixture.savedItemFramesUsable
}));
vi.mock('../../src/studio/automation/paid/paidReview.ts', () => ({
	...fixture.review,
	settlesSoon: async (work: Promise<unknown>) => (await work, true),
	paidChoicePlan: (receipt: StoredReceipt, args: Record<string, unknown>) => ({
		plan: {
			kind: receipt.kind,
			characterId: receipt.characterId,
			name: 'Walk',
			purpose: message('desktop.generationPurpose.paidOption', { name: 'Walk', option: 'Retry' }),
			moveId: receipt.moveId,
			maximum: 3,
			tier: 0,
			price: { optionId: args.optionId, fromActivityId: receipt.activityId, generations: 3 },
			binding: { activityId: receipt.activityId, optionId: args.optionId },
			start: fixture.review.choiceRun
		}
	})
}));
vi.mock('../../src/studio/automation/paid/setupPlan.ts', () => ({
	setupRigPlan: () => ({
		plan: {
			kind: 'setup',
			characterId: 'rig-fixture',
			name: 'Fixture',
			purpose: message('desktop.generationPurpose.setup', { character: 'Fixture' }),
			maximum: 0.25,
			tier: 0,
			price: { generations: 0.25 },
			start: fixture.start
		}
	})
}));
vi.mock('../../src/studio/automation/paid/plans.ts', () => {
	const plan =
		(kind: string) =>
		(args: Record<string, unknown> = {}) => ({
			...(fixture.warnings && { unacceptedWarnings: args.acceptWarnings !== true }),
			plan: {
				kind,
				characterId: 'rig-fixture',
				name: 'Fixture',
				purpose: message('desktop.generationPurpose.character', { character: 'Fixture' }),
				maximum: 2 + Number(args.fitAllowance ?? 0),
				tier: 0,
				...(kind === 'equipment'
					? {
							moveId: 'walk',
							targetId: 'hat',
							price: {
								generations: 1,
								directions: ['south'],
								...(fixture.warnings && { warnings: ['Fit warning'] })
							}
						}
					: {
							price: {
								generations: 1,
								...(fixture.warnings && { warnings: ['Fit warning'] }),
								...(kind === 'move' && { model: fixture.model }),
								...(typeof args.fitAllowance === 'number' && {
									itemsAfterReview: {
										...(kind === 'item' ? { moveIds: ['walk', 'run'] } : { itemIds: ['hat'] }),
										generations: args.fitAllowance
									}
								})
							}
						}),
				start: fixture.start,
				...(kind === 'move' || kind === 'equipment'
					? {
							moveId: 'walk',
							admit: fixture.admit,
							moveSpecs: (activityScope: string) => [{ id: 'walk', activityScope }]
						}
					: {})
			}
		});
	return {
		characterPlan: async (args: Record<string, unknown>) => {
			await fixture.beforeCharacterPlan?.();
			return plan('character')(args);
		},
		itemPlan: plan('item'),
		movePlan: plan('move'),
		// Several itemIds share one receipt that prices each item in price.items.
		equipmentPlan: (args: { itemIds?: string[]; itemId?: string; moveIds?: string[] }) => {
			const planned = plan('equipment')(args);
			if (args.moveIds)
				return {
					...planned,
					plan: {
						...planned.plan,
						price: {
							...planned.plan.price,
							skipped: [],
							items: args.moveIds.map((moveId) => ({
								moveId,
								itemId: args.itemId,
								directions: ['south']
							}))
						}
					}
				};
			if (!args.itemIds) return planned;
			const single = { ...planned.plan, targetId: undefined };
			const items = args.itemIds.map((itemId) => ({
				itemId,
				directions: ['south'],
				generations: 1
			}));
			return {
				...planned,
				plan: {
					...single,
					price: {
						...single.price,
						generations: 2,
						directions: ['south'],
						itemIds: args.itemIds,
						items
					}
				}
			};
		}
	};
});

const signal = () => new AbortController().signal;
type PaidTool = Exclude<keyof typeof paidTools, 'request_budget'>;
/** Returns the arguments with the quote their dry run reports, as a client would start them. */
async function quoted<T extends Record<string, unknown>>(tool: PaidTool, args: T) {
	const { data } = await paidTools[tool]({ ...args, dryRun: true }, signal(), 'quote-reader');
	return {
		requestId: crypto.randomUUID(),
		...args,
		expectedQuote: (data as { quote: string }).quote
	};
}
/** A fixed UUID v4 per number, so a test can name the request it repeats. */
const fixtureId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const start = async (session: string, requestId = fixtureId(1), extra = {}) =>
	paidTools.create_character(
		await quoted('create_character', { requestId, details: 'A green knight', ...extra }),
		signal(),
		session
	);
let visible: Approval | null;
let unsubscribe: () => void;

beforeEach(() => {
	fixture.read.mockClear();
	fixture.start.mockClear();
	fixture.admit.mockReset();
	fixture.cancelScope.mockReset();
	fixture.cancelQueuedScope.mockReset();
	fixture.dismissStoppedMove.mockReset();
	fixture.dismissStoppedSetup.mockReset();
	fixture.stoppedSetup = null;
	fixture.reviewMoveRecovery.mockReset();
	fixture.keepMoveBody.mockReset();
	fixture.reuseEquipment.mockReset();
	fixture.savedItemFramesUsable.mockReset();
	fixture.moving.projectId = '';
	fixture.moving.spec = null;
	fixture.moving.queued = [];
	fixture.queued = undefined;
	// Studio's queue as the paid start sees it: queued Moves wait, and a waiting start can leave it once.
	fixture.queueMoves
		.mockReset()
		.mockImplementation(
			async (
				projectId: string,
				specs: { id: string; activityScope: string }[],
				work: NonNullable<typeof fixture.queued>
			) => {
				fixture.queued = work;
				fixture.moving.queued = specs.map((spec) => ({ projectId, spec }));
				return true;
			}
		);
	fixture.cancelQueuedPaidMoves.mockReset().mockImplementation(async () => {
		const work = fixture.queued;
		if (!work) return false;
		fixture.queued = undefined;
		fixture.moving.queued = [];
		work.settled();
		return true;
	});
	fixture.scopeCanceled = false;
	fixture.remainingStopped = false;
	fixture.records.clear();
	fixture.jobs = [];
	fixture.paused = null;
	fixture.queueCancel.mockClear();
	fixture.resume.mockClear();
	for (const mock of Object.values(fixture.review)) mock.mockReset();
	fixture.gens.length = 0;
	fixture.failedWrite = false;
	fixture.postInvoked = true;
	fixture.beforeUpdate = undefined;
	fixture.beforeCharacterPlan = undefined;
	fixture.onCommit = undefined;
	fixture.revision = 0;
	fixture.model = 'skeleton-v3';
	fixture.warnings = false;
	const top = new EventTarget();
	Object.assign(top, { top });
	vi.stubGlobal('window', top);
	unsubscribe = subscribeApproval((approval) => (visible = approval));
});
afterEach(() => {
	revokePaidSession('client-a');
	revokePaidSession('client-b');
	unsubscribe();
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

/** What is left of the session's active budget, which a new request adds to. */
const carriedFrom = async (session: string) => {
	const budget = await paidBudget(session);
	return budget.active ? budget.remaining : 0;
};

async function request(session: string, generations: number) {
	const carried = await carriedFrom(session);
	await paidTools.request_budget({ generations, purpose: 'Draw a knight' }, signal(), session);
	expect(visible).toMatchObject({
		purpose: 'Draw a knight',
		generations: generations + carried,
		clientLabel: 'AI app'
	});
	expect(visible?.carried).toBe(carried || undefined);
	return visible!.id;
}

test('a named AI app gets the budget answer in the same call, and canceling the call withdraws it', async () => {
	const ask = (controller = new AbortController()) =>
		paidTools.request_budget(
			{ generations: 3, purpose: 'Draw a knight' },
			controller.signal,
			'client-a',
			'claude-code'
		);
	const answered = ask();
	await vi.waitFor(() => expect(visible).toMatchObject({ generations: 3 }));
	expect(answerApproval(visible!.id, true)).toBe(true);
	await expect(answered).resolves.toMatchObject({ data: { answer: 'allowed' } });
	const controller = new AbortController();
	const left = ask(controller);
	await vi.waitFor(() => expect(visible?.id).not.toBe(undefined));
	const id = visible!.id;
	controller.abort();
	await expect(left).resolves.toMatchObject({ data: { answer: 'canceled' } });
	expect(answerApproval(id, true)).toBe(false);
});

test('an approval prompt that cannot be shown reports not_ready and is not a refusal', async () => {
	for (let attempt = 0; attempt < 3; attempt++) {
		const id = await request('client-a', 2);
		expect(failApproval(id)).toBe(true);
		await vi.waitFor(async () =>
			expect((await paidBudget('client-a')).request).toMatchObject({
				answer: 'unavailable',
				error: { code: 'not_ready' }
			})
		);
	}
	// Three failures still leave the two-refusal limit untouched.
	const id = await request('client-a', 2);
	expect(answerApproval(id, true)).toBe(true);
	await vi.waitFor(async () =>
		expect((await paidBudget('client-a')).request).toMatchObject({ answer: 'allowed' })
	);
});

test('an irreversible action asks once, spends nothing and refuses unless the user allows it', async () => {
	const ask = (answer?: boolean) => {
		const pending = confirmIrreversible('Delete “Hat” permanently', 'Agent\nA', signal());
		const prompt = visible!;
		expect(prompt).toMatchObject({
			kind: 'irreversible',
			generations: 0,
			purpose: 'Delete “Hat” permanently',
			clientLabel: 'AgentA'
		});
		if (answer === undefined) failApproval(prompt.id);
		else answerApproval(prompt.id, answer);
		return pending;
	};
	await expect(ask(true)).resolves.toBeUndefined();
	await expect(ask(false)).rejects.toMatchObject({ code: 'needs_user', message: /declined/ });
	await expect(ask()).rejects.toMatchObject({ code: 'not_ready' });
	expect(await paidBudget('client-a')).toMatchObject({ active: false });
});

test('an unexpected tool failure identifies the error without logging a remembered key', () => {
	vi.spyOn(debug, 'debugKeys').mockReturnValue(['synthetic-secret']);
	const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
	const result = errorData(new TypeError('failed for synthetic-secret'));
	expect(result.code).toBe('failed');
	expect(result.error).not.toContain('synthetic-secret');
	expect(log).toHaveBeenCalledWith(expect.stringContaining('TypeError: failed for [PixelLab key]'));
	expect(JSON.stringify(log.mock.calls)).not.toContain('synthetic-secret');
});

test('in-app chats cannot spend each other’s budget and can replay across reconnection without a new start', async () => {
	const first = openStudioAssistant();
	const second = openStudioAssistant();
	try {
		await first.call('request_budget', { generations: 5, purpose: 'Draw a knight' });
		expect(visible).not.toBeNull();
		expect(answerApproval(visible!.id, true)).toBe(true);
		const input = await quoted('create_character', {
			details: 'A green knight',
			requestId: crypto.randomUUID()
		});
		const other = await second.call('create_character', {
			...input,
			details: 'Another knight',
			expectedQuote: undefined,
			requestId: crypto.randomUUID()
		});
		expect(other.data).toMatchObject({ outcome: 'waiting_approval', started: false });
		expect(visible?.generations).toBe(2);
		expect(answerApproval(visible!.id, false)).toBe(true);
		const { data } = await first.call('create_character', input);
		first.close();
		expect(() => first.call('create_character', input)).toThrow(/canceled/);
		expect(await second.call('create_character', input)).toMatchObject({
			data: {
				repeated: true,
				activityId: (data as { activityId: string }).activityId,
				budget: { active: false, remaining: 0 }
			}
		});
		expect(fixture.start).toHaveBeenCalledOnce();
	} finally {
		first.close();
		second.close();
	}
});

test('rig setup recovers the saved activity without running a new setup', async () => {
	const input = await quoted('setup_character_rig', {
		characterId: 'rig-fixture',
		requestId: crypto.randomUUID()
	});
	await expect(
		paidTools.setup_character_rig({ ...input, maxGenerations: 0.1 }, signal(), 'client-a')
	).resolves.toMatchObject({
		data: { status: 'price_above_cap' }
	});
	expect(fixture.start).not.toHaveBeenCalled();
	const approval = await request('client-a', 1);
	expect(answerApproval(approval, true)).toBe(true);
	fixture.start.mockImplementationOnce(async (options) => {
		fixture.records.set(input.characterId, { setupReceipt: options?.receipt?.activityId });
	});
	const started = await paidTools.setup_character_rig(input, signal(), 'client-a');
	const { activityId } = started.data as { activityId: string };
	await vi.waitFor(async () => {
		expect(await paidTools.setup_character_rig(input, signal(), 'client-b')).toMatchObject({
			data: { activityId, outcome: 'saved', repeated: true }
		});
	});
	expect(fixture.start).toHaveBeenCalledOnce();
	// Finished work is not restarted by replay: another copy needs the fresh id the dry run offers.
	const { data: again } = await paidTools.setup_character_rig(
		{ characterId: 'rig-fixture', dryRun: true },
		signal(),
		'client-a'
	);
	expect(again).toMatchObject({
		existingActivityId: activityId,
		pendingReceipt: { outcome: 'saved' },
		requestId: expect.stringMatching(UUID_V4),
		nextAction: expect.stringContaining('another copy')
	});
	expect((again as { requestId: string }).requestId).not.toBe(input.requestId);
});

test('late rig setup admission reports the blocker on its unpaid receipt', async () => {
	const requestId = crypto.randomUUID();
	const input = await quoted('setup_character_rig', { characterId: 'rig-fixture', requestId });
	const approval = await request('client-a', 1);
	expect(answerApproval(approval, true)).toBe(true);
	fixture.postInvoked = false;
	fixture.start.mockRejectedValueOnce(new WorkAdmissionError('setup_running', 'busy'));
	await paidTools.setup_character_rig(input, signal(), 'client-a');
	await vi.waitFor(async () => {
		expect(await paidTools.setup_character_rig(input, signal(), 'client-a')).toMatchObject({
			data: {
				outcome: 'stopped',
				stopReason: 'setup_running',
				stopAction: expect.stringContaining('Wait for the current rig setup'),
				reportedGenerations: 0,
				budget: { remaining: 1 }
			}
		});
	});
	expect(fixture.start).toHaveBeenCalledOnce();
});

test('two WebMCP calls from the same tab cannot share a generation approval', async () => {
	vi.stubGlobal('document', { modelContext: { registerTool: vi.fn() } });
	let allowed = true;
	vi.stubGlobal('sessionStorage', { getItem: () => (allowed ? '1' : null) });
	const session = 'webmcp:tab-fixture';
	const first = start(session, fixtureId(21));
	await vi.waitFor(() =>
		expect(visible).toMatchObject({
			singleUse: true,
			generations: 2,
			purpose: message('desktop.generationPurpose.character', { character: 'Fixture' })
		})
	);
	await expect(start(session, fixtureId(22))).rejects.toMatchObject({ code: 'busy' });
	expect(answerApproval(visible!.id, true)).toBe(true);
	expect(await first).toMatchObject({ data: { started: true, budget: { active: false } } });
	expect(fixture.start).toHaveBeenCalledOnce();
	const next = start(session, fixtureId(22), { details: 'A different knight' });
	await vi.waitFor(() => expect(visible).toMatchObject({ singleUse: true }));
	allowed = false;
	expect(answerApproval(visible!.id, true)).toBe(true);
	await expect(next).rejects.toMatchObject({ code: 'budget' });
	expect(fixture.start).toHaveBeenCalledOnce();
});

test('a Move that stops during browser approval refuses before claiming a paid receipt', async () => {
	vi.stubGlobal('document', { modelContext: { registerTool: vi.fn() } });
	vi.stubGlobal('sessionStorage', { getItem: () => '1' });
	const session = 'webmcp:stopped-move';
	const result = paidTools.add_move(
		await quoted('add_move', { requestId: fixtureId(11), action: 'walk' }),
		signal(),
		session
	);
	await vi.waitFor(() => expect(visible).toMatchObject({ singleUse: true }));
	fixture.admit.mockImplementationOnce(() => {
		throw new MoveAdmissionError('stopped_work');
	});
	expect(answerApproval(visible!.id, true)).toBe(true);
	await expect(result).rejects.toMatchObject({ code: 'stopped_work' });
	expect(fixture.start).not.toHaveBeenCalled();
	expect((await paidActivity(session)).agentWork).toEqual([]);
});

test.each([
	{
		error: new MoveAdmissionError('stopped_work'),
		stopReason: 'stopped_work',
		action: 'in Studio'
	},
	{
		error: new WorkAdmissionError('move_changed', 'not_ready'),
		stopReason: 'move_changed',
		action: 'fresh dry run'
	},
	{
		error: new AgentError('The Move or price changed. Review a new dry run.', 'busy'),
		stopReason: undefined
	}
])(
	'a late Move refusal keeps its own reason ($stopReason)',
	async ({ error, stopReason, action }) => {
		vi.stubGlobal('document', { modelContext: { registerTool: vi.fn() } });
		vi.stubGlobal('sessionStorage', { getItem: () => '1' });
		const session = 'webmcp:late-move-refusal';
		const args = await quoted('add_move', { requestId: fixtureId(12), action: 'walk' });
		fixture.postInvoked = false;
		fixture.start.mockRejectedValueOnce(error);
		const result = paidTools.add_move(args, signal(), session);
		await vi.waitFor(() => expect(visible).toMatchObject({ singleUse: true }));
		expect(answerApproval(visible!.id, true)).toBe(true);
		await result;
		await vi.waitFor(async () =>
			expect((await paidActivity(session)).agentWork).toMatchObject([{ outcome: 'stopped' }])
		);
		const replay = await paidTools.add_move(args, signal(), session);
		expect(replay.data).toHaveProperty('repeated', true);
		if (stopReason)
			expect(replay.data).toMatchObject({
				stopReason,
				stopAction: expect.stringContaining(action!)
			});
		else {
			expect(replay.data).not.toHaveProperty('stopReason');
			expect(replay.data).not.toHaveProperty('stopAction');
		}
		expect(fixture.start).toHaveBeenCalledOnce();
	}
);

test('distinguishes client-reported labels and refuses a competing spending prompt as busy', async () => {
	const invoke = vi.fn(async (command: string) =>
		command === 'desktop_build' ? { rendererGeneration: 1 } : { automatic: false, enabled: false }
	);
	Object.assign(window, { __TAURI__: { core: { invoke } } });
	vi.stubGlobal('localStorage', { getItem: () => 'fixture-salt', setItem: vi.fn() });
	const ask = (session: string, name?: string) =>
		paidTools.request_budget({ generations: 2, purpose: 'Draw a knight' }, signal(), session, name);
	// A named AI app's call waits for the answer, so each prompt is answered while its call is open.
	const firstCall = ask('client-a', ' Fixture A\u202e\n ');
	await vi.waitFor(() => expect(visible?.clientLabel).toBe('Fixture A'));
	const first = visible!;
	await expect(ask('client-b', 'Fixture B')).rejects.toMatchObject({ code: 'busy' });
	await expect(paidActivity('client-b')).resolves.toMatchObject({
		agentWork: [],
		budget: { request: null }
	});
	expect(invoke).toHaveBeenCalledWith('desktop_spending', {
		session: 'client-b',
		rendererGeneration: 1,
		action: { kind: 'cancel', id: expect.any(String) }
	});
	expect(visible).toEqual(first);
	expect(answerApproval(first.id, false)).toBe(true);
	await expect(firstCall).resolves.toMatchObject({ data: { answer: 'denied' } });
	await ask('client-a');
	expect(visible?.clientLabel).toBe('AI app');
	expect(answerApproval(visible!.id, false)).toBe(true);
	const named = ask('client-b', 'Fixture B');
	await vi.waitFor(() => expect(visible?.clientLabel).toBe('Fixture B'));
	expect(answerApproval(visible!.id, false)).toBe(true);
	await expect(named).resolves.toMatchObject({ data: { answer: 'denied' } });
});

test('the current budget remains readable when durable receipt storage is damaged', async () => {
	await approve('client-a');
	fixture.records.set('studio-paid-receipts', 'invalid');
	await expect(paidActivity('client-a')).rejects.toMatchObject({ code: 'needs_user' });
	await expect(paidBudget('client-a')).resolves.toMatchObject({ active: true, remaining: 5 });
	await expect(start('client-a')).rejects.toMatchObject({ code: 'needs_user' });
	expect(fixture.start).not.toHaveBeenCalled();
});

test('a failed policy write leaves only the approved request and consumes the opt-in once', async () => {
	const record = vi.fn(async () => {
		throw new Error('Journal could not be saved');
	});
	vi.spyOn(console, 'error').mockImplementation(() => {});
	const decision = askApproval(
		{ id: 'approval', purpose: 'Draw a knight', generations: 5, clientLabel: 'AI app' },
		signal(),
		record
	);
	expect(answerApproval('wrong-request', true, 0)).toBe(false);
	expect(record).not.toHaveBeenCalled();
	expect(answerApproval('approval', true, 100)).toBe(true);
	answerApproval('approval', true, 0);
	expect(record).toHaveBeenCalledExactlyOnceWith(100);
	await expect(decision).resolves.toBe('allowed');
	expect(visible).toBeNull();
});

test.each(['allowed', 'timeout', 'canceled'] as const)(
	'a pending native commit resolves as %s even after the dialog deadline',
	async (outcome) => {
		vi.useFakeTimers();
		const controller = new AbortController();
		let resolveCommit!: (result: typeof outcome) => void;
		const commit = new Promise<typeof outcome>((resolve) => {
			resolveCommit = resolve;
		});
		const cancel = vi.fn();
		const decision = askApproval(
			{ id: 'approval', purpose: 'Draw a knight', generations: 5, clientLabel: 'AI app' },
			controller.signal,
			() => commit,
			cancel
		);
		const finished = vi.fn();
		void decision.then(finished);
		await vi.advanceTimersByTimeAsync(5 * 60_000 - 1);
		expect(answerApproval('approval', true, 100)).toBe(true);
		await vi.advanceTimersByTimeAsync(2);
		if (outcome !== 'timeout') controller.abort();
		expect(cancel).toHaveBeenCalledTimes(outcome === 'timeout' ? 0 : 1);
		expect(finished).not.toHaveBeenCalled();
		resolveCommit(outcome);
		await expect(decision).resolves.toBe(outcome);
		expect(visible).toBeNull();
	}
);

async function approve(session = 'client-a', generations = 5) {
	const total = generations + (await carriedFrom(session));
	answerApproval(await request(session, generations), true);
	await vi.waitFor(async () =>
		expect((await paidActivity(session)).budget).toMatchObject({
			active: true,
			remaining: total
		})
	);
}

describe('desktop paid tools', () => {
	/** A stopped Move the first connection started, with its paid review ways on. */
	async function stoppedAttempt() {
		const row = {
			characterId: 'rig-fixture',
			activityId: 'paid:stopped-move',
			owner: await sha256('client-a'),
			fingerprint: 'exact-start',
			kind: 'move',
			moveId: 'walk',
			name: 'Walk',
			startedAt: '2026-12-05T05:00:00Z',
			started: true,
			outcome: 'unknown',
			price: {},
			mayHaveUnknownCharge: true
		};
		fixture.records.set('studio-paid-receipts', { walk: row });
		fixture.records.set(row.characterId, { moveReviews: {} });
		fixture.moving.projectId = row.characterId;
		fixture.moving.spec = { id: row.moveId, activityScope: row.activityId };
		return { activityId: row.activityId };
	}

	test('reviews and runs paid-attempt options only for the owning connection', async () => {
		const { activityId } = await stoppedAttempt();
		fixture.review.reviewPaidAttempt.mockResolvedValue({ data: { activityId, options: [] } });
		fixture.reviewMoveRecovery.mockResolvedValueOnce({});
		fixture.review.runFreeChoice.mockResolvedValue({ data: { started: true } });
		fixture.review.downloadPaidChoice.mockResolvedValue({ data: { status: 'started' } });
		for (const tool of [
			'review_paid_attempt',
			'choose_paid_option',
			'delete_failed_character'
		] as const)
			await expect(
				paidTools[tool]({ activityId, optionId: 'keep' }, signal(), 'client-b')
			).rejects.toMatchObject({ code: 'not_found' });
		expect(fixture.review.reviewPaidAttempt).not.toHaveBeenCalled();
		await expect(
			paidTools.review_paid_attempt({ activityId }, signal(), 'client-a')
		).resolves.toMatchObject({ data: { activityId } });
		// A free option and the download run at once, with no dry run, budget or new receipt.
		await paidTools.choose_paid_option({ activityId, optionId: 'keep' }, signal(), 'client-a');
		expect(fixture.review.runFreeChoice).toHaveBeenCalledOnce();
		await paidTools.choose_paid_option(
			{ activityId, optionId: 'download', delivery: 'download' },
			signal(),
			'client-a'
		);
		expect(fixture.review.downloadPaidChoice).toHaveBeenCalledWith(
			expect.objectContaining({ activityId }),
			expect.objectContaining({ delivery: 'download' }),
			expect.any(AbortSignal),
			undefined
		);
		expect(fixture.review.choiceRun).not.toHaveBeenCalled();
		expect(fixture.start).not.toHaveBeenCalled();
	});

	test('a paid recovery option is a new priced start that replays instead of buying twice', async () => {
		const { activityId } = await stoppedAttempt();
		const choice = { activityId, optionId: 'reroll' };
		const { data: priced } = await paidTools.choose_paid_option(
			{ ...choice, dryRun: true },
			signal(),
			'client-a'
		);
		expect(priced).toMatchObject({ maxGenerations: 3, quote: expect.any(String) });
		const input = {
			...choice,
			expectedQuote: (priced as { quote: string }).quote,
			requestId: (priced as { requestId: string }).requestId
		};
		await expect(
			paidTools.choose_paid_option({ ...input, maxGenerations: 1 }, signal(), 'client-a')
		).resolves.toMatchObject({
			data: { status: 'price_above_cap' }
		});
		expect(fixture.review.choiceRun).not.toHaveBeenCalled();
		await approve('client-a', 3);
		const { data: started } = await paidTools.choose_paid_option(input, signal(), 'client-a');
		const next = (started as { activityId: string }).activityId;
		expect(next).not.toBe(activityId);
		await vi.waitFor(() => expect(fixture.review.choiceRun).toHaveBeenCalledOnce());
		await expect(paidTools.choose_paid_option(input, signal(), 'client-a')).resolves.toMatchObject({
			data: { activityId: next, repeated: true }
		});
		expect(fixture.review.choiceRun).toHaveBeenCalledOnce();
		expect(fixture.review.runFreeChoice).not.toHaveBeenCalled();
		// Its requestId with another option is refused, and the way forward prices that option with this tool again.
		await expect(
			paidTools.choose_paid_option({ ...input, optionId: 'retry-checks' }, signal(), 'client-a')
		).rejects.toMatchObject({
			code: 'invalid',
			next: [
				{
					tool: 'choose_paid_option',
					args: { activityId, optionId: 'retry-checks', dryRun: true }
				}
			]
		});
	});

	test('cancels another connection’s or Studio’s live work only after the user confirms it', async () => {
		const job = (id: string, state: JobRec['state']) =>
			({ id, label: 'Walk move', activityScope: 'studio-walk', state }) as JobRec;
		fixture.jobs = [job('q1', 'queued'), job('q2', 'running'), job('q3', 'done')];
		const cancel = () =>
			paidTools.cancel_operation({ activityId: 'studio-walk' }, signal(), 'client-a', 'Agent');
		const declined = cancel();
		await vi.waitFor(() => expect(visible).toMatchObject({ kind: 'irreversible' }));
		answerApproval(visible!.id, false);
		await expect(declined).rejects.toMatchObject({ code: 'needs_user' });
		expect(fixture.queueCancel).not.toHaveBeenCalled();
		const allowed = cancel();
		await vi.waitFor(() => expect(visible).toMatchObject({ kind: 'irreversible' }));
		answerApproval(visible!.id, true);
		await expect(allowed).resolves.toEqual({
			data: {
				activityId: 'studio-walk',
				canceled: 2,
				providerRequestSent: true,
				charge: SENT_CHARGE_NOTE
			}
		});
		expect(fixture.queueCancel.mock.calls.map(([id]) => id)).toEqual(['q1', 'q2']);
		// Nothing live under that id: the ordinary refusal, with no prompt.
		fixture.jobs = [job('q3', 'done')];
		visible = null;
		await expect(cancel()).rejects.toMatchObject({ code: 'not_found' });
		expect(visible).toBeNull();
	});

	test('resumes a paused queue except for a rejected key', async () => {
		await expect(paidTools.resume_queue({}, signal())).resolves.toEqual({
			data: { resumed: false, paused: null }
		});
		fixture.paused = 'auth';
		await expect(paidTools.resume_queue({}, signal())).rejects.toMatchObject({
			code: 'needs_user'
		});
		fixture.paused = 'credits';
		await expect(paidTools.resume_queue({}, signal())).resolves.toEqual({
			data: { resumed: true, was: 'credits' }
		});
		expect(fixture.resume).toHaveBeenCalledOnce();
	});

	test('keeps a reviewed stopped Move only when its body is saved and reuses the saved result', async () => {
		const receiptStore = 'studio-paid-receipts';
		const args = {
			characterId: 'rig-fixture',
			activityId: 'paid:stopped-move',
			reviewId: 'a'.repeat(64)
		};
		const row = {
			characterId: args.characterId,
			activityId: args.activityId,
			owner: await sha256('client-a'),
			fingerprint: 'exact-start',
			kind: 'move',
			moveId: 'walk',
			name: 'Walk',
			startedAt: '2026-12-05T05:00:00Z',
			started: true,
			outcome: 'unknown',
			price: {},
			mayHaveUnknownCharge: true
		};
		fixture.records.set(receiptStore, { walk: row });
		fixture.records.set(args.characterId, { moveReviews: {} });
		const spec = { id: row.moveId, activityScope: args.activityId };
		fixture.moving.projectId = args.characterId;
		fixture.moving.spec = spec;
		await expect(
			paidTools.resolve_stopped_move({ ...args, action: 'keep' }, signal(), 'client-b')
		).rejects.toMatchObject({
			code: 'not_found'
		});
		expect(fixture.keepMoveBody).not.toHaveBeenCalled();
		await expect(
			paidTools.resolve_stopped_move({ ...args, action: 'keep' }, signal(), 'client-a')
		).rejects.toMatchObject({
			code: 'not_ready',
			message: expect.stringContaining('could not confirm')
		});
		fixture.keepMoveBody.mockImplementationOnce(async (_id, _spec, _review, admit) => {
			admit();
			fixture.jobs = [
				{
					id: 'move-job',
					label: 'Move fixture',
					activityScope: args.activityId,
					method: 'POST',
					endpoint: '/animate-with-skeleton-v3',
					params: {},
					inputs: [],
					state: 'done',
					attempts: 1,
					nextAt: 0,
					createdAt: 0,
					gens: 1,
					usd: 0,
					requestHash: 'b'.repeat(64),
					jobs: []
				}
			];
			fixture.records.delete(args.characterId);
			fixture.records.set(keptMoveReceiptKey(args.activityId), {
				characterId: args.characterId,
				moveId: spec.id,
				reviewId: args.reviewId
			});
		});
		await expect(
			paidTools.choose_paid_option({ ...args, optionId: 'keep_cached_body' }, signal(), 'client-a')
		).resolves.toMatchObject({
			data: {
				result: 'saved',
				outcome: 'saved',
				reportedGenerations: 1,
				mayHaveUnknownCharge: true
			}
		});
		expect(fixture.keepMoveBody).toHaveBeenLastCalledWith(
			args.characterId,
			spec,
			{ qaHash: args.reviewId },
			expect.any(Function)
		);
		fixture.keepMoveBody.mockClear();
		await expect(
			paidTools.resolve_stopped_move({ ...args, action: 'keep' }, signal(), 'client-a')
		).resolves.toMatchObject({
			data: { result: 'saved', outcome: 'saved', repeated: true }
		});
		await expect(
			paidTools.resolve_stopped_move(
				{ ...args, action: 'keep', reviewId: 'e'.repeat(64) },
				signal(),
				'client-a'
			)
		).resolves.toMatchObject({ data: { result: 'already_saved', keptReviewId: args.reviewId } });
		expect(fixture.keepMoveBody).not.toHaveBeenCalled();
		expect(fixture.start).not.toHaveBeenCalled();
	});

	test('reviews only an owned stopped Move and pages its cached body without changing the receipt', async () => {
		const receiptStore = 'studio-paid-receipts';
		const args = {
			characterId: 'rig-fixture',
			activityId: 'paid:stopped-move',
			direction: 'south'
		};
		const row = {
			characterId: args.characterId,
			activityId: args.activityId,
			owner: await sha256('client-a'),
			fingerprint: 'exact-start',
			kind: 'move',
			moveId: 'walk',
			name: 'Walk',
			startedAt: '2026-12-05T05:00:00Z',
			started: true,
			outcome: 'unknown',
			price: {},
			mayHaveUnknownCharge: true
		};
		fixture.records.set(receiptStore, { walk: row });
		fixture.records.set(args.characterId, { moveReviews: {} });
		const spec = { id: row.moveId, activityScope: args.activityId };
		fixture.moving.projectId = args.characterId;
		fixture.moving.spec = spec;
		const cell = { w: 1, h: 1, data: new Uint8ClampedArray([16, 52, 70, 255]) };
		const keep = {
			qaHash: 'a'.repeat(64),
			directions: [{ dir: 'south', frames: Array(10).fill(cell), warnings: ['Foot drift'] }]
		};
		fixture.reviewMoveRecovery.mockResolvedValue({ keep });
		await expect(paidTools.review_stopped_move(args, signal(), 'client-b')).rejects.toMatchObject({
			code: 'not_found'
		});
		expect(fixture.reviewMoveRecovery).not.toHaveBeenCalled();
		const review = await paidTools.review_stopped_move(args, signal(), 'client-a');
		expect(review.data).toMatchObject({
			cachedBody: [{ direction: 'south', frameCount: 10, warnings: ['Foot drift'] }],
			mayHaveUnknownCharge: true,
			preview: { direction: 'south', frameOffset: 0, nextFrameOffset: 8 }
		});
		expect(review.images?.[0]?.page.columns).toEqual(['0', '1', '2', '3', '4', '5', '6', '7']);
		const last = await paidTools.review_stopped_move(
			{ ...args, frameOffset: 8 },
			signal(),
			'client-a'
		);
		expect(last.images?.[0]?.page.columns).toEqual(['8', '9']);
		expect(last.data).toMatchObject({ preview: { frameOffset: 8, nextFrameOffset: null } });
		const wide = { w: 200, h: 200, data: new Uint8ClampedArray(200 * 200 * 4).fill(255) };
		fixture.reviewMoveRecovery.mockResolvedValueOnce({
			keep: { ...keep, directions: [{ dir: 'south', frames: Array(10).fill(wide), warnings: [] }] }
		});
		const large = await paidTools.review_stopped_move(args, signal(), 'client-a');
		expect(large.images).toHaveLength(1);
		const shown = large.images![0].page.columns.length;
		expect(shown).toBeLessThan(8);
		expect(large.data).toMatchObject({
			reviewId: keep.qaHash,
			preview: { nextFrameOffset: shown }
		});
		await expect(
			paidTools.review_stopped_move(
				{ ...args, direction: undefined, frameOffset: 3 },
				signal(),
				'client-a'
			)
		).rejects.toMatchObject({ code: 'invalid' });
		fixture.reviewMoveRecovery.mockImplementationOnce(async () => {
			fixture.moving.spec = { ...spec, id: 'run' };
			return { keep };
		});
		await expect(paidTools.review_stopped_move(args, signal(), 'client-a')).rejects.toMatchObject({
			code: 'not_ready'
		});
		expect(fixture.records.get(receiptStore)).toEqual({ walk: row });
		expect(fixture.start).not.toHaveBeenCalled();
	});

	test('dismissing a stopped run consumes its saved flow only with its owner and a durable receipt', async () => {
		const receiptStore = 'studio-paid-receipts';
		const flowKey = 'studio-move';
		const args = { characterId: 'rig-fixture', activityId: 'paid:stopped-move' };
		const row = {
			...args,
			owner: await sha256('client-a'),
			fingerprint: 'exact-start',
			kind: 'move',
			name: 'Walk',
			startedAt: '2026-12-05T05:00:00Z',
			started: true,
			outcome: 'unknown',
			reportedGenerations: 1,
			mayHaveUnknownCharge: true,
			price: {}
		};
		fixture.records.set(receiptStore, { walk: row });
		fixture.records.set(flowKey, { status: 'running' });
		fixture.dismissStoppedMove.mockImplementation(async (_target, _scope, commit) => {
			await commit(flowKey, (saved: { status: string }) => saved.status === 'failed');
			return true;
		});

		await expect(
			paidTools.resolve_stopped_move({ ...args, action: 'dismiss' }, signal(), 'client-b')
		).rejects.toMatchObject({
			code: 'not_found'
		});
		expect(fixture.dismissStoppedMove).not.toHaveBeenCalled();
		await expect(
			paidTools.resolve_stopped_move({ ...args, action: 'dismiss' }, signal(), 'client-a')
		).rejects.toMatchObject({
			code: 'not_ready'
		});
		expect(fixture.records.get(flowKey)).toEqual({ status: 'running' });
		expect(fixture.records.get(receiptStore)).toEqual({ walk: row });

		fixture.records.set(flowKey, { status: 'failed' });
		const controller = new AbortController();
		fixture.beforeUpdate = () => controller.abort();
		await expect(
			paidTools.resolve_stopped_move({ ...args, action: 'dismiss' }, controller.signal, 'client-a')
		).rejects.toMatchObject({ code: 'canceled' });
		expect(fixture.records.get(flowKey)).toEqual({ status: 'failed' });
		expect(fixture.records.get(receiptStore)).toEqual({ walk: row });

		fixture.beforeUpdate = undefined;
		await expect(
			paidTools.choose_paid_option(
				{ activityId: args.activityId, optionId: 'dismiss_stopped_work' },
				signal(),
				'client-a'
			)
		).resolves.toEqual({
			data: { ...args, dismissed: true }
		});
		expect(fixture.records.has(flowKey)).toBe(false);
		expect(fixture.records.get(receiptStore)).toEqual({
			walk: { ...row, dismissedStoppedMove: true }
		});
		const laterMove = { status: 'running', projectId: 'rig-other' };
		fixture.records.set(flowKey, laterMove);
		fixture.dismissStoppedMove.mockClear();
		await expect(
			paidTools.resolve_stopped_move({ ...args, action: 'dismiss' }, signal(), 'client-a')
		).resolves.toEqual({
			data: { ...args, dismissed: true, repeated: true }
		});
		expect(fixture.dismissStoppedMove).not.toHaveBeenCalled();
		expect(fixture.records.get(flowKey)).toEqual(laterMove);
		expect(fixture.start).not.toHaveBeenCalled();
	});

	test('a reconnected connection manages a stopped Move only after the user approves control', async () => {
		const receiptStore = 'studio-paid-receipts';
		const args = { characterId: 'rig-fixture', activityId: 'paid:stopped-move' };
		const row = {
			...args,
			owner: await sha256('client-a'),
			fingerprint: 'exact-start',
			kind: 'move',
			moveId: 'walk',
			name: 'Walk',
			startedAt: '2026-12-05T05:00:00Z',
			started: true,
			outcome: 'stopped',
			reportedGenerations: 1,
			mayHaveUnknownCharge: true,
			price: {}
		};
		fixture.records.set(receiptStore, { walk: row });
		const control = (extra = {}, session = 'client-b') =>
			paidTools.request_operation_control({ ...args, ...extra }, signal(), session, 'Agent B');
		const owner = async () =>
			(fixture.records.get(receiptStore) as { walk: { owner: string } }).walk.owner;

		await expect(control({ activityId: 'paid:other' })).rejects.toMatchObject({
			code: 'not_found'
		});
		await expect(control({ characterId: 'rig-other' })).rejects.toMatchObject({
			code: 'not_found'
		});
		expect(visible).toBeNull();
		await expect(
			paidTools.resolve_stopped_move({ ...args, action: 'dismiss' }, signal(), 'client-b')
		).rejects.toMatchObject({
			code: 'not_found',
			message: expect.stringContaining('request_operation_control')
		});

		const denied = control();
		await vi.waitFor(() =>
			expect(visible).toMatchObject({ kind: 'control', generations: 0, clientLabel: 'Agent B' })
		);
		await expect(control({}, 'client-c')).rejects.toMatchObject({ code: 'busy' });
		expect(answerApproval(visible!.id, false)).toBe(true);
		await expect(denied).rejects.toMatchObject({ code: 'needs_user' });
		expect(await owner()).toBe(row.owner);

		const approved = control();
		await vi.waitFor(() => expect(visible).not.toBeNull());
		expect(answerApproval(visible!.id, true)).toBe(true);
		await expect(approved).resolves.toMatchObject({
			data: {
				control: 'granted',
				activityId: args.activityId,
				reportedGenerations: 1,
				mayHaveUnknownCharge: true,
				budget: { active: false, remaining: 0 },
				nextAction: expect.stringContaining('Buying more is a new paid start')
			}
		});
		expect(await owner()).toBe(await sha256('client-b'));
		await expect(control()).resolves.toMatchObject({ data: { control: 'already_owned' } });
		expect(visible).toBeNull();

		await expect(
			paidTools.resolve_stopped_move({ ...args, action: 'dismiss' }, signal(), 'client-a')
		).rejects.toMatchObject({
			code: 'not_found'
		});
		fixture.dismissStoppedMove.mockResolvedValueOnce(true);
		await expect(
			paidTools.resolve_stopped_move({ ...args, action: 'dismiss' }, signal(), 'client-b')
		).resolves.toEqual({
			data: { ...args, dismissed: true }
		});
		expect(fixture.start).not.toHaveBeenCalled();
		expect(fixture.cancelScope).not.toHaveBeenCalled();
	});

	test('a reconnected connection clears a failed rig setup that holds its character', async () => {
		const receiptStore = 'studio-paid-receipts';
		const args = { characterId: 'rig-fixture', activityId: 'paid:failed-setup' };
		const row = {
			...args,
			owner: await sha256('client-a'),
			fingerprint: 'exact-start',
			kind: 'setup',
			name: 'Fixture',
			startedAt: '2026-12-06T22:52:46Z',
			started: true,
			outcome: 'failed',
			reportedGenerations: 0,
			mayHaveUnknownCharge: false,
			price: {}
		};
		fixture.records.set(receiptStore, { setup: row });
		fixture.stoppedSetup = { projectId: args.characterId, activityScope: args.activityId };
		fixture.dismissStoppedSetup.mockResolvedValue(true);

		await expect(
			paidTools.resolve_stopped_move({ ...args, action: 'dismiss' }, signal(), 'client-b')
		).rejects.toMatchObject({
			code: 'not_found',
			next: [{ tool: 'request_operation_control', args }]
		});
		const approved = paidTools.request_operation_control(args, signal(), 'client-b', 'Agent B');
		await vi.waitFor(() => expect(visible).toMatchObject({ kind: 'control', generations: 0 }));
		expect(answerApproval(visible!.id, true)).toBe(true);
		await expect(approved).resolves.toMatchObject({
			data: {
				control: 'granted',
				holdsCharacter: true,
				nextAction: expect.stringContaining('resolve_stopped_move action dismiss')
			}
		});

		await expect(
			paidTools.resolve_stopped_move({ ...args, action: 'dismiss' }, signal(), 'client-b')
		).resolves.toMatchObject({
			data: {
				...args,
				dismissed: true,
				nextAction: expect.stringContaining('setup_character_rig')
			}
		});
		expect(fixture.dismissStoppedSetup).toHaveBeenCalledWith(args.characterId, args.activityId);
		expect(fixture.records.get(receiptStore)).toMatchObject({
			setup: { owner: await sha256('client-b'), dismissedStoppedMove: true }
		});
		fixture.dismissStoppedSetup.mockClear();
		await expect(
			paidTools.resolve_stopped_move({ ...args, action: 'dismiss' }, signal(), 'client-b')
		).resolves.toEqual({
			data: { ...args, dismissed: true, repeated: true }
		});
		expect(fixture.dismissStoppedSetup).not.toHaveBeenCalled();
		expect(fixture.start).not.toHaveBeenCalled();
	});

	test('a connection stops asking for control after the user declines twice', async () => {
		const receiptStore = 'studio-paid-receipts';
		const args = { characterId: 'rig-fixture', activityId: 'paid:stopped-twice' };
		fixture.records.set(receiptStore, {
			walk: {
				...args,
				owner: await sha256('client-a'),
				fingerprint: 'exact-start',
				kind: 'move',
				moveId: 'walk',
				name: 'Walk‮',
				startedAt: '2026-12-05T05:00:00Z',
				started: true,
				outcome: 'stopped',
				price: {}
			}
		});
		for (let refusal = 0; refusal < 2; refusal++) {
			const asked = paidTools.request_operation_control(args, signal(), 'client-b', 'Agent B');
			await vi.waitFor(() => expect(visible).toMatchObject({ kind: 'control' }));
			expect(visible!.purpose).toEqual(message('desktop.controlWork', { name: 'Walk' }));
			expect(answerApproval(visible!.id, false)).toBe(true);
			await expect(asked).rejects.toMatchObject({ code: 'needs_user' });
		}
		await expect(
			paidTools.request_operation_control(args, signal(), 'client-b', 'Agent B')
		).rejects.toMatchObject({ code: 'needs_user', message: expect.stringContaining('twice') });
		expect(visible).toBeNull();
	});

	test('control of earlier work waits until it stops, keeps its receipt replayable and its expired budget expired', async () => {
		await approve('client-a', 5);
		let fail!: (error: Error) => void;
		fixture.start.mockImplementationOnce(() => new Promise<void>((_, reject) => (fail = reject)));
		const input = await quoted('create_character', {
			details: 'A green knight',
			requestId: crypto.randomUUID()
		});
		const { data } = await paidTools.create_character(input, signal(), 'client-a');
		const { activityId } = data as { activityId: string };
		const seen = async () =>
			(await paidActivity('client-b', [activityId], [activityId])).agentWork[0];
		try {
			// The original connection closes, which ends its budget.
			revokePaidSession('client-a');
			// A reconnected app sees the running work unasked, without the requestId that could replay it.
			const listed = (await paidActivity('client-b')).agentWork.find(
				(row) => (row as { activityId?: string }).activityId === activityId
			);
			expect(listed).toMatchObject({
				kind: 'character',
				ownedByThisConnection: false,
				controlAction: expect.stringContaining('get_activity')
			});
			expect(listed).not.toHaveProperty('requestId');
			expect(listed).not.toHaveProperty('name');
			// Running work keeps spending under the earlier approval, so it cannot change connections yet.
			expect(await seen()).toMatchObject({
				ownedByThisConnection: false,
				controlAction: expect.not.stringContaining('request_operation_control')
			});
			await expect(
				paidTools.request_operation_control(
					{ activityId, characterId: 'rig-fixture' },
					signal(),
					'client-b'
				)
			).rejects.toMatchObject({
				code: 'not_ready',
				message: expect.stringContaining('get_activity')
			});
			expect(visible).toBeNull();
			fail(new Error('The provider stopped.'));
			await vi.waitFor(async () => expect(await seen()).toMatchObject({ outcome: 'stopped' }));
			// The presented id still delivers the settled outcome, without the replay id.
			expect(await seen()).not.toHaveProperty('requestId');
			// Settled work from another connection stays hidden unless its activityId is presented.
			expect((await paidActivity('client-b')).agentWork).toEqual([]);
			expect(await seen()).toMatchObject({
				controlAction: expect.stringContaining('request_operation_control')
			});
			const claim = paidTools.request_operation_control(
				{ activityId, characterId: 'rig-fixture' },
				signal(),
				'client-b'
			);
			await vi.waitFor(() => expect(visible).toMatchObject({ kind: 'control' }));
			expect(answerApproval(visible!.id, true)).toBe(true);
			await expect(claim).resolves.toMatchObject({
				data: { control: 'granted', activityId, budget: { active: false, remaining: 0 } }
			});
			expect(await paidBudget('client-a')).toMatchObject({ active: false, remaining: 0 });
			expect(await paidBudget('client-b')).toMatchObject({ active: false, remaining: 0 });
			for (const session of ['client-b', 'client-c'])
				expect(await paidTools.create_character(input, signal(), session)).toMatchObject({
					data: { repeated: true, activityId }
				});
			// The quote from before that start never showed it, so another copy needs a dry run that reports it.
			const another = { ...input, requestId: crypto.randomUUID() };
			await expect(
				paidTools.create_character(another, signal(), 'client-b')
			).resolves.toMatchObject({ data: { started: false, status: 'already_finished' } });
			const { data: dry } = await paidTools.create_character(
				{ ...another, dryRun: true },
				signal(),
				'client-b'
			);
			expect(dry).toMatchObject({ existingActivityId: activityId, quote: expect.any(String) });
			await expect(
				paidTools.create_character(
					{ ...another, expectedQuote: (dry as { quote: string }).quote },
					signal(),
					'client-b'
				)
			).resolves.toMatchObject({ data: { started: false, outcome: 'waiting_approval' } });
			expect(answerApproval(visible!.id, false)).toBe(true);
			expect(fixture.start).toHaveBeenCalledOnce();
		} finally {
			fail(new Error('The test ended.'));
		}
	});

	test('cancels only the owning connection’s unsent paid operation and replays that receipt', async () => {
		await approve('client-a', 5);
		let finish!: () => void;
		fixture.start.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
		fixture.postInvoked = false;
		fixture.cancelScope.mockReturnValueOnce('canceled');
		const result = await start('client-a');
		const { activityId } = result.data as { activityId: string };
		try {
			await expect(
				paidTools.cancel_operation({ activityId }, signal(), 'client-b')
			).rejects.toMatchObject({
				code: 'not_found'
			});
			expect(fixture.cancelScope).not.toHaveBeenCalled();
			for (let retry = 0; retry < 2; retry++)
				await expect(
					paidTools.cancel_operation({ activityId }, signal(), 'client-a')
				).resolves.toMatchObject({
					data: { activityId, canceled: true, providerRequestSent: false }
				});
			expect(fixture.cancelScope).toHaveBeenCalledOnce();
			expect(fixture.cancelQueuedScope).toHaveBeenCalledExactlyOnceWith(
				activityId,
				'canceled',
				expect.any(AbortSignal)
			);
			await expect(start('client-a')).resolves.toMatchObject({
				data: { activityId, repeated: true, outcome: 'canceled', canceledBeforeSubmit: true }
			});
			expect(fixture.start).toHaveBeenCalledOnce();
		} finally {
			finish();
		}
		await vi.waitFor(async () =>
			expect(await paidBudget('client-a')).toMatchObject({ remaining: 5 })
		);
	});

	test('the finishing operation saves cancellation if the first receipt write fails', async () => {
		await approve('client-a', 5);
		let finish!: () => void;
		fixture.start.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
		fixture.postInvoked = false;
		fixture.cancelScope.mockImplementationOnce(() => {
			fixture.scopeCanceled = true;
			return 'canceled';
		});
		const { data } = await start('client-a');
		const { activityId } = data as { activityId: string };
		fixture.failedWrite = true;
		try {
			await expect(
				paidTools.cancel_operation({ activityId }, signal(), 'client-a')
			).rejects.toMatchObject({
				code: 'busy',
				message: expect.stringContaining('could not confirm the saved cancellation')
			});
		} finally {
			fixture.failedWrite = false;
			finish();
		}
		await vi.waitFor(async () =>
			expect((await paidActivity('client-a')).agentWork).toContainEqual(
				expect.objectContaining({
					activityId,
					outcome: 'canceled',
					canceledBeforeSubmit: true
				})
			)
		);
		expect(await paidBudget('client-a')).toMatchObject({ remaining: 5 });
	});

	test.each(['manual', 'automatic'])(
		'a late stop confirms the saved receipt and settles the %s budget',
		async (budget) => {
			const invoke = vi.fn(async (command: string) =>
				command === 'desktop_build' ? { rendererGeneration: 1 } : { automatic: true }
			);
			if (budget === 'automatic') {
				Object.assign(window, { __TAURI__: { core: { invoke } } });
				vi.stubGlobal('localStorage', { getItem: () => 'fixture-salt', setItem: vi.fn() });
				await paidTools.request_budget(
					{ generations: 5, purpose: 'Draw a knight' },
					signal(),
					'client-a'
				);
			} else await approve('client-a');
			let finish!: () => void;
			fixture.start.mockImplementationOnce(
				() => new Promise<void>((resolve) => (finish = resolve))
			);
			fixture.cancelScope.mockImplementation(() => {
				fixture.remainingStopped = true;
				return 'remaining';
			});
			const { data } = await start('client-a');
			const { activityId } = data as { activityId: string };
			fixture.jobs = [
				{
					activityScope: activityId,
					method: 'POST',
					state: 'done',
					submittedAt: 1,
					gens: 1
				} as JobRec,
				{ activityScope: activityId, method: 'POST', state: 'queued', gens: 0 } as JobRec
			];
			const cancel = (client = 'client-a') =>
				paidTools.cancel_operation({ activityId }, signal(), client);
			const expected = {
				data: {
					activityId,
					providerRequestSent: true,
					remainingSubmissionsStopped: true,
					charge: SENT_CHARGE_NOTE
				}
			};
			try {
				// Another connection's live work stops only if the user confirms it; declined, nothing changes.
				const refused = cancel('client-b');
				await vi.waitFor(() => expect(visible).toMatchObject({ kind: 'irreversible' }));
				answerApproval(visible!.id, false);
				await expect(refused).rejects.toMatchObject({ code: 'needs_user' });
				expect(fixture.cancelScope).not.toHaveBeenCalled();
				expect(fixture.queueCancel).not.toHaveBeenCalled();
				fixture.cancelQueuedScope.mockRejectedValueOnce(new Error('Queue save failed'));
				await expect(cancel()).rejects.toMatchObject({ code: 'busy' });
				expect((await start('client-a')).data).not.toHaveProperty('remainingSubmissionsStopped');

				fixture.cancelQueuedScope.mockImplementation(async () => {
					fixture.jobs[1].state = 'canceled';
				});
				fixture.failedWrite = true;
				await expect(cancel()).rejects.toMatchObject({ code: 'busy' });
				fixture.failedWrite = false;
				expect((await start('client-a')).data).not.toHaveProperty('remainingSubmissionsStopped');
				await expect(cancel()).resolves.toEqual(expected);
				await expect(cancel('client-b')).rejects.toMatchObject({ code: 'not_found' });
			} finally {
				fixture.failedWrite = false;
				finish();
			}
			await vi.waitFor(async () =>
				expect((await start('client-a')).data).toMatchObject({
					activityId,
					repeated: true,
					outcome: 'stopped',
					remainingSubmissionsStopped: true,
					reportedGenerations: 1
				})
			);
			expect((await start('client-a')).data).not.toHaveProperty('canceledBeforeSubmit');
			await expect(cancel()).resolves.toEqual(expected);
			expect(fixture.cancelQueuedScope).toHaveBeenCalledTimes(3);
			expect(fixture.start).toHaveBeenCalledOnce();
			// The stopped run was charged 1 of the 2 it reserved; the other one returns to the budget.
			expect(await paidBudget('client-a')).toMatchObject({ remaining: 4 });
			if (budget === 'automatic') {
				revokePaidSession('client-a');
				expect(invoke).toHaveBeenCalledWith('desktop_spending', {
					session: 'client-a',
					rendererGeneration: 1,
					action: { kind: 'settle', id: expect.any(String), used: 1 }
				});
			}
		}
	);

	test('completion confirms a fenced late stop after the interactive queue save fails', async () => {
		await approve('client-a', 5);
		let finish!: () => void;
		fixture.start.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
		fixture.cancelScope.mockImplementationOnce(() => {
			fixture.remainingStopped = true;
			return 'remaining';
		});
		const { data } = await start('client-a');
		const { activityId } = data as { activityId: string };
		const sent = {
			activityScope: activityId,
			method: 'POST',
			state: 'done',
			submittedAt: 1,
			gens: 1
		} as JobRec;
		const queued = {
			activityScope: activityId,
			method: 'POST',
			state: 'queued',
			gens: 0
		} as JobRec;
		fixture.jobs = [sent, queued];
		fixture.cancelQueuedScope.mockRejectedValueOnce(new Error('Queue save failed'));
		fixture.cancelQueuedScope.mockImplementation(async () => {
			queued.state = 'canceled';
		});
		const cancel = () => paidTools.cancel_operation({ activityId }, signal(), 'client-a');
		try {
			await expect(cancel()).rejects.toMatchObject({ code: 'busy' });
			expect(fixture.remainingStopped).toBe(true);
			expect((await start('client-a')).data).not.toHaveProperty('remainingSubmissionsStopped');
		} finally {
			finish();
		}
		await vi.waitFor(async () =>
			expect((await start('client-a')).data).toMatchObject({
				activityId,
				repeated: true,
				outcome: 'stopped',
				remainingSubmissionsStopped: true,
				reportedGenerations: 1
			})
		);
		expect(queued.state).toBe('canceled');
		expect((await start('client-a')).data).not.toHaveProperty('canceledBeforeSubmit');
		await expect(cancel()).resolves.toEqual({
			data: {
				activityId,
				providerRequestSent: true,
				remainingSubmissionsStopped: true,
				charge: SENT_CHARGE_NOTE
			}
		});
		expect(fixture.cancelScope).toHaveBeenCalledOnce();
		expect(fixture.cancelQueuedScope).toHaveBeenCalledTimes(2);
		expect(fixture.cancelQueuedScope).toHaveBeenLastCalledWith(
			activityId,
			'remaining',
			expect.any(AbortSignal)
		);
		expect(fixture.start).toHaveBeenCalledOnce();
	});

	test('failed Move admission refunds the desktop budget and keeps its request ID available', async () => {
		await approve('client-a', 5);
		const args = await quoted('add_move', { requestId: fixtureId(13), action: 'walk' });
		fixture.admit.mockImplementationOnce(() => {
			throw new MoveAdmissionError('move_review');
		});
		await expect(paidTools.add_move(args, signal(), 'client-a')).rejects.toMatchObject({
			code: 'needs_user'
		});
		expect(await paidBudget('client-a')).toMatchObject({ active: true, remaining: 5 });
		expect(fixture.start).not.toHaveBeenCalled();
		expect((await paidActivity('client-a')).agentWork).toHaveLength(1);
		await expect(paidTools.add_move(args, signal(), 'client-a')).resolves.toMatchObject({
			data: { started: true }
		});
		expect(fixture.start).toHaveBeenCalledOnce();
	});

	test('dry run, unrelated session and a pending or denied budget cannot dispatch', async () => {
		expect(await start('client-a', fixtureId(1), { dryRun: true })).toMatchObject({
			data: {
				started: false,
				maxGenerations: 2,
				modelGuidance: { choice: { id: 'v3' }, approval: expect.stringContaining('budget') }
			}
		});
		expect(await start('webmcp:fixture', fixtureId(1), { dryRun: true })).toMatchObject({
			data: { modelGuidance: { approval: expect.stringContaining('each paid call') } }
		});
		expect(visible).toBeNull();
		expect(fixture.start).not.toHaveBeenCalled();
		const id = await request('client-a', 5);
		// The connection waiting for an answer is told to wait; another connection still has no budget.
		expect(await start('client-a')).toMatchObject({
			data: { started: false, status: 'budget_pending', budgetActivityId: id }
		});
		await expect(start('client-b')).rejects.toMatchObject({ code: 'busy' });
		expect(answerApproval('wrong-id', true)).toBe(false);
		expect(answerApproval(id, false)).toBe(true);
		await vi.waitFor(async () =>
			expect((await paidActivity('client-a')).agentWork[0]).toMatchObject({
				answer: 'denied',
				nextAction: expect.stringMatching(/Stop, tell them what was not made/)
			})
		);
		expect(fixture.start).not.toHaveBeenCalled();
	});

	test('a start while a newer budget prompt waits never spends under the older grant', async () => {
		await approve('client-a', 5);
		const id = await request('client-a', 5);
		expect(await start('client-a')).toMatchObject({
			data: { status: 'budget_pending', budgetActivityId: id }
		});
		expect(fixture.start).not.toHaveBeenCalled();
		expect(answerApproval(id, true)).toBe(true);
		await vi.waitFor(async () =>
			expect((await paidActivity('client-a')).budget).toMatchObject({
				request: { answer: 'allowed', nextAction: expect.stringContaining('later starts') }
			})
		);
		await expect(start('client-a')).resolves.toMatchObject({ data: { started: true } });
	});

	test('a new budget adds what is left of the active one, held aside until the user answers', async () => {
		await approve('client-a', 5);
		await start('client-a');
		// The reply's next can skip request_budget: the dry run reports the budget that covers it.
		const { data: dry } = await paidTools.create_character(
			{ details: 'A green knight', dryRun: true },
			signal(),
			'client-a'
		);
		expect(dry).toMatchObject({ maxGenerations: 2, budget: { active: true, remaining: 3 } });
		expect(dry).not.toHaveProperty('budget.request');

		await paidTools.request_budget(
			{ generations: 4, purpose: 'Draw a knight' },
			signal(),
			'client-a'
		);
		expect(visible).toMatchObject({ generations: 7, carried: 3 });
		expect(await paidBudget('client-a')).toMatchObject({
			remaining: 0,
			request: { generations: 7, carried: 3 }
		});
		// Declined: the held part returns to the budget it came from.
		expect(answerApproval(visible!.id, false)).toBe(true);
		await vi.waitFor(async () =>
			expect(await paidBudget('client-a')).toMatchObject({ active: true, remaining: 3 })
		);
		await approve('client-a', 4);
		expect(await paidBudget('client-a')).toMatchObject({ approved: 7, remaining: 7 });
	});

	test('work already sending keeps its approval when a newer budget replaces the one it reserved on', async () => {
		await approve('client-a', 5);
		vi.mocked(authorizePaidScope).mockClear();
		let finish!: () => void;
		fixture.start.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
		const running = start('client-a');
		await vi.waitFor(() => expect(authorizePaidScope).toHaveBeenCalled());
		const approved = vi.mocked(authorizePaidScope).mock.calls[0][1];
		expect(approved()).toBe(true);
		// The agent asks for more while it runs, as agents do between Moves.
		await approve('client-a', 4);
		expect(approved()).toBe(true);
		revokePaidSession('client-a');
		expect(approved()).toBe(false);
		finish();
		await running;
	});

	test('two refusals name the reconnect that lifts them', async () => {
		for (let i = 0; i < 2; i++) {
			const id = await request('client-a', 5);
			expect(answerApproval(id, false)).toBe(true);
			await vi.waitFor(async () =>
				expect((await paidActivity('client-a')).budget).toMatchObject({
					request: { answer: 'denied' }
				})
			);
		}
		await expect(
			paidTools.request_budget({ generations: 2, purpose: 'Draw a knight' }, signal(), 'client-a')
		).rejects.toMatchObject({ code: 'needs_user', message: expect.stringMatching(/reconnect/) });
	});

	test('unanswered budget requests never lock the connection out', async () => {
		for (let i = 0; i < 3; i++) {
			const id = await request('client-a', 5);
			// The real approval timer uses this same answer path after its deadline.
			const clock = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 301_000);
			try {
				expect(answerApproval(id, true)).toBe(true);
			} finally {
				clock.mockRestore();
			}
			await vi.waitFor(async () =>
				expect((await paidBudget('client-a')).request).toMatchObject({ answer: 'timeout' })
			);
		}
		// After two unanswered prompts, later ones wait in PixelDoll without a notification or focus.
		await request('client-a', 5);
		expect(visible).toMatchObject({ quiet: true, silent: true });
		expect(answerApproval(visible!.id, false)).toBe(true);
		await vi.waitFor(async () =>
			expect((await paidBudget('client-a')).request).toMatchObject({ answer: 'denied' })
		);
		// An answer shows the user is back, so the next prompt asks normally again.
		await request('client-a', 5);
		expect(visible?.quiet).toBeUndefined();
	});

	test('withdrawing shown budget requests makes later prompts quiet without recording refusals', async () => {
		for (let i = 0; i < 3; i++) {
			const controller = new AbortController();
			await paidTools.request_budget(
				{ generations: 5, purpose: 'Draw a knight' },
				controller.signal,
				'client-a'
			);
			expect(visible).toMatchObject({ generations: 5 });
			if (i < 2) expect(visible?.quiet).toBeUndefined();
			else expect(visible).toMatchObject({ quiet: true, silent: true });
			controller.abort();
			await vi.waitFor(async () =>
				expect((await paidBudget('client-a')).request).toMatchObject({ answer: 'canceled' })
			);
		}
		await approve('client-a', 5);
		await request('client-a', 5);
		expect(visible?.quiet).toBeUndefined();
	});

	test('a quiet prompt still asks in the AI app, without a notification', async () => {
		for (let i = 0; i < 2; i++) {
			const id = await request('client-a', 5);
			const clock = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 301_000);
			try {
				expect(answerApproval(id, true)).toBe(true);
			} finally {
				clock.mockRestore();
			}
			await vi.waitFor(async () =>
				expect((await paidBudget('client-a')).request).toMatchObject({ answer: 'timeout' })
			);
		}
		const invoke = vi.fn(async (command: string) =>
			command === 'desktop_build'
				? { rendererGeneration: 1 }
				: command === 'desktop_session_active'
					? true
					: { automatic: false, hostLimit: 20, hostUsedToday: 0 }
		);
		Object.assign(window, { __TAURI__: { core: { invoke } } });
		vi.stubGlobal('localStorage', { getItem: () => 'fixture-salt', setItem: vi.fn() });
		const caller = signal();
		const raise = vi.fn();
		const notify = vi.fn(async () => {});
		bindContext(caller, {
			transport: 'desktop',
			session: 'client-a',
			modes: ['form'],
			raise,
			notify,
			preferences: async () => ({
				answerInAiApp: true,
				confirmInChat: false,
				notify: true,
				chat: { requestLimit: 10, limit: 30, usedToday: 0, irreversible: 'never' }
			})
		});
		void paidTools.request_budget({ generations: 5, purpose: 'Draw a knight' }, caller, 'client-a');
		await vi.waitFor(() => expect(raise).toHaveBeenCalledOnce());
		expect(visible).toMatchObject({ quiet: true, silent: true });
		// Canceled in a headless AI app, it falls back to the window, still without a notification.
		raise.mock.calls[0][0].answer({ [APPROVE_FIELD]: { action: 'cancel' } }, 'form');
		await vi.waitFor(() => expect(visible).toMatchObject({ quiet: true, silent: true }));
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(notify).not.toHaveBeenCalled();
		answerApproval(visible!.id, false);
	});

	test('a request over the chat limit tells a named AI app at once that it went to PixelDoll', async () => {
		const invoke = vi.fn(async (command: string) =>
			command === 'desktop_build'
				? { rendererGeneration: 1 }
				: command === 'desktop_session_active'
					? true
					: { automatic: false, hostLimit: 20, hostUsedToday: 0 }
		);
		Object.assign(window, { __TAURI__: { core: { invoke } } });
		vi.stubGlobal('localStorage', { getItem: () => 'fixture-salt', setItem: vi.fn() });
		const caller = signal();
		bindContext(caller, {
			transport: 'desktop',
			session: 'client-a',
			client: 'Fixture AI',
			modes: [],
			preferences: async () => ({
				answerInAiApp: false,
				confirmInChat: true,
				notify: false,
				chat: { requestLimit: 10, limit: 30, usedToday: 0, irreversible: 'never' }
			})
		});
		const clock = vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			// Without fake time advancing, a held call would never resolve here.
			await expect(
				paidTools.request_budget(
					{ generations: 11, purpose: 'Draw a knight' },
					caller,
					'client-a',
					'Fixture AI'
				)
			).resolves.toMatchObject({
				data: { answer: 'pending', stopAction: expect.stringContaining('PixelDoll') }
			});
		} finally {
			clock.useRealTimers();
		}
		answerApproval(visible!.id, false);
	});

	test('canceling the native call closes its pending approval and prevents a late grant', async () => {
		const controller = new AbortController();
		await paidTools.request_budget(
			{ generations: 5, purpose: 'Draw a knight' },
			controller.signal,
			'client-a'
		);
		const id = visible!.id;
		controller.abort();
		expect(visible).toBeNull();
		expect(answerApproval(id, true)).toBe(false);
		await vi.waitFor(async () =>
			expect((await paidActivity('client-a')).agentWork[0]).toMatchObject({ answer: 'canceled' })
		);
		await expect(start('client-a')).resolves.toMatchObject({
			data: { started: false, outcome: 'waiting_approval' }
		});
	});

	test('starts directly within budget and records price, cap, approval and requester', async () => {
		await approve();
		const args = { details: 'A green knight', requestId: fixtureId(401), maxGenerations: 2 };
		const first = await paidTools.create_character(args, signal(), 'client-a', 'Fixture AI');
		expect(first.data).toMatchObject({
			started: true,
			priced: 'cap',
			cap: 2,
			maxGenerations: 2,
			bought: expect.stringContaining('Fixture'),
			approvalId: expect.any(String),
			clientName: 'Fixture AI',
			budget: { remaining: 3 }
		});
		const activityId = (first.data as { activityId: string }).activityId;
		await expect(
			paidTools.create_character({ ...args, maxGenerations: 1 }, signal(), 'client-a')
		).resolves.toMatchObject({ data: { activityId, repeated: true, cap: 2 } });
		expect(fixture.start).toHaveBeenCalledOnce();
	});

	test('a stored waiting approval without a live prompt settles and allows a fresh start', async () => {
		const input = { details: 'A green knight' };
		const row: StoredReceipt = {
			owner: await sha256('client-a'),
			fingerprint: await sha256(stableStringify({ kind: 'character', input })),
			kind: 'character',
			name: 'Fixture',
			characterId: 'rig-fixture',
			activityId: 'paid:orphan',
			requestId: fixtureId(418),
			startedAt: new Date().toISOString(),
			started: false,
			outcome: 'waiting_approval',
			price: {}
		};
		fixture.records.set('studio-paid-receipts', { orphan: row });
		expect((await paidActivity('client-b')).agentWork).toEqual([]);
		expect((await paidActivity('client-a', [row.activityId])).agentWork).toContainEqual(
			expect.objectContaining({ outcome: 'canceled', canceledBeforeSubmit: true })
		);
		await expect(
			paidTools.cancel_operation({ activityId: row.activityId }, signal(), 'client-a')
		).resolves.toMatchObject({ data: { canceled: true, providerRequestSent: false } });
		expect(fixture.records.get('studio-paid-receipts')).toMatchObject({
			orphan: { outcome: 'canceled', canceledBeforeSubmit: true }
		});
		await expect(
			paidTools.create_character(
				{ ...input, maxGenerations: 2, requestId: fixtureId(419) },
				signal(),
				'client-a'
			)
		).resolves.toMatchObject({ data: { outcome: 'waiting_approval' } });
		answerApproval(visible!.id, false);
	});

	test('an admission failure after approval keeps its reason in the Activity row and receipt', async () => {
		const args = { action: 'walk', requestId: fixtureId(420), maxGenerations: 2 };
		const { data } = await paidTools.add_move(args, signal(), 'client-a');
		const { activityId } = data as { activityId: string };
		const blocked = new MoveAdmissionError('move_review');
		fixture.admit.mockImplementationOnce(() => {
			throw blocked;
		});
		expect(answerApproval(visible!.id, true)).toBe(true);
		const expected = {
			activityId,
			outcome: 'canceled',
			canceledBeforeSubmit: true,
			approvalAnswer: 'allowed',
			stopReason: 'move_review',
			error: blocked.message
		};
		await vi.waitFor(async () => {
			const { agentWork } = await paidActivity('client-a', [activityId]);
			expect(
				presentResult('get_activity', {}, undefined, { data: { activities: agentWork } }).data
			).toMatchObject({ activities: expect.arrayContaining([expect.objectContaining(expected)]) });
		});
		await expect(paidTools.add_move(args, signal(), 'client-a')).resolves.toMatchObject({
			data: expected
		});
		expect(await carriedFrom('client-a')).toBe(2);
		expect(fixture.start).not.toHaveBeenCalled();
	});

	test('an approval handler failure settles the waiting start and allows another start', async () => {
		const args = { action: 'walk', requestId: fixtureId(421), maxGenerations: 2 };
		await paidTools.add_move(args, signal(), 'client-a');
		vi.spyOn(Grant.prototype, 'activate').mockImplementationOnce(() => {
			throw new Error('Unable to activate the grant.');
		});
		expect(answerApproval(visible!.id, true)).toBe(true);
		await vi.waitFor(async () =>
			expect(await paidTools.add_move(args, signal(), 'client-a')).toMatchObject({
				data: { outcome: 'canceled', approvalAnswer: 'allowed', error: expect.any(String) }
			})
		);
		await expect(
			paidTools.add_move({ ...args, requestId: fixtureId(422) }, signal(), 'client-a')
		).resolves.toMatchObject({ data: { outcome: 'waiting_approval' } });
		answerApproval(visible!.id, false);
	});

	test('a client timeout is no refusal, so the next start asks again', async () => {
		const args = { action: 'walk', requestId: fixtureId(423), maxGenerations: 2 };
		const controller = new AbortController();
		const invoke = vi.fn(async (command: string) =>
			command === 'desktop_build'
				? { rendererGeneration: 1 }
				: command === 'desktop_session_active'
					? true
					: { automatic: false, hostLimit: 20, hostUsedToday: 0 }
		);
		Object.assign(window, { __TAURI__: { core: { invoke } } });
		vi.stubGlobal('localStorage', { getItem: () => 'fixture-salt', setItem: vi.fn() });
		const raise = vi.fn();
		bindContext(controller.signal, {
			transport: 'desktop',
			session: 'client-a',
			modes: ['form'],
			raise
		});
		const started = paidTools.add_move(args, controller.signal, 'client-a');
		await vi.waitFor(() => expect(raise).toHaveBeenCalledOnce());
		controller.abort();
		await started;
		await expect(
			paidTools.add_move({ ...args, requestId: fixtureId(424) }, signal(), 'client-a')
		).resolves.toMatchObject({ data: { outcome: 'waiting_approval' } });
		answerApproval(visible!.id, false);
	});

	test('an inline approval covers the start after a competing reservation reduces the old balance', async () => {
		let oldGrant!: Grant;
		const activate = Grant.prototype.activate;
		vi.spyOn(Grant.prototype, 'activate').mockImplementationOnce(function (this: Grant, id) {
			oldGrant = this;
			activate.call(this, id);
		});
		await approve('client-a', 1);
		fixture.beforeUpdate = () => {
			fixture.beforeUpdate = undefined;
			expect(oldGrant.reserve(0.5)).toBeTypeOf('function');
		};
		const args = { action: 'walk', requestId: fixtureId(428), maxGenerations: 2 };
		await paidTools.add_move(args, signal(), 'client-a');
		expect(visible).toMatchObject({ generations: 2, carried: 0.5 });
		expect(answerApproval(visible!.id, true)).toBe(true);
		await vi.waitFor(() => expect(fixture.start).toHaveBeenCalledOnce());
	});

	test('an uncovered start requests one named approval and resumes without another tool call', async () => {
		const args = { details: 'A green knight', requestId: fixtureId(402), budgetGenerations: 5 };
		const first = await paidTools.create_character(args, signal(), 'client-a', 'Fixture AI');
		const { activityId } = first.data as { activityId: string };
		expect(first.data).toMatchObject({
			outcome: 'waiting_approval',
			started: false,
			maxGenerations: 2
		});
		const approval = visible!;
		expect(approval).toMatchObject({
			generations: 5,
			clientLabel: 'Fixture AI',
			purpose: expect.objectContaining({
				key: 'desktop.generationPurpose.withEstimate',
				vars: expect.objectContaining({
					work: message('desktop.generationPurpose.character', { character: 'Fixture' })
				})
			})
		});
		await expect(paidTools.create_character(args, signal(), 'client-a')).resolves.toMatchObject({
			data: { activityId, outcome: 'waiting_approval' }
		});
		expect(visible?.id).toBe(approval.id);
		expect(fixture.start).not.toHaveBeenCalled();
		expect(answerApproval(approval.id, true)).toBe(true);
		await vi.waitFor(() => expect(fixture.start).toHaveBeenCalledOnce());
		const activity = {
			data: { activities: (await paidActivity('client-a', [activityId])).agentWork }
		};
		const full = presentResult('get_activity', { detail: 'full' }, undefined, activity);
		expect((full.data as typeof activity.data).activities).toContainEqual(
			expect.objectContaining({
				activityId,
				started: true,
				approvalId: approval.id,
				clientName: 'Fixture AI'
			})
		);
		const concise = presentResult('get_activity', {}, undefined, activity)
			.data as typeof activity.data;
		const row = concise.activities.find(
			(entry) => (entry as { activityId?: string }).activityId === activityId
		);
		expect(row).toMatchObject({ activityId, maxGenerations: 2 });
		expect(row).not.toHaveProperty('approvalId');
		expect(row).not.toHaveProperty('clientName');
	});

	test.each(['denied', 'timeout'] as const)(
		'a %s inline approval sends nothing; only a denial suppresses another automatic prompt',
		async (answer) => {
			const args = { details: 'A green knight', requestId: fixtureId(403) };
			const waiting = await paidTools.create_character(args, signal(), 'client-a');
			const { activityId } = waiting.data as { activityId: string };
			expect(visible).not.toBeNull();
			if (answer === 'denied') answerApproval(visible!.id, false);
			else {
				// The real approval timer uses this same answer path after its deadline.
				const now = performance.now();
				const clock = vi.spyOn(performance, 'now').mockReturnValue(now + 301_000);
				try {
					answerApproval(visible!.id, true);
				} finally {
					clock.mockRestore();
				}
			}
			const approvalAnswer = answer;
			await vi.waitFor(async () =>
				expect((await paidActivity('client-a', [activityId])).agentWork).toEqual(
					expect.arrayContaining([
						expect.objectContaining({ activityId, outcome: 'canceled', approvalAnswer })
					])
				)
			);
			const again = paidTools.create_character(
				{ ...args, requestId: fixtureId(404) },
				signal(),
				'client-a'
			);
			if (answer === 'denied') {
				await expect(again).rejects.toMatchObject({ code: 'budget' });
				expect(visible).toBeNull();
			} else {
				// An unanswered prompt is no refusal, so an unattended agent may ask again.
				await expect(again).resolves.toMatchObject({ data: { started: false } });
				expect(visible).not.toBeNull();
			}
			expect(fixture.start).not.toHaveBeenCalled();
		}
	);

	test('a native form closed without an answer moves the approval to the window and is no refusal', async () => {
		const invoke = vi.fn(async (command: string) =>
			command === 'desktop_build'
				? { rendererGeneration: 1 }
				: command === 'desktop_session_active'
					? true
					: { automatic: false, hostLimit: 20, hostUsedToday: 0 }
		);
		Object.assign(window, { __TAURI__: { core: { invoke } } });
		vi.stubGlobal('localStorage', { getItem: () => 'fixture-salt', setItem: vi.fn() });
		const caller = signal();
		const raise = vi.fn();
		bindContext(caller, { transport: 'desktop', session: 'client-a', modes: ['form'], raise });
		const args = { details: 'A green knight', requestId: fixtureId(409) };
		const start = paidTools.create_character(args, caller, 'client-a');
		await vi.waitFor(() => expect(raise).toHaveBeenCalledOnce());
		raise.mock.calls[0][0].answer({ [APPROVE_FIELD]: { action: 'cancel' } }, 'form');
		await vi.waitFor(() => expect(visible).toMatchObject({ silent: false }));
		await expect(start).resolves.toMatchObject({ data: { started: false } });
		expect(fixture.start).not.toHaveBeenCalled();
		expect(raise).toHaveBeenCalledOnce();
	});

	test('chat approval returns the same start receipt after native recording', async () => {
		const invoke = vi.fn(async (command: string) =>
			command === 'desktop_build'
				? { rendererGeneration: 1 }
				: command === 'desktop_session_active'
					? true
					: { automatic: false, hostLimit: 20, hostUsedToday: 0 }
		);
		Object.assign(window, { __TAURI__: { core: { invoke } } });
		vi.stubGlobal('localStorage', { getItem: () => 'fixture-salt', setItem: vi.fn() });
		const caller = signal();
		bindContext(caller, {
			transport: 'desktop',
			session: 'client-a',
			client: 'Fixture AI',
			modes: [],
			preferences: async () => ({
				answerInAiApp: false,
				confirmInChat: true,
				notify: false,
				chat: { requestLimit: 10, limit: 30, usedToday: 0, irreversible: 'never' }
			})
		});
		const args = { details: 'A green knight', requestId: fixtureId(411) };
		const first = await paidTools.create_character(args, caller, 'client-a');
		const { activityId } = first.data as { activityId: string };
		expect(first.data).toMatchObject({
			outcome: 'needs_confirmation',
			started: false,
			ask: expect.any(String)
		});
		expect(fixture.start).not.toHaveBeenCalled();
		await expect(
			confirmRequest({ activityId, answer: 'allow', userReply: 'Yes' }, caller, 'client-a')
		).resolves.toMatchObject({
			data: { activityId, started: true, approvalId: expect.any(String) }
		});
		expect(fixture.start).toHaveBeenCalledOnce();
	});

	test.each([false, true])(
		'canceling a waiting start preserves only a separately requested session budget (%s)',
		async (keepBudget) => {
			const wait = await paidTools.create_character(
				{
					details: 'A green knight',
					requestId: fixtureId(412),
					...(keepBudget && { budgetGenerations: 5 })
				},
				signal(),
				'client-a'
			);
			const { activityId } = wait.data as { activityId: string };
			const approvalId = visible!.id;
			await expect(
				paidTools.cancel_operation({ activityId }, signal(), 'client-a')
			).resolves.toMatchObject({
				data: { canceled: true, providerRequestSent: false }
			});
			if (keepBudget)
				await expect(
					paidTools.create_character(
						{ details: 'A blue knight', requestId: fixtureId(425) },
						signal(),
						'client-a'
					)
				).resolves.toMatchObject({
					data: { status: 'budget_pending', budgetActivityId: approvalId }
				});
			expect(answerApproval(approvalId, true)).toBe(keepBudget);
			await vi.waitFor(async () => {
				expect(await carriedFrom('client-a')).toBe(keepBudget ? 5 : 0);
				expect((await paidActivity('client-a', [activityId])).agentWork).toContainEqual(
					expect.objectContaining({ activityId, outcome: 'canceled' })
				);
			});
			expect(fixture.start).not.toHaveBeenCalled();
		}
	);

	test('price caps, explicit choices and warnings refuse before spending', async () => {
		await approve();
		const args = { action: 'walk', requestId: fixtureId(405) };
		const run = (extra: Record<string, unknown>) =>
			paidTools.add_move({ ...args, ...extra }, signal(), 'client-a');
		await expect(run({ maxGenerations: 1 })).resolves.toMatchObject({
			data: { status: 'price_above_cap', maxGenerations: 2 }
		});
		await expect(run({ model: 'pixminimax' })).resolves.toMatchObject({
			data: { status: 'choice_changed', model: 'skeleton-v3' }
		});
		fixture.warnings = true;
		const warning = await run({ acceptWarnings: true });
		expect(warning.data).toMatchObject({ status: 'warnings_required', warnings: ['Fit warning'] });
		expect(fixture.start).not.toHaveBeenCalled();
		expect(await carriedFrom('client-a')).toBe(5);
		await expect(
			run({ expectedQuote: (warning.data as { quote: string }).quote, acceptWarnings: true })
		).resolves.toMatchObject({ data: { started: true } });
	});

	test.each([1, 2])(
		'reviewed Move fitting stays within its original allowance of %s',
		async (fitAllowance) => {
			await approve();
			fixture.start.mockImplementationOnce(async (start) => {
				fixture.jobs.push({
					id: 'body',
					activityScope: start!.receipt!.activityId,
					label: 'Body Move',
					method: 'POST',
					endpoint: '/animate-with-skeleton-v3',
					params: {},
					inputs: [],
					requestHash: 'body',
					attempts: 1,
					nextAt: 0,
					createdAt: 1,
					state: 'done',
					submittedAt: 1,
					gens: 2,
					usd: 0,
					jobs: []
				});
			});
			const { data } = await paidTools.add_move(
				{ action: 'walk', fitAllowance, requestId: crypto.randomUUID() },
				signal(),
				'client-a'
			);
			const { activityId } = data as { activityId: string };
			await vi.waitFor(() => expect(fixture.start).toHaveBeenCalledOnce());
			// The mocked body start has an observed two-generation charge. It cannot start fitting before the keep.
			await vi.waitFor(async () =>
				expect((await paidActivity('client-a', [activityId])).agentWork).toContainEqual(
					expect.objectContaining({ outcome: 'stopped' })
				)
			);
			const target = { characterId: 'rig-fixture', moveId: 'walk' };
			const result = await startReviewedFit(activityId, 'equipment', target, signal(), 'client-a');
			if (fitAllowance === 1) {
				expect(result).toMatchObject({ started: false, status: 'price_above_cap' });
				expect(fixture.start).toHaveBeenCalledOnce();
			} else {
				expect(result).toMatchObject({ started: true, maxGenerations: 2 });
				expect(fixture.start).toHaveBeenCalledTimes(2);
			}
			expect(
				await startReviewedFit(activityId, 'equipment', target, signal(), 'client-a')
			).toBeUndefined();
		}
	);

	test('changes to the plan while approval is pending leave the budget untouched', async () => {
		const args = { action: 'walk', requestId: fixtureId(406) };
		const first = await paidTools.add_move(args, signal(), 'client-a');
		const { activityId } = first.data as { activityId: string };
		fixture.model = 'pixminimax';
		expect(answerApproval(visible!.id, true)).toBe(true);
		await vi.waitFor(async () =>
			expect((await paidActivity('client-a', [activityId])).agentWork).toEqual(
				expect.arrayContaining([
					expect.objectContaining({ activityId, outcome: 'quote_changed', started: false })
				])
			)
		);
		expect(fixture.start).not.toHaveBeenCalled();
		expect(await carriedFrom('client-a')).toBe(2);
	});

	test('an identical in-flight start with a new id cannot spend either connection’s budget', async () => {
		await approve('client-a');
		await approve('client-b');
		let finish!: () => void;
		fixture.start.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					finish = resolve;
				})
		);
		const args = { details: 'A green knight', requestId: fixtureId(407) };
		// Priced before the first start, as a client that reconnects mid-run already holds a quote.
		const reviewed = await quoted('create_character', { ...args, requestId: fixtureId(427) });
		const first = await paidTools.create_character(args, signal(), 'client-a');
		try {
			const { activityId } = first.data as { activityId: string };
			const { data: refusal } = await paidTools.create_character(
				{ ...args, requestId: fixtureId(408) },
				signal(),
				'client-b'
			);
			expect(refusal).toMatchObject({
				started: false,
				status: 'already_started',
				existingActivityId: activityId
			});
			expect(refusal).not.toHaveProperty('requestId');
			expect(refusal).not.toHaveProperty('quote');
			expect(await carriedFrom('client-b')).toBe(5);
			expect(fixture.start).toHaveBeenCalledOnce();
			// Another connection can follow the activity without being given its replay ID.
			const { data: dry } = await paidTools.create_character(
				{ ...args, requestId: fixtureId(426), dryRun: true },
				signal(),
				'client-b'
			);
			expect(dry).toMatchObject({
				existingActivityId: activityId,
				nextAction: expect.stringMatching(/wait until/)
			});
			expect(dry).not.toHaveProperty('quote');
			expect(dry).not.toHaveProperty('requestId');
			await expect(
				paidTools.create_character(reviewed, signal(), 'client-b')
			).resolves.toMatchObject({
				data: { started: false, status: 'already_started', existingActivityId: activityId }
			});
			expect(fixture.start).toHaveBeenCalledOnce();
		} finally {
			finish();
		}
	});

	test('a lost start reply, then a dry run and a start under a new requestId, buys nothing twice', async () => {
		await approve('client-a');
		let finish!: () => void;
		fixture.start.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					finish = resolve;
				})
		);
		const args = { details: 'A green knight' };
		// The start's reply is lost: the agent never sees its activityId.
		const lost = await paidTools.create_character(
			{ ...args, requestId: fixtureId(430) },
			signal(),
			'client-a'
		);
		try {
			const { activityId } = lost.data as { activityId: string };
			const { data: dry } = await paidTools.create_character(
				{ ...args, dryRun: true },
				signal(),
				'client-a'
			);
			expect(dry).toMatchObject({ existingActivityId: activityId });
			const quote = (dry as { quote?: string }).quote;
			const { data: again } = await paidTools.create_character(
				{ ...args, requestId: fixtureId(431), ...(quote && { expectedQuote: quote }) },
				signal(),
				'client-a'
			);
			expect(again).toMatchObject({
				started: false,
				status: 'already_started',
				existingActivityId: activityId
			});
			expect(fixture.start).toHaveBeenCalledOnce();
		} finally {
			finish();
		}
	});

	test('a changed default after the dry run returns a fresh quote without reserving or sending', async () => {
		await approve();
		vi.mocked(authorizePaidScope).mockClear();
		const args = await quoted('add_move', { requestId: crypto.randomUUID(), action: 'walk' });
		fixture.model = 'pixminimax';
		const { data } = await paidTools.add_move(args, signal(), 'client-a');
		expect(data).toMatchObject({
			started: false,
			status: 'quote_changed',
			model: 'pixminimax',
			maxGenerations: 2,
			quote: expect.stringMatching(/^[0-9a-f]{64}$/),
			nextAction: expect.stringContaining('expectedQuote')
		});
		expect((data as { quote: string }).quote).not.toBe(args.expectedQuote);
		expect(await paidBudget('client-a')).toMatchObject({ remaining: 5 });
		expect(fixture.records.size).toBe(0);
		expect(authorizePaidScope).not.toHaveBeenCalled();
		expect(fixture.start).not.toHaveBeenCalled();
		const fresh = { ...args, expectedQuote: (data as { quote: string }).quote };
		await expect(paidTools.add_move(fresh, signal(), 'client-a')).resolves.toMatchObject({
			data: { started: true }
		});
	});

	test('an exact replay returns its receipt after the defaults change', async () => {
		await approve();
		const args = await quoted('add_move', { requestId: crypto.randomUUID(), action: 'walk' });
		const { data } = await paidTools.add_move(args, signal(), 'client-a');
		fixture.model = 'pixminimax';
		await expect(paidTools.add_move(args, signal(), 'client-a')).resolves.toMatchObject({
			data: { repeated: true, activityId: (data as { activityId: string }).activityId }
		});
		expect(fixture.start).toHaveBeenCalledOnce();
	});

	test('admission records a durable receipt and debits the maximum before dispatch', async () => {
		await approve();
		fixture.start.mockImplementationOnce(async () => {
			expect(fixture.records.size).toBe(1);
			expect((await paidActivity('client-a')).budget).toMatchObject({ remaining: 3 });
		});
		const result = await start('client-a');
		expect(result.data).toMatchObject({
			started: true,
			maxGenerations: 2,
			// A start is not the result: agents ended turns with work still running.
			nextAction: expect.stringMatching(/^Started, not finished\. Keep calling get_activity/)
		});
		expect(fixture.start).toHaveBeenCalledTimes(1);
		const [row] = (await paidActivity('client-a')).agentWork.filter(
			(entry) =>
				entry &&
				typeof entry === 'object' &&
				Object.hasOwn(entry, 'kind') &&
				(entry as { kind: string }).kind === 'character'
		);
		expect(row).toMatchObject({ activityId: expect.stringMatching(/^paid:/) });
		const { activityId } = row as { activityId: string };

		revokePaidSession('client-a'); // Only the durable store and authenticated identity matter to replay.
		expect(await start('client-a')).toMatchObject({
			data: { repeated: true, started: true, activityId }
		});
		// A retry re-priced after a default change carries a new quote but is still the same request.
		expect(
			await paidTools.create_character(
				{ requestId: fixtureId(1), details: 'A green knight', expectedQuote: 'e'.repeat(64) },
				signal(),
				'client-a'
			)
		).toMatchObject({ data: { repeated: true, activityId } });
		await expect(start('client-a', fixtureId(1), { details: 'A blue knight' })).rejects.toThrow(
			/bound to different/
		);
		await approve('client-b');
		// The same random id and arguments recover the receipt on another connection without buying again.
		expect(await start('client-b')).toMatchObject({ data: { repeated: true, activityId } });
		expect((await paidActivity('client-b')).agentWork).toHaveLength(1);
		expect((await paidActivity('client-b', [activityId])).agentWork).toHaveLength(1);
		expect((await paidActivity('client-b', [activityId], [fixtureId(1)])).agentWork).toHaveLength(
			1
		);
		const presented = (await paidActivity('client-b', [activityId], [activityId])).agentWork;
		expect(presented).toContainEqual(
			expect.objectContaining({ activityId, kind: 'character', ownedByThisConnection: false })
		);
		// A presented activityId reports the outcome, never the replay id or what was asked for.
		expect(JSON.stringify(presented)).not.toMatch(
			new RegExp(`${fixtureId(1)}|requestId|Fixture|quote`)
		);
		expect((await paidActivity('client-b')).budget).toMatchObject({ remaining: 5 });
		expect(fixture.start).toHaveBeenCalledTimes(1);
	});

	test('simultaneous calls cannot race past the remaining grant or replay a claim', async () => {
		await approve('client-a', 4);
		const results = await Promise.all([start('client-a'), start('client-a')]);
		expect(results.map((result) => result.data)).toContainEqual(
			expect.objectContaining({ repeated: true })
		);
		await expect(
			start('client-a', fixtureId(2), { details: 'A blue knight' })
		).resolves.toMatchObject({
			data: { started: true, budget: { remaining: 0 } }
		});
		await expect(
			start('client-a', fixtureId(3), { details: 'A red knight' })
		).resolves.toMatchObject({
			data: { started: false, outcome: 'waiting_approval', maxGenerations: 2 }
		});
		expect(fixture.start).toHaveBeenCalledTimes(2);
		expect(answerApproval(visible!.id, false)).toBe(true);
	});

	test('a paid start needs a UUID v4 requestId if it has one and a confirmed quote to repeat settled work', async () => {
		await approve();
		await expect(start('client-a', fixtureId(1), { requestId: 'fixture-1' })).rejects.toMatchObject(
			{
				code: 'invalid',
				message: expect.stringContaining('UUID v4')
			}
		);
		expect(fixture.start).not.toHaveBeenCalled();
		// A quote from before the first start: it never showed that start, so it must not buy a copy of it.
		const { expectedQuote: before } = await quoted('create_character', {
			details: 'A green knight'
		});
		await start('client-a', fixtureId(1));
		await vi.waitFor(async () =>
			expect((await paidActivity('client-a')).agentWork).toContainEqual(
				expect.objectContaining({ requestId: fixtureId(1), outcome: 'stopped' })
			)
		);
		for (const options of [{}, { expectedQuote: 'stale-quote' }, { expectedQuote: before }]) {
			const { data: refusal } = await paidTools.create_character(
				{ details: 'A green knight', requestId: fixtureId(2), ...options },
				signal(),
				'client-a'
			);
			expect(refusal).toMatchObject({ started: false, status: 'already_finished' });
			expect(refusal).not.toHaveProperty('quote');
			expect(refusal).not.toHaveProperty('requestId');
		}
		await expect(start('client-a', fixtureId(2))).resolves.toMatchObject({
			data: { requestId: fixtureId(2), started: true }
		});
		expect(fixture.start).toHaveBeenCalledTimes(2);
	});

	test('one call starts paid work without requestId, and repeating it follows that start', async () => {
		await approve();
		let finish!: () => void;
		fixture.start.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					finish = resolve;
				})
		);
		const begin = () =>
			paidTools.create_character({ details: 'A green knight' }, signal(), 'client-a');
		const { data: first } = await begin();
		try {
			expect(first).toMatchObject({ started: true, requestId: expect.stringMatching(UUID_V4) });
			// A lost reply repeated as the same call never buys a second copy.
			expect((await begin()).data).toMatchObject({
				started: false,
				status: 'already_started',
				existingActivityId: (first as { activityId: string }).activityId
			});
			expect(fixture.start).toHaveBeenCalledOnce();
		} finally {
			finish();
		}
	});

	test('an implicit retry still finds a long-running paid start after it settles', async () => {
		await approve();
		let finish!: () => void;
		fixture.start.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
		const begin = () =>
			paidTools.create_character({ details: 'A green knight' }, signal(), 'client-a');
		const { data } = await begin();
		const { activityId } = data as { activityId: string };
		try {
			const records = fixture.records.get('studio-paid-receipts') as Record<
				string,
				{ startedAt: string }
			>;
			Object.values(records)[0].startedAt = new Date(Date.now() - 31 * 60_000).toISOString();
		} finally {
			finish();
		}
		await vi.waitFor(async () =>
			expect((await paidActivity('client-a', [activityId])).agentWork).toContainEqual(
				expect.objectContaining({ activityId, outcome: 'stopped' })
			)
		);
		await expect(begin()).resolves.toMatchObject({
			data: { started: false, status: 'already_finished', existingActivityId: activityId }
		});
		expect(fixture.start).toHaveBeenCalledOnce();
	});

	test('a delayed start cannot buy an identical start that settled after its initial lookup', async () => {
		await approve('client-a');
		await approve('client-b');
		const entered = deferred<void>();
		const proceed = deferred<void>();
		fixture.beforeCharacterPlan = () => {
			fixture.beforeCharacterPlan = undefined;
			entered.resolve();
			return proceed.promise;
		};
		const begin = (client: string) =>
			paidTools.create_character({ details: 'A green knight' }, signal(), client);
		const delayed = begin('client-a');
		try {
			await entered.promise;
			const { data } = await begin('client-b');
			const { activityId } = data as { activityId: string };
			await vi.waitFor(async () =>
				expect((await paidActivity('client-b', [activityId])).agentWork).toContainEqual(
					expect.objectContaining({ activityId, outcome: 'stopped' })
				)
			);
			proceed.resolve();
			await expect(delayed).resolves.toMatchObject({
				data: { started: false, status: 'already_finished', existingActivityId: activityId }
			});
			expect(fixture.start).toHaveBeenCalledOnce();
		} finally {
			proceed.resolve();
			await delayed;
		}
	});

	test('a fresh connection can recover a lost first reply with the same random ID and invocation', async () => {
		await approve();
		const requestId = crypto.randomUUID();
		const { data } = await start('client-a', requestId);
		revokePaidSession('client-a');
		// Repeating it can never succeed, so the step starts the work without requestId.
		await expect(start('client-b', requestId, { details: 'A blue knight' })).rejects.toMatchObject({
			code: 'busy',
			message: expect.stringMatching(/already has a receipt/),
			next: [
				{
					tool: 'create_character',
					why: expect.stringContaining('without requestId'),
					args: expect.not.objectContaining({ dryRun: true })
				}
			]
		});
		await expect(start('client-b', requestId, { details: 'A blue knight' })).rejects.toMatchObject({
			next: [{ args: expect.not.objectContaining({ requestId }) }]
		});
		expect((await paidActivity('client-b')).agentWork).toEqual([]);
		expect(await start('client-b', requestId.toUpperCase())).toMatchObject({
			data: {
				repeated: true,
				activityId: (data as { activityId: string }).activityId,
				budget: { active: false, remaining: 0 }
			}
		});
		expect(fixture.start).toHaveBeenCalledTimes(1);
	});

	test('only the connection that started a paid draft may cancel, accept or discard it', async () => {
		await approve();
		let finish!: () => void;
		fixture.start.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
		const { data } = await paidTools.create_item(
			await quoted('create_item', { requestId: crypto.randomUUID() }),
			signal(),
			'client-a'
		);
		const { activityId } = data as { activityId: string };
		fixture.jobs = [
			{ method: 'POST', activityScope: activityId, state: 'running', gens: 1, jobs: [] }
		] as unknown as JobRec[];
		try {
			await expect(requireDraftOwner(activityId, 'client-a')).resolves.toEqual({
				reportedGenerations: 1,
				mayHaveUnknownCharge: false
			});
			for (const session of ['client-b', undefined])
				await expect(requireDraftOwner(activityId, session)).rejects.toMatchObject({
					code: 'not_ready',
					message: expect.stringMatching(
						new RegExp(`another connection.*${activityId}.*get_activity`)
					)
				});
			await expect(requireDraftOwner('paid:missing', 'client-a')).rejects.toMatchObject({
				code: 'needs_user'
			});
			// Studio's own drafts carry no paid scope and stay open to every caller.
			await expect(requireDraftOwner(undefined, 'client-b')).resolves.toBeUndefined();
			await expect(requireDraftOwner('studio:1', 'client-b')).resolves.toBeUndefined();
		} finally {
			finish();
		}
	});

	test.each(['manual', 'automatic'])(
		'earlier lost work needs fresh approval under a %s budget',
		async (budget) => {
			await approve();
			// The provider call is lost mid-run, so nobody knows whether it was charged.
			fixture.start.mockImplementationOnce(async (options) => {
				fixture.jobs = [
					{
						method: 'POST',
						activityScope: options!.receipt!.activityId,
						state: 'lost',
						gens: 0,
						jobs: []
					}
				] as unknown as JobRec[];
			});
			const { expectedQuote: before } = await quoted('create_character', {
				details: 'A green knight'
			});
			const { data } = await start('client-a', crypto.randomUUID());
			const { activityId } = data as { activityId: string };
			revokePaidSession('client-a');
			await vi.waitFor(async () =>
				expect((await paidActivity('client-b')).agentWork).toEqual([
					expect.objectContaining({
						activityId,
						outcome: 'unknown',
						mayHaveUnknownCharge: true,
						ownedByThisConnection: false,
						controlAction: expect.stringMatching(
							/Never restart it; ask the user to check PixelDoll Activity, or request_operation_control/
						)
					})
				])
			);
			// Lost work never finishes, so an identical start is not told to wait for it: it hears of the possible charge,
			// and a reviewed quote may still buy another copy. A quote from before the lost start never showed it.
			if (budget === 'manual') await approve('client-b');
			else {
				const invoke = vi.fn(async (command: string) =>
					command === 'desktop_build' ? { rendererGeneration: 1 } : { automatic: true }
				);
				Object.assign(window, { __TAURI__: { core: { invoke } } });
				vi.stubGlobal('localStorage', { getItem: () => 'fixture-salt', setItem: vi.fn() });
			}
			await expect(
				paidTools.create_character(
					{ details: 'A green knight', requestId: crypto.randomUUID(), expectedQuote: before },
					signal(),
					'client-b'
				)
			).resolves.toMatchObject({ data: { started: false, status: 'lost' } });
			const { data: dry } = await paidTools.create_character(
				{ details: 'A green knight', requestId: crypto.randomUUID(), dryRun: true },
				signal(),
				'client-b'
			);
			expect(dry).toMatchObject({
				existingActivityId: activityId,
				mayHaveUnknownCharge: true,
				nextAction: expect.stringMatching(/may have been charged/),
				quote: expect.any(String)
			});
			await expect(
				paidTools.create_character(
					{ details: 'A green knight', requestId: crypto.randomUUID() },
					signal(),
					'client-b'
				)
			).resolves.toMatchObject({ data: { started: false, status: 'lost' } });
			const repeat = (requestId: string, retrySignal = signal()) =>
				paidTools.create_character(
					{ details: 'A green knight', requestId, expectedQuote: (dry as { quote: string }).quote },
					retrySignal,
					'client-b'
				);
			if (budget === 'manual') {
				const otherApproval = await request('client-a', 2);
				const blockedId = crypto.randomUUID();
				await expect(repeat(blockedId)).rejects.toMatchObject({ code: 'busy' });
				await expect(repeat(blockedId)).resolves.toMatchObject({
					data: { outcome: 'canceled', repeated: true, canceledBeforeSubmit: true }
				});
				expect(visible?.id).toBe(otherApproval);
				answerApproval(otherApproval, false);
			}
			const declinedId = crypto.randomUUID();
			const declined = repeat(declinedId);
			await vi.waitFor(() =>
				expect(visible).toMatchObject({
					generations: 2,
					details: expect.arrayContaining([
						expect.objectContaining({ key: 'itemMenu.generationsAlreadyUsedAreNotRefundedAnd' })
					])
				})
			);
			expect(fixture.start).toHaveBeenCalledOnce();
			await expect(repeat(declinedId)).resolves.toMatchObject({
				data: { outcome: 'waiting_approval' }
			});
			answerApproval(visible!.id, false);
			await expect(declined).resolves.toMatchObject({
				data: { outcome: 'canceled', approvalAnswer: 'denied' }
			});
			await expect(repeat(declinedId)).resolves.toMatchObject({
				data: { outcome: 'canceled', repeated: true }
			});
			const controller = new AbortController();
			const aborted = repeat(crypto.randomUUID(), controller.signal);
			await vi.waitFor(() => expect(visible).toMatchObject({ generations: 2 }));
			controller.abort();
			await expect(aborted).resolves.toMatchObject({
				data: { outcome: 'canceled', approvalAnswer: 'canceled' }
			});
			if (budget === 'manual') {
				const declinedAgain = repeat(crypto.randomUUID());
				await vi.waitFor(() => expect(visible).toMatchObject({ generations: 2 }));
				answerApproval(visible!.id, false);
				await expect(declinedAgain).resolves.toMatchObject({
					data: { outcome: 'canceled', approvalAnswer: 'denied' }
				});
				await expect(repeat(crypto.randomUUID())).rejects.toMatchObject({
					code: 'needs_user',
					message: expect.stringMatching(/reconnect/)
				});
				expect(visible).toBeNull();
				expect(fixture.start).toHaveBeenCalledOnce();
				return;
			}
			const approved = repeat(crypto.randomUUID());
			await vi.waitFor(() => expect(visible).toMatchObject({ generations: 2 }));
			expect(fixture.start).toHaveBeenCalledOnce();
			answerApproval(visible!.id, true);
			await expect(approved).resolves.toMatchObject({ data: { started: true } });
			expect(fixture.start).toHaveBeenCalledTimes(2);
		}
	);

	test('two identical reviewed starts racing each other buy one copy', async () => {
		await approve('client-a', 10);
		fixture.start.mockImplementationOnce(() => new Promise<void>(() => {}));
		const args = await quoted('create_character', { details: 'A green knight' });
		const replies = await Promise.all(
			[0, 1].map(() =>
				paidTools.create_character(
					{ ...args, requestId: crypto.randomUUID() },
					signal(),
					'client-a'
				)
			)
		);
		expect(replies.map(({ data }) => (data as { started?: boolean }).started).sort()).toEqual([
			false,
			true
		]);
		expect(fixture.start).toHaveBeenCalledOnce();
	});

	test('after a lost start reply the owner can recover its requestId and other connections can follow Activity', async () => {
		await approve();
		let finish!: () => void;
		fixture.start.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
		const dryRun = async (session: string) =>
			(
				await paidTools.create_character(
					{ details: 'A green knight', dryRun: true },
					signal(),
					session
				)
			).data as Record<string, unknown>;
		const first = await dryRun('client-a');
		const begin = await paidTools.create_character(
			{ details: 'A green knight', expectedQuote: first.quote, requestId: first.requestId },
			signal(),
			'client-a'
		);
		const { activityId } = begin.data as { activityId: string };
		try {
			const owner = await dryRun('client-a');
			expect(owner).toMatchObject({
				requestId: first.requestId,
				existingActivityId: activityId,
				pendingReceipt: { outcome: 'queued' },
				nextAction: expect.stringContaining('already started')
			});
			const otherConnection = await dryRun('client-b');
			expect(otherConnection).toMatchObject({ existingActivityId: activityId });
			expect(otherConnection).not.toHaveProperty('requestId');
			// A different request still gets its own fresh id.
			const other = (
				await paidTools.create_character(
					{ details: 'A blue knight', dryRun: true },
					signal(),
					'client-a'
				)
			).data as Record<string, unknown>;
			expect(other).not.toHaveProperty('existingActivityId');
			expect(other.requestId).not.toBe(first.requestId);
		} finally {
			finish();
		}
		expect(fixture.start).toHaveBeenCalledOnce();
	});

	test('tracks a rerolled item by draft id while keeping its original charges', async () => {
		await approve();
		fixture.start.mockImplementationOnce(async (options) => {
			await options!.setTarget('hat-draft');
			fixture.gens.push({
				draft: { rigId: 'rig-fixture', spec: { id: 'hat-draft' } },
				phase: 'review'
			});
		});
		const first = await paidTools.create_item(
			await quoted('create_item', { requestId: fixtureId(14) }),
			signal(),
			'client-a'
		);
		const { activityId } = first.data as { activityId: string };
		fixture.jobs = [
			{
				method: 'POST',
				activityScope: activityId,
				state: 'done',
				gens: 1,
				jobs: []
			} as unknown as JobRec
		];
		const receipt = async () => (await paidActivity('client-a', [activityId])).agentWork[1];
		await vi.waitFor(async () => expect(await receipt()).toMatchObject({ outcome: 'review' }));
		fixture.gens[0].phase = 'running';
		expect(await receipt()).toMatchObject({ outcome: 'running', reportedGenerations: 1 });
		fixture.records.set('rig-fixture', {
			manifest: { rig: { baseItem: 'body' }, items: [{ id: 'hat-draft' }] }
		});
		expect(await receipt()).toMatchObject({ outcome: 'saved', reportedGenerations: 1 });
	});

	test('an item draft in review reads as running until its run ends, and its hint matches the outcome', async () => {
		await approve();
		let finish!: () => void;
		fixture.start.mockImplementationOnce(async (options) => {
			await options!.setTarget('hat-draft');
			fixture.gens.push({
				draft: { rigId: 'rig-fixture', spec: { id: 'hat-draft' } },
				phase: 'review'
			});
			// A clean draft may still save itself before the run ends.
			await new Promise<void>((resolve) => (finish = resolve));
		});
		const { data } = await paidTools.create_item(
			await quoted('create_item', { requestId: crypto.randomUUID() }),
			signal(),
			'client-a'
		);
		const { activityId } = data as { activityId: string };
		const receipt = async () => (await paidActivity('client-a', [activityId])).agentWork[1];
		await vi.waitFor(() => expect(fixture.gens).toHaveLength(1));
		expect(await receipt()).toMatchObject({ outcome: 'running' });
		finish();
		await vi.waitFor(async () => expect(await receipt()).toMatchObject({ outcome: 'review' }));
		await expect(requireDraftOwner(activityId, 'client-b')).rejects.toMatchObject({
			message: expect.not.stringContaining('still running')
		});
	});

	test('a reconnected connection decides a paid draft in review once the user approves control', async () => {
		await approve();
		let finish!: () => void;
		fixture.start.mockImplementationOnce(async (options) => {
			await options!.setTarget('sword-draft');
			fixture.gens.push({
				draft: { rigId: 'rig-fixture', spec: { id: 'sword-draft' } },
				phase: 'review'
			});
			await new Promise<void>((resolve) => (finish = resolve));
		});
		const { data } = await paidTools.create_item(
			await quoted('create_item', { requestId: crypto.randomUUID() }),
			signal(),
			'client-a'
		);
		const { activityId } = data as { activityId: string };
		const args = { activityId, characterId: 'rig-fixture' };
		const control = (session = 'client-b') =>
			paidTools.request_operation_control(args, signal(), session, 'Agent B');
		const receipt = () =>
			Object.values(
				fixture.records.get('studio-paid-receipts') as Record<string, StoredReceipt>
			).find((row) => row.activityId === activityId)!;

		// Running work keeps spending under its own approval, so it cannot change connections.
		await vi.waitFor(() => expect(fixture.gens).toHaveLength(1));
		await expect(control()).rejects.toMatchObject({ code: 'not_ready' });
		expect(visible).toBeNull();
		finish();
		// The original chat ends, which ends its budget.
		revokePaidSession('client-a');
		await vi.waitFor(async () =>
			expect((await paidActivity('client-b')).agentWork).toEqual([
				expect.objectContaining({
					activityId,
					outcome: 'review',
					ownedByThisConnection: false,
					controlAction: expect.stringContaining(
						`request_operation_control with activityId ${activityId}`
					)
				})
			])
		);

		// The refusal points to control with the real activityId, never to Studio first.
		const refusal = await requireDraftOwner(activityId, 'client-b').catch((error) => error);
		expect(errorData(refusal)).toEqual({
			code: 'needs_user',
			error: expect.stringMatching(
				new RegExp(`request_operation_control with activityId ${activityId}.*spends nothing`)
			),
			next: [
				{
					tool: 'request_operation_control',
					why: expect.stringContaining('asks the user in PixelDoll and spends nothing'),
					args
				}
			]
		});
		expect(refusal.message).not.toMatch(/Studio/);

		// Another connection is refused after two declines; the connection that asks is not.
		for (let refusals = 0; refusals < 2; refusals++) {
			const asked = control('client-c');
			await vi.waitFor(() => expect(visible).toMatchObject({ kind: 'control', generations: 0 }));
			expect(visible!.purpose).toEqual(
				message('desktop.controlReview', { name: receipt().name ?? 'item' })
			);
			expect(answerApproval(visible!.id, false)).toBe(true);
			await expect(asked).rejects.toMatchObject({ code: 'needs_user' });
		}
		await expect(control('client-c')).rejects.toMatchObject({
			code: 'needs_user',
			message: expect.stringContaining('twice')
		});
		expect(visible).toBeNull();
		expect(receipt().owner).toBe(await sha256('client-a'));

		const approved = control();
		await vi.waitFor(() => expect(visible).toMatchObject({ kind: 'control', generations: 0 }));
		expect(answerApproval(visible!.id, true)).toBe(true);
		await expect(approved).resolves.toMatchObject({
			data: {
				control: 'granted',
				activityId,
				outcome: 'review',
				draftId: 'sword-draft',
				budget: { active: false, remaining: 0 },
				nextAction: expect.stringContaining('accept_draft')
			}
		});
		expect(receipt().owner).toBe(await sha256('client-b'));
		// accept_draft and delete_draft check this owner: the new connection decides, the old one no longer can.
		await expect(requireDraftOwner(activityId, 'client-b')).resolves.toMatchObject({
			reportedGenerations: expect.any(Number)
		});
		await expect(requireDraftOwner(activityId, 'client-a')).rejects.toMatchObject({
			code: 'needs_user'
		});
		// No budget moved and nothing new was sent.
		expect(await paidBudget('client-a')).toMatchObject({ active: false, remaining: 0 });
		expect(await paidBudget('client-b')).toMatchObject({ active: false, remaining: 0 });
		expect(fixture.start).toHaveBeenCalledOnce();
	});

	test('complete equipment coverage needs provenance from the paid activity to count as saved', async () => {
		await approve();
		let finish!: () => void;
		fixture.start.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
		const { data } = await paidTools.pose_equipment(
			await quoted('pose_equipment', { itemId: 'hat', moveId: 'walk' }),
			signal(),
			'client-a'
		);
		const { activityId } = data as { activityId: string };
		const provenance = {
			requestHash: 'sha256:fixture-hash',
			jobId: 'later-job',
			produced: ['walk/south/0']
		};
		const item = {
			id: 'hat',
			coverage: ['walk/south/0'],
			layers: [{ cells: { walk: { south: [null] } } }],
			provenance: [provenance]
		};
		fixture.records.set('rig-fixture', {
			manifest: {
				rig: {
					baseItem: 'body',
					directions: [{ id: 'south' }],
					animations: [{ id: 'walk', cells: 1 }]
				},
				items: [item]
			}
		});
		fixture.jobs = [
			{
				activityScope: activityId,
				requestHash: 'fixture-hash',
				method: 'POST',
				state: 'done',
				jobs: [{ id: 'scope-job' }],
				gens: 1
			} as JobRec
		];
		finish();
		const receipt = async () => (await paidActivity('client-a', [activityId])).agentWork[1];
		await vi.waitFor(async () => expect(await receipt()).toMatchObject({ outcome: 'stopped' }));
		provenance.jobId = 'scope-job';
		expect(await receipt()).toMatchObject({ outcome: 'saved', reportedGenerations: 1 });
	});

	test('equipment fitted for several items reports each item outcome and is saved once all are', async () => {
		await approve();
		let finish!: () => void;
		fixture.start.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
		const { data } = await paidTools.pose_equipment(
			await quoted('pose_equipment', { itemIds: ['hat', 'cape'], moveId: 'walk' }),
			signal(),
			'client-a'
		);
		const { activityId } = data as { activityId: string };
		const fitted = (id: string, jobId: string) => ({
			id,
			coverage: ['walk/south/0'],
			layers: [{ cells: { walk: { south: ['sha256:art'] } } }],
			provenance: [{ requestHash: 'sha256:fixture-hash', jobId, produced: ['walk/south/0'] }]
		});
		const hat = fitted('hat', 'later-job');
		fixture.records.set('rig-fixture', {
			manifest: {
				rig: {
					baseItem: 'body',
					directions: [{ id: 'south' }],
					animations: [{ id: 'walk', cells: 1 }]
				},
				items: [hat, fitted('cape', 'scope-job')]
			}
		});
		fixture.jobs = [
			{
				activityScope: activityId,
				requestHash: 'fixture-hash',
				method: 'POST',
				state: 'done',
				jobs: [{ id: 'scope-job' }],
				gens: 1
			} as JobRec
		];
		finish();
		const receipt = async () => (await paidActivity('client-a', [activityId])).agentWork[1];
		await vi.waitFor(async () =>
			expect(await receipt()).toMatchObject({
				outcome: 'stopped',
				itemOutcomes: [
					{ itemId: 'hat', outcome: 'stopped' },
					{ itemId: 'cape', outcome: 'saved' }
				]
			})
		);
		hat.provenance[0].jobId = 'scope-job';
		expect(await receipt()).toMatchObject({
			outcome: 'saved',
			itemOutcomes: [
				{ itemId: 'hat', outcome: 'saved' },
				{ itemId: 'cape', outcome: 'saved' }
			]
		});
	});

	test('a decided item fix keeps its outcome, even when a keep saved only the views that passed', async () => {
		await approve();
		const { data } = await paidTools.pose_equipment(
			await quoted('pose_equipment', { itemId: 'hat', moveId: 'walk' }),
			signal(),
			'client-a'
		);
		const { activityId } = data as { activityId: string };
		const receipt = async () => (await paidActivity('client-a', [activityId])).agentWork[1];
		// No saved provenance for the priced facing: without the decision it would never read as saved.
		await vi.waitFor(async () => expect(await receipt()).toMatchObject({ outcome: 'stopped' }));
		await recordFixDecision(activityId, 'saved');
		expect(await receipt()).toMatchObject({ outcome: 'saved' });
		expect(await receipt()).toMatchObject({ outcome: 'saved' });
	});

	test('stopped equipment review reports saved coverage and retained POST attribution without changing work', async () => {
		await approve();
		let finish!: () => void;
		fixture.start.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
		const { data } = await paidTools.pose_equipment(
			await quoted('pose_equipment', { itemId: 'hat', moveId: 'walk' }),
			signal(),
			'client-a'
		);
		const { activityId } = data as { activityId: string };
		const args = { characterId: 'rig-fixture', activityId };
		const review = (extra = {}, owner = 'client-a') =>
			paidTools.review_stopped_move({ ...args, ...extra }, signal(), owner);
		await expect(review()).rejects.toMatchObject({ code: 'not_ready' });
		finish();
		await vi.waitFor(async () =>
			expect((await paidActivity('client-a', [activityId])).agentWork).toContainEqual(
				expect.objectContaining({ activityId, outcome: 'stopped' })
			)
		);
		const storedReceipts = structuredClone(fixture.records.get('studio-paid-receipts'));
		const savedProject = {
			manifest: {
				rig: {
					baseItem: 'body',
					directions: [{ id: 'south' }, { id: 'east' }],
					animations: [{ id: 'walk', cells: 3 }]
				},
				items: [
					{
						id: 'hat',
						coverage: ['walk/south/0', 'walk/south/1'],
						layers: [{ cells: { walk: { south: [null, null, null] } } }],
						qa: { cells: { 'walk/south/0': { provenance: 0 }, 'walk/south/1': { provenance: 1 } } },
						provenance: [
							{
								requestHash: 'sha256:fixture-hash',
								jobId: 'scope-job',
								produced: ['walk/south/0', 'walk/south/1']
							},
							{
								requestHash: 'sha256:fixture-hash',
								jobId: 'other-job',
								produced: ['walk/south/1']
							},
							{
								requestHash: 'sha256:fixture-hash',
								jobId: 'replaced-job',
								produced: ['walk/south/0'],
								replaced: true
							}
						]
					}
				]
			}
		};
		fixture.records.set('rig-fixture', savedProject);
		const worked = {
			activityScope: activityId,
			requestHash: 'fixture-hash',
			method: 'POST',
			state: 'done',
			jobs: [{ id: 'scope-job' }],
			gens: 1.25
		} as JobRec;
		const other = {
			...worked,
			activityScope: 'paid:other',
			jobs: [{ id: 'other-job' }],
			gens: 4
		} as JobRec;
		const replaced = { ...worked, jobs: [{ id: 'replaced-job' }], gens: 0.5 } as JobRec;
		const unattributed = { ...worked, jobs: [{ id: 'unattributed-job' }], gens: 0.25 } as JobRec;
		const get = { ...worked, method: 'GET', gens: 4 } as JobRec;
		savedProject.manifest.items.push({
			...savedProject.manifest.items[0],
			id: 'other-item',
			provenance: [{ requestHash: 'sha256:fixture-hash', jobId: 'unattributed-job', produced: [] }]
		});
		const lost = { activityScope: activityId, method: 'POST', state: 'lost', gens: 0 } as JobRec;
		fixture.beforeUpdate = vi.fn();
		fixture.jobs = [worked, other, { ...lost, state: 'queued' }];
		await expect(review()).rejects.toMatchObject({ code: 'busy' });
		fixture.jobs = [worked, replaced, unattributed, get, other, lost];
		await expect(review({}, 'client-b')).rejects.toMatchObject({ code: 'not_found' });
		await expect(
			paidTools.resolve_stopped_move(
				{ ...args, action: 'keep', reviewId: 'a'.repeat(64) },
				signal(),
				'client-a'
			)
		).rejects.toMatchObject({ code: 'not_found' });
		await expect(review({ direction: 'east' })).rejects.toMatchObject({ code: 'not_found' });
		await expect(review({ direction: 'south', frameOffset: 0 })).rejects.toMatchObject({
			code: 'invalid'
		});
		fixture.read.mockClear();
		const { data: result, images } = await review({ direction: 'south' });
		expect(fixture.read.mock.calls).toEqual([
			['projects', 'studio-paid-receipts'],
			['projects', 'rig-fixture']
		]);
		expect(images).toBeUndefined();
		expect(result).toMatchObject({
			activityId,
			itemId: 'hat',
			moveId: 'walk',
			outcome: 'unknown',
			reportedGenerations: 2,
			mayHaveUnknownCharge: true,
			unavailable: null,
			retainedCompletedPosts: {
				total: 3,
				withSavedItemProvenance: 2,
				withoutMatchingSavedItemProvenance: 1,
				note: expect.stringContaining('original cached results may disappear after dismissal')
			},
			savedCoverage: [
				{
					direction: 'south',
					coverage: {
						frameCount: 3,
						complete: false,
						verifiedFrames: 1,
						unverifiedSavedFrames: 1,
						missingFrames: 1
					}
				}
			]
		});
		fixture.jobs = [other, lost];
		await expect(review()).resolves.toMatchObject({
			data: {
				retainedCompletedPosts: {
					total: 0,
					withSavedItemProvenance: 0,
					withoutMatchingSavedItemProvenance: 0
				},
				savedCoverage: [
					{ direction: 'south', coverage: { verifiedFrames: 0, unverifiedSavedFrames: 2 } }
				]
			}
		});
		const [hat] = savedProject.manifest.items;
		hat.coverage.push('walk/south/2');
		hat.layers[0].cells.walk.south.pop();
		await expect(review()).resolves.toMatchObject({
			data: {
				savedCoverage: [{ direction: 'south', coverage: { complete: false, missingFrames: 1 } }]
			}
		});
		fixture.records.delete('rig-fixture');
		await expect(review()).resolves.toMatchObject({
			data: {
				unavailable: 'The saved character is unavailable.',
				savedCoverage: [{ direction: 'south', coverage: null }]
			}
		});
		expect(fixture.records.get('studio-paid-receipts')).toEqual(storedReceipts);
		expect(fixture.beforeUpdate).not.toHaveBeenCalled();
		expect(fixture.start).toHaveBeenCalledTimes(1);
		expect(fixture.cancelScope).not.toHaveBeenCalled();
		expect(fixture.cancelQueuedScope).not.toHaveBeenCalled();
	});

	test('stopped equipment review reports each posed item, and one item by itemId', async () => {
		await approve();
		let finish!: () => void;
		fixture.start.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
		const { data } = await paidTools.pose_equipment(
			await quoted('pose_equipment', { itemIds: ['hat', 'cape'], moveId: 'walk' }),
			signal(),
			'client-a'
		);
		const { activityId } = data as { activityId: string };
		const args = { characterId: 'rig-fixture', activityId };
		finish();
		await vi.waitFor(async () =>
			expect((await paidActivity('client-a', [activityId])).agentWork).toContainEqual(
				expect.objectContaining({ activityId, outcome: 'stopped' })
			)
		);
		fixture.records.set('rig-fixture', {
			manifest: {
				rig: {
					baseItem: 'body',
					directions: [{ id: 'south' }],
					animations: [{ id: 'walk', cells: 2 }]
				},
				items: [
					{
						id: 'hat',
						coverage: ['walk/south/0', 'walk/south/1'],
						layers: [{ cells: { walk: { south: [null, null] } } }],
						qa: { cells: { 'walk/south/0': { provenance: 0 } } },
						provenance: [
							{ requestHash: 'sha256:fixture-hash', jobId: 'scope-job', produced: ['walk/south/0'] }
						]
					},
					{ id: 'cape', coverage: [], layers: [{ cells: {} }], provenance: [] }
				]
			}
		});
		fixture.jobs = [
			{
				activityScope: activityId,
				requestHash: 'fixture-hash',
				method: 'POST',
				state: 'done',
				jobs: [{ id: 'scope-job' }],
				gens: 1
			} as JobRec
		];
		const review = (extra = {}) =>
			paidTools.review_stopped_move({ ...args, ...extra }, signal(), 'client-a');
		const { data: all } = await review();
		expect(all).toMatchObject({
			moveId: 'walk',
			retainedCompletedPosts: 1,
			items: [
				{
					itemId: 'hat',
					complete: true,
					verifiedFrames: 1,
					unverifiedSavedFrames: 1,
					missingFrames: 0,
					postsWithSavedItemProvenance: 1
				},
				{ itemId: 'cape', complete: false, verifiedFrames: 0, missingFrames: 2 }
			]
		});
		expect(all).not.toHaveProperty('savedCoverage');
		const { data: cape } = await review({ itemId: 'cape' });
		expect(cape).toMatchObject({
			itemId: 'cape',
			retainedCompletedPosts: { total: 1, withSavedItemProvenance: 0 },
			savedCoverage: [{ direction: 'south', coverage: { complete: false, missingFrames: 2 } }]
		});
		await expect(review({ itemId: 'boots' })).rejects.toMatchObject({ code: 'not_found' });
	});

	test('cleanup preserves known usage and an uncertain charge after the jobs are gone', async () => {
		await approve();
		fixture.records.set('rig-fixture', { manifest: { rig: { baseItem: 'body' }, items: [] } });
		const { data } = await start('client-a');
		const { activityId } = data as { activityId: string };
		const receipt = async () => (await paidActivity('client-a', [activityId])).agentWork[1];
		await vi.waitFor(async () =>
			expect(await receipt()).toMatchObject({ outcome: 'created', reportedGenerations: 0 })
		);
		const jobs = [
			{ activityScope: activityId, method: 'POST', state: 'done', gens: 1.5 } as JobRec,
			{ activityScope: activityId, method: 'POST', state: 'lost', gens: 0 } as JobRec
		];
		fixture.failedWrite = true;
		await expect(reconcilePaidActivity(activityId, jobs)).rejects.toThrow(/storage unavailable/);
		fixture.failedWrite = false;
		expect(await reconcilePaidActivity(activityId, jobs)).toBe(true);
		expect(await receipt()).toMatchObject({
			outcome: 'created',
			reportedGenerations: 1.5,
			mayHaveUnknownCharge: true
		});
	});

	test.each([
		['missing timestamp', (row: object) => ({ ...row, startedAt: undefined })],
		['missing price', (row: object) => ({ ...row, price: undefined })],
		['unserializable price', (row: object) => ({ ...row, price: { generations: 1n } })],
		['undefined receipt', () => undefined]
	])('isolates a paid receipt with %s and preserves its claim and jobs', async (_name, damage) => {
		await approve();
		const { data: damaged } = await start('client-a', fixtureId(23));
		const { data: valid } = await start('client-a', fixtureId(24), { details: 'A blue knight' });
		const { activityId: damagedId } = damaged as { activityId: string };
		const { activityId: validId } = valid as { activityId: string };
		await vi.waitFor(async () =>
			expect((await paidActivity('client-a')).agentWork).toEqual(
				expect.arrayContaining([
					expect.objectContaining({ activityId: damagedId, outcome: 'stopped' }),
					expect.objectContaining({ activityId: validId, outcome: 'stopped' })
				])
			)
		);
		const rows = fixture.records.get('studio-paid-receipts') as Record<string, object>;
		const [damagedKey] = Object.keys(rows);
		const badRow = damage(rows[damagedKey]);
		Object.assign(rows, { [damagedKey]: badRow });

		expect((await paidActivity('client-a')).agentWork).toEqual([
			expect.objectContaining({ kind: 'budget' }),
			expect.objectContaining({ activityId: validId })
		]);
		const jobs = (activityScope: string) =>
			[{ activityScope, method: 'POST', state: 'done', gens: 1.5 }] as JobRec[];
		await expect(reconcilePaidActivity(damagedId, jobs(damagedId))).resolves.toBe(false);
		await expect(reconcilePaidActivity(validId, jobs(validId))).resolves.toBe(true);
		expect((await paidActivity('client-a')).agentWork[1]).toMatchObject({
			activityId: validId,
			reportedGenerations: 1.5
		});
		const stored = fixture.records.get('studio-paid-receipts');
		expect(Object.hasOwn(stored as object, damagedKey)).toBe(true);
		expect(stored).toEqual(expect.objectContaining({ [damagedKey]: badRow }));

		await approve();
		const { remaining } = await paidBudget('client-a');
		await expect(start('client-a', fixtureId(23))).rejects.toThrow(/damaged receipt/i);
		expect((await paidActivity('client-a')).budget).toMatchObject({ remaining });
		expect(fixture.start).toHaveBeenCalledTimes(2);
	});

	test('an unreadable receipt claimed after preflight blocks dispatch and refunds the reservation', async () => {
		await approve();
		await start('client-a');
		await vi.waitFor(async () =>
			expect((await paidActivity('client-a')).agentWork[1]).toMatchObject({ outcome: 'stopped' })
		);
		const storeKey = 'studio-paid-receipts';
		const [requestKey] = Object.keys(fixture.records.get(storeKey) as object);
		fixture.records.delete(storeKey);
		fixture.beforeUpdate = () => {
			fixture.beforeUpdate = undefined;
			fixture.records.set(storeKey, { [requestKey]: undefined });
		};

		await expect(start('client-a')).rejects.toThrow(/damaged receipt/i);
		expect(fixture.records.get(storeKey)).toStrictEqual({ [requestKey]: undefined });
		expect((await paidActivity('client-a')).budget).toMatchObject({ remaining: 3 });
		expect(fixture.start).toHaveBeenCalledTimes(1);
	});

	test('failing to store a receipt and replacing the credential during commit both block dispatch', async () => {
		await approve();
		fixture.failedWrite = true;
		await expect(start('client-a')).rejects.toThrow(/storage unavailable/);
		expect((await paidActivity('client-a')).budget).toMatchObject({ remaining: 5 });
		fixture.failedWrite = false;
		fixture.onCommit = () => {
			fixture.revision++;
		};
		expect(await start('client-a')).toMatchObject({
			data: { started: false, outcome: 'canceled' }
		});
		expect(await start('client-a')).toMatchObject({
			data: { repeated: true, started: false, outcome: 'canceled' }
		});
		expect(fixture.start).not.toHaveBeenCalled();
		expect((await paidActivity('client-a')).budget).toMatchObject({ active: false });
	});

	test('an approved grant expires even while the connection remains open', async () => {
		const clock = vi.spyOn(Date, 'now');
		const approvedAt = Date.now();
		clock.mockReturnValue(approvedAt);
		await approve();
		clock.mockReturnValue(approvedAt + GRANT_DURATION_MS);
		expect((await paidActivity('client-a')).budget).toMatchObject({ active: false, remaining: 0 });
		// The expired budget cannot pay. The start asks only for its own replacement spending.
		await expect(start('client-a')).resolves.toMatchObject({
			data: { outcome: 'waiting_approval', started: false }
		});
		expect(visible?.generations).toBe(2);
		expect(answerApproval(visible!.id, false)).toBe(true);
		expect(fixture.start).not.toHaveBeenCalled();
	});

	test('settlement refunds the maximum only when the scope closed without a POST', async () => {
		await approve();
		fixture.postInvoked = false;
		await start('client-a');
		await vi.waitFor(async () => {
			expect((await paidActivity('client-a')).budget).toMatchObject({ remaining: 5 });
		});
		fixture.postInvoked = true;
		await start('client-a', fixtureId(2), { details: 'A blue knight' });
		await vi.waitFor(async () => {
			const { agentWork, budget } = await paidActivity('client-a');
			expect(agentWork).toContainEqual(
				expect.objectContaining({ requestId: fixtureId(2), outcome: 'stopped' })
			);
			expect(budget).toMatchObject({ remaining: 3 });
		});
	});

	test('a settled operation returns the part of its reservation it was not charged', async () => {
		await approve('client-a', 5);
		const failedPost = (activityScope: string, gens: number): JobRec => ({
			id: `post-${activityScope}`,
			label: 'Mock generation',
			method: 'POST',
			endpoint: '/create-character-v3',
			params: {},
			inputs: [],
			requestHash: 'fixture',
			state: 'failed',
			attempts: 1,
			nextAt: 0,
			createdAt: 0,
			submittedAt: 1,
			jobs: [],
			gens,
			usd: 0,
			activityScope
		});
		// A failed run whose one POST reported 0.5 generations keeps 0.5 of its 2 reserved.
		fixture.start.mockImplementationOnce(async (options) => {
			fixture.jobs = [failedPost(options!.receipt!.activityId, 0.5)];
			throw new Error('Mock generation failed');
		});
		await start('client-a', fixtureId(3));
		await vi.waitFor(async () =>
			expect((await paidActivity('client-a')).budget).toMatchObject({ remaining: 4.5 })
		);
		// A failed POST that reported no usage may still have been charged: the whole reservation stays spent.
		fixture.start.mockImplementationOnce(async (options) => {
			fixture.jobs = [failedPost(options!.receipt!.activityId, 0)];
			throw new Error('Mock generation failed');
		});
		await start('client-a', fixtureId(4), { details: 'A blue knight' });
		await vi.waitFor(async () =>
			expect((await paidActivity('client-a')).agentWork).toContainEqual(
				expect.objectContaining({ requestId: fixtureId(4), outcome: 'stopped' })
			)
		);
		expect((await paidActivity('client-a')).budget).toMatchObject({ remaining: 2.5 });
	});

	test('a settled operation with requests still running at PixelLab says its charge is not final', async () => {
		await approve('client-a', 5);
		let activityId = '';
		fixture.start.mockImplementationOnce(async (options) => {
			activityId = options!.receipt!.activityId;
			// A failed Move (here a frame overflow) leaves its late job running at PixelLab.
			fixture.moving.spec = { id: 'attack', activityScope: activityId };
			Object.assign(fixture.moving, { error: 'frame' });
			fixture.jobs = [
				{
					id: 'late-motion',
					method: 'POST',
					state: 'running',
					submittedAt: 1,
					gens: 0,
					usd: 0,
					activityScope: activityId
				} as JobRec
			];
			throw new Error('Mock generation failed');
		});
		await start('client-a', fixtureId(5));
		const receipt = async () =>
			(await paidActivity('client-a')).agentWork.find(
				(row) => (row as { requestId?: string }).requestId === fixtureId(5)
			);
		await vi.waitFor(async () =>
			expect(await receipt()).toMatchObject({ outcome: 'failed', chargePending: true })
		);
		fixture.jobs = [{ ...fixture.jobs[0], state: 'done', usd: 0.03 }];
		expect(await receipt()).not.toHaveProperty('chargePending');
		Object.assign(fixture.moving, { error: undefined });
	});

	test('a partial refund keeps the charge rounded up to hundredths', () => {
		const grant = new Grant(4, 3);
		grant.activate();
		grant.reserve(2)!(0.501);
		// The kept charge rounds up to the next hundredth, as debits do.
		expect(grant.view().remaining).toBe(2.49);
	});

	test('uses hundredths for fractional debits without over-allocation', () => {
		const grant = new Grant(4, 0.3);
		grant.activate();
		expect(grant.reserve(0.1)).toBeTypeOf('function');
		expect(grant.reserve(0.1 + 0.1)).toBeTypeOf('function');
		expect(grant.reserve(0.01)).toBeUndefined();
	});
});

describe('paid moves queued behind running move work', () => {
	const busy = () => {
		throw new MoveAdmissionError('busy', 'paid:ahead');
	};
	/** A paid add_move started while another move runs, under a budget of 4. */
	async function queuedMove(session = 'client-a', requestId = fixtureId(60)) {
		fixture.admit.mockImplementation(busy);
		expect(answerApproval(await request(session, 4), true)).toBe(true);
		const input = await quoted('add_move', {
			requestId,
			characterId: 'rig-fixture',
			action: 'walk'
		});
		const { data } = await paidTools.add_move(input, signal(), session);
		// The work ahead settles: the queued start is admitted at its turn.
		fixture.admit.mockReset();
		return { input, data: data as { activityId: string } & Record<string, unknown> };
	}
	const receipt = async (activityId: string, session = 'client-a') =>
		(await paidActivity(session, [activityId])).agentWork.find(
			(row) => (row as { activityId?: string }).activityId === activityId
		);

	test('a Move approved inline can queue behind the active Move', async () => {
		fixture.admit.mockImplementation(busy);
		const args = { action: 'walk', requestId: fixtureId(427), maxGenerations: 2 };
		const { data } = await paidTools.add_move(args, signal(), 'client-a');
		const { activityId } = data as { activityId: string };
		expect(answerApproval(visible!.id, true)).toBe(true);
		await vi.waitFor(async () =>
			expect(await receipt(activityId)).toMatchObject({
				outcome: 'queued',
				started: false,
				queuePosition: 1
			})
		);
		expect(await carriedFrom('client-a')).toBe(0);
		fixture.admit.mockReset();
		await expect(fixture.queued!.turn()).resolves.toBe(true);
		expect(await receipt(activityId)).toMatchObject({ outcome: 'running', started: true });
		fixture.queued!.settled();
	});

	test('a freshly approved lost Move repeat keeps its quote at the front of the queue', async () => {
		await approve('client-a', 8);
		fixture.start.mockImplementationOnce(async (options) => {
			fixture.jobs = [
				{
					activityScope: options!.receipt!.activityId,
					method: 'POST',
					state: 'lost',
					gens: 0,
					jobs: []
				}
			] as unknown as JobRec[];
		});
		const args = { characterId: 'rig-fixture', action: 'walk' };
		const first = await paidTools.add_move(args, signal(), 'client-a');
		const { activityId } = first.data as { activityId: string };
		await vi.waitFor(async () =>
			expect(await receipt(activityId)).toMatchObject({ outcome: 'unknown' })
		);
		const repeat = await quoted('add_move', args);
		fixture.admit.mockImplementation(busy);
		const started = paidTools.add_move(repeat, signal(), 'client-a');
		await vi.waitFor(() => expect(visible).toMatchObject({ generations: 2 }));
		answerApproval(visible!.id, true);
		const result = await started;
		expect(result.data).toMatchObject({ outcome: 'queued', queuePosition: 1 });
		fixture.admit.mockReset();
		await expect(fixture.queued!.turn()).resolves.toBe(true);
		fixture.queued!.settled();
	});

	test('a start while another move runs is queued with its budget held, and its requestId replays the queued receipt', async () => {
		const { input, data } = await queuedMove();
		const { activityId } = data;
		expect(data).toMatchObject({
			outcome: 'queued',
			started: false,
			queuePosition: 1,
			budget: { remaining: 2 },
			nextAction: expect.stringContaining('Queued behind')
		});
		expect(fixture.queueMoves).toHaveBeenCalledWith(
			'rig-fixture',
			[{ id: 'walk', activityScope: activityId }],
			expect.objectContaining({ turn: expect.any(Function) })
		);
		expect(fixture.start).not.toHaveBeenCalled();
		expect(authorizePaidScope).not.toHaveBeenCalledWith(activityId, expect.anything(), undefined);
		await expect(paidTools.add_move(input, signal(), 'client-a')).resolves.toMatchObject({
			data: { activityId, outcome: 'queued', queuePosition: 1, repeated: true }
		});
		expect(fixture.queueMoves).toHaveBeenCalledOnce();
		expect(await receipt(activityId)).toMatchObject({ outcome: 'queued', queuePosition: 1 });
	});

	test('at its turn it starts under its own approval and is charged only for what it sent', async () => {
		vi.mocked(authorizePaidScope).mockClear();
		const { data } = await queuedMove();
		const { activityId } = data;
		await expect(fixture.queued!.turn()).resolves.toBe(true);
		expect(authorizePaidScope).toHaveBeenCalledWith(
			activityId,
			expect.any(Function),
			undefined,
			expect.objectContaining({ maximum: 2 })
		);
		expect(await receipt(activityId)).toMatchObject({ started: true, outcome: 'running' });
		// Studio runs its Moves; plan.start is the direct path and is not used.
		expect(fixture.start).not.toHaveBeenCalled();
		fixture.postInvoked = false;
		fixture.queued!.settled();
		await vi.waitFor(async () =>
			expect(await paidBudget('client-a')).toMatchObject({ remaining: 4 })
		);
	});

	test('a new budget carries a queued start’s reservation, and the start runs under it at its turn', async () => {
		const { data } = await queuedMove();
		await paidTools.request_budget(
			{ generations: 3, purpose: 'Draw a knight' },
			signal(),
			'client-a'
		);
		// What is left (2) and the queued start's reservation (2) both carry into the new budget.
		expect(visible).toMatchObject({ generations: 7, carried: 4 });
		expect(answerApproval(visible!.id, true)).toBe(true);
		await vi.waitFor(async () =>
			expect(await paidBudget('client-a')).toMatchObject({ approved: 7, remaining: 5 })
		);
		await expect(fixture.queued!.turn()).resolves.toBe(true);
		expect(await receipt(data.activityId)).toMatchObject({ started: true, outcome: 'running' });
		fixture.postInvoked = false;
		fixture.queued!.settled();
		await vi.waitFor(async () =>
			expect(await paidBudget('client-a')).toMatchObject({ remaining: 7 })
		);
	});

	test('a replacement budget waits for a Move reservation to enter the queue', async () => {
		await approve('client-a', 4);
		fixture.admit.mockImplementation(busy);
		const input = await quoted('add_move', { action: 'walk', characterId: 'rig-fixture' });
		let replacement: Promise<unknown> | undefined;
		fixture.beforeUpdate = () => {
			fixture.beforeUpdate = undefined;
			replacement = paidTools
				.request_budget({ generations: 3, purpose: 'Next Move' }, signal(), 'client-a')
				.catch((error: unknown) => error);
		};
		await expect(paidTools.add_move(input, signal(), 'client-a')).resolves.toMatchObject({
			data: { outcome: 'queued' }
		});
		expect(await replacement).toMatchObject({ code: 'busy' });
	});

	test('a queued start whose budget expired before its turn ends unsent and says to request one', async () => {
		const clock = vi.spyOn(Date, 'now');
		const queuedAt = Date.now();
		clock.mockReturnValue(queuedAt);
		const { data } = await queuedMove();
		expect(data.nextAction).toContain('expires before its turn');
		clock.mockReturnValue(queuedAt + GRANT_DURATION_MS);
		await expect(fixture.queued!.turn()).resolves.toBe(false);
		expect(await receipt(data.activityId)).toMatchObject({
			outcome: 'canceled',
			started: false,
			stopReason: 'budget_expired',
			stopAction: expect.stringContaining('Start it again')
		});
	});

	test('canceling a queued start takes it out of the queue, charges nothing and releases its budget', async () => {
		const { data } = await queuedMove();
		const { activityId } = data;
		await expect(paidTools.cancel_operation({ activityId }, signal(), 'client-a')).resolves.toEqual(
			{ data: { activityId, canceled: true, providerRequestSent: false } }
		);
		expect(fixture.cancelQueuedPaidMoves).toHaveBeenCalledWith(activityId);
		expect(fixture.cancelScope).not.toHaveBeenCalled();
		expect(await paidBudget('client-a')).toMatchObject({ remaining: 4 });
		expect(await receipt(activityId)).toMatchObject({
			outcome: 'canceled',
			canceledBeforeSubmit: true,
			started: false
		});
	});

	test('canceling an admitted start whose Moves have not run takes them out of the queue', async () => {
		const { data } = await queuedMove();
		await expect(fixture.queued!.turn()).resolves.toBe(true);
		fixture.cancelScope.mockReturnValue('canceled');
		fixture.cancelQueuedPaidMoves.mockClear();
		await expect(
			paidTools.cancel_operation({ activityId: data.activityId }, signal(), 'client-a')
		).resolves.toMatchObject({ data: { activityId: data.activityId, canceled: true } });
		expect(fixture.cancelQueuedPaidMoves).toHaveBeenCalledWith(data.activityId);
		expect(fixture.moving.queued).toEqual([]);
	});

	test('a queued start whose quote no longer holds at its turn ends quote_changed and sends nothing', async () => {
		vi.mocked(authorizePaidScope).mockClear();
		const { data } = await queuedMove();
		const { activityId } = data;
		// The work ahead changed what this Move resolves to.
		fixture.model = 'pixminimax';
		await expect(fixture.queued!.turn()).resolves.toBe(false);
		expect(authorizePaidScope).not.toHaveBeenCalled();
		expect(await paidBudget('client-a')).toMatchObject({ remaining: 4 });
		expect(await receipt(activityId)).toMatchObject({
			outcome: 'quote_changed',
			started: false,
			nextAction: expect.stringContaining('Review the updated estimate with dryRun')
		});
	});

	test('after a reconnect it waits like running work and ends unsent at its turn', async () => {
		const { data } = await queuedMove();
		const { activityId } = data;
		revokePaidSession('client-a');
		// The new connection sees the earlier queued start and waits for it.
		expect(await receipt(activityId, 'client-b')).toMatchObject({
			outcome: 'queued',
			ownedByThisConnection: false
		});
		await expect(fixture.queued!.turn()).resolves.toBe(false);
		expect(await receipt(activityId, 'client-b')).toBeUndefined();
		const [, row] = Object.entries(
			fixture.records.get('studio-paid-receipts') as Record<string, StoredReceipt>
		).find(([, row]) => row.activityId === activityId)!;
		expect(row).toMatchObject({ outcome: 'canceled', canceledBeforeSubmit: true, started: false });
	});

	test('dismissing the stopped Move ahead cancels the starts this connection queued behind it, as Studio drops them', async () => {
		const { data } = await queuedMove();
		const stopped = {
			characterId: 'rig-fixture',
			activityId: 'paid:stopped-move',
			owner: await sha256('client-a'),
			fingerprint: 'exact-start',
			kind: 'move',
			name: 'Walk',
			startedAt: '2026-12-05T05:00:00Z',
			started: true,
			outcome: 'failed',
			price: {}
		};
		fixture.records.set('studio-paid-receipts', {
			...(fixture.records.get('studio-paid-receipts') as object),
			stopped
		});
		fixture.moving.projectId = stopped.characterId;
		fixture.moving.spec = { id: 'run', activityScope: stopped.activityId };
		expect(await receipt(data.activityId)).toMatchObject({
			outcome: 'queued',
			heldBy: stopped.activityId,
			nextAction: expect.stringContaining('holds the queue')
		});
		fixture.dismissStoppedMove.mockImplementation(async () => !fixture.moving.queued.length);
		await expect(
			paidTools.resolve_stopped_move(
				{ characterId: stopped.characterId, activityId: stopped.activityId, action: 'dismiss' },
				signal(),
				'client-a'
			)
		).resolves.toMatchObject({ data: { dismissed: true, canceledQueued: [data.activityId] } });
		expect(await receipt(data.activityId)).toMatchObject({ outcome: 'canceled' });
		expect(await paidBudget('client-a')).toMatchObject({ remaining: 4 });
	});
});

test('review_paid_attempt reads priced item and Move pairs after another Move becomes current', async () => {
	const activityId = 'paid:earlier-fit';
	const characterId = 'rig-fixture';
	const items = [
		{ itemId: 'hat', moveId: 'walk', directions: ['south'] },
		{ itemId: 'hat', moveId: 'run', directions: ['north'] }
	];
	fixture.moving.spec = { activityScope: 'paid:later-fit', id: 'slash' };
	fixture.records.set('studio-paid-receipts', {
		fit: {
			activityId,
			characterId,
			owner: await sha256('client-a'),
			fingerprint: 'fit',
			kind: 'equipment',
			name: 'walk, run',
			startedAt: '2026-12-05T05:00:00Z',
			started: true,
			outcome: 'stopped',
			price: { items, skipped: [], directions: ['south', 'north'] }
		}
	});
	fixture.review.reviewPaidAttempt.mockResolvedValue({ data: { options: [] } });
	await expect(
		paidTools.review_paid_attempt({ activityId }, signal(), 'client-a')
	).resolves.toMatchObject({
		data: { moveId: null, items }
	});
	await expect(
		paidTools.review_paid_attempt(
			{
				activityId,
				itemId: 'hat',
				moveId: 'run',
				direction: 'north'
			},
			signal(),
			'client-a'
		)
	).resolves.toMatchObject({
		data: { moveId: 'run', itemId: 'hat', savedCoverage: [{ direction: 'north' }] }
	});
});

test('review_paid_attempt on a failed Move behind another one gives its options without a review it cannot read', async () => {
	const activityId = 'paid:failed-move';
	fixture.moving.spec = { activityScope: 'paid:later-move', id: 'slash' };
	fixture.records.set('studio-paid-receipts', {
		move: {
			activityId,
			characterId: 'rig-fixture',
			owner: await sha256('client-a'),
			fingerprint: 'move',
			kind: 'move',
			name: 'walk',
			startedAt: '2026-12-05T05:00:00Z',
			started: true,
			outcome: 'failed',
			moveId: 'walk',
			price: { directions: ['south'] }
		}
	});
	fixture.review.reviewPaidAttempt.mockResolvedValue({
		data: { options: [{ id: 'retry', paid: true, generations: 4 }] }
	});
	const { data } = await paidTools.review_paid_attempt({ activityId }, signal(), 'client-a');
	expect(data).toMatchObject({ options: [{ id: 'retry' }] });
	expect(data).not.toHaveProperty('reviewUnavailable');
});

test('reuse_saved_equipment resumes a stopped fit using its saved frames', async () => {
	const activityId = 'paid:stopped-fit';
	const characterId = 'rig-fixture';
	const spec = { id: 'walk', activityScope: activityId };
	fixture.records.set('studio-paid-receipts', {
		fit: {
			activityId,
			characterId,
			owner: await sha256('client-a'),
			fingerprint: 'fit',
			kind: 'equipment',
			name: 'walk',
			startedAt: '2026-12-05T05:00:00Z',
			started: true,
			outcome: 'stopped',
			moveId: 'walk',
			targetId: 'hat',
			price: { directions: ['south'] }
		}
	});
	fixture.moving.projectId = characterId;
	fixture.moving.spec = spec;
	fixture.savedItemFramesUsable.mockReturnValue(true);
	fixture.reuseEquipment.mockResolvedValue(undefined);
	fixture.review.reviewPaidAttempt.mockResolvedValue({ data: { options: [] } });
	await expect(
		paidTools.review_paid_attempt({ activityId }, signal(), 'client-a')
	).resolves.toMatchObject({
		data: {
			options: expect.arrayContaining([
				{
					id: 'reuse_saved_equipment',
					label: 'Use saved equipment frames',
					paid: false,
					generations: 0
				}
			])
		}
	});
	await expect(
		paidTools.choose_paid_option(
			{ activityId, optionId: 'reuse_saved_equipment' },
			signal(),
			'client-a'
		)
	).resolves.toMatchObject({
		data: { activityId, started: true }
	});
	expect(fixture.reuseEquipment).toHaveBeenCalledWith(characterId, {
		...spec,
		reuseItemFrames: true
	});
	expect(fixture.start).not.toHaveBeenCalled();
});

test.each([false, true])(
	'a kept item retains its approved fit on warnings (budget replaced: %s)',
	async (replaceBudget) => {
		await approve();
		const characterId = 'rig-fixture';
		const itemId = 'hood';
		fixture.start.mockImplementationOnce(async (start) => {
			await start!.setTarget(itemId);
			fixture.jobs.push({
				id: 'standing',
				activityScope: start!.receipt!.activityId,
				label: 'Standing design',
				method: 'POST',
				endpoint: '/edit-animation-v2',
				params: {},
				inputs: [],
				requestHash: 'design',
				attempts: 1,
				nextAt: 0,
				createdAt: 1,
				state: 'done',
				submittedAt: 1,
				gens: 2,
				usd: 0,
				jobs: []
			});
		});
		const { data } = await paidTools.create_item(
			{ fitAllowance: 3, requestId: crypto.randomUUID() },
			signal(),
			'client-a'
		);
		const { activityId } = data as { activityId: string };
		expect(fixture.start).toHaveBeenCalledOnce();
		fixture.warnings = true;
		const kept = await startReviewedFit(
			activityId,
			'equipment',
			{ characterId, itemId },
			signal(),
			'client-a'
		);
		expect(kept).toMatchObject({
			started: false,
			warnings: ['Fit warning'],
			status: 'warnings_required',
			retry: {
				characterId,
				afterReview: activityId,
				requestId: expect.any(String),
				expectedQuote: expect.any(String)
			}
		});
		const retry = (kept as { retry: Record<string, unknown> }).retry;
		expect(retry).not.toHaveProperty('acceptWarnings');
		expect(fixture.start).toHaveBeenCalledOnce();
		if (replaceBudget) {
			await approve();
			await expect(
				paidTools.pose_equipment({ ...retry, acceptWarnings: true }, signal(), 'client-a')
			).rejects.toMatchObject({
				code: 'not_ready'
			});
			expect(fixture.start).toHaveBeenCalledOnce();
		} else {
			await expect(
				paidTools.pose_equipment(
					{ ...retry, itemId: 'other', acceptWarnings: true },
					signal(),
					'client-a'
				)
			).resolves.toMatchObject({
				data: {
					started: true,
					maxGenerations: 2,
					priced: [
						{ moveId: 'walk', itemId },
						{ moveId: 'run', itemId }
					]
				}
			});
			await expect(
				paidTools.pose_equipment({ ...retry, acceptWarnings: true }, signal(), 'client-a')
			).resolves.toMatchObject({
				data: { activityId: expect.any(String) }
			});
			expect(fixture.start).toHaveBeenCalledTimes(2);
		}
	}
);
