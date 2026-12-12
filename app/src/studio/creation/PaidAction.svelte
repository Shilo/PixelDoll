<script lang="ts">
	// A creation panel's pinned footer, a receipt: the recap of what the action commits (each value jumps to its control),
	// a note line (the blocker, else the price or what is free and not included) that stays one live region whose text
	// changes, and the primary button naming the result and its estimate. A blocked button stays pressable and moves focus
	// to the field that blocks it. Short panels draw a compact receipt: the blocker or recap, any actionable warning and the button.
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
		scope = [],
		busy = false,
		retry,
		compact,
		onpress,
		onblocked
	}: {
		/** Words before the recap saying what its values are (New character's "Hard to change later:"). Visually hidden on a
		 *  compact receipt, and still read there when a blocker takes the recap's place. */
		lead?: string;
		recap: readonly { text: string; onclick: () => void }[];
		/** The note when nothing blocks: the price, or that it is free, and what is not included. */
		note: Snippet;
		/** Failures to report, above the receipt. */
		alerts?: Snippet;
		/** What must change before the action can run. */
		blocker?: string;
		/** A consequence the user can accept by pressing the action. */
		caution?: string;
		label: string;
		/** Shown on the button; the note says it for assistive technology, so the button's name stays the result. */
		estimate?: string;
		/** The estimate as the button's description reads it ("Estimated ~1 gen"); the shown estimate by default. */
		estimateLabel?: string;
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
		scopeId = `${noteId}-scope`,
		cautionId = `${noteId}-caution`;
</script>

{#snippet compactScope()}
	{#each scope as part (part)}<span aria-hidden="true">{' · '}{part}</span>{/each}
{/snippet}

<div class="creation-foot" class:compact>
	{@render alerts?.()}
	{#if compact && blocker}
		<!-- The note (visually hidden here) announces it. -->
		<p class="creation-blocker" aria-hidden="true">
			{blocker}{@render compactScope()}
		</p>
		<!-- What the action commits stays readable while the blocker takes its row. -->
		{#if lead}<p class="bu-sr">{lead} {formatList(recap.map(({ text }) => text))}</p>{/if}
	{:else}
		<p class="creation-recap">
			{#if lead}<span class="creation-lead">{lead}</span
				>{/if}{#each recap as value, index (value.text)}{#if index}<span aria-hidden="true">
						·
					</span>{/if}<button
					class="bu-action"
					data-variant="value"
					type="button"
					data-trail="creation.recap"
					onclick={value.onclick}>{value.text}</button
				>{/each}{#if compact}{@render compactScope()}{/if}
		</p>
	{/if}
	{#if caution}
		<p class="creation-note" class:bu-sr={compact && !!blocker} id={cautionId}>{caution}</p>
	{/if}
	<!-- A compact receipt shows the scope on its one row (above); this copy is the button's description. -->
	{#if scope.length}
		<p class="creation-scope" class:bu-sr={compact} id={scopeId}>
			{#each scope as part, index (part)}{#if index}<span aria-hidden="true">{' · '}</span
					>{/if}<span>{part}</span>{/each}
		</p>
	{/if}
	<p class="creation-note" class:bu-sr={compact} id={noteId} role="status">
		{#if blocker}{blocker}{:else}{@render note()}{/if}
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
				scope.length && scopeId,
				caution && cautionId,
				noteId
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
		gap: 0 4px;
		min-width: 0;
		font-size: 14px;
	}
	.creation-lead {
		color: var(--bu-muted);
	}
	.creation-recap > button {
		overflow-wrap: anywhere;
		text-align: start;
	}
	.creation-note,
	.creation-blocker,
	.creation-scope {
		color: var(--bu-muted);
		font-size: 14px;
		overflow-wrap: anywhere;
	}
	.creation-note > :global(:is(span, strong)) {
		display: block;
	}
	.creation-action {
		width: 100%;
		min-height: 44px;
		white-space: normal;
	}
	.compact {
		gap: 4px;
		padding-top: 2px;
	}
</style>
