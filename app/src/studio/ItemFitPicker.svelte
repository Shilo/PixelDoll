<script lang="ts">
	import type { ItemDrawing } from '../lib/rig/rig.ts';
	import { itemDrawings } from './creationSettings.ts';
	import { fitPrices, type FitRow } from './itemGeneration.ts';
	import { plannedFit } from './modelPickers.ts';
	import ModelPicker from './ModelPicker.svelte';
	import { t } from 'svelte-whisper';
	import { formatList } from './displayDirectionProblem.ts';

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
	const { prices, compare, routes, fallback } = $derived(fitPrices(rows));
	const unavailable = $derived(
		Object.fromEntries(
			itemDrawings
				.filter((choice) => !prices[choice])
				.map((choice) => [choice, t('moveSheet.checkpoint.unavailable')])
		)
	);
	// A choice some items cannot take here says which ones get another route, instead of running it under this name.
	const cautions = $derived(
		Object.fromEntries(
			Object.entries(fallback).map(([choice, names]) => [
				choice,
				t('modelPicker.itemMove.fallsBack', { items: formatList(names) })
			])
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
	{cautions}
	{planned}
	{disabled}
	{onpick}
/>
