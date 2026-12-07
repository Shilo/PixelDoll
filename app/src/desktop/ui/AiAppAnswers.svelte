<script lang="ts">
	import { onMount } from 'svelte';
	import { formatNumber, t } from 'svelte-whisper';
	import { invoke } from '../native.ts';
	import { spendingChanged, type SpendingStatus } from '../spending.ts';
	import DailyLimitField, { formatDailyLimit, parseDailyLimit } from './DailyLimitField.svelte';

	let { disabled = false }: { disabled?: boolean } = $props();
	const id = $props.id();
	let status = $state.raw<SpendingStatus>();
	let limitInput = $state('');
	let problem = $state<'answersLoadFailed' | 'answersSaveFailed'>();
	const locked = $derived(disabled || problem === 'answersLoadFailed');
	let writes = Promise.resolve();

	async function refresh() {
		await writes;
		try {
			const updated = await invoke<SpendingStatus>('desktop_spending', {
				action: { kind: 'status' }
			});
			if (!status || parseDailyLimit(limitInput) === status.hostLimit)
				limitInput = formatDailyLimit(updated.hostLimit);
			status = updated;
			if (problem === 'answersLoadFailed') problem = undefined;
		} catch {
			problem = 'answersLoadFailed';
		}
	}

	function write(action: Record<string, unknown>) {
		if (locked) return;
		writes = writes.then(async () => {
			problem = undefined;
			try {
				await invoke('desktop_spending', { action });
			} catch {
				problem = 'answersSaveFailed';
			}
		});
		void refresh();
	}

	function commitLimit() {
		const limit = parseDailyLimit(limitInput);
		if (limit !== undefined && limit !== status?.hostLimit) write({ kind: 'hostSettings', limit });
	}

	onMount(() => spendingChanged.subscribe(() => void refresh()));
</script>

<svelte:window onfocus={refresh} />

<section class="answers" aria-labelledby="{id}-answers">
	<h4 id="{id}-answers" class="settings-label">{t('desktop.aiAppQuestions')}</h4>
	<p class="bu-muted">{t('desktop.aiAppQuestionsHelp')}</p>
	{#if status}
		{#if status.clients.length}
			<ul class="app-list" role="list">
				{#each status.clients as client (client.name)}
					<li class="app-row">
						<label for="{id}-{client.name}"><bdi>{client.name}</bdi></label>
						<select
							id="{id}-{client.name}"
							class="bu-input"
							disabled={locked}
							value={client.answerInAiApp ? 'ai-app' : 'pixeldoll'}
							onchange={(event) =>
								write({
									kind: 'client',
									name: client.name,
									answerInAiApp: event.currentTarget.value === 'ai-app'
								})}
						>
							<option value="ai-app">{t('desktop.answerInAiApp')}</option>
							<option value="pixeldoll">{t('desktop.askInPixelDoll')}</option>
						</select>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="bu-muted">{t('desktop.noQuestionApps')}</p>
		{/if}
		<DailyLimitField
			bind:value={limitInput}
			disabled={locked}
			oncommit={commitLimit}
			label={t('desktop.hostDailyLimit')}
			zeroHint={t('desktop.hostDailyLimitOff')}
			hint={t('desktop.hostDailyLimitHint')}
		/>
		{#if status.hostUsedToday > 0}
			<p class="bu-muted">
				{t('desktop.hostApprovedToday', { gens: formatNumber(status.hostUsedToday) })}
			</p>
		{/if}
	{:else if !problem}
		<p class="bu-muted" role="status">{t('desktop.spendingLoading')}</p>
	{/if}
	{#if problem}
		<p class="bu-notice" data-size="compact" data-tone="warning" role="alert">
			{t(`desktop.${problem}`)}
		</p>
	{/if}
</section>

<style>
	.answers {
		display: grid;
		gap: var(--bu-space-2);
		justify-items: start;
		padding-block-start: var(--bu-space-4);
		border-block-start: 1px solid var(--bu-line);
	}
	h4,
	p,
	ul {
		margin: 0;
	}
	.app-list {
		list-style: none;
		padding: 0;
		inline-size: 100%;
	}
	.app-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--bu-space-2) var(--bu-space-3);
		padding-block: 0.5rem;
	}
	.app-row + .app-row {
		border-block-start: 1px solid var(--bu-line);
	}
	.app-row label {
		min-inline-size: 0;
		overflow-wrap: anywhere;
	}
	select {
		max-inline-size: 100%;
	}
</style>
