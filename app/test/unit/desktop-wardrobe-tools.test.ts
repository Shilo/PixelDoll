import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { demoFixture } from './demo-fixture.ts';
import { FOLLOW_JOINTS } from '../../src/lib/compose/follow.ts';
import { LocalizedError } from '../../src/lib/message.ts';
import type { Item, Project } from '../../src/lib/store/manifest.ts';
import * as db from '../../src/lib/store/db.ts';
import catalog from '../../src/studio/automation/catalog.json';
import { studioOnlyFor } from '../../src/studio/automation/studioOnly.ts';
import { callTool } from '../../src/studio/automation/tools.ts';
import { promptSuggestionDefaults } from '../../src/studio/promptSuggestionDefaults.ts';
import { BEHAVIORS, ICON_CHOICES, layerRuleChoices } from '../../src/studio/slots.ts';

const studio = vi.hoisted(() => {
	const doc = {
		id: 'rig-dress',
		rev: 0,
		error: '',
		variants: {} as Record<string, string>,
		items: {} as Record<string, string | null>,
		drafts: {} as Record<string, string>,
		undo: [] as unknown[],
		redo: [] as unknown[]
	};
	const view = { project: null as Project | null, items: {} as Record<string, string> };
	const item = (id: string) => view.project!.manifest.items.find((it) => it.id === id)!;
	return {
		doc,
		view,
		moving: { spec: null as object | null, done: false, error: '', projectId: '' },
		settingUp: { spec: null as object | null, done: false, error: '' },
		shared: { adding: '' },
		toggleHide: vi.fn((itemId: string, slot: string) => {
			const it = item(itemId);
			const hides = it.hides ?? [];
			it.hides = hides.includes(slot) ? hides.filter((s) => s !== slot) : [...hides, slot];
		}),
		toggleUntuck: vi.fn((itemId: string, slot: string) => {
			const it = item(itemId);
			const untucks = it.untucks ?? [];
			it.untucks = untucks.includes(slot) ? untucks.filter((s) => s !== slot) : [...untucks, slot];
		}),
		setKeepInHand: vi.fn((itemId: string, on: boolean) => {
			if (on) item(itemId).keepInHand = true;
			else delete item(itemId).keepInHand;
		}),
		fns: {
			moveItemToSlot: vi.fn(),
			itemSlotTargets: vi.fn(),
			randomize: vi.fn(),
			randomizeGroup: vi.fn(),
			randomizeColors: vi.fn(),
			groupRandomChoices: vi.fn(),
			matchItemPalette: vi.fn(),
			matchStateColors: vi.fn(),
			restoreFromDesign: vi.fn(),
			copyFromSource: vi.fn(),
			acceptItemIssues: vi.fn(),
			addSlot: vi.fn(),
			saveSlotSettings: vi.fn(),
			showSlot: vi.fn(),
			showSlotAt: vi.fn(),
			hideSlot: vi.fn(),
			moveSlot: vi.fn(),
			deleteSlot: vi.fn(),
			resetColors: vi.fn(),
			resetLayer: vi.fn(),
			renameOutfit: vi.fn(),
			saveDescription: vi.fn(),
			saveIdentity: vi.fn(),
			prepareWorkspaceExport: vi.fn()
		}
	};
});
const { doc, view, fns } = studio;
const sync = vi.hoisted(() => ({
	connected: false,
	provider: 'google' as string,
	confirm: vi.fn(async (..._args: unknown[]) => {})
}));
vi.mock('../../src/lib/sync/client.ts', () => ({
	start: async () => {},
	cloudSync: {
		subscribe(run: (state: object) => void) {
			run({ provider: sync.provider });
			return () => {};
		}
	}
}));
vi.mock('../../src/lib/sync/connection.ts', async (original) => ({
	...(await original<object>()),
	connectedHint: () => sync.connected
}));
vi.mock('../../src/studio/automation/paid/approval.ts', async (original) => ({
	...(await original<object>()),
	confirmIrreversible: sync.confirm
}));
const queueRole = vi.hoisted(() => ({ role: 'leader' as string }));
const itemRun = vi.hoisted(() => ({
	itemPaletteRepairPlan: vi.fn(),
	gapMoves: vi.fn(() => ['walk']),
	keepWithoutRefusal: vi.fn()
}));

vi.mock('../../src/lib/app.svelte.ts', () => ({ app: {} }));
vi.mock('whisper-i18n/svelte', () => ({ t: (key: string) => key, formatNumber: String }));
vi.mock('../../src/studio/experience/state.svelte.ts', () => ({
	experience: { liveRoles: {}, liveLayering: {} }
}));
vi.mock('../../src/lib/items/run.ts', () => itemRun);
const stowLook = vi.hoisted(() => ({
	stowBusy: vi.fn(() => false),
	takeOffStowedLook: vi.fn(async (_characterId: string, _itemId: string) => true)
}));
vi.mock('../../src/studio/stowLook.svelte.ts', () => stowLook);
vi.mock('../../src/studio/download.svelte.ts', () => ({}));
vi.mock('../../src/studio/automation/paid/index.ts', () => ({}));
vi.mock('../../src/lib/pixellab/queue.ts', () => ({
	queue: {
		get role() {
			return queueRole.role;
		},
		snapshot: () => ({ jobs: [] })
	}
}));
vi.mock('../../src/studio/mountLink.svelte.ts', () => ({
	loadedMount: async () => ({ kind: 'none' })
}));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	DEMO: 'fixture:s2',
	doc: studio.doc,
	view: studio.view,
	store: {
		get project() {
			return studio.view.project;
		},
		results: {},
		projects: []
	},
	gens: [],
	moving: studio.moving,
	settingUp: studio.settingUp,
	shared: studio.shared,
	historyBusy: () => false,
	itemHiders: () => [],
	openingProjectId: () => '',
	paidStudioReady: () => true,
	readCharacterForExport: () => ({ project: studio.view.project }),
	toast: vi.fn(),
	toggleHide: studio.toggleHide,
	toggleUntuck: studio.toggleUntuck,
	setKeepInHand: studio.setKeepInHand,
	...studio.fns
}));

beforeEach(async () => {
	vi.clearAllMocks();
	view.project = await demoFixture();
	view.items = { body: view.project.manifest.rig.baseItem, head: 'helmet_steel' };
	doc.id = 'rig-dress';
	doc.items = { ...view.items };
	doc.variants = {};
	studio.moving.spec = null;
	studio.shared.adding = '';
	queueRole.role = 'leader';
	const storage = new Map<string, string>();
	vi.stubGlobal('localStorage', {
		getItem: (key: string) => storage.get(key) ?? null,
		setItem: (key: string, value: string) => storage.set(key, value)
	});
	vi.spyOn(db, 'get').mockResolvedValue({
		id: doc.id,
		manifest: view.project.manifest,
		character: { id: '', looks: 'A knight in steel' }
	});
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const signal = new AbortController().signal;
const characterId = 'rig-dress';
const itemOf = (id: string) => view.project!.manifest.items.find((it) => it.id === id) as Item;

test('the edit_slot and suggestion list enums match the choices Studio offers', () => {
	const props = catalog.find(({ name }) => name === 'edit_slot')!.inputSchema.properties as Record<
		string,
		{ enum?: string[] }
	>;
	expect(props.worksLike.enum).toEqual(BEHAVIORS.map(({ profile }) => profile));
	expect(props.icon.enum).toEqual([...ICON_CHOICES]);
	expect(props.followJoint.enum).toEqual([...FOLLOW_JOINTS]);
	const { list } = catalog.find(({ name }) => name === 'edit_or_delete_prompt_suggestions')!
		.inputSchema.properties as Record<string, { enum?: string[] }>;
	expect([...list.enum!].sort()).toEqual(Object.keys(promptSuggestionDefaults).sort());
	expect(studioOnlyFor().join(' ')).not.toContain('Wardrobe organization');
});

test('layer rule choices leave out the item’s own slot and the other hand, and tucks follow hides', () => {
	const m = view.project!.manifest;
	expect(layerRuleChoices(m, itemOf('helmet_steel'))).toEqual({
		hide: ['torso_inner', 'back', 'hair', 'main_hand'],
		untuck: ['hair']
	});
	expect(layerRuleChoices(m, { ...itemOf('helmet_steel'), hides: ['hair'] }).untuck).toEqual([]);
});

test('edit_item sets layer rules to exact values and checks them all before changing any', async () => {
	const edit = (extra: object) =>
		callTool('edit_item', { characterId, itemId: 'helmet_steel', ...extra }, signal);
	await expect(edit({ hides: { hair: true }, untuck: { hair: true } })).rejects.toMatchObject({
		code: 'invalid',
		message: expect.stringContaining('hidden by this item')
	});
	await expect(edit({ hides: { body: true } })).rejects.toMatchObject({ code: 'not_found' });
	await expect(edit({ hides: { hair: true }, slot: 'back' })).rejects.toMatchObject({
		code: 'invalid'
	});
	expect(studio.toggleHide).not.toHaveBeenCalled();

	await expect(edit({ hides: { hair: true, back: false } })).resolves.toMatchObject({
		data: { hides: ['hair'], changed: ['hides.hair'] }
	});
	// Repeating the same value changes nothing: a set, not a toggle.
	await expect(edit({ hides: { hair: true } })).resolves.toMatchObject({ data: { changed: [] } });
	expect(studio.toggleHide).toHaveBeenCalledTimes(1);
	await edit({ hides: { hair: false } });
	await expect(edit({ untuck: { hair: true } })).resolves.toMatchObject({
		data: { untucks: ['hair'], changed: ['untuck.hair'] }
	});
	expect(studio.toggleUntuck).toHaveBeenCalledWith('helmet_steel', 'hair');
});

test('edit_item moves an item only to a slot Studio offers and surfaces a refused move', async () => {
	const move = (slot: string) =>
		callTool('edit_item', { characterId, itemId: 'cape_red', slot }, signal);
	fns.itemSlotTargets.mockReturnValue([{ key: 'back' }, { key: 'torso_inner' }]);
	await expect(move('hair')).rejects.toMatchObject({
		code: 'not_found',
		message: expect.stringContaining('back, torso_inner')
	});
	fns.moveItemToSlot.mockRejectedValueOnce(
		new LocalizedError('Finish or discard the related generation.', 'wardrobe.itemMoveBusy')
	);
	await expect(move('torso_inner')).rejects.toMatchObject({ code: 'busy' });
	fns.moveItemToSlot.mockResolvedValueOnce(true);
	await expect(move('torso_inner')).resolves.toMatchObject({ data: { changed: ['slot'] } });
	expect(fns.moveItemToSlot).toHaveBeenLastCalledWith('cape_red', 'torso_inner', {
		rethrow: true
	});
	fns.itemSlotTargets.mockReturnValue([]);
	await expect(move('torso_inner')).rejects.toMatchObject({ code: 'unsupported' });
});

test('favorites and layer rules show in inspect_character, with category settings and the description', async () => {
	await callTool('edit_item', { characterId, itemId: 'cape_red', favorite: true }, signal);
	itemOf('helmet_steel').hides = ['hair'];
	const summary = await callTool('inspect_character', { characterId, detail: 'full' }, signal);
	expect(summary.data).toMatchObject({ description: 'A knight in steel' });
	const items = await callTool('inspect_character', { characterId, section: 'items' }, signal);
	// A section page carries only its rows; the summary holds the header.
	expect(items.data).not.toHaveProperty('description');
	expect(items.data).toMatchObject({
		items: expect.arrayContaining([
			expect.objectContaining({ id: 'cape_red', favorite: true }),
			expect.objectContaining({ id: 'helmet_steel', hides: ['hair'] })
		])
	});
	// Absent means default: no rules and not a favorite.
	const rows = (items.data as { items: Record<string, unknown>[] }).items;
	expect(rows.find(({ id }) => id === 'cape_red')).not.toHaveProperty('hides');
	expect(rows.find(({ id }) => id === 'helmet_steel')).not.toHaveProperty('favorite');
	const cats = await callTool('inspect_character', { characterId, section: 'categories' }, signal);
	expect(cats.data).toMatchObject({
		categories: expect.arrayContaining([
			expect.objectContaining({
				slot: 'main_hand',
				custom: false,
				worksLike: 'main_hand',
				hand: 'right',
				followJoint: 'hand_r'
			})
		])
	});
});

test('edit_slot runs Studio’s category actions and turns its quiet refusals into errors', async () => {
	const slot = (args: object) => callTool('edit_slot', { characterId, ...args }, signal);
	await expect(slot({ action: 'move', slot: 'back' })).rejects.toThrow('move needs position');
	await expect(slot({ action: 'edit', slot: 'back', name: 'Capes' })).rejects.toMatchObject({
		code: 'unsupported'
	});
	fns.hideSlot.mockResolvedValueOnce('Back holds items, so it cannot be hidden.');
	await expect(slot({ action: 'hide', slot: 'back' })).rejects.toMatchObject({
		code: 'not_ready',
		message: 'Back holds items, so it cannot be hidden.'
	});

	const m = view.project!.manifest;
	fns.addSlot.mockImplementation(() => {
		m.slots.push({ id: 'trinket', label: 'Trinket', z: 50, class: 'worn', anchor: 'neck' });
		return 'trinket';
	});
	await expect(slot({ action: 'add', name: 'Trinket', icon: 'gem' })).resolves.toMatchObject({
		data: { slot: 'trinket', custom: true, changed: true }
	});
	expect(fns.addSlot).toHaveBeenLastCalledWith({ label: 'Trinket', icon: 'gem' });
	fns.saveSlotSettings.mockResolvedValueOnce('');
	await slot({ action: 'edit', slot: 'trinket', hint: 'small charms' });
	expect(fns.saveSlotSettings).toHaveBeenCalledWith('trinket', {
		label: 'Trinket',
		profile: 'accessory',
		icon: 'accessory',
		joint: 'neck',
		hint: 'small charms'
	});
	await expect(slot({ action: 'edit', slot: 'trinket', hand: 'left' })).rejects.toThrow(
		'Only a held category'
	);

	m.items.push({ ...itemOf('cape_red'), id: 'charm', slot: 'trinket' });
	await expect(slot({ action: 'trash', slot: 'trinket' })).rejects.toThrow('itemCount 1');
	expect(fns.deleteSlot).not.toHaveBeenCalled();
	// Under a team library its items leave everyone's library, so the user approves it in PixelDoll first.
	sync.connected = true;
	sync.provider = 'github';
	sync.confirm.mockRejectedValueOnce(Object.assign(new Error('Declined'), { code: 'needs_user' }));
	await expect(slot({ action: 'trash', slot: 'trinket', itemCount: 1 })).rejects.toMatchObject({
		code: 'needs_user'
	});
	expect(sync.confirm).toHaveBeenCalledWith(
		{ key: 'desktop.trashPurpose.synced', vars: { names: `“${itemOf('cape_red').name}”` } },
		undefined,
		expect.any(AbortSignal),
		'recoverable'
	);
	expect(fns.deleteSlot).not.toHaveBeenCalled();
	// A personal Cloud Sync reaches only the user's own devices, and Trash keeps it recoverable.
	sync.provider = 'google';
	sync.confirm.mockClear();
	fns.deleteSlot.mockResolvedValueOnce('');
	await expect(slot({ action: 'trash', slot: 'trinket', itemCount: 1 })).resolves.toMatchObject({
		data: { movedToTrash: true }
	});
	expect(sync.confirm).not.toHaveBeenCalled();
	fns.deleteSlot.mockClear();
	sync.connected = false;
	fns.deleteSlot.mockResolvedValueOnce('');
	await expect(slot({ action: 'trash', slot: 'trinket', itemCount: 1 })).resolves.toMatchObject({
		data: { movedToTrash: true, itemsToTrash: 1 }
	});
	expect(fns.deleteSlot).toHaveBeenCalledWith('trinket', 1);
});

test('match_colors matches a State or an item view and reports Studio failures', async () => {
	const m = view.project!.manifest;
	await expect(callTool('match_colors', { characterId, clipId: 'walk' }, signal)).rejects.toThrow(
		'give a State'
	);
	m.rig.animations.find(({ id }) => id === 'walk')!.kind = 'state';
	fns.matchStateColors.mockResolvedValueOnce(false);
	await expect(
		callTool('match_colors', { characterId, clipId: 'walk' }, signal)
	).resolves.toMatchObject({ data: { changed: false } });
	expect(fns.matchStateColors).toHaveBeenCalledWith('walk', 'walk', { rethrow: true });

	const item = { characterId, clipId: 'walk', itemId: 'cape_red' };
	await expect(callTool('match_colors', { ...item, direction: 'west' }, signal)).rejects.toThrow(
		'Mirrored ones follow'
	);
	studio.moving.spec = {};
	await expect(
		callTool('match_colors', { ...item, direction: 'east' }, signal)
	).rejects.toMatchObject({ code: 'busy' });
	studio.moving.spec = null;
	itemRun.itemPaletteRepairPlan.mockRejectedValueOnce(
		new Error('No eligible colors need matching in this view.')
	);
	await expect(
		callTool('match_colors', { ...item, direction: 'east' }, signal)
	).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('No eligible') });
	const plan = { changedPixels: 12, changedFrames: [0, 2] };
	itemRun.itemPaletteRepairPlan.mockResolvedValueOnce(plan);
	await expect(
		callTool('match_colors', { ...item, direction: 'east' }, signal)
	).resolves.toMatchObject({
		data: { mirrored: ['west'], changedPixels: 12, changedFrames: [0, 2], changed: true }
	});
	expect(fns.matchItemPalette).toHaveBeenCalledWith(characterId, 'cape_red', 'walk', 'east', plan);
});

test('restore_item_views uses the design or the source item and surfaces failures', async () => {
	const restore = (from: string) =>
		callTool('restore_item_views', { characterId, itemId: 'cape_red', from }, signal);
	await expect(restore('source')).rejects.toThrow('Use from design');
	fns.restoreFromDesign.mockRejectedValueOnce(
		new LocalizedError('The design is gone.', 'state.restoreFailed')
	);
	await expect(restore('design')).rejects.toMatchObject({ message: 'The design is gone.' });
	fns.restoreFromDesign.mockResolvedValueOnce(['walk/south']);
	await expect(restore('design')).resolves.toMatchObject({
		data: { restoredViews: ['walk/south'], changed: true }
	});
	expect(fns.restoreFromDesign).toHaveBeenLastCalledWith('cape_red', { rethrow: true });
	itemOf('cape_red').copiedFrom = { id: 'rig-a', name: 'A' };
	fns.copyFromSource.mockResolvedValueOnce(0);
	await expect(restore('source')).resolves.toMatchObject({
		data: { copiedFrames: 0, changed: false }
	});
	studio.shared.adding = 'other';
	await expect(restore('source')).rejects.toMatchObject({ code: 'busy' });
});

test('accept_item_issues accepts only items with checks to accept, when no work holds them', async () => {
	const accept = (extra: object = {}) =>
		callTool('accept_item_issues', { characterId, itemId: 'cape_red', ...extra }, signal);
	await expect(accept()).rejects.toThrow('no check results');
	const cape = itemOf('cape_red');
	cape.qa = { ...cape.qa!, status: 'warn' };
	queueRole.role = 'follower';
	await expect(accept()).rejects.toMatchObject({ code: 'busy' });
	queueRole.role = 'leader';
	itemRun.keepWithoutRefusal.mockReturnValueOnce(new Error('It is designed from walk.'));
	await expect(accept({ withoutMissingMoves: true })).rejects.toThrow('designed from walk');
	await expect(accept({ withoutMissingMoves: true })).resolves.toMatchObject({
		data: { accepted: true, keptWithout: ['walk'] }
	});
	expect(fns.acceptItemIssues).toHaveBeenCalledWith(characterId, 'cape_red', cape, ['walk']);
});

test('randomize_look picks a slot, the whole look or only colors', async () => {
	const random = (extra: object) => callTool('randomize_look', { characterId, ...extra }, signal);
	await expect(random({ items: false })).rejects.toThrow('items or colors');
	fns.groupRandomChoices.mockReturnValueOnce([]);
	await expect(random({ slot: 'head' })).rejects.toMatchObject({ code: 'not_ready' });
	fns.groupRandomChoices.mockReturnValueOnce([itemOf('hat_wizard')]);
	await random({ slot: 'head', colors: true });
	expect(fns.randomizeGroup).toHaveBeenCalledWith('head', true);
	await random({});
	expect(fns.randomize).toHaveBeenCalledWith(false);
	await expect(random({ items: false, colors: true, slot: 'back' })).rejects.toThrow('has colors');
	view.project!.manifest.materials.push({
		id: 'helmet_steel.metal',
		label: 'Metal',
		ramp: [],
		variants: {},
		owner: 'helmet_steel'
	});
	await random({ items: false, colors: true, slot: 'head' });
	expect(fns.randomizeColors).toHaveBeenCalledWith(['helmet_steel'], {
		key: 'colorSections.randomLowerColors',
		vars: { lower: 'Steel helmet' }
	});
});

test('set_color reset, layer order reset and outfit or description identity edits use Studio’s steps', async () => {
	const m = view.project!.manifest;
	m.materials.push({ id: 'cape.cloth', label: 'Cloth', ramp: [], variants: {}, owner: 'cape_red' });
	doc.variants = { 'cape.cloth': 'crimson', other: 'gold' };
	await expect(
		callTool('set_color', { characterId, reset: true, material: 'cape.cloth' }, signal)
	).rejects.toMatchObject({ code: 'invalid' });
	await expect(
		callTool('set_color', { characterId, reset: true, itemId: 'cape_red' }, signal)
	).resolves.toMatchObject({ data: { reset: ['cape.cloth'], changed: true } });
	expect(fns.resetColors).toHaveBeenCalledWith(['cape.cloth'], expect.anything());
	await expect(callTool('set_color', { characterId }, signal)).rejects.toThrow('Give material');

	const layer = {
		characterId,
		itemId: 'helmet_steel',
		clipId: 'walk',
		direction: 'south',
		step: 'reset'
	};
	await expect(callTool('adjust_item_layer_order', layer, signal)).resolves.toMatchObject({
		data: { step: 'reset', changed: false }
	});
	m.slots.find(({ id }) => id === 'head')!.zOverrides = [{ layer: 'fg', z: 99, dir: 'south' }];
	await expect(callTool('adjust_item_layer_order', layer, signal)).resolves.toMatchObject({
		data: { changed: true }
	});
	expect(fns.resetLayer).toHaveBeenCalledWith('helmet_steel', expect.any(Array));

	const outfit = m.presets[0];
	await expect(
		callTool('edit_identity', { characterId, outfitId: 'missing', name: 'X' }, signal)
	).rejects.toMatchObject({ code: 'not_found' });
	await expect(
		callTool('edit_identity', { characterId, outfitId: outfit.id, name: outfit.name }, signal)
	).resolves.toMatchObject({ data: { changed: false } });
	expect(fns.renameOutfit).not.toHaveBeenCalled();
	await callTool('edit_identity', { characterId, outfitId: outfit.id, name: 'Knight' }, signal);
	expect(fns.renameOutfit).toHaveBeenCalledWith(outfit.id, 'Knight', undefined);
	await expect(
		callTool('edit_identity', { characterId, itemId: 'cape_red', description: 'x' }, signal)
	).rejects.toMatchObject({ code: 'invalid' });
	await expect(
		callTool('edit_identity', { characterId, description: ' A tall knight ' }, signal)
	).resolves.toMatchObject({ data: { description: 'A tall knight' } });
	expect(fns.saveDescription).toHaveBeenCalledWith(characterId, ' A tall knight ');
	expect(fns.saveIdentity).not.toHaveBeenCalled();
});

test('edit_item keepInHand sets a held item to stay in hand while stowed, and refuses any other item', async () => {
	const edit = (itemId: string, extra: object) =>
		callTool('edit_item', { characterId, itemId, ...extra }, signal);
	await expect(edit('cape_red', { keepInHand: true })).rejects.toMatchObject({
		code: 'unsupported'
	});
	await expect(edit('sword_steel', { keepInHand: true, slot: 'off_hand' })).rejects.toThrow(
		'in its own call'
	);
	expect(studio.setKeepInHand).not.toHaveBeenCalled();
	await expect(edit('sword_steel', { keepInHand: true })).resolves.toMatchObject({
		data: { keepInHand: true, changed: ['keepInHand'] }
	});
	// A set, not a toggle.
	await expect(edit('sword_steel', { keepInHand: true })).resolves.toMatchObject({
		data: { keepInHand: true, changed: [] }
	});
	expect(studio.setKeepInHand).toHaveBeenCalledTimes(1);
	await expect(edit('sword_steel', { keepInHand: false })).resolves.toMatchObject({
		data: { keepInHand: false, changed: ['keepInHand'] }
	});
});

test('edit_item stowedLook remove takes the stowed look of a held item off, alone in its call', async () => {
	const edit = (itemId: string, extra: object = {}) =>
		callTool('edit_item', { characterId, itemId, stowedLook: 'remove', ...extra }, signal);
	await expect(edit('sword_steel')).rejects.toMatchObject({
		code: 'not_found',
		message: expect.stringContaining('no stowed look')
	});
	const sword = itemOf('sword_steel');
	sword.stow = { target: 'back', layer: { ...sword.layers[0], id: 'stow' }, provenance: [] };
	await expect(edit('sword_steel', { favorite: true })).rejects.toThrow('in its own call');
	stowLook.stowBusy.mockReturnValueOnce(true);
	await expect(edit('sword_steel')).rejects.toMatchObject({ code: 'busy' });
	expect(stowLook.takeOffStowedLook).not.toHaveBeenCalled();

	doc.undo = [{ label: { key: 'studio.sheathedLookRemoved' } }];
	const removed = await edit('sword_steel');
	expect(stowLook.takeOffStowedLook).toHaveBeenCalledExactlyOnceWith(characterId, 'sword_steel');
	// The answer says how to get it back, and that Undo only lasts until PixelDoll reloads.
	expect(removed.data).toMatchObject({
		itemId: 'sword_steel',
		changed: ['stowedLook'],
		stowedLook: 'removed',
		history: { undo: { stepId: expect.any(String) } },
		note: expect.stringContaining('until PixelDoll reloads')
	});
	// Studio could not save the removal: the look is still there, and the error says so.
	stowLook.takeOffStowedLook.mockRejectedValueOnce(
		new LocalizedError('This item or character changed.', 'itemPane.stow.errors.changed')
	);
	await expect(edit('sword_steel')).rejects.toMatchObject({ code: 'busy' });
	doc.undo = [];
});
