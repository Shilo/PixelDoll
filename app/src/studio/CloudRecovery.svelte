<script lang="ts">
	import { tick } from 'svelte';
	import { getLocale, t, type WhisperKey } from 'svelte-whisper';
	import { displayError } from '../lib/i18n.ts';
	import type { openCloudRecovery } from '../lib/sync/client.ts';
	import type { RecoveryPart } from '../lib/sync/recovery.ts';
	import { openSettings } from './settingsNavigation.svelte.ts';
	import { refreshRecentlyDeleted, store } from './state.svelte.ts';

	type Session = ReturnType<typeof openCloudRecovery>;
	type Result = NonNullable<Awaited<ReturnType<Session['versions']>>>;
	type Version = Result['versions'][number];
	let session: Session | undefined;
	let records = $state.raw<NonNullable<Awaited<ReturnType<Session['records']>>>['records']>([]);
	let versions = $state.raw<Version[]>([]);
	let target = $state('');
	let record = $state('');
	let head = $state('');
	let choice = $state('');
	let more = $state<number>();
	let incomplete = $state(false);
	let incompleteList = $state(false);
	let busy = $state(false);
	let opened = $state(false);
	let failure = $state('');
	let status = $state('');
	let copy = $state(false);
	let needsSync = $state(false);
	let picker = $state<HTMLSelectElement>();
	const live = $derived(store.projects.filter((entry) => !entry.demo && !entry.dev));
	const version = $derived(versions.find(({ id }) => id === choice));

	const messages = {
		stale: 'cloudRecovery.changed',
		incompatible: 'cloudRecovery.incompatible',
		occupied: 'cloudRecovery.occupied',
		unavailable: 'cloudRecovery.unavailable',
		alreadyCopied: 'cloudRecovery.alreadyCopied'
	} satisfies Record<string, WhisperKey>;

	const date = (when: number) =>
		new Date(when).toLocaleString(getLocale(), {
			dateStyle: 'medium',
			timeStyle: 'short'
		});

	async function open(sync = false) {
		if (busy) return;
		busy = true;
		failure = '';
		status = '';
		try {
			const client = await import('../lib/sync/client.ts');
			await client.start();
			if (sync) await client.retrySync();
			session = client.openCloudRecovery();
			needsSync = false;
			if (!session.target) {
				openSettings('cloud');
				return;
			}
			target = session.target;
			const next = await session.records();
			if (!next) {
				failure = t(session.readOnly ? 'github.readOnly' : 'cloudRecovery.connect');
				return;
			}
			records = next.records;
			incompleteList = next.incomplete;
			incomplete = false;
			more = undefined;
			record = '';
			choice = '';
			versions = [];
			opened = true;
		} catch (cause) {
			failure = displayError(cause);
		} finally {
			busy = false;
			await tick();
			picker?.focus();
		}
	}

	async function read(id: string, offset = 0) {
		if (!session || busy) return;
		if (!offset) {
			record = id;
			versions = [];
			head = choice = '';
			more = undefined;
			incomplete = false;
		}
		copy = false;
		status = failure = '';
		if (!id) return;
		busy = true;
		try {
			const page = await session.versions(id, offset, head || undefined);
			if (!page) {
				failure = t('cloudRecovery.changed');
				needsSync = true;
				versions = [];
				return;
			}
			head = page.head;
			versions = [...versions, ...page.versions];
			more = page.more;
			incomplete ||= page.incomplete;
		} catch (cause) {
			failure = displayError(cause);
		} finally {
			busy = false;
		}
	}

	function recoveredName(name: string) {
		const suffixSize = t('cloudRecovery.copyName', { name: '' }).length;
		const clipped = name
			.slice(0, Math.max(0, 60 - suffixSize))
			.replace(/[\uD800-\uDBFF]$/, '')
			.trimEnd();
		return t('cloudRecovery.copyName', { name: clipped });
	}

	async function restore(what: 'character' | 'copy' | RecoveryPart) {
		if (!session || !version || busy) return;
		busy = true;
		status = failure = '';
		try {
			const result = await session.restore(
				record,
				head,
				version.id,
				what === 'character'
					? 'character'
					: what === 'copy'
						? { copyName: recoveredName(version.name) }
						: { part: what }
			);
			if (result === 'restored') {
				void refreshRecentlyDeleted();
				if (typeof what === 'object') {
					versions = versions
						.map((saved) => ({
							...saved,
							parts: saved.parts?.filter(({ id, kind }) => id !== what.id || kind !== what.kind)
						}))
						.filter(({ parts }) => parts?.length);
					if (!versions.some(({ id }) => id === choice)) choice = '';
				} else {
					if (what === 'character') records = records.filter((entry) => entry.record !== record);
					versions = [];
					choice = head = record = '';
					more = undefined;
				}
				copy = false;
				status =
					what === 'copy'
						? t('recentlyDeleted.restored', {
								name: recoveredName(version.name)
							})
						: t('cloudSync.restore.done');
			} else {
				failure =
					result === 'incompatible' && typeof what === 'string'
						? t('cloudRecovery.unavailable')
						: t(messages[result]);
				needsSync = result === 'stale';
				copy =
					(result === 'occupied' && what === 'character') ||
					(result === 'incompatible' && typeof what === 'object');
			}
		} catch (cause) {
			failure = displayError(cause);
		} finally {
			busy = false;
			if (status) {
				await tick();
				picker?.focus();
			}
		}
	}
</script>

<hr class="bu-separator" />
<section data-setting="cloud-recovery" aria-label={t('cloudSync.title')}>
	{#if !opened}
		<button
			class="bu-action btn"
			data-variant="outline"
			aria-busy={busy}
			disabled={busy}
			onclick={() => void open()}>{t('cloudRecovery.open')}</button
		>
	{:else}
		<p class="settings-label"><bdi>{target}</bdi></p>
		{#if failure}
			<button
				class="bu-action btn"
				data-variant="outline"
				disabled={busy}
				onclick={() => void open(needsSync)}>{t('common.tryAgain')}</button
			>
		{/if}
		<label>
			{t('cloudSync.restore.character')}
			<select
				class="bu-input input"
				bind:this={picker}
				value={record}
				disabled={busy}
				onchange={(event) => void read(event.currentTarget.value)}
			>
				<option value="">{t('cloudSync.restore.choose')}</option>
				{#if records.length}
					<optgroup label={t('cloudRecovery.deleted')}>
						{#each records as entry (entry.record)}
							<option value={entry.record}
								>{entry.name ?? t('cloudSync.conflicts.unnamed')} · {date(entry.at)}</option
							>
						{/each}
					</optgroup>
				{/if}
				{#each live as entry (entry.id)}
					<option value={entry.id}>{entry.name}</option>
				{/each}
			</select>
		</label>
		{#if record && versions.length}
			<label>
				{t('cloudRecovery.version')}
				<select
					class="bu-input input"
					bind:value={choice}
					disabled={busy}
					onchange={() => {
						copy = false;
						failure = '';
					}}
				>
					<option value="">{t('cloudRecovery.chooseVersion')}</option>
					{#each versions as saved (saved.id)}
						<option value={saved.id}>{date(saved.at)} · {saved.name}</option>
					{/each}
				</select>
			</label>
		{:else if record && !busy && !failure && more === undefined && !incomplete}
			<p class="bu-muted">{t('cloudRecovery.empty')}</p>
		{/if}
		{#if more !== undefined}
			<button
				class="bu-action btn"
				data-variant="outline"
				disabled={busy}
				onclick={() => void read(record, more)}>{t('cloudRecovery.older')}</button
			>
		{/if}
		{#if incomplete || incompleteList}
			<p class="bu-muted">{t('cloudRecovery.unavailable')}</p>
		{/if}
		{#if version}
			{#if version.parts === undefined}
				<button
					class="bu-action btn"
					data-variant="outline"
					disabled={busy}
					onclick={() => void restore('character')}
					>{t('recentlyDeleted.restoreNamed', { name: version.name })}</button
				>
			{:else if version.parts.length}
				{#each version.parts as part (part.kind + ':' + part.id)}
					<button
						class="bu-action btn"
						data-variant="outline"
						disabled={busy}
						onclick={() => void restore(part)}
						>{t('recentlyDeleted.restoreNamed', { name: part.name })}
						<span class="bu-muted"
							>{t(
								part.kind === 'item' ? 'recentlyDeleted.kind.items' : 'recentlyDeleted.kind.state'
							)}</span
						>
					</button>
				{/each}
			{/if}
			{#if copy}
				<button
					class="bu-action btn"
					data-variant="outline"
					disabled={busy}
					onclick={() => void restore('copy')}>{t('cloudRecovery.saveCopy')}</button
				>
			{/if}
			<p class="bu-muted">{t('cloudRecovery.syncHint')}</p>
		{/if}
	{/if}
	{#if busy}<p role="status">{t('cloudRecovery.working')}</p>{/if}
	{#if failure}<p class="bu-notice" data-size="compact" data-tone="danger" role="alert">
			{failure}
		</p>{/if}
	{#if status}<p class="bu-notice" data-size="compact" data-tone="success" role="status">
			{status}
		</p>{/if}
</section>

<style>
	section {
		display: grid;
		gap: 8px;
		min-width: 0;
	}
	label {
		display: grid;
		gap: 4px;
		min-width: 0;
	}
	p {
		margin: 0;
		overflow-wrap: anywhere;
	}
	button {
		white-space: normal;
		overflow-wrap: anywhere;
	}
</style>
