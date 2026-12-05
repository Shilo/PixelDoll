<script lang="ts">
	import { onMount } from 'svelte';
	import { t } from 'svelte-whisper';
	import { chooseExportFolder, exportFolderStatus, removeExportFolder } from '../agentExport.ts';
	import { agentFolderStatus, chooseAgentFolder, revokeAgentFolder } from '../agentFolder.ts';

	let {
		disabled = false,
		exportDestination = false
	}: {
		disabled?: boolean;
		exportDestination?: boolean;
	} = $props();
	const id = $props.id();
	let folder = $state<{
		name: string;
		ready: boolean;
		reconnect?: () => Promise<PermissionState>;
	} | null>();
	const choose = $derived(exportDestination ? chooseExportFolder : chooseAgentFolder);
	const revoke = $derived(exportDestination ? removeExportFolder : revokeAgentFolder);
	let busy = $state(false);
	let problem = $state<'agentFolderFailed' | 'agentExportFileSystem'>();
	let statusFailed = $state(false);
	let revision = 0;

	async function refresh() {
		const expected = ++revision;
		try {
			const status = await (exportDestination ? exportFolderStatus() : agentFolderStatus());
			if (revision === expected) {
				folder = status;
				statusFailed = false;
			}
		} catch {
			if (revision === expected) statusFailed = true;
		}
	}

	function reconnect() {
		const reconnect = folder?.reconnect;
		if (!reconnect) return;
		void change(async () => {
			await reconnect();
		});
	}

	async function change(action: () => Promise<void>) {
		busy = true;
		problem = undefined;
		try {
			await action();
		} catch (error) {
			if (error === 'export_folder_no_safe_write') problem = 'agentExportFileSystem';
			else if (action !== choose || !(error instanceof DOMException && error.name === 'AbortError'))
				problem = 'agentFolderFailed';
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
	<h4 {id} class="settings-label">
		{t(exportDestination ? 'desktop.agentExportTitle' : 'desktop.agentFolderTitle')}
	</h4>
	<p class="bu-muted">
		{t(exportDestination ? 'desktop.agentExportHelp' : 'desktop.agentFolderHelp')}
	</p>
	{#if folder}
		<p><bdi>{folder.name}</bdi></p>
		{#if !folder.ready}
			<p class="bu-muted" role="status">
				{t(
					exportDestination
						? 'desktop.agentExportExpired'
						: folder.reconnect
							? 'desktop.agentFolderExpired'
							: 'desktop.agentNativeFolderExpired'
				)}
			</p>
		{/if}
	{/if}
	<div class="folder-actions">
		{#if folder?.reconnect && !folder.ready}
			<button class="bu-btn" type="button" disabled={disabled || busy} onclick={reconnect}>
				{t('projectFolder.reconnect')}
			</button>
		{/if}
		<button class="bu-btn" type="button" disabled={disabled || busy} onclick={() => change(choose)}>
			{t('desktop.agentFolderChoose')}
		</button>
		{#if folder || statusFailed}
			<button
				class="bu-btn"
				type="button"
				disabled={disabled || busy}
				onclick={() => change(revoke)}
			>
				{t('desktop.agentFolderRevoke')}
			</button>
		{/if}
	</div>
	{#if problem || statusFailed}
		<p class="bu-notice" data-size="compact" data-tone="warning" role="alert">
			{t(`desktop.${problem ?? 'agentFolderFailed'}`)}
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
