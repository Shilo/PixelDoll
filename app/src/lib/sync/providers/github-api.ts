import { base64ToBytes, bytesToBase64 } from '../../image/png.ts';
import type { ZipEntry } from '../../store/zip.ts';
import { foldersOverlap, TEAM_FOLDER, TEAM_MARKER } from '../team-folder.ts';
import { authorized, browserTransport, expectOk, type Transport } from './http.ts';
import { SyncError, type TokenSource } from './types.ts';

const API = 'https://api.github.com';
const WRITE_ATTEMPTS = 4;
const MAX_RATE_WAIT_MS = 60_000;
const MAX_EXPORT_FILE_BYTES = 50 * 1024 * 1024;
const MAX_INLINE_EXPORT_BYTES = 256 * 1024;

export interface GitHubRepositoryRef {
	owner: string;
	name: string;
	id?: number;
}

export interface GitHubRepository extends GitHubRepositoryRef {
	id: number;
	defaultBranch: string;
	private: boolean;
	visibility?: 'public' | 'private' | 'internal';
	canPush: boolean;
	canOpenPullRequest?: boolean;
}

export interface GitHubBranchOption {
	name: string;
	sha: string;
	protected: boolean;
}

export interface GitHubBranch extends GitHubBranchOption {
	treeSha: string;
	etag: string | null;
}

export type GitHubBranchRead = { kind: 'branch'; branch: GitHubBranch } | { kind: 'not-modified' };

type TreeType = 'blob' | 'tree' | 'commit';
type TreeMode = '100644' | '100755' | '040000' | '160000' | '120000';

export interface GitHubTreeEntry {
	path: string;
	mode: TreeMode;
	type: TreeType;
	sha: string;
	size?: number;
}

export type GitHubTreeChange = Omit<GitHubTreeEntry, 'sha' | 'size'> &
	({ sha: string | null } | { content: string });

export interface GitHubPathChange {
	path: string;
	/** Null deletes a file. A missing file is already deleted. */
	bytes: Uint8Array | null;
}

export type GitHubWriteResult =
	| { kind: 'unchanged'; head: GitHubBranch }
	| { kind: 'committed'; sha: string; treeSha: string }
	| { kind: 'conflict'; path: string; head: GitHubBranch; reviewBranch?: string }
	| { kind: 'requires-pull-request'; head: GitHubBranch };

/** What a folder holds for a team library: a library to join, nothing yet, files of something else, or a place inside
 *  another library. */
export type TeamFolderState = 'join' | 'create' | 'occupied' | 'nested';

export interface GitHubExportPreview {
	added: string[];
	replaced: string[];
	removed: string[];
	unchanged: number;
}

export type GitHubExportResult =
	| GitHubWriteResult
	| { kind: 'pull-request'; sha: string; branch: string; number: number; url: string };

interface BranchResponse {
	name: string;
	protected: boolean;
	commit: { sha: string; commit: { tree: { sha: string } } };
}

interface RepositoryResponse {
	id: number;
	node_id: string;
	owner: { login: string };
	name: string;
	default_branch: string;
	private: boolean;
	visibility?: GitHubRepository['visibility'];
	permissions?: { push: boolean };
}

interface Installation {
	id: number;
	permissions?: { contents?: string; pull_requests?: string };
}

interface UpdateRefsResponse {
	data?: { updateRefs?: { clientMutationId: string | null } | null } | null;
	errors?: { message?: string; type?: string; extensions?: { code?: string } }[];
}

function repository(
	repo: RepositoryResponse,
	permissions?: Installation['permissions']
): GitHubRepository {
	return {
		id: repo.id,
		owner: repo.owner.login,
		name: repo.name,
		defaultBranch: repo.default_branch,
		private: repo.visibility === undefined ? repo.private : repo.visibility === 'private',
		...(repo.visibility && { visibility: repo.visibility }),
		canPush: repo.permissions?.push === true && (!permissions || permissions.contents === 'write'),
		...(permissions && { canOpenPullRequest: permissions.pull_requests === 'write' })
	};
}

function requiresPullRequest(message: string) {
	return /changes must be made through a pull request|pull request is required/i.test(message);
}

function rateLimitWait(headers: Headers) {
	const retryAfter = headers.get('retry-after');
	const retryMs = Number(retryAfter) * 1000;
	const resetMs = Number(headers.get('x-ratelimit-reset')) * 1000;
	const resetWait =
		headers.get('x-ratelimit-remaining') === '0' && Number.isFinite(resetMs) && resetMs > 0
			? Math.max(0, resetMs - Date.now())
			: undefined;
	const retryWait =
		retryAfter !== null && Number.isFinite(retryMs) && retryMs >= 0 ? retryMs : undefined;
	return Math.max(resetWait ?? retryWait ?? MAX_RATE_WAIT_MS, retryWait ?? 0);
}

async function readUpdateRefs(response: Response): Promise<UpdateRefsResponse | null> {
	const result: UpdateRefsResponse | null = await response.json().catch(() => null);
	return result?.errors !== undefined && !Array.isArray(result.errors) ? null : result;
}

function visibility(repo: GitHubRepository) {
	return repo.visibility ?? (repo.private ? 'private' : 'public');
}

function repoPath(repo: GitHubRepositoryRef) {
	return '/repos/' + encodeURIComponent(repo.owner) + '/' + encodeURIComponent(repo.name);
}

function pathParts(path: string): string[] {
	const parts = path.split('/');
	if (
		parts.some(
			(part) =>
				!part ||
				part === '.' ||
				part === '..' ||
				part.toLowerCase() === '.git' ||
				/[\\\u0000-\u001f\u007f]/u.test(part)
		)
	)
		throw new SyncError('failed', 'Invalid GitHub path: ' + path);
	return parts;
}

function checkWritePaths(paths: string[]) {
	const seen = new Set(paths);
	if (seen.size !== paths.length) throw new SyncError('failed', 'Duplicate GitHub paths.');
	for (const path of paths) {
		const [root, ...parts] = pathParts(path);
		if (root.toLowerCase() === '.github')
			throw new SyncError('failed', 'PixelDoll cannot write to .github.');
		let parent = root;
		for (const part of parts) {
			if (seen.has(parent))
				throw new SyncError('failed', 'A GitHub path is both a file and a folder: ' + parent);
			parent += '/' + part;
		}
	}
}

/** A write GitHub may or may not have applied. Unlike every other failure, it can be published already. */
export class GitHubUncertainWrite extends SyncError {
	/** The review branch of a pull request GitHub did not confirm opening: look for it before opening another. */
	pullRequestFrom?: string;
}

/** Folders a team library writes. A folder holding only these lost nothing but its marker. */
const LIBRARY_FOLDERS = new Set(['devices', 'objects', 'packs', 'revs']);

const outsideLibrary = () => new SyncError('failed', 'Choose a folder outside the team library.');
const teamMarker = ({ path, type }: GitHubTreeEntry) => path === TEAM_MARKER && type === 'blob';

function sameEntry(a: GitHubTreeEntry | null, b: GitHubTreeEntry | null) {
	return a?.sha === b?.sha && a?.mode === b?.mode && a?.type === b?.type;
}

async function blobSha(bytes: Uint8Array) {
	// Git hashes the object type and byte count along with its contents.
	const header = new TextEncoder().encode('blob ' + bytes.byteLength + '\0');
	const object = new Uint8Array(header.length + bytes.byteLength);
	object.set(header);
	object.set(bytes, header.length);
	const hash = await crypto.subtle.digest('SHA-1', object);
	return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function remember<T>(cache: Map<string, T>, key: string, value: T) {
	if (cache.size >= 256) {
		const oldest = cache.keys().next().value;
		if (oldest !== undefined) cache.delete(oldest);
	}
	cache.set(key, value);
}

export class GitHubApi {
	private queue: Promise<unknown> = Promise.resolve();
	private nextMutationAt = 0;
	private rateLimitedUntil = 0;
	private trees = new Map<string, readonly GitHubTreeEntry[]>();
	private blobs = new Map<string, Promise<string>>();
	private blobBatch?: {
		repositoryId: number;
		destination: string;
		confirmedByPath: Map<string, string>;
	};

	constructor(
		private readonly token: TokenSource,
		private readonly transport: Transport = browserTransport
	) {}

	private deferRateLimit(wait: number) {
		this.rateLimitedUntil = Date.now() + wait;
		return new SyncError('offline', 'GitHub is rate limited.');
	}

	private request(
		path: string,
		init: RequestInit = {},
		/** An ambiguous mutation is surfaced so a reconnect never creates a duplicate branch or PR. */
		uncertainMessage?: string
	): Promise<Response> {
		const url = new URL(path, API);
		if (url.origin !== API || url.username || url.password)
			throw new SyncError('failed', 'Unexpected GitHub API URL.');
		const headers = new Headers(init.headers);
		if (!headers.has('accept')) headers.set('accept', 'application/vnd.github+json');
		if (init.body !== undefined) headers.set('content-type', 'application/json');
		const mutating = init.method !== undefined && init.method !== 'GET';
		const request = this.queue.then(async () => {
			if (Date.now() < this.rateLimitedUntil)
				throw new SyncError('offline', 'GitHub is rate limited.');
			let networkFailure: { cause: unknown } | undefined;
			let rateAttempts = 0;
			const response = await authorized(
				url.href,
				{ ...init, headers, cache: 'no-store' },
				this.token,
				{
					sleep: this.transport.sleep,
					fetch: async (input, options) => {
						if (mutating) {
							const wait = this.nextMutationAt - Date.now();
							if (wait > 0) await this.transport.sleep(wait);
						}
						try {
							const timeout = AbortSignal.timeout(30_000);
							return await this.transport.fetch(input, {
								...options,
								signal: options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout
							});
						} catch (cause) {
							if (
								!uncertainMessage ||
								(cause instanceof DOMException && cause.name === 'AbortError')
							)
								throw cause;
							// Pass the ambiguous failure through the classifier instead of replaying the write.
							networkFailure = { cause };
							return new Response(null, { status: 503 });
						} finally {
							if (mutating) this.nextMutationAt = Date.now() + 1000;
						}
					}
				},
				async (response) => {
					if (response.status === 403 || response.status === 429) {
						const retryAfter = response.headers.get('retry-after');
						const primary = response.headers.get('x-ratelimit-remaining') === '0';
						// Retry-After may not be exposed by CORS. A secondary limit without it requires a minute.
						if (
							response.status === 429 ||
							retryAfter !== null ||
							primary ||
							/secondary rate limit|abuse detection/i.test(await response.text())
						) {
							const wait = rateLimitWait(response.headers) * 2 ** rateAttempts;
							rateAttempts++;
							// Publication must repeat the destination checks before a future attempt.
							if (uncertainMessage || wait > MAX_RATE_WAIT_MS) return this.deferRateLimit(wait);
							await this.transport.sleep(wait);
							return 'retry';
						}
					}
					if (uncertainMessage && response.status >= 500)
						return new GitHubUncertainWrite(
							networkFailure ? 'offline' : 'failed',
							uncertainMessage,
							networkFailure
						);
				}
			);
			// GitHub can report a GraphQL rate limit with HTTP 200. Set the cooldown before
			// the next queued request can start.
			if (url.pathname === '/graphql' && response.ok) {
				const result = await readUpdateRefs(response.clone());
				if (
					result?.errors?.length &&
					(response.headers.get('x-ratelimit-remaining') === '0' ||
						response.headers.has('retry-after') ||
						result.errors.some(
							(error) =>
								error?.type === 'RATE_LIMITED' ||
								error?.extensions?.code === 'RATE_LIMITED' ||
								/rate limit|abuse detection/i.test(error?.message ?? '')
						))
				) {
					await response.body?.cancel();
					throw this.deferRateLimit(rateLimitWait(response.headers));
				}
			}
			return response;
		});
		this.queue = request.catch(() => undefined);
		return request;
	}

	private async json<T>(path: string, what: string, init?: RequestInit, uncertainMessage?: string) {
		const response = await expectOk(await this.request(path, init, uncertainMessage), what);
		return (await response.json()) as T;
	}

	private async *pages<T>(path: string): AsyncGenerator<T> {
		let next: string | undefined = path;
		const seen = new Set<string>();
		while (next) {
			const url = new URL(next, API).href;
			if (seen.has(url)) throw new SyncError('failed', 'GitHub returned a repeated page.');
			seen.add(url);
			const response = await expectOk(await this.request(url), 'List GitHub results');
			yield (await response.json()) as T;
			next = response.headers.get('link')?.match(/<([^>]+)>\s*;\s*rel="next"/)?.[1];
		}
	}

	async listRepositories(): Promise<GitHubRepository[]> {
		const repositories = new Map<number, GitHubRepository>();
		for await (const { installations } of this.pages<{ installations: Installation[] }>(
			'/user/installations?per_page=100'
		)) {
			for (const { id, permissions } of installations) {
				for await (const page of this.pages<{ repositories: RepositoryResponse[] }>(
					'/user/installations/' + id + '/repositories?per_page=100'
				)) {
					for (const repo of page.repositories) {
						const candidate = repository(repo, permissions);
						const previous = repositories.get(repo.id);
						if (
							!previous ||
							(candidate.canPush && (!previous.canPush || candidate.canOpenPullRequest === true))
						)
							repositories.set(repo.id, candidate);
					}
				}
			}
		}
		return [...repositories.values()];
	}

	private async readRepository(repo: GitHubRepositoryRef): Promise<RepositoryResponse> {
		const response = await this.request(repoPath(repo));
		if (response.status === 404) {
			await response.body?.cancel();
			throw new SyncError('failed', 'GitHub no longer provides access to the selected repository.');
		}
		return (await expectOk(response, 'Read GitHub repository')).json();
	}

	async getRepository(repo: GitHubRepositoryRef): Promise<GitHubRepository> {
		return repository(await this.readRepository(repo));
	}

	async listBranches(repo: GitHubRepositoryRef): Promise<GitHubBranchOption[]> {
		const branches: GitHubBranchOption[] = [];
		for await (const page of this.pages<BranchResponse[]>(
			repoPath(repo) + '/branches?per_page=100'
		))
			branches.push(
				...page.map((branch) => ({
					name: branch.name,
					sha: branch.commit.sha,
					protected: branch.protected
				}))
			);
		return branches;
	}

	async getBranch(
		repo: GitHubRepositoryRef,
		name: string
	): Promise<{ kind: 'branch'; branch: GitHubBranch }>;
	async getBranch(
		repo: GitHubRepositoryRef,
		name: string,
		etag: string | null
	): Promise<GitHubBranchRead>;
	async getBranch(
		repo: GitHubRepositoryRef,
		name: string,
		etag?: string | null
	): Promise<GitHubBranchRead> {
		const response = await this.request(repoPath(repo) + '/branches/' + encodeURIComponent(name), {
			headers: etag ? { 'if-none-match': etag } : undefined
		});
		if (etag && response.status === 304) return { kind: 'not-modified' };
		const branch: BranchResponse = await (await expectOk(response, 'Read GitHub branch')).json();
		return {
			kind: 'branch',
			branch: {
				name: branch.name,
				sha: branch.commit.sha,
				treeSha: branch.commit.commit.tree.sha,
				protected: branch.protected,
				etag: response.headers.get('etag')
			}
		};
	}

	/** Immediate children only. Read child trees by SHA to traverse a snapshot. */
	async getTree(repo: GitHubRepositoryRef, sha: string): Promise<readonly GitHubTreeEntry[]> {
		const key = repoPath(repo) + '/git/trees/' + encodeURIComponent(sha);
		const cached = this.trees.get(key);
		if (cached) return cached;
		const result = await this.json<{ tree: GitHubTreeEntry[]; truncated: boolean }>(
			key,
			'Read GitHub tree'
		);
		if (result.truncated) throw new SyncError('failed', 'GitHub returned an incomplete directory.');
		remember(this.trees, key, result.tree);
		return result.tree;
	}

	async getTreePath(
		repo: GitHubRepositoryRef,
		treeSha: string,
		path: string
	): Promise<GitHubTreeEntry | null> {
		return this.findPath(repo, treeSha, path, false);
	}

	private async findPath(
		repo: GitHubRepositoryRef,
		treeSha: string,
		path: string,
		forWrite: boolean
	) {
		const parts = pathParts(path);
		for (const [index, part] of parts.entries()) {
			const entry = (await this.getTree(repo, treeSha)).find((entry) => entry.path === part);
			if (!entry) return null;
			if (index === parts.length - 1) return entry;
			if (entry.type !== 'tree') {
				if (forWrite)
					throw new SyncError(
						'failed',
						'A GitHub folder path is occupied: ' + parts.slice(0, index + 1).join('/')
					);
				return null;
			}
			treeSha = entry.sha;
		}
		return null;
	}

	/** Read `folder` for a team library in one snapshot. A marker in the folder or any folder above it is a library. */
	async teamFolderState(
		repo: GitHubRepositoryRef,
		treeSha: string,
		folder: string
	): Promise<TeamFolderState> {
		let tree = treeSha;
		for (const part of pathParts(folder)) {
			const entries = await this.getTree(repo, tree);
			if (entries.some(teamMarker)) return 'nested';
			const entry = entries.find(({ path }) => path === part);
			if (!entry) return 'create';
			if (entry.type !== 'tree') return 'occupied';
			tree = entry.sha;
		}
		return (await this.getTree(repo, tree)).some(teamMarker) ? 'join' : 'occupied';
	}

	/** The pull request opened from `branch`, open or closed, if GitHub lists one. */
	async pullRequestFrom(repo: GitHubRepositoryRef, branch: string) {
		const pulls = await this.json<{ number: number; html_url: string }[]>(
			repoPath(repo) +
				'/pulls?state=all&per_page=1&head=' +
				encodeURIComponent(repo.owner + ':' + branch),
			'Find GitHub pull request'
		);
		return pulls[0] && { number: pulls[0].number, url: pulls[0].html_url };
	}

	/**
	 * Whether `folder` at this head is a team library that lost only its marker: it holds nothing but library folders,
	 * and the marker's own history on this branch shows a library started there. Writing the marker restores it.
	 */
	async teamLibraryLostMarker(repo: GitHubRepositoryRef, head: GitHubBranch, folder: string) {
		const entry = await this.findPath(repo, head.treeSha, folder, false);
		if (entry?.type !== 'tree') return false;
		const entries = await this.getTree(repo, entry.sha);
		if (!entries.every(({ path, type }) => type === 'tree' && LIBRARY_FOLDERS.has(path)))
			return false;
		const history = await this.json<unknown[]>(
			repoPath(repo) +
				'/commits?per_page=1&sha=' +
				encodeURIComponent(head.sha) +
				'&path=' +
				encodeURIComponent(folder + '/' + TEAM_MARKER),
			'Read GitHub history'
		);
		return history.length > 0;
	}

	/** Whether replacing `folder` in this snapshot would replace, enter or remove a team library. */
	async exportTouchesLibrary(
		repo: GitHubRepositoryRef,
		head: GitHubBranch,
		folder: string
	): Promise<boolean> {
		const state = await this.teamFolderState(repo, head.treeSha, folder);
		if (state === 'join' || state === 'nested') return true;
		let ancestor = '';
		for (const part of pathParts(folder)) {
			ancestor = ancestor ? ancestor + '/' + part : part;
			if (await this.teamLibraryLostMarker(repo, head, ancestor)) return true;
		}
		if (state === 'create') return false;
		const entry = await this.findPath(repo, head.treeSha, folder, false);
		if (entry?.type !== 'tree') return false;
		// One recursive read of the folder about to be replaced. An incomplete listing could hide a library: fail closed.
		const result = await this.json<{ tree: GitHubTreeEntry[]; truncated: boolean }>(
			repoPath(repo) + '/git/trees/' + encodeURIComponent(entry.sha) + '?recursive=1',
			'Read GitHub folder'
		);
		if (result.truncated)
			throw new SyncError(
				'failed',
				'This GitHub folder is too large to check for a team library. Choose a smaller folder.'
			);
		const candidates = new Set<string>();
		for (const { path, type } of result.tree) {
			const slash = path.lastIndexOf('/');
			if (slash < 0) continue;
			const name = path.slice(slash + 1);
			if (type === 'blob' && name === TEAM_MARKER) return true;
			if (type === 'tree' && LIBRARY_FOLDERS.has(name))
				candidates.add(folder + '/' + path.slice(0, slash));
		}
		for (const candidate of candidates)
			if (await this.teamLibraryLostMarker(repo, head, candidate)) return true;
		return false;
	}

	async getBlob(repo: GitHubRepositoryRef, sha: string): Promise<Uint8Array> {
		const blob = await this.json<{ encoding: string; content: string }>(
			repoPath(repo) + '/git/blobs/' + encodeURIComponent(sha),
			'Read GitHub blob'
		);
		if (blob.encoding !== 'base64')
			throw new SyncError('failed', 'Unexpected GitHub blob encoding.');
		return base64ToBytes(blob.content);
	}

	/** Reuse known objects within this repository, including concurrent uploads of the same bytes. */
	async putBlob(repo: GitHubRepositoryRef, bytes: Uint8Array): Promise<string> {
		const snapshot = new Uint8Array(bytes);
		const sha = await blobSha(snapshot);
		return this.uploadBlob(repo, snapshot, sha);
	}

	private async uploadBlob(repo: GitHubRepositoryRef, snapshot: Uint8Array, sha: string) {
		const path = repoPath(repo) + '/git/blobs';
		const key = repo.id === undefined ? undefined : repo.id + '/' + sha;
		const cached = key === undefined ? undefined : this.blobs.get(key);
		if (cached) return cached;
		const upload = this.json<{ sha: string }>(path, 'Create GitHub blob', {
			method: 'POST',
			body: JSON.stringify({ content: bytesToBase64(snapshot), encoding: 'base64' })
		}).then((result) => {
			if (result.sha !== sha)
				throw new SyncError('failed', 'GitHub returned an unexpected blob SHA.');
			return result.sha;
		});
		if (key !== undefined) remember(this.blobs, key, upload);
		try {
			return await upload;
		} catch (error) {
			if (key !== undefined && this.blobs.get(key) === upload) this.blobs.delete(key);
			throw error;
		}
	}

	private startBlobBatch(
		repo: GitHubRepositoryRef,
		branch: string,
		paths: readonly string[],
		folder?: string
	) {
		const destination = JSON.stringify([branch, folder]);
		const previous = this.blobBatch;
		const confirmedByPath = new Map<string, string>();
		if (previous?.destination === destination && previous.repositoryId === repo.id) {
			for (const path of paths) {
				const sha = previous.confirmedByPath.get(path);
				if (sha !== undefined) confirmedByPath.set(path, sha);
			}
		}
		// Retain one SHA per batch path so retries can outlast the general blob cache.
		// This state lives only in this API instance. GitHub does not document that a GET
		// by SHA can recover unreachable blobs after a reload or from another device.
		if (repo.id !== undefined)
			this.blobBatch = { repositoryId: repo.id, destination, confirmedByPath };
		const confirmed = new Set(confirmedByPath.values());
		return async (path: string, bytes: Uint8Array, existingSha?: string) => {
			const snapshot = new Uint8Array(bytes);
			const sha = await blobSha(snapshot);
			if (sha !== existingSha && !confirmed.has(sha)) await this.uploadBlob(repo, snapshot, sha);
			confirmed.add(sha);
			confirmedByPath.set(path, sha);
			return sha;
		};
	}

	async createTree(
		repo: GitHubRepositoryRef,
		tree: readonly GitHubTreeChange[],
		baseTree?: string
	): Promise<string> {
		const response = await this.request(repoPath(repo) + '/git/trees', {
			method: 'POST',
			body: JSON.stringify({ tree, base_tree: baseTree })
		});
		if (response.status === 422 && repo.id !== undefined) {
			// A validation error can mean an uploaded but unreferenced blob is gone.
			// Invalidate the submitted blob references so the next publish can upload them again.
			const rejected = new Set<string>();
			for (const entry of tree) {
				if (entry.type !== 'blob' || !('sha' in entry) || entry.sha === null) continue;
				rejected.add(entry.sha);
				this.blobs.delete(repo.id + '/' + entry.sha);
			}
			const batch = this.blobBatch;
			if (batch?.repositoryId === repo.id) {
				for (const [path, sha] of batch.confirmedByPath) {
					if (rejected.has(sha)) batch.confirmedByPath.delete(path);
				}
			}
		}
		const result: { sha: string } = await (await expectOk(response, 'Create GitHub tree')).json();
		return result.sha;
	}

	async createCommit(
		repo: GitHubRepositoryRef,
		message: string,
		tree: string,
		parent: string
	): Promise<string> {
		const result = await this.json<{ sha: string }>(
			repoPath(repo) + '/git/commits',
			'Create GitHub commit',
			{
				method: 'POST',
				body: JSON.stringify({ message, tree, parents: [parent] })
			}
		);
		return result.sha;
	}

	/**
	 * Publish only if the head still points at the parent used to build the commit.
	 * https://docs.github.com/en/graphql/reference/git#updaterefs
	 */
	private async updateRef(repositoryId: string, head: GitHubBranch, sha: string) {
		const uncertain = `GitHub did not confirm the update to ${head.name}. Refresh the branch to check its head.`;
		const clientMutationId = crypto.randomUUID();
		const response = await this.request(
			'/graphql',
			{
				method: 'POST',
				headers: { accept: 'application/json' },
				body: JSON.stringify({
					query:
						'mutation UpdateRefs($input: UpdateRefsInput!) { updateRefs(input: $input) { clientMutationId } }',
					variables: {
						input: {
							repositoryId,
							clientMutationId,
							refUpdates: [
								{
									name: 'refs/heads/' + head.name,
									beforeOid: head.sha,
									afterOid: sha,
									force: false
								}
							]
						}
					}
				})
			},
			uncertain
		);

		if ([403, 409, 422].includes(response.status)) {
			const rejection = await response.text();
			if (requiresPullRequest(rejection)) return 'requires-pull-request';
			throw new SyncError('failed', 'Update GitHub branch failed: ' + rejection.slice(0, 300));
		}
		await expectOk(response, 'Update GitHub branch');
		const result = await readUpdateRefs(response);
		if (result?.errors?.length) {
			const messages = result.errors.map((error) => error?.message ?? '');
			if (result.data?.updateRefs == null && messages.every(requiresPullRequest))
				return 'requires-pull-request';
			// GitHub documents no stale beforeOid error code. A different head cannot confirm
			// the cause of this error or prove that GitHub never applied the mutation.
			const detail = messages.filter(Boolean).join('\n').slice(0, 300);
			throw new GitHubUncertainWrite('failed', detail ? uncertain + ' ' + detail : uncertain);
		}
		if (result?.data?.updateRefs?.clientMutationId !== clientMutationId)
			throw new GitHubUncertainWrite('failed', uncertain);
	}

	private async write(
		repo: GitHubRepositoryRef,
		branch: string,
		message: string,
		build: (head: GitHubBranch, validateOnly?: boolean) => Promise<string | { conflict: string }>,
		{
			review,
			checkRepository
		}: { review?: boolean; checkRepository?: () => Promise<string | void> } = {}
	): Promise<GitHubExportResult> {
		async function protectedDestination(head: GitHubBranch): Promise<GitHubWriteResult> {
			// Export must still match the confirmed folder before offering a different publish action.
			if (review === false) {
				const validation = await build(head, true);
				if (typeof validation !== 'string')
					return { kind: 'conflict', path: validation.conflict, head };
			}
			return { kind: 'requires-pull-request', head };
		}

		let { branch: head } = await this.getBranch(repo, branch);
		let repositoryId: string | undefined;
		for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
			if (!review && head.protected) return protectedDestination(head);
			const tree = await build(head);
			if (typeof tree !== 'string') return { kind: 'conflict', path: tree.conflict, head };
			if (tree === head.treeSha) return { kind: 'unchanged', head };
			// The REST node_id is the opaque repository ID accepted by GraphQL.
			if (!review) repositoryId ??= (await this.readRepository(repo)).node_id;
			const sha = await this.createCommit(repo, message, tree, head.sha);
			// Refresh branch protection and catch head changes before attempting publication.
			const { branch: latest } = await this.getBranch(repo, branch);
			if (latest.sha !== head.sha) {
				head = latest;
				continue;
			}
			// GitHub cannot check visibility atomically with publication. Read repository
			// metadata after the branch check, as close to publishing as possible.
			const changed = await checkRepository?.();
			if (changed) return { kind: 'conflict', path: changed, head: latest };
			if (review) {
				const reviewBranch = 'pixeldoll/export-' + crypto.randomUUID();
				await this.json(
					repoPath(repo) + '/git/refs',
					'Create GitHub review branch ' + reviewBranch,
					{
						method: 'POST',
						body: JSON.stringify({ ref: 'refs/heads/' + reviewBranch, sha })
					},
					'GitHub did not confirm creation of ' +
						reviewBranch +
						'. Check GitHub before starting another export.'
				);

				const { branch: current } = await this.getBranch(repo, branch);
				if (current.sha !== head.sha) {
					const updated = await build(current, true);
					if (typeof updated !== 'string')
						return { kind: 'conflict', path: updated.conflict, head: current, reviewBranch };
				}
				const changed = await checkRepository?.();
				if (changed) return { kind: 'conflict', path: changed, head: current, reviewBranch };
				const unconfirmed =
					'GitHub did not confirm the pull request from ' +
					reviewBranch +
					'. Check GitHub before starting another export.';
				const pr = await this.json<{ number: number; html_url: string }>(
					repoPath(repo) + '/pulls',
					'Open GitHub pull request from ' + reviewBranch,
					{
						method: 'POST',
						body: JSON.stringify({ title: message, head: reviewBranch, base: branch })
					},
					unconfirmed
				).catch((error: unknown) => {
					// A rejection GitHub reported opened nothing. Anything else, even an unreadable success, may have.
					if (error instanceof SyncError && !(error instanceof GitHubUncertainWrite)) throw error;
					const uncertain =
						error instanceof GitHubUncertainWrite
							? error
							: new GitHubUncertainWrite('failed', unconfirmed, { cause: error });
					// The base branch is unchanged either way: only the review branch shows whether it opened.
					uncertain.pullRequestFrom = reviewBranch;
					throw uncertain;
				});
				return {
					kind: 'pull-request',
					sha,
					branch: reviewBranch,
					number: pr.number,
					url: pr.html_url
				};
			}
			if (latest.protected) return protectedDestination(latest);

			if (!repositoryId)
				throw new SyncError('failed', 'GitHub did not return a repository node ID.');
			if ((await this.updateRef(repositoryId, latest, sha)) === 'requires-pull-request') {
				const { branch: current } = await this.getBranch(repo, branch);
				return protectedDestination(current);
			}
			return { kind: 'committed', sha, treeSha: tree };
		}
		throw new SyncError('offline', 'The GitHub branch kept changing. Try again.');
	}

	/** Commit a group of regular file writes atomically. Concurrent changes to other paths are preserved. */
	async commitPaths(
		repo: GitHubRepositoryRef,
		branch: string,
		message: string,
		changes: readonly GitHubPathChange[],
		expectedHead?: GitHubBranch,
		checkRepository?: () => Promise<void>,
		/** Checked against every head the commit is built on. Returns a conflicting path, if any. */
		checkHead?: (head: GitHubBranch) => Promise<string | void>
	): Promise<GitHubWriteResult> {
		if (expectedHead && expectedHead.name !== branch)
			throw new SyncError('failed', 'The selected GitHub branch changed.');
		const paths = changes.map(({ path }) => path);
		checkWritePaths(paths);
		const put = this.startBlobBatch(repo, branch, paths);
		const originals = new Map<string, GitHubTreeEntry | null>();
		const result = await this.write(
			repo,
			branch,
			message,
			async (head) => {
				const changed = await checkHead?.(head);
				if (changed) return { conflict: changed };
				const edits: GitHubTreeChange[] = [];
				for (const { path, bytes } of changes) {
					const entry = await this.findPath(repo, head.treeSha, path, true);
					if (
						entry &&
						(entry.type !== 'blob' || (entry.mode !== '100644' && entry.mode !== '100755'))
					)
						throw new SyncError('failed', 'A GitHub file path is occupied: ' + path);

					if (!originals.has(path))
						originals.set(
							path,
							expectedHead && expectedHead.sha !== head.sha
								? await this.findPath(repo, expectedHead.treeSha, path, true)
								: entry
						);
					const sha = bytes === null ? null : await put(path, bytes, entry?.sha);
					if ((entry?.sha ?? null) === sha) continue;
					if (!sameEntry(originals.get(path) ?? null, entry)) return { conflict: path };
					edits.push({ path, mode: entry?.mode ?? '100644', type: 'blob', sha });
				}
				return edits.length ? this.createTree(repo, edits, head.treeSha) : head.treeSha;
			},
			{ checkRepository }
		);
		if (result.kind === 'pull-request')
			throw new SyncError('failed', 'Unexpected GitHub pull request.');
		return result;
	}

	/**
	 * What `exportSubtree` would change in `folder` at this tree snapshot, by Git blob hash: files it adds, files whose
	 * bytes or mode differ, and files only the folder has, which the export removes. An unreadable or incomplete folder
	 * fails instead of undercounting. Paths are relative to the folder.
	 */
	async previewSubtree(
		repo: GitHubRepositoryRef,
		treeSha: string,
		folder: string,
		entries: readonly ZipEntry[]
	): Promise<GitHubExportPreview> {
		const root = await this.findPath(repo, treeSha, folder, true);
		if (root && root.type !== 'tree')
			throw new SyncError('failed', 'A GitHub folder path is occupied: ' + folder);
		const existing = new Map<string, GitHubTreeEntry>();
		const pending = root ? [{ prefix: '', sha: root.sha }] : [];
		for (let next = pending.pop(); next; next = pending.pop()) {
			for (const entry of await this.getTree(repo, next.sha)) {
				const path = next.prefix + entry.path;
				if (entry.type === 'tree') pending.push({ prefix: path + '/', sha: entry.sha });
				else existing.set(path, entry);
			}
		}
		const preview: GitHubExportPreview = { added: [], replaced: [], removed: [], unchanged: 0 };
		for (const { name, data } of entries) {
			const current = existing.get(name);
			existing.delete(name);
			if (!current) preview.added.push(name);
			else if (
				current.type === 'blob' &&
				current.mode === '100644' &&
				current.sha === (await blobSha(data))
			)
				preview.unchanged++;
			else preview.replaced.push(name);
		}
		preview.removed = [...existing.keys()].sort();
		return preview;
	}

	/** Replace exactly one directory. Pass the branch snapshot used to preview the destination, if any. */
	async exportSubtree(options: {
		repo: GitHubRepositoryRef;
		branch: string;
		folder: string;
		message: string;
		entries: readonly ZipEntry[];
		mode: 'direct' | 'pull-request';
		expectedHead?: GitHubBranch;
		expectedRepository?: GitHubRepository;
		/** Team library folders on this branch that the export must neither replace, enter nor contain. */
		reserved?: readonly string[];
		onFile?: (completed: number) => void;
	}): Promise<GitHubExportResult> {
		const {
			repo: target,
			branch,
			folder,
			message,
			entries,
			mode,
			expectedHead,
			expectedRepository,
			reserved = [],
			onFile
		} = options;
		const repo = expectedRepository ? { ...target, id: expectedRepository.id } : target;
		checkWritePaths([folder]);
		const folders = pathParts(folder);
		if ([TEAM_FOLDER, ...reserved].some((library) => foldersOverlap(folder, library)))
			throw outsideLibrary();
		const paths = entries.map(({ name }) => name);
		checkWritePaths(paths);
		if (!entries.length || entries.some(({ data }) => data.byteLength > MAX_EXPORT_FILE_BYTES))
			throw new SyncError(
				'failed',
				'GitHub exports require at least one file and allow up to 50 MiB per file.'
			);
		if (expectedHead && expectedHead.name !== branch)
			throw new SyncError('failed', 'The GitHub destination branch changed.');
		if (mode === 'pull-request' && expectedRepository?.canOpenPullRequest === false)
			throw new SyncError('failed', 'The PixelDoll GitHub App needs Pull requests write access.');

		const put = this.startBlobBatch(repo, branch, paths, folder);
		const checkRepository =
			expectedRepository &&
			(async () => {
				const fresh = await this.getRepository(repo);
				if (
					fresh.id !== expectedRepository.id ||
					!fresh.canPush ||
					visibility(fresh) !== visibility(expectedRepository)
				)
					return folder;
			});

		let original: GitHubTreeEntry | null | undefined;
		let reviewedSha: string | undefined;
		let subtree: string | undefined;
		let checked = false;
		// Keep the original destination fixed across retries. Replace only that tree entry.
		return this.write(
			repo,
			branch,
			message,
			async (head, validateOnly) => {
				if (!checked) {
					const changed = await checkRepository?.();
					if (changed) return { conflict: changed };
					checked = true;
				}
				if (original === undefined) {
					const snapshot = expectedHead ?? head;
					reviewedSha = snapshot.sha;
					original = await this.findPath(repo, snapshot.treeSha, folder, true);
					// A library this device is not connected to: refuse its folder, any folder inside it and any folder
					// holding one. An unchanged destination entry below keeps that last check valid on later heads.
					if (await this.exportTouchesLibrary(repo, snapshot, folder)) throw outsideLibrary();
				}
				if (head.sha !== reviewedSha) {
					let ancestor = '';
					for (const part of folders.slice(0, -1)) {
						ancestor = ancestor ? ancestor + '/' + part : part;
						if (await this.teamLibraryLostMarker(repo, head, ancestor)) return { conflict: folder };
					}
				}
				let entry: GitHubTreeEntry | undefined;
				let base: string | undefined = head.treeSha;
				for (const part of folders) {
					const tree: readonly GitHubTreeEntry[] = base ? await this.getTree(repo, base) : [];
					// A library created above the destination since the snapshot.
					if (tree.some(teamMarker)) return { conflict: folder };
					entry = tree.find(({ path }) => path === part);
					if (entry && entry.type !== 'tree') return { conflict: folder };
					base = entry?.sha;
				}
				if (!sameEntry(original, entry ?? null)) return { conflict: folder };
				if (validateOnly) return head.treeSha;

				if (!subtree) {
					const files: GitHubTreeChange[] = [];
					let inlineBytes = 0;
					let uploaded = 0;
					const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
					for (const { name, data } of entries) {
						let content: string | undefined;
						if (
							/\.(?:json|md|txt)$/i.test(name) &&
							inlineBytes + data.byteLength <= MAX_INLINE_EXPORT_BYTES
						) {
							try {
								const decoded = utf8.decode(data);
								if (!decoded.includes('\0')) content = decoded;
							} catch (error) {
								if (!(error instanceof TypeError)) throw error;
								// A text extension can still carry binary data. Upload its original bytes.
							}
						}
						if (content !== undefined) inlineBytes += data.byteLength;
						files.push({
							path: name,
							type: 'blob',
							mode: '100644',
							...(content === undefined ? { sha: await put(name, data) } : { content })
						});
						if (content === undefined) onFile?.(++uploaded);
					}
					subtree = await this.createTree(repo, files);
					onFile?.(files.length);
				}
				if (subtree === entry?.sha) return head.treeSha;
				return this.createTree(
					repo,
					[{ path: folder, type: 'tree', mode: '040000', sha: subtree }],
					head.treeSha
				);
			},
			{ review: mode === 'pull-request', checkRepository }
		);
	}
}
