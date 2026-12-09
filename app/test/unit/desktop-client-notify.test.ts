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
	// A token is a string or a number; anything else asks for nothing.
	expect(wantsProgress({ meta: { progressToken: null } })).toBe(false);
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
	const progress = () => sent.map(({ params }) => (params as { progress: number }).progress);
	const [first] = progress();
	expect(sent).toEqual(
		[first, first + 10].map((progress) => ({
			session: 's',
			call: 'c',
			method: 'notifications/progress',
			// The shell writes the client's token.
			params: { progress, message: 'PixelDoll is still working.' }
		}))
	);
	stop();
	await vi.advanceTimersByTimeAsync(PROGRESS_INTERVAL * 3);
	expect(sent).toHaveLength(2);

	// The same request continues as a second call after a question: under its one token the value still only grows.
	const stopSecond = reportProgress({ id: 'd', session: 's' });
	await vi.advanceTimersByTimeAsync(PROGRESS_INTERVAL);
	stopSecond();
	expect(sent[2]).toMatchObject({ call: 'd' });
	expect(progress()[2]).toBeGreaterThan(progress()[1]);
});

it('keeps reporting after one the shell refused', async () => {
	vi.useFakeTimers();
	// The second is refused, for example because the connection has had its share for that second.
	const sent = shell(() => sent.length !== 2);
	const stop = reportProgress({ id: 'c', session: 's' });
	await vi.advanceTimersByTimeAsync(PROGRESS_INTERVAL * 4);
	stop();
	expect(sent).toHaveLength(4);
});
