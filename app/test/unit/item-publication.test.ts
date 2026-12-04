import { afterEach, expect, test, vi } from 'vitest';
import * as db from '../../src/lib/store/db.ts';
import {
	loadProjectRecord,
	restoreRemoved,
	saveItem,
	type StoredProject
} from '../../src/lib/store/project.ts';
import type { Item } from '../../src/lib/store/manifest.ts';
import { CURRENT_FORMAT } from '../../src/lib/store/manifest.ts';
import {
	editIdentity,
	itemExportId,
	newItemExportId,
	projectItemExportIds,
	restoredItemExportId
} from '../../src/lib/store/identity.ts';
afterEach(() => vi.restoreAllMocks());
const item = (name: string): Item => ({
	id: 'sword',
	name,
	slot: 'main_hand',
	status: 'accepted',
	mirror: 'generate',
	materials: [],
	layers: [],
	prompt: 'one sword',
	baseHash: 'sha256:body',
	provenance: []
});
function fixture(): StoredProject {
	return {
		id: 'rig-test',
		savedAt: 'before',
		origin: 'studio',
		manifest: {
			format: CURRENT_FORMAT,
			app: 'test',
			name: 'Latest project name',
			rig: {
				cell: { w: 64, h: 64 },
				pivot: { x: 32, y: 59 },
				baseItem: 'base',
				baseHash: 'sha256:body',
				directions: [{ id: 'south' }],
				animations: []
			},
			slots: [{ id: 'main_hand', z: 150, class: 'held' }],
			materials: [],
			items: [{ ...item('Original sword'), exportId: 'original_sword' }],
			presets: [
				{
					id: 'new-outfit',
					name: 'Concurrent outfit edit',
					items: { main_hand: 'sword' },
					variants: {}
				}
			]
		}
	};
}
test('item publication checks the latest transaction record before mutating any manifest field', async () => {
	const current = fixture(),
		before = structuredClone(current);
	vi.spyOn(db, 'updateCharacter').mockImplementation(async (_id, blobs, update) => {
		expect(blobs.size).toBe(0);
		update(current);
	});
	const guard = vi.fn((rec: StoredProject) => {
		expect(rec).toEqual(before);
		throw new Error('Body or item changed while fitting');
	});
	await expect(
		saveItem(current.id, item('New generated sword'), new Map(), [], guard)
	).rejects.toThrow('Body or item changed');
	expect(guard).toHaveBeenCalledOnce();
	expect(current).toEqual(before);
});
test('artwork publication keeps both names, the export ID, and the latest outfit', async () => {
	const current = fixture(),
		outfit = structuredClone(current.manifest.presets);
	vi.spyOn(db, 'updateCharacter').mockImplementation(async (_id, _blobs, update) => {
		current.manifest.items[0].name = 'Latest sword label';
		current.manifest.items[0].exportId = 'blade';
		update(current);
	});
	const guard = vi.fn((rec: StoredProject) => {
		expect(rec.manifest.items[0].name).toBe('Latest sword label');
	});
	await saveItem(
		current.id,
		{ ...item('Original sword'), coverage: ['slash/south/0'] },
		new Map(),
		[],
		guard
	);
	expect(guard).toHaveBeenCalledOnce();
	expect(current.manifest.items[0]).toMatchObject({
		id: 'sword',
		name: 'Latest sword label',
		exportId: 'blade',
		coverage: ['slash/south/0']
	});
	expect(current.manifest.presets).toEqual(outfit);
	expect(current.manifest.name).toBe('Latest project name');
});
test('a deleted project cannot pass the optional publication guard or be recreated', async () => {
	vi.spyOn(db, 'updateCharacter').mockImplementation(async (_id, _blobs, update) => {
		update(undefined);
	});
	const guard = vi.fn();
	await expect(
		saveItem('deleted', item('New generated sword'), new Map(), [], guard)
	).rejects.toThrow('project deleted not found');
	expect(guard).not.toHaveBeenCalled();
});

test('publishing two variations with one name keeps their draft keys and assigns distinct public IDs', async () => {
	const current = fixture();
	current.manifest.items[0].exportId = 'blade';
	vi.spyOn(db, 'updateCharacter').mockImplementation(async (_id, _blobs, update) => {
		update(current);
	});
	for (const id of ['draft_batch_0', 'draft_batch_1'])
		await saveItem(current.id, { ...item('Calça'), id }, new Map(), []);
	expect(current.manifest.items.map((entry) => [entry.id, entry.exportId])).toEqual([
		['sword', 'blade'],
		['draft_batch_0', 'calca'],
		['draft_batch_1', 'calca_2']
	]);
});

test('readable aliases skip occupied IDs and suffixes and fit the whole alias in 40 characters', () => {
	const first = { ...item('Hat'), id: 'hat' };
	const second = { ...item('Hat 2'), exportId: 'hat_2' };
	const long = 'a'.repeat(40);
	expect(newItemExportId([first, second], { ...item('Hat'), id: 'draft' })).toBe('hat_3');
	expect(newItemExportId([first, second], { ...item('Hat 2'), id: 'draft' })).toBe('hat_3');
	expect(newItemExportId([{ ...first, id: long }], item(long))).toBe('a'.repeat(38) + '_2');
	expect(newItemExportId([], { ...item('帽子'), slot: 'arms' })).toBe('hands');
	expect(newItemExportId([], { ...item('帽子'), slot: 'custom-slot' })).toBe('custom-slot');
	expect(newItemExportId([], { ...item('CON'), slot: 'aux' })).toBe('item');
});

test('loading an older character gives implicit aliases readable IDs in manifest order', async () => {
	const current = fixture();
	current.manifest.items = ['draft_one', 'draft_two'].map((id) => ({ ...item('Sun Hat'), id }));
	for (let attempt = 0; attempt < 2; attempt++) {
		const { project } = await loadProjectRecord(structuredClone(current));
		expect(project.manifest.items.map(itemExportId)).toEqual(['sun_hat', 'sun_hat_2']);
	}
});

test('the frozen body reserves base even when absent from the item list', async () => {
	const saved = fixture();
	const base = { ...item('Renamed body'), id: 'base', slot: 'body', exportId: 'old_body' };
	const legacy = { ...item('Renamed gear'), id: 'legacy', exportId: 'base' };
	const second = { ...item('Second'), id: 'base_2', exportId: 'base_2' };
	const gear = { ...item('Base'), id: 'draft' };
	saved.manifest.items = [base, legacy, second, gear];
	expect(newItemExportId([], gear)).toBe('base_2');
	expect(newItemExportId([], item('Body'))).toBe('body');
	expect([...projectItemExportIds([legacy, second])]).toEqual([
		['legacy', 'base_3'],
		['base_2', 'base_2']
	]);
	expect(restoredItemExportId([second], legacy)).toBe('base_3');
	const { project } = await loadProjectRecord(saved);
	expect(project.manifest.items.map(itemExportId)).toEqual(['base', 'base_3', 'base_2', 'base_4']);
	expect([...projectItemExportIds(project.manifest.items)]).toEqual([
		['base', 'base'],
		['legacy', 'base_3'],
		['base_2', 'base_2'],
		['draft', 'base_4']
	]);
	expect(() => editIdentity(saved.manifest, saved.id, second.id, undefined, 'base')).toThrow(
		/uses this export ID/
	);
	expect(() => editIdentity(saved.manifest, saved.id, base.id, undefined, 'hero')).toThrow(
		/always uses/
	);
});

test('restoring an item checks whether an implicit alias already holds its export ID', () => {
	const current = fixture();
	delete current.manifest.items[0].exportId;
	const before = structuredClone(current);
	before.manifest.items = [{ ...item('Sword'), id: 'restored', exportId: 'sword' }];
	expect(restoreRemoved(current, before, { itemIds: ['restored'] }).items).toBe(1);
	expect(current.manifest.items.map(itemExportId).sort()).toEqual(['sword', 'sword_2']);
});

test('renaming an older item freezes the same alias users saw on load', async () => {
	const current = fixture();
	current.manifest.items = ['draft_one', 'draft_two'].map((id) => ({ ...item('Sun Hat'), id }));
	const loaded = await loadProjectRecord(structuredClone(current));
	editIdentity(current.manifest, current.id, 'draft_two', 'New name');
	expect(current.manifest.items.map(itemExportId)).toEqual(
		loaded.project.manifest.items.map(itemExportId)
	);
	expect(current.manifest.items[1].name).toBe('New name');
});
