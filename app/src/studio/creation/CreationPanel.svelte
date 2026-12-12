<script lang="ts">
	// A creation flow's panel in the Studio's panel box: the section index, one scrolling page of sections (each after
	// the first under a sticky header with its current value; a disclosure section is one row with its value as a summary)
	// and the pinned receipt (PaidAction). Flow-agnostic: the flow supplies its sections, their content and its footer, or a
	// gate in place of the sections (no index; a footer only if the gate has one, such as a running attempt's).
	import { onMount, tick, type Snippet } from 'svelte';
	import { scrollToTop, stickyFade } from '@shilo/bronze-ui/svelte';
	import { experience } from '../experience/state.svelte.ts';
	import SectionIndex from './SectionIndex.svelte';
	import { currentSection, scrolledToEnd, type CreationSection } from './creationPanel.ts';
	import {
		heldScreenOpener,
		holdScreenOpener,
		openingTrigger,
		outsideClosedMenus,
		restoreTrigger,
		takeScreenOpener,
		visibleInViewport
	} from '../experience/focus.ts';
	import { ChevronDown } from '../icons.ts';
	let {
		oninspect,
		sections,
		section,
		footer,
		gate,
		focus,
		scrollIndex = false,
		compact = false
	}: {
		oninspect?: () => void;
		sections: readonly CreationSection[];
		section: Snippet<[string]>;
		footer?: Snippet;
		/** Shown instead of the sections. */
		gate?: Snippet;
		/** Only this section and the footer show, for typing on a short panel; the rest stay mounted, hidden. */
		focus?: string;
		/** On the shortest Studio sheets, scroll the index and section headers with the fields. */
		scrollIndex?: boolean;
		compact?: boolean;
	} = $props();
	let current = $state('');
	let page = $state<HTMLElement>();
	let focusedField = $state<HTMLTextAreaElement>();
	let indexPointer = $state<number | null>(null);
	const typing = $derived(compact && (!!focusedField || indexPointer !== null));

	function holdIndex(event: PointerEvent) {
		if (typing && event.isPrimary) indexPointer = event.pointerId;
	}
	function releaseIndex(event: PointerEvent) {
		if (event.pointerId !== indexPointer) return;
		// Blur can happen on pointer down. Keep the target under the pointer until its click lands.
		requestAnimationFrame(() => {
			if (event.pointerId === indexPointer) indexPointer = null;
		});
	}
	/** Where Back returns focus: the opener, the menu button for an item of a closed menu, or the same control drawn anew. */
	const redrawn = (target: HTMLElement | null) => {
		const opener = outsideClosedMenus(target);
		const trail = opener?.dataset.trail;
		if (opener?.isConnected || !trail) return opener;
		const twins = [...document.querySelectorAll<HTMLElement>('[data-trail]')].filter(
			(element) => element.dataset.trail === trail
		);
		return twins.find(visibleInViewport) ?? null;
	};
	let fadeEnd = $state(false);
	// While a jump scrolls, the index already shows its target, rather than every section the scroll passes.
	let jumping = '';
	let landedAt: number | undefined;
	let jumpRequest = 0;
	const heading = (id: string) => document.getElementById(`creation-${id}-title`);

	function spy() {
		if (!page || gate) return;
		const maxScroll = page.scrollHeight - page.clientHeight;
		fadeEnd = maxScroll > 2 && !scrolledToEnd(page.scrollTop, maxScroll);
		// Short sections can share the same scroll limit. Keep the chosen link until the page moves.
		if (jumping || page.scrollTop === landedAt) return;
		landedAt = undefined;
		const top = page.getBoundingClientRect().top;
		const tops = sections.map(
			({ id }) =>
				(document.getElementById(`creation-${id}`)?.getBoundingClientRect().top ?? 0) -
				top +
				page!.scrollTop
		);
		current = sections[currentSection(tops, page.scrollTop, maxScroll)]?.id ?? '';
	}
	function revealField() {
		if (!typing || !page || !focusedField) return;
		const area = page.getBoundingClientRect();
		const field = focusedField.getBoundingClientRect();
		const start = field.top - area.top - 6;
		const end = field.bottom - area.bottom + 6;
		if (start < 0 || end > 0) page.scrollTop += Math.min(start, Math.max(0, end));
	}
	$effect(() => {
		if (!page) return;
		const observer = new ResizeObserver((entries) => {
			if (entries.some(({ target }) => target === page)) revealField();
			spy();
		});
		observer.observe(page);
		for (const child of page.children) observer.observe(child);
		return () => observer.disconnect();
	});
	$effect(() => {
		if (typing) revealField();
	});

	/** Scrolls a section to the top of the page and moves focus to `target` (else its heading, or a disclosure's row, which
	 *  opens), so the next Tab lands in the section. */
	export async function jump(id: string, target?: HTMLElement | null) {
		const sectionNode = document.getElementById(`creation-${id}`);
		const entry = sections.find((candidate) => candidate.id === id);
		const scroller = page;
		if (!scroller || !sectionNode || !entry) return;
		const request = ++jumpRequest;
		current = jumping = id;
		if (entry.disclosure && !entry.disclosure.open) {
			entry.disclosure.ontoggle(true);
			await tick();
			if (page !== scroller || request !== jumpRequest) return;
		}
		const row = entry.disclosure ? document.getElementById(`creation-${id}-row`) : undefined;
		(target ?? row ?? heading(id))?.focus({ preventScroll: true });
		await scrollToTop(scroller, sectionNode);
		if (page !== scroller || request !== jumpRequest) return;
		// A target low in a long section can still be below the page; scroll-padding keeps it clear of the sticky header.
		target?.scrollIntoView({ block: 'nearest' });
		landedAt = scroller.scrollTop;
		jumping = '';
		spy();
	}

	// The panel opens with focus on its title, and Back returns it to what opened the screen. A panel that replaces another
	// on the same screen (New character's form and its run) inherits that opener instead of returning focus.
	onMount(() => {
		const screen = experience.creation;
		spy();
		// An inline creator (Try on) owns its title and its return target inside Wardrobe.
		if (!screen) return;
		screen.inspect = oninspect;
		const opener = takeScreenOpener() ?? openingTrigger();
		void tick().then(() =>
			document.getElementById('creation-title')?.focus({ preventScroll: true })
		);
		return () => {
			screen.inspect = undefined;
			holdScreenOpener(opener);
			void tick().then(() => {
				if (heldScreenOpener() !== opener) return;
				takeScreenOpener();
				if (document.getElementById('creation-title')) return;
				restoreTrigger(redrawn(opener));
				// The screen it returns to may draw its opener anew, a frame later; the same control stands in for it.
				requestAnimationFrame(() => {
					const target = redrawn(opener);
					if (visibleInViewport(target) && document.activeElement !== target)
						restoreTrigger(target);
					// Nothing to return to (an opener gone with no stand-in): the stage takes focus, as on any screen change.
					else if (!document.activeElement || document.activeElement === document.body)
						document
							.querySelector<HTMLElement>('.world-stage, .selection-world')
							?.focus({ preventScroll: true });
				});
			});
		};
	});
</script>

<svelte:window
	onpointerup={releaseIndex}
	onpointercancel={releaseIndex}
	onblur={() => (indexPointer = null)}
/>

{#snippet indexRow()}
	{#if !focus && !typing}<SectionIndex {sections} {current} onjump={(id) => void jump(id)} />{/if}
{/snippet}

{#if gate}
	<div class="creation-page creation-gate">{@render gate()}</div>
	{@render footer?.()}
{:else}
	{#if !scrollIndex}{@render indexRow()}{/if}
	<div
		class={['creation-page bu-edge-fade', { typing, 'scroll-index': scrollIndex }]}
		style:--bu-fade-end={fadeEnd && !scrollIndex ? '24px' : '0px'}
		bind:this={page}
		onscroll={spy}
		onpointerdowncapture={holdIndex}
		onfocusin={(event) => {
			if (event.target instanceof HTMLTextAreaElement) focusedField = event.target;
		}}
		onfocusout={(event) => {
			if (event.target === focusedField) focusedField = undefined;
		}}
		{@attach stickyFade({ inside: 6, outside: 10 })}
	>
		{#if scrollIndex}{@render indexRow()}{/if}
		{#each sections as entry, index (entry.id)}
			<section
				id="creation-{entry.id}"
				class="creation-section"
				aria-labelledby="creation-{entry.id}-title"
				hidden={!!focus && entry.id !== focus}
			>
				{#if entry.disclosure}
					<!-- One row: the section's name and a summary of its values; it opens in place. -->
					<header class="creation-section-head bu-section-head">
						<h2 id="creation-{entry.id}-title" class="creation-disclosure">
							<button
								id="creation-{entry.id}-row"
								class="bu-action"
								data-variant="disclosure"
								type="button"
								data-trail="creation.disclosure"
								aria-expanded={entry.disclosure.open}
								aria-controls="creation-{entry.id}-body"
								onclick={() => entry.disclosure?.ontoggle(!entry.disclosure.open)}
								><span class="bu-disclosure-title">{entry.label}</span>{#if entry.value}<span
										class="bu-disclosure-summary">{entry.value}</span
									>{/if}<ChevronDown aria-hidden="true" /></button
							>
						</h2>
					</header>
					<div
						id="creation-{entry.id}-body"
						class="creation-section-body"
						hidden={!entry.disclosure.open}
					>
						{#if entry.disclosure.open}{@render section(entry.id)}{/if}
					</div>
				{:else}
					<!-- The first section sits directly under its own name in the index, so a header there would repeat it. -->
					<header class={['creation-section-head', index && 'bu-section-head']}>
						<h2
							id="creation-{entry.id}-title"
							class={index ? 'bu-section-title' : 'bu-sr'}
							tabindex="-1"
						>
							{entry.label}
						</h2>
						{#if index && entry.value}<span class="creation-section-value">{entry.value}</span>{/if}
					</header>
					<div class="creation-section-body">{@render section(entry.id)}</div>
				{/if}
			</section>
		{/each}
	</div>
	{@render footer?.()}
{/if}

<style>
	/* One page: no spacer after the last section. Focus never lands under a sticky header. */
	.creation-page {
		flex: 1;
		min-height: 0;
		container-type: inline-size;
		overflow: auto;
		overscroll-behavior: contain;
		scroll-padding-top: 52px;
		padding: 8px 6px 8px 5px;
		scrollbar-width: thin;
	}
	.creation-gate {
		display: grid;
		align-content: start;
		gap: 12px;
		padding-bottom: var(--panel-bottom);
	}
	.creation-page.typing,
	.creation-page.scroll-index {
		scroll-padding-top: 6px;
	}
	.scroll-index .creation-section-head {
		position: static;
	}
	.creation-gate:not(:last-child) {
		padding-bottom: 8px;
	}
	.creation-section + .creation-section {
		margin-top: 16px;
	}
	.creation-section[hidden] {
		display: none;
	}
	.creation-section-head:not(.bu-section-head) {
		display: contents;
	}
	.creation-section-value {
		flex: 0 1 auto;
		min-width: 0;
		overflow: hidden;
		color: var(--bu-muted);
		font-size: 14px;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.creation-disclosure {
		flex: 1;
		min-width: 0;
		margin: 0;
		font: inherit;
	}
	.creation-disclosure > button {
		min-height: 44px;
		padding-inline: 4px;
		font-size: 14px;
	}
	/* One column as wide as the panel: a scrolling strip inside never widens the page. */
	.creation-section-body {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 12px;
		padding-top: 8px;
	}
	.creation-section-body[hidden] {
		display: none;
	}
</style>
