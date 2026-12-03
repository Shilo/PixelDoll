import { afterEach, expect, it, vi } from 'vitest';
import { checkDesktopUpdate } from '../../src/desktop/desktopUpdates.ts';

const build = { version: '0.1.0', platform: 'windows-x86_64', updates: true };
const manifest = (version: string, tag = `desktop-v${version}`) =>
	Response.json({
		schema: 1,
		platforms: { [build.platform]: { version, tag } }
	});

afterEach(() => vi.unstubAllGlobals());

it('offers a newer package for the installed target using a fixed release origin', async () => {
	const fetcher = vi.fn(async () => manifest('0.2.0', 'v1.8.12'));
	vi.stubGlobal('fetch', fetcher);
	await expect(checkDesktopUpdate(build)).resolves.toEqual({
		kind: 'available',
		version: '0.2.0',
		url: 'https://github.com/Shilo/PixelDoll/releases/tag/v1.8.12'
	});
	expect(fetcher).toHaveBeenCalledExactlyOnceWith(
		'https://pixeldoll.app/releases/desktop.json',
		expect.objectContaining({ credentials: 'omit', redirect: 'error' })
	);
});

it('keeps disabled builds off the network and handles missing or older platform packages', async () => {
	const fetcher = vi.fn(async () => manifest('0.0.99'));
	vi.stubGlobal('fetch', fetcher);
	await expect(checkDesktopUpdate({ ...build, updates: false })).resolves.toEqual({
		kind: 'unavailable'
	});
	expect(fetcher).not.toHaveBeenCalled();
	await expect(checkDesktopUpdate({ ...build, platform: 'linux-x86_64' })).resolves.toEqual({
		kind: 'unavailable'
	});
	await expect(checkDesktopUpdate(build)).resolves.toEqual({ kind: 'current' });
	fetcher.mockResolvedValueOnce(new Response(null, { status: 404 }));
	await expect(checkDesktopUpdate(build)).resolves.toEqual({ kind: 'unavailable' });
});

it('refuses external and mismatched tags and surfaces transport failures', async () => {
	const fetcher = vi.fn(async () => manifest('0.2.0', 'https://example.test/installer'));
	vi.stubGlobal('fetch', fetcher);
	await expect(checkDesktopUpdate(build)).rejects.toThrow('Invalid desktop release entry');
	fetcher.mockResolvedValueOnce(manifest('0.2.0', 'desktop-v0.1.1'));
	await expect(checkDesktopUpdate(build)).rejects.toThrow('Invalid desktop release entry');
	fetcher.mockResolvedValueOnce(new Response(null, { status: 503 }));
	await expect(checkDesktopUpdate(build)).rejects.toThrow('Cannot load desktop releases');
});

it('passes cancellation from the About panel to the network request', async () => {
	const controller = new AbortController();
	vi.stubGlobal(
		'fetch',
		vi.fn(async (_url: string, init: RequestInit) => {
			init.signal?.throwIfAborted();
			return manifest('0.2.0');
		})
	);
	controller.abort();
	await expect(checkDesktopUpdate(build, controller.signal)).rejects.toMatchObject({
		name: 'AbortError'
	});
});
