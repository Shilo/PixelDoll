<script lang="ts">
	import { t } from 'svelte-whisper';
	import { formatList } from './displayDirectionProblem.ts';
	// Saved looks (presets) for the customization panel's Outfits tab.
	import {
		store,
		doc,
		applyPreset,
		savePreset,
		sameOutfit,
		lookOf,
		lookWithSharedPreviews
	} from './state.svelte.ts';
	import type { Img } from '../lib/image/png.ts';
	import type { Manifest, Preset } from '../lib/store/manifest.ts';
	import { equipped, settleHands } from '../lib/compose/compose.ts';
	import { variantRampOf } from '../lib/dress/dress.ts';
	import { buildPresentation, portraitStill } from './experience/presentation.ts';
	import OutfitThumb from './OutfitThumb.svelte';
	import { tick } from 'svelte';
	import { Plus, X } from './icons.ts';
	import OutfitActions from './OutfitActions.svelte';
	import ListSearch from './ListSearch.svelte';
	import { createSearchVisibility } from './searchVisibility.svelte.ts';
	import { matchesSearch } from '../lib/search/match.ts';
	const m = $derived(store.project?.manifest);
	let query = $state('');
	let list = $state<HTMLElement>();
	const matched = $derived((m?.presets ?? []).filter((p) => matchesSearch([p.name], query)));
	function outfitDetails(manifest: Manifest, preset: Preset) {
		const { items } = settleHands(manifest, preset.items, 'main_hand');
		const names = equipped(manifest, items)
			.filter((item) => item.id !== manifest.rig.baseItem)
			.map((item) => item.name);
		const { variants } = lookOf(manifest, items, preset.variants);
		const colors = manifest.materials.filter((material) => {
			const variant = variants[material.id];
			return variant && variant !== material.defaultVariant && variantRampOf(material, variant);
		}).length;
		return { names, colors };
	}
	const visibility = createSearchVisibility({
		element: () => list,
		total: () => m?.presets.length ?? 0,
		query: () => query
	});
	// A query belongs to the character whose looks it filters.
	$effect(() => {
		void doc.id;
		query = '';
	});
	const preview = $derived.by(() => {
		void doc.rev;
		if (!store.project) return null;
		const assets = buildPresentation(store.project);
		const pose = portraitStill(assets);
		const images = new Map<string, Img>();
		if (pose.clip)
			for (const item of store.project.manifest.items)
				for (const layer of item.layers)
					for (const cells of Object.values(layer.cells?.[pose.clip] ?? {})) {
						const hash = cells?.[pose.cell];
						const image = hash && store.project.images.get(hash);
						if (hash && image) images.set(hash, image);
					}
		return {
			assets: { ...assets, project: { ...store.project, images } },
			pose
		};
	});
	let naming = $state(false);
	let saving = $state(false);
	const included = $derived(
		naming && store.project
			? lookWithSharedPreviews(store.project).copies.map(({ item }) => item.name)
			: []
	);
	let outfitName = $state('');
	let addButton = $state<HTMLButtonElement>();
	// The form leaves with its focused control; hand focus back to the button that opened it.
	async function closeForm() {
		naming = false;
		await tick();
		addButton?.focus();
	}
	async function saveOutfit() {
		if (saving) return;
		saving = true;
		let n = (m?.presets.length ?? 0) + 1;
		while (m?.presets.some((p) => p.name === `Outfit ${n}`)) n++; // a default name after a deletion stays distinct
		try {
			if (await savePreset(outfitName.trim() || 'Outfit ' + n)) {
				outfitName = '';
				await closeForm();
			}
		} finally {
			saving = false;
		}
	}
</script>

{#if m}
	<div class="panel-stack">
		<ListSearch
			bind:value={query}
			label={t('search.outfits')}
			total={m.presets.length}
			clearLabel={t('search.clear')}
			summary={t('search.results', { count: matched.length, total: m.presets.length })}
			shown={visibility.visible}
		/>
		<div class="equipment-scroll panel-list" bind:this={list}>
			<section class="group outfits" aria-label={t('outfits.outfits')}>
				<ul class="rows" data-rows>
					{#each matched as p (p.id)}
						{@const { names, colors } = outfitDetails(m, p)}
						{@const itemList = names.join(' · ')}
						{@const colorSummary = colors
							? t('outfits.colorsChanged', { count: colors })
							: t('outfits.defaultColors')}
						<li>
							<OutfitActions id={p.id} name={p.name} fallback={() => addButton}>
								<button
									class="row bu-action"
									data-variant="tile"
									aria-pressed={sameOutfit(p)}
									data-trail="outfits.apply"
									onclick={() => applyPreset(p)}
								>
									{#if preview}<OutfitThumb {preview} preset={p} />{/if}
									<span class="move-text">
										<b>{p.name}</b>
										<span class="muted small" title={itemList || undefined}>
											{itemList || t('outfits.noItems')}
										</span>
										<span class="muted small">
											{names.length
												? `${t('export.count.items', { count: names.length })} · ${colorSummary}`
												: colorSummary}
										</span>
									</span>
								</button>
							</OutfitActions>
						</li>
					{:else}
						<li class="faint small" style="padding:4px 8px">
							{query
								? t('outfits.noMatchingOutfits')
								: t('outfits.saveALookToSwitchBetweenOutfits')}
						</li>
					{/each}
				</ul>
				{#if naming}
					<!-- svelte-ignore a11y_no_noninteractive_element_interactions (Handle Escape from any focused form control.) -->
					<form
						class="inline-form"
						class:with-shared={included.length > 0}
						data-update-draft
						onkeydown={(event) => {
							if (saving || event.key !== 'Escape' || event.isComposing) return;
							event.preventDefault();
							void closeForm();
						}}
						onsubmit={(e) => {
							e.preventDefault();
							saveOutfit();
						}}
					>
						<!-- svelte-ignore a11y_autofocus -->
						<input
							class="bu-input input"
							bind:value={outfitName}
							disabled={saving}
							placeholder={t('outfits.outfitName')}
							aria-label={t('outfits.outfitName')}
							autofocus
						/>
						{#if included.length}<p
								class="bu-notice outfit-shared-note"
								data-size="compact"
								data-tone="info"
							>
								{t('outfits.includesShared', { names: formatList(included) })}
							</p>{/if}
						<button
							class="bu-action btn primary"
							data-variant="primary"
							data-trail="outfits.save"
							type="submit"
							disabled={saving}
							>{included.length ? t('outfits.saveWithShared') : t('common.save')}</button
						>
						<button
							class="bu-action btn icon plain"
							data-variant="quiet"
							type="button"
							aria-label={t('common.cancel')}
							disabled={saving}
							data-trail="outfits.cancelSave"
							onclick={closeForm}><X size={14} /></button
						>
					</form>
				{:else}
					<button
						class="bu-action add-row"
						data-variant="outline"
						bind:this={addButton}
						data-trail="outfits.saveCurrentLook"
						onclick={() => (naming = true)}><Plus size={16} />{t('outfits.saveCurrentLook')}</button
					>
				{/if}
			</section>
		</div>
	</div>
{/if}

<style>
	.with-shared {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
	}
	.with-shared .outfit-shared-note,
	.with-shared button[type='submit'] {
		grid-column: 1 / -1;
	}
	.with-shared button[type='button'] {
		grid-column: 2;
		grid-row: 1;
	}

	.add-row {
		justify-content: flex-start;
		text-align: start;
	}
</style>
