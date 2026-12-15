import { expect, it, vi } from 'vitest';
import { GoogleDrive, RootMissingError } from '../../../src/lib/sync/providers/google-drive.ts';
import { character, Device } from './devices.ts';
import { DriveFake, json } from './fakes/drive-fake.ts';

const large = new Uint8Array(5 * 1024 * 1024 + 1).fill(17);
const largePath = 'packs/big.zip';

function drive() {
	const fake = new DriveFake();
	const open = (fetch = fake.fetch) =>
		new GoogleDrive(async () => 'test', { fetch, sleep: async () => {} });
	const named = (name: string) => [...fake.nodes.values()].filter((node) => node.name === name);
	return { fake, open, named };
}

it('reserves file IDs in batches when publishing a library', async () => {
	const { fake, open, named } = drive();
	let reservations = 0;
	const provider = open(async (input, init) => {
		if (new URL(String(input)).pathname.endsWith('/generateIds')) reservations++;
		return fake.fetch(input, init);
	});
	for (let i = 0; i < 40; i++) await provider.put(`objects/${i}.json.gz`, Uint8Array.of(i));
	expect(reservations).toBe(2);
	expect(await open().list('objects/')).toHaveLength(40);
	expect(named('objects')).toHaveLength(1);
});

it('shares one item listing across cold reads and still finds a late item', async () => {
	const { fake, open } = drive();
	const writer = open();
	const paths = ['a', 'b', 'c'].map((letter) => `objects/${letter.repeat(64)}.json.gz`);
	await writer.put(paths[0]!, Uint8Array.of(1));
	await writer.put(paths[1]!, Uint8Array.of(2));
	const reader = open();
	fake.requests.length = 0;
	expect(await Promise.all(paths.slice(0, 2).map((path) => reader.get(path)))).toEqual([
		Uint8Array.of(1),
		Uint8Array.of(2)
	]);
	const objectQueries = fake.requests
		.map((request) => new URL(request.split(' ')[1]!).searchParams.get('q'))
		.filter((query) => query?.includes('mimeType !='));
	expect(objectQueries).toHaveLength(1);
	expect(objectQueries[0]).not.toContain('name =');

	await writer.put(paths[2]!, Uint8Array.of(3));
	expect(await reader.get(paths[2]!)).toEqual(Uint8Array.of(3));
});

it('falls back to a targeted item lookup when the prefetch is partial or unavailable', async () => {
	const { fake, open } = drive();
	const writer = open();
	const first = `objects/${'a'.repeat(64)}.json.gz`;
	const second = `objects/${'b'.repeat(64)}.json.gz`;
	await writer.put(first, Uint8Array.of(1));
	await writer.put(second, Uint8Array.of(2));
	fake.pageSize = 1;
	for (const fail of [false, true]) {
		const pages: (string | null)[] = [];
		const reader = open((input, init) => {
			const url = new URL(String(input));
			const query = url.searchParams.get('q');
			if (query?.includes('mimeType !=') && !query.startsWith('name =')) {
				pages.push(url.searchParams.get('pageToken'));
				if (fail) return Promise.resolve(json(400, {}));
			}
			return fake.fetch(input, init);
		});
		expect(await reader.get(second)).toEqual(Uint8Array.of(2));
		expect(pages).toEqual([null]);
	}
});

it('does not retry a rate-limited item prefetch through a second query', async () => {
	const { fake, open } = drive();
	const path = `objects/${'a'.repeat(64)}.json.gz`;
	await open().put(path, Uint8Array.of(1));
	const queries: string[] = [];
	const reader = open((input, init) => {
		const query = new URL(String(input)).searchParams.get('q');
		if (query?.includes('mimeType !=')) {
			queries.push(query);
			return Promise.resolve(json(429, {}));
		}
		return fake.fetch(input, init);
	});
	await expect(reader.get(path)).rejects.toMatchObject({ code: 'failed' });
	expect(queries).toHaveLength(4);
	expect(queries.every((query) => !query.startsWith('name ='))).toBe(true);
});

it.each(['network', 'server'] as const)(
	'commits folder and multipart creates once when their receipts are lost (%s)',
	async (failure) => {
		const { fake, open, named } = drive();
		const lost = new Set<string>();
		const provider = open(async (input, init) => {
			const url = new URL(String(input));
			const create =
				init?.method === 'POST' &&
				(typeof init.body === 'string' ? (JSON.parse(init.body).name as string) : url.pathname);
			const response = await fake.fetch(input, init);
			if (create && response.ok && !lost.has(create)) {
				lost.add(create);
				await response.body?.cancel();
				if (failure === 'network') throw new TypeError('Connection dropped');
				return new Response(null, { status: 503 });
			}
			return response;
		});
		const bytes = Uint8Array.of(1, 2, 3);
		const result = await provider.put('devices/a.json', bytes);

		expect(lost.size).toBe(3);
		expect(named('PixelDoll')).toHaveLength(1);
		expect(named('devices')).toHaveLength(1);
		expect(named('a.json')).toHaveLength(1);
		expect(await open().list('devices/')).toEqual([result]);
		expect(await open().get(result.path)).toEqual(bytes);
	}
);

it.each(['deleted', 'trashed'] as const)(
	'republishes to an accessible devices folder after the cached one is %s',
	async (how) => {
		const { fake, open, named } = drive();
		const provider = open();
		const path = 'devices/a.json';
		await provider.put(path, Uint8Array.of(1));
		const original = named('devices')[0];
		if (how === 'deleted') fake.remove(original.id);
		else fake.trash(original.id);

		const bytes = Uint8Array.of(2);
		const entry = await provider.put(path, bytes);
		const reader = open();
		expect(await reader.list('devices/')).toEqual([entry]);
		expect(await reader.get(path)).toEqual(bytes);
		expect(named('devices').filter((node) => !node.trashed)).toHaveLength(1);
	}
);

it('switches a cached listing to the folder recreated by another adapter', async () => {
	const { fake, open, named } = drive();
	const provider = open();
	await provider.put('devices/a.json', Uint8Array.of(1));
	fake.remove(named('devices')[0].id);
	const entry = await open().put('devices/b.json', Uint8Array.of(2));

	expect(await provider.list('devices/')).toEqual([entry]);
	fake.requests.length = 0;
	expect(await provider.list('devices/')).toEqual([entry]);
	expect(fake.requests).toHaveLength(1);

	await provider.del(entry.path);
	fake.requests.length = 0;
	expect(await provider.list('devices/')).toEqual([]);
	expect(fake.requests).toHaveLength(2);
});

it('re-resolves deleted ancestors when a create encounters a stale parent', async () => {
	const { fake, open, named } = drive();
	const provider = open();
	await provider.put('revs/rig-x/a.json.gz', Uint8Array.of(1));
	fake.remove(named('revs')[0].id);

	const bytes = Uint8Array.of(2);
	const path = 'revs/rig-x/b.json.gz';
	await provider.put(path, bytes);
	expect(await open().get(path)).toEqual(bytes);
	expect(named('revs')).toHaveLength(1);
	expect(named('rig-x')).toHaveLength(1);
});

it('asks before putting a file after the cached root was deleted', async () => {
	const { fake, open, named } = drive();
	const provider = open();
	await provider.put('devices/a.json', Uint8Array.of(1));
	fake.remove(named('PixelDoll')[0].id);

	await expect(provider.put('devices/a.json', Uint8Array.of(2))).rejects.toBeInstanceOf(
		RootMissingError
	);
	expect(named('PixelDoll')).toHaveLength(0);
});

it.each([0, large.length])(
	'recovers a create when its session expires after %i bytes',
	async (received) => {
		const { fake, open, named } = drive();
		const ids: string[] = [];
		const provider = open(async (input, init) => {
			if (
				init?.method === 'POST' &&
				new URL(String(input)).searchParams.get('uploadType') === 'resumable'
			)
				ids.push(JSON.parse(String(init.body)).id);
			return fake.fetch(input, init);
		});
		fake.interruptUpload = { received, failure: 'expired' };

		const entry = await provider.put(largePath, large);

		expect(ids).toHaveLength(received ? 1 : 2);
		expect(ids[0]).toBeTruthy();
		expect(new Set(ids)).toEqual(new Set([named('big.zip')[0].id]));
		expect(named('big.zip')).toHaveLength(1);
		expect(fake.requests.some((request) => request.includes('/files/' + ids[0] + '?fields='))).toBe(
			true
		);
		expect(await open().list('packs/')).toEqual([entry]);
	}
);

it('recovers when an expired session committed before its generated ID appears in a lookup', async () => {
	const { fake, open, named } = drive();
	let starts = 0;
	let hidden = false;
	const provider = open(async (input, init) => {
		const url = new URL(String(input));
		if (init?.method === 'POST' && url.searchParams.get('uploadType') === 'resumable') starts++;
		if (
			!hidden &&
			init?.method === undefined &&
			url.searchParams.get('fields')?.includes('sha256Checksum')
		) {
			hidden = true;
			return json(404, {});
		}
		return fake.fetch(input, init);
	});
	fake.interruptUpload = { received: large.length, failure: 'expired' };

	expect(await provider.put(largePath, large)).toMatchObject({ size: large.length });
	expect(hidden).toBe(true);
	expect(starts).toBe(2);
	expect(named('big.zip')).toHaveLength(1);
});

it('rejects an expired create receipt for different bytes at the same ID, name, and size', async () => {
	const { fake, open, named } = drive();
	const provider = open((input, init) => {
		if (
			init?.method === undefined &&
			new URL(String(input)).searchParams.get('fields')?.includes('sha256Checksum')
		) {
			named('big.zip')[0].bytes = new Uint8Array(large.length);
		}
		return fake.fetch(input, init);
	});
	fake.interruptUpload = { received: large.length, failure: 'expired' };

	await expect(provider.put(largePath, large)).rejects.toThrow(
		'The Google Drive file did not match the upload.'
	);
	expect(named('big.zip')).toHaveLength(1);
});

it('checks the downloaded content if the committed file has no SHA-256 metadata', async () => {
	const { fake, open, named } = drive();
	const provider = open(async (input, init) => {
		const response = await fake.fetch(input, init);
		if (!new URL(String(input)).searchParams.get('fields')?.includes('sha256Checksum'))
			return response;
		const metadata = await response.json();
		delete metadata.sha256Checksum;
		return json(response.status, metadata);
	});
	fake.interruptUpload = { received: large.length, failure: 'expired' };

	expect(await provider.put(largePath, large)).toMatchObject({ size: large.length });
	expect(fake.requests).toContain(
		`GET https://www.googleapis.com/drive/v3/files/${named('big.zip')[0].id}?alt=media`
	);
});

it('confirms a committed create when its media response and status probe both fail', async () => {
	const { fake, open, named } = drive();
	const provider = open((input, init) => {
		const range = new Headers(init?.headers).get('content-range');
		if (range?.startsWith('bytes */')) return Promise.resolve(json(503, {}));
		return fake.fetch(input, init);
	});
	fake.interruptUpload = { received: large.length, failure: 'network' };

	expect(await provider.put(largePath, large)).toMatchObject({ size: large.length });
	expect(fake.uploadRanges).toHaveLength(1);
	expect(named('big.zip')).toHaveLength(1);
});

it('bounds recovery when every session expires before committing', async () => {
	const { fake, open, named } = drive();
	const ids: string[] = [];
	const provider = open(async (input, init) => {
		if (
			init?.method === 'POST' &&
			new URL(String(input)).searchParams.get('uploadType') === 'resumable'
		) {
			ids.push(JSON.parse(String(init.body)).id);
			fake.interruptUpload = { received: 0, failure: 'expired' };
		}
		return fake.fetch(input, init);
	});

	await expect(provider.put(largePath, large)).rejects.toMatchObject({ code: 'failed' });
	expect(ids).toHaveLength(2);
	expect(ids[0]).toBeTruthy();
	expect(ids[1]).toBe(ids[0]);
	expect(named('big.zip')).toHaveLength(0);
});

it.each([
	'https://example.com/upload/drive/v3/files?upload_id=1',
	'http://www.googleapis.com/upload/drive/v3/files?upload_id=1',
	'https://www.googleapis.com/drive/v3/files?upload_id=1',
	'https://www.googleapis.com/upload/drive/v3/files'
])('rejects the unexpected session URL %s before making a PUT', async (location) => {
	const { fake, open } = drive();
	const writes: string[] = [];
	const provider = open(async (input, init) => {
		if (init?.method === 'PUT') writes.push(String(input));
		if (
			init?.method === 'POST' &&
			new URL(String(input)).searchParams.get('uploadType') === 'resumable'
		)
			return new Response(null, { headers: { location } });
		return fake.fetch(input, init);
	});

	await expect(provider.put(largePath, large)).rejects.toMatchObject({ code: 'failed' });
	expect(writes).toEqual([]);
});

it('writes through acknowledged folders even if Drive search still hides them', async () => {
	const { fake, open, named } = drive();
	let indexReady = false;
	const provider = open(async (input, init) => {
		const query = new URL(String(input)).searchParams.get('q');
		if (
			!indexReady &&
			(query?.startsWith('appProperties has') || query?.startsWith("name = 'devices' and"))
		)
			return json(200, { files: [] });
		return fake.fetch(input, init);
	});

	await provider.put('devices/a.json', Uint8Array.of(1));
	await provider.put('devices/b.json', Uint8Array.of(2));
	const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5 * 60_000);
	try {
		expect(await provider.list('devices/')).toHaveLength(2);
	} finally {
		now.mockRestore();
	}
	expect(named('PixelDoll')).toHaveLength(1);
	expect(named('devices')).toHaveLength(1);
	indexReady = true;
	const fresh = open();
	expect(await fresh.get('devices/a.json')).toEqual(Uint8Array.of(1));
	expect(await fresh.get('devices/b.json')).toEqual(Uint8Array.of(2));
});

it('writes to the older visible root when search still hides a competing acknowledged root', async () => {
	const { fake, open, named } = drive();
	const older = fake.root();
	const provider = open(async (input, init) => {
		if (new URL(String(input)).searchParams.get('q')?.startsWith('appProperties has'))
			return json(200, { files: named('PixelDoll').length < 2 ? [] : [older] });
		return fake.fetch(input, init);
	});
	await provider.put('devices/a.json', Uint8Array.of(1));
	expect(named('PixelDoll')).toHaveLength(2);
	expect(named('devices')[0].parents).toEqual([older.id]);
	expect(await open().get('devices/a.json')).toEqual(Uint8Array.of(1));
});

it('requires recovery confirmation when either known split root is trashed', async () => {
	const { fake, open, named } = drive();
	const provider = open();
	await provider.put('devices/a.json', Uint8Array.of(1));
	const alternate = fake.root();
	const devices = fake.create({
		name: 'devices',
		parents: [alternate.id],
		mimeType: 'application/vnd.google-apps.folder'
	});
	fake.create({ name: 'b.json', parents: [devices.id], bytes: Uint8Array.of(2) });
	const fresh = open();
	expect(await fresh.list('devices/')).toHaveLength(2);
	fake.trash(alternate.id);
	const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5 * 60_000);
	try {
		await expect(fresh.list('devices/')).rejects.toBeInstanceOf(RootMissingError);
		expect(named('a.json')).toHaveLength(1);
	} finally {
		now.mockRestore();
	}
});

it('recovers both libraries after split Drive roots become visible', async () => {
	const { fake, open, named } = drive();
	let isolate = true;
	const connect = () => {
		let ownRoot: string | undefined;
		return open(async (input, init) => {
			const url = new URL(String(input));
			if (
				isolate &&
				init?.method === undefined &&
				url.searchParams.get('q')?.startsWith('appProperties has')
			) {
				// Both devices can see their own folder immediately while the index catches up.
				return json(200, { files: ownRoot ? [{ id: ownRoot }] : [] });
			}
			const response = await fake.fetch(input, init);
			if (init?.method === 'POST' && typeof init.body === 'string') {
				const metadata = JSON.parse(init.body);
				if (metadata.appProperties?.pixeldollSync === 'root') ownRoot = metadata.id;
			}
			return response;
		});
	};
	const left = new Device(connect());
	const right = new Device(connect());
	const first = await character(left, 'First library');
	const second = await character(right, 'Second library');
	left.library.save('rig-first', first);
	right.library.save('rig-second', second);
	expect(await Promise.all([left.sync(), right.sync()])).toEqual(['synced', 'synced']);

	expect(named('PixelDoll')).toHaveLength(2);
	expect(await left.remote.list('devices/')).toHaveLength(1);
	expect(await right.remote.list('devices/')).toHaveLength(1);
	left.library.remove('rig-first');
	expect(await left.sync()).toBe('synced');
	isolate = false;
	const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5 * 60_000);
	try {
		const fresh = new Device(open());
		const originalHeads = await fresh.remote.list('devices/');
		expect(originalHeads).toHaveLength(2);
		for (const device of [fresh, left, right]) {
			expect(await device.sync()).toBe('synced');
			expect(device.library.records).toEqual(new Map([['rig-second', second]]));
			for (const hash of device.library.refs(second))
				expect(device.library.blobs.get(hash)).toEqual(right.library.blobs.get(hash));
		}
		const edited = await character(left, 'Edited from the other root');
		left.library.save('rig-second', edited);
		expect(await left.sync()).toBe('synced');
		right.remote = open();
		right.reload();
		expect(await right.sync()).toBe('synced');
		expect(right.library.get('rig-second')).toEqual(edited);
		const history = await right.engine.history('rig-second');
		expect(history).toHaveLength(2);
		expect(await right.engine.restore('rig-second', history[1].id)).toBe(true);
		expect(right.library.get('rig-second')).toEqual(second);
		expect(await right.remote.list('devices/')).toEqual(
			expect.arrayContaining(originalHeads.map(({ path }) => expect.objectContaining({ path })))
		);
		expect(named('PixelDoll')).toHaveLength(2);
	} finally {
		now.mockRestore();
	}
});

it('reads all concurrent devices folders under one root and updates heads in place', async () => {
	const { fake, open, named } = drive();
	await open().put('pixeldoll-sync.json', Uint8Array.of(1));
	let isolate = true;
	const connect = () => {
		let ownFolder: string | undefined;
		return open(async (input, init) => {
			const url = new URL(String(input));
			if (isolate && url.searchParams.get('q')?.startsWith("name = 'devices' and"))
				return json(200, { files: ownFolder ? [{ id: ownFolder }] : [] });
			const response = await fake.fetch(input, init);
			if (init?.method === 'POST' && typeof init.body === 'string') {
				const metadata = JSON.parse(init.body);
				if (metadata.name === 'devices') ownFolder = metadata.id;
			}
			return response;
		});
	};
	const left = connect();
	const right = connect();
	await Promise.all([
		left.put('devices/a.json', Uint8Array.of(1)),
		right.put('devices/b.json', Uint8Array.of(2))
	]);
	expect(named('PixelDoll')).toHaveLength(1);
	expect(named('devices')).toHaveLength(2);
	isolate = false;
	const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5 * 60_000);
	try {
		await left.put('devices/a.json', Uint8Array.of(3));
		for (const adapter of [right, open()]) {
			expect((await adapter.list('devices/')).map(({ path }) => path).sort()).toEqual([
				'devices/a.json',
				'devices/b.json'
			]);
			expect(await adapter.get('devices/a.json')).toEqual(Uint8Array.of(3));
		}
		expect(named('a.json')).toHaveLength(1);
		expect(named('b.json')).toHaveLength(1);
	} finally {
		now.mockRestore();
	}
});

it('recovers both revisions from divergent copies of one device heads file', async () => {
	const { fake, open, named } = drive();
	const first = new Device(open());
	const second = new Device(open());
	const one = await character(first, 'Before the split');
	const two = await character(second, 'After the split');
	first.library.save('rig-first', one);
	expect(await first.sync()).toBe('synced');
	second.library.save('rig-second', two);
	expect(await second.sync()).toBe('synced');
	const firstPath = (await first.remote.list('devices/'))[0].path;
	const head = named(firstPath.split('/')[1])[0];
	const original = JSON.parse(new TextDecoder().decode(head.bytes));
	const later = [...fake.nodes.values()].find(
		(node) => node.id !== head.id && node.parents[0] === head.parents[0]
	)!;
	later.name = head.name;
	const latest = JSON.parse(new TextDecoder().decode(later.bytes));
	later.bytes = new TextEncoder().encode(JSON.stringify({ ...latest, device: original.device }));

	const fresh = new Device(open());
	expect(await fresh.sync()).toBe('synced');
	expect(fresh.library.records).toEqual(
		new Map([
			['rig-first', one],
			['rig-second', two]
		])
	);
	const reader = open();
	const alias = (await reader.list('devices/')).find(({ path }) => path.split('/').length === 3)!;
	const id = alias.path.split('/').at(-1)!;
	const node = fake.nodes.get(id)!;
	const parents = [...node.parents];
	const reloaded = open();
	expect(await reloaded.get(alias.path)).toEqual(node.bytes);
	node.parents = [fake.root().id];
	expect(await open().get(alias.path)).toBeNull();
	node.parents = parents;
	node.name = 'unrelated.json';
	expect(await open().get(alias.path)).toBeNull();
	fake.nodes.delete(id);
	fake.trash(fake.nodes.get(parents[0]!)!.parents[0]!);
	await expect(reader.get(alias.path)).rejects.toBeInstanceOf(RootMissingError);
});
