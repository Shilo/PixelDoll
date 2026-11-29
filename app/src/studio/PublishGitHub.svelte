<script lang="ts">
	import { onMount } from 'svelte';
	import { t } from 'svelte-whisper';
	import { displayError } from '../lib/i18n.ts';
	import { githubInstallUrl, githubSession } from '../lib/sync/github-connection.ts';
	import {
		GitHubApi,
		type GitHubBranch,
		type GitHubBranchOption,
		type GitHubRepository
	} from '../lib/sync/providers/github-api.ts';
	import type { ZipEntry } from '../lib/store/zip.ts';
	import { SYNC_CONFIG } from '../lib/sync/config.ts';
	import Sheet from './Sheet.svelte';
	import { openSettings } from './settingsNavigation.svelte.ts';

	let {
		entries,
		fileId,
		format,
		onclose
	}: {
		entries: readonly ZipEntry[];
		fileId: string;
		format: string;
		onclose: () => void;
	} = $props();

	let api: GitHubApi | undefined;
	let signedIn = $state(false);
	let repos = $state.raw<GitHubRepository[]>([]);
	let branches = $state.raw<GitHubBranchOption[]>([]);
	let repo = $state<GitHubRepository>();
	let branch = $state('');
	let folder = $state('');
	let head = $state.raw<GitHubBranch>();
	let reviewPath = $state('');
	let existing = $state(false);
	let busy = $state(false);
	let problem = $state('');
	let result = $state<{ href?: string; review: boolean }>();
	let pullRequest = $state(false);
	let completedFiles = $state<number>();

	async function run(work: () => Promise<void>) {
		busy = true;
		problem = '';
		try {
			await work();
		} catch (error) {
			problem = displayError(error);
		} finally {
			busy = false;
			completedFiles = undefined;
		}
	}

	function load() {
		return run(async () => {
			const session = await githubSession();
			if (!session) return;
			signedIn = true;
			api = new GitHubApi(session.token);
			repos = (await api.listRepositories()).filter((entry) => entry.canPush);
			const selected = repo?.id;
			repo = repos.find((entry) => entry.id === selected);
		});
	}

	onMount(() => {
		folder = `pixeldoll/${fileId}/${format}`;
		void load();
	});

	function selectRepo(value: number) {
		repo = repos.find((entry) => entry.id === value);
		branches = [];
		branch = '';
		const selected = repo;
		if (selected && api)
			void run(async () => {
				branches = await api!.listBranches(selected);
				branch = selected.defaultBranch;
			});
	}

	function preview() {
		const github = api;
		const destination = repo;
		if (!github || !destination || !branch || !folder.trim()) return;
		void run(async () => {
			const fresh = await github.getRepository(destination);
			if (fresh.id !== destination.id || !fresh.canPush) {
				problem = t('github.changed');
				return;
			}
			const { branch: current } = await github.getBranch(fresh, branch);
			const path = folder.trim();
			existing = !!(await github.getTreePath(fresh, current.treeSha, path));
			repo = { ...fresh, canOpenPullRequest: destination.canOpenPullRequest };
			reviewPath = path;
			pullRequest = current.protected;
			head = current;
		});
	}

	function publish() {
		const github = api;
		const destination = repo;
		const expectedHead = head;
		if (!github || !destination || !expectedHead) return;
		void run(async () => {
			completedFiles = 0;
			const published = await github.exportSubtree({
				repo: destination,
				branch: expectedHead.name,
				folder: reviewPath,
				entries,
				message: `chore(pixeldoll): export ${fileId}`,
				mode: pullRequest ? 'pull-request' : 'direct',
				expectedHead,
				expectedRepository: destination,
				onFile: (count) => (completedFiles = count)
			});
			if (published.kind === 'requires-pull-request') {
				pullRequest = true;
				return;
			}
			if (published.kind === 'conflict') {
				head = undefined;
				problem = t('github.changed');
				return;
			}
			result =
				published.kind === 'pull-request'
					? { href: published.url, review: true }
					: published.kind === 'committed'
						? {
								href: `https://github.com/${encodeURIComponent(destination.owner)}/${encodeURIComponent(destination.name)}/commit/${published.sha}`,
								review: false
							}
						: { review: false };
		});
	}
</script>

{#snippet footer()}
	{#if result}
		{#if result.href}<a
				class="bu-action"
				data-variant="outline"
				href={result.href}
				rel="noreferrer"
				target="_blank"
			>
				{t(result.review ? 'github.viewPullRequest' : 'github.viewCommit')}
			</a>{/if}
	{:else if head}
		<button
			type="button"
			class="bu-action"
			data-variant="primary"
			disabled={busy}
			onclick={publish}
		>
			{t(pullRequest ? 'github.openPullRequest' : 'github.commit')}
		</button>
	{:else if signedIn && repo}
		<button
			type="button"
			class="bu-action"
			data-variant="primary"
			disabled={busy || !branch || !folder.trim()}
			onclick={preview}
		>
			{t('github.reviewDestination')}
		</button>
	{/if}
{/snippet}

<Sheet
	title={t('github.commit')}
	{onclose}
	overlay
	topLayer
	locked={busy}
	back={head && !result ? () => (head = undefined) : undefined}
	backTo={t('github.destination')}
	footer={result || head || (signedIn && repo) ? footer : undefined}
>
	<div class="github-publish">
		{#if result}
			<p role="status">{t(result.href ? 'github.published' : 'github.unchanged')}</p>
		{:else if head && repo}
			<p><strong>{repo.owner}/{repo.name}</strong> · <bdi>{head.name}</bdi></p>
			<p><bdi>{reviewPath}</bdi></p>
			{#if existing}<p>{t('github.replaceFolder')}</p>{/if}
			{#if repo.visibility === 'public' || (!repo.visibility && !repo.private)}
				<p>{t('github.publicRepository')}</p>
			{:else if repo.visibility === 'internal'}
				<p>{t('github.internalRepository')}</p>
			{/if}
			{#if pullRequest}<p role="status">{t('github.protected')}</p>{/if}
		{:else if signedIn}
			{#if repos.length}
				<label
					>{t('github.repository')}
					<select
						class="bu-input"
						aria-label={t('github.repository')}
						disabled={busy}
						value={repo?.id ?? 0}
						onchange={(event) => selectRepo(Number(event.currentTarget.value))}
					>
						<option value={0}>{t('github.chooseRepository')}</option>
						{#each repos as entry (entry.id)}<option value={entry.id}
								>{entry.owner}/{entry.name}</option
							>{/each}
					</select>
				</label>
				{#if repo}
					<label
						>{t('github.branch')}
						<select class="bu-input" disabled={busy} bind:value={branch}>
							{#each branches as entry (entry.name)}<option value={entry.name}>{entry.name}</option
								>{/each}
						</select>
					</label>
					<label
						>{t('github.folder')}
						<input class="bu-input" bind:value={folder} disabled={busy} /></label
					>
				{/if}
			{:else if !busy}<p>{t('github.noRepositories')}</p>{/if}
			<a href={githubInstallUrl()} target="_blank" rel="noreferrer">{t('github.install')}</a>
			<button
				type="button"
				class="bu-action"
				data-variant="outline"
				onclick={() => void load()}
				disabled={busy}>{t('github.refresh')}</button
			>
		{:else if !busy && SYNC_CONFIG.githubClientId && SYNC_CONFIG.tokenEndpoint}
			<p>{t('github.connectExportHint')}</p>
			<button
				type="button"
				class="bu-action"
				data-variant="primary"
				onclick={() => {
					onclose();
					openSettings('cloud', 'cloud-sync');
				}}>{t('tips.cloudSyncAction')}</button
			>
		{:else if !busy}
			<p>{t('cloudSync.notConfigured')}</p>
		{/if}
		{#if busy}<p role="status">{t('github.working')}</p>{/if}
		{#if completedFiles !== undefined}
			<progress aria-label={t('github.working')} max={entries.length} value={completedFiles}
			></progress>
		{/if}
		{#if problem}<p class="notice bad" role="alert">{problem}</p>{/if}
	</div>
</Sheet>

<style>
	.github-publish,
	label {
		display: grid;
		gap: 10px;
	}
	p {
		margin: 0;
		overflow-wrap: anywhere;
	}
</style>
