<script lang="ts">
	import { t } from 'whisper-i18n/svelte';
	import { displayMessage } from '../../lib/i18n.ts';
	import type { Manifest } from '../../lib/store/manifest.ts';
	import GroupIcon from '../GroupIcon.svelte';
	import { slotLabelMessage, type Category } from '../slots.ts';
	import ChoiceStrip from './ChoiceStrip.svelte';

	let {
		id,
		manifest,
		categories,
		shown,
		selected,
		disabled,
		onselect
	}: {
		id: string;
		manifest: Pick<Manifest, 'slots'> | undefined;
		categories: readonly Category[];
		shown: readonly Category[];
		selected: string;
		disabled: boolean;
		onselect: (key: string) => void;
	} = $props();

	const visibleSlots = $derived(categories.filter((c) => shown.some((s) => s.key === c.key)));
	const hiddenSlots = $derived(categories.filter((c) => !shown.some((s) => s.key === c.key)));
</script>

<span id="{id}-hidden" hidden>{t('wardrobe.notShown')}</span>
<ChoiceStrip {id} {selected} count={categories.length} label={t('newItem.where')} compact>
	{#each visibleSlots as category (category.key)}{@render slotTile(category.key, false)}{/each}
	{#each hiddenSlots as category (category.key)}{@render slotTile(category.key, true)}{/each}
</ChoiceStrip>

{#snippet slotTile(key: string, hidden: boolean)}
	{@const checked = key === selected}
	{@const name = displayMessage(slotLabelMessage(manifest, key))}
	<button
		class="bu-tile slot-tile"
		type="button"
		role="radio"
		aria-checked={checked}
		aria-label={name}
		title={name}
		aria-describedby={hidden ? `${id}-hidden` : undefined}
		tabindex={checked ? 0 : -1}
		aria-disabled={disabled}
		data-trail="newItem.slot"
		onclick={() => {
			if (!disabled) onselect(key);
		}}
		><span class="bu-tile-art"><GroupIcon group={key} surface="thumbnail" /></span><span
			class="bu-tile-label">{name}</span
		></button
	>
{/snippet}

<style>
	/* From the top, so every icon stays level when a name wraps. */
	.slot-tile {
		justify-content: flex-start;
		gap: 2px;
		min-height: 56px;
		padding: 8px 0 6px;
	}
	.slot-tile .bu-tile-art {
		flex: none;
	}
	/* Matches the Wardrobe tiles' caption. A long name wraps and the whole row grows with it. */
	.slot-tile .bu-tile-label {
		display: -webkit-box;
		font-size: 10px;
		line-height: 12px;
		hyphens: auto;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 3;
		line-clamp: 3;
	}
</style>
