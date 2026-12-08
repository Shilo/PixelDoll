<script lang="ts">
	import { onMount } from 'svelte';
	import { formatNumber, t } from 'svelte-whisper/svelte';
	import { invoke } from '../native.ts';
	import { spendingChanged, type SpendingStatus } from '../spending.ts';
	import { TOOL_PROFILES } from '../../studio/automation/profiles.ts';
	import DailyLimitField, { formatDailyLimit, parseDailyLimit } from './DailyLimitField.svelte';

	let { disabled = false }: { disabled?: boolean } = $props();
	const id = $props.id();
	let status = $state.raw<SpendingStatus>();
	let limitInput = $state('');
	let chatRequestInput = $state('');
	let chatLimitInput = $state('');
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
			if (!status || parseDailyLimit(chatRequestInput) === status.chat.requestLimit)
				chatRequestInput = formatDailyLimit(updated.chat.requestLimit);
			if (!status || parseDailyLimit(chatLimitInput) === status.chat.limit)
				chatLimitInput = formatDailyLimit(updated.chat.limit);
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

	function commitChat(irreversible = status?.chat.irreversible) {
		const requestLimit = parseDailyLimit(chatRequestInput);
		const limit = parseDailyLimit(chatLimitInput);
		if (!status || requestLimit === undefined || limit === undefined) return;
		const { chat } = status;
		if (
			requestLimit !== chat.requestLimit ||
			limit !== chat.limit ||
			irreversible !== chat.irreversible
		)
			write({ kind: 'chatSettings', requestLimit, limit, irreversible });
	}

	onMount(() => spendingChanged.subscribe(() => void refresh()));
</script>

<svelte:window onfocus={refresh} />

<section class="answers" aria-labelledby="{id}-answers">
	<h4 id="{id}-answers" class="settings-label">{t('desktop.aiAppQuestions')}</h4>
	<p class="bu-muted">{t('desktop.aiAppQuestionsHelp')}</p>
	{#if status}
		<label class="toggle">
			<input
				type="checkbox"
				disabled={locked}
				checked={status.notify}
				onchange={(event) =>
					write({ kind: 'notifySettings', enabled: event.currentTarget.checked })}
			/>
			<span>{t('desktop.notifyQuestions')}</span>
		</label>
		{#if status.clients.length}
			<p id="{id}-chat-disclosure" class="bu-notice" data-size="compact" data-tone="warning">
				{t('desktop.chatDisclosure')}
			</p>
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
						<select
							class="bu-input"
							disabled={locked}
							aria-label={t('desktop.toolProfile', { app: client.name })}
							aria-describedby="{id}-profile-hint"
							value={client.profile}
							onchange={(event) =>
								write({ kind: 'client', name: client.name, profile: event.currentTarget.value })}
						>
							<option value="auto"
								>{client.automatic === 'compact'
									? t('desktop.toolProfileAutoCompact')
									: client.automatic === 'full'
										? t('desktop.toolProfileAutoFull')
										: t('desktop.toolProfileAuto')}</option
							>
							<option value="full">{t('desktop.toolProfileFull')}</option>
							<option value="compact">{t('desktop.toolProfileCompact')}</option>
							{#if client.profile !== 'auto' && !(TOOL_PROFILES as readonly string[]).includes(client.profile)}
								<!-- A choice this site no longer offers: PixelDoll lists the default until the owner picks again. -->
								<option value={client.profile} disabled>{client.profile}</option>
							{/if}
						</select>
						<label class="toggle chat-toggle">
							<input
								type="checkbox"
								disabled={locked}
								checked={client.confirmInChat}
								aria-describedby="{id}-chat-disclosure"
								onchange={(event) =>
									write({
										kind: 'client',
										name: client.name,
										confirmInChat: event.currentTarget.checked
									})}
							/>
							<span>{t('desktop.confirmInChat', { app: client.name })}</span>
						</label>
					</li>
				{/each}
			</ul>
			<p id="{id}-profile-hint" class="bu-muted">{t('desktop.toolProfileHint')}</p>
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
		{#if status.clients.some((client) => client.confirmInChat)}
			<h5 class="settings-label">{t('desktop.chatLimits')}</h5>
			<DailyLimitField
				bind:value={chatRequestInput}
				disabled={locked}
				oncommit={() => commitChat()}
				label={t('desktop.chatRequestLimit')}
				zeroHint={t('desktop.chatLimitOff')}
				hint={t('desktop.chatRequestLimitHint')}
			/>
			<DailyLimitField
				bind:value={chatLimitInput}
				disabled={locked}
				oncommit={() => commitChat()}
				label={t('desktop.chatDailyLimit')}
				zeroHint={t('desktop.chatLimitOff')}
				hint={t('desktop.hostDailyLimitHint')}
			/>
			<div class="field">
				<label for="{id}-irreversible">{t('desktop.chatIrreversible')}</label>
				<select
					id="{id}-irreversible"
					class="bu-input"
					disabled={locked}
					value={status.chat.irreversible}
					onchange={(event) =>
						commitChat(event.currentTarget.value === 'never' ? 'never' : 'recoverable')}
				>
					<option value="recoverable">{t('desktop.chatIrreversibleRecoverable')}</option>
					<option value="never">{t('desktop.chatIrreversibleNever')}</option>
				</select>
			</div>
			{#if status.chat.usedToday > 0}
				<p class="bu-muted">
					{t('desktop.chatApprovedToday', { gens: formatNumber(status.chat.usedToday) })}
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
	h5,
	p,
	ul {
		margin: 0;
	}
	.toggle {
		display: flex;
		align-items: flex-start;
		gap: var(--bu-space-2);
	}
	.chat-toggle {
		flex-basis: 100%;
	}
	.field {
		display: grid;
		gap: var(--bu-space-1);
		justify-items: start;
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
