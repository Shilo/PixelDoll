import { afterEach, expect, test, vi } from 'vitest';
import {
	CANCELED,
	NO_DRIVE_ACCESS,
	NOT_CONFIGURED,
	completeSignIn,
	desktopCallback,
	desktopHandoff,
	githubTokenSource,
	invalidateSignIn,
	signInUrl,
	tokenSource,
	type AuthStore,
	type Credentials,
	type GitHubCredentials,
	type OAuthProvider
} from '../../../src/lib/sync/auth/auth.ts';
import { challenge } from '../../../src/lib/sync/auth/pkce.ts';
import { stripCallback } from '../../../src/lib/sync/connection.ts';
import { authorized, type Transport } from '../../../src/lib/sync/providers/http.ts';
import { SyncError } from '../../../src/lib/sync/providers/types.ts';

const CONFIG = {
	googleClientId: 'google-client',
	dropboxAppKey: 'dropbox-key',
	githubClientId: 'github-client',
	githubAppSlug: 'pixeldoll-test',
	tokenEndpoint: 'https://token.test'
};
const REDIRECT = 'http://localhost:5199/';
const DRIVE = 'https://www.googleapis.com/auth/drive.file';

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

test('a sign-in lost to a reload asks to start again once, and keeps no code', async () => {
	const session = new Map<string, string>();
	const page = async (href: string) => {
		const address = { href };
		vi.resetModules();
		vi.stubGlobal('location', address);
		vi.stubGlobal('history', {
			state: null,
			replaceState: (_state: unknown, _title: string, next: string) => (address.href = next)
		});
		vi.stubGlobal('sessionStorage', {
			getItem: (key: string) => session.get(key) ?? null,
			setItem: (key: string, value: string) => void session.set(key, value),
			removeItem: (key: string) => void session.delete(key)
		});
		return import('../../../src/lib/sync/connection.ts');
	};
	const returned = 'https://pixeldoll.app/?code=one-use-code&state=secret-state';
	expect((await page(returned)).takeInterruptedSignIn()).toBe(false);
	expect(location.href).toBe('https://pixeldoll.app/');
	expect(JSON.stringify([...session])).not.toMatch(/one-use-code|secret-state/);

	// Reloaded before anything took the callback.
	const reloaded = await page(location.href);
	expect(reloaded.takeSignInCallback()).toBeUndefined();
	expect(reloaded.takeInterruptedSignIn()).toBe(true);
	expect((await page(location.href)).takeInterruptedSignIn()).toBe(false);

	// Reloaded while it was being completed: lost until it finishes.
	const completing = await page(returned);
	expect(completing.takeSignInCallback()?.searchParams.get('code')).toBe('one-use-code');
	expect((await page(location.href)).takeInterruptedSignIn()).toBe(true);
	const finished = await page(returned);
	finished.takeSignInCallback();
	finished.signInFinished();
	expect((await page(location.href)).takeInterruptedSignIn()).toBe(false);
});

function memoryKV() {
	const map = new Map<string, unknown>();
	const saved = new Map<'personal' | 'github', Credentials | GitHubCredentials>();
	const running = new Map<string, Promise<unknown>>();
	return {
		map,
		saved,
		get: async <T>(key: string) => structuredClone(map.get(key)) as T | undefined,
		set: async (key, value) => void map.set(key, structuredClone(value)),
		take: async <T>(key: string) => {
			const value = map.get(key) as T | undefined;
			map.delete(key);
			return value;
		},
		lock<T>(scope: 'personal' | 'github', work: () => Promise<T>) {
			const next = (running.get(scope) ?? Promise.resolve()).then(work, work);
			running.set(scope, next);
			return next;
		},
		save: async (credentials) =>
			void saved.set(credentials.provider === 'github' ? 'github' : 'personal', credentials)
	} satisfies AuthStore & { map: typeof map; saved: typeof saved };
}

type Reply = Response | Error | (() => Response | Promise<Response>);
/** Answers requests in order and records them. */
function fakeTransport(...replies: Reply[]) {
	const calls: { url: string; init: RequestInit }[] = [];
	const transport: Transport = {
		fetch: async (input, init) => {
			calls.push({ url: String(input), init: init ?? {} });
			const reply = replies.shift();
			if (!reply) throw new Error(`unexpected request to ${String(input)}`);
			if (reply instanceof Error) throw reply;
			return typeof reply === 'function' ? reply() : reply;
		},
		sleep: async () => {}
	};
	return { transport, calls };
}

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const fail = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const idToken = (claims: object) =>
	`header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`;

async function startSignIn(provider: OAuthProvider, kv = memoryKV()) {
	const url = new URL(await signInUrl(provider, kv, CONFIG, REDIRECT));
	return { kv, url, state: url.searchParams.get('state')! };
}

function callback(state: string, extra: Record<string, string> = { code: 'the-code' }) {
	return new URL(`${REDIRECT}?${new URLSearchParams({ ...extra, state })}`);
}

test('a Desktop sign-in marks its state, and the browser hands its callback to the app instead of exchanging it', async () => {
	const web = await startSignIn('dropbox');
	expect(web.state.startsWith('d.')).toBe(false);
	expect(desktopHandoff(callback(web.state))).toBeUndefined();

	const kv = memoryKV();
	const url = new URL(await signInUrl('dropbox', kv, CONFIG, REDIRECT, true));
	const state = url.searchParams.get('state')!;
	expect(state).toMatch(/^d\.[\w-]{43}$/);
	const handoff = new URL(
		desktopHandoff(callback(state, { code: 'the-code', scope: 'drive', authuser: '0' }))!
	);
	expect(handoff.protocol + handoff.host).toBe('pixeldoll:oauth');
	expect(Object.fromEntries(handoff.searchParams)).toEqual({ state, code: 'the-code' });
	expect(desktopHandoff(callback(state, { error: 'access_denied' }))).toBe(
		`pixeldoll://oauth?state=${state}&error=access_denied`
	);

	// Back in the app, the handed-over code completes against this profile's pending sign-in and redirect.
	const { transport, calls } = fakeTransport(
		ok({ access_token: 'access', expires_in: 14400, refresh_token: 'refresh' }),
		ok({ email: 'ada@example.com', account_id: 'dbid:1' })
	);
	const returned = desktopCallback(handoff.search, REDIRECT);
	expect(returned.href).toBe(`${REDIRECT}?state=${state}&code=the-code`);
	await expect(completeSignIn(returned, kv, CONFIG, transport, REDIRECT)).resolves.toMatchObject({
		provider: 'dropbox',
		accountId: 'dbid:1'
	});
	expect((calls[0]!.init.body as URLSearchParams).get('redirect_uri')).toBe(REDIRECT);
});

test('a handed-over code without this profile’s pending sign-in, or not from Desktop, never connects', async () => {
	const kv = memoryKV();
	const url = new URL(await signInUrl('google', kv, CONFIG, REDIRECT, true));
	const state = url.searchParams.get('state')!;
	const { transport, calls } = fakeTransport();
	// Another profile (or an attacker) has no pending entry for this state.
	await expect(
		completeSignIn(
			desktopCallback(`state=${state}&code=x`, REDIRECT),
			memoryKV(),
			CONFIG,
			transport,
			REDIRECT
		)
	).rejects.toMatchObject({ translation: { key: 'cloudSync.signInContextMissing' } });
	// A state this profile never started fails the same way, even with the Desktop marker.
	await expect(
		completeSignIn(
			desktopCallback('state=d.other&code=x', REDIRECT),
			kv,
			CONFIG,
			transport,
			REDIRECT
		)
	).rejects.toMatchObject({ translation: { key: 'cloudSync.signInContextMissing' } });
	expect(() => desktopCallback(`state=${state.slice(2)}&code=x`, REDIRECT)).toThrow(SyncError);
	expect(calls).toHaveLength(0);
	expect(kv.saved.size).toBe(0);
});

test('the Google sign-in URL asks for offline Drive access with PKCE', async () => {
	const { kv, url, state } = await startSignIn('google');
	expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
	const params = Object.fromEntries(url.searchParams);
	expect(params).toMatchObject({
		client_id: 'google-client',
		redirect_uri: REDIRECT,
		response_type: 'code',
		scope: `openid email ${DRIVE}`,
		access_type: 'offline',
		prompt: 'consent',
		include_granted_scopes: 'false',
		code_challenge_method: 'S256'
	});
	const pending = kv.map.get(`pending:${state}`) as { provider: string; verifier: string };
	expect(pending.provider).toBe('google');
	expect(params.code_challenge).toBe(await challenge(pending.verifier));
	expect(pending.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
	expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
});

test('the Dropbox sign-in URL asks for an offline token without a scope', async () => {
	const { url } = await startSignIn('dropbox');
	expect(url.origin + url.pathname).toBe('https://www.dropbox.com/oauth2/authorize');
	const params = Object.fromEntries(url.searchParams);
	expect(params).toMatchObject({
		client_id: 'dropbox-key',
		redirect_uri: REDIRECT,
		response_type: 'code',
		token_access_type: 'offline',
		code_challenge_method: 'S256'
	});
	expect(params.scope).toBeUndefined();
	expect(params.code_challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
});

test('every sign-in gets its own state and verifier', async () => {
	const kv = memoryKV();
	const a = await startSignIn('google', kv);
	const b = await startSignIn('google', kv);
	expect(a.state).not.toBe(b.state);
	expect(kv.map.has(`pending:${a.state}`)).toBe(true);
	expect(kv.map.has(`pending:${b.state}`)).toBe(true);
});

test('a Google callback exchanges the code through the endpoint once and reads the email', async () => {
	const { kv, state } = await startSignIn('google');
	const verifier = (kv.map.get(`pending:${state}`) as { verifier: string }).verifier;
	const { transport, calls } = fakeTransport(
		ok({
			access_token: 'access',
			expires_in: 3599,
			refresh_token: 'refresh',
			scope: `${DRIVE} openid https://www.googleapis.com/auth/userinfo.email`,
			id_token: idToken({ email: 'ada@example.com', sub: '1' })
		})
	);
	const credentials = await completeSignIn(callback(state), kv, CONFIG, transport, REDIRECT);
	expect(credentials).toEqual({
		provider: 'google',
		refreshToken: 'refresh',
		accountId: '1',
		email: 'ada@example.com'
	});
	expect(calls).toHaveLength(1);
	expect(calls[0]!.url).toBe('https://token.test/exchange');
	expect(calls[0]!.init.method).toBe('POST');
	expect(new Headers(calls[0]!.init.headers).get('content-type')).toBe('application/json');
	expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
		code: 'the-code',
		code_verifier: verifier,
		redirect_uri: REDIRECT
	});
	expect(kv.map.size).toBe(0);

	const again = completeSignIn(callback(state), kv, CONFIG, transport, REDIRECT);
	await expect(again).rejects.toThrow(/already finished/);
	expect(calls).toHaveLength(1);
});

test('two callbacks in flight use one authorization code exchange', async () => {
	const { kv, state } = await startSignIn('google');
	const { transport, calls } = fakeTransport(
		ok({ refresh_token: 'refresh', scope: DRIVE, id_token: idToken({ sub: '1' }) })
	);
	const finish = () => completeSignIn(callback(state), kv, CONFIG, transport, REDIRECT);
	const results = await Promise.allSettled([finish(), finish()]);
	expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
	expect(calls).toHaveLength(1);
});

test.each(['newer callback', 'disconnect', 'canceled newer callback'] as const)(
	'an in-flight callback cannot replace the connection after %s',
	async (change) => {
		const kv = memoryKV();
		await kv.save({ provider: 'google', accountId: 'connected', refreshToken: 'connected' });
		const first = await startSignIn('google', kv);
		let start!: () => void;
		const started = new Promise<void>((resolve) => (start = resolve));
		let reply!: (response: Response) => void;
		const held = new Promise<Response>((resolve) => (reply = resolve));
		const { transport } = fakeTransport(
			() => {
				start();
				return held;
			},
			ok({ access_token: 'dropbox', refresh_token: 'new' }),
			ok({ account_id: 'dbid:new' })
		);
		const finish = (url: URL) => completeSignIn(url, kv, CONFIG, transport, REDIRECT);

		const slow = finish(callback(first.state));
		await started;
		let expected: string | undefined;
		if (change === 'newer callback') {
			const second = await startSignIn('dropbox', kv);
			await finish(callback(second.state));
			expected = 'dbid:new';
			expect(kv.saved.get('personal')?.accountId).toBe(expected);
		} else if (change === 'canceled newer callback') {
			const second = await startSignIn('dropbox', kv);
			await expect(finish(callback(second.state, { error: 'access_denied' }))).rejects.toThrow(
				CANCELED
			);
			expected = 'connected';
		} else {
			await kv.lock('personal', async () => {
				await invalidateSignIn('personal', kv);
				kv.saved.delete('personal');
			});
		}
		reply(ok({ refresh_token: 'old', scope: DRIVE, id_token: idToken({ sub: 'old' }) }));
		await expect(slow).rejects.toThrow('superseded');
		expect(kv.saved.get('personal')?.accountId).toBe(expected);
		await expect(finish(callback(first.state))).rejects.toThrow(/already finished/);
	}
);

test.each(['personal', 'github'] as const)(
	'%s disconnect leaves the other sign-in current',
	async (scope) => {
		const kv = memoryKV();
		const personal = await startSignIn('google', kv);
		const github = await startSignIn('github', kv);
		await kv.lock(scope, () => invalidateSignIn(scope, kv));
		const { transport, calls } =
			scope === 'github'
				? fakeTransport(
						ok({ refresh_token: 'valid', scope: DRIVE, id_token: idToken({ sub: '1' }) })
					)
				: fakeTransport(
						ok({ access_token: 'github', refresh_token: 'valid', expires_in: 28800 }),
						ok({ id: 13, login: 'sprite-maker' })
					);
		const finish = (state: string) =>
			completeSignIn(callback(state), kv, CONFIG, transport, REDIRECT);
		await expect(finish(scope === 'personal' ? personal.state : github.state)).rejects.toThrow(
			'superseded'
		);
		expect(calls).toHaveLength(0);
		await finish(scope === 'personal' ? github.state : personal.state);
		expect([...kv.saved.keys()]).toEqual([scope === 'personal' ? 'github' : 'personal']);
	}
);

test('a Google grant without Drive access is refused', async () => {
	const { kv, state } = await startSignIn('google');
	const { transport } = fakeTransport(
		ok({ access_token: 'a', expires_in: 3599, refresh_token: 'r', scope: 'openid email' })
	);
	await expect(completeSignIn(callback(state), kv, CONFIG, transport, REDIRECT)).rejects.toThrow(
		NO_DRIVE_ACCESS
	);
});

test('a Dropbox callback exchanges the code directly and keeps the account ID without the email', async () => {
	const { kv, state } = await startSignIn('dropbox');
	const verifier = (kv.map.get(`pending:${state}`) as { verifier: string }).verifier;
	const { transport, calls } = fakeTransport(
		ok({
			access_token: 'access',
			expires_in: 14400,
			refresh_token: 'refresh',
			token_type: 'bearer'
		}),
		ok({ email: 'ada@example.com', account_id: 'dbid:1' })
	);
	const credentials = await completeSignIn(callback(state), kv, CONFIG, transport, REDIRECT);
	expect(credentials).toEqual({
		provider: 'dropbox',
		refreshToken: 'refresh',
		accountId: 'dbid:1'
	});
	expect(calls[0]!.url).toBe('https://api.dropboxapi.com/oauth2/token');
	expect(Object.fromEntries(calls[0]!.init.body as URLSearchParams)).toEqual({
		code: 'the-code',
		grant_type: 'authorization_code',
		code_verifier: verifier,
		client_id: 'dropbox-key',
		redirect_uri: REDIRECT
	});
	expect(calls[1]!.url).toBe('https://api.dropboxapi.com/2/users/get_current_account');
	expect(new Headers(calls[1]!.init.headers).get('authorization')).toBe('Bearer access');
});

test('GitHub App sign-in uses PKCE and resolves identity directly from GitHub', async () => {
	const { kv, url, state } = await startSignIn('github');
	expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize');
	const verifier = (kv.map.get(`pending:${state}`) as { verifier: string }).verifier;
	expect(Object.fromEntries(url.searchParams)).toMatchObject({
		client_id: CONFIG.githubClientId,
		code_challenge: await challenge(verifier),
		code_challenge_method: 'S256',
		redirect_uri: REDIRECT,
		scope: 'offline_access',
		state
	});
	const { transport, calls } = fakeTransport(
		ok({
			access_token: 'github-access',
			refresh_token: 'github-first-refresh',
			expires_in: 28800
		}),
		ok({ id: 13, login: 'sprite-maker' })
	);
	expect(await completeSignIn(callback(state), kv, CONFIG, transport, REDIRECT)).toMatchObject({
		provider: 'github',
		accountId: '13',
		login: 'sprite-maker',
		refreshToken: 'github-first-refresh',
		grant: expect.any(String)
	});
	expect(calls.map(({ url }) => url)).toEqual([
		'https://token.test/github/exchange',
		'https://api.github.com/user'
	]);
	expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
		code: 'the-code',
		code_verifier: verifier,
		redirect_uri: REDIRECT
	});
});

test('GitHub tabs share tokens and refresh a rejected token at most once', async () => {
	let saved: GitHubCredentials = {
		provider: 'github',
		accountId: '13',
		login: 'sprite-maker',
		grant: 'connected',
		refreshToken: 'first'
	};
	let running: Promise<unknown> = Promise.resolve();
	const store = {
		read: async () => saved,
		write: async (value: GitHubCredentials) => {
			saved = value;
		},
		lock<T>(work: () => Promise<T>) {
			const next = running.then(work, work);
			running = next;
			return next;
		}
	};
	const { transport, calls } = fakeTransport(
		ok({ access_token: 'a1', refresh_token: 'second', expires_in: 28800 }),
		ok({ access_token: 'a2', refresh_token: 'third', expires_in: 28800 }),
		ok({ error: 'bad_refresh_token' })
	);
	const first = githubTokenSource(saved.grant, store, CONFIG, transport);
	const second = githubTokenSource(saved.grant, store, CONFIG, transport);
	expect(await Promise.all([first(), second()])).toEqual(['a1', 'a1']);
	expect(saved.refreshToken).toBe('second');
	const headers: string[] = [];
	const api: Transport = {
		fetch: async (_input, init) => {
			const header = new Headers(init?.headers).get('authorization')!;
			headers.push(header);
			return new Response(null, { status: header === 'Bearer a1' ? 401 : 200 });
		},
		sleep: async () => {}
	};
	const responses = await Promise.all(
		[first, second].map((source) => authorized('https://api.github.test/user', {}, source, api))
	);
	expect(responses.map(({ status }) => status)).toEqual([200, 200]);
	expect(headers).toEqual(['Bearer a1', 'Bearer a1', 'Bearer a2', 'Bearer a2']);
	expect(saved.refreshToken).toBe('third');
	expect(await first()).toBe('a2');
	await expect(second(true, 'a2')).rejects.toMatchObject({ code: 'reconnect' });
	expect(calls.map(({ init }) => JSON.parse(init.body as string).refresh_token)).toEqual([
		'first',
		'second',
		'third'
	]);
	saved = { ...saved, grant: 'connected-again' };
	await expect(first()).rejects.toMatchObject({ code: 'reconnect' });
	expect(calls).toHaveLength(3);
});

test('a URL without state is not a callback', async () => {
	const { transport, calls } = fakeTransport();
	expect(
		await completeSignIn(new URL(`${REDIRECT}?code=x`), memoryKV(), CONFIG, transport, REDIRECT)
	).toBe(undefined);
	expect(calls).toHaveLength(0);
});

test('an unknown state is refused without a request', async () => {
	const { transport, calls } = fakeTransport();
	await expect(
		completeSignIn(callback('forged'), memoryKV(), CONFIG, transport, REDIRECT)
	).rejects.toMatchObject({
		translation: { key: 'cloudSync.signInContextMissing' }
	});
	expect(calls).toHaveLength(0);
});

test('a sign-in older than ten minutes is refused and forgotten', async () => {
	const { kv, state } = await startSignIn('google');
	vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10 * 60_000 + 1);
	const { transport, calls } = fakeTransport();
	await expect(completeSignIn(callback(state), kv, CONFIG, transport, REDIRECT)).rejects.toThrow(
		/too long/
	);
	expect(kv.map.size).toBe(0);
	expect(calls).toHaveLength(0);
});

test('a canceled sign-in throws the canceled error', async () => {
	const { kv, state } = await startSignIn('dropbox');
	const { transport, calls } = fakeTransport();
	const error = await completeSignIn(
		callback(state, {
			error: 'access_denied',
			error_description: 'The user chose not to give your app access'
		}),
		kv,
		CONFIG,
		transport,
		REDIRECT
	).catch((caught: unknown) => caught);
	expect(error).toBeInstanceOf(SyncError);
	expect(error).toMatchObject({ code: 'failed', message: CANCELED });
	expect(calls).toHaveLength(0);
});

test('a missing client id or endpoint fails before anything else', async () => {
	const kv = memoryKV();
	for (const [provider, config] of [
		['google', { ...CONFIG, googleClientId: '' }],
		['google', { ...CONFIG, tokenEndpoint: '' }],
		['dropbox', { ...CONFIG, dropboxAppKey: '' }]
	] as const) {
		await expect(signInUrl(provider, kv, config, REDIRECT)).rejects.toMatchObject({
			code: 'failed',
			message: NOT_CONFIGURED
		});
	}
	expect(kv.map.size).toBe(0);
	const { transport, calls } = fakeTransport();
	const source = tokenSource(
		{ provider: 'google', refreshToken: 'r', accountId: '1' },
		{ ...CONFIG, tokenEndpoint: '' },
		transport
	);
	await expect(source()).rejects.toMatchObject({ message: NOT_CONFIGURED });
	expect(calls).toHaveLength(0);
});

const google: Credentials = { provider: 'google', refreshToken: 'refresh', accountId: '1' };
const dropbox: Credentials = { provider: 'dropbox', refreshToken: 'refresh', accountId: 'dbid:1' };

test('access tokens are reused until a minute before expiry, and refresh forces a new one', async () => {
	const now = Date.now();
	const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
	const { transport, calls } = fakeTransport(
		ok({ access_token: 't1', expires_in: 3600 }),
		ok({ access_token: 't2', expires_in: 3600 }),
		ok({ access_token: 't3', expires_in: 3600 })
	);
	const source = tokenSource(google, CONFIG, transport);
	expect(await source()).toBe('t1');
	clock.mockReturnValue(now + 3600_000 - 60_001);
	expect(await source()).toBe('t1');
	clock.mockReturnValue(now + 3600_000 - 60_000);
	expect(await source()).toBe('t2');
	expect(await source(true)).toBe('t3');
	expect(calls.map((call) => call.url)).toEqual(Array(3).fill('https://token.test/refresh'));
	expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ refresh_token: 'refresh' });
});

test('concurrent callers share one refresh', async () => {
	let release!: () => void;
	const gate = new Promise<void>((resolve) => (release = resolve));
	const { transport, calls } = fakeTransport(async () => {
		await gate;
		return ok({ access_token: 't1', expires_in: 3600 });
	});
	const source = tokenSource(google, CONFIG, transport);
	const all = Promise.all([source(), source(true), source()]);
	release();
	expect(await all).toEqual(['t1', 't1', 't1']);
	expect(calls).toHaveLength(1);
});

test('Dropbox refreshes with the app key and no secret or verifier', async () => {
	const { transport, calls } = fakeTransport(ok({ access_token: 't1', expires_in: 14400 }));
	expect(await tokenSource(dropbox, CONFIG, transport)()).toBe('t1');
	expect(calls[0]!.url).toBe('https://api.dropboxapi.com/oauth2/token');
	expect(Object.fromEntries(calls[0]!.init.body as URLSearchParams)).toEqual({
		grant_type: 'refresh_token',
		refresh_token: 'refresh',
		client_id: 'dropbox-key'
	});
});

test.each([
	['google', 400],
	['dropbox', 400],
	['google', 401]
] as const)('%s invalid_grant (%i) asks to reconnect', async (provider, status) => {
	const { transport } = fakeTransport(fail(status, { error: 'invalid_grant' }));
	await expect(
		tokenSource({ provider, refreshToken: 'r', accountId: '1' }, CONFIG, transport)()
	).rejects.toMatchObject({ code: 'reconnect' });
});

test('a network error is offline and another failure is failed, and the next call tries again', async () => {
	const { transport, calls } = fakeTransport(
		new TypeError('Failed to fetch'),
		fail(429, { error: 'rate' }),
		fail(400, { error: 'invalid_client' }),
		ok({ access_token: 't1', expires_in: 3600 })
	);
	const source = tokenSource(google, CONFIG, transport);
	await expect(source()).rejects.toMatchObject({ code: 'offline' });
	await expect(source()).rejects.toMatchObject({ code: 'failed' });
	await expect(source()).rejects.toMatchObject({ code: 'failed' });
	expect(await source()).toBe('t1');
	expect(calls).toHaveLength(4);
});

test('stripCallback removes only the sign-in parameters', () => {
	const url = new URL(
		`${REDIRECT}?code=c&state=s&scope=x&authuser=0&prompt=consent&hd=example.com&error=e&error_description=d&dev=1#top`
	);
	expect(stripCallback(url).href).toBe(`${REDIRECT}?dev=1#top`);
	expect(url.searchParams.get('code')).toBe('c');
});
