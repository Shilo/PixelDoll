<script lang="ts">
	import { onMount } from 'svelte';
	import { formatNumber } from 'svelte-whisper';
	import { desktopText as text } from '../../locales/desktop/index.ts';
	import SettingsItemButton from '../../studio/SettingsItemButton.svelte';
	import SettingsItemToggle from '../../studio/SettingsItemToggle.svelte';
	import { invoke, listenDesktop } from '../native.ts';
	import ConnectAiApps from './ConnectAiApps.svelte';
	import DailyLimitField, { formatDailyLimit, parseDailyLimit } from './DailyLimitField.svelte';

	type SpendingStatus = {
		enabled: boolean;
		limit: number;
		usedToday: number;
		approvedToday: number;
	};

	const id = $props.id();
	let status = $state.raw<SpendingStatus>();
	let enabled = $state(false);
	let limitInput = $state('');
	let pending = $state(false);
	let problem = $state<'spendingLoadFailed' | 'spendingSaveFailed'>();
	const limit = $derived(parseDailyLimit(limitInput));
	const changed = $derived(status && (enabled !== status.enabled || limit !== status.limit));

	async function loadStatus() {
		try {
			const updated = await invoke<SpendingStatus>('desktop_spending', {
				action: { kind: 'status' }
			});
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
		if (pending || !status || !changed || limit === undefined || problem === 'spendingLoadFailed')
			return;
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

	onMount(() => void refresh());

	let updateVersion = $state<string>();
	let checking = $state(false);
	let failed = $state(false);

	async function updateStatus() {
		const status = await invoke<{ kind: string; version?: string }>('desktop_native_update', {
			retry: false
		});
		updateVersion = status.kind === 'ready' ? status.version : undefined;
	}

	function refreshStatus() {
		void updateStatus().catch((error) =>
			console.warn('PixelDoll desktop update status is unavailable.', error)
		);
	}

	onMount(() => {
		const subscription = listenDesktop(
			'pixeldoll-native-update-status',
			refreshStatus,
			'ai-settings'
		).catch((error) => console.warn('PixelDoll could not listen for desktop updates.', error));
		void subscription.then(refreshStatus);
		return () => {
			void subscription.then((unlisten) => unlisten?.());
		};
	});

	async function restart() {
		if (checking) return;
		checking = true;
		failed = false;
		try {
			await invoke('desktop_authorize_update_restart');
		} catch (error) {
			failed = true;
			if (error === 'update_changed' || error === 'update_unavailable') await updateStatus();
		} finally {
			checking = false;
		}
	}
</script>

<svelte:window
	onfocus={() => {
		void refresh();
		refreshStatus();
	}}
/>

<main>
	<h1>{text('aiApps')}</h1>
	{#if updateVersion}
		<p role="status">{text('desktopUpdateAvailable', { version: updateVersion })}</p>
		<SettingsItemButton disabled={checking} onclick={restart}>
			{text(checking ? 'desktopCheckingForUpdates' : 'desktopRestartToUpdate')}
		</SettingsItemButton>
	{/if}
	{#if failed}<p role="alert">{text('desktopRestartFailed')}</p>{/if}
	<section class="spending" aria-labelledby="{id}-spending">
		<h2 id="{id}-spending" class="settings-label">{text('pixelLabSpending')}</h2>
		{#if status}
			<form class="spending-form" onsubmit={save}>
				<div>
					<SettingsItemToggle
						checked={enabled}
						onchange={(event) => {
							enabled = event.currentTarget.checked;
							if (!enabled && status) limitInput = formatDailyLimit(status.limit);
						}}
						disabled={pending || problem === 'spendingLoadFailed'}
						aria-describedby="{id}-scope"
					>
						<strong>{text('autoApproveFuture')}</strong>
					</SettingsItemToggle>
					<p id="{id}-scope" class="bu-muted">{text('autoApproveScope')}</p>
				</div>
				{#if enabled}
					<DailyLimitField
						bind:value={limitInput}
						disabled={pending || problem === 'spendingLoadFailed'}
					/>
				{/if}
				{#if changed}
					<button
						type="submit"
						class="bu-btn"
						data-variant="primary"
						disabled={pending || limit === undefined || problem === 'spendingLoadFailed'}
						>{text('saveSpending')}</button
					>
				{/if}
			</form>
			{#if !problem || problem === 'spendingSaveFailed'}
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
				<button type="button" class="bu-btn" disabled={pending} onclick={refresh}
					>{text('retrySpending')}</button
				>
			{/if}
		{/if}
	</section>
	<ConnectAiApps standalone />
</main>

<style>
	main {
		display: grid;
		gap: 1.25rem;
		max-inline-size: 38rem;
		margin-inline: auto;
		padding: clamp(1rem, 4vw, 1.5rem);
		overflow-wrap: anywhere;
	}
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
	.spending-form,
	.spending-form > div,
	.daily-usage,
	progress {
		inline-size: 100%;
	}
	.spending {
		padding-block-end: var(--bu-space-4);
		border-block-end: 1px solid var(--bu-line);
	}
	h2,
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
