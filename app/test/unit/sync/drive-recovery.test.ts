import { expect, it, vi } from 'vitest';
import { GoogleDrive, RootMissingError } from '../../../src/lib/sync/providers/google-drive.ts';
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
	expect(named('PixelDoll')).toHaveLength(1);
	expect(named('devices')).toHaveLength(1);
	indexReady = true;
	const fresh = open();
	expect(await fresh.get('devices/a.json')).toEqual(Uint8Array.of(1));
	expect(await fresh.get('devices/b.json')).toEqual(Uint8Array.of(2));
});

it('stops a split Drive root after both roots become visible', async () => {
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
	const left = connect();
	const right = connect();
	await Promise.all([
		left.put('devices/a.json', Uint8Array.of(1)),
		right.put('devices/b.json', Uint8Array.of(2))
	]);

	expect(named('PixelDoll')).toHaveLength(2);
	expect(await left.list('devices/')).toEqual([
		expect.objectContaining({ path: 'devices/a.json' })
	]);
	expect(await right.list('devices/')).toEqual([
		expect.objectContaining({ path: 'devices/b.json' })
	]);
	isolate = false;
	const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5 * 60_000);
	try {
		const results = await Promise.allSettled([left.list('devices/'), right.list('devices/')]);
		expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
		expect(results).toContainEqual({
			status: 'rejected',
			reason: expect.objectContaining({ message: expect.stringContaining('Download both folders') })
		});
		const split = results[0].status === 'rejected' ? left : right;
		await expect(split.put('devices/late.json', Uint8Array.of(3))).rejects.toThrow(
			'Download both folders'
		);
		expect(await open().list('devices/')).toHaveLength(1);
		expect(named('PixelDoll')).toHaveLength(2);
	} finally {
		now.mockRestore();
	}
});

it('pauses sync once concurrent devices folders under one root become visible', async () => {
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
		await expect(left.put('devices/a.json', Uint8Array.of(3))).rejects.toThrow('duplicate');
		await expect(right.list('devices/')).rejects.toThrow('duplicate');
		await expect(open().list('devices/')).rejects.toThrow('duplicate');
		expect(named('a.json')).toHaveLength(1);
		expect(named('b.json')).toHaveLength(1);
	} finally {
		now.mockRestore();
	}
});
