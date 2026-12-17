import { afterEach, expect, test, vi } from 'vitest';
import {
	githubTokenSource,
	tokenSource,
	type Credentials,
	type GitHubCredentials
} from '../../../src/lib/sync/auth/auth.ts';
import { readSignIn, writeSignIn } from '../../../src/lib/sync/auth/stored-sign-in.ts';
import { dropboxAccount, revokeDropbox } from '../../../src/lib/sync/providers/dropbox.ts';
import type { Transport } from '../../../src/lib/sync/providers/http.ts';
import { DropboxFake } from './fakes/dropbox-fake.ts';

const CONFIG = {
	googleClientId: 'google-client',
	dropboxAppKey: 'dropbox-key',
	githubClientId: 'github-client',
	githubAppSlug: 'pixeldoll-test',
	tokenEndpoint: 'https://token.test'
};
const dropbox = {
	provider: 'dropbox',
	accountId: 'dbid:1',
	refreshToken: 'secret-refresh',
	email: 'ada@example.com'
} satisfies Credentials;
const github: GitHubCredentials = {
	provider: 'github',
	accountId: '13',
	login: 'sprite-maker',
	grant: 'grant',
	refreshToken: 'secret-r1',
	access: { token: 'secret-a1', expires: 0 }
};

afterEach(() => vi.restoreAllMocks());

/** The kv store every tab of one browser shares: each call is one transaction. */
function browserStore() {
	const kv = new Map<string, unknown>();
	const store = {
		get: async <T>(_: string, key: string) => kv.get(key) as T | undefined,
		put: async (_: string, key: string, value: unknown) => void kv.set(key, value),
		update: async <T>(_: string, key: string, change: (current?: T) => T | undefined) => {
			const next = change(kv.get(key) as T | undefined);
			if (next !== undefined) kv.set(key, next);
			return next;
		}
	};
	return { kv, store, text: (name: string) => JSON.stringify(kv.get(name)) };
}

test('a sign-in saved before encryption keeps working, and its token and Dropbox email leave storage', async () => {
	const { kv, store, text } = browserStore();
	kv.set('credentials', dropbox);
	const { email: _email, ...kept } = dropbox;
	expect(await readSignIn(store, 'credentials')).toEqual(kept);
	expect(text('credentials')).not.toMatch(/secret|ada@/);
	expect(await readSignIn(store, 'credentials')).toEqual(kept);
	expect((kv.get('sign-in-key') as CryptoKey).extractable).toBe(false);

	// Google allows its address to be kept, and a team library connection holds no token.
	const google: Credentials = { ...dropbox, provider: 'google' };
	await writeSignIn(store, 'credentials', google);
	expect(text('credentials')).not.toContain('secret');
	expect(await readSignIn(store, 'credentials')).toEqual(google);
	const team = { provider: 'github', accountId: '13', writes: true };
	kv.set('credentials', team);
	expect(await readSignIn(store, 'credentials')).toBe(team);
});

test('two tabs upgrading at once share one key and both stay signed in', async () => {
	const { kv, store } = browserStore();
	kv.set('credentials', dropbox);
	const tabs = await Promise.all([
		readSignIn(store, 'credentials'),
		readSignIn(store, 'credentials')
	]);
	for (const signIn of [...tabs, await readSignIn(store, 'credentials')])
		expect(signIn).toMatchObject({ refreshToken: 'secret-refresh' });
});

test.each(['rotates', 'disconnects'] as const)(
	'an older tab that %s during the upgrade wins',
	async (change) => {
		const { kv, store } = browserStore();
		kv.set('github-grant', github);
		const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
		vi.spyOn(crypto.subtle, 'encrypt').mockImplementationOnce((...args) => {
			if (change === 'rotates') kv.set('github-grant', { ...github, refreshToken: 'secret-r2' });
			else kv.delete('github-grant');
			return encrypt(...args);
		});
		const signIn = await readSignIn<GitHubCredentials>(store, 'github-grant');
		expect(signIn?.refreshToken).toBe(change === 'rotates' ? 'secret-r2' : undefined);
		expect(kv.has('github-grant')).toBe(change === 'rotates');
	}
);

test('GitHub tabs rotate one encrypted sign-in without reusing a spent token', async () => {
	const { kv, store, text } = browserStore();
	kv.set('github-grant', github);
	let running: Promise<unknown> = Promise.resolve();
	const grants = {
		read: () => readSignIn<GitHubCredentials>(store, 'github-grant'),
		write: (grant: GitHubCredentials) => writeSignIn(store, 'github-grant', grant),
		lock<T>(work: () => Promise<T>) {
			const next = running.then(work, work);
			running = next;
			return next;
		}
	};
	const sent: string[] = [];
	const transport: Transport = {
		fetch: async (_input, init) => {
			sent.push(JSON.parse(init!.body as string).refresh_token);
			const n = sent.length + 1;
			return Response.json({
				access_token: `secret-a${n}`,
				refresh_token: `secret-r${n}`,
				expires_in: 28800
			});
		},
		sleep: async () => {}
	};
	const [first, second] = [0, 1].map(() =>
		githubTokenSource(github.grant, grants, CONFIG, transport)
	);
	expect(await Promise.all([first!(), second!()])).toEqual(['secret-a2', 'secret-a2']);
	expect(await second!(true, 'secret-a2')).toBe('secret-a3');
	expect(sent).toEqual(['secret-r1', 'secret-r2']);
	expect(text('github-grant')).not.toContain('secret');
});

test('a lost key asks for a new sign-in, which continues the same connection', async () => {
	const { kv, store } = browserStore();
	await writeSignIn(store, 'credentials', dropbox);
	kv.delete('sign-in-key');
	const lost = (await readSignIn<Credentials>(store, 'credentials'))!;
	expect(lost).toMatchObject({ provider: 'dropbox', accountId: 'dbid:1', refreshToken: '' });
	const transport = { fetch: vi.fn(), sleep: async () => {} };
	await expect(tokenSource(lost, CONFIG, transport)()).rejects.toMatchObject({ code: 'reconnect' });
	expect(transport.fetch).not.toHaveBeenCalled();

	await writeSignIn(store, 'credentials', { ...dropbox, refreshToken: 'secret-new' });
	expect(await readSignIn(store, 'credentials')).toMatchObject({ refreshToken: 'secret-new' });
	// A key that does not match the saved token reads the same as no key.
	const other = browserStore();
	await writeSignIn(other.store, 'credentials', dropbox);
	kv.set('sign-in-key', other.kv.get('sign-in-key'));
	expect(await readSignIn(store, 'credentials')).toMatchObject({ refreshToken: '' });
});

test('without working encryption no token is saved, but a storage error leaves the sign-in alone', async () => {
	const { kv, store, text } = browserStore();
	kv.set('credentials', dropbox);
	const broken = { ...store, update: () => Promise.reject(new Error('storage closed')) };
	await expect(readSignIn(broken, 'credentials')).rejects.toThrow('storage closed');
	expect(kv.get('credentials')).toBe(dropbox);

	vi.spyOn(crypto.subtle, 'encrypt').mockRejectedValue(new Error('unavailable'));
	expect(await readSignIn(store, 'credentials')).toMatchObject({
		accountId: 'dbid:1',
		refreshToken: ''
	});
	expect(text('credentials')).not.toContain('secret');
	await expect(writeSignIn(store, 'credentials', dropbox)).rejects.toMatchObject({
		code: 'reconnect'
	});
	expect(text('credentials')).not.toContain('secret');
});

test('Dropbox gives the email on request and ends the sign-in on disconnect', async () => {
	const cloud = new DropboxFake();
	const transport = { fetch: cloud.fetch, sleep: async () => {} };
	const token = async () => 'access';
	expect(await dropboxAccount(token, transport)).toEqual({ email: cloud.email });
	await revokeDropbox(token, transport);
	expect(cloud.requests.at(-1)).toBe('POST https://api.dropboxapi.com/2/auth/token/revoke');
	expect(cloud.auth.at(-1)).toBe('Bearer access');
});
