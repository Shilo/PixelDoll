// Pages the Desktop shell serves once on 127.0.0.1 for an AI app's user (MCP URL mode): the PixelLab key page and the
// Cloud Sync sign-in launcher. The AI app shows the user only the page address and PixelDoll's message. A key typed on
// the page reaches Studio from the shell over the exact-origin event channel, never through MCP, the AI app or a tool
// result (docs/shared-token-security.md).
import { getLocale, t } from 'svelte-whisper';
import { aiAppRoute, type CallContext } from '../studio/automation/callContext.ts';
import { AgentError } from '../studio/automation/contract.ts';
import { APPROVAL_DISMISSED } from '../studio/automation/paid/approval.ts';
import { questionText, quotedPurpose, requesterName } from '../studio/automation/paid/hostForms.ts';
import { invoke, listenDesktop } from './native.ts';

/** The answer key of the one page question a call asks. */
const OPEN_FIELD = 'open';

export interface OpenedPage {
	url: string;
	ticket: string;
}

/** How the shell's check of a key the page sent ended, as the page tells the user. */
export type KeyOutcome = 'connected' | 'rejected' | 'unverified' | 'changed' | 'busy';

/** The context to open a page through: the AI app opens URLs, its owner keeps questions there, and the shell serves
 *  pages (start.ts drops URL mode otherwise). Undefined keeps PixelDoll's window route. */
export const pageRoute = (signal: AbortSignal) => aiAppRoute(signal, 'url');

/** Asks the AI app to open `url` for the user. Resolves 'opened' once the user agrees, or 'window' when the AI app
 *  could not ask, so the caller uses PixelDoll's window; a refusal rejects with what the agent should do. */
export function askToOpen(
	context: CallContext,
	message: string,
	url: string,
	signal: AbortSignal
): Promise<'opened' | 'window'> {
	return new Promise((resolve, reject) => {
		const abort = () => reject(new AgentError('The call was canceled.', 'canceled'));
		if (signal.aborted) return abort();
		signal.addEventListener('abort', abort, { once: true });
		context.raise!({
			requests: {
				[OPEN_FIELD]: { mode: 'url', message, url, elicitationId: crypto.randomUUID() }
			},
			answer(answers) {
				signal.removeEventListener('abort', abort);
				const answer = answers[OPEN_FIELD];
				if (!answer || (answer.action === 'cancel' && answer.reason === 'unsupported'))
					resolve('window');
				else if (answer.action === 'accept') resolve('opened');
				else if (answer.action === 'decline')
					reject(
						new AgentError(
							'The user declined, so nothing changed. Ask the user before trying again.',
							'needs_user'
						)
					);
				else
					reject(
						new AgentError(
							answer.reason === 'timeout'
								? 'The user did not answer in the AI app, so nothing changed. Ask the user before trying again.'
								: APPROVAL_DISMISSED,
							'needs_user'
						)
					);
			}
		});
	});
}

/** What the AI app shows before opening the key page. PixelDoll writes it; the AI app's reason is only quoted. */
export function keyPageMessage(clientLabel: string, reason: string, replace: boolean) {
	const app = requesterName(clientLabel);
	return questionText([
		t(replace ? 'desktop.keyPage.messageReplace' : 'desktop.keyPage.message', { app }),
		quotedPurpose(reason)
	]);
}

/** Opens the key page with its wording in Studio's language. `remember` is the box's default, or null where a key is
 *  never remembered. */
export function openKeyPage(
	clientLabel: string,
	reason: string,
	replace: boolean,
	remember: boolean | null
): Promise<OpenedPage> {
	const app = requesterName(clientLabel);
	const page = {
		lang: getLocale() || 'en',
		title: t(replace ? 'connectSheet.titleReplace' : 'connectSheet.titleConnectPixelLab'),
		asks: t(replace ? 'connectSheet.agentAsksReplace' : 'connectSheet.agentAsks', {
			app,
			reason: `“${reason}”`
		}),
		keyLabel: t('connectSheet.secretApiKey'),
		remember: remember === null ? null : t('connectSheet.rememberOnThisDevice'),
		rememberDefault: remember === true,
		submit: t(replace ? 'connectSheet.replaceKey' : 'connectSheet.connect'),
		getKey: t('connectSheet.getSecretKey'),
		checking: t('connectSheet.checking'),
		connected: t('desktop.keyPage.connected', { app }),
		rejected: t(replace ? 'connectSheet.replacementRejected' : 'connectSheet.keyRejected'),
		unverified: t(replace ? 'connectSheet.replacementUnverified' : 'connectSheet.balanceError'),
		changed: t('connectSheet.connectionChanged'),
		busy: t('desktop.keyPage.busy'),
		locked: t('desktop.keyPage.locked', { app }),
		undelivered: t('desktop.keyPage.undelivered'),
		ended: t('desktop.keyPage.ended', { app })
	};
	return invoke<OpenedPage>('desktop_key_ticket', { page });
}

/** Calls `handle` with each key the page for `ticket` sends. Returns a function that stops listening. */
export function onKey(
	ticket: string,
	handle: (key: string, remember: boolean) => void
): Promise<() => void> {
	return listenDesktop<{ ticket: string; key: string; remember: boolean }>(
		'pixeldoll-key-page',
		(payload) => {
			if (payload?.ticket === ticket && typeof payload.key === 'string')
				handle(payload.key, payload.remember === true);
		}
	);
}

/** Tells the page how the key it sent was received. */
export function reportKey(ticket: string, outcome: KeyOutcome) {
	return invoke<boolean>('desktop_key_result', { ticket, outcome });
}

/** A launcher that sends the user once to the provider's consent page `url`, which PixelDoll built. */
export const openSignInPage = (url: string) => invoke<OpenedPage>('desktop_signin_ticket', { url });

/** The call that opened the page ended: it takes nothing more. */
export function closePage(ticket: string) {
	void invoke('desktop_ticket_close', { ticket }).catch((error: unknown) =>
		console.warn('PixelDoll could not close a page it opened.', error)
	);
}
