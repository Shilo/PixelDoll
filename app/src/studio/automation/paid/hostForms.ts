// The forms PixelDoll asks in an AI app's own UI (MCP elicitation), built from the same localized text as the window
// prompt. PixelDoll writes every fact; text from the AI app appears only as a quoted, labeled purpose. Each form has one
// required boolean that defaults to false, so a host that submits defaults approves nothing.
import { formatNumber, t } from 'svelte-whisper';
import { displayNestedMessage } from '../../../lib/i18n.ts';
import { APPROVE_FIELD, type FormQuestion, type Notice } from '../callContext.ts';
import type { Approval } from './approval.ts';

const isolate = (text: string) =>
	String.fromCodePoint(0x2068) + text + String.fromCodePoint(0x2069);

/** A yes-or-no form whose message is PixelDoll's own text, prefixed so the user sees who asks. */
export function confirmForm(lines: string[], title: string): FormQuestion {
	return {
		mode: 'form',
		message: ['PixelDoll: ' + lines[0], ...lines.slice(1)].join('\n'),
		requestedSchema: {
			type: 'object',
			required: [APPROVE_FIELD],
			properties: { [APPROVE_FIELD]: { type: 'boolean', title, default: false } }
		}
	};
}

/** The AI app's name as the user reads it, isolated so its text cannot reorder PixelDoll's. */
export function requesterName(approval: Approval) {
	const requester = approval.clientLabel?.trim();
	return requester && requester !== 'AI app' ? isolate(requester) : t('desktop.genericRequester');
}

export function approvalForm(approval: Approval): FormQuestion {
	const { lines, title } = approvalLines(approval);
	return confirmForm(lines, title);
}

/** The approval's text, in the words of PixelDoll's own prompt: the lines to read and the label of approving. */
export function approvalLines(approval: Approval): { lines: string[]; title: string } {
	const app = requesterName(approval);
	const purpose = displayNestedMessage(approval.purpose);
	if (approval.kind)
		return {
			lines: [
				t(approval.kind === 'control' ? 'desktop.controlTitle' : 'desktop.irreversibleTitle'),
				t('desktop.requestFrom', { app }),
				purpose,
				t(approval.kind === 'control' ? 'desktop.controlScope' : 'desktop.irreversibleScope', {
					app
				})
			],
			title: t('desktop.controlAllow')
		};
	const gens = t('desktop.generations', {
		count: approval.generations,
		n: formatNumber(approval.generations)
	});
	return {
		lines: [
			t(approval.singleUse ? 'desktop.approveRequestTitle' : 'desktop.approveTitle'),
			t('desktop.requestFrom', { app }),
			`${t('desktop.purposeProvided')}: “${isolate(purpose)}”`,
			...(approval.singleUse ? [] : [t('desktop.budgetScope', { app })]),
			...(approval.carried
				? [t('desktop.budgetCarried', { app, gens: formatNumber(approval.carried) })]
				: []),
			...(approval.usd === undefined
				? []
				: [
						t('desktop.usdEstimate', {
							usd: formatNumber(approval.usd, {
								style: 'currency',
								currency: 'USD',
								maximumFractionDigits: 2
							})
						})
					])
		],
		title: t('desktop.approve', { gens })
	};
}

/** The notice after an AI app confirmed in chat, so the user learns of an approval PixelDoll could not check. */
export function chatApprovedNotice(approval: Approval): Notice {
	const app = requesterName(approval);
	return {
		title: t('desktop.chatApprovedTitle', { app }),
		body: approval.kind
			? displayNestedMessage(approval.purpose)
			: t('desktop.chatApprovedGenerations', {
					app,
					gens: t('desktop.generations', {
						count: approval.generations,
						n: formatNumber(approval.generations)
					})
				})
	};
}
