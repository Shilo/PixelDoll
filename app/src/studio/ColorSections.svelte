<script lang="ts">
	import { formatNumber, t } from 'svelte-whisper';
	import { message } from '../lib/message.ts';
	// The character and worn items have a continuous color list. Wardrobe Recolor can bring one unworn item into it.
	import { onDestroy, tick } from 'svelte';
	import { edgeFade, scrollToTop, stickyFade } from '@shilo/bronze-ui/svelte';
	import { variantOf, variantRampOf } from '../lib/dress/dress.ts';
	import type { Material } from '../lib/store/manifest.ts';
	import Colors from './Colors.svelte';
	import GroupIcon from './GroupIcon.svelte';
	import MaterialSwatches from './MaterialSwatches.svelte';
	import PopoverArrow from './PopoverArrow.svelte';
	import { popoverFocus } from './experience/focus.ts';
	import { stickyTopOf } from './sectionScroll.ts';
	import ListSearch from './ListSearch.svelte';
	import Thumb from './Thumb.svelte';
	import { matchesSearch } from '../lib/search/match.ts';
	import { watchListSpacer } from './listSpacer.ts';
	import { itemMaterialNames } from './materialNames.ts';
	import { createSearchVisibility } from './searchVisibility.svelte.ts';
	import { scrollToSection, sectionInView } from './sectionScroll.ts';
	import { categories } from './slots.ts';
	import { ui, doc, store, view, randomizeColors, resetColors } from './state.svelte.ts';
	import { Link, Palette, RotateCcw, Shuffle } from './icons.ts';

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
							changed: mats.some((x) => doc.variants[x.id] !== undefined),
							/** Materials whose color is changed from their default (Original or saved color). */
							changedCount: mats.filter((x) => doc.variants[x.id] !== undefined).length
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
	// A matching section keeps all of its ramps: "shirt" should reveal that item's full color controls, not pick ramps.
	// The item Recolor opened stays listed, so the shortcut lands without discarding the person's search.
	const matched = $derived(
		query.trim()
			? sections.filter((s) => s.it.id === targeted || matchesSearch([s.name, ...s.names], query))
			: sections
	);
	const search = createSearchVisibility({
		element: () => list,
		total: () => sections.length,
		query: () => query,
		reserve: () => spacer
	});
	// The section in view (or just chosen), which the rail highlights and focuses.
	let active = $state('');
	// ---------- Current colors: one tile per material listed below, each opening its choices in place ----------
	/** Shown above the item sections while nothing filters them. */
	const overview = $derived(!query.trim() && sections.length > 0);
	/** Current colors is what the list shows at its top: its rail entry is current until an item's section is. */
	let overviewCurrent = $state(false);
	const allMats = $derived(sections.flatMap((s) => s.mats));
	const anyChanged = $derived(sections.some((s) => s.changed));
	const changedTotal = $derived(sections.reduce((n, s) => n + s.changedCount, 0));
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
	const linkName = (id?: string) => {
		const owner = sections.find((s) => s.mats.some((x) => x.id === id));
		const at = owner ? owner.mats.findIndex((x) => x.id === id) : -1;
		return owner && at >= 0
			? t('colorSections.materialOf', { owner: owner.name, material: owner.names[at] })
			: (m?.materials.find((x) => x.id === id)?.label ?? '');
	};
	let picker = $state<HTMLElement>();
	let pickerFor = $state(''),
		pickerProject = $state(''),
		pickerOpen = $state(false);
	const pickerEntry = $derived.by(() => {
		for (const s of sections) {
			const at = s.mats.findIndex((x) => x.id === pickerFor);
			if (at >= 0) return { s, mat: s.mats[at], name: s.names[at] };
		}
		return undefined;
	});
	const closePicker = () => picker?.hidePopover();
	// A material gone (its item taken off, Undo), another character or a query hiding the overview closes the picker.
	$effect(() => {
		if (pickerOpen && (!pickerEntry || !overview || doc.id !== pickerProject)) closePicker();
	});
	async function showOverview() {
		const section = list?.querySelector<HTMLElement>('.colors-overview');
		if (!list || !section) return;
		overviewCurrent = true;
		suppressSpy = true;
		try {
			await scrollToTop(list, section);
		} finally {
			suppressSpy = false;
			spy();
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
		const first = list.querySelector<HTMLElement>('[data-owner]');
		overviewCurrent =
			!!list.querySelector('.colors-overview') &&
			!!first &&
			first.getBoundingClientRect().top > stickyTopOf(list);
	}
	onDestroy(() => {
		cancelAnimationFrame(spyFrame);
		// Closed before it leaves the page, so its placement stops with it.
		closePicker();
	});
	// Current colors appearing or leaving above the items changes which section the list starts on.
	$effect(() => {
		void overview;
		void tick().then(scrolled);
	});
	/** Jump the list to one item, as the rail does; the spy stays off until a smooth scroll ends so passing sections never
	 *  flicker the highlight. */
	async function show(id: string, instant = false) {
		const section = list?.querySelector<HTMLElement>(`[data-owner="${CSS.escape(id)}"]`);
		if (!list || !section) return;
		active = id;
		overviewCurrent = false;
		if (instant) {
			// With Current colors above it, even the first item lands at its own heading.
			void scrollToSection(list, section, {
				first: !overview && id === matched[0]?.it.id,
				instant: true
			});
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
			?.querySelector(
				overviewCurrent ? '[data-color-rail-overview]' : `[data-color-rail="${CSS.escape(id)}"]`
			)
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
		if (doc.id === project) target = request;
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

<!-- An owner's changed count, Reset (only when something is changed) and Random: in its section header and in its
	 Equipped group. -->
{#snippet ownerActions(s: (typeof sections)[number])}
	{@const randomColorsMessage = s.base
		? message('colorSections.randomCharacterColors')
		: message('colorSections.randomLowerColors', { lower: s.name })}
	{@const resetColorsMessage = s.base
		? message('colorSections.resetCharacterColors')
		: message('colorSections.resetLowerColors', { lower: s.name })}
	<span class="bu-section-count"
		><span aria-hidden="true">{formatNumber(s.changedCount)}</span><span class="sr"
			>{t('colorSections.changedCount', {
				count: s.changedCount,
				n: formatNumber(s.changedCount)
			})}</span
		></span
	>
	{#if s.changed}
		<button
			class="bu-action section-action"
			data-variant="quiet"
			aria-label={t(resetColorsMessage.key, resetColorsMessage.vars)}
			title={t('colorSections.titleResetToOriginalColors')}
			onclick={(e) => {
				const button = e.currentTarget;
				// The reset leaves once nothing is changed: focus stays in its row.
				if (document.activeElement === button) {
					const next = s.free
						? (button.nextElementSibling as HTMLButtonElement)
						: button.parentElement?.querySelector<HTMLElement>('[tabindex="-1"]');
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
		onclick={() => randomizeColors([s.it.id], randomColorsMessage)}><Shuffle size={16} /></button
	>
{/snippet}

<div class="panel-stack">
	<ListSearch
		bind:value={query}
		label={t('search.colors')}
		placeholder={t('experience.placeholderSearch')}
		clearLabel={t('search.clear')}
		summary={t('search.results', { count: matched.length, total: sections.length })}
		shown={search.visible}
	/>
	<div class="color-panes">
		<div
			class="section-list equipment-scroll color-sections"
			bind:this={list}
			onscroll={scrolled}
			{@attach stickyFade({ inside: 10, outside: 10 })}
		>
			{#if overview}
				<section class="slot-section colors-overview" aria-labelledby="colors-overview-title">
					<div class="bu-section-head" data-current={overviewCurrent || undefined}>
						<Palette aria-hidden="true" />
						<h3 class="bu-section-title" id="colors-overview-title" tabindex="-1">
							{t('wardrobe.equippedTitle')}
						</h3>
						<span class="bu-section-count"
							><span aria-hidden="true">{formatNumber(changedTotal)}</span><span class="sr"
								>{t('colorSections.changedCount', {
									count: changedTotal,
									n: formatNumber(changedTotal)
								})}</span
							></span
						>
						{#if anyChanged}
							<button
								class="bu-action section-action"
								data-variant="quiet"
								aria-label={t('colorSections.resetAllColors')}
								title={t('colorSections.resetAllColors')}
								data-trail="colors.resetAll"
								onclick={(e) => {
									const button = e.currentTarget;
									if (document.activeElement === button)
										(button.nextElementSibling as HTMLElement | null)?.focus({
											preventScroll: true
										});
									resetColors(
										allMats.map((x) => x.id),
										message('colorSections.resetAllColors')
									);
								}}><RotateCcw size={16} /></button
							>
						{/if}
						<button
							class="bu-action section-action"
							data-variant="quiet"
							aria-label={t('colorSections.randomAllColors')}
							title={t('colorSections.randomAllColors')}
							data-trail="colors.randomAll"
							disabled={!anyFree}
							onclick={() =>
								randomizeColors(
									sections.map((s) => s.it.id),
									message('colorSections.randomAllColors')
								)}><Shuffle size={16} /></button
						>
					</div>
					<div class="colors-overview-groups">
						{#each sections as s (s.it.id)}
							<div
								class="colors-overview-group"
								role="group"
								aria-labelledby="colors-overview-{s.it.id}"
							>
								<div class="colors-overview-owner">
									<GroupIcon group={s.it.slot} surface="inline" /><span
										class="colors-overview-name small"
										id="colors-overview-{s.it.id}"
										tabindex="-1">{s.name}</span
									>{#if s.unworn}<span class="faint small">{t('colorSections.notWorn')}</span>{/if}
									{@render ownerActions(s)}
								</div>
								<ul class="color-tiles" role="list">
									{#each s.mats as mat, mi (mat.id)}
										<li>
											<button
												class="bu-tile color-tile"
												data-color-tile={mat.id}
												data-trail="colors.tile"
												popovertarget="color-picker"
												aria-haspopup="dialog"
												aria-expanded={pickerOpen && pickerFor === mat.id}
												aria-label={t('colorSections.materialOf', {
													owner: s.name,
													material: s.names[mi]
												})}
												onclick={() => {
													// The same tile toggles the picker closed; another tile reopens it for its material.
													if (pickerOpen && pickerFor !== mat.id) closePicker();
													pickerFor = mat.id;
													pickerProject = doc.id;
												}}
												><span class="color-tile-ramp" aria-hidden="true"
													>{#each rampNow(mat) as c, i (i)}<i style:background={c}></i>{/each}</span
												><span class="bu-tile-label color-tile-name" aria-hidden="true"
													>{#if mat.linkTo}<Link size={10} />{/if}<span class="color-tile-label"
														>{s.names[mi]}</span
													></span
												></button
											>
										</li>
									{/each}
								</ul>
							</div>
						{/each}
					</div>
				</section>
			{/if}
			{#each matched as s (s.it.id)}
				<section class="slot-section" data-owner={s.it.id} aria-labelledby="colors-{s.it.id}">
					<div
						class="bu-section-head"
						data-current={(!overviewCurrent && active === s.it.id) || undefined}
					>
						<GroupIcon group={s.it.slot} surface="header" />
						<h3
							class="bu-section-title"
							id="colors-{s.it.id}"
							tabindex="-1"
							aria-describedby={s.unworn ? `colors-status-${s.it.id}` : undefined}
						>
							{s.name}
						</h3>
						{#if s.unworn}<span class="muted small not-worn" id="colors-status-{s.it.id}"
								>{t('colorSections.notWorn')}</span
							>{/if}
						{@render ownerActions(s)}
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
				{#if query.trim()}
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
						{#if overview}<li>
								<!-- Always first: Current colors is not an item. -->
								<button
									class="bu-action slot-tab"
									data-variant="rail"
									data-color-rail-overview
									data-trail="colors.railOverview"
									aria-label={t('wardrobe.equippedTitle')}
									data-filled={anyChanged || undefined}
									aria-current={overviewCurrent ? 'true' : undefined}
									tabindex={overviewCurrent ? 0 : -1}
									onclick={() => void showOverview()}
									><Palette size={24} aria-hidden="true" /><span class="bu-rail-label"
										>{t('wardrobe.equippedTitle')}</span
									><i class="bu-rail-dot" aria-hidden="true"></i></button
								>
							</li>{/if}
						{#each matched as s (s.it.id)}
							<li>
								<button
									class="bu-action slot-tab"
									data-variant="rail"
									data-color-rail={s.it.id}
									data-filled={s.changed || undefined}
									aria-current={!overviewCurrent && active === s.it.id ? 'true' : undefined}
									aria-label={s.name}
									aria-describedby={s.unworn ? `colors-status-${s.it.id}` : undefined}
									tabindex={!overviewCurrent && active === s.it.id ? 0 : -1}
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
	<!-- One shared color picker, its arrow on the Current colors tile that opened it. It stays open while colors are
	     compared, and focus leaving it does not close it: the system color picker takes focus. -->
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
			{#if pickerEntry && pickerOpen}
				{@const { s, mat, name } = pickerEntry}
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
			{/if}
		</div>
	</div>
</div>

<style>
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
