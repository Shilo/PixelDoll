<script lang="ts">
	import type { ItemDrawing } from '../lib/rig/rig.ts';
	import type { ItemFitMethod } from './create.ts';
	import { itemDrawings } from './creationSettings.ts';
	import { fitPrices, type FitRow } from './itemGeneration.ts';
	import { plannedFit } from './modelPickers.ts';
	import ModelPicker from './ModelPicker.svelte';
	import { t } from 'svelte-whisper/svelte';
	import { formatList } from './displayDirectionProblem.ts';

	let {
		value,
		rows,
		onpick,
		label,
		triggerText,
		running,
		disabled
	}: {
		value: ItemDrawing;
		rows: FitRow[];
		onpick: (choice: ItemDrawing) => void;
		label?: string;
		triggerText?: string;
		/** The routes the chosen items will run when some have their own choice: the field names those models instead. */
		running?: readonly ItemFitMethod[];
		disabled?: boolean;
	} = $props();
	const id = $props.id();
	const { prices, compare, routes, short, fallback } = $derived(fitPrices(rows));
	const unavailable = $derived(
		Object.fromEntries(
			itemDrawings
				.filter((choice) => !prices[choice])
				.map((choice) => [choice, t('moveSheet.checkpoint.unavailable')])
		)
	);
	// A choice that leaves items out, or that some items cannot take here, says which ones, instead of a price that silently
	// covers only some of them or a route run under another name.
	const cautions = $derived(
		Object.fromEntries(
			itemDrawings.flatMap((choice) => {
				const notes = [
					short[choice] &&
						t('modelPicker.itemMove.leavesOut', { items: formatList(short[choice]) }),
					fallback[choice]?.redraw &&
						t('modelPicker.itemMove.fallsBack', { items: formatList(fallback[choice].redraw) }),
					fallback[choice]?.reuse &&
						t('modelPicker.itemMove.fallsBackReuse', { items: formatList(fallback[choice].reuse) })
				].filter(Boolean);
				return notes.length ? [[choice, notes.join(' ')]] : [];
			})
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
	const fieldModel = $derived(running?.length ? plannedFit(running)?.model : undefined);
</script>

{#if !triggerText}<label class="label small" for={id}>{t('modelPicker.title')}</label>{/if}
<ModelPicker
	picker="itemMove"
	{id}
	{value}
	{label}
	{triggerText}
	{prices}
	{compare}
	{unavailable}
	{cautions}
	{planned}
	{fieldModel}
	{disabled}
	{onpick}
/>
