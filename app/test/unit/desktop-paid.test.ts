import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
	answerApproval,
	subscribeApproval,
	type Approval
} from '../../src/studio/automation/paid/approval.ts';
import { GRANT_DURATION_MS, Grant } from '../../src/studio/automation/paid/ledger.ts';
import {
	paidActivity,
	paidTools,
	revokePaidSession
} from '../../src/studio/automation/paid/index.ts';

const fixture = vi.hoisted(() => ({
	revision: 0,
	records: new Map<string, unknown>(),
	onCommit: undefined as (() => void) | undefined,
	failedWrite: false,
	postInvoked: true,
	start: vi.fn(async () => {}),
	state: { key: 'fake-credential', keyRejected: false, balance: null },
	listeners: new Set<(snapshot: { role: string }) => void>()
}));
vi.mock('../../src/lib/app.svelte.ts', () => ({
	app: fixture.state,
	getKeyRevision: () => fixture.revision
}));
vi.mock('../../src/lib/pixellab/queue.ts', () => ({
	authorizePaidScope: vi.fn(() => () => ({ postInvoked: fixture.postInvoked })),
	live: () => false,
	queue: {
		key: fixture.state.key,
		role: 'leader',
		snapshot: () => ({ jobs: [] }),
		subscribe: (listener: (snapshot: { role: string }) => void) => {
			fixture.listeners.add(listener);
			return () => fixture.listeners.delete(listener);
		}
	}
}));
vi.mock('../../src/lib/store/db.ts', () => ({
	get: async (_store: string, key: string) => structuredClone(fixture.records.get(key)),
	update: async (_store: string, key: string, update: (value: unknown) => unknown) => {
		if (fixture.failedWrite) throw new Error('Mock storage unavailable');
		const result = update(structuredClone(fixture.records.get(key)));
		fixture.records.set(key, structuredClone(result));
		fixture.onCommit?.();
		return structuredClone(result);
	}
}));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	paidStudioReady: () => true,
	creates: [],
	gens: [],
	moving: {}
}));
vi.mock('../../src/studio/automation/paid/plans.ts', () => {
	const plan = (kind: string) => () => ({
		plan: {
			kind,
			characterId: 'rig-fixture',
			name: 'Fixture',
			maximum: 2,
			tier: 0,
			price: { generations: 1 },
			start: fixture.start
		}
	});
	return {
		characterPlan: plan('character'),
		itemPlan: plan('item'),
		movePlan: plan('move'),
		equipmentPlan: plan('equipment')
	};
});

const signal = () => new AbortController().signal;
const start = (session: string, requestId = 'fixture-1', extra = {}) =>
	paidTools.create_character({ requestId, details: 'A green knight', ...extra }, signal(), session);
let visible: Approval | null;
let unsubscribe: () => void;

beforeEach(() => {
	fixture.start.mockClear();
	fixture.records.clear();
	fixture.failedWrite = false;
	fixture.postInvoked = true;
	fixture.onCommit = undefined;
	fixture.revision = 0;
	const top = {};
	Object.assign(top, { top });
	vi.stubGlobal('window', top);
	unsubscribe = subscribeApproval((approval) => (visible = approval));
});
afterEach(() => {
	revokePaidSession('client-a');
	revokePaidSession('client-b');
	unsubscribe();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

async function request(session: string, generations: number) {
	await paidTools.request_budget({ generations, purpose: 'Draw a knight' }, signal(), session);
	expect(visible).toMatchObject({ purpose: 'Draw a knight', generations, clientLabel: 'AI app' });
	return visible!.id;
}

async function approve(session = 'client-a', generations = 5) {
	answerApproval(await request(session, generations), true);
	await vi.waitFor(async () =>
		expect((await paidActivity(session)).budget).toMatchObject({
			active: true,
			remaining: generations
		})
	);
}

describe('desktop paid tools', () => {
	test('dry run, unrelated session and a pending or denied budget cannot dispatch', async () => {
		expect(await start('client-a', 'fixture-1', { dryRun: true })).toMatchObject({
			data: { started: false, maxGenerations: 2 }
		});
		const id = await request('client-a', 5);
		await expect(start('client-a')).rejects.toThrow(/request_budget/);
		await expect(start('client-b')).rejects.toThrow(/request_budget/);
		expect(answerApproval('wrong-id', true)).toBe(false);
		expect(answerApproval(id, false)).toBe(true);
		await vi.waitFor(async () =>
			expect((await paidActivity('client-a')).agentWork[0]).toMatchObject({ answer: 'denied' })
		);
		expect(fixture.start).not.toHaveBeenCalled();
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
		await expect(start('client-a')).rejects.toThrow(/request_budget/);
	});

	test('admission records a durable receipt and debits the maximum before dispatch', async () => {
		await approve();
		fixture.start.mockImplementationOnce(async () => {
			expect(fixture.records.size).toBe(1);
			expect((await paidActivity('client-a')).budget).toMatchObject({ remaining: 3 });
		});
		const result = await start('client-a');
		expect(result.data).toMatchObject({ started: true, maxGenerations: 2 });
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
		await expect(start('client-a', 'fixture-1', { details: 'A blue knight' })).rejects.toThrow(
			/bound to different/
		);
		await approve('client-b');
		await expect(start('client-b')).rejects.toThrow(/already has a receipt/);
		expect((await paidActivity('client-b')).agentWork).toHaveLength(1);
		expect((await paidActivity('client-b', [activityId])).agentWork).toHaveLength(1);
		expect((await paidActivity('client-b', [activityId], ['fixture-1'])).agentWork).toHaveLength(1);
		expect((await paidActivity('client-b', [activityId], [activityId])).agentWork).toContainEqual(
			expect.objectContaining({ activityId, kind: 'character', started: true })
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
		await start('client-a', 'fixture-2');
		await expect(start('client-a', 'fixture-3')).rejects.toThrow(/budget is too small/);
		expect(fixture.start).toHaveBeenCalledTimes(2);
	});

	test('omitting a request ID still deduplicates matching arguments across connections', async () => {
		await approve();
		await start('client-a', 'unused', { requestId: undefined });
		revokePaidSession('client-a');
		await approve('client-b');
		await expect(start('client-b', 'unused', { requestId: undefined })).rejects.toThrow(
			/already has a receipt/
		);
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
		await expect(start('client-a')).rejects.toThrow(/request_budget/);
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
		await start('client-a', 'fixture-2');
		await vi.waitFor(async () => {
			const { agentWork, budget } = await paidActivity('client-a');
			expect(agentWork).toContainEqual(
				expect.objectContaining({ requestId: 'fixture-2', outcome: 'stopped' })
			);
			expect(budget).toMatchObject({ remaining: 3 });
		});
	});

	test('uses hundredths for fractional debits without over-allocation', () => {
		const grant = new Grant(4, 0.3);
		grant.activate();
		expect(grant.reserve(0.1)).toBeTypeOf('function');
		expect(grant.reserve(0.1 + 0.1)).toBeTypeOf('function');
		expect(grant.reserve(0.01)).toBeUndefined();
	});
});
