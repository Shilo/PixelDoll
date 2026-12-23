// System notifications for AI apps that cannot show PixelDoll's questions: an approval with Approve and Deny, or a notice
// after an AI app confirmed something in chat. The user answers in the operating system, which the AI app cannot press
// through MCP. The window prompt stays open as a second place to answer, and clicking the notification opens it.
// macOS folds two buttons into an Options menu, and the shell's notification library reports a click on Options itself
// as the first button, Approve. So only Windows and Linux get buttons; elsewhere the notification just opens the prompt.
import { t } from 'whisper-i18n/svelte';
import { browserDesktopPlatforms, desktopOs } from '../lib/desktopReleases.ts';
import { answerApproval } from '../studio/automation/paid/approval.ts';
import type { Notice } from '../studio/automation/callContext.ts';
import { invoke, listenDesktop } from './native.ts';

const ANSWER_EVENT = 'pixeldoll-notification-answer';

export function notify(notice: Notice) {
	const os = desktopOs(browserDesktopPlatforms(navigator));
	if (notice.id && os !== 'windows' && os !== 'linux')
		return invoke<void>('desktop_notify', {
			title: notice.title,
			body: [notice.body, t('desktop.notificationOpen')].filter(Boolean).join('\n')
		});
	return invoke<void>('desktop_notify', {
		title: notice.title,
		body: notice.body,
		...(notice.id && {
			question: {
				id: notice.id,
				approve: t('desktop.notificationApprove'),
				deny: t('desktop.notificationDeny')
			}
		})
	});
}

/** Answers approvals from their notifications' Approve and Deny buttons. */
export function listenForNotificationAnswers() {
	return listenDesktop<unknown>(ANSWER_EVENT, (payload) => {
		const { id, approve } = (payload ?? {}) as Record<string, unknown>;
		if (typeof id === 'string' && typeof approve === 'boolean') answerApproval(id, approve);
	});
}
