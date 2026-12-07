// Connecting, replacing and forgetting the PixelLab key for an AI app. The user types the key in PixelDoll's own Connect
// sheet and answers there; the agent only asks and learns whether PixelDoll is connected, the tier and whether the user
// chose to remember the key. No key, or any part of one, is ever an argument or a result.
import { tick } from 'svelte';
import { app, forgetKey, getKeyRevision } from '../../lib/app.svelte.ts';
import { message } from '../../lib/message.ts';
import { accountTier } from '../../lib/pixellab/plans.ts';
import { queue } from '../../lib/pixellab/queue.ts';
import { isDesktop } from '../../lib/renderer.ts';
import { workspaceCopy } from '../../lib/store/workspace-mode.ts';
import { showAgentConnect } from '../agentConnect.svelte.ts';
import { openSettingsAccount } from '../settingsNavigation.svelte.ts';
import { clearPendingConnection, generationPending, moving, ui } from '../state.svelte.ts';
import { ready } from './activity.ts';
import { AgentError, checkAbort, cleanClientName, type ToolHandler } from './contract.ts';
import { WAIT_SECONDS } from './next.ts';
import { confirmIrreversible } from './paid/approval.ts';

/** As long as an approval prompt waits for its answer. */
export const CONNECT_WAIT_MS = 5 * 60_000;

const isConnected = () => !!app.key && !app.keyRejected;
const status = () => ({
	connected: isConnected(),
	tier: isConnected() ? accountTier(app.balance) : null,
	remembered: isConnected() && app.remembered
});

/** Agent mode (npm run dev:agent) connects with the dev server's key, which no prompt may replace or forget. */
function refuseAgentMode() {
	if (import.meta.env.DEV && import.meta.env.MODE === 'agent')
		throw new AgentError(
			'Agent mode connects PixelLab with the dev server’s key, so an AI app cannot connect, replace or forget it here.',
			'unsupported'
		);
}

/** Waiting or running paid work would charge a replacement key's account, or stop when the key is forgotten. */
function refuseWhilePaidWork(action: string) {
	const { counts } = queue.snapshot();
	if (counts.pending + counts.running === 0 && !generationPending() && !moving.queued.length)
		return;
	throw new AgentError(
		`Paid work is queued or running, and ${action}. Wait until it settles or cancel it, then try again.`,
		'busy',
		[
			{
				tool: 'get_activity',
				why: 'Follow the paid work until it settles (or cancel_operation it), then make this call again.',
				args: { waitSeconds: WAIT_SECONDS }
			}
		]
	);
}

/** Opens Connect with the request on it and waits until it closes or connects, the wait ends or the call is canceled. */
async function waitForConnect(
	request: { app: string; reason: string; replace: boolean },
	signal: AbortSignal
) {
	// Replace mode is chosen when Connect mounts, so an open Connect is closed first.
	if (request.replace && ui.sheet === 'connect') {
		ui.sheet = null;
		await tick();
	}
	checkAbort(signal);
	let clear = () => {};
	let timer: ReturnType<typeof setTimeout> | undefined;
	let abort: (() => void) | undefined;
	try {
		await new Promise<void>((resolve, reject) => {
			clear = showAgentConnect(request, resolve);
			abort = () => reject(new AgentError('The call was canceled.', 'canceled'));
			signal.addEventListener('abort', abort, { once: true });
			timer = setTimeout(
				() =>
					reject(
						new AgentError(
							'The user did not connect PixelLab in time, so nothing changed. Ask the user before trying again.',
							'needs_user'
						)
					),
				CONNECT_WAIT_MS
			);
			if (request.replace) openSettingsAccount(true);
			else if (ui.sheet !== 'connect') {
				ui.settingsOverlay = false;
				ui.sheet = 'connect';
			}
			if (isDesktop())
				void import('../../desktop/native.ts')
					.then(({ invoke }) => invoke('desktop_show'))
					.catch(() =>
						reject(new AgentError('PixelDoll could not show the PixelLab connection.', 'failed'))
					);
		});
	} finally {
		clearTimeout(timer);
		if (abort) signal.removeEventListener('abort', abort);
		clear();
	}
}

export const accountTools: Record<string, ToolHandler> = {
	async connect_pixellab(args, signal, _session, clientName) {
		await ready(signal);
		refuseAgentMode();
		const replace = args.mode === 'replace' && isConnected();
		if (!replace && isConnected()) return { data: { ...status(), alreadyConnected: true } };
		const reason = String(args.reason ?? '').trim();
		if (!reason) throw new AgentError('Give the user a reason to connect PixelLab.');
		if (replace)
			refuseWhilePaidWork('a new key would charge that work to the new PixelLab account');
		const revision = getKeyRevision();
		await waitForConnect({ app: cleanClientName(clientName) ?? 'AI app', reason, replace }, signal);
		if (!isConnected() || (replace && getKeyRevision() === revision))
			throw new AgentError(
				replace
					? 'The user kept the current PixelLab key, so nothing changed. Ask the user before trying again.'
					: 'The user closed PixelLab Connect without connecting. Ask the user before trying again.',
				'needs_user'
			);
		return { data: status() };
	},
	async disconnect_pixellab(args, signal, _session, clientName) {
		await ready(signal);
		refuseAgentMode();
		if (!app.key) return { data: status() };
		const reason = String(args.reason ?? '').trim();
		if (!reason) throw new AgentError('Give the user a reason to forget the PixelLab key.');
		refuseWhilePaidWork('forgetting the key would stop it');
		await confirmIrreversible(
			message(
				workspaceCopy ? 'desktop.accountPurpose.forgetTab' : 'desktop.accountPurpose.forget',
				{
					reason
				}
			),
			clientName,
			signal
		);
		// Asked again after the prompt: work may have started while the user decided.
		refuseWhilePaidWork('forgetting the key would stop it');
		clearPendingConnection();
		forgetKey();
		return { data: status() };
	}
};
