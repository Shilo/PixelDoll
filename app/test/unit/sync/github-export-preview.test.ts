import { describe, expect, it } from 'vitest';
import { GitHubApi } from '../../../src/lib/sync/providers/github-api.ts';
import { GitHubFake } from './fakes/github-fake.ts';

const file = (name: string, value: string) => ({ name, data: new TextEncoder().encode(value) });
const target = { owner: 'team', name: 'game', id: 7 };

function fixture(files: Record<string, string>) {
	const fake = new GitHubFake();
	const repo = fake.addRepo({ ...target, private: true, files });
	const api = new GitHubApi(async () => 'fake', { fetch: fake.fetch, sleep: async () => {} });
	const head = async () => (await api.getBranch(target, 'main')).branch;
	return { fake, repo, api, head };
}

describe('GitHub export preview', () => {
	it('counts added, replaced, removed and byte-identical files in the reviewed snapshot', async () => {
		const { fake, repo, api, head } = fixture({
			'art/hero/same.png': 'same',
			'art/hero/body.png': 'old',
			'art/hero/old/gone.png': 'gone',
			'art/other.png': 'keep'
		});
		const reviewed = await head();
		// A later commit to the folder does not change what the reviewed snapshot shows.
		fake.commitFiles(repo, 'main', { 'art/hero/late.png': 'late' });
		const preview = await api.previewSubtree(target, reviewed.treeSha, 'art/hero', [
			file('same.png', 'same'),
			file('body.png', 'new'),
			file('manifest.json', '{}')
		]);
		expect(preview).toEqual({
			added: ['manifest.json'],
			replaced: ['body.png'],
			removed: ['old/gone.png'],
			unchanged: 1
		});
	});

	it('adds every file to a new folder and fails visibly on an occupied or incomplete folder', async () => {
		const { fake, api, head } = fixture({ 'art/hero.png': 'file', 'big/a.png': 'a' });
		const { treeSha } = await head();
		await expect(
			api.previewSubtree(target, treeSha, 'new/hero', [file('a.png', 'a')])
		).resolves.toEqual({ added: ['a.png'], replaced: [], removed: [], unchanged: 0 });
		await expect(api.previewSubtree(target, treeSha, 'art/hero.png', [])).rejects.toThrow(
			/occupied/
		);
		const big = await api.getTreePath(target, treeSha, 'big');
		fake.truncatedTrees.add(big!.sha);
		await expect(api.previewSubtree(target, treeSha, 'big', [file('a.png', 'a')])).rejects.toThrow(
			/incomplete/
		);
	});
});
