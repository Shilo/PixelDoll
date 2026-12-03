<script lang="ts">
	import { onMount } from 'svelte';
	import { formatNumber, t } from 'svelte-whisper';
	import { refreshBalance } from '../../lib/app.svelte.ts';
	import { desktopText as text } from '../../locales/desktop/index.ts';
	import type { Approval } from '../../studio/automation/paid/approval.ts';
	import ConfirmDialog from '../../studio/ConfirmDialog.svelte';
	import PixelLabUsage from '../../studio/PixelLabUsage.svelte';
	import DailyLimitField, { formatDailyLimit, parseDailyLimit } from './DailyLimitField.svelte';

	let {
		approval,
		answer
	}: {
		approval: Approval;
		answer: (approved: boolean, dailyLimit?: number) => void;
	} = $props();

	let answered = false;
	const id = $props.id();
	let optIn = $state(false);
	let limitInput = $derived(formatDailyLimit(approval.autoApproval?.limit ?? 100));
	const canOptIn = $derived(!!approval.autoApproval && !approval.autoApproval.enabled);
	const dailyLimit = $derived(parseDailyLimit(limitInput));
	const blocked = $derived(canOptIn && optIn && dailyLimit === undefined);
	const approvedToday = $derived(approval.autoApproval?.approvedToday ?? 0);
	const requester = $derived(approval.clientLabel?.trim());
	const gens = $derived(
		text(approval.generations === 1 ? 'generation' : 'generations', {
			count: formatNumber(approval.generations)
		})
	);

	onMount(() => {
		void refreshBalance();
	});
	const cost = $derived(
		approval.usd === undefined
			? gens
			: text('costWithUsd', {
					gens,
					usd: formatNumber(approval.usd, {
						style: 'currency',
						currency: 'USD',
						currencyDisplay: 'code',
						maximumFractionDigits: 4
					})
				})
	);

	function respond(approved: boolean) {
		if (answered || (approved && blocked)) return;
		answered = true;
		answer(approved, approved && canOptIn && optIn ? dailyLimit : undefined);
	}
</script>

<ConfirmDialog
	title={text(approval.singleUse ? 'approveRequestTitle' : 'approveTitle')}
	action={text('approve', { cost })}
	cancel={t('common.cancel')}
	{blocked}
	onconfirm={() => respond(true)}
	oncancel={() => respond(false)}
>
	<div class="approval-details">
		<p>
			{#if requester && requester !== 'AI app'}
				<strong>{text('clientReported')}</strong>
				<bdi>{requester}</bdi>
			{:else}
				{text('requestFrom', { app: text('genericRequester') })}
			{/if}
		</p>
		<p class="purpose">
			<strong>{text('purposeProvided')}</strong>
			<bdi>{approval.purpose}</bdi>
		</p>
		{#if !approval.singleUse}<p>{text('budgetScope')}</p>{/if}
		<div class="spending">
			<PixelLabUsage detailed />
			{#if approvedToday > 0}
				<p>{text('approvedForAiToday', { gens: formatNumber(approvedToday) })}</p>
			{/if}
			{#if approval.autoApproval?.blocked}
				<p>{text('autoApprovalBlocked')}</p>
			{/if}
			{#if canOptIn}
				<div class="auto-approval">
					<label class="bu-check">
						<input type="checkbox" bind:checked={optIn} aria-describedby="{id}-scope" />
						<strong>{text('autoApproveFuture')}</strong>
					</label>
					<p id="{id}-scope" class="bu-small">{text('autoApproveScope')}</p>
					{#if optIn}<DailyLimitField bind:value={limitInput} />{/if}
				</div>
			{/if}
		</div>
	</div>
	{#snippet actionButton(label, disabled, activate)}
		<button type="button" class="bu-btn" data-variant="primary" {disabled} onclick={activate}>
			{label}
		</button>
	{/snippet}
</ConfirmDialog>

<style>
	.approval-details {
		display: grid;
		gap: var(--bu-space-2);
		padding-block-start: var(--bu-space-2);
		overflow-wrap: anywhere;
		text-align: start;
	}
	.purpose bdi {
		display: block;
	}
	.spending,
	.auto-approval {
		display: grid;
		gap: var(--bu-space-2);
		border-block-start: 1px solid var(--bu-line);
		padding-block-start: var(--bu-space-2);
	}
	.auto-approval label {
		min-block-size: 24px;
	}
</style>
