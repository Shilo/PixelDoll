import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
	answerCall,
	closeQuestions,
	type HostCall,
	type HostSupport,
	type Reply
} from '../../src/desktop/hostQuestions.ts';
import type { McpResult } from '../../src/desktop/mcp-result.ts';
import type { Message } from '../../src/lib/message.ts';
import {
	aiAppRoute,
	bindContext,
	contextOf,
	derive,
	type ClientPreferences,
	type ElicitAnswer,
	type Route
} from '../../src/studio/automation/callContext.ts';
import { confirmRequest } from '../../src/studio/automation/confirmRequest.ts';
import { AgentError, type Json } from '../../src/studio/automation/contract.ts';
import {
	deferInteraction,
	INTERACTION_GRACE_MS,
	type Elicit
} from '../../src/studio/automation/interactions.ts';
import {
	answerApproval,
	askApproval,
	chatRefusal,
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

const PREFERENCES: ClientPreferences = {
	answerInAiApp: true,
	confirmInChat: false,
	notify: false,
	chat: { requestLimit: 10, limit: 30, usedToday: 0, irreversible: 'recoverable' }
};

/** What the desktop shell supports, with the owner's choices for every AI app. */
const shell = (
	preferences: Partial<ClientPreferences> = {},
	support: Partial<HostSupport> = {}
): HostSupport => ({
	elicitation: true,
	routes: false,
	preferences: async () => ({ ...PREFERENCES, ...preferences }),
	notify: async () => {},
	...support
});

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
	options: {
		input?: HostCall['input'];
		elicitation?: boolean;
		inAiApp?: boolean;
		routes?: boolean;
	} = {}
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
		shell(
			{ answerInAiApp: options.inAiApp ?? true },
			{ elicitation: options.elicitation ?? true, routes: options.routes ?? false }
		)
	);
	return { reply, record };
}

const resume = (continuation: string, answer: ElicitAnswer, args: unknown = { generations: 5 }) =>
	answerCall(
		call(args, { modes: ['form'], resume: { continuation, answers: { approve: answer } } }),
		new AbortController().signal,
		() => Promise.reject(new Error('A resume never starts a tool.')),
		shell()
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
		const preferences = vi.fn(async () => ({ ...PREFERENCES, answerInAiApp: false }));
		const signal = new AbortController().signal;
		bindContext(signal, { transport: 'desktop', modes: ['form'], raise: () => {}, preferences });
		await expect(aiAppRoute(signal)).resolves.toBeUndefined();
		await expect(aiAppRoute(derive(signal))).resolves.toBeUndefined();
		expect(preferences).toHaveBeenCalledOnce();

		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const failing = new AbortController().signal;
		bindContext(failing, {
			transport: 'desktop',
			modes: ['form'],
			raise: () => {},
			preferences: () => Promise.reject(new Error('Settings unavailable'))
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
		[{ action: 'decline' }, 'denied']
	] as [ElicitAnswer, string][])('the answer %j settles as %s', async (answer, outcome) => {
		const { reply, record } = budgetCall();
		const { continuation } = asked(await reply);
		expect(textOf(await resume(continuation, answer))).toEqual({ type: 'text', text: outcome });
		expect(record).not.toHaveBeenCalled();
	});

	test.each([
		{ action: 'cancel', reason: 'unsupported' },
		{ action: 'cancel' },
		{ action: 'cancel', reason: 'timeout' }
	] as ElicitAnswer[])('an AI app answer %j hands the question to the window', async (answer) => {
		const { reply, record } = budgetCall();
		const { continuation } = asked(await reply);
		const result = resume(continuation, answer);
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
		[
			'its owner asks in PixelDoll instead',
			{ inAiApp: false, input: { modes: ['form'], client: 'Test app' } }
		]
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
			shell()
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
			shell()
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

	test('an answer that takes longer than the grace period still finishes the call', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			const accept = vi.fn(async () => ({ data: { via: 'AI app' } }));
			const { reply } = folderCall({ form: async () => form, accept });
			const { continuation } = asked(await reply);
			await vi.advanceTimersByTimeAsync(INTERACTION_GRACE_MS + 1);
			const result = await answer(continuation, { action: 'accept', content: { approve: true } });
			expect(textOf(result)).toEqual({ type: 'text', text: JSON.stringify({ via: 'AI app' }) });
		} finally {
			vi.useRealTimers();
		}
	});

	test('a call with nothing to ask runs at once', async () => {
		const { reply, run } = folderCall({ form: async () => undefined, accept: vi.fn() });
		expect(textOf(await reply)).toEqual({ type: 'text', text: JSON.stringify({ via: 'window' }) });
		expect(run).toHaveBeenCalledOnce();
	});
});

describe('questions the AI app follows in PixelDoll', () => {
	const watch = (continuation: string, cancel = new AbortController().signal) =>
		answerCall(
			call(undefined, { modes: ['form'], watch: continuation }),
			cancel,
			() => Promise.reject(new Error('A watch never starts a tool.')),
			shell({}, { routes: true })
		);

	test('a question answered in PixelDoll first ends its watch with the result', async () => {
		const { reply, record } = budgetCall(undefined, { routes: true });
		const question = asked(await reply);
		expect(question.watch).toBe(true);
		const watching = watch(question.continuation);
		expect(answerApproval('approval', true)).toBe(true);
		expect(textOf(await watching)).toEqual({ type: 'text', text: 'allowed' });
		expect(record).toHaveBeenCalledExactlyOnceWith(undefined);
		// The client's late answer finds the question closed.
		const late = await resume(question.continuation, { action: 'decline' });
		expect(late).toMatchObject({ isError: true });
	});

	test("the AI app's own answer leaves the watch with nothing to add", async () => {
		const { reply } = budgetCall(undefined, { routes: true });
		const { continuation } = asked(await reply);
		const watching = watch(continuation);
		const result = await resume(continuation, { action: 'accept', content: { approve: true } });
		expect(textOf(result)).toEqual({ type: 'text', text: 'allowed' });
		expect(await watching).toEqual({ superseded: true });
	});

	test('an AI app that stops the call closes the question in PixelDoll', async () => {
		const { reply, record } = budgetCall(undefined, { routes: true });
		const { continuation } = asked(await reply);
		const stop = new AbortController();
		const watching = watch(continuation, stop.signal);
		expect(visible).toMatchObject({ id: 'approval', silent: true });
		stop.abort();
		expect(await watching).toMatchObject({ isError: true });
		await vi.waitFor(() => expect(visible).toBeNull());
		expect(record).not.toHaveBeenCalled();
	});

	test('a shell without answer routes neither offers nor takes a watch', async () => {
		const { reply } = budgetCall();
		const question = asked(await reply);
		expect(question.watch).toBeUndefined();
	});
});

describe('confirming in chat', () => {
	const budget = (generations = 5, extra: Partial<Approval> = {}): Approval => ({
		id: crypto.randomUUID(),
		purpose: 'Draw a knight',
		generations,
		clientLabel: 'Test app',
		chatRecordable: true,
		...extra
	});
	const irreversible = (key: string, kind: Approval['kind'] = 'irreversible'): Approval => ({
		...budget(0),
		purpose: { key: key as Message['key'] },
		kind,
		chatRecordable: undefined
	});

	test.each<[string, Approval, Partial<ClientPreferences['chat']>, boolean]>([
		['a budget within both caps', budget(10), {}, true],
		['a budget over the per-request cap', budget(11), {}, false],
		['a budget over what is left today', budget(5), { usedToday: 26 }, false],
		['chat spending turned off', budget(1), { limit: 0 }, false],
		['a single-use budget', budget(1, { singleUse: true }), {}, false],
		['a budget native spending cannot record', budget(1, { chatRecordable: false }), {}, false],
		['a sign-in', { ...budget(0), kind: 'signIn' }, {}, false],
		['control of other work', { ...budget(0), kind: 'control' }, {}, false],
		['moving to Trash', irreversible('desktop.trashPurpose.synced', 'recoverable'), {}, true],
		[
			'moving to Trash when the owner keeps them in PixelDoll',
			irreversible('desktop.trashPurpose.synced', 'recoverable'),
			{ irreversible: 'never' },
			false
		],
		['deleting forever', irreversible('desktop.trashPurpose.deleteForever'), {}, false],
		['an irreversible action with plain text', { ...budget(0), kind: 'irreversible' }, {}, false]
	])('chat confirmation covers %s: %s', (_case, approval, chat, allowed) => {
		const refusal = chatRefusal(approval, {
			...PREFERENCES,
			chat: { ...PREFERENCES.chat, ...chat }
		});
		expect(refusal === undefined).toBe(allowed);
	});

	/** A call from AI app "Chatty" with no forms, whose owner set `preferences`. */
	function chatCall(preferences: Partial<ClientPreferences>, notify = vi.fn(async () => {})) {
		const routes: Route[] = [];
		const signal = new AbortController().signal;
		const read = async () => ({ ...PREFERENCES, ...preferences });
		bindContext(signal, {
			session: 'session-a',
			transport: 'desktop',
			modes: [],
			client: 'Chatty',
			preferences: read,
			notify,
			routed: (route) => routes.push(route)
		});
		/** A later call of the same AI app, which reads the owner's choices again. */
		const confirm = (input: Record<string, unknown>, client = 'Chatty', session = 'session-a') => {
			const next = new AbortController().signal;
			bindContext(next, {
				session,
				transport: 'desktop',
				modes: [],
				client,
				preferences: async () => ({ ...PREFERENCES, ...preferences })
			});
			return confirmRequest(input, next, session);
		};
		return { signal, routes, notify, confirm };
	}

	test('an approval confirmed in chat records the reply and tells the user', async () => {
		const { signal, routes, notify, confirm } = chatCall({ confirmInChat: true });
		const record = vi.fn(async () => {});
		const approval = budget(5);
		const answer = askApproval(approval, signal, record);
		await vi.waitFor(() => expect(routes).toHaveLength(1));
		expect(routes[0]).toMatchObject({ answer: 'chat', activityId: approval.id });
		expect((routes[0] as { ask: string }).ask).toContain('Draw a knight');
		// The window keeps the prompt as a second place to answer.
		expect(visible).toMatchObject({ id: approval.id, silent: true });

		await expect(confirm({ activityId: approval.id, answer: 'allow' })).rejects.toThrow(
			'userReply'
		);
		await expect(
			confirm({ activityId: approval.id, answer: 'allow', userReply: 'yes' }, 'Other app')
		).rejects.toMatchObject({ code: 'needs_user' });
		await expect(
			confirm({ activityId: approval.id, answer: 'allow', userReply: 'yes' }, 'Chatty', 'other')
		).rejects.toMatchObject({ code: 'not_found' });

		const reply = await confirm({
			activityId: approval.id,
			answer: 'allow',
			userReply: ' yes, go '
		});
		expect(reply.data).toMatchObject({ activityId: approval.id, answer: 'allowed' });
		expect(await answer).toBe('allowed');
		expect(record).toHaveBeenCalledExactlyOnceWith(undefined, undefined, {
			client: 'Chatty',
			reply: 'yes, go'
		});
		expect(notify).toHaveBeenCalledExactlyOnceWith({
			title: 'desktop.chatApprovedTitle',
			body: 'desktop.chatApprovedGenerations'
		});
		// One answer per question.
		await expect(
			confirm({ activityId: approval.id, answer: 'deny', userReply: 'no' })
		).rejects.toMatchObject({ code: 'not_found' });
	});

	test('a question declined in chat refuses without recording', async () => {
		const { signal, routes, notify, confirm } = chatCall({ confirmInChat: true });
		const record = vi.fn(async () => {});
		const approval = budget(5);
		const answer = askApproval(approval, signal, record);
		await vi.waitFor(() => expect(routes).toHaveLength(1));
		await confirm({ activityId: approval.id, answer: 'deny', userReply: 'no' });
		expect(await answer).toBe('denied');
		expect(record).not.toHaveBeenCalled();
		expect(notify).not.toHaveBeenCalled();
	});

	test('a question answered in PixelDoll first no longer takes a chat answer', async () => {
		const { signal, routes, confirm } = chatCall({ confirmInChat: true });
		const approval = budget(5);
		const answer = askApproval(
			approval,
			signal,
			vi.fn(async () => {})
		);
		await vi.waitFor(() => expect(routes).toHaveLength(1));
		expect(answerApproval(approval.id, false)).toBe(true);
		expect(await answer).toBe('denied');
		await expect(
			confirm({ activityId: approval.id, answer: 'allow', userReply: 'yes' })
		).rejects.toMatchObject({ code: 'not_found' });
	});

	test('chat turned off after asking refuses the confirmation', async () => {
		const preferences: Partial<ClientPreferences> = { confirmInChat: true };
		const { signal, routes, confirm } = chatCall(preferences);
		const approval = budget(5);
		void askApproval(
			approval,
			signal,
			vi.fn(async () => {})
		);
		await vi.waitFor(() => expect(routes).toHaveLength(1));
		preferences.confirmInChat = false;
		const refusal = await confirm({
			activityId: approval.id,
			answer: 'allow',
			userReply: 'yes'
		}).catch((error: unknown) => error);
		expect(refusal).toBeInstanceOf(AgentError);
		expect(refusal).toMatchObject({ code: 'needs_user', stopAction: expect.any(String) });
		expect(answerApproval(approval.id, false)).toBe(true);
	});

	test('a question chat cannot cover goes to a notification, and says why', async () => {
		const { signal, routes, notify } = chatCall({ confirmInChat: true, notify: true });
		const approval = irreversible('desktop.trashPurpose.deleteForever');
		const answer = askApproval(approval, signal);
		await vi.waitFor(() => expect(routes).toHaveLength(1));
		expect(routes[0]).toMatchObject({ answer: 'notification', refused: expect.any(String) });
		expect(notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: approval.id }));
		expect(visible).toMatchObject({ id: approval.id, silent: true });
		// The notification's Approve button answers through the same prompt.
		expect(answerApproval(approval.id, true)).toBe(true);
		expect(await answer).toBe('allowed');
	});

	test('a notification that cannot post moves the question to the window', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { signal, routes } = chatCall(
			{ notify: true },
			vi.fn(() => Promise.reject(new Error('Notifications are off')))
		);
		const approval = budget(5);
		const answer = askApproval(approval, signal);
		await vi.waitFor(() => expect(routes).toEqual([{ answer: 'window' }]));
		expect(visible).toMatchObject({ id: approval.id, silent: false });
		expect(answerApproval(approval.id, false)).toBe(true);
		expect(await answer).toBe('denied');
	});

	test('sign-ins never leave the window', async () => {
		const { signal, routes, notify } = chatCall({ confirmInChat: true, notify: true });
		const approval: Approval = { ...budget(0), kind: 'signIn', windowOnly: true };
		const answer = askApproval(approval, signal);
		await vi.waitFor(() => expect(routes).toEqual([{ answer: 'window' }]));
		expect(notify).not.toHaveBeenCalled();
		expect(answerApproval(approval.id, false)).toBe(true);
		expect(await answer).toBe('denied');
	});
});
