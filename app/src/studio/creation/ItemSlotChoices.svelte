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
<ChoiceStrip {id} {selected} count={categories.length} label={t('newItem.where')}>
	{#each visibleSlots as category (category.key)}{@render slotTile(category.key, false)}{/each}
	{#each hiddenSlots as category (category.key)}{@render slotTile(category.key, true)}{/each}
</ChoiceStrip>

{#snippet slotTile(key: string, hidden: boolean)}
	{@const checked = key === selected}
	<button
		class="bu-tile slot-tile"
		type="button"
		role="radio"
		aria-checked={checked}
		aria-describedby={hidden ? `${id}-hidden` : undefined}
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
</style>
