import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as db from '../../src/lib/store/db.ts';
import { characterDeletionKey } from '../../src/lib/store/character-deletion.ts';
import { selectLocalWork } from '../../src/lib/store/local-work.ts';
import {
	deletedEntry,
	hasTrashRoom,
	KEEP_MS,
	MAX_ENTRIES,
	pruneKeys
} from '../../src/lib/store/recently-deleted.ts';
import { deleteForever, restoreCharacter } from '../../src/lib/store/trash-recovery.ts';
import { deleteItems, type StoredProject } from '../../src/lib/store/project.ts';
import { CONNECTED_HINT } from '../../src/lib/sync/connection.ts';
import { pixeldollLibrary, syncedBody } from '../../src/lib/sync/pixeldoll.ts';
import { equipmentFixture } from './equipment-fixture.ts';

vi.mock('../../src/lib/store/workspace-mode.ts', () => ({ workspaceCopy: true }));
// The workspace copy uses the same edit callbacks as IndexedDB. Adapt the sync-only snapshot reader to that copy.
vi.mock(import('../../src/lib/store/db.ts'), async (original) => {
	const real = await original();
	return {
		...real,
		async readWorkspaceSnapshot(select: (key: string, value: unknown) => boolean) {
			const projects = new Map<string, unknown>();
			for (const value of await real.all<{ id: string }>('projects'))
				if (select(value.id, value)) projects.set(value.id, value);
			return { projects, blobs: new Map(), retainedIds: [] };
		}
	};
});

db.installWorkspaceCopy(new Map(), new Map());

let record: StoredProject;
beforeEach(async () => {
	vi.stubGlobal('localStorage', {
		getItem: (key: string) => (key === CONNECTED_HINT ? '1' : null)
	});
	await db.clear('projects');
	const { manifest } = await equipmentFixture();
	record = { id: 'rig-test', origin: 'studio', savedAt: new Date().toISOString(), manifest };
	await db.put('projects', record.id, record);
});
afterEach(() => vi.unstubAllGlobals());

async function trashCharacter(at = Date.now(), checkWrite?: db.CharacterRemovalGuard) {
	const entry = await db.deleteCharacter(
		record.id,
		(before, drafts) => {
			const entry = deletedEntry({
				kind: 'character',
				record: before,
				name: before.manifest.name,
				context: '',
				scope: {},
				drafts
			});
			entry.deletedAt = new Date(at).toISOString();
			return { key: entry.id, entry };
		},
		checkWrite
	);
	return entry!;
}

test('a never-connected profile retains its Trash entry without writing a sync intent', async () => {
	vi.stubGlobal('localStorage', { getItem: () => null });
	await expect(
		trashCharacter(Date.now(), () => {
			throw new Error('Blocked removal');
		})
	).rejects.toThrow('Blocked removal');
	expect(await db.get('projects', record.id)).toEqual(record);
	expect(await db.all('projects')).toEqual([record]);
	const entry = await trashCharacter();
	expect(await db.get('projects', entry.id)).toBeDefined();
	expect(await db.get('projects', characterDeletionKey(record.id))).toBeUndefined();
	expect((await pixeldollLibrary.read()).deleted.size).toBe(0);
});

test('guarded item removal writes the item and its recovery entry together', async () => {
	const item = record.manifest.items.find((item) => item.id === 'hat')!;
	const entry = deletedEntry({
		kind: 'items',
		record,
		name: item.name,
		context: record.manifest.name,
		scope: { itemIds: [item.id] }
	});
	for (let i = 0; i < MAX_ENTRIES; i++) {
		const id = `recently-deleted:held-${i}`;
		await db.put('projects', id, { ...entry, id });
	}
	const remove = () =>
		deleteItems(
			record.id,
			[item.id],
			() => {},
			() => ({ key: entry.id, entry }),
			[],
			(_record, records) => {
				if (!hasTrashRoom(records)) throw new Error('Trash is full');
			}
		);
	await expect(remove()).rejects.toThrow('Trash is full');
	expect(await db.get('projects', record.id)).toEqual(record);
	expect(await db.get('projects', entry.id)).toBeUndefined();
	await db.del('projects', 'recently-deleted:held-0');
	await expect(remove()).resolves.toEqual(entry);
	const saved = await db.get<StoredProject>('projects', record.id);
	expect(saved?.manifest.items.some(({ id }) => id === item.id)).toBe(false);
	expect(await db.get('projects', entry.id)).toEqual(entry);
	expect((await db.all('projects')).length).toBe(MAX_ENTRIES + 1);
});

test('the character removal transaction preserves full Trash and fills the last free spot', async () => {
	const stamp = Date.now();
	const existing = deletedEntry({
		kind: 'character',
		record,
		name: 'Earlier character',
		context: '',
		scope: {}
	});
	const keys = Array.from({ length: MAX_ENTRIES }, (_, index) => `recently-deleted:held-${index}`);
	for (const id of keys) await db.put('projects', id, { ...existing, id });
	const drafts = { id: 'studio-drafts', gens: [{ draft: { id: 'hat', rigId: record.id } }] };
	await db.put('projects', drafts.id, drafts);
	const checkWrite: db.CharacterRemovalGuard = (_record, records) => {
		if (!hasTrashRoom(records, stamp)) throw new Error('Trash is full');
	};

	await expect(trashCharacter(stamp, checkWrite)).rejects.toThrow('Trash is full');
	expect(await db.get('projects', record.id)).toEqual(record);
	expect(await db.get('projects', drafts.id)).toEqual(drafts);
	expect(await db.get('projects', characterDeletionKey(record.id))).toBeUndefined();
	expect(
		(await db.all<{ id: string }>('projects')).filter(({ id }) => keys.includes(id))
	).toHaveLength(MAX_ENTRIES);

	const removed = keys.pop()!;
	await db.del('projects', removed);
	vi.stubGlobal('localStorage', { getItem: () => null });
	const saved = await trashCharacter(stamp, checkWrite);
	await db.deleteProjectRecords((records) => pruneKeys(records, stamp));
	expect(saved.drafts).toEqual([{ list: 'gens', entry: drafts.gens[0] }]);
	expect(await db.get('projects', record.id)).toBeUndefined();
	expect(await db.get('projects', characterDeletionKey(record.id))).toBeUndefined();
	const retained = (await db.all<{ id: string }>('projects')).filter(({ id }) =>
		id.startsWith('recently-deleted:')
	);
	expect(retained.map(({ id }) => id).sort()).toEqual([...keys, saved.id].sort());
});

test.each(['permanent deletion', 'expiration', 'cap'])(
	'a deliberate character deletion survives Trash %s',
	async (cleanup) => {
		const now = Date.now();
		const entry = await trashCharacter(cleanup === 'expiration' ? now - KEEP_MS : now - 1);
		const original = (await pixeldollLibrary.read()).deleted.get(record.id);
		expect(original).toBeTruthy();
		expect(await db.get('projects', record.id)).toBeUndefined();
		if (cleanup === 'permanent deletion') await deleteForever(entry.id);
		else {
			if (cleanup === 'cap')
				for (let i = 0; i < MAX_ENTRIES; i++) {
					const id = `recently-deleted:filler-${i}`;
					await db.put('projects', id, { ...entry, id, deletedAt: new Date(now).toISOString() });
				}
			await db.deleteProjectRecords((values) => pruneKeys(values, now));
		}
		expect(await db.get('projects', entry.id)).toBeUndefined();
		expect((await pixeldollLibrary.read()).deleted.get(record.id)).toBe(original);
		const key = characterDeletionKey(record.id);
		const intent = await db.get('projects', key);
		expect(intent).toEqual({ id: key, token: original });
		const selected = selectLocalWork({ projects: new Map([[key, intent]]), jobs: new Map() });
		expect([...selected.projects]).toEqual([key]);
	}
);

test('remote deletion adds a recoverable Trash entry without creating local deletion intent', async () => {
	vi.stubGlobal('navigator', {
		locks: {
			request: async (_name: string, _options: unknown, use: (lock: object) => unknown) => use({})
		}
	});
	expect(await pixeldollLibrary.apply(record.id, syncedBody(record), undefined, new Map())).toBe(
		true
	);
	expect((await pixeldollLibrary.read()).deleted.has(record.id)).toBe(false);
	expect(
		(await db.all('projects')).find((value) => (value as { kind?: string }).kind === 'character')
	).toBeTruthy();
});

test('restoring a character clears its local deletion intent', async () => {
	const entry = await trashCharacter();
	for (const layer of entry.before.manifest.items.flatMap((item) => item.layers))
		for (const hash of layer.cells?.rest?.south ?? [])
			if (hash) await db.put('blobs', hash.slice(7), new Blob());
	await expect(
		restoreCharacter(entry.id, {
			copyName: (name) => name,
			checkWrite: () => {
				throw new Error('Restore canceled');
			}
		})
	).rejects.toThrow('Restore canceled');
	expect(await db.get('projects', entry.id)).toBeDefined();
	expect(await db.get('projects', record.id)).toBeUndefined();
	expect(await restoreCharacter(entry.id, { copyName: (name) => name })).toMatchObject({
		id: record.id,
		copied: false
	});
	expect((await pixeldollLibrary.read()).deleted.has(record.id)).toBe(false);
});
