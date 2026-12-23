<script lang="ts">
	// One of Studio's notices: its message, action and Report. Toast.svelte places them.
	import { Notice, Ring } from '@shilo/bronze-ui/svelte';
	import { displayNestedMessage } from './nestedMessage.ts';
	import ReportButton from './ReportButton.svelte';
	import type { Toast } from './state.svelte.ts';

	const {
		toast,
		onactivate,
		ondismiss
	}: { toast: Toast; onactivate: () => void; ondismiss: () => void } = $props();
	const id = $props.id();
	let text = $state<HTMLElement>();
	$effect(() => {
		void toast;
		// Notice names its whole-surface button after all of its content, which would include "Report this problem".
		// Name it after the title and message alone.
		const notice = text?.closest('.bu-notice');
		// On a short screen the notices scroll: show the newest.
		notice?.scrollIntoView({ block: 'nearest' });
		const surface = notice?.querySelector('.bu-notice-activate');
		if (!surface) return;
		const title = notice?.querySelector('.bu-notice-content > strong');
		if (title) title.id = `${id}-title`;
		surface.setAttribute(
			'aria-labelledby',
			[title && title.id, `${id}-message`].filter(Boolean).join(' ')
		);
	});
</script>

{#snippet pendingIndicator()}<Ring />{/snippet}

<Notice
	class="bu-toast studio-toast"
	title={toast.title ? displayNestedMessage(toast.title) : undefined}
	tone={toast.tone}
	indicator={toast.pending ? pendingIndicator : undefined}
	live
	onactivate={toast.actionLabel ? undefined : onactivate}
	{ondismiss}
>
	<span id="{id}-message" bind:this={text}
		>{Array.isArray(toast.text)
			? toast.text.map(displayNestedMessage).join(' ')
			: displayNestedMessage(toast.text)}</span
	>
	{#if toast.actionLabel || toast.problem}
		<div class="toast-actions">
			{#if toast.actionLabel}
				<button
					type="button"
					class="bu-action btn sm"
					data-variant="outline"
					data-trail="toast.action"
					onclick={onactivate}>{displayNestedMessage(toast.actionLabel)}</button
				>
			{/if}
			{#if toast.problem}<ReportButton {...toast.problem} outlined />{/if}
		</div>
	{/if}
</Notice>

<style>
	.toast-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		margin-block-start: 6px;
	}
</style>
