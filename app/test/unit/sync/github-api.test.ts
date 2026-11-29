import { describe, expect, it } from 'vitest';
import { GitHubApi, type GitHubRepository } from '../../../src/lib/sync/providers/github-api.ts';
import { GitHubProvider } from '../../../src/lib/sync/providers/github.ts';
import { GitHubFake, githubThrottle } from './fakes/github-fake.ts';

const text = (value: string) => new TextEncoder().encode(value);
const file = (name: string, value: string) => ({ name, data: text(value) });
const target = { owner: 'team', name: 'game', id: 7 };
const branch = 'release/sprites';

function fixture(protectedBranch = false) {
	const fake = new GitHubFake();
	const repo = fake.addRepo({
		...target,
		defaultBranch: branch,
		protected: protectedBranch,
		private: true,
		files: { 'art/hero/old.png': 'old', 'art/neighbors.png': 'neighbor', 'README.md': 'keep' }
	});
	const sleeps: number[] = [];
	const api = new GitHubApi(async () => 'fake', {
		fetch: fake.fetch,
		sleep: async (ms) => {
			sleeps.push(ms);
		}
	});
	const head = async () => (await api.getBranch(target, branch)).branch;
	const read = async (path: string) => {
		const entry = await api.getTreePath(target, (await head()).treeSha, path);
		return entry && new TextDecoder().decode(await api.getBlob(target, entry.sha));
	};
	const exportHero = (
		mode: 'direct' | 'pull-request' = 'direct',
		expectedHead?: Awaited<ReturnType<typeof head>>,
		folder = 'art/hero',
		expectedRepository?: GitHubRepository
	) =>
		api.exportSubtree({
			repo: target,
			branch,
			folder,
			entries: [file('sprites/body.png', 'body'), file('manifest.json', '{}')],
			message: 'Export hero',
			mode,
			expectedHead,
			expectedRepository
		});
	return { fake, repo, api, head, read, exportHero, sleeps };
}

describe('GitHub REST', () => {
	it('paginates installation-selected repositories and branch options, including read-only repos', async () => {
		const { fake, repo, api } = fixture();
		fake.pageSize = 1;
		fake.addRepo({ owner: 'team', name: 'library', id: 8, canPush: false });
		fake.addRepo({ owner: 'other', name: 'repo', id: 9, installationId: 2 });
		fake.addRepo({ owner: 'team', name: 'unselected', id: 10 });
		fake.installations.get(1)!.delete(10);
		fake.installations.get(2)!.add(7);
		fake.commitFiles(repo, 'other', { 'test.txt': '' });
		expect(await api.listRepositories()).toEqual([
			{ ...target, private: true, canPush: true, defaultBranch: branch },
			{
				owner: 'team',
				name: 'library',
				id: 8,
				private: false,
				canPush: false,
				defaultBranch: 'main'
			},
			{ owner: 'other', name: 'repo', id: 9, private: false, canPush: true, defaultBranch: 'main' }
		]);
		expect(await api.listBranches(target)).toEqual(
			[branch, 'other'].map((name) => ({
				name,
				sha: repo.branches.get(name)!.sha,
				protected: false
			}))
		);
	});

	it('polls conditionally and traverses an immutable snapshot by shallow tree SHA', async () => {
		const { fake, repo, api, head } = fixture();
		const previous = await head();
		expect(previous.etag).toBeTruthy();
		expect(await api.getBranch(target, branch, previous.etag)).toEqual({ kind: 'not-modified' });
		fake.commitFiles(repo, branch, { 'art/hero/old.png': 'new' });
		const current = await api.getBranch(target, branch, previous.etag);
		expect(current.kind).toBe('branch');
		const old = await api.getTreePath(target, previous.treeSha, 'art/hero/old.png');
		expect(await api.getBlob(target, old!.sha)).toEqual(text('old'));
		expect(await api.getTreePath(target, previous.treeSha, 'README.md/unreachable')).toBeNull();
		const latest = await head();
		fake.truncatedTrees.add(latest.treeSha);
		await expect(api.getTree(target, latest.treeSha)).rejects.toMatchObject({ code: 'failed' });
	});

	it('distinguishes internal visibility and installation permissions from repository push access', async () => {
		const { fake, repo, api, exportHero } = fixture(true);
		repo.visibility = 'internal';
		fake.installationPermissions.set(1, { contents: 'read', pull_requests: 'read' });
		const [readOnly] = await api.listRepositories();
		expect(readOnly).toMatchObject({
			private: false,
			visibility: 'internal',
			canPush: false,
			canOpenPullRequest: false
		});
		expect(await api.getRepository(target)).toMatchObject({
			private: false,
			visibility: 'internal'
		});
		fake.installationPermissions.set(1, { contents: 'write', pull_requests: 'read' });
		const [writable] = await api.listRepositories();
		expect(writable.canPush).toBe(true);
		await expect(exportHero('pull-request', undefined, 'art/hero', writable)).rejects.toThrow(
			'Pull requests write access'
		);
		expect(fake.requests.every(({ method }) => method === 'GET')).toBe(true);
	});

	it('creates a binary blob once per repository and decodes GitHub line breaks', async () => {
		const { fake, api } = fixture();
		const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
		const [first, second] = await Promise.all([
			api.putBlob(target, bytes),
			api.putBlob(target, bytes)
		]);
		expect(first).toBe(second);
		expect(await api.getBlob(target, first)).toEqual(bytes);
		expect(
			fake.requests.filter((r) => r.method === 'POST' && r.path.endsWith('/git/blobs'))
		).toHaveLength(1);
	});

	it('replaces a nested export folder, preserving siblings and skipping identical commits', async () => {
		const { api, repo, head, read, exportHero } = fixture();
		const base = await head();
		const result = await exportHero();
		expect(result.kind).toBe('committed');
		const latest = await head();
		expect(repo.commits.get(latest.sha)?.parents).toEqual([base.sha]);
		expect(await read('art/hero/old.png')).toBeNull();
		expect(await read('art/hero/sprites/body.png')).toBe('body');
		expect(await read('art/hero/manifest.json')).toBe('{}');
		expect(await read('art/neighbors.png')).toBe('neighbor');
		expect(await read('README.md')).toBe('keep');
		const commitCount = repo.commits.size;
		expect((await exportHero()).kind).toBe('unchanged');
		expect(repo.commits.size).toBe(commitCount);
		await expect(
			api.exportSubtree({
				repo: target,
				branch,
				folder: '.github/workflows',
				entries: [file('write.yml', 'test')],
				message: 'test',
				mode: 'direct'
			})
		).rejects.toMatchObject({ code: 'failed' });
	});

	it('rebases an export after a confirmed ref race affecting only a sibling', async () => {
		const { fake, repo, head, read, exportHero } = fixture();
		let concurrent: string | undefined;
		fake.beforeRequest = ({ method }) => {
			if (method === 'PATCH' && !concurrent)
				concurrent = fake.commitFiles(repo, branch, { 'art/new-sibling.txt': 'new' });
		};
		expect((await exportHero()).kind).toBe('committed');
		expect(await read('art/new-sibling.txt')).toBe('new');
		expect(await read('art/hero/sprites/body.png')).toBe('body');
		expect(repo.commits.get((await head()).sha)?.parents).toEqual([concurrent]);
		expect(
			fake.requests.filter(({ method }) => method === 'PATCH').map(({ body }) => body)
		).toEqual([
			expect.objectContaining({ force: false }),
			expect.objectContaining({ force: false })
		]);
		expect(
			fake.requests.filter(({ path, method }) => method === 'POST' && path.endsWith('/git/blobs'))
		).toHaveLength(2);
	});

	it('rejects a changed export target at selection time or during a ref race', async () => {
		const selection = fixture();
		const preview = await selection.head();
		selection.fake.commitFiles(selection.repo, branch, { 'art/hero/user.txt': 'edited' });
		expect(await selection.exportHero('direct', preview)).toMatchObject({
			kind: 'conflict',
			path: 'art/hero'
		});
		expect(selection.fake.requests.every(({ method }) => method === 'GET')).toBe(true);

		const race = fixture();
		race.fake.beforeRequest = ({ method }) => {
			if (method === 'PATCH')
				race.fake.commitFiles(race.repo, branch, { 'art/hero/user.txt': 'edited' });
		};
		expect(await race.exportHero()).toMatchObject({ kind: 'conflict', path: 'art/hero' });
		expect(await race.read('art/hero/user.txt')).toBe('edited');
		expect(await race.read('art/hero/old.png')).toBe('old');
		expect(race.fake.requests.filter(({ method }) => method === 'PATCH')).toHaveLength(1);
	});

	it('surfaces a validation rejection when 422 is unrelated to a moving branch', async () => {
		const { fake, exportHero } = fixture();
		fake.beforeRequest = ({ method }) => {
			if (method === 'PATCH')
				return Response.json({ message: 'Ruleset rejected this update' }, { status: 422 });
		};
		await expect(exportHero()).rejects.toThrow('Ruleset rejected this update');
		expect(fake.requests.filter(({ method }) => method === 'PATCH')).toHaveLength(1);
	});

	it('requires another preview when protection appears after a previously empty destination changes', async () => {
		const { fake, repo, head, read, exportHero } = fixture();
		const preview = await head();
		fake.beforeRequest = ({ method }) => {
			if (method === 'PATCH') {
				fake.commitFiles(repo, branch, { 'art/new-hero/user.txt': 'keep' });
				repo.branches.get(branch)!.protected = true;
			}
		};
		expect(await exportHero('direct', preview, 'art/new-hero')).toMatchObject({
			kind: 'conflict',
			path: 'art/new-hero'
		});
		expect(await exportHero('direct', preview, 'art/new-hero')).toMatchObject({
			kind: 'conflict',
			path: 'art/new-hero'
		});
		expect(await read('art/new-hero/user.txt')).toBe('keep');
		expect(repo.pulls).toEqual([]);
	});

	it('offers a pull request for a PR-required rule and surfaces unrelated ruleset failures', async () => {
		const { fake, head, exportHero } = fixture();
		const preview = await head();
		fake.beforeRequest = ({ method }) => {
			if (method === 'PATCH')
				return Response.json(
					{
						message:
							'GH013: Repository rule violations. Changes must be made through a pull request.'
					},
					{ status: 403 }
				);
		};
		expect(await exportHero('direct', preview)).toEqual({
			kind: 'requires-pull-request',
			head: preview
		});
		fake.beforeRequest = ({ method }) => {
			if (method === 'PATCH')
				return Response.json(
					{ message: 'GH013: Repository rule violations. File path restricted.' },
					{ status: 422 }
				);
		};
		await expect(exportHero('direct', preview)).rejects.toThrow('File path restricted');
		expect(fake.requests.some(({ path }) => path.endsWith('/pulls'))).toBe(false);
	});

	it.each(['direct', 'pull-request'] as const)(
		'rechecks export visibility before publishing a %s ref',
		async (mode) => {
			const { fake, repo, api, head, exportHero } = fixture();
			const destination = await api.getRepository(target);
			const preview = await head();
			fake.afterResponse = ({ method, path }, response) => {
				if (method === 'POST' && path.endsWith('/git/commits') && response.ok)
					repo.visibility = 'internal';
			};
			expect(await exportHero(mode, preview, 'art/hero', destination)).toMatchObject({
				kind: 'conflict',
				path: 'art/hero'
			});
			expect((await head()).sha).toBe(preview.sha);
			expect(repo.branches.size).toBe(1);
		}
	);

	it('rechecks private team library visibility after uploading the commit objects', async () => {
		const { fake, repo, api, head } = fixture();
		const provider = new GitHubProvider(api, await api.getRepository(target));
		const preview = await head();
		fake.afterResponse = ({ method, path }, response) => {
			if (method === 'POST' && path.endsWith('/git/commits') && response.ok)
				repo.visibility = 'internal';
		};
		await expect(
			provider.commitBatch([{ path: 'object.bin', bytes: text('new') }])
		).rejects.toThrow('team library destination or its write access changed');
		expect((await head()).sha).toBe(preview.sha);
		expect(fake.requests.some(({ method }) => method === 'PATCH')).toBe(false);
	});

	it('commits grouped writes and deletes together while concurrent independent groups both survive', async () => {
		const { api, fake, read } = fixture();
		const second = new GitHubApi(async () => 'second-org-member', {
			fetch: fake.fetch,
			sleep: async () => undefined
		});
		const results = await Promise.all([
			api.commitPaths(target, branch, 'first', [
				{ path: 'objects/nested/abc.bin', bytes: text('one') },
				{ path: 'art/hero/old.png', bytes: null },
				{ path: 'unused/file', bytes: null }
			]),
			second.commitPaths(target, branch, 'second', [
				{ path: 'objects/nested/def.bin', bytes: text('two') }
			])
		]);
		expect(results.map((result) => result.kind)).toEqual(['committed', 'committed']);
		expect(await read('objects/nested/abc.bin')).toBe('one');
		expect(await read('objects/nested/def.bin')).toBe('two');
		expect(await read('art/hero/old.png')).toBeNull();
		expect(await read('art/neighbors.png')).toBe('neighbor');
	});

	it('requires explicit review mode and creates a unique PR branch based on the protected head', async () => {
		const { repo, fake, head, exportHero } = fixture(true);
		const base = await head();
		expect(await exportHero()).toEqual({ kind: 'requires-pull-request', head: base });
		expect(fake.requests.every(({ method }) => method === 'GET')).toBe(true);
		const first = await exportHero('pull-request');
		const second = await exportHero('pull-request');
		if (first.kind !== 'pull-request' || second.kind !== 'pull-request')
			throw new Error('Expected pull requests');
		expect(first.branch).not.toBe(second.branch);
		expect(repo.branches.get(first.branch)?.sha).toBe(first.sha);
		expect(repo.commits.get(first.sha)?.parents).toEqual([base.sha]);
		expect(repo.pulls[0]).toMatchObject({ head: first.branch, base: branch });
		expect(first.url).toBe('https://github.com/team/game/pull/1');
		expect((await head()).sha).toBe(base.sha);
		expect(fake.requests.some(({ method }) => method === 'PATCH')).toBe(false);
	});

	it('keeps a review branch but skips the PR if the destination changes as that branch is published', async () => {
		const { repo, fake, read, exportHero } = fixture(true);
		fake.afterResponse = ({ method, path }, response) => {
			if (method === 'POST' && path.endsWith('/git/refs') && response.ok)
				fake.commitFiles(repo, branch, { 'art/hero/touch-up.png': 'review this too' });
		};
		const result = await exportHero('pull-request');
		expect(result).toMatchObject({
			kind: 'conflict',
			path: 'art/hero',
			reviewBranch: expect.any(String)
		});
		expect(await read('art/hero/touch-up.png')).toBe('review this too');
		expect(repo.branches.size).toBe(2);
		expect(repo.pulls).toEqual([]);
	});

	it('skips opening a PR if visibility changes as the review branch is published', async () => {
		const { repo, fake, api, head, exportHero } = fixture(true);
		const destination = await api.getRepository(target);
		const preview = await head();
		fake.afterResponse = ({ method, path }, response) => {
			if (method === 'POST' && path.endsWith('/git/refs') && response.ok)
				repo.visibility = 'internal';
		};
		expect(await exportHero('pull-request', preview, 'art/hero', destination)).toMatchObject({
			kind: 'conflict',
			path: 'art/hero',
			reviewBranch: expect.any(String)
		});
		expect((await head()).sha).toBe(preview.sha);
		expect(repo.pulls).toEqual([]);
	});

	it('does not republish a stale export after observing a rewind to an ancestor', async () => {
		const { repo, fake, head, read, exportHero } = fixture();
		const beforeEdit = await head();
		fake.commitFiles(repo, branch, { 'art/hero/edit.png': 'edited' });
		fake.afterResponse = ({ method, path }, response) => {
			if (method === 'POST' && path.endsWith('/git/commits') && response.ok)
				repo.branches.get(branch)!.sha = beforeEdit.sha;
		};
		expect(await exportHero()).toMatchObject({ kind: 'conflict', path: 'art/hero' });
		expect(fake.requests.some(({ method }) => method === 'PATCH')).toBe(false);
		expect(await read('art/hero/old.png')).toBe('old');
	});

	it.each(['/git/refs', '/pulls'])('does not replay %s after a lost response', async (endpoint) => {
		const { fake, repo, exportHero } = fixture(true);
		fake.afterResponse = ({ path, method }, response) => {
			if (method === 'POST' && path.endsWith(endpoint) && response.ok)
				throw new TypeError('lost response');
		};
		await expect(exportHero('pull-request')).rejects.toThrow(/did not confirm.*pixeldoll\/export-/);
		expect(
			fake.requests.filter(({ method, path }) => method === 'POST' && path.endsWith(endpoint))
		).toHaveLength(1);
		expect(repo.branches.size).toBe(2);
		expect(repo.pulls).toHaveLength(endpoint === '/pulls' ? 1 : 0);
	});

	it('honors rate-limit headers and the secondary limit fallback, and defers long primary resets', async () => {
		const { fake, head, sleeps } = fixture();
		let fault: Response | undefined = githubThrottle({ status: 429, retryAfter: 2 });
		fake.beforeRequest = () => {
			const next = fault;
			fault = undefined;
			return next;
		};
		await head();
		expect(sleeps[0]).toBe(2000);
		fault = githubThrottle();
		await head();
		expect(sleeps).toContain(60_000);

		fault = githubThrottle({ reset: Math.ceil(Date.now() / 1000) + 120 });
		await expect(head()).rejects.toMatchObject({ code: 'offline' });
		const requests = fake.requests.length;
		await expect(head()).rejects.toMatchObject({ code: 'offline' });
		expect(fake.requests).toHaveLength(requests);
	});

	it('refreshes once on 401 via the shared authorized transport', async () => {
		const { fake } = fixture();
		const tokens: (boolean | undefined)[] = [];
		const api = new GitHubApi(
			async (refresh) => {
				tokens.push(refresh);
				return refresh ? 'fresh' : 'old';
			},
			{ fetch: fake.fetch, sleep: async () => undefined }
		);
		fake.beforeRequest = ({ headers }) => {
			if (headers.get('authorization') === 'Bearer old') return Response.json({}, { status: 401 });
		};
		await api.getBranch(target, branch);
		expect(tokens).toEqual([false, true]);
	});
});
