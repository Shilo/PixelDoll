import { carryTryOnLooks } from '../../src/lib/items/look-version.ts';
import { outfitOnlyItem, pruneOutfitItems } from '../../src/lib/equipment/outfit-items.ts';
import { beforeEach, expect, test, vi } from 'vitest';
import { equipmentFixture } from './equipment-fixture.ts';
import {
	KEEP_MS,
	MAX_ENTRIES,
	RECENTLY_DELETED_PREFIX,
	deletedEntry,
	draftCallIds,
	listEntries,
	pruneKeys,
	readEntry,
	shopCandidateKey
} from '../../src/lib/store/recently-deleted.ts';
import {
	deleteForever,
	restoreCharacter,
	restoreOutfitEntry,
	restoreParts,
	restoreShopEntry
} from '../../src/lib/store/trash-recovery.ts';
import { RecoveryOccupiedError } from '../../src/lib/sync/core/engine.ts';
import { recoveryParts, restoreRecoveryPart } from '../../src/lib/sync/recovery.ts';
import { restoreRemoved, type DressedRecord } from '../../src/lib/store/project.ts';
import { retainMoveMetadata, retainMoves, restoreMove } from '../../src/lib/rig/moves.ts';
import { sha256, stableStringify } from '../../src/lib/image/hash.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import { pixeldollLibrary, syncedBody } from '../../src/lib/sync/pixeldoll.ts';
import type { Preset, Sha256 } from '../../src/lib/store/manifest.ts';
import {
	assertItemVariantPlan,
	itemVariantVersionInput,
	type ItemVariantPlan
} from '../../src/lib/items/variations.ts';
import { artworkRefs } from '../../src/lib/store/workspace.ts';

// IndexedDB is a browser API: this stand-in keeps the saved records and artwork the Trash restores read and write.
const saved = vi.hoisted(() => ({
	beforeIdleEdit: undefined as (() => void) | undefined,
	projects: new Map<string, unknown>(),
	blobs: new Set<string>()
}));
vi.mock(import('../../src/lib/store/db.ts'), async (original) => ({
	...(await original()),
	get: async <T>(_store: string, key: string) =>
		structuredClone(saved.projects.get(key)) as T | undefined,
	readWorkspaceSnapshot: async (select: (key: string, value: unknown) => boolean) => ({
		projects: structuredClone(
			new Map([...saved.projects].filter(([key, value]) => select(key, value)))
		),
		blobs: new Map<string, Blob>(),
		retainedIds: []
	}),
	deleteProjectRecords: async (select: (values: readonly unknown[]) => Iterable<string>) => {
		for (const key of select([...saved.projects.values()])) saved.projects.delete(key);
	},
	readCharacters: async (hashes: readonly string[]) => ({
		records: new Map(),
		stored: new Set(hashes.filter((hash) => saved.blobs.has(hash)))
	}),
	async editIdleCharacter(
		_id: string,
		_action: string,
		edit: (
			projects: { delete(key: string): void; put(value: unknown, key: string): void },
			records: unknown[]
		) => void
	) {
		const beforeIdleEdit = saved.beforeIdleEdit;
		saved.beforeIdleEdit = undefined;
		beforeIdleEdit?.();
		edit(
			{
				delete: (key) => saved.projects.delete(key),
				put: (value, key) => saved.projects.set(key, structuredClone(value))
			},
			[...saved.projects.values()].map((value) => structuredClone(value))
		);
	},
	async update<T>(
		_store: string,
		key: string,
		fn: (value: T | undefined, related: <R>(key: string) => R | undefined) => T,
		relatedKeys: readonly string[] = [],
		_preserve?: unknown,
		consume: readonly string[] = []
	) {
		const next = fn(
			structuredClone(saved.projects.get(key)) as T | undefined,
			<R>(related: string) =>
				relatedKeys.includes(related)
					? (structuredClone(saved.projects.get(related)) as R | undefined)
					: undefined
		);
		saved.projects.set(key, structuredClone(next));
		for (const gone of consume) saved.projects.delete(gone);
		return next;
	}
}));
beforeEach(() => {
	saved.beforeIdleEdit = undefined;
	saved.projects.clear();
	saved.blobs.clear();
});

async function stored(): Promise<StoredProject> {
	const project = await equipmentFixture();
	return {
		id: 'rig-test',
		savedAt: new Date().toISOString(),
		manifest: project.manifest,
		origin: 'studio'
	};
}

const outfit = (items: Preset['items'], variants: Preset['variants'] = {}) => ({
	current: { items, variants }
});

/** A dressed record as the delete leaves it: the item gone with its materials, outfit entry and color. */
function withoutHat(record: DressedRecord): DressedRecord {
	const rec = structuredClone(record),
		m = rec.manifest;
	m.items = m.items.filter((item) => item.id !== 'hat');
	m.materials = m.materials.filter((mat) => mat.id !== 'hat');
	delete m.presets[0].items.head;
	delete m.presets[0].variants.hat;
	if (rec.dress?.current) {
		delete rec.dress.current.items.head;
		delete rec.dress.current.variants.hat;
	}
	return rec;
}

test('an entry is accepted only when it is one this version can restore', async () => {
	const record = await stored();
	const entry = deletedEntry({
		kind: 'items',
		record,
		name: 'hat',
		context: 'Fixture',
		scope: { itemIds: ['hat'] }
	});
	expect(readEntry(entry)?.name).toBe('hat');
	expect(readEntry({ ...entry, version: 2 })).toBeUndefined();
	expect(readEntry({ ...entry, id: 'elsewhere' })).toBeUndefined();
	expect(readEntry({ ...entry, before: { ...entry.before, id: 'rig-other' } })).toBeUndefined();
	expect(readEntry({ ...entry, deletedAt: 'not a date' })).toBeUndefined();
	expect(readEntry({ ...entry, kind: 'unknown' })).toBeUndefined();
	expect(readEntry(null)).toBeUndefined();
});

test('expired and over-cap entries are pruned, newest kept', async () => {
	const record = await stored();
	const make = (id: string, at: number) => ({
		...deletedEntry({
			kind: 'items',
			record,
			name: id,
			context: 'Fixture',
			scope: { itemIds: ['hat'] }
		}),
		id: `${RECENTLY_DELETED_PREFIX}${id}`,
		deletedAt: new Date(at).toISOString()
	});
	const now = Date.now(),
		expired = make('expired', now - KEEP_MS - 1000),
		old = make('old', now - KEEP_MS + 60_000),
		fresh = make('fresh', now);
	expect(listEntries([expired, old, fresh]).map((e) => e.name)).toEqual(['fresh', 'old']);
	expect(pruneKeys([expired, old, fresh])).toEqual([expired.id]);
	const many = Array.from({ length: MAX_ENTRIES + 1 }, (_, index) =>
		make(`entry-${index}`, now - (MAX_ENTRIES - index) * 1000)
	);
	expect(pruneKeys(many, now)).toEqual([many[0].id]);
});

test('deleting an item and restoring it puts the item, material, outfit and color back', async () => {
	const record = await stored();
	const before: DressedRecord = {
		...record,
		manifest: structuredClone(record.manifest),
		dress: outfit({ body: 'base', head: 'hat' }, { hat: 'blue' })
	};
	before.manifest.presets[0].items.head = 'hat';
	before.manifest.presets[0].variants.hat = 'blue';
	const rec = withoutHat(structuredClone(before));
	const result = restoreRemoved(rec, before, { itemIds: ['hat'] });
	expect(result.items).toBe(1);
	expect(result.variants).toEqual({ hat: 'blue' });
	expect(rec.manifest.items.some((item) => item.id === 'hat')).toBe(true);
	expect(rec.manifest.materials.some((mat) => mat.id === 'hat')).toBe(true);
	expect(rec.manifest.presets[0].items.head).toBe('hat');
	expect(rec.dress?.current?.items.head).toBe('hat');
	expect(rec.manifest.presets[0].variants.hat).toBe('blue');
	expect(rec.dress?.current?.variants.hat).toBe('blue');
	// Nothing is duplicated when it is restored again.
	restoreRemoved(rec, before, { itemIds: ['hat'] });
	expect(rec.manifest.items.filter((item) => item.id === 'hat')).toHaveLength(1);
});

test('a restored item leaves an outfit slot alone when something newer holds it', async () => {
	const record = await stored();
	const before: DressedRecord = {
		...record,
		manifest: structuredClone(record.manifest),
		dress: outfit({ body: 'base', head: 'hat' })
	};
	const rec = withoutHat(structuredClone(before));
	// Worn meanwhile by another item: the restore must not take its place.
	rec.manifest.presets[0].items.head = 'base';
	rec.dress!.current!.items.head = 'base';
	const result = restoreRemoved(rec, before, { itemIds: ['hat'] });
	expect(result.items).toBe(1);
	expect(result.skipped).toBe(2);
	expect(rec.manifest.presets[0].items.head).toBe('base');
	expect(rec.dress?.current?.items.head).toBe('base');
});

test('a restored item brings its deleted category back, shown again', async () => {
	const record = await stored();
	const before: DressedRecord = {
		...record,
		manifest: structuredClone(record.manifest),
		dress: outfit({ body: 'base' })
	};
	before.manifest.presets[0].items.head = 'hat';
	const rec = withoutHat(structuredClone(before));
	rec.manifest.slots = rec.manifest.slots.filter((slot) => slot.id !== 'head');
	const result = restoreRemoved(rec, before, { itemIds: ['hat'] });
	expect(result.items).toBe(1);
	expect(rec.manifest.slots.map((slot) => slot.id)).toEqual(['body', 'head']);
	expect(rec.manifest.slots[1].wardrobeHidden).toBeFalsy();
	expect(rec.manifest.presets[0].items.head).toBe('hat');
});

test('an entry this version cannot read still expires instead of pinning its artwork forever', async () => {
	const record = await stored();
	const entry = deletedEntry({
		kind: 'items',
		record,
		name: 'hat',
		context: 'Fixture',
		scope: { itemIds: ['hat'] }
	});
	const future = { ...entry, version: 99, deletedAt: new Date().toISOString() };
	const old = {
		...entry,
		id: `${RECENTLY_DELETED_PREFIX}old`,
		version: 99,
		deletedAt: new Date(Date.now() - KEEP_MS - 1000).toISOString()
	};
	expect(readEntry(future)).toBeUndefined();
	expect(pruneKeys([future])).toEqual([]);
	expect(pruneKeys([old])).toEqual([old.id]);
});

test('a restore rechecks expiry in the write transaction', async () => {
	const record = await stored();
	const entry = deletedEntry({
		kind: 'items',
		record,
		name: 'hat',
		context: 'Fixture',
		scope: { itemIds: ['hat'] }
	});
	const live = withoutHat(structuredClone(record));
	saved.projects.set(live.id, live);
	saved.projects.set(entry.id, entry);
	for (const [hash] of artworkRefs(entry.before.manifest))
		if (typeof hash === 'string') saved.blobs.add(hash.replace(/^sha256:/, ''));
	const cutoff = Date.parse(entry.deletedAt) + KEEP_MS;
	const time = vi
		.spyOn(Date, 'now')
		.mockReturnValueOnce(cutoff - 1)
		.mockReturnValue(cutoff);
	try {
		await expect(restoreParts(entry.id)).rejects.toMatchObject({
			translation: { key: 'recentlyDeleted.errors.expired' }
		});
		expect(saved.projects.get(live.id)).toEqual(live);
		expect(saved.projects.get(entry.id)).toEqual(entry);
	} finally {
		time.mockRestore();
	}
});

test('restoring an item after the frame changed is refused and changes nothing', async () => {
	const record = await stored();
	const before: DressedRecord = {
		...record,
		manifest: structuredClone(record.manifest),
		dress: outfit({ body: 'base', head: 'hat' })
	};
	const rec = withoutHat(structuredClone(before));
	rec.manifest.rig.cell = { w: 128, h: 96 };
	const result = restoreRemoved(rec, before, { itemIds: ['hat'] });
	expect(result.refused).toBe('geometry');
	expect(result.items).toBe(0);
	expect(rec.manifest.items.some((item) => item.id === 'hat')).toBe(false);
});

test('a restored item brings back the hides edge another item had on its category', async () => {
	const record = await stored();
	const before: DressedRecord = {
		...record,
		manifest: structuredClone(record.manifest),
		dress: outfit({ body: 'base' })
	};
	before.manifest.slots[1].wardrobeHidden = true;
	before.manifest.items.find((item) => item.id === 'base')!.hides = ['head'];
	before.manifest.items.find((item) => item.id === 'base')!.untucks = ['head'];
	const rec = withoutHat(structuredClone(before));
	rec.manifest.slots = rec.manifest.slots.filter((slot) => slot.id !== 'head');
	rec.manifest.items.find((item) => item.id === 'base')!.hides = [];
	delete rec.manifest.items.find((item) => item.id === 'base')!.untucks;
	const result = restoreRemoved(rec, before, { itemIds: ['hat'] });
	expect(result.items).toBe(1);
	expect(rec.manifest.slots.find((slot) => slot.id === 'head')?.wardrobeHidden).toBe(true);
	expect(rec.manifest.items.find((item) => item.id === 'base')?.hides).toEqual(['head']);
	expect(rec.manifest.items.find((item) => item.id === 'base')?.untucks).toEqual(['head']);
});

test('a live material link into a deleted item is put back', async () => {
	const record = await stored();
	const before: DressedRecord = {
		...record,
		manifest: structuredClone(record.manifest),
		dress: outfit({ body: 'base' })
	};
	before.manifest.materials.find((mat) => mat.id === 'base')!.linkTo = 'hat';
	const rec = withoutHat(structuredClone(before));
	rec.manifest.materials.find((mat) => mat.id === 'base')!.linkTo = undefined;
	delete rec.manifest.materials.find((mat) => mat.id === 'base')!.linkTo;
	const result = restoreRemoved(rec, before, { itemIds: ['hat'] });
	expect(result.items).toBe(1);
	expect(rec.manifest.materials.find((mat) => mat.id === 'base')?.linkTo).toBe('hat');
});

test('a restored item drops frames for a move deleted since', async () => {
	const project = await equipmentFixture();
	const record: StoredProject = {
		id: 'rig-test',
		savedAt: new Date().toISOString(),
		manifest: project.manifest,
		origin: 'studio'
	};
	const source = record.manifest;
	source.rig.animations.push({ ...source.rig.animations[0], id: 'walk' });
	for (const item of source.items)
		item.layers[0].cells!.walk = structuredClone(item.layers[0].cells!.rest);
	const before: DressedRecord = { ...record, manifest: structuredClone(source) };
	const rec = withoutHat(structuredClone(before));
	rec.manifest.rig.animations = rec.manifest.rig.animations.filter((clip) => clip.id !== 'walk');
	const result = restoreRemoved(rec, before, { itemIds: ['hat'] });
	expect(result.items).toBe(1);
	expect(
		rec.manifest.items.find((item) => item.id === 'hat')?.layers[0].cells?.walk
	).toBeUndefined();
});

test('a child entry of a restored copy survives its original entry expiring', async () => {
	const record = await stored();
	const original = deletedEntry({
		kind: 'character',
		record,
		name: 'Fixture',
		context: '',
		scope: {}
	});
	const expired = {
		...original,
		id: `${RECENTLY_DELETED_PREFIX}old`,
		deletedAt: new Date(Date.now() - KEEP_MS - 1000).toISOString()
	};
	const child = {
		...deletedEntry({
			kind: 'items',
			record,
			name: 'hat',
			context: 'Fixture copy',
			scope: { itemIds: ['hat'] }
		}),
		id: `${RECENTLY_DELETED_PREFIX}child`,
		projectId: 'rig-copy',
		lineageId: original.lineageId,
		before: { ...record, id: 'rig-copy' }
	};
	// The copy still exists, so its item entry must not be pruned with the original character entry.
	expect(pruneKeys([expired, child])).toEqual([expired.id]);
});

test('a deleted draft keeps the ledger ids its results resolve to', async () => {
	const record = await stored();
	const entry = deletedEntry({
		kind: 'character',
		record,
		name: 'Fixture',
		context: '',
		scope: {},
		drafts: [
			{
				list: 'gens',
				entry: { draft: { rigId: record.id, calls: [{ recId: 'job-1', old: ['job-0'] }] } }
			}
		]
	});
	expect(draftCallIds(entry).sort()).toEqual(['job-0', 'job-1']);
});

test('cloud recovery restores just the selected item and State and keeps newer outfits', async () => {
	const { manifest } = await equipmentFixture();
	manifest.rig.animations.push({ ...manifest.rig.animations[0], id: 'hurt', kind: 'state' });
	for (const item of manifest.items)
		item.layers[0].cells!.hurt = structuredClone(item.layers[0].cells!.rest);
	const before = {
		id: 'rig-hero',
		origin: 'studio',
		manifest,
		savedAt: ''
	} satisfies StoredProject;
	const live = structuredClone(before);
	live.manifest = await retainMoves(manifest, new Set(['rest']));
	live.manifest.name = 'Newer name';
	live.manifest.items = live.manifest.items.filter(({ id }) => id !== 'hat');
	live.manifest.materials = live.manifest.materials.filter(({ owner }) => owner !== 'hat');
	live.manifest.presets[0].items = { body: 'base' };
	expect(recoveryParts(before, live).map(({ id }) => id)).toEqual(['hat', 'hurt']);

	const state = { kind: 'state', id: 'hurt' } as const;
	expect(await restoreRecoveryPart(structuredClone(live), before, state)).toBeUndefined();
	const restored = await restoreRecoveryPart(live, before, { kind: 'item', id: 'hat' });
	expect(restored?.manifest.items.find(({ id }) => id === 'hat')?.layers[0].cells?.rest).toEqual(
		manifest.items[1].layers[0].cells?.rest
	);
	expect(restored?.manifest.presets[0].items).toEqual({ body: 'base' });
	expect(restored?.manifest.items.map(({ id }) => id)).toEqual(['base', 'hat']);
	expect(await restoreRecoveryPart(live, before, state)).toBe(live);
	expect(live.manifest.name).toBe('Newer name');
	expect(live.manifest.items.find(({ id }) => id === 'hat')?.layers[0].cells?.hurt).toEqual(
		manifest.items[1].layers[0].cells?.hurt
	);
	expect(recoveryParts(before, live)).toEqual([]);
});

test('cloud history art for a redrawn body is available only as a separate character', async () => {
	const { manifest } = await equipmentFixture();
	const before = {
		id: 'rig-hero',
		origin: 'studio',
		manifest,
		savedAt: ''
	} satisfies StoredProject;
	const changed = structuredClone(before);
	changed.manifest.items[0].layers[0].cells!.rest.south![0] =
		manifest.items[1].layers[0].cells!.rest.south![0];
	changed.manifest.items.pop();
	const expected = structuredClone(changed);
	expect(await restoreRecoveryPart(changed, before, { kind: 'item', id: 'hat' })).toBeUndefined();
	expect(changed).toEqual(expected);
});

test('cloud State recovery refuses old metadata when an owning item or body pose changed', async () => {
	const before = await stored();
	const { manifest } = before;
	manifest.rig.animations.push({ ...manifest.rig.animations[0], id: 'hurt', kind: 'state' });
	manifest.items[0].layers[0].cells!.hurt = structuredClone(
		manifest.items[0].layers[0].cells!.rest
	);
	const hat = manifest.items[1];
	hat.baseCut = { hurt: { south: [[1]] } };
	before.rigQa = { clips: {}, warnings: ['rest/south/0 old', 'hurt/south/0 saved'] };
	before.skeletons = { 'rest/south/0': { points: [] } as never };
	const part = { kind: 'state', id: 'hurt' } as const;
	const live = {
		...structuredClone(before),
		manifest: await retainMoves(manifest, new Set(['rest']))
	};

	delete live.rigQa;
	const differentHat = structuredClone(live);
	differentHat.manifest.items[1].layers[0].cells!.rest.south![0] =
		manifest.items[0].layers[0].cells!.rest.south![0];
	expect(await restoreRecoveryPart(differentHat, before, part)).toBeUndefined();
	const changedPose = { ...structuredClone(live), skeletons: {} };
	expect(await restoreRecoveryPart(changedPose, before, part)).toBeUndefined();

	expect(await restoreRecoveryPart(live, before, part)).toBe(live);
	expect(live.manifest.items[1].baseCut?.hurt).toEqual({ south: [[1]] });
	expect(live.rigQa).toMatchObject({ warnings: ['hurt/south/0 saved'] });
});

test('a recovered copy reserves its own export alias inside the library write', async () => {
	const record = await stored();
	record.manifest.name = 'Hero recovered';
	record.manifest.exportId = 'hero_recovered';
	saved.projects.set(record.id, record);
	const copy = { ...structuredClone(record), id: 'rig-separate' };
	delete copy.manifest.exportId;
	expect(
		await pixeldollLibrary.apply(copy.id, undefined, syncedBody(copy), new Map(), {
			recovery: 'copy',
			expectedDeletion: null
		})
	).toBe(true);
	expect(saved.projects.get(copy.id)).toMatchObject({ manifest: { exportId: 'hero_recovered_2' } });
	expect(saved.projects.get(record.id)).toEqual(record);
});

test('cloud recovery leaves an ID occupied by non-syncable local data intact', async () => {
	const record = await stored();
	const local = { id: record.id, retained: true };
	saved.projects.set(record.id, local);
	await expect(
		pixeldollLibrary.apply(record.id, undefined, syncedBody(record), new Map(), {
			recovery: 'restore',
			expectedDeletion: null
		})
	).rejects.toBeInstanceOf(RecoveryOccupiedError);
	expect(saved.projects.get(record.id)).toEqual(local);
});

test('a deleted move comes back with its clip, item frames and pose records', async () => {
	const project = await equipmentFixture();
	const source = project.manifest;
	source.rig.directions.push({ id: 'east' }, { id: 'west', mirrorOf: 'east' });
	source.rig.animations.push({ ...source.rig.animations[0], id: 'walk' });
	for (const item of source.items)
		item.layers[0].cells!.walk = structuredClone(item.layers[0].cells!.rest);
	const gear = source.items[1].layers[0];
	gear.cells!.walk.west = [null];
	gear.independentMirrors = { 'walk/west/0': null };
	const before: Pick<StoredProject, 'manifest' | 'skeletons' | 'rigQa'> = {
		manifest: structuredClone(source),
		skeletons: { 'walk/south/0': { points: [] } as never },
		rigQa: { clips: { 'walk/south/0': { status: 'pass' } }, warnings: ['walk/south/0 smudge'] }
	};
	const removed = await retainMoves(source, new Set(['rest']));
	const record: Pick<StoredProject, 'manifest' | 'skeletons' | 'rigQa'> = {
		manifest: structuredClone(removed),
		skeletons: {},
		rigQa: { clips: {}, warnings: [] }
	};
	expect(record.manifest.items[1].layers[0].independentMirrors).toBeUndefined();
	// What the hash is when the move was never removed: the body hash covers the restored clip again.
	const whole = await retainMoves(before.manifest, new Set(['rest', 'walk']));
	expect(await restoreMove(record, before, 'walk')).toBe('restored');
	expect(record.manifest.rig.animations.map((clip) => clip.id)).toEqual(['rest', 'walk']);
	expect(record.manifest.items[1].layers[0].cells?.walk).toBeDefined();
	expect(record.manifest.items[1].layers[0].independentMirrors).toEqual({ 'walk/west/0': null });
	expect(record.manifest.rig.baseHash).toBe(whole.rig.baseHash);
	expect(record.skeletons?.['walk/south/0']).toBeDefined();
	expect(record.rigQa).toMatchObject({ warnings: ['walk/south/0 smudge'] });
	// Restoring twice changes nothing.
	expect(await restoreMove(record, before, 'walk')).toBe('exists');
});

test('a deleted move brings back the stowed look rows it trimmed, and only into the stowed look', async () => {
	const project = await equipmentFixture();
	const source = project.manifest;
	source.rig.animations.push({ ...source.rig.animations[0], id: 'walk' });
	const gear = source.items[1];
	const stowRows = structuredClone(gear.layers[0].cells!.rest);
	gear.stow = {
		target: 'back',
		layer: {
			...structuredClone(gear.layers[0]),
			id: 'stow',
			role: 'stow_back',
			cells: { walk: stowRows }
		},
		provenance: []
	};
	const before = { manifest: structuredClone(source) };
	const removed = await retainMoves(source, new Set(['rest']));
	expect(removed.items[1].stow?.layer.cells?.walk).toBeUndefined();
	const record = { manifest: structuredClone(removed) };
	expect(await restoreMove(record, before, 'walk')).toBe('restored');
	expect(record.manifest.items[1].stow?.layer.cells?.walk).toEqual(stowRows);
	// The hand layer shares the stow layer's id but had no walk row: it must not receive the stowed one.
	expect(record.manifest.items[1].layers[0].cells?.walk).toBeUndefined();
});

test('a deleted move without poses leaves the redo list and comes back on it with its artwork', async () => {
	const project = await equipmentFixture();
	const source = project.manifest;
	source.rig.animations.push({ ...source.rig.animations[0], id: 'walk', sources: undefined });
	for (const item of source.items)
		item.layers[0].cells!.walk = structuredClone(item.layers[0].cells!.rest);
	const before: Pick<StoredProject, 'manifest' | 'skeletons' | 'rigQa'> = {
		manifest: structuredClone(source),
		skeletons: {},
		rigQa: { clips: {}, warnings: [], redo: ['walk', 'walk/south', 'rest/east'] }
	};
	// Deleting it drops its own entries only.
	expect(retainMoveMetadata(before, new Set(['rest'])).rigQa).toMatchObject({
		redo: ['rest/east']
	});
	const removed = await retainMoves(source, new Set(['rest']));
	// Setup ran again while it was deleted: live QA exists without the move's entries.
	const record: Pick<StoredProject, 'manifest' | 'skeletons' | 'rigQa'> = {
		manifest: structuredClone(removed),
		skeletons: {},
		rigQa: { clips: {}, warnings: [], redo: ['rest/east'] }
	};
	expect(await restoreMove(record, before, 'walk')).toBe('restored');
	expect((record.rigQa as { redo: string[] }).redo).toEqual(['rest/east', 'walk', 'walk/south']);
});

test('a move waits for a deleted item that owns its frames', async () => {
	const project = await equipmentFixture();
	const source = project.manifest;
	source.rig.animations.push({ ...source.rig.animations[0], id: 'walk' });
	for (const item of source.items)
		item.layers[0].cells!.walk = structuredClone(item.layers[0].cells!.rest);
	const before = { manifest: structuredClone(source) };
	const removed = await retainMoves(source, new Set(['rest']));
	const record = { manifest: structuredClone(removed) };
	record.manifest.items = record.manifest.items.filter((item) => item.id !== 'hat');
	expect(await restoreMove(record, before, 'walk')).toBe('itemsMissing');
});

test('a move is refused when the character no longer fits its frames', async () => {
	const project = await equipmentFixture();
	const source = project.manifest;
	source.rig.animations.push({ ...source.rig.animations[0], id: 'walk' });
	const before = { manifest: structuredClone(source) };
	const removed = await retainMoves(source, new Set(['rest']));
	removed.rig.cell = { w: 128, h: 128 };
	const record = { manifest: structuredClone(removed) };
	expect(await restoreMove(record, before, 'walk')).toBe('geometry');
	expect(stableStringify(record.manifest.rig.animations.map((clip) => clip.id))).toBe(
		stableStringify(['rest'])
	);
});

/** The fixture with Undo history on the hat: a Fix frames edit and a palette repair whose snapshots are gone, and one Fix
 *  frames edit whose snapshot is still saved. Returns the record with every hash it shows saved. */
async function withHistory() {
	const record = await stored();
	const hat = record.manifest.items.find((item) => item.id === 'hat')!;
	const shown = hat.layers[0].cells!.rest.south![0]!;
	const gone = `sha256:${'d'.repeat(64)}` as Sha256,
		kept = `sha256:${'e'.repeat(64)}` as Sha256;
	const edit = (id: string, before: Sha256) => ({
		version: 'frames-v1' as const,
		id,
		anim: 'rest',
		frames: [
			{
				dir: 'south' as const,
				cell: 0,
				layers: [{ id: 'main' as const, before, after: shown }],
				cut: { before: null, after: null }
			}
		]
	});
	hat.frameEdits = [edit('lost', gone), edit('kept', kept)];
	hat.paletteRepairs = [
		{
			version: 'neutral-owned-v1',
			materialId: 'hat',
			anim: 'rest',
			dir: 'south',
			frames: [{ cell: 0, changedPixels: 1, layers: [{ id: 'main', before: gone, after: shown }] }]
		}
	];
	for (const item of record.manifest.items)
		for (const hash of item.layers[0].cells!.rest.south!) saved.blobs.add(hash!.slice(7));
	saved.blobs.add(kept.slice(7));
	return { record, shown };
}

test('a synced revival keeps the different Trash snapshot as well as local receipts and drafts', async () => {
	const record = await stored();
	record.setupReceipt = 'local-receipt';
	const draft = { draft: { rigId: record.id, spec: { id: 'hat' }, calls: [{ recId: 'paid' }] } };
	const unrelated = {
		draft: { rigId: 'rig-other', spec: { id: 'hat_2' }, calls: [{ recId: 'other-paid' }] }
	};
	const devDraft = { rigId: record.id, id: 'dev-draft' };
	const trash = deletedEntry({
		kind: 'character',
		record,
		name: record.manifest.name,
		context: '',
		scope: {},
		drafts: [
			{ list: 'gens', entry: draft },
			{ list: 'drafts', entry: devDraft }
		]
	});
	saved.projects.set(trash.id, trash);
	saved.projects.set('studio-drafts', { id: 'studio-drafts', gens: [unrelated] });

	const pulled = {
		...record,
		setupReceipt: 'remote-receipt',
		manifest: { ...record.manifest, name: 'Cloud edit' }
	};
	expect(await pixeldollLibrary.apply(record.id, undefined, pulled, new Map())).toBe(true);
	const revived = saved.projects.get(record.id) as StoredProject;
	expect(syncedBody(revived)).toEqual(syncedBody(pulled));
	expect(revived.setupReceipt).toBe('local-receipt');
	expect(saved.projects.get('studio-drafts')).toEqual({
		id: 'studio-drafts',
		gens: [unrelated, { draft: { ...draft.draft, spec: { id: 'hat_2_2' } } }]
	});
	expect(saved.projects.get('m3-drafts')).toEqual({ id: 'm3-drafts', drafts: [devDraft] });
	expect(saved.projects.get(trash.id)).toMatchObject({ retainedAfterRevival: true });
	expect(saved.projects.get(trash.id)).not.toHaveProperty('drafts');
});

test.each(['restore', 'delete', 'expire'])(
	'a retained pre-revival snapshot cannot claim a newer Trash entry on %s',
	async (operation) => {
		const { record } = await withHistory();
		const parent = deletedEntry({
			kind: 'character',
			record,
			name: 'Original',
			context: '',
			scope: {}
		});
		saved.projects.set(parent.id, parent);
		const pulled = { ...record, manifest: { ...record.manifest, name: 'Revived' } };
		expect(await pixeldollLibrary.apply(record.id, undefined, pulled, new Map())).toBe(true);
		const child = deletedEntry({
			kind: 'items',
			record: pulled,
			name: 'Hat',
			context: 'Revived',
			scope: { itemIds: ['hat'] }
		});
		saved.projects.set(child.id, child);
		if (operation === 'restore') {
			const copy = await restoreCharacter(parent.id, { copyName: (name) => `${name} copy` });
			expect(copy.id).not.toBe(record.id);
		} else if (operation === 'delete') {
			await deleteForever(parent.id);
		} else {
			const retained = saved.projects.get(parent.id) as typeof parent;
			retained.deletedAt = new Date(Date.now() - KEEP_MS - 1000).toISOString();
			const expired = pruneKeys([...saved.projects.values()]);
			expect(expired).toContain(parent.id);
			for (const id of expired) saved.projects.delete(id);
		}
		expect(saved.projects.get(child.id)).toEqual(child);
	}
);

test('cloud revival consumes an identical Trash snapshot after restoring its local data', async () => {
	const record = await stored();
	const trash = deletedEntry({
		kind: 'character',
		record,
		name: record.manifest.name,
		context: '',
		scope: {}
	});
	saved.projects.set(trash.id, trash);
	expect(
		await pixeldollLibrary.apply(record.id, undefined, syncedBody(record), new Map(), {
			recovery: 'restore',
			expectedDeletion: null
		})
	).toBe(true);
	expect(saved.projects.has(trash.id)).toBe(false);
});

test('a deleted character restores without Undo history whose artwork is gone', async () => {
	const { record } = await withHistory();
	record.manifest.exportId = 'published_character';
	const entry = deletedEntry({
		kind: 'character',
		record,
		name: 'Fixture',
		context: '',
		scope: {}
	});
	saved.projects.set(entry.id, entry);
	await restoreCharacter(entry.id, { copyName: (name) => `${name} copy` });
	const restored = saved.projects.get(record.id) as StoredProject;
	expect(restored.manifest.exportId).toBe('published_character');
	const hat = restored.manifest.items.find((item) => item.id === 'hat')!;
	expect(hat.frameEdits?.map((edit) => edit.id)).toEqual(['kept']);
	expect(hat.paletteRepairs).toEqual([]);
	expect(saved.projects.has(entry.id)).toBe(false);
});

test('a deleted item restores without Undo history whose artwork is gone', async () => {
	const { record } = await withHistory();
	const entry = deletedEntry({
		kind: 'items',
		record,
		name: 'hat',
		context: 'Fixture',
		scope: { itemIds: ['hat'] }
	});
	saved.projects.set(record.id, withoutHat(structuredClone(record) as DressedRecord));
	saved.projects.set(entry.id, entry);
	await restoreParts(entry.id);
	const hat = (saved.projects.get(record.id) as StoredProject).manifest.items.find(
		(item) => item.id === 'hat'
	)!;
	expect(hat.frameEdits?.map((edit) => edit.id)).toEqual(['kept']);
	expect(hat.paletteRepairs).toEqual([]);
});

test('a deleted item stays in Trash if its character key now belongs to another lineage', async () => {
	const { record } = await withHistory();
	const entry = deletedEntry({
		kind: 'items',
		record,
		name: 'hat',
		context: 'Fixture',
		scope: { itemIds: ['hat'] }
	});
	const other = withoutHat(structuredClone(record) as DressedRecord);
	other.restoredFrom = { id: 'rig-other', fingerprint: '', at: '', build: '' };
	saved.projects.set(other.id, other);
	saved.projects.set(entry.id, entry);

	await expect(restoreParts(entry.id)).rejects.toMatchObject({
		translation: { key: 'detailsSheet.notSaved' }
	});
	expect(saved.projects.get(other.id)).toEqual(other);
	expect(saved.projects.has(entry.id)).toBe(true);
});

test('a deleted character missing artwork it shows is still refused', async () => {
	const { record, shown } = await withHistory();
	saved.blobs.delete(shown.slice(7));
	const entry = deletedEntry({
		kind: 'character',
		record,
		name: 'Fixture',
		context: '',
		scope: {}
	});
	saved.projects.set(entry.id, entry);
	await expect(
		restoreCharacter(entry.id, { copyName: (name) => `${name} copy` })
	).rejects.toMatchObject({
		// Only the shown frame counts: the missing history snapshot is dropped, not reported.
		translation: { key: 'recentlyDeleted.errors.missingArtwork', vars: { count: 1 } }
	});
	expect(saved.projects.has(record.id)).toBe(false);
	expect(saved.projects.has(entry.id)).toBe(true);
});

test('a deleted outfit keeps only its choices and comes back without items deleted since', async () => {
	const record = await stored();
	const items = { head: 'hat', body: record.manifest.rig.baseItem };
	record.manifest.presets.push({ id: 'look', name: 'Look', items, variants: {} });
	const entry = deletedEntry({
		kind: 'outfit',
		record,
		name: 'Look',
		context: record.manifest.name,
		scope: { presetId: 'look' }
	});
	// The entry holds the outfit alone, not the character's items and artwork.
	expect(entry.before.manifest.items).toEqual([]);
	expect(entry.before.manifest.presets.map((preset) => preset.id)).toEqual(['look']);
	const live = structuredClone(record);
	live.manifest.presets = live.manifest.presets.filter((preset) => preset.id !== 'look');
	live.manifest.items = live.manifest.items.filter((item) => item.id !== 'hat');
	saved.projects.set(live.id, live);
	saved.projects.set(entry.id, entry);
	const out = await restoreOutfitEntry(entry.id);
	expect(out).toMatchObject({ name: 'Look', projectId: live.id });
	const back = saved.projects.get(live.id) as StoredProject;
	expect(back.manifest.presets.find((preset) => preset.id === 'look')?.items).toEqual({
		head: null,
		body: record.manifest.rig.baseItem
	});
	expect(out.preset).toEqual(back.manifest.presets.find((preset) => preset.id === 'look'));
	expect(saved.projects.has(entry.id)).toBe(false);
});

test('canceling an outfit restore inside the write keeps the record and Trash unchanged', async () => {
	const record = await stored();
	record.manifest.presets.push({ id: 'look', name: 'Look', items: {}, variants: {} });
	const entry = deletedEntry({
		kind: 'outfit',
		record,
		name: 'Look',
		context: record.manifest.name,
		scope: { presetId: 'look' }
	});
	record.manifest.presets.pop();
	saved.projects.set(record.id, record);
	saved.projects.set(entry.id, entry);

	await expect(
		restoreOutfitEntry(entry.id, () => {
			throw new Error('Canceled in write');
		})
	).rejects.toThrow('Canceled in write');
	expect(saved.projects.get(record.id)).toEqual(record);
	expect(saved.projects.get(entry.id)).toEqual(entry);
});

test('outfit-only artwork follows its last saved look into and out of Trash', async () => {
	const live = await stored();
	const m = live.manifest;
	const hat = m.items.find((item) => item.id === 'hat')!;
	Object.assign(hat, { outfitOnly: true });
	for (const preset of m.presets) delete preset.items.head;
	const look = {
		id: 'shared-look',
		name: 'Shared look',
		items: { head: 'hat' },
		variants: { hat: 'blue' }
	};
	m.presets.push(look);
	const entry = deletedEntry({
		kind: 'outfit',
		record: live,
		name: look.name,
		context: m.name,
		scope: { presetId: look.id }
	});
	expect(entry.before.manifest.items).toEqual([hat]);
	expect(entry.before.manifest.materials.map(({ id }) => id)).toEqual(['hat']);
	m.presets = m.presets.filter(({ id }) => id !== look.id);
	pruneOutfitItems(m, { items: look.items });
	expect(m.items).toContain(hat);
	pruneOutfitItems(m);
	expect(m.items).not.toContain(hat);
	expect(m.materials.some(({ owner }) => owner === hat.id)).toBe(false);
	saved.projects.set(live.id, live);
	saved.projects.set(entry.id, entry);
	const { preset } = await restoreOutfitEntry(entry.id);
	expect(preset).toEqual(look);
	const restored = saved.projects.get(live.id) as StoredProject;
	expect(restored.manifest.items.filter(outfitOnlyItem)).toEqual([{ ...hat, exportId: 'hat' }]);
	expect(restored.manifest.materials.some(({ owner }) => owner === hat.id)).toBe(true);
	expect(saved.projects.has(entry.id)).toBe(false);
});

test('a restored outfit wears an item moved since in its new category and drops colors of palettes gone since', async () => {
	const record = await stored();
	const body = record.manifest.rig.baseItem;
	record.manifest.presets.push({
		id: 'look',
		name: 'Look',
		items: { head: 'hat', body },
		variants: { hat: 'blue', gone: 'red' }
	});
	const entry = deletedEntry({
		kind: 'outfit',
		record,
		name: 'Look',
		context: record.manifest.name,
		scope: { presetId: 'look' }
	});
	const live = structuredClone(record);
	live.manifest.presets = live.manifest.presets.filter((preset) => preset.id !== 'look');
	live.manifest.items.find((item) => item.id === 'hat')!.slot = 'face';
	saved.projects.set(live.id, live);
	saved.projects.set(entry.id, entry);
	const { preset } = await restoreOutfitEntry(entry.id);
	expect(preset.items).toEqual({ head: null, face: 'hat', body });
	expect(preset.variants).toEqual({ hat: 'blue' });
});

test('an outfit never comes back on another character that took its character’s key', async () => {
	const record = await stored();
	record.manifest.presets.push({ id: 'look', name: 'Look', items: {}, variants: {} });
	const entry = deletedEntry({
		kind: 'outfit',
		record,
		name: 'Look',
		context: record.manifest.name,
		scope: { presetId: 'look' }
	});
	const other = structuredClone(record);
	other.manifest.presets = [];
	other.restoredFrom = { id: 'rig-someone-else', fingerprint: '', at: '', build: '' };
	saved.projects.set(other.id, other);
	saved.projects.set(entry.id, entry);
	await expect(restoreOutfitEntry(entry.id)).rejects.toMatchObject({
		translation: { key: 'detailsSheet.notSaved' }
	});
	expect((saved.projects.get(other.id) as StoredProject).manifest.presets).toEqual([]);
	expect(saved.projects.has(entry.id)).toBe(true);
});

const batchId = 'batch-123';
const [accepted, first, second, third, fourth] = Array.from({ length: 5 }, (_, i) =>
	shopCandidateKey(batchId, i)
);

async function shopWithTrash() {
	const record = await stored();
	const input = { name: 'Caps', prompt: 'A blue cap', slot: 'head', count: 5 };
	const plan: ItemVariantPlan = {
		rigId: record.id,
		version: 'rig-version',
		requestHash: 'request-hash',
		endpoint: '/inpaint-v3',
		layout: { cols: 3, w: 192, h: 128 },
		spec: { ...input, key: 'green', anims: ['rest'], dirs: ['south'] },
		seed: 7,
		count: input.count,
		cell: 'rest/south/0',
		pad: 0,
		aliases: [],
		batches: [['rest/south/1']],
		gens: 10,
		finishGens: 20,
		minimumTier: 1
	};
	const batch: NonNullable<StoredProject['itemVariations']>[string] = {
		id: batchId,
		input,
		plan,
		receiptId: 'shared-preview',
		accepted: [accepted],
		acceptedArt: ['accepted-art'],
		finishes: {}
	};
	for (const [id, index] of [
		[first, 1],
		[third, 3],
		[fourth, 4]
	] as const) {
		batch.finishes[id] = {
			draft: {
				rigId: record.id,
				spec: { ...plan.spec, id },
				variation: { plan: structuredClone(plan), index },
				log: [],
				calls: [
					{ recId: batch.receiptId, cells: [plan.cell], seed: 7, old: [], rerolls: 0 },
					{
						recId: `finish-${index}`,
						cells: ['rest/south/1'],
						seed: 8,
						old: [`old-${index}`],
						rerolls: 1
					}
				]
			}
		};
	}
	record.itemVariations = { [batchId]: batch };
	const trash = (ids: string[], art: string) => {
		const entry = deletedEntry({
			kind: 'shop-draft',
			record,
			name: 'Cap draft',
			context: record.manifest.name,
			scope: { shopBatchId: batchId, shopCandidateIds: ids, shopArt: art }
		});
		(batch.discarded ??= []).push(...ids);
		(batch.discardedArt ??= []).push(art);
		for (const id of ids) delete batch.finishes[id];
		saved.projects.set(entry.id, entry);
		return entry;
	};
	const a = trash([first, second], 'first-art'); // Two paid positions showed the same draft.
	const b = trash([third], 'third-art');
	const folder = deletedEntry({
		kind: 'shop-folder',
		record,
		name: input.name,
		context: record.manifest.name,
		scope: { shopBatchId: batchId }
	});
	saved.projects.set(folder.id, folder);
	record.shopTrashFolders = { [batchId]: folder.id };
	delete record.itemVariations[batchId];
	saved.projects.set(record.id, record);
	return { record, a, b, folder };
}

const savedBatch = (id: string) =>
	(saved.projects.get(id) as StoredProject).itemVariations?.[batchId];

test('pulling a direction edit retains the original Try on pose and local paid receipts', async () => {
	const { record, folder } = await shopWithTrash();
	await restoreShopEntry(folder.id);
	const local = saved.projects.get(record.id) as StoredProject;
	const originalDirections = structuredClone(local.manifest.rig.directions);
	const pulled = structuredClone(local);
	pulled.manifest.rig.directions.push({ id: 'north' });
	delete pulled.itemVariations;

	expect(await pixeldollLibrary.apply(record.id, syncedBody(local), pulled, new Map())).toBe(true);
	const batch = savedBatch(record.id)!;
	expect(batch.receiptId).toBe('shared-preview');
	expect(batch.directionSource?.manifest.rig.directions).toEqual(originalDirections);
	expect(batch.directionSource?.manifest.items.map(({ id }) => id)).toEqual([
		local.manifest.rig.baseItem
	]);
});

test.each([
	'live',
	'revival',
	'saved directions',
	'standing registration without a rig template',
	'standing registration and new move',
	'standing registration and new move with saved directions',
	'setup and direction edit',
	'concurrent edit',
	'category edit',
	'plain link'
])('pulling a rig registration handles existing paid Try on (%s)', async (scenario) => {
	const standingRegistration = scenario.startsWith('standing registration');
	const newMove = scenario.includes('new move');
	const { record, folder } = await shopWithTrash();
	await restoreShopEntry(folder.id);
	const local = saved.projects.get(record.id) as StoredProject;
	delete local.manifest.rig.template;
	local.setupReceipt = 'local-setup-receipt';
	const batch = local.itemVariations![batchId];
	const base = (project: StoredProject) =>
		project.manifest.items.find(({ id }) => id === project.manifest.rig.baseItem)!;
	if (scenario === 'setup and direction edit') {
		local.manifest.rig.directions.push({ id: 'north' });
		const cells = base(local).layers[0].cells!.rest;
		cells.north = [...cells.south!];
	}
	if (scenario.endsWith('saved directions'))
		batch.directionSource = { manifest: structuredClone(local.manifest), skeletons: {} };
	const source = { ...local, ...batch.directionSource };
	batch.plan.version = await sha256(itemVariantVersionInput(source, batch.plan.spec.slot));
	const finish = Object.values(batch.finishes)[0].draft;
	finish.variation!.plan = structuredClone(batch.plan);

	const pulled = structuredClone(local);
	delete pulled.itemVariations;
	pulled.setupReceipt = 'remote-setup-receipt';
	pulled.character = { id: 'new-registration', looks: 'Original character' };
	if (standingRegistration) pulled.character.verifyStanding = true;
	else {
		pulled.manifest.rig.template = 'mannequin';
		pulled.skeletons = {};
	}
	if (newMove) {
		pulled.manifest.rig.animations.push({ ...pulled.manifest.rig.animations[0], id: 'walk' });
		const cells = base(pulled).layers[0].cells!;
		cells.walk = structuredClone(cells.rest);
	}
	if (scenario === 'setup and direction edit') {
		pulled.manifest.rig.directions.pop();
		delete base(pulled).layers[0].cells!.rest.north;
	}
	if (scenario !== 'plain link')
		base(pulled).provenance.push({
			endpoint: '/create-character-v3',
			params: { template_id: 'mannequin', direction_images: { east: { $blob: 'east' } } },
			seed: 1,
			requestHash: `sha256:${'c'.repeat(64)}`,
			createdAt: pulled.savedAt,
			produced: []
		});
	if (scenario === 'category edit')
		pulled.manifest.slots.find(({ id }) => id === batch.plan.spec.slot)!.z++;
	if (scenario === 'revival') {
		const trash = deletedEntry({
			kind: 'character',
			record: local,
			name: local.manifest.name,
			context: '',
			scope: {}
		});
		saved.projects.set(trash.id, trash);
		saved.projects.delete(record.id);
	}

	const expected = scenario === 'revival' ? undefined : syncedBody(local);
	if (scenario === 'concurrent edit') {
		saved.beforeIdleEdit = () => batch.acceptedArt!.push('locally-accepted-art');
		expect(await pixeldollLibrary.apply(record.id, expected, pulled, new Map())).toBe(false);
		expect(saved.projects.get(record.id)).toBe(local);
	}
	expect(await pixeldollLibrary.apply(record.id, expected, pulled, new Map())).toBe(true);
	const updated = saved.projects.get(record.id) as StoredProject;
	const paid = updated.itemVariations![batchId];
	const updatedFinish = Object.values(paid.finishes)[0].draft;
	// More than the setup changed: the looks stay usable on the body they were made on.
	const leftBehind =
		scenario === 'category edit' ||
		scenario === 'plain link' ||
		(newMove && !batch.directionSource);
	const updatedSource = { ...updated, ...paid.directionSource };
	await assertItemVariantPlan(updatedSource, paid.plan);
	await assertItemVariantPlan(updatedSource, updatedFinish.variation!.plan);
	expect(paid.plan.version).not.toBe(batch.plan.version);
	expect(paid.receiptId).toBe(batch.receiptId);
	expect(paid.acceptedArt).toEqual(batch.acceptedArt);
	expect(paid.plan.requestHash).toBe(batch.plan.requestHash);
	if (scenario === 'setup and direction edit' || leftBehind) {
		expect(paid.directionSource?.manifest.rig).toEqual(local.manifest.rig);
		expect(paid.directionSource?.manifest.items).toEqual([base(local)]);
		expect(paid.directionSource?.skeletons).toEqual(local.skeletons);
	} else expect(paid.directionSource).toEqual(batch.directionSource);
	if (scenario === 'setup and direction edit' || newMove)
		await expect(assertItemVariantPlan(updated, paid.plan)).rejects.toMatchObject({
			translation: { key: 'itemRoute.errors.variantChanged' }
		});
	expect(updatedFinish.calls).toEqual(finish.calls);
	expect(updated.setupReceipt).toBe(local.setupReceipt);
});

test.each(['a look', 'its folder'])(
	'%s restores usable after a move was added',
	async (restored) => {
		const { record, a, folder } = await shopWithTrash();
		await restoreShopEntry(folder.id);
		const live = saved.projects.get(record.id) as StoredProject;
		const batch = live.itemVariations![batchId];
		const version = await sha256(itemVariantVersionInput(live, 'head'));
		for (const { plan } of [
			batch,
			...[batch, a.before.itemVariations![batchId]].flatMap(({ finishes }) =>
				Object.values(finishes).map(({ draft }) => draft.variation!)
			),
			a.before.itemVariations![batchId]
		])
			plan.version = version;
		let entry = a;
		const removed = structuredClone(live);
		if (restored === 'its folder') {
			entry = deletedEntry({
				kind: 'shop-folder',
				record: live,
				name: 'Caps',
				context: '',
				scope: { shopBatchId: batchId }
			});
			saved.projects.set(entry.id, entry);
			delete removed.itemVariations;
			removed.shopTrashFolders = { [batchId]: entry.id };
		}
		removed.manifest.rig.animations.push({
			...removed.manifest.rig.animations[0],
			id: 'walk',
			cells: 2
		});
		if (restored === 'a look') carryTryOnLooks(live, removed);
		saved.projects.set(record.id, removed);

		await restoreShopEntry(entry.id);
		const after = saved.projects.get(record.id) as StoredProject;
		const looks = after.itemVariations![batchId];
		expect(looks).not.toHaveProperty('trashedBody');
		expect(looks.directionSource).toBeUndefined();
		await assertItemVariantPlan(after, looks.plan);
		for (const { draft } of Object.values(looks.finishes))
			await assertItemVariantPlan(after, draft.variation!.plan);
	}
);

test('a cloud link change waits for local move reviews', async () => {
	const record = await stored();
	record.character = { id: 'original-link', looks: '' };
	Object.assign(record, { moveReviews: { pending: {} } });
	saved.projects.set(record.id, record);
	const pulled = { ...record, character: { id: 'updated-link', looks: '' } };
	const expected = syncedBody(record);

	expect(await pixeldollLibrary.apply(record.id, expected, pulled, new Map())).toBe(false);
	expect((saved.projects.get(record.id) as StoredProject).character).toEqual(record.character);
	delete record.moveReviews;
	expect(await pixeldollLibrary.apply(record.id, expected, pulled, new Map())).toBe(true);
	expect((saved.projects.get(record.id) as StoredProject).character).toEqual(pulled.character);
});

test('mixed Undo restores the saved gear and all look folders in one transaction', async () => {
	const { record, a } = await shopWithTrash();
	const firstBatch = a.before.itemVariations![batchId];
	const otherId = 'another-batch';
	const otherLook = shopCandidateKey(otherId, 1);
	const otherBatch = {
		...firstBatch,
		id: otherId,
		receiptId: 'other-preview',
		accepted: [],
		acceptedArt: [],
		finishes: {}
	};
	const group = deletedEntry({
		kind: 'items',
		record: {
			...record,
			dress: outfit({ head: 'hat' }, { hat: 'blue' }),
			itemVariations: { [batchId]: firstBatch, [otherId]: otherBatch }
		} as DressedRecord,
		name: '3 items',
		context: record.manifest.name,
		scope: {
			itemIds: ['hat'],
			shopLooks: {
				[batchId]: { ids: [first, second], art: ['first-art'] },
				[otherId]: { ids: [otherLook], art: ['other-art'] }
			}
		}
	});
	const live = withoutHat({ ...record, dress: outfit({ head: 'hat' }, { hat: 'blue' }) });
	delete live.shopTrashFolders;
	live.itemVariations = { [otherId]: otherBatch };
	for (const [hash] of artworkRefs(group.before.manifest))
		if (typeof hash === 'string' && hash.startsWith('sha256:')) saved.blobs.add(hash.slice(7));
	saved.projects.set(group.id, group);
	saved.projects.set(live.id, live);

	await expect(restoreParts(group.id)).rejects.toMatchObject({
		translation: { key: 'itemDrafts.restoreConflict' }
	});
	expect(saved.projects.get(live.id)).toEqual(live);
	expect(saved.projects.get(group.id)).toEqual(group);

	delete live.itemVariations[otherId];
	await expect(restoreParts(group.id)).resolves.toMatchObject({
		items: 1,
		skipped: 0,
		variants: { hat: 'blue' }
	});
	const restored = saved.projects.get(live.id) as StoredProject;
	expect(restored.manifest.items.some(({ id }) => id === 'hat')).toBe(true);
	expect(restored.itemVariations?.[batchId]).toMatchObject({ discarded: [third, fourth] });
	expect(restored.itemVariations?.[otherId]?.discarded).not.toContain(otherLook);
	expect(saved.projects.has(group.id)).toBe(false);
});

test('a look-only selection can be restored after the character frame changed', async () => {
	const { record, a } = await shopWithTrash();
	const group = deletedEntry({
		kind: 'items',
		record: { ...record, itemVariations: a.before.itemVariations },
		name: '1 item',
		context: record.manifest.name,
		scope: { shopLooks: { [batchId]: { ids: [first, second], art: ['first-art'] } } }
	});
	record.manifest.rig.cell.w += 2;
	delete record.shopTrashFolders;
	saved.projects.set(record.id, record);
	saved.projects.set(group.id, group);

	await expect(restoreParts(group.id)).resolves.toMatchObject({ items: 0, skipped: 0 });
	expect(savedBatch(record.id)).toMatchObject({ discarded: [third, fourth] });
	expect(saved.projects.has(group.id)).toBe(false);
});

test('a grouped folder restore leaves every folder in Trash when one conflicts', async () => {
	const { record, a, folder } = await shopWithTrash();
	await restoreShopEntry(folder.id);
	const live = saved.projects.get(record.id) as StoredProject;
	const firstFolder = live.itemVariations![batchId];
	const otherId = 'another-batch';
	const other = {
		...firstFolder,
		id: otherId,
		receiptId: 'other-preview',
		accepted: [],
		discarded: [],
		discardedArt: [],
		finishes: {}
	};
	const group = deletedEntry({
		kind: 'shop-folder',
		record: { ...live, itemVariations: { [batchId]: firstFolder, [otherId]: other } },
		name: '2 folders',
		context: live.manifest.name,
		scope: { shopBatchIds: [batchId, otherId] }
	});
	saved.projects.set(group.id, group);
	live.shopTrashFolders = { [batchId]: group.id, [otherId]: group.id };
	live.itemVariations = { [otherId]: other };
	await expect(restoreShopEntry(group.id)).rejects.toMatchObject({
		translation: { key: 'itemDrafts.restoreConflict' }
	});
	expect(savedBatch(record.id)).toBeUndefined();
	expect(saved.projects.has(group.id)).toBe(true);
	await expect(restoreShopEntry(a.id)).rejects.toMatchObject({
		translation: { key: 'itemDrafts.restoreFolderFirst' }
	});
	delete live.itemVariations[otherId];
	await restoreShopEntry(group.id);
	expect(savedBatch(record.id)).toEqual(firstFolder);
	expect((saved.projects.get(record.id) as StoredProject).itemVariations?.[otherId]).toEqual(other);
	expect(saved.projects.has(group.id)).toBe(false);
});

test('a stale permanent delete cannot erase a Shop folder trashed again after restore', async () => {
	const { record, a, folder } = await shopWithTrash();
	await restoreShopEntry(folder.id);
	const live = saved.projects.get(record.id) as StoredProject;
	const newFolder = deletedEntry({
		kind: 'shop-folder',
		record: live,
		name: folder.name,
		context: folder.context,
		scope: folder.scope
	});
	expect(newFolder.id).not.toBe(folder.id);
	delete live.itemVariations![batchId];
	live.shopTrashFolders = { [batchId]: newFolder.id };
	saved.projects.set(newFolder.id, newFolder);

	await deleteForever(folder.id);
	await expect(restoreShopEntry(a.id)).rejects.toMatchObject({
		translation: { key: 'itemDrafts.restoreFolderFirst' }
	});
	await restoreShopEntry(newFolder.id);
	await restoreShopEntry(a.id);
	expect(savedBatch(record.id)?.finishes[first].draft.calls[1]?.recId).toBe('finish-1');
});

test('Shop cleanup keeps child archives when a character wins the race to restore', async () => {
	const { record, a, folder } = await shopWithTrash();
	const character = deletedEntry({
		kind: 'character',
		record,
		name: 'Fixture',
		context: '',
		scope: {}
	});
	const now = Date.now();
	character.deletedAt = new Date(now - KEEP_MS).toISOString();
	expect(new Set(pruneKeys([character, a, folder], now))).toEqual(
		new Set([character.id, a.id, folder.id])
	);
	expect(pruneKeys([record, a, folder], now)).toEqual([]);
	const fillers = Array.from({ length: MAX_ENTRIES - 3 }, () => ({
		...a,
		id: `${RECENTLY_DELETED_PREFIX}${crypto.randomUUID()}`,
		deletedAt: new Date(now).toISOString()
	}));
	const archived = { ...character, deletedAt: new Date(now).toISOString() };
	a.deletedAt = new Date(now - 1000).toISOString();
	const beforeRestore = [archived, a, folder, ...fillers];
	const newest = { ...folder, id: `${RECENTLY_DELETED_PREFIX}newest` };
	expect(beforeRestore).toHaveLength(MAX_ENTRIES);
	expect(pruneKeys([record, a, folder, ...fillers, newest], now)).toEqual([]);
	expect(pruneKeys([newest, ...beforeRestore], now)).toEqual([a.id]);
});

test('a Shop draft waits for its folder, then restores only the discarded draft and its paid finish', async () => {
	const { record, a, b, folder } = await shopWithTrash();
	expect(record.shopTrashFolders?.[batchId]).toBe(folder.id);
	expect(readEntry(a)).toBe(a);
	expect(a.before.manifest.items).toEqual([]);
	expect(a.before.itemVariations?.[batchId].finishes).toHaveProperty(first);
	expect(a.before.itemVariations?.[batchId].finishes).not.toHaveProperty(third);
	await expect(restoreShopEntry(a.id)).rejects.toMatchObject({
		translation: { key: 'itemDrafts.restoreFolderFirst' }
	});
	expect(saved.projects.has(a.id)).toBe(true);
	expect(savedBatch(record.id)).toBeUndefined();

	await expect(restoreShopEntry(folder.id)).resolves.toEqual({
		name: folder.name,
		projectId: record.id
	});
	expect(savedBatch(record.id)?.discarded).toEqual([first, second, third]);
	expect(savedBatch(record.id)?.finishes[fourth].draft.calls[1]?.recId).toBe('finish-4');
	await restoreShopEntry(a.id);
	expect(savedBatch(record.id)).toMatchObject({
		accepted: [accepted],
		discarded: [third],
		discardedArt: ['third-art'],
		receiptId: 'shared-preview',
		finishes: {
			[first]: {
				draft: { calls: [{ recId: 'shared-preview' }, { recId: 'finish-1', old: ['old-1'] }] }
			}
		}
	});
	expect(saved.projects.has(a.id)).toBe(false);
	expect(saved.projects.has(b.id)).toBe(true);
	expect(saved.projects.has(folder.id)).toBe(false);
});

test.each([false, true])(
	'after the folder is gone, Shop drafts reconstruct only their own positions (restore first draft first: %s)',
	async (firstDraftFirst) => {
		const { record, a, b, folder } = await shopWithTrash();
		saved.projects.delete(folder.id);
		const [one, two] = firstDraftFirst ? [a, b] : [b, a];
		await restoreShopEntry(one.id);
		expect(savedBatch(record.id)).toMatchObject({
			accepted: [accepted],
			acceptedArt: ['accepted-art'],
			discarded: firstDraftFirst ? [third, fourth] : [first, second, fourth],
			receiptId: 'shared-preview'
		});
		expect(savedBatch(record.id)?.discardedArt ?? []).toEqual(firstDraftFirst ? [] : ['first-art']);
		expect(Object.keys(savedBatch(record.id)!.finishes)).toEqual([firstDraftFirst ? first : third]);
		await restoreShopEntry(two.id);
		expect(savedBatch(record.id)?.discarded).toEqual([fourth]);
		expect(savedBatch(record.id)?.discardedArt ?? []).toEqual([]);
		expect(Object.keys(savedBatch(record.id)!.finishes).sort()).toEqual([first, third]);
	}
);

test('a conflicting Shop batch leaves both the live folder and Trash entry intact', async () => {
	const { record, a, folder } = await shopWithTrash();
	await restoreShopEntry(folder.id);
	const current = savedBatch(record.id)!;
	current.receiptId = 'different-preview';
	const before = structuredClone(current);
	await expect(restoreShopEntry(a.id)).rejects.toMatchObject({
		translation: { key: 'itemDrafts.restoreConflict' }
	});
	expect(savedBatch(record.id)).toEqual(before);
	expect(saved.projects.get(a.id)).toBe(a);
});

test('restoring a character as a copy retargets its Shop plans and keeps its folders’ Trash keys', async () => {
	const { record, a, folder } = await shopWithTrash();
	const liveId = 'live-batch';
	const liveBatch = structuredClone(a.before.itemVariations![batchId]);
	// Both a live batch and a deleted draft have finished calls to restore under the new rig key.
	const copyCandidate = shopCandidateKey(liveId, 1);
	const finish = liveBatch.finishes[first];
	finish.draft.spec.id = copyCandidate;
	liveBatch.id = liveId;
	liveBatch.accepted = [shopCandidateKey(liveId, 0)];
	liveBatch.finishes = { [copyCandidate]: finish };
	record.itemVariations = { [liveId]: liveBatch };
	const character = deletedEntry({
		kind: 'character',
		record,
		name: 'Fixture',
		context: '',
		scope: {}
	});
	const unrelated = {
		...a,
		id: `${RECENTLY_DELETED_PREFIX}unrelated`,
		lineageId: 'rig-unrelated'
	};
	saved.projects.set(character.id, character);
	saved.projects.set(unrelated.id, unrelated);
	for (const item of record.manifest.items)
		for (const hash of item.layers[0].cells!.rest.south!) saved.blobs.add(hash!.slice(7));
	const { id } = await restoreCharacter(character.id, { copyName: (name) => `${name} copy` });
	expect(id).not.toBe(record.id);
	await expect(deleteForever(character.id)).resolves.toBeUndefined();
	const copied = saved.projects.get(id) as StoredProject;
	expect(copied.manifest.exportId).toBe('fixture_copy');
	expect(copied.itemVariations?.[liveId]).toMatchObject({
		plan: { rigId: id },
		finishes: {
			[copyCandidate]: {
				draft: { rigId: id, spec: { id: copyCandidate }, variation: { plan: { rigId: id } } }
			}
		}
	});
	expect(readEntry(saved.projects.get(folder.id))).toMatchObject({ id: folder.id, projectId: id });
	expect(readEntry(saved.projects.get(unrelated.id))?.projectId).toBe(record.id);
	await restoreShopEntry(folder.id);
	await restoreShopEntry(a.id);
	expect(savedBatch(id)?.finishes[first].draft).toMatchObject({
		rigId: id,
		spec: { id: first },
		variation: { index: 1, plan: { rigId: id } }
	});
});

test('independent Cloud Sync histories ignore backup provenance when comparing the character', async () => {
	const record = await stored();
	const original = syncedBody(record);
	const restored = syncedBody({
		...record,
		restoredFrom: {
			id: record.id,
			fingerprint: 'backup',
			at: '2026-12-03T00:00:00.000Z',
			build: 'preview'
		}
	});
	expect(restored.restoredFrom).toBeDefined();
	expect(pixeldollLibrary.independentContent!(restored)).toEqual(
		pixeldollLibrary.independentContent!(original)
	);
});

test('Cloud Sync refuses a synthesized outfit wearing moved equipment in its old slot', async () => {
	const local = { ...(await stored()), dress: outfit({ head: 'hat' }, {}) };
	local.manifest.presets = [];
	const moved = structuredClone(local);
	moved.manifest.items.find(({ id }) => id === 'hat')!.slot = 'back';
	moved.dress = outfit({ back: 'hat' }, {});
	const merged = { ...moved, dress: local.dress };
	expect(pixeldollLibrary.checkMerge!(merged, moved, local)).toBe(false);
	expect(pixeldollLibrary.checkMerge!(structuredClone(moved), moved, local)).toBe(true);
});
