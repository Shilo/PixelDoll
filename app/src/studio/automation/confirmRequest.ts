// Chat confirmation, for AI apps that cannot show PixelDoll's questions in their own UI and whose owner turned it on in
// Settings > AI apps. A question goes to the agent as `ask`; the agent shows it to the user and reports the answer with
// confirm_request. PixelDoll cannot tell the user's reply from the AI's own decision, so the question policy (chatRefusal
// in paid/approval.ts) keeps secrets, accounts, other connections' work and permanent deletion out of chat, and native
// spending bounds what chat can approve. The window prompt stays open meanwhile as a second place to answer.
import { contextOf, preferencesOf } from './callContext.ts';
import { AgentError, type ToolResult } from './contract.ts';

/** What the AI app reported: its name and the user's words, kept in the spending audit. Neither is verified. */
export interface ChatReply {
	client: string;
	reply: string;
}

interface Confirmation {
	id: string;
	session: string;
	client: string;
	/** `performance.now()` time after which the question no longer takes an answer. */
	deadline: number;
	/** Applies the answer. False when the question closed meanwhile. */
	answer(allow: boolean, reply: string): boolean;
}

const open = new Map<string, Confirmation>();
/** Other ids an agent may know the question by, such as the activityId of the call that waits for it. */
const aliases = new Map<string, { id: string; result?: Promise<ToolResult> }>();

/** Registers a question the AI app may confirm in chat. Returns the function that closes it. */
export function openConfirmation(confirmation: Confirmation): () => void {
	open.set(confirmation.id, confirmation);
	return () => {
		open.delete(confirmation.id);
		for (const [alias, target] of aliases) if (target.id === confirmation.id) aliases.delete(alias);
	};
}

/** Lets confirm_request find question `id` by `alias` too. */
export function aliasConfirmation(id: string, alias: string, result?: Promise<ToolResult>) {
	if (open.has(id)) aliases.set(alias, { id, result });
}

const notOpen = () =>
	new AgentError(
		'No question is waiting for confirmation with that activityId. Check get_activity.',
		'not_found'
	);

export async function confirmRequest(
	input: Record<string, unknown>,
	signal: AbortSignal,
	session?: string
): Promise<ToolResult> {
	const activityId = String(input.activityId);
	const allow = input.answer === 'allow';
	const reply = typeof input.userReply === 'string' ? input.userReply.trim() : '';
	if (!reply) throw new AgentError("Pass the user's own words as userReply.");
	const alias = aliases.get(activityId);
	const confirmation = open.get(alias?.id ?? activityId);
	if (!confirmation || confirmation.session !== (session ?? '')) throw notOpen();
	// Read again for this call, so turning chat confirmation off takes effect at once.
	const preferences = await preferencesOf(signal);
	if (!preferences?.confirmInChat || contextOf(signal)?.client !== confirmation.client) {
		const refusal = new AgentError(
			'The user has not let this AI app confirm requests in chat.',
			'needs_user'
		);
		refusal.stopAction = 'Ask the user to answer the open prompt in PixelDoll.';
		throw refusal;
	}
	if (performance.now() >= confirmation.deadline || !confirmation.answer(allow, reply))
		throw notOpen();
	if (alias?.result) {
		// A paid start can return its receipt as soon as the approval is recorded. Enhance may still be at PixelLab.
		const { INTERACTION_GRACE_MS } = await import('./interactions.ts');
		let stopTimer = () => {};
		try {
			const result = await Promise.race([
				alias.result,
				new Promise<undefined>((resolve) => {
					const timer = setTimeout(resolve, INTERACTION_GRACE_MS);
					stopTimer = () => clearTimeout(timer);
				})
			]);
			if (result) return result;
		} finally {
			stopTimer();
		}
	}
	// Loaded here, so the approval prompt that registers questions keeps no dependency on the tool catalog.
	const { WAIT_SECONDS } = await import('./next.ts');
	return {
		data: {
			activityId,
			answer: allow ? 'allowed' : 'declined',
			next: [
				{
					tool: 'get_activity',
					why: allow
						? 'PixelDoll records the approval and continues the request. Follow it until it settles.'
						: 'The user declined, so nothing changes. Ask the user before trying again.',
					args: { ids: [activityId], waitSeconds: WAIT_SECONDS }
				}
			]
		}
	};
}
