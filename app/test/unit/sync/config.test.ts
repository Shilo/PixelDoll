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
