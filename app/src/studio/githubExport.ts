// Export's Commit to GitHub, shared by the Export sheet and AI apps: read the destination as it is now, show what the
// export changes there, then write exactly that review in one commit or pull request.
import { sha256 } from '../lib/image/hash.ts';
import type { ZipEntry } from '../lib/store/zip.ts';
import type { connectedTeamLibrary } from '../lib/sync/github-connection.ts';
import {
	exportChanges,
	exportNeedsDecision,
	type GitHubApi,
	type GitHubBranch,
	type GitHubExportOwner,
	type GitHubExportPreview,
	type GitHubRepository
} from '../lib/sync/providers/github-api.ts';
import { foldersOverlap, TEAM_FOLDER } from '../lib/sync/team-folder.ts';

export type TeamLibrary = Awaited<ReturnType<typeof connectedTeamLibrary>>;

export interface GitHubExportReview {
	repo: GitHubRepository;
	/** The exact head the counts were read from; the commit is built on it or not at all. */
	head: GitHubBranch;
	folder: string;
	preview: GitHubExportPreview;
	owner: GitHubExportOwner;
	pullRequest: boolean;
}

/** Team library folders an export must keep out of: the one this device syncs with, on its branch. */
export function reservedFolders(
	library: TeamLibrary,
	destination: GitHubRepository,
	branch: string
) {
	return library && library.repo.id === destination.id && library.repo.defaultBranch === branch
		? [library.folder]
		: [];
}

/** Read the destination as it is now and what this export changes there. `changed`: the repository is another one or
 *  can no longer be written. `outside`: the folder overlaps a team library. `unchanged`: the folder already matches. */
export async function reviewGitHubExport(input: {
	github: GitHubApi;
	destination: GitHubRepository;
	branch: string;
	folder: string;
	entries: readonly ZipEntry[];
	/** The character's storage ID. It never leaves the device as is: its digest only tells its exports apart. */
	characterId: string;
	format: string;
	library: TeamLibrary;
	/** A pull request a rule asked for after an earlier review. */
	pullRequest?: boolean;
}): Promise<
	| { kind: 'changed' }
	| { kind: 'outside' }
	| { kind: 'unchanged'; head: GitHubBranch }
	| { kind: 'review'; review: GitHubExportReview }
> {
	const { github, destination, folder } = input;
	const fresh = await github.getRepository(destination);
	if (fresh.id !== destination.id || !fresh.canPush) return { kind: 'changed' };
	const { branch: head } = await github.getBranch(fresh, input.branch);
	if (
		(await github.exportTouchesLibrary(fresh, head, folder)) ||
		[TEAM_FOLDER, ...reservedFolders(input.library, fresh, head.name)].some((library) =>
			foldersOverlap(folder, library)
		)
	)
		return { kind: 'outside' };
	const owner = { character: (await sha256(input.characterId)).slice(0, 16), format: input.format };
	const preview = await github.previewSubtree(fresh, head.treeSha, folder, input.entries, owner);
	if (!exportChanges(preview) && !exportNeedsDecision(preview)) return { kind: 'unchanged', head };
	return {
		kind: 'review',
		review: {
			repo: { ...fresh, canOpenPullRequest: destination.canOpenPullRequest },
			head,
			folder,
			preview,
			owner,
			pullRequest: head.protected || input.pullRequest === true
		}
	};
}

/** Write exactly the reviewed export. `replaceOthers`: the user approved replacing the files the review lists as not
 *  PixelDoll's, as they were seen. */
export function publishGitHubExport(
	github: GitHubApi,
	review: GitHubExportReview,
	entries: readonly ZipEntry[],
	message: string,
	library: TeamLibrary,
	replaceOthers: boolean,
	onFile?: (completed: number) => void
) {
	return github.exportSubtree({
		repo: review.repo,
		branch: review.head.name,
		folder: review.folder,
		entries,
		message,
		mode: review.pullRequest ? 'pull-request' : 'direct',
		expectedHead: review.head,
		expectedRepository: review.repo,
		reserved: reservedFolders(library, review.repo, review.head.name),
		owner: review.owner,
		overwrite: new Map(
			replaceOthers ? review.preview.overwritten.map(({ path, found }) => [path, found]) : []
		),
		onFile
	});
}
