<script lang="ts">
	import { currentItemDrawing } from './settingsDefaults.svelte.ts';
	import { formatNumber, t } from 'svelte-whisper';
	import { displayMove } from './displayMove.ts';
	import { itemMoveOffer } from './create.ts';
	import { clipMissingItems, seeded } from './itemGeneration.ts';
	import { clipFitOffers, fitMethodLabel, quotedItemOffer } from './itemFitLabels.ts';
	import { itemOfferAccess } from './itemOfferAccess.ts';
	import { openerLabel } from './openerLabel.ts';
	import SurfaceChevron from './SurfaceChevron.svelte';
	import { Sparkles } from './icons.ts';
	import { setupRedoMoves } from '../lib/rig/setup.ts';
	import {
		doc,
		isDemo,
		openItemGeneration,
		pendingMoves,
		queueMoves,
		store,
		ui,
		withKey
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
		/** Menu rows (a popover) or small buttons (the stage's notes). */
		variant?: 'row' | 'button';
	} = $props();
	const cls = $derived(variant === 'row' ? 'row bu-action' : 'bu-action btn sm');
	const look = $derived(variant === 'row' ? 'quiet' : 'outline');
	const m = $derived(store.project?.manifest);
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
	const offer = $derived.by(() => {
		if (!m || isDemo()) return null;
		const redo = setupRedoMoves(store.exportRecord);
		const specs = ids.flatMap(
			(id) =>
				quotedItemOffer(m, id, clip, choice, { redo, images: store.project?.images })?.specs ?? []
		);
		return specs.length ? itemMoveOffer(m, specs, redo) : null;
	});
	const hasWays = $derived(
		!!m &&
			!isDemo() &&
			ids.some((id) =>
				Object.values(clipFitOffers(m, id, clip, { images: store.project?.images })).some(
					(fit) => fit?.specs.length
				)
			)
	);
	const access = $derived(itemOfferAccess(m, offer?.specs ?? []));

	function generate() {
		if (!offer?.specs.length || access.error) return;
		const project = doc.id,
			target = clip,
			chosen = [...ids],
			specs = seeded($state.snapshot(offer.specs));
		onopen?.();
		withKey(() => {
			if (
				doc.id !== project ||
				chosen.some((id) => pendingMoves(project, id).some((spec) => spec.id === target))
			)
				return;
			void queueMoves(project, specs);
			ui.sheet = 'move';
		}, access.minimumTier);
	}
</script>

{#if offer?.specs.length}<button
		class={cls}
		data-variant={look}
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
	>{/if}
{#if hasWays}<button
		class={cls}
		data-variant={look}
		onclick={() => {
			onopen?.();
			ui.returnTo = null;
			openItemGeneration(clip, ids);
		}}>{openerLabel(t('itemGeneration.otherWays'))}<SurfaceChevron /></button
	>{/if}
