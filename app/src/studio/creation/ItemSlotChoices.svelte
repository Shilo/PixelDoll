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

<ChoiceStrip
	{id}
	{selected}
	count={categories.length + Number(!!hiddenSlots.length)}
	label={t('newItem.where')}
>
	{#each visibleSlots as category (category.key)}{@render slotTile(category.key)}{/each}
	{#if hiddenSlots.length}
		<p class="slot-group faint small" aria-hidden="true">{t('wardrobe.notShown')}</p>
		{#each hiddenSlots as category (category.key)}{@render slotTile(category.key)}{/each}
	{/if}
</ChoiceStrip>

{#snippet slotTile(key: string)}
	{@const checked = key === selected}
	<button
		class="bu-tile slot-tile"
		type="button"
		role="radio"
		aria-checked={checked}
		tabindex={checked ? 0 : -1}
		aria-disabled={disabled}
		data-trail="newItem.slot"
		onclick={() => {
			if (!disabled) onselect(key);
		}}
		><span class="bu-tile-art"><GroupIcon group={key} surface="thumbnail" /></span><span
			class="bu-tile-label">{displayMessage(slotLabelMessage(manifest, key))}</span
		></button
	>
{/snippet}

<style>
	.slot-tile {
		min-height: 80px;
	}
	.slot-group {
		align-self: center;
		text-align: center;
		margin: 4px 0 0;
	}
</style>
