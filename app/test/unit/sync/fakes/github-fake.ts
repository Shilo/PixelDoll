// In-memory GitHub API used by Cloud Save and Export. It uses Git object identities and ref
// ancestry so rebases and unchanged exports exercise the same invariants as GitHub.
import { createHash } from 'node:crypto';
import { json } from './drive-fake.ts';

const API = 'https://api.github.com';
type ObjectType = 'blob' | 'tree' | 'commit';
interface TreeEntry {
	path: string;
	mode: string;
	type: ObjectType;
	sha: string;
}
type TreeEdit = Omit<TreeEntry, 'sha'> & ({ sha: string | null } | { content: string });
interface Commit {
	tree: string;
	parents: string[];
	message: string;
}
interface Branch {
	sha: string;
	protected: boolean;
}
interface FakeRepo {
	id: number;
	nodeId: string;
	owner: string;
	name: string;
	defaultBranch: string;
	private: boolean;
	visibility?: 'public' | 'private' | 'internal';
	canPush: boolean;
	blobs: Map<string, Buffer>;
	trees: Map<string, TreeEntry[]>;
	commits: Map<string, Commit>;
	branches: Map<string, Branch>;
	pulls: { head: string; base: string; title: string; number: number }[];
}

export interface GitHubFakeRequest {
	method: string;
	path: string;
	headers: Headers;
	body: unknown;
}

type Files = Record<string, string | Uint8Array | null>;

class Invalid extends Error {}

function oid(type: ObjectType, bytes: Buffer) {
	return createHash('sha1')
		.update(type + ' ' + bytes.length + '\0')
		.update(bytes)
		.digest('hex');
}

function error(status: number, message: string, headers?: Record<string, string>) {
	return json(status, { message }, headers);
}

/** https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api */
export function githubThrottle(
	options: { status?: 403 | 429; retryAfter?: number; reset?: number } = {}
) {
	const { status = 403, retryAfter, reset } = options;
	const headers: Record<string, string> = {};
	if (retryAfter !== undefined) headers['retry-after'] = String(retryAfter);
	if (reset !== undefined) {
		headers['x-ratelimit-remaining'] = '0';
		headers['x-ratelimit-reset'] = String(reset);
	}
	return error(
		status,
		reset === undefined ? 'You have exceeded a secondary rate limit.' : 'API rate limit exceeded',
		headers
	);
}

export class GitHubFake {
	readonly requests: GitHubFakeRequest[] = [];
	readonly repos = new Map<string, FakeRepo>();
	readonly installations = new Map<number, Set<number>>();
	readonly installationPermissions = new Map<
		number,
		{ contents?: 'read' | 'write'; pull_requests?: 'read' | 'write' }
	>();
	/** Small pages let tests exercise Link pagination without giant fixtures. */
	pageSize = 2;
	beforeRequest?: (request: GitHubFakeRequest) => Response | void;
	afterResponse?: (request: GitHubFakeRequest, response: Response) => Response | void;
	truncatedTrees = new Set<string>();

	addRepo(options: {
		id: number;
		owner: string;
		name: string;
		defaultBranch?: string;
		private?: boolean;
		visibility?: FakeRepo['visibility'];
		canPush?: boolean;
		installationId?: number;
		protected?: boolean;
		files?: Files;
	}): FakeRepo {
		const repo: FakeRepo = {
			...options,
			nodeId: 'R_fake_' + options.id,
			defaultBranch: options.defaultBranch ?? 'main',
			private: options.private ?? false,
			canPush: options.canPush ?? true,
			blobs: new Map(),
			trees: new Map(),
			commits: new Map(),
			branches: new Map(),
			pulls: []
		};
		const id = options.installationId ?? 1;
		if (!this.installations.has(id)) this.installations.set(id, new Set());
		this.installations.get(id)!.add(repo.id);
		this.repos.set(repo.owner + '/' + repo.name, repo);
		this.commitFiles(repo, repo.defaultBranch, options.files ?? {}, 'Initial commit');
		repo.branches.get(repo.defaultBranch)!.protected = options.protected ?? false;
		return repo;
	}

	commitFiles(repo: FakeRepo, name: string, files: Files, message = 'Concurrent commit'): string {
		const branch = repo.branches.get(name);
		const base = branch && repo.commits.get(branch.sha)?.tree;
		const edits: TreeEdit[] = Object.entries(files).map(([path, value]) => ({
			path,
			mode: '100644',
			type: 'blob',
			sha:
				value === null
					? null
					: this.storeBlob(
							repo,
							Buffer.from(typeof value === 'string' ? new TextEncoder().encode(value) : value)
						)
		}));
		const tree = this.editTree(repo, edits, base);
		const sha = this.storeCommit(repo, { tree, parents: branch ? [branch.sha] : [], message });
		repo.branches.set(name, { sha, protected: branch?.protected ?? false });
		return sha;
	}

	/** Commit one file with a mode other than a regular file: a symbolic link (120000) holds its target, an executable
	 *  (100755) its bytes. */
	commitMode(
		repo: FakeRepo,
		name: string,
		path: string,
		content: string,
		mode: '120000' | '100755'
	): string {
		const branch = repo.branches.get(name)!;
		const tree = this.editTree(
			repo,
			[{ path, mode, type: 'blob', sha: this.storeBlob(repo, Buffer.from(content)) }],
			repo.commits.get(branch.sha)!.tree
		);
		const sha = this.storeCommit(repo, { tree, parents: [branch.sha], message: 'Change mode' });
		repo.branches.set(name, { ...branch, sha });
		return sha;
	}

	private page<T>(url: URL, all: T[], wrap: (items: T[]) => unknown = (items) => items) {
		const page = Number(url.searchParams.get('page') ?? '1');
		const size = Math.min(Number(url.searchParams.get('per_page') ?? '30'), this.pageSize);
		const items = all.slice((page - 1) * size, page * size);
		const headers: Record<string, string> = {};
		if (page * size < all.length) {
			const next = new URL(url);
			next.searchParams.set('page', String(page + 1));
			headers.link = '<' + next.href + '>; rel="next"';
		}
		return json(200, wrap(items), headers);
	}

	private storeBlob(repo: FakeRepo, bytes: Buffer) {
		const sha = oid('blob', bytes);
		repo.blobs.set(sha, bytes);
		return sha;
	}

	private storeCommit(repo: FakeRepo, commit: Commit) {
		// The fake uses deterministic metadata so tests can assert parentage without needing account identity.
		const headers = [
			'tree ' + commit.tree,
			...commit.parents.map((parent) => 'parent ' + parent),
			'author Fake <fake@example.test> 0 +0000',
			'committer Fake <fake@example.test> 0 +0000'
		];
		const sha = oid('commit', Buffer.from(headers.join('\n') + '\n\n' + commit.message));
		repo.commits.set(sha, commit);
		return sha;
	}

	// https://docs.github.com/en/rest/git/trees#get-a-tree: recursive entries carry paths relative to the tree.
	private flatten(repo: FakeRepo, tree: TreeEntry[], prefix = ''): TreeEntry[] {
		return tree.flatMap((entry) => {
			const path = prefix + entry.path;
			const own = { ...entry, path };
			return entry.type === 'tree'
				? [own, ...this.flatten(repo, repo.trees.get(entry.sha)!, path + '/')]
				: [own];
		});
	}

	private storeTree(repo: FakeRepo, entries: TreeEntry[]) {
		const sortKey = (entry: TreeEntry) =>
			Buffer.from(entry.path + (entry.type === 'tree' ? '/' : ''));
		entries.sort((a, b) => Buffer.compare(sortKey(a), sortKey(b)));
		const bytes = Buffer.concat(
			entries.flatMap(({ mode, path, sha }) => [
				Buffer.from(mode.replace(/^0/, '') + ' ' + path + '\0'),
				Buffer.from(sha, 'hex')
			])
		);
		const sha = oid('tree', bytes);
		repo.trees.set(sha, entries);
		return sha;
	}

	// GitHub supports nested paths, a base tree, inline UTF-8 blobs, and deletion by null SHA.
	// https://docs.github.com/en/rest/git/trees#create-a-tree
	private editTree(repo: FakeRepo, edits: TreeEdit[], base?: string): string {
		const start = base ? repo.trees.get(base) : [];
		if (!start) throw new Invalid('Unknown base tree');
		const children = new Map(start.map((entry) => [entry.path, entry]));
		const nested = new Map<string, TreeEdit[]>();
		for (const edit of edits) {
			const [path, ...rest] = edit.path.split('/');
			if (rest.length) {
				const inside = nested.get(path) ?? [];
				inside.push({ ...edit, path: rest.join('/') });
				nested.set(path, inside);
				continue;
			}
			const sha = 'content' in edit ? this.storeBlob(repo, Buffer.from(edit.content)) : edit.sha;
			if (sha === null) {
				if (!children.delete(path))
					throw new Invalid('Cannot delete a tree entry that does not exist');
				continue;
			}
			const objects =
				edit.type === 'tree' ? repo.trees : edit.type === 'blob' ? repo.blobs : repo.commits;
			if (!objects.has(sha)) throw new Invalid('Unknown tree entry SHA');
			children.set(path, { path, mode: edit.mode, type: edit.type, sha });
		}
		for (const [path, changes] of nested) {
			const existing = children.get(path);
			if (existing && existing.type !== 'tree') throw new Invalid('Cannot write under a file');
			const sha = this.editTree(repo, changes, existing?.sha);
			if (repo.trees.get(sha)!.length)
				children.set(path, { path, mode: '040000', type: 'tree', sha });
			else children.delete(path);
		}
		return this.storeTree(repo, [...children.values()]);
	}

	private fastForward(repo: FakeRepo, from: string, to: string): boolean {
		const remaining = [to];
		const seen = new Set<string>();
		while (remaining.length) {
			const sha = remaining.pop()!;
			if (sha === from) return true;
			if (seen.has(sha)) continue;
			seen.add(sha);
			remaining.push(...(repo.commits.get(sha)?.parents ?? []));
		}
		return false;
	}

	// https://docs.github.com/en/graphql/reference/git#updaterefs
	private updateRefs(body: unknown): Response {
		const { query, variables } = body as {
			query: string;
			variables: {
				input: {
					repositoryId: string;
					clientMutationId: string;
					refUpdates: { name: string; beforeOid: string; afterOid: string; force: boolean }[];
				};
			};
		};
		const { repositoryId, clientMutationId, refUpdates } = variables.input;
		if (
			!query.includes('updateRefs(input: $input) { clientMutationId }') ||
			refUpdates.length !== 1
		)
			throw new Error('Expected one GitHub ref update and its mutation ID');
		const { name, beforeOid, afterOid, force } = refUpdates[0];
		if (!name.startsWith('refs/heads/') || !beforeOid || force !== false)
			throw new Error('A GitHub branch update requires an exact head and must disable force');

		const reject = (message: string) =>
			json(200, { data: { updateRefs: null }, errors: [{ message }] });
		const repo = [...this.repos.values()].find(({ nodeId }) => nodeId === repositoryId);
		if (!repo || ![...this.installations.values()].some((selection) => selection.has(repo.id)))
			return reject('Could not resolve to a Repository');
		if (!repo.canPush) return reject('Resource not accessible by integration');

		const branch = repo.branches.get(name.slice('refs/heads/'.length));
		// GitHub documents the beforeOid check without promising a distinct rejection code.
		if (!branch || branch.sha !== beforeOid)
			return reject('Something went wrong while executing your query');
		if (branch.protected) return reject('Protected branch update failed');
		if (!repo.commits.has(afterOid) || !this.fastForward(repo, branch.sha, afterOid))
			return reject('Update is not a fast forward');
		branch.sha = afterOid;
		return json(200, { data: { updateRefs: { clientMutationId } } });
	}

	private route(url: URL, request: GitHubFakeRequest): Response {
		const { method, headers, body } = request;
		if (method === 'POST' && url.pathname === '/graphql') return this.updateRefs(body);
		const [root, owner, name, resource, ...rest] = url.pathname
			.split('/')
			.slice(1)
			.map(decodeURIComponent);
		// https://docs.github.com/en/rest/apps/installations#list-app-installations-accessible-to-the-user-access-token
		// https://docs.github.com/en/rest/apps/installations#list-repositories-accessible-to-the-user-access-token
		// https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api
		if (method === 'GET' && root === 'user' && owner === 'installations') {
			if (!name) {
				const installations = [...this.installations.keys()].map((id) => ({
					id,
					permissions: this.installationPermissions.get(id),
					repository_selection: 'selected'
				}));
				return this.page(url, installations, (items) => ({
					total_count: installations.length,
					installations: items
				}));
			}
			const selection = this.installations.get(Number(name));
			if (!selection || resource !== 'repositories') return error(404, 'Not Found');
			const repositories = [...this.repos.values()]
				.filter(({ id }) => selection.has(id))
				.map((repo) => ({
					id: repo.id,
					node_id: repo.nodeId,
					owner: { login: repo.owner },
					name: repo.name,
					default_branch: repo.defaultBranch,
					private: repo.private,
					visibility: repo.visibility,
					permissions: { push: repo.canPush, pull: true }
				}));
			return this.page(url, repositories, (items) => ({
				total_count: repositories.length,
				repositories: items
			}));
		}

		const repo = root === 'repos' && this.repos.get(owner + '/' + name);
		if (!repo || ![...this.installations.values()].some((selection) => selection.has(repo.id)))
			return error(404, 'Not Found');
		if (!resource && method === 'GET')
			return json(200, {
				id: repo.id,
				node_id: repo.nodeId,
				owner: { login: repo.owner },
				name: repo.name,
				default_branch: repo.defaultBranch,
				private: repo.private,
				visibility: repo.visibility,
				permissions: { push: repo.canPush, pull: true }
			});
		if (method !== 'GET' && !repo.canPush)
			return error(403, 'Resource not accessible by integration');
		const branchOption = ([name, branch]: [string, Branch]) => ({
			name,
			protected: branch.protected,
			commit: { sha: branch.sha }
		});

		// https://docs.github.com/en/rest/branches/branches
		// https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests
		if (resource === 'branches' && method === 'GET') {
			if (!rest.length) return this.page(url, [...repo.branches].map(branchOption));
			const name = rest.join('/');
			const branch = repo.branches.get(name);
			if (!branch) return error(404, 'Branch not found');
			const etag = '"' + branch.sha + '-' + branch.protected + '"';
			if (headers.get('if-none-match') === etag)
				return new Response(null, { status: 304, headers: { etag } });
			return json(
				200,
				{
					...branchOption([name, branch]),
					commit: { sha: branch.sha, commit: { tree: { sha: repo.commits.get(branch.sha)!.tree } } }
				},
				{ etag }
			);
		}

		const [kind, ...object] = rest;
		const sha = object[0];
		// https://docs.github.com/en/rest/git/blobs
		if (resource === 'git' && kind === 'blobs') {
			if (method === 'GET') {
				const bytes = repo.blobs.get(sha);
				return bytes
					? json(200, {
							sha,
							encoding: 'base64',
							content: bytes.toString('base64').replace(/.{60}/g, '$&\n'),
							size: bytes.length
						})
					: error(404, 'Not Found');
			}
			if (method === 'POST') {
				const { content, encoding } = body as { content: string; encoding: 'base64' | 'utf-8' };
				return json(201, {
					sha: this.storeBlob(repo, Buffer.from(content, encoding === 'base64' ? 'base64' : 'utf8'))
				});
			}
		}

		// https://docs.github.com/en/rest/git/trees#get-a-tree
		if (resource === 'git' && kind === 'trees') {
			if (method === 'GET') {
				const tree = repo.trees.get(sha);
				if (!tree) return error(404, 'Not Found');
				// Snapshot traversal reads one directory at a time. Only the export library check reads recursively,
				// and it must treat a truncated result as incomplete.
				const listed = url.searchParams.has('recursive') ? this.flatten(repo, tree) : tree;
				return json(200, {
					sha,
					tree: listed.map((entry) => ({
						...entry,
						size: repo.blobs.get(entry.sha)?.length
					})),
					truncated: this.truncatedTrees.has(sha)
				});
			}
			if (method === 'POST') {
				const { tree, base_tree } = body as { tree: TreeEdit[]; base_tree?: string };
				return json(201, { sha: this.editTree(repo, tree, base_tree) });
			}
		}

		// https://docs.github.com/en/rest/git/commits#create-a-commit
		if (resource === 'git' && kind === 'commits' && method === 'POST') {
			const commit = body as Commit;
			if (
				!repo.trees.has(commit.tree) ||
				commit.parents.some((parent) => !repo.commits.has(parent))
			)
				return error(422, 'Unknown tree or parent SHA');
			return json(201, { sha: this.storeCommit(repo, commit) });
		}

		// https://docs.github.com/en/rest/git/refs
		if (resource === 'git' && kind === 'refs' && method === 'POST') {
			const { ref, sha } = body as { ref: string; sha: string };
			if (!ref.startsWith('refs/heads/') || !repo.commits.has(sha))
				return error(422, 'Invalid reference');
			const name = ref.slice('refs/heads/'.length);
			if (
				repo.branches.has(name) ||
				[...repo.branches.keys()].some(
					(key) => key.startsWith(name + '/') || name.startsWith(key + '/')
				)
			)
				return error(422, 'Reference already exists');
			repo.branches.set(name, { sha, protected: false });
			return json(201, { ref, object: { sha, type: 'commit' } });
		}

		// https://docs.github.com/en/rest/pulls/pulls#create-a-pull-request
		if (resource === 'pulls' && method === 'POST') {
			const { head, base, title } = body as { head: string; base: string; title: string };
			const source = repo.branches.get(head);
			const target = repo.branches.get(base);
			if (!source || !target || this.fastForward(repo, source.sha, target.sha))
				return error(422, 'No commits between base and head');
			if (repo.pulls.some((pull) => pull.head === head && pull.base === base))
				return error(422, 'A pull request already exists');
			const number = repo.pulls.length + 1;
			repo.pulls.push({ head, base, title, number });
			return json(201, {
				number,
				html_url: 'https://github.com/' + owner + '/' + name + '/pull/' + number
			});
		}
		// https://docs.github.com/en/rest/pulls/pulls#list-pull-requests
		if (resource === 'pulls' && method === 'GET') {
			const [headOwner, headBranch] = (url.searchParams.get('head') ?? '').split(':');
			const pulls = repo.pulls.filter(
				(pull) => !headBranch || (headOwner === repo.owner && pull.head === headBranch)
			);
			return this.page(
				url,
				pulls.map(({ number }) => ({
					number,
					html_url: 'https://github.com/' + owner + '/' + name + '/pull/' + number
				}))
			);
		}

		// https://docs.github.com/en/rest/commits/commits#list-commits: first-parent history of one path.
		if (resource === 'commits' && !rest.length && method === 'GET') {
			const path = url.searchParams.get('path') ?? '';
			const at = (commit: string | undefined) =>
				commit &&
				path
					.split('/')
					.reduce<string | undefined>(
						(tree, part) => tree && repo.trees.get(tree)?.find((entry) => entry.path === part)?.sha,
						repo.commits.get(commit)?.tree
					);
			const touched: { sha: string }[] = [];
			for (
				let sha: string | undefined = url.searchParams.get('sha') ?? undefined;
				sha && repo.commits.has(sha);
				sha = repo.commits.get(sha)!.parents[0]
			)
				if (at(sha) !== at(repo.commits.get(sha)!.parents[0])) touched.push({ sha });
			return this.page(url, touched);
		}
		throw new Error('Unimplemented GitHub API request: ' + method + ' ' + url.pathname);
	}

	fetch: typeof fetch = async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : input);
		if (url.origin !== API) throw new Error('Unexpected GitHub origin');
		const request: GitHubFakeRequest = {
			method: init?.method ?? 'GET',
			path: url.pathname,
			headers: new Headers(init?.headers),
			body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
		};
		this.requests.push(request);
		let response: Response;
		try {
			response = this.beforeRequest?.(request) ?? this.route(url, request);
		} catch (cause) {
			if (!(cause instanceof Invalid)) throw cause;
			response = error(422, cause.message);
		}
		return this.afterResponse?.(request, response) ?? response;
	};
}
