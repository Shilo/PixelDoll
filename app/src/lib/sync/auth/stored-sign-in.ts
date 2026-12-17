// Saved sign-ins keep their tokens encrypted (AES-GCM) with a key made on this device that page code cannot export. This
// protects the stored record. It does not protect against code running in this page, which can use the key, or against
// someone who has the whole browser profile, where the browser keeps that key too.
import type { IndexedSyncStore } from '../core/store.ts';
import { SyncError } from '../providers/types.ts';
import { base64url, fromBase64url } from './pkce.ts';

export type SignInStore = Pick<IndexedSyncStore, 'get' | 'put' | 'update'>;

/** The token fields of a saved sign-in. A team library connection has none. */
interface SignIn {
	provider: string;
	refreshToken?: string;
	access?: { token: string; expires: number };
	email?: string;
}

const KEY = 'sign-in-key';
/** Encrypted tokens stay strings: an app version from before encryption that is still open compares them as it did and
 *  gets a normal "connect again" from the provider instead of failing on an unknown shape. */
const SEALED = 'sealed1.';

/** Run WebCrypto work. A failure means this device cannot use the saved sign-in, so the user signs in again. Storage
 *  errors stay outside: they can pass, and the next read tries again. */
async function crypt<T>(work: () => Promise<T>): Promise<T> {
	try {
		return await work();
	} catch (cause) {
		throw new SyncError('reconnect', 'The saved sign-in cannot be used. Please connect again.', {
			cause
		});
	}
}

/** Tabs that make a key at the same time all use the one that was stored first. Never kept in memory: Delete local work
 *  in another tab removes it. */
async function ensureKey(store: SignInStore): Promise<CryptoKey> {
	const saved = await store.get<CryptoKey>('kv', KEY);
	if (saved) return saved;
	const made = await crypt(() =>
		crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
	);
	return (await store.update<CryptoKey>('kv', KEY, (current) => current ?? made))!;
}

async function seal(key: CryptoKey, token: string) {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const data = await crypto.subtle.encrypt(
		{ name: 'AES-GCM', iv },
		key,
		new TextEncoder().encode(token)
	);
	return `${SEALED}${base64url(iv)}.${base64url(new Uint8Array(data))}`;
}

async function unseal(key: CryptoKey, sealed: string) {
	const [iv, data] = sealed.slice(SEALED.length).split('.').map(fromBase64url);
	return new TextDecoder().decode(
		await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv! }, key, data!)
	);
}

/** The same sign-in with every token passed through `change`. */
async function mapTokens<T extends SignIn>(signIn: T, change: (token: string) => Promise<string>) {
	const { access } = signIn;
	return {
		...signIn,
		refreshToken: await change(signIn.refreshToken!),
		...(access && { access: { ...access, token: await change(access.token) } })
	};
}

/** Without tokens the connection stays known, so signing in again continues the same sync. */
const ended = <T extends SignIn>(signIn: T): T => ({
	...signIn,
	refreshToken: '',
	access: undefined
});

async function sealed<T extends SignIn>(store: SignInStore, signIn: T): Promise<T> {
	const key = await ensureKey(store);
	const saved = await crypt(() => mapTokens(signIn, (token) => seal(key, token)));
	// Dropbox does not allow storing the address after sign-in.
	if (saved.provider === 'dropbox') delete saved.email;
	return saved;
}

export async function writeSignIn(store: SignInStore, name: string, signIn: SignIn) {
	await store.put('kv', name, await sealed(store, signIn));
}

/** The saved sign-in with usable tokens, or with an empty `refreshToken` when the user must sign in again. */
export async function readSignIn<T extends SignIn>(
	store: SignInStore,
	name: string
): Promise<T | undefined> {
	const saved = await store.get<T>('kv', name);
	const token = saved?.refreshToken;
	if (!saved || !token) return saved;
	if (!token.startsWith(SEALED)) {
		// Saved before encryption, or by an older version open in another tab.
		const next = await sealed(store, saved).catch((error: unknown) => {
			if (error instanceof SyncError) return ended(saved);
			throw error;
		});
		// Another tab may have replaced, rotated or removed this sign-in meanwhile: its change wins.
		await store.update<T>('kv', name, (current) =>
			current?.refreshToken === token ? next : current
		);
		return readSignIn(store, name);
	}
	const key = await store.get<CryptoKey>('kv', KEY);
	if (!key) return ended(saved);
	return crypt(() => mapTokens(saved, (value) => unseal(key, value))).catch(() => ended(saved));
}
