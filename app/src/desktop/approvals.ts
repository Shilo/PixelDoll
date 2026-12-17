import { mount, unmount } from 'svelte';
import {
	answerApproval,
	failApproval,
	subscribeApproval
} from '../studio/automation/paid/approval.ts';

const readers = new Map<symbol, (() => Promise<unknown>) | undefined>();
let stopApprovals: (() => void) | undefined;

export function installApprovals(focus?: () => Promise<unknown>): () => void {
	const reader = Symbol();
	readers.set(reader, focus);
	stopApprovals ??= mountApprovals();
	return () => {
		readers.delete(reader);
		if (readers.size === 0) {
			stopApprovals?.();
			stopApprovals = undefined;
		}
	};
}

function mountApprovals() {
	let displayed: ReturnType<typeof mount> | undefined;
	let revision = 0;

	const unsubscribe = subscribeApproval((approval) => {
		const current = ++revision;
		if (displayed) {
			void unmount(displayed);
			displayed = undefined;
		}
		// The in-app assistant's chat shows its own approvals as cards.
		if (!approval || approval.inline) return;

		void (async () => {
			try {
				const { default: Dialog } = await import('./ui/ApprovalDialog.svelte');
				if (current !== revision) return;
				displayed = mount(Dialog, {
					target: document.body,
					props: {
						approval,
						answer: (approved: boolean, dailyLimit?: number) =>
							answerApproval(approval.id, approved, dailyLimit)
					}
				});
				// A prompt the AI app asks stays here as a second place to answer, without taking focus.
				if (!approval.silent) await [...readers.values()].find(Boolean)?.();
			} catch (error) {
				failApproval(approval.id);
				console.error('PixelDoll could not open the approval dialog.', error);
			}
		})();
	});

	return () => {
		unsubscribe();
		revision++;
		if (displayed) void unmount(displayed);
	};
}
