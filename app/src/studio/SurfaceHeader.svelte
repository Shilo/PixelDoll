<script lang="ts">
	// The one header for sheets and popover panels (docs/design/2026-11-21-app-bars/plan.md): Back only at the start
	// and only inside an inner pane, the centered title, icon tools, then the X at the end.
	import type { Component, Snippet } from 'svelte';
	import BackButton from './BackButton.svelte';
	import CloseButton from './CloseButton.svelte';
	let {
		title,
		titleId,
		heading,
		tools,
		end,
		back,
		backTo,
		opener,
		titleAtStart = false,
		exitNote,
		onclose,
		locked = false,
		titleElement = $bindable()
	}: {
		title: string;
		titleId: string;
		/** Inline content beside the title, such as a Name field or a page title. */
		heading?: Snippet;
		/** Icon buttons just before the X. */
		tools?: Snippet;
		/** Replaces the X: a full-window screen ends with the app's Full screen and More instead. */
		end?: Snippet;
		back?: () => void;
		backTo?: string;
		/** A compact opener can sit beside Back and drops its label when the header runs out of room. */
		opener?: {
			label: string;
			icon: Component;
			onclick?: () => void;
			compact?: boolean;
			/** A menu of choices instead of one page, rendered with the id its trigger targets. */
			menu?: Snippet<[string]>;
		};
		/** A full-window screen names itself beside Back, as the top bar names the open character. */
		titleAtStart?: boolean;
		/** The id of a note about what leaving does, read with the exit control (Back on a screen, else the X). */
		exitNote?: string;
		onclose?: () => void;
		/** An atomic save is running: Back and the X wait for it. */
		locked?: boolean;
		titleElement?: HTMLHeadingElement;
	} = $props();

	let backButton = $state<HTMLButtonElement>();
	const menuId = $props.id();

	function fitOpenerLabel(button: HTMLButtonElement, backControl?: HTMLButtonElement) {
		const start = button.parentElement!;
		const label = button.querySelector('.surface-back-label')!;
		const fits = () => {
			const available = start.getBoundingClientRect();
			const openerBounds = button.getBoundingClientRect();
			return openerBounds.left >= available.left && openerBounds.right <= available.right;
		};
		const fit = () => {
			// Measure against the header track with Back at its full width. Collapse Import first.
			backControl?.removeAttribute('data-icon-only');
			button.removeAttribute('data-icon-only');
			if (fits()) return;
			button.setAttribute('data-icon-only', '');
			if (!fits()) backControl?.setAttribute('data-icon-only', '');
		};
		const resize = new ResizeObserver(fit);
		resize.observe(start);
		resize.observe(label);
		if (backControl) resize.observe(backControl);
		fit();
		return () => {
			resize.disconnect();
			backControl?.removeAttribute('data-icon-only');
		};
	}
</script>

{#snippet titleHeading()}
	<h2 id={titleId} class="sheet-title" tabindex="-1" bind:this={titleElement}>{title}</h2>
{/snippet}

<header class={['sheet-head', back && opener?.compact && 'sheet-head-paired']}>
	<div class="sheet-start">
		{#if back}<BackButton
				bind:ref={backButton}
				onclick={back}
				to={backTo}
				disabled={locked}
				describedBy={end ? exitNote : undefined}
			/>
		{/if}
		{#if opener && (!back || opener.compact)}<button
				type="button"
				class="bu-action btn plain surface-back surface-opener"
				data-compact={opener.compact || undefined}
				data-variant="quiet"
				aria-label={opener.label}
				title={opener.compact ? opener.label : undefined}
				disabled={locked}
				{@attach opener.compact ? (button) => fitOpenerLabel(button, backButton) : undefined}
				onclick={opener.onclick}
				aria-haspopup={opener.menu ? 'menu' : undefined}
				popovertarget={opener.menu ? menuId : undefined}
				><opener.icon size={16} aria-hidden="true" /><span class="surface-back-label"
					>{opener.label}</span
				></button
			>{#if opener.menu}{@render opener.menu(menuId)}{/if}{/if}
		{#if titleAtStart}{@render titleHeading()}{/if}
	</div>
	<div class="sheet-heading">
		{#if !titleAtStart}{@render titleHeading()}{/if}
		{#if heading}{@render heading()}{/if}
	</div>
	<div class="sheet-end">
		{#if tools}{@render tools()}{/if}
		{#if end}{@render end()}{:else if onclose}<CloseButton
				onclick={onclose}
				disabled={locked}
				describedBy={exitNote}
			/>{/if}
	</div>
</header>
