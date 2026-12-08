// The reply layer for questions answered in the AI app (MCP elicitation). When a tool call opens a prompt and its AI app
// can answer it, the call replies `inputRequired` at once and parks the still-running tool under a continuation. The
// companion asks the AI app, then resumes with the answers: the tool continues and replies with its result, or with its
// next question. The broker attests each delivered and answered continuation, so native spending can tell a real answer
// in the AI app from a renderer that only claims one. Answers are read only from the resume the companion writes, never
// from tool arguments. A client that still takes server-initiated requests holds the question inside its call, so the
// companion also watches it: when the user answers in PixelDoll first, the watch replies and the companion withdraws the
// client's question; when the client stops the call, the watch ends and the question closes.
import {
	bindContext,
	type ClientPreferences,
	type ElicitAnswer,
	type ElicitMode,
	type FormQuestion,
	type Notice,
	type Question,
	type UrlQuestion
} from '../studio/automation/callContext.ts';
import { AgentError } from '../studio/automation/contract.ts';
import { mcpError, type McpResult } from './mcp-result.ts';

export interface CallInput {
	modes: ElicitMode[];
	client?: string;
	resume?: { continuation: string; answers: Record<string, ElicitAnswer> };
	/** A question the companion is asking the client, which this call follows until it closes. */
	watch?: string;
	/** The tools this AI app lists, which the broker resolves from Settings, the launch argument and the app's name
	 *  against the profiles this catalog defines. */
	profile?: string;
}

export interface HostCall {
	session: string;
	name: string;
	arguments: unknown;
	input?: CallInput;
}

export type Reply =
	| McpResult
	| {
			inputRequired: {
				continuation: string;
				requests: Record<string, FormQuestion | UrlQuestion>;
				/** The companion may watch this question (shells with agent-answer-routes). */
				watch?: true;
			};
	  }
	/** A watch whose question the companion's own resume answered: nothing for the client. */
	| { superseded: true };

/** What the desktop shell supports, and how to read and reach the user for one AI app. */
export interface HostSupport {
	/** The shell asks questions in the AI app (agent-elicitation). */
	elicitation: boolean;
	/** The shell watches questions, posts notifications and lists chat confirmation per AI app (agent-answer-routes). */
	routes: boolean;
	preferences(client: string): Promise<ClientPreferences>;
	notify(notice: Notice): Promise<void>;
}

/** An AI app that reports no name has no row in Settings, so it keeps the defaults and asks in PixelDoll otherwise. */
const UNNAMED: ClientPreferences = {
	answerInAiApp: true,
	confirmInChat: false,
	notify: false,
	chat: { requestLimit: 0, limit: 0, usedToday: 0, irreversible: 'never' }
};

/** How long a settled call stays answerable, as long as its question could stay open, so a client that answers after
 *  the user answered in PixelDoll gets the outcome instead of an error. */
const SETTLED_KEEP_MS = 5 * 60_000;

class Execution {
	readonly controller = new AbortController();
	readonly result: Promise<McpResult>;
	#queued: Question[] = [];
	#waiting?: (question: Question) => void;

	constructor(
		readonly session: string,
		readonly fingerprint: string,
		start: (execution: Execution) => Promise<McpResult>
	) {
		this.result = start(this);
		void this.result.finally(() => {
			if ([...parked.values()].some((entry) => entry.execution === this))
				setTimeout(() => {
					for (const [continuation, entry] of parked)
						if (entry.execution === this) parked.delete(continuation);
				}, SETTLED_KEEP_MS);
		});
	}

	raise = (question: Question) => {
		const waiting = this.#waiting;
		this.#waiting = undefined;
		if (waiting) waiting(question);
		else this.#queued.push(question);
	};

	next(): Promise<Question> {
		const queued = this.#queued.shift();
		return queued ? Promise.resolve(queued) : new Promise((resolve) => (this.#waiting = resolve));
	}
}

const parked = new Map<string, { execution: Execution; question: Question }>();

/** The call's identity for a resume: its tool and arguments, independent of key order. */
export function fingerprint(name: string, args: unknown): string {
	const canonical = (value: unknown): unknown =>
		Array.isArray(value)
			? value.map(canonical)
			: value && typeof value === 'object'
				? Object.fromEntries(
						Object.keys(value)
							.sort()
							.map((key) => [key, canonical((value as Record<string, unknown>)[key])])
					)
				: value;
	return JSON.stringify([name, canonical(args)]);
}

async function drive(
	execution: Execution,
	cancel: AbortSignal,
	watchable: boolean
): Promise<Reply> {
	const stop = () => execution.controller.abort();
	cancel.addEventListener('abort', stop, { once: true });
	try {
		const next = await Promise.race([
			execution.result.then((result) => ({ result })),
			execution.next().then((question) => ({ question }))
		]);
		if ('result' in next) return next.result;
		const continuation = crypto.randomUUID();
		parked.set(continuation, { execution, question: next.question });
		return {
			inputRequired: {
				continuation,
				requests: next.question.requests,
				...(watchable && { watch: true as const })
			}
		};
	} finally {
		cancel.removeEventListener('abort', stop);
	}
}

const refusal = (text: string) => mcpError(new AgentError(text, 'invalid'));

/** Follows question `continuation` until it closes. Closed in PixelDoll first, the reply is the call's next step, which
 *  the companion gives the client instead of its answer. Stopped by the companion, the AI app gave up the call, so its
 *  question closes. */
async function watchQuestion(
	call: HostCall,
	continuation: string,
	cancel: AbortSignal
): Promise<Reply> {
	const entry = parked.get(continuation);
	if (!entry || entry.execution.session !== call.session)
		return refusal('PixelDoll no longer has that question open.');
	const stopped = new Promise<'stopped'>((resolve) =>
		cancel.aborted
			? resolve('stopped')
			: cancel.addEventListener('abort', () => resolve('stopped'), { once: true })
	);
	const how = await Promise.race([
		Promise.race([
			entry.question.closed ?? new Promise<never>(() => {}),
			entry.execution.result
		]).then(() => 'closed' as const),
		stopped
	]);
	// The companion's own resume answered it, so this watch has nothing to add.
	if (parked.get(continuation) !== entry) return { superseded: true };
	parked.delete(continuation);
	if (how === 'stopped') {
		entry.execution.controller.abort();
		return refusal('The call was canceled.');
	}
	return drive(entry.execution, cancel, true);
}

/** Replies to one IPC call: a new tool call, the resume of one parked on a question, or a watch of that question.
 *  `cancel` is this IPC call's own abort. `run` starts the tool with a signal that carries the call context, and never
 *  rejects. */
export function answerCall(
	call: HostCall,
	cancel: AbortSignal,
	run: (signal: AbortSignal) => Promise<McpResult>,
	host: HostSupport
): Promise<Reply> {
	const input = host.elicitation ? call.input : undefined;
	if (host.routes && input?.watch) return watchQuestion(call, input.watch, cancel);
	const resume = input?.resume;
	if (resume) {
		const entry = parked.get(resume.continuation);
		if (!entry || entry.execution.session !== call.session)
			return Promise.resolve(
				refusal(
					'That answer is for a question PixelDoll no longer has open. Check get_activity before asking again.'
				)
			);
		if (fingerprint(call.name, call.arguments) !== entry.execution.fingerprint)
			return Promise.resolve(refusal('Retry with the original arguments.'));
		parked.delete(resume.continuation);
		entry.question.answer(resume.answers, resume.continuation);
		return drive(entry.execution, cancel, host.routes);
	}
	const asks = !!input?.modes.length;
	const client = input?.client;
	// Chat confirmation and notifications need to know the AI app, and a shell that supports them.
	const routes = host.routes && !!client;
	const execution = new Execution(
		call.session,
		fingerprint(call.name, call.arguments),
		(execution) => {
			bindContext(execution.controller.signal, {
				session: call.session,
				transport: 'desktop',
				modes: asks ? (input?.modes ?? []) : [],
				...(client && { client }),
				...(asks && { raise: execution.raise }),
				...((asks || routes) && {
					preferences: () => (client ? host.preferences(client) : Promise.resolve(UNNAMED))
				}),
				...(routes && { notify: host.notify })
			});
			return run(execution.controller.signal);
		}
	);
	return drive(execution, cancel, host.routes);
}

/** Stops the parked calls of an ended connection (`session`), or of every connection, closing their prompts. */
export function closeQuestions(session?: string) {
	for (const [continuation, { execution }] of parked)
		if (session === undefined || execution.session === session) {
			execution.controller.abort();
			parked.delete(continuation);
		}
}
