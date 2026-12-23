<script lang="ts">
	import { onMount } from 'svelte';
	import { formatNumber, t } from 'whisper-i18n/svelte';
	import { refreshBalance } from '../../lib/app.svelte.ts';
	import { displayNestedMessage } from '../../lib/i18n.ts';
	import type { Approval } from '../../studio/automation/paid/approval.ts';
	import ConfirmDialog from '../../studio/ConfirmDialog.svelte';
	import PixelLabUsage from '../../studio/PixelLabUsage.svelte';
	import DailyLimitField, { formatDailyLimit, parseDailyLimit } from './DailyLimitField.svelte';
	import {
		approvalAction,
		approvalRequester,
		approvalScope,
		approvalTitle,
		approvalUsd
	} from './approvalText.ts';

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
	const app = $derived(approvalRequester(approval));

	onMount(() => {
		if (!approval.kind) void refreshBalance();
	});
	function respond(approved: boolean) {
		if (answered || (approved && blocked)) return;
		answered = true;
		answer(approved, approved && canOptIn && optIn ? dailyLimit : undefined);
	}
</script>

<ConfirmDialog
	title={approvalTitle(approval)}
	action={approvalAction(approval)}
	cancel={t('common.cancel')}
	{blocked}
	onconfirm={() => respond(true)}
	oncancel={() => respond(false)}
>
	{#if approval.kind}
		<div class="approval-details">
			<p>{t('desktop.requestFrom', { app })}</p>
			<p class="purpose"><bdi>{displayNestedMessage(approval.purpose)}</bdi></p>
			<p>{approvalScope(approval)}</p>
		</div>
	{:else}
		<div class="approval-details">
			<p>{t('desktop.requestFrom', { app })}</p>
			<p class="purpose">
				{#if !approval.singleUse}<strong>{t('desktop.purposeProvided')}</strong>{/if}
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
				<p>{approvalUsd(approval.usd, approval.usdBasis)}</p>
			{/if}
			<div class="spending">
				<PixelLabUsage detailed />
				{#if approvedToday > 0}
					<p>{t('desktop.approvedForAiToday', { gens: formatNumber(approvedToday) })}</p>
				{/if}
				{#if approval.autoApproval?.blocked}
					<p>{t('desktop.autoApprovalBlocked')}</p>
				{/if}
				{#if canOptIn}
					<div class="auto-approval">
						<label class="bu-check">
							<input type="checkbox" bind:checked={optIn} aria-describedby="{id}-scope" />
							<strong>{t('desktop.autoApproveFuture')}</strong>
						</label>
						<p id="{id}-scope" class="bu-small">{t('desktop.autoApproveScope')}</p>
						<!-- Always there, so the limit is read before opting in and the checkbox never moves. -->
						<DailyLimitField bind:value={limitInput} disabled={!optIn} />
					</div>
				{/if}
			</div>
		</div>
	{/if}
	{#snippet actionButton(label, disabled, activate)}
		<button
			type="button"
			class="bu-btn"
			data-variant={approval.kind === 'irreversible' ? 'danger' : 'primary'}
			{disabled}
			onclick={activate}
		>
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
