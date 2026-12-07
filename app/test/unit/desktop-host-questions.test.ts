import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
	answerCall,
	closeQuestions,
	type HostCall,
	type Reply
} from '../../src/desktop/hostQuestions.ts';
import type { McpResult } from '../../src/desktop/mcp-result.ts';
import {
	aiAppRoute,
	bindContext,
	contextOf,
	derive,
	type ElicitAnswer
} from '../../src/studio/automation/callContext.ts';
import type { Json } from '../../src/studio/automation/contract.ts';
import { deferInteraction, type Elicit } from '../../src/studio/automation/interactions.ts';
import {
	answerApproval,
	askApproval,
	subscribeApproval,
	type Approval
} from '../../src/studio/automation/paid/approval.ts';

vi.mock('svelte-whisper', () => ({ t: (key: string) => key, formatNumber: String }));
vi.mock('../../src/lib/i18n.ts', () => ({
	displayNestedMessage: (value: string | { key: string }) =>
		typeof value === 'string' ? value : value.key
}));

let visible: Approval | null = null;
let unsubscribe = () => {};
beforeEach(() => {
	unsubscribe = subscribeApproval((approval) => (visible = approval));
});
afterEach(() => {
	closeQuestions();
	unsubscribe();
	vi.restoreAllMocks();
});

const text = (value: string): McpResult => ({ content: [{ type: 'text', text: value }] });
const textOf = (reply: Reply) => ('content' in reply ? reply.content[0] : undefined);
const asked = (reply: Reply) => {
	if (!('inputRequired' in reply))
		throw new Error(`Expected a question, got ${JSON.stringify(reply)}`);
	return reply.inputRequired;
};

const call = (
	args: unknown = { generations: 5 },
	input: HostCall['input'] = { modes: ['form'] }
) => ({
	session: 'session-a',
	name: 'request_budget',
	arguments: args,
	input
});

/** Starts a call whose tool asks for one budget approval and replies with the answer. */
function budgetCall(
	record = vi.fn(async (_limit?: number, _host?: string) => {}),
	options: { input?: HostCall['input']; elicitation?: boolean; inAiApp?: boolean } = {}
) {
	const reply = answerCall(
		call(undefined, options.input),
		new AbortController().signal,
		async (signal) =>
			text(
				await askApproval(
					{ id: 'approval', purpose: 'Draw a knight', generations: 5, clientLabel: 'Test app' },
					signal,
					record
				)
			),
		options.elicitation ?? true,
		async () => options.inAiApp ?? true
	);
	return { reply, record };
}

const resume = (continuation: string, answer: ElicitAnswer, args: unknown = { generations: 5 }) =>
	answerCall(
		call(args, { modes: ['form'], resume: { continuation, answers: { approve: answer } } }),
		new AbortController().signal,
		() => Promise.reject(new Error('A resume never starts a tool.')),
		true,
		async () => true
	);

describe('call context', () => {
	test('derived signals keep the call context and abort with either parent', () => {
		const parent = new AbortController();
		const other = new AbortController();
		const context = { transport: 'desktop' as const, modes: ['form' as const] };
		bindContext(parent.signal, context);
		const derived = derive(parent.signal, other.signal);
		expect(contextOf(derived)).toBe(context);
		other.abort();
		expect(derived.aborted).toBe(true);
		expect(contextOf(derive(new AbortController().signal))).toBeUndefined();
	});

	test('a call reads its AI app preference once and stays in PixelDoll when it cannot', async () => {
		const answersInAiApp = vi.fn(async () => false);
		const signal = new AbortController().signal;
		bindContext(signal, { transport: 'desktop', modes: ['form'], raise: () => {}, answersInAiApp });
		await expect(aiAppRoute(signal)).resolves.toBeUndefined();
		await expect(aiAppRoute(derive(signal))).resolves.toBeUndefined();
		expect(answersInAiApp).toHaveBeenCalledOnce();

		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const failing = new AbortController().signal;
		bindContext(failing, {
			transport: 'desktop',
			modes: ['form'],
			raise: () => {},
			answersInAiApp: () => Promise.reject(new Error('Settings unavailable'))
		});
		await expect(aiAppRoute(failing)).resolves.toBeUndefined();

		const urlOnly = new AbortController().signal;
		bindContext(urlOnly, { transport: 'desktop', modes: ['url'], raise: () => {} });
		await expect(aiAppRoute(urlOnly)).resolves.toBeUndefined();
	});
});

describe('questions answered in the AI app', () => {
	test('an approval asks in the AI app with a form that approves nothing by default', async () => {
		const { reply, record } = budgetCall();
		const question = asked(await reply);
		const form = question.requests.approve;
		if (form.mode !== 'form') throw new Error(`Expected a form, got ${form.mode}`);
		expect(form.message.startsWith('PixelDoll: ')).toBe(true);
		expect(form.message).toContain('Draw a knight');
		expect(form.requestedSchema.required).toEqual(['approve']);
		expect(form.requestedSchema.properties.approve).toMatchObject({
			type: 'boolean',
			default: false
		});
		// The window keeps the prompt as a second place to answer, without taking focus.
		expect(visible).toMatchObject({ id: 'approval', silent: true });

		const result = await resume(question.continuation, {
			action: 'accept',
			content: { approve: true }
		});
		expect(textOf(result)).toEqual({ type: 'text', text: 'allowed' });
		expect(record).toHaveBeenCalledExactlyOnceWith(undefined, question.continuation);
		expect(visible).toBeNull();
	});

	test.each([
		[{ action: 'accept', content: { approve: false } }, 'denied'],
		[{ action: 'accept', content: {} }, 'denied'],
		[{ action: 'decline' }, 'denied'],
		[{ action: 'cancel' }, 'dismissed'],
		[{ action: 'cancel', reason: 'timeout' }, 'timeout']
	] as [ElicitAnswer, string][])('the answer %j settles as %s', async (answer, outcome) => {
		const { reply, record } = budgetCall();
		const { continuation } = asked(await reply);
		expect(textOf(await resume(continuation, answer))).toEqual({ type: 'text', text: outcome });
		expect(record).not.toHaveBeenCalled();
	});

	test('an AI app that could not ask hands the question to the window', async () => {
		const { reply, record } = budgetCall();
		const { continuation } = asked(await reply);
		const result = resume(continuation, { action: 'cancel', reason: 'unsupported' });
		await vi.waitFor(() => expect(visible).toMatchObject({ id: 'approval', silent: false }));
		expect(answerApproval('approval', true)).toBe(true);
		expect(textOf(await result)).toEqual({ type: 'text', text: 'allowed' });
		// A window answer carries no host attestation.
		expect(record).toHaveBeenCalledExactlyOnceWith(undefined);
	});

	test('a resume must repeat the original arguments and name an open question', async () => {
		const { reply } = budgetCall();
		const { continuation } = asked(await reply);
		const changed = await resume(
			continuation,
			{ action: 'accept', content: { approve: true } },
			{ generations: 500 }
		);
		expect(changed).toMatchObject({ isError: true });
		expect(JSON.stringify(changed)).toContain('Retry with the original arguments.');
		expect(visible).toMatchObject({ id: 'approval' });

		const unknown = await resume(crypto.randomUUID(), {
			action: 'accept',
			content: { approve: true }
		});
		expect(unknown).toMatchObject({ isError: true });

		// Argument order is no change.
		const result = await resume(continuation, { action: 'decline' }, { generations: 5 });
		expect(textOf(result)).toEqual({ type: 'text', text: 'denied' });
		const again = await resume(continuation, { action: 'accept', content: { approve: true } });
		expect(again).toMatchObject({ isError: true });
	});

	test('a closed connection cancels its parked questions', async () => {
		const { reply, record } = budgetCall();
		asked(await reply);
		closeQuestions('another-session');
		expect(visible).toMatchObject({ id: 'approval' });
		closeQuestions('session-a');
		await vi.waitFor(() => expect(visible).toBeNull());
		expect(record).not.toHaveBeenCalled();
	});

	test.each([
		['the AI app declares no form questions', { input: { modes: [] } }],
		['the desktop shell has no question route', { elicitation: false }],
		['its owner asks in PixelDoll instead', { inAiApp: false }]
	] as [string, Parameters<typeof budgetCall>[1]][])(
		'the window asks, with focus, when %s',
		async (_case, options) => {
			const { reply } = budgetCall(undefined, options);
			await vi.waitFor(() => expect(visible).toMatchObject({ id: 'approval' }));
			expect(visible?.silent).toBeFalsy();
			expect(answerApproval('approval', false)).toBe(true);
			expect(textOf(await reply)).toEqual({ type: 'text', text: 'denied' });
		}
	);
});

describe('interactions asked in the AI app', () => {
	const form = {
		mode: 'form' as const,
		message: 'PixelDoll: Allow folder access?',
		requestedSchema: {
			type: 'object' as const,
			required: ['approve'],
			properties: { approve: { type: 'boolean', default: false } }
		}
	};

	function folderCall(elicit: Elicit, run = vi.fn(async () => ({ data: { via: 'window' } }))) {
		const reply = answerCall(
			{ ...call({ kind: 'intake' }), name: 'request_folder_access' },
			new AbortController().signal,
			async (signal) => {
				try {
					const result = await deferInteraction(
						'request_folder_access',
						'session-a',
						signal,
						run,
						elicit
					);
					return text(JSON.stringify(result.data));
				} catch (error) {
					return text(`error: ${(error as Error).message}`);
				}
			},
			true,
			async () => true
		);
		return { reply, run };
	}

	const answer = (continuation: string, value: ElicitAnswer) =>
		answerCall(
			{
				...call(
					{ kind: 'intake' },
					{ modes: ['form'], resume: { continuation, answers: { answer: value } } }
				),
				name: 'request_folder_access'
			},
			new AbortController().signal,
			() => Promise.reject(new Error('A resume never starts a tool.')),
			true,
			async () => true
		);

	test('an accepted form finishes the call without the window', async () => {
		const accept = vi.fn(async (content: Record<string, unknown>) => ({
			data: { content: content as Json }
		}));
		const { reply, run } = folderCall({ form: async () => form, accept });
		const { continuation, requests } = asked(await reply);
		expect(requests).toEqual({ answer: form });
		const result = await answer(continuation, { action: 'accept', content: { approve: true } });
		expect(textOf(result)).toEqual({
			type: 'text',
			text: JSON.stringify({ content: { approve: true } })
		});
		expect(run).not.toHaveBeenCalled();
	});

	test('a declined form refuses, and an AI app that could not ask falls back to the window', async () => {
		const accept = vi.fn();
		const declined = folderCall({ form: async () => form, accept });
		const first = asked(await declined.reply);
		const refusal = await answer(first.continuation, { action: 'decline' });
		expect(textOf(refusal)).toMatchObject({ text: expect.stringContaining('declined') });

		const fallback = folderCall({ form: async () => form, accept });
		const second = asked(await fallback.reply);
		const result = await answer(second.continuation, { action: 'cancel', reason: 'unsupported' });
		expect(textOf(result)).toEqual({ type: 'text', text: JSON.stringify({ via: 'window' }) });
		expect(accept).not.toHaveBeenCalled();
	});

	test('a call with nothing to ask runs at once', async () => {
		const { reply, run } = folderCall({ form: async () => undefined, accept: vi.fn() });
		expect(textOf(await reply)).toEqual({ type: 'text', text: JSON.stringify({ via: 'window' }) });
		expect(run).toHaveBeenCalledOnce();
	});
});
