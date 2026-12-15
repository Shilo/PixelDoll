// The shell keeps one reload fence per page, and the quit flow, a quiet update resume and a page reload can overlap:
// one of them giving up must not let AI app work in while another still hands off.
import { afterEach, expect, test, vi } from 'vitest';

afterEach(() => {
	vi.useRealTimers();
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

test('a fence reply that never comes neither holds back later commands nor keeps its holder', async () => {
	vi.useFakeTimers();
	let hang = true;
	const invoke = vi.fn((_command: string, _args?: { pending?: boolean }) =>
		hang ? new Promise<undefined>(() => {}) : Promise.resolve(undefined)
	);
	vi.stubGlobal('window', { __TAURI__: { core: { invoke } }, isSecureContext: true });
	const { holdReloadFence } = await import('../../src/desktop/native.ts');

	const first = holdReloadFence('7');
	const lost = expect(first).rejects.toThrow('PixelDoll did not answer.');
	await vi.advanceTimersByTimeAsync(0);
	hang = false;
	const second = holdReloadFence('7');
	await vi.advanceTimersByTimeAsync(10_000);
	await lost;
	const release = await second;
	await release();
	expect(invoke).toHaveBeenLastCalledWith('desktop_prepare_reload', {
		rendererGeneration: '7',
		pending: false
	});
});

test('a release reaches the shell before the next acquire sent with it', async () => {
	const sent: boolean[] = [];
	let answer = () => {};
	const invoke = vi.fn((_command: string, args?: { pending?: boolean }) => {
		sent.push(args?.pending === true);
		return new Promise<undefined>((resolve) => (answer = () => resolve(undefined)));
	});
	vi.stubGlobal('window', { __TAURI__: { core: { invoke } }, isSecureContext: true });
	const { holdReloadFence } = await import('../../src/desktop/native.ts');

	const first = holdReloadFence('7');
	await Promise.resolve();
	answer();
	const release = await first;
	const released = release();
	const second = holdReloadFence('7');
	// The acquire waits until the shell has answered the release.
	await vi.waitFor(() => expect(sent).toEqual([true, false]));
	await new Promise((settle) => setTimeout(settle, 10));
	expect(sent).toEqual([true, false]);
	answer();
	await released;
	await vi.waitFor(() => expect(sent).toEqual([true, false, true]));
	answer();
	await second;
});
