import { get } from 'svelte/store';
import { afterEach, expect, it, vi } from 'vitest';
import { fenceDesktopPageReload, selectDesktopRendererAbi } from '../../src/desktop/native.ts';
import { startDesktop } from '../../src/desktop/start.ts';
import { desktopDispatcherFailure } from '../../src/desktop/studioWork.ts';
import catalogTools from '../../src/studio/automation/catalog.json';
import { SERVER_METHODS, SESSION_CLOSED } from '../../src/studio/automation/serverMethods.ts';

vi.mock('../../src/desktop/approvals.ts', () => ({ installApprovals: () => () => {} }));
vi.mock('../../src/desktop/downloadFeedback.ts', () => ({
	listenForDownloads: async () => () => {}
}));

const supportedBuild = { rendererAbiMin: 1, rendererAbiMax: 1, rendererGeneration: '2' };

afterEach(() => {
	desktopDispatcherFailure.set(undefined);
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

it('accepts only a shell range that includes ABI 1', () => {
	const scalarOnly = { rendererAbi: 1, rendererGeneration: '2' };
	expect(selectDesktopRendererAbi(scalarOnly)).toBeUndefined();
	expect(selectDesktopRendererAbi({ rendererAbiMin: 0, rendererAbiMax: 0 })).toBeUndefined();
	expect(selectDesktopRendererAbi({ rendererAbiMin: 1 })).toBeUndefined();
	expect(selectDesktopRendererAbi(supportedBuild)).toBe(1);
	expect(selectDesktopRendererAbi({ rendererAbiMin: 1, rendererAbiMax: 50 })).toBe(1);
	expect(selectDesktopRendererAbi({ rendererAbiMin: 2, rendererAbiMax: 50 })).toBeUndefined();
});

it('refuses to reload when the shell did not supply a page generation', async () => {
	const invoke = vi.fn().mockResolvedValueOnce({});
	vi.stubGlobal('window', { __TAURI__: { core: { invoke } } });

	await expect(fenceDesktopPageReload()).rejects.toThrow('current Studio page');
	expect(invoke.mock.calls).toEqual([['desktop_build', undefined]]);
});

it('fences an update in the hosted settings shell even if the MCP broker could not start', async () => {
	const invoke = vi.fn().mockResolvedValueOnce({
		brokerAvailable: false,
		rendererGeneration: '4'
	});
	vi.stubGlobal('window', { __TAURI__: { core: { invoke } } });

	const release = await fenceDesktopPageReload();
	expect(release).toBeTypeOf('function');
	await release?.();
	expect(invoke.mock.calls).toEqual([
		['desktop_build', undefined],
		['desktop_prepare_reload', { rendererGeneration: '4', pending: true }],
		['desktop_prepare_reload', { rendererGeneration: '4', pending: false }]
	]);
});

it('backs off across repeated transient build probe failures before starting the dispatcher', async () => {
	vi.useFakeTimers();
	vi.spyOn(console, 'warn').mockImplementationOnce(() => {});
	const invoke = vi
		.fn(async (command: string) => {
			if (command === 'desktop_build') return supportedBuild;
			throw 'disconnected';
		})
		.mockRejectedValueOnce(new Error('Bridge temporarily unavailable'))
		.mockRejectedValueOnce(new Error('Bridge temporarily unavailable'));
	vi.stubGlobal('window', { __TAURI__: { core: { invoke } } });
	vi.stubGlobal('addEventListener', vi.fn());
	startDesktop();
	await vi.advanceTimersByTimeAsync(2_999);
	expect(invoke).toHaveBeenCalledTimes(2);
	await vi.advanceTimersByTimeAsync(1);
	await vi.waitFor(() => expect(get(desktopDispatcherFailure)).toBe('disconnected'));
	expect(invoke.mock.calls.map(([command]) => command)).toEqual([
		'desktop_build',
		'desktop_build',
		'desktop_build',
		'desktop_next'
	]);
});

it('registers tools, instructions and profiles', async () => {
	vi.useFakeTimers();
	let catalog: unknown;
	const invoke = vi.fn(async (command: string, args?: { catalog?: unknown }) => {
		if (command === 'desktop_build') return supportedBuild;
		catalog ??= args?.catalog;
		throw 'disconnected';
	});
	vi.stubGlobal('window', { __TAURI__: { core: { invoke } } });
	vi.stubGlobal('addEventListener', vi.fn());
	startDesktop();
	await vi.waitFor(() => expect(get(desktopDispatcherFailure)).toBe('disconnected'));
	const registration = catalog as {
		tools: {
			name: string;
			annotations: Record<string, unknown> & {
				desktop?: { timeout?: unknown; list?: unknown; alwaysLoad?: unknown };
			};
			_meta?: Record<string, unknown>;
		}[];
		instructions: string;
		profiles: unknown;
	};
	expect(registration.tools.some(({ name }) => name === 'render_frames')).toBe(true);
	expect(registration.instructions).toContain('pixeldoll_overview');
	expect(registration.profiles).toHaveProperty('default');
	// The shell passes a definition on as written, so the hints only the WebMCP bridge reads are not registered.
	for (const { annotations } of registration.tools) {
		expect(annotations).toHaveProperty('readOnlyHint');
		expect(annotations).not.toHaveProperty('consequentialHint');
		expect(annotations).not.toHaveProperty('untrustedContentHint');
	}
	// The shell knows no tool's arguments, no profile's name and no AI app's fields, so Studio registers its own
	// values in the shell's generic ones: a wait class, profile names, and the loading hint as the AI app reads it.
	const policy = (name: string) => registration.tools.find((tool) => tool.name === name)!;
	expect(policy('export_item').annotations.desktop?.timeout).toBe('interactive');
	expect(policy('render_frames').annotations.desktop?.list).toEqual(['full', 'compact']);
	for (const { annotations } of registration.tools) {
		expect(annotations.desktop?.timeout).not.toBe('pickerDelivery');
		expect(annotations.desktop?.list).not.toBe('both');
		expect(annotations.desktop ?? {}).not.toHaveProperty('alwaysLoad');
		if (annotations.desktop) expect(Object.keys(annotations.desktop).length).toBeGreaterThan(0);
	}
	const loaded = registration.tools.filter(({ _meta }) => _meta);
	expect(loaded.map(({ name }) => name).sort()).toEqual(
		catalogTools
			.filter(
				({ annotations }) =>
					(annotations as { desktop?: { alwaysLoad?: boolean } }).desktop?.alwaysLoad
			)
			.map(({ name }) => name)
			.sort()
	);
	expect(loaded).toHaveLength(5);
	for (const { _meta } of loaded) expect(_meta).toEqual({ 'anthropic/alwaysLoad': true });
	// Studio serves only tools today, so it registers no capability and no protocol method.
	expect(registration).not.toHaveProperty('capabilities');
	expect(registration).not.toHaveProperty('methods');
});

it('answers a protocol method the shell passes on with a JSON-RPC reply', async () => {
	const replies: unknown[] = [];
	let polls = 0;
	const invoke = vi.fn(async (command: string, args?: unknown) => {
		if (command === 'desktop_build') return supportedBuild;
		if (command === 'desktop_reply') return void replies.push(args);
		if (command !== 'desktop_next') return undefined;
		// One method call, then a poll that stays open.
		return polls++
			? new Promise(() => {})
			: {
					id: '7',
					session: 's',
					name: '',
					method: 'prompts/list',
					arguments: { params: {}, protocolVersion: '2025-06-18' }
				};
	});
	vi.stubGlobal('window', { __TAURI__: { core: { invoke } } });
	vi.stubGlobal('addEventListener', vi.fn());
	startDesktop();
	await vi.waitFor(() => expect(replies).toHaveLength(1));
	// Studio registers no handler for it, so the AI app gets "method not found" and never a tool result.
	expect(replies[0]).toEqual({
		id: '7',
		value: { error: { code: -32601, message: 'prompts/list' } }
	});
});

it('tells a protocol method which AI app asks, in which protocol and profile', async () => {
	const replies: unknown[] = [];
	const notices: unknown[] = [];
	let polls = 0;
	const invoke = vi.fn(async (command: string, args?: unknown) => {
		if (command === 'desktop_build') return supportedBuild;
		if (command === 'desktop_reply') return void replies.push(args);
		if (command === 'desktop_client_notify') return notices.push(args) === 1;
		if (command !== 'desktop_next') return undefined;
		return polls++
			? new Promise(() => {})
			: {
					id: '8',
					session: 's',
					name: '',
					method: 'test/context',
					arguments: { params: { a: 1 }, protocolVersion: '2026-07-28' },
					// The broker names the AI app here for a method; `client_name` follows a tool's policy and is absent.
					input: {
						modes: [],
						client: 'Fixture App',
						profile: 'compact',
						protocolVersion: '2026-07-28',
						request: { meta: { progressToken: 5 }, capabilities: { roots: {} } }
					}
				};
	});
	SERVER_METHODS['test/context'] = async (params, context) => {
		const { client, profile, protocolVersion, session, request } = context;
		// A notification for this request names its call, so the shell sends it to the AI app that asked.
		const sent = [
			await context.notify('notifications/progress', { progress: 1 }),
			await context.notify('notifications/fromNextYear')
		];
		return { params, client, profile, protocolVersion, session, request, sent };
	};
	try {
		vi.stubGlobal('window', { __TAURI__: { core: { invoke } } });
		vi.stubGlobal('addEventListener', vi.fn());
		startDesktop();
		await vi.waitFor(() => expect(replies).toHaveLength(1));
	} finally {
		delete SERVER_METHODS['test/context'];
	}
	expect(replies[0]).toEqual({
		id: '8',
		value: {
			result: {
				params: { a: 1 },
				client: 'Fixture App',
				profile: 'compact',
				protocolVersion: '2026-07-28',
				session: 's',
				request: { meta: { progressToken: 5 }, capabilities: { roots: {} } },
				// The shell says whether each one was sent.
				sent: [true, false]
			}
		}
	});
	expect(notices).toEqual([
		{ session: 's', call: '8', method: 'notifications/progress', params: { progress: 1 } },
		{ session: 's', call: '8', method: 'notifications/fromNextYear' }
	]);
});

it('tells the method handlers when an AI app closes its connection', async () => {
	let polls = 0;
	const invoke = vi.fn(async (command: string) => {
		if (command === 'desktop_build') return supportedBuild;
		if (command !== 'desktop_next') return undefined;
		return polls++
			? new Promise(() => {})
			: { id: '9', session: 's', name: '$session.closed', arguments: {} };
	});
	const heard: (string | undefined)[] = [];
	const listener = (session?: string) => void heard.push(session);
	SESSION_CLOSED.push(listener);
	try {
		vi.stubGlobal('window', { __TAURI__: { core: { invoke } } });
		vi.stubGlobal('addEventListener', vi.fn());
		startDesktop();
		// A handler that keeps subscriptions per connection forgets them here: a closed connection unsubscribes nothing.
		await vi.waitFor(() => expect(heard).toEqual(['s']));
		// The poll goes on once every part of the app has cleared that connection.
		// Those parts load on demand, which takes seconds on a busy machine.
		await vi.waitFor(() => expect(polls).toBe(2), { timeout: 15_000 });
	} finally {
		SESSION_CLOSED.splice(SESSION_CLOSED.indexOf(listener), 1);
	}
});

it.each(['incompatible', 'disconnected'] as const)(
	'stops polling a %s dispatcher and surfaces its status once',
	async (failure) => {
		vi.useFakeTimers();
		const invoke = vi.fn(async (command: string) => {
			if (command === 'desktop_build') return supportedBuild;
			throw failure;
		});
		vi.stubGlobal('window', { __TAURI__: { core: { invoke } } });
		vi.stubGlobal('addEventListener', vi.fn());
		startDesktop();
		await vi.waitFor(() => expect(get(desktopDispatcherFailure)).toBe(failure));
		await vi.advanceTimersByTimeAsync(5_000);
		const polls = invoke.mock.calls.filter(([command]) => command === 'desktop_next');
		expect(polls).toHaveLength(1);
	}
);
