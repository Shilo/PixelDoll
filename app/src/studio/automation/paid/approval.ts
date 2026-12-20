import type { Message } from '../../../lib/message.ts';
import {
	APPROVE_FIELD,
	aiAppRoute,
	contextOf,
	mayAskInAiApp,
	preferencesOf,
	type CallContext,
	type ClientPreferences,
	type ElicitAnswer,
	type Route
} from '../callContext.ts';
import { openConfirmation, type ChatReply } from '../confirmRequest.ts';
import { AgentError, cleanClientName } from '../contract.ts';

export interface Approval {
	id: string;
	purpose: Message | string;
	details?: readonly (Message | string)[];
	generations: number;
	/** The part of `generations` left from the budget this one replaces, so the user sees the whole amount approved. */
	carried?: number;
	usd?: number;
	usdBasis?: 'plan' | 'credits' | 'unknown';
	clientLabel: string;
	singleUse?: boolean;
	/** What the user approves instead of a budget, spending nothing: control of earlier paid work, one action that
	 *  cannot be undone, one that leaves a way back but reaches beyond this device, or a sign-in the user finishes in
	 *  their browser. */
	kind?: 'control' | 'irreversible' | 'recoverable' | 'signIn';
	autoApproval?: { limit: number; enabled: boolean; blocked: boolean; approvedToday?: number };
	/** Asked in the AI app: the window still shows it as a second place to answer, without taking focus. */
	silent?: boolean;
	/** Never asked in the AI app, such as a budget over the AI app's daily allowance. */
	windowOnly?: boolean;
	/** Suppresses notifications and focus after earlier prompts closed without an answer. */
	quiet?: boolean;
	/** The connection or chat that asked, from the call's context. */
	session?: string;
	/** Shown as a card in the asking chat of the in-app assistant, so the window dialog stays closed. Set on publish. */
	inline?: boolean;
	/** A budget that native spending can record as confirmed in chat, within the chat allowance. */
	chatRecordable?: boolean;
}

type Listener = (approval: Approval | null) => void;
/** 'unavailable': PixelDoll could not show the prompt, so the user never refused. */
export type ApprovalAnswer = 'allowed' | 'denied' | 'timeout' | 'canceled' | 'unavailable';
export const APPROVAL_UNAVAILABLE =
	'PixelDoll could not show the approval prompt. Ask the user to open PixelDoll, then try again.';
const listeners = new Set<Listener>();
/** In-app assistant chats showing their approvals as cards, with how many cards each has mounted. */
const inlineChats = new Map<string, number>();
let pending:
	| {
			approval: Approval;
			answer: (approved: boolean, dailyLimit?: number, host?: string, chat?: ChatReply) => void;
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
	toWindow: () => void,
	elsewhere: () => void
) {
	if (!answer || (answer.action === 'cancel' && answer.reason === 'unsupported')) toWindow();
	// Closed or timed out in the AI app (headless clients cancel every form): the user never chose, so ask elsewhere.
	else if (answer.action === 'cancel') elsewhere();
	else if (answer.action === 'decline') prompt.answer(false);
	else prompt.answer(answer.content?.[APPROVE_FIELD] === true, undefined, continuation);
}

/** Why chat confirmation cannot answer this approval, or nothing when it can. Chat replies cannot be told from the AI's
 *  own decision, so they never cover secrets, accounts, other connections' work, permanent deletion or spending over
 *  the owner's chat limits. */
export function chatRefusal(
	approval: Approval,
	preferences: ClientPreferences
): string | undefined {
	if (approval.kind === 'signIn') return 'Sign-ins and accounts always need the user in PixelDoll.';
	if (approval.kind === 'control')
		return 'Managing work another connection or Studio started always needs the user in PixelDoll.';
	// Deleting forever, deleting a cloud copy, clearing Activity, replacing files, updating and publishing.
	if (approval.kind === 'irreversible')
		return 'Deleting forever and other actions without a way back always need the user in PixelDoll.';
	if (approval.kind === 'recoverable')
		return preferences.chat.irreversible === 'never'
			? 'The user keeps these actions in PixelDoll.'
			: undefined;
	const { requestLimit, limit, usedToday } = preferences.chat;
	if (!approval.chatRecordable || approval.singleUse)
		return 'This approval needs the user in PixelDoll.';
	if (approval.generations > requestLimit || usedToday + approval.generations > limit)
		return `This is over what the user lets AI apps approve in chat (${requestLimit} generations a request, ${limit} a day, ${usedToday} used today), so the user approves it in PixelDoll.`;
	return undefined;
}

/** Where a question that cannot be asked in the AI app's own UI goes: chat when its owner allows it for this question,
 *  a system notification when available, otherwise the window. */
async function outsideAiApp(
	approval: Approval,
	signal: AbortSignal,
	context: CallContext | undefined
): Promise<
	{ answer: 'chat'; client: string } | { answer: 'notification' | 'window'; refused?: string }
> {
	const preferences = context?.preferences && (await preferencesOf(signal));
	if (!preferences || approval.kind === 'signIn') return { answer: 'window' };
	const refused =
		preferences.confirmInChat && context?.client ? chatRefusal(approval, preferences) : undefined;
	if (preferences.confirmInChat && context?.client && !refused)
		return { answer: 'chat', client: context.client };
	return {
		answer: preferences.notify && context?.notify ? 'notification' : 'window',
		...(refused && { refused })
	};
}

export function requireApprovalSlot() {
	if (pending)
		throw new AgentError(
			'Another approval prompt is open in PixelDoll. Wait for it to close.',
			'busy'
		);
}

/** `record(dailyLimit, host, chat)`: `host` names the AI app's answered question when the user approved there; `chat`
 *  carries the reply when the AI app confirmed in chat. */
export function askApproval(
	approval: Approval,
	signal: AbortSignal,
	record?: (dailyLimit?: number, host?: string, chat?: ChatReply) => Promise<ApprovalAnswer | void>,
	cancelRecord?: () => void,
	onWithdrawn?: () => void
): Promise<ApprovalAnswer> {
	requireApprovalSlot();
	if (signal.aborted) return Promise.resolve('canceled');
	if (!listeners.size) throw new Error('Open PixelDoll to answer this request.');
	const context = contextOf(signal);
	if (context?.session) approval.session = context.session;
	const answered = new Promise<ApprovalAnswer>((resolve) => {
		let settled = false;
		let answering = false;
		let presented = false;
		const cancel = () => {
			if (answering) cancelRecord?.();
			else {
				if (presented) onWithdrawn?.();
				settle('canceled');
			}
		};
		let closeConfirmation = () => {};
		// Set when the AI app confirmed in chat: the user hears about it after the fact.
		let confirmedInChat: (() => void) | undefined;
		let close = () => {};
		// Settles when the prompt closes, wherever it was answered, so an AI app still asking can withdraw its question.
		const closed = new Promise<void>((resolve) => (close = resolve));
		const settle = (result: ApprovalAnswer) => {
			if (settled) return;
			settled = true;
			close();
			closeConfirmation();
			if (result === 'allowed') confirmedInChat?.();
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
			answer(approved, dailyLimit, host, chat) {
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
				void (
					chat
						? record(undefined, undefined, chat)
						: host === undefined
							? record(dailyLimit)
							: record(dailyLimit, host)
				).then(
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
		const open = () => !settled && pending === prompt;
		const report = (route: Route) => context?.routed?.(route);
		const present = () => {
			presented = true;
			publish();
		};
		// The user may be away: the AI app and chat still ask, but nothing notifies or takes focus until they answer one.
		const quiet = approval.quiet === true;
		// A call with no way to ask outside the window shows the window prompt at once, exactly as before.
		if (!context?.preferences && (approval.windowOnly || !mayAskInAiApp(signal))) {
			if (quiet) approval.silent = true;
			present();
			report({ answer: 'window' });
			return;
		}
		const toWindow = (refused?: string) => {
			if (!open()) return;
			approval.silent = quiet;
			present();
			report({ answer: 'window', ...(refused && { refused }) });
		};
		/** Asks in chat, a notification or the window, as this AI app's owner allows. */
		const askOutside = async (forms: typeof import('./hostForms.ts')) => {
			const route = await outsideAiApp(approval, signal, context);
			if (!open()) return;
			// Asked elsewhere, the window still shows the prompt as a second place to answer, without taking focus.
			if (route.answer === 'window' || (quiet && route.answer === 'notification')) {
				toWindow(route.refused);
				return;
			}
			approval.silent = true;
			present();
			if (route.answer === 'chat') {
				const ask = forms.approvalForm(approval).message;
				const expiresAt = new Date(Date.now() + deadline - performance.now()).toISOString();
				closeConfirmation = openConfirmation({
					id: approval.id,
					session: context?.session ?? '',
					client: route.client,
					deadline,
					answer(allow, reply) {
						if (!open() || answering) return false;
						if (allow)
							confirmedInChat = () =>
								void context
									?.notify?.(forms.chatApprovedNotice(approval))
									.catch((error: unknown) =>
										console.warn('PixelDoll could not post the chat approval notice.', error)
									);
						prompt.answer(
							allow,
							undefined,
							undefined,
							allow ? { client: route.client, reply } : undefined
						);
						return true;
					}
				});
				report({ answer: 'chat', activityId: approval.id, ask, expiresAt });
				return;
			}
			const { lines } = forms.approvalLines(approval);
			try {
				await context!.notify!({
					id: approval.id,
					title: lines[0],
					body: lines.slice(1).join('\n')
				});
				if (open())
					report({ answer: 'notification', ...(route.refused && { refused: route.refused }) });
			} catch (error) {
				console.warn(
					'PixelDoll could not post the approval notification; asking in its window.',
					error
				);
				toWindow(route.refused);
			}
		};
		// The forms load lazily, so the window route keeps no dependency on the localized form text.
		void (async () => {
			const host = approval.windowOnly ? undefined : await aiAppRoute(signal);
			const forms = await import('./hostForms.ts');
			if (!open()) return;
			if (host?.raise) {
				approval.silent = true;
				present();
				report({ answer: 'ai_app' });
				host.raise({
					requests: { [APPROVE_FIELD]: forms.approvalForm(approval) },
					answer: (answers, continuation) =>
						hostAnswer(
							answers[APPROVE_FIELD],
							continuation,
							prompt,
							toWindow,
							() =>
								void askOutside(forms).catch((error: unknown) => {
									console.error(
										'PixelDoll could not ask outside the AI app; asking in its window.',
										error
									);
									toWindow();
								})
						),
					closed
				});
				return;
			}
			await askOutside(forms);
		})().catch((error: unknown) => {
			console.error('PixelDoll could not ask in the AI app; asking in its window.', error);
			toWindow();
		});
	});
	// Answered in PixelDoll: a browser agent pauses until the user does.
	if (!mayAskInAiApp(signal)) context?.waitForUser?.(answered);
	return answered;
}

/** Asks the user before an AI app does something that cannot be undone, something recoverable that reaches beyond
 *  this device or this AI app (recoverable), or (signIn) starts a sign-in the user finishes. It spends nothing and
 *  returns only once the user allows it; any other answer is a refusal the agent must not retry on its own. */
export async function confirmIrreversible(
	purpose: Message | string,
	clientName: string | undefined,
	signal: AbortSignal,
	kind: 'irreversible' | 'recoverable' | 'signIn' = 'irreversible'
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
	throw new AgentError(
		answer === 'timeout'
			? 'The user did not answer in PixelDoll, so nothing changed. Ask the user before trying again.'
			: 'The user declined, so nothing changed. Ask the user before trying again.',
		'needs_user'
	);
}
