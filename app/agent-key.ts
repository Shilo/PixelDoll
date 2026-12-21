import type { IncomingHttpHeaders } from 'node:http';
import { parseEnv } from 'node:util';

/** Resolve the agent-only .env entry without loading secrets into Vite's environment. */
export function resolveAgentKey(source: string, env: NodeJS.ProcessEnv): string {
	return resolveAgentKeyValue(parseEnv(source).PIXELLAB_API_KEY_AGENT_DEV, env);
}

export function resolveAgentKeyValue(rawValue: string | undefined, env: NodeJS.ProcessEnv): string {
	const value = rawValue?.trim() ?? '';
	if (!value.startsWith('${')) return value;
	// ponytail: one whole-value reference only, not interpolation, recursion, defaults or shell evaluation.
	const reference = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(value);
	if (!reference) throw new Error('Agent token reference must use ${VARIABLE_NAME}.');
	const key = Object.hasOwn(env, reference[1]) ? env[reference[1]]?.trim() : undefined;
	if (!key) throw new Error('The referenced agent token environment variable is missing or blank.');
	return key;
}

/** An agent token referencing PIXELLAB_SECRET_DEV targets a local API server; any other token keeps the public API. */
export const LOCAL_API = 'http://localhost:8000/v2';
export const agentApiBaseForValue = (value: string | undefined) =>
	value?.trim() === '${PIXELLAB_SECRET_DEV}' ? LOCAL_API : undefined;
export const agentApiBase = (source: string) =>
	agentApiBaseForValue(parseEnv(source).PIXELLAB_API_KEY_AGENT_DEV);

// Request guard for the dev server's /__dev endpoints (vite.config.ts): same-origin requests from this machine only.
// Loopback socket, Host = localhost, Sec-Fetch-Site = same-origin, and no proxy headers (HTTP-aware proxies and tunnels add
// them). A raw TCP forward (ssh -L/-R, socat) looks exactly like a local request, so the real rule is in AGENTS.md: never
// expose the agent server beyond localhost.
export const localSameOrigin = (req: {
	headers: IncomingHttpHeaders;
	socket: { remoteAddress?: string };
}) =>
	['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '') &&
	/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '') &&
	req.headers['sec-fetch-site'] === 'same-origin' &&
	!Object.keys(req.headers).some(
		(h) => h === 'forwarded' || h === 'via' || h.startsWith('x-forwarded-')
	);

// Run by `npm run selftest` (scripts/selftest.ts).
export function selfTest() {
	const host = 'localhost:5199';
	const ok = { host, 'sec-fetch-site': 'same-origin' };
	const allowed = (headers: IncomingHttpHeaders, remoteAddress = '::1') =>
		localSameOrigin({ headers, socket: { remoteAddress } });
	console.assert(allowed(ok), 'valid local same-origin request allowed');
	console.assert(
		allowed(ok, '127.0.0.1') && allowed(ok, '::ffff:127.0.0.1'),
		'IPv4 loopback socket allowed'
	);
	for (const site of ['same-site', 'cross-site', 'none'])
		console.assert(!allowed({ ...ok, 'sec-fetch-site': site }), `Sec-Fetch-Site ${site} rejected`);
	console.assert(!allowed({ host }), 'missing Sec-Fetch-Site rejected');
	for (const h of ['evil.example', 'localhost.evil.example'])
		console.assert(!allowed({ ...ok, host: h }), `Host ${h} rejected`);
	console.assert(!allowed({ 'sec-fetch-site': 'same-origin' }), 'missing Host rejected');
	console.assert(!allowed(ok, '192.168.1.5'), 'non-loopback socket rejected');
	for (const h of ['forwarded', 'via', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto'])
		console.assert(!allowed({ ...ok, [h]: 'x' }), `${h} header rejected`);
}
