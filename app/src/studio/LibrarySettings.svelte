<script lang="ts">
	import { displayStorageTabMessage, refreshTabGuidance } from './tabGuidance.svelte.ts';
	import SettingsBackupCopy from './SettingsBackupCopy.svelte';
	import SettingsItemButton from './SettingsItemButton.svelte';
	import SettingsItemToggle from './SettingsItemToggle.svelte';
	import {
		debugBackupOn,
		debugDetailsSaved,
		developerModeEnabled,
		setDebugDetails
	} from './developerMode.svelte.ts';
	import SurfaceChevron from './SurfaceChevron.svelte';
	import { onMount, tick } from 'svelte';
	import { formatNumber, t } from 'whisper-i18n/svelte';
	import ReportButton from './ReportButton.svelte';
	import { Archive, Download, Trash, TriangleAlert, Upload } from './icons.ts';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import DestructiveConfirmButton from './DestructiveConfirmButton.svelte';
	import { openerLabel } from './openerLabel.ts';
	import LibraryBackupButton from './LibraryBackupButton.svelte';
	import { displayDate, displayError, displayMessage, errorMessage } from '../lib/i18n.ts';
	import { lastLibraryBackup } from './lastBackup.svelte.ts';
	import { message, type Message } from '../lib/message.ts';
	import { app } from '../lib/app.svelte.ts';
	import { queue } from '../lib/pixellab/queue.ts';
	import { readSavedKey } from '../lib/shared-auth.ts';
	import { MAX_ZIP_BYTES } from '../lib/store/zip.ts';
	import {
		downloadArchivedBackup,
		listArchiveDownloads,
		planRestore,
		readRestoreSource,
		restoreCharacters,
		RestoreChangedError,
		type RestorePlan
	} from '../lib/store/backup.ts';
	import {
		deleteLocalWorkAndReload,
		localWorkDeletionBlocked,
		refreshRestoredLibrary,
		ui
	} from './state.svelte.ts';
	import { workspaceCopy } from '../lib/store/workspace-mode.ts';
	import { downloadLibraryBackup } from './downloadLibraryBackup.ts';
	import { downloadOriginalGenerations, saveZip } from './download.svelte.ts';
	import { fileDrop } from './fileDrop.ts';

	type RestorePreview = {
		name: string;
		add: number;
		copies: number;
		skip: number;
		edited: number;
		archived: number;
		blocked: number;
		trimmed: number;
		warning?: Message;
	};

	let {
		busy = $bindable(false),
		reviewing = $bindable(false)
	}: { busy?: boolean; reviewing?: boolean } = $props();
	let plan = $state.raw<RestorePlan>();
	$effect(() => {
		reviewing = !!plan;
		return () => (reviewing = false);
	});
	let archives = $state.raw({ localCount: 0, retainedIds: [] as string[] });
	const hasArchives = $derived(archives.localCount > 0 || archives.retainedIds.length > 0);
	let filename = $state('');
	let error = $state<Message | string>();
	/** The failure behind `error` when it was unexpected, for Report; guidance such as a too-large file has none. */
	let reportCause = $state.raw<unknown>();
	let status = $state<Message>();
	/** The section whose action `error` or `status` is about: the result shows there, not below the whole panel. */
	let place = $state<'backup' | 'originals' | 'restore' | 'archived'>('backup');
	const preview: RestorePreview | undefined = $derived(
		plan && {
			name: filename,
			add: plan.entries.filter((entry) => entry.action === 'add').length,
			copies: plan.entries.filter((entry) => entry.action === 'copy').length,
			skip: plan.entries.filter((entry) => entry.action === 'skip').length,
			edited: plan.warnings.filter((warning) => warning.code === 'editedRestore').length,
			archived: plan.source.archives?.reduce((count, pack) => count + pack.count, 0) ?? 0,
			blocked: plan.blockers.length,
			trimmed: plan.source.trimmed,
			warning: plan.source.unreadable
				? message('workspace.skippedCharacters', { count: plan.source.unreadable })
				: undefined
		}
	);
	let picker = $state<HTMLInputElement>();
	let openPicker = $state<HTMLButtonElement>();
	let review = $state<HTMLElement>();
	let keepArchived = $state(false);
	const additions = $derived(preview ? preview.add + preview.copies : 0);
	const heading = $props.id();
	const dropHint = `${heading}-drop`;
	const debugHint = `${heading}-debug`;
	const originalsHint = `${heading}-originals`;
	const show = (line: Element) => line.scrollIntoView({ block: 'nearest' });
	const keys = () => [app.key, readSavedKey()];
	const today = () => new Date().toISOString().slice(0, 10);
	onMount(() => {
		void listArchiveDownloads().then(
			(downloads) => (archives = downloads),
			(failure) => {
				error = errorMessage(failure);
				reportCause = failure;
			}
		);
	});

	async function perform(section: typeof place, action: () => Promise<void>) {
		if (busy) return;
		busy = true;
		place = section;
		error = undefined;
		reportCause = undefined;
		status = undefined;
		try {
			await action();
		} catch (failure) {
			error = errorMessage(failure);
			reportCause = failure;
		} finally {
			busy = false;
		}
	}

	// Developer mode only: backups then carry a debug/ folder (lib/debug/bundle.ts) for whoever helps with a problem.
	const debugging = $derived(developerModeEnabled() && !workspaceCopy);
	function changeDebugDetails(on: boolean) {
		if (!setDebugDetails(on)) {
			place = 'backup';
			error = message('librarySettings.debugNotSaved');
			reportCause = undefined;
			status = undefined;
		}
	}

	function backup() {
		return perform('backup', async () => {
			if (await downloadLibraryBackup()) status = message('librarySettings.backupOmissions');
		});
	}

	let confirmingDelete = $state(false);
	let deleteError = $state<Message | string>();
	let backingUp = $state(false);
	// The queue is read here because work in another tab can start or end while this confirmation is open.
	const deleteBlocked = $derived($queue && confirmingDelete ? localWorkDeletionBlocked() : '');
	const reviewBlocksDelete = $derived(
		typeof deleteError === 'object' && deleteError.key === 'librarySettings.deleteWork.review'
	);

	function reviewBeforeDelete() {
		confirmingDelete = false;
		ui.settingsOverlay = false;
		ui.sheet = 'activity';
	}

	function openDeleteConfirm() {
		deleteError = undefined;
		confirmingDelete = true;
	}

	async function backupBeforeDelete() {
		deleteError = undefined;
		try {
			if (await downloadLibraryBackup()) deleteError = message('librarySettings.backupOmissions');
		} catch (cause) {
			deleteError = errorMessage(cause);
		}
	}

	async function deleteWork() {
		if (busy || backingUp || deleteBlocked) return;
		busy = true;
		deleteError = undefined;
		try {
			await deleteLocalWorkAndReload(); // the page reloads, so busy stays set
		} catch (cause) {
			deleteError = errorMessage(cause);
			void refreshTabGuidance();
			busy = false;
		}
	}

	function downloadArchive(id?: string, number?: number) {
		return perform('archived', async () => {
			const bytes = await downloadArchivedBackup(keys(), id);
			if (bytes) saveZip(bytes, `pixeldoll-${today()}${number ? `-${number}` : ''}.archived.zip`);
			else archives = await listArchiveDownloads();
		});
	}

	let dragging = $state(false);
	const dropBlocked = () => busy || !!plan || confirmingDelete;
	const drop = fileDrop(
		dropBlocked,
		(active) => (dragging = active),
		(files) => void reviewFiles(files)
	);
	const dropActive = $derived(dragging && !dropBlocked());

	function selectFile(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const files = Array.from(input.files ?? []);
		input.value = '';
		if (files.length) void reviewFiles(files);
	}

	async function reviewFiles(files: File[]) {
		if (dropBlocked()) return;
		keepArchived = false;
		await perform('restore', async () => {
			const [file] = files;
			if (files.length !== 1 || !file) {
				error = message('openWorkspace.chooseOne');
				reportCause = undefined;
				return;
			}
			if (file.size > MAX_ZIP_BYTES) {
				error = message('librarySettings.tooLarge');
				reportCause = undefined;
				return;
			}
			filename = file.name;
			plan = await planRestore(
				await readRestoreSource(new Uint8Array(await file.arrayBuffer()), keys())
			);
		});
		await tick();
		(review ?? openPicker)?.focus();
	}

	async function leaveReview(save: boolean) {
		const reviewed = plan;
		if (save && reviewed) {
			await perform('restore', async () => {
				try {
					const result = await restoreCharacters(reviewed, {
						keepArchived,
						keys: keys(),
						copyName: (name) => t('librarySettings.restoredName', { name })
					});
					plan = undefined;
					status = result.added.length
						? message('cloudSync.import.added', { count: result.added.length })
						: message('librarySettings.archivedSaved');
					if (keepArchived) archives = await listArchiveDownloads();
					await refreshRestoredLibrary();
				} catch (cause) {
					if (!(cause instanceof RestoreChangedError)) throw cause;
					plan = cause.plan;
					error = message('librarySettings.changed');
					reportCause = undefined;
				}
			});
		} else if (!save && !busy) {
			plan = undefined;
			error = undefined;
		}
		await tick();
		(review ?? openPicker)?.focus();
	}
</script>

<svelte:window
	ondragenter={drop.enter}
	ondragleave={drop.leave}
	ondragover={drop.over}
	ondrop={drop.drop}
/>

{#snippet result(section: typeof place)}
	{#if place === section}
		{#if busy}<p class="bu-muted settings-description" role="status" {@attach show}>
				{t('common.preparing')}
			</p>{/if}
		{#if error}<p
				class="bu-notice"
				data-size="compact"
				data-tone="danger"
				role="alert"
				{@attach show}
			>
				<TriangleAlert size={14} aria-hidden="true" />{displayMessage(
					error
				)}{#if reportCause !== undefined}<ReportButton
						area="Settings"
						error={reportCause}
						message={typeof error === 'object' ? error : undefined}
					/>{/if}
			</p>{/if}
		{#if status}<p class="settings-description" role="status" {@attach show}>
				{displayMessage(status)}
			</p>{/if}
	{/if}
{/snippet}

<div class="library-settings" aria-busy={busy}>
	{#if preview}
		<section
			class="restore-review"
			aria-labelledby={heading}
			data-setting="restore"
			tabindex="-1"
			bind:this={review}
		>
			<h4 class="settings-label" id={heading}>{t('librarySettings.review')}</h4>
			<p class="bu-muted settings-description filename">{preview.name}</p>
			<dl class="restore-counts">
				<div>
					<dt>{t('librarySettings.add')}</dt>
					<dd>{formatNumber(preview.add)}</dd>
				</div>
				<div>
					<dt>{t('librarySettings.copies')}</dt>
					<dd>{formatNumber(preview.copies)}</dd>
				</div>
				<div>
					<dt>{t('librarySettings.skip')}</dt>
					<dd>{formatNumber(preview.skip)}</dd>
				</div>
				{#if preview.archived}
					<div>
						<dt>{t('librarySettings.archived')}</dt>
						<dd>{formatNumber(preview.archived)}</dd>
					</div>
				{/if}
			</dl>
			{#if preview.edited}<p class="bu-muted settings-description">
					{t('librarySettings.edited')}
				</p>{/if}
			{#if preview.warning}<p class="bu-notice" data-size="compact" data-tone="warning">
					<TriangleAlert size={14} aria-hidden="true" />{displayMessage(preview.warning)}
				</p>{/if}
			{#if preview.blocked}<p class="bu-notice" data-size="compact" data-tone="danger" role="alert">
					<TriangleAlert size={14} aria-hidden="true" />
					{t('librarySettings.incomplete', { count: preview.blocked })}<ReportButton
						message={message('librarySettings.incomplete', { count: preview.blocked })}
					/>
				</p>{/if}
			{#if preview.trimmed}<p class="bu-notice" data-size="compact" data-tone="warning">
					<TriangleAlert size={14} aria-hidden="true" />{t('librarySettings.trimmedHistory', {
						count: preview.trimmed
					})}
				</p>{/if}
			{#if preview.archived}
				<label class="check">
					<input type="checkbox" bind:checked={keepArchived} disabled={busy} />
					{t('librarySettings.keepArchived')}
				</label>
			{/if}
			<p class="bu-muted settings-description">
				{t('librarySettings.restoreHint')}
				{#if preview.archived}
					{t('librarySettings.restoreArchivedHint')}{/if}
			</p>
			<div class="restore-actions">
				<button
					type="button"
					class="btn bu-action"
					data-variant="quiet"
					disabled={busy}
					onclick={() => leaveReview(false)}
				>
					{t('common.cancel')}
				</button>
				<button
					type="button"
					class="btn primary bu-action"
					data-variant="primary"
					disabled={busy || (!additions && !(preview.archived && keepArchived))}
					onclick={() => leaveReview(true)}
					>{t(additions ? 'librarySettings.restore' : 'common.save')}</button
				>
			</div>
			{@render result('restore')}
		</section>
	{:else}
		<section class="library-task">
			<LibraryBackupButton settings disabled={busy} onbackup={backup} />
			<div class="backup-notes">
				<p class="bu-muted settings-description">
					{t(debugBackupOn() ? 'librarySettings.scopeDebug' : 'librarySettings.scope')}
				</p>
				{#if !workspaceCopy}
					{@const last = lastLibraryBackup()}
					<p class="bu-muted settings-description">
						{last
							? t('librarySettings.lastBackup', {
									date: displayDate(last, { dateStyle: 'medium', timeStyle: 'short' })
								})
							: t('librarySettings.noBackup')}
					</p>
				{/if}
			</div>
			{@render result('backup')}
			{#if debugging}
				<SettingsItemToggle
					setting="debug-details"
					aria-describedby={debugHint}
					checked={debugDetailsSaved()}
					disabled={busy}
					onchange={(event) => changeDebugDetails(event.currentTarget.checked)}
				>
					<span class="row-name">{t('librarySettings.debugDetails')}</span>
				</SettingsItemToggle>
				<p class="bu-muted settings-description" id={debugHint}>
					{t('librarySettings.debugDetailsHint')}
				</p>
			{/if}
		</section>
		<hr class="bu-separator" />
		<section class="library-task">
			<SettingsItemButton
				data-setting="originals"
				disabled={busy}
				aria-describedby={originalsHint}
				onclick={() => perform('originals', () => downloadOriginalGenerations())}
			>
				<Download size={18} aria-hidden="true" />
				{t('librarySettings.originals')}
			</SettingsItemButton>
			<p class="bu-muted settings-description" id={originalsHint}>
				{t('librarySettings.originalsHint')}
			</p>
			{@render result('originals')}
		</section>
		<hr class="bu-separator" />
		<section class="library-task">
			<input
				type="file"
				accept=".zip,application/zip"
				bind:this={picker}
				onchange={selectFile}
				oncancel={(event) => {
					event.stopPropagation();
					openPicker?.focus();
				}}
				hidden
			/>
			<SettingsItemButton
				data-setting="restore"
				disabled={busy}
				variant={dropActive ? 'primary' : 'outline'}
				aria-describedby={dropHint}
				bind:element={openPicker}
				onclick={() => picker?.click()}
			>
				<Upload size={18} aria-hidden="true" />
				{t('librarySettings.restoreFromBackup')}
				<SurfaceChevron />
			</SettingsItemButton>
			<p id={dropHint} class={['settings-description', { 'bu-muted': !dropActive }]} role="status">
				{t(dropActive ? 'openWorkspace.release' : 'librarySettings.dropHint')}
			</p>
			<p class="bu-muted settings-description">{t('librarySettings.restoreHint')}</p>
			{@render result('restore')}
		</section>
		{#if hasArchives}
			<hr class="bu-separator" />
			<section class="library-task">
				<h4 class="settings-label">{t('librarySettings.archived')}</h4>
				{#if archives.localCount}
					<p class="bu-muted settings-description">
						{t('librarySettings.archivedHint', { count: archives.localCount })}
					</p>
				{/if}
				{#each [...(archives.localCount ? [undefined] : []), ...archives.retainedIds] as id, index (id)}
					{@const number = id ? index + (archives.localCount ? 0 : 1) : undefined}
					<SettingsItemButton disabled={busy} onclick={() => downloadArchive(id, number)}>
						<Archive size={18} aria-hidden="true" />
						{t('librarySettings.downloadArchived')}{#if number}
							({formatNumber(number)}){/if}
					</SettingsItemButton>
				{/each}
				{@render result('archived')}
			</section>
		{/if}
	{/if}
	{#if !preview}<SettingsBackupCopy separated />{/if}
	{#if !preview && !workspaceCopy}
		<hr class="bu-separator" />
		<section class="library-task" data-setting="delete-work">
			<p class="bu-muted settings-description">{t('librarySettings.deleteWork.description')}</p>
			<button
				type="button"
				class="bu-btn delete-work"
				data-variant="danger"
				disabled={busy}
				onclick={openDeleteConfirm}
			>
				<Trash size={16} aria-hidden="true" />
				<span class="row-name">{openerLabel(t('librarySettings.deleteWork.action'))}</span>
				<SurfaceChevron />
			</button>
		</section>
	{/if}
	{#if confirmingDelete}
		<ConfirmDialog
			title={t('librarySettings.deleteWork.title')}
			action={t('librarySettings.deleteWork.deleteAll')}
			busyAction={backingUp ? t('librarySettings.deleteWork.deleteAll') : t('common.deleting')}
			busy={busy || backingUp}
			problem={deleteError
				? displayStorageTabMessage(deleteError)
				: deleteBlocked
					? displayError(deleteBlocked)
					: ''}
			blocked={!!deleteBlocked}
			oncancel={() => (confirmingDelete = false)}
			onconfirm={() => void deleteWork()}
		>
			<p>{t('librarySettings.deleteWork.body')}</p>
			{#snippet actionButton(label, disabled, onconfirm)}
				{#key disabled}
					<DestructiveConfirmButton
						{label}
						confirmLabel={t('librarySettings.deleteWork.confirm')}
						{disabled}
						{onconfirm}
					/>
				{/key}
			{/snippet}
			<p class="bu-muted">{t('librarySettings.deleteWork.kept')}</p>
			{#snippet problemAction()}
				<div class="delete-actions">
					{#if reviewBlocksDelete}
						<button class="bu-action" data-variant="outline" onclick={reviewBeforeDelete}>
							{t('activity.title')}
						</button>
					{/if}
					<!-- While it runs, the dialog stays open and Delete waits, so the deletion never races its own backup. -->
					<LibraryBackupButton
						disabled={busy}
						bind:pending={backingUp}
						onbackup={backupBeforeDelete}
					/>
				</div>
			{/snippet}
		</ConfirmDialog>
	{/if}
</div>

<style>
	.library-settings,
	.restore-review {
		display: grid;
		gap: 16px;
	}
	.library-task {
		display: grid;
		gap: 8px;
	}
	.backup-notes {
		display: grid;
		gap: 6px;
	}
	.library-settings .bu-notice {
		margin: 0;
	}
	.library-settings hr {
		margin-block: 0;
	}
	.filename {
		overflow-wrap: anywhere;
	}
	.restore-counts {
		margin: 0;
	}
	.restore-counts div {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 1rem;
	}
	.restore-counts dd {
		margin: 0;
		font-variant-numeric: tabular-nums;
	}
	.delete-work {
		display: flex;
		align-items: center;
		gap: 8px;
		inline-size: 100%;
		min-height: 44px;
		text-align: start;
		white-space: normal;
	}
	.delete-actions {
		display: grid;
		gap: 6px;
		justify-items: start;
		margin-block-start: -2px;
	}
	.delete-actions > :global(.compact-backup) {
		margin-block-start: 0;
	}
	.restore-actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: end;
		gap: 0.5rem;
		margin-top: 0.75rem;
	}
	.restore-actions .btn {
		min-inline-size: 0;
		max-inline-size: 100%;
		height: auto;
		min-height: var(--ctl-h);
		padding-block: 8px;
		white-space: normal;
	}
</style>
