import { formatNumber, getLocale, t } from 'svelte-whisper/svelte';
import { intl } from 'svelte-whisper';
import type { Manifest } from '../lib/store/manifest.ts';
import type { ItemDrawing } from '../lib/rig/rig.ts';
import { app } from '../lib/app.svelte.ts';
import { accountTier } from '../lib/pixellab/plans.ts';
import { clipItemOffer, inReviewOrder, type FitOffer, type FitOffers } from './itemGeneration.ts';
import { itemMoveOffer } from './create.ts';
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

/** The one-tap fit of several items on one move with the chosen default (the stage's missing-frames notices and a dimmed
 *  Wardrobe tile): their requests in queue order, priced together; null when none of them can be fitted that way. */
export function quickFitOffer(
	m: Manifest,
	itemIds: readonly string[],
	clipId: string,
	drawing: ItemDrawing,
	options: Pick<NonNullable<Parameters<typeof clipItemOffer>[4]>, 'redo' | 'images' | 'record'> = {}
) {
	const offers = itemIds.map((id) => quotedItemOffer(m, id, clipId, drawing, options));
	const { specs, reviewsInTurn } = inReviewOrder(offers.flatMap((offer) => offer?.specs ?? []));
	const unavailable = offers.find((offer) => offer?.error);
	/** `requested`: each item's own planned requests, kept when pricing them together fails. */
	return specs.length
		? { ...itemMoveOffer(m, specs, options.redo, options.record), requested: specs, reviewsInTurn }
		: unavailable
			? { ...unavailable, requested: specs, reviewsInTurn }
			: null;
}

/** Whether the detailed fit sheet has an offer or an explanation (Other ways…). */
export const hasOtherWays = (
	m: Manifest,
	itemIds: readonly string[],
	clipId: string,
	options?: Parameters<typeof quotedItemOffer>[4]
) =>
	itemIds.some((id) =>
		Object.values(clipFitOffers(m, id, clipId, options)).some(
			(fit) => fit?.specs.length || fit?.error
		)
	);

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
	return intl('ListFormat', undefined, getLocale()).format([...new Set(labels)]);
}

export function fitPriceLabel(offer: FitOffer, requested: ItemDrawing) {
	if (offer?.gens == null) return t('moveSheet.checkpoint.unavailable');
	return t('itemGeneration.methodPrice', {
		method: fitMethodLabel(offer, requested),
		// A narrow row may wrap the label, but never between the number and its unit.
		price: t('moves.estimate', { gens: formatNumber(offer.gens) }).replace(/ /g, ' ')
	});
}
