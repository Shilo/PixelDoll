// The shell keeps one reload fence per page, and the quit flow, a quiet update resume and a page reload can overlap:
// one of them giving up must not let AI app work in while another still hands off.
import { afterEach, expect, test, vi } from 'vitest';

afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
});

test('the reload fence lifts only when every holder releases it', async () => {
	const invoke = vi.fn(async (_command: string, _args?: { pending?: boolean }) => undefined);
	vi.stubGlobal('window', { __TAURI__: { core: { invoke } }, isSecureContext: true });
	const { holdReloadFence } = await import('../../src/desktop/native.ts');
	const lifted = () =>
		invoke.mock.calls.filter(
			([command, args]) => command === 'desktop_prepare_reload' && args?.pending === false
		).length;

	const releaseQuit = await holdReloadFence('7');
	const releaseResume = await holdReloadFence('7');
	await releaseResume();
	await releaseResume();
	expect(lifted()).toBe(0);

	await releaseQuit();
	expect(lifted()).toBe(1);
	expect(invoke).toHaveBeenLastCalledWith('desktop_prepare_reload', {
		rendererGeneration: '7',
		pending: false
	});
});

test('a holder whose request fails still lifts the fence another holder left to it', async () => {
	let fail = false;
	const invoke = vi.fn(async (_command: string, _args?: { pending?: boolean }) => {
		if (fail && _args?.pending === true) throw new Error('disconnected');
	});
	vi.stubGlobal('window', { __TAURI__: { core: { invoke } }, isSecureContext: true });
	const { holdReloadFence } = await import('../../src/desktop/native.ts');

	const releaseFirst = await holdReloadFence('7');
	fail = true;
	const second = holdReloadFence('7');
	await releaseFirst();
	await expect(second).rejects.toThrow('disconnected');
	expect(invoke).toHaveBeenLastCalledWith('desktop_prepare_reload', {
		rendererGeneration: '7',
		pending: false
	});
});
