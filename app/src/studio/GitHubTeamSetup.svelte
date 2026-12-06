<script lang="ts">
	// Set up a GitHub team library: a private repository, its default branch and a folder chosen once. Review reads the
	// folder and says whether this joins an existing library or creates one, and what uploads.
	import { onMount } from 'svelte';
	import { t } from 'svelte-whisper';
	import { displayError } from '../lib/i18n.ts';
	import { connectTeamLibrary } from '../lib/sync/client.ts';
	import { githubInstallUrl } from '../lib/sync/github-connection.ts';
	import type { GitHubApi, GitHubRepository } from '../lib/sync/providers/github-api.ts';
	import { inspectTeamFolder } from '../lib/sync/providers/github.ts';
	import { SyncError } from '../lib/sync/providers/types.ts';
	import { parseTeamFolder, TEAM_FOLDER } from '../lib/sync/team-folder.ts';
	import { ExternalLink, RefreshCw, TriangleAlert } from './icons.ts';
	import Sheet from './Sheet.svelte';
	import { store } from './state.svelte.ts';

	let {
		api,
		connecting = $bindable(),
		onclose,
		onsignedout
	}: {
		api: GitHubApi;
		connecting: boolean;
		onclose: () => void;
		/** The GitHub sign-in ended: the user signs in again first. */
		onsignedout: () => void;
	} = $props();

	const id = $props.id();
	let repositories = $state.raw<GitHubRepository[]>();
	let repositoryId = $state(0);
	let folderInput = $state(TEAM_FOLDER + '/');
	let busy = $state(false);
	let problem = $state('');
	let review = $state.raw<{
		repo: GitHubRepository;
		folder: string;
		writes: boolean;
		kind: 'join' | 'create';
	}>();

	const repo = $derived(repositories?.find((entry) => entry.id === repositoryId));
	const folder = $derived(parseTeamFolder(folderInput));
	const uploads = $derived(store.projects.filter((entry) => !entry.demo && !entry.dev).length);

	async function run(work: () => Promise<void>) {
		busy = true;
		problem = '';
		try {
			await work();
		} catch (error) {
			if (error instanceof SyncError && error.code === 'reconnect') onsignedout();
			problem = displayError(error);
		} finally {
			busy = false;
		}
	}

	function loadRepositories() {
		return run(async () => {
			repositories = (await api.listRepositories()).filter((entry) => entry.private);
			if (!repositories.some((entry) => entry.id === repositoryId)) repositoryId = 0;
		});
	}

	onMount(() => {
		void loadRepositories();
	});

	function check() {
		const target = repo;
		const path = folder;
		if (!target || !path) return;
		void run(async () => {
			const [{ branch }, kind] = await Promise.all([
				api.getBranch(target, target.defaultBranch),
				inspectTeamFolder(api, target, path)
			]);
			const writes = target.canPush && !branch.protected;
			if (kind === 'occupied') problem = t('github.folderOccupied');
			else if (kind === 'nested') problem = t('github.folderNested');
			else if (kind === 'create' && !writes) problem = t('github.noLibrary');
			else review = { repo: target, folder: path, writes, kind };
		});
	}

	async function confirm() {
		const target = review;
		if (!target || busy) return;
		connecting = true;
		await run(async () => {
			await connectTeamLibrary(target.repo, target.writes, target.folder, target.kind);
			onclose();
		});
		connecting = false;
	}
</script>

{#snippet footer()}
	{#if review}
		<button
			type="button"
			class="bu-btn"
			data-variant="primary"
			disabled={busy}
			onclick={() => void confirm()}
		>
			{busy
				? t('github.working')
				: t(review.kind === 'join' ? 'github.joinLibrary' : 'github.createLibrary')}
		</button>
	{:else}
		<button
			type="button"
			class="bu-btn"
			data-variant="primary"
			disabled={busy || !repo || !folder}
			onclick={check}
		>
			{t('github.reviewDestination')}
		</button>
	{/if}
{/snippet}

<Sheet
	title={t('github.setUpLibrary')}
	{onclose}
	overlay
	topLayer
	locked={busy}
	back={review ? () => (review = undefined) : undefined}
	backTo={t('github.destination')}
	{footer}
>
	<div class="team-setup">
		{#if review}
			<p>
				<strong><bdi>{review.repo.owner}/{review.repo.name}</bdi></strong>
				· <bdi>{review.repo.defaultBranch}</bdi>
			</p>
			<p><bdi>{review.folder}/</bdi></p>
			{#if !review.writes}
				<p>{t('github.readOnlyHint')}</p>
			{:else if review.kind === 'join'}
				<p>{t('github.joinHint', { count: uploads })}</p>
			{:else}
				<p>{t('github.createHint', { count: uploads })}</p>
			{/if}
			<p class="bu-muted">{t('github.repositoryPermission')}</p>
		{:else}
			<p>{t('github.setUpHint')}</p>
			{#if repositories?.length}
				<label>
					<span class="settings-label">{t('github.privateRepository')}</span>
					<select
						class="bu-input"
						aria-label={t('github.privateRepository')}
						disabled={busy}
						bind:value={repositoryId}
					>
						<option value={0}>{t('github.chooseRepository')}</option>
						{#each repositories as entry (entry.id)}
							<option value={entry.id}>{entry.owner}/{entry.name}</option>
						{/each}
					</select>
				</label>
				{#if repo}
					<div class="field">
						<span class="settings-label">{t('github.branch')}</span>
						<bdi>{repo.defaultBranch}</bdi>
					</div>
					<div class="field">
						<label class="settings-label" for="{id}-folder-input">{t('github.folder')}</label>
						<input
							id="{id}-folder-input"
							class="bu-input"
							bind:value={folderInput}
							disabled={busy}
							spellcheck="false"
							autocapitalize="off"
							aria-invalid={!folder}
							aria-describedby="{id}-folder"
						/>
						<span class="bu-muted" id="{id}-folder">
							{t(folder ? 'github.folderHint' : 'github.invalidFolder')}
						</span>
					</div>
				{/if}
			{:else if repositories}
				<p>{t('github.noPrivateRepositories')}</p>
			{/if}
			<div class="repository-actions">
				<a href={githubInstallUrl()} target="_blank" rel="noreferrer">
					{t('github.install')}
					<ExternalLink size={14} aria-hidden="true" />
				</a>
				<button
					type="button"
					class="bu-btn"
					data-variant="outline"
					disabled={busy}
					onclick={() => void loadRepositories()}
				>
					<RefreshCw size={16} aria-hidden="true" />
					{t('github.refresh')}
				</button>
			</div>
		{/if}
		{#if busy}<p class="bu-muted" role="status">{t('github.working')}</p>{/if}
		{#if problem}
			<p class="bu-notice" data-size="compact" data-tone="warning" role="alert">
				<TriangleAlert size={16} aria-hidden="true" /><span>{problem}</span>
			</p>
		{/if}
	</div>
</Sheet>

<style>
	.team-setup,
	label,
	.field {
		display: grid;
		min-inline-size: 0;
		gap: 8px;
	}
	.team-setup {
		gap: 12px;
		overflow-wrap: anywhere;
	}
	p {
		margin: 0;
	}
	.repository-actions {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px 12px;
	}
	.repository-actions > * {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-block-size: 44px;
		white-space: normal;
	}
</style>
