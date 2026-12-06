<script lang="ts">
	import { t } from 'svelte-whisper';
	import { Bug, Download, LoaderCircle } from './icons.ts';
	import { debugBackupOn } from './developerMode.svelte.ts';
	import SettingsItemButton from './SettingsItemButton.svelte';

	let {
		settings = false,
		menu = false,
		notice = false,
		iconOnly = false,
		disabled = false,
		pending = $bindable(false),
		onbackup
	}: {
		settings?: boolean;
		menu?: boolean;
		notice?: boolean;
		iconOnly?: boolean;
		disabled?: boolean;
		pending?: boolean;
		onbackup: () => Promise<void>;
	} = $props();

	const downloadLabel = $derived(t('librarySettings.downloadBackup').replace(/\n/g, ' '));
	const iconTitle = $derived(
		debugBackupOn() ? `${downloadLabel} · ${t('librarySettings.backupWithDebug')}` : downloadLabel
	);

	async function startBackup() {
		if (disabled || pending) return;
		pending = true;
		try {
			await onbackup();
		} finally {
			pending = false;
		}
	}
</script>

{#snippet label()}
	{#if pending}<LoaderCircle
			size={notice ? 20 : 18}
			class="backup-spinner"
			aria-hidden="true"
		/>{:else}<Download size={notice ? 20 : 18} aria-hidden="true" />{/if}
	{#if !iconOnly}<span class:row-name={menu}
			>{t(notice ? 'librarySettings.downloadBackup' : 'librarySettings.backup')}</span
		>{/if}
	<!-- A quiet mark says the file will also carry debug/ (Settings > Library, Developer mode). -->
	{#if !iconOnly && debugBackupOn()}<span
			class="debug-mark bu-muted"
			role="img"
			aria-label={t('librarySettings.backupWithDebug')}
			title={t('librarySettings.backupWithDebug')}><Bug size={16} aria-hidden="true" /></span
		>{/if}
{/snippet}

{#if settings}
	<SettingsItemButton
		data-setting="backup"
		data-trail="settings.backup"
		disabled={disabled || pending}
		aria-busy={pending}
		onclick={startBackup}
	>
		{@render label()}
	</SettingsItemButton>
{:else}
	<button
		type="button"
		class={menu
			? 'row bu-action'
			: iconOnly
				? 'bu-action icon backup-notice-download'
				: notice
					? 'bu-action btn sm backup-notice-choice'
					: 'bu-action btn sm compact-backup'}
		data-variant={menu || iconOnly ? 'quiet' : 'outline'}
		aria-label={iconOnly ? downloadLabel : undefined}
		title={iconOnly ? iconTitle : undefined}
		data-trail="library.backup"
		disabled={disabled || pending}
		aria-busy={pending}
		onclick={startBackup}
	>
		{@render label()}
	</button>
{/if}

<style>
	.compact-backup {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-block-start: 6px;
	}
	.debug-mark {
		display: inline-flex;
		flex: none;
		margin-inline-start: auto;
	}
	@media (prefers-reduced-motion: no-preference) {
		:global(.backup-spinner) {
			animation: spin 1.2s linear infinite;
		}
	}
</style>
