<script lang="ts">
	// Centered on desktop, bottom sheet on phones, trailing panel in phone landscape.
	// Fixed chrome (docs/design/2026-11-21-app-bars/plan.md): Back only at the start and only inside an inner pane, the
	// centered title, header tools, then the X at the end. A footer exists only for a commit, primary action last.
	import { openingTrigger, restoreTrigger } from './experience/focus.ts';
	import type { ComponentProps, Snippet } from 'svelte';
	import { t } from 'whisper-i18n/svelte';
	import { WORLDS } from './experience/config.ts';
	import { ui } from './state.svelte.ts';
	import Toast from './Toast.svelte';
	import { developerModeEnabled } from './developerMode.svelte.ts';
	import { backdropDismiss } from './backdropDismiss.ts';
	import { claimSheetExit } from './sheetExit.ts';
	import { holdEdge } from './holdEdge.ts';
	import SurfaceHeader from './SurfaceHeader.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import GlobalActions from './GlobalActions.svelte';
	import MoreMenu from './MoreMenu.svelte';
	let {
		title,
		children,
		notice,
		loading = false,
		footer,
		heading,
		tools: ownTools,
		developer,
		back,
		backDiscards = false,
		backTo: backPlace,
		opener,
		exitNote,
		onclose,
		locked = false,
		dirty = false,
		wide = false,
		screen = false,
		showScreenActions = true,
		overlay = false,
		topLayer = false,
		className = ''
	}: {
		title: string;
		children: Snippet;
		/** Messages that can come and go on their own, such as work starting in another tab. They sit between the body and
		 *  the footer and take their room from the body, so neither moves. */
		notice?: Snippet;
		/** The form is still on its way: the sheet stays centered until it is shown, then holds its place. */
		loading?: boolean;
		/** Note first, then actions with the primary last. */
		footer?: Snippet;
		/** Inline content beside the title, such as a Name field or a page title. */
		heading?: Snippet;
		/** Icon buttons just before the X. */
		tools?: Snippet;
		/** Developer-mode tools, shown before the other tools. */
		developer?: Snippet;
		/** Steps back to the previous pane; present only inside an inner pane. */
		back?: () => void;
		/** Back drops the pane's unsaved state (`dirty`), so it asks first like the X. */
		backDiscards?: boolean;
		/** A sibling page this sheet opens (Export's Settings), in Back's place at the start. */
		opener?: ComponentProps<typeof SurfaceHeader>['opener'];
		/** The id of a note about what leaving does (work that keeps running), read with the exit control. */
		exitNote?: string;
		/** The sheet Back returns to, when it is another sheet (names it "Back to …"). */
		backTo?: string;
		/** Leaves the sheet: the X, Escape, the backdrop and browser Back all ask for it. */
		onclose: () => void;
		/** An atomic save is running: no exit until it settles. */
		locked?: boolean;
		/** Leaving now would lose input, so the close request asks first. */
		dirty?: boolean;
		wide?: boolean;
		/** A full-window screen (New character): its bar matches the top bar it covers, Back at the start and Full
		 *  screen and More at the end, instead of the X. */
		screen?: boolean;
		/** False while the screen is only a placeholder: Full screen and More wait for saved work to open. */
		showScreenActions?: boolean;
		/** Overlays an existing sheet, which still owns the screen's busy state. */
		overlay?: boolean;
		/** The topmost layer (What's new over Settings or a sheet): it alone shows the notice region. */
		topLayer?: boolean;
		className?: string;
	} = $props();
	let dlg: HTMLDialogElement;
	const titleId = $props.id();
	let titleElement = $state<HTMLHeadingElement>();
	/** The exit waiting on Discard changes?. */
	let discarding = $state<(() => void) | null>(null);
	/** The backdrop is the world: dismissing there gives the keyboard back to the scene, not the opener. */
	let restoreScene = false;
	/** The footer's height, so a full-window screen's form can scroll clear of a footer floating over it. */
	let footHeight = $state(0);
	let noticeBox = $state<HTMLElement>();
	let noticeHeight = $state(0);
	/** Its form has been shown: loading again later keeps the place. */
	let shown = $state(false);
	// The native `close` event from our own unmount fires after a replacement sheet is already set; ignore it.
	let unmounting = false;
	const backName = $derived(back ? backPlace : undefined);
	function guarded(exit: () => void) {
		if (locked || discarding) return;
		if (dirty) discarding = exit;
		else exit();
	}
	const requestClose = () => guarded(onclose);
	const dismissFromBackdrop = () => {
		if (locked || discarding) return;
		restoreScene = !overlay;
		requestClose();
	};
	const goBack = $derived(back && backDiscards ? () => guarded(back) : back);
	$effect(() => {
		if (overlay) return;
		ui.sheetBusy = locked;
		return () => {
			ui.sheetBusy = false;
		};
	});
	$effect(() =>
		claimSheetExit({
			get back() {
				return goBack && !locked ? goBack : undefined;
			},
			close: requestClose
		})
	);
	$effect(() => {
		// focus goes back to what opened the sheet (a menu item -> its menu button); text sheets start in their first
		// field on fine pointers, every other sheet on its title so neither Back nor the X is the starting point
		const from = openingTrigger(),
			pop = from?.closest<HTMLElement>('[popover]');
		const opener = pop ? document.querySelector<HTMLElement>(`[popovertarget="${pop.id}"]`) : from;
		dlg.showModal();
		// A sheet that opens on another page (Import) keeps its form mounted but hidden: its fields are not a start.
		const field =
			matchMedia('(pointer: fine)').matches &&
			[
				...dlg.querySelectorAll<HTMLElement>(
					':is(.sheet-heading, .sheet-body) :is(textarea, input:is([type=text], [type=password], :not([type])))'
				)
			].find((element) => element.getClientRects().length > 0);
		if (field) field.focus();
		else titleElement?.focus({ preventScroll: true });
		return () => {
			unmounting = true;
			dlg.close();
			const scene = restoreScene
				? document.querySelector<HTMLElement>('.world-stage, .selection-world')
				: null;
			if (scene) scene.focus({ preventScroll: true });
			else restoreTrigger(opener);
		};
	});
	$effect(() => {
		if (!loading) shown = true;
	});
	$effect(() => {
		if (!shown) return;
		// A notice that is there from the start has its own room; only a later one takes the body's.
		dlg.style.setProperty('--notice-room', `${noticeBox?.offsetHeight ?? 0}px`);
		if (kind === 'center') return holdEdge(dlg, 'top');
	});
	const showDeveloper = $derived(!!developer && developerModeEnabled());
	const kind = $derived(
		ui.size === 'compact' ? 'bottom' : ui.size === 'landscape' ? 'side' : 'center'
	);
</script>

<dialog
	style:--creator-world="url('{WORLDS[ui.theme].backgrounds.creation}')"
	style:--sheet-foot-height="{footHeight}px"
	style:--notice-height="{noticeHeight}px"
	bind:this={dlg}
	class="sheet {kind} {className}"
	class:wide
	aria-labelledby={titleId}
	closedby={locked ? 'none' : undefined}
	onclose={() => {
		if (unmounting) return;
		// Chromium closes on a repeated Escape without a say from oncancel; unsaved changes still ask first.
		if (dirty) dlg.showModal();
		requestClose();
	}}
	oncancel={(e) => {
		// A file input inside fires a bubbling cancel when its picker is closed; only Escape on the dialog closes it.
		if (e.target !== e.currentTarget) return;
		e.preventDefault();
		if (e.cancelable) requestClose();
	}}
	use:backdropDismiss={dismissFromBackdrop}
>
	<SurfaceHeader
		{title}
		{titleId}
		bind:titleElement
		{heading}
		back={goBack ?? (screen ? requestClose : undefined)}
		{opener}
		titleAtStart={screen}
		{exitNote}
		backTo={backName}
		{locked}
		onclose={requestClose}
		end={screen ? (showScreenActions ? globalActions : noActions) : undefined}
	>
		{#snippet tools()}
			{#if showDeveloper}{@render developer?.()}{/if}
			{@render ownTools?.()}
		{/snippet}
	</SurfaceHeader>
	{#snippet body()}<div class="sheet-body">{@render children()}</div>{/snippet}
	{#if notice}
		<div class="sheet-main">
			{@render body()}
			<div class="sheet-notice" bind:this={noticeBox} bind:offsetHeight={noticeHeight}>
				{@render notice()}
			</div>
		</div>
	{:else}{@render body()}{/if}
	{#if footer}<footer class="sheet-foot" bind:offsetHeight={footHeight}>
			{@render footer()}
		</footer>{/if}
	{#if topLayer || (!ui.releaseOverlay && (!ui.settingsOverlay || overlay))}<Toast />{/if}
	{#if screen && showScreenActions}<MoreMenu context="creator" />{/if}
</dialog>

<!-- No X meanwhile: More would take its place under the pointer. -->
{#snippet noActions()}{/snippet}
{#snippet globalActions()}<GlobalActions />{/snippet}

{#if discarding}
	<ConfirmDialog
		title={t('common.discardChangesTitle')}
		action={t('common.discard')}
		cancel={t('common.keepEditing')}
		oncancel={() => {
			restoreScene = false;
			discarding = null;
		}}
		onconfirm={() => {
			const exit = discarding;
			discarding = null;
			exit?.();
		}}
	>
		<p>{t('common.discardChangesBody')}</p>
	</ConfirmDialog>
{/if}
