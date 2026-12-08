import { formatNumber, t } from 'svelte-whisper/svelte';
import type { RecordedCost } from '../lib/store/generation.ts';
import { spentUsd, type Rate } from '../lib/pixellab/plans.ts';

/**
 * PixelLab reports dollars to a tenth of a cent, so keep three decimals, or four
 * below $0.001 where three would hide a real charge.
 */
export function usdText(value: number): string {
	const digits = value < 0.001 ? 4 : 3;
	return formatNumber(value, {
		style: 'currency',
		currency: 'USD',
		minimumFractionDigits: digits,
		maximumFractionDigits: digits
	});
}

export function displayCost(cost: RecordedCost): string {
	return (
		[
			cost.generations
				? t('generationDetails.gens', {
						value: formatNumber(cost.generations, { maximumFractionDigits: 2 })
					})
				: '',
			cost.usd ? usdText(cost.usd) : '',
			cost.unknown ? t('generationDetails.unknownCount', { count: cost.unknown }) : ''
		]
			.filter(Boolean)
			.join(' · ') || (cost.calls ? t('common.free') : '')
	);
}

export function recordedSpendUsd(cost: RecordedCost, rate: Rate): string {
	if (cost.calls && cost.unknown === cost.calls) return t('apiPeek.state.costUnknown');
	const value = spentUsd(cost, rate);
	return value > 0 && value < 0.01
		? usdText(value)
		: formatNumber(value, { style: 'currency', currency: 'USD' });
}

export function displayRecordedSpend(cost: RecordedCost, rate: Rate): string {
	const usd = recordedSpendUsd(cost, rate);
	if (cost.calls && cost.unknown === cost.calls) return usd;
	return `${usd} · ${t('generationDetails.gens', {
		value: formatNumber(cost.generations, { maximumFractionDigits: 2 })
	})}`;
}
