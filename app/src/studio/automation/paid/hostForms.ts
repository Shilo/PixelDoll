// The forms PixelDoll asks in an AI app's own UI (MCP elicitation), built from the same localized text as the window
// prompt. PixelDoll writes every fact; text from the AI app appears only as a quoted, labeled purpose. Each form has one
// required boolean that defaults to false, so a host that submits defaults approves nothing.
import { formatNumber, t } from 'svelte-whisper';
import { displayNestedMessage } from '../../../lib/i18n.ts';
import { APPROVE_FIELD, type FormQuestion } from '../callContext.ts';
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

export function approvalForm(approval: Approval): FormQuestion {
	const requester = approval.clientLabel?.trim();
	const app =
		requester && requester !== 'AI app' ? isolate(requester) : t('desktop.genericRequester');
	const purpose = displayNestedMessage(approval.purpose);
	if (approval.kind)
		return confirmForm(
			[
				t(approval.kind === 'control' ? 'desktop.controlTitle' : 'desktop.irreversibleTitle'),
				t('desktop.requestFrom', { app }),
				purpose,
				t(approval.kind === 'control' ? 'desktop.controlScope' : 'desktop.irreversibleScope', {
					app
				})
			],
			t('desktop.controlAllow')
		);
	const gens = t('desktop.generations', {
		count: approval.generations,
		n: formatNumber(approval.generations)
	});
	return confirmForm(
		[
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
		t('desktop.approve', { gens })
	);
}
