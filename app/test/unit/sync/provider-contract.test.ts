// One contract for every cloud the sync engine talks to: the in-memory SimProvider and each real adapter against a fake
// of its service, so an adapter that passes behaves like the simulation the engine is tested on.
import { describe, expect, it, vi } from 'vitest';
import { Dropbox } from '../../../src/lib/sync/providers/dropbox.ts';
import { GoogleDrive, RootMissingError } from '../../../src/lib/sync/providers/google-drive.ts';
import { GitHubApi } from '../../../src/lib/sync/providers/github-api.ts';
import { GitHubProvider } from '../../../src/lib/sync/providers/github.ts';
import { SimProvider } from '../../../src/lib/sync/providers/sim.ts';
import {
	SyncError,
	type Provider,
	type TokenSource
} from '../../../src/lib/sync/providers/types.ts';
import { DriveFake } from './fakes/drive-fake.ts';
import { DropboxFake } from './fakes/dropbox-fake.ts';
import { GitHubFake } from './fakes/github-fake.ts';
import { character, Device, type Character } from './devices.ts';

const MB = 1024 * 1024;

interface Harness {
	provider: Provider;
	peer(): Provider;
	/** Token refresh flags in call order. */
	tokens: boolean[];
	fake?: DriveFake | DropboxFake;
	setQuota?(bytes: number): void;
}

function tokenSource(calls: boolean[]): TokenSource {
	let n = 0;
	return async (refresh = false) => {
		calls.push(refresh);
		if (refresh) n++;
		return `t${n}`;
	};
}

function github(options: Partial<Parameters<GitHubFake['addRepo']>[0]> = {}) {
	const fake = new GitHubFake();
	const repo = fake.addRepo({
		id: 1,
		owner: 'studio',
		name: 'library',
		private: true,
		defaultBranch: 'team/main',
		...options
	});
	const tokens: boolean[] = [];
	const api = new GitHubApi(tokenSource(tokens), { fetch: fake.fetch, sleep: async () => {} });
	return { fake, repo, api, tokens, provider: new GitHubProvider(api, repo) };
}

const cases = [
	{
		name: 'sim',
		large: 6 * MB,
		largeRoute: '',
		make(): Harness {
			const provider = new SimProvider();
			return {
				provider,
				peer: () => provider,
				tokens: [],
				setQuota: (bytes) => (provider.quota = bytes)
			};
		}
	},
	{
		name: 'google',
		large: 5 * MB + 1,
		largeRoute: 'uploadType=resumable',
		make(): Harness {
			const fake = new DriveFake();
			const tokens: boolean[] = [];
			const peer = () =>
				new GoogleDrive(tokenSource(tokens), { fetch: fake.fetch, sleep: async () => {} });
			return { provider: peer(), peer, tokens, fake, setQuota: (bytes) => (fake.quota = bytes) };
		}
	},
	{
		name: 'dropbox',
		large: 17 * MB,
		largeRoute: 'upload_session/append_v2',
		make(): Harness {
			const fake = new DropboxFake();
			const tokens: boolean[] = [];
			const peer = () =>
				new Dropbox(tokenSource(tokens), { fetch: fake.fetch, sleep: async () => {} });
			return { provider: peer(), peer, tokens, fake, setQuota: (bytes) => (fake.quota = bytes) };
		}
	},
	{
		name: 'github',
		large: 6 * MB,
		largeRoute: '',
		make(): Harness {
			const { provider, tokens, fake, repo } = github();
			const peer = () =>
				new GitHubProvider(
					new GitHubApi(tokenSource(tokens), { fetch: fake.fetch, sleep: async () => {} }),
					repo
				);
			return { provider, peer, tokens };
		}
	}
];

function bytes(length: number, seed = 1) {
	const out = new Uint8Array(length);
	for (let i = 0; i < length; i++) out[i] = (i * 31 + seed * 7) & 0xff;
	return out;
}
const text = (value: string) => new TextEncoder().encode(value);
const paths = async (provider: Provider, prefix: string) =>
	(await provider.list(prefix)).map((entry) => entry.path).sort();

describe.each(cases)('$name provider', ({ name, large, largeRoute, make }) => {
	const driveOrDropbox = name === 'google' || name === 'dropbox';

	it('recovers a missing item and then the deleted character from two clean profiles', async () => {
		const { provider, peer } = make();
		const writer = new Device(provider);
		const id = 'rig-recovery';
		const original = await character(writer, 'Recoverable');
		writer.library.save(id, original);
		expect(await writer.sync()).toBe('synced');
		const current = writer.library.get(id);
		current.manifest.name = 'Newer name';
		current.manifest.items.shift();
		writer.library.save(id, current);
		expect(await writer.sync()).toBe('synced');

		const first = new Device(peer());
		expect(await first.sync()).toBe('synced');
		const itemHistory = (await first.engine.recoveryVersions(id, 0))!;
		const itemVersion = itemHistory.versions.find(({ body }) =>
			(body as Character).manifest.items.some(({ id }) => id === 'helmet')
		)!;
		expect(
			await first.engine.recover(id, itemHistory.head, itemVersion.id, {
				kind: 'part',
				apply: async (live, before) => {
					const next = live as Character;
					next.manifest.items.unshift((before as Character).manifest.items[0]);
					return next;
				}
			})
		).toBe('restored');
		expect(first.library.get(id)).toEqual({
			...original,
			manifest: { ...original.manifest, name: 'Newer name' }
		});
		expect(await first.sync()).toBe('synced');
		expect(await writer.sync()).toBe('synced');

		writer.library.remove(id);
		expect(await writer.sync()).toBe('synced');
		const clean = new Device(peer());
		expect(await clean.sync()).toBe('synced');
		expect(clean.library.get(id)).toBeUndefined();
		const [deleted] = (await clean.engine.recoveryRecords()).records;
		expect(deleted.record).toBe(id);
		const history = (await clean.engine.recoveryVersions(id, 0))!;
		expect(
			await clean.engine.recover(id, history.head, history.versions[0].id, {
				kind: 'character'
			})
		).toBe('restored');
		expect(await clean.sync()).toBe('synced');
		expect(await writer.sync()).toBe('synced');
		expect(writer.library.get(id)).toEqual(clean.library.get(id));
		for (const hash of clean.library.refs(clean.library.get(id))) {
			expect(await clean.library.blob(hash)).toBeDefined();
		}
	});

	it('preserves both existing libraries when two devices first publish to an empty account at once', async () => {
		const { provider, peer, fake } = make();
		const desktop = new Device(provider);
		const phone = new Device(peer());
		const one = await character(desktop, 'Existing desktop character');
		const two = await character(phone, 'Existing phone character');
		desktop.library.save('rig-desktop', one);
		phone.library.save('rig-phone', two);

		// Both devices must observe the empty destination before either starts publishing.
		let arrivals = 0;
		let release!: () => void;
		const pulled = new Promise<void>((resolve) => (release = resolve));
		const gates = [...new Set([provider, phone.remote])].map((remote) => {
			const list = remote.list.bind(remote);
			return vi.spyOn(remote, 'list').mockImplementation(async (prefix) => {
				const entries = await list(prefix);
				if (prefix === 'devices/' && arrivals < 2) {
					if (++arrivals === 2) release();
					await pulled;
				}
				return entries;
			});
		});
		try {
			const initial = await Promise.all([desktop.sync(), phone.sync()]);
			// GitHub rejects one atomic marker write when the other device initializes the branch first.
			expect(initial.sort()).toEqual(
				name === 'github' ? ['failed', 'synced'] : ['synced', 'synced']
			);
		} finally {
			for (const gate of gates) gate.mockRestore();
		}
		for (const device of [desktop, phone, desktop, phone])
			expect(await device.sync()).toBe('synced');
		const fresh = new Device(peer());
		expect(await paths(fresh.remote, 'devices/')).toHaveLength(2);
		expect(await fresh.sync()).toBe('synced');
		for (const device of [desktop, phone, fresh])
			expect(device.library.records).toEqual(
				new Map([
					['rig-desktop', one],
					['rig-phone', two]
				])
			);
		if (fake instanceof DriveFake) {
			const roots = [...fake.nodes.values()].filter(
				({ appProperties }) => appProperties?.pixeldollSync === 'root'
			);
			const written = new Set([...fake.nodes.values()].flatMap(({ parents }) => parents));
			// With up-to-date listings both writers choose the same root. Drive can still create an empty rival.
			expect(roots.filter(({ id }) => written.has(id))).toHaveLength(1);
		}
	});

	it('keeps pending work when authorization is lost at publication and resumes after reconnect', async () => {
		const { provider, peer } = make();
		const device = new Device(provider);
		const id = 'rig-reconnect';
		const original = await character(device, 'Before reconnect');
		device.library.save(id, original);
		expect(await device.sync()).toBe('synced');
		const [head] = await provider.list('devices/');
		const before = await provider.get(head.path);
		const edited = await character(device, 'After reconnect');
		device.library.save(id, edited);

		const reject = () => new SyncError('reconnect', 'Test provider grant was revoked.');
		const put = provider.put.bind(provider);
		const write = provider.commitBatch
			? vi.spyOn(provider, 'commitBatch').mockRejectedValueOnce(reject())
			: vi.spyOn(provider, 'put').mockImplementation((path, bytes) => {
					if (path === head.path) return Promise.reject(reject());
					return put(path, bytes);
				});
		try {
			expect(await device.sync()).toBe('reconnect');
			expect(device.library.get(id)).toEqual(edited);
			expect(await provider.get(head.path)).toEqual(before);
		} finally {
			write.mockRestore();
		}
		device.use(peer(), device.account);
		expect(await device.sync()).toBe('synced');
		expect(await paths(device.remote, 'devices/')).toEqual([head.path]);
		const fresh = new Device(peer());
		expect(await fresh.sync()).toBe('synced');
		expect(fresh.library.get(id)).toEqual(edited);
	});

	it.each(['item object', 'parent revision', 'artwork index'])(
		'repairs a missing %s before publishing an edit',
		async (missing) => {
			const { provider, peer } = make();
			const desktop = new Device(provider);
			const id = 'rig-repair';
			const original = await character(desktop, 'Before cloud damage');
			desktop.library.save(id, original);
			expect(await desktop.sync()).toBe('synced');
			const prefix =
				missing === 'item object'
					? 'objects/'
					: missing === 'artwork index'
						? 'packs/'
						: `revs/${id}/`;
			const [path] = (await paths(peer(), prefix)).filter((path) => path.endsWith('.json.gz'));
			expect(path).toBeDefined();
			await peer().del(path);
			expect(await peer().get(path)).toBeNull();

			const edited = desktop.library.get(id);
			edited.manifest.name = 'Edited on desktop';
			desktop.library.save(id, edited);
			expect(await desktop.sync()).toBe('synced');
			expect(await peer().get(path)).not.toBeNull();
			const fresh = new Device(peer());
			expect(await fresh.sync()).toBe('synced');
			expect(fresh.library.get(id)).toEqual(edited);
			expect(await fresh.engine.history(id)).toHaveLength(2);
			for (const hash of fresh.library.refs(edited))
				expect(fresh.library.blobs.get(hash)).toEqual(desktop.library.blobs.get(hash));
		}
	);

	it('converges across three devices after simultaneous saves and an offline reopen', async () => {
		const { provider, peer } = make();
		const desktop = new Device(provider);
		const phone = new Device(peer());
		const returning = new Device(peer());
		const shared = 'rig-shared';
		const original = await character(desktop, 'Shared character');
		desktop.library.save(shared, original);
		expect(await desktop.sync()).toBe('synced');
		const [sharedArtworkIndex] = (await paths(peer(), 'packs/')).filter((path) =>
			path.endsWith('.json.gz')
		);
		returning.library.save('rig-existing', await character(returning, 'Existing local character'));
		expect(await returning.sync()).toBe('synced');
		expect(await phone.sync()).toBe('synced');
		await peer().del(sharedArtworkIndex);
		const changeItem = (device: Device, index: number, color: string) => {
			const record = device.library.get(shared);
			record.manifest.items[index].color = color;
			device.library.save(shared, record);
		};
		changeItem(desktop, 0, 'blue');
		changeItem(phone, 1, 'red');
		const desktopNew = await character(desktop, 'New desktop character');
		const phoneNew = await character(phone, 'New phone character');
		desktop.library.save('rig-desktop', desktopNew);
		phone.library.save('rig-phone', phoneNew);
		const offline = returning.library.get('rig-existing');
		offline.manifest.name = 'Edited while offline';
		returning.library.save('rig-existing', offline);
		// A browser restart loses the adapter's file cache but keeps its local library and sync state.
		returning.use(peer(), returning.account);

		await Promise.all([desktop.sync(), phone.sync(), returning.sync()]);
		const expected = new Map<string, Character>([
			[
				shared,
				{
					...original,
					manifest: {
						...original.manifest,
						items: [
							{ ...original.manifest.items[0], color: 'blue' },
							{ ...original.manifest.items[1], color: 'red' }
						]
					}
				}
			],
			['rig-desktop', desktopNew],
			['rig-phone', phoneNew],
			['rig-existing', offline]
		]);
		const fresh = new Device(peer());
		for (const device of [desktop, phone, returning, desktop, phone, fresh]) {
			expect(await device.sync()).toBe('synced');
		}
		expect(await peer().get(sharedArtworkIndex)).not.toBeNull();
		for (const device of [desktop, phone, returning, fresh]) {
			expect(device.library.records).toEqual(expected);
			for (const record of expected.values())
				for (const hash of device.library.refs(record))
					expect(await device.library.verify(hash, device.library.blobs.get(hash)!)).toBe(true);
		}
	});

	it('round-trips files in the root and nested folders', async () => {
		const { provider } = make();
		const top = await provider.put('pixeldoll-sync.json', text('{"v":1}'));
		expect(top).toMatchObject({ path: 'pixeldoll-sync.json', size: 7 });
		await provider.put('revs/rig-abc/1.r1.root.json.gz', bytes(40));
		expect(await provider.get('pixeldoll-sync.json')).toEqual(text('{"v":1}'));
		expect(await provider.get('revs/rig-abc/1.r1.root.json.gz')).toEqual(bytes(40));
	});

	it('lists a missing folder as empty, before and after the root exists', async () => {
		const { provider } = make();
		expect(await provider.list('')).toEqual([]);
		expect(await provider.list('objects/')).toEqual([]);
		await provider.put('devices/a.json', text('{}'));
		expect(await provider.list('revs/rig-x/')).toEqual([]);
	});

	it('lists every page and only the folder’s own files', async () => {
		const { provider } = make();
		for (let i = 0; i < 7; i++) await provider.put(`objects/${i}.json.gz`, bytes(10, i));
		await provider.put('revs/a.json.gz', bytes(5));
		await provider.put('revs/rig-x/b.json.gz', bytes(5));
		expect(await paths(provider, 'objects/')).toEqual(
			[0, 1, 2, 3, 4, 5, 6].map((i) => `objects/${i}.json.gz`)
		);
		expect(await paths(provider, 'revs/')).toEqual(['revs/a.json.gz']);
		expect(await paths(provider, '')).toEqual([]);
		const [entry] = await provider.list('revs/');
		expect(entry.size).toBe(5);
		expect(entry.etag).not.toBe('');
	});

	it('returns null for a missing file', async () => {
		const { provider } = make();
		expect(await provider.get('objects/none.json.gz')).toBeNull();
		await provider.put('objects/a.json.gz', bytes(3));
		expect(await provider.get('objects/none.json.gz')).toBeNull();
	});

	it('overwrites in place with a new etag', async () => {
		const { provider } = make();
		const first = await provider.put('devices/d.json', text('one'));
		const second = await provider.put('devices/d.json', text('two!'));
		expect(second.etag).not.toBe(first.etag);
		expect(await provider.list('devices/')).toEqual([second]);
		expect(await provider.get('devices/d.json')).toEqual(text('two!'));
	});

	it('deletes files, and a missing file is not an error', async () => {
		const { provider } = make();
		await provider.del('objects/none.json.gz');
		await provider.put('objects/a.json.gz', bytes(3));
		await provider.del('objects/a.json.gz');
		await provider.del('objects/a.json.gz');
		expect(await provider.get('objects/a.json.gz')).toBeNull();
		expect(await provider.list('objects/')).toEqual([]);
	});

	it.skipIf(name === 'github')('destroys the whole cloud copy and can start over', async () => {
		const { provider } = make();
		const object = `objects/${'a'.repeat(64)}.json.gz`;
		const revision = `revs/rig-x/1.${'b'.repeat(64)}.json.gz`;
		await provider.put('pixeldoll-sync.json', text('{}'));
		await provider.put(object, bytes(3));
		await provider.put(revision, bytes(3));
		if (name !== 'sim') {
			await provider.put('notes.txt', text('Keep the user file'));
			await provider.put('objects/design.json', text('Keep the nested user file'));
		}
		await provider.destroy();
		expect(await provider.get('pixeldoll-sync.json')).toBeNull();
		expect(await provider.get(object)).toBeNull();
		expect(await provider.get(revision)).toBeNull();
		if (name !== 'sim') {
			expect(await provider.get('notes.txt')).toEqual(text('Keep the user file'));
			expect(await provider.get('objects/design.json')).toEqual(text('Keep the nested user file'));
		}
		await provider.put(object, bytes(4));
		expect(await provider.get(object)).toEqual(bytes(4));
	});

	it('round-trips a large binary file', async () => {
		const { provider, fake } = make();
		const data = bytes(large, 9);
		expect((await provider.put('packs/big.zip', data)).size).toBe(large);
		// Deep equality walks megabytes element by element; compare the buffers natively.
		expect(
			Buffer.compare(Buffer.from((await provider.get('packs/big.zip'))!), Buffer.from(data))
		).toBe(0);
		if (fake) expect(fake.requests.some((request) => request.includes(largeRoute))).toBe(true);
	});

	it.skipIf(name === 'github')('reports a full cloud', async () => {
		const { provider, setQuota } = make();
		setQuota!(10);
		await expect(provider.put('objects/a.json.gz', bytes(11))).rejects.toMatchObject({
			code: 'cloud-full'
		});
	});

	it.skipIf(!driveOrDropbox)('refreshes a rejected token once', async () => {
		const { provider, fake, tokens } = make();
		fake!.faults.push({ status: 401 });
		await provider.put('objects/a.json.gz', bytes(3));
		expect(tokens).toContain(true);
		expect(fake!.auth.at(-1)).toBe('Bearer t1');
		expect(await provider.get('objects/a.json.gz')).toEqual(bytes(3));
	});

	it.skipIf(!driveOrDropbox)(
		'asks to reconnect when the refreshed token is rejected too',
		async () => {
			const { provider, fake } = make();
			fake!.faults.push({ status: 401 }, { status: 401 });
			await expect(provider.list('')).rejects.toMatchObject({ code: 'reconnect' });
		}
	);

	it.skipIf(!driveOrDropbox).each([429, 500])('retries a %i', async (status) => {
		const { provider, fake } = make();
		await provider.put('objects/a.json.gz', bytes(3));
		fake!.faults.push({ status });
		expect(await provider.get('objects/a.json.gz')).toEqual(bytes(3));
	});
});

describe('google drive specifics', () => {
	function drive() {
		const fake = new DriveFake();
		const tokens: boolean[] = [];
		const transport = { fetch: fake.fetch, sleep: async () => {} };
		return { fake, open: () => new GoogleDrive(tokenSource(tokens), transport) };
	}

	it.each([
		{ received: 2 * MB, failure: undefined },
		{ received: 2 * MB, failure: '503' },
		{ received: 0, failure: 'network' },
		{ received: 5 * MB + 1, failure: 'network' }
	] as const)('recovers at byte $received after $failure', async ({ received, failure }) => {
		const { fake, open } = drive();
		const provider = open();
		const data = bytes(5 * MB + 1);
		fake.interruptUpload = { received, failure };

		const result = await provider.put('packs/big.zip', data);

		const total = data.length;
		expect(fake.uploadRanges).toEqual([
			`bytes 0-${total - 1}/${total}`,
			...(failure ? [`bytes */${total}`] : []),
			...(received < total ? [`bytes ${received}-${total - 1}/${total}`] : [])
		]);
		expect(await provider.list('packs/')).toEqual([result]);
		expect(Buffer.compare(Buffer.from((await provider.get(result.path))!), Buffer.from(data))).toBe(
			0
		);
	});

	it('does not recreate an updated file when the upload session disappears after commit', async () => {
		const { fake, open } = drive();
		const provider = open();
		const data = bytes(5 * MB + 1);
		const path = 'packs/big.zip';
		await provider.put(path, bytes(3));
		fake.interruptUpload = { received: data.length, failure: 'expired' };

		await expect(provider.put(path, data)).rejects.toThrow('Uploading to Google Drive failed: 404');

		expect([...fake.nodes.values()].filter((node) => node.name === 'big.zip')).toHaveLength(1);
		expect((await provider.list('packs/'))[0].size).toBe(data.length);
	});

	it('refuses to combine Drive roots with different format markers', async () => {
		const { fake, open } = drive();
		const older = fake.root();
		const newer = fake.root();
		fake.create({ name: 'pixeldoll-sync.json', parents: [newer.id], bytes: text('newer') });
		fake.create({ name: 'pixeldoll-sync.json', parents: [older.id], bytes: text('older') });
		await expect(open().get('pixeldoll-sync.json')).rejects.toMatchObject({ code: 'update' });
	});

	it('tolerates duplicate names, preferring the newest for device files', async () => {
		const { fake, open } = drive();
		const root = fake.root();
		const devices = fake.create({
			name: 'devices',
			parents: [root.id],
			mimeType: 'application/vnd.google-apps.folder'
		});
		fake.create({ name: 'd.json', parents: [devices.id], bytes: text('old') });
		fake.create({ name: 'd.json', parents: [devices.id], bytes: text('new') });
		const objects = fake.create({
			name: 'objects',
			parents: [root.id],
			mimeType: 'application/vnd.google-apps.folder'
		});
		fake.create({ name: 'a.json.gz', parents: [objects.id], bytes: text('same') });
		fake.create({ name: 'a.json.gz', parents: [objects.id], bytes: text('same') });
		const provider = open();
		expect(await provider.get('devices/d.json')).toEqual(text('new'));
		const heads = await provider.list('devices/');
		expect(heads).toHaveLength(2);
		const older = heads.find(({ path }) => path !== 'devices/d.json')!;
		expect(await provider.get(older.path)).toEqual(text('old'));
		expect(await provider.list('objects/')).toHaveLength(1);
		expect(await provider.get('objects/a.json.gz')).toEqual(text('same'));
		await provider.put('devices/d.json', text('newest'));
		expect(await open().get('devices/d.json')).toEqual(text('newest'));
	});

	it.each(['trashed', 'deleted'])(
		'reports a root %s after use, then starts a fresh one',
		async (how) => {
			const { fake, open } = drive();
			const provider = open();
			await provider.put('objects/a.json.gz', bytes(3));
			const [root] = [...fake.nodes.values()].filter(
				(node) => node.appProperties.pixeldollSync === 'root'
			);
			if (how === 'trashed') fake.trash(root.id);
			else fake.remove(root.id);
			const error = await provider.list('objects/').catch((caught: unknown) => caught);
			expect(error).toBeInstanceOf(RootMissingError);
			expect(error).toBeInstanceOf(SyncError);
			expect(error).toMatchObject({ code: 'missing' });
			await provider.put('objects/b.json.gz', bytes(4));
			expect(await provider.get('objects/b.json.gz')).toEqual(bytes(4));
			expect(await provider.get('objects/a.json.gz')).toBeNull();
		}
	);

	it('creates a root when only a trashed one exists', async () => {
		const { fake, open } = drive();
		fake.trash(fake.root().id);
		const provider = open();
		expect(await provider.list('')).toEqual([]);
		await provider.put('pixeldoll-sync.json', text('{}'));
		expect(await provider.get('pixeldoll-sync.json')).toEqual(text('{}'));
	});

	it('retries a 403 rate limit', async () => {
		const { fake, open } = drive();
		fake.faults.push({ status: 403, reason: 'userRateLimitExceeded' });
		expect(await open().list('')).toEqual([]);
	});
});

describe('dropbox specifics', () => {
	function dropbox() {
		const fake = new DropboxFake();
		const provider = new Dropbox(tokenSource([]), { fetch: fake.fetch, sleep: async () => {} });
		return { fake, provider };
	}

	it('leaves a folder at the marker path and deletes known files', async () => {
		const { provider } = dropbox();
		const markerChild = 'pixeldoll-sync.json/notes.txt';
		const object = `objects/${'a'.repeat(64)}.json.gz`;
		await provider.put(markerChild, text('keep'));
		await provider.put(object, text('delete'));

		await provider.destroy();

		expect(await provider.get(markerChild)).toEqual(text('keep'));
		expect(await provider.get(object)).toBeNull();
	});

	it.each(['del', 'destroy'] as const)(
		'leaves a folder that replaced a file during %s',
		async (method) => {
			const { fake, provider } = dropbox();
			const path = `objects/${'a'.repeat(64)}.json.gz`;
			await provider.put(path, text('delete'));
			fake.beforeDelete = async () => {
				fake.files.delete(`/${path}`);
				await provider.put(`${path}/notes.txt`, text('keep'));
			};

			await (method === 'del' ? provider.del(path) : provider.destroy());

			expect(await provider.get(`${path}/notes.txt`)).toEqual(text('keep'));
		}
	);

	it('rejects deletion if the resolved file was moved and its revision changed', async () => {
		const { fake, provider } = dropbox();
		const path = 'objects/old.json.gz';
		const moved = 'objects/moved.json.gz';
		await provider.put(path, text('keep'));
		fake.beforeDelete = async () => {
			const file = fake.files.get(`/${path}`)!;
			fake.files.delete(`/${path}`);
			fake.files.set(`/${moved}`, { ...file, rev: 'fffffffff' });
			await provider.put(path, text('replacement'));
		};

		await expect(provider.del(path)).rejects.toMatchObject({ code: 'failed' });
		expect(await provider.get(moved)).toEqual(text('keep'));
		expect(await provider.get(path)).toEqual(text('replacement'));
	});

	it('continues after an append succeeded and its response was lost', async () => {
		const { fake, provider } = dropbox();
		fake.loseAppendResponse = true;
		const data = bytes(17 * MB + 1);

		const result = await provider.put('packs/big.zip', data);

		expect(fake.requests.filter((request) => request.includes('/append_v2?'))).toHaveLength(2);
		expect(Buffer.compare(Buffer.from((await provider.get(result.path))!), Buffer.from(data))).toBe(
			0
		);
	});

	it('finishes with an empty body when Dropbox confirms all bytes are staged', async () => {
		const { fake, provider } = dropbox();
		fake.finishWithoutCommit = true;
		const data = bytes(8 * MB + 1);

		const result = await provider.put('packs/big.zip', data);

		expect(fake.requests.filter((request) => request.includes('/finish?'))).toHaveLength(2);
		expect(Buffer.compare(Buffer.from((await provider.get(result.path))!), Buffer.from(data))).toBe(
			0
		);
	});

	it.each(['network', '503'] as const)(
		'confirms a committed upload after a %s finish error without replaying the commit',
		async (failure) => {
			const { fake, provider } = dropbox();
			fake.finishFault = { failure, committed: true };
			const data = bytes(8 * MB + 1);

			const path = 'packs/big.zip';
			const result = await provider.put(path, data);
			expect(result).toEqual({ path, size: data.length, etag: fake.files.get(`/${path}`)?.rev });
			expect(fake.requests.some((request) => request.endsWith('/files/get_metadata'))).toBe(true);
			expect(fake.requests.some((request) => request.includes('/download?'))).toBe(false);

			expect(fake.requests.filter((request) => request.includes('/finish?'))).toHaveLength(1);
			expect(
				Buffer.compare(Buffer.from((await provider.get('packs/big.zip'))!), Buffer.from(data))
			).toBe(0);
		}
	);
	it.each([
		{ failure: 'network', code: 'offline' },
		{ failure: '503', code: 'failed' }
	] as const)(
		'surfaces a $failure finish error when the remote bytes differ',
		async ({ failure, code }) => {
			const { fake, provider } = dropbox();
			const path = 'packs/big.zip';
			const data = bytes(8 * MB + 1);
			const previous = data.slice();
			previous[previous.length - 1] ^= 1;
			await provider.put(path, previous);
			fake.requests.length = 0;
			fake.finishFault = { failure, committed: false };

			await expect(provider.put(path, data)).rejects.toMatchObject({ code });

			expect(fake.requests.filter((request) => request.includes('/finish?'))).toHaveLength(1);
			expect(Buffer.compare(Buffer.from((await provider.get(path))!), Buffer.from(previous))).toBe(
				0
			);
		}
	);
});

describe('github team folder specifics', () => {
	it('pins listings and blob reads until the next conditional refresh', async () => {
		const { fake, repo, provider } = github({
			files: { 'pixeldoll-sync/devices/a.json': 'first', 'README.md': 'outside' }
		});
		await provider.refresh();
		const [first] = await provider.list('devices/');
		fake.commitFiles(repo, repo.defaultBranch, { 'pixeldoll-sync/devices/a.json': 'second' });
		expect(await provider.get('devices/a.json')).toEqual(text('first'));
		expect(await provider.list('devices/')).toEqual([first]);
		expect(await provider.list('')).toEqual([]);
		await provider.refresh();
		expect(await provider.get('devices/a.json')).toEqual(text('second'));

		fake.requests.length = 0;
		await provider.refresh();
		expect(await provider.list('devices/')).toHaveLength(1);
		expect(fake.requests).toHaveLength(1);
		expect(fake.requests[0].headers.get('if-none-match')).toBeTruthy();
	});

	it('publishes a large initial batch with one ref update and leaves other paths alone', async () => {
		const { fake, repo, api, provider } = github({ files: { 'README.md': 'outside' } });
		const changes = Array.from({ length: 300 }, (_, i) => ({
			path: `objects/${i}.json.gz`,
			bytes: text(String(i))
		}));
		await provider.commitBatch(changes);

		expect(await provider.list('objects/')).toHaveLength(300);
		expect(fake.requests.filter(({ path }) => path === '/graphql')).toHaveLength(1);
		expect(repo.commits.size).toBe(2);
		const { branch } = await api.getBranch(repo, repo.defaultBranch);
		const readme = await api.getTreePath(repo, branch.treeSha, 'README.md');
		expect(await api.getBlob(repo, readme!.sha)).toEqual(text('outside'));
		await expect(provider.destroy()).rejects.toThrow('Remove the pixeldoll-sync folder in GitHub');
		expect(await provider.list('objects/')).toHaveLength(300);
	});

	it.each([false, true])(
		'rebases other paths and protects the same path (after staging: %s)',
		async (late) => {
			const { fake, repo, provider } = github({
				files: { 'pixeldoll-sync/devices/a.json': 'original' }
			});
			await provider.refresh();
			const concurrent = () =>
				fake.commitFiles(repo, repo.defaultBranch, {
					'pixeldoll-sync/devices/b.json': 'teammate'
				});
			if (late) {
				fake.beforeRequest = ({ path }) => {
					if (path !== '/graphql') return;
					fake.beforeRequest = undefined;
					concurrent();
				};
			} else concurrent();
			const publish = () => provider.commitBatch([{ path: 'devices/a.json', bytes: text('mine') }]);
			if (late) {
				await expect(publish()).rejects.toThrow('GitHub did not confirm');
				await provider.refresh();
			}
			await publish();
			expect(await provider.get('devices/a.json')).toEqual(text('mine'));
			expect(await provider.get('devices/b.json')).toEqual(text('teammate'));

			await provider.refresh();
			const samePath = () =>
				fake.commitFiles(repo, repo.defaultBranch, {
					'pixeldoll-sync/devices/a.json': 'updated by teammate'
				});
			if (late) {
				fake.beforeRequest = ({ path }) => {
					if (path !== '/graphql') return;
					fake.beforeRequest = undefined;
					samePath();
				};
			} else samePath();
			await expect(
				provider.commitBatch([
					{ path: 'devices/a.json', bytes: text('another edit') },
					{ path: 'devices/c.json', bytes: text('part of the batch') }
				])
			).rejects.toMatchObject({
				code: 'failed',
				message: expect.stringContaining(late ? 'GitHub did not confirm' : 'devices/a.json')
			});
			await provider.refresh();
			expect(await provider.get('devices/a.json')).toEqual(text('updated by teammate'));
			expect(await provider.get('devices/c.json')).toBeNull();
		}
	);

	it.each(['protected', 'public', 'no push', 'uninitialized', 'changed visibility', 'occupied'])(
		'refuses mutations for a %s repository',
		async (mode) => {
			const { fake, repo, api } = github({
				protected: mode === 'protected',
				private: mode !== 'public',
				canPush: mode !== 'no push',
				files: mode === 'occupied' ? { 'pixeldoll-sync': 'not a folder' } : undefined
			});
			const provider = new GitHubProvider(api, { ...repo });
			if (mode === 'uninitialized') repo.branches.clear();
			if (mode === 'changed visibility') repo.private = false;
			await expect(provider.put('devices/a.json', text('a'))).rejects.toMatchObject({
				code: 'failed'
			});
			expect(fake.requests.every(({ method }) => method === 'GET')).toBe(true);
		}
	);
});
