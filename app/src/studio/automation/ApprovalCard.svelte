<script lang="ts">
	// An approval the in-app assistant's own chat raised, drawn by PixelDoll inside the transcript instead of the window
	// dialog. Only the user's press on its buttons answers it: the model never gets a way to press them, and nothing is
	// approved until the user does.
	import CircleDollarSign from '@lucide/svelte/icons/circle-dollar-sign';
	import Hand from '@lucide/svelte/icons/hand';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import { formatNumber, t } from 'whisper-i18n/svelte';
	import { displayNestedMessage } from '../../lib/i18n.ts';
	import {
		approvalAction,
		approvalRequester,
		approvalScope,
		approvalTitle,
		approvalUsd
	} from '../../desktop/ui/approvalText.ts';
	import type { Approval } from './paid/approval.ts';

	let { approval, answer }: { approval: Approval; answer: (approved: boolean) => void } = $props();

	const id = $props.id();
	let answered = $state(false);
	const app = $derived(approvalRequester(approval));
	const danger = $derived(approval.kind === 'irreversible');

	function respond(approved: boolean) {
		if (answered) return;
		answered = true;
		answer(approved);
	}
</script>

<section
	class="bu-notice approval-card"
	data-size="compact"
	data-tone={danger ? 'danger' : approval.kind ? 'neutral' : 'warning'}
	aria-labelledby="{id}-title"
	aria-describedby="{id}-facts"
>
	{#if danger}
		<TriangleAlert aria-hidden="true" />
	{:else if approval.kind}
		<Hand aria-hidden="true" />
	{:else}
		<CircleDollarSign aria-hidden="true" />
	{/if}
	<div class="bu-notice-content">
		<strong id="{id}-title">{approvalTitle(approval)}</strong>
		<div id="{id}-facts" class="facts">
			<p class="bu-muted">{t('desktop.requestFrom', { app })}</p>
			{#if approval.kind}
				<p class="purpose"><bdi>{displayNestedMessage(approval.purpose)}</bdi></p>
				<p>{approvalScope(approval)}</p>
			{:else}
				<p class="purpose">
					{#if !approval.singleUse}<span class="bu-muted">{t('desktop.purposeProvided')}</span>{/if}
					<bdi>{displayNestedMessage(approval.purpose)}</bdi>
				</p>
				{#each approval.details ?? [] as detail (detail)}
					<p>{displayNestedMessage(detail)}</p>
				{/each}
				{#if !approval.singleUse}<p>{t('desktop.budgetScope', { app })}</p>{/if}
				{#if approval.carried}
					<p>{t('desktop.budgetCarried', { app, gens: formatNumber(approval.carried) })}</p>
				{/if}
				{#if approval.usd !== undefined}
					<p class="bu-number">{approvalUsd(approval.usd, approval.usdBasis)}</p>
				{/if}
			{/if}
		</div>
		<div class="bu-actions">
			<button
				type="button"
				class="bu-btn"
				data-variant="outline"
				disabled={answered}
				onclick={() => respond(false)}
			>
				{t('desktop.assistantDecline')}
			</button>
			<button
				type="button"
				class="bu-btn"
				data-variant={danger ? 'danger' : 'primary'}
				disabled={answered}
				onclick={() => respond(true)}
			>
				{approvalAction(approval)}
			</button>
		</div>
	</div>
</section>

<style>
	.approval-card {
		max-inline-size: 36rem;
	}
	.facts {
		display: grid;
		gap: var(--bu-space-1);
		margin-block: var(--bu-space-1) var(--bu-space-3);
	}
	.facts p {
		margin: 0;
	}
	.purpose bdi {
		display: block;
	}
	.bu-actions {
		justify-content: flex-end;
	}
	.bu-actions button {
		min-block-size: 44px;
	}
</style>
