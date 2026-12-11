<script lang="ts">
	// A creation flow's panel in the Studio's panel box: the section index, one scrolling page of sections (each after
	// the first under a sticky header with its current value; a disclosure section is one row with its value as a summary)
	// and the pinned receipt (PaidAction). Flow-agnostic: the flow supplies its sections, their content and its footer, or a
	// gate in their place when the flow cannot be used here (no index, no receipt).
	import { onMount, tick, type Snippet } from 'svelte';
	import { scrollToTop, stickyFade } from '@shilo/bronze-ui/svelte';
	import SectionIndex from './SectionIndex.svelte';
	import { currentSection, scrolledToEnd, type CreationSection } from './creationPanel.ts';
	import { openingTrigger, restoreTrigger } from '../experience/focus.ts';
	import { ChevronDown } from '../icons.ts';
	let {
		sections,
		section,
		footer,
		gate
	}: {
		sections: readonly CreationSection[];
		section: Snippet<[string]>;
		footer?: Snippet;
		/** Shown instead of the sections and footer. */
		gate?: Snippet;
	} = $props();
	let page = $state<HTMLElement>();
	let current = $state('');
	let fadeEnd = $state(false);
	// While a jump scrolls, the index already shows its target, rather than every section the scroll passes.
	let jumping = '';
	const heading = (id: string) => document.getElementById(`creation-${id}-title`);

	function spy() {
		if (!page || gate) return;
		const maxScroll = page.scrollHeight - page.clientHeight;
		fadeEnd = maxScroll > 2 && !scrolledToEnd(page.scrollTop, maxScroll);
		if (jumping) return;
		const top = page.getBoundingClientRect().top;
		const tops = sections.map(
			({ id }) =>
				(document.getElementById(`creation-${id}`)?.getBoundingClientRect().top ?? 0) -
				top +
				page!.scrollTop
		);
		current = sections[currentSection(tops, page.scrollTop, maxScroll)]?.id ?? '';
	}
	$effect(() => {
		if (!page) return;
		const observer = new ResizeObserver(spy);
		observer.observe(page);
		for (const child of page.children) observer.observe(child);
		return () => observer.disconnect();
	});

	/** Scrolls a section to the top of the page and moves focus to `target` (else its heading, or a disclosure's row, which
	 *  opens), so the next Tab lands in the section. */
	export async function jump(id: string, target?: HTMLElement | null) {
		const sectionNode = document.getElementById(`creation-${id}`);
		const entry = sections.find((candidate) => candidate.id === id);
		if (!page || !sectionNode || !entry) return;
		current = jumping = id;
		if (entry.disclosure && !entry.disclosure.open) {
			entry.disclosure.ontoggle(true);
			await tick();
		}
		const row = entry.disclosure ? document.getElementById(`creation-${id}-row`) : undefined;
		(target ?? row ?? heading(id))?.focus({ preventScroll: true });
		await scrollToTop(page, sectionNode);
		jumping = '';
		// A page too short to scroll keeps the pressed entry current.
		if (page.scrollHeight - page.clientHeight > 2) spy();
	}

	// The panel opens with focus on its title, and Back returns it to what opened the screen.
	onMount(() => {
		const opener = openingTrigger();
		void tick().then(() =>
			document.getElementById('creation-title')?.focus({ preventScroll: true })
		);
		spy();
		return () => void tick().then(() => restoreTrigger(opener));
	});
</script>

{#if gate}
	<div class="creation-page creation-gate">{@render gate()}</div>
{:else}
	<SectionIndex {sections} {current} onjump={(id) => void jump(id)} />
	<div
		class="creation-page bu-edge-fade"
		style:--bu-fade-end={fadeEnd ? '24px' : '0px'}
		bind:this={page}
		onscroll={spy}
		{@attach stickyFade({ inside: 6, outside: 10 })}
	>
		{#each sections as entry, index (entry.id)}
			<section
				id="creation-{entry.id}"
				class="creation-section"
				aria-labelledby="creation-{entry.id}-title"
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
	.creation-section + .creation-section {
		margin-top: 28px;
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
