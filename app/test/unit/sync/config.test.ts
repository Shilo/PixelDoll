import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	vi.resetModules();
});

it.each([false, true])(
	'offers configured provider sign-in, with GitHub only in the browser (desktop: %s)',
	async (desktop) => {
		vi.stubEnv('DEV', true);
		vi.stubGlobal('window', desktop ? { __TAURI__: { core: { invoke: vi.fn() } } } : {});
		vi.stubGlobal('localStorage', {
			getItem: () =>
				JSON.stringify({
					googleClientId: 'google',
					dropboxAppKey: 'dropbox',
					githubClientId: 'github',
					tokenEndpoint: 'https://token.example'
				})
		});
		const { SYNC_CONFIG } = await import('../../../src/lib/sync/config.ts');
		expect([
			SYNC_CONFIG.googleClientId,
			SYNC_CONFIG.dropboxAppKey,
			SYNC_CONFIG.githubClientId
		]).toEqual(desktop ? ['google', 'dropbox', ''] : ['google', 'dropbox', 'github']);
	}
);

it('uses the same Dropbox app in fresh browsers, pilot browsers and OAuth returns', async () => {
	vi.stubEnv('DEV', false);
	vi.stubGlobal('localStorage', {
		getItem: vi.fn(() => {
			throw new DOMException('Storage unavailable', 'SecurityError');
		})
	});
	const configured = async (path: string) => {
		vi.resetModules();
		vi.stubGlobal('location', new URL(path, 'https://pixeldoll.app'));
		const { SYNC_CONFIG } = await import('../../../src/lib/sync/config.ts');
		return SYNC_CONFIG.dropboxAppKey;
	};
	expect(await configured('/')).toBe('ax0fxged57howsr');
	expect(await configured('/?dropboxPilot=1')).toBe('ax0fxged57howsr');
	expect(await configured('/?code=example&state=example')).toBe('ax0fxged57howsr');
	// Desktop signs in through the pixeldoll:// hand-off with the same app.
	vi.stubGlobal('window', { __TAURI__: { core: { invoke: vi.fn() } } });
	expect(await configured('/')).toBe('ax0fxged57howsr');
});
