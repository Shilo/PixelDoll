import { expect, it, vi } from 'vitest';
import { Dropbox } from '../../../src/lib/sync/providers/dropbox.ts';
import { DropboxFake } from './fakes/dropbox-fake.ts';

it('waits for a long Retry-After without holding the request open', async () => {
	const now = vi.spyOn(Date, 'now').mockReturnValue(100_000);
	const sleep = vi.fn(async () => {});
	const fetch = vi
		.fn<typeof globalThis.fetch>()
		.mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'retry-after': '90' } }))
		.mockImplementation(new DropboxFake().fetch);
	const provider = new Dropbox(async () => 'test', { fetch, sleep });
	try {
		await expect(provider.list('')).rejects.toMatchObject({
			code: 'failed',
			message: 'The cloud service is rate limited.'
		});
		expect(sleep).not.toHaveBeenCalled();
		now.mockReturnValue(189_999);
		await expect(provider.list('')).rejects.toMatchObject({
			code: 'failed',
			message: 'The cloud service is rate limited.'
		});
		expect(fetch).toHaveBeenCalledTimes(1);
		now.mockReturnValue(190_000);
		await expect(provider.list('')).resolves.toEqual([]);
		expect(fetch).toHaveBeenCalledTimes(2);
	} finally {
		now.mockRestore();
	}
});

it('verifies an accepted small upload without replaying the write', async () => {
	const fake = new DropboxFake();
	const path = 'devices/a.json';
	const bytes = Uint8Array.of(1, 2);
	let uploads = 0;
	const fetch: typeof globalThis.fetch = async (url, init) => {
		const response = await fake.fetch(url, init);
		if (new URL(String(url)).pathname === '/2/files/upload' && ++uploads === 1)
			throw new TypeError('Connection dropped after the write');
		return response;
	};
	const provider = new Dropbox(async () => 'test', { fetch, sleep: async () => {} });

	await expect(provider.put(path, bytes)).resolves.toMatchObject({ path, size: 2 });
	expect(uploads).toBe(1);
	expect(await provider.get(path)).toEqual(bytes);
});
