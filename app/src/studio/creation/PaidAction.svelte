<script lang="ts">
	// One wrapping row of shortcuts and purchase scope above the priced action. On short panels a blocker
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
	<p class="creation-recap" id={recapId}>
		{#if compact && blocker}
			<!-- The persistent status region announces the blocker. -->
			<span aria-hidden="true">{blocker}</span>
			{#if lead}<span class="bu-sr">{lead} {formatList(recap.map(({ text }) => text))}</span>{/if}
		{:else}
			{#if lead}<span class="bu-sr">{lead}</span>{/if}
			{#each recap as value (value.text)}
				<button
					class="bu-action"
					data-variant="value"
					type="button"
					data-trail="creation.recap"
					onclick={value.onclick}>{value.text}</button
				>
			{/each}
		{/if}
		{#each scope as part (part)}
			<span class="creation-scope">{part}</span>
		{/each}
	</p>
	{#if caution}
		<p class={['creation-note', { 'bu-sr': compact && !!blocker }]} id={cautionId}>{caution}</p>
	{/if}
	<p class={['creation-note', { 'bu-sr': compact && !!blocker }]} id={noteId} role="status">
		{#if blocker}{blocker}{:else}{@render note?.()}{/if}
	</p>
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

<style>
	.creation-foot {
		display: grid;
		flex: none;
		gap: 6px;
		padding: 8px 6px var(--panel-bottom) 5px;
	}
	.creation-foot p {
		margin: 0;
	}
	/* Values wrap to a second line rather than clip. */
	.creation-recap {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0 8px;
		min-width: 0;
	}
	.creation-recap > button {
		overflow-wrap: anywhere;
		text-align: start;
	}
	.creation-note,
	.creation-recap {
		color: var(--bu-muted);
		font-size: 14px;
		overflow-wrap: anywhere;
	}
	/* Keep the live region mounted without reserving a grid row between updates. */
	.creation-note:empty {
		position: absolute;
	}
	.creation-note > :global(:is(span, strong)) {
		display: block;
	}
	.creation-action {
		width: 100%;
		min-height: 44px;
		gap: 0.25em;
		white-space: normal;
	}
	.compact .creation-recap:has(> button) {
		column-gap: 4px;
		font-size: var(--fs-sm);
	}
	.compact {
		gap: 4px;
		padding-top: 2px;
	}
</style>
