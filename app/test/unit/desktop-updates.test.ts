import { afterEach, expect, it, vi } from 'vitest';
import { checkDesktopUpdate } from '../../src/desktop/desktopUpdates.ts';
import { browserDesktopPlatforms, desktopRelease } from '../../src/lib/desktopReleases.ts';

const build = { version: '0.1.0', platform: 'windows-x86_64' };
const manifest = (version: string, tag = `desktop-v${version}`) =>
	Response.json({
		schema: 1,
		platforms: { [build.platform]: { version, tag } }
	});

afterEach(() => vi.unstubAllGlobals());

it('offers only a matching desktop OS and skips the feed on mobile and ChromeOS', async () => {
	const fetcher = vi.fn(async () => manifest('0.2.0'));
	vi.stubGlobal('fetch', fetcher);
	for (const device of [
		{ userAgent: 'Android Linux Mobile', platform: 'Linux', maxTouchPoints: 5 },
		{ userAgent: 'Macintosh', platform: 'MacIntel', maxTouchPoints: 5 },
		{ userAgent: 'CrOS Linux', platform: 'Linux', maxTouchPoints: 0 }
	])
		await expect(desktopRelease(browserDesktopPlatforms(device))).resolves.toBeUndefined();
	expect(fetcher).not.toHaveBeenCalled();

	const windows = { userAgent: 'Windows NT 10.0', platform: 'Win32', maxTouchPoints: 0 };
	await expect(desktopRelease(browserDesktopPlatforms(windows))).resolves.toMatchObject({
		url: 'https://github.com/Shilo/PixelDoll/releases/tag/desktop-v0.2.0'
	});
	await expect(
		desktopRelease(browserDesktopPlatforms({ ...windows, userAgent: 'Linux x86_64' }))
	).resolves.toBeUndefined();
});

it('offers a newer package for the installed target using a fixed release origin', async () => {
	const fetcher = vi.fn(async () => manifest('0.2.0', 'v1.8.12'));
	vi.stubGlobal('fetch', fetcher);
	const olderShell = { ...build, updates: false };
	await expect(checkDesktopUpdate(olderShell)).resolves.toEqual({
		kind: 'available',
		version: '0.2.0',
		url: 'https://github.com/Shilo/PixelDoll/releases/tag/v1.8.12'
	});
	expect(fetcher).toHaveBeenCalledExactlyOnceWith(
		'https://pixeldoll.app/releases/desktop.json',
		expect.objectContaining({ credentials: 'omit', redirect: 'error' })
	);
});

it('keeps isolated builds and unsupported targets off the network', async () => {
	const fetcher = vi.fn(async () => manifest('0.0.99'));
	vi.stubGlobal('fetch', fetcher);
	await expect(checkDesktopUpdate({ ...build, testIsolation: true })).resolves.toEqual({
		kind: 'unavailable'
	});
	await expect(checkDesktopUpdate({ ...build, platform: 'freebsd-x86_64' })).resolves.toEqual({
		kind: 'unavailable'
	});
	expect(fetcher).not.toHaveBeenCalled();
});

it('handles an unpublished feed or missing or older platform packages', async () => {
	const fetcher = vi.fn(async () => manifest('0.0.99'));
	vi.stubGlobal('fetch', fetcher);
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
