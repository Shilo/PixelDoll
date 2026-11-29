<script lang="ts">
	import type { ItemDrawing } from '../lib/rig/rig.ts';
	import { itemDrawings } from './creationSettings.ts';
	import { fitPrices, type FitOffers } from './itemGeneration.ts';
	import ModelPicker from './ModelPicker.svelte';
	import { t } from 'svelte-whisper';

	let {
		value,
		recommended,
		rows,
		onpick,
		label,
		triggerText,
		disabled
	}: {
		value: ItemDrawing;
		recommended: ItemDrawing;
		rows: FitOffers[];
		onpick: (choice: ItemDrawing) => void;
		label?: string;
		triggerText?: string;
		disabled?: boolean;
	} = $props();
	const id = $props.id();
	const { prices, compare } = $derived(fitPrices(rows));
	const unavailable = $derived(
		Object.fromEntries(
			itemDrawings
				.filter((choice) => !prices[choice])
				.map((choice) => [choice, t('moveSheet.checkpoint.unavailable')])
		)
	);
</script>

{#if !triggerText}<label class="label small" for={id}>{t('modelPicker.title')}</label>{/if}
<ModelPicker
	picker="itemMove"
	{id}
	{value}
	{recommended}
	{label}
	{triggerText}
	{prices}
	{compare}
	{unavailable}
	{disabled}
	{onpick}
/>
