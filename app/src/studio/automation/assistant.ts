import { installApprovals } from '../../desktop/approvals.ts';
import { beginAssistantSession, isDesktop } from '../../lib/renderer.ts';
import { workspaceCopy } from '../../lib/store/workspace-mode.ts';
import { AgentError, checkAbort } from './contract.ts';
import { revokePaidSession } from './paid/index.ts';
import { listTools } from './toolCatalog.ts';
import { callTool } from './tools.ts';

let approvals: { users: number; release: () => void } | undefined;

/** Open one direct Studio tool caller per conversation. The host owns its lifetime and never exposes its ID to the model. */
export function openStudioAssistant() {
	if (workspaceCopy || window.top !== window)
		throw new AgentError('Open your PixelDoll library to use the assistant.', 'not_ready');
	const browserApprovals = isDesktop()
		? undefined
		: (approvals ??= { users: 0, release: installApprovals() });
	if (browserApprovals) browserApprovals.users++;
	const chat = beginAssistantSession();
	const lifetime = new AbortController();

	function close() {
		if (lifetime.signal.aborted) return;
		window.removeEventListener('pagehide', close);
		revokePaidSession(chat.id);
		lifetime.abort();
		chat.close();
		if (browserApprovals && --browserApprovals.users === 0) {
			browserApprovals.release();
			approvals = undefined;
		}
	}
	window.addEventListener('pagehide', close, { once: true });

	return {
		tools: () => listTools('assistant'),
		call(name: string, args?: unknown, signal?: AbortSignal) {
			checkAbort(lifetime.signal);
			return callTool(
				name,
				args,
				signal ? AbortSignal.any([lifetime.signal, signal]) : lifetime.signal,
				chat.id,
				undefined,
				'assistant'
			);
		},
		close
	};
}
