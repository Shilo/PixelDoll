// The research's twelve sync scenarios and its robustness cases, against the simulated cloud folder.
import { describe, expect, it, vi } from 'vitest';
import { Engine, type Rev } from '../../../src/lib/sync/core/engine.ts';
import {
	AMBIGUOUS_SYNC_FOLDERS,
	CONFLICTING_SYNC_FILES,
	NOT_A_SYNC_FOLDER,
	readDownloadedFolder
} from '../../../src/lib/sync/downloaded-folder.ts';
import { GitHubApi } from '../../../src/lib/sync/providers/github-api.ts';
import { GitHubProvider } from '../../../src/lib/sync/providers/github.ts';
import { SimProvider } from '../../../src/lib/sync/providers/sim.ts';
import { zip } from '../../../src/lib/store/zip.ts';
import { character, Device, type Character } from './devices.ts';
import { GitHubFake } from './fakes/github-fake.ts';

const C = 'rig-c1';
const D = 'rig-c2';
async function pair() {
	const remote = new SimProvider();
	const desktop = new Device(remote),
		phone = new Device(remote);
	desktop.library.save(C, await character(desktop, 'Knight'));
	expect(await desktop.sync()).toBe('synced');
	expect(await phone.sync()).toBe('synced');
	return { remote, desktop, phone };
}
const edit = (device: Device, change: (c: Character) => void) => {
	const body = device.library.get(C);
	change(body);
	device.library.save(C, body);
};
const item = (c: Character, id: string) => c.manifest.items.find((i) => i.id === id)!;

describe('sync engine', () => {
	it('refuses a stale restoration when a peer recovers first or a delete changes during the download', async () => {
		const { desktop, phone } = await pair();
		desktop.library.remove(C);
		expect(await desktop.sync()).toBe('synced');
		expect(await phone.sync()).toBe('synced');
		const review = (await desktop.engine.recoveryVersions(C, 0))!;
		const version = review.versions[0].id;
		const action = { kind: 'character' } as const;
		const read = desktop.library.blob.bind(desktop.library);
		const guard = vi.spyOn(desktop.library, 'blob').mockImplementationOnce(async (hash) => {
			desktop.library.remove(C);
			return read(hash);
		});
		expect(await desktop.engine.recover(C, review.head, version, action)).toBe('stale');
		guard.mockRestore();
		expect(desktop.library.get(C)).toBeUndefined();
		expect(await phone.engine.recover(C, review.head, version, action)).toBe('restored');
		expect(await phone.sync()).toBe('synced');
		expect(await desktop.engine.recover(C, review.head, version, action)).toBe('stale');
	});

	it('refuses recovery when a listed device becomes unreadable during the download', async () => {
		const { remote, desktop, phone } = await pair();
		desktop.library.remove(C);
		expect(await desktop.sync()).toBe('synced');
		expect(await phone.sync()).toBe('synced');
		const review = (await phone.engine.recoveryVersions(C, 0))!;
		const path = 'devices/' + 'f'.repeat(32) + '.json';
		const read = phone.library.blob.bind(phone.library);
		vi.spyOn(phone.library, 'blob').mockImplementationOnce(async (hash) => {
			await remote.put(path, new TextEncoder().encode('{}'));
			return read(hash);
		});
		const get = remote.get.bind(remote);
		const delayed = vi.spyOn(remote, 'get').mockImplementation((key) => {
			return key === path ? Promise.resolve(null) : get(key);
		});
		expect(
			await phone.engine.recover(C, review.head, review.versions[0].id, { kind: 'character' })
		).toBe('stale');
		expect(phone.library.get(C)).toBeUndefined();
		delayed.mockRestore();
	});

	it('refuses recovery when the reviewed character loses a known device head', async () => {
		const { remote, desktop, phone } = await pair();
		desktop.library.remove(C);
		expect(await desktop.sync()).toBe('synced');
		expect(await phone.sync()).toBe('synced');
		const review = (await phone.engine.recoveryVersions(C, 0))!;
		const state = (await desktop.store.get<{ device: string }>('kv', `state:${desktop.account}`))!;
		const path = `devices/${state.device}.json`;
		await remote.put(path, new TextEncoder().encode('{"format":"pixeldoll-sync/1","heads":null}'));
		expect(await phone.sync()).toBe('synced');
		const list = remote.list.bind(remote);
		const delayed = vi.spyOn(remote, 'list').mockImplementation(async (prefix) => {
			return (await list(prefix)).filter((entry) => entry.path !== path);
		});
		expect(
			await phone.engine.recover(C, review.head, review.versions[0].id, { kind: 'character' })
		).toBe('stale');
		expect(phone.library.get(C)).toBeUndefined();
		remote.files.delete(path);
		expect(
			await phone.engine.recover(C, review.head, review.versions[0].id, { kind: 'character' })
		).toBe('restored');
		delayed.mockRestore();
	});

	it('refuses a malformed target head from a device that was never cached', async () => {
		const { remote, desktop, phone } = await pair();
		desktop.library.remove(C);
		expect(await desktop.sync()).toBe('synced');
		expect(await phone.sync()).toBe('synced');
		const review = (await phone.engine.recoveryVersions(C, 0))!;
		await remote.put(
			'devices/' + 'f'.repeat(32) + '.json',
			new TextEncoder().encode(
				JSON.stringify({ format: 'pixeldoll-sync/1', heads: { [C]: 'bad' } })
			)
		);
		expect(
			await phone.engine.recover(C, review.head, review.versions[0].id, { kind: 'character' })
		).toBe('stale');
		expect(phone.library.get(C)).toBeUndefined();
	});

	it('keeps competing revivals as complete versions instead of combining their items', async () => {
		const { desktop, phone } = await pair();
		edit(desktop, (value) => {
			value.manifest.name = 'Alternate';
			value.manifest.items = value.manifest.items.slice(1);
		});
		expect(await desktop.sync()).toBe('synced');
		desktop.library.remove(C);
		expect(await desktop.sync()).toBe('synced');
		expect(await phone.sync()).toBe('synced');
		const review = (await desktop.engine.recoveryVersions(C, 0))!;
		for (const [device, version] of [
			[desktop, review.versions[0]],
			[phone, review.versions[1]]
		] as const) {
			expect(await device.engine.recover(C, review.head, version.id, { kind: 'character' })).toBe(
				'restored'
			);
		}
		expect(await desktop.sync()).toBe('synced');
		expect(await phone.sync()).toBe('conflict');
		const [note] = (await phone.engine.conflicts()).get(C)!;
		expect(note.path).toEqual([]);
		expect([note.a, note.b]).toEqual(
			expect.arrayContaining(review.versions.map(({ body }) => body))
		);
	});

	it('keeps a copy idempotent and never revives its deleted original', async () => {
		const { desktop, phone } = await pair();
		desktop.library.remove(C);
		expect(await desktop.sync()).toBe('synced');
		expect(await phone.sync()).toBe('synced');
		const versions = (await phone.engine.recoveryVersions(C, 0))!;
		const copy = { kind: 'copy' as const, apply: (body: unknown) => body };
		expect(await phone.engine.recover(C, versions.head, versions.versions[0].id, copy)).toBe(
			'restored'
		);
		expect(await phone.engine.recover(C, versions.head, versions.versions[0].id, copy)).toBe(
			'alreadyCopied'
		);
		expect(await phone.sync()).toBe('synced');
		expect(await desktop.sync()).toBe('synced');
		expect(desktop.library.get(C)).toBeUndefined();
		expect(desktop.library.records.size).toBe(1);
	});

	it('keeps a deleted character absent when artwork is unavailable or the destination is read-only', async () => {
		const { remote, desktop } = await pair();
		desktop.library.remove(C);
		expect(await desktop.sync()).toBe('synced');
		const clean = new Device(remote);
		expect(await clean.sync()).toBe('synced');
		const review = (await clean.engine.recoveryVersions(C, 0))!;
		const before = review.versions[0].id;
		const action = { kind: 'character' } as const;
		const reader = new Engine(clean.store, remote, clean.library, {
			account: clean.account,
			writes: false
		});
		expect(await reader.recover(C, review.head, before, action)).toBe('stale');
		for (const path of remote.files.keys()) if (path.endsWith('.zip')) remote.files.delete(path);
		expect(await clean.engine.recover(C, review.head, before, action)).toBe('unavailable');
		expect(clean.library.get(C)).toBeUndefined();
		expect(clean.library.blobs.size).toBe(0);
	});

	it('warns about an unreadable retired device without hiding independently verified history', async () => {
		const { remote, desktop } = await pair();
		desktop.library.remove(C);
		expect(await desktop.sync()).toBe('synced');
		await remote.put('devices/' + 'f'.repeat(32) + '.json', new TextEncoder().encode('{'));
		await remote.put('devices/' + 'e'.repeat(32) + '.json', new TextEncoder().encode('{}'));
		const clean = new Device(remote);
		expect(await clean.sync()).toBe('synced');
		const catalog = await clean.engine.recoveryRecords();
		expect(catalog.incomplete).toBe(true);
		expect(catalog.records.map(({ record }) => record)).toEqual([C]);
		const versions = (await clean.engine.recoveryVersions(C, 0))!;
		expect(versions.incomplete).toBe(true);
		expect(
			await clean.engine.recover(C, versions.head, versions.versions[0].id, {
				kind: 'character'
			})
		).toBe('restored');
	});

	it('reports completed uploads without counting a failed write or carrying progress into the retry', async () => {
		const remote = new SimProvider();
		const device = new Device(remote);
		const uploaded = vi.fn();
		const engine = new Engine(device.store, remote, device.library, {
			onTransfer: (direction, count) => {
				if (direction === 'uploaded') uploaded(count);
			}
		});
		device.library.save(C, await character(device, 'Knight'));
		const put = remote.put.bind(remote);
		const writes = vi.spyOn(remote, 'put').mockImplementation(async (path, bytes) => {
			if (path.startsWith('packs/')) throw new Error('Upload interrupted');
			return put(path, bytes);
		});
		expect(await engine.sync()).toBe('failed');
		expect(uploaded.mock.calls).toEqual([[1]]);
		writes.mockRestore();
		uploaded.mockClear();
		expect(await engine.sync()).toBe('synced');
		expect(uploaded.mock.calls[0]).toEqual([1]);
		expect(uploaded.mock.calls.at(-1)?.[0]).toBe(uploaded.mock.calls.length);
	});

	it('does not save an old device snapshot when reading the current one fails', async () => {
		const { desktop } = await pair();
		const put = vi.spyOn(desktop.store, 'put');
		vi.spyOn(desktop.store, 'get').mockRejectedValueOnce(
			new Error('Could not read device metadata')
		);
		expect(await desktop.sync()).toBe('failed');
		expect(put).not.toHaveBeenCalled();
		expect(await desktop.sync()).toBe('synced');
	});

	it('T1 downloads a new character with identical artwork', async () => {
		const { desktop, phone } = await pair();
		expect(phone.library.get(C)).toEqual(desktop.library.get(C));
		for (const hash of desktop.library.refs(desktop.library.get(C)))
			expect(phone.library.blobs.get(hash)).toEqual(desktop.library.blobs.get(hash));
	});

	it('restores items in order and verifies artwork in bounded batches from one pack', async () => {
		const remote = new SimProvider();
		const writer = new Device(remote);
		const reader = new Device(remote);
		const body = await character(
			writer,
			'Knight',
			Array.from({ length: 15 }, (_, index) => `item-${index}`)
		);
		writer.library.save(C, body);
		expect(await writer.sync()).toBe('synced');
		const get = remote.get.bind(remote);
		let active = 0;
		let peak = 0;
		const reads = vi.spyOn(remote, 'get').mockImplementation(async (path) => {
			if (!path.startsWith('objects/')) return get(path);
			peak = Math.max(peak, ++active);
			try {
				await new Promise<void>((resolve) => setTimeout(resolve, 0));
				return await get(path);
			} finally {
				active--;
			}
		});
		const verify = reader.library.verify.bind(reader.library);
		let verifying = 0;
		let peakVerification = 0;
		vi.spyOn(reader.library, 'verify').mockImplementation(async (hash, bytes) => {
			peakVerification = Math.max(peakVerification, ++verifying);
			try {
				return await verify(hash, bytes);
			} finally {
				verifying--;
			}
		});
		const onTransfer = vi.fn();
		const engine = new Engine(reader.store, remote, reader.library, { onTransfer });
		expect(await engine.sync()).toBe('synced');
		expect(reader.library.get(C)).toEqual(body);
		expect(peak).toBe(6);
		expect(peakVerification).toBe(4);
		expect(
			reads.mock.calls.filter(([path]) => path.startsWith('packs/') && path.endsWith('.zip'))
		).toHaveLength(1);
		expect(onTransfer.mock.calls.filter(([direction]) => direction === 'downloaded')).toEqual(
			body.manifest.items.map((_, index) => ['downloaded', index + 1])
		);
	});

	it.each([false, true])(
		'handles independent histories with different content: %s',
		async (different) => {
			const remote = new SimProvider();
			const desktop = new Device(remote);
			const browser = new Device(remote);
			const a = await character(desktop, 'Knight');
			const b = await character(browser, 'Knight');
			desktop.library.save(C, a);
			if (different) {
				b.manifest.name = 'Guard';
				item(b, 'boots').color = 'red';
			}
			browser.library.save(C, b);
			expect(await desktop.sync()).toBe('synced');
			const status = different ? 'conflict' : 'synced';
			expect(await browser.sync()).toBe(status);
			expect(await desktop.sync()).toBe(status);
			const notes = (await desktop.engine.conflicts()).get(C) ?? [];
			expect(notes).toEqual((await browser.engine.conflicts()).get(C) ?? []);
			expect(desktop.library.get(C)).toEqual(browser.library.get(C));
			if (!different) {
				expect(notes).toEqual([]);
				expect(browser.library.get(C)).toEqual(a);
				return;
			}
			expect(notes).toHaveLength(1);
			expect(notes[0].path).toEqual([]);
			expect([notes[0].a, notes[0].b]).toEqual(expect.arrayContaining([a, b]));
			expect(browser.library.get(C)).toEqual(notes[0].a);
		}
	);

	it('T2 brings an edit from the phone to the desktop', async () => {
		const { desktop, phone } = await pair();
		edit(phone, (c) => (item(c, 'boots').color = 'red'));
		await phone.sync();
		await desktop.sync();
		expect(item(desktop.library.get(C), 'boots').color).toBe('red');
	});

	it('T3 merges edits to different items without a conflict', async () => {
		const { desktop, phone } = await pair();
		edit(desktop, (c) => (item(c, 'helmet').color = 'gold'));
		edit(phone, (c) => (item(c, 'boots').color = 'red'));
		await desktop.sync();
		expect(await phone.sync()).toBe('synced');
		expect(await desktop.sync()).toBe('synced');
		for (const device of [desktop, phone]) {
			expect(item(device.library.get(C), 'helmet').color).toBe('gold');
			expect(item(device.library.get(C), 'boots').color).toBe('red');
		}
	});

	it('keeps both complete versions when their synthesized artwork bindings fail validation', async () => {
		const { desktop, phone } = await pair();
		edit(desktop, (c) => (c.manifest.name = 'Edited on desktop'));
		edit(phone, (c) => (item(c, 'boots').color = 'red'));
		const desktopBody = desktop.library.get(C);
		const phoneBody = phone.library.get(C);
		const checkMergeArtwork = vi.fn(
			async (body: Character, load: () => Promise<Map<string, Uint8Array>>) => {
				const artwork = await load();
				expect([...artwork.keys()]).toEqual([...new Set(phone.library.refs(body))]);
				return false;
			}
		);
		Object.assign(phone.library, { checkMergeArtwork });
		expect(await desktop.sync()).toBe('synced');
		expect(await phone.sync()).toBe('conflict');
		expect(checkMergeArtwork).toHaveBeenCalledTimes(1);
		const [note] = (await phone.engine.conflicts()).get(C)!;
		expect(note.path).toEqual([]);
		expect([note.a, note.b]).toEqual(expect.arrayContaining([desktopBody, phoneBody]));
	});

	it('T4 keeps both versions of one item, converges, and syncs the resolution', async () => {
		const { desktop, phone } = await pair();
		const gold = await desktop.library.art('gold helmet');
		const crown = await phone.library.art('crown helmet');
		edit(desktop, (c) => Object.assign(item(c, 'helmet'), { color: 'gold', cells: [gold] }));
		edit(phone, (c) => Object.assign(item(c, 'helmet'), { name: 'Crown', cells: [crown] }));
		await desktop.sync();
		expect(await phone.sync()).toBe('conflict');
		expect(await desktop.sync()).toBe('conflict');
		expect(desktop.library.get(C)).toEqual(phone.library.get(C));
		const [note] = (await desktop.engine.conflicts()).get(C)!;
		expect(note.path).toEqual(['manifest', 'items', 'helmet']);
		const values = [note.a, note.b].map((v) => JSON.stringify(v));
		expect(values.some((v) => v.includes('gold'))).toBe(true);
		expect(values.some((v) => v.includes('Crown'))).toBe(true);
		const working = desktop.library.get(C);
		const invalid = { ...working, manifest: { ...working.manifest, items: 'invalid' } };
		expect(await desktop.engine.resolve(C, note, 'other', () => invalid)).toBe(false);
		expect(desktop.library.get(C)).toEqual(working);
		expect((await desktop.engine.conflicts()).get(C)).toEqual([note]);
		const slots = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
		Object.assign(desktop.library, { checkOutfitSlots: slots });
		expect(await desktop.engine.resolve(C, note, 'other')).toBe(false);
		expect(desktop.library.get(C)).toEqual(working);
		expect((await desktop.engine.conflicts()).get(C)).toEqual([note]);
		expect(await desktop.engine.resolve(C, note, 'other')).toBe(true);
		const chosen = item(desktop.library.get(C), 'helmet');
		expect(await desktop.sync()).toBe('synced');
		expect(await phone.sync()).toBe('synced');
		expect(item(phone.library.get(C), 'helmet')).toEqual(chosen);
		expect((await phone.engine.conflicts()).size).toBe(0);
	});

	it('builds a conflict resolution from the latest character', async () => {
		const { desktop, phone } = await pair();
		edit(desktop, (c) => (item(c, 'boots').color = 'gold'));
		edit(phone, (c) => (item(c, 'boots').color = 'red'));
		await desktop.sync();
		expect(await phone.sync()).toBe('conflict');
		const [note] = (await phone.engine.conflicts()).get(C)!;
		edit(phone, (c) => (c.manifest.name = 'Renamed while reviewing'));
		expect(
			await phone.engine.resolve(C, note, 'live', (body) => {
				const character = body as Character;
				character.manifest.items.push({ id: 'spare-boots', name: 'Spare boots', cells: [] });
				return character;
			})
		).toBe(true);
		const resolved = phone.library.get(C);
		expect(resolved.manifest.name).toBe('Renamed while reviewing');
		expect(item(resolved, 'spare-boots').name).toBe('Spare boots');
	});

	it('T5 reconciles days offline with edits made meanwhile', async () => {
		const { remote, desktop, phone } = await pair();
		for (let day = 0; day < 5; day++) {
			edit(desktop, (c) => (item(c, 'helmet').name = `helmet day ${day}`));
			await desktop.sync();
		}
		remote.offline = true;
		edit(phone, (c) => c.manifest.presets.push({ id: 'travel', name: 'Travel' }));
		expect(await phone.sync()).toBe('offline');
		remote.offline = false;
		await phone.sync();
		await desktop.sync();
		for (const device of [desktop, phone]) {
			expect(item(device.library.get(C), 'helmet').name).toBe('helmet day 4');
			expect(device.library.get(C).manifest.presets).toHaveLength(1);
		}
	});

	it('T6 resumes an interrupted upload without duplicates', async () => {
		const remote = new SimProvider();
		const desktop = new Device(remote);
		desktop.library.save(C, await character(desktop, 'Knight', ['a', 'b', 'c', 'd']));
		remote.failAfter = 4;
		expect(await desktop.sync()).toBe('offline');
		expect(await desktop.sync()).toBe('synced');
		const counts = new Map<string, number>();
		for (const path of remote.putLog)
			if (!path.startsWith('devices/')) counts.set(path, (counts.get(path) ?? 0) + 1);
		expect([...counts.values()].every((n) => n === 1)).toBe(true);
		const phone = new Device(remote);
		await phone.sync();
		expect(phone.library.get(C)).toEqual(desktop.library.get(C));
	});

	it('T7 restores everything after browser data is cleared', async () => {
		const { desktop } = await pair();
		const before = desktop.library.get(C);
		desktop.clear();
		expect(await desktop.sync()).toBe('synced');
		expect(desktop.library.get(C)).toEqual(before);
	});

	it('T8 asks before rebuilding a wiped cloud folder, then rebuilds it from local work', async () => {
		const { remote, desktop } = await pair();
		remote.files.clear();
		expect(await desktop.sync()).toBe('missing');
		desktop.reload(); // also after the page loads again
		expect(await desktop.sync()).toBe('missing');
		await desktop.engine.rebuild();
		expect(await desktop.sync()).toBe('synced');
		const fresh = new Device(remote);
		await fresh.sync();
		expect(fresh.library.get(C)).toEqual(desktop.library.get(C));
	});

	it('resumes a missing destination when the folder is restored, without a rebuild', async () => {
		const { remote, desktop } = await pair();
		const snapshot = new Map(remote.files);
		remote.files.clear();
		expect(await desktop.sync()).toBe('missing');

		remote.files = new Map(snapshot);
		remote.resetStats();
		expect(await desktop.sync()).toBe('synced');
		expect(remote.stats.puts).toBe(0);
	});

	it('re-uploads when only the restored marker of a missing folder is back', async () => {
		const { remote, desktop } = await pair();
		const marker = remote.files.get('pixeldoll-sync.json')!;
		remote.files.clear();
		expect(await desktop.sync()).toBe('missing');

		remote.files.set('pixeldoll-sync.json', marker);
		expect(await desktop.sync()).toBe('synced');
		const fresh = new Device(remote);
		expect(await fresh.sync()).toBe('synced');
		expect(fresh.library.get(C)).toEqual(desktop.library.get(C));
	});

	it('re-uploads by itself when only its heads file is gone (an older copy of the folder came back)', async () => {
		const { remote, desktop } = await pair();
		for (const path of [...remote.files.keys()])
			if (path.startsWith('devices/')) remote.files.delete(path);
		const object = [...remote.files.keys()].find((p) => p.startsWith('objects/'))!;
		remote.files.get(object)!.bytes.fill(0);
		expect(await desktop.sync()).toBe('synced');
		expect([...remote.files.keys()].some((p) => p.startsWith('devices/'))).toBe(true);
		const fresh = new Device(remote);
		expect(await fresh.sync()).toBe('synced');
		expect(fresh.library.get(C)).toEqual(desktop.library.get(C));
	});

	it('recovery: restores the revision, items and artwork after the cloud rolls back its heads', async () => {
		const { remote, desktop } = await pair();
		const snapshot = new Map(remote.files);
		const art = await desktop.library.art('post-snapshot artwork');
		edit(desktop, (c) => (item(c, 'helmet').cells = [art]));
		expect(await desktop.sync()).toBe('synced');
		edit(desktop, (c) => (c.manifest.name = 'Post-snapshot character'));
		expect(await desktop.sync()).toBe('synced');

		remote.files = snapshot;
		desktop.reload();
		expect(await desktop.sync()).toBe('synced');
		const fresh = new Device(remote);
		expect(await fresh.sync()).toBe('synced');
		expect(fresh.library.get(C)).toEqual(desktop.library.get(C));
		expect(fresh.library.blobs.has(art.slice(7))).toBe(true);
		expect(await fresh.engine.history(C)).toHaveLength(3);
	});

	it('repairs an unreadable heads file owned by this device', async () => {
		const { remote, desktop } = await pair();
		const { device } = (await desktop.store.get<{ device: string }>('kv', 'state:first'))!;
		const path = `devices/${device}.json`;
		await remote.put(path, new TextEncoder().encode('{unreadable'));

		expect(await desktop.sync()).toBe('synced');
		const repaired = JSON.parse(new TextDecoder().decode((await remote.get(path))!));
		expect(repaired).toMatchObject({ device, heads: { [C]: expect.any(String) } });
		const fresh = new Device(remote);
		expect(await fresh.sync()).toBe('synced');
		expect(fresh.library.get(C)).toEqual(desktop.library.get(C));
	});

	it.each(['replacement', 'deletion'])(
		'recovery: publishes a %s with a queued ancestor whose artwork is gone',
		async (outcome) => {
			const { remote, desktop } = await pair();
			const art = await desktop.library.art('temporary helmet');
			edit(desktop, (c) => (item(c, 'helmet').cells = [art]));
			remote.quota = remote.used();
			expect(await desktop.sync()).toBe('cloud-full');
			desktop.library.blobs.delete(art.slice(7));
			if (outcome === 'replacement') desktop.library.save(C, await character(desktop, 'Paladin'));
			else desktop.library.remove(C);
			remote.quota = Infinity;
			desktop.reload();
			expect(await desktop.sync()).toBe('synced');

			const fresh = new Device(remote);
			expect(await fresh.sync()).toBe('synced');
			expect(fresh.library.records.get(C)).toEqual(desktop.library.records.get(C));
			expect((await fresh.engine.history(C)).map(({ depth }) => depth)).toEqual([3, 1]);
			expect([...remote.files.keys()].filter((path) => path.startsWith('revs/'))).toHaveLength(3);
		}
	);

	it.each([false, true])(
		'recovery: keeps a losing local edit across an interrupted apply (edited after reload: %s)',
		async (editAfterReload) => {
			const { desktop, phone } = await pair();
			edit(desktop, (c) => (item(c, 'helmet').color = 'red'));
			edit(phone, (c) => (item(c, 'helmet').color = 'gold'));
			expect(await desktop.sync()).toBe('synced');

			const put = phone.store.put.bind(phone.store);
			const apply = phone.library.apply.bind(phone.library);
			phone.library.apply = async (...args) => {
				const applied = await apply(...args);
				if (applied) {
					phone.store.put = (store, key, value) =>
						store === 'kv'
							? Promise.reject(new Error('Storage interrupted'))
							: put(store, key, value);
				}
				return applied;
			};
			await expect(phone.sync()).rejects.toThrow('Storage interrupted');
			expect(item(phone.library.get(C), 'helmet').color).toBe('red');
			phone.store.put = put;
			phone.library.apply = apply;
			phone.reload();
			if (editAfterReload) edit(phone, (c) => (c.manifest.name = 'Edited after reload'));

			expect(await phone.sync()).toBe('conflict');
			const [note] = (await phone.engine.conflicts()).get(C)!;
			expect(note.b).toMatchObject({ color: 'gold' });
			expect(await desktop.sync()).toBe('conflict');
			expect(desktop.library.get(C).manifest.name).toBe(
				editAfterReload ? 'Edited after reload' : 'Knight'
			);
		}
	);

	it('recovery: keeps the previous head when the library refuses a staged merge', async () => {
		const { remote, desktop, phone } = await pair();
		const { device } = (await phone.store.get<{ device: string }>('kv', 'state:first'))!;
		const headsPath = `devices/${device}.json`;
		const previous = remote.files.get(headsPath);
		edit(desktop, (c) => (item(c, 'helmet').color = 'red'));
		edit(phone, (c) => (item(c, 'helmet').color = 'gold'));
		expect(await desktop.sync()).toBe('synced');

		phone.library.busy = true;
		expect(await phone.sync()).toBe('synced');
		expect(remote.files.get(headsPath)).toEqual(previous);
		expect(item(phone.library.get(C), 'helmet').color).toBe('gold');
		expect((await phone.engine.conflicts()).has(C)).toBe(false);

		phone.library.busy = false;
		phone.reload();
		expect(await phone.sync()).toBe('conflict');
		expect(item(phone.library.get(C), 'helmet').color).toBe('red');
	});

	it('a revision cut off by closing the tab is uploaded after the reload', async () => {
		const { remote, desktop, phone } = await pair();
		edit(desktop, (c) => c.manifest.items.push({ id: 'cape', name: 'cape', cells: [] }));
		edit(desktop, (c) => (c.manifest.name = 'Closed mid-upload'));
		const put = remote.put.bind(remote);
		remote.put = (path, bytes) =>
			path.startsWith('revs/') ? new Promise(() => {}) : put(path, bytes); // the tab closes here
		void desktop.sync();
		await new Promise((resolve) => setTimeout(resolve, 50));
		remote.put = put;
		desktop.reload();
		expect(await desktop.sync()).toBe('synced');
		await phone.sync();
		expect(phone.library.get(C).manifest.name).toBe('Closed mid-upload');
	});

	it('a device that stopped syncing costs nothing on later idle syncs', async () => {
		const { remote, desktop, phone } = await pair();
		const stale = new Device(remote);
		await stale.sync(); // then never opened again
		for (let i = 0; i < 3; i++) {
			edit(phone, (c) => (c.manifest.name = `edit ${i}`));
			await phone.sync();
		}
		await desktop.sync();
		await desktop.sync();
		remote.resetStats();
		await desktop.sync();
		expect(remote.stats.requests).toBe(1);
		expect(desktop.library.get(C).manifest.name).toBe('edit 2');
	});

	it('a lagging listing that misses its own heads file triggers no re-upload', async () => {
		const { remote, desktop } = await pair();
		const list = remote.list.bind(remote);
		remote.list = async (prefix) =>
			(await list(prefix)).filter((e) => !e.path.startsWith('devices/'));
		remote.resetStats();
		expect(await desktop.sync()).toBe('synced');
		remote.list = list;
		expect(remote.stats.puts).toBe(0);
	});

	it('waits for a partially listed ancestry before merging concurrent edits', async () => {
		const { remote, desktop, phone } = await pair();
		remote.putLog.length = 0;
		edit(desktop, (c) => (item(c, 'helmet').color = 'gold'));
		expect(await desktop.sync()).toBe('synced');
		const intermediate = remote.putLog.find((path) => path.startsWith('revs/'))!;
		edit(desktop, (c) => (c.manifest.name = 'Paladin'));
		expect(await desktop.sync()).toBe('synced');
		edit(phone, (c) => (item(c, 'boots').color = 'red'));
		const working = phone.library.get(C);

		const list = remote.list.bind(remote);
		remote.list = async (prefix) =>
			(await list(prefix)).filter((entry) => entry.path !== intermediate);
		remote.resetStats();
		expect(await phone.sync()).toBe('failed');
		expect(phone.library.get(C)).toEqual(working);
		expect(remote.stats.puts).toBe(0);
		expect(remote.stats.lists).toBe(2);

		remote.list = list;
		expect(await phone.sync()).toBe('synced');
		expect(await desktop.sync()).toBe('synced');
		expect(phone.library.get(C)).toEqual(desktop.library.get(C));
		expect(phone.library.get(C).manifest.name).toBe('Paladin');
		expect(item(phone.library.get(C), 'helmet').color).toBe('gold');
		expect(item(phone.library.get(C), 'boots').color).toBe('red');
	});

	it('rebuilds cached ancestor revisions with their artwork and deletion metadata', async () => {
		const { remote, desktop } = await pair();
		const original = desktop.library.get(C);
		desktop.library.remove(C);
		expect(await desktop.sync()).toBe('synced');
		desktop.library.save(C, await character(desktop, 'Paladin'));
		expect(await desktop.sync()).toBe('synced');
		remote.files.clear();
		expect(await desktop.sync()).toBe('missing');
		await desktop.engine.rebuild();
		expect(await desktop.sync()).toBe('synced');

		const fresh = new Device(remote);
		expect(await fresh.sync()).toBe('synced');
		const history = await fresh.engine.history(C);
		expect(history.map(({ current, deleted }) => [current, deleted])).toEqual([
			[true, false],
			[false, true],
			[false, false]
		]);
		expect(history.every(({ at }) => typeof at === 'number')).toBe(true);
		expect(await fresh.engine.restore(C, history[1].id)).toBe(false);
		expect(await fresh.engine.restore(C, history[2].id)).toBe(true);
		expect(fresh.library.get(C)).toEqual(original);
	});

	it('rebuilds the current character when historical artwork or an ancestor is unavailable', async () => {
		const { remote, desktop } = await pair();
		const missingArt = item(desktop.library.get(C), 'helmet').cells![0].slice(7);
		const [oldest] = await desktop.engine.history(C);
		edit(desktop, (c) => (c.manifest.name = 'Squire'));
		expect(await desktop.sync()).toBe('synced');
		desktop.library.save(C, await character(desktop, 'Paladin'));
		expect(await desktop.sync()).toBe('synced');
		const { device } = (await desktop.store.get<{ device: string }>('kv', 'state:first'))!;
		await desktop.store.del('revs', device + ':' + oldest.id);
		desktop.library.blobs.delete(missingArt);
		remote.files.clear();
		expect(await desktop.sync()).toBe('missing');
		await desktop.engine.rebuild();
		expect(await desktop.sync()).toBe('synced');

		const fresh = new Device(remote);
		expect(await fresh.sync()).toBe('synced');
		expect(fresh.library.get(C)).toEqual(desktop.library.get(C));
		expect((await fresh.engine.history(C)).map(({ depth }) => depth)).toEqual([3]);
		expect([...remote.files.keys()].filter((path) => path.startsWith('revs/'))).toHaveLength(2);

		// Concurrent edits made after the rebuild share a newer base than the missing ancestor.
		edit(desktop, (c) => (item(c, 'helmet').color = 'gold'));
		edit(fresh, (c) => (item(c, 'boots').color = 'red'));
		expect(await desktop.sync()).toBe('synced');
		expect(await fresh.sync()).toBe('synced');
		expect(await desktop.sync()).toBe('synced');
		expect(fresh.library.get(C)).toEqual(desktop.library.get(C));
		expect(item(fresh.library.get(C), 'helmet').color).toBe('gold');
		expect(item(fresh.library.get(C), 'boots').color).toBe('red');
	});

	it('T9 pauses when the cloud is full and resumes when space returns', async () => {
		const { remote, desktop, phone } = await pair();
		remote.quota = remote.used();
		edit(desktop, (c) => c.manifest.items.push({ id: 'cape', name: 'cape', cells: [] }));
		expect(await desktop.sync()).toBe('cloud-full');
		edit(desktop, (c) => (c.manifest.name = 'Saved locally anyway'));
		expect(desktop.library.get(C).manifest.name).toBe('Saved locally anyway');
		remote.quota = Infinity;
		expect(await desktop.sync()).toBe('synced');
		await phone.sync();
		expect(phone.library.get(C)).toEqual(desktop.library.get(C));
	});

	it('T10 switches provider by re-uploading, and a rerun uploads nothing new', async () => {
		const { desktop } = await pair();
		const other = new SimProvider();
		desktop.use(other);
		expect(await desktop.sync()).toBe('synced');
		const puts = other.stats.puts;
		expect(await desktop.sync()).toBe('synced');
		expect(other.stats.puts).toBe(puts);
		const fresh = new Device(other);
		await fresh.sync();
		expect(fresh.library.get(C)).toEqual(desktop.library.get(C));
	});

	it('switches away from a missing destination without sharing its old versions', async () => {
		const { desktop, remote } = await pair();
		const [oldVersion] = await desktop.engine.history(C);
		edit(desktop, (c) => (c.manifest.name = 'Current character'));
		expect(await desktop.sync()).toBe('synced');
		remote.files.clear();
		expect(await desktop.sync()).toBe('missing');

		const other = new SimProvider();
		desktop.use(other);
		expect(await desktop.sync()).toBe('synced');
		expect(await desktop.engine.restore(C, oldVersion.id)).toBe(false);
		const fresh = new Device(other);
		expect(await fresh.sync()).toBe('synced');
		expect(fresh.library.get(C).manifest.name).toBe('Current character');
		expect(await fresh.engine.history(C)).toHaveLength(1);
	});

	it('resumes a destination from its own baseline after switching away and back', async () => {
		const { remote, desktop, phone } = await pair();
		edit(desktop, (c) => (c.manifest.name = 'Renamed here'));
		expect(await desktop.sync()).toBe('synced');
		expect(await phone.sync()).toBe('synced');
		desktop.use(new SimProvider());
		expect(await desktop.sync()).toBe('synced');

		edit(phone, (c) => (c.manifest.name = 'Renamed while away'));
		expect(await phone.sync()).toBe('synced');
		desktop.use(remote, 'first');
		expect(await desktop.sync()).toBe('synced');
		expect(desktop.library.get(C).manifest.name).toBe('Renamed while away');
	});

	it('T11 a delete never beats an edit, and deletes an untouched copy', async () => {
		const { desktop, phone } = await pair();
		desktop.library.remove(C);
		edit(phone, (c) => (item(c, 'boots').color = 'red'));
		await desktop.sync();
		await phone.sync();
		await desktop.sync();
		expect(item(desktop.library.get(C), 'boots').color).toBe('red');
		expect(item(phone.library.get(C), 'boots').color).toBe('red');

		desktop.library.deleted.clear();
		desktop.library.remove(C);
		await desktop.sync();
		await phone.sync();
		expect(phone.library.records.has(C)).toBe(false);
	});

	it('offers deletion even when the removed version sorts first', async () => {
		const { desktop, phone } = await pair();
		desktop.library.remove(C);
		edit(phone, (c) => (item(c, 'boots').color = 'red'));
		await desktop.sync();
		expect(await phone.sync()).toBe('conflict');
		const [note] = (await phone.engine.conflicts()).get(C)!;
		expect(note.a).toBeUndefined();
		expect(await phone.engine.resolve(C, note, 'other')).toBe(true);
		expect(phone.library.records.has(C)).toBe(false);
		phone.reload();
		expect(await phone.sync()).toBe('synced');
		expect(await desktop.sync()).toBe('synced');
		expect(desktop.library.records.has(C)).toBe(false);
	});

	it('retains a deliberate delete across a failed publish and reconciles it for each known destination', async () => {
		const { remote, desktop, phone } = await pair();
		const second = new SimProvider();
		const reader = new Device(second);
		desktop.use(second);
		expect(await desktop.sync()).toBe('synced');
		expect(await reader.sync()).toBe('synced');

		desktop.library.remove(C);
		const put = second.put.bind(second);
		vi.spyOn(second, 'put').mockImplementationOnce(async (path, bytes) => {
			const entry = await put(path, bytes);
			second.failAfter = 0;
			return entry;
		});
		expect(await desktop.sync()).toBe('offline');
		desktop.reload();
		expect(await desktop.sync()).toBe('synced');
		expect(await reader.sync()).toBe('synced');
		expect(reader.library.get(C)).toBeUndefined();
		expect(reader.library.deleted.has(C)).toBe(false);

		desktop.use(remote, 'first');
		expect(await desktop.sync()).toBe('synced');
		expect(await phone.sync()).toBe('synced');
		expect(phone.library.get(C)).toBeUndefined();
	});

	it.each([false, true])(
		'uses the verified head after an ambiguous first publish, when the heads write landed: %s',
		async (landed) => {
			const remote = new SimProvider();
			const desktop = new Device(remote);
			const phone = new Device(remote);
			desktop.library.save(C, await character(desktop, 'Local knight', []));
			desktop.library.save(D, await character(desktop, 'Paladin', []));
			const put = remote.put.bind(remote);
			const publish = vi.spyOn(remote, 'put').mockImplementation(async (path, bytes) => {
				if (!path.startsWith('devices/')) return put(path, bytes);
				if (landed) {
					remote.listLag = 1;
					await put(path, bytes);
				}
				remote.failAfter = 0;
				return put(path, bytes);
			});
			expect(await desktop.sync()).toBe('offline');
			publish.mockRestore();
			desktop.library.remove(C);

			if (!landed) {
				phone.library.save(C, await character(phone, 'Independent knight', []));
				expect(await phone.sync()).toBe('synced');
			}
			// The provider can read its accepted file by path before the listing catches up.
			if (landed) remote.listLag = 1;
			desktop.reload();
			expect(await desktop.sync()).toBe('synced');
			remote.listLag = 0;
			expect(await phone.sync()).toBe('synced');
			expect(phone.library.get(D).manifest.name).toBe('Paladin');
			if (landed) expect(phone.library.get(C)).toBeUndefined();
			else {
				expect(phone.library.get(C).manifest.name).toBe('Independent knight');
				expect(desktop.library.get(C)).toEqual(phone.library.get(C));
				expect((await desktop.engine.history(C)).some((rev) => rev.deleted)).toBe(false);
			}
		}
	);

	it('retains shared deletion history while rebuilding a missing cloud folder', async () => {
		const { remote, desktop, phone } = await pair();
		remote.files.clear();
		desktop.library.remove(C);
		expect(await desktop.sync()).toBe('missing');
		await desktop.engine.rebuild();
		expect(await desktop.sync()).toBe('synced');
		expect(await phone.sync()).toBe('synced');
		expect(phone.library.get(C)).toBeUndefined();
		expect((await desktop.engine.history(C))[0]).toMatchObject({ deleted: true });
	});

	it('restores a same-ID remote character when it has no local baseline for this destination', async () => {
		const { remote, phone } = await pair();
		const newDevice = new Device(remote);
		newDevice.library.remove(C);
		const apply = vi.spyOn(newDevice.library, 'apply');
		const revisions = remote.putLog.filter((path) => path.startsWith('revs/'));
		newDevice.library.busy = true;
		expect(await newDevice.sync()).toBe('synced');
		expect(newDevice.library.deleted.has(C)).toBe(true);
		newDevice.library.busy = false;
		expect(await newDevice.sync()).toBe('synced');
		expect(apply.mock.calls.at(-1)?.[4]).toMatchObject({ restoresLocalDeletion: true });
		expect(newDevice.library.get(C)).toEqual(phone.library.get(C));
		expect(newDevice.library.deleted.has(C)).toBe(false);
		expect(remote.putLog.filter((path) => path.startsWith('revs/'))).toEqual(revisions);
	});

	it('T12 a refused apply (busy character) is retried on the next sync', async () => {
		const { desktop, phone } = await pair();
		edit(desktop, (c) => (c.manifest.name = 'Paladin'));
		await desktop.sync();
		phone.library.busy = true;
		await phone.sync();
		expect(phone.library.get(C).manifest.name).toBe('Knight');
		phone.library.busy = false;
		await phone.sync();
		expect(phone.library.get(C).manifest.name).toBe('Paladin');
	});

	it('merges deterministically: two devices merging the same heads write one revision', async () => {
		const { remote, desktop, phone } = await pair();
		edit(desktop, (c) => (item(c, 'helmet').color = 'gold'));
		edit(phone, (c) => (item(c, 'boots').color = 'red'));
		await desktop.sync();
		await phone.sync();
		await desktop.sync();
		const heads = [...remote.files.keys()].filter((p) => p.startsWith('devices/'));
		const values = heads.map(
			(p) => JSON.parse(new TextDecoder().decode(remote.files.get(p)!.bytes)).heads[C]
		);
		expect(new Set(values).size).toBe(1);
	});

	it('the same item id added on two devices is a conflict, not a mix', async () => {
		const { desktop, phone } = await pair();
		edit(desktop, (c) => c.manifest.items.push({ id: 'cape', name: 'Red cape' }));
		edit(phone, (c) => c.manifest.items.push({ id: 'cape', name: 'Blue cape' }));
		await desktop.sync();
		expect(await phone.sync()).toBe('conflict');
		const [note] = (await phone.engine.conflicts()).get(C)!;
		expect(note.path).toEqual(['manifest', 'items', 'cape']);
	});

	it('what a character wears syncs without conflicts', async () => {
		const { desktop, phone } = await pair();
		edit(desktop, (c) => (c.dress = { current: { items: { head: 'helmet' } } }));
		edit(phone, (c) => (c.dress = { current: { items: { head: 'none' } } }));
		await desktop.sync();
		expect(await phone.sync()).toBe('synced');
		expect(await desktop.sync()).toBe('synced');
		expect(desktop.library.get(C).dress).toEqual(phone.library.get(C).dress);
	});

	it('preserves independent concurrent edits to a previously synced outfit', async () => {
		const { desktop, phone } = await pair();
		edit(desktop, (c) => (c.dress = { current: { items: { head: 'helmet' } } }));
		edit(phone, (c) => (c.dress = { current: { variants: { boots: 'blue' } } }));
		expect(await desktop.sync()).toBe('synced');
		expect(await phone.sync()).toBe('synced');
		expect(await desktop.sync()).toBe('synced');
		const expected = { current: { items: { head: 'helmet' }, variants: { boots: 'blue' } } };
		expect(desktop.library.get(C).dress).toEqual(expected);
		expect(phone.library.get(C).dress).toEqual(expected);
	});

	it('keeps a current outfit edit when another device removes its dress state', async () => {
		const { desktop, phone } = await pair();
		edit(desktop, (c) => (c.dress = { current: { items: { head: 'helmet' } } }));
		expect(await desktop.sync()).toBe('synced');
		expect(await phone.sync()).toBe('synced');
		edit(desktop, (c) => delete c.dress);
		const updated = { current: { items: { head: 'hood' } } };
		edit(phone, (c) => (c.dress = updated));
		expect(await desktop.sync()).toBe('synced');
		expect(await phone.sync()).toBe('synced');
		expect(await desktop.sync()).toBe('synced');
		expect(desktop.library.get(C).dress).toEqual(updated);
		expect(phone.library.get(C).dress).toEqual(updated);
	});

	it.each(['missing', 'corrupt'])(
		'keeps the last restorable cloud head for %s local artwork and publishes other records',
		async (damage) => {
			const { remote, desktop } = await pair();
			const artwork = await desktop.library.art('new artwork');
			const hash = artwork.slice(7);
			const bytes = desktop.library.blobs.get(hash)!;
			edit(desktop, (c) => item(c, 'boots').cells!.push(artwork));
			if (damage === 'missing') desktop.library.blobs.delete(hash);
			else desktop.library.blobs.set(hash, new Uint8Array([0]));
			desktop.library.save(D, await character(desktop, 'Mage'));
			expect(await desktop.sync()).toBe('failed');

			const fresh = new Device(remote);
			expect(await fresh.sync()).toBe('synced');
			expect(item(fresh.library.get(C), 'boots').cells).not.toContain(artwork);
			expect(fresh.library.get(D)).toEqual(desktop.library.get(D));

			desktop.library.blobs.set(hash, bytes);
			desktop.reload();
			expect(await desktop.sync()).toBe('synced');
			expect(await fresh.sync()).toBe('synced');
			expect(item(fresh.library.get(C), 'boots').cells).toContain(artwork);
		}
	);

	it.each(['missing', 'corrupt'])(
		'keeps the working copy for %s remote artwork and downloads other records',
		async (damage) => {
			const { remote, desktop, phone } = await pair();
			const working = phone.library.get(C);
			const artwork = await desktop.library.art('new artwork');
			edit(desktop, (c) => item(c, 'boots').cells!.push(artwork));
			remote.putLog.length = 0;
			expect(await desktop.sync()).toBe('synced');
			const path = remote.putLog.find((path) => path.endsWith('.zip'))!;
			const pack = (await remote.get(path))!;
			if (damage === 'missing') await remote.del(path);
			else remote.corrupt(path);
			desktop.library.save(D, await character(desktop, 'Mage'));
			expect(await desktop.sync()).toBe('synced');

			expect(await phone.sync()).toBe('failed');
			expect(phone.engine.failedRecord).toBe(C);
			expect(phone.library.get(C)).toEqual(working);
			expect(phone.library.get(D)).toEqual(desktop.library.get(D));
			await remote.put(path, pack);
			expect(await phone.sync()).toBe('synced');
			expect(phone.library.get(C)).toEqual(desktop.library.get(C));
		}
	);

	it('never applies a corrupt revision or artwork', async () => {
		const { remote, desktop, phone } = await pair();
		edit(desktop, async (c) => (item(c, 'boots').name = 'Corrupted'));
		await desktop.sync();
		for (const path of remote.files.keys())
			if (path.startsWith('revs/') || path.startsWith('objects/')) remote.corrupt(path);
		await phone.sync();
		expect(item(phone.library.get(C), 'boots').name).toBe('boots');

		const fresh = new Device(remote);
		const art = new SimProvider();
		fresh.use(art);
		for (const [path, file] of remote.files)
			art.files.set(path, { ...file, bytes: file.bytes.slice() });
		for (const path of art.files.keys()) if (path.endsWith('.zip')) art.corrupt(path);
		await fresh.sync();
		expect(fresh.library.records.size).toBe(0);
	});

	it('keeps the working copy for a hash-valid malformed revision and downloads other records', async () => {
		const { desktop, phone } = await pair();
		const working = phone.library.get(C);
		// Simulate a sender that allowed this body and correctly hashed it.
		desktop.library.check = () => 'ok';
		edit(desktop, (body) => Object.assign(body.manifest, { items: 'invalid' }));
		desktop.library.save(D, await character(desktop, 'Mage'));
		expect(await desktop.sync()).toBe('synced');
		expect(await phone.sync()).toBe('failed');
		expect(phone.library.get(C)).toEqual(working);
		expect(phone.library.get(D)).toEqual(desktop.library.get(D));
	});

	it('syncs a conflict when only the optional artwork in its note is unavailable', async () => {
		const { remote, desktop, phone } = await pair();
		const gold = await desktop.library.art('gold helmet');
		const crown = await phone.library.art('crown helmet');
		edit(desktop, (c) => (item(c, 'helmet').cells = [gold]));
		edit(phone, (c) => (item(c, 'helmet').cells = [crown]));
		remote.putLog.length = 0;
		expect(await desktop.sync()).toBe('synced');
		const goldPack = remote.putLog.find((path) => path.endsWith('.zip'))!;
		remote.putLog.length = 0;
		expect(await phone.sync()).toBe('conflict');
		const crownPack = remote.putLog.find((path) => path.endsWith('.zip'))!;
		const [note] = (await phone.engine.conflicts()).get(C)!;
		const optional = (note.b as { cells: string[] }).cells[0];
		const optionalPack = optional === gold ? goldPack : crownPack;
		await remote.del(optionalPack);
		await remote.del(optionalPack.replace(/\.zip$/, '.json.gz'));

		const fresh = new Device(remote);
		expect(await fresh.sync()).toBe('conflict');
		expect(fresh.library.get(C)).toEqual(phone.library.get(C));
		expect(fresh.library.blobs.has(optional.slice(7))).toBe(false);
		edit(fresh, (c) => (c.manifest.name = 'Reviewed Knight'));
		expect(await fresh.sync()).toBe('conflict');
		const reader = new Device(remote);
		expect(await reader.sync()).toBe('conflict');
		expect(reader.library.get(C)).toEqual(fresh.library.get(C));
		expect((await reader.engine.conflicts()).get(C)).toEqual([note]);
	});

	it('cannot restore a cached revision to a different character', async () => {
		const { desktop } = await pair();
		const [version] = await desktop.engine.history(C);
		expect(await desktop.engine.restore('rig-c2', version.id)).toBe(false);
		expect(desktop.library.records.has('rig-c2')).toBe(false);
	});

	it('lagging listings only delay', async () => {
		const { remote, desktop, phone } = await pair();
		remote.listLag = 3;
		edit(desktop, (c) => (c.manifest.name = 'Late'));
		await desktop.sync();
		await phone.sync();
		remote.listLag = 0;
		await phone.sync();
		expect(phone.library.get(C).manifest.name).toBe('Late');
	});

	it('an evicted library is restored, never synced as deletes', async () => {
		const { desktop, phone } = await pair();
		phone.library.records.clear(); // gone without the user deleting it
		await phone.sync();
		await desktop.sync();
		expect(desktop.library.records.has(C)).toBe(true);
		expect(phone.library.records.has(C)).toBe(true);
	});

	it('an idle sync is one request', async () => {
		const { remote, desktop } = await pair();
		await desktop.sync();
		remote.resetStats();
		await desktop.sync();
		expect(remote.stats.requests).toBe(1);
	});

	it('pauses for a newer build instead of merging across formats', async () => {
		const { desktop, phone } = await pair();
		desktop.library.check = () => 'ok';
		edit(desktop, (c) => (c.manifest.format = 'pixeldoll/99'));
		expect(await desktop.sync()).toBe('synced');
		expect(await phone.sync()).toBe('update');
		expect(phone.library.get(C).manifest.format).toBe('pixeldoll/3');
	});

	it('a vanished cloud folder waits for the user before rebuilding', async () => {
		const { remote, desktop } = await pair();
		const list = remote.list.bind(remote);
		remote.list = async () => {
			throw new (await import('../../../src/lib/sync/providers/types.ts')).SyncError(
				'missing',
				'trashed'
			);
		};
		expect(await desktop.sync()).toBe('missing');
		remote.list = list;
		remote.files.clear();
		remote.resetStats();
		expect(await desktop.sync()).toBe('missing');
		expect(remote.stats.puts).toBe(0);
		await desktop.engine.rebuild();
		expect(await desktop.sync()).toBe('synced');
	});

	it('two libraries that already existed merge by id without duplicates', async () => {
		const remote = new SimProvider();
		const a = new Device(remote),
			b = new Device(remote);
		const shared = await character(a, 'Knight');
		a.library.save(C, shared);
		await character(b, 'Knight');
		b.library.save(C, structuredClone(shared));
		b.library.save('rig-c2', await character(b, 'Mage'));
		await a.sync();
		expect(await b.sync()).toBe('synced');
		await a.sync();
		expect([...a.library.records.keys()].sort()).toEqual([C, 'rig-c2']);
		expect(a.library.get(C).manifest.items).toHaveLength(2);
	});

	it('restores an earlier version as a new edit', async () => {
		const { remote, desktop } = await pair();
		edit(desktop, (c) => (c.manifest.name = 'Second'));
		await desktop.sync();
		const history = await desktop.engine.history(C);
		expect(history).toHaveLength(2);
		const displaced = await desktop.library.art('Helmet drawn after the last sync');
		const hash = displaced.slice('sha256:'.length);
		const bytes = desktop.library.blobs.get(hash);
		edit(desktop, (c) => {
			c.manifest.name = 'Saved before restore';
			item(c, 'helmet').cells = [displaced];
		});
		expect(await desktop.engine.restore(C, history[1].id)).toBe(true);
		expect(desktop.library.get(C).manifest.name).toBe('Knight');
		const [displacedVersion] = await desktop.engine.history(C);
		expect(displacedVersion.current).toBe(false);
		desktop.library.blobs.delete(hash);
		desktop.reload();
		desktop.library.records.delete(C);
		const [saved] = await desktop.engine.history(C);
		expect(await desktop.engine.restore(C, saved.id)).toBe(true);
		expect(desktop.library.blobs.get(hash)).toEqual(bytes);
		expect(await desktop.engine.restore(C, history[1].id)).toBe(true);
		desktop.library.blobs.delete(hash);
		desktop.reload();
		expect(await desktop.sync()).toBe('synced');
		expect(await desktop.store.get('kv', 'state:first')).not.toHaveProperty('stagedArt');
		const phone = new Device(remote);
		expect(await phone.sync()).toBe('synced');
		expect(phone.library.get(C).manifest.name).toBe('Knight');
		expect(phone.library.blobs.has(hash)).toBe(false);
		const restored = await phone.engine.history(C);
		expect(restored).toHaveLength(4);
		expect(await phone.engine.restore(C, restored[1].id)).toBe(true);
		expect(phone.library.get(C).manifest.name).toBe('Saved before restore');
		expect(item(phone.library.get(C), 'helmet').cells).toEqual([displaced]);
		expect(phone.library.blobs.get(hash)).toEqual(bytes);
	});
});

describe('sync engine on GitHub', () => {
	function team() {
		const fake = new GitHubFake();
		const repo = fake.addRepo({ id: 1, owner: 'studio', name: 'team', private: true });
		const provider = (writes = true) => {
			const api = new GitHubApi(async () => 'test', { fetch: fake.fetch, sleep: async () => {} });
			return new GitHubProvider(api, { ...repo }, { writes });
		};
		const device = (writes = true) => {
			const teammate = new Device(provider(writes));
			teammate.engine = new Engine(teammate.store, teammate.remote, teammate.library, {
				account: teammate.account,
				writes
			});
			return teammate;
		};
		return { fake, repo, device, provider };
	}

	it('shares edits and their artwork across teammates in one commit per publishing sync', async () => {
		const { fake, device } = team();
		const author = device();
		const teammate = device();
		author.library.save(C, await character(author, 'Knight'));
		expect(await author.sync()).toBe('synced');
		expect(fake.requests.filter(({ path }) => path === '/graphql')).toHaveLength(1);
		expect(await teammate.sync()).toBe('synced');
		const art = await teammate.library.art('teammate artwork');
		edit(teammate, (c) => (item(c, 'boots').cells = [art]));
		fake.requests.length = 0;
		expect(await teammate.sync()).toBe('synced');
		expect(fake.requests.filter(({ path }) => path === '/graphql')).toHaveLength(1);
		expect(await author.sync()).toBe('synced');
		expect(author.library.get(C)).toEqual(teammate.library.get(C));
		expect(author.library.blobs.get(art.slice(7))).toEqual(
			teammate.library.blobs.get(art.slice(7))
		);

		// Observe our own confirmed heads, then an idle sync needs only the conditional branch read.
		await author.sync();
		fake.requests.length = 0;
		expect(await author.sync()).toBe('synced');
		expect(fake.requests).toHaveLength(1);
		expect(fake.requests[0].headers.get('if-none-match')).toBeTruthy();
	});

	it('commits complete records together while retaining an incomplete record for retry', async () => {
		const { fake, device } = team();
		const author = device();
		author.library.save(C, await character(author, 'Knight'));
		expect(await author.sync()).toBe('synced');
		const working = author.library.get(C);
		const artwork = await author.library.art('new artwork');
		const hash = artwork.slice(7);
		const bytes = author.library.blobs.get(hash)!;
		edit(author, (c) => item(c, 'boots').cells!.push(artwork));
		author.library.blobs.delete(hash);
		author.library.save(D, await character(author, 'Mage'));

		fake.requests.length = 0;
		expect(await author.sync()).toBe('failed');
		expect(fake.requests.filter(({ path }) => path === '/graphql')).toHaveLength(1);
		const reader = device(false);
		expect(await reader.sync()).toBe('synced');
		expect(reader.library.get(C)).toEqual(working);
		expect(reader.library.get(D)).toEqual(author.library.get(D));

		author.library.blobs.set(hash, bytes);
		author.reload();
		expect(await author.sync()).toBe('synced');
		expect(await reader.sync()).toBe('synced');
		expect(reader.library.get(C)).toEqual(author.library.get(C));
	});

	it('rebuilds the marker, ancestor revisions and heads in one GitHub commit', async () => {
		const { device, fake, provider } = team();
		const author = device();
		author.library.save(C, await character(author, 'Knight'));
		expect(await author.sync()).toBe('synced');
		edit(author, (c) => (c.manifest.name = 'Paladin'));
		expect(await author.sync()).toBe('synced');

		const reader = device(false);
		expect(await reader.sync()).toBe('synced');
		const editor = provider();
		await editor.refresh();
		const entries = await Promise.all(
			['', 'devices/', 'packs/', 'objects/', 'revs/' + C + '/'].map((prefix) => editor.list(prefix))
		);
		await editor.commitBatch(entries.flat().map(({ path }) => ({ path, bytes: null })));
		expect(await author.sync()).toBe('missing');
		expect(await reader.sync()).toBe('missing');
		expect(reader.library.get(C).manifest.name).toBe('Paladin');
		await author.engine.rebuild();
		fake.requests.length = 0;
		expect(await author.sync()).toBe('synced');
		expect(fake.requests.filter(({ path }) => path === '/graphql')).toHaveLength(1);

		expect(await reader.sync()).toBe('synced');
		expect(reader.library.get(C).manifest.name).toBe('Paladin');
		const history = await reader.engine.history(C);
		expect(history).toHaveLength(2);
		expect(await reader.engine.restore(C, history[1].id)).toBe(true);
		expect(reader.library.get(C).manifest.name).toBe('Knight');
	});

	it.each([false, true])(
		'retries after a lost ref response (GitHub accepted: %s)',
		async (accepted) => {
			const { fake, repo, device, provider } = team();
			const author = device();
			author.library.save(C, await character(author, 'Knight'));
			const initial = repo.branches.get(repo.defaultBranch)!.sha;
			const disconnect = () => {
				throw new TypeError('Connection lost');
			};
			if (accepted) {
				fake.afterResponse = ({ path }) => {
					if (path === '/graphql') disconnect();
				};
			} else {
				fake.beforeRequest = ({ path }) => {
					if (path === '/graphql') disconnect();
				};
			}

			expect(await author.sync()).toBe('offline');
			const state = (await author.store.get<{
				device: string;
				pending: string[];
				devices: Record<string, unknown>;
				packs: Record<string, unknown>;
				objects: string[];
			}>('kv', `state:${author.account}`))!;
			expect(state).toMatchObject({ devices: {}, packs: {}, objects: [] });
			expect(state.pending).toHaveLength(1);
			expect(
				(await author.store.get<Rev>('revs', `${state.device}:${state.pending[0]}`))?.up
			).toBeUndefined();
			const after = repo.branches.get(repo.defaultBranch)!.sha;
			expect(after !== initial).toBe(accepted);
			fake.afterResponse = fake.beforeRequest = undefined;
			const reader = device(false);
			expect(await reader.sync()).toBe('synced');
			expect(reader.library.records.has(C)).toBe(accepted);

			author.use(provider(), author.account);
			fake.requests.length = 0;
			expect(await author.sync()).toBe('synced');
			expect(fake.requests.filter(({ path }) => path === '/graphql')).toHaveLength(
				accepted ? 0 : 1
			);
			expect((await author.store.get<Rev>('revs', `${state.device}:${state.pending[0]}`))?.up).toBe(
				true
			);
			expect(await reader.sync()).toBe('synced');
			expect(reader.library.get(C)).toEqual(author.library.get(C));
		}
	);

	it('reads and applies changes on a protected branch with no write access', async () => {
		const { fake, repo, device } = team();
		const author = device();
		author.library.save(C, await character(author, 'Knight'));
		expect(await author.sync()).toBe('synced');
		repo.branches.get(repo.defaultBranch)!.protected = true;
		repo.canPush = false;
		fake.requests.length = 0;
		const reader = device(false);
		expect(await reader.sync()).toBe('synced');
		expect(reader.library.get(C)).toEqual(author.library.get(C));
		edit(reader, (c) => (c.manifest.name = 'Local edit'));
		expect(await reader.sync()).toBe('synced');
		expect(fake.requests.every(({ method }) => method === 'GET')).toBe(true);
		await expect(reader.remote.put('devices/a.json', new Uint8Array())).rejects.toThrow(
			'read-only'
		);
	});
});

// Written by the research's A4 reviewer against the proof of concept, adapted to item-level merging: three devices, random
// edits and syncs with lagging listings. After quiescence every device converges, and every write that was not
// overwritten later is still in the body or a conflict note.
describe('sync fuzz', () => {
	let seed = 1;
	const rand = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
	const pick = <T>(list: T[]) => list[(rand() * list.length) | 0];

	async function run(s: number) {
		seed = s;
		const remote = new SimProvider();
		const devices = [0, 1, 2].map(() => new Device(remote));
		devices[0].library.save(C, {
			manifest: {
				format: 'pixeldoll/3',
				name: 'c',
				items: ['i0', 'i1'].map((id) => ({ id, name: 'n0', color: 'c0' })),
				presets: []
			}
		});
		for (const device of devices) await device.sync();
		const superseded = new Set<string>(),
			written: string[] = [];
		let n = 0;
		for (let step = 0; step < 60; step++) {
			remote.listLag = rand() < 0.4 ? 1 + ((rand() * 3) | 0) : 0;
			const device = pick(devices);
			if (rand() < 0.55) {
				const body = device.library.get(C);
				const target = pick(body.manifest.items);
				const field = pick(['name', 'color'] as const);
				superseded.add(target[field]!);
				target[field] = `w${n++}`;
				written.push(target[field]!);
				device.library.save(C, body);
			} else await device.sync();
		}
		remote.listLag = 0;
		for (let round = 0; round < 4; round++) for (const device of devices) await device.sync();
		const bodies = devices.map((d) => JSON.stringify(d.library.get(C)));
		const all = (
			await Promise.all(
				devices.map(async (d) =>
					JSON.stringify([d.library.get(C), [...(await d.engine.conflicts()).values()]])
				)
			)
		).join('');
		const lost = written.filter((w) => !superseded.has(w) && !all.includes(`"${w}"`));
		return { converged: bodies.every((b) => b === bodies[0]), lost };
	}

	// Keep all seeds on CI and explicit full runs. A focused run still exercises three-device conflicts.
	const seeds =
		process.env.GITHUB_ACTIONS || process.env.npm_lifecycle_event === 'test:all' ? 300 : 30;
	it(`converges and loses no write over ${seeds} seeds`, async () => {
		const failures: string[] = [];
		for (let s = 1; s <= seeds; s++) {
			const result = await run(s);
			if (!result.converged || result.lost.length)
				failures.push(`seed ${s}: converged=${result.converged} lost=${result.lost.join(',')}`);
		}
		expect(failures).toEqual([]);
	}, 120_000);
});

describe('downloaded Cloud Sync folder', () => {
	const bytes = (text: string) => new TextEncoder().encode(text);

	it('reads a GitHub downloaded ZIP that wraps the team sync folder', async () => {
		const archive = await zip([
			{ name: 'PixelDoll-main/pixeldoll-sync/pixeldoll-sync.json', data: bytes('{}') },
			{ name: 'PixelDoll-main/pixeldoll-sync/devices/one.json', data: bytes('device') },
			{ name: 'PixelDoll-main/README.md', data: bytes('not sync data') },
			{ name: 'devices/unrelated.json', data: bytes('outside the selected library') }
		]);
		expect([...(await readDownloadedFolder([archive])).keys()].sort()).toEqual([
			'devices/one.json',
			'pixeldoll-sync.json'
		]);
	});

	it('merges one downloaded folder split across several ZIPs', async () => {
		const first = await zip([
			{ name: 'PixelDoll/pixeldoll-sync.json', data: bytes('{}') },
			{ name: 'PixelDoll/devices/one.json', data: bytes('device') }
		]);
		const second = await zip([
			{ name: 'PixelDoll/revs/rig-c1/1.abc.json.gz', data: bytes('revision') }
		]);
		expect([...(await readDownloadedFolder([first, second])).keys()].sort()).toEqual([
			'devices/one.json',
			'pixeldoll-sync.json',
			'revs/rig-c1/1.abc.json.gz'
		]);
	});

	it('rejects a download with more than one library root', async () => {
		const archive = await zip([
			{ name: 'first/pixeldoll-sync.json', data: bytes('one') },
			{ name: 'second/pixeldoll-sync.json', data: bytes('two') }
		]);
		await expect(readDownloadedFolder([archive])).rejects.toThrow(AMBIGUOUS_SYNC_FOLDERS);
	});

	it('rejects conflicting copies of one downloaded file', async () => {
		const first = await zip([
			{ name: 'PixelDoll/pixeldoll-sync.json', data: bytes('{}') },
			{ name: 'PixelDoll/devices/one.json', data: bytes('first') }
		]);
		const second = await zip([{ name: 'PixelDoll/devices/one.json', data: bytes('second') }]);
		await expect(readDownloadedFolder([first, second])).rejects.toThrow(CONFLICTING_SYNC_FILES);
	});

	it('rejects a download without a library marker', async () => {
		const archive = await zip([{ name: 'PixelDoll/devices/one.json', data: bytes('device') }]);
		await expect(readDownloadedFolder([archive])).rejects.toThrow(NOT_A_SYNC_FOLDER);
	});
});
