import { installApprovals } from './approvals.ts';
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
		if (call.name === 'request_budget' && call.client_name) {
			const { labelPaidSession } = await import('../studio/automation/paid/index.ts');
			if (signal.aborted) return;
			labelPaidSession(call.session, call.client_name);
		}
		value = await mcpResult(await callTool(call.name, call.arguments, signal, call.session));
	} catch (error) {
		value = mcpError(error);
	}
	if (!signal.aborted) await invoke('desktop_reply', { id: call.id, value });
}

export function startDesktop() {
	const active = new Map<string, AbortController>();
	const unsubscribe = installApprovals(() => invoke('desktop_show'));
	addEventListener(
		'pagehide',
		() => {
			for (const request of active.values()) request.abort();
			unsubscribe();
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
