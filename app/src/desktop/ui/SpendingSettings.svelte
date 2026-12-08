<script lang="ts">
	import { onMount } from 'svelte';
	import { formatNumber, t } from 'svelte-whisper/svelte';
	import SettingsItemToggle from '../../studio/SettingsItemToggle.svelte';
	import { invoke } from '../native.ts';
	import { spendingChanged, type SpendingStatus } from '../spending.ts';
	import DailyLimitField, { formatDailyLimit, parseDailyLimit } from './DailyLimitField.svelte';

	let { disabled = false }: { disabled?: boolean } = $props();
	const id = $props.id();
	let status = $state.raw<SpendingStatus>();
	let limitInput = $state('');
	let problem = $state<'spendingLoadFailed' | 'spendingSaveFailed'>();
	const locked = $derived(disabled || problem === 'spendingLoadFailed');
	let writes = Promise.resolve();
	let refreshRevision = 0;

	async function refresh() {
		const revision = ++refreshRevision;
		const previousWrites = writes;
		await previousWrites;
		const current = () => revision === refreshRevision && previousWrites === writes;
		if (!current()) return;
		try {
			const updated = await invoke<SpendingStatus>('desktop_spending', {
				action: { kind: 'status' }
			});
			if (!current()) return;
			if (!status?.enabled || parseDailyLimit(limitInput) === status.limit)
				limitInput = formatDailyLimit(updated.limit);
			status = updated;
			if (problem === 'spendingLoadFailed') problem = undefined;
		} catch {
			if (current()) problem = 'spendingLoadFailed';
		}
	}

	function save(change: Partial<Pick<SpendingStatus, 'enabled' | 'limit'>>) {
		if (locked || !status) return;
		// Blurring the limit can happen immediately before clicking the switch.
		writes = writes.then(async () => {
			if (!status) return;
			const { enabled = status.enabled, limit = status.limit } = change;
			if (enabled === status.enabled && limit === status.limit) return;
			problem = undefined;
			try {
				status = await invoke<SpendingStatus>('desktop_spending', {
					action: { kind: 'settings', enabled, limit }
				});
				if (!status.enabled || parseDailyLimit(limitInput) === status.limit)
					limitInput = formatDailyLimit(status.limit);
			} catch {
				problem = 'spendingSaveFailed';
			}
		});
	}

	function commitLimit() {
		const limit = parseDailyLimit(limitInput);
		if (limit !== undefined) save({ limit });
	}

	// Loads now, then again whenever an approval in this window changes today's totals.
	onMount(() => spendingChanged.subscribe(() => void refresh()));
</script>

<svelte:window onfocus={refresh} />

<section class="spending" aria-labelledby="{id}-spending">
	<h4 id="{id}-spending" class="settings-label">{t('desktop.pixelLabSpending')}</h4>
	{#if status}
		<div class="spending-controls">
			<div>
				<SettingsItemToggle
					checked={status.enabled}
					onchange={(event) => {
						const input = event.currentTarget;
						const enabled = input.checked;
						input.checked = status?.enabled === true;
						save({ enabled });
					}}
					disabled={locked}
					aria-describedby="{id}-scope"
				>
					<strong>{t('desktop.autoApproveFuture')}</strong>
				</SettingsItemToggle>
				<p id="{id}-scope" class="bu-muted">{t('desktop.autoApproveScope')}</p>
			</div>
			{#if status.enabled}
				<DailyLimitField bind:value={limitInput} disabled={locked} oncommit={commitLimit} />
			{/if}
		</div>
		{#if problem !== 'spendingLoadFailed'}
			{#if status.enabled && status.limit > 0}
				<div class="daily-usage">
					<p class="usage-line">
						<span>{t('desktop.autoApprovedToday')}</span>
						<span class="bu-number">
							{formatNumber(status.usedToday)} / {formatNumber(status.limit)}
							{t('desktop.gensUnit')}
						</span>
					</p>
					<progress
						class="bu-progress"
						max={status.limit}
						value={Math.min(status.usedToday, status.limit)}
						aria-label={t('desktop.autoApprovedToday')}
					></progress>
				</div>
			{:else if status.enabled}
				<p>{t('desktop.noDailyLimit')}</p>
			{/if}
			{#if status.approvedToday > 0}
				<p class="bu-muted">
					{t('desktop.approvedForAiToday', { gens: formatNumber(status.approvedToday) })}
				</p>
			{/if}
		{/if}
	{:else if !problem}
		<p class="bu-muted" role="status">{t('desktop.spendingLoading')}</p>
	{/if}
	{#if problem}
		<p class="bu-notice" data-size="compact" data-tone="warning" role="alert">
			{t(`desktop.${problem}`)}
		</p>
		{#if problem === 'spendingLoadFailed'}
			<button type="button" class="bu-btn" {disabled} onclick={refresh}
				>{t('desktop.retrySpending')}</button
			>
		{/if}
	{/if}
</section>

<style>
	.spending,
	.spending-controls,
	.daily-usage {
		display: grid;
		gap: var(--bu-space-2);
	}
	.spending,
	.spending-controls {
		justify-items: start;
	}
	.spending {
		padding-block-start: var(--bu-space-4);
		border-block-start: 1px solid var(--bu-line);
	}
	.spending-controls,
	.spending-controls > div,
	.daily-usage,
	progress {
		inline-size: 100%;
	}
	h4,
	p {
		margin: 0;
	}
	.usage-line {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: var(--bu-space-2);
	}
</style>
