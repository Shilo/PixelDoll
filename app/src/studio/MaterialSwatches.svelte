<script lang="ts">
	import { t } from 'whisper-i18n/svelte';
	import { onDestroy } from 'svelte';
	// One material's color choices: each option is the REAL variant ramp (lib/dress exact index swap), drawn as its color
	// steps, then a well for any color. Colors lists one per material; the Colors overview's popover shows one alone.
	import { SWATCHES, variantOf, variantRampOf } from '../lib/dress/dress.ts';
	import type { Material } from '../lib/store/manifest.ts';
	import { doc, store, setVariant, previewVariant, clearVariantPreview } from './state.svelte.ts';
	import { displaySwatch } from './displaySwatch.ts';
	import { shownShades } from './shownShades.ts';
	import { Plus } from './icons.ts';
	let { mat, name }: { mat: Material; name: string } = $props();

	const m = $derived(store.project?.manifest);
	const shades = $derived(store.project ? shownShades(store.project, mat) : []);
	const chosen = $derived(m ? variantOf(m, doc.variants, mat.id) : undefined);
	// the picker opens on the color in use (T1 P3), not a fixed gray
	const custom = $derived(
		chosen?.startsWith('#')
			? chosen
			: (variantRampOf(mat, chosen ?? '') ?? mat.ramp)[Math.floor(mat.ramp.length / 2)]
	);
	// The "+" well shows the color while it is dragged, before the picker commits it.
	const picked = $derived.by(() => {
		const preview = doc.colorPreview?.id === mat.id ? doc.colorPreview.value : '';
		const used = doc.variants[mat.id];
		return preview || (used?.startsWith('#') ? used : '');
	});
	// One undo step and one save when the picker closes, never one per dragged pixel.
	const commitPick = (value: string) => {
		const was = custom;
		clearVariantPreview();
		if (value !== was) setVariant(mat.id, value);
	};
	// Choices that go away take their own uncommitted preview with them, never another material's.
	onDestroy(() => {
		if (doc.colorPreview?.id === mat.id) clearVariantPreview();
	});
	// A picker that closes without a change (cancelled) can leave its last previewed color behind; the next click outside the
	// well ends it. Clicks inside the well keep it so the picker can be reopened.
	$effect(() => {
		if (doc.colorPreview?.id !== mat.id) return;
		const end = (e: PointerEvent) => {
			if ((e.target as Element | null)?.closest?.('.swatch.pick')) return;
			clearVariantPreview();
		};
		window.addEventListener('pointerdown', end, true);
		return () => window.removeEventListener('pointerdown', end, true);
	});
</script>

{#snippet steps(ramp: string[])}
	{#each shades as i (i)}<i style:background={ramp[i]}></i>{/each}
{/snippet}

<div class="swatches" role="radiogroup" aria-label={t('colors.miColor', { mi: name })}>
	<button
		class="swatch"
		role="radio"
		aria-checked={!picked && !doc.variants[mat.id]}
		tabindex={!doc.variants[mat.id] || doc.variants[mat.id]?.startsWith('#') ? 0 : -1}
		title={mat.defaultVariant ? t('colors.titleSavedColor') : t('colors.titleOriginal')}
		aria-label={mat.defaultVariant ? t('colors.titleSavedColor') : t('colors.titleOriginal')}
		onclick={() => setVariant(mat.id, null)}
	>
		{@render steps((mat.defaultVariant && variantRampOf(mat, mat.defaultVariant)) || mat.ramp)}
	</button>
	{#each Object.keys(SWATCHES) as swatch (swatch)}
		{@const r = variantRampOf(mat, swatch)}
		{#if r}
			{@const label = displaySwatch(swatch)}
			<button
				class="swatch"
				role="radio"
				aria-checked={!picked && doc.variants[mat.id] === swatch}
				tabindex={doc.variants[mat.id] === swatch ? 0 : -1}
				title={label}
				aria-label={label}
				onclick={() => setVariant(mat.id, swatch)}
			>
				{@render steps(r)}
			</button>
		{/if}
	{/each}
	<label
		class="swatch pick"
		data-selected={picked ? 'true' : undefined}
		title={t('colors.titlePickAnyColor')}
		style:background={picked}
	>
		{#if !picked}<Plus size={14} />{/if}
		<span class="sr">{t('colors.titlePickAnyColor')}</span>
		<input
			type="color"
			value={custom}
			oninput={(e) => previewVariant(mat.id, e.currentTarget.value)}
			onchange={(e) => commitPick(e.currentTarget.value)}
			onblur={clearVariantPreview}
		/>
	</label>
</div>

<style>
	.swatch.pick:has(input:focus-visible) {
		outline: 2px solid var(--bu-focus);
		outline-offset: 3px;
	}
</style>
