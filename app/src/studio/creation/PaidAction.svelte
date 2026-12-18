<script lang="ts">
	// Shortcuts and purchase scope share a row with the priced action when they fit. On short panels a blocker
	// takes the shortcuts' place. Pressing the blocked action moves focus to the field that needs attention.
	import type { Snippet } from 'svelte';
	import { t } from 'whisper-i18n/svelte';
	import { formatList } from '../displayDirectionProblem.ts';
	let {
		lead,
		recap,
		note,
		alerts,
		blocker,
		caution,
		alertId,
		label,
		estimate,
		estimateLabel = estimate,
		estimateDetailId,
		scope = [],
		busy = false,
		retry,
		compact,
		onpress,
		onblocked
	}: {
		/** Screen reader introduction to the recap, including when a blocker takes its place. */
		lead?: string;
		recap: readonly { text: string; onclick: () => void }[];
		/** Additional charges or status that need attention when nothing blocks. */
		note?: Snippet;
		/** Failures to report, above the receipt. */
		alerts?: Snippet;
		/** What must change before the action can run. */
		blocker?: string;
		/** A consequence the user can accept by pressing the action. */
		caution?: string;
		/** The notice in `alerts` about such a consequence, when it carries its own way out: part of the button's description. */
		alertId?: string;
		label: string;
		/** Shown on the button and included in its accessible description. */
		estimate?: string;
		/** The estimate as the button's description reads it ("Estimated ~1 gen"); the shown estimate by default. */
		estimateLabel?: string;
		/** Visible breakdown beside the choice that affects the estimate. */
		estimateDetailId?: string;
		/** What the price buys (a model other than the default, what is drawn): shown beside the button on every receipt,
		 *  blocked or compact, and part of the button's description. */
		scope?: readonly string[];
		/** The action is running or waiting for its price: the button does nothing. */
		busy?: boolean;
		/** The price could not be checked: Try again replaces the button. */
		retry?: () => void;
		compact: boolean;
		/** Omit inside a form to use its native submit and validation. */
		onpress?: () => void;
		onblocked: () => void;
	} = $props();
	const noteId = $props.id();
	const estimateId = `${noteId}-estimate`,
		recapId = `${noteId}-recap`,
		cautionId = `${noteId}-caution`;
</script>

<div class={['creation-foot', { compact }]}>
	{@render alerts?.()}
	<div class="creation-purchase">
		<div class={['creation-summary', { warned: !!caution }]}>
			<p class="creation-recap" id={recapId}>
				{#if compact && blocker}
					{#if lead}<span class="bu-sr">{lead} {formatList(recap.map(({ text }) => text))}</span
						>{/if}
				{:else}
					{#if lead}<span class="bu-sr">{lead}</span>{/if}
					<!-- User-defined slot names can match another shortcut or scope label. -->
					{#each recap as value, index (index)}
						<button
							class="bu-action"
							data-variant="value"
							type="button"
							data-trail="creation.recap"
							onclick={value.onclick}>{value.text}</button
						>
					{/each}
				{/if}
				{#each scope as part, index (index)}
					<span class="creation-scope">{part}</span>
				{/each}
			</p>
			{#if caution}
				<p class="creation-note" id={cautionId}>{caution}</p>
			{/if}
			<p class="creation-note" id={noteId} role="status">
				{#if blocker}{blocker}{:else}{@render note?.()}{/if}
			</p>
		</div>
		{#if retry}
			<button
				class="bu-btn creation-action"
				data-variant="outline"
				type="button"
				data-trail="creation.retryPrice"
				onclick={retry}>{t('common.tryAgain')}</button
			>
		{:else}
			<button
				class="bu-btn creation-action"
				data-variant="primary"
				type={onpress ? 'button' : 'submit'}
				data-trail="creation.action"
				aria-disabled={busy || !!blocker}
				aria-describedby={[
					estimate && estimateId,
					recapId,
					caution && cautionId,
					alertId,
					noteId,
					estimateDetailId
				]
					.filter(Boolean)
					.join(' ')}
				onclick={(event) => {
					if (blocker || busy) event.preventDefault();
					if (blocker) onblocked();
					else if (!busy) onpress?.();
				}}
				>{label}{#if estimate}<span class="creation-estimate" aria-hidden="true">
						· {estimate}</span
					>{/if}</button
			>
			<!-- The cost is the button's description, so assistive tech announces it before paying. -->
			{#if estimate}<span class="bu-sr" id={estimateId}>{estimateLabel}</span>{/if}
		{/if}
	</div>
</div>

<style>
	.creation-foot {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		flex: none;
		gap: 4px;
		padding: 4px 5px var(--panel-bottom);
	}
	.creation-purchase {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 12px;
	}
	/* Keep choices and the hint together when the action wraps below them. */
	.creation-summary,
	.creation-recap {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0 8px;
	}
	.creation-summary {
		/* Reserve the same space with or without a hint so the action stays put. */
		flex: 9 1 10em;
		max-width: 100%;
	}
	/* Long sets of shortcuts need room for two columns beside the action. */
	.creation-summary:where(:has(.creation-recap > button:nth-of-type(3))) {
		flex-basis: 14em;
	}
	/* Give alerts, consent and additional charges the full width above the action. */
	.creation-purchase:not(:first-child) .creation-summary,
	.creation-summary.warned,
	.creation-summary:has(.creation-note > :global(*)) {
		flex-basis: 100%;
	}
	.creation-recap > button {
		overflow-wrap: anywhere;
		text-align: start;
	}
	.creation-note,
	.creation-recap {
		margin: 0;
		width: max-content;
		max-width: 100%;
		color: var(--bu-muted);
		font-size: 14px;
		overflow-wrap: anywhere;
	}
	.creation-recap {
		width: fit-content;
	}
	/* Keep the live region mounted without reserving space between updates. */
	.creation-note:empty,
	.creation-recap:empty {
		position: absolute;
	}
	.creation-note > :global(:is(span, strong)) {
		display: block;
	}
	.creation-action {
		/* Bronze extends shortcut hit areas on touch. Keep the whole action above them. */
		z-index: 1;
		/* The pinned receipt grows upward: a summary that gains or loses a line leaves the action where it was. */
		align-self: flex-end;
		flex: 1 1 max-content;
		flex-wrap: wrap;
		min-width: min(100%, 12em);
		min-height: 44px;
		gap: 0.25em;
		white-space: normal;
		overflow-wrap: anywhere;
	}
	.compact .creation-recap:has(> button) {
		column-gap: 4px;
		font-size: var(--fs-sm);
	}
	/* Bronze centers a 44px hit area on each shortcut. Don't let it intercept
	   taps on the last visible row of the scrolling form. */
	@media (pointer: coarse) {
		.creation-foot:has(.creation-recap > button) {
			padding-top: max(4px, (var(--bu-control) - 1lh) / 2);
		}
	}
</style>
