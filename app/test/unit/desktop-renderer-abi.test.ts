import { get } from 'svelte/store';
import { afterEach, expect, it, vi } from 'vitest';
import { fenceDesktopPageReload, selectDesktopRendererAbi } from '../../src/desktop/native.ts';
import { startDesktop } from '../../src/desktop/start.ts';
import { desktopDispatcherFailure } from '../../src/desktop/studioWork.ts';

vi.mock('../../src/desktop/approvals.ts', () => ({ installApprovals: () => () => {} }));
vi.mock('../../src/desktop/downloadFeedback.ts', () => ({
	listenForDownloads: async () => () => {}
}));

const supportedBuild = { rendererAbiMin: 2, rendererAbiMax: 3, rendererGeneration: '2' };

afterEach(() => {
	desktopDispatcherFailure.set(undefined);
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

it('accepts any shell range overlapping ABI 2 to 3 and picks the highest overlap', () => {
	const scalarOnly = { rendererAbi: 3, rendererGeneration: '2' };
	expect(selectDesktopRendererAbi(scalarOnly)).toBeUndefined();
	expect(selectDesktopRendererAbi({ rendererAbiMin: 1, rendererAbiMax: 1 })).toBeUndefined();
	expect(selectDesktopRendererAbi({ rendererAbiMin: 2 })).toBeUndefined();
	expect(selectDesktopRendererAbi(supportedBuild)).toBe(3);
	// The installed shells before the registration object, and those built while the site required it.
	expect(selectDesktopRendererAbi({ rendererAbiMin: 2, rendererAbiMax: 2 })).toBe(2);
	expect(selectDesktopRendererAbi({ rendererAbiMin: 3, rendererAbiMax: 3 })).toBe(3);
	expect(selectDesktopRendererAbi({ rendererAbiMin: 1, rendererAbiMax: 50 })).toBe(3);
	expect(selectDesktopRendererAbi({ rendererAbiMin: 4, rendererAbiMax: 50 })).toBeUndefined();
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
		rendererGeneration: '4',
		rendererFeatures: ['reload-fence', 'hosted-ai-settings']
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

it.each([
	['an ABI 2 shell', 2, 'the bare tool array'],
	['an ABI 3 shell', 3, 'tools, instructions and profiles']
] as const)('registers with %s %s', async (_, rendererAbiMax, shape) => {
	vi.useFakeTimers();
	let catalog: unknown;
	const invoke = vi.fn(async (command: string, args?: { catalog?: unknown }) => {
		if (command === 'desktop_build') return { ...supportedBuild, rendererAbiMax };
		catalog ??= args?.catalog;
		throw 'disconnected';
	});
	vi.stubGlobal('window', { __TAURI__: { core: { invoke } } });
	vi.stubGlobal('addEventListener', vi.fn());
	startDesktop();
	await vi.waitFor(() => expect(get(desktopDispatcherFailure)).toBe('disconnected'));
	if (shape === 'the bare tool array') {
		expect(Array.isArray(catalog)).toBe(true);
		expect((catalog as { name: string }[]).some(({ name }) => name === 'render_frames')).toBe(true);
	} else {
		const registration = catalog as {
			tools: { name: string }[];
			instructions: string;
			profiles: unknown;
		};
		expect(registration.tools.some(({ name }) => name === 'render_frames')).toBe(true);
		expect(registration.instructions).toContain('pixeldoll_overview');
		expect(registration.profiles).toHaveProperty('default');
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
