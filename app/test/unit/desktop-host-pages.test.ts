// connect_pixellab through the Desktop key page: the AI app opens PixelDoll's one-time page on 127.0.0.1 (MCP URL mode),
// the key arrives from the shell's exact-origin event, and no key ever appears in a question, answer or result.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
	answerCall,
	closeQuestions,
	type HostCall,
	type HostSupport,
	type Reply
} from '../../src/desktop/hostQuestions.ts';
import { mcpError, type McpResult } from '../../src/desktop/mcp-result.ts';
import { ApiError } from '../../src/lib/pixellab/client.ts';
import type { ElicitAnswer } from '../../src/studio/automation/callContext.ts';

// Not a real key: only checks that nothing echoes it.
const KEY = 'fake-page-credential';
const TICKET = 'a'.repeat(64);
const PAGE_URL = `http://127.0.0.1:49152/k/${TICKET}`;

const s = vi.hoisted(() => ({
	app: { key: '', remembered: false, keyRejected: false, balance: null as unknown },
	revision: 0,
	counts: { pending: 0, running: 0 },
	invoke: vi.fn(),
	keyListener: undefined as undefined | ((payload: unknown) => void),
	replaceKey: vi.fn(),
	request: null as null | { app: string; reason: string; replace: boolean },
	end: undefined as undefined | (() => void)
}));

vi.mock('svelte-whisper', () => ({
	getLocale: () => 'en',
	t: (key: string, values?: Record<string, string>) =>
		values ? `${key} ${JSON.stringify(values)}` : key,
	formatNumber: String
}));
vi.mock('../../src/lib/i18n.ts', () => ({
	displayNestedMessage: (value: string | { key: string }) =>
		typeof value === 'string' ? value : value.key
}));
vi.mock('../../src/lib/app.svelte.ts', () => ({
	app: s.app,
	forgetKey: vi.fn(),
	getKeyRevision: () => s.revision,
	replaceKey: s.replaceKey
}));
vi.mock('../../src/lib/pixellab/queue.ts', () => ({
	queue: { role: 'leader', snapshot: () => ({ jobs: [], counts: s.counts }) }
}));
vi.mock('../../src/lib/renderer.ts', () => ({ isDesktop: () => true }));
vi.mock('../../src/desktop/native.ts', () => ({
	isDesktop: () => true,
	invoke: s.invoke,
	listenDesktop: async (event: string, handle: (payload: unknown) => void) => {
		expect(event).toBe('pixeldoll-key-page');
		s.keyListener = handle;
		return () => (s.keyListener = undefined);
	}
}));
vi.mock('../../src/lib/store/workspace-mode.ts', () => ({ workspaceCopy: false }));
vi.mock('../../src/studio/automation/activity.ts', () => ({ ready: async () => {} }));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	ui: { sheet: null, settingsOverlay: false },
	moving: { queued: [] },
	generationPending: () => false,
	clearPendingConnection: vi.fn()
}));
vi.mock('../../src/studio/settingsNavigation.svelte.ts', () => ({ openSettingsAccount: vi.fn() }));
vi.mock('../../src/studio/agentConnect.svelte.ts', () => ({
	showAgentConnect(request: typeof s.request, end: () => void) {
		s.request = request;
		s.end = end;
		return () => {
			s.request = null;
			s.end = undefined;
		};
	}
}));

const { accountTools } = await import('../../src/studio/automation/accountTools.ts');
const tier1 = { subscription: { status: 'active', plan: 'Tier 1', generations: 10, total: 10 } };

beforeEach(() => {
	Object.assign(s.app, { key: '', remembered: false, keyRejected: false, balance: null });
	Object.assign(s.counts, { pending: 0, running: 0 });
	s.revision = 0;
	s.keyListener = undefined;
	s.request = null;
	s.end = undefined;
	s.invoke.mockReset();
	s.invoke.mockImplementation(async (command: string) => {
		if (command === 'desktop_key_ticket') return { url: PAGE_URL, ticket: TICKET };
		return true;
	});
	s.replaceKey.mockReset();
	s.replaceKey.mockImplementation(async (key: string, remember: boolean) => {
		Object.assign(s.app, { key, remembered: remember, balance: tier1 });
		s.revision++;
		return true;
	});
});
afterEach(() => closeQuestions());

const call = (
	modes: HostCall['input'] extends infer I ? (I extends { modes: infer M } ? M : never) : never,
	args: Record<string, unknown> = { reason: 'Make a knight' },
	resume?: { continuation: string; answers: Record<string, ElicitAnswer> }
): HostCall => ({
	session: 'session-a',
	name: 'connect_pixellab',
	arguments: args,
	input: { modes, client: 'Claude', ...(resume && { resume }) }
});

const run = (signal: AbortSignal, args: Record<string, unknown>): Promise<McpResult> =>
	accountTools
		.connect_pixellab(args, signal, 'session-a', 'Claude')
		.then(({ data }) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data) }] }))
		.catch(mcpError);

const host = (answerInAiApp: boolean): HostSupport => ({
	elicitation: true,
	routes: false,
	preferences: async () => ({
		answerInAiApp,
		confirmInChat: false,
		notify: false,
		chat: { requestLimit: 0, limit: 0, usedToday: 0, irreversible: 'never' }
	}),
	notify: async () => {}
});

function start(
	modes: ('form' | 'url')[],
	args: Record<string, unknown> = { reason: 'Make a knight' },
	inAiApp = true
) {
	return answerCall(
		call(modes, args),
		new AbortController().signal,
		(signal) => run(signal, args),
		host(inAiApp)
	);
}

function resume(
	continuation: string,
	answer: ElicitAnswer,
	args: Record<string, unknown> = { reason: 'Make a knight' }
) {
	return answerCall(
		call(['form', 'url'], args, { continuation, answers: { open: answer } }),
		new AbortController().signal,
		() => Promise.reject(new Error('A resume never starts a tool.')),
		host(true)
	);
}

const asked = (reply: Reply) => {
	if (!('inputRequired' in reply))
		throw new Error(`Expected a question, got ${JSON.stringify(reply)}`);
	return reply.inputRequired;
};
const result = (reply: Reply) => {
	if (!('content' in reply)) throw new Error('Expected a result');
	const content = reply.content[0];
	return JSON.parse(content.type === 'text' ? content.text : '{}');
};

test('an AI app that opens URLs gets the key page, and the key reaches Studio only from the shell', async () => {
	const { continuation, requests } = asked(await start(['form', 'url']));
	expect(requests.open).toMatchObject({ mode: 'url', url: PAGE_URL });
	expect(requests.open.message).toMatch(/^PixelDoll: desktop\.keyPage\.message/);
	expect(requests.open.message).toContain('Make a knight');
	const [, page] = s.invoke.mock.calls.find(([command]) => command === 'desktop_key_ticket')!;
	expect(page.page).toMatchObject({ rememberDefault: false, remember: expect.any(String) });

	// The user agrees to open the page, then pastes the key there.
	const pending = resume(continuation, { action: 'accept' });
	await vi.waitFor(() => expect(s.keyListener).toBeDefined());
	s.keyListener!({ ticket: 'b'.repeat(64), key: 'ignored', remember: false });
	s.keyListener!({ ticket: TICKET, key: KEY, remember: true });
	const reply = await pending;
	expect(result(reply)).toEqual({ connected: true, tier: 1, remembered: true });
	expect(s.replaceKey).toHaveBeenCalledTimes(1);
	expect(s.replaceKey.mock.calls[0].slice(0, 2)).toEqual([KEY, true]);
	expect(s.invoke).toHaveBeenCalledWith('desktop_key_result', {
		ticket: TICKET,
		outcome: 'connected'
	});
	expect(s.invoke).toHaveBeenCalledWith('desktop_ticket_close', { ticket: TICKET });
	expect(s.request).toBeNull();
	expect(JSON.stringify(reply)).not.toContain(KEY);
});

test('a key PixelLab refuses lets the page try again; the call waits for a good one', async () => {
	s.replaceKey.mockRejectedValueOnce(new ApiError(401, 'auth', 'Unauthorized'));
	const { continuation } = asked(await start(['form', 'url']));
	const pending = resume(continuation, { action: 'accept' });
	await vi.waitFor(() => expect(s.keyListener).toBeDefined());
	s.keyListener!({ ticket: TICKET, key: 'wrong', remember: false });
	await vi.waitFor(() =>
		expect(s.invoke).toHaveBeenCalledWith('desktop_key_result', {
			ticket: TICKET,
			outcome: 'rejected'
		})
	);
	expect(s.app.key).toBe('');
	s.keyListener!({ ticket: TICKET, key: KEY, remember: false });
	expect(result(await pending)).toMatchObject({ connected: true });
});

test('a replacement refuses a key once paid work started while the user typed', async () => {
	Object.assign(s.app, { key: 'current', balance: tier1 });
	const args = { reason: 'Use my team account', mode: 'replace' };
	const { continuation } = asked(await start(['form', 'url'], args));
	const pending = resume(continuation, { action: 'accept' }, args);
	await vi.waitFor(() => expect(s.keyListener).toBeDefined());
	s.counts.running = 1;
	s.keyListener!({ ticket: TICKET, key: KEY, remember: false });
	await vi.waitFor(() =>
		expect(s.invoke).toHaveBeenCalledWith('desktop_key_result', {
			ticket: TICKET,
			outcome: 'busy'
		})
	);
	expect(s.replaceKey).not.toHaveBeenCalled();
	// Once the work settles, the user can try again from the same page.
	s.counts.running = 0;
	s.keyListener!({ ticket: TICKET, key: KEY, remember: false });
	expect(result(await pending)).toMatchObject({ connected: true });
	expect(s.replaceKey).toHaveBeenCalledTimes(1);
});

test('a decline or dismissal in the AI app is a refusal the agent must not retry', async () => {
	for (const [answer, code] of [
		[{ action: 'decline' }, 'needs_user'],
		[{ action: 'cancel' }, 'needs_user'],
		[{ action: 'cancel', reason: 'timeout' }, 'needs_user']
	] as const) {
		const { continuation } = asked(await start(['form', 'url']));
		const reply = await resume(continuation, answer);
		expect(result(reply)).toMatchObject({ code });
		expect(s.invoke).toHaveBeenCalledWith('desktop_ticket_close', { ticket: TICKET });
	}
});

test('an AI app that could not open the page falls back to Connect in PixelDoll', async () => {
	const { continuation } = asked(await start(['form', 'url']));
	const pending = resume(continuation, { action: 'cancel', reason: 'unsupported' });
	await vi.waitFor(() => expect(s.end).toBeDefined());
	expect(s.request).toMatchObject({ app: 'Claude', reason: 'Make a knight', replace: false });
	expect(s.invoke).toHaveBeenCalledWith('desktop_ticket_close', { ticket: TICKET });
	Object.assign(s.app, { key: KEY, balance: tier1 });
	s.end!();
	expect(result(await pending)).toMatchObject({ connected: true });
});

test('routing follows the AI app: form only, no modes, or Ask in PixelDoll keep the window', async () => {
	for (const [modes, inAiApp] of [
		[['form'], true],
		[[], true],
		[['form', 'url'], false]
	] as const) {
		s.invoke.mockClear();
		const reply = start([...modes], undefined, inAiApp);
		await vi.waitFor(() => expect(s.end).toBeDefined());
		expect(s.invoke).not.toHaveBeenCalledWith('desktop_key_ticket', expect.anything());
		Object.assign(s.app, { key: KEY, balance: tier1 });
		s.end!();
		expect(result(await reply)).toMatchObject({ connected: true });
		Object.assign(s.app, { key: '', balance: null });
	}
});

test('a URL-only AI app can still open the key page', async () => {
	const { requests } = asked(await start(['url']));
	expect(requests.open.mode).toBe('url');
});

test('Agent mode never opens the key page', async () => {
	vi.stubEnv('MODE', 'agent');
	try {
		const reply = await start(['form', 'url']);
		expect(result(reply)).toMatchObject({ code: 'unsupported' });
		expect(s.invoke).not.toHaveBeenCalledWith('desktop_key_ticket', expect.anything());
	} finally {
		vi.unstubAllEnvs();
		closeQuestions();
	}
});
