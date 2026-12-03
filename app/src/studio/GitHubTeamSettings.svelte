<script lang="ts">
	import { onMount } from 'svelte';
	import { t } from 'svelte-whisper';
	import { displayError } from '../lib/i18n.ts';
	import { connectTeamLibrary } from '../lib/sync/client.ts';
	import {
		disconnectGitHub,
		githubInstallUrl,
		githubSession
	} from '../lib/sync/github-connection.ts';
	import { GitHubApi, type GitHubRepository } from '../lib/sync/providers/github-api.ts';
	import { SyncError } from '../lib/sync/providers/types.ts';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import { ExternalLink, Github, RefreshCw, TriangleAlert } from './icons.ts';
	import { openerLabel } from './openerLabel.ts';
	import SettingsItemButton from './SettingsItemButton.svelte';

	let {
		disabled,
		libraryActive,
		connecting = $bindable(),
		onsignin
	}: {
		disabled: boolean;
		libraryActive: boolean;
		connecting: boolean;
		onsignin: () => void;
	} = $props();

	const id = $props.id();
	let api = $state.raw<GitHubApi>();
	let repositories = $state.raw<GitHubRepository[]>();
	let repositoryId = $state(0);
	let destination = $state.raw<{ repo: GitHubRepository; writes: boolean }>();
	let reviewing = $state(false);
	let loading = $state(true);
	let problem = $state('');

	const busy = $derived(disabled || loading || connecting);

	async function run(work: () => Promise<void>) {
		problem = '';
		try {
			await work();
		} catch (error) {
			problem = displayError(error);
			if (error instanceof SyncError && error.code === 'reconnect') {
				reviewing = false;
				api = undefined;
			}
		}
	}

	async function loadRepositories() {
		loading = true;
		repositoryId = 0;
		destination = undefined;
		repositories = undefined;
		await run(async () => {
			const session = await githubSession();
			api = session && new GitHubApi(session.token);
			if (api && !libraryActive)
				repositories = (await api.listRepositories()).filter((repo) => repo.private);
		});
		loading = false;
	}

	onMount(() => {
		void loadRepositories();
	});

	async function selectRepository(id: number) {
		if (busy) return;
		repositoryId = id;
		destination = undefined;
		problem = '';
		const repo = repositories?.find((entry) => entry.id === id);
		const github = api;
		if (!repo || !github) return;

		loading = true;
		await run(async () => {
			const { branch } = await github.getBranch(repo, repo.defaultBranch);
			destination = { repo, writes: repo.canPush && branch.protected === false };
		});
		if (!destination) repositoryId = 0;
		loading = false;
	}

	async function confirm() {
		const target = destination;
		if (!target || busy) return;
		connecting = true;
		await run(() => connectTeamLibrary(target.repo, target.writes));
		connecting = false;
	}
</script>

<section class="team-library" aria-labelledby="{id}-title">
	<h4 class="settings-label" id="{id}-title">{t('github.teamLibrary')}</h4>
	<p class="bu-muted settings-description">{t('github.teamDescription')}</p>
	{#if api}
		{#if libraryActive}<p class="bu-muted settings-description">
				{t('github.disconnectLibraryHint')}
			</p>{/if}
		{#if repositories?.length}
			<label class="repository">
				<span class="settings-label">{t('github.repository')}</span>
				<select
					class="bu-input input"
					aria-label={t('github.repository')}
					disabled={busy}
					value={repositoryId}
					onchange={(event) => void selectRepository(Number(event.currentTarget.value))}
				>
					<option value={0}>{t('github.chooseRepository')}</option>
					{#each repositories as repo (repo.id)}
						<option value={repo.id}>{repo.owner}/{repo.name}</option>
					{/each}
				</select>
			</label>
			{#if destination}
				{#if !destination.writes}
					<p class="bu-muted settings-description">{t('github.readOnly')}</p>
				{/if}
				<SettingsItemButton disabled={busy} onclick={() => (reviewing = true)}>
					<Github size={18} />
					{openerLabel(t('github.connectLibrary'))}
				</SettingsItemButton>
			{/if}
		{:else if repositories}
			<p class="bu-muted settings-description">{t('github.noPrivateRepositories')}</p>
		{/if}
		{#if !libraryActive}<div class="repository-actions">
				<a href={githubInstallUrl()} target="_blank" rel="noreferrer">
					{t('github.install')}
					<ExternalLink size={14} aria-hidden="true" />
				</a>
				<button
					type="button"
					class="bu-btn"
					data-variant="outline"
					disabled={busy}
					onclick={loadRepositories}
				>
					<RefreshCw size={16} aria-hidden="true" />
					{t('github.refresh')}
				</button>
			</div>{/if}
		<SettingsItemButton
			disabled={busy}
			onclick={() =>
				void run(async () => {
					await disconnectGitHub();
					api = undefined;
					repositories = undefined;
				})}
		>
			{t('github.signOut')}
		</SettingsItemButton>
	{:else if !loading}
		<SettingsItemButton disabled={busy} onclick={onsignin}>
			<Github size={18} />
			{t('github.connect')}
		</SettingsItemButton>
	{/if}
	{#if loading}
		<p class="bu-muted settings-description" role="status">{t('github.working')}</p>
	{/if}
	{#if problem && !reviewing}
		<p class="bu-notice" data-size="compact" data-tone="warning" role="alert">
			<TriangleAlert size={16} aria-hidden="true" /><span>{problem}</span>
		</p>
	{/if}
</section>

{#if reviewing && destination}
	<ConfirmDialog
		title={t('github.connectLibrary')}
		action={t('github.connectLibrary')}
		busyAction={t('github.working')}
		{busy}
		{problem}
		oncancel={() => (reviewing = false)}
		onconfirm={() => void confirm()}
	>
		<div class="destination">
			<p>
				<strong><bdi>{destination.repo.owner}/{destination.repo.name}</bdi></strong>
				· <bdi>{destination.repo.defaultBranch}</bdi>
			</p>
			<p>{t(destination.writes ? 'github.shareLibrary' : 'github.readOnlyHint')}</p>
			<p>{t('github.repositoryPermission')}</p>
		</div>
		{#snippet actionButton(label, disabled, activate)}
			<button type="button" class="bu-btn" data-variant="primary" {disabled} onclick={activate}
				>{label}</button
			>
		{/snippet}
	</ConfirmDialog>
{/if}

<style>
	.team-library,
	.repository {
		display: grid;
		min-inline-size: 0;
		gap: 8px;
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
	.repository-actions a {
		overflow-wrap: anywhere;
	}
	.team-library .bu-notice {
		margin: 0;
		overflow-wrap: anywhere;
	}
	.destination {
		display: grid;
		gap: 8px;
		overflow-wrap: anywhere;
	}
</style>
