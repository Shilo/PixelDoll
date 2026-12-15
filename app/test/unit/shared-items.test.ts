import { beforeEach, expect, test, vi } from 'vitest';
import { equipmentFixture, bodyOnly } from './equipment-fixture.ts';
import {
	acceptCopy,
	flipper,
	freeItemName,
	installSharedSnapshot,
	prepareCopy,
	prepareSharedCopy
} from '../../src/lib/equipment/copy.ts';
import { assessCopy } from '../../src/lib/equipment/compatibility.ts';
import { forgetFits, listShared } from '../../src/lib/equipment/shared.ts';
import { loadProject, type StoredProject } from '../../src/lib/store/project.ts';
import { itemExportId, moveExportId } from '../../src/lib/store/identity.ts';
import { decodePngBytes, encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { characterRecordedCost } from '../../src/lib/store/generation.ts';
import { cellHash } from '../../src/lib/rig/rig.ts';
import { flipH } from '../../src/lib/rig/mirror.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { composeCell } from '../../src/lib/compose/compose.ts';
import * as core from '../../src/lib/runtime/paperdoll.js';
import { PAPERDOLL_JS } from '../../src/lib/export/phaser.ts';
import { decodePng } from '../../src/lib/image/png.ts';
import { recolor } from '../../src/lib/dress/dress.ts';
import type { Item, Manifest, Preset, Project } from '../../src/lib/store/manifest.ts';
import { healthOf, unfitText } from '../../src/studio/model.ts';
import { exportManifest, validate } from '../../src/lib/export/generic.ts';
import { exportFiles } from '../../src/lib/export/export.ts';

const memory = vi.hoisted(() => ({
	records: new Map<string, unknown>(),
	blobs: new Map<string, Blob>(),
	writes: 0
}));
vi.mock('../../src/lib/store/db.ts', () => ({
	get: async (_s: string, id: string) => structuredClone(memory.records.get(id)),
	all: async () => [...memory.records.values()].map((r) => structuredClone(r)),
	getBlob: async (hash: string) => memory.blobs.get(hash),
	updateCharacter: async (
		id: string,
		blobs: Map<string, Blob>,
		fn: (record: unknown) => unknown,
		stored?: { keys: Iterable<string>; missing: (key: string) => Error }
	) => {
		for (const key of stored?.keys ?? []) if (!memory.blobs.has(key)) throw stored!.missing(key);
		const record = fn(structuredClone(memory.records.get(id)));
		for (const [hash, blob] of blobs) memory.blobs.set(hash, blob);
		memory.records.set(id, structuredClone(record));
		memory.writes++;
	}
}));
beforeEach(() => {
	memory.records.clear();
	memory.blobs.clear();
	memory.writes = 0;
	forgetFits();
});

async function store(
	id: string,
	p: Project,
	extra: Partial<StoredProject> & { dress?: { current?: Pick<Preset, 'items' | 'variants'> } } = {}
) {
	for (const [hash, im] of p.images)
		memory.blobs.set(
			hash.slice(7),
			new Blob([(await encodePngBytes(im)) as Uint8Array<ArrayBuffer>], { type: 'image/png' })
		);
	memory.records.set(id, {
		id,
		savedAt: '2026-11-01T00:00:00.000Z',
		origin: 'studio',
		manifest: p.manifest,
		...extra
	});
}
const named = (p: Project, name: string) => {
	p.manifest.name = name;
	return p;
};
const hatOf = (p: Project) => p.manifest.items.find((it) => it.id === 'hat')!;
const worn = (p: Project, items: Preset['items'], variants: Preset['variants'] = {}) =>
	composeCell(recolor(p, variants), items, 'rest', 'south', 0);

test('a shared preview does not write and rechecks a new category name before keeping it', async () => {
	const source = await equipmentFixture();
	const target = bodyOnly(await equipmentFixture());
	const head = source.manifest.slots.find(({ id }) => id === 'head')!;
	const slot = { ...head, id: 'custom-crown', label: 'Crowns', origin: 'head' as const };
	source.manifest.slots.push(slot);
	const hat = hatOf(source);
	hat.slot = slot.id;
	const copy = await prepareSharedCopy(
		'rig-source',
		source.manifest,
		hat,
		{},
		target.manifest,
		source.images
	);
	expect(copy).not.toBeNull();
	expect(memory.writes).toBe(0);
	expect(target.manifest.items.some(({ slot: id }) => id === slot.id)).toBe(false);
	target.manifest.slots.push({ ...slot, id: 'same-label' });
	expect(() => installSharedSnapshot(target.manifest, copy!)).toThrow(/already called Crowns/);
	expect(target.manifest.items.some(({ slot: id }) => id === slot.id)).toBe(false);
});

test('other characters’ finished items are listed once, without this character’s own duplicates', async () => {
	const target = named(await equipmentFixture(), 'Target');
	await store('rig-target', target);
	// Same slot and request as the target's own hat: hidden.
	await store('rig-same', named(await equipmentFixture(), 'Same hat'));
	const older = named(await equipmentFixture(), 'Older'),
		newer = named(await equipmentFixture(), 'Newer');
	Object.assign(hatOf(older), { prompt: 'a red hood', name: 'Old hood' });
	Object.assign(hatOf(newer), {
		prompt: 'A red  Hood',
		name: 'New hood',
		provenance: [{ createdAt: '2026-11-05T00:00:00.000Z', produced: [] }]
	});
	await store('rig-older', older);
	await store('rig-newer', newer);
	// A draft, a dev rig and the bodies are never offered.
	const draft = named(await equipmentFixture(), 'Draft'),
		dev = named(await equipmentFixture(), 'Dev');
	Object.assign(hatOf(draft), { prompt: 'a draft cap', status: 'draft' });
	Object.assign(hatOf(dev), { prompt: 'a dev cap' });
	await store('rig-draft', draft);
	await store('rig-dev', dev, { origin: 'dev' });
	const { items: list } = await listShared('rig-target', target.manifest);
	expect(list.map((x) => [x.sourceId, x.sourceName, x.item.name])).toEqual([
		['rig-newer', 'Newer', 'New hood']
	]);
	// The open character's own items never list; another character's hood is its duplicate.
	expect(
		(await listShared('rig-newer', newer.manifest)).items.map((x) => [x.sourceId, x.item.prompt])
	).toEqual([['rig-target', 'hat']]);
});

test('promptless items with the same local ID are distinct unless they share a copy origin', async () => {
	const target = await equipmentFixture(),
		source = await equipmentFixture();
	hatOf(target).prompt = hatOf(source).prompt = '';
	hatOf(source).copiedFrom = { id: 'rig-unknown', name: 'Unknown' };
	await store('rig-target', target);
	await store('rig-source', source);
	expect(
		(await listShared('rig-target', target.manifest)).items.map((entry) => entry.sourceId)
	).toEqual(['rig-source']);
	const copy = await acceptCopy('rig-source', 'hat', 'rig-target');
	expect(copy?.copiedFrom).toMatchObject({ id: 'rig-source', item: 'hat' });
	const repeated = await acceptCopy('rig-source', 'hat', 'rig-target');
	expect(repeated?.id).toBe(copy?.id);
	const loaded = await loadProject('rig-target');
	expect((await listShared('rig-target', loaded.project.manifest)).items).toEqual([]);
});

test('an identical body copies the item pixel for pixel, as an independent item with its own colors', async () => {
	const source = named(await equipmentFixture(), 'Knight');
	const receipt = {
		endpoint: '/edit-animation-v2',
		requestHash: 'sha256:source-hat' as const,
		params: {},
		seed: 1,
		createdAt: '2026-11-01T00:00:00.000Z',
		produced: [],
		usage: { generations: 10 }
	};
	hatOf(source).provenance = [receipt];
	await store('rig-source', source, {
		dress: { current: { items: { body: 'base', head: 'hat' }, variants: { hat: 'blue' } } }
	});
	await store('rig-target', named(bodyOnly(await equipmentFixture()), 'Squire'));
	const item = (await acceptCopy('rig-source', 'hat', 'rig-target'))!;
	expect(item.id).not.toBe('hat');
	const copied = await loadProject('rig-target'),
		m = copied.project.manifest,
		own = m.materials.filter((mat) => mat.owner === item.id);
	expect(m.items.find((it) => it.id === item.id)).toEqual(item);
	expect(item.materials).toEqual(own.map((mat) => mat.id));
	expect(own.map((mat) => [mat.id === 'hat', mat.defaultVariant, mat.linkTo])).toEqual([
		[false, 'blue', undefined]
	]);
	expect(item.coverage).toEqual(['rest/south/0']);
	expect(item.baseHash).toBe(m.rig.baseHash);
	expect(item.copiedFrom?.inheritedReceipts).toBe(1);
	expect(characterRecordedCost(m).generations).toBe(0);
	m.items
		.find((it) => it.id === item.id)!
		.provenance.push({
			...receipt,
			requestHash: 'sha256:target-fit',
			usage: { generations: 3 }
		});
	expect(characterRecordedCost(m).generations).toBe(3);
	// The source's current colors are the copy's defaults: no outfit selection needed.
	expect(worn(copied.project, { body: 'base', head: item.id })).toEqual(
		worn(source, { body: 'base', head: 'hat' }, { hat: 'blue' })
	);
	expect(worn(copied.project, { body: 'base', head: item.id }, { [own[0].id]: 'red' })).toEqual(
		worn(source, { body: 'base', head: 'hat' }, { hat: 'red' })
	);
	// The source keeps its own item and materials.
	const after = memory.records.get('rig-source') as StoredProject;
	expect(after.manifest).toEqual(source.manifest);
});

test('one body whose color split marked a frame differently on each character still copies that view', async () => {
	// Adding a move marks shirt and shorts again on every stored body frame: one blue low bit per gray pixel.
	const marked = async (name: string, blue: number) => {
		const p = named(await equipmentFixture(), name),
			row = p.manifest.items[0].layers[0].cells!.rest!.south!,
			body = makeImg(64, 64);
		p.manifest.rig.rest = { south: { image: row[0]!, keypoints: [] } };
		body.data.set(p.images.get(row[0]!)!.data);
		body.data.set([150, 150, blue, 255], (40 * 64 + 20) * 4);
		row[0] = await cellHash(body);
		p.images.set(row[0], body);
		return p;
	};
	await store('rig-source', await marked('Knight', 150));
	const target = bodyOnly(await marked('Squire', 151));
	await store('rig-target', target);
	expect(
		(await listShared('rig-target', target.manifest)).items.map((x) => [x.fit, x.cells])
	).toEqual([['copy', ['rest/south/0']]]);
	const item = (await acceptCopy('rig-source', 'hat', 'rig-target'))!;
	expect(item.unfitted).toBeUndefined();
	expect(item.coverage).toEqual(['rest/south/0']);
	// No reference and no frame in common (every frame marked again): the first frame both store decides.
	const lone = bodyOnly(await marked('Lone', 151));
	delete lone.manifest.rig.rest;
	await store('rig-lone', lone);
	expect((await acceptCopy('rig-source', 'hat', 'rig-lone'))!.unfitted).toBeUndefined();
	// Skin that differs is another body, however small the difference.
	const other = bodyOnly(await marked('Page', 150)),
		row = other.manifest.items[0].layers[0].cells!.rest!.south!,
		skin = makeImg(64, 64);
	skin.data.set(other.images.get(row[0]!)!.data);
	skin.data.set([180, 120, 91, 255], (50 * 64 + 20) * 4);
	row[0] = await cellHash(skin);
	other.images.set(row[0], skin);
	await store('rig-other', other);
	expect((await acceptCopy('rig-source', 'hat', 'rig-other'))!.unfitted).toBeDefined();
});

async function otherBody(name: string, pivot = { x: 32, y: 56 }) {
	const target = named(bodyOnly(await equipmentFixture()), name),
		body = makeImg(64, 64);
	body.data.set([10, 20, 30, 255], (40 * 64 + 20) * 4);
	const hash = await cellHash(body);
	target.images.set(hash, body);
	target.manifest.items[0].layers[0].cells = { rest: { south: [hash] } };
	target.manifest.rig.pivot = pivot;
	return target;
}

test('a different body on the same canvas wears the item as drawn, unfitted, at its place in the frame', async () => {
	const source = named(await equipmentFixture(), 'Knight');
	// Body px the hat hides on its own body: another body's px, never cut from this one.
	hatOf(source).baseCut = { rest: { south: [[50 * 64 + 20]] } };
	await store('rig-source', source);
	const target = await otherBody('Squire', { x: 30, y: 54 });
	await store('rig-target', target);
	const { items: listed } = await listShared('rig-target', target.manifest);
	expect(listed.map((x) => x.fit)).toEqual(['unfitted']);
	const item = (await acceptCopy('rig-source', 'hat', 'rig-target'))!;
	expect(item).toMatchObject({ unfitted: [], coverage: ['rest/south/0'] });
	expect(item.baseCut).toBeUndefined();
	// Drawn on the rig cell, so it stays there although the pivots differ (32, 56 there; 30, 54 here).
	expect(item.layers[0].pivot).toBeUndefined();
	expect(item.layers[0].cells).toEqual(hatOf(source).layers[0].cells);
	const copied = (await loadProject('rig-target')).project,
		hat = worn(copied, { head: item.id }),
		at = (x: number, y: number) => [...hat.data.slice((y * 64 + x) * 4, (y * 64 + x) * 4 + 4)];
	expect(at(20, 18)).toEqual([120, 120, 120, 255]);
	// Never offered on from here: the original is.
	await store('rig-third', named(bodyOnly(await equipmentFixture()), 'Page'));
	const third = (await listShared('rig-third', (await loadProject('rig-third')).project.manifest))
		.items;
	expect(third.map((x) => [x.sourceId, x.fit])).toEqual([['rig-source', 'copy']]);
});

test('a different frame size or camera is still worn as drawn, unscaled, centered and on the same ground', async () => {
	await store('rig-source', named(await equipmentFixture(), 'Knight'));
	const giant = named(bodyOnly(await equipmentFixture()), 'Giant'),
		body = makeImg(96, 96);
	body.data.set([10, 20, 30, 255], (80 * 96 + 40) * 4);
	const hash = await cellHash(body);
	giant.images.set(hash, body);
	giant.manifest.items[0].layers[0].cells = { rest: { south: [hash] } };
	Object.assign(giant.manifest.rig, {
		cell: { w: 96, h: 96 },
		pivot: { x: 48, y: 88 },
		directions: [{ id: 'south' }, { id: 'north', mirrorOf: 'south' }]
	});
	await store('rig-giant', giant);
	expect((await listShared('rig-giant', giant.manifest)).items.map((x) => x.fit)).toEqual([
		'unfitted'
	]);
	const item = (await acceptCopy('rig-source', 'hat', 'rig-giant'))!;
	// Its own 64 px canvas, centered across the 96 px cell, its pivot row (56) on the giant's (88).
	expect(item).toMatchObject({
		unfitted: [{ how: 'size', from: '64' }],
		coverage: ['rest/south/0']
	});
	expect(item.layers[0]).toMatchObject({ cell: { w: 64, h: 64 }, pivot: { x: 32, y: 56 } });
	const p = (await loadProject('rig-giant')).project;
	const art = composeCell(p, { head: item.id }, 'rest', 'south', 0),
		at = (x: number, y: number) => [...art.data.slice((y * 96 + x) * 4, (y * 96 + x) * 4 + 4)];
	expect(at(20 + 16, 18 + 32)).toEqual([120, 120, 120, 255]);
	expect((await exportFiles(p, { engines: ['generic'], baked: false })).errors).toEqual([]);
	// Another camera on the same canvas.
	const side = await otherBody('Side');
	side.manifest.rig.view = 'side';
	await store('rig-side', side);
	expect((await acceptCopy('rig-source', 'hat', 'rig-side'))?.unfitted).toEqual([]);
});

test('an odd width difference on a mirrored body gains one transparent column, so the item centers and exports', async () => {
	const source = named(await equipmentFixture(), 'Knight');
	await store('rig-source', source);
	const odd = named(bodyOnly(await equipmentFixture()), 'Odd'),
		body = makeImg(65, 65);
	body.data.set([10, 20, 30, 255], (60 * 65 + 30) * 4);
	const hash = await cellHash(body);
	odd.images.set(hash, body);
	odd.manifest.items[0].layers[0].cells = { rest: { south: [hash] } };
	Object.assign(odd.manifest.rig, {
		cell: { w: 65, h: 65 },
		pivot: { x: 32, y: 57 },
		directions: [{ id: 'south' }, { id: 'north', mirrorOf: 'south' }]
	});
	await store('rig-odd', odd);
	const item = (await acceptCopy('rig-source', 'hat', 'rig-odd'))!;
	expect(item.layers[0]).toMatchObject({ cell: { w: 65, h: 64 }, pivot: { x: 32, y: 56 } });
	const p = (await loadProject('rig-odd')).project,
		wide = p.images.get(item.layers[0].cells!.rest!.south![0]!)!;
	expect([wide.w, wide.h]).toEqual([65, 64]);
	// Every source pixel is where it was in its own canvas; only the new right column is empty.
	const at = (x: number, y: number) => [...wide.data.slice((y * 65 + x) * 4, (y * 65 + x) * 4 + 4)];
	expect(at(20, 18)).toEqual([120, 120, 120, 255]);
	expect(at(64, 18)).toEqual([0, 0, 0, 0]);
	expect((await exportFiles(p, { engines: ['generic'], baked: false })).errors).toEqual([]);
});

test('an unevenly padded layer from a body that mirrors nothing is centered on a mirrored body rather than refused', async () => {
	const source = named(await equipmentFixture(), 'Knight'),
		hat = hatOf(source),
		wide = makeImg(96, 64);
	wide.data.set([120, 120, 120, 255], (18 * 96 + 40) * 4);
	const h = await cellHash(wide);
	source.images.set(h, wide);
	// 20 px of padding on the left of the body cell, 12 on the right: fine where nothing mirrors.
	Object.assign(hat.layers[0], {
		cell: { w: 96, h: 64 },
		pivot: { x: 52, y: 56 },
		cells: { rest: { south: [h] } }
	});
	await store('rig-source', source);
	const target = await otherBody('Squire');
	target.manifest.rig.directions = [{ id: 'south' }, { id: 'north', mirrorOf: 'south' }];
	await store('rig-target', target);
	const item = (await acceptCopy('rig-source', 'hat', 'rig-target'))!;
	expect(item.layers[0]).toMatchObject({ cell: { w: 96, h: 64 }, pivot: { x: 48, y: 56 } });
	const p = (await loadProject('rig-target')).project;
	expect((await exportFiles(p, { engines: ['generic'], baked: false })).errors).toEqual([]);
});

test('a standing move takes the item’s standing frame; another move the item lacks hides it, and both are noted', async () => {
	await store('rig-source', named(await equipmentFixture(), 'Knight'));
	const target = await otherBody('Dancer'),
		stand = target.manifest.items[0].layers[0].cells!.rest!.south![0];
	target.manifest.rig.animations = [
		{ id: 'default', cells: 1, frames: [{ cell: 0, ms: 100 }], loop: true },
		{
			id: 'dance',
			cells: 2,
			frames: [0, 1].map((cell) => ({ cell, ms: 100 })),
			loop: true
		}
	];
	target.manifest.items[0].layers[0].cells = {
		default: { south: [stand] },
		dance: { south: [stand, stand] }
	};
	await store('rig-target', target);
	const item = (await acceptCopy('rig-source', 'hat', 'rig-target'))!;
	// The standing move shows the item's first frame (its source has no standing move); the dance has no art: it hides there.
	expect(item).toMatchObject({
		coverage: ['default/south/0'],
		unfitted: [{ how: 'standing', anim: 'default', from: 'rest' }]
	});
	expect(item.layers[0].cells?.dance).toBeUndefined();
});

test('a move with another frame count is spread over this character’s frames, and that is noted', async () => {
	const source = named(await equipmentFixture(), 'Knight');
	const target = await otherBody('Squire'),
		cells = target.manifest.items[0].layers[0].cells!;
	target.manifest.rig.animations.push({
		id: 'walk',
		cells: 4,
		frames: [0, 1, 2, 3].map((cell) => ({ cell, ms: 100 })),
		loop: true
	});
	cells.walk = { south: Array(4).fill(cells.rest!.south![0]) };
	source.manifest.rig.animations.push({
		id: 'walk',
		cells: 2,
		frames: [0, 1].map((cell) => ({ cell, ms: 100 })),
		loop: true
	});
	const hat = hatOf(source),
		first = hat.layers[0].cells!.rest!.south![0]!,
		second = [...source.images.keys()].find(
			(h) => h !== first && h !== source.manifest.items[0].layers[0].cells!.rest!.south![0]
		)! as typeof first;
	hat.coverage!.push('walk/south/0', 'walk/south/1');
	hat.layers[0].cells!.walk = { south: [first, second] };
	await store('rig-source', source);
	await store('rig-target', target);
	const item = (await acceptCopy('rig-source', 'hat', 'rig-target'))!;
	// Frame i of 4 wears source frame floor(i * 2 / 4): the walk keeps its step.
	expect(item.layers[0].cells?.walk?.south).toEqual([first, first, second, second]);
	expect(item.unfitted).toEqual([{ how: 'retimed', anim: 'walk', from: '2' }]);
});

test('a view the item lacks hides it there rather than borrow another view', async () => {
	await store('rig-source', named(await equipmentFixture(), 'Knight'));
	const target = await otherBody('Squire'),
		layer = target.manifest.items[0].layers[0];
	target.manifest.rig.directions = [{ id: 'south' }, { id: 'south-east' }];
	layer.cells = {
		rest: { south: layer.cells!.rest!.south, 'south-east': layer.cells!.rest!.south }
	};
	await store('rig-target', target);
	const item = (await acceptCopy('rig-source', 'hat', 'rig-target'))!;
	expect(item.coverage).toEqual(['rest/south/0']);
	expect(item.layers[0].cells?.rest?.['south-east']).toBeUndefined();
	expect(item.unfitted).toEqual([]);
});

test('a layer export would refuse is the one item that cannot be worn: nothing is written', async () => {
	const source = named(await equipmentFixture(), 'Knight');
	// Wider than any export takes (256 px).
	Object.assign(hatOf(source).layers[0], { cell: { w: 300, h: 64 }, pivot: { x: 150, y: 56 } });
	await store('rig-source', source);
	const giant = await otherBody('Giant');
	giant.manifest.rig.cell = { w: 96, h: 96 };
	await store('rig-giant', giant);
	expect((await listShared('rig-giant', giant.manifest)).items.map((x) => x.fit)).toEqual([
		'remake'
	]);
	expect(await acceptCopy('rig-source', 'hat', 'rig-giant')).toBeNull();
	expect(memory.writes).toBe(0);
});

test('a padded unfitted layer keeps its place and its padding around this pivot, so mirrored views still export', async () => {
	const source = named(await equipmentFixture(), 'Knight'),
		hat = hatOf(source),
		padded = makeImg(96, 96);
	padded.data.set([120, 120, 120, 255], (34 * 96 + 36) * 4);
	const h = await cellHash(padded);
	source.images.set(h, padded);
	Object.assign(hat.layers[0], {
		cell: { w: 96, h: 96 },
		pivot: { x: 48, y: 72 },
		cells: { rest: { south: [h] } }
	});
	await store('rig-source', source);
	const target = await otherBody('Squire', { x: 30, y: 54 });
	target.manifest.rig.directions = [{ id: 'south' }, { id: 'north', mirrorOf: 'south' }];
	await store('rig-target', target);
	const item = (await acceptCopy('rig-source', 'hat', 'rig-target'))!;
	expect(item.layers[0]).toMatchObject({ cell: { w: 96, h: 96 }, pivot: { x: 46, y: 70 } });
	const p = (await loadProject('rig-target')).project,
		art = worn(p, { head: item.id }),
		at = (x: number, y: number) => [...art.data.slice((y * 64 + x) * 4, (y * 64 + x) * 4 + 4)];
	expect(at(20, 18)).toEqual([120, 120, 120, 255]);
	expect(validate(p)).toEqual([]);
	const out = await exportFiles(p, { engines: ['generic'], baked: false });
	expect(out.errors).toEqual([]);
	expect(out.warnings).toEqual([
		'hat: worn as drawn for another body, not fitted to this character.'
	]);
});

test('exact frames win over wearing the whole item unfitted: a partly matching body gets a partial exact copy', async () => {
	const source = named(await equipmentFixture(), 'Knight'),
		hat = hatOf(source),
		walk = { id: 'walk', cells: 1, frames: [{ cell: 0, ms: 100 }], loop: true };
	source.manifest.rig.animations.push(walk);
	hat.coverage!.push('walk/south/0');
	hat.layers[0].cells!.walk = { south: [hat.layers[0].cells!.rest!.south![0]] };
	source.manifest.items[0].layers[0].cells!.walk = {
		south: [source.manifest.items[0].layers[0].cells!.rest!.south![0]]
	};
	await store('rig-source', source);
	// The same standing body; its walk was drawn differently.
	const target = named(bodyOnly(await equipmentFixture()), 'Squire'),
		other = await otherBody('Other');
	target.manifest.rig.animations.push(walk);
	target.manifest.items[0].layers[0].cells!.walk = {
		south: [other.manifest.items[0].layers[0].cells!.rest!.south![0]]
	};
	for (const [h, im] of other.images) target.images.set(h, im);
	await store('rig-target', target);
	// The listing says which cells it covers here, so its tile can warn that it hides in the walk.
	expect(
		(await listShared('rig-target', target.manifest)).items.map((x) => [x.fit, x.cells])
	).toEqual([['copy', ['rest/south/0']]]);
	const item = (await acceptCopy('rig-source', 'hat', 'rig-target'))!;
	expect(item.unfitted).toBeUndefined();
	expect(item.coverage).toEqual(['rest/south/0']);
});

test('an unfitted copy needs a look and is named in export warnings', async () => {
	await store('rig-source', named(await equipmentFixture(), 'Knight'));
	await store('rig-target', await otherBody('Squire'));
	const item = (await acceptCopy('rig-source', 'hat', 'rig-target'))!;
	const p = (await loadProject('rig-target')).project;
	expect(healthOf(p.manifest, item)).toBe('unfitted');
	expect(exportManifest(p, { engines: ['generic'], baked: false }).warnings).toEqual([
		'hat: worn as drawn for another body, not fitted to this character.'
	]);
});

test('views both characters mirror are covered by their drawn source view', async () => {
	const source = await equipmentFixture(),
		target = bodyOnly(await equipmentFixture());
	for (const p of [source, target])
		p.manifest.rig.directions = [{ id: 'south' }, { id: 'north', mirrorOf: 'south' }];
	const frames = flipper(async (h) => source.images.get(h)!),
		{ made } = frames;
	const assessment = await assessCopy(source.manifest, hatOf(source), target.manifest, frames);
	expect(assessment).toMatchObject({
		fits: true,
		matches: [{ source: 'rest/south/0', target: 'rest/south/0' }]
	});
	const copy = (await prepareCopy(source.manifest, 'hat', {}, target.manifest, frames))!;
	expect(copy.item.layers[0].cells).toEqual(hatOf(source).layers[0].cells);
	expect(copy.item.coverage).toEqual(['rest/south/0']);
	expect(made.size).toBe(0); // nothing needed flipping
});

test('a target with a move view without poses still keeps the standing references for future fitting', async () => {
	const source = await equipmentFixture();
	// A set-up standing: measured rest view, the standing move posed from it, and the item's dressed standing view.
	const points = LABELS.map((label, i) => ({ label, x: 0.3 + i * 0.01, y: 0.3 + i * 0.015 }));
	const standing = source.manifest.items.find((item) => item.slot === 'body')!.layers[0].cells!
		.rest!.south![0]!;
	source.manifest.rig.rest = { south: { image: standing, keypoints: points } };
	source.manifest.rig.animations[0].sources = {
		south: {
			route: 'import',
			reference: standing,
			keypoints: [points],
			motion: 'imported-rest',
			provenance: []
		}
	};
	hatOf(source).dressed = { south: standing };
	const target = bodyOnly(source);
	const frames = flipper(async (h) => source.images.get(h)!);
	expect(
		(await assessCopy(source.manifest, hatOf(source), target.manifest, frames)).canExtend
	).toBe(true);
	// A move kept without poses in its view (no sources there): equipment is not fitted there yet, nothing else changes.
	const rig = target.manifest.rig,
		body = target.manifest.items.find((item) => item.id === rig.baseItem)!;
	rig.animations.push({ ...structuredClone(rig.animations[0]), id: 'walk', sources: undefined });
	body.layers[0].cells!.walk = structuredClone(body.layers[0].cells!.rest);
	expect(
		(await assessCopy(source.manifest, hatOf(source), target.manifest, frames)).canExtend
	).toBe(true);
	// Stored poses that are present but incomplete still refuse.
	rig.animations[1].sources = {
		south: { ...rig.animations[0].sources!.south!, motion: 'estimated', keypoints: [] }
	};
	expect(
		(await assessCopy(source.manifest, hatOf(source), target.manifest, frames)).canExtend
	).toBe(false);
});

test('deleting the source removes its entry while the copy stays intact', async () => {
	const source = named(await equipmentFixture(), 'Knight');
	// The most recent of equal items is offered: keep the original ahead of its copy.
	hatOf(source).provenance = [
		{ createdAt: '2027-01-01T00:00:00.000Z' } as Item['provenance'][number]
	];
	await store('rig-source', source);
	const target = named(bodyOnly(await equipmentFixture()), 'Squire'),
		third = named(bodyOnly(await equipmentFixture()), 'Page');
	await store('rig-target', target);
	await store('rig-third', third);
	const item = (await acceptCopy('rig-source', 'hat', 'rig-target'))!;
	const expected = worn((await loadProject('rig-target')).project, { body: 'base', head: item.id });
	const sources = async () =>
		(await listShared('rig-third', third.manifest)).items.map((x) => x.sourceId);
	expect(await sources()).toEqual(['rig-source']);
	memory.records.delete('rig-source'); // blobs stay, as when a character is deleted
	// The copy is an ordinary item of its character, so it is offered from there now.
	expect(await sources()).toEqual(['rig-target']);
	await expect(acceptCopy('rig-source', 'hat', 'rig-third')).rejects.toThrow('was removed');
	const reopened = await loadProject('rig-target');
	expect(worn(reopened.project, { body: 'base', head: item.id })).toEqual(expected);
});

test('the bundled demo shares its items: listed from memory, and a copy writes the images it needs', async () => {
	const demo = named(await equipmentFixture(), 'Adventurer'),
		bundled = {
			id: 'fixture:demo',
			manifest: demo.manifest,
			variants: {},
			images: demo.images
		};
	const target = named(bodyOnly(await equipmentFixture()), 'Squire');
	await store('rig-target', target);
	// Only the target is stored: the demo's hat image is not.
	memory.blobs.delete(hatOf(demo).layers[0].cells!.rest!.south![0]!.slice(7));
	const { items } = await listShared('rig-target', target.manifest, undefined, [bundled]);
	expect(items.map((x) => [x.sourceId, x.fit])).toEqual([['fixture:demo', 'copy']]);
	const item = (await acceptCopy('fixture:demo', 'hat', 'rig-target', bundled))!;
	expect(item.copiedFrom).toEqual({
		id: 'fixture:demo',
		name: 'Adventurer',
		item: 'hat',
		inheritedReceipts: hatOf(demo).provenance.length
	});
	expect(memory.blobs.has(item.layers[0].cells!.rest!.south![0]!.slice(7))).toBe(true);
	const copied = await loadProject('rig-target');
	expect(worn(copied.project, { body: 'base', head: item.id })).toEqual(
		worn(demo, { body: 'base', head: 'hat' })
	);
});

test('an imported ZIP lists only its own items, and a name in use is kept as “Name 2”', async () => {
	const target = named(await equipmentFixture(), 'Squire');
	await store('rig-target', target);
	const saved = named(await equipmentFixture(), 'Saved');
	Object.assign(hatOf(saved), { prompt: 'a saved cap' });
	await store('rig-saved', saved);
	const zip = named(await equipmentFixture(), 'Friend');
	Object.assign(hatOf(zip), { prompt: 'a red hood', name: hatOf(target).name });
	const source = { id: 'zip:friend', manifest: zip.manifest, variants: {}, images: zip.images };
	const { items } = await listShared('rig-target', target.manifest, undefined, [source], {
		saved: false
	});
	expect(items.map((x) => [x.sourceId, x.item.prompt, x.fit])).toEqual([
		['zip:friend', 'a red hood', 'copy']
	]);
	// The wardrobe's own listing still offers the saved characters.
	expect((await listShared('rig-target', target.manifest)).items.map((x) => x.sourceId)).toEqual([
		'rig-saved'
	]);
	const item = (await acceptCopy('zip:friend', 'hat', 'rig-target', source, {
		numberName: true
	}))!;
	const name = hatOf(target).name;
	expect(item.name).toBe(`${name} 2`);
	expect(item.exportId).toBe(`${itemExportId(hatOf(target))}_2`);
	expect(item.copiedFrom).toEqual({
		id: 'zip:friend',
		name: 'Friend',
		item: 'hat',
		inheritedReceipts: hatOf(zip).provenance.length
	});
	expect(freeItemName(`${name} 2`, [...target.manifest.items, item])).toBe(`${name} 3`);
});

test('a copy saved before fit notes were recorded (unfitted: true) still reads, as one without notes', async () => {
	const m = (await equipmentFixture()).manifest;
	expect(unfitText(m, 'Knight', true)).toBe(
		'Drawn for Knight’s body, so it may float, clip or leave gaps.'
	);
	expect(unfitText(m, 'Knight', [{ how: 'size', from: '48' }])).toBe(
		'Drawn for Knight’s body, so it may float, clip or leave gaps. Drawn at 48 px.'
	);
});

test('the exported runtime equips an unfitted copy and draws it exactly as the app does, hidden where it has no art', async () => {
	// Another frame size and a move the item has no art for: the copy's cells are baked, so the public API needs nothing else.
	await store('rig-source', named(await equipmentFixture(), 'Knight'));
	const giant = named(bodyOnly(await equipmentFixture()), 'Giant'),
		body = makeImg(96, 96);
	body.data.set([10, 20, 30, 255], (80 * 96 + 40) * 4);
	const hash = await cellHash(body);
	giant.images.set(hash, body);
	giant.manifest.items[0].layers[0].cells = {
		rest: { south: [hash] },
		jump: { south: [hash, hash] }
	};
	Object.assign(giant.manifest.rig, {
		cell: { w: 96, h: 96 },
		pivot: { x: 48, y: 88 },
		directions: [{ id: 'south' }, { id: 'north', mirrorOf: 'south' }],
		animations: [
			...giant.manifest.rig.animations,
			{ id: 'jump', cells: 2, frames: [0, 1].map((cell) => ({ cell, ms: 100 })), loop: true }
		]
	});
	await store('rig-giant', giant);
	const item = (await acceptCopy('rig-source', 'hat', 'rig-giant'))!;
	const app = (await loadProject('rig-giant')).project;
	const out = await exportFiles(app, { engines: ['phaser'], baked: false, includeEditable: true });
	expect(out.errors).toEqual([]);
	const file = (name: string) => out.entries.find((e) => e.name === name)!.data;
	const manifest: Manifest = JSON.parse(new TextDecoder().decode(file('manifest.json')));
	const exportId = itemExportId(item);
	const exportedItem = manifest.items.find(({ id }) => id === exportId)!;
	expect(core.validEquipment(manifest, 'head', exportId)).toBe(true);
	const layer = item.layers[0];
	const { w, h } = core.layerFrame(app.manifest.rig, layer);
	for (const [clip, path] of Object.entries(exportedItem.layers[0].sheets!)) {
		const grid = await decodePngBytes(file(path));
		const moves = app.manifest.rig.animations;
		const { id: savedClip, cells } = moves.find((move) => moveExportId(move, moves) === clip)!;
		// North mirrors south, so the sheet stores south's row once and readers flip it.
		expect({ w: grid.w, h: grid.h }).toEqual({ w: cells * w, h });
		for (const { id: dir } of manifest.rig.directions)
			for (let cell = 0; cell < cells; cell++) {
				const expected = core.cellImg(app, layer, savedClip, dir, cell) ?? makeImg(w, h);
				const { row, flipX } = core.sheetFacing(manifest, dir);
				const pixels = makeImg(w, h);
				for (let y = 0; y < h; y++) {
					const start = ((row * h + y) * grid.w + cell * w) * 4;
					pixels.data.set(grid.data.subarray(start, start + w * 4), y * w * 4);
				}
				expect(flipX ? flipH(pixels) : pixels).toEqual(expected);
			}
	}

	// The separate editable copy preserves the saved representation for a PixelDoll round-trip.
	const exported: Project = {
		manifest: JSON.parse(new TextDecoder().decode(file('.pixeldoll/project.json'))).manifest,
		images: new Map()
	};
	for (const h of new Set([hash, ...item.layers[0].cells!.rest!.south!.filter((x) => !!x)]))
		exported.images.set(
			h!,
			await decodePng(
				new Blob([file(`.pixeldoll/cells/${h!.slice(7)}.png`) as Uint8Array<ArrayBuffer>])
			)
		);
	const runtime = new Function(
		PAPERDOLL_JS.replace(/^export /gm, '') + '\nreturn { composeCell, bakedFrame, validEquipment };'
	)() as Pick<typeof core, 'composeCell' | 'bakedFrame' | 'validEquipment'>;
	const outfit = { body: 'base', head: item.id };
	expect(() => runtime.validEquipment(exported.manifest, 'head', item.id)).not.toThrow();
	for (const [anim, cell] of [
		['rest', 0],
		['jump', 0],
		['jump', 1]
	] as const)
		for (const dir of ['south', 'north'] as const) {
			const frame = core.bakedFrame(app.manifest),
				inApp = composeCell(app, outfit, anim, dir, cell, frame);
			expect(
				runtime.composeCell(
					exported,
					outfit,
					anim,
					dir,
					cell,
					runtime.bakedFrame(exported.manifest)
				)
			).toEqual(inApp);
			// Where the item has no art (the jump), it hides: the frame shows the body alone, in both.
			if (anim === 'jump')
				expect(inApp).toEqual(composeCell(app, { body: 'base' }, anim, dir, cell, frame));
			else expect(inApp).not.toEqual(composeCell(app, { body: 'base' }, anim, dir, cell, frame));
		}
});
