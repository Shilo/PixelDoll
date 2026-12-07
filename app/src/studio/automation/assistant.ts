import { installApprovals } from '../../desktop/approvals.ts';
import { beginAssistantSession } from '../../lib/renderer.ts';
import { workspaceCopy } from '../../lib/store/workspace-mode.ts';
import { bindContext, derive } from './callContext.ts';
import { AgentError, checkAbort } from './contract.ts';
import {
	answerApproval,
	showApprovalsInline,
	subscribeApproval,
	type Approval
} from './paid/approval.ts';
import { revokePaidSession } from './paid/index.ts';
import { listTools } from './toolCatalog.ts';
import { callTool } from './tools.ts';

/** Open one direct Studio tool caller per conversation. The host owns its lifetime and never exposes its ID to the model. */
export function openStudioAssistant() {
	if (workspaceCopy || window.top !== window)
		throw new AgentError('Open your PixelDoll library to use the assistant.', 'not_ready');
	const closeApprovals = installApprovals();
	const chat = beginAssistantSession();
	const lifetime = new AbortController();
	// PixelDoll is the AI app here: its questions are answered in this chat or the window, never by the model.
	bindContext(lifetime.signal, { session: chat.id, transport: 'assistant', modes: [] });
	const releases = new Set<() => void>();

	function close() {
		if (lifetime.signal.aborted) return;
		window.removeEventListener('pagehide', close);
		revokePaidSession(chat.id);
		for (const release of releases) release();
		releases.clear();
		lifetime.abort();
		chat.close();
		closeApprovals();
	}
	window.addEventListener('pagehide', close, { once: true });

	return {
		tools: () => listTools('assistant'),
		/** The chat's open approval, to draw as an inline card (ApprovalCard.svelte) whose buttons call `answer`; null
		 *  when none is open. While a listener is subscribed, the window dialog leaves this chat's approvals to it. Only
		 *  the chat host's UI calls `answer`, never the model: no tool can answer an approval. */
		approvals(
			listener: (card: { approval: Approval; answer: (approved: boolean) => void } | null) => void
		) {
			checkAbort(lifetime.signal);
			const release = showApprovalsInline(chat.id);
			releases.add(release);
			const unsubscribe = subscribeApproval((approval) =>
				listener(
					approval?.session === chat.id
						? { approval, answer: (approved) => void answerApproval(approval.id, approved) }
						: null
				)
			);
			return () => {
				unsubscribe();
				releases.delete(release);
				release();
			};
		},
		call(name: string, args?: unknown, signal?: AbortSignal) {
			checkAbort(lifetime.signal);
			return callTool(
				name,
				args,
				signal ? derive(lifetime.signal, signal) : lifetime.signal,
				chat.id,
				undefined,
				'assistant'
			);
		},
		close
	};
}
