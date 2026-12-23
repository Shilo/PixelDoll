<script lang="ts">
	import { t } from 'whisper-i18n/svelte';
	import { message } from '../lib/message.ts';
	// The character and worn items each show their materials as palette tiles; a tile opens that material's colors in
	// place. Wardrobe Recolor can bring one unworn item into the list.
	import { onDestroy, tick } from 'svelte';
	import { edgeFade, stickyFade } from '@shilo/bronze-ui/svelte';
	import { variantOf, variantRampOf } from '../lib/dress/dress.ts';
	import type { Material } from '../lib/store/manifest.ts';
	import { contextMenu } from '../lib/input/contextMenu.ts';
	import GroupIcon from './GroupIcon.svelte';
	import MaterialSwatches from './MaterialSwatches.svelte';
	import PopoverArrow from './PopoverArrow.svelte';
	import { popoverFocus } from './experience/focus.ts';
	import ListSearch from './ListSearch.svelte';
	import Thumb from './Thumb.svelte';
	import { matchesSearch } from '../lib/search/match.ts';
	import { watchListSpacer } from './listSpacer.ts';
	import { itemMaterialNames } from './materialNames.ts';
	import { shownShades } from './shownShades.ts';
	import { createFavoriteSearch } from './searchVisibility.svelte.ts';
	import type { ItemFavorites } from './itemFavorites.svelte.ts';
	import { scrollToSection, sectionInView } from './sectionScroll.ts';
	import { categories } from './slots.ts';
	import { ui, doc, store, view, randomizeColors, resetColors } from './state.svelte.ts';
	import { EllipsisVertical, Link, RotateCcw, Shuffle, Star } from './icons.ts';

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
	type Section = (typeof sections)[number];
	let list = $state<HTMLElement>();
	let rail = $state<HTMLElement>();
	// Room under the last section so Recolor can still bring it to the top, as in Wardrobe.
	let spacer = $state(0);
	let query = $state('');
	const favoritesOnly = $derived.by(() => search.active);
	// Recolor on an item outside Favorites shows the whole list until the filter is chosen again.
	let revealingUnfavorited = $state(false);
	let searchField: ListSearch;
	// Favorites are items: Character is never one.
	const favoriteSections = $derived(sections.filter((s) => !s.base && favorites.has(s.it.id)));
	const scope = $derived(favoritesOnly ? favoriteSections : sections);
	// A matching section keeps all of its materials: "shirt" should reveal that item's full palette, not pick tiles.
	// The item Recolor opened stays listed, so the shortcut lands without discarding the person's search.
	const matched = $derived(
		query.trim()
			? scope.filter((s) => s.it.id === targeted || matchesSearch([s.name, ...s.names], query))
			: scope
	);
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
	const anyChanged = $derived(sections.some((s) => s.changed));
	const anyFree = $derived(sections.some((s) => s.free));
	/** The ramp a material shows now: its color (followed through a link, the picker's preview included) or its own. */
	function rampNow(mat: Material) {
		if (!m) return mat.ramp;
		const preview = doc.colorPreview;
		const name = variantOf(
			m,
			preview ? { ...doc.variants, [preview.id]: preview.value } : doc.variants,
			mat.id
		);
		return (name && variantRampOf(mat, name)) || mat.ramp;
	}
	const shades = $derived.by(() => {
		const p = store.project;
		return new Map(p?.manifest.materials.map((mat) => [mat.id, shownShades(p, mat)]));
	});
	const linkName = (id?: string) => {
		const owner = sections.find((s) => s.mats.some((x) => x.id === id));
		const at = owner ? owner.mats.findIndex((x) => x.id === id) : -1;
		return owner && at >= 0
			? t('colorSections.materialOf', { owner: owner.name, material: owner.names[at] })
			: (m?.materials.find((x) => x.id === id)?.label ?? '');
	};

	// ---------- one shared color picker, opened from a palette tile ----------
	let picker = $state<HTMLElement>();
	let pickerFor = $state(''),
		pickerProject = $state(''),
		pickerOpen = $state(false);
	const pickerEntry = $derived.by(() => {
		for (const s of matched) {
			const at = s.mats.findIndex((x) => x.id === pickerFor);
			if (at >= 0) return { s, mat: s.mats[at], name: s.names[at] };
		}
		return undefined;
	});
	const closePicker = () => picker?.hidePopover();
	// A material gone (its item taken off, Undo, a query) or another character closes the picker rather than act on a ghost.
	$effect(() => {
		if (pickerOpen && (!pickerEntry || doc.id !== pickerProject)) closePicker();
	});

	// ---------- one shared section menu: an item's Random and Reset (and every color's, from Character) ----------
	let menu = $state<HTMLElement>();
	let menuFor = $state(''),
		menuProject = $state(''),
		menuOpen = $state(false);
	const menuEntry = $derived(matched.find((s) => s.it.id === menuFor));
	const closeMenu = () => menu?.hidePopover();
	$effect(() => {
		// Like the picker: an item gone or another character closes the menu rather than act on a ghost.
		if (menuOpen && (!menuEntry || doc.id !== menuProject)) closeMenu();
	});
	/** Opens a section's menu from a right-click, long press or Shift+F10 on its header, as a click on the header's title
	 *  would: on the title, where focus returns, unless the ⋮ holds focus. */
	function openMenu(id: string, head: HTMLElement) {
		const more = head.querySelector<HTMLElement>('.section-more');
		const source =
			more && document.activeElement === more
				? more
				: head.querySelector<HTMLElement>('.color-section-menu');
		if (!source) return;
		closeMenu();
		menuFor = id;
		menuProject = doc.id;
		source.focus({ preventScroll: true });
		menu?.showPopover({ source });
	}
	const randomMessage = (s: Section) =>
		s.base
			? message('colorSections.randomCharacterColors')
			: message('colorSections.randomLowerColors', { lower: s.name });
	const resetMessage = (s: Section) =>
		s.base
			? message('colorSections.resetCharacterColors')
			: message('colorSections.resetLowerColors', { lower: s.name });
	/** Removing the last shown favorite leaves the filter with nothing: focus its toggle, the way out. */
	async function toggleFavorite(id: string) {
		closeMenu();
		if (favorites.toggle(id) && favoritesOnly) {
			await tick();
			searchField.focusFavorites();
		}
	}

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
	onDestroy(() => {
		cancelAnimationFrame(spyFrame);
		// Closed before they leave the page, so their placement stops with them.
		closePicker();
		closeMenu();
	});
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
				{@const random = randomMessage(s)}
				{@const favorite = !s.base && favorites.has(s.it.id)}
				{@const notes =
					[favorite && `colors-favorite-${s.it.id}`, s.unworn && `colors-status-${s.it.id}`]
						.filter(Boolean)
						.join(' ') || undefined}
				<!-- Hovering anywhere in the section shows its actions on desktop (hoverActions.css); touch always shows them. -->
				<section
					class="slot-section hover-actions-section"
					data-owner={s.it.id}
					aria-labelledby="colors-{s.it.id}"
				>
					<div
						class="bu-section-head color-section-head"
						data-slot-head
						data-current={active === s.it.id || undefined}
						{@attach contextMenu((head) => openMenu(s.it.id, head))}
					>
						<h3
							class="bu-section-title"
							id="colors-{s.it.id}"
							tabindex="-1"
							aria-label={s.name}
							aria-describedby={notes}
						>
							<!-- The whole title opens the menu, like a Wardrobe slot header. -->
							<button
								class="bu-action section-menu color-section-menu"
								data-trail="colors.sectionMenu"
								popovertarget="color-menu"
								aria-haspopup="menu"
								aria-expanded={menuOpen && menuFor === s.it.id}
								aria-label={s.name}
								aria-describedby={notes}
								onclick={() => {
									// The same header toggles the menu closed; another header reopens it for its item.
									if (menuOpen && menuFor !== s.it.id) closeMenu();
									menuFor = s.it.id;
									menuProject = doc.id;
								}}
								><GroupIcon group={s.it.slot} surface="header" /><span class="section-menu-name"
									>{s.name}</span
								>{#if favorite}<!-- Only a sign: the menu adds and removes it, so a slip beside the ⋮ changes nothing. --><span
										class="color-favorite muted"
										id="colors-favorite-{s.it.id}"
										title={t('wardrobe.favorite')}
										><Star size={14} aria-hidden="true" /><span class="sr"
											>{t('wardrobe.favorite')}</span
										></span
									>{/if}{#if s.unworn}<span
										class="muted small not-worn"
										id="colors-status-{s.it.id}">{t('colorSections.notWorn')}</span
									>{/if}</button
							>
						</h3>
						<button
							class="bu-action section-action color-random hover-actions-button"
							data-variant="quiet"
							data-trail="colors.random"
							aria-label={t(random.key, random.vars)}
							title={t(random.key, random.vars)}
							aria-disabled={!s.free || undefined}
							onclick={() => {
								if (s.free) randomizeColors([s.it.id], random);
							}}><Shuffle size={18} /></button
						>
						<button
							class="bu-action section-action section-more hover-actions-button"
							data-variant="quiet"
							data-trail="colors.sectionMore"
							popovertarget="color-menu"
							aria-haspopup="menu"
							aria-expanded={menuOpen && menuFor === s.it.id}
							aria-label={t('experience.moreActionsFor', { name: s.name })}
							title={t('experience.moreActionsFor', { name: s.name })}
							onclick={() => {
								if (menuOpen && menuFor !== s.it.id) closeMenu();
								menuFor = s.it.id;
								menuProject = doc.id;
							}}><EllipsisVertical size={18} /></button
						>
					</div>
					<div class="section-body">
						{#if s.unworn && view.project}
							<span class="unworn-art" aria-hidden="true">
								<Thumb project={view.project} item={s.it} box={48} />
							</span>
						{/if}
						<ul class="color-tiles" role="list">
							{#each s.mats as mat, mi (mat.id)}
								{@const changed = doc.variants[mat.id] !== undefined}
								{@const ramp = rampNow(mat)}
								<li>
									<button
										class="bu-tile color-tile"
										data-color-tile={mat.id}
										data-trail="colors.tile"
										popovertarget="color-picker"
										aria-haspopup="dialog"
										aria-expanded={pickerOpen && pickerFor === mat.id}
										aria-label={changed
											? t('colorSections.materialChanged', {
													owner: s.name,
													material: s.names[mi]
												})
											: t('colorSections.materialOf', { owner: s.name, material: s.names[mi] })}
										onclick={() => {
											// The same tile toggles the picker closed; another tile reopens it for its material.
											if (pickerOpen && pickerFor !== mat.id) closePicker();
											pickerFor = mat.id;
											pickerProject = doc.id;
										}}
										><span class="color-tile-ramp" aria-hidden="true"
											>{#each shades.get(mat.id) ?? [] as i (i)}<i style:background={ramp[i]}
												></i>{/each}</span
										><span class="color-tile-name" aria-hidden="true"
											>{#if mat.linkTo}<Link size={10} />{/if}<span class="color-tile-label"
												>{s.names[mi]}</span
											>{#if changed}<span class="color-tile-dot"></span>{/if}</span
										></button
									>
								</li>
							{/each}
						</ul>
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
									data-filled={s.changed || undefined}
									aria-current={active === s.it.id ? 'true' : undefined}
									aria-label={s.name}
									aria-describedby={s.unworn ? `colors-status-${s.it.id}` : undefined}
									tabindex={active === s.it.id ? 0 : -1}
									onclick={() => void show(s.it.id)}
									><GroupIcon group={s.it.slot} surface="rail" /><span class="bu-rail-label"
										>{s.name}</span
									><i class="bu-rail-dot" aria-hidden="true"></i></button
								>
							</li>
						{/each}
					</ul>
				</nav>
			</div>
		{/if}
	</div>
	<!-- One shared section menu, its arrow on the ⋮ of the section that opened it. -->
	<div
		id="color-menu"
		class="menu item-menu bu-popover-anchor"
		data-placement="bottom-end"
		popover
		role="menu"
		aria-label={menuEntry ? t('experience.actionsFor', { name: menuEntry.name }) : undefined}
		bind:this={menu}
		onfocusout={(e) => {
			// Tab or Shift+Tab out of the menu closes it, like the other menus; a press on its own opener toggles it.
			const to = e.relatedTarget;
			if (
				menuOpen &&
				to instanceof HTMLElement &&
				!menu?.contains(to) &&
				!to.matches('[popovertarget="color-menu"]:active')
			)
				closeMenu();
		}}
		ontoggle={(e) => {
			menuOpen = e.newState === 'open';
			popoverFocus(e);
		}}
	>
		<PopoverArrow />
		<div class="menu-surface bu-popover-surface bu-floating">
			{#if menuEntry && menuOpen}
				{@const s = menuEntry}
				{@const random = randomMessage(s)}
				{@const reset = resetMessage(s)}
				<button
					class="row bu-action"
					data-variant="quiet"
					role="menuitem"
					data-trail="colors.menuRandom"
					aria-disabled={!s.free || undefined}
					onclick={() => {
						if (!s.free) return;
						randomizeColors([s.it.id], random);
					}}><Shuffle size={16} aria-hidden="true" />{t(random.key, random.vars)}</button
				>
				<button
					class="row bu-action"
					data-variant="quiet"
					role="menuitem"
					data-trail="colors.menuReset"
					aria-disabled={!s.changed || undefined}
					onclick={() => {
						if (!s.changed) return;
						closeMenu();
						resetColors(
							s.mats.map((x) => x.id),
							reset
						);
					}}><RotateCcw size={16} aria-hidden="true" />{t(reset.key, reset.vars)}</button
				>
				{#if !s.base}
					<button
						class="row bu-action"
						data-variant="quiet"
						role="menuitem"
						data-trail="itemActions.favorite"
						onclick={() => void toggleFavorite(s.it.id)}
						><Star size={16} aria-hidden="true" />{favorites.has(s.it.id)
							? t('wardrobe.removeFavorite')
							: t('wardrobe.addFavorite')}</button
					>
				{/if}
				{#if s.base}
					<!-- Character, listed first, also holds every listed color at once. -->
					<hr />
					<button
						class="row bu-action"
						data-variant="quiet"
						role="menuitem"
						data-trail="colors.menuRandomAll"
						aria-disabled={!anyFree || undefined}
						onclick={() => {
							if (!anyFree) return;
							randomizeColors(
								sections.map((x) => x.it.id),
								message('colorSections.randomAllColors')
							);
						}}><Shuffle size={16} aria-hidden="true" />{t('colorSections.randomAllColors')}</button
					>
					<button
						class="row bu-action"
						data-variant="quiet"
						role="menuitem"
						data-trail="colors.menuResetAll"
						aria-disabled={!anyChanged || undefined}
						onclick={() => {
							if (!anyChanged) return;
							closeMenu();
							resetColors(
								sections.flatMap((x) => x.mats.map((mat) => mat.id)),
								message('colorSections.resetAllColors')
							);
						}}><RotateCcw size={16} aria-hidden="true" />{t('colorSections.resetAllColors')}</button
					>
				{/if}
			{/if}
		</div>
	</div>
	<!-- One shared color picker, its arrow on the palette tile that opened it. It stays open while colors are compared, and
	     focus leaving it does not close it: the system color picker takes focus. -->
	<div
		id="color-picker"
		class="menu bu-popover-anchor color-picker"
		data-placement="bottom"
		popover
		role="dialog"
		aria-labelledby="color-picker-title"
		bind:this={picker}
		ontoggle={(e) => {
			pickerOpen = e.newState === 'open';
			popoverFocus(e);
			// A linked material has no choices here: its title takes focus, so what it follows is read.
			if (pickerOpen)
				requestAnimationFrame(() => {
					if (pickerOpen && !picker?.contains(document.activeElement))
						picker?.querySelector<HTMLElement>('#color-picker-title')?.focus();
				});
		}}
	>
		<PopoverArrow />
		<div class="menu-surface bu-popover-surface bu-floating">
			<!-- Keyed, so a material that vanishes takes its body down with it instead of reading a missing entry. -->
			{#each pickerEntry && pickerOpen ? [pickerEntry] : [] as { s, mat, name } (mat.id)}
				<p
					class="color-picker-title"
					id="color-picker-title"
					tabindex="-1"
					aria-describedby={mat.linkTo ? 'color-picker-follows' : undefined}
				>
					{t('colorSections.materialOf', { owner: s.name, material: name })}
				</p>
				{#if mat.linkTo}
					<p class="faint small" id="color-picker-follows">
						{t('colors.follows', { name: linkName(mat.linkTo) })}
					</p>
				{:else}
					<div class="colors"><MaterialSwatches {mat} {name} /></div>
				{/if}
			{/each}
		</div>
	</div>
</div>

<style>
	/* The sticky fade masks this box when pinned. Extend it around tile outlines without shifting the tiles. */
	.section-body {
		margin: 0 -5px -5px;
		padding: 0 5px 5px;
	}
	/* The section head stays visible while scrolling, so the star and status stay with the name, which truncates first. */
	.color-section-menu {
		justify-content: flex-start;
	}
	.color-section-menu .section-menu-name {
		flex: 0 1 auto;
	}
	/* Its 44 px target ends where the menu's begins. */
	.color-random {
		margin-inline-end: 0;
	}
	.color-favorite {
		display: grid;
		flex: none;
	}
	.not-worn {
		flex: none;
		white-space: nowrap;
	}
	/* On a 320 px phone the name keeps the room; the menu still has Random. */
	@container wardrobe-list (max-width: 250px) {
		.color-section-head:has(.not-worn) .color-random {
			display: none;
		}
	}
	.unworn-art {
		display: grid;
		place-items: center;
		width: 48px;
		height: 48px;
	}
</style>
