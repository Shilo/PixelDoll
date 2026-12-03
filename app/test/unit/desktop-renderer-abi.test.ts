import { get } from 'svelte/store';
import { afterEach, expect, it, vi } from 'vitest';
import { fenceDesktopPageReload, selectDesktopRendererAbi } from '../../src/desktop/native.ts';
import { startDesktop } from '../../src/desktop/start.ts';
import { desktopDispatcherFailure } from '../../src/desktop/studioWork.ts';

vi.mock('../../src/desktop/approvals.ts', () => ({ installApprovals: () => () => {} }));
vi.mock('../../src/desktop/downloadFeedback.ts', () => ({
	listenForDownloads: async () => () => {}
}));

const supportedBuild = { rendererAbiMin: 2, rendererAbiMax: 2, rendererGeneration: '2' };

afterEach(() => {
	desktopDispatcherFailure.set(undefined);
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

it('requires an ABI range including ABI 2 and picks the highest overlap', () => {
	const scalarOnly = { rendererAbi: 2, rendererGeneration: '2' };
	expect(selectDesktopRendererAbi(scalarOnly)).toBeUndefined();
	expect(selectDesktopRendererAbi({ rendererAbiMin: 1, rendererAbiMax: 1 })).toBeUndefined();
	expect(selectDesktopRendererAbi({ rendererAbiMin: 2 })).toBeUndefined();
	expect(selectDesktopRendererAbi(supportedBuild)).toBe(2);
	expect(selectDesktopRendererAbi({ rendererAbiMin: 1, rendererAbiMax: 50 })).toBe(2);
	expect(selectDesktopRendererAbi({ rendererAbiMin: 3, rendererAbiMax: 50 })).toBeUndefined();
});

it('requires the reload fence in the advertised renderer features', async () => {
	const invoke = vi.fn().mockResolvedValueOnce({
		...supportedBuild,
		rendererReloadFence: true
	});
	vi.stubGlobal('window', { __TAURI__: { core: { invoke } } });

	expect(await fenceDesktopPageReload()).toBeUndefined();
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
