import { installApprovals } from './approvals.ts';
import { listenForDownloads } from './downloadFeedback.ts';
import { invoke } from './native.ts';

interface Call {
	id: string;
	session: string;
	client_name?: string;
	name: string;
	arguments: unknown;
}

const MAX_ACTIVE_CALLS = 16;

async function respond(call: Call, signal: AbortSignal) {
	const { mcpResult, mcpError } = await import('./mcp-result.ts');
	let value;
	try {
		const { callTool } = await import('../studio/automation/tools.ts');
		value = await mcpResult(
			await callTool(call.name, call.arguments, signal, call.session, call.client_name)
		);
	} catch (error) {
		value = mcpError(error);
	}
	if (!signal.aborted) await invoke('desktop_reply', { id: call.id, value });
}

export function startDesktop() {
	const active = new Map<string, AbortController>();
	const unsubscribe = installApprovals(() => invoke('desktop_show'));
	const downloads = listenForDownloads().catch((error) =>
		console.warn('PixelDoll could not listen for download results.', error)
	);
	addEventListener(
		'pagehide',
		() => {
			for (const request of active.values()) request.abort();
			unsubscribe();
			void downloads.then((unlisten) => unlisten?.());
		},
		{ once: true }
	);

	const listen = async () => {
		for (;;) {
			const call = await invoke<Call | null>('desktop_next');
			if (!call) continue;
			if (call.name === '$cancel') {
				active.get(call.id)?.abort();
				continue;
			}
			if (call.name === '$session.closed' || call.name === '$disconnected') {
				const { revokeAllPaidSessions, revokePaidSession } =
					await import('../studio/automation/paid/index.ts');
				if (call.name === '$disconnected') {
					for (const request of active.values()) request.abort();
					revokeAllPaidSessions();
				} else revokePaidSession(call.session);
				const { revokeBackupPlans } = await import('../studio/automation/backupTools.ts');
				revokeBackupPlans(call.name === '$disconnected' ? undefined : call.session);
				continue;
			}
			if (active.size >= MAX_ACTIVE_CALLS) {
				await invoke('desktop_reply', {
					id: call.id,
					value: {
						content: [{ type: 'text', text: 'PixelDoll is busy. Try again shortly.' }],
						isError: true
					}
				});
				continue;
			}
			const request = new AbortController();
			active.set(call.id, request);
			void respond(call, request.signal)
				.catch(() => console.warn('PixelDoll could not reply to the MCP client.'))
				.finally(() => active.delete(call.id));
		}
	};
	void listen().catch(() =>
		console.error('PixelDoll could not start the desktop tool dispatcher.')
	);
}
