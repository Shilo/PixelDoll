import { describe, expect, it, vi } from 'vitest';
import {
	GitHubApi,
	GitHubUncertainWrite,
	type GitHubRepository
} from '../../../src/lib/sync/providers/github-api.ts';
import { GitHubProvider } from '../../../src/lib/sync/providers/github.ts';
import { GitHubFake, githubThrottle } from './fakes/github-fake.ts';

const text = (value: string) => new TextEncoder().encode(value);
const file = (name: string, value: string) => ({ name, data: text(value) });
const target = { owner: 'team', name: 'game', id: 7 };
const branch = 'release/sprites';
const branchPath = '/repos/team/game/branches/' + encodeURIComponent(branch);
const owner = { character: 'hero', format: 'godot' };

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
			expectedRepository,
			owner
		});
	return { fake, repo, api, head, read, exportHero, sleeps };
}

describe('GitHub API', () => {
	it('rejects an oversized export before reviewing or uploading it', async () => {
		const { api, fake } = fixture();
		const entries = [{ name: 'large.png', data: new Uint8Array(32 * 1024 * 1024 + 1) }];
		await expect(api.previewSubtree(target, 'unused', 'art/hero', entries, owner)).rejects.toThrow(
			'32 MiB'
		);
		await expect(
			api.exportSubtree({
				repo: target,
				branch,
				folder: 'art/hero',
				message: 'Export hero',
				entries,
				mode: 'direct',
				owner
			})
		).rejects.toThrow('32 MiB');
		expect(fake.requests).toHaveLength(0);
	});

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

	it('resumes a throttled first team publish after confirming more than 256 blobs', async () => {
		const { fake, repo, api, head, read } = fixture();
		const initial = await head();
		const changes = Array.from({ length: 260 }, (_, index) => ({
			path: `pixeldoll-sync/art/${index}.bin`,
			bytes: text(`art ${index}`)
		}));
		const publish = () => api.commitPaths(target, branch, 'Publish team library', changes, initial);
		const accepted = new Set<string>();
		let quota = 257;
		let throttleTree = false;
		let now = 1_800_000_000_000;
		const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
		fake.beforeRequest = ({ method, path, body }) => {
			if (method !== 'POST') return;
			if (throttleTree && path.endsWith('/git/trees'))
				return githubThrottle({ reset: now / 1000 + 120 });
			if (!path.endsWith('/git/blobs')) return;
			if (quota === 0) return githubThrottle({ reset: now / 1000 + 120 });
			quota--;
			accepted.add((body as { content: string }).content);
		};
		try {
			await expect(publish()).rejects.toMatchObject({ code: 'offline' });
			expect(accepted.size).toBe(257);
			expect(repo.branches.get(branch)?.sha).toBe(initial.sha);
			expect(fake.requests.filter(({ path }) => path === '/graphql')).toHaveLength(0);

			now += 120_000;
			quota = 257;
			throttleTree = true;
			await expect(publish()).rejects.toMatchObject({ code: 'offline' });
			expect(quota).toBe(254);
			expect(repo.branches.get(branch)?.sha).toBe(initial.sha);
			expect(fake.requests.filter(({ path }) => path === '/graphql')).toHaveLength(0);

			now += 120_000;
			throttleTree = false;
			await expect(publish()).resolves.toMatchObject({ kind: 'committed' });
			await expect(publish()).resolves.toMatchObject({ kind: 'unchanged' });
			expect(quota).toBe(254);
			expect(accepted.size).toBe(260);
			expect(fake.requests.filter(({ path }) => path === '/graphql')).toHaveLength(1);
			expect(
				fake.requests.filter(({ method, path }) => method === 'GET' && path.includes('/git/blobs/'))
			).toHaveLength(0);
			expect(await read(changes[0].path)).toBe('art 0');
			expect(await read(changes[259].path)).toBe('art 259');
		} finally {
			clock.mockRestore();
		}
	});

	it('reuploads a confirmed blob rejected by tree creation on the next publish', async () => {
		const { fake, repo, api, head, read } = fixture();
		const initial = await head();
		const path = 'pixeldoll-sync/art/body.png';
		const bytes = text('body');
		const publish = () =>
			api.commitPaths(target, branch, 'Publish team library', [{ path, bytes }], initial);
		fake.beforeRequest = ({ method, path, body }) => {
			if (method !== 'POST' || !path.endsWith('/git/trees')) return;
			const { tree } = body as { tree: { sha: string }[] };
			expect(repo.blobs.delete(tree[0].sha)).toBe(true);
			fake.beforeRequest = undefined;
		};

		await expect(publish()).rejects.toThrow('Unknown tree entry SHA');
		expect(repo.branches.get(branch)?.sha).toBe(initial.sha);
		expect(fake.requests.filter(({ path }) => path === '/graphql')).toHaveLength(0);

		await expect(publish()).resolves.toMatchObject({ kind: 'committed' });
		expect(await read(path)).toBe('body');
		expect(
			fake.requests.filter(({ method, path }) => method === 'POST' && path.endsWith('/git/blobs'))
		).toHaveLength(2);
		expect(fake.requests.filter(({ path }) => path === '/graphql')).toHaveLength(1);
	});

	it('uploads fresh blobs to a replacement repository at the same owner and name', async () => {
		const { fake, api, exportHero, read } = fixture();
		await expect(exportHero()).resolves.toMatchObject({ kind: 'committed' });

		const replacement = { ...target, id: target.id + 1 };
		fake.addRepo({ ...replacement, defaultBranch: branch });
		await expect(
			api.exportSubtree({
				repo: { owner: replacement.owner, name: replacement.name },
				branch,
				folder: 'art/hero',
				entries: [file('sprites/body.png', 'body'), file('manifest.json', '{}')],
				message: 'Export hero',
				mode: 'direct',
				expectedRepository: await api.getRepository(replacement),
				owner
			})
		).resolves.toMatchObject({ kind: 'committed' });
		expect(await read('art/hero/sprites/body.png')).toBe('body');
		expect(
			fake.requests.filter(({ method, path }) => method === 'POST' && path.endsWith('/git/blobs'))
		).toHaveLength(2);
	});

	it('writes a nested export folder, preserving siblings and skipping identical commits', async () => {
		const { fake, api, repo, head, read, exportHero } = fixture();
		const base = await head();
		const result = await exportHero();
		expect(result.kind).toBe('committed');
		const latest = await head();
		expect(repo.commits.get(latest.sha)?.parents).toEqual([base.sha]);
		// A file no PixelDoll export recorded writing stays.
		expect(await read('art/hero/old.png')).toBe('old');
		expect(await read('art/hero/sprites/body.png')).toBe('body');
		expect(await read('art/hero/manifest.json')).toBe('{}');
		expect(await read('art/neighbors.png')).toBe('neighbor');
		expect(await read('README.md')).toBe('keep');
		const writes = fake.requests.filter(({ method }) => method === 'POST');
		expect(writes.filter(({ path }) => path.endsWith('/git/blobs'))).toHaveLength(1);
		expect(writes.filter(({ path }) => path.endsWith('/git/trees'))).toHaveLength(2);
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
				mode: 'direct',
				owner
			})
		).rejects.toMatchObject({ code: 'failed' });
	});

	it('reads what a folder holds for a team library', async () => {
		const { fake, repo, api, head } = fixture();
		fake.commitFiles(repo, branch, {
			'team/pixeldoll-sync.json': '{}',
			'team/devices/a.json': '{}'
		});
		const state = async (folder: string) =>
			api.teamFolderState(target, (await head()).treeSha, folder);
		expect(await state('team')).toBe('join');
		expect(await state('team/devices')).toBe('nested');
		expect(await state('team/new')).toBe('nested');
		expect(await state('art')).toBe('occupied');
		expect(await state('art/hero/old.png')).toBe('occupied');
		expect(await state('art/new/library')).toBe('create');
		expect(await state('library')).toBe('create');
	});

	it('keeps an export out of team library folders and their parents', async () => {
		const { fake, repo, api, head, exportHero } = fixture();
		const outside = { code: 'failed', message: 'Choose a folder outside the team library.' };
		const exportTo = (folder: string, reserved?: string[]) =>
			api.exportSubtree({
				repo: target,
				branch,
				folder,
				entries: [file('body.png', 'body')],
				message: 'Export',
				mode: 'direct',
				reserved,
				owner
			});
		await expect(exportTo('pixeldoll-sync/hero')).rejects.toMatchObject(outside);
		await expect(exportTo('art', ['art/hero/team'])).rejects.toMatchObject(outside);
		await expect(exportTo('art/hero/team/x', ['art/hero/team'])).rejects.toMatchObject(outside);
		// A library this device is not connected to, found by its marker.
		fake.commitFiles(repo, branch, { 'shared/pixeldoll-sync.json': '{}' });
		await expect(exportTo('shared')).rejects.toMatchObject(outside);
		await expect(exportTo('shared/hero')).rejects.toMatchObject(outside);
		// Replacing a parent folder would remove a library nested anywhere inside it.
		fake.commitFiles(repo, branch, { 'games/rpg/team/pixeldoll-sync.json': '{}' });
		await expect(exportTo('games')).rejects.toMatchObject(outside);
		expect(await api.exportTouchesLibrary(target, await head(), 'games')).toBe(true);
		const games = await api.getTreePath(target, (await head()).treeSha, 'games');
		fake.truncatedTrees.add(games!.sha);
		await expect(exportTo('games')).rejects.toMatchObject({
			code: 'failed',
			message: expect.stringContaining('too large to check')
		});
		expect((await exportHero()).kind).toBe('committed');
	});

	it('rejects an export reviewed before a library appeared above or inside its folder', async () => {
		const { fake, repo, head, read, exportHero } = fixture();
		const reviewed = await head();
		fake.commitFiles(repo, branch, { 'art/pixeldoll-sync.json': '{}' });
		expect(await exportHero('direct', reviewed)).toMatchObject({
			kind: 'conflict',
			path: 'art/hero'
		});
		fake.commitFiles(repo, branch, { 'sprites/old.png': 'old' });
		const next = await head();
		fake.commitFiles(repo, branch, { 'sprites/team/pixeldoll-sync.json': '{}' });
		expect(await exportHero('direct', next, 'sprites')).toMatchObject({
			kind: 'conflict',
			path: 'sprites'
		});
		expect(await read('sprites/team/pixeldoll-sync.json')).toBe('{}');
	});

	it('protects a recoverable custom library even when its marker was removed', async () => {
		const { fake, repo, head, read, exportHero } = fixture();
		fake.commitFiles(repo, branch, {
			'games/rpg/team/pixeldoll-sync.json': '{}',
			'games/rpg/team/devices/pilot.json': '{}'
		});
		const missing = fake.commitFiles(repo, branch, {
			'games/rpg/team/pixeldoll-sync.json': null
		});
		for (const folder of ['games/rpg/team', 'games/rpg/team/new-folder', 'games']) {
			await expect(exportHero('direct', undefined, folder)).rejects.toMatchObject({
				code: 'failed',
				message: 'Choose a folder outside the team library.'
			});
		}
		expect(repo.branches.get(branch)?.sha).toBe(missing);
		expect(await read('games/rpg/team/devices/pilot.json')).toBe('{}');

		const snapshot = await head();
		fake.commitFiles(repo, branch, {
			'new-library/pixeldoll-sync.json': '{}',
			'new-library/devices/pilot.json': '{}'
		});
		fake.commitFiles(repo, branch, {
			'new-library/pixeldoll-sync.json': null
		});
		expect(await exportHero('direct', snapshot, 'new-library/another-export')).toMatchObject({
			kind: 'conflict',
			path: 'new-library/another-export'
		});
	});

	it('starts a team library only where the folder is still empty', async () => {
		const { fake, repo, api, read } = fixture();
		const marker = [{ path: 'pixeldoll-sync.json', bytes: text('{"format":1}') }];
		const start = async (folder: string) =>
			new GitHubProvider(api, await api.getRepository(target), { folder }).commitBatch(marker);
		// Connect saw each folder empty; another device changed it before the first sync.
		fake.commitFiles(repo, branch, { 'claimed/notes.txt': 'theirs' });
		await expect(start('claimed')).rejects.toMatchObject({ code: 'failed' });
		fake.commitFiles(repo, branch, { 'outer/pixeldoll-sync.json': '{}' });
		await expect(start('outer/inner')).rejects.toMatchObject({ code: 'failed' });
		fake.commitFiles(repo, branch, { 'raced/pixeldoll-sync.json': '{}' });
		await expect(start('raced')).rejects.toMatchObject({
			message: expect.stringContaining('changed during sync')
		});
		expect(await read('claimed/pixeldoll-sync.json')).toBeNull();
		expect(await read('outer/inner/pixeldoll-sync.json')).toBeNull();
		await start('fresh');
		expect(await read('fresh/pixeldoll-sync.json')).toBe('{"format":1}');
		// Library folders alone are not enough: the marker's history in this folder proves a library lost only it.
		fake.commitFiles(repo, branch, { 'lookalike/devices/a.json': '{}' });
		await expect(start('lookalike')).rejects.toMatchObject({ code: 'failed' });
		fake.commitFiles(repo, branch, { 'fresh/devices/a.json': '{}' });
		fake.commitFiles(repo, branch, { 'fresh/pixeldoll-sync.json': null });
		await start('fresh');
		expect(await read('fresh/devices/a.json')).toBe('{}');
		expect(await read('fresh/pixeldoll-sync.json')).toBe('{"format":1}');
		fake.commitFiles(repo, branch, {
			'fresh/notes.txt': 'theirs',
			'fresh/pixeldoll-sync.json': null
		});
		await expect(start('fresh')).rejects.toMatchObject({ code: 'failed' });
	});

	it('keeps a team library inside its configured folder', async () => {
		const { api, read } = fixture();
		const provider = new GitHubProvider(api, await api.getRepository(target), {
			folder: 'art/team'
		});
		await provider.commitBatch([{ path: 'devices/a.json', bytes: text('{}') }]);
		expect(await read('art/team/devices/a.json')).toBe('{}');
		expect(await read('pixeldoll-sync/devices/a.json')).toBeNull();
		expect(await provider.list('devices/')).toMatchObject([{ path: 'devices/a.json' }]);
		expect(await read('art/neighbors.png')).toBe('neighbor');
	});

	it('rebases an export on a fresh attempt after an opaque ref rejection affecting only a sibling', async () => {
		const { fake, repo, head, read, exportHero } = fixture();
		const original = (await head()).sha;
		let concurrent: string | undefined;
		fake.beforeRequest = ({ path }) => {
			if (path === '/graphql' && !concurrent)
				concurrent = fake.commitFiles(repo, branch, { 'art/new-sibling.txt': 'new' });
		};
		await expect(exportHero()).rejects.toThrow('GitHub did not confirm the update');
		expect(fake.requests.filter(({ path }) => path === '/graphql')).toHaveLength(1);
		expect(await read('art/hero/old.png')).toBe('old');
		expect((await exportHero('direct', await head())).kind).toBe('committed');
		expect(await read('art/new-sibling.txt')).toBe('new');
		expect(await read('art/hero/sprites/body.png')).toBe('body');
		expect(repo.commits.get((await head()).sha)?.parents).toEqual([concurrent]);
		expect(fake.requests.filter(({ path }) => path === '/graphql').map(({ body }) => body)).toEqual(
			[original, concurrent].map((beforeOid) => ({
				query: expect.stringContaining('mutation UpdateRefs($input: UpdateRefsInput!)'),
				variables: {
					input: {
						repositoryId: repo.nodeId,
						clientMutationId: expect.any(String),
						refUpdates: [
							{
								name: 'refs/heads/' + branch,
								beforeOid,
								afterOid: expect.any(String),
								force: false
							}
						]
					}
				}
			}))
		);
		expect(
			fake.requests.filter(({ path, method }) => method === 'POST' && path.endsWith('/git/blobs'))
		).toHaveLength(1);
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
		const racePreview = await race.head();
		race.fake.beforeRequest = ({ path }) => {
			if (path === '/graphql') {
				race.fake.beforeRequest = undefined;
				race.fake.commitFiles(race.repo, branch, { 'art/hero/user.txt': 'edited' });
			}
		};
		await expect(race.exportHero('direct', racePreview)).rejects.toThrow(
			'GitHub did not confirm the update'
		);
		expect(await race.exportHero('direct', racePreview)).toMatchObject({
			kind: 'conflict',
			path: 'art/hero'
		});
		expect(await race.read('art/hero/user.txt')).toBe('edited');
		expect(await race.read('art/hero/old.png')).toBe('old');
		expect(race.fake.requests.filter(({ path }) => path === '/graphql')).toHaveLength(1);
	});

	it('surfaces a GraphQL rejection unrelated to a moving branch', async () => {
		const { fake, exportHero } = fixture();
		fake.beforeRequest = ({ path }) => {
			if (path === '/graphql')
				return Response.json({ errors: [{ message: 'Ruleset rejected this update' }] });
		};
		await expect(exportHero()).rejects.toThrow('Ruleset rejected this update');
		expect(fake.requests.filter(({ path }) => path === '/graphql')).toHaveLength(1);
	});

	it('requires another preview when protection appears after a previously empty destination changes', async () => {
		const { fake, repo, head, read, exportHero } = fixture();
		const preview = await head();
		fake.afterResponse = ({ method, path }) => {
			if (method === 'POST' && path.endsWith('/git/commits')) {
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
		expect(fake.requests.some(({ path }) => path === '/graphql')).toBe(false);
	});

	it('offers a pull request for a PR-required rule and surfaces unrelated ruleset failures', async () => {
		const { fake, head, exportHero } = fixture();
		const preview = await head();
		fake.beforeRequest = ({ path }) => {
			if (path === '/graphql')
				return Response.json({
					errors: [
						{
							message:
								'GH013: Repository rule violations. Changes must be made through a pull request.'
						}
					]
				});
		};
		expect(await exportHero('direct', preview)).toEqual({
			kind: 'requires-pull-request',
			head: preview
		});
		fake.beforeRequest = ({ path }) => {
			if (path === '/graphql')
				return Response.json({
					errors: [{ message: 'GH013: Repository rule violations. File path restricted.' }]
				});
		};
		await expect(exportHero('direct', preview)).rejects.toThrow('File path restricted');
		expect(fake.requests.some(({ path }) => path.endsWith('/pulls'))).toBe(false);
	});

	it.each(['direct', 'pull-request'] as const)(
		'rechecks export visibility after the last branch read before publishing a %s ref',
		async (mode) => {
			const { fake, repo, api, head, exportHero } = fixture();
			const destination = await api.getRepository(target);
			const preview = await head();
			let branchReads = 0;
			fake.afterResponse = ({ path }) => {
				if (path === branchPath && ++branchReads === 2) repo.visibility = 'internal';
			};
			expect(await exportHero(mode, preview, 'art/hero', destination)).toMatchObject({
				kind: 'conflict',
				path: 'art/hero'
			});
			expect((await head()).sha).toBe(preview.sha);
			expect(repo.branches.size).toBe(1);
			expect(
				fake.requests.some(({ path }) => path === '/graphql' || path.endsWith('/git/refs'))
			).toBe(false);
		}
	);

	it('rechecks private team library visibility after the last branch read', async () => {
		const { fake, repo, api, head } = fixture();
		const provider = new GitHubProvider(api, await api.getRepository(target));
		const preview = await head();
		let commitCreated = false;
		fake.afterResponse = ({ method, path }, response) => {
			if (method === 'POST' && path.endsWith('/git/commits') && response.ok) commitCreated = true;
			if (path === branchPath && commitCreated) repo.visibility = 'internal';
		};
		await expect(
			provider.commitBatch([{ path: 'object.bin', bytes: text('new') }])
		).rejects.toThrow('team library destination or its write access changed');
		expect((await head()).sha).toBe(preview.sha);
		expect(fake.requests.some(({ path }) => path === '/graphql')).toBe(false);
	});

	it.each([
		{ type: 'FORBIDDEN', message: 'Resource not accessible by integration' },
		{ type: 'INTERNAL', message: 'Something went wrong while executing your query' }
	])('does not replay a GraphQL $type error after an independent branch move', async (error) => {
		const { fake, repo, head, read, exportHero } = fixture();
		let concurrent: string | undefined;
		fake.beforeRequest = ({ path }) => {
			if (path !== '/graphql' || concurrent) return;
			concurrent = fake.commitFiles(repo, branch, { 'art/new-sibling.txt': 'new' });
			return Response.json({ data: { updateRefs: null }, errors: [error] });
		};
		await expect(exportHero()).rejects.toThrow(error.message);
		expect(fake.requests.filter(({ path }) => path === '/graphql')).toHaveLength(1);
		expect((await head()).sha).toBe(concurrent);
		expect(await read('art/hero/old.png')).toBe('old');
	});

	it.each(['primary', 'secondary with Retry-After', 'secondary without Retry-After'] as const)(
		'honors a GraphQL HTTP-200 %s rate limit without replaying publication',
		async (limit) => {
			const { fake, repo, head, exportHero } = fixture();
			const primary = limit === 'primary';
			const retryAfter = limit === 'secondary with Retry-After';
			fake.beforeRequest = ({ path }) => {
				if (path !== '/graphql') return;
				fake.commitFiles(repo, branch, { 'art/new-sibling.txt': 'new' });
				return Response.json(
					{
						errors: [
							{
								...(primary && { type: 'RATE_LIMITED' }),
								message: primary
									? 'API rate limit exceeded'
									: 'You have exceeded a secondary rate limit.'
							}
						]
					},
					{
						headers: primary
							? {
									'x-ratelimit-remaining': '0',
									'x-ratelimit-reset': String(Math.ceil(Date.now() / 1000) + 120)
								}
							: retryAfter
								? { 'retry-after': '2' }
								: undefined
					}
				);
			};
			await expect(exportHero()).rejects.toMatchObject({
				code: 'offline',
				message: 'GitHub is rate limited.'
			});
			expect(fake.requests.filter(({ path }) => path === '/graphql')).toHaveLength(1);
			const requests = fake.requests.length;
			await expect(head()).rejects.toMatchObject({ code: 'offline' });
			expect(fake.requests).toHaveLength(requests);
		}
	);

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
		expect(fake.requests.some(({ path }) => path === '/graphql')).toBe(false);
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
		expect(fake.requests.some(({ path }) => path === '/graphql')).toBe(false);
		expect(await read('art/hero/old.png')).toBe('old');
	});

	it('rejects a fast-forward from a rewind that lands during ref publication', async () => {
		const { repo, fake, head, read, exportHero } = fixture();
		const beforeEdit = await head();
		const edited = fake.commitFiles(repo, branch, { 'art/hero/edit.png': 'edited' });
		fake.beforeRequest = ({ method, path }) => {
			if (method === 'PATCH' || path === '/graphql')
				repo.branches.get(branch)!.sha = beforeEdit.sha;
		};

		await expect(exportHero()).rejects.toThrow('GitHub did not confirm the update');
		expect((await head()).sha).toBe(beforeEdit.sha);
		expect(await read('art/hero/old.png')).toBe('old');
		expect([...repo.commits.values()].some(({ parents }) => parents.includes(edited))).toBe(true);
		expect(fake.requests.filter(({ path }) => path === '/graphql')).toHaveLength(1);
		expect(fake.requests.some(({ method }) => method === 'PATCH')).toBe(false);
	});

	it.each(['lost response', '502'] as const)(
		'does not replay ref publication after %s',
		async (failure) => {
			const { fake, head, exportHero } = fixture();
			const original = (await head()).sha;
			if (failure === 'lost response') {
				fake.afterResponse = ({ path }) => {
					if (path === '/graphql') throw new TypeError('lost response');
				};
			} else {
				fake.beforeRequest = ({ path }) => {
					if (path === '/graphql') return new Response(null, { status: 502 });
				};
			}
			await expect(exportHero()).rejects.toThrow('GitHub did not confirm the update to ' + branch);
			expect(fake.requests.filter(({ path }) => path === '/graphql')).toHaveLength(1);
			expect(fake.requests.some(({ method }) => method === 'PATCH')).toBe(false);
			expect((await head()).sha === original).toBe(failure === '502');
		}
	);

	it('does not replay a GraphQL error after the ref update was applied', async () => {
		const { fake, head, exportHero } = fixture();
		const original = (await head()).sha;
		fake.afterResponse = ({ path }) => {
			if (path === '/graphql')
				return Response.json({
					errors: [{ type: 'INTERNAL', message: 'Something went wrong while executing your query' }]
				});
		};
		await expect(exportHero()).rejects.toThrow('GitHub did not confirm the update to ' + branch);
		expect(fake.requests.filter(({ path }) => path === '/graphql')).toHaveLength(1);
		const current = await head();
		expect(current.sha).not.toBe(original);
		expect((await exportHero('direct', current)).kind).toBe('unchanged');
		expect(fake.requests.filter(({ path }) => path === '/graphql')).toHaveLength(1);
	});

	it.each(['/git/refs', '/pulls'])('does not replay %s after a lost response', async (endpoint) => {
		const { fake, repo, api, exportHero } = fixture(true);
		fake.afterResponse = ({ path, method }, response) => {
			if (method === 'POST' && path.endsWith(endpoint) && response.ok)
				throw new TypeError('lost response');
		};
		const lost = await exportHero('pull-request').catch((error: unknown) => error);
		expect(lost).toBeInstanceOf(GitHubUncertainWrite);
		expect((lost as Error).message).toMatch(/did not confirm.*pixeldoll\/export-/);
		// The base branch is unchanged either way: the review branch tells whether a pull request opened.
		const from = (lost as GitHubUncertainWrite).pullRequestFrom;
		if (endpoint === '/pulls')
			expect(await api.pullRequestFrom(target, from!)).toMatchObject({ number: 1 });
		else expect(from).toBeUndefined();
		expect(
			fake.requests.filter(({ method, path }) => method === 'POST' && path.endsWith(endpoint))
		).toHaveLength(1);
		expect(repo.branches.size).toBe(2);
		expect(repo.pulls).toHaveLength(endpoint === '/pulls' ? 1 : 0);
	});

	it('leaves a second between writes, as GitHub asks', async () => {
		const { exportHero, sleeps } = fixture();
		await exportHero();
		expect(Math.max(...sleeps)).toBeGreaterThan(900);
		expect(Math.max(...sleeps)).toBeLessThanOrEqual(1000);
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
