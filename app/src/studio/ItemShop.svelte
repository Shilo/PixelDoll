<script lang="ts">
	import { t } from 'svelte-whisper';
	import DemoCopyRow from './DemoCopyRow.svelte';
	import ItemDrafts from './ItemDrafts.svelte';
	import { itemVariationEligible } from './itemVariations.svelte.ts';
	import SlotPicker from './SlotPicker.svelte';
	import { categories, shownCategories } from './slots.ts';
	import { busySlots, doc, isDemo, store } from './state.svelte.ts';

	let category = $state('');
	let drafts = $state<ReturnType<typeof ItemDrafts>>();
	export const headerState = () => drafts?.headerState();
	export const toggleCreate = (opener: HTMLButtonElement) => drafts?.toggleCreate(opener);
	export const shuffleLook = () => drafts?.shuffleLook();
	export const takeOffLook = () => drafts?.takeOffLook();
	export const handleEscape = (event: KeyboardEvent) => drafts?.handleEscape(event);
	const manifest = $derived(store.project?.manifest);
	const slots = $derived(
		manifest ? categories(manifest).filter((slot) => itemVariationEligible(slot.key)) : []
	);
	const shown = $derived(manifest ? shownCategories(manifest, busySlots(manifest)) : []);
	const active = $derived(
		slots.find((slot) => slot.key === category) ??
			slots.find((slot) => slot.key === 'torso_inner') ??
			slots[0]
	);
</script>

<div class="shop">
	{#if isDemo()}
		<p>{t('itemDrafts.shopDemo')}</p>
		<DemoCopyRow id={doc.id} close={() => {}} menuItem={false} />
	{:else}
		<ItemDrafts bind:this={drafts} slot={active?.key ?? ''} label={active?.label ?? ''}>
			{#snippet categoryPicker()}
				{#if active}
					<SlotPicker
						{manifest}
						categories={slots}
						{shown}
						value={active.key}
						label={t('newItem.where')}
						onselect={(key) => (category = key)}
					/>
				{/if}
			{/snippet}
		</ItemDrafts>
	{/if}
</div>

<style>
	.shop {
		--wardrobe-art-size: 78px;
		padding-block: 4px 8px;
	}
	@media (max-height: 650px) and (orientation: portrait) {
		.shop {
			--wardrobe-art-size: 44px;
		}
	}
</style>
