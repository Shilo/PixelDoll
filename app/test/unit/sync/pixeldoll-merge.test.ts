import { expect, test } from 'vitest';
import { encodePngBytes } from '../../../src/lib/image/pngraw.ts';
import { makeImg } from '../../../src/lib/image/png.ts';
import { cellHash } from '../../../src/lib/rig/rig.ts';
import type { DressedRecord, StoredProject } from '../../../src/lib/store/project.ts';
import { Engine } from '../../../src/lib/sync/core/engine.ts';
import { MemoryStore } from '../../../src/lib/sync/core/store.ts';
import { pixeldollLibrary, syncedBody } from '../../../src/lib/sync/pixeldoll.ts';
import { SimProvider } from '../../../src/lib/sync/providers/sim.ts';
import { equipmentFixture } from '../equipment-fixture.ts';
import { MemLibrary } from './devices.ts';

async function devices() {
	const remote = new SimProvider();
	const device = () => {
		const library = Object.assign(new MemLibrary(), {
			check: pixeldollLibrary.check,
			checkMerge: pixeldollLibrary.checkMerge,
			refs: pixeldollLibrary.refs,
			verify: pixeldollLibrary.verify,
			policy: pixeldollLibrary.policy
		});
		return { library, engine: new Engine(new MemoryStore(), remote, library) };
	};
	const a = device();
	const b = device();
	const { manifest, images } = await equipmentFixture();
	const initial: StoredProject = { id: 'rig-test', origin: 'studio', savedAt: '', manifest };
	const id = initial.id;
	for (const [hash, img] of images)
		a.library.blobs.set(hash.slice('sha256:'.length), await encodePngBytes(img));
	a.library.records.set(id, syncedBody(initial));
	expect(await a.engine.sync()).toBe('synced');
	expect(await b.engine.sync()).toBe('synced');
	return { a, b, id };
}

test('concurrent moves keep their clip definitions and body frames together', async () => {
	const { a, b, id } = await devices();
	const addMove = (d: typeof a, name: string) => {
		const record = structuredClone(d.library.records.get(id)) as StoredProject;
		const { items, rig } = record.manifest;
		rig.animations.push({ ...rig.animations[0], id: name });
		const layer = items.find(({ id }) => id === rig.baseItem)!.layers[0];
		layer.cells![name] = layer.cells!.rest;
		d.library.records.set(id, record);
	};
	addMove(a, 'walk');
	addMove(b, 'jump');
	expect(await a.engine.sync()).toBe('synced');
	expect(await b.engine.sync()).toBe('conflict');
	expect(await a.engine.sync()).toBe('conflict');

	const live = a.library.records.get(id) as StoredProject;
	const note = (await a.engine.conflicts()).get(id)?.find(({ path }) => !path.length);
	expect(note).toBeDefined();
	for (const record of [live, note!.a as StoredProject, note!.b as StoredProject]) {
		const { items, rig } = record.manifest;
		const layer = items.find(({ id }) => id === rig.baseItem)!.layers[0];
		expect(rig.animations.map(({ id }) => id)).toEqual(Object.keys(layer.cells!));
	}
	expect(b.library.records.get(id)).toEqual(live);
	expect((await b.engine.conflicts()).get(id)).toEqual([note]);
	const beforeResolution = await b.engine.history(id);
	const local = structuredClone(live);
	local.manifest.name = 'Saved after the conflict appeared';
	b.library.records.set(id, local);
	expect(await b.engine.resolve(id, note!, 'other')).toBe(true);
	expect(b.library.records.get(id)).toEqual(note!.b);
	const previous = (await b.engine.history(id)).find(
		(version) => !beforeResolution.some(({ id }) => id === version.id)
	);
	expect(previous).toBeDefined();
	expect(await b.engine.restore(id, previous!.id)).toBe(true);
	expect(b.library.records.get(id)).toEqual(local);
});

test('same-length move replacements retain the frames and pose data of one complete version', async () => {
	const { a, b, id } = await devices();
	const initial = a.library.records.get(id) as DressedRecord;
	const { items, rig } = initial.manifest;
	const base = items.find(({ id }) => id === rig.baseItem)!;
	rig.animations.push(...['walk', 'jump'].map((id) => ({ ...rig.animations[0], id })));
	for (const name of ['walk', 'jump']) base.layers[0].cells![name] = base.layers[0].cells!.rest;
	a.library.records.set(id, initial);
	expect(await a.engine.sync()).toBe('synced');
	expect(await b.engine.sync()).toBe('synced');

	const replaceMove = (d: typeof a, name: string) => {
		const record = structuredClone(initial);
		const { items, rig } = record.manifest;
		const clip = rig.animations.find(({ id }) => id === name)!;
		clip.source = { endpoint: 'replacement' };
		const body = items.find(({ id }) => id === rig.baseItem)!;
		body.layers[0].cells![name] = items.find(({ id }) => id === 'hat')!.layers[0].cells!.rest;
		d.library.records.set(id, record);
		return record;
	};
	const aEdit = replaceMove(a, 'walk');
	const bEdit = replaceMove(b, 'jump');
	expect(await a.engine.sync()).toBe('synced');
	expect(await b.engine.sync()).toBe('conflict');

	const note = (await b.engine.conflicts()).get(id)?.find(({ path }) => !path.length);
	expect([note?.a, note?.b]).toEqual(expect.arrayContaining([aEdit, bEdit]));
});

test('equipping an outfit-only item conflicts with removing its last saved outfit', async () => {
	const { a, b, id } = await devices();
	const initial = a.library.records.get(id) as DressedRecord;
	const hat = initial.manifest.items.find((item) => item.id === 'hat')!;
	Object.assign(hat, { outfitOnly: true });
	initial.dress = { current: { items: { head: null }, variants: {} } };
	a.library.records.set(id, initial);
	expect(await a.engine.sync()).toBe('synced');
	expect(await b.engine.sync()).toBe('synced');

	const aEdit = structuredClone(initial);
	aEdit.manifest.presets = [];
	aEdit.manifest.items = aEdit.manifest.items.filter((item) => item.id !== 'hat');
	aEdit.manifest.materials = aEdit.manifest.materials.filter(
		(material) => material.owner !== 'hat'
	);
	const bEdit = structuredClone(initial);
	bEdit.dress!.current!.items.head = 'hat';
	a.library.records.set(id, aEdit);
	b.library.records.set(id, bEdit);
	expect(await a.engine.sync()).toBe('synced');
	expect(await b.engine.sync()).toBe('conflict');

	const note = (await b.engine.conflicts()).get(id)?.find(({ path }) => !path.length);
	expect([note?.a, note?.b]).toEqual(expect.arrayContaining([aEdit, bEdit]));
});

test('characters created on two devices with the same Export ID both keep it and converge', async () => {
	const { a, b, id } = await devices();
	const knight = (from: typeof a, record: string, name: string) => {
		const body = structuredClone(from.library.records.get(id)) as StoredProject;
		body.manifest.name = name;
		body.manifest.exportId = 'knight';
		from.library.records.set(record, body);
	};
	knight(a, 'rig-knight-a', 'Knight');
	knight(b, 'rig-knight-b', 'Knight');
	expect(await a.engine.sync()).toBe('synced');
	expect(await b.engine.sync()).toBe('synced');
	expect(await a.engine.sync()).toBe('synced');
	// Nothing renames either one: a game may already use the ID. Export surfaces the duplicate instead.
	for (const { library } of [a, b])
		for (const record of ['rig-knight-a', 'rig-knight-b'])
			expect((library.records.get(record) as StoredProject).manifest.exportId).toBe('knight');
	expect(b.library.records).toEqual(a.library.records);
});

test("a stowed look drawn on one device merges with another device's move and brings its artwork", async () => {
	const { a, b, id } = await devices();
	const look = makeImg(64, 64);
	look.data.set([90, 60, 30, 255], (30 * 64 + 34) * 4);
	const hash = await cellHash(look);
	a.library.blobs.set(hash.slice('sha256:'.length), await encodePngBytes(look));
	const stowed = structuredClone(a.library.records.get(id)) as StoredProject;
	stowed.manifest.items.find((item) => item.id === 'hat')!.stow = {
		target: 'back',
		layer: { id: 'stow', role: 'stow_back', z: 130, cells: { rest: { south: [hash] } } },
		provenance: []
	};
	a.library.records.set(id, stowed);
	const moved = structuredClone(b.library.records.get(id)) as StoredProject;
	moved.manifest.rig.animations.push({ ...moved.manifest.rig.animations[0], id: 'walk' });
	const body = moved.manifest.items.find((item) => item.id === moved.manifest.rig.baseItem)!;
	body.layers[0].cells!.walk = body.layers[0].cells!.rest;
	b.library.records.set(id, moved);
	expect(await a.engine.sync()).toBe('synced');
	expect(await b.engine.sync()).toBe('synced');
	const merged = b.library.records.get(id) as StoredProject;
	expect(merged.manifest.items.find((item) => item.id === 'hat')!.stow!.layer.cells).toEqual({
		rest: { south: [hash] }
	});
	expect(merged.manifest.rig.animations.map((clip) => clip.id)).toEqual(['rest', 'walk']);
	expect(b.library.blobs.has(hash.slice('sha256:'.length))).toBe(true);
});
