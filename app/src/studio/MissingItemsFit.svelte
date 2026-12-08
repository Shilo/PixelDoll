<script lang="ts">
	import { currentItemDrawing } from './settingsDefaults.svelte.ts';
	import { formatNumber, t } from 'svelte-whisper';
	import { displayMove } from './displayMove.ts';
	import { clipMissingItems } from './itemGeneration.ts';
	import { fitMethodLabel, hasOtherWays, quickFitOffer } from './itemFitLabels.ts';
	import { itemOfferAccess } from './itemOfferAccess.ts';
	import { openerLabel } from './openerLabel.ts';
	import SurfaceChevron from './SurfaceChevron.svelte';
	import { Sparkles } from './icons.ts';
	import { displayMessage } from '../lib/i18n.ts';
	import { setupRedoMoves } from '../lib/rig/setup.ts';
	import {
		activeStoredProject,
		doc,
		isDemo,
		openItemGeneration,
		pendingMoves,
		queueQuickFit,
		store,
		ui
	} from './state.svelte.ts';

	// The stage's missing-frames notice offers what a dimmed Wardrobe tile does (ItemChoiceMenu): the priced default fit for
	// the move on stage in one tap, or every way to fit them.
	let {
		clip,
		items,
		onopen,
		variant = 'row'
	}: {
		clip: string;
		/** The worn items missing frames there. */
		items: string[];
		/** Called before either action, such as to close the popover the rows are in. */
		onopen?: () => void;
		/** Menu rows (a popover), or one small button for the live stage's toast that opens every way to fit them, priced,
		 *  so a tap there never spends. */
		variant?: 'row' | 'single';
	} = $props();
	const m = $derived(store.project?.manifest);
	const record = $derived(activeStoredProject());
	const move = $derived(displayMove(clip, m?.rig.animations ?? []));
	const choice = $derived(currentItemDrawing());
	// Only items still worn and still missing frames there, and not already being fitted.
	const ids = $derived.by(() => {
		if (!m) return [];
		const missing = new Set(clipMissingItems(m, clip).map((item) => item.id));
		const worn = new Set(
			Object.values(doc.items).flatMap((id) => {
				const base = m.items.find((item) => item.id === id)?.variantOf;
				return base ? [id, base] : [id];
			})
		);
		return items.filter(
			(id) =>
				missing.has(id) &&
				worn.has(id) &&
				!pendingMoves(doc.id, id).some((spec) => spec.id === clip)
		);
	});
	const offer = $derived(
		m && !isDemo()
			? quickFitOffer(m, ids, clip, choice, {
					redo: setupRedoMoves(record),
					images: store.project?.images,
					record
				})
			: null
	);
	const hasWays = $derived(
		!!m && !isDemo() && hasOtherWays(m, ids, clip, { images: store.project?.images, record })
	);
	const access = $derived(itemOfferAccess(m, offer?.specs ?? [], record));

	function openWays() {
		onopen?.();
		ui.returnTo = null;
		openItemGeneration(clip, ids);
	}
	function generate() {
		if (!offer?.specs.length || access.error) return;
		const fit = [doc.id, clip, offer.specs, access.minimumTier] as const;
		onopen?.();
		queueQuickFit(...fit);
	}
</script>

{#if variant === 'single'}{#if ids.length && (offer?.specs.length || hasWays)}<button
			class="bu-action btn sm"
			data-variant="outline"
			onclick={openWays}>{openerLabel(t('liveViews.fitItems'))}</button
		>{/if}{:else}{#if offer?.specs.length}<button
			class="row bu-action"
			data-variant="quiet"
			disabled={offer.gens == null || !!access.error || ui.waitingForTab}
			onclick={generate}
			><Sparkles size={16} aria-hidden="true" />{t('itemGeneration.methodOnMove', {
				move,
				method: fitMethodLabel(offer, choice)
			})}<small class="row-aside"
				>{offer.gens == null
					? t('common.unavailable')
					: t('moves.estimate', { gens: formatNumber(offer.gens) })}</small
			></button
		>{#if offer.reviewsInTurn}<p class="small muted fit-note">
				{t('itemGeneration.reviewsInTurn')}
			</p>{/if}{/if}
	{#if offer?.error || access.error}
		<p class="small muted fit-note" role="status">
			{offer?.error ? displayMessage(offer.error) : access.error}
		</p>
	{/if}
	{#if hasWays}<button class="row bu-action" data-variant="quiet" onclick={openWays}
			>{openerLabel(t('itemGeneration.otherWays'))}<SurfaceChevron /></button
		>{/if}
{/if}

<style>
	/* A price never wraps between its number and unit. */
	.row-aside {
		white-space: nowrap;
	}
	.fit-note {
		margin: 4px 8px;
	}
</style>
