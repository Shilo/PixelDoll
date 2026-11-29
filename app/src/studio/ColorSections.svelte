<script lang="ts">
	import { t } from 'svelte-whisper';
	import { message } from '../lib/message.ts';
	// The character and worn items have a continuous color list. Wardrobe Recolor can bring one unworn item into it.
	import { onDestroy, tick } from 'svelte';
	import { edgeFade, stickyFade } from '@shilo/bronze-ui/svelte';
	import { contextMenu } from '../lib/input/contextMenu.ts';
	import Colors from './Colors.svelte';
	import GroupIcon from './GroupIcon.svelte';
	import ListSearch from './ListSearch.svelte';
	import RowActions from './RowActions.svelte';
	import Thumb from './Thumb.svelte';
	import { matchesSearch } from '../lib/search/match.ts';
	import { watchListSpacer } from './listSpacer.ts';
	import { itemMaterialNames } from './materialNames.ts';
	import { createFavoriteSearch } from './searchVisibility.svelte.ts';
	import type { ItemFavorites } from './itemFavorites.svelte.ts';
	import { scrollToSection, sectionInView } from './sectionScroll.ts';
	import { categories } from './slots.ts';
	import { ui, doc, store, view, randomizeColors, resetColors } from './state.svelte.ts';
	import { RotateCcw, Shuffle, Star } from './icons.ts';

	let { favorites }: { favorites: ItemFavorites } = $props();
	const m = $derived(store.project?.manifest);
	let target = $state.raw<typeof ui.colorsFocus>(null);
	const targeted = $derived(target?.project === doc.id ? target?.item : undefined);
	// The same order as Wardrobe's categories, so an item is in the same place in both tabs.
	const order = $derived(new Map(m ? categories(m).map((c, i) => [c.key, i]) : []));
	const sections = $derived(
		m
			? m.items
					.filter(
						(it) => it.id === targeted || it.id === m.rig.baseItem || doc.items[it.slot] === it.id
					)
					.map((it) => ({
						it,
						base: it.id === m.rig.baseItem,
						unworn: it.id !== m.rig.baseItem && doc.items[it.slot] !== it.id
					}))
					.sort(
						(a, b) =>
							Number(b.unworn) - Number(a.unworn) ||
							Number(b.base) - Number(a.base) ||
							(order.get(a.it.slot) ?? Number.MAX_SAFE_INTEGER) -
								(order.get(b.it.slot) ?? Number.MAX_SAFE_INTEGER)
					)
					.map(({ it, base, unworn }) => {
						const mats = m.materials.filter((x) => x.owner === it.id);
						return {
							it,
							base,
							unworn,
							name: base ? t('common.character') : it.name,
							mats,
							names: itemMaterialNames(it, mats, m),
							free: mats.some((x) => !x.linkTo),
							changed: mats.some((x) => doc.variants[x.id] !== undefined)
						};
					})
					.filter((s) => s.mats.length)
			: []
	);
	let list = $state<HTMLElement>();
	let rail = $state<HTMLElement>();
	// Room under the last section so Recolor can still bring it to the top, as in Wardrobe.
	let spacer = $state(0);
	let query = $state('');
	const favoritesOnly = $derived.by(() => search.active);
	let revealingUnfavorited = $state(false);
	let searchField: ListSearch;
	let railActions: RowActions;
	let menuFor = $state('');
	const favoriteSections = $derived(sections.filter((s) => !s.base && favorites.has(s.it.id)));
	const scope = $derived(favoritesOnly ? favoriteSections : sections);
	// A matching section keeps all of its ramps: "shirt" should reveal that item's full color controls, not pick ramps.
	// The item Recolor opened stays listed, so the shortcut lands without discarding the person's search.
	const matched = $derived(
		query.trim()
			? scope.filter((s) => s.it.id === targeted || matchesSearch([s.name, ...s.names], query))
			: scope
	);
	const menuSection = $derived(matched.find((s) => s.it.id === menuFor));
	function openActions(id: string, source: HTMLElement) {
		menuFor = id;
		source.focus({ preventScroll: true });
		railActions.show(source);
	}
	async function toggleFavorite(id: string, close: () => void) {
		close();
		if (favorites.toggle(id) && favoritesOnly) {
			await tick();
			searchField.focusFavorites();
		}
	}
	const search = createFavoriteSearch({
		favorites: () => favorites,
		favoriteTotal: () => favoriteSections.length,
		suspended: () => revealingUnfavorited,
		element: () => list,
		total: () => sections.length,
		query: () => query,
		reserve: () => spacer
	});
	// The section in view (or just chosen), which the rail highlights and focuses.
	let active = $state('');
	let suppressSpy = false,
		spyFrame = 0;
	const scrolled = () => (spyFrame ||= requestAnimationFrame(spy));
	function spy() {
		spyFrame = 0;
		if (!list || suppressSpy) return;
		const current = sectionInView(
			list,
			list.querySelectorAll<HTMLElement>('[data-owner]'),
			(section) => section.dataset.owner,
			matched[0]?.it.id ?? active
		);
		if (current !== active) active = current;
	}
	onDestroy(() => cancelAnimationFrame(spyFrame));
	/** Jump the list to one item, as the rail does; the spy stays off until a smooth scroll ends so passing sections never
	 *  flicker the highlight. */
	async function show(id: string, instant = false) {
		const section = list?.querySelector<HTMLElement>(`[data-owner="${CSS.escape(id)}"]`);
		if (!list || !section) return;
		active = id;
		if (instant) {
			void scrollToSection(list, section, { first: id === matched[0]?.it.id, instant: true });
			return;
		}
		suppressSpy = true;
		try {
			await scrollToSection(list, section);
		} finally {
			suppressSpy = false;
		}
	}
	// A query belongs to the character whose colors it filters.
	$effect(() => {
		void doc.id;
		query = '';
		revealingUnfavorited = false;
	});
	// A rail always highlights one of the sections it lists; a search that hides it moves to the first still shown.
	$effect(() => {
		const ids = matched.map((s) => s.it.id);
		if (!ids.includes(active)) active = ids[0] ?? '';
	});
	// Keep the highlighted tab visible in a rail that scrolls.
	$effect(() => {
		const id = active;
		rail
			?.querySelector(`[data-color-rail="${CSS.escape(id)}"]`)
			?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	});
	$effect(() => {
		void matched;
		const last = list?.querySelector<HTMLElement>('section:last-of-type');
		if (list && last) return watchListSpacer(list, last, (h) => (spacer = h));
	});
	$effect(() => {
		const request = ui.colorsFocus;
		if (!request || !list) return;
		const { project, item } = request;
		if (doc.id === project) {
			target = request;
			revealingUnfavorited = favorites.only && !favorites.has(item);
		}
		void tick().then(() => {
			if (ui.colorsFocus !== request) return;
			ui.colorsFocus = null;
			if (doc.id !== project) return;
			void show(item, true);
			list
				?.querySelector<HTMLElement>(`#${CSS.escape(`colors-${item}`)}`)
				?.focus({ preventScroll: true });
		});
	});
</script>

<div class="panel-stack">
	<ListSearch
		bind:this={searchField}
		bind:value={query}
		{favoritesOnly}
		label={t('search.colors')}
		total={sections.length}
		favoriteTotal={favoriteSections.length}
		onToggleFavorites={(active) => {
			revealingUnfavorited = false;
			favorites.setOnly(active);
		}}
		onSearchLayout={search.setLayoutVisible}
		clearLabel={t('search.clear')}
		summary={t('search.results', { count: matched.length, total: scope.length })}
		shown={search.visible}
	/>
	<div class="color-panes">
		<div
			class="section-list equipment-scroll color-sections"
			bind:this={list}
			onscroll={scrolled}
			{@attach stickyFade({ inside: 10, outside: 10 })}
		>
			{#each matched as s (s.it.id)}
				{@const lower = s.name}
				{@const randomColorsMessage = s.base
					? message('colorSections.randomCharacterColors')
					: message('colorSections.randomLowerColors', { lower })}
				{@const resetColorsMessage = s.base
					? message('colorSections.resetCharacterColors')
					: message('colorSections.resetLowerColors', { lower })}
				<section class="slot-section" data-owner={s.it.id} aria-labelledby="colors-{s.it.id}">
					<div
						class="bu-section-head"
						data-current={active === s.it.id || undefined}
						data-slot-head={!s.base || undefined}
					>
						{#if s.base}<GroupIcon group={s.it.slot} surface="header" />{/if}
						<h3
							class="bu-section-title"
							id="colors-{s.it.id}"
							tabindex="-1"
							aria-label={s.name}
							aria-describedby={s.unworn ? `colors-status-${s.it.id}` : undefined}
						>
							{#if s.base}
								{s.name}
							{:else}
								<button
									class="bu-action section-menu"
									type="button"
									aria-haspopup="menu"
									aria-describedby={s.unworn ? `colors-status-${s.it.id}` : undefined}
									data-trail="colorSections.itemMenu"
									onclick={(event) => openActions(s.it.id, event.currentTarget)}
									{@attach contextMenu((source) => openActions(s.it.id, source))}
									><GroupIcon group={s.it.slot} surface="header" /><span class="section-menu-name"
										>{s.name}</span
									></button
								>
							{/if}
						</h3>
						{#if s.unworn}<span class="muted small not-worn" id="colors-status-{s.it.id}"
								>{t('colorSections.notWorn')}</span
							>{/if}
						{#if s.changed}
							<button
								class="bu-action section-action"
								data-variant="quiet"
								aria-label={t(resetColorsMessage.key, resetColorsMessage.vars)}
								title={t('colorSections.titleResetToOriginalColors')}
								onclick={(e) => {
									const button = e.currentTarget;
									if (document.activeElement === button) {
										const next = s.free
											? (button.nextElementSibling as HTMLButtonElement)
											: button.parentElement?.querySelector('h3');
										next?.focus({ preventScroll: true });
									}
									resetColors(
										s.mats.map((x) => x.id),
										resetColorsMessage
									);
								}}><RotateCcw size={16} /></button
							>
						{/if}
						<button
							class="bu-action section-action"
							data-variant="quiet"
							aria-label={t(randomColorsMessage.key, randomColorsMessage.vars)}
							title={t(randomColorsMessage.key, randomColorsMessage.vars)}
							disabled={!s.free}
							onclick={() => randomizeColors([s.it.id], randomColorsMessage)}
							><Shuffle size={16} /></button
						>
					</div>
					<div class="section-body">
						{#if s.unworn && view.project}
							<span class="unworn-art" aria-hidden="true">
								<Thumb project={view.project} item={s.it} box={48} />
							</span>
						{/if}
						<Colors only={s.it.id} />
					</div>
				</section>
			{/each}
			{#if !matched.length}
				{#if favoritesOnly && !favoriteSections.length}
					<p class="muted">{t('wardrobe.noFavorites')}</p>
				{:else if query.trim()}
					<p class="muted">{t('colors.noMatchingColors')}</p>
				{:else}
					<p class="muted">{t('colorSections.wearSomethingToChangeItsColors')}</p>
				{/if}
			{/if}
			{#if matched.length}<div
					class="list-spacer"
					style:height="{spacer}px"
					aria-hidden="true"
				></div>{/if}
		</div>
		{#if matched.length}
			<!-- Section navigation over the list, like Wardrobe's rail; arrows, Home and End are Studio.svelte's [data-arrows]. -->
			<div class="slot-rail-column">
				<nav
					class="slot-rail bu-scroll-hidden bu-edge-fade"
					aria-label={t('colors.categories')}
					bind:this={rail}
					{@attach edgeFade({ axis: 'y', size: 24 })}
				>
					<ul class="slot-rail-list" data-arrows>
						{#each matched as s (s.it.id)}
							<li>
								<button
									class="bu-action slot-tab"
									data-variant="rail"
									data-color-rail={s.it.id}
									aria-current={active === s.it.id ? 'true' : undefined}
									aria-label={s.name}
									aria-describedby={s.unworn ? `colors-status-${s.it.id}` : undefined}
									aria-haspopup={s.base ? undefined : 'menu'}
									tabindex={active === s.it.id ? 0 : -1}
									onclick={() => void show(s.it.id)}
									{@attach s.base
										? undefined
										: contextMenu((source) => openActions(s.it.id, source))}
									><GroupIcon group={s.it.slot} surface="rail" /><span class="bu-rail-label"
										>{s.name}</span
									></button
								>
							</li>
						{/each}
					</ul>
				</nav>
			</div>
		{/if}
	</div>
	<RowActions name={menuSection?.name ?? ''} menuClass="item-menu" bind:this={railActions}>
		{#snippet actions(close)}
			{#if menuSection}
				{@const id = menuSection.it.id}
				<button
					class="row bu-action"
					data-variant="quiet"
					role="menuitem"
					data-trail="itemActions.favorite"
					onclick={() => void toggleFavorite(id, close)}
					><Star size={16} aria-hidden="true" />{favorites.has(id)
						? t('wardrobe.removeFavorite')
						: t('wardrobe.addFavorite')}</button
				>
			{/if}
		{/snippet}
	</RowActions>
</div>

<style>
	.bu-section-head[data-slot-head] {
		padding-block: 6px;
	}
	.section-menu {
		margin-block: 0;
		cursor: pointer;
	}
	/* The sticky fade masks this box when pinned. Extend it around swatch outlines without shifting the swatches. */
	.section-body {
		margin: 0 -5px -5px;
		padding: 0 5px 5px;
	}
	/* The section head stays visible while scrolling, so the status stays with the name, which truncates first. */
	.not-worn {
		flex: none;
		white-space: nowrap;
	}
	.unworn-art {
		display: grid;
		place-items: center;
		width: 48px;
		height: 48px;
	}
</style>
