// GitHub for AI apps: the repositories the user's GitHub sign-in can use, a team library, and Export's Commit to GitHub.
// The user signs in to GitHub in PixelDoll (open_studio screen cloud); the token stays inside the sync code and no
// argument or result carries it. Connecting a library and each commit need the user's approval in PixelDoll, as Studio
// asks for its own review first.
import { get as readStore } from 'svelte/store';
import { t } from 'svelte-whisper';
import { message } from '../../lib/message.ts';
import { EXPORT_ENGINES, type Engine } from '../../lib/store/manifest.ts';
import type { GitHubApi, GitHubRepository } from '../../lib/sync/providers/github-api.ts';
import { SyncError } from '../../lib/sync/providers/types.ts';
import { parseTeamFolder, TEAM_FOLDER } from '../../lib/sync/team-folder.ts';
import { exportFormatNames } from '../exportFormatNames.ts';
import { store } from '../state.svelte.ts';
import { ready } from './activity.ts';
import { client, OPEN_CLOUD } from './cloudTools.ts';
import { AgentError, checkAbort, type ToolHandler } from './contract.ts';
import { plain } from './delivery.ts';
import { confirmIrreversible } from './paid/approval.ts';

const MAX_REPOSITORIES = 100;
const MAX_PATHS = 20;
const SIGNED_OUT =
	'GitHub is not signed in. Only the user signs in, in Settings › Cloud Sync › GitHub.';

/** Turns an ended GitHub sign-in into the step the user takes. */
async function github<T>(work: () => Promise<T>): Promise<T> {
	try {
		return await work();
	} catch (error) {
		if (error instanceof SyncError && error.code === 'reconnect')
			throw new AgentError(SIGNED_OUT, 'needs_user', [OPEN_CLOUD]);
		throw error;
	}
}

async function signedIn(signal: AbortSignal) {
	await ready(signal);
	const [{ githubSession }, { GitHubApi }] = await Promise.all([
		import('../../lib/sync/github-connection.ts'),
		import('../../lib/sync/providers/github-api.ts')
	]);
	const session = await githubSession();
	checkAbort(signal);
	if (!session) throw new AgentError(SIGNED_OUT, 'needs_user', [OPEN_CLOUD]);
	return { api: new GitHubApi(session.token), login: session.login };
}

const repositoryName = (repo: GitHubRepository) => `${repo.owner}/${repo.name}`;

async function findRepository(
	api: GitHubApi,
	wanted: string,
	usable: (repo: GitHubRepository) => boolean,
	need: string
) {
	const repo = (await github(() => api.listRepositories())).find(
		(entry) => repositoryName(entry).toLowerCase() === wanted.trim().toLowerCase()
	);
	if (!repo)
		throw new AgentError(
			`No repository "${wanted}" for this GitHub sign-in. list_github_repositories lists them; the user adds others by installing the PixelDoll GitHub App.`,
			'not_found'
		);
	if (!usable(repo)) throw new AgentError(`"${wanted}" ${need}`, 'unsupported');
	return repo;
}

const list_github_repositories: ToolHandler = async (args, signal) => {
	const { api, login } = await signedIn(signal);
	const repositories = await github(() => api.listRepositories());
	const wanted = args.repository as string | undefined;
	const branches = wanted
		? await github(async () => api.listBranches(await findRepository(api, wanted, () => true, '')))
		: undefined;
	checkAbort(signal);
	return {
		data: {
			login: plain(login, 100),
			repositories: repositories.slice(0, MAX_REPOSITORIES).map((repo) => ({
				repository: plain(repositoryName(repo), 200),
				private: repo.private,
				canPush: repo.canPush,
				defaultBranch: plain(repo.defaultBranch, 200)
			})),
			truncated: repositories.length > MAX_REPOSITORIES,
			...(branches && {
				branches: branches
					.slice(0, MAX_REPOSITORIES)
					.map(({ name, protected: locked }) => ({ name: plain(name, 200), protected: locked }))
			})
		}
	};
};

const TEAM_FOLDER_REFUSALS = {
	occupied: 'This folder already has other files. Choose a new or empty folder.',
	nested: 'This folder is inside another team library. Choose a different folder.',
	noLibrary:
		'This folder has no team library, and this sign-in can only read the repository. A teammate with write access sets it up.'
};

const connect_team_library: ToolHandler = async (args, signal, _session, clientName) => {
	const { sync, state } = await client(signal);
	if (state.provider)
		throw new AgentError(
			'A cloud library is connected. To change it, run manage_or_delete_cloud_copy action disconnect first.',
			'not_ready'
		);
	const folder = parseTeamFolder((args.folder as string | undefined) ?? TEAM_FOLDER);
	if (!folder)
		throw new AgentError('Use a folder of letters, digits, dots, dashes and underscores.');
	const { api } = await signedIn(signal);
	const repo = await findRepository(
		api,
		args.repository as string,
		(entry) => entry.private,
		'is not private. A team library needs a private repository.'
	);
	const { reviewTeamFolder } = await import('../../lib/sync/providers/github.ts');
	const found = await github(() => reviewTeamFolder(api, repo, folder));
	checkAbort(signal);
	if (found.kind !== 'join' && found.kind !== 'create')
		throw new AgentError(TEAM_FOLDER_REFUSALS[found.kind], 'not_ready');
	const destination = `${repositoryName(repo)} · ${folder}`;
	await confirmIrreversible(
		found.kind === 'join'
			? message('desktop.syncPurpose.joinLibrary', { destination })
			: message('desktop.syncPurpose.createLibrary', { destination }),
		clientName,
		signal
	);
	checkAbort(signal);
	if (readStore(sync.cloudSync).provider)
		throw new AgentError(
			'Nothing changed: a cloud library was connected while the user was asked. Call get_sync_status.',
			'not_ready'
		);
	// The library code reads the folder again and refuses one that changed since this review.
	await github(() => sync.connectTeamLibrary(repo, found.writes, folder, found.kind));
	return {
		data: {
			repository: plain(repositoryName(repo), 200),
			folder: plain(folder, 200),
			library: found.kind === 'join' ? 'joined' : 'created',
			readOnly: !found.writes,
			state: readStore(sync.cloudSync).status
		}
	};
};

const listPaths = (paths: readonly string[]) =>
	paths
		.slice(0, MAX_PATHS)
		.map((path) => plain(path, 300))
		.join(', ') + (paths.length > MAX_PATHS ? ` and ${paths.length - MAX_PATHS} more` : '');

const publish_github: ToolHandler = async (args, signal, _session, clientName) => {
	const characterId = args.characterId as string;
	const engine = args.engine as Engine;
	if (!EXPORT_ENGINES.includes(engine)) throw new AgentError(`Unknown engine "${engine}".`);
	const { api } = await signedIn(signal);
	const character = store.projects.find((entry) => entry.id === characterId);
	if (!character || character.demo)
		throw new AgentError('No saved character with this id. Use list_characters.', 'not_found');
	const repo = await findRepository(
		api,
		args.repository as string,
		(entry) => entry.canPush,
		'cannot be written by this GitHub sign-in.'
	);
	const branch = (args.branch as string | undefined) ?? repo.defaultBranch;
	const [{ githubExportFiles }, { connectedTeamLibrary }, shared] = await Promise.all([
		import('../download.svelte.ts'),
		import('../../lib/sync/github-connection.ts'),
		import('../githubExport.ts')
	]);
	const built = await githubExportFiles(characterId, engine);
	checkAbort(signal);
	if (!built.files)
		throw new AgentError(
			'PixelDoll could not build this export. export_character shows why.',
			'failed'
		);
	const files = built.files;
	const folder = (
		(args.folder as string | undefined) ?? `pixeldoll/${built.fileId}/${engine}`
	).replace(/^\/+|\/+$/g, '');
	if (!folder) throw new AgentError('Use a folder inside the repository.');
	const library = await connectedTeamLibrary();
	const found = await github(() =>
		shared.reviewGitHubExport({
			github: api,
			destination: repo,
			branch,
			folder,
			entries: files,
			characterId,
			format: engine,
			library,
			pullRequest: args.pullRequest === true
		})
	);
	checkAbort(signal);
	const where = { repository: plain(repositoryName(repo), 200), branch: plain(branch, 200) };
	if (found.kind === 'changed')
		throw new AgentError('The repository changed or can no longer be written.', 'not_ready');
	if (found.kind === 'outside')
		throw new AgentError('This folder overlaps a team library. Choose a different folder.');
	if (found.kind === 'unchanged')
		return { data: { ...where, folder: plain(folder, 300), result: 'unchanged' } };
	const { review } = found;
	if (review.preview.blocked.length)
		throw new AgentError(
			`These paths cannot be written safely: ${listPaths(review.preview.blocked)}. Choose another folder.`
		);
	const others = review.preview.overwritten.map(({ path }) => path);
	const replaceOthers = args.replaceOthers === true;
	if (others.length && !replaceOthers)
		throw new AgentError(
			`${others.length} files there were not written by this character's last export, or changed since: ${listPaths(others)}. Ask the user; to replace them, call again with replaceOthers true.`,
			'needs_user'
		);
	const purpose = {
		character: character.name,
		format: exportFormatNames[engine] ?? engine,
		repository: repositoryName(repo),
		branch: review.head.name,
		folder,
		count: others.length
	};
	await confirmIrreversible(
		review.pullRequest
			? others.length
				? message('desktop.syncPurpose.githubPullRequestReplacing', purpose)
				: message('desktop.syncPurpose.githubPullRequest', purpose)
			: others.length
				? message('desktop.syncPurpose.githubCommitReplacing', purpose)
				: message('desktop.syncPurpose.githubCommit', purpose),
		clientName,
		signal
	);
	checkAbort(signal);
	const subject =
		(args.message as string | undefined)?.trim() ||
		t('github.defaultMessage', { character: character.name, format: purpose.format });
	const { GitHubUncertainWrite } = await import('../../lib/sync/providers/github-api.ts');
	let published;
	try {
		// The write is bound to the reviewed head: a branch that moved while the user was asked is refused.
		published = await github(() =>
			shared.publishGitHubExport(api, review, files, subject, library, replaceOthers)
		);
	} catch (error) {
		if (error instanceof GitHubUncertainWrite)
			throw new AgentError(
				'GitHub did not confirm whether the export was written. Ask the user to check the repository; do not call this again on your own.',
				'failed'
			);
		throw error;
	}
	if (published.kind === 'requires-pull-request')
		throw new AgentError(
			'This branch takes changes only through a pull request. Nothing was written. Call again with pullRequest true.',
			'not_ready'
		);
	if (published.kind === 'conflict')
		throw new AgentError(
			'The branch changed while the user was asked, so nothing was written. Call publish_github again to review it again.',
			'not_ready'
		);
	return {
		data: {
			...where,
			branch: plain(review.head.name, 200),
			folder: plain(folder, 300),
			files: files.length,
			...(published.kind === 'pull-request'
				? { result: 'pull_request', url: plain(published.url, 500) }
				: published.kind === 'committed'
					? { result: 'committed', commit: published.sha }
					: { result: 'unchanged' })
		}
	};
};

export const githubTools: Record<string, ToolHandler> = {
	list_github_repositories,
	connect_team_library,
	publish_github
};
