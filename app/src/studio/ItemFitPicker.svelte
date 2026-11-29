<script lang="ts">
	import type { ItemDrawing } from '../lib/rig/rig.ts';
	import { itemDrawings } from './creationSettings.ts';
	import { fitPrices, type FitRow } from './itemGeneration.ts';
	import { plannedFit } from './modelPickers.ts';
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
		rows: FitRow[];
		onpick: (choice: ItemDrawing) => void;
		label?: string;
		triggerText?: string;
		disabled?: boolean;
	} = $props();
	const id = $props.id();
	const { prices, compare, routes } = $derived(fitPrices(rows));
	const unavailable = $derived(
		Object.fromEntries(
			itemDrawings
				.filter((choice) => !prices[choice])
				.map((choice) => [choice, t('moveSheet.checkpoint.unavailable')])
		)
	);
	const planned = $derived(
		Object.fromEntries(
			Object.entries(routes).flatMap(([choice, methods]) => {
				const shown = plannedFit(methods);
				return shown ? [[choice, shown]] : [];
			})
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
	{planned}
	{disabled}
	{onpick}
/>
