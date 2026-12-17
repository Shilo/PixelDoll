// A full-page redirect with PKCE covers OAuth sign-in. Google and GitHub use the D34 token endpoint,
// which holds their client secrets. Dropbox issues refresh tokens to PKCE clients directly.
// Only GitHub stores its expiring access token alongside the refresh token, because rotation invalidates both.
import { errorText, LocalizedError } from '../../message.ts';
import { isDesktop } from '../../renderer.ts';
import { SYNC_CONFIG, redirectUri } from '../config.ts';
import type { IndexedSyncStore } from '../core/store.ts';
import { browserTransport, type Transport } from '../providers/http.ts';
import { SyncError, type TokenSource } from '../providers/types.ts';
import { challenge, fromBase64url, randomToken } from './pkce.ts';

/** Key-value storage for pending sign-ins (the Lead backs it with IndexedDB "pixeldoll-sync"). */
export interface AuthKV {
	get<T>(key: string): Promise<T | undefined>;
	set(key: string, value: unknown): Promise<void>;
	/** Read and remove a pending sign-in atomically across tabs. */
	take<T>(key: string): Promise<T | undefined>;
}

export type SignInProvider = 'google' | 'dropbox';
export type OAuthProvider = SignInProvider | 'github';
type SignInScope = 'personal' | 'github';

export interface AuthStore extends AuthKV {
	lock<T>(scope: SignInScope, work: () => Promise<T>, committing?: boolean): Promise<T>;
	/** Called while holding the lock for this connection. */
	save(credentials: Credentials | GitHubCredentials): Promise<void>;
}

export function authKV(store: IndexedSyncStore): AuthKV {
	return {
		get: (key) => store.get('kv', `auth:${key}`),
		set: (key, value) => store.put('kv', `auth:${key}`, value),
		take: (key) => store.take('kv', `auth:${key}`)
	};
}

const signInScope = (provider: OAuthProvider): SignInScope =>
	provider === 'github' ? 'github' : 'personal';
const latest = (scope: SignInScope) => `latest:${scope}`;

/** The caller holds the lock for this connection while replacing or removing it. */
export async function invalidateSignIn(scope: SignInScope, kv: AuthKV): Promise<void> {
	await kv.take(latest(scope));
}

export interface Credentials {
	provider: SignInProvider;
	/** Empty when the saved token can no longer be read on this device: connect again. */
	refreshToken: string;
	/** Provider-issued immutable ID. The address shown in Settings can change. */
	accountId: string;
	/** Google only, shown next to the connection; never verified. Dropbox does not allow storing it. */
	email?: string;
}

export interface GitHubCredentials {
	provider: 'github';
	accountId: string;
	login: string;
	refreshToken: string;
	/** Identifies this authorization even when the same user signs in again. */
	grant: string;
	/** Shared with tabs under the same grant so a refresh never invalidates a sibling's cached token. */
	access?: { token: string; expires: number };
}

type SyncConfig = typeof SYNC_CONFIG;

/** SyncError messages the UI tells apart from provider failures. */
export const NOT_CONFIGURED = 'not-configured';
export const CANCELED = 'canceled';
export const SUPERSEDED = 'superseded';
/** The user unticked the Google Drive permission on Google's consent screen. */
export const NO_DRIVE_ACCESS = 'no-drive-access';

/** Remembers which provider a completed callback failed for without changing an existing connection. */
export class DropboxSignInError extends SyncError {
	constructor(error: unknown) {
		super(error instanceof SyncError ? error.code : 'failed', errorText(error), { cause: error });
	}
}

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const DROPBOX_TOKEN = 'https://api.dropboxapi.com/oauth2/token';
const DROPBOX_API = 'https://api.dropboxapi.com/2';
const GITHUB_API = 'https://api.github.com';
/** How long a started sign-in stays valid. */
export const PENDING_LIFE_MS = 10 * 60_000;
/** Marks a sign-in Desktop started: the provider returns it to the system browser, which hands it back to the app. */
const DESKTOP_STATE = 'd.';
/** The address the system browser hands a Desktop sign-in back through. The shell accepts nothing else. */
export const DESKTOP_CALLBACK = 'pixeldoll://oauth';
/** The callback parameters the shell passes back, and the only ones Desktop completes a sign-in from. */
const DESKTOP_PARAMS = ['state', 'code', 'error'] as const;

export const isDesktopSignIn = (state: string | null) => !!state?.startsWith(DESKTOP_STATE);

/** The pixeldoll:// address that hands a Desktop sign-in's callback from the system browser to the app, or undefined
 *  when the callback is not a Desktop one. The browser never exchanges such a code: its verifier is in the app. */
export function desktopHandoff(callback: URL): string | undefined {
	if (!isDesktopSignIn(callback.searchParams.get('state'))) return undefined;
	const handoff = new URL(DESKTOP_CALLBACK);
	for (const name of DESKTOP_PARAMS) {
		const value = callback.searchParams.get(name);
		if (value !== null) handoff.searchParams.set(name, value);
	}
	return handoff.href;
}

/** The callback URL completeSignIn reads, from the query the shell received through pixeldoll://oauth. Only a Desktop
 *  sign-in's parameters carry over; completeSignIn still requires this device's pending sign-in for its state. */
export function desktopCallback(query: string, redirect: string = redirectUri()): URL {
	const received = new URLSearchParams(query);
	if (!isDesktopSignIn(received.get('state')))
		throw new SyncError('failed', 'This sign-in was not started in PixelDoll Desktop.');
	const url = new URL(redirect);
	for (const name of DESKTOP_PARAMS) {
		const value = received.get(name);
		if (value !== null) url.searchParams.set(name, value);
	}
	return url;
}
/** Refresh this long before an access token expires, so a request never starts with one about to lapse. */
const EXPIRY_MARGIN_MS = 60_000;

interface Pending {
	provider: OAuthProvider;
	verifier: string;
	created: number;
}

function requireConfig(provider: OAuthProvider, config: SyncConfig) {
	const ready =
		provider === 'dropbox'
			? config.dropboxAppKey
			: config.tokenEndpoint &&
				(provider === 'google' ? config.googleClientId : config.githubClientId);
	if (!ready) throw new SyncError('failed', NOT_CONFIGURED);
}

/** Whether this app has the sign-in settings for a provider. */
export function signInConfigured(provider: OAuthProvider, config: SyncConfig = SYNC_CONFIG) {
	try {
		requireConfig(provider, config);
		return true;
	} catch {
		return false;
	}
}

export async function signInUrl(
	provider: OAuthProvider,
	kv: AuthStore,
	config: SyncConfig = SYNC_CONFIG,
	redirect: string = redirectUri(),
	desktop: boolean = isDesktop()
): Promise<string> {
	requireConfig(provider, config);
	const verifier = randomToken();
	const state = (desktop ? DESKTOP_STATE : '') + randomToken();
	const scope = signInScope(provider);
	const code_challenge = await challenge(verifier);
	const common = await kv.lock(scope, async () => {
		await kv.set(`pending:${state}`, { provider, verifier, created: Date.now() } satisfies Pending);
		await kv.set(latest(scope), state);
		return {
			response_type: 'code',
			redirect_uri: redirect,
			state,
			code_challenge,
			code_challenge_method: 'S256'
		};
	});
	if (provider === 'google') {
		const params = new URLSearchParams({
			...common,
			client_id: config.googleClientId,
			scope: `openid email ${DRIVE_SCOPE}`,
			// Without both, Google returns no refresh token on a device whose earlier grant already exists.
			access_type: 'offline',
			prompt: 'consent',
			include_granted_scopes: 'false'
		});
		return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
	}
	if (provider === 'github') {
		const params = new URLSearchParams({
			...common,
			client_id: config.githubClientId,
			scope: 'offline_access'
		});
		return `https://github.com/login/oauth/authorize?${params}`;
	}
	// No scope parameter: the Dropbox app's configured permissions (App folder) apply.
	const params = new URLSearchParams({
		...common,
		client_id: config.dropboxAppKey,
		token_access_type: 'offline'
	});
	return `https://www.dropbox.com/oauth2/authorize?${params}`;
}

/** Consumes the callback once and saves the credentials only if the attempt is still current. */
export async function completeSignIn(
	url: URL,
	kv: AuthStore,
	config: SyncConfig = SYNC_CONFIG,
	transport: Transport = browserTransport,
	redirect: string = redirectUri()
): Promise<Credentials | GitHubCredentials | undefined> {
	const state = url.searchParams.get('state');
	if (!state) return undefined;
	const pending = await kv.take<Pending>(`pending:${state}`);
	if (!pending)
		throw new LocalizedError(
			'This sign-in was already finished or was not started here.',
			'cloudSync.signInContextMissing'
		);
	const scope = signInScope(pending.provider);
	const isCurrent = async () => (await kv.get<string>(latest(scope))) === state;
	if (!(await isCurrent())) throw new SyncError('failed', SUPERSEDED);
	// Leave the connection lock free during the exchange so another tab can connect or disconnect.
	const result = await exchangeSignIn(url, pending, config, transport, redirect).then(
		(credentials) => ({ credentials }),
		(error: unknown) => ({ error })
	);
	return kv.lock(
		scope,
		async () => {
			if (!(await isCurrent())) throw new SyncError('failed', SUPERSEDED);
			await invalidateSignIn(scope, kv);
			if ('error' in result) {
				if (pending.provider === 'dropbox') throw new DropboxSignInError(result.error);
				throw result.error;
			}
			await kv.save(result.credentials);
			return result.credentials;
		},
		true
	);
}

async function exchangeSignIn(
	url: URL,
	pending: Pending,
	config: SyncConfig,
	transport: Transport,
	redirect: string
): Promise<Credentials | GitHubCredentials> {
	if (Date.now() - pending.created > PENDING_LIFE_MS)
		throw new SyncError('failed', 'The sign-in took too long. Please connect again.');
	requireConfig(pending.provider, config);
	if (url.searchParams.has('error')) throw new SyncError('failed', CANCELED);
	const code = url.searchParams.get('code');
	if (!code) throw new SyncError('failed', 'The sign-in returned no authorization code.');

	if (pending.provider === 'google') {
		const tokens = await call(
			`${config.tokenEndpoint}/exchange`,
			json({ code, code_verifier: pending.verifier, redirect_uri: redirect }),
			transport
		);
		if (
			!String(tokens.scope ?? '')
				.split(' ')
				.includes(DRIVE_SCOPE)
		)
			throw new SyncError('failed', NO_DRIVE_ACCESS);
		const claims = googleIdentity(requireString(tokens.id_token, 'ID token'));
		return {
			provider: 'google',
			refreshToken: requireString(tokens.refresh_token, 'refresh token'),
			accountId: requireString(claims?.sub, 'account ID'),
			email: typeof claims?.email === 'string' ? claims.email : undefined
		};
	}
	if (pending.provider === 'github') {
		const tokens = await call(
			`${config.tokenEndpoint}/github/exchange`,
			json({ code, code_verifier: pending.verifier, redirect_uri: redirect }),
			transport
		);
		const issued = access(tokens);
		const account = await call(
			`${GITHUB_API}/user`,
			{ headers: { authorization: `Bearer ${issued.token}` } },
			transport
		);
		const id = account.id;
		if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1)
			throw new SyncError('failed', 'GitHub returned no account ID.');
		return {
			provider: 'github',
			accountId: String(id),
			login: requireString(account.login, 'account name'),
			refreshToken: requireString(tokens.refresh_token, 'refresh token'),
			grant: randomToken(),
			access: issued
		};
	}
	const tokens = await call(
		DROPBOX_TOKEN,
		form({
			code,
			grant_type: 'authorization_code',
			code_verifier: pending.verifier,
			client_id: config.dropboxAppKey,
			redirect_uri: redirect
		}),
		transport
	);
	const account = await call(
		`${DROPBOX_API}/users/get_current_account`,
		{
			method: 'POST',
			headers: { authorization: `Bearer ${requireString(tokens.access_token, 'access token')}` }
		},
		transport
	);
	return {
		provider: 'dropbox',
		accountId: requireString(account.account_id, 'account ID'),
		refreshToken: requireString(tokens.refresh_token, 'refresh token')
	};
}

/** Access tokens for one connection, kept in memory until shortly before they expire. */
export function tokenSource(
	credentials: Credentials,
	config: SyncConfig = SYNC_CONFIG,
	transport: Transport = browserTransport
): TokenSource {
	return accessTokens(async () => {
		requireConfig(credentials.provider, config);
		if (!credentials.refreshToken)
			throw new SyncError('reconnect', 'The cloud sign-in has ended. Please connect again.');
		return credentials.provider === 'google'
			? await call(
					`${config.tokenEndpoint}/refresh`,
					json({ refresh_token: credentials.refreshToken }),
					transport
				)
			: await call(
					DROPBOX_TOKEN,
					form({
						grant_type: 'refresh_token',
						refresh_token: credentials.refreshToken,
						client_id: config.dropboxAppKey
					}),
					transport
				);
	});
}

function access(tokens: Record<string, unknown>) {
	const token = requireString(tokens.access_token, 'access token');
	const seconds = Number(tokens.expires_in);
	if (!Number.isFinite(seconds) || seconds <= 0)
		throw new SyncError('failed', 'The sign-in service returned no token lifetime.');
	return { token, expires: Date.now() + seconds * 1000 };
}

function accessTokens(renew: () => Promise<Record<string, unknown>>): TokenSource {
	let current: ReturnType<typeof access> | undefined;
	let inFlight: Promise<string> | undefined;

	return (refresh = false) => {
		if (inFlight) return inFlight;
		if (!refresh && current && Date.now() < current.expires - EXPIRY_MARGIN_MS)
			return Promise.resolve(current.token);
		current = undefined;
		inFlight = renew()
			.then((tokens) => (current = access(tokens)).token)
			.finally(() => (inFlight = undefined));
		return inFlight;
	};
}

export interface GitHubGrantStore {
	read(): Promise<GitHubCredentials | undefined>;
	write(credentials: GitHubCredentials): Promise<void>;
	lock<T>(work: () => Promise<T>): Promise<T>;
}

/** GitHub rotates the refresh token on every exchange. Read and persist under the same cross-tab lock. */
export function githubTokenSource(
	grant: string,
	store: GitHubGrantStore,
	config: SyncConfig = SYNC_CONFIG,
	transport: Transport = browserTransport
): TokenSource {
	const readGrant = async () => {
		const current = await store.read();
		if (current?.grant !== grant) throw new SyncError('reconnect', 'Connect GitHub again.');
		return current;
	};
	return async (refresh = false, rejected) => {
		const usable = ({ access }: GitHubCredentials) =>
			access &&
			Date.now() < access.expires - EXPIRY_MARGIN_MS &&
			(!refresh || (rejected !== undefined && rejected !== access.token))
				? access.token
				: undefined;
		const cached = usable(await readGrant());
		if (cached) return cached;
		return store.lock(async () => {
			const current = await readGrant();
			const reused = usable(current);
			if (reused) return reused;
			requireConfig('github', config);
			const tokens = await call(
				`${config.tokenEndpoint}/github/refresh`,
				json({ refresh_token: current.refreshToken }),
				transport
			);
			const refreshToken = requireString(tokens.refresh_token, 'refresh token');
			const renewed = access(tokens);
			await store.write({ ...current, refreshToken, access: renewed });
			return renewed.token;
		});
	};
}

const CALLBACK_PARAMS = [
	'code',
	'state',
	'scope',
	'authuser',
	'prompt',
	'hd',
	'error',
	'error_description'
];

/** The callback URL without the sign-in parameters, for history.replaceState. */
export function stripCallback(url: URL): URL {
	const clean = new URL(url);
	for (const name of CALLBACK_PARAMS) clean.searchParams.delete(name);
	return clean;
}

function json(body: Record<string, string>): RequestInit {
	return {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body)
	};
}

function form(body: Record<string, string>): RequestInit {
	return { method: 'POST', body: new URLSearchParams(body) };
}

/** One sign-in request. Error texts carry the status and response body (OAuth error bodies hold no tokens), never the
 *  request. */
async function call(
	url: string,
	init: RequestInit,
	transport: Transport
): Promise<Record<string, unknown>> {
	let response: Response;
	try {
		response = await transport.fetch(url, init);
	} catch (cause) {
		throw new SyncError('offline', 'The sign-in service could not be reached.', { cause });
	}
	const body = parseObject(await response.text());
	if (body?.error === 'bad_refresh_token')
		throw new SyncError('reconnect', 'The GitHub sign-in has ended. Connect GitHub again.');
	if (response.ok && !body?.error) {
		if (body) return body;
		throw new SyncError(
			'failed',
			`The sign-in service returned an unreadable answer (${response.status}).`
		);
	}
	if ((response.status === 400 || response.status === 401) && body?.error === 'invalid_grant')
		throw new SyncError('reconnect', 'The cloud sign-in has ended. Please connect again.');
	throw new SyncError('failed', `Sign-in request failed (${response.status}).`);
}

function parseObject(text: string): Record<string, unknown> | undefined {
	try {
		const value: unknown = JSON.parse(text);
		return value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined;
	} catch {
		// A proxy can return HTML or other non-JSON content.
		return undefined;
	}
}

function requireString(value: unknown, what: string): string {
	if (typeof value !== 'string' || !value)
		throw new SyncError('failed', `The sign-in service returned no ${what}.`);
	return value;
}

/** Identity returned directly by the Google token endpoint over TLS, used to key this device's sync metadata. */
function googleIdentity(idToken: string) {
	return parseObject(new TextDecoder().decode(fromBase64url(idToken.split('.')[1] ?? '')));
}
