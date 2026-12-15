import { beforeEach, expect, test, vi } from 'vitest';
import { AgentError } from '../../src/studio/automation/contract.ts';
import { fixCandidateId, itemFixReviewTools } from '../../src/studio/automation/itemFixReview.ts';

const studio = vi.hoisted(() => ({
	moving: {} as Record<string, unknown>,
	queue: { role: 'leader' },
	busy: false,
	resolveRepairReview: vi.fn(),
	requireDraftOwner: vi.fn(),
	recordFixDecision: vi.fn()
}));
vi.mock('../../src/lib/pixellab/queue.ts', () => ({ queue: studio.queue }));
vi.mock('../../src/studio/automation/activity.ts', async (original) => ({
	...(await original<typeof import('../../src/studio/automation/activity.ts')>()),
	ready: async () => {}
}));
vi.mock('../../src/studio/automation/paid/index.ts', () => ({
	requireDraftOwner: studio.requireDraftOwner,
	recordFixDecision: studio.recordFixDecision
}));
vi.mock('../../src/lib/i18n.ts', () => ({ displayMessage: String }));
vi.mock('../../src/studio/model.ts', () => ({ plainReason: (reason: string) => reason }));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	moving: studio.moving,
	moveInProgress: () => studio.busy,
	resolveRepairReview: studio.resolveRepairReview
}));

const frame = (value: number) => ({ w: 2, h: 2, data: new Uint8ClampedArray(16).fill(value) });
const review = () => ({
	clip: { out: { id: 'helmet', name: 'Helmet' } },
	findings: ['Stray pixels'],
	current: [frame(1), frame(2)],
	replacement: [frame(3), frame(4)],
	views: [
		{ dir: 'east', index: 0 },
		{ dir: 'east', index: 1 }
	]
});
const args = { characterId: 'rig-one', activityId: 'paid:fix' };
const signal = () => new AbortController().signal;

beforeEach(() => {
	vi.resetAllMocks();
	studio.queue.role = 'leader';
	studio.busy = false;
	for (const key of Object.keys(studio.moving)) delete studio.moving[key];
	Object.assign(studio.moving, {
		spec: { id: 'walk', activityScope: 'paid:fix' },
		projectId: 'rig-one',
		repairReview: review(),
		repairApplied: false,
		error: '',
		queued: []
	});
});

test('shows each current frame beside its fix with the candidateId that binds a decision', async () => {
	const { data, images } = await itemFixReviewTools.review_item_fix(args, signal(), 'client-a');
	expect(studio.requireDraftOwner).toHaveBeenCalledWith('paid:fix', 'client-a');
	expect(data).toMatchObject({
		characterId: 'rig-one',
		activityId: 'paid:fix',
		itemId: 'helmet',
		moveId: 'walk',
		candidateId: await fixCandidateId('paid:fix', review() as never),
		findings: ['Stray pixels'],
		failedViews: [],
		keepNeedsFailedViews: false
	});
	expect(images?.[0].page).toMatchObject({
		columns: ['current', 'fixed'],
		rows: [{ label: 'east 1' }, { label: 'east 2' }]
	});
});

test('keeps or discards only the reviewed fix, through Studio’s own review', async () => {
	const candidateId = await fixCandidateId('paid:fix', review() as never);
	const decide = (extra: Record<string, unknown>) =>
		itemFixReviewTools.accept_or_delete_item_fix(
			{ ...args, candidateId, ...extra },
			signal(),
			'client-a'
		);
	studio.resolveRepairReview.mockResolvedValue(true);
	await expect(decide({ decision: 'keep' })).resolves.toMatchObject({
		data: { itemId: 'helmet', moveId: 'walk', outcome: 'saved' }
	});
	expect(studio.resolveRepairReview).toHaveBeenLastCalledWith(true, false);
	// The decision is the receipt's outcome: a keep of only the passing views must not later read as discarded.
	expect(studio.recordFixDecision).toHaveBeenLastCalledWith('paid:fix', 'saved');
	// Studio then starts Moves the user queued behind the review; the result says so.
	studio.moving.queued = [{}, {}];
	const discarded = await decide({ decision: 'delete' });
	expect(discarded.data).toMatchObject({
		outcome: 'discarded',
		resumedQueuedMoves: 2,
		note: expect.stringContaining('2 Moves already queued')
	});
	expect(studio.resolveRepairReview).toHaveBeenLastCalledWith(false, false);
	expect(studio.recordFixDecision).toHaveBeenLastCalledWith('paid:fix', 'discarded');

	// A fix that changed since it was reviewed is refused without deciding anything.
	(studio.moving.repairReview as ReturnType<typeof review>).replacement[1] = frame(9);
	await expect(decide({ decision: 'keep' })).rejects.toMatchObject({ code: 'busy' });
	expect(studio.resolveRepairReview).toHaveBeenCalledTimes(2);
});

test('keeping a fix with no passing view needs keepFailedViews', async () => {
	Object.assign(studio.moving.repairReview as object, { failed: ['east'] });
	const reviewed = studio.moving.repairReview as ReturnType<typeof review>;
	const candidateId = await fixCandidateId('paid:fix', reviewed as never);
	const keep = (keepFailedViews?: boolean) =>
		itemFixReviewTools.accept_or_delete_item_fix(
			{ ...args, candidateId, decision: 'keep', keepFailedViews },
			signal(),
			'client-a'
		);
	await expect(keep()).rejects.toThrow(/keepFailedViews true/);
	expect(studio.resolveRepairReview).not.toHaveBeenCalled();
	studio.resolveRepairReview.mockResolvedValue(true);
	await expect(keep(true)).resolves.toMatchObject({ data: { keptFailedViews: ['east'] } });
	expect(studio.resolveRepairReview).toHaveBeenCalledWith(true, true);
});

test('refuses a fix Studio started, another connection’s fix, and a decision Studio could not save', async () => {
	studio.moving.spec = { id: 'walk' };
	await expect(
		itemFixReviewTools.review_item_fix(args, signal(), 'client-a')
	).rejects.toMatchObject({ code: 'unsupported', message: expect.stringContaining('Studio') });

	studio.moving.spec = { id: 'walk', activityScope: 'paid:fix' };
	studio.requireDraftOwner.mockRejectedValueOnce(
		new AgentError('This draft belongs to paid work another connection started.', 'needs_user')
	);
	await expect(
		itemFixReviewTools.review_item_fix(args, signal(), 'client-b')
	).rejects.toMatchObject({ code: 'needs_user' });

	await expect(
		itemFixReviewTools.review_item_fix({ ...args, activityId: 'paid:other' }, signal(), 'client-a')
	).rejects.toMatchObject({ code: 'not_found' });

	studio.resolveRepairReview.mockResolvedValue(false);
	const candidateId = await fixCandidateId('paid:fix', review() as never);
	await expect(
		itemFixReviewTools.accept_or_delete_item_fix(
			{ ...args, candidateId, decision: 'keep' },
			signal(),
			'client-a'
		)
	).rejects.toMatchObject({ code: 'busy' });
	expect(studio.recordFixDecision).not.toHaveBeenCalled();
});
