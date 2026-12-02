import { AgentError } from '../contract.ts';

export interface Approval {
	id: string;
	purpose: string;
	generations: number;
	usd?: number;
	clientLabel: string;
}

type Listener = (approval: Approval | null) => void;
export type ApprovalAnswer = 'allowed' | 'denied' | 'timeout' | 'canceled';
const listeners = new Set<Listener>();
let pending: { approval: Approval; answer: (approved: boolean) => void } | undefined;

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

export function answerApproval(id: string, approved: boolean): boolean {
	if (pending?.approval.id !== id) return false;
	pending.answer(approved === true);
	return true;
}

export function askApproval(approval: Approval, signal: AbortSignal): Promise<ApprovalAnswer> {
	if (pending)
		throw new AgentError(
			'Another spending approval is open in PixelDoll. Wait for it to close.',
			'busy'
		);
	if (signal.aborted) return Promise.resolve('canceled');
	if (!listeners.size) throw new Error('Open PixelDoll to review spending.');
	return new Promise((resolve) => {
		const cancel = () => settle('canceled');
		const settle = (result: ApprovalAnswer) => {
			clearTimeout(timer);
			signal.removeEventListener('abort', cancel);
			pending = undefined;
			publish();
			resolve(result);
		};
		const timer = setTimeout(() => settle('timeout'), 5 * 60_000);
		signal.addEventListener('abort', cancel, { once: true });
		pending = { approval, answer: (approved) => settle(approved ? 'allowed' : 'denied') };
		publish();
	});
}
