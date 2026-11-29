<script lang="ts">
	import { formatNumber, t } from 'svelte-whisper';
	import { app } from '../lib/app.svelte.ts';
	import { trialMayUseUsd } from '../lib/pixellab/plans.ts';

	// The priced submit row under an item picker, with an optional way to leave without spending.
	let {
		count,
		name,
		replace,
		gens,
		disabled,
		onsubmit,
		dismiss,
		note
	}: {
		/** Items chosen. */
		count: number;
		name?: string;
		/** The chosen items replace their frames on this move (Fit again), named instead of Add. */
		replace?: string;
		/** Their combined estimate. */
		gens: number;
		disabled: boolean;
		onsubmit: () => void;
		dismiss?: { label: string; disabled?: boolean; onclick: () => void };
		/** Said before anything is charged, such as items that wait for a review. */
		note?: string;
	} = $props();
	const fundingNoteId = $props.id();
	const mayUseUsd = $derived(gens > 0 && trialMayUseUsd(app.balance));
</script>

<div class="checkpoint-footer">
	{#if note}<p class="muted small footer-note">{note}</p>{/if}
	{#if mayUseUsd}<p class="muted small footer-note" id={fundingNoteId}>
			{t('tierNotice.usdFunding')}
		</p>{/if}
	<div class="checkpoint-actions">
		{#if dismiss}<button
				class="bu-action btn checkpoint-dismiss"
				data-variant="quiet"
				disabled={dismiss.disabled}
				data-trail="itemGeneration.dismiss"
				onclick={dismiss.onclick}>{dismiss.label}</button
			>{/if}
		<button
			class="bu-action btn primary checkpoint-primary"
			data-variant="primary"
			{disabled}
			aria-describedby={mayUseUsd ? fundingNoteId : undefined}
			data-trail="itemGeneration.submit"
			onclick={onsubmit}
		>
			{count
				? replace
					? t('itemGeneration.replaceOn', { move: replace })
					: name
						? t('itemGeneration.addNamed', { name })
						: t('moveSheet.checkpoint.animateCount', { count, n: formatNumber(count) })
				: t('moveSheet.checkpoint.titleItems')}
			{#if count}<span class="cost" aria-live="polite">
					{t('moves.estimate', { gens: formatNumber(gens) })}
				</span>{/if}
		</button>
	</div>
</div>

<style>
	.checkpoint-footer {
		width: 100%;
	}
	.footer-note {
		margin: 0 0 8px;
	}
	.checkpoint-actions {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		flex-wrap: wrap;
		gap: 6px 12px;
		width: 100%;
	}
	/* Leaving sits on the left, apart from the price and the paid action. */
	.checkpoint-dismiss {
		margin-inline-end: auto;
	}
	.checkpoint-actions button {
		min-block-size: 44px;
		max-inline-size: 100%;
		white-space: normal;
		overflow-wrap: anywhere;
	}
	:global(dialog.sheet.bottom) .checkpoint-actions .btn.checkpoint-primary {
		width: auto;
	}
</style>
