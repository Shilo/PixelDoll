import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { LocalizedError } from '../../src/lib/message.ts';
import type { JobRec } from '../../src/lib/pixellab/queue.ts';
import type { Provenance } from '../../src/lib/store/manifest.ts';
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
import { stowOutcome } from '../../src/studio/automation/paid/stowPlan.ts';

const fixture = vi.hoisted(() => ({
	records: new Map<string, unknown>(),
	jobs: [] as Partial<JobRec>[],
	app: { key: 'fake-credential', keyRejected: false, balance: null },
	authorize: vi.fn(),
	offer: vi.fn(),
	run: vi.fn(),
	saveUnsaved: vi.fn(),
	busy: false,
	unsaved: false,
	kept: undefined as unknown,
	art: 'art-1',
	characterId: 'rig-fixture',
	doc: { id: 'rig-fixture' },
	store: { project: null as unknown }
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
	store: fixture.store,
	openingProjectId: () => undefined,
	creates: [],
	gens: [],
	moving: {}
}));
// Studio's offer, run and save are stubbed: the plan only binds them to a paid receipt.
vi.mock('../../src/studio/stowOffer.ts', () => ({
	stowOffer: fixture.offer,
	stowArtVersion: () => fixture.art
}));
vi.mock('../../src/studio/stowLook.svelte.ts', () => {
	class StowBusyError extends Error {}
	return {
		StowBusyError,
		runStowedLook: fixture.run,
		saveUnsavedStowedLook: fixture.saveUnsaved,
		stowBusy: () => fixture.busy,
		stowKept: () => fixture.kept,
		stowUnsaved: () => fixture.unsaved
	};
});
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
		characterTarget: async (args: { characterId?: string }) => ({ id: args.characterId })
	};
});

const look = (provenance: Partial<Provenance>[] = []) => ({
	target: 'back',
	layer: { id: 'stow', cells: { standing: { south: ['a'], east: ['b'], north: ['c'] } } },
	provenance
});
/** The open character: a sword in a hand slot (with `stow` when given) and a shirt. */
function character(stow?: ReturnType<typeof look>) {
	return {
		manifest: {
			name: 'Ranger',
			rig: {
				baseItem: 'body',
				cell: { w: 64, h: 64 },
				directions: [{ id: 'south' }, { id: 'east' }, { id: 'north' }],
				animations: [{ id: 'standing' }, { id: 'walk' }, { id: 'angry' }]
			},
			slots: [
				{ id: 'main_hand', class: 'held' },
				{ id: 'torso', class: 'worn' }
			],
			items: [
				{ id: 'body', slot: 'body', status: 'accepted' },
				{
					id: 'sword',
					name: 'Sword',
					slot: 'main_hand',
					status: 'accepted',
					...(stow && { stow })
				},
				{ id: 'shirt', name: 'Shirt', slot: 'torso', status: 'accepted' }
			]
		}
	};
}
const all = ['south', 'east', 'north'];
const offered = (drawn: string[] = [], gens = 4) => ({
	gens,
	minimumTier: 1,
	views: { drawn, missing: all.filter((dir) => !drawn.includes(dir)) },
	reach: { hidden: [{ clip: 'angry', direction: 'south' }], approximate: ['walk'] },
	...(drawn.length && drawn.length < all.length
		? { missing: { dirs: all.filter((dir) => !drawn.includes(dir)), gens: 2 } }
		: {})
});

const signal = () => new AbortController().signal;
async function pose(
	extra: Record<string, unknown> = {},
	requestId = 'a5c8a3b2-6d4e-4f1a-9b7c-2e3d4c5b6a71'
) {
	const input: Record<string, unknown> = {
		requestId,
		characterId,
		itemId: 'sword',
		stowed: true,
		...extra
	};
	if (input.dryRun !== true && !('expectedQuote' in input)) {
		const { data } = await paidTools.pose_equipment(
			{ ...input, dryRun: true },
			signal(),
			'client-a'
		);
		input.expectedQuote = (data as { quote: string }).quote;
	}
	return paidTools.pose_equipment(input, signal(), 'client-a');
}
const job = (activityScope: string, state: string, requestHash = 'call-1') =>
	({
		activityScope,
		method: 'POST',
		endpoint: '/edit-image-pro-flash',
		state,
		requestHash,
		gens: 2,
		jobs: []
	}) as unknown as JobRec;
let visible: Approval | null;
let unsubscribe: () => void;

beforeEach(() => {
	fixture.records.clear();
	fixture.jobs = [];
	fixture.busy = false;
	fixture.unsaved = false;
	fixture.kept = undefined;
	fixture.doc.id = characterId;
	fixture.store.project = character();
	fixture.offer.mockReset().mockImplementation(() => offered());
	fixture.run.mockReset().mockResolvedValue({ saved: true, notDrawn: [], keptEarlier: [] });
	fixture.saveUnsaved.mockReset().mockResolvedValue(false);
	fixture.authorize
		.mockReset()
		.mockImplementation(() => () => ({ postInvoked: true, postCount: 2 }));
	vi.stubGlobal('window', Object.assign({}, { top: undefined }));
	Object.assign(window, { top: window });
	unsubscribe = subscribeApproval((approval) => (visible = approval));
});
afterEach(() => {
	revokePaidSession('client-a');
	unsubscribe();
	vi.unstubAllGlobals();
});

async function approve(generations = 10) {
	await paidTools.request_budget({ generations, purpose: 'Stowed look' }, signal(), 'client-a');
	answerApproval(visible!.id, true);
	await vi.waitFor(async () =>
		expect((await paidActivity('client-a')).budget).toMatchObject({ active: true })
	);
}
async function work(activityId: string) {
	return (await paidActivity('client-a', [activityId])).agentWork.filter(
		(entry) => (entry as { activityId?: string }).activityId === activityId
	);
}

test('a dry run prices every view with Studio’s offer and says where the look hides', async () => {
	const { data } = await pose({ dryRun: true });
	expect(data).toMatchObject({
		started: false,
		dryRun: true,
		itemId: 'sword',
		endpoint: '/edit-image-pro-flash',
		directions: all,
		generations: 4,
		maxGenerations: 4,
		hiddenIn: [{ clips: ['angry'], directions: ['south'] }],
		approximateIn: ['walk'],
		hiddenNote: expect.stringMatching(/hidden there while stowed/),
		quote: expect.stringMatching(/^[0-9a-f]{64}$/),
		modelGuidance: {
			intent: expect.stringMatching(/put away on the back/),
			routes: [expect.objectContaining({ model: 'Pro Flash' })],
			alternative: expect.stringMatching(/^Skip it: nothing is charged/),
			dryRun: { submitsGeneration: false }
		}
	});
	expect(data).not.toHaveProperty('redraw');
	expect(fixture.run).not.toHaveBeenCalled();
	expect(fixture.records.size).toBe(0);
});

test('a look missing some views prices and draws only those, keeping the rest', async () => {
	fixture.store.project = character(look());
	fixture.offer.mockImplementation(() => offered(['south', 'east']));
	expect((await pose({ dryRun: true })).data).toMatchObject({
		directions: ['north'],
		keeps: ['south', 'east'],
		maxGenerations: 2
	});
	await approve();
	const { data } = await pose();
	expect(data).toMatchObject({ started: true, kind: 'stow', itemId: 'sword', maxGenerations: 2 });
	const { activityId } = data as { activityId: string };
	// Studio's own run draws and saves it for the approved price, under the paid scope.
	await vi.waitFor(() => expect(fixture.run).toHaveBeenCalledTimes(1));
	expect(fixture.run).toHaveBeenCalledWith(characterId, 'sword', 2, 'art-1', ['north'], {
		activityScope: activityId
	});
});

test('a look with every view is never bought again unless fix redraw asks for it', async () => {
	fixture.store.project = character(look());
	fixture.offer.mockImplementation(() => offered(all));
	await approve();
	const { data } = await pose({ expectedQuote: 'f'.repeat(64) });
	expect(data).toMatchObject({
		started: false,
		itemId: 'sword',
		alreadyDrawn: true,
		generations: 0,
		redrawGenerations: 4,
		reason: expect.stringMatching(/fix redraw only when the user wants/)
	});
	expect(fixture.run).not.toHaveBeenCalled();
	expect(fixture.records.size).toBe(0);
	expect((await pose({ fix: 'redraw', dryRun: true })).data).toMatchObject({
		redraw: true,
		redrawNote: expect.stringMatching(/undo/),
		directions: all,
		maxGenerations: 4
	});
	await pose({ fix: 'redraw' });
	await vi.waitFor(() => expect(fixture.run).toHaveBeenCalledTimes(1));
	expect(fixture.run.mock.calls[0].slice(2, 5)).toEqual([4, 'art-1', undefined]);
});

test('a drawn look that was not saved is saved free by a real call; a dry run only says so', async () => {
	fixture.unsaved = true;
	fixture.saveUnsaved.mockResolvedValue({ saved: true, notDrawn: ['north'], keptEarlier: [] });
	// A price check changes nothing: it names the call that saves the look and can buy nothing.
	expect((await pose({ dryRun: true })).data).toMatchObject({
		started: false,
		itemId: 'sword',
		unsaved: true,
		generations: 0,
		reason: expect.stringMatching(/maxGenerations 0 saves it at no charge/)
	});
	expect(fixture.saveUnsaved).not.toHaveBeenCalled();
	const { data } = await pose({ expectedQuote: undefined, maxGenerations: 0 });
	expect(data).toMatchObject({
		started: false,
		itemId: 'sword',
		saved: true,
		generations: 0,
		notDrawn: ['north'],
		reason: expect.stringMatching(/Nothing was sent or charged/)
	});
	expect(data).not.toHaveProperty('stale');
	expect(fixture.saveUnsaved).toHaveBeenCalledWith(characterId, 'sword');
	expect(fixture.offer).not.toHaveBeenCalled();
	expect(fixture.run).not.toHaveBeenCalled();
	// Still failing to save: the agent is told it stays free, never to buy it again.
	fixture.saveUnsaved.mockRejectedValue(
		new LocalizedError(
			'This item changed while saving. Try again.',
			'itemPane.stow.errors.saveChanged'
		)
	);
	await expect(pose({ expectedQuote: undefined, maxGenerations: 0 })).rejects.toMatchObject({
		code: 'busy',
		message: expect.stringMatching(/still not saved.*saving it again is free/)
	});
});

test('the free save buys nothing when the kept look is gone', async () => {
	// PixelDoll was reloaded since: no look is kept, and the cap of 0 refuses the price instead of drawing it again.
	await approve();
	const { data } = await pose({ expectedQuote: undefined, maxGenerations: 0 });
	expect(data).toMatchObject({ started: false, status: 'price_above_cap', maxGenerations: 4 });
	expect(fixture.saveUnsaved).not.toHaveBeenCalled();
	expect(fixture.run).not.toHaveBeenCalled();
	expect(fixture.authorize).not.toHaveBeenCalled();
});

test('a look being drawn, a stop from Studio and arguments of a Move fit are refused before pricing', async () => {
	fixture.busy = true;
	expect((await pose({ dryRun: true })).data).toMatchObject({ drawing: true, generations: 0 });
	fixture.busy = false;
	fixture.offer.mockReturnValue({ error: { key: 'itemPane.stow.errors.noArt', vars: {} } });
	await expect(pose({ dryRun: true })).rejects.toMatchObject({
		code: 'unsupported',
		message: 'This item needs Standing art before it can get a stowed look.'
	});
	await expect(pose({ itemId: 'shirt', dryRun: true })).rejects.toMatchObject({
		message: expect.stringMatching(/Only an item in a hand slot/)
	});
	await expect(pose({ itemId: 'gone', dryRun: true })).rejects.toMatchObject({ code: 'not_found' });
	await expect(pose({ moveId: 'walk', dryRun: true })).rejects.toThrow(/omit moveId/);
	await expect(pose({ fix: 'repair', dryRun: true })).rejects.toThrow(/has no repair/);
	fixture.doc.id = 'another';
	await expect(pose({ dryRun: true })).rejects.toMatchObject({ code: 'not_ready' });
	expect(fixture.run).not.toHaveBeenCalled();
});

test('a start reads saved from the item’s look and points at the stowed render', async () => {
	await approve();
	const { activityId } = (await pose()).data as { activityId: string };
	// Running, and nothing saved by these requests yet.
	fixture.jobs = [job(activityId, 'done')];
	fixture.records.set(characterId, character(look([{ requestHash: 'sha256:call-1' }])));
	let entries: Json[] = [];
	await vi.waitFor(async () => {
		entries = await work(activityId);
		expect(entries).toEqual([
			expect.objectContaining({ activityId, kind: 'stow', itemId: 'sword', outcome: 'saved' })
		]);
	});
	expect(nextSteps('get_activity', {}, { matched: entries }, () => true)).toEqual([
		expect.objectContaining({
			tool: 'render_frames',
			args: { characterId, stowed: true }
		})
	]);
	// The same start again replays its receipt: nothing is drawn twice.
	expect((await pose()).data).toMatchObject({ activityId, repeated: true });
	expect(fixture.run).toHaveBeenCalledTimes(1);
});

test('a drawn look that fails to save stops with the free way to keep it', async () => {
	await approve();
	// A storage error is not a localized one: the look this run kept decides, not the kind of error.
	fixture.run.mockImplementation(async () => {
		fixture.unsaved = true;
		fixture.kept = {};
		throw new Error('QuotaExceededError');
	});
	const { activityId } = (await pose()).data as { activityId: string };
	fixture.jobs = [job(activityId, 'done')];
	let entries: Json[] = [];
	await vi.waitFor(async () => {
		entries = await work(activityId);
		expect(entries).toEqual([
			expect.objectContaining({
				outcome: 'stopped',
				error: expect.stringMatching(
					/drawn and charged but not saved: PixelDoll could not save it\..*maxGenerations 0 saves it at no charge/
				)
			})
		]);
	});
	expect(nextSteps('get_activity', {}, { matched: entries }, () => true)).toEqual([
		expect.objectContaining({
			tool: 'pose_equipment',
			args: { characterId, itemId: 'sword', stowed: true, maxGenerations: 0 }
		})
	]);
});

test('a start Studio stops before sending fails with nothing charged', async () => {
	await approve();
	fixture.run.mockRejectedValue(
		new LocalizedError(
			'This item or character changed. Check the price again.',
			'itemPane.stow.errors.changed'
		)
	);
	const { activityId } = (await pose()).data as { activityId: string };
	await vi.waitFor(async () =>
		expect(await work(activityId)).toEqual([
			expect.objectContaining({
				outcome: 'failed',
				error: expect.stringMatching(/Nothing was sent or charged/)
			})
		])
	);
});

test('an earlier unsaved look does not turn a start stopped before sending into a charged one', async () => {
	await approve();
	// A look another run kept is still there, and this start is refused before it sends anything.
	fixture.kept = {};
	fixture.run.mockRejectedValue(
		new LocalizedError(
			'This item or character changed. Check the price again.',
			'itemPane.stow.errors.changed'
		)
	);
	fixture.offer.mockImplementation(() => offered());
	const start = paidTools.pose_equipment(
		{ characterId, itemId: 'sword', stowed: true, fix: 'redraw' },
		signal(),
		'client-a'
	);
	const { activityId } = (await start).data as { activityId: string };
	await vi.waitFor(async () =>
		expect(await work(activityId)).toEqual([
			expect.objectContaining({
				outcome: 'failed',
				error: expect.stringMatching(/Nothing was sent or charged/)
			})
		])
	);
});

test('a run that could not queue its requests says why, and that starting again is paid', async () => {
	await approve();
	fixture.run.mockResolvedValue({
		saved: false,
		notDrawn: [],
		keptEarlier: [],
		failed: new LocalizedError('Not enough generations.', 'itemPane.stow.errors.changed')
	});
	const { activityId } = (await pose()).data as { activityId: string };
	await vi.waitFor(async () =>
		expect(await work(activityId)).toEqual([
			expect.objectContaining({
				outcome: 'failed',
				error: expect.stringMatching(
					/not drawn: Not enough generations\. get_activity reports what was sent and charged\. Starting again is a new paid request/
				)
			})
		])
	);
});

test('views a paid run left without new art are kept on its receipt', async () => {
	await approve();
	fixture.run.mockResolvedValue({ saved: true, notDrawn: ['north'], keptEarlier: ['east'] });
	const { activityId } = (await pose()).data as { activityId: string };
	fixture.jobs = [job(activityId, 'done')];
	fixture.records.set(characterId, character(look([{ requestHash: 'sha256:call-1' }])));
	await vi.waitFor(async () =>
		expect(await work(activityId)).toEqual([
			expect.objectContaining({
				outcome: 'saved',
				stowViews: { notDrawn: ['north'], keptEarlier: ['east'] }
			})
		])
	);
});

test('a look saved without any drawn view is priced as a first draw, not a redraw', async () => {
	fixture.store.project = character(look());
	fixture.offer.mockImplementation(() => offered([]));
	const { data } = await pose({ dryRun: true });
	expect(data).toMatchObject({ directions: all, maxGenerations: 4 });
	expect(data).not.toHaveProperty('redraw');
	expect(data).not.toHaveProperty('keeps');
});

test('maps the saved look and its requests to the receipt outcome', () => {
	const scope = 'paid:1';
	const recorded = (source: Provenance) => source.requestHash === 'sha256:call-1';
	const saved = character(look([{ requestHash: 'sha256:call-1' }]));
	const outcome = (record: unknown, states: string[], { running = false, ended = false } = {}) =>
		stowOutcome(
			record as Parameters<typeof stowOutcome>[0],
			'sword',
			states.map((state) => job(scope, state)),
			running,
			ended,
			recorded
		);
	expect(outcome(saved, ['done', 'failed'])).toBe('saved');
	// An earlier look, or one a later redraw replaced, is not this start's.
	expect(outcome(character(look([{ requestHash: 'sha256:older' }])), ['done'])).toBe('stopped');
	expect(
		outcome(character(look([{ requestHash: 'sha256:call-1', replaced: true }])), ['done'])
	).toBe('stopped');
	expect(outcome(character(), ['done'], { running: true })).toBeUndefined();
	expect(outcome(character(), ['running'])).toBeUndefined();
	expect(outcome(character(), ['failed', 'failed'])).toBe('failed');
	expect(outcome(character(), ['canceled'])).toBe('canceled');
	// A lost request may have been charged: the shared rules report it unknown.
	expect(outcome(character(), ['done', 'lost'])).toBeUndefined();
	// Nothing sent: failed once the start has ended, undecided before.
	expect(outcome(character(), [])).toBeUndefined();
	expect(outcome(character(), [], { ended: true })).toBe('failed');
});
