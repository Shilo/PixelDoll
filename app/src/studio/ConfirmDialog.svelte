<script lang="ts">
	// A short alert that confirms one destructive action: a question, at most a line or two of consequence, Cancel and
	// the action. The action edge stays in place as the message changes, and Cancel takes focus so Enter never destroys.
	import type { Snippet } from 'svelte';
	import { t } from 'whisper-i18n/svelte';
	import { Download, TriangleAlert } from './icons.ts';
	import { downloadCharacterZip } from './download.svelte.ts';
	import { backdropDismiss } from './backdropDismiss.ts';
	import { claimSheetExit } from './sheetExit.ts';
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
		anchor = 'actions',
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
		/** Keep controls near the question stable if the alert contains an expandable form. */
		anchor?: 'actions' | 'heading';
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
		dialog.scrollTop = 0;
		if (dialog.scrollHeight > dialog.clientHeight) heading.focus({ preventScroll: true });
		else keep.focus();
		return () => {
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
	data-anchor={anchor}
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
	<h2 id="{id}-title" bind:this={heading} tabindex="-1">{title}</h2>
	{#if children}<div id="{id}-body" class="confirm-body">{@render children()}</div>{/if}
	{#if backup}<button
			class="bu-action backup"
			data-variant="quiet"
			type="button"
			data-trail="confirm.backup"
			disabled={busy}
			onclick={() => void downloadCharacterZip(backup)}
			><Download size={16} aria-hidden="true" />{t('directionsSheet.downloadBackup')}</button
		>{/if}
	{#if problem}<p class="bu-notice" data-size="compact" data-tone="warning" role="alert">
			<TriangleAlert size={16} aria-hidden="true" /><span>{problem}</span>
		</p>{/if}
	{#if problemAction}<div class="problem-action">{@render problemAction()}</div>{/if}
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
		--confirm-inset-start: max(16px, env(safe-area-inset-top));
		--confirm-inset-end: max(24px, env(safe-area-inset-bottom));
		width: min(340px, calc(100vw - 32px));
		max-height: calc(100dvh - var(--confirm-inset-start) - var(--confirm-inset-end));
		margin: auto;
		margin-block: auto var(--confirm-inset-end);
		padding: 20px;
		overflow: auto;
		text-align: center;
	}
	.confirm-dialog[data-anchor='heading'] {
		margin-block: var(--confirm-inset-start) auto;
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
