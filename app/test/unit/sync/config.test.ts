import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	vi.resetModules();
});

it.each([false, true])(
	'offers configured provider sign-in only in the browser (desktop: %s)',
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
		]).toEqual(desktop ? ['', '', ''] : ['google', 'dropbox', 'github']);
	}
);

it('makes Dropbox available only to browser profiles joining the pilot', async () => {
	vi.stubEnv('DEV', false);
	const prefs = new Map<string, string>();
	vi.stubGlobal('localStorage', {
		getItem: (key: string) => prefs.get(key) ?? null,
		setItem: (key: string, value: string) => prefs.set(key, value)
	});
	const configured = async (path: string) => {
		vi.resetModules();
		vi.stubGlobal('location', new URL(path, 'https://pixeldoll.app'));
		const { SYNC_CONFIG } = await import('../../../src/lib/sync/config.ts');
		return SYNC_CONFIG.dropboxAppKey;
	};

	expect(await configured('/')).toBe('');
	const existingTab = (await import('../../../src/lib/sync/config.ts')).SYNC_CONFIG;
	expect(await configured('/?dropboxPilot=0')).toBe('');
	const pilotKey = await configured('/?dropboxPilot=1');
	expect(pilotKey).not.toBe('');
	expect(existingTab.dropboxAppKey).toBe(pilotKey);
	expect(await configured('/?code=example&state=example')).toBe(pilotKey);
	expect(await configured('/')).toBe(pilotKey);
	vi.stubGlobal('window', { __TAURI__: { core: { invoke: vi.fn() } } });
	expect(await configured('/?dropboxPilot=1')).toBe('');
	prefs.clear();
	expect(await configured('/?dropboxPilot=1')).toBe('');
	expect(prefs.size).toBe(0);
});
