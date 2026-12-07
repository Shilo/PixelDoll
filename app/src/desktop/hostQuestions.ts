// The reply layer for questions answered in the AI app (MCP elicitation). When a tool call opens a prompt and its AI app
// can answer it, the call replies `inputRequired` at once and parks the still-running tool under a continuation. The
// companion asks the AI app, then resumes with the answers: the tool continues and replies with its result, or with its
// next question. The broker attests each delivered and answered continuation, so native spending can tell a real answer
// in the AI app from a renderer that only claims one. Answers are read only from the resume the companion writes, never
// from tool arguments.
import {
	bindContext,
	type ElicitAnswer,
	type ElicitMode,
	type FormQuestion,
	type Question,
	type UrlQuestion
} from '../studio/automation/callContext.ts';
import { AgentError } from '../studio/automation/contract.ts';
import { mcpError, type McpResult } from './mcp-result.ts';

export interface CallInput {
	modes: ElicitMode[];
	client?: string;
	resume?: { continuation: string; answers: Record<string, ElicitAnswer> };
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
			};
	  };

/** How long a settled call stays answerable, so an answer that arrives just after its prompt closed still gets the
 *  outcome instead of an error. */
const SETTLED_KEEP_MS = 60_000;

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
		void this.result.finally(() =>
			setTimeout(() => {
				for (const [continuation, entry] of parked)
					if (entry.execution === this) parked.delete(continuation);
			}, SETTLED_KEEP_MS)
		);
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

async function drive(execution: Execution, cancel: AbortSignal): Promise<Reply> {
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
		return { inputRequired: { continuation, requests: next.question.requests } };
	} finally {
		cancel.removeEventListener('abort', stop);
	}
}

const refusal = (text: string) => mcpError(new AgentError(text, 'invalid'));

/** Replies to one IPC call: a new tool call, or the resume of one parked on a question. `cancel` is this IPC call's
 *  own abort. `run` starts the tool with a signal that carries the call context, and never rejects. `elicitation`: the
 *  desktop shell supports this route, so a call that carries the AI app's modes may ask there. */
export function answerCall(
	call: HostCall,
	cancel: AbortSignal,
	run: (signal: AbortSignal) => Promise<McpResult>,
	elicitation: boolean,
	answersInAiApp: (client?: string) => Promise<boolean>
): Promise<Reply> {
	const input = elicitation ? call.input : undefined;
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
		return drive(entry.execution, cancel);
	}
	const asks = !!input?.modes.length;
	const execution = new Execution(
		call.session,
		fingerprint(call.name, call.arguments),
		(execution) => {
			bindContext(execution.controller.signal, {
				session: call.session,
				transport: 'desktop',
				modes: asks ? (input?.modes ?? []) : [],
				...(asks && {
					raise: execution.raise,
					answersInAiApp: () => answersInAiApp(input?.client)
				})
			});
			return run(execution.controller.signal);
		}
	);
	return drive(execution, cancel);
}

/** Stops the parked calls of an ended connection (`session`), or of every connection, closing their prompts. */
export function closeQuestions(session?: string) {
	for (const [continuation, { execution }] of parked)
		if (session === undefined || execution.session === session) {
			execution.controller.abort();
			parked.delete(continuation);
		}
}
