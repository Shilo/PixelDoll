<script lang="ts">
	// A section index, one scrolling page and a pinned receipt (PaidAction). The flow supplies its sections,
	// their content and its footer, or a gate in place of the sections with an optional footer.
	import { onMount, tick, type Snippet } from 'svelte';
	import { scrollToTop, stickyFade } from '@shilo/bronze-ui/svelte';
	import { experience, type CreationImport } from '../experience/state.svelte.ts';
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
	import { isSubmitShortcut } from '../submitShortcut.ts';
	let {
		oninspect,
		importShortcut,
		sections,
		section,
		footer,
		gate,
		focus,
		compact = false
	}: {
		oninspect?: () => void;
		importShortcut?: CreationImport;
		sections: readonly CreationSection[];
		section: Snippet<[string]>;
		footer?: Snippet;
		/** Shown instead of the sections. */
		gate?: Snippet;
		/** Only this section and the footer show, for typing on a short panel; the rest stay mounted, hidden. */
		focus?: string;
		compact?: boolean;
	} = $props();
	let current = $state('');
	let body = $state<HTMLElement>();
	let fields = $state<HTMLElement>();
	let room = $state(0);
	let receipt = $state(0);
	// If pinning the receipt would leave less than one choice, let the fields and
	// receipt scroll together. Keep warnings immediately before the priced button.
	const choiceHeight = 96;
	const stacked = $derived(room > 0 && receipt > 0 && room - receipt < choiceHeight);
	$effect(() => {
		const screen = experience.creation;
		if (!screen || !receipt) return;
		// Reserve the index even while typing so focusing a field cannot toggle the stage.
		screen.minimumSheet = receipt + choiceHeight + 44 + 5;
		return () => {
			screen.minimumSheet = undefined;
		};
	});
	const page = $derived(stacked ? body : fields);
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
	// Ctrl or Cmd+Enter presses the paid action only while its price is in view. When the receipt scrolls with the
	// fields and is out of view, the shortcut only brings it into view, so a held key cannot buy without the price shown.
	let receiptNode = $state<HTMLElement>();
	function revealPriceFirst(event: KeyboardEvent) {
		if (!stacked || !body || !isSubmitShortcut(event)) return;
		const action = receiptNode?.querySelector<HTMLElement>('[data-trail="creation.action"]');
		if (!action) return;
		const area = body.getBoundingClientRect();
		const box = action.getBoundingClientRect();
		if (box.top >= area.top && box.bottom <= area.bottom) return;
		event.preventDefault();
		action.scrollIntoView({ block: 'nearest' });
	}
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
		if (!page || jumping) return;
		const active = document.activeElement;
		if (!(active instanceof HTMLElement) || !page.contains(active)) return;
		const area = page.getBoundingClientRect();
		const field = active.getBoundingClientRect();
		const start = field.top - area.top - 6;
		const end = field.bottom - area.bottom + 6;
		if (start < 0 || end > 0) active.scrollIntoView({ block: 'nearest' });
		// Rotation can leave a sliver of the preceding section above the focused control.
		// Treat this as a landing until the user scrolls, just like a section link.
		const section = active.closest('.creation-section');
		if (section) {
			current = section.id.slice('creation-'.length);
			landedAt = page.scrollTop;
		}
	}
	$effect(() => {
		if (!page || !fields) return;
		const observer = new ResizeObserver((entries) => {
			if (entries.some(({ target }) => target === page)) revealField();
			spy();
		});
		observer.observe(page);
		for (const child of fields.children) observer.observe(child);
		return () => {
			observer.disconnect();
			// Switching between a pinned and scrolling receipt retires this scroll target.
			jumping = '';
			landedAt = undefined;
			jumpRequest++;
		};
	});
	$effect(() => {
		if (typing) revealField();
	});

	/** Jump to a field, an opening disclosure or the section heading. A leading choice group
	 *  has no visible heading, so go straight to its tab stop without opening a keyboard. */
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
		// When a prompt label replaces the heading, focus that visible label without
		// opening a keyboard. This also works when the whole form fits on screen.
		target ??= sectionNode.querySelector<HTMLElement>('[data-reveal-focus]');
		if (!target && entry === sections[0]) {
			target = sectionNode.querySelector<HTMLElement>(
				'[role=radiogroup] [role=radio][tabindex="0"]'
			);
		}
		(target ?? row ?? heading(id))?.focus({ preventScroll: true, focusVisible: true });
		// Focusing a field on a short panel can hide the index and resize the page before the jump.
		await tick();
		if (page !== scroller || request !== jumpRequest) return;
		await scrollToTop(scroller, sectionNode);
		if (page !== scroller || request !== jumpRequest) return;
		// A target low in a long section can still be below the page; scroll-padding keeps it clear of the sticky header.
		target?.scrollIntoView({ block: 'nearest' });
		landedAt = scroller.scrollTop;
		jumping = '';
		spy();
	}

	// An accepted purchase can replace the opener with a new entry in the returning list.
	let result: HTMLElement | null = null;
	export function returnFocusTo(target: HTMLElement | null) {
		result = target;
	}

	// The panel opens with focus on its title, and Back returns it to what opened the screen. A panel that replaces another
	// on the same screen (New character's form and its run) inherits that opener instead of returning focus.
	onMount(() => {
		const screen = experience.creation;
		spy();
		if (!screen) return;
		screen.inspect = oninspect;
		screen.importShortcut = importShortcut;
		const trigger = takeScreenOpener() ?? openingTrigger();
		void tick().then(() =>
			document.getElementById('creation-title')?.focus({ preventScroll: true })
		);
		return () => {
			screen.inspect = undefined;
			screen.importShortcut = undefined;
			const opener = result ?? trigger;
			holdScreenOpener(opener);
			void tick().then(() => {
				if (heldScreenOpener() !== opener) return;
				takeScreenOpener();
				if (document.getElementById('creation-title')) return;
				result?.scrollIntoView({ block: 'nearest' });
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

{#if gate}
	<div class="creation-page creation-gate">{@render gate()}</div>
	{@render footer?.()}
{:else}
	{#if !focus && !typing}<SectionIndex {sections} {current} onjump={(id) => void jump(id)} />{/if}
	<div
		class="creation-body"
		class:stacked
		class:creation-page={stacked}
		class:bu-edge-fade={stacked}
		style:--bu-fade-end={stacked && fadeEnd && !typing ? '8px' : '0px'}
		bind:this={body}
		bind:clientHeight={room}
		onscroll={spy}
		onkeydowncapture={revealPriceFirst}
	>
		<div
			class={['creation-fields', { 'creation-page': !stacked, 'bu-edge-fade': !stacked, compact }]}
			style:--bu-fade-end={fadeEnd && !typing ? '8px' : '0px'}
			bind:this={fields}
			onscroll={spy}
			onpointerdowncapture={holdIndex}
			onfocusin={(event) => {
				if (event.target instanceof HTMLTextAreaElement) focusedField = event.target;
			}}
			onfocusout={(event) => {
				if (event.target === focusedField) focusedField = undefined;
			}}
			{@attach stickyFade({ inside: 6, outside: 6 })}
		>
			{#each sections as entry, index (entry.id)}
				<section
					id="creation-{entry.id}"
					class="creation-section"
					aria-labelledby="creation-{entry.id}-title"
					hidden={!!focus && entry.id !== focus}
				>
					{#if entry.disclosure}
						<!-- One row: the section's name and a summary of its values; it opens in place. -->
						<header class="creation-section-head bu-section-head disclosure-head">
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
						{@const showHeading = index > 0 && !entry.hideHeading}
						<header
							class={['creation-section-head', showHeading && 'bu-section-head']}
							data-current={(showHeading && current === entry.id) || undefined}
						>
							<h2
								id="creation-{entry.id}-title"
								class={showHeading ? 'bu-section-title' : 'bu-sr'}
								tabindex="-1"
							>
								{entry.label}
							</h2>
							{#if showHeading && entry.value}<span class="creation-section-value"
									>{entry.value}</span
								>{/if}
						</header>
						<div class="creation-section-body">{@render section(entry.id)}</div>
					{/if}
				</section>
			{/each}
		</div>
		<div class="receipt" bind:this={receiptNode} bind:offsetHeight={receipt}>
			{@render footer?.()}
		</div>
	</div>
{/if}

<style>
	.creation-body:not(.stacked) {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-height: 0;
	}
	.receipt {
		flex: none;
	}
	.stacked .creation-fields {
		display: contents;
	}
	.stacked .receipt {
		margin: 4px -6px -4px -5px;
	}
	/* Keep focused controls clear of the page edges and the end fade. */
	.creation-page {
		flex: 1;
		min-height: 0;
		container-type: inline-size;
		overflow: auto;
		overscroll-behavior: contain;
		scroll-padding-block: 6px calc(var(--bu-fade-end, 0px) + 6px);
		padding: 0 6px 4px 5px;
		scrollbar-width: thin;
	}
	.creation-gate {
		display: grid;
		align-content: start;
		gap: 12px;
		padding-block: 8px var(--panel-bottom);
	}
	.creation-gate:not(:last-child) {
		padding-bottom: 8px;
	}
	/* The first row starts at the underline. Only an exposed button needs an inset
	   there; strips and suggestions already include room for focus. */
	.creation-section:first-child:has(:global(.field:first-child > .help-title:first-child)) {
		padding-top: 4px;
	}
	.creation-section + .creation-section {
		margin-top: 4px;
		padding-top: 4px;
	}
	.creation-section[hidden] {
		display: none;
	}
	.creation-section-head:not(.bu-section-head) {
		display: contents;
	}
	/* The index alone stays put on sheets and short panels. Bronze fades only under a pinned head. */
	.creation-section-head.bu-section-head {
		position: static;
		min-height: 32px;
	}
	:global(.experience:not(.phone-layout, .sheet-layout, .short-layout))
		.creation-page:not(.compact) {
		.bu-section-head {
			position: sticky;
		}
		/* Only the focused section's body needs clearance for its head (32px, or 56px for
		   the padded disclosure), the 6px fade and the focus ring. */
		&:has(.bu-section-head + .creation-section-body:focus-within) {
			scroll-padding-top: 44px;
		}
		&:has(.disclosure-head + .creation-section-body:focus-within) {
			scroll-padding-top: 68px;
		}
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
		gap: 8px;
	}
	.creation-section-body[hidden] {
		display: none;
	}
</style>
