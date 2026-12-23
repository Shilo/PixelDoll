import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { shopCandidateKey } from '../../src/lib/store/shop-batches.ts';
import type { JobRec } from '../../src/lib/pixellab/queue.ts';
import {
	answerApproval,
	subscribeApproval,
	type Approval
} from '../../src/studio/automation/paid/approval.ts';
import {
	paidActivity,
	paidBudget,
	paidTools,
	revokePaidSession
} from '../../src/studio/automation/paid/index.ts';

const fixture = vi.hoisted(() => ({
	records: new Map<string, unknown>(),
	jobs: [] as Partial<JobRec>[],
	listeners: new Set<(snapshot: unknown) => void>(),
	app: { key: 'fake-credential', keyRejected: false, balance: null },
	choices: vi.fn(),
	startVariations: vi.fn(),
	finishQuote: vi.fn(),
	finish: vi.fn(),
	batches: [] as unknown[],
	postInvoked: true,
	authorize: vi.fn(),
	reference: vi.fn(),
	readReference: vi.fn(),
	keyRevision: 0,
	opening: '',
	characterId: 'rig-fixture'
}));
const { characterId } = fixture;
const quoted = {
	model: 'automatic',
	endpoint: '/edit-image-pro-flash',
	gens: 3,
	tier: 1,
	key: 'rest/south/0',
	count: 3,
	counts: [3, 6],
	version: 'v1',
	size: { w: 48, h: 40 }
};
/** What a model offers: no route makes one look. */
const offers = (counts: number[], extra: Record<string, unknown> = {}) =>
	counts.map((count) => ({ ...quoted, count, counts, ...extra }));

vi.mock('../../src/lib/app.svelte.ts', () => ({
	app: fixture.app,
	getKeyRevision: () => fixture.keyRevision
}));
vi.mock('../../src/lib/pixellab/queue.ts', () => ({
	authorizePaidScope: fixture.authorize,
	live: (job?: { state: string }) => job?.state === 'running' || job?.state === 'queued',
	queue: {
		key: fixture.app.key,
		role: 'leader',
		snapshot: () => ({ jobs: fixture.jobs }),
		subscribe: (listener: (snapshot: unknown) => void) => {
			fixture.listeners.add(listener);
			listener({});
			return () => fixture.listeners.delete(listener);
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
	doc: { id: fixture.characterId, variants: {} },
	openingProjectId: () => fixture.opening,
	creates: [],
	gens: [],
	moving: {}
}));
vi.mock('../../src/lib/items/slots.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../src/lib/items/slots.ts')>()),
	requireSlot: (_: unknown, slot: string) => ({ class: slot === 'body' ? 'base' : 'wear' })
}));
vi.mock('../../src/lib/image/reference.ts', () => ({ readReference: fixture.readReference }));
vi.mock('../../src/studio/model.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../src/studio/model.ts')>()),
	itemNameFrom: (text: string) => text.slice(0, 8)
}));
vi.mock('../../src/studio/itemVariations.svelte.ts', () => ({
	itemVariationChoices: fixture.choices,
	pickItemVariation: (choices: { count: number }[], count?: number) =>
		choices.find((choice) => choice.count === count) ?? choices[0],
	previewScope: ({ count }: { count: number }) => [`Pro Flash (${count} looks)`],
	startItemVariations: fixture.startVariations,
	itemVariationFinishQuote: fixture.finishQuote,
	finishItemVariation: fixture.finish,
	itemVariationBatches: () => fixture.batches,
	FINISH_SENT_BEFORE_BACKUP: 'May already be charged.'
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
		equipmentReference: fixture.reference,
		characterTarget: async (args: { characterId?: string }) => ({
			id: args.characterId,
			rec: { manifest: { name: 'Ranger', slots: [{ id: 'head', label: 'Hats' }] } },
			project: { manifest: { materials: [], items: [] }, images: new Map() }
		})
	};
});

const offer = { name: 'Hood', gens: 4, frames: 8, tier: 1, signature: 'sig-1' };

const signal = () => new AbortController().signal;
const args = { characterId, slot: 'head', prompt: 'A brown hood' };
/** Starts with the quote of a matching dry run unless the call is a dry run or names its own quote. */
async function tryOn(
	extra: Record<string, unknown> = {},
	requestId = '00000000-0000-4000-8000-000000000101'
) {
	const input: Record<string, unknown> = { requestId, ...args, ...extra };
	if (input.dryRun !== true && !('expectedQuote' in input)) {
		const dry = { ...input, dryRun: true };
		const { data } = await paidTools.create_try_on_looks(dry, signal(), 'client-a');
		input.expectedQuote = (data as { quote: string }).quote;
	}
	return paidTools.create_try_on_looks(input, signal(), 'client-a');
}
let visible: Approval | null;
let unsubscribe: () => void;

beforeEach(() => {
	fixture.keyRevision = 0;
	fixture.opening = '';
	fixture.records.clear();
	fixture.jobs = [];
	fixture.listeners.clear();
	fixture.choices.mockReset().mockReturnValue(offers([3, 6]));
	fixture.startVariations.mockReset().mockResolvedValue(true);
	fixture.finishQuote.mockReset().mockResolvedValue(offer);
	fixture.finish.mockReset().mockResolvedValue(true);
	fixture.batches = [
		{
			id: 'batch-1',
			slot: 'head',
			candidates: [{ id: 'cand-1', name: 'Hood 2', phase: 'preview' }]
		}
	];
	fixture.authorize
		.mockReset()
		.mockImplementation(() => () => ({ postInvoked: fixture.postInvoked }));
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
	await paidTools.request_budget({ generations, purpose: 'Try on a hood' }, signal(), 'client-a');
	answerApproval(visible!.id, true);
	await vi.waitFor(async () =>
		expect((await paidActivity('client-a')).budget).toMatchObject({ active: true })
	);
}

test('a dry run quotes the Studio preview and never reaches the send', async () => {
	const result = await tryOn({ dryRun: true });
	expect(result.data).toMatchObject({
		started: false,
		dryRun: true,
		slot: 'head',
		endpoint: '/edit-image-pro-flash',
		generations: 3,
		maxGenerations: 3,
		minimumTier: 1,
		modelGuidance: {
			resolvedModel: 'Pro Flash',
			selection: {
				eligible: true,
				default: { source: 'automatic' },
				summary: expect.stringMatching(/^Pro Flash for 3 Try On looks in the head category\. /)
			},
			dryRun: { submitsGeneration: false, remoteVerification: null }
		}
	});
	expect(fixture.choices).toHaveBeenCalledWith('head', false, 'automatic');
	expect(fixture.startVariations).not.toHaveBeenCalled();
	expect(fixture.records.size).toBe(0);
});

test('a multi-look dry run only prices models that can draw the requested count', async () => {
	fixture.choices.mockImplementation((_slot, _reference, model) =>
		model === 'automatic'
			? offers([3, 16], { model, endpoint: '/inpaint-v3' })
			: model === 'pro'
				? offers([3, 9], { model, endpoint: '/edit-animation-v2' })
				: []
	);
	const result = await tryOn({ dryRun: true, count: 16 });
	expect(result.data).toMatchObject({
		modelGuidance: {
			resolvedModel: 'Inpaint V3',
			options: expect.arrayContaining([
				expect.objectContaining({
					id: 'automatic',
					counts: [3, 16],
					eligible: true,
					generations: 3,
					retry: { ...args, count: 16, model: 'automatic', dryRun: true }
				}),
				expect.objectContaining({
					id: 'pro',
					counts: [3, 9],
					eligible: false,
					tradeoff: 'Looks can resemble each other.',
					ineligibleReason: 'Pro cannot draw 16 looks here. It supports 3, 9.'
				}),
				expect.objectContaining({ id: 'pro-flash', counts: [], eligible: false })
			]),
			selection: {
				eligible: true,
				resolvedModels: ['Inpaint V3'],
				default: { source: 'automatic' },
				fit: { slot: 'head', count: 16 }
			}
		}
	});
	const { options } = (
		result.data as {
			modelGuidance: { options: { id: string; generations?: number }[] };
		}
	).modelGuidance;
	expect(
		options.filter(({ generations }) => generations !== undefined).map(({ id }) => id)
	).toEqual(['automatic']);
	const correction = {
		model: 'automatic',
		count: 16,
		retry: { ...args, model: 'automatic', count: 16, dryRun: true }
	};
	const wrong = await tryOn({ dryRun: true, model: 'pro', count: 16 });
	expect(wrong.data).toMatchObject({
		started: false,
		dryRun: true,
		eligible: false,
		reason: 'Pro cannot draw 16 looks here. It supports 3, 9.',
		correction,
		modelGuidance: {
			selection: { eligible: false, default: { source: 'explicit' }, correction },
			dryRun: { submitsGeneration: false, remoteVerification: null }
		}
	});
	// A real start with the same choice refuses before any approval or send, with the same correction.
	const start = await tryOn(
		{ model: 'pro', count: 16, expectedQuote: 'f'.repeat(64) },
		'00000000-0000-4000-8000-000000000105'
	);
	expect(start.data).toMatchObject({ started: false, eligible: false, correction });
	expect(fixture.startVariations).not.toHaveBeenCalled();
	expect(fixture.records.size).toBe(0);
});

test('a count no model can draw suggests the nearest count the chosen model supports', async () => {
	fixture.choices.mockImplementation((_slot, _reference, model) =>
		model === 'pro'
			? offers([3, 9], { model, endpoint: '/edit-animation-v2' })
			: model === 'automatic'
				? offers([3, 6], { model, endpoint: '/inpaint-v3' })
				: []
	);
	const result = await tryOn({ dryRun: true, count: 7 });
	expect(result.data).toMatchObject({
		eligible: false,
		correction: { model: 'automatic', count: 6 },
		modelGuidance: { selection: { default: { source: 'automatic' } } }
	});
	// One look is a single item, which create_item makes.
	expect((await tryOn({ dryRun: true, count: 1 })).data).toMatchObject({
		eligible: false,
		reason: 'Automatic cannot draw 1 look here. It supports 3, 6.',
		correction: {
			text: 'For one item, use create_item. For several looks, retry as a dry run with Automatic for 3 looks.',
			model: 'automatic',
			count: 3
		}
	});
});

test.each([
	['ZIP', { referenceZip: { fileName: 'hood.zip', archiveSha256: 'a'.repeat(64) } }],
	['saved item', { referenceItem: 'hat' }]
])('a reference %s is sized to the look, priced and bound into the quote', async (_, chosen) => {
	const file = new File([], 'reference.png', { type: 'image/png' });
	const max = { width: 48, height: 40 };
	fixture.reference.mockResolvedValue({ file, source: 'hat' });
	fixture.readReference.mockResolvedValue({ base64: 'png', width: 30, height: 40 });
	const plain = await tryOn({ dryRun: true });
	const result = await tryOn({ dryRun: true, ...chosen });
	const [given, , size] = fixture.reference.mock.lastCall!;
	expect(given).toMatchObject(chosen);
	expect(size).toEqual(max);
	expect(fixture.readReference).toHaveBeenCalledWith(file, max, false);
	expect(fixture.choices).toHaveBeenCalledWith('head', true, 'automatic');
	expect(result.data).toMatchObject({ reference: { source: 'hat', width: 30, height: 40 } });
	expect((result.data as { quote: string }).quote).not.toBe(
		(plain.data as { quote: string }).quote
	);
	await approve();
	await tryOn(chosen);
	expect(fixture.startVariations.mock.calls[0][0]).toMatchObject({
		reference: { base64: 'png', width: 30, height: 40 }
	});
});

test.each(['character', 'account'])(
	'Try On refuses a quote when the %s changes while reading artwork',
	async (change) => {
		fixture.reference.mockImplementationOnce(async () => {
			if (change === 'character') fixture.opening = 'other-character';
			else fixture.keyRevision++;
			return { file: new File([], 'reference.png', { type: 'image/png' }), source: 'zip' };
		});
		fixture.readReference.mockResolvedValueOnce({ base64: 'png', width: 30, height: 40 });
		const referenceZip = { fileName: 'hood.zip', archiveSha256: 'a'.repeat(64) };
		await expect(tryOn({ dryRun: true, referenceZip })).rejects.toMatchObject({ code: 'busy' });
		expect(fixture.startVariations).not.toHaveBeenCalled();
	}
);

test('base slots and unsupported counts are refused before any price is offered', async () => {
	await expect(tryOn({ dryRun: true, slot: 'body' })).rejects.toThrow(
		/No slot "body"\. Slots: .*head/
	);
	await expect(tryOn({ dryRun: true, count: 1.5 })).rejects.toThrow(/whole number/);
	await expect(tryOn({ dryRun: true, model: 'legacy' })).rejects.toThrow(/supported Try On model/);
	fixture.choices.mockReturnValue([]);
	await expect(tryOn({ dryRun: true, count: 9 })).rejects.toMatchObject({ code: 'unsupported' });
});

test('starting needs an approved grant and does not send without one', async () => {
	await expect(tryOn()).resolves.toMatchObject({
		data: { started: false, outcome: 'waiting_approval' }
	});
	expect(fixture.startVariations).not.toHaveBeenCalled();
	expect(fixture.records.size).toBe(1);
	expect(answerApproval(visible!.id, false)).toBe(true);
});

test.each([false, true])('keeps Try On receipts (trashed first: %s)', async (trashed) => {
	await approve();
	let scope = '';
	fixture.startVariations.mockImplementationOnce(
		async (_input, _quote, _admitted, _prep, automation) => {
			scope = automation.activityScope;
			// The durable receipt exists before the request can be sent.
			expect(fixture.records.size).toBe(1);
			fixture.jobs = [{ activityScope: scope, state: 'running', method: 'POST', gens: 3 }];
			return true;
		}
	);
	const result = await tryOn();
	expect(result.data).toMatchObject({ started: true, kind: 'variation', maxGenerations: 3 });
	expect(scope).toMatch(/^paid:/);
	expect(fixture.authorize).toHaveBeenCalledWith(
		scope,
		expect.any(Function),
		undefined,
		expect.objectContaining({ clientName: 'AI app', maximum: expect.any(Number) })
	);
	const [, quote, , , automation] = fixture.startVariations.mock.calls[0];
	expect(quote).toEqual(quoted);
	expect(automation).toEqual({
		activityScope: scope,
		characterId,
		batchId: expect.any(String)
	});
	expect(result.data).toMatchObject({ batchId: automation!.batchId });
	expect(fixture.startVariations.mock.calls[0][0]).toMatchObject({
		slot: 'head',
		prompt: 'A brown hood',
		count: 3,
		model: 'automatic'
	});
	await vi.waitFor(() => expect(fixture.listeners.size).toBe(1));

	fixture.jobs = [
		{ activityScope: scope, state: 'done', method: 'POST', gens: 3, jobs: [], requestHash: 'h' }
	];
	fixture.records.set(characterId, {
		manifest: { items: [], rig: {} },
		itemVariations: { [automation!.batchId]: {} }
	});
	for (const listener of fixture.listeners) listener({});
	await vi.waitFor(async () =>
		expect(
			(await paidActivity('client-a')).agentWork.find(
				(row) => (row as { kind?: string }).kind === 'variation'
			)
		).toMatchObject({
			kind: 'variation',
			outcome: 'review',
			reportedGenerations: 3
		})
	);
	if (trashed) {
		fixture.records.set(characterId, { manifest: { items: [], rig: {} } });
		expect(await tryOn()).toMatchObject({ data: { repeated: true, outcome: 'discarded' } });
		fixture.jobs = [];
		fixture.records.set(characterId, {
			manifest: { items: [], rig: {} },
			itemVariations: { [automation!.batchId]: { accepted: [] } }
		});
		expect(await tryOn()).toMatchObject({
			data: { repeated: true, outcome: 'review', reportedGenerations: 3 }
		});
		expect(await tryOn()).toMatchObject({ data: { repeated: true, outcome: 'review' } });
	}
	// Keeping the final candidate consumes the batch and saves the same candidate ID in the Wardrobe.
	fixture.records.set(characterId, {
		manifest: { items: [{ id: shopCandidateKey(automation!.batchId, 0) }], rig: {} }
	});
	expect(await tryOn()).toMatchObject({
		data: { repeated: true, outcome: 'saved', reportedGenerations: 3 }
	});
	expect(fixture.startVariations).toHaveBeenCalledOnce();
});

test('a replayed request returns its receipt and cannot buy again', async () => {
	await approve();
	await tryOn();
	await vi.waitFor(() => expect(fixture.startVariations).toHaveBeenCalledTimes(1));
	expect(await tryOn()).toMatchObject({ data: { repeated: true, kind: 'variation' } });
	expect(fixture.startVariations).toHaveBeenCalledTimes(1);
});

const finishArgs = { characterId, batchId: 'batch-1', candidateId: 'cand-1' };
const finishTool = (extra = {}, requestId = '00000000-0000-4000-8000-000000000102') =>
	paidTools.finish_try_on_look({ requestId, ...finishArgs, ...extra }, signal(), 'client-a');

test('one-time Try On approvals name the preview or exact candidate and the resolved slot', async () => {
	vi.stubGlobal('document', { modelContext: { registerTool: vi.fn() } });
	vi.stubGlobal('sessionStorage', { getItem: () => '1' });
	const session = 'webmcp:tab-fixture';
	const named = { ...args, name: 'Hood' };
	const previewQuote = (
		(await paidTools.create_try_on_looks({ ...named, dryRun: true }, signal(), session)).data as {
			quote: string;
		}
	).quote;
	const preview = paidTools.create_try_on_looks(
		{ ...named, expectedQuote: previewQuote, requestId: crypto.randomUUID() },
		signal(),
		session
	);
	await vi.waitFor(() =>
		expect(visible).toMatchObject({
			singleUse: true,
			generations: 3,
			purpose: {
				key: 'desktop.generationPurpose.variation',
				vars: { character: 'Ranger', item: 'Hood', slot: 'Hats' }
			}
		})
	);
	answerApproval(visible!.id, false);
	await expect(preview).rejects.toMatchObject({ code: 'canceled' });

	const dry = (await finishTool({ dryRun: true })).data as { quote: string };
	const finish = paidTools.finish_try_on_look(
		{ ...finishArgs, expectedQuote: dry.quote, requestId: crypto.randomUUID() },
		signal(),
		session
	);
	await vi.waitFor(() =>
		expect(visible).toMatchObject({
			singleUse: true,
			generations: 4,
			purpose: {
				key: 'desktop.generationPurpose.finishVariation',
				vars: { character: 'Ranger', candidate: 'Hood 2', slot: 'Hats' }
			}
		})
	);
	answerApproval(visible!.id, false);
	await expect(finish).rejects.toMatchObject({ code: 'canceled' });
	expect(fixture.startVariations).not.toHaveBeenCalled();
	expect(fixture.finish).not.toHaveBeenCalled();
});

test('a finish dry run quotes the look and reports the quote to approve', async () => {
	const result = await finishTool({ dryRun: true });
	expect(result.data).toMatchObject({
		dryRun: true,
		quote: expect.stringMatching(/^[0-9a-f]{64}$/),
		generations: 4,
		maxGenerations: 4,
		batchId: 'batch-1'
	});
	expect(fixture.finish).not.toHaveBeenCalled();
});

test('a finish enforces a supplied cap and quote, and a free look is refused', async () => {
	await approve();
	const dry = (await finishTool({ dryRun: true })).data as { quote: string };
	await expect(
		finishTool({ maxGenerations: 3 }, '00000000-0000-4000-8000-000000000103')
	).resolves.toMatchObject({
		data: { started: false, status: 'price_above_cap', maxGenerations: 4 }
	});
	await expect(
		finishTool({ expectedQuote: 'old' }, '00000000-0000-4000-8000-000000000104')
	).resolves.toMatchObject({
		data: { started: false, status: 'quote_changed', quote: dry.quote, nextAction: /new quote/ }
	});
	expect(await paidBudget('client-a')).toMatchObject({ remaining: 5 });
	expect(fixture.records.size).toBe(0);
	fixture.finishQuote.mockResolvedValue({ ...offer, gens: 0 });
	await expect(finishTool({ dryRun: true })).rejects.toThrow(/accept_try_on_look/);
	fixture.batches = [{ id: 'batch-1', candidates: [{ id: 'cand-1', phase: 'complete' }] }];
	await expect(finishTool({ dryRun: true })).rejects.toMatchObject({ code: 'unsupported' });
	expect(fixture.finish).not.toHaveBeenCalled();
});

test('a finish requested before its backup needs the reviewed quote and accepted warning, even with a budget', async () => {
	await approve();
	fixture.finishQuote.mockResolvedValue({ ...offer, sentBeforeBackup: true });
	const dry = (await finishTool({ dryRun: true })).data as { quote: string; warnings: string[] };
	expect(dry.warnings).toEqual(['May already be charged.']);
	for (const [extra, requestId] of [
		[{}, '00000000-0000-4000-8000-000000000111'],
		[{ acceptWarnings: true }, '00000000-0000-4000-8000-000000000112'],
		[{ expectedQuote: dry.quote }, '00000000-0000-4000-8000-000000000113']
	] as const)
		await expect(finishTool(extra, requestId)).resolves.toMatchObject({
			data: { started: false, status: 'warnings_required' }
		});
	expect(fixture.finish).not.toHaveBeenCalled();
	expect(fixture.records.size).toBe(0);
	await expect(
		finishTool(
			{ expectedQuote: dry.quote, acceptWarnings: true },
			'00000000-0000-4000-8000-000000000114'
		)
	).resolves.toMatchObject({ data: { started: true, kind: 'variationFinish' } });
	await vi.waitFor(() => expect(fixture.finish).toHaveBeenCalled());
});

test('a fresh preview approval names the selected model and count', async () => {
	await tryOn({ expectedQuote: undefined });
	await vi.waitFor(() => expect(visible?.details).toEqual(['Pro Flash (3 looks)']));
	answerApproval(visible!.id, false);
	await vi.waitFor(() => expect(visible).toBeNull());
});

test('a fresh finish approval shows the previously charged warning', async () => {
	fixture.finishQuote.mockResolvedValue({ ...offer, sentBeforeBackup: true });
	const dry = (await finishTool({ dryRun: true })).data as { quote: string };
	await finishTool({ expectedQuote: dry.quote, acceptWarnings: true });
	await vi.waitFor(() =>
		expect(visible?.details).toMatchObject([{ key: 'itemDrafts.finishSentBeforeBackup' }])
	);
	answerApproval(visible!.id, false);
	expect(fixture.finish).not.toHaveBeenCalled();
});

test('an approved finish sends under its exact paid scope and records the outcome', async () => {
	await approve();
	let scope = '';
	fixture.finish.mockImplementationOnce(async (_b, _c, _offer, _admitted, automation) => {
		scope = automation.activityScope;
		fixture.jobs = [{ activityScope: scope, state: 'running', method: 'POST', gens: 4 }];
		return true;
	});
	const quoted = (await finishTool({ dryRun: true })).data as { quote: string };
	const result = await finishTool({ expectedQuote: quoted.quote });
	expect(result.data).toMatchObject({
		started: true,
		kind: 'variationFinish'
	});
	await vi.waitFor(() => expect(fixture.finish).toHaveBeenCalled());
	expect(fixture.finish.mock.calls[0].slice(0, 3)).toEqual(['batch-1', 'cand-1', offer]);
	expect(scope).toMatch(/^paid:/);
	await vi.waitFor(() => expect(fixture.listeners.size).toBe(1));
	const first = {
		id: 'draw-first',
		activityScope: scope,
		state: 'done',
		method: 'POST',
		gens: 2,
		jobs: [],
		requestHash: 'h'
	} as const;
	fixture.jobs = [{ ...first, jobs: [] }];
	const draft = {
		activityScope: scope,
		spec: { anims: ['rest'], dirs: ['south', 'north'] },
		calls: [
			{ recId: 'preview', cells: ['rest/south/0'] },
			{ recId: first.id, cells: ['rest/south/0'] },
			{ recId: '', cells: ['rest/north/0'] }
		]
	};
	fixture.records.set(characterId, {
		manifest: { items: [], rig: {} },
		itemVariations: { 'batch-1': { finishes: { 'cand-1': { draft } } } }
	});
	const finishReceipt = async () =>
		(await paidActivity('client-a')).agentWork.find(
			(row) => (row as { kind?: string }).kind === 'variationFinish'
		);
	expect(await finishReceipt()).toMatchObject({ outcome: 'running', reportedGenerations: 2 });
	fixture.jobs.push({ ...first, id: 'draw-second', jobs: [], requestHash: 'second' });
	draft.calls[2].recId = 'draw-second';
	for (const listener of fixture.listeners) listener({});
	await vi.waitFor(async () =>
		expect(await finishReceipt()).toMatchObject({ outcome: 'review', reportedGenerations: 4 })
	);
});

test('a preview that never creates a request does not hold its approval open', async () => {
	await approve();
	await tryOn();
	await vi.waitFor(async () =>
		expect(
			(await paidActivity('client-a')).agentWork.find(
				(row) => (row as { kind?: string }).kind === 'variation'
			)
		).toMatchObject({ outcome: 'stopped' })
	);
});
