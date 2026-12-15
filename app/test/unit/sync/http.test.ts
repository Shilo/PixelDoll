import { expect, test, vi } from 'vitest';
import { browserTransport } from '../../../src/lib/sync/providers/http.ts';

test('the browser transport aborts a stalled provider request', async () => {
	const timeout = new AbortController();
	const deadline = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal);
	const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
		const signal = init?.signal;
		if (!signal) return new Response(null);
		return new Promise((_resolve, reject) => {
			signal.addEventListener('abort', () => reject(signal.reason), { once: true });
		});
	});
	try {
		const pending = browserTransport.fetch('https://provider.test');
		timeout.abort(new DOMException('Request timed out', 'TimeoutError'));
		await expect(pending).rejects.toMatchObject({ name: 'TimeoutError' });
	} finally {
		deadline.mockRestore();
		fetch.mockRestore();
	}
});
