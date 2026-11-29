<script lang="ts">
	import { t } from 'svelte-whisper';
	import { store } from './state.svelte.ts';
	import { itemMaterialNames } from './materialNames.ts';
	import MaterialSwatches from './MaterialSwatches.svelte';
	// One item's materials; ColorSections gives each worn item its own section and header.
	let { only }: { only: string } = $props();

	const m = $derived(store.project?.manifest);
	const it = $derived(m?.items.find((i) => i.id === only));
	const matsOf = (id: string) => (m ? m.materials.filter((x) => x.owner === id) : []);
	const nameOf = (id?: string) => {
		const mat = m?.materials.find((x) => x.id === id),
			it = m?.items.find((i) => i.id === mat?.owner);
		return mat && it
			? `${it.name} ${itemMaterialNames(it, matsOf(it.id), m ?? [])[matsOf(it.id).indexOf(mat)].toLowerCase()}`
			: mat?.label;
	};
</script>

<div class="colors">
	{#if it}
		{@const mats = matsOf(it.id)}
		{@const names = itemMaterialNames(it, mats, m ?? [])}
		{#each mats as mat, mi (mat.id)}
			<div class="mat">
				<span class="muted small">{names[mi]}</span>
				{#if mat.linkTo}
					<span class="faint small">{t('colors.follows', { name: nameOf(mat.linkTo) })}</span>
				{:else}
					<MaterialSwatches {mat} name={names[mi]} />
				{/if}
			</div>
		{/each}
	{/if}
</div>
