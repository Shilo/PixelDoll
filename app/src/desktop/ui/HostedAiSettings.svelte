<script lang="ts">
	import { onDestroy } from 'svelte';
	import { t } from 'svelte-whisper';
	import { repository } from '../../lib/repository.ts';
	import { workspaceCopy } from '../../lib/store/workspace-mode.ts';
	import { supportsAgentFolder } from '../agentFolder.ts';
	import { checkDesktopUpdate, type DesktopBuild } from '../desktopUpdates.ts';
	import { selectDesktopRendererAbi, type DesktopRendererBuild } from '../native.ts';
	import { desktopDispatcherFailure } from '../studioWork.ts';
	import AgentFolderSettings from './AgentFolderSettings.svelte';
	import ConnectAiApps from './ConnectAiApps.svelte';
	import SpendingSettings from './SpendingSettings.svelte';
	import AiAppAnswers from './AiAppAnswers.svelte';

	let {
		disabled = false,
		build
	}: { disabled?: boolean; build: DesktopBuild & DesktopRendererBuild } = $props();
	const brokerAvailable = $derived(build.brokerAvailable !== false);
	const incompatible = $derived(
		$desktopDispatcherFailure === 'incompatible' ||
			(brokerAvailable &&
				(selectDesktopRendererAbi(build) === undefined ||
					typeof build.rendererGeneration !== 'string'))
	);
	const lifetime = new AbortController();
	onDestroy(() => lifetime.abort());

	async function releaseUrl() {
		try {
			const result = await checkDesktopUpdate(build, lifetime.signal);
			return result.kind === 'available' ? result.url : undefined;
		} catch {
			// The installation guide stays reachable when the release feed is unavailable.
			return undefined;
		}
	}
</script>

<div class="hosted-ai-settings">
	{#if incompatible}
		<div class="bu-notice" data-size="compact" data-tone="warning" role="status">
			<p>{t('desktop.aiAccessUpdateRequired')}</p>
			{#await releaseUrl()}
				{@render installLink()}
			{:then url}
				{@render installLink(url)}
			{/await}
		</div>
	{:else if !brokerAvailable || $desktopDispatcherFailure === 'disconnected'}
		<!-- Setup and spending still work; only live connections need the broker. -->
		<p class="bu-notice" data-size="compact" data-tone="warning" role="status">
			{t('desktop.aiAppsUnavailable')}
		</p>
	{/if}
	<ConnectAiApps
		{disabled}
		connectionAvailable={brokerAvailable &&
			!incompatible &&
			$desktopDispatcherFailure !== 'disconnected'}
	/>
	<SpendingSettings {disabled} />
	{#if build.rendererFeatures?.includes('agent-elicitation')}
		<AiAppAnswers {disabled} />
	{/if}
	{#if supportsAgentFolder(build.rendererFeatures?.includes('agent-import-folder'))}
		<AgentFolderSettings {disabled} />
	{/if}
	{#if !workspaceCopy && build.rendererFeatures?.includes('agent-export-folder')}
		<AgentFolderSettings {disabled} destination="export" />
	{/if}
	{#if !workspaceCopy && build.rendererFeatures?.includes('agent-backup-folder')}
		<AgentFolderSettings {disabled} destination="backup" />
	{/if}
</div>

{#snippet installLink(url?: string)}
	<a
		href={url ?? `${repository}/blob/main/docs/user-guide.md#install-pixeldoll-desktop`}
		target="_blank"
		rel="noopener noreferrer"
	>
		{t(url ? 'desktop.desktopUpdateDownload' : 'toolbar.userGuide')}
	</a>
{/snippet}

<style>
	.hosted-ai-settings {
		display: grid;
		gap: var(--bu-space-4);
	}
	.hosted-ai-settings :is(.bu-notice, .bu-notice p) {
		margin: 0;
	}
</style>
