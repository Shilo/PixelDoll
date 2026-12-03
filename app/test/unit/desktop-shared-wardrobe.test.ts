import { beforeEach, expect, test, vi } from 'vitest';
import {
	sharedCandidateId,
	sharedWardrobeTools
} from '../../src/studio/automation/sharedWardrobeTools.ts';
import type { SharedItem } from '../../src/lib/equipment/shared.ts';

const state = vi.hoisted(() => ({
	doc: { id: 'rig-open', loading: false, error: '', items: {}, variants: {}, drafts: {} },
	store: { project: { manifest: { slots: [{ id: 'body' }, { id: 'head' }, { id: 'off_hand' }] } } },
	shared: { adding: '' },
	sharedPreviews: {
		slots: {} as Record<string, { entry: SharedItem; copy: unknown }>,
		pending: {}
	},
	opening: false,
	hidden: false,
	refreshShared: vi.fn<() => Promise<SharedItem[] | undefined>>(),
	previewShared: vi.fn(),
	addShared: vi.fn()
}));

vi.mock('../../src/studio/state.svelte.ts', () => ({
	doc: state.doc,
	isDemo: () => state.doc.id.startsWith('fixture:'),
	openingProjectId: () => (state.opening ? state.doc.id : ''),
	shared: state.shared,
	sharedPreviews: state.sharedPreviews,
	store: state.store,
	addShared: state.addShared,
	previewShared: state.previewShared,
	refreshShared: state.refreshShared
}));
vi.mock('../../src/studio/automation/activity.ts', () => ({ ready: async () => {} }));
vi.mock('../../src/studio/wardrobeVisibility.svelte.ts', () => ({
	sharedItemsHidden: () => state.hidden
}));

const signal = () => new AbortController().signal;
const candidateId = (entry: SharedItem) => sharedCandidateId(entry);

function shared(
	id: string,
	fit: SharedItem['fit'],
	overrides: Partial<SharedItem> & { slot?: string } = {}
): SharedItem {
	const { slot = 'head', ...rest } = overrides;
	return {
		sourceId: 'rig-source',
		sourceName: 'Source character',
		source: {} as SharedItem['source'],
		savedAt: '2026-12-01T00:00:00.000Z',
		item: { id, name: `Item ${id}`, slot } as SharedItem['item'],
		variants: {},
		at: '2026-12-01T00:00:00.000Z',
		fit,
		cells: ['walk/south/0'],
		...(fit === 'unfitted' ? { notes: [{ how: 'similar', anim: 'walk', from: 'idle' }] } : {}),
		...rest
	} as SharedItem;
}

beforeEach(() => {
	state.doc.id = 'rig-open';
	state.opening = false;
	state.hidden = false;
	state.shared.adding = '';
	state.sharedPreviews.slots = {};
	state.refreshShared.mockReset();
	state.previewShared.mockReset();
	state.addShared.mockReset();
	state.previewShared.mockImplementation(async (entry: SharedItem) => {
		state.sharedPreviews.slots[entry.item.slot] = { entry, copy: {} };
	});
});

test('lists free candidates with their fit and leaves out items that need a new one', async () => {
	const copy = shared('hat', 'copy');
	const refit = shared('cape', 'refit', { slot: 'body' });
	const unfitted = shared('boots', 'unfitted');
	const remake = shared('sword', 'remake', { slot: 'off_hand' });
	state.refreshShared.mockResolvedValue([copy, refit, unfitted, remake]);

	const result = await sharedWardrobeTools.list_shared_items({ characterId: 'rig-open' }, signal());
	expect(result.data).toMatchObject({
		characterId: 'rig-open',
		unavailable: 1,
		total: 3,
		offset: 0,
		limit: 20,
		nextOffset: null,
		candidates: [
			{
				candidateId: await candidateId(copy),
				item: { id: 'hat', name: 'Item hat', slot: 'head' },
				source: { id: 'rig-source', name: 'Source character' },
				fit: 'copy',
				cells: 1,
				approximate: false,
				needsCheck: false,
				previewing: false
			},
			{ candidateId: await candidateId(refit), fit: 'refit', needsCheck: true },
			{
				candidateId: await candidateId(unfitted),
				fit: 'unfitted',
				approximate: true,
				needsCheck: true
			}
		],
		previews: []
	});

	const filtered = await sharedWardrobeTools.list_shared_items(
		{ characterId: 'rig-open', slot: 'body' },
		signal()
	);
	expect(filtered.data).toMatchObject({
		candidates: [{ candidateId: await candidateId(refit) }],
		total: 1,
		unavailable: 1
	});
});

test('pages candidates by offset and limit with a bounded page', async () => {
	const items = Array.from({ length: 25 }, (_, i) => shared(`item-${i}`, 'copy'));
	state.refreshShared.mockResolvedValue(items);

	const first = await sharedWardrobeTools.list_shared_items({}, signal());
	expect(first.data).toMatchObject({ total: 25, offset: 0, limit: 20, nextOffset: 20 });
	expect((first.data as unknown as { candidates: unknown[] }).candidates).toHaveLength(20);

	const second = await sharedWardrobeTools.list_shared_items({ offset: 20 }, signal());
	expect(second.data).toMatchObject({ total: 25, offset: 20, limit: 20, nextOffset: null });
	const secondPage = (second.data as unknown as { candidates: { candidateId: string }[] })
		.candidates;
	expect(secondPage).toHaveLength(5);
	expect(secondPage[0].candidateId).toBe(await candidateId(items[20]));

	const middle = await sharedWardrobeTools.list_shared_items({ offset: 5, limit: 3 }, signal());
	expect(middle.data).toMatchObject({ total: 25, offset: 5, limit: 3, nextOffset: 8 });
	expect(middle.data).toMatchObject({
		candidates: [
			{ candidateId: await candidateId(items[5]) },
			{ candidateId: await candidateId(items[6]) },
			{ candidateId: await candidateId(items[7]) }
		]
	});

	const beyond = await sharedWardrobeTools.list_shared_items({ offset: 40 }, signal());
	expect(beyond.data).toMatchObject({
		total: 25,
		offset: 40,
		nextOffset: null,
		candidates: []
	});

	for (const bad of [{ offset: -1 }, { offset: 1.5 }, { limit: 0 }, { limit: 31 }])
		await expect(sharedWardrobeTools.list_shared_items(bad, signal())).rejects.toMatchObject({
			code: 'invalid'
		});
});

test('lists the active preview and refuses another character or an unknown slot', async () => {
	const hat = shared('hat', 'copy');
	state.refreshShared.mockResolvedValue([hat]);
	state.sharedPreviews.slots.head = { entry: hat, copy: {} };

	const result = await sharedWardrobeTools.list_shared_items({}, signal());
	expect(result.data).toMatchObject({
		characterId: 'rig-open',
		candidates: [{ candidateId: await candidateId(hat), previewing: true }],
		previews: [{ slot: 'head', candidateId: await candidateId(hat) }]
	});

	await expect(
		sharedWardrobeTools.list_shared_items({ characterId: 'rig-other' }, signal())
	).rejects.toMatchObject({ code: 'invalid' });
	await expect(
		sharedWardrobeTools.list_shared_items({ slot: 'missing' }, signal())
	).rejects.toMatchObject({ code: 'not_found' });
});

test('reports an unreadable wardrobe instead of an empty list', async () => {
	state.refreshShared.mockResolvedValue(undefined);
	await expect(sharedWardrobeTools.list_shared_items({}, signal())).rejects.toMatchObject({
		code: 'failed'
	});
});

test('previews exactly the listed candidate without keeping it', async () => {
	const hat = shared('hat', 'copy');
	const cape = shared('cape', 'refit', { slot: 'body' });
	state.refreshShared.mockResolvedValue([hat, cape]);

	const id = await candidateId(hat);
	const result = await sharedWardrobeTools.preview_shared_item(
		{ characterId: 'rig-open', candidateId: id },
		signal()
	);
	expect(state.previewShared).toHaveBeenCalledOnce();
	expect(state.previewShared).toHaveBeenCalledWith(hat);
	expect(state.addShared).not.toHaveBeenCalled();
	expect(state.sharedPreviews.slots.head.entry).toBe(hat);
	expect(result.data).toMatchObject({
		candidateId: id,
		item: { id: 'hat' },
		fit: 'copy',
		previewOnly: true,
		previewing: true
	});
});

test('preview refuses a candidate with no free fit and never previews a different one', async () => {
	const remake = shared('sword', 'remake', { slot: 'off_hand' });
	state.refreshShared.mockResolvedValue([remake]);

	await expect(
		sharedWardrobeTools.preview_shared_item(
			{ characterId: 'rig-open', candidateId: await candidateId(remake) },
			signal()
		)
	).rejects.toMatchObject({ code: 'unsupported' });
	expect(state.previewShared).not.toHaveBeenCalled();

	await expect(
		sharedWardrobeTools.preview_shared_item(
			{ characterId: 'rig-open', candidateId: 'rev:missing' },
			signal()
		)
	).rejects.toMatchObject({ code: 'not_found' });
	expect(state.previewShared).not.toHaveBeenCalled();
});

test('preview requires the guarded character and surfaces a hidden or occupied wardrobe', async () => {
	const hat = shared('hat', 'copy');
	state.refreshShared.mockResolvedValue([hat]);
	const args = { characterId: 'rig-open', candidateId: await candidateId(hat) };

	await expect(
		sharedWardrobeTools.preview_shared_item({ ...args, characterId: 'rig-other' }, signal())
	).rejects.toMatchObject({ code: 'invalid' });
	expect(state.previewShared).not.toHaveBeenCalled();

	state.hidden = true;
	await expect(sharedWardrobeTools.preview_shared_item(args, signal())).rejects.toMatchObject({
		code: 'needs_user'
	});
	expect(state.previewShared).not.toHaveBeenCalled();

	state.hidden = false;
	state.shared.adding = await candidateId(hat);
	await expect(sharedWardrobeTools.preview_shared_item(args, signal())).rejects.toMatchObject({
		code: 'busy'
	});
	expect(state.previewShared).not.toHaveBeenCalled();
});

test('preview reports when the Studio did not apply the exact candidate', async () => {
	const hat = shared('hat', 'copy');
	state.refreshShared.mockResolvedValue([hat]);
	state.previewShared.mockResolvedValue(undefined);

	await expect(
		sharedWardrobeTools.preview_shared_item(
			{ characterId: 'rig-open', candidateId: await candidateId(hat) },
			signal()
		)
	).rejects.toMatchObject({ code: 'failed' });
});

test('refuses to preview or keep on the demo instead of quietly making a copy', async () => {
	const hat = shared('hat', 'copy');
	state.doc.id = 'fixture:s2';
	state.refreshShared.mockResolvedValue([hat]);
	const args = { characterId: 'fixture:s2', candidateId: await candidateId(hat) };

	await expect(sharedWardrobeTools.preview_shared_item(args, signal())).rejects.toMatchObject({
		code: 'needs_user'
	});
	await expect(sharedWardrobeTools.keep_shared_item(args, signal())).rejects.toMatchObject({
		code: 'needs_user'
	});
	expect(state.previewShared).not.toHaveBeenCalled();
	expect(state.addShared).not.toHaveBeenCalled();
});

test('keeps only the candidate that is currently previewed', async () => {
	const hat = shared('hat', 'copy');
	const cape = shared('cape', 'refit', { slot: 'body' });
	state.refreshShared.mockResolvedValue([hat, cape]);
	const id = await candidateId(hat);

	await expect(
		sharedWardrobeTools.keep_shared_item({ characterId: 'rig-open', candidateId: id }, signal())
	).rejects.toMatchObject({ code: 'invalid' });
	expect(state.addShared).not.toHaveBeenCalled();

	state.sharedPreviews.slots.head = { entry: cape, copy: {} };
	await expect(
		sharedWardrobeTools.keep_shared_item({ characterId: 'rig-open', candidateId: id }, signal())
	).rejects.toThrow('not the previewed candidate');
	expect(state.addShared).not.toHaveBeenCalled();
});

test('keeps the exact reviewed candidate as a free item', async () => {
	const hat = shared('hat', 'copy');
	state.refreshShared.mockResolvedValue([hat]);
	state.sharedPreviews.slots.head = { entry: hat, copy: {} };
	state.addShared.mockImplementation(async (entry: SharedItem) => ({
		id: 'gear-1',
		name: entry.item.name,
		slot: entry.item.slot
	}));
	const id = await candidateId(hat);

	const result = await sharedWardrobeTools.keep_shared_item(
		{ characterId: 'rig-open', candidateId: id },
		signal()
	);
	expect(state.addShared).toHaveBeenCalledOnce();
	expect(state.addShared).toHaveBeenCalledWith(hat, expect.any(Function));
	expect(result.data).toEqual({
		characterId: 'rig-open',
		candidateId: id,
		item: { id: 'gear-1', name: 'Item hat', slot: 'head' },
		source: { id: 'rig-source', name: 'Source character' },
		fit: 'copy',
		kept: true
	});
});

test('keeps a re-fit or worn-as-drawn item only when that fit is acknowledged', async () => {
	const refit = shared('cape', 'refit', { slot: 'body' });
	state.refreshShared.mockResolvedValue([refit]);
	state.sharedPreviews.slots.body = { entry: refit, copy: {} };
	state.addShared.mockImplementation(async (entry: SharedItem) => ({
		id: 'gear-1',
		name: entry.item.name,
		slot: entry.item.slot
	}));
	const id = await candidateId(refit);

	await expect(
		sharedWardrobeTools.keep_shared_item({ characterId: 'rig-open', candidateId: id }, signal())
	).rejects.toMatchObject({ code: 'needs_user' });
	await expect(
		sharedWardrobeTools.keep_shared_item(
			{ characterId: 'rig-open', candidateId: id, acknowledgeFit: 'unfitted' },
			signal()
		)
	).rejects.toMatchObject({ code: 'needs_user' });
	expect(state.addShared).not.toHaveBeenCalled();

	const kept = await sharedWardrobeTools.keep_shared_item(
		{ characterId: 'rig-open', candidateId: id, acknowledgeFit: 'refit' },
		signal()
	);
	expect(state.addShared).toHaveBeenCalledWith(refit, expect.any(Function));
	expect(kept.data).toMatchObject({ fit: 'refit', kept: true });

	const unfitted = shared('boots', 'unfitted');
	state.refreshShared.mockResolvedValue([unfitted]);
	state.sharedPreviews.slots.head = { entry: unfitted, copy: {} };
	const unfittedId = await candidateId(unfitted);
	await expect(
		sharedWardrobeTools.keep_shared_item(
			{ characterId: 'rig-open', candidateId: unfittedId, acknowledgeFit: 'refit' },
			signal()
		)
	).rejects.toMatchObject({ code: 'needs_user' });
	expect(state.addShared).toHaveBeenCalledOnce();

	await expect(
		sharedWardrobeTools.keep_shared_item(
			{ characterId: 'rig-open', candidateId: unfittedId, acknowledgeFit: 'unfitted' },
			signal()
		)
	).resolves.toMatchObject({ data: { fit: 'unfitted', kept: true } });
	expect(state.addShared).toHaveBeenCalledTimes(2);
});

test('a changed artwork revision invalidates the listed candidate id', async () => {
	const before = shared('hat', 'copy');
	const after = shared('hat', 'copy', {
		savedAt: '2026-12-02T00:00:00.000Z',
		item: { ...before.item, provenance: [] }
	});
	const beforeId = await candidateId(before);
	const afterId = await candidateId(after);
	expect(afterId).not.toBe(beforeId);

	state.refreshShared.mockResolvedValue([after]);
	await expect(
		sharedWardrobeTools.preview_shared_item(
			{ characterId: 'rig-open', candidateId: beforeId },
			signal()
		)
	).rejects.toMatchObject({ code: 'not_found' });
	expect(state.previewShared).not.toHaveBeenCalled();

	const result = await sharedWardrobeTools.preview_shared_item(
		{ characterId: 'rig-open', candidateId: afterId },
		signal()
	);
	expect(result.data).toMatchObject({ candidateId: afterId, item: { id: 'hat' } });
});

test('keeping compares the active preview revision, not just the item id', async () => {
	const before = shared('hat', 'copy');
	const after = shared('hat', 'copy', { savedAt: '2026-12-02T00:00:00.000Z' });
	const afterId = await candidateId(after);
	state.refreshShared.mockResolvedValue([after]);
	state.sharedPreviews.slots.head = { entry: before, copy: {} };

	await expect(
		sharedWardrobeTools.keep_shared_item(
			{ characterId: 'rig-open', candidateId: afterId },
			signal()
		)
	).rejects.toThrow('not the previewed candidate');
	expect(state.addShared).not.toHaveBeenCalled();
});

test('preview reports when the Studio applied a different artwork revision', async () => {
	const before = shared('hat', 'copy');
	const after = shared('hat', 'copy', { savedAt: '2026-12-02T00:00:00.000Z' });
	state.refreshShared.mockResolvedValue([after]);
	state.previewShared.mockImplementation(async () => {
		state.sharedPreviews.slots.head = { entry: before, copy: {} };
	});

	await expect(
		sharedWardrobeTools.preview_shared_item(
			{ characterId: 'rig-open', candidateId: await candidateId(after) },
			signal()
		)
	).rejects.toMatchObject({ code: 'failed' });
});

test('keeps nothing when the free path vanished or the Studio could not add the item', async () => {
	const remake = shared('sword', 'remake', { slot: 'off_hand' });
	state.refreshShared.mockResolvedValue([remake]);
	await expect(
		sharedWardrobeTools.keep_shared_item(
			{ characterId: 'rig-open', candidateId: await candidateId(remake) },
			signal()
		)
	).rejects.toMatchObject({ code: 'unsupported' });
	expect(state.addShared).not.toHaveBeenCalled();

	const hat = shared('hat', 'copy');
	state.refreshShared.mockResolvedValue([hat]);
	state.sharedPreviews.slots.head = { entry: hat, copy: {} };
	state.addShared.mockResolvedValue(undefined);
	await expect(
		sharedWardrobeTools.keep_shared_item(
			{ characterId: 'rig-open', candidateId: await candidateId(hat) },
			signal()
		)
	).rejects.toMatchObject({ code: 'failed' });
});
