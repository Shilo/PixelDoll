// A team folder on the default branch. Only a successful ref update publishes a batch.
import { TEAM_FOLDER, TEAM_MARKER as MARKER } from '../team-folder.ts';
import {
	checkGitHubBlobSize,
	GitHubApi,
	type GitHubBranch,
	type GitHubRepository,
	type GitHubTreeEntry
} from './github-api.ts';
import { SyncError, type Entry, type FileChange, type Provider } from './types.ts';

const REPOSITORY_CHECK_MS = 5 * 60_000;

function regularFile(entry: GitHubTreeEntry) {
	return entry.type === 'blob' && (entry.mode === '100644' || entry.mode === '100755');
}

function checkPath(path: string) {
	if (
		!/^[a-z0-9.-]+(?:\/[a-z0-9.-]+)*$/.test(path) ||
		path.split('/').some((part) => part === '.' || part === '..' || part === '.git')
	)
		throw new SyncError('failed', `Invalid team library path "${path}".`);
}

/** Read `folder` (validated by parseTeamFolder) on the default branch as it is now. */
export async function inspectTeamFolder(api: GitHubApi, repo: GitHubRepository, folder: string) {
	const { branch } = await api.getBranch(repo, repo.defaultBranch);
	return api.teamFolderState(repo, branch.treeSha, folder);
}

/** What setting up a team library in `folder` would do: join or create one (with whether this account can write), or
 *  why it cannot. Settings' review and the AI app tool both ask this. */
export async function reviewTeamFolder(
	api: GitHubApi,
	repo: GitHubRepository,
	folder: string
): Promise<
	{ kind: 'occupied' | 'nested' | 'noLibrary' } | { kind: 'join' | 'create'; writes: boolean }
> {
	const [{ branch }, kind] = await Promise.all([
		api.getBranch(repo, repo.defaultBranch),
		inspectTeamFolder(api, repo, folder)
	]);
	const writes = repo.canPush && !branch.protected;
	if (kind === 'create' && !writes) return { kind: 'noLibrary' };
	return kind === 'occupied' || kind === 'nested' ? { kind } : { kind, writes };
}

export class GitHubProvider implements Provider {
	readonly kind = 'github';
	private head?: GitHubBranch;
	private marker?: { sha: string; bytes: Uint8Array };
	private readonly writes: boolean;
	private repositoryCheckedAt = -Infinity;
	private readonly root: string;

	constructor(
		private readonly api: GitHubApi,
		private readonly repo: GitHubRepository,
		options: { writes?: boolean; folder?: string } = {}
	) {
		this.writes = options.writes ?? true;
		this.root = options.folder ?? TEAM_FOLDER;
	}

	private scoped(path: string) {
		checkPath(path);
		return this.root + '/' + path;
	}

	async refresh(): Promise<void> {
		if (Date.now() - this.repositoryCheckedAt >= REPOSITORY_CHECK_MS)
			await this.checkRepository(false);
		const result = await this.api.getBranch(
			this.repo,
			this.repo.defaultBranch,
			this.head?.etag ?? null
		);
		if (result.kind === 'branch') this.head = result.branch;
	}

	private async checkRepository(write: boolean) {
		if (!this.repo.private)
			throw new SyncError('failed', 'A team library requires a private GitHub repository.');
		const current = await this.api.getRepository(this.repo);
		if (
			!current.private ||
			(write && !current.canPush) ||
			current.id !== this.repo.id ||
			current.defaultBranch !== this.repo.defaultBranch
		)
			throw new SyncError(
				'failed',
				'The GitHub team library destination or its write access changed.'
			);
		this.repositoryCheckedAt = Date.now();
	}

	private async snapshot() {
		if (!this.head) await this.refresh();
		return this.head!;
	}

	private async entry(path: string, head: GitHubBranch) {
		const root = await this.api.getTreePath(this.repo, head.treeSha, this.root);
		if (root && root.type !== 'tree')
			throw new SyncError('failed', 'The team library path must be a folder.');
		if (!root || path === this.root) return root;
		return this.api.getTreePath(this.repo, root.sha, path.slice(this.root.length + 1));
	}

	async list(prefix: string): Promise<Entry[]> {
		if (prefix && !prefix.endsWith('/'))
			throw new SyncError('failed', 'A team library folder prefix must end in a slash.');
		const path = prefix ? this.scoped(prefix.slice(0, -1)) : this.root;
		const head = await this.snapshot();
		const folder = await this.entry(path, head);
		if (!folder) return [];
		if (folder.type !== 'tree')
			throw new SyncError('failed', 'A team library folder path is occupied: ' + path);
		return (await this.api.getTree(this.repo, folder.sha))
			.filter(regularFile)
			.map((entry) => ({ path: prefix + entry.path, size: entry.size ?? 0, etag: entry.sha }));
	}

	async get(path: string): Promise<Uint8Array | null> {
		const entry = await this.entry(this.scoped(path), await this.snapshot());
		if (!entry) return null;
		if (!regularFile(entry))
			throw new SyncError('failed', 'A team library file path is occupied: ' + path);
		if (path !== MARKER) return this.api.getBlob(this.repo, entry.sha);
		// The engine checks the format on every snapshot. An unchanged marker needs no blob request.
		if (this.marker?.sha !== entry.sha)
			this.marker = { sha: entry.sha, bytes: await this.api.getBlob(this.repo, entry.sha) };
		return this.marker.bytes.slice();
	}

	async put(path: string, bytes: Uint8Array): Promise<Entry> {
		await this.refresh();
		await this.commitBatch([{ path, bytes }]);
		const entry = await this.entry(this.scoped(path), await this.snapshot());
		if (!entry) throw new SyncError('failed', 'GitHub did not return the committed file.');
		return { path, size: bytes.byteLength, etag: entry.sha };
	}

	async del(path: string): Promise<void> {
		await this.refresh();
		await this.commitBatch([{ path, bytes: null }]);
	}

	async destroy(): Promise<void> {
		throw new SyncError(
			'failed',
			`Remove the ${this.root} folder in GitHub to delete the team library. Git history retains earlier versions.`
		);
	}

	private async checkStart(head: GitHubBranch) {
		const state = await this.api.teamFolderState(this.repo, head.treeSha, this.root);
		// Another device of this team started it first: a conflict, so the next sync joins it.
		if (state === 'join') return this.root + '/' + MARKER;
		// Someone removed only the marker of this library: writing it again rebuilds the library in place.
		if (
			state !== 'create' &&
			!(state === 'occupied' && (await this.api.teamLibraryLostMarker(this.repo, head, this.root)))
		)
			throw new SyncError(
				'failed',
				`The ${this.root} folder in GitHub now holds other files or another team library. Disconnect and choose another folder.`
			);
	}

	async commitBatch(changes: readonly FileChange[]): Promise<void> {
		if (!changes.length) return;
		if (!this.writes || !this.repo.canPush)
			throw new SyncError('failed', 'This GitHub team library is read-only.');
		const head = await this.snapshot();
		if (head.protected)
			throw new SyncError(
				'failed',
				'A protected GitHub default branch can only be used read-only.'
			);
		const paths = changes.map(({ path, bytes }) => {
			if (bytes) checkGitHubBlobSize(bytes);
			return { path: this.scoped(path), bytes };
		});
		// Check eligibility again before uploading. Repository visibility and user access can change
		// after selecting a destination, even if its branch head has stayed the same.
		await this.checkRepository(true);

		// Writing the marker starts a library. Connect saw an empty path, but it may have changed since: start only
		// where the head this commit is built on still has nothing, so a library never claims a folder or nests.
		const starts = changes.some(({ path, bytes }) => path === MARKER && bytes);
		const result = await this.api.commitPaths(
			this.repo,
			this.repo.defaultBranch,
			'Sync PixelDoll team library',
			paths,
			head,
			() => this.checkRepository(true),
			starts ? (current) => this.checkStart(current) : undefined
		);
		switch (result.kind) {
			case 'requires-pull-request':
				throw new SyncError(
					'failed',
					'A protected GitHub default branch can only be used read-only.'
				);
			case 'conflict':
				throw new SyncError('failed', `A team library path changed during sync: ${result.path}.`);
			case 'unchanged':
				this.head = result.head;
				break;
			case 'committed':
				this.head = { ...head, sha: result.sha, treeSha: result.treeSha, etag: null };
				break;
		}
	}
}
