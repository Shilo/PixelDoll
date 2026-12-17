<script lang="ts" module>
	import { t } from 'whisper-i18n/svelte';
	import type { Item } from '../lib/store/manifest.ts';
	import type { FitOffer, FitOffers, FitRow } from './itemGeneration.ts';
	export type ItemGenerationRow = {
		item: Item;
		offer: FitOffer;
		fits?: FitOffers;
		/** Why the row cannot be picked, in place of its price. */
		note?: string;
	};
	export function quoteRows(rows: ItemGenerationRow[], selected: string[]): FitRow[] {
		return rows.flatMap(({ item, fits }) =>
			fits && (!selected.length || selected.includes(item.id))
				? [
						{
							// A borrowed item shares its name with this character's own, so it says whose it is, as the Wardrobe does.
							name: item.copiedFrom
								? t('itemGeneration.fromCharacter', { name: item.name, from: item.copiedFrom.name })
								: item.name,
							fits
						}
					]
				: []
		);
	}
</script>

<script lang="ts">
	import ItemFitPicker from './ItemFitPicker.svelte';
	import { fitPriceLabel } from './itemFitLabels.ts';
	import { displayMessage } from '../lib/i18n.ts';
	import type { ItemDrawing } from '../lib/rig/rig.ts';
	import Sprite from './Sprite.svelte';
	import { Shirt } from './icons.ts';
	import { thumbCell } from './model.ts';
	import { croppedBacking, croppedThumbnail } from './experience/thumbnails.svelte.ts';
	import { isDemo, openCopyForSelf, ui } from './state.svelte.ts';
	import { borrowedFrom } from './itemGeneration.ts';
	import type { Project } from '../lib/store/manifest.ts';

	// The pickable equipment for one move or State: tap rows to choose them, each with its estimate.
	let {
		project,
		rows,
		selected = $bindable([]),
		disabled = false,
		label,
		choice,
		overrides,
		onpick,
		list = $bindable()
	}: {
		project: Project;
		rows: ItemGenerationRow[];
		selected?: string[];
		disabled?: boolean;
		label: string;
		choice: ItemDrawing;
		overrides: Partial<Record<string, ItemDrawing>>;
		onpick: (item: string, choice: ItemDrawing) => void;
		list?: HTMLDivElement;
	} = $props();
	const rowId = $props.id();
	const images = $derived(
		new Map(
			rows.map(({ item }) => {
				const thumb = thumbCell(project, item);
				return [item.id, thumb && croppedThumbnail(thumb)];
			})
		)
	);
</script>

<div class="checkpoint-items" bind:this={list} role="group" aria-label={label}>
	{#each rows as { item, offer, note, fits } (item.id)}
		{@const image = images.get(item.id)}
		{@const method = overrides[item.id] ?? choice}
		{@const borrowed = borrowedFrom(project.manifest, item)}
		<div class="checkpoint-row">
			<button
				class="bu-action checkpoint-item"
				data-variant="tile"
				disabled={disabled || !offer?.specs.length}
				aria-pressed={selected.includes(item.id)}
				data-trail="itemGeneration.toggleItem"
				onclick={() =>
					(selected = selected.includes(item.id)
						? selected.filter((value) => value !== item.id)
						: [...selected, item.id])}
			>
				<span class="checkpoint-thumb" aria-hidden="true">
					{#if image}<Sprite
							img={image}
							k={croppedBacking(42, image, ui.dpr)}
							fitToBox={image.w > 42 || image.h > 42}
							label=""
						/>{:else}<Shirt size={20} />{/if}
				</span>
				<span class="checkpoint-name"
					><b>{item.name}</b>{#if selected.includes(item.id)}<span class="small" aria-hidden="true"
							>{t('moveSheet.checkpoint.selected')}</span
						>{/if}</span
				>
			</button>
			<div class="checkpoint-method">
				{#if fits && Object.values(fits).some((fit) => fit?.specs.length)}
					<ItemFitPicker
						value={method}
						rows={[{ name: item.name, fits }]}
						label={item.name}
						triggerText={fitPriceLabel(offer, method)}
						{disabled}
						onpick={(value) => onpick(item.id, value)}
					/>
					{#if offer?.error}<small class="muted">{displayMessage(offer.error)}</small>{/if}
				{:else if !note && !offer?.error && borrowed}
					<!-- Drawn for another body, so only a copy made for this character can go onto its moves. -->
					<small class="muted">{t('itemGeneration.borrowed', { from: borrowed })}</small>
					{#if !isDemo() && item.prompt}<button
							type="button"
							class="bu-action btn sm copy-for-self"
							data-variant="outline"
							{disabled}
							onclick={() => openCopyForSelf(item)}>{t('itemMenu.remake')}</button
						>{/if}
				{:else}
					<!-- An item that kept no design at all (an edited copy whose views could not be keyed) can only be drawn
					     again; other items here have a design that does not fit this body or route. -->
					{@const undesigned =
						!note && !offer?.error && !Object.values(item.dressed ?? {}).some(Boolean)}
					<small class="muted" id="{rowId}-{item.id}"
						>{note ||
							(offer?.error && displayMessage(offer.error)) ||
							t(undesigned ? 'itemGeneration.noDesign' : 'itemGeneration.noStandingDesign')}</small
					>
					{#if undesigned && !isDemo() && item.prompt}<button
							type="button"
							class="bu-action btn sm copy-for-self"
							data-variant="outline"
							aria-describedby="{rowId}-{item.id}"
							{disabled}
							onclick={() => openCopyForSelf(item)}>{t('itemMenu.createVariant')}</button
						>{/if}
				{/if}
			</div>
		</div>
	{/each}
</div>

<style>
	.checkpoint-items {
		display: grid;
		gap: 6px;
	}
	.checkpoint-item {
		display: grid;
		grid-template-columns: 42px minmax(0, 1fr);
		align-items: center;
		text-align: start;
		gap: 10px;
		min-height: 54px;
		padding: 5px 10px 5px 7px;
		width: 100%;
	}
	.checkpoint-thumb {
		display: grid;
		place-items: center;
		width: 42px;
		height: 42px;
	}
	.checkpoint-name {
		display: grid;
		overflow-wrap: anywhere;
	}
	.checkpoint-row {
		display: grid;
		gap: 3px;
	}
	.checkpoint-method {
		margin-inline-start: 59px;
		min-width: 0;
	}
	.copy-for-self {
		display: flex;
		margin-top: 6px;
	}
</style>
