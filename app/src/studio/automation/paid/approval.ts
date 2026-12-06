import type { Message } from '../../../lib/message.ts';
import { AgentError } from '../contract.ts';

export interface Approval {
	id: string;
	purpose: Message | string;
	generations: number;
	/** The part of `generations` left from the budget this one replaces, so the user sees the whole amount approved. */
	carried?: number;
	usd?: number;
	clientLabel: string;
	singleUse?: boolean;
	/** Asks to hand an AI app control of earlier paid work instead of a budget: it spends nothing. */
	control?: boolean;
	autoApproval?: { limit: number; enabled: boolean; blocked: boolean; approvedToday?: number };
}

type Listener = (approval: Approval | null) => void;
/** 'unavailable': PixelDoll could not show the prompt, so the user never refused. */
export type ApprovalAnswer = 'allowed' | 'denied' | 'timeout' | 'canceled' | 'unavailable';
export const APPROVAL_UNAVAILABLE =
	'PixelDoll could not show the approval prompt. Ask the user to open PixelDoll, then try again.';
const listeners = new Set<Listener>();
let pending:
	| {
			approval: Approval;
			answer: (approved: boolean, dailyLimit?: number) => void;
			fail: () => void;
	  }
	| undefined;

function publish() {
	for (const listener of listeners) {
		try {
			listener(pending ? { ...pending.approval } : null);
		} catch {
			console.error('PixelDoll approval listener failed.');
		}
	}
}

export function subscribeApproval(listener: Listener): () => void {
	listener(pending ? { ...pending.approval } : null);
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

export function askApproval(
	approval: Approval,
	signal: AbortSignal,
	record?: (dailyLimit?: number) => Promise<ApprovalAnswer | void>,
	cancelRecord?: () => void
): Promise<ApprovalAnswer> {
	if (pending)
		throw new AgentError(
			'Another approval prompt is open in PixelDoll. Wait for it to close.',
			'busy'
		);
	if (signal.aborted) return Promise.resolve('canceled');
	if (!listeners.size) throw new Error('Open PixelDoll to answer this request.');
	return new Promise((resolve) => {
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
			answer(approved, dailyLimit) {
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
				void record(dailyLimit).then(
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
		publish();
	});
}
