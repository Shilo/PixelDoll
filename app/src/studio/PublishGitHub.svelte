<script lang="ts">
	// Commit an export to a GitHub folder: choose the destination, review exactly what changes at the branch head that was
	// read, then confirm. One commit (or one pull request) writes the export's files and removes only files this
	// character's last export wrote there, unchanged since (planExport); everything else in the folder stays. A head that
	// moved since the review is reviewed again and confirmed again; a write GitHub did not confirm is checked before it can
	// be tried again.
	import { onMount } from 'svelte';
	import { t } from 'svelte-whisper';
	import { displayError } from '../lib/i18n.ts';
	import {
		connectedTeamLibrary,
		connectGitHub,
		githubInstallUrl,
		githubSession
	} from '../lib/sync/github-connection.ts';
	import { returnedFromSignIn } from '../lib/sync/connection.ts';
	import { SyncError } from '../lib/sync/providers/types.ts';
	import { foldersOverlap, TEAM_FOLDER } from '../lib/sync/team-folder.ts';
	import {
		exportChanges,
		exportNeedsDecision,
		GitHubApi,
		GitHubUncertainWrite,
		type GitHubBranch,
		type GitHubBranchOption,
		type GitHubExportOwner,
		type GitHubExportPreview,
		type GitHubRepository
	} from '../lib/sync/providers/github-api.ts';
	import { sha256 } from '../lib/image/hash.ts';
	import type { Engine } from '../lib/store/manifest.ts';
	import type { ZipEntry } from '../lib/store/zip.ts';
	import { SYNC_CONFIG } from '../lib/sync/config.ts';
	import { exportFormatNames } from './exportFormatNames.ts';
	import { ChevronRight, ExternalLink, RefreshCw, TriangleAlert } from './icons.ts';
	import Sheet from './Sheet.svelte';
	import { characterName } from './state.svelte.ts';
	import { rememberGitHubExport, type GitHubExportChoices } from './githubExportResume.ts';

	let {
		entries,
		fileId,
		format,
		resume,
		walkChanged,
		onclose
	}: {
		entries: readonly ZipEntry[];
		fileId: string;
		format: string;
		/** Export's choices, with the destination chosen before a sign-in when Export reopened after it. */
		resume: GitHubExportChoices;
		walkChanged: boolean;
		onclose: () => void;
	} = $props();

	interface Review {
		repo: GitHubRepository;
		/** The exact head the counts were read from; the commit is built on it or not at all. */
		head: GitHubBranch;
		folder: string;
		preview: GitHubExportPreview;
		owner: GitHubExportOwner;
		pullRequest: boolean;
	}

	type Receipt =
		| { kind: 'committed'; commit: string; folder: string; branch: string }
		| { kind: 'pull-request'; url: string; branch: string }
		| { kind: 'unchanged'; folder: string; branch: string };

	type Phase = 'reviewing' | 'checking' | 'uploading' | 'committing';

	const id = $props.id();
	const character = characterName();
	const formatName = $derived(exportFormatNames[format as Engine] ?? format);

	let api: GitHubApi | undefined;
	let signedIn = $state(false);
	let repos = $state.raw<GitHubRepository[]>([]);
	let branches = $state.raw<GitHubBranchOption[]>([]);
	let repo = $state<GitHubRepository>();
	let branch = $state('');
	let folder = $state('');
	let review = $state.raw<Review>();
	/** The user approved replacing the files this review lists as not PixelDoll's. Each new review asks again. */
	let replaceTheirs = $state(false);
	let message = $state('');
	let busy = $state(false);
	let phase = $state<Phase>();
	let completedFiles = $state(0);
	let problem = $state('');
	/** The branch moved after the user last confirmed: what shows now is a fresh review that needs a new confirmation. */
	let moved = $state(false);
	/** A publish failed without GitHub confirming whether it applied: only a fresh check can enable it again. */
	let uncertain = $state(false);
	/** A pull request GitHub did not confirm opening. Its base branch cannot show it, so the next review looks for it
	 *  by its review branch first instead of offering a second pull request. */
	let unconfirmedPullRequest: { repo: GitHubRepository; base: string; from: string } | undefined;
	/** A review branch a stopped pull request left behind. */
	let leftBranch = $state<string>();
	let receipt = $state.raw<Receipt>();
	/** The team library this device syncs with: exports keep out of its folder. */
	let library: Awaited<ReturnType<typeof connectedTeamLibrary>>;

	const destinationFolder = $derived(folder.trim().replace(/^\/+|\/+$/g, ''));
	const defaultFolder = $derived(`pixeldoll/${fileId}/${format}`);
	/** Another folder for this character when one holds someone else's export: stable per character and folder. */
	const otherFolder = $derived.by(() => {
		if (!review) return;
		const suffix = '_' + review.owner.character.slice(0, 4);
		return review.folder === defaultFolder
			? `pixeldoll/${fileId}${suffix}/${format}`
			: review.folder + suffix;
	});
	const replaced = $derived(
		review ? review.preview.replaced.length + review.preview.overwritten.length : 0
	);
	const blockedReview = $derived(
		!!review &&
			(review.preview.blocked.length > 0 ||
				(review.preview.overwritten.length > 0 && !replaceTheirs))
	);
	const changes = $derived(
		review &&
			[
				review.preview.added.length && t('github.added', { count: review.preview.added.length }),
				replaced && t('github.replaced', { count: replaced }),
				review.preview.removed.length &&
					t('github.removed', { count: review.preview.removed.length }),
				review.preview.unchanged && t('github.unchangedFiles', { count: review.preview.unchanged })
			].filter(Boolean)
	);
	const status = $derived.by(() => {
		const name = review?.head.name ?? branch;
		if (phase === 'reviewing') return t('github.phaseReviewing', { branch: name });
		if (phase === 'checking') return t('github.phaseChecking', { branch: name });
		if (phase === 'uploading')
			return t('github.phaseUploading', { done: completedFiles, total: entries.length });
		if (phase === 'committing')
			return t(review?.pullRequest ? 'github.phasePullRequest' : 'github.phaseCommitting', {
				branch: name
			});
		return busy ? t('github.working') : '';
	});

	function web(target: GitHubRepository, ...path: string[]) {
		return (
			`https://github.com/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.name)}/` +
			path.map((part) => part.split('/').map(encodeURIComponent).join('/')).join('/')
		);
	}

	async function run(work: () => Promise<void>) {
		busy = true;
		problem = '';
		try {
			await work();
		} catch (error) {
			problem = displayError(error);
			if (error instanceof SyncError && error.code === 'reconnect') {
				signedIn = false;
				review = undefined;
			}
		} finally {
			busy = false;
			phase = undefined;
		}
	}

	function load(restore?: GitHubExportChoices) {
		return run(async () => {
			// The sign-in this page returned from finishes first.
			if (returnedFromSignIn) await (await import('../lib/sync/client.ts')).start();
			const session = await githubSession();
			if (!session) return;
			signedIn = true;
			api = new GitHubApi(session.token);
			library = await connectedTeamLibrary();
			repos = (await api.listRepositories()).filter((entry) => entry.canPush);
			const selected = restore?.repo ?? repo?.id;
			repo = repos.find((entry) => entry.id === selected);
			if (restore && repo) await loadBranches(repo, restore.branch);
		});
	}

	onMount(() => {
		folder = resume.folder ?? defaultFolder;
		message = t('github.defaultMessage', { character, format: formatName });
		void load(resume);
	});

	async function loadBranches(selected: GitHubRepository, preferred?: string) {
		branches = await api!.listBranches(selected);
		branch = branches.some(({ name }) => name === preferred) ? preferred! : selected.defaultBranch;
	}

	function selectRepo(value: number) {
		repo = repos.find((entry) => entry.id === value);
		branches = [];
		branch = '';
		const selected = repo;
		if (selected && api) void run(() => loadBranches(selected));
	}

	/** Sign in to GitHub and come back to this export with its choices. Nothing commits until the user confirms. */
	function signIn() {
		void run(async () => {
			rememberGitHubExport({
				...resume,
				repo: repo?.id,
				branch: branch || undefined,
				folder: destinationFolder === defaultFolder ? undefined : destinationFolder || undefined
			});
			await connectGitHub();
		});
	}

	/** Team library folders this export must keep out of: the one this device syncs with, on its branch. */
	function reserved(destination: GitHubRepository, name: string) {
		return library && library.repo.id === destination.id && library.repo.defaultBranch === name
			? [library.folder]
			: [];
	}

	/** Read the destination as it is now and show what this export changes there. A folder that already matches needs
	 *  no commit. `previous` keeps a pull request a rule asked for after an earlier review. */
	async function readReview(
		github: GitHubApi,
		destination: GitHubRepository,
		name: string,
		path: string,
		previous?: Review
	) {
		phase = 'reviewing';
		const pending = unconfirmedPullRequest;
		if (pending) {
			const opened = await github.pullRequestFrom(pending.repo, pending.from);
			if (opened) {
				unconfirmedPullRequest = undefined;
				uncertain = false;
				receipt = { kind: 'pull-request', url: opened.url, branch: pending.base };
				review = undefined;
				return;
			}
			// An empty listing may lag the write. Keep the same branch available for another check.
			leftBranch = pending.from;
			return;
		}
		const fresh = await github.getRepository(destination);
		if (fresh.id !== destination.id || !fresh.canPush) {
			problem = t('github.changed');
			review = undefined;
			return;
		}
		const { branch: current } = await github.getBranch(fresh, name);
		if (
			(await github.exportTouchesLibrary(fresh, current, path)) ||
			[TEAM_FOLDER, ...reserved(fresh, current.name)].some((library) =>
				foldersOverlap(path, library)
			)
		) {
			problem = t('github.outsideLibrary');
			review = undefined;
			return;
		}
		// The character's storage ID never leaves the device as is: its digest only tells its exports apart.
		const owner = { character: (await sha256(resume.character)).slice(0, 16), format };
		const preview = await github.previewSubtree(fresh, current.treeSha, path, entries, owner);
		const next: Review = {
			repo: { ...fresh, canOpenPullRequest: destination.canOpenPullRequest },
			head: current,
			folder: path,
			preview,
			owner,
			pullRequest: current.protected || previous?.pullRequest === true
		};
		if (previous && previous.head.sha !== current.sha) moved = true;
		uncertain = false;
		replaceTheirs = false;
		if (!exportChanges(preview) && !exportNeedsDecision(preview)) {
			receipt = { kind: 'unchanged', folder: path, branch: current.name };
			review = undefined;
		} else review = next;
	}

	function startReview() {
		const github = api;
		const destination = repo;
		const path = destinationFolder;
		if (!github || !destination || !branch || !path) return;
		moved = false;
		leftBranch = undefined;
		void run(() => readReview(github, destination, branch, path));
	}

	/** Review this export in another folder of the same destination. */
	function reviewIn(previous: Review, path: string) {
		const github = api;
		if (!github) return;
		folder = path;
		moved = false;
		void run(() => readReview(github, previous.repo, previous.head.name, path));
	}

	/** Review the same destination again from its current head. */
	function recheck(previous: Review) {
		const github = api;
		if (!github) return;
		void run(() =>
			readReview(github, previous.repo, previous.head.name, previous.folder, previous)
		);
	}

	function publish() {
		const github = api;
		const reviewed = review;
		const subject = message.trim();
		if (!github || !reviewed || !subject) return;
		if (uncertain) return recheck(reviewed);
		if (blockedReview) return;
		moved = false;
		void run(async () => {
			phase = 'checking';
			completedFiles = 0;
			try {
				const published = await github.exportSubtree({
					repo: reviewed.repo,
					branch: reviewed.head.name,
					folder: reviewed.folder,
					entries,
					message: subject,
					mode: reviewed.pullRequest ? 'pull-request' : 'direct',
					expectedHead: reviewed.head,
					expectedRepository: reviewed.repo,
					reserved: reserved(reviewed.repo, reviewed.head.name),
					owner: reviewed.owner,
					overwrite: new Map(
						replaceTheirs
							? reviewed.preview.overwritten.map(({ path, found }) => [path, found])
							: []
					),
					onFile: (count) => {
						completedFiles = count;
						phase = count >= entries.length ? 'committing' : 'uploading';
					}
				});
				if (published.kind === 'requires-pull-request') {
					await readReview(github, reviewed.repo, reviewed.head.name, reviewed.folder, {
						...reviewed,
						pullRequest: true
					});
					return;
				}
				if (published.kind === 'conflict') {
					leftBranch = published.reviewBranch;
					await readReview(github, reviewed.repo, reviewed.head.name, reviewed.folder, reviewed);
					moved = true;
					return;
				}
				receipt =
					published.kind === 'pull-request'
						? { kind: 'pull-request', url: published.url, branch: reviewed.head.name }
						: published.kind === 'committed'
							? {
									kind: 'committed',
									commit: published.sha,
									folder: reviewed.folder,
									branch: reviewed.head.name
								}
							: { kind: 'unchanged', folder: reviewed.folder, branch: reviewed.head.name };
				review = undefined;
			} catch (error) {
				// A failure GitHub reported published nothing and can be confirmed again. Any other may have been
				// applied: never offer the same confirmation again without a fresh check.
				if (error instanceof SyncError && !(error instanceof GitHubUncertainWrite)) throw error;
				uncertain = true;
				const from = error instanceof GitHubUncertainWrite ? error.pullRequestFrom : undefined;
				if (from) unconfirmedPullRequest = { repo: reviewed.repo, base: reviewed.head.name, from };
				throw error;
			}
		});
	}

	function focusOnShow(node: HTMLElement) {
		node.focus({ preventScroll: true });
	}
</script>

{#snippet paths(list: readonly string[])}
	<div class="paths">
		<ul>
			{#each list as path (path)}<li><bdi>{path}</bdi></li>{/each}
		</ul>
	</div>
{/snippet}

{#snippet footer()}
	{#if receipt}
		<button type="button" class="bu-btn" data-variant="primary" onclick={onclose}>
			{t('common.done')}
		</button>
	{:else if review}
		<button
			type="button"
			class="bu-btn"
			data-variant="primary"
			disabled={busy || (!uncertain && (!message.trim() || blockedReview))}
			onclick={publish}
		>
			{uncertain
				? t('github.checkAgain')
				: t(review.pullRequest ? 'github.pullRequestInto' : 'github.commitTo', {
						branch: review.head.name
					})}
		</button>
	{:else if signedIn && repo}
		<button
			type="button"
			class="bu-btn"
			data-variant="primary"
			disabled={busy || !branch || !destinationFolder}
			onclick={startReview}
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
	back={review && !receipt ? () => (review = undefined) : undefined}
	backTo={t('github.destination')}
	footer={receipt || review || (signedIn && repo) ? footer : undefined}
>
	<div class="github-publish">
		{#if receipt}
			<div class="step" tabindex="-1" {@attach focusOnShow}>
				<p role="status">
					{#if receipt.kind === 'committed'}
						{t('github.committed', { branch: receipt.branch })}
					{:else if receipt.kind === 'pull-request'}
						{t('github.pullRequestOpened', { branch: receipt.branch })}
					{:else}
						{t('github.upToDate', { folder: receipt.folder })}
					{/if}
				</p>
				{#if repo}
					<div class="links">
						{#if receipt.kind === 'pull-request'}
							<a href={receipt.url} rel="noreferrer" target="_blank">
								{t('github.viewPullRequest')}<ExternalLink size={14} aria-hidden="true" />
							</a>
						{:else}
							{#if receipt.kind === 'committed'}
								<a href={web(repo, 'commit', receipt.commit)} rel="noreferrer" target="_blank">
									{t('github.viewCommit')}<ExternalLink size={14} aria-hidden="true" />
								</a>
							{/if}
							<a
								href={web(repo, 'tree', receipt.branch, receipt.folder)}
								rel="noreferrer"
								target="_blank"
							>
								{t('github.viewFolder')}<ExternalLink size={14} aria-hidden="true" />
							</a>
						{/if}
					</div>
				{/if}
			</div>
		{:else if review}
			<div class="step" tabindex="-1" {@attach focusOnShow}>
				{#if moved}
					<p class="bu-notice" data-size="compact" data-tone="warning" role="status">
						<TriangleAlert size={16} aria-hidden="true" /><span
							>{t('github.branchMoved', { branch: review.head.name })}</span
						>
					</p>
				{/if}
				<dl class="summary">
					<div>
						<dt class="settings-label">{t('common.character')}</dt>
						<dd><bdi>{character}</bdi> · {formatName}</dd>
					</div>
					<div>
						<dt class="settings-label">{t('github.repository')}</dt>
						<dd><bdi>{review.repo.owner}/{review.repo.name}</bdi></dd>
					</div>
					<div>
						<dt class="settings-label">{t('github.branch')}</dt>
						<dd><bdi>{review.head.name}</bdi></dd>
					</div>
					<div>
						<dt class="settings-label">{t('github.folder')}</dt>
						<dd><bdi>{review.folder}/</bdi></dd>
					</div>
				</dl>
				<p class="changes">{changes?.join(' · ')}</p>
				{#if walkChanged}
					<p class="bu-muted">{t('github.walkChanged')}</p>
				{/if}
				{#if review.preview.otherExport}
					<div class="bu-notice" data-size="compact" data-tone="warning" role="alert">
						<TriangleAlert size={16} aria-hidden="true" /><span>{t('github.otherExport')}</span>
					</div>
					{#if otherFolder && otherFolder !== review.folder}
						<button
							type="button"
							class="bu-btn"
							data-variant="outline"
							disabled={busy}
							onclick={() => reviewIn(review!, otherFolder!)}
							>{t('github.useFolder', { folder: otherFolder })}</button
						>
					{/if}
				{/if}
				{#if review.preview.blocked.length}
					<div class="bu-notice" data-size="compact" data-tone="warning" role="alert">
						<TriangleAlert size={16} aria-hidden="true" /><span>{t('github.blocked')}</span>
					</div>
					{@render paths(review.preview.blocked)}
				{:else if review.preview.overwritten.length}
					<label class="check">
						<input type="checkbox" bind:checked={replaceTheirs} disabled={busy} />
						<span>{t('github.replaceTheirs', { count: review.preview.overwritten.length })}</span>
					</label>
					{@render paths(review.preview.overwritten.map(({ path }) => path))}
				{/if}
				{#if review.preview.removed.length}
					<details class="disclosure files">
						<summary
							><ChevronRight size={14} aria-hidden="true" />{t('github.removedFiles', {
								count: review.preview.removed.length
							})}</summary
						>
						{@render paths(review.preview.removed)}
					</details>
				{/if}
				{#if review.preview.kept.length}
					<details class="disclosure files">
						<summary
							><ChevronRight size={14} aria-hidden="true" />{t('github.keptFiles', {
								count: review.preview.kept.length
							})}</summary
						>
						{@render paths(review.preview.kept)}
					</details>
				{/if}
				{#if review.repo.visibility === 'public' || (!review.repo.visibility && !review.repo.private)}
					<p class="bu-muted">{t('github.publicRepository')}</p>
				{:else if review.repo.visibility === 'internal'}
					<p class="bu-muted">{t('github.internalRepository')}</p>
				{/if}
				{#if review.pullRequest}<p class="bu-muted">{t('github.protected')}</p>{/if}
				<div class="field">
					<label class="settings-label" for="{id}-message">{t('github.commitMessage')}</label>
					<input
						id="{id}-message"
						class="bu-input"
						bind:value={message}
						disabled={busy}
						maxlength="200"
						aria-invalid={!message.trim()}
					/>
				</div>
				{#if leftBranch}
					<p class="bu-notice" data-size="compact" data-tone="neutral">
						<span>
							{t('github.reviewBranchLeft')}
							<a href={web(review.repo, 'tree', leftBranch)} rel="noreferrer" target="_blank"
								><bdi>{leftBranch}</bdi><ExternalLink size={14} aria-hidden="true" /></a
							>
						</span>
					</p>
				{/if}
				{#if uncertain}
					<p class="bu-notice" data-size="compact" data-tone="warning" role="alert">
						<TriangleAlert size={16} aria-hidden="true" /><span>
							{t('github.uncertain')}
							<a
								href={review.pullRequest
									? web(review.repo, 'pulls')
									: web(review.repo, 'commits', review.head.name)}
								rel="noreferrer"
								target="_blank"
								>{t('github.checkOnGitHub')}<ExternalLink size={14} aria-hidden="true" /></a
							>
						</span>
					</p>
				{/if}
			</div>
		{:else if signedIn}
			{#if repos.length}
				<div class="field">
					<label class="settings-label" for="{id}-repository">{t('github.repository')}</label>
					<select
						id="{id}-repository"
						class="bu-input"
						disabled={busy}
						value={repo?.id ?? 0}
						onchange={(event) => selectRepo(Number(event.currentTarget.value))}
					>
						<option value={0}>{t('github.chooseRepository')}</option>
						{#each repos as entry (entry.id)}<option value={entry.id}
								>{entry.owner}/{entry.name}</option
							>{/each}
					</select>
				</div>
				{#if repo}
					<div class="field">
						<label class="settings-label" for="{id}-branch">{t('github.branch')}</label>
						<select id="{id}-branch" class="bu-input" disabled={busy} bind:value={branch}>
							{#each branches as entry (entry.name)}<option value={entry.name}>{entry.name}</option
								>{/each}
						</select>
					</div>
					<div class="field">
						<label class="settings-label" for="{id}-folder">{t('github.folder')}</label>
						<input
							id="{id}-folder"
							class="bu-input"
							bind:value={folder}
							disabled={busy}
							spellcheck="false"
							autocapitalize="off"
							aria-invalid={!destinationFolder}
							aria-describedby="{id}-folder-hint"
						/>
						<span class="bu-muted" id="{id}-folder-hint">{t('github.exportFolderHint')}</span>
					</div>
				{/if}
			{:else if !busy}<p>{t('github.noRepositories')}</p>{/if}
			<div class="links">
				<a href={githubInstallUrl()} target="_blank" rel="noreferrer">
					{t('github.install')}<ExternalLink size={14} aria-hidden="true" />
				</a>
				<button
					type="button"
					class="bu-btn"
					data-variant="outline"
					disabled={busy}
					onclick={() => void load()}
				>
					<RefreshCw size={16} aria-hidden="true" />{t('github.refresh')}
				</button>
			</div>
		{:else if !busy && SYNC_CONFIG.githubClientId && SYNC_CONFIG.tokenEndpoint}
			<p>{t('github.signInExportHint')}</p>
			<button type="button" class="bu-btn" data-variant="primary" onclick={signIn}
				>{t('github.connect')}</button
			>
		{:else if !busy}
			<p>{t('cloudSync.notConfigured')}</p>
		{/if}
		{#if busy}
			<div class="progress">
				<p class="bu-muted" role="status">{status}</p>
				{#if phase === 'uploading'}
					<progress aria-label={status} max={entries.length} value={completedFiles}></progress>
				{:else if phase}
					<progress aria-label={status}></progress>
				{/if}
			</div>
		{/if}
		{#if problem}
			<p class="bu-notice" data-size="compact" data-tone="warning" role="alert">
				<TriangleAlert size={16} aria-hidden="true" /><span>{problem}</span>
			</p>
		{/if}
	</div>
</Sheet>

<style>
	.github-publish,
	.step,
	.field,
	.progress {
		display: grid;
		min-inline-size: 0;
		gap: 8px;
	}
	.github-publish,
	.step {
		gap: 12px;
		overflow-wrap: anywhere;
	}
	.step:focus {
		outline: none;
	}
	p {
		margin: 0;
	}
	.summary {
		display: grid;
		grid-template-columns: max-content minmax(0, 1fr);
		gap: 6px 16px;
		margin: 0;
	}
	.summary > div {
		display: contents;
	}
	.summary dd {
		margin: 0;
	}
	.changes {
		font-weight: 600;
	}
	.paths ul {
		max-block-size: 160px;
		margin: 0;
		padding-inline-start: 20px;
		overflow: auto;
	}

	.links {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px 16px;
	}
	.links > *,
	.bu-notice a {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.links > * {
		min-block-size: 44px;
		white-space: normal;
	}
	progress {
		inline-size: 100%;
	}
</style>
