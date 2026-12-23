import { afterEach, expect, it, vi } from 'vitest';
import { checkDesktopUpdate } from '../../src/desktop/desktopUpdates.ts';
import {
	browserDesktopPlatforms,
	browserDesktopRelease,
	desktopOs,
	desktopRelease
} from '../../src/lib/desktopReleases.ts';

const build = { version: '0.1.0', platform: 'windows-x86_64' };
const manifest = (version: string, tag = `desktop-v${version}`) =>
	Response.json({
		schema: 1,
		platforms: {
			[build.platform]: {
				version,
				tag,
				download: `https://github.com/Shilo/PixelDoll/releases/download/${tag}/PixelDoll_${version}_x64-setup.exe`
			}
		}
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
	).resolves.toBeNull();
});

it('offers ARM Linux no x86_64 package', async () => {
	const tag = 'desktop-v0.2.0';
	const download = `https://github.com/Shilo/PixelDoll/releases/download/${tag}/PixelDoll_0.2.0_amd64.deb`;
	vi.stubGlobal('fetch', async () =>
		Response.json({ schema: 1, platforms: { 'linux-x86_64': { version: '0.2.0', tag, download } } })
	);
	const chromium = { userAgent: 'X11; Linux x86_64', platform: 'Linux x86_64', maxTouchPoints: 0 };
	const hinted = (architecture: string) => ({
		...chromium,
		userAgentData: { getHighEntropyValues: async () => ({ architecture }) }
	});
	for (const arm of [
		{ ...chromium, userAgent: 'X11; Linux aarch64; rv:140.0', platform: 'Linux aarch64' },
		{ ...chromium, platform: 'Linux armv7l' },
		// Chromium reports x86_64 in both strings on every Linux computer.
		hinted('arm')
	]) {
		vi.stubGlobal('navigator', arm);
		await expect(browserDesktopRelease()).resolves.toBeNull();
		expect(desktopOs(browserDesktopPlatforms(arm))).toBe('linux');
	}
	const refused = {
		...chromium,
		userAgentData: { getHighEntropyValues: () => Promise.reject(new Error('Not allowed')) }
	};
	for (const intel of [chromium, hinted('x86'), refused]) {
		vi.stubGlobal('navigator', intel);
		await expect(browserDesktopRelease()).resolves.toMatchObject({ download });
	}
});

it('prefers the installable build when two builds for one computer share a version', async () => {
	const tag = 'desktop-v0.2.0';
	vi.stubGlobal('fetch', async () =>
		Response.json({
			schema: 1,
			platforms: {
				'macos-aarch64': { version: '0.2.0', tag },
				'macos-x86_64': {
					version: '0.2.0',
					tag,
					download: `https://github.com/Shilo/PixelDoll/releases/download/${tag}/PixelDoll_0.2.0_x64.dmg`
				}
			}
		})
	);
	const mac = { userAgent: 'Macintosh', platform: 'MacIntel', maxTouchPoints: 0 };
	await expect(desktopRelease(browserDesktopPlatforms(mac))).resolves.toMatchObject({
		download: `https://github.com/Shilo/PixelDoll/releases/download/${tag}/PixelDoll_0.2.0_x64.dmg`
	});
});

it('offers a newer package for the installed target using a fixed release origin', async () => {
	const fetcher = vi.fn(async () => manifest('0.2.0', 'v1.8.12'));
	vi.stubGlobal('fetch', fetcher);
	const olderShell = { ...build, updates: false };
	// The update notice offers the release page only, never the feed's installer.
	await expect(checkDesktopUpdate(olderShell)).resolves.toStrictEqual({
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

it('offers each system its own installer from the release, never the Mac updater payload', async () => {
	const base = 'https://github.com/Shilo/PixelDoll/releases/download/desktop-v1.2.0/';
	const entry = (file: string, download?: string) => ({
		version: '1.2.0',
		tag: 'desktop-v1.2.0',
		url: base + file,
		signature: 'sig',
		...(download === undefined ? {} : { download })
	});
	const feed = (platforms: Record<string, unknown>) =>
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => Response.json({ schema: 1, platforms }))
		);
	const page = 'https://github.com/Shilo/PixelDoll/releases/tag/desktop-v1.2.0';
	const os = {
		windows: { userAgent: 'Windows NT 10.0', platform: 'Win32', maxTouchPoints: 0 },
		mac: {
			userAgent: 'Macintosh; Intel Mac OS X 10_15_7',
			platform: 'MacIntel',
			maxTouchPoints: 0
		},
		linux: { userAgent: 'X11; Linux x86_64', platform: 'Linux x86_64', maxTouchPoints: 0 }
	};
	expect(desktopOs(browserDesktopPlatforms(os.windows))).toBe('windows');
	expect(desktopOs(browserDesktopPlatforms(os.mac))).toBe('mac');
	expect(desktopOs(browserDesktopPlatforms(os.linux))).toBe('linux');
	expect(desktopOs([])).toBeUndefined();

	feed({
		'windows-x86_64': entry(
			'PixelDoll_1.2.0_x64-setup.exe',
			base + 'PixelDoll_1.2.0_x64-setup.exe'
		),
		'macos-aarch64': entry(
			'PixelDoll_1.2.0_universal.app.tar.gz',
			base + 'PixelDoll_1.2.0_universal.dmg'
		),
		'macos-x86_64': entry(
			'PixelDoll_1.2.0_universal.app.tar.gz',
			base + 'PixelDoll_1.2.0_universal.dmg'
		),
		'linux-x86_64': entry('PixelDoll_1.2.0_amd64.deb', base + 'PixelDoll_1.2.0_amd64.deb')
	});
	for (const [name, file] of [
		['windows', 'PixelDoll_1.2.0_x64-setup.exe'],
		['mac', 'PixelDoll_1.2.0_universal.dmg'],
		['linux', 'PixelDoll_1.2.0_amd64.deb']
	] as const)
		await expect(desktopRelease(browserDesktopPlatforms(os[name]))).resolves.toEqual({
			version: '1.2.0',
			url: page,
			download: base + file
		});

	// Without `download`, nothing is offered, not even an updater URL that is itself an installer.
	feed({ 'windows-x86_64': entry('PixelDoll_1.2.0_x64-setup.exe') });
	await expect(desktopRelease(browserDesktopPlatforms(os.windows))).resolves.toEqual({
		version: '1.2.0',
		url: page
	});

	// Another release, host, folder or file kind is never offered as the download.
	for (const download of [
		'https://github.com/Shilo/PixelDoll/releases/download/desktop-v1.1.0/PixelDoll_1.1.0_x64-setup.exe',
		'https://example.com/Shilo/PixelDoll/releases/download/desktop-v1.2.0/PixelDoll.exe',
		`${base}nested/PixelDoll.exe`,
		`${base}PixelDoll.exe?x=1`,
		`${base}.exe`,
		`${base}PixelDoll.zip`,
		// Another system's installer from the same release.
		`${base}PixelDoll_1.2.0_x64-setup.exe`,
		7
	]) {
		feed({ 'linux-x86_64': entry('PixelDoll_1.2.0_universal.app.tar.gz', download as string) });
		await expect(desktopRelease(browserDesktopPlatforms(os.linux))).resolves.toEqual({
			version: '1.2.0',
			url: page
		});
	}
});
