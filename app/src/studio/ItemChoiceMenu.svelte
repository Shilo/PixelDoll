<script lang="ts">
	import { currentItemDrawing } from './settingsDefaults.svelte.ts';
	import { formatNumber, t } from 'whisper-i18n/svelte';
	import PopoverArrow from './PopoverArrow.svelte';
	import Thumb from './Thumb.svelte';
	import { openingTrigger, popoverFocus } from './experience/focus.ts';
	import { swallowTilePress } from './tilePress.ts';
	import { displayMove } from './displayMove.ts';
	import { wearClip } from './model.ts';
	import { clipFitOffers, fitMethodLabel } from './itemFitLabels.ts';
	import { itemOfferAccess } from './itemOfferAccess.ts';
	import { Circle, CircleCheck, ListChecks, Sparkles } from './icons.ts';
	import {
		activeStoredProject,
		doc,
		openItemGeneration,
		pendingMoves,
		queueQuickFit,
		store,
		ui,
		view,
		wear
	} from './state.svelte.ts';
	import { openerLabel } from './openerLabel.ts';
	import SurfaceChevron from './SurfaceChevron.svelte';
	import { setupRedoMoves } from '../lib/rig/setup.ts';
	import { displayMessage, displayNestedMessage } from '../lib/i18n.ts';
	import { showUsdFunding } from '../lib/app.svelte.ts';

	// A dimmed Wardrobe tile's own menu: its item has no frames for the move or State Preview shows, so a tap offers to
	// draw it there (priced) or to wear it anyway, instead of quietly switching Preview back to Standing.
	let {
		itemId = $bindable(''),
		open = $bindable(false),
		onedit
	}: {
		/** The item the menu is for. */
		itemId?: string;
		open?: boolean;
		onedit?: (opener: HTMLElement | null) => void;
	} = $props();
	let menu = $state<HTMLElement>();
	/** The character and move or State the menu was opened for: its price and action never follow a later change. */
	let projectId = $state(''),
		clip = $state('');
	/** How the Wear row's change runs (the opener may keep its list in place). */
	let around: (change: () => void) => void = (change) => change();
	const m = $derived(store.project?.manifest);
	const it = $derived(m?.items.find((item) => item.id === itemId));
	const move = $derived(displayMove(clip, m?.rig.animations ?? []));
	const on = $derived(!!it && doc.items[it.slot] === it.id && !doc.drafts[it.slot]);
	/** Where Preview goes when it is put on (wear in state.svelte.ts), named on the Wear row. */
	const shownIn = $derived(store.project && it && wearClip(store.project, it, clip));
	const pending = $derived(!!it && pendingMoves(projectId, it.id).some((spec) => spec.id === clip));
	const choice = $derived(currentItemDrawing());
	const record = $derived(activeStoredProject(projectId));
	const fits = $derived(
		open && m && it && !pending
			? clipFitOffers(m, it.id, clip, {
					redo: setupRedoMoves(record),
					images: store.project?.images,
					record
				})
			: null
	);
	const offer = $derived(fits?.[choice]);
	const access = $derived(itemOfferAccess(m, offer?.specs ?? [], record));
	const canGenerate = $derived(offer?.gens != null && !access.error && !ui.waitingForTab);
	const funding = $derived(!!offer?.gens && !access.error && showUsdFunding());

	/** Opens the menu for an item, anchored to its tile. */
	export function show(id: string, tile: HTMLElement, wrap?: (change: () => void) => void) {
		around = wrap ?? ((change) => change());
		itemId = id;
		projectId = doc.id;
		clip = ui.anim;
		menu?.showPopover({ source: tile });
	}
	const close = () => menu?.hidePopover();
	// Another character, move or State, or the item gone (Undo, another tab) or no longer missing: the menu is stale.
	$effect(() => {
		if (
			open &&
			(doc.id !== projectId ||
				ui.anim !== clip ||
				!it ||
				pending ||
				!fits ||
				!Object.values(fits).some((fit) => fit?.specs.length || fit?.error))
		)
			close();
	});
	function generate() {
		if (!canGenerate || !offer?.specs.length) return;
		const fit = [projectId, clip, offer.specs, access.minimumTier] as const;
		close();
		queueQuickFit(...fit);
	}
	$effect(() => {
		if (open) return swallowTilePress(() => menu);
	});
</script>

<div
	id="item-choice"
	class="menu item-menu bu-popover-anchor"
	data-placement="bottom-start"
	popover
	bind:this={menu}
	onfocusout={(e) => {
		// Tab or Shift+Tab out of the menu closes it, like the item menu; outside clicks are the popover's light dismiss.
		const to = e.relatedTarget;
		if (open && to instanceof HTMLElement && !menu?.contains(to)) close();
	}}
	ontoggle={(e) => {
		open = e.newState === 'open';
		popoverFocus(e);
	}}
>
	<PopoverArrow />
	{#if it && m && view.project}
		<div class="menu-surface bu-popover-surface bu-floating">
			<div class="item-menu-head">
				<span class="item-menu-art" aria-hidden="true"
					><Thumb project={view.project} item={it} /></span
				>
				<span class="item-menu-title">
					<strong id="item-choice-name">{it.name}</strong>
					<small>{t('itemGeneration.notDrawnFor', { move })}</small>
				</span>
			</div>
			<!-- Views kept without poses get no equipment from this offer: say which. -->
			{#each offer?.unposed ?? [] as note, i (i)}<p class="small muted item-choice-note">
					{displayNestedMessage(note)}
				</p>{/each}
			{#if funding}<p class="small muted item-choice-note" id="item-choice-funding">
					{t('tierNotice.usdFunding')}
				</p>{/if}
			<div role="menu" aria-labelledby="item-choice-name">
				<button
					class="row bu-action"
					data-variant="quiet"
					role="menuitem"
					aria-disabled={!canGenerate || undefined}
					aria-describedby={funding ? 'item-choice-funding' : undefined}
					data-trail="itemChoice.generate"
					onclick={generate}
					><Sparkles size={16} aria-hidden="true" />{t('itemGeneration.methodOnMove', {
						move,
						method: offer?.specs.length ? fitMethodLabel(offer, choice) : t('itemGeneration.open')
					})}<small class="row-aside"
						>{offer?.gens == null
							? t('common.unavailable')
							: t('moves.estimate', { gens: formatNumber(offer.gens) })}</small
					></button
				>
				<button
					class="row bu-action"
					data-variant="quiet"
					role="menuitem"
					data-trail="itemChoice.otherWays"
					onclick={() => {
						close();
						ui.returnTo = null;
						openItemGeneration(clip, [itemId]);
					}}>{openerLabel(t('itemGeneration.otherWays'))}<SurfaceChevron /></button
				>
				<button
					class="row bu-action"
					data-variant="quiet"
					role="menuitem"
					data-trail="itemChoice.wear"
					onclick={() => {
						close();
						around(() => wear(it.id));
					}}
					>{#if on}<CircleCheck size={16} aria-hidden="true" />{t('common.takeOff')}{:else}<Circle
							size={16}
							aria-hidden="true"
						/>{shownIn
							? t('itemGeneration.wearOn', { move: displayMove(shownIn, m.rig.animations) })
							: t('common.wear')}{/if}</button
				>
				{#if onedit}
					<button
						class="row bu-action"
						data-variant="quiet"
						type="button"
						role="menuitem"
						onclick={() => {
							const opener = openingTrigger();
							close();
							onedit?.(opener);
						}}><ListChecks size={16} aria-hidden="true" />{t('bulkEdit.select')}</button
					>
				{/if}
			</div>
			{#if offer?.error || access.error}<p
					class="bu-notice item-choice-note"
					data-size="compact"
					data-tone="warning"
					role="status"
				>
					{offer?.error ? displayMessage(offer.error) : access.error}
				</p>{/if}
		</div>
	{/if}
</div>

<style>
	.item-choice-note {
		margin: 6px 8px 2px;
	}
</style>
