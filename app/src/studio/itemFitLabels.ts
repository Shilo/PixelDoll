import { formatNumber, getLocale, t } from 'svelte-whisper';
import type { Manifest } from '../lib/store/manifest.ts';
import type { ItemDrawing } from '../lib/rig/rig.ts';
import { app } from '../lib/app.svelte.ts';
import { accountTier } from '../lib/pixellab/plans.ts';
import { clipItemOffer, type FitOffer, type FitOffers } from './itemGeneration.ts';
import { choiceLabel } from './modelPickers.ts';

export function quotedItemOffer(
	m: Manifest,
	itemId: string,
	clipId: string,
	drawing: ItemDrawing,
	options?: Parameters<typeof clipItemOffer>[4]
) {
	return clipItemOffer(m, itemId, clipId, drawing, {
		...options,
		preferTierOneRepair: accountTier(app.balance) === 1 ? true : undefined
	});
}

export function clipFitOffers(
	m: Manifest,
	itemId: string,
	clipId: string,
	options?: Parameters<typeof quotedItemOffer>[4]
): FitOffers {
	return {
		skeleton: quotedItemOffer(m, itemId, clipId, 'skeleton', options),
		anchor: quotedItemOffer(m, itemId, clipId, 'anchor', options),
		sheet: quotedItemOffer(m, itemId, clipId, 'sheet', options)
	};
}

export function fitMethodLabel(offer: NonNullable<FitOffer>, requested: ItemDrawing) {
	const labels = offer.methods.map((method) => {
		if (method === 'measure-and-reuse') return t('itemGeneration.checkAndReuse');
		if (method === 'measure-and-redraw') return t('itemGeneration.checkAndRedraw');
		if (method === 'anchor' || method === 'masked' || method === 'grid')
			return t(
				requested === 'skeleton'
					? 'itemGeneration.redrawFallback'
					: 'modelPicker.itemMove.anchor.label'
			);
		return choiceLabel('itemMove', method);
	});
	return new Intl.ListFormat(getLocale()).format([...new Set(labels)]);
}

export function fitPriceLabel(offer: FitOffer, requested: ItemDrawing) {
	if (offer?.gens == null) return t('moveSheet.checkpoint.unavailable');
	return t('itemGeneration.methodPrice', {
		method: fitMethodLabel(offer, requested),
		price: t('moves.estimate', { gens: formatNumber(offer.gens) })
	});
}
