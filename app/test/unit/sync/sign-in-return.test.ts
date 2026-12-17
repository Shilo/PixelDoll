import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const auth = vi.hoisted(() => ({ complete: vi.fn(), read: vi.fn() }));
vi.mock('../../../src/lib/sync/auth/auth.ts', async (original) => ({
	...(await original<typeof import('../../../src/lib/sync/auth/auth.ts')>()),
	completeSignIn: auth.complete
}));
vi.mock('../../../src/lib/sync/auth/stored-sign-in.ts', () => ({
	readSignIn: auth.read,
	writeSignIn: vi.fn()
}));

const HOME = 'https://pixeldoll.app/';
const RETURNED = HOME + '?code=one-use-code&state=secret-state';
const CONNECTED = 'pixeldoll.cloudSync';
const account = { provider: 'dropbox', accountId: 'a', refreshToken: 'r' };
const never = new Promise<never>(() => {});
let local: Map<string, string>, session: Map<string, string>;

const storage = (values: () => Map<string, string>) => ({
	getItem: (key: string) => values().get(key) ?? null,
	setItem: (key: string, value: string) => void values().set(key, value),
	removeItem: (key: string) => void values().delete(key)
});

beforeEach(() => {
	local = new Map();
	session = new Map();
	auth.read.mockResolvedValue(undefined);
	vi.stubGlobal(
		'localStorage',
		storage(() => local)
	);
	vi.stubGlobal(
		'sessionStorage',
		storage(() => session)
	);
	vi.stubGlobal('document', { addEventListener: () => {}, visibilityState: 'hidden' });
	vi.stubGlobal('addEventListener', () => {});
	// A browser frees a closed page's Web Locks; Node would hold them for the next one.
	vi.stubGlobal('navigator', {});
	vi.stubGlobal('requestAnimationFrame', (run: () => void) => setTimeout(run));
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
});

/** Loads the app at `href` as a page of the same tab, and records why it says a sign-in did not finish. */
async function page(href: string) {
	const address = { href, search: '' };
	vi.stubGlobal('location', address);
	vi.stubGlobal('history', {
		state: null,
		replaceState: (_state: unknown, _title: string, next: string) => (address.href = next)
	});
	vi.resetModules();
	const { startCloudSync, studioHooks } = await import('../../../src/lib/sync/connection.ts');
	const asked = vi.fn();
	studioHooks.signInUnfinished = asked;
	startCloudSync();
	return { address, asked };
}
// Loading Cloud Sync takes a moment on a busy machine.
const until = (check: () => void) => vi.waitFor(check, { timeout: 15_000 });
const settled = () => until(() => expect(session.size).toBe(0));

test.each(['dropbox', 'google'])(
	'a reload right after a %s sign-in still finds the connection',
	async (provider) => {
		auth.complete.mockResolvedValue({ ...account, provider });
		// The connection is never read back, as when the page reloads first.
		auth.read.mockReturnValue(never);
		await page(RETURNED);
		await settled();
		expect(local.has(CONNECTED)).toBe(true);
	}
);

test('a GitHub or failed sign-in does not count as a Cloud Sync connection', async () => {
	const noted = vi.spyOn(local, 'set');
	auth.complete.mockResolvedValue({ ...account, provider: 'github' });
	await page(RETURNED);
	await settled();
	auth.complete.mockRejectedValue(new Error('declined'));
	await page(RETURNED);
	await settled();
	expect(noted).not.toHaveBeenCalled();
});

test.each([
	// A GitHub sign-in for Export looks the same: it is no Cloud Sync connection.
	['a first sign-in that was lost is reported as interrupted', false, undefined, true],
	['a first sign-in that was saved connects without a word', false, account, false],
	// The saved account may be the earlier one.
	['an interrupted change of account is reported as interrupted', true, account, true]
])('%s', async (_, connected, saved, reported) => {
	if (connected) local.set(CONNECTED, '1');
	// The page closes during the exchange.
	auth.complete.mockReturnValue(never);
	const { address, asked } = await page(RETURNED);
	await until(() => expect(auth.complete).toHaveBeenCalled());
	expect(asked).not.toHaveBeenCalled();
	expect(address.href).toBe(HOME);
	expect(JSON.stringify([...session, ...local])).not.toMatch(/one-use-code|secret-state/);

	// Closed again before the saved connection could be read: still not settled.
	if (!connected) {
		auth.read.mockClear().mockReturnValue(never);
		await page(HOME);
		await until(() => expect(auth.read).toHaveBeenCalled());
		expect(session.size).toBe(1);
	}
	auth.read.mockResolvedValue(saved);
	const reloaded = await page(HOME);
	await settled();
	expect(reloaded.asked.mock.calls).toEqual(reported ? [['interrupted']] : []);
	expect(local.has(CONNECTED)).toBe(!!saved);

	const again = await page(HOME);
	await new Promise((resolve) => setTimeout(resolve, 20));
	expect(again.asked).not.toHaveBeenCalled();
});
