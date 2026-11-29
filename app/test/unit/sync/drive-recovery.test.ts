import { expect, it } from 'vitest';
import { GoogleDrive, RootMissingError } from '../../../src/lib/sync/providers/google-drive.ts';
import { DriveFake } from './fakes/drive-fake.ts';

function drive() {
	const fake = new DriveFake();
	const open = (fetch = fake.fetch) =>
		new GoogleDrive(async () => 'test', { fetch, sleep: async () => {} });
	const named = (name: string) => [...fake.nodes.values()].filter((node) => node.name === name);
	return { fake, open, named };
}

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
