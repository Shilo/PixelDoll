import { describe, expect, it } from 'vitest';
import {
	EXPORT_INVENTORY,
	GitHubApi,
	planExport,
	type GitHubExportOwner
} from '../../../src/lib/sync/providers/github-api.ts';
import { GitHubFake } from './fakes/github-fake.ts';

const file = (name: string, value: string) => ({ name, data: new TextEncoder().encode(value) });
const target = { owner: 'team', name: 'game', id: 7 };
const hero: GitHubExportOwner = { character: 'hero', format: 'godot' };
const rival: GitHubExportOwner = { character: 'rival', format: 'godot' };

function fixture(files: Record<string, string>) {
	const fake = new GitHubFake();
	const repo = fake.addRepo({ ...target, private: true, files });
	const api = new GitHubApi(async () => 'fake', { fetch: fake.fetch, sleep: async () => {} });
	const head = async () => (await api.getBranch(target, 'main')).branch;
	const read = async (path: string) => {
		const entry = await api.getTreePath(target, (await head()).treeSha, path);
		return entry && new TextDecoder().decode(await api.getBlob(target, entry.sha));
	};
	const preview = async (entries: ReturnType<typeof file>[], owner = hero, folder = 'art/hero') =>
		api.previewSubtree(target, (await head()).treeSha, folder, entries, owner);
	const publish = async (
		entries: ReturnType<typeof file>[],
		options: { owner?: GitHubExportOwner; overwrite?: Map<string, string>; folder?: string } = {}
	) =>
		api.exportSubtree({
			repo: target,
			branch: 'main',
			folder: options.folder ?? 'art/hero',
			entries,
			message: 'Export hero',
			mode: 'direct',
			expectedHead: await head(),
			owner: options.owner ?? hero,
			overwrite: options.overwrite
		});
	/** Approve every overwrite a fresh review lists, as the review's confirmation does. */
	const approveAll = async (entries: ReturnType<typeof file>[], owner = hero) =>
		new Map((await preview(entries, owner)).overwritten.map(({ path, found }) => [path, found]));
	return { fake, repo, api, head, read, preview, publish, approveAll };
}

const empty = {
	added: [],
	replaced: [],
	overwritten: [],
	removed: [],
	kept: [],
	unchanged: 0,
	blocked: [],
	otherExport: false
};

describe('GitHub export preview', () => {
	it('adds every file to a new folder and fails visibly on an occupied or incomplete folder', async () => {
		const { fake, api, head, preview } = fixture({ 'art/hero.png': 'file', 'big/a.png': 'a' });
		await expect(preview([file('a.png', 'a')], hero, 'new/hero')).resolves.toEqual({
			...empty,
			added: ['a.png'],
			owned: ['a.png']
		});
		const { treeSha } = await head();
		await expect(api.previewSubtree(target, treeSha, 'art/hero.png', [], hero)).rejects.toThrow(
			/occupied/
		);
		const big = await api.getTreePath(target, treeSha, 'big');
		fake.truncatedTrees.add(big!.sha);
		await expect(preview([file('a.png', 'a')], hero, 'big')).rejects.toThrow(/incomplete/);
	});

	it('keeps files no export recorded, and replaces them only with approval of the bytes seen', async () => {
		const { fake, repo, read, preview, publish } = fixture({
			'art/hero/same.png': 'same',
			'art/hero/body.png': 'old',
			'art/hero/sprites/gone.png': 'legacy',
			'art/other.png': 'keep'
		});
		const entries = [
			file('same.png', 'same'),
			file('body.png', 'new'),
			file('manifest.json', '{}')
		];
		const review = await preview(entries);
		expect(review).toMatchObject({
			added: ['manifest.json'],
			replaced: [],
			overwritten: [{ path: 'body.png', approved: false }],
			removed: [],
			kept: ['sprites/gone.png'],
			unchanged: 1,
			// A folder without an inventory is adopted whole, identical files included.
			owned: ['body.png', 'manifest.json', 'same.png']
		});
		// Without approval nothing is written.
		await expect(publish(entries)).resolves.toMatchObject({ kind: 'conflict' });
		const found = review.overwritten[0].found;
		// An approval of other bytes does not cover a file that changed again.
		fake.commitFiles(repo, 'main', { 'art/hero/body.png': 'edited again' });
		await expect(
			publish(entries, { overwrite: new Map([['body.png', found]]) })
		).resolves.toMatchObject({ kind: 'conflict' });
		const fresh = (await preview(entries)).overwritten[0].found;
		await expect(
			publish(entries, { overwrite: new Map([['body.png', fresh]]) })
		).resolves.toMatchObject({ kind: 'committed' });
		expect(await read('art/hero/body.png')).toBe('new');
		expect(await read('art/hero/sprites/gone.png')).toBe('legacy');
		expect(await read('art/other.png')).toBe('keep');
		expect(JSON.parse((await read(`art/hero/${EXPORT_INVENTORY}`))!)).toMatchObject({
			schema: 'pixeldoll-export/1',
			character: 'hero',
			format: 'godot',
			files: { 'body.png': expect.any(String), 'manifest.json': expect.any(String) }
		});
	});

	it('replaces and removes only what its own last export wrote and nobody changed since', async () => {
		const { fake, repo, read, preview, publish } = fixture({ 'art/hero/notes.txt': 'mine' });
		await publish([
			file('body.png', 'v1'),
			file('walk.png', 'walk'),
			file('run.png', 'run'),
			file('idle.png', 'idle')
		]);
		// The user edits one file the export wrote and deletes another.
		fake.commitFiles(repo, 'main', { 'art/hero/run.png': 'edited', 'art/hero/idle.png': null });
		const next = [file('body.png', 'v2'), file('idle.png', 'idle')];
		const review = await preview(next);
		expect(review).toMatchObject({
			// A deleted file the export wrote simply comes back.
			added: ['idle.png'],
			replaced: ['body.png'],
			overwritten: [],
			removed: ['walk.png'],
			kept: ['notes.txt', 'run.png']
		});
		await expect(publish(next)).resolves.toMatchObject({ kind: 'committed' });
		expect(await read('art/hero/body.png')).toBe('v2');
		expect(await read('art/hero/idle.png')).toBe('idle');
		expect(await read('art/hero/walk.png')).toBeNull();
		expect(await read('art/hero/run.png')).toBe('edited');
		expect(await read('art/hero/notes.txt')).toBe('mine');
		// Up to date: nothing to commit, not even the inventory.
		await expect(preview(next)).resolves.toMatchObject({
			added: [],
			replaced: [],
			overwritten: [],
			removed: [],
			unchanged: 2
		});
		await expect(publish(next)).resolves.toMatchObject({ kind: 'unchanged' });
	});

	it('keeps ownership when the same character switches the folder to another format', async () => {
		const { preview, publish } = fixture({});
		await publish([file('godot.png', 'g')]);
		await expect(
			preview([file('phaser.png', 'p')], { ...hero, format: 'phaser' })
		).resolves.toMatchObject({
			added: ['phaser.png'],
			removed: ['godot.png'],
			otherExport: false
		});
	});

	it('never grants removal from a broken, edited or foreign inventory', async () => {
		const { fake, repo, read, preview, publish, approveAll } = fixture({});
		await publish([file('a.png', 'a'), file('b.png', 'b')]);
		const next = [file('a.png', 'a')];
		for (const inventory of [
			'not json',
			JSON.stringify({
				schema: 'pixeldoll-export/1',
				character: 'hero',
				files: { '../x': 'a'.repeat(40) }
			}),
			JSON.stringify({
				schema: 'pixeldoll-export/1',
				character: 'hero',
				files: { '.git/x': 'a'.repeat(40) }
			}),
			JSON.stringify({ schema: 'other', character: 'hero', files: {} })
		]) {
			fake.commitFiles(repo, 'main', { [`art/hero/${EXPORT_INVENTORY}`]: inventory });
			const review = await preview(next);
			expect(review.removed).toEqual([]);
			// A file in the inventory's place that is not one is the user's: replacing it needs approval.
			expect(review.overwritten.map(({ path }) => path)).toEqual([EXPORT_INVENTORY]);
		}
		// Approving the overwrite adopts the folder. Beside an inventory, an identical file it did not record stays the
		// user's.
		await expect(publish(next, { overwrite: await approveAll(next) })).resolves.toMatchObject({
			kind: 'committed'
		});
		expect(JSON.parse((await read(`art/hero/${EXPORT_INVENTORY}`))!).files).toEqual({});
		await expect(preview(next)).resolves.toMatchObject({ removed: [], kept: ['b.png'] });
		// Without an inventory, nothing is removed either.
		fake.commitFiles(repo, 'main', { [`art/hero/${EXPORT_INVENTORY}`]: null });
		await expect(preview([file('c.png', 'c')])).resolves.toMatchObject({
			removed: [],
			kept: ['a.png', 'b.png']
		});
	});

	it("takes over another character's export only with approval, then owns what it writes", async () => {
		const { read, preview, publish, approveAll } = fixture({});
		await publish([file('a.png', 'rival'), file('same.png', 'same'), file('old.png', 'old')], {
			owner: rival
		});
		const mine = [file('a.png', 'hero'), file('same.png', 'same')];
		const review = await preview(mine);
		expect(review).toMatchObject({ otherExport: true, removed: [], kept: ['old.png'] });
		// Taking it over, as after a re-import gave this character a new storage ID, needs approval of its record too.
		expect(review.overwritten.map(({ path }) => path)).toEqual([EXPORT_INVENTORY, 'a.png']);
		await expect(
			publish(mine, { overwrite: new Map([['a.png', review.overwritten[1].found]]) })
		).resolves.toMatchObject({ kind: 'conflict' });
		await expect(publish(mine, { overwrite: await approveAll(mine) })).resolves.toMatchObject({
			kind: 'committed'
		});
		const record = JSON.parse((await read(`art/hero/${EXPORT_INVENTORY}`))!);
		expect(record.character).toBe('hero');
		// A file only the other export wrote stays the user's: the takeover removes nothing of its, now or later.
		expect(Object.keys(record.files).sort()).toEqual(['a.png', 'same.png']);
		// The next export replaces without asking again.
		await expect(
			preview([file('a.png', 'hero'), file('same.png', 'same 2')])
		).resolves.toMatchObject({
			replaced: ['same.png'],
			overwritten: [],
			removed: [],
			kept: ['old.png'],
			otherExport: false
		});
	});

	it('blocks links, submodules, folders and letter-case twins in the way', async () => {
		const { fake, repo, preview, publish } = fixture({
			'art/hero/Body.png': 'case',
			'art/hero/layers': 'a file',
			'art/hero/dir/x.png': 'x'
		});
		fake.commitMode(repo, 'main', 'art/hero/link.png', 'target', '120000');
		const review = await preview([
			file('body.png', 'b'),
			file('layers/a.png', 'a'),
			file('dir', 'd'),
			file('link.png', 'l'),
			file('ok.png', 'ok')
		]);
		expect(review.blocked).toEqual(['body.png', 'dir', 'layers/a.png', 'link.png']);
		expect(review.added).toEqual(['ok.png']);
		// Nothing can approve its way past them.
		await expect(publish([file('body.png', 'b'), file('ok.png', 'ok')])).resolves.toMatchObject({
			kind: 'conflict'
		});
		await expect(publish([file(EXPORT_INVENTORY, '{}')])).rejects.toThrow(/reserved/);
		// Two spellings of one folder above the destination.
		fake.commitFiles(repo, 'main', { 'Art/readme.txt': 'r' });
		expect((await preview([file('ok.png', 'ok')])).blocked).toEqual(['Art/']);
	});

	it('keeps an executable inventory and executable files from changing hands silently', async () => {
		const { fake, repo, read, preview, publish } = fixture({});
		await publish([file('a.png', 'rival'), file('b.png', 'b')], { owner: rival });
		const inventory = (await read(`art/hero/${EXPORT_INVENTORY}`))!;
		fake.commitMode(repo, 'main', `art/hero/${EXPORT_INVENTORY}`, inventory, '100755');
		await expect(preview([file('a.png', 'hero')])).resolves.toMatchObject({ otherExport: true });
		// The same character's file that someone made executable is replaced only with approval.
		fake.commitMode(repo, 'main', 'art/hero/b.png', 'b', '100755');
		const review = await preview([file('b.png', 'b2')], rival);
		expect(review.replaced).toEqual([]);
		expect(review.overwritten).toMatchObject([{ path: 'b.png', approved: false }]);
	});

	it('counts empty folders in the way', () => {
		const written = new Map([
			['sprites', 'a'.repeat(40)],
			['ok.png', 'b'.repeat(40)]
		]);
		const plan = planExport(
			{ files: new Map(), folders: new Set(['sprites', 'OK.png']), inventory: undefined },
			written,
			hero
		);
		expect(plan.blocked).toEqual(['ok.png', 'sprites']);
	});
});
