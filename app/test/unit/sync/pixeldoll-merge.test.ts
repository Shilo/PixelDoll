import { expect, test, vi } from 'vitest';
import { encodePngBytes } from '../../../src/lib/image/pngraw.ts';
import { makeImg } from '../../../src/lib/image/png.ts';
import { cellHash } from '../../../src/lib/rig/rig.ts';
import type { PlayChoices } from '../../../src/lib/store/playChoices.ts';
import type { DressedRecord, StoredProject } from '../../../src/lib/store/project.ts';
import { Engine } from '../../../src/lib/sync/core/engine.ts';
import { MemoryStore } from '../../../src/lib/sync/core/store.ts';
import { jsonStableStringify } from '../../../src/lib/image/hash.ts';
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
	return { a, b, id, remote };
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

test('Play choices made on two devices merge without a question and upload no artwork', async () => {
	const { a, b, id, remote } = await devices();
	const uploaded = remote.putLog.length;
	const choose = (d: typeof a, play: PlayChoices) => {
		const record = structuredClone(d.library.records.get(id)) as StoredProject;
		record.manifest.play = play;
		d.library.records.set(id, record);
	};
	choose(a, { roles: { walk: 'rest', attack: 'swing' }, layering: { on: true, waist: 2 } });
	choose(b, { roles: { walk: 'run', idle: 'rest' }, layering: { on: false, waist: 0 } });
	expect(await a.engine.sync()).toBe('synced');
	expect(await b.engine.sync()).toBe('synced');
	expect(await a.engine.sync()).toBe('synced');

	const live = (a.library.records.get(id) as StoredProject).manifest.play;
	expect((b.library.records.get(id) as StoredProject).manifest.play).toEqual(live);
	expect(live?.roles).toMatchObject({ attack: 'swing', idle: 'rest' });
	expect(['rest', 'run']).toContain(live?.roles?.walk);
	// Only the small revision files: no artwork pack, and no item again.
	expect(remote.putLog.slice(uploaded).filter((path) => /^(packs|objects)\//.test(path))).toEqual(
		[]
	);
});

test.each([
	[
		'the last action',
		{ roles: { walk: 'rest' } },
		undefined,
		{ roles: { walk: 'rest', jump: 'run' } },
		{ roles: { jump: 'run' } }
	],
	[
		'the last action beside another choice',
		{ roles: { walk: 'rest' }, mountAttacks: true },
		{ mountAttacks: true },
		{ roles: { walk: 'rest', jump: 'run' }, mountAttacks: true },
		{ roles: { jump: 'run' }, mountAttacks: true }
	],
	[
		'the waist',
		{ layering: { on: true, waist: 2 } },
		undefined,
		{ layering: { on: false, waist: 2 }, ridingPose: 'rest' },
		{ layering: { on: false, waist: 0 }, ridingPose: 'rest' }
	],
	[
		'every choice on both devices',
		{ roles: { walk: 'rest' }, layering: { on: false, waist: 0 } },
		{ roles: { walk: 'rest' } },
		{ layering: { on: false, waist: 0 } },
		undefined
	]
] as [
	string,
	PlayChoices,
	PlayChoices | undefined,
	PlayChoices | undefined,
	PlayChoices | undefined
][])(
	'setting %s back to Automatic on one device stays while the other changes more',
	async (_name, base, cleared, changed, merged) => {
		for (const swap of [false, true]) {
			const { a, b, id } = await devices();
			const choose = (d: typeof a, play: PlayChoices | undefined) => {
				const record = structuredClone(d.library.records.get(id)) as StoredProject;
				if (play) record.manifest.play = play;
				else delete record.manifest.play;
				d.library.records.set(id, record);
			};
			choose(a, base);
			await a.engine.sync();
			await b.engine.sync();
			choose(swap ? b : a, cleared);
			choose(swap ? a : b, changed);
			for (const { engine } of [a, b, a]) expect(await engine.sync()).toBe('synced');
			for (const { library } of [a, b])
				expect((library.records.get(id) as StoredProject).manifest.play).toEqual(merged);
		}
	}
);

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

test('a damaged stowed look is repaired on the device once, then sync settles', async () => {
	const { a, b, id, remote } = await devices();
	const record = structuredClone(a.library.records.get(id)) as StoredProject;
	// Validation drops a damaged stowed look. The device must keep that repair, or every sync uploads it again.
	(record.manifest.items[0] as { stow?: unknown }).stow = null;
	a.library.records.set(id, record);
	expect(await a.engine.sync()).toBe('synced');
	const puts = remote.stats.puts;
	expect(await a.engine.sync()).toBe('synced');
	expect(await a.engine.sync()).toBe('synced');
	expect(remote.stats.puts).toBe(puts);
	expect((a.library.records.get(id) as StoredProject).manifest.items[0]).not.toHaveProperty('stow');
	// Other devices receive the repaired character.
	expect(await b.engine.sync()).toBe('synced');
	expect((b.library.records.get(id) as StoredProject).manifest.items[0]).not.toHaveProperty('stow');
});

test('a damaged stowed look on a busy character uploads its repair once while the device refuses it', async () => {
	const { a, id, remote } = await devices();
	const record = structuredClone(a.library.records.get(id)) as StoredProject;
	(record.manifest.items[0] as { stow?: unknown }).stow = null;
	a.library.records.set(id, record);
	// The character is open with unsaved edits, so the device refuses to write the repair back.
	a.library.busy = true;
	await a.engine.sync();
	const puts = remote.stats.puts;
	await a.engine.sync();
	await a.engine.sync();
	expect(remote.stats.puts).toBe(puts);
	a.library.busy = false;
	expect(await a.engine.sync()).toBe('synced');
	expect((a.library.records.get(id) as StoredProject).manifest.items[0]).not.toHaveProperty('stow');
	const settled = remote.stats.puts;
	expect(await a.engine.sync()).toBe('synced');
	expect(remote.stats.puts).toBe(settled);
});

test('a pulled damaged stowed look stays repaired when a busy character retries from the cache', async () => {
	const { b, id, remote } = await devices();
	// An older PixelDoll that kept a damaged stowed look, with a layer naming art the cloud never had.
	const strip = (body: unknown) => {
		const copy = structuredClone(body) as StoredProject;
		for (const item of copy.manifest.items) delete (item as { stow?: unknown }).stow;
		return copy;
	};
	const old = Object.assign(new MemLibrary(), {
		check: () => 'ok' as const,
		refs: (body: unknown) => pixeldollLibrary.refs(strip(body)),
		verify: pixeldollLibrary.verify,
		policy: pixeldollLibrary.policy
	});
	const engine = new Engine(new MemoryStore(), remote, old);
	expect(await engine.sync()).toBe('synced');
	const record = structuredClone(old.records.get(id)) as StoredProject;
	(record.manifest.items[0] as { stow?: unknown }).stow = {
		target: 'nowhere',
		layer: {
			id: 'stow',
			role: 'fg',
			z: 1,
			cells: { rest: { south: [`sha256:${'a'.repeat(64)}`] } }
		}
	};
	record.manifest.name = 'Renamed by the old app';
	old.records.set(id, record);
	expect(await engine.sync()).toBe('synced');

	b.library.busy = true;
	await b.engine.sync();
	b.library.busy = false;
	expect(await b.engine.sync()).toBe('synced');
	const pulled = b.library.records.get(id) as StoredProject;
	expect(pulled.manifest.name).toBe('Renamed by the old app');
	expect(pulled.manifest.items[0]).not.toHaveProperty('stow');
});

test('sync hashes an array hole like the null JSON writes for it', () => {
	// Import turns null anchor cells into holes in memory; a revision must hash the same on the device that uploads it
	// and on the one that reads its JSON.
	const cells = [1, 2, 3] as (number | undefined)[];
	delete cells[1];
	expect(jsonStableStringify({ cells })).toBe(
		jsonStableStringify(JSON.parse(JSON.stringify({ cells })))
	);
});

/** The Engine as the older PixelDoll had it: it hashed an array hole as nothing while its JSON stores null. */
async function olderEngine() {
	vi.resetModules();
	vi.doMock('../../../src/lib/image/hash.ts', async (load) => {
		const hash = await load<typeof import('../../../src/lib/image/hash.ts')>();
		return { ...hash, jsonStableStringify: hash.stableStringify };
	});
	const { Engine: OldEngine } = await import('../../../src/lib/sync/core/engine.ts');
	vi.doUnmock('../../../src/lib/image/hash.ts');
	vi.resetModules();
	return OldEngine;
}
/** Anchors with one absent cell, which import keeps as a hole in memory and JSON carries as null. */
function anchorsWithHole(x: number) {
	const cells = [
		[x, 2],
		[3, 4],
		[5, 6]
	] as ([number, number] | undefined)[];
	delete cells[1];
	return {
		hand: { rest: { south: cells } }
	} as unknown as StoredProject['manifest']['rig']['anchors'];
}

test('a character with an absent anchor cell, uploaded by an older PixelDoll, reaches another device', async () => {
	const { a, b, id, remote } = await devices();
	const OldEngine = await olderEngine();
	const old = new OldEngine(new MemoryStore(), remote, a.library);
	expect(await old.sync()).toBe('synced');
	const record = structuredClone(a.library.records.get(id)) as StoredProject;
	// Import keeps an absent anchor cell as a hole in memory; JSON carries it as null.
	record.manifest.rig.anchors = anchorsWithHole(1);
	record.manifest.name = 'With a hole';
	// A transparent frame is a genuine null that must stay null in the old revision id too.
	const layerCells = Object.values(record.manifest.items[0].layers[0].cells!)[0]!;
	const frames = Object.values(layerCells)[0]!;
	frames[frames.length - 1] = null;
	a.library.records.set(id, record);
	expect(await old.sync()).toBe('synced');
	expect(await b.engine.sync()).toBe('synced');
	expect((b.library.records.get(id) as StoredProject).manifest.name).toBe('With a hole');
});

test.each(['kept', 'move removed', 'character deleted'] as const)(
	'an anchor conflict from an older PixelDoll reaches a new device (%s)',
	async (after) => {
		const { a, b, id, remote } = await devices();
		const OldEngine = await olderEngine();
		const oldA = new OldEngine(new MemoryStore(), remote, a.library);
		const oldB = new OldEngine(new MemoryStore(), remote, b.library);
		expect(await oldA.sync()).toBe('synced');
		expect(await oldB.sync()).toBe('synced');
		// Both devices change the same anchor row offline: its conflict note keeps both rows, holes included.
		for (const [device, x] of [
			[a, 1],
			[b, 7]
		] as const) {
			const record = structuredClone(device.library.records.get(id)) as StoredProject;
			record.manifest.rig.anchors = anchorsWithHole(x);
			device.library.records.set(id, record);
		}
		await oldA.sync();
		expect(await oldB.sync()).toBe('conflict');
		expect(await oldA.sync()).toBe('conflict');
		// The note is carried forward even when its row's move, or the whole character, is gone afterwards.
		if (after === 'move removed') {
			const record = structuredClone(a.library.records.get(id)) as StoredProject;
			record.manifest.rig.anchors = {
				hand: {}
			} as unknown as StoredProject['manifest']['rig']['anchors'];
			a.library.records.set(id, record);
		} else if (after === 'character deleted') a.library.remove(id);
		if (after !== 'kept') await oldA.sync();
		const fresh = Object.assign(new MemLibrary(), {
			check: pixeldollLibrary.check,
			checkMerge: pixeldollLibrary.checkMerge,
			refs: pixeldollLibrary.refs,
			verify: pixeldollLibrary.verify,
			policy: pixeldollLibrary.policy
		});
		const engine = new Engine(new MemoryStore(), remote, fresh);
		expect(await engine.sync()).not.toBe('failed');
		expect(fresh.records.has(id)).toBe(after !== 'character deleted');
	}
);

test('an older PixelDoll editing over a newer anchor conflict still reaches a new device', async () => {
	const { a, b, id, remote } = await devices();
	expect(await b.engine.sync()).toBe('synced');
	for (const [device, x] of [
		[a, 1],
		[b, 7]
	] as const) {
		const record = structuredClone(device.library.records.get(id)) as StoredProject;
		record.manifest.rig.anchors = anchorsWithHole(x);
		device.library.records.set(id, record);
	}
	await a.engine.sync();
	expect(await b.engine.sync()).toBe('conflict');
	// The older app reads the newer revision, carries its note on and edits the character.
	const OldEngine = await olderEngine();
	const old = new OldEngine(new MemoryStore(), remote, b.library);
	expect(await old.sync()).toBe('conflict');
	const record = structuredClone(b.library.records.get(id)) as StoredProject;
	record.manifest.name = 'Edited by the old app';
	b.library.records.set(id, record);
	expect(await old.sync()).toBe('conflict');
	// Then both change another anchor row at once, and the older app makes a second note with its own holes.
	expect(await a.engine.sync()).toBe('conflict');
	for (const [device, x] of [
		[a, 2],
		[b, 9]
	] as const) {
		const next = structuredClone(device.library.records.get(id)) as StoredProject;
		const anchors = next.manifest.rig.anchors as unknown as Record<string, unknown>;
		anchors.foot = (anchorsWithHole(x) as unknown as Record<string, unknown>).hand;
		device.library.records.set(id, next);
	}
	await a.engine.sync();
	expect(await old.sync()).toBe('conflict');
	expect((await old.conflicts()).get(id)?.length).toBe(2);
	const fresh = Object.assign(new MemLibrary(), {
		check: pixeldollLibrary.check,
		checkMerge: pixeldollLibrary.checkMerge,
		refs: pixeldollLibrary.refs,
		verify: pixeldollLibrary.verify,
		policy: pixeldollLibrary.policy
	});
	expect(await new Engine(new MemoryStore(), remote, fresh).sync()).toBe('conflict');
	expect((fresh.records.get(id) as StoredProject).manifest.name).toBe('Edited by the old app');
});

test('an earlier version can be restored over a damaged stowed look', async () => {
	const { a, id } = await devices();
	const record = structuredClone(a.library.records.get(id)) as StoredProject;
	record.manifest.name = 'Later';
	a.library.records.set(id, record);
	expect(await a.engine.sync()).toBe('synced');
	const earlier = (await a.engine.history(id)).find((v) => !v.current && !v.deleted);
	expect(earlier).toBeDefined();
	// The device's copy picks up a damaged stowed look before the restore; repairing it must not refuse the restore.
	const damaged = structuredClone(a.library.records.get(id)) as StoredProject;
	(damaged.manifest.items[0] as { stow?: unknown }).stow = null;
	a.library.records.set(id, damaged);
	expect(await a.engine.restore(id, earlier!.id)).toBe(true);
	expect((a.library.records.get(id) as StoredProject).manifest.name).not.toBe('Later');
});
