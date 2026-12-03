import { expect, it, vi } from 'vitest';
import { IndexedSyncStore } from '../../../src/lib/sync/core/store.ts';

it('retries an open after a blocked request and closes the late connection', async () => {
	const first = { onblocked: () => {}, onsuccess: () => {}, result: { close: vi.fn() } };
	const later = { onsuccess: () => {}, result: { transaction: vi.fn(), close: vi.fn() } };
	const transaction = {
		oncomplete: () => {},
		objectStore: () => ({ get: () => ({ result: 'saved value' }) })
	};
	later.result.transaction.mockImplementation(() => {
		queueMicrotask(() => transaction.oncomplete());
		return transaction;
	});
	const open = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(later);
	vi.stubGlobal('indexedDB', { open });
	try {
		const store = new IndexedSyncStore();
		const blocked = store.get('kv', 'test');
		first.onblocked();
		await expect(blocked).rejects.toThrow('held by another tab');

		const retry = store.get('kv', 'test');
		later.onsuccess();
		await expect(retry).resolves.toBe('saved value');
		first.onsuccess();
		expect(first.result.close).toHaveBeenCalledOnce();
		expect(later.result.close).not.toHaveBeenCalled();
		await expect(store.get('kv', 'test')).resolves.toBe('saved value');
		expect(open).toHaveBeenCalledTimes(2);
	} finally {
		vi.unstubAllGlobals();
	}
});
