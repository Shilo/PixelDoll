<script lang="ts">
	import { Cloud } from '@lucide/svelte';
	import { t } from 'svelte-whisper';
	import { errorMessage, displayNestedMessage } from '../lib/i18n.ts';
	import { message, type Message } from '../lib/message.ts';
	import { downloadLibraryBackup } from './downloadLibraryBackup.ts';
	import { rememberActivation } from './experience/focus.ts';
	import LibraryBackupButton from './LibraryBackupButton.svelte';
	import { openSettings } from './settingsNavigation.svelte.ts';
	import { acknowledgeCloudSyncSetup } from './cloudSyncReminder.svelte.ts';
	import { pauseToast, resumeToast } from './state.svelte.ts';

	let {
		canSetUp,
		disabled = false,
		pending = $bindable(false),
		onsetup,
		onstop
	}: {
		canSetUp: boolean;
		disabled?: boolean;
		pending?: boolean;
		onsetup?: () => void;
		onstop?: () => void;
	} = $props();

	let feedback = $state<{ text: string | Message; error: boolean }>();

	function setup() {
		const trigger = document.querySelector<HTMLElement>(
			'.experience-header [popovertarget="experience-options"]'
		);
		if (trigger) rememberActivation(trigger);
		acknowledgeCloudSyncSetup();
		onsetup?.();
		openSettings('cloud', 'cloud-sync');
	}

	async function download() {
		feedback = undefined;
		if (onsetup) pauseToast('backup');
		try {
			if (await downloadLibraryBackup())
				feedback = { text: message('librarySettings.backupOmissions'), error: false };
		} catch (error) {
			feedback = { text: errorMessage(error), error: true };
		} finally {
			if (onsetup) resumeToast('backup');
		}
	}
</script>

<div class="backup-notice-actions" class:reminder-actions={onstop}>
	{#if canSetUp}
		<button
			type="button"
			class="bu-action btn sm backup-notice-choice"
			data-variant="outline"
			onclick={setup}
		>
			<Cloud size={20} aria-hidden="true" />
			<span>{t(onstop ? 'cloudSync.title' : 'cloudSync.reminder.setup')}</span>
		</button>
	{/if}
	<LibraryBackupButton notice {disabled} bind:pending onbackup={download} />
	{#if feedback}
		<span class="feedback" role={feedback.error ? 'alert' : 'status'}>
			{displayNestedMessage(feedback.text)}
		</span>
	{/if}
	{#if onstop}
		<button
			type="button"
			class="bu-action btn sm dismiss-choice"
			data-variant="quiet"
			onclick={onstop}
		>
			{t('cloudSync.reminder.stop')}
		</button>
	{/if}
</div>

<style>
	.backup-notice-actions {
		container-type: inline-size;
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--bu-space-1) var(--bu-space-2);
		margin-block-start: var(--bu-space-2);
	}
	.reminder-actions {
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
	.backup-notice-actions > :global(.backup-notice-choice) {
		display: flex;
		align-items: center;
		justify-content: start;
		gap: var(--bu-space-2);
		text-align: start;
	}
	.backup-notice-actions:not(.reminder-actions)
		> :global(.backup-notice-choice > span:not(.debug-mark)) {
		white-space: pre-line;
	}
	.dismiss-choice {
		grid-column: 1 / -1;
		max-inline-size: calc(100% - 44px - var(--bu-space-1));
		justify-self: start;
		text-align: start;
	}
	.backup-notice-actions :global(svg) {
		flex-shrink: 0;
	}
	.backup-notice-actions > :global(.backup-notice-choice > svg) {
		inline-size: 20px;
		block-size: 20px;
	}
	.feedback {
		grid-column: 1 / -1;
	}
	@container (max-width: 256px) {
		.reminder-actions > :global(.backup-notice-choice) {
			justify-content: center;
			padding-inline: calc(var(--bu-space-1) / 2);
			text-align: center;
		}
		.reminder-actions > :global(.backup-notice-choice > svg:not(.backup-spinner)) {
			display: none;
		}
		.backup-notice-actions:not(.reminder-actions) > :global(.backup-notice-choice) {
			flex-direction: column;
			justify-content: center;
			gap: var(--bu-space-1);
			padding-inline: var(--bu-space-1);
			text-align: center;
		}
	}
</style>
