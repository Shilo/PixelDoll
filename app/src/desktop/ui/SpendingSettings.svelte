<script lang="ts">
	import { onMount } from 'svelte';
	import { formatNumber } from 'svelte-whisper';
	import { desktopText as text } from '../../locales/desktop/index.ts';
	import SettingsItemToggle from '../../studio/SettingsItemToggle.svelte';
	import { invoke } from '../native.ts';
	import { spendingChanged, type SpendingStatus } from '../spending.ts';
	import DailyLimitField, { formatDailyLimit, parseDailyLimit } from './DailyLimitField.svelte';

	let { disabled = false }: { disabled?: boolean } = $props();
	const id = $props.id();
	let status = $state.raw<SpendingStatus>();
	let enabled = $state(false);
	let limitInput = $state('');
	let pending = $state(false);
	let problem = $state<'spendingLoadFailed' | 'spendingSaveFailed'>();
	const limit = $derived(parseDailyLimit(limitInput));
	const changed = $derived(status && (enabled !== status.enabled || limit !== status.limit));
	const locked = $derived(disabled || pending || problem === 'spendingLoadFailed');

	async function loadStatus() {
		try {
			const updated = await invoke<SpendingStatus>('desktop_spending', {
				action: { kind: 'status' }
			});
			// Keep unsaved edits; only follow fields the user has not changed.
			if (!status || enabled === status.enabled) enabled = updated.enabled;
			if (!status || parseDailyLimit(limitInput) === status.limit)
				limitInput = formatDailyLimit(updated.limit);
			status = updated;
			if (problem === 'spendingLoadFailed') problem = undefined;
		} catch {
			problem = 'spendingLoadFailed';
		}
	}

	async function refresh() {
		if (pending) return;
		pending = true;
		try {
			await loadStatus();
		} finally {
			pending = false;
		}
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (locked || !status || !changed || limit === undefined) return;
		pending = true;
		problem = undefined;
		try {
			await invoke('desktop_spending', { action: { kind: 'settings', enabled, limit } });
			status = { ...status, enabled, limit };
			await loadStatus();
		} catch {
			problem = 'spendingSaveFailed';
		} finally {
			pending = false;
		}
	}

	// Loads now, then again whenever an approval in this window changes today's totals.
	onMount(() => spendingChanged.subscribe(() => void refresh()));
</script>

<svelte:window onfocus={refresh} />

<section class="spending" aria-labelledby="{id}-spending">
	<h4 id="{id}-spending" class="settings-label">{text('pixelLabSpending')}</h4>
	{#if status}
		<form class="spending-form" onsubmit={save}>
			<div>
				<SettingsItemToggle
					checked={enabled}
					onchange={(event) => {
						enabled = event.currentTarget.checked;
						if (!enabled && status) limitInput = formatDailyLimit(status.limit);
					}}
					disabled={locked}
					aria-describedby="{id}-scope"
				>
					<strong>{text('autoApproveFuture')}</strong>
				</SettingsItemToggle>
				<p id="{id}-scope" class="bu-muted">{text('autoApproveScope')}</p>
			</div>
			{#if enabled}
				<DailyLimitField bind:value={limitInput} disabled={locked} />
			{/if}
			{#if changed}
				<button
					type="submit"
					class="bu-btn"
					data-variant="primary"
					disabled={locked || limit === undefined}>{text('saveSpending')}</button
				>
			{/if}
		</form>
		{#if problem !== 'spendingLoadFailed'}
			{#if status.enabled && status.limit > 0}
				<div class="daily-usage">
					<p class="usage-line">
						<span>{text('autoApprovedToday')}</span>
						<span class="bu-number">
							{formatNumber(status.usedToday)} / {formatNumber(status.limit)}
							{text('gensUnit')}
						</span>
					</p>
					<progress
						class="bu-progress"
						max={status.limit}
						value={Math.min(status.usedToday, status.limit)}
						aria-label={text('autoApprovedToday')}
					></progress>
				</div>
			{:else if status.enabled}
				<p>{text('noDailyLimit')}</p>
			{/if}
			{#if status.approvedToday > 0}
				<p class="bu-muted">
					{text('approvedForAiToday', { gens: formatNumber(status.approvedToday) })}
				</p>
			{/if}
		{/if}
	{:else if !problem}
		<p class="bu-muted" role="status">{text('spendingLoading')}</p>
	{/if}
	{#if problem}
		<p class="bu-notice" data-size="compact" data-tone="warning" role="alert">{text(problem)}</p>
		{#if problem === 'spendingLoadFailed'}
			<button type="button" class="bu-btn" disabled={disabled || pending} onclick={refresh}
				>{text('retrySpending')}</button
			>
		{/if}
	{/if}
</section>

<style>
	.spending,
	.spending-form,
	.daily-usage {
		display: grid;
		gap: var(--bu-space-2);
	}
	.spending,
	.spending-form {
		justify-items: start;
	}
	.spending {
		padding-block-start: var(--bu-space-4);
		border-block-start: 1px solid var(--bu-line);
	}
	.spending-form,
	.spending-form > div,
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
