<script lang="ts">
	// Before the first new PixelLab request of a visit in a browser that erases the library when its app restarts: the person
	// decides with that loss in view, and can back up or set up Cloud Sync first. See storageRisk.svelte.ts.
	import { t } from 'whisper-i18n/svelte';
	import { errorMessage, displayNestedMessage } from '../lib/i18n.ts';
	import { syncConfigured } from '../lib/sync/config.ts';
	import { message, type Message } from '../lib/message.ts';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import LibraryBackupButton from './LibraryBackupButton.svelte';
	import { downloadLibraryBackup } from './downloadLibraryBackup.ts';
	import { answerRisk } from './storageRisk.svelte.ts';
	import { openSettings } from './settingsNavigation.svelte.ts';
	import { desktopOffer } from './desktopOffer.svelte.ts';

	let backingUp = $state(false);
	// After a backup the person has a copy, so going ahead is no longer the risky choice.
	let backedUp = $state(false);
	let problem = $state<string | Message>();
	// As it stands when the warning opens (the reminder already asked): one found later would land between these buttons.
	const offer = desktopOffer();

	function getDesktop() {
		answerRisk(false);
		openSettings('ai-apps');
	}

	function setUpCloudSync() {
		answerRisk(false);
		openSettings('cloud', 'cloud-sync');
	}

	async function backup() {
		problem = undefined;
		try {
			// A backup that left artwork out is not a full copy: going ahead stays the risky choice.
			if (await downloadLibraryBackup()) problem = message('librarySettings.backupOmissions');
			else backedUp = true;
		} catch (error) {
			problem = errorMessage(error);
		}
	}
</script>

<ConfirmDialog
	title={t('storageRisk.title')}
	action={t(backedUp ? 'storageRisk.continueBackedUp' : 'storageRisk.continue')}
	busy={backingUp}
	problem={problem ? displayNestedMessage(problem) : ''}
	stayOnTop
	oncancel={() => answerRisk(false)}
	onconfirm={() => answerRisk(true)}
>
	<p>{t('storageRisk.body')}</p>
	{#if offer}<p>{t('storageRisk.desktop')}</p>{/if}
	{#snippet actionButton(label, disabled, activate)}
		<button
			class="bu-btn"
			data-variant={backedUp ? undefined : 'quiet'}
			data-trail="storageRisk.continue"
			{disabled}
			onclick={activate}>{label}</button
		>
	{/snippet}
	{#snippet problemAction()}
		<div class="risk-actions">
			{#if syncConfigured()}<button
					class="bu-btn"
					data-variant="primary"
					data-trail="storageRisk.cloudSync"
					disabled={backingUp}
					onclick={setUpCloudSync}>{t('storageRisk.cloudSync')}</button
				>{/if}
			<LibraryBackupButton bind:pending={backingUp} onbackup={backup} />
			{#if offer}<button
					class="bu-btn"
					data-variant="outline"
					disabled={backingUp}
					onclick={getDesktop}>{t('aiApps.getDesktop')}</button
				>{/if}
		</div>
	{/snippet}
</ConfirmDialog>

<style>
	.risk-actions {
		display: grid;
		gap: var(--bu-space-2);
		justify-items: center;
	}
	.risk-actions > :global(.compact-backup) {
		margin-block-start: 0;
	}
</style>
