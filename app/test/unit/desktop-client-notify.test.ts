import { afterEach, expect, it, vi } from 'vitest';
import {
	clientNotify,
	PROGRESS_INTERVAL,
	reportProgress,
	wantsProgress
} from '../../src/desktop/clientNotify.ts';

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

function shell(answer: (args: Record<string, unknown>) => unknown) {
	const sent: Record<string, unknown>[] = [];
	const invoke = vi.fn(async (command: string, args: Record<string, unknown>) => {
		expect(command).toBe('desktop_client_notify');
		sent.push(args);
		return answer(args);
	});
	vi.stubGlobal('window', { __TAURI__: { core: { invoke } } });
	return sent;
}

it('sends a notification to one connection and reports whether the shell took it', async () => {
	const sent = shell(({ call }) => call === 'running');
	const notice = {
		session: 's',
		method: 'notifications/message',
		params: { level: 'info', data: 'x' }
	};
	expect(await clientNotify({ ...notice, call: 'running' })).toBe(true);
	expect(await clientNotify({ ...notice, call: 'ended' })).toBe(false);
	expect(sent).toEqual([
		{ ...notice, call: 'running' },
		{ ...notice, call: 'ended' }
	]);
});

it('never throws for a notification the shell refuses or cannot send', async () => {
	shell(() => {
		throw 'invalid_message';
	});
	expect(await clientNotify({ session: 's', method: 'tools/call' })).toBe(false);
	// A shell without the command (the page outside PixelDoll Desktop) is the same: nothing is sent.
	vi.stubGlobal('window', {});
	expect(await clientNotify({ session: 's', method: 'notifications/message' })).toBe(false);
});

it('reads from the request whether the AI app asked for progress', () => {
	expect(wantsProgress({ meta: { progressToken: 0 } })).toBe(true);
	expect(wantsProgress({ meta: { progressToken: 'p' }, capabilities: {} })).toBe(true);
	expect(wantsProgress({ meta: {} })).toBe(false);
	expect(wantsProgress({ capabilities: {} })).toBe(false);
	expect(wantsProgress(undefined)).toBe(false);
});

it('reports that a long call is still running until the call ends', async () => {
	vi.useFakeTimers();
	const sent = shell(() => true);
	const stop = reportProgress({ id: 'c', session: 's' });
	// A call that ends quickly says nothing.
	await vi.advanceTimersByTimeAsync(PROGRESS_INTERVAL - 1);
	expect(sent).toEqual([]);
	await vi.advanceTimersByTimeAsync(1 + PROGRESS_INTERVAL);
	expect(sent).toEqual(
		[10, 20].map((progress) => ({
			session: 's',
			call: 'c',
			method: 'notifications/progress',
			// The shell writes the client's token, and the value only ever grows.
			params: { progress, message: 'PixelDoll is still working.' }
		}))
	);
	stop();
	await vi.advanceTimersByTimeAsync(PROGRESS_INTERVAL * 3);
	expect(sent).toHaveLength(2);
});

it('stops reporting once the shell has nowhere to send it', async () => {
	vi.useFakeTimers();
	const sent = shell(() => sent.length < 2);
	reportProgress({ id: 'c', session: 's' });
	await vi.advanceTimersByTimeAsync(PROGRESS_INTERVAL * 6);
	// The second was refused (the call ended, or the connection closed), so there is no third.
	expect(sent).toHaveLength(2);
});
