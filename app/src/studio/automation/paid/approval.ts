import type { Message } from '../../../lib/message.ts';
import {
	APPROVE_FIELD,
	aiAppRoute,
	contextOf,
	mayAskInAiApp,
	type ElicitAnswer
} from '../callContext.ts';
import { AgentError, cleanClientName } from '../contract.ts';

export interface Approval {
	id: string;
	purpose: Message | string;
	generations: number;
	/** The part of `generations` left from the budget this one replaces, so the user sees the whole amount approved. */
	carried?: number;
	usd?: number;
	clientLabel: string;
	singleUse?: boolean;
	/** What the user approves instead of a budget, spending nothing: control of earlier paid work, one action that
	 *  cannot be undone, or a sign-in the user finishes in their browser. */
	kind?: 'control' | 'irreversible' | 'signIn';
	autoApproval?: { limit: number; enabled: boolean; blocked: boolean; approvedToday?: number };
	/** Asked in the AI app: the window still shows it as a second place to answer, without taking focus. */
	silent?: boolean;
	/** Never asked in the AI app, such as a budget over the AI app's daily allowance. */
	windowOnly?: boolean;
	/** The connection or chat that asked, from the call's context. */
	session?: string;
	/** Shown as a card in the asking chat of the in-app assistant, so the window dialog stays closed. Set on publish. */
	inline?: boolean;
}

type Listener = (approval: Approval | null) => void;
/** 'unavailable': PixelDoll could not show the prompt, so the user never refused. 'dismissed': the user closed the AI
 *  app's prompt without choosing, which is no refusal either. */
export type ApprovalAnswer =
	'allowed' | 'denied' | 'timeout' | 'canceled' | 'unavailable' | 'dismissed';
export const APPROVAL_UNAVAILABLE =
	'PixelDoll could not show the approval prompt. Ask the user to open PixelDoll, then try again.';
export const APPROVAL_DISMISSED =
	'The user closed the prompt without answering, so nothing changed. Ask the user before asking again.';
const listeners = new Set<Listener>();
/** In-app assistant chats showing their approvals as cards, with how many cards each has mounted. */
const inlineChats = new Map<string, number>();
let pending:
	| {
			approval: Approval;
			answer: (approved: boolean, dailyLimit?: number, host?: string) => void;
			fail: () => void;
	  }
	| undefined;

/** A copy of the open approval for listeners, marked when its chat shows it as a card. */
const shown = () =>
	pending
		? {
				...pending.approval,
				inline: !!pending.approval.session && inlineChats.has(pending.approval.session)
			}
		: null;

function publish() {
	for (const listener of listeners) {
		try {
			listener(shown());
		} catch {
			console.error('PixelDoll approval listener failed.');
		}
	}
}

/** Shows `session`'s approvals as cards in its chat until the returned release, when the window dialog takes over any
 *  approval still open. */
export function showApprovalsInline(session: string): () => void {
	inlineChats.set(session, (inlineChats.get(session) ?? 0) + 1);
	publish();
	let released = false;
	return () => {
		if (released) return;
		released = true;
		const left = (inlineChats.get(session) ?? 1) - 1;
		if (left > 0) inlineChats.set(session, left);
		else inlineChats.delete(session);
		publish();
	};
}

export function subscribeApproval(listener: Listener): () => void {
	listener(shown());
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function answerApproval(id: string, approved: boolean, dailyLimit?: number): boolean {
	if (pending?.approval.id !== id) return false;
	pending.answer(approved === true, dailyLimit);
	return true;
}

/** The prompt could not be shown: closes it without recording a user refusal. */
export function failApproval(id: string): boolean {
	if (pending?.approval.id !== id) return false;
	pending.fail();
	return true;
}

/** How an answer in the AI app settles the prompt. A missing or failed answer moves the question to the window. */
function hostAnswer(
	answer: ElicitAnswer | undefined,
	continuation: string,
	prompt: NonNullable<typeof pending>,
	settle: (result: ApprovalAnswer) => void,
	toWindow: () => void
) {
	if (!answer || (answer.action === 'cancel' && answer.reason === 'unsupported')) toWindow();
	else if (answer.action === 'cancel')
		settle(answer.reason === 'timeout' ? 'timeout' : 'dismissed');
	else if (answer.action === 'decline') prompt.answer(false);
	else prompt.answer(answer.content?.[APPROVE_FIELD] === true, undefined, continuation);
}

/** `record(dailyLimit, host)`: `host` names the AI app's answered question when the user approved there. */
export function askApproval(
	approval: Approval,
	signal: AbortSignal,
	record?: (dailyLimit?: number, host?: string) => Promise<ApprovalAnswer | void>,
	cancelRecord?: () => void
): Promise<ApprovalAnswer> {
	if (pending)
		throw new AgentError(
			'Another approval prompt is open in PixelDoll. Wait for it to close.',
			'busy'
		);
	if (signal.aborted) return Promise.resolve('canceled');
	if (!listeners.size) throw new Error('Open PixelDoll to answer this request.');
	const context = contextOf(signal);
	if (context?.session) approval.session = context.session;
	const answered = new Promise<ApprovalAnswer>((resolve) => {
		let settled = false;
		let answering = false;
		const cancel = () => {
			if (answering) cancelRecord?.();
			else settle('canceled');
		};
		const settle = (result: ApprovalAnswer) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			signal.removeEventListener('abort', cancel);
			pending = undefined;
			publish();
			resolve(result);
		};
		const deadline = performance.now() + 5 * 60_000;
		const timer = setTimeout(() => settle('timeout'), 5 * 60_000);
		signal.addEventListener('abort', cancel, { once: true });
		pending = {
			approval,
			fail() {
				if (!answering) settle('unavailable');
			},
			answer(approved, dailyLimit, host) {
				if (answering || settled) return;
				if (performance.now() >= deadline) {
					settle('timeout');
					return;
				}
				if (!approved || !record) {
					settle(approved ? 'allowed' : 'denied');
					return;
				}
				answering = true;
				// Once submitted, native expiry and cancellation arbitrate the same journal write.
				clearTimeout(timer);
				void (host === undefined ? record(dailyLimit) : record(dailyLimit, host)).then(
					(result) => settle(result ?? 'allowed'),
					(error) => {
						console.error('PixelDoll could not record the spending approval.', error);
						settle(
							signal.aborted ? 'canceled' : performance.now() >= deadline ? 'timeout' : 'allowed'
						);
					}
				);
			}
		};
		const prompt = pending;
		// A call that cannot ask in the AI app shows the window prompt at once, exactly as before.
		if (approval.windowOnly || !mayAskInAiApp(signal)) {
			publish();
			return;
		}
		// The forms load lazily, so the window route keeps no dependency on the localized form text.
		void Promise.all([aiAppRoute(signal), import('./hostForms.ts')]).then(
			([context, { approvalForm }]) => {
				if (settled || pending !== prompt) return;
				if (!context?.raise) {
					publish();
					return;
				}
				approval.silent = true;
				publish();
				context.raise({
					requests: { [APPROVE_FIELD]: approvalForm(approval) },
					answer: (answers, continuation) =>
						hostAnswer(answers[APPROVE_FIELD], continuation, prompt, settle, () => {
							if (settled || pending !== prompt) return;
							// The AI app could not ask: the window, still open, now asks with focus.
							approval.silent = false;
							publish();
						})
				});
			},
			(error) => {
				console.error('PixelDoll could not ask in the AI app; asking in its window.', error);
				if (!settled && pending === prompt) publish();
			}
		);
	});
	// Answered in PixelDoll: a browser agent pauses until the user does.
	if (!mayAskInAiApp(signal)) context?.waitForUser?.(answered);
	return answered;
}

/** Asks the user before an AI app does something that cannot be undone, or (signIn) starts a sign-in the user finishes. It spends nothing and returns only once the
 *  user allows it; any other answer is a refusal the agent must not retry on its own. */
export async function confirmIrreversible(
	purpose: Message | string,
	clientName: string | undefined,
	signal: AbortSignal,
	kind: 'irreversible' | 'signIn' = 'irreversible'
): Promise<void> {
	let answer: ApprovalAnswer;
	try {
		answer = await askApproval(
			{
				id: crypto.randomUUID(),
				purpose,
				generations: 0,
				clientLabel: cleanClientName(clientName) ?? 'AI app',
				kind,
				// A sign-in finishes in the browser, which the AI app's form cannot open yet.
				...(kind === 'signIn' && { windowOnly: true })
			},
			signal
		);
	} catch (error) {
		if (error instanceof AgentError) throw error;
		throw new AgentError(APPROVAL_UNAVAILABLE, 'not_ready');
	}
	if (answer === 'allowed') return;
	if (answer === 'canceled') throw new AgentError('The call was canceled.', 'canceled');
	if (answer === 'unavailable') throw new AgentError(APPROVAL_UNAVAILABLE, 'not_ready');
	if (answer === 'dismissed') throw new AgentError(APPROVAL_DISMISSED, 'needs_user');
	throw new AgentError(
		answer === 'timeout'
			? 'The user did not answer in PixelDoll, so nothing changed. Ask the user before trying again.'
			: 'The user declined, so nothing changed. Ask the user before trying again.',
		'needs_user'
	);
}
