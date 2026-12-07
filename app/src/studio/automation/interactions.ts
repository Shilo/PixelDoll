// Calls that wait for the user (a save picker, an in-app prompt) can take minutes, which no client should have to hold
// open. Like request_budget, such a call that has not finished shortly returns an activityId at once, and get_activity
// reports its result or refusal when the user answers.
import { errorData, type Json, type ToolResult } from './contract.ts';
import { WAIT_SECONDS } from './next.ts';

/** How long a call that waits for the user may still answer directly, so a quick folder save needs no follow-up. */
export const INTERACTION_GRACE_MS = 2_000;
/** Finished interactions kept per connection for get_activity. */
const KEPT = 20;

interface Interaction {
	activityId: string;
	session: string;
	tool: string;
	controller: AbortController;
	outcome: 'pending' | 'done' | 'failed' | 'canceled';
	result?: Json;
	error?: Json;
}

const interactions: Interaction[] = [];

/** Runs `run` and answers with its result if it settles within the grace period; otherwise answers with an activityId
 *  and keeps it running under its own signal, which only the end of the connection aborts. */
export async function deferInteraction(
	tool: string,
	session: string | undefined,
	signal: AbortSignal,
	run: (signal: AbortSignal) => Promise<ToolResult>
): Promise<ToolResult> {
	const controller = new AbortController();
	const stop = () => controller.abort();
	signal.addEventListener('abort', stop, { once: true });
	const work = run(controller.signal);
	let endGrace = () => {};
	const early = await Promise.race([
		work.then(
			(result) => ({ result }),
			(error: unknown) => ({ error })
		),
		new Promise<undefined>((resolve) => {
			const timer = setTimeout(resolve, INTERACTION_GRACE_MS);
			endGrace = () => clearTimeout(timer);
		})
	]);
	endGrace();
	signal.removeEventListener('abort', stop);
	if (early && 'error' in early) throw early.error;
	if (early) return early.result;
	const entry: Interaction = {
		activityId: crypto.randomUUID(),
		session: session ?? '',
		tool,
		controller,
		outcome: 'pending'
	};
	interactions.push(entry);
	work
		.then(
			(result) => {
				entry.outcome = 'done';
				entry.result = result.data;
			},
			(error: unknown) => {
				const data = errorData(error);
				entry.outcome = data.code === 'canceled' ? 'canceled' : 'failed';
				entry.error = data as Json;
			}
		)
		.finally(() => {
			const finished = interactions.filter(
				(other) => other.session === entry.session && other.outcome !== 'pending'
			);
			for (const old of finished.slice(0, -KEPT)) interactions.splice(interactions.indexOf(old), 1);
		});
	return {
		data: {
			activityId: entry.activityId,
			tool,
			outcome: 'pending',
			next: [
				{
					tool: 'get_activity',
					why: 'This call waits for the user in PixelDoll. get_activity reports its result or refusal when they answer.',
					args: { ids: [entry.activityId], waitSeconds: WAIT_SECONDS }
				}
			]
		}
	};
}

/** This connection's interactions, as get_activity entries. */
export function interactionsFor(session: string | undefined): Record<string, Json>[] {
	return interactions
		.filter((entry) => entry.session === (session ?? ''))
		.map(({ activityId, tool, outcome, result, error }) => ({
			kind: 'interaction',
			activityId,
			tool,
			outcome,
			...(result !== undefined && { result }),
			...(error !== undefined && { error })
		}));
}

/** Stops and forgets the interactions of ended connections, closing any prompt still open. */
export function cancelInteractions(ended: (session: string) => boolean) {
	for (const entry of [...interactions])
		if (ended(entry.session)) {
			entry.controller.abort();
			interactions.splice(interactions.indexOf(entry), 1);
		}
}
