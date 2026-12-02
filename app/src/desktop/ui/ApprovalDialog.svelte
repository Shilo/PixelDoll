<script lang="ts">
	import { formatNumber, t } from 'svelte-whisper';
	import { desktopText as text } from '../../locales/desktop/index.ts';
	import ConfirmDialog from '../../studio/ConfirmDialog.svelte';

	let {
		approval,
		answer
	}: {
		approval: {
			id: string;
			purpose: string;
			generations: number;
			usd?: number;
			clientLabel?: string;
		};
		answer: (approved: boolean) => void;
	} = $props();

	let answered = false;
	const requester = $derived(approval.clientLabel?.trim());
	const gens = $derived(
		text('upToGens', {
			gens: text(approval.generations === 1 ? 'generation' : 'generations', {
				count: formatNumber(approval.generations)
			})
		})
	);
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
		if (answered) return;
		answered = true;
		answer(approved);
	}
</script>

<ConfirmDialog
	title={text('approveTitle')}
	action={text('approve', { cost })}
	cancel={t('common.cancel')}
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
		<p>{text('budgetScope')}</p>
		<p>{text('budgetReplacement')}</p>
		<p>{text('budgetRevocation')}</p>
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
</style>
