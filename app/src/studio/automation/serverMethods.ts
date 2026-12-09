// MCP features beyond tools that Studio serves through PixelDoll Desktop. The shell keeps no list of its own: Studio
// registers `SERVER_CAPABILITIES` and the names in `SERVER_METHODS` with its tool catalog, the shell advertises them at
// the next handshake, and each registered method reaches `answerMethod` as the AI app sent it. So prompts, resources,
// completions or a later protocol method are added here and ship with a site deploy.
//
// The shell answers these itself and never passes them on: the handshake (`initialize`, `server/discover`, `ping`),
// `tools/list`, `tools/call`, `subscriptions/listen`, and every `tasks/` and `notifications/` method.
//
// A handler tells the AI app of progress, a log line or a changed resource with `context.notify` while its request
// runs, and with `clientNotify` (desktop/clientNotify.ts) for the connection afterwards. So `logging` and
// `resources.subscribe` are capabilities Studio may register, with `logging/setLevel`, `resources/subscribe` and
// `resources/unsubscribe` as methods. A client on 2026-07-28 subscribes with `subscriptions/listen`, which the
// shell answers: it calls `resources/subscribe` and `resources/unsubscribe` here for that client, so one handler
// serves every protocol, and it passes `notifications/resources/updated` only to a stream that asked for that
// resource.

import type { RequestFacts } from './callContext.ts';

/** Who asks, and in which protocol version the reply must be written. */
export interface MethodContext {
	/** The version the AI app negotiated, for example `2025-06-18`. From 2026-07-28 a list result needs `ttlMs` and
	 *  `cacheScope`; the shell adds `resultType` itself. */
	protocolVersion?: string;
	/** The AI app's self-reported name. */
	client?: string;
	/** The tool profile that app lists. */
	profile?: string;
	/** The AI app's connection. */
	session: string;
	signal: AbortSignal;
	/** What the AI app sent with this request besides its params: the request's `_meta` (a progress token, a log
	 *  level) and the capabilities it declared. */
	request?: RequestFacts;
	/** Sends the AI app a notification that belongs to this request, while it runs: `notifications/progress` (the
	 *  shell adds the client's token, and drops it when the client asked for none), `notifications/message`, or one a
	 *  later protocol defines. `true` when the shell took it, `false` when it had nowhere to send it. */
	notify(method: string, params?: Record<string, unknown>): Promise<boolean>;
}

/** Answers one protocol method with its JSON-RPC `result` object. Throw a `MethodError` for a protocol error. */
export type MethodHandler = (params: unknown, context: MethodContext) => unknown;

/** A JSON-RPC error the AI app receives with this code, message and data. */
export class MethodError extends Error {
	constructor(
		readonly code: number,
		message: string,
		readonly data?: unknown
	) {
		super(message);
	}
}

const METHOD_NOT_FOUND = -32601;
const INTERNAL_ERROR = -32603;

/** The capabilities Studio serves besides tools, as the MCP `capabilities` object. The shell adds `tools` itself. */
export const SERVER_CAPABILITIES: Record<string, unknown> = {};

/** The protocol methods Studio answers, by method name. */
export const SERVER_METHODS: Record<string, MethodHandler> = {};

/** What Studio registers with the shell about the server besides its tools, or nothing while it serves only tools. A
 *  `revision` that changes makes the shell announce every list the capabilities advertise. */
export function serverRegistration(
	capabilities = SERVER_CAPABILITIES,
	methods = SERVER_METHODS,
	revision?: string
) {
	const names = Object.keys(methods);
	if (!names.length && !Object.keys(capabilities).length) return {};
	return { capabilities, methods: names, ...(revision !== undefined && { revision }) };
}

/** Hears that an AI app's connection has ended, or with no session that every connection has (AI access was turned
 *  off, or the shell lost them). A handler that keeps something per connection, such as its resource subscriptions,
 *  forgets it here: a connection that closes sends no `resources/unsubscribe`. */
export type SessionClosed = (session?: string) => void;

/** Who hears of a closed connection. Add a listener beside the handler that keeps the state. */
export const SESSION_CLOSED: SessionClosed[] = [];

/** Tells every listener of a closed connection. One that throws does not stop the others. */
export function sessionClosed(session?: string, listeners = SESSION_CLOSED) {
	for (const listener of listeners) {
		try {
			listener(session);
		} catch (error) {
			console.warn('PixelDoll could not clear the state of a closed MCP connection.', error);
		}
	}
}

export type MethodReply =
	| { result: Record<string, unknown> }
	| { error: { code: number; message: string; data?: unknown } };

/** The shell's call for one protocol method: its `params` and the AI app's protocol version. */
export interface MethodArguments {
	params?: unknown;
	protocolVersion?: string | null;
}

/** Replies to one protocol method the shell passed on. Never rejects: a failure is a JSON-RPC error. */
export async function answerMethod(
	method: string,
	args: MethodArguments,
	context: Omit<MethodContext, 'protocolVersion' | 'notify'> &
		Partial<Pick<MethodContext, 'notify'>>,
	methods = SERVER_METHODS
): Promise<MethodReply> {
	const handler = Object.hasOwn(methods, method) ? methods[method] : undefined;
	if (!handler) return { error: { code: METHOD_NOT_FOUND, message: method } };
	try {
		const result = await handler(args.params, {
			notify: async () => false,
			...context,
			...(typeof args.protocolVersion === 'string' && { protocolVersion: args.protocolVersion })
		});
		if (result === null || typeof result !== 'object' || Array.isArray(result))
			throw new Error('A method handler returned no result object.');
		return { result: result as Record<string, unknown> };
	} catch (error) {
		if (error instanceof MethodError)
			return {
				error: {
					code: error.code,
					message: error.message,
					...(error.data !== undefined && { data: error.data })
				}
			};
		console.warn(`PixelDoll could not answer ${method}.`, error);
		return { error: { code: INTERNAL_ERROR, message: 'PixelDoll could not answer this request.' } };
	}
}
