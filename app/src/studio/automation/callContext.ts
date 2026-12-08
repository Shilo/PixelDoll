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
	/** Settles when the question closes, including when the user answers it in PixelDoll first. */
	closed?: Promise<void>;
}

/** What the owner set for one AI app in Settings > AI apps, and the limits of confirming in chat. */
export interface ClientPreferences {
	answerInAiApp: boolean;
	/** The owner lets this AI app confirm requests in chat, where PixelDoll cannot tell the user's reply from the AI's. */
	confirmInChat: boolean;
	/** Questions this AI app cannot show are also posted as system notifications with Approve and Deny. */
	notify: boolean;
	chat: {
		requestLimit: number;
		limit: number;
		usedToday: number;
		irreversible: 'never' | 'recoverable';
	};
}

/** What the AI app sent with a request besides its arguments, as PixelDoll Desktop passes it on. The shell leaves out
 *  a part larger than 16 KiB. */
export interface RequestFacts {
	/** The request's `_meta`: a progress token, a log level, or what a later protocol adds. An AI app may put its own
	 *  private ids here (a conversation, a tool use), so it stays in the page and is never sent to a server. */
	meta?: Record<string, unknown>;
	/** The capabilities the AI app declared. */
	capabilities?: Record<string, unknown>;
}

/** A system notification: a question with Approve and Deny when it has an `id`, otherwise a notice. */
export interface Notice {
	id?: string;
	title: string;
	body: string;
}

/** Where a helper asked its question, so the reply can tell the agent what happens next. `refused`: chat confirmation
 *  is on for this AI app but does not cover this question, and says why. */
export type Route =
	| { answer: 'ai_app' }
	| { answer: 'window' | 'notification'; refused?: string }
	| { answer: 'chat'; activityId: string; ask: string; expiresAt: string };

export interface CallContext {
	session?: string;
	transport: ToolTransport;
	/** The question modes the AI app declared for this call. Empty: it can only be answered in PixelDoll. */
	modes: readonly ElicitMode[];
	/** The AI app's self-reported name, which its Settings row and chat confirmation go by. */
	client?: string;
	/** Hands questions to the reply layer, which asks them in the AI app. Absent when nothing can. */
	raise?(question: Question): void;
	/** The owner's choices for this AI app (Settings > AI apps). */
	preferences?(): Promise<ClientPreferences>;
	/** Posts a system notification. Absent when the desktop shell cannot. */
	notify?(notice: Notice): Promise<void>;
	/** Told where each question went. */
	routed?(route: Route): void;
	/** Tells the host that the call now waits for the user in PixelDoll until `answered` settles, so a browser agent
	 *  pauses and hands control to them (WebMCP's requestUserInteraction). */
	waitForUser?(answered: Promise<unknown>): void;
}

const contexts = new WeakMap<AbortSignal, CallContext>();
// Keyed by the preference reader, which contexts derived from one call share.
const preferences = new WeakMap<object, Promise<ClientPreferences | undefined>>();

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

/** The owner's choices for this call's AI app, read once per call so every helper in it routes the same way.
 *  Undefined when they cannot be read, which keeps every question in PixelDoll. */
export function preferencesOf(signal: AbortSignal): Promise<ClientPreferences | undefined> {
	const read = contextOf(signal)?.preferences;
	if (!read) return Promise.resolve(undefined);
	let preference = preferences.get(read);
	if (!preference) {
		preference = read().catch((error: unknown) => {
			console.warn('PixelDoll could not read where this AI app answers questions.', error);
			return undefined;
		});
		preferences.set(read, preference);
	}
	return preference;
}

/** The context to ask through when this call's question goes to the AI app: it can ask in `mode` and its owner did
 *  not choose to answer in PixelDoll. */
export async function aiAppRoute(
	signal: AbortSignal,
	mode: ElicitMode = 'form'
): Promise<CallContext | undefined> {
	const context = contextOf(signal);
	if (!context || !mayAskInAiApp(signal, mode)) return undefined;
	if (!context.preferences) return context;
	return (await preferencesOf(signal))?.answerInAiApp ? context : undefined;
}

/** Where this call's questions are answered, as pixeldoll_overview reports it: in the AI app's own UI, confirmed in
 *  its chat (when the owner allows it for this AI app), or in PixelDoll (its window, a system notification, or the
 *  in-app assistant's chat). */
export async function answersFor(signal: AbortSignal): Promise<'ai_app' | 'chat' | 'pixeldoll'> {
	if (await aiAppRoute(signal)) return 'ai_app';
	const context = contextOf(signal);
	if (context?.client && (await preferencesOf(signal))?.confirmInChat) return 'chat';
	return 'pixeldoll';
}
