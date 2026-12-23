import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { JobRec } from '../../src/lib/pixellab/queue.ts';
import { LocalizedError } from '../../src/lib/message.ts';
import {
	answerApproval,
	subscribeApproval,
	type Approval
} from '../../src/studio/automation/paid/approval.ts';
import {
	appearanceOutcome,
	appearanceTools
} from '../../src/studio/automation/paid/appearancePlans.ts';
import {
	paidActivity,
	paidTools,
	revokePaidSession
} from '../../src/studio/automation/paid/index.ts';

const fixture = vi.hoisted(() => ({
	records: new Map<string, unknown>(),
	jobs: [] as Partial<JobRec>[],
	app: { key: 'fake-credential', keyRejected: false, balance: null },
	quote: vi.fn(),
	generate: vi.fn(),
	load: vi.fn(),
	read: vi.fn(),
	save: vi.fn(),
	discard: vi.fn(),
	referenceFromZip: vi.fn(),
	authorize: vi.fn(),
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
	refreshProjects: async () => true,
	syncStoredProject: vi.fn(),
	creates: [],
	gens: [],
	moving: {}
}));
vi.mock('../../src/studio/automation/activity.ts', () => ({ ready: async () => {} }));
vi.mock('../../src/studio/automation/evidence.ts', () => ({
	planEvidence: (sheets: { label: string; rows: unknown[] }[]) =>
		sheets.map(({ label, rows }) => ({
			meta: { label, width: 8, height: 8, scale: 4, rows: rows.length },
			spec: {}
		}))
}));
vi.mock('whisper-i18n/svelte', () => ({
	t: (key: string) => (key === 'appearance.editedSuffix' ? '(edited)' : key)
}));
vi.mock('../../src/studio/appearanceEdit.ts', () => ({
	quoteAppearance: fixture.quote,
	generateAppearance: fixture.generate,
	loadAppearance: fixture.load,
	readAppearance: fixture.read,
	saveAppearance: fixture.save,
	discardAppearance: fixture.discard
}));
vi.mock('../../src/studio/appearanceStatus.ts', () => ({
	// Studio's rule: one POST per planned batch, under the attempt's scope.
	appearanceReceipts: (attempt: { scope: string }, ledger: JobRec[]) =>
		ledger
			.filter((record) => record.activityScope === attempt.scope && record.method === 'POST')
			.map((record) => ({ record }))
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
			rec: { manifest: { name: 'Ranger', rig: { animations: [{ id: 'attack' }] } } },
			project: {}
		})
	};
});

const facings = ['south', 'east', 'north'];
const image = { w: 2, h: 2, data: new Uint8ClampedArray(16) };
const source = {
	name: 'Ranger',
	clip: 'default',
	cell: 0,
	size: { width: 64, height: 64 },
	version: 'source-1',
	views: facings.map((direction) => ({ direction, image, hash: `old-${direction}` }))
};
/** Studio's quote for each model: Pro and Pro Flash in one request, Pixen split in two. */
function quoted(model: string) {
	const split = model === 'pixen';
	return {
		kind: 'ready',
		endpoint: model === 'pro' ? '/edit-animation-v2' : `/edit-image-${model}`,
		batches: split
			? [{ facingIds: ['south'] }, { facingIds: ['east', 'north'] }]
			: [{ facingIds: facings }],
		cost: {
			kind: 'fixed',
			minGenerations: model === 'pro' ? 20 : 6,
			maxGenerations: model === 'pro' ? 20 : 6
		}
	};
}
const review = (hashes = ['new-south']) => ({
	views: hashes.map((hash) => ({ direction: 'south', image, hash })),
	records: [],
	running: false,
	complete: false
});

const signal = () => new AbortController().signal;
const args = { characterId };
async function edit(
	extra: Record<string, unknown> = {},
	requestId = 'f5c8a3b2-6d4e-4f1a-9b7c-2e3d4c5b6a71'
) {
	const input: Record<string, unknown> = { requestId, ...args, ...extra };
	if (input.dryRun !== true && !('expectedQuote' in input)) {
		const { data } = await paidTools.edit_appearance(
			{ ...input, dryRun: true },
			signal(),
			'client-a'
		);
		input.expectedQuote = (data as { quote: string }).quote;
	}
	return paidTools.edit_appearance(input, signal(), 'client-a');
}
let visible: Approval | null;
let unsubscribe: () => void;

beforeEach(() => {
	fixture.records.clear();
	fixture.jobs = [];
	fixture.quote
		.mockReset()
		.mockImplementation(async (_source: unknown, model: string) => quoted(model));
	fixture.load.mockReset().mockResolvedValue({ source, attempt: undefined });
	fixture.generate.mockReset().mockResolvedValue(undefined);
	fixture.read.mockReset().mockResolvedValue(review());
	fixture.save.mockReset().mockResolvedValue('rig-attempt-1');
	fixture.discard.mockReset().mockResolvedValue(undefined);
	fixture.authorize
		.mockReset()
		.mockImplementation(() => () => ({ postInvoked: true, postCount: 1 }));
	vi.stubGlobal('window', Object.assign({}, { top: undefined }));
	Object.assign(window, { top: window });
	unsubscribe = subscribeApproval((approval) => (visible = approval));
});
afterEach(() => {
	revokePaidSession('client-a');
	unsubscribe();
	vi.unstubAllGlobals();
});

async function approve(generations = 50) {
	await paidTools.request_budget({ generations, purpose: 'Underwear base' }, signal(), 'client-a');
	answerApproval(visible!.id, true);
	await vi.waitFor(async () =>
		expect((await paidActivity('client-a')).budget).toMatchObject({ active: true })
	);
}

test('a dry run prices each model with Studio’s quote, including one that needs several requests', async () => {
	const { data } = await edit({ dryRun: true });
	expect(data).toMatchObject({
		started: false,
		dryRun: true,
		choice: 'underwear',
		model: 'pro',
		endpoint: '/edit-animation-v2',
		directions: facings,
		maxGenerations: 20,
		quote: expect.stringMatching(/^[0-9a-f]{64}$/),
		requestId: expect.any(String),
		modelGuidance: {
			choice: { id: 'pro', model: 'Pro' },
			selection: { eligible: true, default: { source: 'appearance' } },
			options: [
				expect.objectContaining({ id: 'pro', default: true, eligible: true, generations: 20 }),
				expect.objectContaining({ id: 'pro-flash', eligible: true, generations: 6 }),
				expect.objectContaining({ id: 'pixen', eligible: true, generations: 6 })
			]
		}
	});
	expect((data as { modelGuidance: object }).modelGuidance).not.toHaveProperty('studioOnly');
	expect(fixture.generate).not.toHaveBeenCalled();
	expect(fixture.records.size).toBe(0);

	// Its two requests are bought under one quote that reserves the maximum.
	const pixen = await edit({ dryRun: true, model: 'pixen' });
	expect(pixen.data).toMatchObject({ model: 'pixen', requests: 2, maxGenerations: 6 });
	await approve();
	const start = await edit({ model: 'pixen' });
	expect(start.data).toMatchObject({ started: true, requests: 2, maxGenerations: 6 });
	await vi.waitFor(() => expect(fixture.generate).toHaveBeenCalledTimes(1));
	expect(fixture.generate.mock.calls[0][2]).toEqual(quoted('pixen'));
});

test('sourceClipId edits from that Move and refuses one without the artwork', async () => {
	fixture.load.mockResolvedValue({ source: { ...source, clip: 'attack' }, attempt: undefined });
	const { data } = await edit({ dryRun: true, sourceClipId: 'attack' });
	expect(fixture.load).toHaveBeenCalledWith({ projectId: characterId, clip: 'attack' });
	expect(data).toMatchObject({ modelGuidance: { selection: { fit: { clipId: 'attack' } } } });

	// Studio falls back to another clip when the chosen one lacks views: an agent is told instead.
	fixture.load.mockResolvedValue({ source, attempt: undefined });
	await expect(edit({ dryRun: true, sourceClipId: 'attack' })).rejects.toMatchObject({
		code: 'invalid'
	});
	await expect(edit({ dryRun: true, sourceClipId: 'jump' })).rejects.toMatchObject({
		code: 'not_found'
	});
	expect(fixture.generate).not.toHaveBeenCalled();
});

test('refuses inputs Studio’s form cannot make and a source that waits for review', async () => {
	await expect(edit({ dryRun: true, choice: 'custom' })).rejects.toThrow(/Describe the change/);
	await expect(edit({ dryRun: true, prompt: 'red shirt' })).rejects.toThrow(
		/only for choice custom/
	);
	await expect(edit({ dryRun: true, model: 'legacy' })).rejects.toThrow(/Choose a model/);
	await expect(edit({ dryRun: true, choice: 'custom', prompt: 'x'.repeat(2000) })).rejects.toThrow(
		/takes up to \d+ characters/
	);
	fixture.load.mockResolvedValue({ source: null, attempt: undefined });
	await expect(edit({ dryRun: true })).rejects.toMatchObject({ code: 'unsupported' });
	fixture.load.mockResolvedValue({ source, attempt: { id: 'a' } });
	await expect(edit({ dryRun: true })).rejects.toThrow(/already waits for review/);
	fixture.load.mockRejectedValue(new LocalizedError('No artwork.', 'appearance.unavailable'));
	await expect(edit({ dryRun: true })).rejects.toMatchObject({ code: 'unsupported' });

	// A reference needs Pro, as in Studio: another model is ineligible with a correction.
	fixture.load.mockResolvedValue({ source, attempt: undefined });
	const reference = { base64: 'cG5n', width: 32, height: 32 };
	fixture.referenceFromZip.mockReset().mockResolvedValue(reference);
	const referenceZip = { fileName: 'look.zip', archiveSha256: 'a'.repeat(64) };
	const flash = await edit({
		dryRun: true,
		choice: 'custom',
		prompt: 'leather armor',
		referenceZip,
		model: 'pro-flash'
	});
	expect(flash.data).toMatchObject({
		eligible: false,
		reason: expect.stringMatching(/no reference image/),
		correction: { model: 'pro' }
	});
	expect(fixture.quote).toHaveBeenCalledWith(source, 'pro', reference);
	expect(fixture.quote).not.toHaveBeenCalledWith(source, 'pro-flash', reference);
});

test('a start buys the edit under its receipt, replays a repeat, and reads review from Studio’s attempt', async () => {
	await approve();
	let finish!: () => void;
	fixture.generate.mockImplementation(async (...call: unknown[]) => {
		await (call[7] as (attempt: { id: string }) => Promise<void>)({ id: 'attempt-1' });
		await new Promise<void>((resolve) => (finish = resolve));
	});
	const first = await edit();
	expect(first.data).toMatchObject({ started: true, kind: 'appearance', maxGenerations: 20 });
	const { activityId } = first.data as { activityId: string };
	await vi.waitFor(() => expect(fixture.generate).toHaveBeenCalledTimes(1));
	expect(fixture.generate.mock.calls[0]).toEqual([
		{ projectId: characterId },
		source,
		quoted('pro'),
		'pro',
		'underwear',
		expect.stringMatching(/plain white underwear/),
		'Plain white underwear',
		expect.any(Function),
		undefined,
		activityId
	]);
	expect(fixture.authorize).toHaveBeenCalledWith(
		activityId,
		expect.any(Function),
		undefined,
		expect.objectContaining({ clientName: 'AI app', maximum: expect.any(Number) })
	);

	const again = await edit();
	expect(again.data).toMatchObject({ activityId, repeated: true });
	expect(fixture.generate).toHaveBeenCalledTimes(1);

	fixture.records.set(characterId, {
		manifest: { items: [], rig: {} },
		appearanceEdits: {
			'': { id: 'attempt-1', scope: activityId, target: { projectId: characterId } }
		}
	});
	fixture.jobs = [
		{
			activityScope: activityId,
			method: 'POST',
			state: 'done',
			gens: 20,
			jobs: [{ results: [{}] }] as JobRec['jobs']
		}
	];
	finish();
	await vi.waitFor(async () =>
		expect((await paidActivity('client-a', [activityId])).agentWork).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ activityId, kind: 'appearance', outcome: 'review' })
			])
		)
	);
});

test('the quote binds Studio’s plan, so a changed source returns quote_changed', async () => {
	const { data: dry } = await edit({ dryRun: true });
	await approve();
	fixture.load.mockResolvedValue({
		source: { ...source, version: 'source-2' },
		attempt: undefined
	});
	const { data } = await edit({ expectedQuote: (dry as { quote: string }).quote });
	expect(data).toMatchObject({ started: false, status: 'quote_changed' });
	expect(fixture.generate).not.toHaveBeenCalled();
});

test('review and keep are bound to the reviewed views and to the connection that bought them', async () => {
	await approve();
	const { data } = await edit();
	const { activityId } = data as { activityId: string };
	const attempt = {
		id: 'attempt-1',
		scope: activityId,
		target: { projectId: characterId },
		sourceVersion: 'source-1',
		choice: 'underwear',
		model: 'pro',
		description: 'Plain white underwear'
	};
	fixture.load.mockResolvedValue({ source, attempt });

	const seen = await appearanceTools.review_appearance_edit(args, signal(), 'client-a');
	expect(seen.data).toMatchObject({
		characterId,
		savesAs: 'new character',
		editedDirections: ['south'],
		complete: false,
		keptOriginalDirections: ['east', 'north'],
		sourceChanged: false,
		canKeep: true,
		candidateId: expect.stringMatching(/^[0-9a-f]{64}$/),
		evidence: [expect.objectContaining({ rows: 3 })]
	});
	await expect(
		appearanceTools.review_appearance_edit(args, signal(), 'client-b')
	).rejects.toMatchObject({
		message: expect.stringMatching(/another connection started/)
	});
	const { candidateId } = seen.data as { candidateId: string };

	// Views that changed since the review cannot be kept with its candidateId.
	fixture.read.mockResolvedValue(review(['other']));
	await expect(
		appearanceTools.accept_or_delete_appearance_edit(
			{ ...args, decision: 'keep', candidateId },
			signal(),
			'client-a'
		)
	).rejects.toThrow(/review_appearance_edit first/);
	expect(fixture.save).not.toHaveBeenCalled();

	// An incomplete edit keeps the original art in the undrawn directions only when the agent accepts that.
	fixture.read.mockResolvedValue(review());
	await expect(
		appearanceTools.accept_or_delete_appearance_edit(
			{ ...args, decision: 'keep', candidateId },
			signal(),
			'client-a'
		)
	).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/acceptPartial/) });
	expect(fixture.save).not.toHaveBeenCalled();
	const kept = await appearanceTools.accept_or_delete_appearance_edit(
		{ ...args, decision: 'keep', candidateId, acceptPartial: true },
		signal(),
		'client-a'
	);
	expect(fixture.save).toHaveBeenCalledWith(attempt, review(), '(edited)');
	expect(kept.data).toEqual({
		outcome: 'saved',
		characterId: 'rig-attempt-1',
		sourceCharacterId: characterId
	});

	const discarded = await appearanceTools.accept_or_delete_appearance_edit(
		{ ...args, decision: 'delete' },
		signal(),
		'client-a'
	);
	expect(fixture.discard).toHaveBeenCalledWith(attempt);
	expect(discarded.data).toEqual({ characterId, outcome: 'discarded' });
});

test('maps Studio’s attempt and the saved copy to the receipt outcome', async () => {
	const scope = 'paid:1';
	const record = (withAttempt: boolean, items: string[] = []) =>
		({
			manifest: { items: items.map((id) => ({ id })) },
			appearanceEdits: withAttempt ? { '': { id: 'attempt-1', scope } } : {}
		}) as never;
	const job = (state: string, results = 1) =>
		[
			{
				activityScope: scope,
				method: 'POST',
				state,
				jobs: [{ results: Array(results).fill({}) }]
			}
		] as JobRec[];
	expect(await appearanceOutcome(record(true), scope, 'attempt-1', job('running'), false)).toBe(
		'running'
	);
	expect(await appearanceOutcome(record(true), scope, 'attempt-1', job('done'), true)).toBe(
		'running'
	);
	expect(await appearanceOutcome(record(true), scope, 'attempt-1', job('done'), false)).toBe(
		'review'
	);
	expect(await appearanceOutcome(record(true), scope, 'attempt-1', job('done', 0), false)).toBe(
		'failed'
	);
	expect(await appearanceOutcome(record(true), scope, 'attempt-1', job('failed'), false)).toBe(
		'failed'
	);
	// An item copy is saved on the same character under the attempt's id; a body copy is a new character.
	expect(await appearanceOutcome(record(false, ['attempt-1']), scope, 'attempt-1', [], false)).toBe(
		'saved'
	);
	fixture.records.set('rig-attempt-1', { creationSpec: 'appearance:attempt-1' });
	expect(await appearanceOutcome(record(false), scope, 'attempt-1', [], false)).toBe('saved');
	fixture.records.clear();
	expect(await appearanceOutcome(record(false), scope, 'attempt-1', [], false)).toBe('discarded');
	// No attempt was saved yet, or it is still starting: the shared rules decide.
	expect(await appearanceOutcome(record(false), scope, undefined, [], false)).toBeUndefined();
	expect(await appearanceOutcome(record(false), scope, 'attempt-1', [], true)).toBeUndefined();
});
