<script lang="ts">
	import { onMount } from 'svelte';
	import { t } from 'svelte-whisper/svelte';
	import { chooseZipFolder, removeZipFolder, zipFolderStatus } from '../agentExport.ts';
	import { agentFolderStatus, chooseAgentFolder, revokeAgentFolder } from '../agentFolder.ts';

	let {
		disabled = false,
		destination
	}: {
		disabled?: boolean;
		destination?: 'export' | 'backup';
	} = $props();
	const id = $props.id();
	let folder = $state<{
		name: string;
		ready: boolean;
		reconnect?: () => Promise<PermissionState>;
	} | null>();
	const choose = () => (destination ? chooseZipFolder(destination) : chooseAgentFolder());
	const revoke = () => (destination ? removeZipFolder(destination) : revokeAgentFolder());
	const labels = $derived(
		destination === 'backup'
			? ({
					title: 'desktop.agentBackupTitle',
					help: 'desktop.agentBackupHelp',
					expired: 'desktop.agentBackupExpired'
				} as const)
			: destination === 'export'
				? ({
						title: 'desktop.agentExportTitle',
						help: 'desktop.agentExportHelp',
						expired: 'desktop.agentExportExpired'
					} as const)
				: ({
						title: 'desktop.agentFolderTitle',
						help: 'desktop.agentFolderHelp',
						expired: folder?.reconnect
							? 'desktop.agentFolderExpired'
							: 'desktop.agentNativeFolderExpired'
					} as const)
	);
	let busy = $state(false);
	let problem = $state<'agentFolderFailed' | 'agentExportFileSystem'>();
	let statusFailed = $state(false);
	let revision = 0;

	async function refresh() {
		const expected = ++revision;
		try {
			const status = await (destination ? zipFolderStatus(destination) : agentFolderStatus());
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
		{t(labels.title)}
	</h4>
	<p id="{id}-help" class="bu-muted">
		{t(labels.help)}
	</p>
	{#if folder}
		<p><bdi>{folder.name}</bdi></p>
		{#if !folder.ready}
			<p class="bu-muted" role="status">
				{t(labels.expired)}
			</p>
		{/if}
	{/if}
	<div class="folder-actions">
		{#if folder?.reconnect && !folder.ready}
			<button class="bu-btn" type="button" disabled={disabled || busy} onclick={reconnect}>
				{t('projectFolder.reconnect')}
			</button>
		{/if}
		<button
			class="bu-btn"
			type="button"
			aria-describedby="{id}-help"
			disabled={disabled || busy}
			onclick={() => change(choose)}
		>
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
