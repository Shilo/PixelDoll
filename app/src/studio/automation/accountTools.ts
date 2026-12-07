// Connecting, replacing and forgetting the PixelLab key for an AI app. The user types the key in PixelDoll's own Connect
// sheet, or on Desktop on PixelDoll's one-time page on this computer that the AI app opens (desktop/hostPages.ts); the
// agent only asks and learns whether PixelDoll is connected, the tier and whether the user chose to remember the key.
// No key, or any part of one, is ever an argument, a question, or a result.
import { tick } from 'svelte';
import type { KeyOutcome } from '../../desktop/hostPages.ts';
import { app, forgetKey, getKeyRevision, replaceKey } from '../../lib/app.svelte.ts';
import { message } from '../../lib/message.ts';
import { ApiError } from '../../lib/pixellab/client.ts';
import { accountTier } from '../../lib/pixellab/plans.ts';
import { queue } from '../../lib/pixellab/queue.ts';
import { isDesktop } from '../../lib/renderer.ts';
import { workspaceCopy } from '../../lib/store/workspace-mode.ts';
import { showAgentConnect } from '../agentConnect.svelte.ts';
import { openSettingsAccount } from '../settingsNavigation.svelte.ts';
import { clearPendingConnection, generationPending, moving, ui } from '../state.svelte.ts';
import { ready } from './activity.ts';
import type { CallContext } from './callContext.ts';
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

const REPLACE_BUSY = 'a new key would charge that work to the new PixelLab account';
const TOO_LATE =
	'The user did not connect PixelLab in time, so nothing changed. Ask the user before trying again.';

/** Checks a key from the Desktop key page with the free balance read and installs it only if PixelLab accepts it,
 *  exactly as Connect does. A replacement is refused once paid work started while the user typed. */
async function useKeyFromPage(
	key: string,
	remember: boolean,
	replace: boolean,
	revision: number,
	signal: AbortSignal
): Promise<KeyOutcome> {
	if (replace)
		try {
			refuseWhilePaidWork(REPLACE_BUSY);
		} catch {
			return 'busy';
		}
	try {
		const installed = await replaceKey(
			key,
			remember,
			() => !signal.aborted && getKeyRevision() === revision,
			{ label: 'Connect PixelLab', background: false }
		);
		return installed ? 'connected' : 'changed';
	} catch (error) {
		return error instanceof ApiError && error.kind === 'auth' ? 'rejected' : 'unverified';
	}
}

/** Desktop, with an AI app that opens URLs: the user pastes the key on PixelDoll's one-time page on this computer,
 *  which the AI app opens without PixelDoll's window. False when the AI app could not open it, so Connect asks. */
async function connectOnPage(
	context: CallContext,
	request: { app: string; reason: string; replace: boolean },
	revision: number,
	signal: AbortSignal
): Promise<boolean> {
	const pages = await import('../../desktop/hostPages.ts');
	const reason = request.reason.slice(0, MAX_PAGE_REASON);
	const page = await pages.openKeyPage(
		request.app,
		reason,
		request.replace,
		workspaceCopy ? null : request.replace && app.remembered
	);
	let connected = () => {};
	let fail = (_error: AgentError) => {};
	const done = new Promise<void>((resolve, reject) => {
		connected = resolve;
		fail = reject;
	});
	const timer = setTimeout(() => fail(new AgentError(TOO_LATE, 'needs_user')), CONNECT_WAIT_MS);
	const abort = () => fail(new AgentError('The call was canceled.', 'canceled'));
	signal.addEventListener('abort', abort, { once: true });
	let stop = () => {};
	try {
		stop = await pages.onKey(page.ticket, (key, remember) => {
			void useKeyFromPage(key, remember, request.replace, revision, signal).then(
				async (outcome) => {
					// Another place connected first: the request is met, though not with this key.
					const met = outcome === 'connected' || (!request.replace && isConnected());
					await pages.reportKey(page.ticket, outcome).catch((error: unknown) => {
						console.warn('PixelDoll could not tell the key page the outcome.', error);
					});
					if (met) connected();
				}
			);
		});
		const opened = pages.askToOpen(
			context,
			pages.keyPageMessage(request.app, reason, request.replace),
			page.url,
			signal
		);
		// A refusal that arrives after the key connected changes nothing.
		opened.catch(() => {});
		const first = await Promise.race([done.then(() => 'connected' as const), opened]);
		if (first === 'window') return false;
		await done;
		return true;
	} finally {
		clearTimeout(timer);
		signal.removeEventListener('abort', abort);
		done.catch(() => {});
		stop();
		pages.closePage(page.ticket);
	}
}

/** The AI app's reason as the key page quotes it. */
const MAX_PAGE_REASON = 200;

export const accountTools: Record<string, ToolHandler> = {
	async connect_pixellab(args, signal, _session, clientName) {
		await ready(signal);
		refuseAgentMode();
		const replace = args.mode === 'replace' && isConnected();
		if (!replace && isConnected()) return { data: { ...status(), alreadyConnected: true } };
		const reason = String(args.reason ?? '').trim();
		if (!reason) throw new AgentError('Give the user a reason to connect PixelLab.');
		if (replace) refuseWhilePaidWork(REPLACE_BUSY);
		const revision = getKeyRevision();
		const request = { app: cleanClientName(clientName) ?? 'AI app', reason, replace };
		const context = isDesktop()
			? await import('../../desktop/hostPages.ts').then(({ pageRoute }) => pageRoute(signal))
			: undefined;
		if (context && (await connectOnPage(context, request, revision, signal)))
			return { data: status() };
		await waitForConnect(request, signal);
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
			signal,
			'recoverable'
		);
		// Asked again after the prompt: work may have started while the user decided.
		refuseWhilePaidWork('forgetting the key would stop it');
		clearPendingConnection();
		forgetKey();
		return { data: status() };
	}
};
