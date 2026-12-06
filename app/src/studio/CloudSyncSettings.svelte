<script lang="ts">
	// Settings › Cloud Sync: connect a provider, see whether saves reached the cloud, settle conflicts, restore an earlier
	// version, recover from a downloaded copy, and leave. Loaded on demand, so the sync client stays out of startup.
	import { onMount, tick } from 'svelte';
	import { getLocale, t, type WhisperKey } from 'svelte-whisper';
	import {
		cloudSync,
		conflicts as openConflicts,
		connect,
		prepareCloudDeletion,
		disconnect,
		importFolder,
		keepBothCharacters,
		rebuild,
		resolve,
		retrySync,
		restoreVersion,
		start,
		SYNC_LOCKS_REQUIRED,
		syncNow,
		versions,
		type CloudState
	} from '../lib/sync/client.ts';
	import { CANCELED, NO_DRIVE_ACCESS, NOT_CONFIGURED, SUPERSEDED } from '../lib/sync/auth/auth.ts';
	import { SYNC_CONFIG } from '../lib/sync/config.ts';
	import {
		clearCloudSignInRecovery,
		cloudRestoredLocalDeletions,
		cloudSignInRecovery
	} from './cloudSyncAttention.svelte.ts';
	import { cloudSyncReminderOff, enableCloudSyncReminders } from './cloudSyncReminder.svelte.ts';
	import { stableStringify } from '../lib/image/hash.ts';
	import { displayMove } from './displayMove.ts';
	import { formatList } from './displayDirectionProblem.ts';
	import { connectGitHub } from '../lib/sync/github-connection.ts';
	import type { ConflictNote } from '../lib/sync/core/engine.ts';
	import { conflictChoices } from '../lib/sync/core/merge.ts';
	import { SyncError } from '../lib/sync/providers/types.ts';
	import { copyShell } from '../lib/equipment/copy.ts';
	import { putItem, slotLadder } from '../lib/items/items.ts';
	import { newItemExportId, withDefaultItemExportIds } from '../lib/store/identity.ts';
	import type { Item, Manifest } from '../lib/store/manifest.ts';
	import { removeItems, type DressedRecord } from '../lib/store/project.ts';
	import { displayDate, displayError } from '../lib/i18n.ts';
	import { openSettings } from './settingsNavigation.svelte.ts';
	import { store } from './state.svelte.ts';
	import {
		Cloud,
		ExternalLink,
		LoaderCircle,
		LogOut,
		RefreshCw,
		TriangleAlert,
		Unplug,
		Upload
	} from './icons.ts';
	import SettingsItemButton from './SettingsItemButton.svelte';
	import GitHubTeamSettings from './GitHubTeamSettings.svelte';
	import SurfaceChevron from './SurfaceChevron.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import DestructiveConfirmButton from './DestructiveConfirmButton.svelte';
	import { openerLabel } from './openerLabel.ts';

	type Version = Awaited<ReturnType<typeof versions>>[number];

	const providers = {
		google: { name: 'Google Drive', manage: 'https://myaccount.google.com/connections' },
		dropbox: { name: 'Dropbox', manage: 'https://www.dropbox.com/account/connected_apps' },
		github: { name: 'GitHub', manage: 'https://github.com/settings/apps/authorizations' }
	};
	type Provider = keyof typeof providers;
	const statusLabels = {
		local: 'cloudSync.status.local',
		idle: 'cloudSync.status.local',
		syncing: 'cloudSync.status.syncing',
		synced: 'cloudSync.status.synced',
		conflict: 'cloudSync.status.conflict',
		offline: 'cloudSync.status.offline',
		reconnect: 'cloudSync.status.reconnect',
		'cloud-full': 'cloudSync.status.cloudFull',
		update: 'cloudSync.status.update',
		missing: 'cloudSync.status.missing',
		failed: 'cloudSync.status.failed'
	} satisfies Record<CloudState['status'], WhisperKey>;
	const signInErrors: Record<string, WhisperKey> = {
		[NOT_CONFIGURED]: 'cloudSync.notConfigured',
		[CANCELED]: 'cloudSync.canceled',
		[SUPERSEDED]: 'connectSheet.connectionChanged',
		[NO_DRIVE_ACCESS]: 'cloudSync.noDriveAccess',
		[SYNC_LOCKS_REQUIRED]: 'cloudSync.locksRequired'
	};

	const googleAvailable = !!(SYNC_CONFIG.googleClientId && SYNC_CONFIG.tokenEndpoint);
	const dropboxAvailable = !!SYNC_CONFIG.dropboxAppKey;
	const githubAvailable = !!(SYNC_CONFIG.githubClientId && SYNC_CONFIG.tokenEndpoint);
	const provider = $derived($cloudSync.provider);
	const readOnly = $derived(provider === 'github' && $cloudSync.readOnly);
	const locksRequired = $derived($cloudSync.error === SYNC_LOCKS_REQUIRED);
	let busy = $state(false);
	let ready = $state(false);
	let connectingTeam = $state(false);
	let problem = $state('');
	let problemNotice = $state<HTMLParagraphElement>();
	let done = $state('');
	let now = $state(Date.now());
	let pending = $state.raw<[string, ConflictNote[]][]>([]);
	let character = $state('');
	let history = $state.raw<Version[]>([]);
	let restoring = $state<Version>();
	let confirmingDelete = $state.raw<{ destination: string; remove: () => Promise<void> }>();
	let confirmingRebuild = $state.raw<CloudState>();
	let confirmingConflictDelete = $state.raw<{ record: string; note: ConflictNote }>();
	let readingHistory = $state(false);
	let picker = $state<HTMLInputElement>();
	let openPicker = $state<HTMLButtonElement>();
	const characters = $derived(store.projects.filter((entry) => !entry.demo && !entry.dev));
	const statusId = $props.id();

	onMount(() => {
		void start()
			.catch((error: unknown) => (problem = displayError(error)))
			.finally(() => (ready = true));
		const clock = setInterval(() => (now = Date.now()), 30_000);
		return () => clearInterval(clock);
	});

	// Open conflicts follow the count the client publishes.
	$effect(() => {
		const count = $cloudSync.conflicts;
		let live = true;
		if (!provider || !count) pending = [];
		else
			openConflicts().then(
				(notes) => {
					if (live) pending = [...notes];
				},
				(error: unknown) => {
					if (live) problem = displayError(error);
				}
			);
		return () => {
			live = false;
		};
	});

	$effect(() => {
		const id = character;
		let live = true;
		history = [];
		readingHistory = !!(provider && id);
		if (provider && id)
			void versions(id).then(
				(list) => {
					if (live) {
						readingHistory = false;
						history = list.filter((entry) => !entry.current && !entry.deleted);
					}
				},
				(error: unknown) => {
					if (live) {
						readingHistory = false;
						problem = displayError(error);
					}
				}
			);
		return () => {
			live = false;
		};
	});

	function signInError(error: string | undefined) {
		if (!error) return '';
		const key = signInErrors[error];
		return key ? t(key) : error;
	}

	function savedAgo(at: number) {
		const seconds = Math.round((at - now) / 1000);
		if (seconds > -60) return t('cloudSync.status.syncedJustNow');
		const format = new Intl.RelativeTimeFormat(getLocale() || 'en', { numeric: 'auto' });
		const minutes = Math.round(seconds / 60);
		const hours = Math.round(minutes / 60);
		const time =
			minutes > -60
				? format.format(minutes, 'minute')
				: hours > -24
					? format.format(hours, 'hour')
					: format.format(Math.round(hours / 24), 'day');
		return t('cloudSync.status.syncedAgo', { time });
	}

	const statusText = $derived.by(() => {
		const { status, syncedAt } = $cloudSync;
		if (provider === 'github' && status === 'missing') return t('github.missing');
		if (readOnly) {
			if (status === 'syncing') return t('github.working');
			if (status === 'conflict') return t('github.readOnlyConflicts');
			if (status === 'synced') return t('github.readOnlySynced');
			if (status === 'offline') return t('github.readOnlyOffline');
			if (status === 'failed') return t('github.readOnlyFailed');
		}
		return status === 'synced' && syncedAt ? savedAgo(syncedAt) : t(statusLabels[status]);
	});

	async function run(action: () => Promise<unknown>, success?: () => string) {
		if (busy || connectingTeam) return;
		busy = true;
		problem = '';
		done = '';
		try {
			await action();
			if (success) done = success();
		} catch (error) {
			problem = error instanceof SyncError ? signInError(error.message) : displayError(error);
			if (!restoring && !confirmingDelete && !confirmingRebuild && !confirmingConflictDelete) {
				await tick();
				problemNotice?.scrollIntoView({ block: 'nearest' });
			}
		} finally {
			busy = false;
		}
	}

	const connectTo = (kind: Provider) =>
		run(() => {
			clearCloudSignInRecovery();
			return connect(kind);
		});

	function describe(note: ConflictNote) {
		const [root, list] = note.path;
		if (!note.path.length) return t('cloudSync.conflicts.whole');
		if (note.path.length === 3 && root === 'manifest' && list === 'items')
			return ((note.a ?? note.b) as Item | undefined)?.name ?? String(note.path[2]);
		return String(note.path.at(-1));
	}

	const isItem = (note: ConflictNote) =>
		note.path.length === 3 && note.path[0] === 'manifest' && note.path[1] === 'items';

	function characterLabel(id: string) {
		return (
			store.projects.find((entry) => entry.id === id)?.name ?? t('cloudSync.conflicts.unnamed')
		);
	}

	/** Keep this device's item and add the other device's as a copy with its own ids and materials. */
	function keepBothItems(record: string, note: ConflictNote) {
		return resolve(record, note, 'live', (value) => {
			const body = value as { manifest: Manifest } | undefined;
			if (!body) throw new Error(t('cloudSync.conflicts.failed'));
			const other = conflictChoices(note).other as Item;
			const { manifest } = body;
			const { item, materials } = copyShell(manifest, other, {}, manifest, other.coverage ?? []);
			// The same character: the other device's coverage and checks still describe the copy as drawn.
			if (other.coverage) item.coverage = other.coverage;
			else delete item.coverage;
			if (other.qa) item.qa = structuredClone(other.qa);
			else delete item.qa;
			manifest.items = withDefaultItemExportIds(manifest.items);
			item.exportId = newItemExportId(manifest.items, item);
			putItem(manifest, item, slotLadder(manifest.rig));
			manifest.materials.push(...materials);
			return body;
		});
	}

	function summaryManifest(value: unknown) {
		const manifest = (value as DressedRecord | undefined)?.manifest;
		return Array.isArray(manifest?.rig?.animations) &&
			manifest.rig.animations.every((clip) => typeof clip?.id === 'string') &&
			Array.isArray(manifest.items) &&
			manifest.items.every((item) => Array.isArray(item?.layers) && item.layers.every(Boolean))
			? manifest
			: undefined;
	}

	function describeChoice(value: unknown, note: ConflictNote) {
		if (typeof value === 'string' || typeof value === 'number') return String(value);
		if (!value || typeof value !== 'object') return '';
		const entry = value as Partial<DressedRecord> & { name?: unknown };
		if (typeof entry.name === 'string') return entry.name;
		const manifest = note.path.length ? undefined : summaryManifest(entry);
		if (!manifest) return '';
		const before = summaryManifest(note.base);
		const clips = manifest.rig.animations;
		const base = manifest.items.find(({ id }) => id === manifest.rig.baseItem);
		const original = before?.items.find(({ id }) => id === before.rig.baseItem);
		const changes = clips
			.filter(
				(clip) =>
					stableStringify([clip, base?.layers.map((layer) => layer.cells?.[clip.id])]) !==
					stableStringify([
						before?.rig.animations.find(({ id }) => id === clip.id),
						original?.layers.map((layer) => layer.cells?.[clip.id])
					])
			)
			.map((clip) => displayMove(clip.id, clips));
		const equipped = new Set(Object.values(entry.dress?.current?.items ?? {}));
		const items = manifest.items
			.filter(({ id }) => id !== manifest.rig.baseItem && equipped.has(id))
			.map(({ name }) => name);
		return [
			typeof manifest.name === 'string' ? manifest.name : '',
			formatList([...new Set([...changes, ...items])].slice(0, 4))
		]
			.filter(Boolean)
			.join(' · ');
	}

	function chooseOther(record: string, note: ConflictNote) {
		const itemId = note.path[2];
		if (conflictChoices(note).other === undefined && isItem(note) && typeof itemId === 'string') {
			return resolve(record, note, 'other', (value) => {
				const body = value as DressedRecord | undefined;
				if (!body) throw new Error(t('cloudSync.conflicts.failed'));
				removeItems(body, new Set([itemId]));
				return body;
			});
		}
		return resolve(record, note, 'other');
	}

	function choose(record: string, note: ConflictNote, keep: 'live' | 'other' | 'both') {
		return run(async () => {
			const settled =
				keep === 'both'
					? note.path.length
						? await keepBothItems(record, note)
						: await keepBothCharacters(record, note)
					: keep === 'other'
						? await chooseOther(record, note)
						: await resolve(record, note, 'live');
			if (!settled) throw new Error(t('cloudSync.conflicts.failed'));
			pending = [...(await openConflicts())];
			confirmingConflictDelete = undefined;
		});
	}

	function restore(version: Version) {
		return run(
			async () => {
				if (!(await restoreVersion(character, version.id)))
					throw new Error(t('cloudSync.restore.failed'));
				restoring = undefined;
				const id = character;
				history = (await versions(id)).filter((entry) => !entry.current && !entry.deleted);
			},
			() => t('cloudSync.restore.done')
		);
	}

	async function importFiles(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const files = Array.from(input.files ?? []);
		input.value = '';
		if (!files.length) return;
		let added = 0;
		await run(
			async () => {
				try {
					added = await importFolder(
						await Promise.all(files.map(async (file) => new Uint8Array(await file.arrayBuffer())))
					);
				} catch (error) {
					if (error instanceof SyncError && error.code === 'update')
						throw new Error(t('cloudSync.status.update'));
					throw error;
				}
			},
			() => (added ? t('cloudSync.import.added', { count: added }) : t('cloudSync.import.none'))
		);
		await tick();
		openPicker?.focus();
	}

	function confirmDelete() {
		return run(async () => {
			if (!confirmingDelete) return;
			await confirmingDelete.remove();
			confirmingDelete = undefined;
		});
	}

	function dateOf(version: Version) {
		return version.at
			? displayDate(version.at, { dateStyle: 'medium', timeStyle: 'short' })
			: t('cloudSync.restore.unknownTime');
	}
</script>

<div class="cloud-sync" aria-busy={busy}>
	{#if cloudSignInRecovery() || $cloudSync.dropboxSignInFailed}
		<p class="notice warn small" role="alert">
			<TriangleAlert size={14} aria-hidden="true" />
			{t(
				cloudSignInRecovery() ? 'cloudSync.signInContextMissing' : 'cloudSync.dropboxSignInFailed'
			)}
		</p>
	{/if}
	{#each cloudRestoredLocalDeletions() as name, index (index)}
		<p class="bu-muted settings-description">{t('cloudSync.restoredLocalDeletion', { name })}</p>
	{/each}
	{#if problem}<p class="notice bad small action-problem" role="alert" bind:this={problemNotice}>
			<TriangleAlert size={14} aria-hidden="true" />{problem}
		</p>{/if}
	{#if !provider}
		<section class="cloud-task">
			<p class="bu-muted settings-description">{t('cloudSync.intro')}</p>
			{#if googleAvailable}
				<SettingsItemButton disabled={busy || connectingTeam} onclick={() => connectTo('google')}>
					<Cloud size={18} aria-hidden="true" />
					{t('cloudSync.connectGoogle')}
				</SettingsItemButton>
			{/if}
			{#if dropboxAvailable}
				<SettingsItemButton disabled={busy || connectingTeam} onclick={() => connectTo('dropbox')}>
					<Cloud size={18} aria-hidden="true" />
					{t('cloudSync.connectDropbox')}
				</SettingsItemButton>
			{/if}
			{#if !googleAvailable && !dropboxAvailable && !githubAvailable}
				<p class="bu-muted settings-description">{t('cloudSync.notConfigured')}</p>
			{/if}
			<p class="bu-muted settings-description" aria-live="polite">
				{t('cloudSync.status.local')}
			</p>
			{#if $cloudSync.error}<p class="notice warn small" role="alert">
					<TriangleAlert size={14} aria-hidden="true" />{signInError($cloudSync.error)}
				</p>{/if}
			{#if cloudSyncReminderOff()}
				<SettingsItemButton onclick={enableCloudSyncReminders}>
					{t('cloudSync.reminder.enable')}
				</SettingsItemButton>
			{/if}
		</section>
	{:else}
		<section class="cloud-task" aria-labelledby={statusId}>
			<div class="account">
				<h4 class="settings-label" id={statusId}>{providers[provider].name}</h4>
				{#if $cloudSync.email}<p class="bu-muted settings-description email">
						{$cloudSync.email}
					</p>{/if}
				{#if provider === 'github' && $cloudSync.repository}
					<p class="bu-muted settings-description email"><bdi>{$cloudSync.repository}</bdi></p>
					{#if $cloudSync.folder}<p class="bu-muted settings-description email">
							<bdi>{$cloudSync.folder}/</bdi>
						</p>{/if}
				{/if}
			</div>
			{#if readOnly}
				<p class="settings-label">{t('github.readOnly')}</p>
				<p class="bu-muted settings-description">{t('github.readOnlyHint')}</p>
			{/if}
			{#if statusText}
				<p
					class={['settings-description', { attention: $cloudSync.status !== 'synced' }]}
					aria-live="polite"
				>
					{#if $cloudSync.status === 'syncing'}
						<span class="sync-spinner" role="progressbar" aria-label={statusText}>
							<LoaderCircle size={14} aria-hidden="true" />
						</span>
					{/if}
					{statusText}
				</p>
			{/if}
			{#if $cloudSync.status === 'syncing'}
				{#if $cloudSync.downloaded}
					<p class="bu-muted settings-description">
						{t('cloudSync.downloaded', {
							count: new Intl.NumberFormat(getLocale()).format($cloudSync.downloaded)
						})}
					</p>
				{/if}
				{#if $cloudSync.uploaded}
					<p class="bu-muted settings-description">
						{t('cloudSync.uploaded', {
							count: new Intl.NumberFormat(getLocale()).format($cloudSync.uploaded)
						})}
					</p>
				{/if}
			{/if}
			{#if $cloudSync.status === 'failed'}
				{#if $cloudSync.error}<p class="bu-muted settings-description">
						{#if $cloudSync.failedRecord}<strong
								><bdi>{characterLabel($cloudSync.failedRecord)}</bdi></strong
							><br />{/if}
						{signInError($cloudSync.error)}
					</p>{/if}
				{#if !locksRequired}
					<SettingsItemButton disabled={busy} onclick={() => run(retrySync)}>
						<RefreshCw size={18} aria-hidden="true" />{t('cloudSync.retry')}
					</SettingsItemButton>
				{/if}
			{:else if $cloudSync.status === 'reconnect'}
				<SettingsItemButton disabled={busy} onclick={() => connectTo(provider)}>
					<RefreshCw size={18} aria-hidden="true" />{t('cloudSync.reconnect')}
				</SettingsItemButton>
			{:else if $cloudSync.status === 'cloud-full'}
				<p class="bu-muted settings-description">{t('cloudSync.cloudFullHint')}</p>
				<SettingsItemButton disabled={busy} onclick={() => run(syncNow)}>
					<RefreshCw size={18} aria-hidden="true" />{t('cloudSync.retry')}
				</SettingsItemButton>
			{:else if $cloudSync.status === 'update'}
				<p class="bu-muted settings-description">{t('cloudSync.updateHint')}</p>
			{:else if $cloudSync.status === 'missing'}
				<SettingsItemButton disabled={busy} onclick={() => run(syncNow)}>
					<RefreshCw size={18} aria-hidden="true" />{t('cloudSync.retry')}
				</SettingsItemButton>
				{#if !readOnly}
					<p class="bu-muted settings-description">{t('cloudSync.missingHint')}</p>
					<SettingsItemButton
						disabled={busy || !characters.length}
						onclick={() => {
							problem = '';
							confirmingRebuild = $cloudSync;
						}}
					>
						<RefreshCw size={18} aria-hidden="true" />{openerLabel(t('cloudSync.rebuild'))}
					</SettingsItemButton>
				{/if}
			{/if}
		</section>

		{#if !readOnly && pending.length}
			<hr class="bu-separator" />
			<section class="cloud-task" aria-labelledby="{statusId}-conflicts">
				<h4 class="settings-label" id="{statusId}-conflicts">{t('cloudSync.conflicts.title')}</h4>
				<p class="bu-muted settings-description">{t('cloudSync.conflicts.hint')}</p>
				{#each pending as [record, notes] (record)}
					<div class="conflict-character">
						<h5 class="settings-label"><bdi>{characterLabel(record)}</bdi></h5>
						{#each notes as note (`${note.path.join('/')}:${note.aRev}:${note.bRev}`)}
							{@const { live, other } = conflictChoices(note)}
							<div class="conflict">
								<p class="settings-description"><bdi>{describe(note)}</bdi></p>
								<div class="choices">
									<button
										type="button"
										class="bu-btn"
										data-variant="outline"
										disabled={busy}
										onclick={() => choose(record, note, 'live')}
										>{t('cloudSync.conflicts.keepThis')}
										{#if describeChoice(live, note)}<bdi>{describeChoice(live, note)}</bdi
											>{/if}</button
									>
									<button
										type="button"
										class="bu-btn"
										data-variant="outline"
										disabled={busy}
										onclick={() => {
											if (other !== undefined) return choose(record, note, 'other');
											problem = '';
											confirmingConflictDelete = { record, note };
										}}
										>{t(
											other === undefined
												? 'cloudSync.conflicts.keepDeletion'
												: 'cloudSync.conflicts.keepOther'
										)}
										{#if describeChoice(other, note)}<bdi>{describeChoice(other, note)}</bdi
											>{/if}</button
									>
									{#if (!note.path.length || isItem(note)) && live !== undefined && other !== undefined}
										<button
											type="button"
											class="bu-btn"
											data-variant="outline"
											disabled={busy}
											onclick={() => choose(record, note, 'both')}
											>{t('cloudSync.conflicts.keepBoth')}</button
										>
									{/if}
								</div>
							</div>
						{/each}
					</div>
				{/each}
			</section>
		{/if}

		{#if !readOnly && !locksRequired}
			<hr class="bu-separator" />
			<section class="cloud-task" aria-labelledby="{statusId}-restore">
				<h4 class="settings-label" id="{statusId}-restore">{t('cloudSync.restore.title')}</h4>
				<button
					class="bu-action btn"
					data-variant="outline"
					onclick={() => openSettings('trash', 'cloud-recovery')}>{t('cloudRecovery.open')}</button
				>
				<select
					class="bu-input input"
					aria-label={t('cloudSync.restore.character')}
					disabled={busy || !characters.length}
					bind:value={character}
				>
					<option value="">{t('cloudSync.restore.choose')}</option>
					{#each characters as entry (entry.id)}<option value={entry.id}>{entry.name}</option
						>{/each}
				</select>
				{#if readingHistory}
					<p class="bu-muted settings-description" role="status">{t('common.preparing')}</p>
				{:else if character}
					{#each history as version (version.id)}
						<div class="version">
							<span class="settings-description">{dateOf(version)}</span>
							<button
								type="button"
								class="bu-btn"
								data-variant="outline"
								disabled={busy}
								onclick={() => {
									problem = '';
									restoring = version;
								}}>{openerLabel(t('cloudSync.restore.action'))}</button
							>
						</div>
					{:else}
						<p class="bu-muted settings-description">{t('cloudSync.restore.none')}</p>
					{/each}
				{/if}
			</section>
		{/if}
	{/if}

	{#if ready && githubAvailable && provider !== 'github' && navigator.locks}
		<hr class="bu-separator" />
		<GitHubTeamSettings
			disabled={busy}
			libraryActive={!!provider}
			bind:connecting={connectingTeam}
			onsignin={() => void run(connectGitHub)}
		/>
	{/if}
	<hr class="bu-separator" />
	<section class="cloud-task">
		<input
			type="file"
			accept=".zip,application/zip"
			multiple
			hidden
			bind:this={picker}
			onchange={importFiles}
			oncancel={(event) => {
				event.stopPropagation();
				openPicker?.focus();
			}}
		/>
		<SettingsItemButton
			disabled={busy || connectingTeam}
			aria-describedby="{statusId}-import"
			bind:element={openPicker}
			onclick={() => picker?.click()}
		>
			<Upload size={18} aria-hidden="true" />
			{t('cloudSync.import.title')}
			<SurfaceChevron />
		</SettingsItemButton>
		<p id="{statusId}-import" class="bu-muted settings-description">{t('cloudSync.import.hint')}</p>
	</section>

	{#if provider}
		<hr class="bu-separator" />
		<section class="cloud-task">
			<SettingsItemButton disabled={busy} onclick={() => run(disconnect)}>
				<LogOut size={18} aria-hidden="true" />{t('cloudSync.disconnect')}
			</SettingsItemButton>
			<p class="bu-muted settings-description">
				{t(provider === 'github' ? 'github.disconnectHint' : 'cloudSync.disconnectHint')}
			</p>
			<a
				class="bu-action settings-link"
				data-variant="outline"
				href={providers[provider].manage}
				target="_blank"
				rel="noreferrer"
			>
				<Unplug size={18} aria-hidden="true" />
				<span>{t('cloudSync.manageApps')}</span>
				<ExternalLink size={16} aria-hidden="true" />
			</a>
		</section>
	{/if}
	{#if provider && provider !== 'github' && !locksRequired}
		<hr class="bu-separator" />
		<section class="cloud-task">
			<p class="bu-muted settings-description">{t('cloudSync.delete.description')}</p>
			<button
				type="button"
				class="bu-btn delete-cloud"
				data-variant="danger"
				disabled={busy}
				onclick={() => {
					problem = '';
					confirmingDelete = {
						destination: $cloudSync.email || providers[provider].name,
						remove: prepareCloudDeletion()
					};
				}}
			>
				<span class="row-name">{openerLabel(t('cloudSync.delete.action'))}</span>
				<SurfaceChevron />
			</button>
		</section>
	{/if}

	{#if done}<p class="settings-description" role="status">{done}</p>{/if}
</div>

{#if confirmingConflictDelete && !readOnly}
	{@const target = confirmingConflictDelete}
	<ConfirmDialog
		title={t('cloudSync.conflicts.keepDeletion')}
		action={t('common.delete')}
		busyAction={t('common.deleting')}
		{busy}
		{problem}
		oncancel={() => (confirmingConflictDelete = undefined)}
		onconfirm={() => void choose(target.record, target.note, 'other')}
	>
		<p><bdi>{characterLabel(target.record)} · {describe(target.note)}</bdi></p>
		<p>{t('cloudSync.conflicts.deleteHint')}</p>
	</ConfirmDialog>
{/if}

{#if restoring && !readOnly}
	{@const version = restoring}
	<ConfirmDialog
		title={t('cloudSync.restore.confirmTitle', { date: dateOf(version) })}
		action={t('cloudSync.restore.action')}
		busyAction={t('common.preparing')}
		{busy}
		{problem}
		oncancel={() => (restoring = undefined)}
		onconfirm={() => void restore(version)}
	>
		<p>{t('cloudSync.restore.confirmBody')}</p>
	</ConfirmDialog>
{/if}

{#if confirmingRebuild}
	{@const target = confirmingRebuild}
	{@const targetChanged =
		readOnly ||
		provider !== target.provider ||
		$cloudSync.email !== target.email ||
		$cloudSync.repository !== target.repository}
	<ConfirmDialog
		title={t('cloudSync.rebuild')}
		action={t('cloudSync.rebuild')}
		busyAction={t('common.preparing')}
		{busy}
		blocked={targetChanged}
		problem={targetChanged ? t('connectSheet.connectionChanged') : problem}
		oncancel={() => (confirmingRebuild = undefined)}
		onconfirm={() => {
			if (targetChanged) return;
			void run(async () => {
				await rebuild();
				confirmingRebuild = undefined;
			});
		}}
	>
		<p>
			{target.provider === 'github' && target.repository
				? t('github.rebuildHint', { repository: target.repository })
				: t('cloudSync.rebuildHint')}
		</p>
	</ConfirmDialog>
{/if}

{#if confirmingDelete && provider && provider !== 'github'}
	<ConfirmDialog
		title={t('cloudSync.delete.title')}
		action={t('cloudSync.delete.action')}
		busyAction={t('common.deleting')}
		{busy}
		{problem}
		oncancel={() => (confirmingDelete = undefined)}
		onconfirm={() => void confirmDelete()}
	>
		<p><strong><bdi>{confirmingDelete.destination}</bdi></strong></p>
		<p>{t('cloudSync.delete.body')}</p>
		<p class="bu-muted">{t('cloudSync.delete.kept')}</p>
		{#snippet actionButton(label, disabled, onconfirm)}
			{#key disabled}
				<DestructiveConfirmButton
					{label}
					confirmLabel={t('cloudSync.delete.confirm')}
					{disabled}
					{onconfirm}
				/>
			{/key}
		{/snippet}
	</ConfirmDialog>
{/if}

<style>
	.action-problem,
	.settings-description {
		overflow-wrap: anywhere;
	}
	.cloud-sync {
		display: grid;
		gap: 16px;
	}
	.cloud-task,
	.conflict-character {
		display: grid;
		gap: 8px;
	}
	.sync-spinner {
		display: inline-flex;
		vertical-align: middle;
		margin-inline-end: 4px;
	}
	@media (prefers-reduced-motion: no-preference) {
		.sync-spinner {
			animation: spin 1.2s linear infinite;
		}
	}
	.cloud-sync hr {
		margin-block: 0;
	}
	.cloud-sync .notice {
		margin: 0;
	}
	.account {
		display: grid;
		gap: 2px;
	}
	.email {
		overflow-wrap: anywhere;
	}
	.attention {
		font-weight: 600;
	}
	.conflict {
		display: grid;
		gap: 6px;
	}
	.choices {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.choices .bu-btn,
	.version .bu-btn {
		height: auto;
		min-height: 44px;
		white-space: normal;
	}
	.version {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}
	.settings-link {
		display: flex;
		align-items: center;
		gap: 10px;
		inline-size: 100%;
		min-height: 44px;
		padding: 8px 12px;
		text-align: start;
		text-decoration: none;
	}
	.settings-link span {
		flex: 1;
	}
	.settings-link :global(svg) {
		flex: none;
	}
	.delete-cloud {
		display: flex;
		align-items: center;
		gap: 8px;
		inline-size: 100%;
		min-height: 44px;
		text-align: start;
		white-space: normal;
	}
</style>
