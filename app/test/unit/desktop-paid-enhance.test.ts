import { afterEach, assert, beforeEach, expect, test, vi } from 'vitest';
import { deferred } from './deferred.ts';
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
import { NotConnectedError } from '../../src/studio/automation/contract.ts';
import { presentResult } from '../../src/studio/automation/presentResult.ts';
import { shortenEnhancement } from '../../src/studio/promptEnhance.ts';

const fixture = vi.hoisted(() => ({
	records: new Map<string, unknown>(),
	enhanceSaveFailures: 0,
	beforePlan: undefined as (() => Promise<void>) | undefined,
	app: { key: 'fake-credential', keyRejected: false, balance: null },
	api: vi.fn()
}));

vi.mock('whisper-i18n/svelte', () => ({ t: (key: string) => key, formatNumber: String }));
vi.mock('../../src/lib/i18n.ts', () => ({
	displayMessage: (value: string | { key: string }) =>
		typeof value === 'string' ? value : value.key
}));
vi.mock('../../src/lib/app.svelte.ts', () => ({ app: fixture.app, getKeyRevision: () => 0 }));
vi.mock('../../src/lib/pixellab/client.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/pixellab/client.ts')>()),
	api: fixture.api
}));
vi.mock('../../src/lib/pixellab/queue.ts', () => ({
	authorizePaidScope: vi.fn(),
	live: () => false,
	queue: {
		key: fixture.app.key,
		role: 'leader',
		snapshot: () => ({ jobs: [] }),
		subscribe: () => () => {}
	}
}));
vi.mock('../../src/lib/store/db.ts', () => ({
	get: async (_store: string, key: string) => structuredClone(fixture.records.get(key)),
	update: async (_store: string, key: string, update: (value: unknown) => unknown) => {
		if (key === 'studio-enhance-receipts' && fixture.enhanceSaveFailures > 0) {
			fixture.enhanceSaveFailures--;
			throw new Error('Temporary receipt write failure');
		}
		const result = update(structuredClone(fixture.records.get(key)));
		fixture.records.set(key, structuredClone(result));
		return structuredClone(result);
	}
}));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	paidStudioReady: () => true,
	doc: { id: 'rig-fixture' },
	creates: [],
	gens: [],
	moving: { queued: [] },
	openingProjectId: () => undefined,
	moveWorkBlock: () => undefined
}));
vi.mock('../../src/studio/automation/paid/plans.ts', () => {
	const stub = () => ({ blocked: {} });
	return {
		characterPlan: stub,
		itemPlan: stub,
		movePlan: stub,
		importedMotionPlan: stub,
		equipmentPlan: stub
	};
});
// The per-kind inputs are covered in enhance-plan.test.ts; here one item plan exercises the paid contract.
vi.mock('../../src/studio/automation/paid/enhancePlan.ts', async (original) => ({
	...(await original<typeof import('../../src/studio/automation/paid/enhancePlan.ts')>()),
	enhancePlan: async (args: { kind: 'character' | 'item'; text: string }) => {
		await fixture.beforePlan?.();
		return {
			kind: args.kind,
			spec:
				args.kind === 'character'
					? { kind: 'character', input: { image_size: { width: 64, height: 64 } } }
					: { kind: 'item', width: 64, height: 64, view: 'low top-down' },
			text: args.text,
			outputLimit: 600,
			label: 'Enhance item prompt',
			accept: (enhanced: string) => enhanced,
			shorten: (returned: string) => shortenEnhancement(returned, 600, 600)
		};
	}
}));

const signal = () => new AbortController().signal;
const base = {
	kind: 'item',
	text: 'iron helmet',
	context: { characterId: 'rig-fixture', slot: 'head' }
};
const enhance = (args: Record<string, unknown>) =>
	paidTools.enhance_prompt(args, signal(), 'client-a');
async function quoted(args: Record<string, unknown> = base) {
	const { data } = await enhance({ ...args, dryRun: true });
	const { quote, requestId } = data as { quote: string; requestId: string };
	return { ...args, expectedQuote: quote, requestId };
}
let visible: Approval | null;
let unsubscribe: () => void;
async function approve(generations = 1) {
	await paidTools.request_budget({ generations, purpose: 'Enhance' }, signal(), 'client-a');
	answerApproval(visible!.id, true);
	await vi.waitFor(async () =>
		expect((await paidActivity('client-a')).budget).toMatchObject({ active: true })
	);
}
const remaining = async () =>
	((await paidActivity('client-a')).budget as { remaining: number }).remaining;

beforeEach(() => {
	fixture.records.clear();
	fixture.enhanceSaveFailures = 0;
	fixture.beforePlan = undefined;
	fixture.app.key = 'fake-credential';
	fixture.api
		.mockReset()
		.mockResolvedValue({ enhanced_prompt: 'A dented iron helmet with rivets' });
	vi.stubGlobal('window', Object.assign({}, { top: undefined }));
	Object.assign(window, { top: window });
	unsubscribe = subscribeApproval((approval) => (visible = approval));
});
afterEach(() => {
	revokePaidSession('client-a');
	revokePaidSession('client-b');
	vi.useRealTimers();
	unsubscribe();
	vi.unstubAllGlobals();
});

test('a dry run quotes the enhancer and its limits without calling PixelLab', async () => {
	const { data } = await enhance({ ...base, dryRun: true });
	expect(data).toMatchObject({
		started: false,
		dryRun: true,
		kind: 'item',
		endpoint: '/enhance-pixen-prompt',
		generations: 0.1,
		maxGenerations: 0.1,
		inputLimit: 2000,
		outputLimit: 600,
		usedFor: { tool: 'create_item', field: 'prompt' },
		quote: expect.stringMatching(/^[0-9a-f]{64}$/),
		requestId: expect.any(String)
	});
	expect(fixture.api).not.toHaveBeenCalled();
	await expect(enhance({ kind: 'character', text: 'ranger', dryRun: true })).resolves.toMatchObject(
		{
			data: { endpoint: '/enhance-character-v3-prompt', maxGenerations: 0.05 }
		}
	);
	// Changed text is a changed request, so the quote changes with it.
	const { data: other } = await enhance({ ...base, text: 'bronze helmet', dryRun: true });
	expect((other as { quote: string }).quote).not.toBe((data as { quote: string }).quote);
});

test('Enhance rejects an invalid ID, a low cap and a changed quote without spending', async () => {
	await expect(enhance({ ...base, requestId: 'not-a-uuid', expectedQuote: 'x' })).rejects.toThrow(
		/requestId/
	);
	const start = await quoted();
	await expect(
		enhance({ ...base, requestId: crypto.randomUUID(), maxGenerations: 0.09 })
	).resolves.toMatchObject({
		data: { started: false, status: 'price_above_cap', maxGenerations: 0.1 }
	});
	await approve();
	await expect(enhance({ ...start, text: 'bronze helmet' })).resolves.toMatchObject({
		data: { started: false, status: 'quote_changed' }
	});
	expect(fixture.api).not.toHaveBeenCalled();
});

test('Enhance asks for the shortfall and saves its answer after approval', async () => {
	await approve(0.09);
	const input = { ...base, requestId: crypto.randomUUID() };
	const { data } = await enhance(input);
	const { activityId } = data as { activityId: string };
	expect(data).toMatchObject({ outcome: 'waiting_approval', maxGenerations: 0.1 });
	expect(visible).toMatchObject({ generations: 0.1, carried: 0.09 });
	expect(fixture.api).not.toHaveBeenCalled();
	expect(answerApproval(visible!.id, true)).toBe(true);
	await vi.waitFor(async () => {
		expect((await paidActivity('client-a', [activityId])).agentWork).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					activityId,
					outcome: 'enhanced',
					enhancedText: expect.any(String)
				})
			])
		);
	});
	expect(fixture.api).toHaveBeenCalledOnce();
});

test('a reviewed quote cannot start a second enhancement while the first is running', async () => {
	await approve();
	let finish!: (value: { enhanced_prompt: string }) => void;
	fixture.api.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
	const stale = await quoted();
	const first = enhance(await quoted());
	try {
		await vi.waitFor(() => expect(fixture.api).toHaveBeenCalledOnce());
		const during = await enhance({ ...base, dryRun: true });
		expect(during.data).toMatchObject({
			dryRun: true,
			status: 'already_started',
			existingActivityId: expect.any(String)
		});
		expect(during.data).not.toHaveProperty('quote');
		expect(during.data).not.toHaveProperty('requestId');
		await expect(enhance({ ...base, requestId: crypto.randomUUID() })).resolves.toMatchObject({
			data: { started: false, status: 'already_started', existingActivityId: expect.any(String) }
		});
		expect(fixture.api).toHaveBeenCalledOnce();
	} finally {
		finish?.({ enhanced_prompt: 'A dented iron helmet' });
		await first;
	}
	await expect(enhance(stale)).resolves.toMatchObject({
		data: { started: false, status: 'already_finished' }
	});
	await expect(enhance(await quoted())).resolves.toMatchObject({ data: { outcome: 'enhanced' } });
});

test.each([1, 2])(
	'an approved inline Enhance preserves the charged answer after %i failed receipt writes',
	async (failures) => {
		const enhancedText = 'A dented iron helmet with rivets';
		fixture.api.mockImplementationOnce(async () => {
			fixture.enhanceSaveFailures = failures;
			return { enhanced_prompt: enhancedText };
		});
		const input = { ...base, requestId: crypto.randomUUID() };
		const { data } = await enhance(input);
		const { activityId } = data as { activityId: string };
		expect(data).toMatchObject({ outcome: 'waiting_approval' });
		expect(answerApproval(visible!.id, true)).toBe(true);
		await vi.waitFor(async () => {
			expect(await enhance(input)).toMatchObject({
				data: { activityId, started: true, outcome: 'enhanced', enhancedText, repeated: true }
			});
		});
		expect(fixture.enhanceSaveFailures).toBe(0);
		expect(await remaining()).toBe(0);
		const refusal = await enhance({ ...base, requestId: crypto.randomUUID() });
		expect(refusal.data).toMatchObject({
			started: false,
			status: 'already_finished',
			existingActivityId: activityId
		});
		expect(refusal.data).not.toHaveProperty('quote');
		expect(refusal.data).not.toHaveProperty('requestId');
		expect((await paidActivity('client-b', [activityId], [activityId])).agentWork).toEqual([
			{ activityId, outcome: 'enhanced', ownedByThisConnection: false }
		]);
		expect(fixture.api).toHaveBeenCalledOnce();
	}
);

test('a start returns the enhanced text in the same call, spends the quote and records Studio’s Activity label', async () => {
	await approve();
	const { data } = await enhance({ ...base, requestId: crypto.randomUUID() });
	expect(data).toMatchObject({
		outcome: 'enhanced',
		enhancedText: 'A dented iron helmet with rivets',
		usedFor: { tool: 'create_item', field: 'prompt' },
		activityId: expect.stringMatching(/^enhance:/),
		budget: { remaining: 0.9 }
	});
	expect(fixture.api).toHaveBeenCalledExactlyOnceWith(
		'fake-credential',
		'POST',
		'/enhance-pixen-prompt',
		expect.objectContaining({ description: 'iron helmet' }),
		expect.any(AbortSignal),
		{
			activityScope: (data as { activityId: string }).activityId,
			label: 'Enhance item prompt',
			title: expect.objectContaining({ key: 'desktop.generationPurpose.enhance' }),
			paidEstimate: { clientName: 'AI app', maximum: 0.1 }
		}
	);
});

test('a lost reply is recovered with the same requestId and never sent again', async () => {
	await approve();
	const start = await quoted();
	const first = await enhance(start);
	const again = await enhance(start);
	expect(again.data).toMatchObject({
		outcome: 'enhanced',
		enhancedText: 'A dented iron helmet with rivets',
		repeated: true
	});
	expect(fixture.api).toHaveBeenCalledTimes(1);
	expect(await remaining()).toBe(0.9);
	expect((again.data as { activityId: string }).activityId).toBe(
		(first.data as { activityId: string }).activityId
	);
	// The id is bound to its arguments.
	await expect(enhance({ ...start, text: 'bronze helmet' })).rejects.toThrow(/another call/);
});

test('overlapping starts with the same requestId submit only once', async () => {
	await approve();
	const start = await quoted();
	let finish!: () => void;
	fixture.api.mockReturnValueOnce(
		new Promise((resolve) => {
			finish = () => resolve({ enhanced_prompt: 'A dented helmet' });
		})
	);
	const first = enhance(start);
	try {
		await vi.waitFor(() => expect(fixture.api).toHaveBeenCalledTimes(1));
		await expect(enhance(start)).resolves.toMatchObject({
			data: { outcome: 'running', repeated: true }
		});
	} finally {
		finish();
	}
	await expect(first).resolves.toMatchObject({ data: { outcome: 'enhanced' } });
	expect(fixture.api).toHaveBeenCalledTimes(1);
	expect(await remaining()).toBe(0.9);
});

test.each([
	{ output: '   ', reason: 'create.form.enhanceEmpty' },
	{ output: 'x'.repeat(2100), reason: 'create.form.tooLong' }
])('an unusable answer settles its charge and is not resent', async ({ output, reason }) => {
	await approve();
	const start = await quoted();
	fixture.api.mockResolvedValueOnce({ enhanced_prompt: output });
	const first = await enhance(start);
	expect(first.data).toMatchObject({ outcome: 'rejected', reason });
	expect(first.data).not.toHaveProperty('enhancedText');
	expect(await remaining()).toBe(0.9);
	const replay = await enhance(start);
	expect(replay.data).toMatchObject({ outcome: 'rejected', repeated: true });
	expect(fixture.api).toHaveBeenCalledTimes(1);
	if (output.trim()) {
		expect(first.data).toMatchObject({ returnedText: output, shortenedText: output.slice(0, 600) });
		expect(replay.data).toMatchObject({
			returnedText: output,
			shortenedText: output.slice(0, 600)
		});
		const { activityId } = first.data as { activityId: string };
		expect((await paidActivity('client-b', [activityId], [activityId])).agentWork).toEqual([
			{ activityId, outcome: 'rejected', ownedByThisConnection: false }
		]);
		const { agentWork } = await paidActivity('client-a', [activityId], [activityId]);
		const activity = { data: { activities: agentWork } };
		expect(presentResult('get_activity', {}, undefined, activity).data).toMatchObject({
			activities: expect.arrayContaining([
				expect.objectContaining({ activityId, nextAction: expect.stringContaining('detail full') })
			])
		});
		expect(
			presentResult('get_activity', { detail: 'full' }, undefined, activity).data
		).toMatchObject({
			activities: expect.arrayContaining([
				expect.objectContaining({ activityId, returnedText: output })
			])
		});
		const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 24 * 60 * 60_000 + 1);
		try {
			const expired = await enhance(start);
			expect(expired.data).toMatchObject({ outcome: 'expired', repeated: true });
			expect(expired.data).not.toHaveProperty('returnedText');
			expect(expired.data).not.toHaveProperty('shortenedText');
			expect(expired.data).toHaveProperty('nextAction', expect.stringContaining('charged'));
			expect(fixture.api).toHaveBeenCalledTimes(1);
		} finally {
			later.mockRestore();
		}
	} else {
		expect(first.data).not.toHaveProperty('returnedText');
		expect(replay.data).not.toHaveProperty('returnedText');
	}
});

test('a reply larger than the transport budget still returns a usable paid receipt', async () => {
	const { mcpResult } = await import('../../src/desktop/mcp-result.ts');
	await approve();
	const start = await quoted();
	fixture.api.mockResolvedValueOnce({ enhanced_prompt: 'helmet '.repeat(20_000).trim() });
	const result = await enhance(start);
	expect(result.data).toMatchObject({
		outcome: 'rejected',
		returnedTextOmitted: true,
		shortenedText: expect.stringMatching(/^helmet(?: helmet)+$/)
	});
	expect(result.data).not.toHaveProperty('returnedText');
	expect(
		(await mcpResult(result, { name: 'enhance_prompt', arguments: start })).isError
	).toBeUndefined();
	expect(fixture.api).toHaveBeenCalledOnce();
});

test.each([
	{ length: 70_000, omitted: false },
	{ length: 102_100, omitted: true }
])(
	'the MCP envelope decides whether a $length-character paid reply fits',
	async ({ length, omitted }) => {
		const { mcpResult } = await import('../../src/desktop/mcp-result.ts');
		await approve();
		const start = await quoted();
		const returnedText = 'x'.repeat(length);
		fixture.api.mockResolvedValueOnce({ enhanced_prompt: returnedText });
		const result = await enhance(start);
		const response = await mcpResult(result, { name: 'enhance_prompt', arguments: start });
		expect(response.isError).toBeUndefined();
		const content = response.content[0];
		assert(content.type === 'text');
		const view = JSON.parse(content.text);
		expect(view).toMatchObject({ outcome: 'rejected', shortenedText: 'x'.repeat(600) });
		if (omitted) {
			expect(view).toHaveProperty('returnedTextOmitted', true);
			expect(view).not.toHaveProperty('returnedText');
		} else {
			expect(view.returnedText.length).toBe(length);
			expect(view.returnedText).toBe(returnedText);
		}
		const { getActivity } = await import('../../src/studio/automation/activity.ts');
		const args = { ids: [view.activityId], detail: 'full', waitSeconds: 0 };
		const activity = await mcpResult(await getActivity(args, signal(), 'client-a'), {
			name: 'get_activity',
			arguments: args
		});
		expect(activity.isError).toBeUndefined();
		const entry = activity.content[0];
		assert(entry.type === 'text');
		const { agentWork, matched } = JSON.parse(entry.text);
		const paidReply = {
			activityId: view.activityId,
			shortenedText: view.shortenedText
		};
		expect(agentWork).toEqual([
			expect.objectContaining({
				...paidReply,
				...(omitted ? { returnedTextOmitted: true } : { returnedText })
			})
		]);
		expect(matched).toEqual([expect.objectContaining({ ...paidReply, returnedTextOmitted: true })]);
		expect(fixture.api).toHaveBeenCalledOnce();
	}
);

test.each([1, 2])(
	'a pre-approved Enhance recovers its paid reply after %i failed settled writes',
	async (failures) => {
		await approve();
		const start = await quoted();
		const returnedText = 'x'.repeat(601);
		fixture.api.mockImplementationOnce(async () => {
			fixture.enhanceSaveFailures = failures;
			return { enhanced_prompt: returnedText };
		});
		await expect(enhance(start)).resolves.toMatchObject({
			data: { outcome: 'rejected', returnedText }
		});
		const replay = await enhance(start);
		expect(replay).toMatchObject({
			data: { outcome: 'rejected', returnedText, repeated: true }
		});
		if (failures === 2) {
			expect(replay.data).toHaveProperty('receiptSaved', false);
			const { activityId } = replay.data as { activityId: string };
			expect((await paidActivity('client-a', [activityId], [])).agentWork).toEqual(
				expect.arrayContaining([
					expect.objectContaining({ activityId, returnedText, receiptSaved: false })
				])
			);
			fixture.records.delete('studio-enhance-receipts');
			expect((await paidActivity('client-a', [activityId], [])).agentWork).not.toEqual(
				expect.arrayContaining([expect.objectContaining({ activityId })])
			);
		}
		expect(await remaining()).toBe(0.9);
		expect(fixture.api).toHaveBeenCalledOnce();
	}
);

test('an unanswered call keeps its charge and is never resent; a refused one is refunded', async () => {
	const { ApiError } = await import('../../src/lib/pixellab/client.ts');
	await approve();
	fixture.api.mockRejectedValueOnce(new ApiError(0, 'retry', 'network error'));
	const lost = await quoted();
	await expect(enhance(lost)).resolves.toMatchObject({
		data: { outcome: 'unknown', nextAction: expect.stringMatching(/Do not resend/) }
	});
	expect(await remaining()).toBe(0.9);
	await expect(enhance(lost)).resolves.toMatchObject({
		data: { outcome: 'unknown', repeated: true }
	});
	expect(fixture.api).toHaveBeenCalledTimes(1);
	fixture.api.mockRejectedValueOnce(new ApiError(402, 'credits', 'no credits', {}));
	await expect(enhance(await quoted({ ...base, text: 'a red hat' }))).resolves.toMatchObject({
		data: { outcome: 'failed' }
	});
	expect(await remaining()).toBe(0.9);
});

test('a lost Enhance still requires a reviewed quote after 30 minutes and a reconnect', async () => {
	const { ApiError } = await import('../../src/lib/pixellab/client.ts');
	await approve();
	fixture.api.mockRejectedValueOnce(new ApiError(0, 'retry', 'network error'));
	const lost = await quoted();
	const { data } = await enhance(lost);
	expect(data).toMatchObject({ outcome: 'unknown' });
	const { activityId } = data as { activityId: string };
	revokePaidSession('client-a');
	vi.setSystemTime(Date.now() + 31 * 60_000);
	const reconnected = (args: Record<string, unknown>) =>
		paidTools.enhance_prompt(args, signal(), 'client-b');
	const refusal = await reconnected({
		...base,
		requestId: crypto.randomUUID(),
		maxGenerations: 0.1
	});
	expect(refusal.data).toMatchObject({
		status: 'lost',
		existingActivityId: activityId,
		mayHaveUnknownCharge: true
	});
	expect(refusal.data).not.toHaveProperty('quote');
	expect(refusal.data).not.toHaveProperty('requestId');
	expect(fixture.api).toHaveBeenCalledOnce();

	const preview = await reconnected({ ...base, dryRun: true });
	const { quote, requestId } = preview.data as { quote: string; requestId: string };
	expect(requestId).not.toBe(lost.requestId);
	expect(await reconnected({ ...base, expectedQuote: quote, requestId })).toMatchObject({
		data: { outcome: 'waiting_approval' }
	});
	expect(answerApproval(visible!.id, true)).toBe(true);
	await vi.waitFor(async () => {
		expect(await reconnected({ ...base, expectedQuote: quote, requestId })).toMatchObject({
			data: { outcome: 'enhanced' }
		});
	});
	expect(fixture.api).toHaveBeenCalledTimes(2);
});

test('a fresh quote for a lost Enhance does not spend from an existing budget without approval', async () => {
	const { ApiError } = await import('../../src/lib/pixellab/client.ts');
	await approve();
	fixture.api.mockRejectedValueOnce(new ApiError(0, 'retry', 'network error'));
	const lost = await enhance(await quoted());
	const { activityId } = lost.data as { activityId: string };
	const preview = await enhance({ ...base, dryRun: true });
	expect(preview.data).toMatchObject({
		status: 'lost',
		existingActivityId: activityId,
		mayHaveUnknownCharge: true,
		nextAction: expect.stringMatching(/may have been charged/)
	});
	const { quote, requestId } = preview.data as { quote: string; requestId: string };
	const retry = enhance({ ...base, expectedQuote: quote, requestId });
	await vi.waitFor(() => expect(visible).toMatchObject({ generations: 0.1 }));
	expect(fixture.api).toHaveBeenCalledOnce();
	answerApproval(visible!.id, false);
	await expect(retry).resolves.toMatchObject({
		data: { outcome: 'canceled', approvalAnswer: 'denied' }
	});
	expect(fixture.api).toHaveBeenCalledOnce();
	expect(await remaining()).toBe(0.9);
	const approvedRetry = enhance(await quoted());
	await vi.waitFor(() => expect(visible).toMatchObject({ generations: 0.1 }));
	expect(fixture.api).toHaveBeenCalledOnce();
	answerApproval(visible!.id, true);
	await expect(approvedRetry).resolves.toMatchObject({
		data: { outcome: 'enhanced', approvalAnswer: 'allowed' }
	});
	expect(fixture.api).toHaveBeenCalledTimes(2);
	expect(await remaining()).toBe(0.8);
});

test('recovery from a shutdown during Enhance repeat approval shows an unsent receipt', async () => {
	const { ApiError } = await import('../../src/lib/pixellab/client.ts');
	await approve();
	fixture.api.mockRejectedValueOnce(new ApiError(0, 'retry', 'network error'));
	await enhance(await quoted());
	const input = await quoted();
	const controller = new AbortController();
	const retry = paidTools.enhance_prompt(input, controller.signal, 'client-a');
	await vi.waitFor(() => expect(visible).toMatchObject({ generations: 0.1 }));
	const persisted = structuredClone(fixture.records.get('studio-enhance-receipts'));
	controller.abort();
	await retry;
	// A crash leaves the last committed receipt and no active approval in the new renderer.
	fixture.records.set('studio-enhance-receipts', persisted);
	vi.setSystemTime(Date.now() + 151_000);
	const recovered = await enhance(input);
	expect(recovered.data).toMatchObject({ outcome: 'canceled', started: false, repeated: true });
	expect(recovered.data).not.toHaveProperty('mayHaveUnknownCharge');
	expect(fixture.api).toHaveBeenCalledOnce();
});

test('an overlapping Enhance request ID replays a reply that arrived during pricing', async () => {
	await approve();
	const input = await quoted();
	const entered = deferred<void>();
	const proceed = deferred<void>();
	fixture.beforePlan = () => {
		fixture.beforePlan = undefined;
		entered.resolve();
		return proceed.promise;
	};
	const delayed = enhance(input);
	try {
		await entered.promise;
		const first = await enhance(input);
		proceed.resolve();
		assert(first.data && typeof first.data === 'object' && !Array.isArray(first.data));
		await expect(delayed).resolves.toEqual({ data: { ...first.data, repeated: true } });
		expect(fixture.api).toHaveBeenCalledOnce();
	} finally {
		proceed.resolve();
		await delayed;
	}
});

test('a disconnected account can get a quote and cannot submit it', async () => {
	fixture.app.key = '';
	const start = await quoted();
	await expect(enhance(start)).rejects.toBeInstanceOf(NotConnectedError);
	expect(fixture.api).not.toHaveBeenCalled();
});
