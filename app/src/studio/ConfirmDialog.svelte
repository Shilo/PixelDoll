<script lang="ts">
	// A short alert that confirms one destructive action: a question, at most a line or two of consequence, Cancel and
	// the action. It stays centered at every size, unlike sheets, and Cancel takes focus so Enter never destroys.
	import type { Snippet } from 'svelte';
	import { t } from 'whisper-i18n/svelte';
	import { Download, TriangleAlert } from './icons.ts';
	import { downloadCharacterZip } from './download.svelte.ts';
	import { backdropDismiss } from './backdropDismiss.ts';
	import { claimSheetExit } from './sheetExit.ts';
	import { holdEdge } from './holdEdge.ts';
	let {
		title,
		action,
		busyAction = action,
		cancel,
		busy = false,
		problem = '',
		problemAction,
		blocked = false,
		backup,
		actionButton,
		stayOnTop = false,
		onconfirm,
		oncancel,
		children
	}: {
		title: string;
		/** The destructive button's label. */
		action: string;
		/** Its label while the action runs. */
		busyAction?: string;
		cancel?: string;
		busy?: boolean;
		/** Why the action failed or cannot run now. */
		problem?: string;
		problemAction?: Snippet;
		/** The action cannot run now (problem says why). */
		blocked?: boolean;
		/** The character whose saved artwork the action changes in place: offers its ZIP first, since Undo ends with the
		 *  page. */
		backup?: string;
		actionButton?: Snippet<[label: string, disabled: boolean, activate: () => void]>;
		/** Stays above dialogs that open after it, such as the progress sheet of the request it holds back. */
		stayOnTop?: boolean;
		onconfirm: () => void;
		oncancel: () => void;
		children?: Snippet;
	} = $props();
	const id = $props.id();
	let dialog: HTMLDialogElement;
	let keep: HTMLButtonElement;
	let heading: HTMLHeadingElement;
	let text: HTMLDivElement;
	function dismiss() {
		if (!busy) oncancel();
	}
	// Browser Back answers the alert first, with its safe choice.
	$effect(() => claimSheetExit({ alert: true, close: dismiss }));
	$effect(() => {
		const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		dialog.showModal();
		// An alert longer than the screen opens at its question with focus there, so its body is read before its buttons;
		// a short one focuses the safe choice. showModal itself may already have scrolled to a control.
		dialog.scrollTop = text.scrollTop = 0;
		if (text.scrollHeight > text.clientHeight || dialog.scrollHeight > dialog.clientHeight)
			heading.focus({ preventScroll: true });
		else keep.focus();
		const release = holdEdge(dialog, 'bottom');
		return () => {
			release();
			dialog.close();
			// Focus left on a dialog itself (the sheet under the alert) has no control yet, so it returns to the opener.
			const active = document.activeElement;
			if (
				opener?.isConnected &&
				(active instanceof HTMLDialogElement || !active?.closest('dialog[open]'))
			)
				opener.focus({ preventScroll: true });
		};
	});
	// A focused control that is disabled or removed drops focus on the page behind: the safe choice takes it back.
	$effect(() => {
		void [blocked, problem, problemAction];
		if (busy) return;
		const active = document.activeElement;
		if (active === document.body || (dialog.contains(active) && active?.matches(':disabled')))
			keep.focus({ preventScroll: true });
	});
	// A modal opened later goes above this one in the top layer and makes it inert, so it is shown again on top.
	$effect(() => {
		if (!stayOnTop) return;
		const observer = new MutationObserver((changes) => {
			const later = changes.some(
				({ target }) =>
					target !== dialog &&
					target instanceof HTMLDialogElement &&
					target.open &&
					!dialog.contains(target)
			);
			if (!later || !dialog.open) return;
			const focused = dialog.contains(document.activeElement)
				? (document.activeElement as HTMLElement)
				: keep;
			dialog.close();
			dialog.showModal();
			focused.focus({ preventScroll: true });
		});
		observer.observe(document.body, { attributeFilter: ['open'], subtree: true });
		return () => observer.disconnect();
	});
</script>

<!-- Keys stay with the alert: Escape cancels it here, never also leaving the screen behind it. While busy, closedby
     keeps Chromium from closing it on a repeated Escape, which skips oncancel once focus has left the alert. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<dialog
	bind:this={dialog}
	use:backdropDismiss={dismiss}
	class="confirm-dialog bu-dialog-surface"
	closedby={busy ? 'none' : undefined}
	role="alertdialog"
	aria-labelledby="{id}-title"
	aria-describedby={children ? `${id}-body` : undefined}
	onkeydown={(e) => e.stopPropagation()}
	oncancel={(e) => {
		e.preventDefault();
		dismiss();
	}}
>
	<div class="confirm-text" bind:this={text}>
		<h2 id="{id}-title" bind:this={heading} tabindex="-1">{title}</h2>
		{#if children}<div id="{id}-body" class="confirm-body">{@render children()}</div>{/if}
	</div>
	<!-- A notice that appears pushes only what is above it, so whatever is always there comes after it. -->
	{#if problem}<p class="bu-notice" data-size="compact" data-tone="warning" role="alert">
			<TriangleAlert size={16} aria-hidden="true" /><span>{problem}</span>
		</p>{/if}
	{#if problemAction}<div class="problem-action">{@render problemAction()}</div>{/if}
	{#if backup}<button
			class="bu-action backup"
			data-variant="quiet"
			type="button"
			data-trail="confirm.backup"
			disabled={busy}
			onclick={() => void downloadCharacterZip(backup)}
			><Download size={16} aria-hidden="true" />{t('directionsSheet.downloadBackup')}</button
		>{/if}
	<div class="confirm-actions">
		<button
			bind:this={keep}
			class="bu-btn"
			data-trail="confirm.cancel"
			disabled={busy}
			onclick={oncancel}>{cancel ?? t('common.cancel')}</button
		>
		{#if actionButton}
			{@render actionButton(busy ? busyAction : action, busy || blocked, onconfirm)}
		{:else}
			<button
				class="bu-btn"
				data-variant="danger"
				data-trail="confirm.accept"
				disabled={busy || blocked}
				onclick={onconfirm}>{busy ? busyAction : action}</button
			>
		{/if}
	</div>
</dialog>

<style>
	.confirm-dialog {
		width: min(340px, calc(100vw - 32px));
		max-height: calc(100dvh - 32px);
		margin: auto;
		padding: 20px;
		overflow: auto;
		text-align: center;
	}
	.confirm-dialog[open] {
		display: flex;
		flex-direction: column;
	}
	.confirm-dialog > * {
		flex: none;
	}
	/* The text gives up its room first and scrolls, down to the question's first line. It reaches the dialog's edges, so
	   its scrollbar sits there and focus rings are not cut. */
	.confirm-dialog > .confirm-text {
		flex: 0 1 auto;
		min-height: 53px;
		margin: -20px -20px -4px;
		padding: 20px 20px 4px;
		overflow: auto;
	}
	.confirm-dialog::backdrop {
		background: var(--bu-scrim);
	}
	/* Focused only so a long alert is read from its question; it is not a control. */
	h2:focus {
		outline: none;
	}
	h2 {
		margin: 0 0 8px;
		font-size: 18px;
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.confirm-body {
		color: var(--bu-muted);
		font-size: 14px;
	}
	.confirm-body :global(p) {
		margin: 0;
	}
	.bu-notice {
		margin: 12px 0 0;
		text-align: left;
	}
	.backup {
		margin: 12px auto 0;
	}
	.problem-action {
		margin-top: 8px;
	}
	/* The safe choice first, the named action last, as in every sheet footer; labels too long to share a row stack
	   in the same order. */
	.confirm-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 20px;
	}
	.confirm-actions > :global(*) {
		flex: 1 1 calc(50% - 4px);
	}
	.confirm-actions :global(button) {
		min-height: 44px;
		height: auto;
		white-space: normal;
	}
</style>
