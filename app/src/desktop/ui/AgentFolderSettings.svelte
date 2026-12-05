<script lang="ts">
	import { onMount } from 'svelte';
	import { t } from 'svelte-whisper';
	import { agentFolderStatus, chooseAgentFolder, revokeAgentFolder } from '../agentFolder.ts';

	let { disabled = false }: { disabled?: boolean } = $props();
	const id = $props.id();
	let folder = $state<Awaited<ReturnType<typeof agentFolderStatus>>>();
	let busy = $state(false);
	let failed = $state(false);
	let revision = 0;

	async function refresh() {
		const expected = ++revision;
		try {
			const status = await agentFolderStatus();
			if (revision === expected) folder = status;
		} catch {
			if (revision === expected) failed = true;
		}
	}

	async function change(action: () => Promise<void>) {
		busy = true;
		failed = false;
		try {
			await action();
		} catch (error) {
			if (
				action !== chooseAgentFolder ||
				!(error instanceof DOMException && error.name === 'AbortError')
			)
				failed = true;
		} finally {
			await refresh();
			busy = false;
		}
	}

	onMount(() => void refresh());
</script>

<svelte:window
	onfocus={() => {
		if (!busy) void refresh();
	}}
/>

<section aria-labelledby={id}>
	<h4 {id} class="settings-label">{t('desktop.agentFolderTitle')}</h4>
	<p class="bu-muted">{t('desktop.agentFolderHelp')}</p>
	{#if folder}
		<p><bdi>{folder.name}</bdi></p>
		{#if !folder.ready}
			<p class="bu-muted" role="status">{t('desktop.agentFolderExpired')}</p>
		{/if}
	{/if}
	<div class="folder-actions">
		<button
			class="bu-btn"
			type="button"
			disabled={disabled || busy}
			onclick={() => change(chooseAgentFolder)}
		>
			{t('desktop.agentFolderChoose')}
		</button>
		{#if folder}
			<button
				class="bu-btn"
				type="button"
				disabled={disabled || busy}
				onclick={() => change(revokeAgentFolder)}
			>
				{t('desktop.agentFolderRevoke')}
			</button>
		{/if}
	</div>
	{#if failed}
		<p class="bu-notice" data-size="compact" data-tone="warning" role="alert">
			{t('desktop.agentFolderFailed')}
		</p>
	{/if}
</section>

<style>
	section {
		display: grid;
		gap: var(--bu-space-2);
		padding-block-start: var(--bu-space-4);
		border-block-start: 1px solid var(--bu-line);
	}
	h4,
	p {
		margin: 0;
		overflow-wrap: anywhere;
	}
	.folder-actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--bu-space-2);
	}
</style>
