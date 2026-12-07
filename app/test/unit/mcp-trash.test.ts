import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { LocalizedError, type Message } from '../../src/lib/message.ts';
import * as trash from '../../src/lib/store/recently-deleted.ts';
import { CONNECTED_HINT } from '../../src/lib/sync/connection.ts';
import catalog from '../../src/studio/automation/catalog.json';
import { validate, type JsonSchema } from '../../src/studio/automation/contract.ts';
import { nextSteps } from '../../src/studio/automation/next.ts';
import {
	answerApproval,
	subscribeApproval,
	type Approval
} from '../../src/studio/automation/paid/approval.ts';
import { trashTools } from '../../src/studio/automation/trashTools.ts';

const s = vi.hoisted(() => ({
	doc: { id: 'rig-a' },
	store: {
		project: null as null | { manifest: Record<string, unknown> },
		projects: [] as { id: string; name: string }[]
	},
	batches: [] as {
		id: string;
		candidates: { id: string; name: string; discardable: boolean }[];
	}[],
	removeProject: vi.fn(),
	removeMove: vi.fn(),
	removeOutfit: vi.fn(),
	trashWardrobeSelection: vi.fn(),
	deleteDeletedForever: vi.fn(),
	restoreDeletedAsset: vi.fn(),
	provider: 'github'
}));
vi.mock('../../src/lib/sync/client.ts', () => ({
	start: async () => {},
	cloudSync: {
		subscribe(run: (state: object) => void) {
			run({ provider: s.provider });
			return () => {};
		}
	}
}));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	doc: s.doc,
	store: s.store,
	openingProjectId: () => '',
	removeProject: s.removeProject,
	trashWardrobeSelection: s.trashWardrobeSelection,
	deleteDeletedForever: s.deleteDeletedForever,
	restoreDeletedAsset: s.restoreDeletedAsset,
	restoreDeletedCharacter: vi.fn()
}));
vi.mock('../../src/studio/itemVariations.svelte.ts', () => ({
	itemVariationBatches: () => s.batches,
	itemVariationSaving: () => false
}));
vi.mock('../../src/studio/moveActions.svelte.ts', () => ({ removeMove: s.removeMove }));
vi.mock('../../src/studio/outfitActions.svelte.ts', () => ({ removeOutfit: s.removeOutfit }));
vi.mock('../../src/studio/automation/activity.ts', () => ({ ready: async () => {} }));

const signal = () => new AbortController().signal;
const manifest = {
	name: 'Knight',
	rig: { baseItem: 'body', animations: [{ id: 'walk', name: 'Walk' }] },
	presets: [{ id: 'look', name: 'Battle look' }],
	items: [
		{ id: 'body', name: 'Body', slot: 'body' },
		{ id: 'hat', name: 'Hat', slot: 'head' },
		{ id: 'cape', name: 'Cape', slot: 'back' },
		{ id: 'cape~hat', name: 'Cape', slot: 'back', variantOf: 'cape', under: 'hat' }
	]
};
const entry = (kind: trash.DeletedKind, name = 'Hat') =>
	({
		id: `recently-deleted:${kind}`,
		kind,
		projectId: 'rig-a',
		name,
		retainedAfterRevival: undefined
	}) as unknown as trash.RecentlyDeleted;

/** The approval prompts PixelDoll showed, answered by `answer` (undefined leaves them open). */
function prompts(answer?: boolean) {
	const shown: Approval[] = [];
	const stop = subscribeApproval((approval) => {
		if (!approval) return;
		shown.push(approval);
		if (answer !== undefined) queueMicrotask(() => answerApproval(approval.id, answer));
	});
	return { shown, stop };
}
const purpose = (approval: Approval) => approval.purpose as Message;
let stops: (() => void)[] = [];
const watch = (answer?: boolean) => {
	const p = prompts(answer);
	stops.push(p.stop);
	return p.shown;
};
const syncConnected = () =>
	vi.stubGlobal('localStorage', {
		getItem: (key: string) => (key === CONNECTED_HINT ? '1' : null)
	});

beforeEach(() => {
	vi.resetAllMocks();
	s.doc.id = 'rig-a';
	s.store.project = { manifest };
	s.store.projects = [{ id: 'rig-a', name: 'Knight' }];
	s.batches = [];
	s.provider = 'github';
});
afterEach(() => {
	for (const stop of stops) stop();
	stops = [];
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

test('delete_trash_entry deletes only after the user allows it, naming the entry', async () => {
	vi.spyOn(trash, 'readDeleted').mockResolvedValue([entry('items'), entry('character', 'Knight')]);
	const shown = watch(true);
	await expect(
		trashTools.delete_trash_entry({ trashId: 'recently-deleted:items' }, signal(), 's', 'Agent')
	).resolves.toEqual({
		data: { trashId: 'recently-deleted:items', kind: 'items', name: 'Hat', deletedForever: true }
	});
	expect(s.deleteDeletedForever).toHaveBeenCalledExactlyOnceWith('recently-deleted:items');
	expect(shown[0]).toMatchObject({ kind: 'irreversible', generations: 0, clientLabel: 'Agent' });
	expect(purpose(shown[0])).toEqual({
		key: 'desktop.trashPurpose.deleteForever',
		vars: { name: 'Hat' }
	});
	await trashTools.delete_trash_entry({ trashId: 'recently-deleted:character' }, signal());
	expect(purpose(shown[1])).toEqual({
		key: 'desktop.trashPurpose.deleteForeverCharacter',
		vars: { name: 'Knight' }
	});
});

test('delete_trash_entry refuses with needs_user when the user declines or does not answer', async () => {
	vi.spyOn(trash, 'readDeleted').mockResolvedValue([entry('items')]);
	watch(false);
	await expect(
		trashTools.delete_trash_entry({ trashId: 'recently-deleted:items' }, signal())
	).rejects.toMatchObject({ code: 'needs_user', message: expect.stringContaining('declined') });
	for (const stop of stops) stop();
	stops = [];
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	watch();
	const pending = trashTools.delete_trash_entry({ trashId: 'recently-deleted:items' }, signal());
	const settled = expect(pending).rejects.toMatchObject({
		code: 'needs_user',
		message: expect.stringContaining('did not answer')
	});
	await vi.advanceTimersByTimeAsync(5 * 60_000);
	await settled;
	expect(s.deleteDeletedForever).not.toHaveBeenCalled();
	await expect(
		trashTools.delete_trash_entry({ trashId: 'recently-deleted:gone' }, signal())
	).rejects.toMatchObject({ code: 'not_found' });
});

test('with a personal Cloud Sync, Trash asks nothing: it stays recoverable on the own devices of the user', async () => {
	syncConnected();
	s.provider = 'google';
	const shown = watch(true);
	s.removeProject.mockImplementation(async (_id, check) => {
		check({ id: 'rig-a' }, []);
		return { id: 'recently-deleted:knight', name: 'Knight' };
	});
	await expect(
		trashTools.trash_character({ characterId: 'rig-a' }, signal(), 's', 'Agent')
	).resolves.toMatchObject({ data: { movedToTrash: true } });
	expect(shown).toHaveLength(0);
});

test('with a team library, Trash asks the user first and names that the library is affected', async () => {
	syncConnected();
	const shown = watch(true);
	s.removeProject.mockImplementation(async (_id, check) => {
		check({ id: 'rig-a' }, []);
		return { id: 'recently-deleted:knight', name: 'Knight' };
	});
	await expect(
		trashTools.trash_character({ characterId: 'rig-a' }, signal(), 's', 'Agent')
	).resolves.toMatchObject({ data: { trashId: 'recently-deleted:knight', movedToTrash: true } });
	expect(shown).toHaveLength(1);
	expect(shown[0].kind).toBe('recoverable');
	expect(purpose(shown[0])).toEqual({
		key: 'desktop.trashPurpose.synced',
		vars: { names: '“Knight”' }
	});
	for (const stop of stops) stop();
	stops = [];
	watch(false);
	await expect(
		trashTools.trash_move_or_state({ characterId: 'rig-a', clipId: 'walk' }, signal())
	).rejects.toMatchObject({ code: 'needs_user' });
	await expect(
		trashTools.trash_outfit({ characterId: 'rig-a', outfitId: 'look' }, signal())
	).rejects.toMatchObject({ code: 'needs_user' });
	expect(s.removeMove).not.toHaveBeenCalled();
	expect(s.removeOutfit).not.toHaveBeenCalled();
});

test('without Cloud Sync, Trash asks nothing, and a connection made during the call changes nothing', async () => {
	const shown = watch(true);
	s.removeMove.mockImplementationOnce(async (_id, check) => {
		check({ manifest }, []);
		return { id: 'recently-deleted:walk', name: 'Walk' };
	});
	await expect(
		trashTools.trash_move_or_state({ characterId: 'rig-a', clipId: 'walk' }, signal())
	).resolves.toMatchObject({ data: { clipId: 'walk', movedToTrash: true } });
	expect(shown).toHaveLength(0);
	s.removeOutfit.mockImplementationOnce(async (_id, check) => {
		syncConnected();
		check({ manifest }, []);
	});
	await expect(
		trashTools.trash_outfit({ characterId: 'rig-a', outfitId: 'look' }, signal())
	).rejects.toMatchObject({ code: 'not_ready', message: expect.stringContaining('again') });
});

test('a full Trash names deleting forever and restoring as the ways forward', async () => {
	const full = Array.from({ length: trash.MAX_ENTRIES }, (_, index) => ({
		...entry('items'),
		id: `recently-deleted:${index}`,
		deletedAt: new Date().toISOString()
	}));
	vi.spyOn(trash, 'hasTrashRoom').mockReturnValue(false);
	s.removeProject.mockImplementationOnce(async (_id, check) => check({ id: 'rig-a' }, full));
	const refusal = await trashTools
		.trash_character({ characterId: 'rig-a' }, signal())
		.catch((error: unknown) => error);
	expect(refusal).toMatchObject({
		code: 'needs_user',
		message: expect.stringMatching(/delete_trash_entry.*restore/),
		next: [{ tool: 'list_trash' }]
	});
});

test('trash_wardrobe_item moves items and Try On looks as one Studio selection and reports export variants', async () => {
	s.batches = [
		{
			id: 'batch-1',
			candidates: [
				{ id: 'look-1', name: 'Red hat', discardable: true },
				{ id: 'look-2', name: 'Blue hat', discardable: true }
			]
		}
	];
	s.trashWardrobeSelection.mockImplementation(async (_ids, _looks, check) => {
		check({ manifest }, []);
		return { id: 'recently-deleted:bulk', name: '4 items' };
	});
	const tryOn = [
		{ batchId: 'batch-1', candidateId: 'look-1' },
		{ batchId: 'batch-1', candidateId: 'look-2' }
	];
	await expect(
		trashTools.trash_wardrobe_item(
			{ characterId: 'rig-a', itemIds: ['hat', 'cape'], tryOn },
			signal()
		)
	).resolves.toEqual({
		data: {
			characterId: 'rig-a',
			trashId: 'recently-deleted:bulk',
			name: '4 items',
			movedToTrash: true,
			itemIds: ['hat', 'cape'],
			tryOn,
			dependentVariants: ['cape~hat']
		}
	});
	expect(s.trashWardrobeSelection).toHaveBeenCalledWith(
		['hat', 'cape'],
		new Map([['batch-1', ['look-1', 'look-2']]]),
		expect.any(Function)
	);
	await expect(
		trashTools.trash_wardrobe_item(
			{ characterId: 'rig-a', tryOn: [{ batchId: 'batch-1', candidateId: 'look-9' }] },
			signal()
		)
	).rejects.toMatchObject({ code: 'not_found', message: expect.stringContaining('look-1') });
	await expect(
		trashTools.trash_wardrobe_item({ characterId: 'rig-a', itemIds: ['cape~hat'] }, signal())
	).rejects.toMatchObject({ code: 'unsupported' });
	await expect(
		trashTools.trash_wardrobe_item({ characterId: 'rig-a' }, signal())
	).rejects.toMatchObject({ code: 'invalid' });
	s.trashWardrobeSelection.mockRejectedValueOnce(
		new LocalizedError('The selection changed.', 'bulkEdit.changed')
	);
	await expect(
		trashTools.trash_wardrobe_item({ characterId: 'rig-a', itemIds: ['hat'] }, signal())
	).rejects.toMatchObject({ code: 'not_ready' });
});

test('the catalog takes item and Try On selections and rejects an empty or repeated one', () => {
	const schema = catalog.find(({ name }) => name === 'trash_wardrobe_item')!
		.inputSchema as JsonSchema;
	const look = { batchId: 'b', candidateId: 'c' };
	expect(() =>
		validate(schema, { characterId: 'rig-a', itemIds: ['hat'], tryOn: [look] })
	).not.toThrow();
	expect(() => validate(schema, { characterId: 'rig-a', itemIds: [] })).toThrow('at least 1');
	expect(() => validate(schema, { characterId: 'rig-a', tryOn: [look, look] })).toThrow('repeat');
});

test.each([
	['category', { itemsRestored: 2, outfitsUpdated: 1, skipped: 0 }],
	['shop-draft', {}],
	['shop-folder', {}]
] as const)('restore_asset_from_trash restores a %s entry', async (kind, extra) => {
	s.restoreDeletedAsset.mockImplementationOnce(async (_id, check) => {
		check(entry(kind));
		return { kind, characterId: 'rig-a', name: 'Hats', ...extra };
	});
	await expect(
		trashTools.restore_asset_from_trash(
			{ trashId: `recently-deleted:${kind}`, characterId: 'rig-a' },
			signal()
		)
	).resolves.toEqual({
		data: {
			trashId: `recently-deleted:${kind}`,
			characterId: 'rig-a',
			kind,
			name: 'Hats',
			saved: true,
			...extra
		}
	});
});

test('Trash results name how to undo them and where to look', () => {
	const has = () => true;
	expect(
		nextSteps(
			'trash_wardrobe_item',
			{ characterId: 'rig-a' },
			{ characterId: 'rig-a', trashId: 'recently-deleted:x', movedToTrash: true },
			has
		)
	).toEqual([
		expect.objectContaining({
			tool: 'restore_from_trash',
			args: { trashId: 'recently-deleted:x', characterId: 'rig-a' }
		})
	]);
	expect(
		nextSteps('trash_character', {}, { trashId: 'recently-deleted:x', movedToTrash: true }, has)
	).toEqual([
		expect.objectContaining({ tool: 'restore_from_trash', args: { trashId: 'recently-deleted:x' } })
	]);
	expect(
		nextSteps('restore_asset_from_trash', {}, { characterId: 'rig-a', kind: 'shop-draft' }, has)
	).toEqual([expect.objectContaining({ tool: 'list_try_on_looks' })]);
	expect(nextSteps('delete_trash_entry', {}, { deletedForever: true }, has)).toEqual([
		expect.objectContaining({ tool: 'list_trash' })
	]);
});
