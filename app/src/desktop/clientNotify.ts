// Notifications Studio sends an AI app through PixelDoll Desktop: progress on a running call, a log line, a changed
// resource, or a notification a later MCP version defines. The shell passes on any `notifications/` method except the
// ones it sends itself (the list changes, cancellations, questions and tasks), to one connection and never to all.
//
// - Progress goes only to a running call whose request asked for it. The shell writes the client's own token, so
//   Studio never sets `progressToken`.
// - A client on a protocol before 2026-07-28 takes a notification at any time, with or without a call.
// - A client on 2026-07-28 or later takes one only inside a running call, or `notifications/resources/updated` on a
//   `subscriptions/listen` stream that asked for that resource. The shell drops the rest.
import type { RequestFacts } from '../studio/automation/callContext.ts';
import { invoke } from './native.ts';

export interface ClientNotice {
	/** The AI app's connection. */
	session: string;
	/** The running call the notification belongs to. Without it the notification is for the connection. */
	call?: string;
	method: string;
	params?: Record<string, unknown>;
}

/** Sends one notification. `true` when the shell took it, which is not yet the AI app having it: the shell still drops
 *  progress the app did not ask for and what a 2026-07-28 app cannot take outside a request. `false` when it was not
 *  sent: the call has ended, the connection is closed, AI access is off, the connection has had as many as it takes
 *  for now, or the shell refuses the method. A notification is never a reply, so nothing here throws and nothing is
 *  sent again. */
export async function clientNotify(notice: ClientNotice): Promise<boolean> {
	try {
		return (await invoke<boolean>('desktop_client_notify', { ...notice })) === true;
	} catch {
		return false;
	}
}

/** Whether the AI app asked to hear of progress on this request. */
export function wantsProgress(request: RequestFacts | undefined) {
	const token = request?.meta?.progressToken;
	return typeof token === 'string' || typeof token === 'number';
}

export const PROGRESS_INTERVAL = 10_000;

/** Tells an AI app that asked for progress that its call is still running, every ten seconds until the returned
 *  function is called. An app that counts a quiet call as stalled keeps waiting for a long one, such as a paid start
 *  that waits for approval.
 *
 *  The value is seconds on the page's clock, which never goes back. One request of the AI app can reach Studio as
 *  several calls (a question in between), all under the app's one token, and progress under a token must only grow. */
export function reportProgress(call: { id: string; session: string }): () => void {
	const timer = setInterval(
		() =>
			void clientNotify({
				session: call.session,
				call: call.id,
				method: 'notifications/progress',
				params: {
					progress: Math.round(performance.now() / 1000),
					message: 'PixelDoll is still working.'
				}
			}),
		PROGRESS_INTERVAL
	);
	return () => clearInterval(timer);
}
