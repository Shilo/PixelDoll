import { afterEach, expect, test, vi } from 'vitest';

const auth = vi.hoisted(() => ({ complete: vi.fn(), read: vi.fn() }));
vi.mock('../../../src/lib/sync/auth/auth.ts', async (original) => ({
	...(await original<typeof import('../../../src/lib/sync/auth/auth.ts')>()),
	completeSignIn: auth.complete
}));
vi.mock('../../../src/lib/sync/auth/stored-sign-in.ts', () => ({
	readSignIn: auth.read,
	writeSignIn: vi.fn()
}));

afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
});

/** Returns from a provider and reports whether the next startup would load Cloud Sync once the interrupted-sign-in
 *  note is gone. */
async function returned() {
	const local = new Map<string, string>();
	let connectedWhenNoteGoes: boolean | undefined;
	const address = { href: 'https://pixeldoll.app/?code=code&state=state', search: '' };
	vi.stubGlobal('location', address);
	vi.stubGlobal('history', {
		state: null,
		replaceState: (_state: unknown, _title: string, next: string) => (address.href = next)
	});
	vi.stubGlobal('localStorage', {
		getItem: (key: string) => local.get(key) ?? null,
		setItem: (key: string, value: string) => void local.set(key, value),
		removeItem: (key: string) => void local.delete(key)
	});
	vi.stubGlobal('sessionStorage', {
		getItem: () => null,
		setItem: () => {},
		removeItem: () => (connectedWhenNoteGoes = local.has('pixeldoll.cloudSync'))
	});
	vi.stubGlobal('document', { addEventListener: () => {}, visibilityState: 'visible' });
	vi.stubGlobal('addEventListener', () => {});
	vi.resetModules();
	void (await import('../../../src/lib/sync/client.ts')).start();
	await vi.waitFor(() => expect(connectedWhenNoteGoes).toBeDefined());
	return connectedWhenNoteGoes;
}

test.each(['dropbox', 'google'])(
	'a reload right after a %s sign-in still finds the connection',
	async (provider) => {
		auth.complete.mockResolvedValue({ provider, accountId: 'a', refreshToken: 'r' });
		// The connection is never read back, as when the page reloads first.
		auth.read.mockReturnValue(new Promise(() => {}));
		expect(await returned()).toBe(true);
	}
);

test('a GitHub or failed sign-in does not count as a Cloud Sync connection', async () => {
	auth.read.mockResolvedValue(undefined);
	auth.complete.mockResolvedValue({ provider: 'github', accountId: 'a', refreshToken: 'r' });
	expect(await returned()).toBe(false);
	auth.complete.mockRejectedValue(new Error('declined'));
	expect(await returned()).toBe(false);
});
