// The words every approval surface shows: PixelDoll's window dialog and the in-app assistant's inline card.
import { formatNumber, t } from 'svelte-whisper';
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

export const approvalScope = (approval: Approval) =>
	t(
		approval.kind === 'control'
			? 'desktop.controlScope'
			: approval.kind === 'signIn'
				? 'desktop.signInScope'
				: 'desktop.irreversibleScope',
		{ app: approvalRequester(approval) }
	);

export const approvalUsd = (usd: number) =>
	t('desktop.usdEstimate', {
		usd: formatNumber(usd, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 })
	});
