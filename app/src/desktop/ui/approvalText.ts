// The words every approval surface shows: PixelDoll's window dialog and the in-app assistant's inline card.
import { formatNumber, t } from 'whisper-i18n/svelte';
import type { Approval } from '../../studio/automation/paid/approval.ts';

/** The asking app's name, isolated inside each translated sentence regardless of its direction. */
export function approvalRequester(approval: Approval) {
	const requester = approval.clientLabel?.trim();
	return requester && requester !== 'AI app'
		? String.fromCodePoint(0x2068) + requester + String.fromCodePoint(0x2069)
		: t('desktop.genericRequester');
}

export const approvalGens = (approval: Approval) =>
	t('desktop.generations', { count: approval.generations, n: formatNumber(approval.generations) });

export const approvalTitle = (approval: Approval) =>
	t(
		approval.kind === 'control'
			? 'desktop.controlTitle'
			: approval.kind === 'signIn'
				? 'desktop.signInTitle'
				: approval.kind === 'irreversible'
					? 'desktop.irreversibleTitle'
					: approval.kind === 'recoverable'
						? 'desktop.recoverableTitle'
						: approval.singleUse
							? 'desktop.approveRequestTitle'
							: 'desktop.approveTitle'
	);

export const approvalAction = (approval: Approval) =>
	approval.kind === 'signIn'
		? t('desktop.signInAllow')
		: approval.kind
			? t('desktop.controlAllow')
			: t('desktop.approve', { gens: approvalGens(approval) });

/** The scope line of an approval that spends nothing (`kind` set); budgets use the shared budget scope. */
export const kindScopeKey = (kind: NonNullable<Approval['kind']>) =>
	kind === 'control'
		? 'desktop.controlScope'
		: kind === 'signIn'
			? 'desktop.signInScope'
			: kind === 'recoverable'
				? 'desktop.recoverableScope'
				: 'desktop.irreversibleScope';

export const approvalScope = (approval: Approval) =>
	t(kindScopeKey(approval.kind ?? 'irreversible'), { app: approvalRequester(approval) });

export const approvalUsd = (usd: number, basis?: Approval['usdBasis']) => {
	const estimate = formatNumber(usd, {
		style: 'currency',
		currency: 'USD',
		maximumFractionDigits: usd > 0 && usd < 0.01 ? 4 : 2
	});
	return basis === 'credits'
		? `${estimate} · ${t('tierNotice.usdFunding')}`
		: t('desktop.usdEstimate', { usd: estimate });
};
