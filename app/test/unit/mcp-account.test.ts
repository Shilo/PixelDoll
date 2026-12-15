import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { AgentError, errorData, NotConnectedError } from '../../src/studio/automation/contract.ts';
import { errorNext, nextSteps } from '../../src/studio/automation/next.ts';
import { subscribeApproval, answerApproval } from '../../src/studio/automation/paid/approval.ts';
import { listTools } from '../../src/studio/automation/toolCatalog.ts';

// Not a real key: only checks that nothing echoes the installed one.
const KEY = 'fake-installed-credential-a';
const NEW_KEY = 'fake-installed-credential-b';

const s = vi.hoisted(() => ({
	app: {
		key: '',
		remembered: false,
		keyRejected: false,
		balance: null as unknown,
		balanceError: '',
		balanceAt: 0
	},
	revision: 0,
	forgetKey: vi.fn(),
	counts: { pending: 0, running: 0, failed: 0, done: 0 },
	generationPending: vi.fn(() => false),
	moving: { queued: [] as unknown[] },
	ui: { sheet: null as string | null, settingsOverlay: false },
	openSettingsAccount: vi.fn(),
	clearPendingConnection: vi.fn(),
	request: null as null | { app: string; reason: string; replace: boolean },
	end: undefined as undefined | (() => void)
}));

vi.mock('../../src/lib/app.svelte.ts', () => ({
	app: s.app,
	forgetKey: s.forgetKey,
	getKeyRevision: () => s.revision
}));
vi.mock('../../src/lib/pixellab/queue.ts', () => ({
	queue: { role: 'leader', snapshot: () => ({ jobs: [], counts: s.counts }) }
}));
vi.mock('../../src/lib/renderer.ts', () => ({
	isDesktop: () => false,
	hasDesktopFeature: () => false
}));
vi.mock('../../src/lib/store/workspace-mode.ts', () => ({ workspaceCopy: false }));
vi.mock('../../src/studio/automation/activity.ts', () => ({ ready: async () => {} }));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	ui: s.ui,
	moving: s.moving,
	generationPending: s.generationPending,
	clearPendingConnection: s.clearPendingConnection
}));
vi.mock('../../src/studio/settingsNavigation.svelte.ts', () => ({
	openSettingsAccount: s.openSettingsAccount
}));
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
const signal = () => new AbortController().signal;
const tier1 = { subscription: { status: 'active', plan: 'Tier 1', generations: 10, total: 10 } };

/** The user's side of Connect: the Connect sheet installs a key (never through the tool) and closes. */
async function userConnects(key: string, remember: boolean) {
	await vi.waitFor(() => expect(s.end).toBeDefined());
	Object.assign(s.app, { key, remembered: remember, keyRejected: false, balance: tier1 });
	s.revision++;
	s.end!();
}

function expectNoKey(value: unknown) {
	const text = JSON.stringify(value);
	expect(text).not.toContain(KEY);
	expect(text).not.toContain(NEW_KEY);
	expect(text).not.toContain('fake-installed-credential');
}

beforeEach(() => {
	Object.assign(s.app, { key: '', remembered: false, keyRejected: false, balance: null });
	Object.assign(s.counts, { pending: 0, running: 0 });
	s.moving.queued = [];
	s.ui.sheet = null;
	s.request = null;
	s.end = undefined;
	vi.clearAllMocks();
});
afterEach(() => vi.unstubAllEnvs());

test('connect while connected returns the status without asking and never the key', async () => {
	Object.assign(s.app, { key: KEY, remembered: true, balance: tier1 });
	const result = await accountTools.connect_pixellab({ reason: 'Make a knight' }, signal());
	expect(result.data).toEqual({
		connected: true,
		tier: 1,
		remembered: true,
		alreadyConnected: true
	});
	expect(s.request).toBeNull();
	expect(s.ui.sheet).toBeNull();
	expectNoKey(result);
});

test('connect opens Connect naming the app and reason, and returns only the outcome', async () => {
	const call = accountTools.connect_pixellab(
		{ reason: 'Make a knight' },
		signal(),
		'session',
		'Claude\u0000 Code'
	);
	await vi.waitFor(() => expect(s.request).not.toBeNull());
	expect(s.request).toEqual({ app: 'Claude Code', reason: 'Make a knight', replace: false });
	expect(s.ui.sheet).toBe('connect');
	await userConnects(KEY, false);
	const result = await call;
	expect(result.data).toEqual({ connected: true, tier: 1, remembered: false });
	expectNoKey(result);
	expect(s.request).toBeNull();
});

test('closing Connect without connecting is a needs_user refusal without the key', async () => {
	Object.assign(s.app, { key: KEY, keyRejected: true });
	const call = accountTools.connect_pixellab({ reason: 'Reconnect' }, signal());
	await vi.waitFor(() => expect(s.end).toBeDefined());
	s.end!();
	const error = await call.catch((e: unknown) => e);
	expect(error).toBeInstanceOf(AgentError);
	expect((error as AgentError).code).toBe('needs_user');
	expectNoKey(errorData(error));
});

test('ending the connection cancels the wait and clears the request', async () => {
	const controller = new AbortController();
	const call = accountTools.connect_pixellab({ reason: 'Make a knight' }, controller.signal);
	await vi.waitFor(() => expect(s.request).not.toBeNull());
	controller.abort();
	await expect(call).rejects.toMatchObject({ code: 'canceled' });
	expect(s.request).toBeNull();
});

test('replace is refused while paid work is queued or running', async () => {
	Object.assign(s.app, { key: KEY, balance: tier1 });
	s.counts.pending = 1;
	const error = await accountTools
		.connect_pixellab({ reason: 'Use my team account', mode: 'replace' }, signal())
		.catch((e: unknown) => e);
	expect(error).toMatchObject({ code: 'busy' });
	expect((error as AgentError).next?.[0].tool).toBe('get_activity');
	expect(s.openSettingsAccount).not.toHaveBeenCalled();
	expectNoKey(errorData(error));
	s.counts.pending = 0;
	s.generationPending.mockReturnValueOnce(true);
	await expect(
		accountTools.connect_pixellab({ reason: 'Use my team account', mode: 'replace' }, signal())
	).rejects.toMatchObject({ code: 'busy' });
});

test('replace opens Replace key and succeeds only when the key changed', async () => {
	Object.assign(s.app, { key: KEY, balance: tier1 });
	const kept = accountTools.connect_pixellab({ reason: 'Switch', mode: 'replace' }, signal());
	await vi.waitFor(() => expect(s.end).toBeDefined());
	expect(s.openSettingsAccount).toHaveBeenCalledWith(true);
	expect(s.request?.replace).toBe(true);
	s.end!();
	await expect(kept).rejects.toMatchObject({ code: 'needs_user' });

	const replaced = accountTools.connect_pixellab({ reason: 'Switch', mode: 'replace' }, signal());
	await userConnects(NEW_KEY, true);
	const result = await replaced;
	expect(result.data).toEqual({ connected: true, tier: 1, remembered: true });
	expectNoKey(result);
});

test('Agent mode refuses connecting and forgetting with a clear reason', async () => {
	vi.stubEnv('MODE', 'agent');
	for (const tool of ['connect_pixellab', 'disconnect_pixellab'] as const) {
		const error = await accountTools[tool]({ reason: 'x' }, signal()).catch((e: unknown) => e);
		expect(error).toMatchObject({ code: 'unsupported' });
		expect((error as Error).message).toContain('Agent mode');
	}
	expect(s.request).toBeNull();
});

test('disconnect asks first, keeps the key when declined and forgets it when allowed', async () => {
	Object.assign(s.app, { key: KEY, remembered: true, balance: tier1 });
	let seen: { id: string; kind?: string; clientLabel: string; purpose: unknown }[] = [];
	const stop = subscribeApproval((approval) => {
		if (approval) seen.push(approval);
	});
	try {
		const declined = accountTools.disconnect_pixellab(
			{ reason: 'Sign out' },
			signal(),
			'session',
			'Claude'
		);
		await vi.waitFor(() => expect(seen).toHaveLength(1));
		expect(seen[0]).toMatchObject({
			kind: 'recoverable',
			clientLabel: 'Claude',
			purpose: { key: 'desktop.accountPurpose.forget', vars: { reason: 'Sign out' } }
		});
		answerApproval(seen[0].id, false);
		const error = await declined.catch((e: unknown) => e);
		expect(error).toMatchObject({ code: 'needs_user' });
		expect(s.forgetKey).not.toHaveBeenCalled();
		expectNoKey(errorData(error));

		seen = [];
		const allowed = accountTools.disconnect_pixellab({ reason: 'Sign out' }, signal());
		await vi.waitFor(() => expect(seen).toHaveLength(1));
		s.forgetKey.mockImplementationOnce(() => Object.assign(s.app, { key: '', remembered: false }));
		answerApproval(seen[0].id, true);
		const result = await allowed;
		expect(s.forgetKey).toHaveBeenCalledOnce();
		expect(result.data).toEqual({ connected: false, tier: null, remembered: false });
		expectNoKey(result);
	} finally {
		stop();
	}
});

test('disconnect is refused while paid work runs', async () => {
	Object.assign(s.app, { key: KEY, balance: tier1 });
	s.counts.running = 1;
	await expect(
		accountTools.disconnect_pixellab({ reason: 'Sign out' }, signal())
	).rejects.toMatchObject({ code: 'busy' });
	expect(s.forgetKey).not.toHaveBeenCalled();
});

test('missing-key refusals and account status point to connect_pixellab where it is listed', () => {
	const listed = (tool: string) => tool !== 'disconnect_pixellab';
	expect(errorNext('create_item', {}, new NotConnectedError(), listed).next[0].tool).toBe(
		'connect_pixellab'
	);
	const fallback = errorNext(
		'create_item',
		{},
		new NotConnectedError(),
		(t) => t === 'open_studio'
	);
	expect(fallback.next[0]).toMatchObject({ tool: 'open_studio', args: { screen: 'pixellab' } });
	expect(errorNext('create_item', {}, new NotConnectedError(), () => false).stopAction).toContain(
		'connect PixelLab'
	);
	expect(
		nextSteps('get_account_status', {}, { pixelLab: { connected: false } }, listed)[0].tool
	).toBe('connect_pixellab');
	expect(
		nextSteps('open_studio', { screen: 'pixellab' }, { opened: 'pixellab' }, listed)[0].tool
	).toBe('connect_pixellab');
	for (const transport of ['desktop', 'assistant', 'webmcp'] as const) {
		const names = listTools(transport).map(({ name }) => name);
		expect(names).toEqual(expect.arrayContaining(['connect_pixellab', 'disconnect_pixellab']));
	}
});
