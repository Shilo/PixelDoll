<script lang="ts">
	import { t } from 'whisper-i18n/svelte';
	import { errorMessage, displayNestedMessage } from '../lib/i18n.ts';
	import { message, type Message } from '../lib/message.ts';
	import { downloadLibraryBackup } from './downloadLibraryBackup.ts';
	import { rememberActivation } from './experience/focus.ts';
	import LibraryBackupButton from './LibraryBackupButton.svelte';
	import { openSettings } from './settingsNavigation.svelte.ts';
	import { acknowledgeCloudSyncSetup } from './cloudSyncReminder.svelte.ts';
	import { syncConfigured } from '../lib/sync/config.ts';
	import { cloudSyncConnected, cloudSyncNeedsAttention } from './cloudSyncAttention.svelte.ts';
	import { desktopOffer } from './desktopOffer.svelte.ts';

	let {
		pending = $bindable(false),
		atRisk = false,
		onstop
	}: {
		pending?: boolean;
		/** A restart will erase the library: the backup is spelled out and the reminder cannot be turned off. */
		atRisk?: boolean;
		onstop: () => void;
	} = $props();

	let feedback = $state<{ text: string | Message; error: boolean }>();

	function setup() {
		const trigger = document.querySelector<HTMLElement>(
			'.experience-header [popovertarget="experience-options"]'
		);
		if (trigger) rememberActivation(trigger);
		acknowledgeCloudSyncSetup();
		openSettings('cloud', 'cloud-sync');
	}

	async function download() {
		feedback = undefined;
		try {
			if (await downloadLibraryBackup())
				feedback = { text: message('librarySettings.backupOmissions'), error: false };
		} catch (error) {
			feedback = { text: errorMessage(error), error: true };
		}
	}
</script>

<div class="backup-notice-actions" class:at-risk={atRisk}>
	{#if !atRisk || (syncConfigured() && (!cloudSyncConnected() || cloudSyncNeedsAttention()))}<button
			type="button"
			class="bu-action btn sm backup-notice-choice"
			data-variant="primary"
			onclick={setup}
		>
			<span>{t('cloudSync.reminder.action')}</span>
		</button>{/if}
	<LibraryBackupButton iconOnly={!atRisk} bind:pending onbackup={download} />
	{#if atRisk && desktopOffer()}
		<button
			type="button"
			class="bu-action btn sm backup-notice-desktop"
			data-variant="outline"
			onclick={() => openSettings('ai-apps')}>{t('installChoice.desktop')}</button
		>
	{/if}
	{#if !atRisk}
		<button type="button" class="bu-action btn sm" data-variant="quiet" onclick={onstop}>
			{t('cloudSync.reminder.stop')}
		</button>
	{/if}
	{#if feedback}
		<span class="feedback" role={feedback.error ? 'alert' : 'status'}>
			{displayNestedMessage(feedback.text)}
		</span>
	{/if}
</div>

<style>
	.backup-notice-actions {
		container-type: inline-size;
		display: grid;
		gap: var(--bu-space-1) var(--bu-space-2);
		margin-block-start: var(--bu-space-2);
		grid-template-columns: minmax(0, max-content) 44px minmax(0, max-content);
		column-gap: var(--bu-space-1);
	}
	.backup-notice-actions > :global(button) {
		min-inline-size: 0;
		block-size: auto;
		min-block-size: 44px;
		padding: var(--bu-space-1) var(--bu-space-2);
		font-size: var(--bu-small);
		line-height: var(--bu-line-height);
		white-space: normal;
		overflow-wrap: anywhere;
		hyphens: auto;
	}
	.backup-notice-actions.at-risk {
		grid-template-columns: minmax(0, max-content) minmax(0, max-content);
	}
	.backup-notice-actions > :global(.compact-backup) {
		margin-block-start: 0;
	}
	.backup-notice-actions > :global(.backup-notice-choice) {
		text-align: center;
	}
	.feedback,
	.backup-notice-desktop {
		grid-column: 1 / -1;
	}
	@container (max-width: 256px) {
		.backup-notice-actions > :global(button) {
			padding-inline: var(--bu-space-1);
		}
	}
</style>
