<script lang="ts">
	import { onDestroy } from 'svelte';
	import { t } from 'svelte-whisper';
	import { ExternalLink, RefreshCw } from '../../studio/icons.ts';
	import SettingsItemButton from '../../studio/SettingsItemButton.svelte';
	import { desktopText as text } from '../../locales/desktop/index.ts';
	import { checkDesktopUpdate, type DesktopBuild } from '../desktopUpdates.ts';

	let { build }: { build: DesktopBuild } = $props();
	let status = $state<'idle' | 'checking' | 'current' | 'unavailable' | 'failed'>('idle');
	let update = $state<{ version: string; url: string }>();
	const lifetime = new AbortController();
	onDestroy(() => lifetime.abort());

	async function check() {
		if (status === 'checking') return;
		status = 'checking';
		update = undefined;
		try {
			const result = await checkDesktopUpdate(build, lifetime.signal);
			if (lifetime.signal.aborted) return;
			if (result.kind === 'available') update = result;
			status = result.kind === 'available' ? 'idle' : result.kind;
		} catch {
			if (!lifetime.signal.aborted) status = 'failed';
		}
	}

	function openRelease() {
		if (update) window.open(update.url, '_blank', 'noopener,noreferrer');
	}
</script>

{#if build.updates}
	<SettingsItemButton aria-disabled={status === 'checking' || undefined} onclick={check}>
		<RefreshCw size={18} aria-hidden="true" />
		{t(status === 'checking' ? 'versionRow.checkingForUpdates' : 'versionRow.checkForUpdates')}
	</SettingsItemButton>
	<span
		role="status"
		class={['bu-muted', { sr: !update && (status === 'idle' || status === 'checking') }]}
	>
		{#if update}
			{text('desktopUpdateAvailable', { version: update.version })}
		{:else if status === 'current'}
			{t('versionRow.upToDate')}
		{:else if status === 'unavailable'}
			{text('desktopUpdateUnavailable')}
		{:else if status === 'failed'}
			{t('versionRow.updateFailed')}
		{/if}
	</span>
	{#if update}
		<SettingsItemButton onclick={openRelease}>
			<ExternalLink size={18} aria-hidden="true" />
			{text('desktopUpdateDownload')}
		</SettingsItemButton>
	{/if}
{/if}
