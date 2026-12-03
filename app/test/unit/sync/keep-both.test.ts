import { expect, it, vi } from 'vitest';
import { SimProvider } from '../../../src/lib/sync/providers/sim.ts';
import { character, Device, type Character } from './devices.ts';

it('keeps both whole characters and their artwork across a failed resolution and retry', async () => {
	const id = 'rig-guard';
	const remote = new SimProvider();
	const desktop = new Device(remote);
	const phone = new Device(remote);
	const red = await character(desktop, 'Red guard');
	const blue = await character(phone, 'Blue guard');
	desktop.library.save(id, red);
	phone.library.save(id, blue);
	expect(await desktop.sync()).toBe('synced');
	expect(await phone.sync()).toBe('conflict');
	expect(await desktop.sync()).toBe('conflict');

	const [note] = (await desktop.engine.conflicts()).get(id)!;
	expect(note.path).toEqual([]);
	const device = (note.a as Character).manifest.name === red.manifest.name ? desktop : phone;
	const other = note.b as Character;
	const local = device.library.get(id);
	local.manifest.name = 'Unsynced local rename';
	device.library.save(id, local);
	const refs = device.library.refs(other);
	expect(refs.every((hash) => !device.library.blobs.has(hash))).toBe(true);

	const choice = {
		copy(body: unknown) {
			const character = body as Character;
			character.manifest.name += ' (copy)';
			return character;
		}
	};
	device.library.busy = true;
	expect(await device.engine.resolve(id, note, choice)).toBe(false);
	expect([...device.library.records.keys()]).toEqual([id]);
	expect((await device.engine.conflicts()).get(id)).toEqual([note]);

	device.library.busy = false;
	const source = device === desktop ? phone : desktop;
	for (const hash of refs) device.library.blobs.set(hash, source.library.blobs.get(hash)!);
	const apply = device.library.apply.bind(device.library);
	vi.spyOn(device.library, 'apply').mockImplementationOnce((...args) => {
		// Cleanup can collect the losing version's unreferenced artwork before the copy is committed.
		for (const hash of refs) device.library.blobs.delete(hash);
		return apply(...args);
	});
	const failure = new Error('Could not save conflict metadata');
	vi.spyOn(device.store, 'put').mockRejectedValueOnce(failure);
	await expect(device.engine.resolve(id, note, choice)).rejects.toThrow(failure);
	expect((await device.engine.conflicts()).get(id)).toEqual([note]);
	const copyId = [...device.library.records.keys()].find((key) => key !== id)!;
	const copy = device.library.get(copyId);
	expect(copy.manifest).toEqual({ ...other.manifest, name: `${other.manifest.name} (copy)` });
	for (const hash of refs) {
		const bytes = device.library.blobs.get(hash)!;
		expect(await device.library.verify(hash, bytes)).toBe(true);
	}

	copy.manifest.name = 'Edited conflict copy';
	device.library.save(copyId, copy);
	device.reload();
	expect(await device.engine.resolve(id, note, choice)).toBe(true);
	expect((await device.engine.conflicts()).size).toBe(0);
	expect(device.library.records).toEqual(
		new Map([
			[id, local],
			[copyId, copy]
		])
	);
	expect(await device.sync()).toBe('synced');
	const peer = device === desktop ? phone : desktop;
	expect(await peer.sync()).toBe('synced');
	expect(peer.library.get(id)).toEqual(local);
	expect(peer.library.get(copyId)).toEqual(copy);
});

it('does not recreate the copy when a stale device resolves after the published copy was deleted', async () => {
	const id = 'rig-guard';
	const remote = new SimProvider();
	const desktop = new Device(remote);
	const phone = new Device(remote);
	desktop.library.save(id, await character(desktop, 'Red guard'));
	phone.library.save(id, await character(phone, 'Blue guard'));
	expect(await desktop.sync()).toBe('synced');
	expect(await phone.sync()).toBe('conflict');
	expect(await desktop.sync()).toBe('conflict');
	const [note] = (await desktop.engine.conflicts()).get(id)!;
	const choice = { copy: (body: unknown) => body };
	expect(await desktop.engine.resolve(id, note, choice)).toBe(true);
	const copyId = [...desktop.library.records.keys()].find((key) => key !== id)!;
	const renamed = desktop.library.get(copyId);
	renamed.manifest.name = 'Renamed before first publication';
	desktop.library.save(copyId, renamed);
	expect(await desktop.sync()).toBe('synced');
	desktop.library.remove(copyId);
	expect(await desktop.sync()).toBe('synced');

	expect(await phone.engine.resolve(id, note, choice)).toBe(true);
	expect(phone.library.records.has(copyId)).toBe(false);
	expect(await phone.sync()).toBe('synced');
	expect(phone.library.records.has(copyId)).toBe(false);
});
