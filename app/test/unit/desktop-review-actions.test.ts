import { beforeEach, expect, test, vi } from 'vitest';
import { LocalizedError } from '../../src/lib/message.ts';
import { draftCandidateId } from '../../src/studio/automation/draftReview.ts';
import { reviewActions } from '../../src/studio/automation/reviewActions.ts';
import { candidateIdOf } from '../../src/studio/automation/reviews.ts';
import type { MoveCandidate } from '../../src/studio/replaceMove.ts';
import type { JobRec } from '../../src/lib/pixellab/queue.ts';
import { AgentError, SENT_CHARGE_NOTE } from '../../src/studio/automation/contract.ts';
import type { Gen } from '../../src/studio/state.svelte.ts';

const studio = vi.hoisted(() => ({
	missingCoverage: vi.fn(),
	doc: { id: 'rig-one' },
	opening: '',
	gens: [] as Gen[],
	jobs: [] as JobRec[],
	queue: { role: 'leader', snapshot: () => ({ jobs: studio.jobs }) },
	get: vi.fn(),
	acceptGen: vi.fn(),
	cancelGen: vi.fn(),
	discardGen: vi.fn(),
	moveReviewBlocked: vi.fn(),
	stoppedSetup: vi.fn(),
	saveReviewedMove: vi.fn(),
	openProject: vi.fn(),
	refreshMoveReviews: vi.fn(),
	loadProject: vi.fn(),
	clipItemOffer: vi.fn(),
	requireDraftOwner: vi.fn(),
	startReviewedFit: vi.fn()
}));
vi.mock('../../src/lib/app.svelte.ts', () => ({ app: {} }));
vi.mock('svelte-whisper', () => ({ t: (key: string) => key, formatNumber: String }));
// The real queue module opens storage; this stand-in reads only the fixture's request flag.
vi.mock('../../src/lib/pixellab/queue.ts', () => ({
	queue: studio.queue,
	wasRequested: (job: JobRec) => job.requestStarted === true
}));
vi.mock('../../src/lib/store/db.ts', () => ({ get: studio.get }));
vi.mock('../../src/studio/automation/paid/index.ts', () => ({
	requireDraftOwner: studio.requireDraftOwner,
	startReviewedFit: studio.startReviewedFit
}));
vi.mock('../../src/lib/store/project.ts', () => ({ loadProject: studio.loadProject }));
vi.mock('../../src/lib/rig/setup.ts', () => ({ setupRedoMoves: () => [] }));
vi.mock('../../src/studio/download.svelte.ts', () => ({}));
vi.mock('../../src/studio/automation/freeTools.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../src/studio/automation/freeTools.ts')>()),
	missingCoverage: studio.missingCoverage
}));
// Follow-aware gaps have their own tests (automation-coverage-gaps); here hat lacks frames and cape follows its joint.
vi.mock('../../src/lib/compose/follow.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../src/lib/compose/follow.ts')>()),
	followView: (project: unknown) => project
}));
vi.mock('../../src/studio/automation/coverageGaps.ts', () => ({
	coverageGaps: (_m: unknown, item: { id: string }) =>
		new Map([[item.id === 'cape' ? 'followed' : 'pose', ['south']]])
}));
vi.mock('../../src/studio/itemGeneration.ts', () => ({ clipItemOffer: studio.clipItemOffer }));
vi.mock('../../src/studio/settingsDefaults.svelte.ts', () => ({
	currentItemDrawing: () => 'sheet'
}));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	...studio,
	openingProjectId: () => studio.opening,
	paidStudioReady: () => true,
	store: { projects: [{ id: 'rig-one' }, { id: 'rig-two' }] }
}));

const draftArgs = { characterId: 'rig-one', draftId: 'draft-one' };
const candidate = {
	spec: { id: 'wave', seed: 17, activityScope: 'paid:one' },
	dirs: ['south'],
	cells: { south: ['sha256:first'] }
} as unknown as MoveCandidate;

const signal = () => new AbortController().signal;
// Every decision states that a matching candidateId proves its checks, never a visual review.
// Partial delivery may have skipped the candidate's sheet, so only full delivery supports a visual review.
const basis = expect.objectContaining({
	candidateMatched: true,
	visualReview: 'not_confirmed',
	note: expect.stringContaining('imageDelivery.status delivered. Partial')
});

beforeEach(() => {
	vi.resetAllMocks();
	studio.doc.id = 'rig-one';
	studio.opening = '';
	studio.queue.role = 'leader';
	studio.jobs = [];
	studio.gens.splice(0, studio.gens.length, {
		phase: 'review',
		draft: {
			rigId: draftArgs.characterId,
			spec: { id: draftArgs.draftId },
			calls: [{ cells: ['idle/south/0'], seed: 11, recId: 'first', rerolls: 0, old: [] }],
			log: []
		}
	} as unknown as Gen);
	studio.get.mockResolvedValue({ moveReviews: { wave: candidate } });
});

test('accepts only the unsaved review draft on the explicitly named character', async () => {
	const gen = studio.gens[0];
	const args = { ...draftArgs, candidateId: await draftCandidateId(gen) };
	await expect(
		reviewActions.accept_draft({ ...args, characterId: 'rig-two' }, signal())
	).rejects.toMatchObject({ code: 'not_found' });
	expect(studio.acceptGen).not.toHaveBeenCalled();
	studio.acceptGen.mockResolvedValue(true);
	// The moves the saved item still lacks, so its next steps pose it with real ids.
	const missingCoverage = [{ itemId: 'draft-one', moveId: 'walk', directions: ['south'] }];
	studio.missingCoverage.mockResolvedValue({ missingCoverage });
	await expect(reviewActions.accept_draft(args, signal())).resolves.toEqual({
		data: { saved: true, itemId: 'draft-one', characterId: 'rig-one', basis, missingCoverage }
	});
	expect(studio.missingCoverage).toHaveBeenCalledWith('rig-one', 'draft-one');
	expect(studio.acceptGen).toHaveBeenCalledWith(gen, false, undefined, true, {
		draft: gen.draft,
		phase: 'review'
	});
	gen.draft.acceptedAt = new Date().toISOString();
	await expect(reviewActions.accept_draft(args, signal())).rejects.toMatchObject({
		code: 'not_ready'
	});
	await expect(reviewActions.delete_draft(args, signal())).rejects.toMatchObject({
		code: 'invalid'
	});
	expect(studio.acceptGen).toHaveBeenCalledOnce();
	expect(studio.discardGen).not.toHaveBeenCalled();
});

test('running drafts go through Studio cancellation before they can be discarded', async () => {
	const gen = studio.gens[0];
	gen.phase = 'running';
	await expect(reviewActions.delete_draft(draftArgs, signal())).rejects.toMatchObject({
		code: 'busy'
	});
	expect(studio.discardGen).not.toHaveBeenCalled();
	studio.queue.role = 'follower';
	await expect(reviewActions.cancel_draft(draftArgs, signal())).rejects.toMatchObject({
		code: 'busy'
	});
	expect(studio.cancelGen).not.toHaveBeenCalled();
	studio.queue.role = 'leader';
	studio.cancelGen.mockImplementation(async () => {
		gen.phase = 'failed';
		gen.canceled = true;
		gen.cancelSaveFailed = true;
		throw new Error('save failed');
	});
	await expect(reviewActions.cancel_draft(draftArgs, signal())).rejects.toThrow('save failed');
	await expect(reviewActions.delete_draft(draftArgs, signal())).rejects.toMatchObject({
		code: 'busy'
	});
	studio.cancelGen.mockImplementation(async () => {
		gen.cancelSaveFailed = false;
		return true;
	});
	await expect(reviewActions.cancel_draft(draftArgs, signal())).resolves.toMatchObject({
		data: { canceled: true, providerRequestSent: false }
	});
	studio.discardGen.mockResolvedValue(true);
	gen.draft.calls = [];
	await expect(reviewActions.delete_draft(draftArgs, signal())).resolves.toEqual({
		data: { discarded: true }
	});
	expect(studio.discardGen).toHaveBeenCalledWith(gen, { draft: gen.draft, phase: 'failed' });
});

test('canceling a draft whose paid request already went out never reads as free', async () => {
	const gen = studio.gens[0];
	gen.phase = 'running';
	studio.jobs = [
		{ id: 'first', method: 'POST', attempts: 1, requestStarted: true, state: 'running' } as JobRec
	];
	studio.cancelGen.mockImplementation(async () => {
		// Cleanup may drop the canceled row, so the cancel reads what was sent beforehand.
		studio.jobs = [];
		return true;
	});
	await expect(reviewActions.cancel_draft(draftArgs, signal())).resolves.toMatchObject({
		data: { canceled: true, providerRequestSent: true, charge: SENT_CHARGE_NOTE }
	});
});

test('another connection’s paid draft is refused, while its owner’s cancel reports the receipt charge', async () => {
	const gen = studio.gens[0];
	gen.phase = 'running';
	gen.draft.activityScope = 'paid:one';
	const refusal = new AgentError(
		'This draft belongs to paid work another connection started.',
		'not_ready'
	);
	studio.requireDraftOwner.mockRejectedValue(refusal);
	for (const action of ['cancel_draft', 'accept_draft', 'delete_draft'] as const)
		await expect(reviewActions[action](draftArgs, signal(), 'second')).rejects.toBe(refusal);
	expect(studio.requireDraftOwner).toHaveBeenCalledWith('paid:one', 'second');
	expect(studio.cancelGen).not.toHaveBeenCalled();
	// The queue rows are gone, but the owner's receipt still reports a charge.
	studio.requireDraftOwner.mockResolvedValue({
		reportedGenerations: 1,
		mayHaveUnknownCharge: false
	});
	studio.cancelGen.mockResolvedValue(true);
	await expect(reviewActions.cancel_draft(draftArgs, signal(), 'first')).resolves.toMatchObject({
		data: {
			canceled: true,
			draftId: draftArgs.draftId,
			activityId: 'paid:one',
			providerRequestSent: true,
			charge: SENT_CHARGE_NOTE
		}
	});
});

test('neither draft decision acts on stale review artwork', async () => {
	studio.acceptGen.mockResolvedValue(true);
	studio.discardGen.mockResolvedValue(true);
	const gen = studio.gens[0];
	const args = { ...draftArgs, candidateId: await draftCandidateId(gen) };
	gen.draft.log.push('reviewed');
	expect(await draftCandidateId(gen)).toBe(args.candidateId);
	gen.draft.calls[0].recId = 'second';
	await expect(reviewActions.accept_draft(args, signal())).rejects.toMatchObject({ code: 'busy' });
	await expect(reviewActions.delete_draft(args, signal())).rejects.toMatchObject({ code: 'busy' });
	await expect(reviewActions.accept_draft(draftArgs, signal())).rejects.toMatchObject({
		code: 'busy'
	});
	await expect(reviewActions.delete_draft(draftArgs, signal())).rejects.toMatchObject({
		code: 'busy'
	});
	expect(studio.acceptGen).not.toHaveBeenCalled();
	expect(studio.discardGen).not.toHaveBeenCalled();
	const current = { ...draftArgs, candidateId: await draftCandidateId(gen) };
	await expect(reviewActions.delete_draft(current, signal())).resolves.toEqual({
		data: { discarded: true }
	});
});

test.each(['accept_new_move', 'delete_new_move'] as const)(
	'%s reports its saved decision when Studio cannot refresh',
	async (tool) => {
		const accept = tool === 'accept_new_move';
		studio.loadProject.mockResolvedValue({ rec: { manifest: { items: [] } }, project: {} });
		(accept ? studio.openProject : studio.refreshMoveReviews).mockRejectedValueOnce(
			new Error('read failed after commit')
		);
		const args = {
			characterId: 'rig-one',
			moveId: 'wave',
			candidateId: await candidateIdOf(candidate)
		};
		await expect(reviewActions[tool](args, signal())).resolves.toMatchObject({
			data: { outcome: accept ? 'saved' : 'discarded', refreshError: expect.any(String) }
		});
		expect(studio.saveReviewedMove).toHaveBeenCalledExactlyOnceWith('rig-one', candidate, accept);
	}
);

test('a move decision held by a stopped rig setup names the dismissal that frees it', async () => {
	const args = {
		characterId: 'rig-one',
		moveId: 'wave',
		candidateId: await candidateIdOf(candidate)
	};
	studio.moveReviewBlocked.mockReturnValue('directionsSheet.waitForGeneration');
	studio.stoppedSetup.mockReturnValue({ projectId: 'rig-one', activityScope: 'paid:setup' });
	for (const tool of ['accept_new_move', 'delete_new_move'] as const)
		await expect(reviewActions[tool](args, signal())).rejects.toMatchObject({
			code: 'stopped_work',
			message: expect.stringContaining('resolve_stopped_move action dismiss'),
			next: [
				{
					tool: 'resolve_stopped_move',
					args: { activityId: 'paid:setup', characterId: 'rig-one', action: 'dismiss' }
				}
			]
		});
	// Another character's stopped setup does not hold this one: the generic refusal stays, after the usual wait.
	studio.stoppedSetup.mockReturnValue({ projectId: 'rig-two', activityScope: 'paid:setup' });
	await expect(
		reviewActions.accept_new_move({ ...args, waitSeconds: 0 }, signal())
	).rejects.toMatchObject({
		code: 'busy'
	});
	expect(studio.saveReviewedMove).not.toHaveBeenCalled();
});

test('both move decisions refuse changed artwork even when the seed and activity scope match', async () => {
	const args = {
		characterId: 'rig-two',
		moveId: 'wave',
		candidateId: await candidateIdOf(candidate)
	};
	studio.get.mockResolvedValue({
		moveReviews: { wave: { ...candidate, cells: { south: ['sha256:different'] } } }
	});
	await expect(reviewActions.accept_new_move(args, signal())).rejects.toMatchObject({
		code: 'busy'
	});
	await expect(reviewActions.delete_new_move(args, signal())).rejects.toMatchObject({
		code: 'busy'
	});
	expect(studio.get).toHaveBeenCalledWith('projects', args.characterId);
	expect(studio.saveReviewedMove).not.toHaveBeenCalled();
});

test('discard propagates Studio concurrency refusal and refreshes only a successful open review', async () => {
	const args = {
		characterId: 'rig-one',
		moveId: 'wave',
		candidateId: await candidateIdOf(candidate)
	};
	studio.saveReviewedMove.mockRejectedValueOnce(
		new LocalizedError('Review changed', 'moveSheet.checkpoint.changed')
	);
	await expect(reviewActions.delete_new_move(args, signal())).rejects.toMatchObject({
		code: 'busy'
	});
	expect(studio.refreshMoveReviews).not.toHaveBeenCalled();
	await expect(reviewActions.delete_new_move(args, signal())).resolves.toEqual({
		data: { ...args, basis, outcome: 'discarded' }
	});
	expect(studio.saveReviewedMove).toHaveBeenLastCalledWith('rig-one', candidate, false);
	expect(studio.refreshMoveReviews).toHaveBeenCalledWith('rig-one');
	expect(studio.loadProject).not.toHaveBeenCalled();
});

test('accepting a move quotes equipment without interrupting a character switch', async () => {
	const args = {
		characterId: 'rig-one',
		moveId: 'wave',
		candidateId: await candidateIdOf(candidate)
	};
	studio.saveReviewedMove.mockImplementation(async () => {
		studio.opening = 'rig-two';
	});
	const manifest = {
		rig: { baseItem: 'body' },
		items: [{ id: 'body' }, { id: 'hat', status: 'accepted' }, { id: 'cape', status: 'accepted' }]
	};
	const images = new Map();
	studio.loadProject.mockResolvedValue({ rec: { manifest }, project: { images } });
	studio.clipItemOffer.mockImplementation((_m, item) => (item === 'hat' ? { specs: [{}] } : null));
	await expect(reviewActions.accept_new_move(args, signal())).resolves.toEqual({
		data: {
			...args,
			basis,
			outcome: 'saved',
			equipmentToPose: ['hat'],
			followsAutomatically: ['cape'],
			hiddenUntilPosed: ['hat']
		}
	});
	expect(studio.saveReviewedMove).toHaveBeenCalledWith('rig-one', candidate, true);
	expect(studio.openProject).not.toHaveBeenCalled();
	expect(studio.clipItemOffer).toHaveBeenCalledTimes(2);
	expect(studio.clipItemOffer).toHaveBeenCalledWith(manifest, 'hat', 'wave', 'sheet', {
		seed: 17,
		dirs: ['south'],
		reviewedMoveItems: true,
		redo: [],
		images
	});
});

test('keeping a Move waits for running work and saves the reviewed candidate once', async () => {
	const args = {
		characterId: 'rig-one',
		moveId: 'wave',
		candidateId: await candidateIdOf(candidate)
	};
	studio.moveReviewBlocked
		.mockReturnValueOnce('directionsSheet.waitForGeneration')
		.mockReturnValue('');
	studio.loadProject.mockResolvedValue({
		rec: { manifest: { rig: { baseItem: 'body' }, items: [] } },
		project: {}
	});
	await expect(reviewActions.accept_new_move(args, signal())).resolves.toMatchObject({
		data: { moveId: 'wave', outcome: 'saved' }
	});
	expect(studio.saveReviewedMove).toHaveBeenCalledExactlyOnceWith('rig-one', candidate, true);
});

test('keeping a paid draft saves the design before starting its quoted fitting', async () => {
	const gen = studio.gens[0];
	gen.draft.activityScope = 'paid:item';
	const args = { ...draftArgs, candidateId: await draftCandidateId(gen) };
	const fitting = { activityId: 'paid:fit', started: true };
	studio.acceptGen.mockResolvedValueOnce(true);
	studio.startReviewedFit.mockResolvedValueOnce(fitting);
	await expect(reviewActions.accept_draft(args, signal(), 'owner')).resolves.toMatchObject({
		data: { saved: true, fitting }
	});
	expect(studio.startReviewedFit).toHaveBeenCalledWith(
		'paid:item',
		'equipment',
		{ characterId: 'rig-one', itemId: 'draft-one' },
		expect.anything(),
		'owner',
		undefined
	);
	expect(studio.acceptGen.mock.invocationCallOrder[0]).toBeLessThan(
		studio.startReviewedFit.mock.invocationCallOrder[0]
	);
});

test('keeping a Move reports started fitting even if reading the later offers fails', async () => {
	const args = {
		characterId: 'rig-two',
		moveId: 'wave',
		candidateId: await candidateIdOf(candidate)
	};
	const fitting = { activityId: 'paid:fit', started: true };
	studio.startReviewedFit.mockResolvedValueOnce(fitting);
	studio.loadProject.mockRejectedValueOnce(new Error('Offer read failed'));
	await expect(reviewActions.accept_new_move(args, signal(), 'owner')).resolves.toMatchObject({
		data: { outcome: 'saved', fitting, equipmentToPose: null, equipmentError: expect.any(String) }
	});
});
