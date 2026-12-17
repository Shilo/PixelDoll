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
	auth.complete.mockReset();
	auth.read.mockReset().mockResolvedValue(undefined);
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
	// A browser ends a closed page's Web Locks and channels; Node would keep them acting on the next one.
	vi.stubGlobal('navigator', {});
	vi.stubGlobal('BroadcastChannel', undefined);
	vi.stubGlobal('requestAnimationFrame', (run: () => void) => setTimeout(run));
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
});

/** Loads the app at `href` as a page of the same tab, and records why it says a sign-in did not finish. The sign-in
 *  mocks count this page's calls only. */
async function page(href: string) {
	auth.complete.mockClear();
	auth.read.mockClear();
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
const called = (mock: typeof auth.read) => until(() => expect(mock).toHaveBeenCalled());
const painted = () =>
	new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
/** Startup loaded Cloud Sync by itself and has finished, so nothing of it runs on into the next page. */
async function loaded() {
	await called(auth.read);
	// Only waits: startup has already called it, and it runs once per page.
	await (await import('../../../src/lib/sync/client.ts')).start();
	await painted();
}

test.each(['dropbox', 'google'])(
	'a reload right after a %s sign-in still finds the connection',
	async (provider) => {
		auth.complete.mockResolvedValue({ ...account, provider });
		// The connection is never read back, as when the page reloads first.
		auth.read.mockReturnValue(never);
		await page(RETURNED);
		await called(auth.read);
		expect(auth.complete).toHaveBeenCalledOnce();
		expect(session.size).toBe(0);
		expect(local.has(CONNECTED)).toBe(true);
	}
);

test('a GitHub or failed sign-in does not count as a Cloud Sync connection', async () => {
	const noted = vi.spyOn(local, 'set');
	for (const finish of [
		() => auth.complete.mockResolvedValue({ ...account, provider: 'github' }),
		() => auth.complete.mockRejectedValue(new Error('declined'))
	]) {
		finish();
		await page(RETURNED);
		await loaded();
		expect(auth.complete).toHaveBeenCalledOnce();
		expect(session.size).toBe(0);
	}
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
	await called(auth.complete);
	expect(asked).not.toHaveBeenCalled();
	expect(address.href).toBe(HOME);
	expect(JSON.stringify([...session, ...local])).not.toMatch(/one-use-code|secret-state/);

	// Closed again before the saved connection could be read: still not settled.
	if (!connected) {
		auth.read.mockReturnValue(never);
		await page(HOME);
		await called(auth.read);
		expect(session.size).toBe(1);
	}
	auth.read.mockResolvedValue(saved);
	const reloaded = await page(HOME);
	await loaded();
	expect(session.size).toBe(0);
	// The code is never sent again.
	expect(auth.complete).not.toHaveBeenCalled();
	expect(reloaded.asked.mock.calls).toEqual(reported ? [['interrupted']] : []);
	expect(local.has(CONNECTED)).toBe(!!saved);

	const again = await page(HOME);
	if (saved) await loaded();
	else await painted();
	expect(again.asked).not.toHaveBeenCalled();
});
