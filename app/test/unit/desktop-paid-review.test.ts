import { beforeEach, expect, test, vi } from 'vitest';
import { message } from '../../src/lib/message.ts';
import type { StoredReceipt } from '../../src/studio/automation/paid/ledger.ts';

const fixture = vi.hoisted(() => ({
	creates: [] as {
		id: string;
		spec: Record<string, unknown>;
		error?: Error;
		running?: boolean;
	}[],
	review: vi.fn(),
	startCreate: vi.fn(async (_spec: Record<string, unknown>, _present: boolean, _id: string) => {}),
	discardCreate: vi.fn(async (_id: string) => true),
	moving: {} as Record<string, unknown>,
	moveResults: vi.fn(),
	moveRecovery: vi.fn()
}));
vi.mock('../../src/lib/i18n.ts', () => ({
	displayNestedMessage: (value: string | { key: string }) =>
		typeof value === 'string' ? value : value.key
}));
vi.mock('../../src/lib/pixellab/queue.ts', () => ({ queue: { snapshot: () => ({ jobs: [] }) } }));
vi.mock('../../src/lib/store/project.ts', () => ({ loadProject: vi.fn() }));
vi.mock('../../src/studio/create.ts', () => ({
	createMinimumTier: () => 1,
	moveStartChanged: () => false,
	reviewCreateResults: fixture.review,
	reviewMoveRecovery: fixture.moveRecovery,
	reviewMoveResults: fixture.moveResults
}));
vi.mock('../../src/studio/draftPaidReview.ts', () => ({ draftPaidReview: vi.fn() }));
vi.mock('../../src/studio/itemRoute.ts', () => ({ itemRoute: {} }));
vi.mock('../../src/studio/movePricing.ts', () => ({ estimate: () => ({ maxGens: 4 }) }));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	creates: fixture.creates,
	startCreate: fixture.startCreate,
	discardCreate: fixture.discardCreate,
	createRetrySpec: (spec: Record<string, unknown>) => ({ ...spec, seed: 99 }),
	gens: [],
	moving: fixture.moving,
	moveInProgress: () => false,
	continueStoppedMove: vi.fn(),
	store: { results: {} }
}));
vi.mock('../../src/studio/automation/activity.ts', () => ({ ready: async () => {} }));
vi.mock('../../src/studio/automation/evidence.ts', () => ({ planEvidence: () => [] }));
vi.mock('../../src/studio/automation/paid/plans.ts', async () => {
	const { AgentError } = await import('../../src/studio/automation/contract.ts');
	return { changed: () => new AgentError('The character or price changed.', 'busy') };
});

const review = await import('../../src/studio/automation/paid/paidReview.ts');
const signal = () => new AbortController().signal;
const receipt = {
	activityId: 'paid:create',
	kind: 'character',
	characterId: 'rig-knight',
	price: {}
} as unknown as StoredReceipt;
const spec = { name: 'Knight', projectId: 'rig-knight', seed: 1, activityScope: 'paid:create' };

beforeEach(() => {
	fixture.creates.length = 0;
	fixture.creates.push({ id: 'create-1', spec, error: new Error('Stopped') });
	fixture.startCreate.mockClear();
	fixture.discardCreate.mockReset().mockResolvedValue(true);
	fixture.review.mockReset().mockResolvedValue({
		spent: 2,
		views: [{ label: 'South', state: 'ready', frames: [], notes: [] }],
		recordIds: ['record-2', 'record-1'],
		options: [
			{
				id: 'finish',
				label: message('common.save'),
				spec: { ...spec, keep: true },
				gens: 0,
				paid: false,
				primary: true
			}
		]
	});
});

test('a failed creation offers Studio’s ways on, a priced Generate again and its paid results', async () => {
	const { data } = await review.reviewPaidAttempt(receipt, signal());
	expect(data).toMatchObject({
		activityId: 'paid:create',
		spent: 2,
		options: [
			{ id: 'finish', generations: 0, paid: false },
			{ id: 'retry', generations: 4, paid: true },
			{ id: 'download', generations: 0, paid: false }
		]
	});
});

test('a free way on reuses the attempt under its own scope and refuses a paid option', async () => {
	await expect(
		review.runFreeChoice(receipt, { optionId: 'finish' }, signal())
	).resolves.toMatchObject({ data: { optionId: 'finish', started: true, generations: 0 } });
	expect(fixture.startCreate).toHaveBeenCalledWith({ ...spec, keep: true }, false, 'create-1');
	fixture.startCreate.mockClear();
	await expect(
		review.runFreeChoice(receipt, { optionId: 'retry' }, signal())
	).rejects.toMatchObject({
		code: 'invalid',
		next: [
			{
				tool: 'choose_paid_option',
				args: { activityId: 'paid:create', optionId: 'retry', maxGenerations: 4 }
			}
		]
	});
	await expect(
		review.runFreeChoice(receipt, { optionId: 'other' }, signal())
	).rejects.toMatchObject({ code: 'not_found' });
	expect(fixture.startCreate).not.toHaveBeenCalled();
});

test('a paid way on binds the reviewed results and starts a new character under its new receipt', async () => {
	await expect(review.paidChoicePlan(receipt, { optionId: 'finish' })).rejects.toThrow(/free/);
	const planned = await review.paidChoicePlan(receipt, { optionId: 'retry' });
	if (!('plan' in planned)) throw new Error('Expected a plan.');
	const { plan } = planned;
	expect(plan).toMatchObject({
		kind: 'character',
		maximum: 4,
		tier: 1,
		purpose: {
			key: 'desktop.generationPurpose.paidOption',
			vars: { name: 'Knight', option: 'common.generateAgain' }
		},
		price: { optionId: 'retry', fromActivityId: 'paid:create', generations: 4 },
		binding: { records: ['record-1', 'record-2'], views: [['ready', 0]] }
	});
	await plan.start({ receipt: { activityId: 'paid:retry' } } as Parameters<typeof plan.start>[0]);
	const [next, present, attemptId] = fixture.startCreate.mock.lastCall!;
	expect(next).toMatchObject({ name: 'Knight', seed: 99, activityScope: 'paid:retry' });
	expect(next.projectId).toMatch(/^rig-/);
	expect(next.projectId).not.toBe(spec.projectId);
	expect([present, attemptId]).toEqual([false, 'create-1']);
	// Once Studio moved on (another tab retried or discarded it), the start is refused, never sent.
	fixture.startCreate.mockClear();
	fixture.creates[0].running = true;
	await expect(
		plan.start({ receipt: { activityId: 'paid:retry' } } as Parameters<typeof plan.start>[0])
	).rejects.toMatchObject({ code: 'busy' });
	expect(fixture.startCreate).not.toHaveBeenCalled();
});

test('discarding a failed creation replays once it is gone and refuses running or other work', async () => {
	await expect(
		review.discardFailedCreate({ ...receipt, kind: 'item' } as StoredReceipt, signal())
	).rejects.toMatchObject({ code: 'not_found' });
	fixture.creates[0].running = true;
	await expect(review.discardFailedCreate(receipt, signal())).rejects.toMatchObject({
		code: 'not_ready'
	});
	fixture.creates[0].running = false;
	fixture.discardCreate.mockResolvedValueOnce(false);
	await expect(review.discardFailedCreate(receipt, signal())).rejects.toMatchObject({
		code: 'busy'
	});
	await expect(review.discardFailedCreate(receipt, signal())).resolves.toEqual({
		data: { activityId: 'paid:create', discarded: true }
	});
	expect(fixture.discardCreate).toHaveBeenLastCalledWith('create-1');
	fixture.creates.length = 0;
	await expect(review.discardFailedCreate(receipt, signal())).resolves.toEqual({
		data: { activityId: 'paid:create', discarded: true, repeated: true }
	});
});

test('a continued equipment run keeps its receipt’s target and items, which its saved outcome is read from', async () => {
	const fit = { ...receipt, activityId: 'paid:fit', kind: 'equipment', moveId: 'walk' };
	Object.assign(fixture.moving, {
		spec: { id: 'walk', activityScope: fit.activityId },
		projectId: fit.characterId,
		error: 'Stopped',
		done: false
	});
	fixture.moveResults.mockResolvedValue({
		spent: 1,
		views: [],
		recordIds: [],
		options: [
			{ id: 'continue', label: message('common.save'), spec: { id: 'walk' }, gens: 2, paid: true }
		]
	});
	fixture.moveRecovery.mockResolvedValue({});
	const items = [
		{ itemId: 'hat', directions: ['south'] },
		{ itemId: 'cape', directions: ['south'] }
	];
	const planned = await review.paidChoicePlan(
		{
			...fit,
			targetId: 'hat',
			price: { directions: ['south'], items }
		} as unknown as StoredReceipt,
		{ optionId: 'continue' }
	);
	if (!('plan' in planned)) throw new Error('Expected a plan.');
	expect(planned.plan).toMatchObject({
		kind: 'equipment',
		targetId: 'hat',
		moveId: 'walk',
		price: { optionId: 'continue', fromActivityId: 'paid:fit', directions: ['south'], items }
	});
});
