import { mount, unmount } from 'svelte';
import { answerApproval, subscribeApproval } from '../studio/automation/paid/approval.ts';

export function installApprovals(focus?: () => Promise<unknown>): () => void {
	let displayed: ReturnType<typeof mount> | undefined;
	let revision = 0;

	const unsubscribe = subscribeApproval((approval) => {
		const current = ++revision;
		if (displayed) {
			void unmount(displayed);
			displayed = undefined;
		}
		if (!approval) return;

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
				await focus?.();
			} catch {
				answerApproval(approval.id, false);
				console.error('PixelDoll could not open the approval dialog.');
			}
		})();
	});

	return () => {
		unsubscribe();
		revision++;
		if (displayed) void unmount(displayed);
	};
}
