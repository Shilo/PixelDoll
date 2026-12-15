// One authorized request with the retry rules every adapter shares: a rejected token is refreshed once, busy or failing
// servers (429, 5xx) are retried with backoff, and what still fails becomes a SyncError the user can act on.
import { SyncError, type TokenSource } from './types.ts';

export interface Transport {
	fetch: typeof fetch;
	sleep: (ms: number) => Promise<void>;
}
export const browserTransport: Transport = {
	// A stalled cloud request must release the cross-tab sync lock. Allow time for artwork uploads.
	fetch: (input, init) =>
		fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(120_000) }),
	sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
};

/** A provider's own reading of a failed response: a SyncError to throw, 'retry' for a rate limit it reports in another
 *  status (Drive's 403 rateLimitExceeded), or undefined for the shared rules. */
export type Classify = (response: Response) => Promise<SyncError | 'retry' | undefined>;

const ATTEMPTS = 4;
const MAX_WAIT_MS = 30_000;

function backoff(attempt: number) {
	return Math.min(500 * 2 ** attempt + Math.floor(Math.random() * 250), MAX_WAIT_MS);
}

function retryAfter(response: Response) {
	const value = response.headers.get('retry-after');
	if (!value) return 0;
	const seconds = Number(value);
	const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - Date.now();
	return Number.isFinite(delay) && delay > 0 ? delay : 0;
}

/** Text of a failed response for an error message, never its headers (they may hold a token). */
async function describe(response: Response) {
	const text = await response.text().catch(() => '');
	return `${response.status} ${text.slice(0, 300)}`.trim();
}

export async function authorized(
	url: string,
	init: RequestInit,
	token: TokenSource,
	transport: Transport,
	classify?: Classify,
	// Some writes need provider-specific accounting before they can be sent again.
	{
		retryAmbiguous = true,
		cooldown
	}: { retryAmbiguous?: boolean; cooldown?: { until: number } } = {}
): Promise<Response> {
	const throttled = () => new SyncError('failed', 'The cloud service is rate limited.');
	if (cooldown && cooldown.until > Date.now()) throw throttled();
	let refreshed = false;
	let rejected: string | undefined;
	for (let attempt = 0; ; attempt++) {
		const headers = new Headers(init.headers);
		const access = await token(rejected !== undefined, rejected);
		headers.set('authorization', `Bearer ${access}`);
		rejected = undefined;
		let response: Response;
		try {
			response = await transport.fetch(url, { ...init, headers });
		} catch (cause) {
			if (cause instanceof DOMException && cause.name === 'AbortError') throw cause;
			if (!retryAmbiguous || attempt + 1 >= ATTEMPTS || globalThis.navigator?.onLine === false)
				throw new SyncError('offline', 'The cloud service could not be reached.', { cause });
			await transport.sleep(backoff(attempt));
			continue;
		}
		if (response.ok || (!retryAmbiguous && response.status >= 500)) return response;
		if (response.status === 401) {
			await response.body?.cancel();
			if (refreshed) throw new SyncError('reconnect', 'The cloud sign-in was not accepted.');
			refreshed = true;
			rejected = access;
			continue;
		}
		const copy = classify && response.clone();
		const own = copy && (await classify(copy));
		// Canceling one branch of a cloned body settles only once the other is canceled or read too, so awaiting either
		// alone hangs; release the copy without waiting and let the original's cancel or read settle both.
		if (copy && !copy.bodyUsed) void copy.body?.cancel();
		if (own instanceof SyncError) throw own;
		if (own === 'retry' || response.status === 429 || response.status >= 500) {
			const wait = retryAfter(response);
			if (cooldown && wait > MAX_WAIT_MS) {
				cooldown.until = Math.max(cooldown.until, Date.now() + wait);
				await response.body?.cancel();
				throw throttled();
			}
			if (attempt + 1 >= ATTEMPTS)
				throw new SyncError('failed', `The cloud service is busy (${await describe(response)}).`);
			await response.body?.cancel();
			await transport.sleep(wait ? Math.min(wait, MAX_WAIT_MS) : backoff(attempt));
			continue;
		}
		return response;
	}
}

/** Throw a SyncError('failed') for a response that is still not ok after `authorized`. */
export async function expectOk(response: Response, what: string): Promise<Response> {
	if (!response.ok) throw new SyncError('failed', `${what} failed: ${await describe(response)}`);
	return response;
}
