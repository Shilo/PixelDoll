// What a tool call knows about where the user can answer its questions. The reply layer binds it to the call's
// AbortSignal, so helpers that ask the user (askApproval, confirmIrreversible, deferInteraction) route a question
// without any signature change. A signal with no context, such as a work package's own AbortController, keeps the
// PixelDoll window route: safe by default.
import type { ToolTransport } from './toolCatalog.ts';

export type ElicitMode = 'form' | 'url';

/** The form field that carries the user's decision. */
export const APPROVE_FIELD = 'approve';

/** The user's answer to one question, as the AI app reported it. `reason` is set when the companion answered for an
 *  AI app that failed (`unsupported`) or let the question expire (`timeout`). */
export interface ElicitAnswer {
	action: 'accept' | 'decline' | 'cancel';
	content?: Record<string, unknown>;
	reason?: string;
}

/** One MCP elicitation form. Every form PixelDoll sends has a required boolean that defaults to false, so a host that
 *  submits defaults approves nothing. */
export interface FormQuestion {
	mode: 'form';
	message: string;
	requestedSchema: {
		type: 'object';
		required: string[];
		properties: Record<string, Record<string, unknown>>;
	};
}

/** A page the AI app opens for the user after asking them (MCP URL mode). PixelDoll opens only the Desktop shell's
 *  own one-time pages on 127.0.0.1, so a secret the user types there never passes through the AI app. */
export interface UrlQuestion {
	mode: 'url';
	message: string;
	url: string;
	elicitationId: string;
}

/** Questions a helper asks in the AI app, and how to apply the answers. `continuation` names the round the AI app
 *  answered, which native spending checks with the broker before counting a host approval. */
export interface Question {
	requests: Record<string, FormQuestion | UrlQuestion>;
	answer(answers: Record<string, ElicitAnswer>, continuation: string): void;
}

export interface CallContext {
	session?: string;
	transport: ToolTransport;
	/** The question modes the AI app declared for this call. Empty: it can only be answered in PixelDoll. */
	modes: readonly ElicitMode[];
	/** Hands questions to the reply layer, which asks them in the AI app. Absent when nothing can. */
	raise?(question: Question): void;
	/** Whether the AI app's owner keeps questions in the AI app (Settings > AI apps). */
	answersInAiApp?(): Promise<boolean>;
	/** Tells the host that the call now waits for the user in PixelDoll until `answered` settles, so a browser agent
	 *  pauses and hands control to them (WebMCP's requestUserInteraction). */
	waitForUser?(answered: Promise<unknown>): void;
}

/** Where this call's questions are answered, as pixeldoll_overview reports it: in the AI app's own UI, or in
 *  PixelDoll (its window, or the in-app assistant's chat). */
export async function answersFor(signal: AbortSignal): Promise<'ai_app' | 'pixeldoll'> {
	return (await aiAppRoute(signal)) ? 'ai_app' : 'pixeldoll';
}

const contexts = new WeakMap<AbortSignal, CallContext>();
// Keyed by the preference reader, which contexts derived from one call share.
const routes = new WeakMap<object, Promise<boolean>>();

export function bindContext(signal: AbortSignal, context: CallContext) {
	contexts.set(signal, context);
}

export function contextOf(signal: AbortSignal): CallContext | undefined {
	return contexts.get(signal);
}

/** `AbortSignal.any` that keeps the parent's call context. */
export function derive(parent: AbortSignal, ...others: AbortSignal[]): AbortSignal {
	const signal = AbortSignal.any([parent, ...others]);
	const context = contextOf(parent);
	if (context) bindContext(signal, context);
	return signal;
}

/** Whether this call could ask in the AI app at all (in `mode`), before its owner's preference is read. */
export function mayAskInAiApp(signal: AbortSignal, mode: ElicitMode = 'form'): boolean {
	const context = contextOf(signal);
	return !!context?.raise && context.modes.includes(mode);
}

/** The context to ask through when this call's question goes to the AI app: it can ask in `mode` and its owner did
 *  not choose to answer in PixelDoll. The owner's choice is read once per call, so every helper in it agrees. */
export function aiAppRoute(
	signal: AbortSignal,
	mode: ElicitMode = 'form'
): Promise<CallContext | undefined> {
	const context = contextOf(signal);
	if (!context || !mayAskInAiApp(signal, mode)) return Promise.resolve(undefined);
	const key = context.answersInAiApp ?? context;
	let route = routes.get(key);
	if (!route) {
		route = (context.answersInAiApp?.() ?? Promise.resolve(true)).catch((error: unknown) => {
			console.warn('PixelDoll could not read where this AI app answers questions.', error);
			return false;
		});
		routes.set(key, route);
	}
	return route.then((inAiApp) => (inAiApp ? context : undefined));
}
