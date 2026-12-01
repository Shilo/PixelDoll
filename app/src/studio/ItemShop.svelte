<script lang="ts">
	import { t } from 'svelte-whisper';
	import DemoCopyRow from './DemoCopyRow.svelte';
	import ItemDrafts from './ItemDrafts.svelte';
	import { itemVariationEligible } from './itemVariations.svelte.ts';
	import { categories } from './slots.ts';
	import { doc, isDemo, store } from './state.svelte.ts';

	let category = $state('');
	const slots = $derived(
		store.project
			? categories(store.project.manifest).filter((slot) => itemVariationEligible(slot.key))
			: []
	);
	const active = $derived(
		slots.find((slot) => slot.key === category) ??
			slots.find((slot) => slot.key === 'torso_inner') ??
			slots[0]
	);
</script>

<div class="equipment-scroll panel-list shop">
	{#if isDemo()}
		<p>{t('itemDrafts.shopDemo')}</p>
		<DemoCopyRow id={doc.id} close={() => {}} menuItem={false} />
	{:else}
		<ItemDrafts slot={active?.key ?? ''} label={active?.label ?? ''}>
			{#snippet categoryPicker()}
				{#if slots.length}
					<label class="category">
						<span>{t('newItem.where')}</span>
						<select
							class="bu-select"
							value={active?.key}
							onchange={(event) => (category = event.currentTarget.value)}
						>
							{#each slots as slot (slot.key)}
								<option value={slot.key}>{slot.label}</option>
							{/each}
						</select>
					</label>
				{/if}
			{/snippet}
		</ItemDrafts>
	{/if}
</div>

<style>
	.shop {
		--wardrobe-art-size: 78px;
		padding-inline: 5px;
		scrollbar-gutter: stable;
	}
	.category {
		display: grid;
		gap: 4px;
		margin-block-end: 8px;
	}
	.category select {
		min-height: 44px;
		width: 100%;
	}
	@media (max-height: 650px) and (orientation: portrait) {
		.shop {
			--wardrobe-art-size: 44px;
		}
	}
</style>
