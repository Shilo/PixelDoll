import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mcpResult } from '../../src/desktop/mcp-result.ts';
import { demoFixture, withoutStanding } from './demo-fixture.ts';
import { deriveMaterials } from '../../src/lib/dress/dress.ts';
import { queue, type JobRec } from '../../src/lib/pixellab/queue.ts';
import type { Item, Project } from '../../src/lib/store/manifest.ts';
import type { MountResolution } from '../../src/studio/experience/mountSource.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { cellHash } from '../../src/lib/rig/rig.ts';
import * as db from '../../src/lib/store/db.ts';
import * as trash from '../../src/lib/store/recently-deleted.ts';
import { CONNECTED_HINT } from '../../src/lib/sync/connection.ts';
import { LocalizedError, type Message } from '../../src/lib/message.ts';
import * as evidence from '../../src/studio/automation/evidence.ts';
import { livePreferences, LIVE_KEY } from '../../src/studio/experience/liveSettings.ts';
import { callTool, routed } from '../../src/studio/automation/tools.ts';
import { withoutDefaults } from '../../src/studio/automation/presentResult.ts';
import { AgentError, type Json } from '../../src/studio/automation/contract.ts';
import { missingCoverage } from '../../src/studio/automation/freeTools.ts';
import { studioOnlyFor } from '../../src/studio/automation/studioOnly.ts';
import { store } from '../../src/studio/state.svelte.ts';
import { app } from '../../src/lib/app.svelte.ts';
import catalog from '../../src/studio/automation/catalog.json';
import guide from '../../src/studio/automation/guide.md?raw';
import { INTERACTION_GRACE_MS } from '../../src/studio/automation/interactions.ts';
import { bindContext } from '../../src/studio/automation/callContext.ts';
import { recipes } from '../../src/studio/automation/overview.ts';
import { ALIASES, isListed } from '../../src/studio/automation/toolCatalog.ts';

const { doc, openProject, view, paidActivity, gens, commit, redo, undo, save, download } =
	vi.hoisted(() => {
		const doc = {
			id: 'fixture:s2',
			rev: 0,
			loading: false,
			error: '',
			variants: {} as Record<string, string>,
			items: {} as Record<string, string>,
			drafts: {} as Record<string, string>,
			undo: [] as { label: Message }[],
			redo: [] as { label: Message }[]
		};
		return {
			doc,
			gens: [] as {
				draft: {
					rigId: string;
					spec: { id: string; slot: string };
					activityScope?: string;
					calls?: [];
				};
				input?: { name: string; slot: string; prompt: string };
				phase: 'review';
			}[],
			commit: vi.fn(),
			view: { project: null as Project | null, items: {} as Record<string, string> },
			paidActivity: vi.fn(),
			redo: vi.fn<(onApplied?: () => void) => Promise<void>>(),
			undo: vi.fn<(onApplied?: () => void) => Promise<void>>(),
			save: vi.fn(),
			download: vi.fn(),
			openProject: vi.fn(async (id: string) => {
				doc.id = id;
			})
		};
	});
const savePreset = vi.hoisted(() =>
	vi.fn<
		(name: string, onSaved?: (outfitId: string, characterId: string) => void) => Promise<boolean>
	>()
);
const saveIdentity = vi.hoisted(() => vi.fn());
const restoreDeletedCharacter = vi.hoisted(() => vi.fn());
const restoreDeletedAsset = vi.hoisted(() => vi.fn());
const removeProject = vi.hoisted(() => vi.fn());
const trashWardrobeSelection = vi.hoisted(() => vi.fn());
const removeOutfit = vi.hoisted(() => vi.fn());
const readCharacterForExport = vi.hoisted(() => vi.fn());
const saveMountSeatOffsets = vi.hoisted(() => vi.fn());
const stoppedMoveDetails = vi.hoisted(() => vi.fn());
const historyBusy = vi.hoisted(() => vi.fn(() => false));
const toggleTwoHanded = vi.hoisted(() => vi.fn());
const setFollow = vi.hoisted(() => vi.fn());
const makeRoomFor = vi.hoisted(() => vi.fn());
const { itemHiders, itemLayerNeighbors, itemLayerPosition, moveLayer } = vi.hoisted(() => ({
	itemHiders: vi.fn(() => [] as unknown[]),
	itemLayerNeighbors: vi.fn(),
	itemLayerPosition: vi.fn(),
	moveLayer: vi.fn()
}));
const reconcileWornPreview = vi.hoisted(() => vi.fn());
const { moveWorkBlock, moving } = vi.hoisted(() => ({
	moveWorkBlock: vi.fn<() => 'stopped_work' | 'busy' | undefined>(),
	moving: {
		queued: [] as { projectId: string; spec: { id: string } }[],
		spec: null as { id: string; activityScope?: string } | null,
		projectId: '',
		error: '',
		done: false
	}
}));
const { downloadOutfit, exportSource, paidBudget } = vi.hoisted(() => ({
	downloadOutfit: vi.fn(),
	exportSource: vi.fn(),
	paidBudget: vi.fn()
}));
const loadedMount = vi.hoisted(() => vi.fn<(rider: Project) => Promise<MountResolution>>());
const saveMountLink = vi.hoisted(() => vi.fn());
vi.mock('../../src/studio/mountLink.svelte.ts', () => ({
	loadedMount,
	mountChoices: () => [{ id: 'fixture:s2' }, { id: 'rig-other' }]
}));
vi.mock('../../src/lib/app.svelte.ts', () => ({ app: {} }));
vi.mock('../../src/studio/experience/state.svelte.ts', () => ({
	experience: { liveRoles: {}, liveLayering: {}, ridingPoses: {}, mountAttacks: {} }
}));
vi.mock('whisper-i18n/svelte', () => ({ t: (key: string) => key, formatNumber: String }));
// Studio's session state for a stowed look (being drawn, or drawn and not saved): nothing is drawing here.
vi.mock('../../src/studio/stowLook.svelte.ts', () => ({
	stowDrawing: () => false,
	stowUnsaved: () => false
}));
vi.mock('../../src/studio/download.svelte.ts', () => ({
	downloadCharacterZip: download,
	downloadOutfitZip: downloadOutfit,
	exportSource
}));
const paidTools = vi.hoisted(() => ({
	cancel_operation: vi.fn(),
	delete_failed_character: vi.fn(),
	request_operation_control: vi.fn(),
	resolve_stopped_move: vi.fn()
}));
vi.mock('../../src/studio/automation/paid/index.ts', () => ({
	paidActivity,
	paidBudget,
	paidTools
}));
vi.mock('../../src/studio/outfitActions.svelte.ts', () => ({ removeOutfit }));
const saveCopy = vi.hoisted(() => vi.fn());
vi.mock('../../src/studio/create.ts', () => ({
	saveCopy,
	savedCopyId: () => 'rig-demo-copy'
}));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	DEMO: 'fixture:s2',
	commit,
	creates: [],
	discardSharedPreview: (slot: string) => {
		if (view.items[slot] === 'shared-preview') delete view.items[slot];
	},
	doc,
	genProgress: () => ({ pct: 100 }),
	historyBusy,
	itemHiders,
	itemLayerNeighbors,
	itemLayerPosition,
	moveLayer,
	gens,
	moving,
	moveWorkBlock,
	stoppedMoveDetails,
	openingProjectId: () => '',
	openProject,
	paidStudioReady: () => true,
	prepareWorkspaceExport: save,
	readCharacterForExport,
	reconcileWornPreview,
	refreshProjects: vi.fn(async () => true),
	redo,
	restoreDeletedCharacter,
	restoreDeletedAsset,
	removeProject,
	trashWardrobeSelection,
	saveIdentity,
	saveMountLink,
	saveMountSeatOffsets,
	savePreset,
	setFollow,
	makeRoomFor,
	setVariant: (id: string, name: string | null) => {
		if (name == null) delete doc.variants[id];
		else doc.variants[id] = name;
	},
	sharedPreviews: { slots: {} },
	store: {
		get project() {
			return view.project;
		},
		results: {},
		projects: [{ id: 'fixture:s2' }, { id: 'rig-other', exportId: 'shared' }]
	},
	toggleTwoHanded,
	ui: { anim: 'default' },
	undo,
	view,
	wearDraft: (id: string) => {
		const slot = gens.find(({ draft }) => draft.spec.id === id)!.draft.spec.slot;
		doc.drafts[slot] = view.items[slot] = id;
	}
}));

beforeEach(() => {
	gens.length = 0;
	doc.id = 'fixture:s2';
	doc.rev = 0;
	doc.items = {};
	doc.drafts = {};
	doc.undo = [];
	doc.redo = [];
	vi.resetAllMocks();
	readCharacterForExport.mockImplementation(() => ({ project: view.project }));
	exportSource.mockImplementation(async () => ({
		id: doc.id,
		project: view.project,
		look: { items: { ...view.items }, variants: {} }
	}));
	loadedMount.mockResolvedValue({ kind: 'none' });
	moveWorkBlock.mockReturnValue(undefined);
	moving.spec = null;
	moving.queued = [];
	moving.error = '';
	openProject.mockImplementation(async (id: string) => {
		doc.id = id;
	});
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

async function openDemoFixture() {
	const project = await demoFixture();
	view.project = project;
	view.items = { body: project.manifest.rig.baseItem };
	return project;
}

test('character inspection shows saved rig setup facts and reusable standing sources without opening it', async () => {
	const project = await openDemoFixture();
	const characterId = 'rig-other';
	readCharacterForExport.mockReturnValue({ project });
	vi.spyOn(db, 'get').mockResolvedValue({
		id: characterId,
		manifest: project.manifest,
		rigQa: { redo: ['walk/south'] },
		character: { id: 'provider-registration-id' }
	});
	const { signal } = new AbortController();
	const inspected = await callTool('inspect_character', { characterId, detail: 'full' }, signal);
	expect(inspected.data).toMatchObject({
		id: characterId,
		open: false,
		rigSetup: {
			hasMeasuredRig: false,
			hasRegistration: true,
			standingReference: { missingStandingOriginals: true }
		},
		moves: expect.arrayContaining([
			expect.objectContaining({ id: 'walk', unposedDirections: ['south'] })
		])
	});
	const references = await callTool(
		'inspect_character',
		{ characterId, section: 'rigReferences' },
		signal
	);
	expect(references.data).toMatchObject({
		rigReferences: expect.arrayContaining([expect.objectContaining({ clipId: 'walk' })])
	});
	expect(JSON.stringify(inspected.data)).not.toContain('provider-registration-id');
	expect(openProject).not.toHaveBeenCalled();
});

test('rig readiness comes from the saved rig even when the prepared body references change', async () => {
	const project = await openDemoFixture();
	const manifest = structuredClone(project.manifest);
	const clip = manifest.rig.animations[0];
	manifest.rig.animations = [{ ...clip, cells: 1, frames: [clip.frames[0]] }];
	const body = manifest.items.find(({ id }) => id === manifest.rig.baseItem)!;
	const [originalImage, preparedImage] = project.images.values();
	if (!originalImage || !preparedImage) throw new Error('Fixture needs two images.');
	const [original, preparedHash] = await Promise.all([
		cellHash(originalImage),
		cellHash(preparedImage)
	]);
	expect(preparedHash).not.toBe(original);
	const images = new Map(project.images)
		.set(original, originalImage)
		.set(preparedHash, preparedImage);
	const cells = Object.fromEntries(manifest.rig.directions.map(({ id }) => [id, [original]]));
	body.layers[0].cells = { [clip.id]: cells };
	manifest.rig.rest = Object.fromEntries(
		manifest.rig.directions.map(({ id }) => [
			id,
			{ image: original, keypoints: LABELS.map((label) => ({ label, x: 0.5, y: 0.5 })) }
		])
	);
	const prepared = structuredClone(manifest);
	const preparedBody = prepared.items.find(({ id }) => id === prepared.rig.baseItem)!;
	preparedBody.layers[0].cells![clip.id].south![0] = preparedHash;
	const characterId = 'rig-other';
	readCharacterForExport.mockReturnValue({
		project: { manifest: prepared, images },
		record: { id: characterId, manifest: prepared }
	});
	vi.spyOn(db, 'get').mockResolvedValue({ id: characterId, manifest });
	const signal = new AbortController().signal;
	const inspected = await callTool('inspect_character', { characterId, detail: 'full' }, signal);
	expect(inspected.data).toMatchObject({
		rigSetup: {
			hasMeasuredRig: true,
			hasRegistration: false,
			standingReference: { missingStandingOriginals: false, availableChoices: 0 }
		},
		rigReferences: []
	});
	await expect(callTool('inspect_character', { detail: 'full' }, signal)).resolves.toMatchObject({
		data: { rigSetup: null, rigReferences: [] }
	});
	// The concise summary leaves out what does not apply, here the rig setup of the read-only demo.
	expect((await callTool('inspect_character', {}, signal)).data).not.toHaveProperty('rigSetup');
});

test('inspect_character returns the linked mount as set_play_role does, without opening the character', async () => {
	const project = await openDemoFixture();
	const characterId = 'rig-other';
	const { signal } = new AbortController();
	const riding = (character?: string) => {
		const { mount: _mount, ...rig } = project.manifest.rig;
		return {
			...project,
			manifest: { ...project.manifest, rig: { ...rig, ...(character && { mount: { character } }) } }
		};
	};
	vi.spyOn(db, 'get').mockResolvedValue(undefined);
	const inspect = async (character?: string, args = {}) => {
		readCharacterForExport.mockReturnValue({ project: riding(character) });
		return (await callTool('inspect_character', { characterId, ...args }, signal)).data;
	};
	// It rides itself: a character like any other, and the same facts set_play_role gives after that choice.
	loadedMount.mockImplementation(async (rider) => ({
		kind: 'character',
		mount: { id: rider.manifest.rig.mount?.character ?? '', name: 'Horse', project, items: {} }
	}));
	const itself = await inspect(characterId);
	expect(itself).toMatchObject({
		id: characterId,
		open: false,
		mount: characterId,
		mountFly: { canFly: expect.any(Boolean) }
	});
	doc.id = characterId;
	const { data: chosen } = await callTool(
		'set_play_role',
		{ characterId, mount: characterId },
		signal
	);
	const { mount, mountFly } = chosen as Record<string, Json>;
	expect(itself).toMatchObject({ mount, mountFly });
	// Reading the choices before a change names the mount's Fly clip too, so it can be put back.
	const { data: read } = await callTool('set_play_role', { characterId }, signal);
	expect(read).toMatchObject({ mountFly });
	doc.id = 'fixture:s2';

	expect(await inspect()).toMatchObject({ mount: 'fixture:griffin' });
	loadedMount.mockResolvedValue({ kind: 'none' });
	expect(await inspect('none')).toMatchObject({ mount: 'none' });
	loadedMount.mockResolvedValue({ kind: 'missing' });
	expect(await inspect('rig-gone')).toMatchObject({
		mount: 'rig-gone',
		mountProblem: expect.stringContaining('no longer available')
	});
	// A section page is a follow-up read: it neither repeats the mount nor waits for it.
	loadedMount.mockClear();
	expect(await inspect('rig-gone', { section: 'outfits' })).not.toHaveProperty('mount');
	expect(loadedMount).not.toHaveBeenCalled();
	expect(openProject).not.toHaveBeenCalled();
});

test('Play role editing saves one valid clip, rejects missing clips, and restores Automatic', async () => {
	const project = await openDemoFixture();
	const characterId = 'rig-other';
	doc.id = characterId;
	vi.spyOn(db, 'get').mockResolvedValue({ id: characterId, manifest: project.manifest });
	const storage = new Map<string, string>();
	const setItem = vi.fn((key: string, value: string) => storage.set(key, value));
	vi.stubGlobal('localStorage', {
		getItem: (key: string) => storage.get(key) ?? null,
		setItem
	});
	const signal = new AbortController().signal;
	const role = 'attack';
	const clipId = 'cross-punch';
	const args = { characterId, role };
	await expect(
		callTool('set_play_role', { ...args, clipId: 'missing' }, signal)
	).rejects.toMatchObject({
		code: 'not_found'
	});
	expect(storage.has(LIVE_KEY)).toBe(false);
	setItem.mockImplementationOnce(() => {
		throw new Error('Storage unavailable.');
	});
	await expect(callTool('set_play_role', { ...args, clipId }, signal)).resolves.toMatchObject({
		data: { clipId, saved: false, warning: expect.stringContaining('could not save') }
	});
	expect(storage.has(LIVE_KEY)).toBe(false);
	await expect(callTool('set_play_role', { ...args, clipId }, signal)).resolves.toMatchObject({
		data: {
			clipId,
			saved: true,
			candidates: expect.arrayContaining([expect.objectContaining({ clip: clipId })])
		}
	});
	expect(livePreferences.read().roles[characterId]?.attack).toBe(clipId);
	const inspected = await callTool(
		'inspect_character',
		{ characterId, section: 'playRoles' },
		signal
	);
	expect(inspected.data).toMatchObject({
		playRoles: expect.arrayContaining([expect.objectContaining({ role, clipId })])
	});
	await expect(callTool('set_play_role', { ...args, clipId: '' }, signal)).resolves.toMatchObject({
		data: { clipId: null, saved: true }
	});
	expect(livePreferences.read().roles[characterId]).toBeUndefined();
});

test('mount seat edits target one facing and carry cancellation to the write', async () => {
	const project = await openDemoFixture();
	const characterId = 'rig-other';
	doc.id = characterId;
	project.manifest.rig.directions = project.manifest.rig.directions.filter(
		({ id }) => id !== 'north-east'
	);
	project.manifest.rig.mountSeatOffsets = { 'north-east': { x: 2, y: -1 } };
	const args = { characterId, direction: 'north-east', x: 0, y: 0 };
	vi.spyOn(db, 'get').mockResolvedValue({ id: characterId, manifest: project.manifest });
	const inspected = await callTool(
		'inspect_character',
		{ characterId, detail: 'full' },
		new AbortController().signal
	);
	expect(inspected.data).toMatchObject({
		mountSeatOffsets: expect.arrayContaining([{ direction: 'north-east', x: 2, y: -1 }])
	});
	const controller = new AbortController();
	saveMountSeatOffsets.mockImplementationOnce(async (_id, _changes, check) => {
		controller.abort();
		check();
	});
	await expect(callTool('set_mount_seat', args, controller.signal)).rejects.toMatchObject({
		code: 'canceled'
	});
	saveMountSeatOffsets.mockImplementationOnce(async (_id, _changes, check) => {
		check();
		return undefined;
	});
	await expect(
		callTool('set_mount_seat', args, new AbortController().signal)
	).resolves.toMatchObject({
		data: {
			characterId,
			direction: 'north-east',
			offset: { x: 0, y: 0 },
			automatic: true,
			saved: true
		}
	});
	expect(saveMountSeatOffsets).toHaveBeenLastCalledWith(
		characterId,
		[{ facing: 'north-east', before: { x: 2, y: -1 }, after: { x: 0, y: 0 } }],
		expect.any(Function)
	);
});

test('setting handedness refuses non-held items and reports the saved outfit change', async () => {
	const project = await openDemoFixture();
	const characterId = (doc.id = 'rig-other');
	const { manifest } = project;
	const held = manifest.items.find(({ slot }) => slot === 'main_hand')!;
	const hat = manifest.items.find(({ slot }) => slot === 'head')!;
	const signal = new AbortController().signal;
	await expect(
		callTool('set_item_handedness', { characterId, itemId: hat.id, twoHanded: true }, signal)
	).rejects.toMatchObject({ code: 'unsupported' });
	expect(toggleTwoHanded).not.toHaveBeenCalled();

	view.items = { main_hand: held.id, off_hand: 'shield-preview' };
	const apply = () => {
		held.hides = ['off_hand'];
		delete view.items.off_hand;
		return true;
	};
	toggleTwoHanded.mockImplementationOnce(apply);
	const args = { characterId, itemId: held.id, twoHanded: true };
	await expect(callTool('set_item_handedness', args, signal)).resolves.toMatchObject({
		data: {
			...args,
			changed: true,
			saved: true,
			unequipped: [{ slot: 'off_hand', itemId: 'shield-preview' }]
		}
	});
	expect(toggleTwoHanded).toHaveBeenCalledWith(held.id, true);

	held.hides = [];
	view.items.off_hand = 'shield-preview';
	toggleTwoHanded.mockImplementationOnce(apply);
	save.mockImplementationOnce(async () => {
		held.hides = [];
		view.items.off_hand = 'shield-preview';
	});
	await expect(callTool('set_item_handedness', args, signal)).resolves.toMatchObject({
		data: { twoHanded: false, changed: true, saved: false }
	});

	doc.items = { main_hand: held.id };
	toggleTwoHanded.mockImplementationOnce(() => {
		held.hides = ['off_hand'];
		delete view.items.main_hand; // A temporary preview can hide the target without taking it off.
		return true;
	});
	save.mockImplementationOnce(async () => {
		doc.id = 'rig-newly-open';
	});
	await expect(callTool('set_item_handedness', args, signal)).resolves.toMatchObject({
		data: { changed: true, saved: false }
	});
});

test('item follow checks eligibility and confirms the normalized override on the open save', async () => {
	const { manifest } = await openDemoFixture();
	const characterId = (doc.id = 'rig-other');
	const held = manifest.items.find(({ slot }) => slot === 'main_hand')!;
	const signal = new AbortController().signal;
	const args = { characterId, itemId: held.id, mode: 'off' };
	const record = { manifest: structuredClone(manifest) };
	const readSaved = vi.spyOn(db, 'get').mockResolvedValue(record);
	held.unfitted = [];
	await expect(callTool('set_item_follow', args, signal)).rejects.toMatchObject({
		code: 'unsupported'
	});
	expect(setFollow).not.toHaveBeenCalled();
	delete held.unfitted;
	setFollow.mockImplementation((_, override: typeof held.follow) => {
		if (override) held.follow = override;
		else delete held.follow;
	});
	await expect(callTool('set_item_follow', args, signal)).resolves.toMatchObject({
		data: {
			requirement: expect.stringMatching(/^Follow draws no new art.*measured joints/),
			follow: { mode: 'off', categoryDefault: 'turn', joint: 'hand_r', override: 'off' },
			changed: true,
			saved: false
		}
	});
	const stored = record.manifest.items.find(({ id }) => id === held.id)!;
	stored.follow = 'off';
	await expect(callTool('set_item_follow', args, signal)).resolves.toMatchObject({
		data: { changed: false, saved: true }
	});
	expect(setFollow).toHaveBeenCalledTimes(1);
	save.mockImplementationOnce(async () => delete stored.follow);
	await expect(
		callTool('set_item_follow', { ...args, mode: 'category' }, signal)
	).resolves.toMatchObject({
		data: { follow: { mode: 'turn' }, changed: true, saved: true }
	});
	expect(setFollow).toHaveBeenLastCalledWith(held.id, undefined);
	readSaved.mockRejectedValueOnce(new Error('Storage unavailable'));
	await expect(callTool('set_item_follow', args, signal)).resolves.toMatchObject({
		data: {
			follow: { mode: 'off' },
			changed: true,
			saved: false,
			warning: expect.stringContaining('saved follow rule')
		}
	});
	save.mockImplementationOnce(async () => {
		doc.id = 'rig-newly-open';
	});
	await expect(
		callTool('set_item_follow', { ...args, mode: 'turn' }, signal)
	).resolves.toMatchObject({
		data: { changed: true, saved: false }
	});
	// Several items in one call: every one is checked before any changes.
	doc.id = characterId;
	setFollow.mockClear();
	const many = { characterId, mode: 'move', itemIds: [held.id, 'missing'] };
	await expect(callTool('set_item_follow', many, signal)).rejects.toMatchObject({
		code: 'not_found'
	});
	expect(setFollow).not.toHaveBeenCalled();
	await expect(
		callTool('set_item_follow', { ...many, itemIds: [held.id] }, signal)
	).resolves.toMatchObject({
		data: { items: [{ itemId: held.id, follow: { mode: 'move' }, changed: true }] }
	});
	expect(setFollow).toHaveBeenCalledExactlyOnceWith(held.id, 'move');
});

test("make_frame_room runs Studio's free Make room and reports a character that already has room", async () => {
	const { manifest } = await openDemoFixture();
	const characterId = (doc.id = 'rig-other');
	const signal = new AbortController().signal;
	const after = structuredClone(manifest);
	after.rig.cell = { w: 96, h: 96 };
	vi.spyOn(db, 'get').mockResolvedValue({ manifest: after });
	await expect(callTool('make_frame_room', { characterId }, signal)).resolves.toMatchObject({
		data: { characterId, changed: true, frame: { before: manifest.rig.cell.w, after: 96 } }
	});
	expect(makeRoomFor).toHaveBeenCalledWith(characterId);
	makeRoomFor.mockRejectedValueOnce(
		new LocalizedError('This character already has room for moves.', 'adjustFrame.roomy')
	);
	await expect(callTool('make_frame_room', { characterId }, signal)).resolves.toMatchObject({
		data: { changed: false, note: 'This character already has room for moves.' }
	});
	makeRoomFor.mockRejectedValueOnce(new LocalizedError('Too big.', 'adjustFrame.errors.limit'));
	await expect(callTool('make_frame_room', { characterId }, signal)).rejects.toThrow('Too big.');
});

test('make_frame_room names the item draft that holds the frame and the step that clears it', async () => {
	await openDemoFixture();
	const characterId = (doc.id = 'rig-other');
	const signal = new AbortController().signal;
	gens.push({
		draft: { rigId: characterId, spec: { id: 'bow-draft', slot: 'off_hand' } },
		input: { name: 'Longbow', slot: 'off_hand', prompt: 'a longbow' },
		phase: 'review'
	});
	await expect(callTool('make_frame_room', { characterId }, signal)).rejects.toMatchObject({
		code: 'not_ready',
		message: expect.stringMatching(
			/"Longbow" \(draftId bow-draft\).*inspect_item draftId bow-draft.*accept_draft or delete_result/
		),
		next: [{ tool: 'inspect_item', args: { characterId, draftId: 'bow-draft' } }]
	});
	expect(makeRoomFor).not.toHaveBeenCalled();
});

test('layer order binds a step to the inspected outfit, clip and direction', async () => {
	const { manifest } = await openDemoFixture();
	const characterId = (doc.id = 'rig-other');
	const item = manifest.items.find(({ slot }) => slot === 'head')!;
	const args = {
		characterId,
		itemId: item.id,
		clipId: 'walk',
		direction: 'south',
		onlyDirection: false
	};
	itemLayerPosition.mockReturnValue({ position: 2, count: 3 });
	itemLayerNeighbors.mockReturnValue({
		behind: { itemId: 'hair', name: 'Hair', slot: 'hair', back: false, frame: 0, facing: 'east' }
	});
	const signal = new AbortController().signal;
	const preview = () => callTool('adjust_item_layer_order', args, signal);
	const edit = (expectedRevision: string, direction = args.direction) =>
		callTool(
			'adjust_item_layer_order',
			{ ...args, direction, expectedRevision, step: 'backward' },
			signal
		);
	const first = await preview();
	expect(first.data).toMatchObject({
		position: 2,
		count: 3,
		behind: { itemId: 'hair', frame: 0 }
	});
	expect(first.data).not.toHaveProperty('ahead');
	const { revision } = first.data as { revision: string };
	expect(revision).toMatch(/^[a-f0-9]{64}$/);
	await expect(
		callTool('adjust_item_layer_order', { ...args, step: 'backward' }, signal)
	).rejects.toMatchObject({
		code: 'invalid',
		message: expect.stringContaining('expectedRevision')
	});
	await expect(edit(revision, 'east')).rejects.toMatchObject({ code: 'not_ready' });
	doc.rev++;
	await expect(edit(revision)).rejects.toMatchObject({ code: 'not_ready' });
	expect(moveLayer).not.toHaveBeenCalled();

	moveLayer.mockReturnValueOnce(0);
	const fresh = (await preview()).data as { revision: string };
	await expect(edit(fresh.revision)).resolves.toMatchObject({
		data: {
			...args,
			step: 'backward',
			visibleFrame: 0,
			visibleDirection: 'east',
			changed: true,
			saved: true
		}
	});
	expect(moveLayer).toHaveBeenCalledWith(item.id, -1, false, 'walk', 'south', expect.any(Array));
	itemHiders.mockReturnValue([{ id: 'hood' }]);
	await expect(preview()).resolves.toMatchObject({ data: { position: 2 } });
	doc.items[item.slot] = item.id;
	doc.drafts[item.slot] = 'hat-draft';
	await expect(preview()).resolves.toMatchObject({ data: { position: 2 } });
	delete doc.drafts[item.slot];
	await expect(preview()).rejects.toMatchObject({
		code: 'not_ready',
		message: expect.stringContaining('hidden by the current outfit')
	});
});

test('identity edits select one saved target and preserve the transaction guard', async () => {
	await openDemoFixture();
	doc.id = 'rig-other';
	const controller = new AbortController();
	const args = {
		characterId: doc.id,
		itemId: 'hat_wizard',
		name: 'Pointy hat',
		exportId: 'pointy'
	};
	saveIdentity.mockImplementationOnce(async (_id, _target, name, exportId, checkWrite) => {
		checkWrite();
		return { name, exportId, changed: true };
	});
	await expect(callTool('edit_identity', args, controller.signal)).resolves.toMatchObject({
		data: {
			characterId: doc.id,
			itemId: args.itemId,
			name: args.name,
			exportId: 'pointy',
			changed: true,
			saved: true
		}
	});
	expect(saveIdentity).toHaveBeenCalledWith(
		doc.id,
		{ itemId: args.itemId, moveId: undefined },
		args.name,
		args.exportId,
		expect.any(Function)
	);
	saveIdentity.mockImplementationOnce(async (_id, _target, _name, _exportId, checkWrite) => {
		controller.abort();
		checkWrite();
	});
	await expect(callTool('edit_identity', args, controller.signal)).rejects.toMatchObject({
		code: 'canceled'
	});
	const signal = new AbortController().signal;
	await expect(
		callTool('edit_identity', { ...args, clipId: 'walk' }, signal)
	).rejects.toMatchObject({
		code: 'invalid'
	});
	expect(saveIdentity).toHaveBeenCalledTimes(2);

	doc.id = 'rig-open';
	saveIdentity.mockResolvedValueOnce({ name: 'Adventurer', exportId: 'shared', changed: false });
	await expect(
		callTool('edit_identity', { characterId: doc.id, exportId: 'shared' }, signal)
	).resolves.toMatchObject({
		data: { exportId: 'shared', changed: false, warnings: ['renameSheet.characterIdConflict'] }
	});
});

test('Trash discovery returns only summaries and character restore returns the saved library ID', async () => {
	const { manifest } = await openDemoFixture();
	const entry = trash.deletedEntry({
		kind: 'character',
		record: { id: 'rig-old', origin: 'studio', savedAt: new Date().toISOString(), manifest },
		name: 'Adventurer',
		context: '',
		scope: {}
	});
	vi.spyOn(trash, 'readDeleted').mockResolvedValue([entry]);
	const signal = new AbortController().signal;
	await expect(callTool('list_trash', {}, signal)).resolves.toEqual({
		data: {
			entries: [
				{
					id: entry.id,
					kind: 'character',
					characterId: 'rig-old',
					name: 'Adventurer',
					context: '',
					deletedAt: entry.deletedAt
				}
			],
			total: 1
		}
	});
	restoreDeletedCharacter.mockResolvedValue({
		id: 'rig-new',
		name: 'Adventurer copy',
		copied: true,
		drafts: 1
	});
	await expect(
		callTool('restore_character_from_trash', { trashId: entry.id }, signal)
	).resolves.toEqual({
		data: {
			trashId: entry.id,
			characterId: 'rig-new',
			name: 'Adventurer copy',
			copied: true,
			draftsRestored: 1,
			saved: true,
			next: [expect.objectContaining({ tool: 'open_character', args: { characterId: 'rig-new' } })]
		}
	});
	expect(restoreDeletedCharacter).toHaveBeenCalledExactlyOnceWith(entry.id, expect.any(Function));
	vi.spyOn(trash, 'readDeleted').mockResolvedValue([
		entry,
		{ ...entry, id: 'recently-deleted:older' }
	]);
	await expect(callTool('list_trash', { limit: 1 }, signal)).resolves.toMatchObject({
		data: { entries: [{ id: entry.id }], total: 2, nextCursor: entry.id }
	});
	await expect(
		callTool('list_trash', { cursor: entry.id, limit: 1 }, signal)
	).resolves.toMatchObject({
		data: { entries: [{ id: 'recently-deleted:older' }], total: 2 }
	});
});

test.each([
	['state.finishBeforeRestore', 'busy', 'get_activity'],
	['recentlyDeleted.errors.gone', 'not_found', 'new name and ID'],
	['recentlyDeleted.errors.wrongKind', 'invalid', 'Choose a character'],
	['recentlyDeleted.errors.missingArtwork', 'unsupported', 'Saved artwork is missing.']
] as const)('Trash restore maps %s to actionable MCP results', async (key, code, guidance) => {
	const signal = new AbortController().signal;
	restoreDeletedCharacter.mockRejectedValueOnce(
		new LocalizedError('Saved artwork is missing.', key)
	);
	await expect(
		callTool('restore_character_from_trash', { trashId: 'recently-deleted:fixture' }, signal)
	).rejects.toMatchObject({ code, message: expect.stringContaining(guidance) });
});

test('asset restore validates the entry target and reports the actual saved clip ID', async () => {
	const trashId = 'recently-deleted:fixture';
	const characterId = 'rig-selected';
	const args = { trashId, characterId };
	const signal = new AbortController().signal;
	const entry = { id: trashId, projectId: characterId, kind: 'move' };
	restoreDeletedAsset.mockImplementationOnce(async (_id, check) => {
		check(entry);
		check({ ...entry, projectId: 'rig-moved' });
	});
	await expect(callTool('restore_asset_from_trash', args, signal)).rejects.toMatchObject({
		code: 'invalid',
		message: expect.stringContaining('another character')
	});
	restoreDeletedAsset.mockImplementationOnce(async (_id, check) => {
		check(entry);
		return { kind: 'move', characterId, name: 'Hurt', clipId: 'hurt' };
	});
	await expect(callTool('restore_asset_from_trash', args, signal)).resolves.toMatchObject({
		data: { trashId, characterId, kind: 'move', clipId: 'hurt', saved: true }
	});
});

test.each([
	['state.waitForCharacter', 'busy'],
	['state.update.loadFailed', 'needs_user']
] as const)('asset restore maps %s to %s', async (key, code) => {
	restoreDeletedAsset.mockRejectedValueOnce(new LocalizedError('Study the saved work.', key));
	await expect(
		callTool(
			'restore_asset_from_trash',
			{ trashId: 'recently-deleted:fixture', characterId: 'rig-selected' },
			new AbortController().signal
		)
	).rejects.toMatchObject({ code });
});

test('asset restore refuses a partial restore when a required category is missing', async () => {
	const trashId = 'recently-deleted:fixture';
	const characterId = 'rig-selected';
	restoreDeletedAsset.mockImplementationOnce(async (_id, check) => {
		check(
			{
				id: trashId,
				projectId: characterId,
				kind: 'items',
				scope: { itemIds: ['hat'] },
				before: { manifest: { items: [{ id: 'hat', slot: 'head' }], slots: [] } }
			},
			{ manifest: { items: [], slots: [] } }
		);
	});
	await expect(
		callTool('restore_asset_from_trash', { trashId, characterId }, new AbortController().signal)
	).rejects.toMatchObject({
		code: 'needs_user',
		message: expect.stringContaining('kept the entry in Trash')
	});
});

test('moving a character to Trash protects existing entries and returns a recovery ID', async () => {
	const { manifest } = await openDemoFixture();
	const record = {
		id: 'rig-selected',
		origin: 'studio' as const,
		savedAt: new Date().toISOString(),
		manifest
	};
	const entry = trash.deletedEntry({
		kind: 'character',
		record,
		name: 'Adventurer',
		context: '',
		scope: {}
	});
	const full = Array.from({ length: trash.MAX_ENTRIES }, (_, index) => ({
		...entry,
		id: `recently-deleted:held-${index}`
	}));
	const signal = new AbortController().signal;
	removeProject.mockImplementationOnce(async (_id, checkWrite) => {
		checkWrite(record, full);
		return entry;
	});
	await expect(
		callTool('trash_character', { characterId: record.id }, signal)
	).rejects.toMatchObject({
		code: 'needs_user',
		message: expect.stringContaining('Trash is full')
	});
	removeProject.mockImplementationOnce(async (_id, checkWrite) => {
		checkWrite(record, full.slice(1));
		return entry;
	});
	await expect(callTool('trash_character', { characterId: record.id }, signal)).resolves.toEqual({
		data: {
			characterId: record.id,
			trashId: entry.id,
			name: entry.name,
			movedToTrash: true,
			next: [expect.objectContaining({ tool: 'restore_from_trash' })]
		}
	});
	removeProject.mockImplementationOnce(async (_id, checkWrite) => {
		vi.stubGlobal('localStorage', {
			getItem: (key: string) => (key === CONNECTED_HINT ? '1' : null)
		});
		checkWrite(record, []);
		return entry;
	});
	await expect(
		callTool('trash_character', { characterId: record.id }, signal)
	).rejects.toMatchObject({
		code: 'not_ready',
		message: expect.stringContaining('Cloud Sync connected during this call')
	});
});

test('Wardrobe Trash checks the open target at the write and returns the saved recovery entry', async () => {
	const { manifest } = await openDemoFixture();
	const characterId = 'rig-wardrobe';
	const item = manifest.items.find((saved) => saved.id !== manifest.rig.baseItem)!;
	const record = {
		id: characterId,
		manifest: { ...manifest, items: [item] }
	};
	const args = { characterId, itemIds: [item.id] };
	const signal = new AbortController().signal;
	doc.id = characterId;
	trashWardrobeSelection.mockImplementationOnce(async (_ids, _looks, check) => {
		doc.id = 'rig-other';
		check(record, []);
	});
	await expect(callTool('trash_wardrobe_item', args, signal)).rejects.toMatchObject({
		code: 'not_ready',
		message: expect.stringContaining('open_character')
	});
	doc.id = characterId;
	const trashId = 'recently-deleted:item';
	trashWardrobeSelection.mockImplementationOnce(async (_ids, _looks, check) => {
		check(record, []);
		return { id: trashId, name: item.name };
	});
	await expect(callTool('trash_wardrobe_item', args, signal)).resolves.toEqual({
		data: {
			...args,
			trashId,
			name: item.name,
			movedToTrash: true,
			next: [expect.objectContaining({ tool: 'restore_from_trash' })]
		}
	});
});

test('outfit Trash checks the open character before writing and returns its recovery ID', async () => {
	const args = { characterId: 'rig-outfit', outfitId: 'look' };
	const signal = new AbortController().signal;
	doc.id = args.characterId;
	removeOutfit.mockImplementationOnce(async (_id, check) => {
		doc.id = 'rig-other';
		check(undefined, []);
	});
	await expect(callTool('trash_outfit', args, signal)).rejects.toMatchObject({
		code: 'not_ready',
		message: expect.stringContaining('open_character')
	});
	doc.id = args.characterId;
	const trashId = 'recently-deleted:outfit';
	removeOutfit.mockImplementationOnce(async (_id, check) => {
		check(undefined, []);
		return { id: trashId, name: 'Saved look' };
	});
	await expect(callTool('trash_outfit', args, signal)).resolves.toEqual({
		data: {
			...args,
			trashId,
			name: 'Saved look',
			movedToTrash: true,
			next: [expect.objectContaining({ tool: 'restore_from_trash' })]
		}
	});
});

test.each([
	['savedActions.outfitGone', 'not_found', 'list_trash'],
	['detailsSheet.notSaved', 'not_found', 'Saved work changed.'],
	['bulkEdit.changed', 'busy', 'Saved work changed.']
] as const)('outfit Trash maps %s to %s', async (key, code, guidance) => {
	const args = { characterId: 'rig-outfit', outfitId: 'look' };
	doc.id = args.characterId;
	removeOutfit.mockRejectedValueOnce(new LocalizedError('Saved work changed.', key));
	await expect(callTool('trash_outfit', args, new AbortController().signal)).rejects.toMatchObject({
		code,
		message: expect.stringContaining(guidance)
	});
});

test('overview grounds a session in one call: characters, the open character, work and budget', async () => {
	await openDemoFixture();
	vi.stubGlobal('__APP_VERSION__', '1.0.0');
	paidBudget.mockResolvedValue({ active: true, remaining: 2 });
	paidActivity.mockResolvedValue({
		agentWork: [{ kind: 'item', activityId: 'paid:1', outcome: 'running' }],
		budget: null
	});
	Object.assign(app, {
		key: 'key',
		keyRejected: false,
		balance: { credits: { type: 'usd', usd: 0 }, subscription: { generations: 42, total: 100 } }
	});
	const result = await callTool('pixeldoll_overview', {}, new AbortController().signal, 'desktop');
	Object.assign(app, { key: undefined, balance: undefined });
	expect(result.data).toMatchObject({
		transport: 'desktop',
		// Generations left, so paid work needs no get_account_status call first.
		connection: { connected: true, generationsLeft: 42 },
		openCharacter: { id: doc.id, editable: false, slots: expect.arrayContaining(['head']) },
		characters: expect.any(Array),
		work: { running: 1 },
		budget: { active: true, remaining: 2 },
		recipes: { dress: 'Make, wear and pose equipment.' },
		// The demo is open and read-only, so the first step is the copy that makes it editable.
		next: [{ tool: 'copy_demo_character' }, { tool: 'create_character', args: {} }]
	});
	expect(paidBudget).toHaveBeenCalledExactlyOnceWith('desktop');
	// Many AI apps ignore server instructions, so Desktop gets the guide too; the rest waits behind a topic.
	expect(result.data).toHaveProperty('guide', guide.trim());
	for (const key of ['topics', 'studioOnly']) expect(result.data).not.toHaveProperty(key);
	await expect(
		callTool('pixeldoll_overview', { topic: 'studioOnly' }, new AbortController().signal)
	).resolves.toEqual({ data: { studioOnly: studioOnlyFor() } });
	paidActivity.mockRejectedValueOnce(new Error('damaged receipt'));
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	await expect(
		callTool('pixeldoll_overview', {}, new AbortController().signal, 'desktop')
	).resolves.toMatchObject({
		data: { work: { unavailable: expect.stringContaining('get_activity') } }
	});
	const signal = new AbortController().signal;
	await expect(callTool('pixeldoll_overview', { topic: 'dress' }, signal)).resolves.toMatchObject({
		data: {
			topic: 'dress',
			recipe: expect.stringContaining('create_item -> get_activity')
		}
	});
	await expect(callTool('pixeldoll_overview', { topic: 'recolor' }, signal)).resolves.toEqual({
		data: {
			topic: 'recolor',
			recipe:
				'inspect_character section colors (owner is the item or body each material colors; section items lists their materials) -> set_color material and variant (a variant, swatch, #rrggbb or tint:; for a shade like dark red, a #rrggbb darker than its color) -> render_frames to show it -> save_outfit to keep the look'
		}
	});
	await expect(callTool('pixeldoll_overview', { topic: 'guide' }, signal)).resolves.toMatchObject({
		data: { guide: expect.stringContaining('copy_demo_character') }
	});
});

test('teaching errors name the call that opens a character and the colors that exist', async () => {
	const signal = new AbortController().signal;
	view.project = null;
	await expect(callTool('render_frames', {}, signal)).rejects.toMatchObject({
		code: 'not_ready',
		message: expect.stringMatching(/open_character with an id from list_characters/)
	});
	const project = await openDemoFixture();
	const owner = project.manifest.items.find(({ id }) => id !== project.manifest.rig.baseItem)!;
	project.manifest.materials.push({
		id: 'cape_1',
		label: 'Cloth',
		ramp: ['#202020', '#404040'],
		variants: { dusk: ['#101030', '#303060'] },
		owner: owner.id
	});
	await expect(
		callTool('set_color', { characterId: doc.id, material: 'cape_1', variant: 'red' }, signal)
	).rejects.toThrow(/No color "red".*variants \(dusk\).*a swatch \(crimson, ember.*#rrggbb/);
});

test('colors name the item they color and items list their materials', async () => {
	const signal = new AbortController().signal;
	const project = await openDemoFixture();
	const owner = project.manifest.items.find(({ id }) => id !== project.manifest.rig.baseItem)!;
	owner.materials = ['cape_1'];
	project.manifest.materials = [
		{ id: 'cape_1', label: 'Cloth', ramp: ['#202020'], variants: {}, owner: owner.id }
	];
	const colors = await callTool('inspect_character', { section: 'colors' }, signal);
	expect(colors.data).toMatchObject({
		colors: [{ material: 'cape_1', owner: owner.id, ownerName: owner.name }]
	});
	const items = await callTool('inspect_character', { section: 'items' }, signal);
	expect((items.data as { items: { id: string; materials: string[] }[] }).items).toContainEqual(
		expect.objectContaining({ id: owner.id, materials: ['cape_1'] })
	);
});

test('a #rrggbb recolor near the color a material already shows says the change is barely visible', async () => {
	const signal = new AbortController().signal;
	const project = await openDemoFixture();
	deriveMaterials(project);
	doc.variants = {};
	const colors = await callTool('inspect_character', { section: 'colors' }, signal);
	const cape = (colors.data as { colors: { material: string; color: string }[] }).colors.find(
		({ material }) => material === 'cape_red_1'
	)!;
	// The live run's pick: a dark red that is the cape's own average tone, so the render looked unchanged.
	const near = await callTool(
		'set_color',
		{ characterId: doc.id, material: 'cape_red_1', variant: '#6e1218' },
		signal
	);
	expect(near.data).toMatchObject({
		variant: '#6e1218',
		note: expect.stringMatching(new RegExp(`Barely visible.*${cape.color}.*tint:`))
	});
	const darker = await callTool(
		'set_color',
		{ characterId: doc.id, material: 'cape_red_1', variant: '#3a0508' },
		signal
	);
	expect(darker.data).not.toHaveProperty('note');
	// A reset, then a repeat of it, made no pick by value: no tone advice, and the repeat changed nothing.
	const reset = { characterId: doc.id, material: 'cape_red_1' };
	expect((await callTool('set_color', reset, signal)).data).not.toHaveProperty('note');
	const again = await callTool('set_color', reset, signal);
	expect(again.data).toMatchObject({ changed: false });
	expect(again.data).not.toHaveProperty('note');
	doc.variants = {};
});

test('takes off shared preview artwork without adding an undo step', async () => {
	const project = await openDemoFixture();
	const slot = project.manifest.slots.find(({ class: kind }) => kind !== 'base')!.id;
	view.items[slot] = 'shared-preview';
	await expect(
		callTool('wear_items', { characterId: doc.id, takeOff: [slot] }, new AbortController().signal)
	).resolves.toMatchObject({
		data: { changed: true, changes: [{ slot, from: 'shared-preview', to: null }] }
	});
	expect(commit).not.toHaveBeenCalled();
});

test('reports the reconciled outfit when saving drops a concurrently removed item', async () => {
	const project = await openDemoFixture();
	const item = project.manifest.items.find(({ slot }) => slot === 'head')!;
	const base = { ...view.items };
	commit.mockImplementation((_label, edit) => {
		edit();
		view.items = { ...base, ...doc.items };
	});
	save.mockImplementationOnce(async () => {
		expect(view.items.head).toBe(item.id);
		doc.items = {};
		view.items = base;
	});

	await expect(
		callTool('wear_items', { characterId: doc.id, wear: [item.id] }, new AbortController().signal)
	).resolves.toEqual({
		data: {
			worn: base,
			changed: false,
			unchanged: ['head'],
			alsoTookOff: [{ slot: 'head', item: item.id }],
			saved: true,
			// One hint: previewing is what follows a change; saving and exporting are in the recipes.
			next: ['render_frames'].map((tool) =>
				expect.objectContaining({ tool, args: expect.objectContaining({ characterId: doc.id }) })
			)
		}
	});
});

test('waits for Studio to identify the exact saved outfit and rejects a refused save', async () => {
	await openDemoFixture();
	const signal = new AbortController().signal;
	const args = { characterId: doc.id, name: 'Saved in Studio' };
	savePreset.mockResolvedValueOnce(false).mockImplementationOnce(async (_name, onSaved) => {
		await Promise.resolve();
		onSaved?.('saved-in-studio-2', 'rig-copy');
		return true;
	});
	await expect(callTool('save_outfit', args, signal)).rejects.toMatchObject({ code: 'failed' });
	await expect(callTool('save_outfit', args, signal)).resolves.toEqual({
		data: { outfitId: 'saved-in-studio-2', characterId: 'rig-copy', saved: true }
	});
});

test('renders real demo frames and checks that another client cannot edit the wrong character', async () => {
	const project = await openDemoFixture();
	const { signal } = new AbortController();
	const result = await callTool(
		'render_frames',
		{
			characterId: doc.id,
			clipId: 'walk',
			directions: ['south', 'west'],
			frames: [0]
		},
		signal,
		'first'
	);
	expect(result.data).toMatchObject({ characterId: 'fixture:s2', clipId: 'walk', loop: true });
	expect(result.images).toHaveLength(1);
	const page = result.images![0].page;
	expect(page.columns).toEqual(['south', 'west']);
	expect(page.rows).toHaveLength(1);
	for (const cell of page.rows[0].cells) {
		expect(cell.covered).toBe(true);
		expect(cell.measured?.box).toBeTruthy();
	}

	const slot = project.manifest.slots.find(({ class: kind }) => kind !== 'base')!.id;
	gens.push({ draft: { rigId: doc.id, spec: { id: 'draft-one', slot } }, phase: 'review' });
	await callTool('wear_items', { characterId: doc.id, wear: ['draft-one'] }, signal, 'first');
	expect(doc.drafts).toEqual({ [slot]: 'draft-one' });
	expect(commit).not.toHaveBeenCalled();
	gens.length = 0;

	await callTool('open_character', { characterId: 'rig-other' }, signal, 'second');
	await expect(
		callTool('wear_items', { characterId: 'fixture:s2' }, signal, 'first')
	).rejects.toThrow('is not the open character');
	expect(openProject).toHaveBeenCalledOnce();
});

test('keeps the newly selected hand item when previewing a conflicting outfit', async () => {
	const project = await openDemoFixture();
	const sword = project.manifest.items.find(({ slot }) => slot === 'main_hand')!;
	const mainHand = project.manifest.slots.find(({ id }) => id === sword.slot)!;
	project.manifest.slots.push({ ...mainHand, id: 'off_hand', anchor: 'hand_l' });
	const shield = { ...sword, id: 'shield-preview', slot: 'off_hand', hides: ['main_hand'] };
	project.manifest.items.push(shield);
	view.items.main_hand = sword.id;
	doc.items = { ...view.items };
	await expect(
		callTool(
			'render_frames',
			{ clipId: 'walk', outfit: { off_hand: shield.id }, directions: ['south'], frames: [0] },
			new AbortController().signal
		)
	).resolves.toMatchObject({ data: { outfit: { main_hand: null, off_hand: shield.id } } });
	expect(view.items.main_hand).toBe(sword.id);
	expect(view.items.off_hand).toBeUndefined();

	// The temporary shield can hide the saved weapon without clearing the saved slot.
	doc.drafts.off_hand = shield.id;
	view.items = { body: project.manifest.rig.baseItem, off_hand: shield.id };
	await expect(
		callTool(
			'render_frames',
			{ clipId: 'walk', outfit: { off_hand: null }, directions: ['south'], frames: [0] },
			new AbortController().signal
		)
	).resolves.toMatchObject({ data: { outfit: { main_hand: sword.id, off_hand: null } } });
	expect(doc.drafts.off_hand).toBe(shield.id);
});

test('previews a draft id in the render outfit, as wear_items wears it, without wearing it', async () => {
	const project = await openDemoFixture();
	const hat = project.manifest.items.find(({ slot }) => slot !== 'body' && slot !== 'main_hand')!;
	const draft = { ...hat, id: 'draft-hat', status: 'draft' as const };
	project.manifest.items.push(draft);
	gens.push({ draft: { rigId: doc.id, spec: { id: draft.id, slot: hat.slot } }, phase: 'review' });
	await expect(
		callTool(
			'render_frames',
			{ clipId: 'walk', outfit: { [hat.slot]: draft.id }, directions: ['south'], frames: [0] },
			new AbortController().signal
		)
	).resolves.toMatchObject({ data: { outfit: { [hat.slot]: draft.id } } });
	expect(doc.drafts[hat.slot]).toBeUndefined();
	await expect(
		callTool(
			'render_frames',
			{ outfit: { [hat.slot]: 'draft-elsewhere' } },
			new AbortController().signal
		)
	).rejects.toMatchObject({ code: 'not_found' });
});

test.each(['undo', 'redo'] as const)(
	'%s refuses stale IDs even after the same step returns',
	async (tool) => {
		await openDemoFixture();
		const characterId = doc.id;
		const signal = new AbortController().signal;
		const step = { label: { key: 'renameSheet.titleRenameItem' } as Message };
		doc[tool] = [step];
		const nextId = async () => {
			const result = await callTool('inspect_character', { characterId, detail: 'full' }, signal);
			const { history } = result.data as { history: Record<typeof tool, { stepId: string }> };
			return history[tool].stepId;
		};
		const prior = await nextId();
		expect(await nextId()).toBe(prior);
		const invoke = tool === 'undo' ? undo : redo;
		const expectStale = () =>
			expect(callTool(tool, { characterId, expectedStepId: prior }, signal)).rejects.toMatchObject({
				code: 'not_ready'
			});

		doc[tool] = [...doc[tool], { label: step.label }];
		await expectStale();
		doc[tool] = [step];
		await expectStale();
		expect(invoke).not.toHaveBeenCalled();

		invoke.mockImplementationOnce(async (applied) => applied?.());
		const current = await nextId();
		expect(current).not.toBe(prior);
		historyBusy.mockReturnValueOnce(true);
		await expect(
			callTool(tool, { characterId, expectedStepId: current }, signal)
		).rejects.toMatchObject({
			code: 'busy'
		});
		expect(invoke).not.toHaveBeenCalled();
		await expect(
			callTool(tool, { characterId, expectedStepId: current }, signal)
		).resolves.toMatchObject({
			data: { saved: true }
		});
		expect(invoke).toHaveBeenCalledOnce();
	}
);

test('exports a named saved outfit without applying it to the active character', async () => {
	const project = await openDemoFixture();
	const outfit = project.manifest.presets[0];
	const source = { id: doc.id, project };
	const signal = new AbortController().signal;
	exportSource.mockResolvedValue(source);
	downloadOutfit.mockResolvedValue('saved');
	const live = { ...view.items };
	await expect(
		callTool('export_character', { outfitId: 'missing-outfit', delivery: 'download' }, signal)
	).rejects.toMatchObject({ code: 'not_found' });
	expect(downloadOutfit).not.toHaveBeenCalled();
	await expect(
		callTool(
			'export_character',
			{ outfitId: outfit.id, engine: 'godot', delivery: 'download' },
			signal
		)
	).resolves.toEqual({
		data: {
			result: 'started',
			characterId: doc.id,
			engine: 'godot',
			outfitId: outfit.id,
			delivery: 'started',
			package: 'normal',
			nextAction: expect.stringContaining('check their downloads')
		}
	});
	expect(downloadOutfit).toHaveBeenCalledWith(outfit.id, {
		source,
		engine: 'godot',
		signal,
		zipOptions: undefined
	});
	expect(view.items).toEqual(live);
	expect(commit).not.toHaveBeenCalled();
	expect(openProject).not.toHaveBeenCalled();
	expect(download).not.toHaveBeenCalled();
});

test('selects a later character render page without changing its evidence indices', async () => {
	const project = await openDemoFixture();
	const walk = project.manifest.rig.animations.find(({ id }) => id === 'walk')!;
	walk.cells = 32;
	const { signal } = new AbortController();
	const args = { characterId: doc.id, clipId: 'walk', scale: 2 };
	const all = await callTool('render_frames', args, signal);
	expect(all.images!.length).toBeGreaterThan(1);
	const selected = await callTool('render_frames', { ...args, imageIndex: 1 }, signal);
	expect(selected.images!.map(({ label }) => label)).toEqual([all.images![1].label]);
	// The later page keeps the same evidence list, so its indices match, and repeats nothing else.
	expect(selected.data).toEqual({ evidence: (all.data as { evidence: unknown }).evidence });
});

test('renders without a move and names valid moves, directions and slots', async () => {
	const project = await openDemoFixture();
	const moves = project.manifest.rig.animations.map(({ id }) => id);
	// With no move named, the render shows Standing ("default"), the demo's first clip.
	expect(moves[0]).toBe('default');
	const { signal } = new AbortController();
	const back = await callTool('render_frames', { directions: ['north'], frames: [0] }, signal);
	expect(back.data).toMatchObject({ characterId: doc.id, clipId: moves[0] });
	await expect(callTool('render_frames', { clipId: 'wave' }, signal)).rejects.toThrow(
		'Clips: default (standing pose), walk, cross-punch. Use add_move'
	);
	await expect(callTool('render_frames', { directions: ['back'] }, signal)).rejects.toThrow(
		/must be one of "south"/
	);
	await expect(callTool('render_frames', { outfit: { cape: null } }, signal)).rejects.toThrow(
		/No slot "cape"\. Slots: .*head/
	);
});

test('lists a large library page by page and reports an invalidated cursor', async () => {
	const { store } = await import('../../src/studio/state.svelte.ts');
	const before = store.projects;
	const projects = Array.from({ length: 121 }, (_, index) => ({
		id: `rig-${index}`,
		name: '😀'.repeat(200),
		savedAt: '',
		demo: false,
		dev: false,
		look: ''
	}));
	store.projects = projects;
	try {
		const { signal } = new AbortController();
		const first = await callTool('list_characters', {}, signal);
		const read = (result: typeof first) =>
			result.data as { characters: { id: string; name: string }[]; nextCursor: string | null };
		const next = await callTool('list_characters', { cursor: read(first).nextCursor }, signal);
		const last = await callTool('list_characters', { cursor: read(next).nextCursor }, signal);
		expect(
			[first, next, last].flatMap((result) => read(result).characters.map(({ id }) => id))
		).toEqual(projects.map(({ id }) => id));
		expect(read(first).characters[0].name).toBe(projects[0].name);
		expect(read(last).nextCursor).toBeUndefined();
		await expect(
			mcpResult(first, { name: 'list_characters', arguments: {} })
		).resolves.not.toHaveProperty('isError');
		await expect(callTool('list_characters', { cursor: 'removed' }, signal)).rejects.toThrow(
			'Start again'
		);
	} finally {
		store.projects = before;
	}
});

test('pages a large wardrobe within the MCP cap and keeps image indices independent', async () => {
	const { manifest } = await openDemoFixture();
	const { signal } = new AbortController();
	const original = await callTool('inspect_character', { detail: 'full' }, signal);
	type ItemSummary = { id: string; name: string; slot: string; exportId: string };
	type Inspection = {
		items: ItemSummary[];
		pagination?: Record<string, { total: number; nextOffset: number | null }>;
	};
	const read = (result: typeof original) => result.data as Inspection;
	// The independent action catalog can need multiple pages even when the wardrobe fits on one page.
	expect(read(original).pagination?.items).toBeUndefined();
	expect(read(original).pagination?.actionPresets?.nextOffset).toBeGreaterThan(0);
	const sword = manifest.items.find(({ id }) => id === 'sword_steel')!;
	const summary = read(original).items.find(({ id }) => id === sword.id)!;
	const copies = Array.from({ length: 320 }, (_, index) => ({
		...sword,
		id: `wardrobe-sword-${index}`,
		exportId: `festival-sword-${index}`,
		name: `Sword ${index} 🗡️ "Festival" \\ ${'式典用の剣'.repeat(35)}`
	}));
	manifest.items.push(...copies);
	const expected = [
		...read(original).items,
		...copies.map(({ id, name, exportId }) => ({ ...summary, id, name, exportId }))
	];
	const unlimited = JSON.stringify({ ...(original.data as object), items: expected });
	expect(
		Buffer.byteLength(JSON.stringify({ content: [{ type: 'text', text: unlimited }] }))
	).toBeGreaterThan(100 * 1024);

	const first = await callTool('inspect_character', { detail: 'full' }, signal);
	const items: ItemSummary[] = [...read(first).items];
	let nextOffset: number | null | undefined = read(first).pagination!.items.nextOffset;
	expect(nextOffset).toBe(items.length);
	expect(read(first).pagination!.items.total).toBe(expected.length);
	await expect(
		mcpResult(first, { name: 'inspect_character', arguments: {} })
	).resolves.not.toHaveProperty('isError');
	while (nextOffset !== undefined) {
		const page = await callTool(
			'inspect_character',
			{ section: 'items', offset: nextOffset },
			signal
		);
		await expect(
			mcpResult(page, { name: 'inspect_character', arguments: {} })
		).resolves.not.toHaveProperty('isError');
		expect(page.data).not.toHaveProperty('moves');
		const current = read(page);
		expect(current.items.length).toBeGreaterThan(0);
		items.push(...current.items);
		// The last page leaves nextOffset out, and with it the pagination it was the only field of.
		nextOffset = current.pagination?.items?.nextOffset;
		expect(nextOffset).toBe(items.length < expected.length ? items.length : undefined);
	}
	// detail full keeps default fields that the section pages leave out.
	expect(withoutDefaults(items as unknown as Json)).toEqual(
		withoutDefaults(expected as unknown as Json)
	);

	manifest.rig.animations.find(({ id }) => id === 'walk')!.cells = 32;
	const args = { images: true, clipId: 'walk', scale: 2 };
	const all = await callTool('inspect_character', args, signal);
	expect(all.images!.length).toBeGreaterThan(1);
	const selected = await callTool(
		'inspect_character',
		{ ...args, imageIndex: 1, section: 'items', offset: items.length - 1 },
		signal
	);
	expect(selected.images!.map(({ label }) => label)).toEqual([all.images![1].label]);
	// A later image page carries only its image and the evidence list, not the section again.
	expect(selected.data).toEqual({ evidence: (all.data as { evidence: unknown }).evidence });

	const last = copies.at(-1)!;
	last.name = '🗡️"'.repeat(6000);
	const entryArgs = { section: 'items', offset: items.length - 1 };
	const parts: string[] = [];
	let part: number | undefined = 0;
	while (part !== undefined) {
		const page = await callTool(
			'inspect_character',
			part === 0 ? entryArgs : { ...entryArgs, part },
			signal
		);
		await expect(
			mcpResult(page, { name: 'inspect_character', arguments: {} })
		).resolves.not.toHaveProperty('isError');
		const { entry } = page.data as { entry: { json: string; nextPart?: number } };
		parts.push(entry.json);
		expect(entry.nextPart).toBe(entry.nextPart === undefined ? undefined : parts.length);
		part = entry.nextPart;
	}
	expect(JSON.parse(parts.join(''))).toEqual({ ...expected.at(-1), name: last.name });
});

test('the dress recipe accepts only items that stop in review', async () => {
	const { recipes } = await import('../../src/studio/automation/overview.ts');
	expect(recipes(() => true).dress).toMatch(
		/If review, inspect_item then accept_draft; if saved, it is already kept/
	);
});

test('can return the worn and source sheets by evidence index within the MCP image cap', async () => {
	const project = await openDemoFixture();
	const item = project.manifest.items.find(({ id }) => id === 'sword_steel')!;
	item.dressed = { south: project.images.keys().next().value! as `sha256:${string}` };
	const { signal } = new AbortController();
	const args = {
		characterId: doc.id,
		itemId: item.id,
		clipId: 'walk',
		directions: ['south'],
		frames: [0],
		source: true
	};
	const encode = vi.spyOn(evidence, 'encodeSheet').mockResolvedValue('cG5n');
	const all = await callTool('inspect_item', args, signal);
	expect(all.images?.map(({ page }) => page.kind)).toEqual(['item', 'worn', 'source']);
	const delivered = (data: Record<string, unknown>) =>
		expect.objectContaining({
			type: 'text',
			text: expect.stringContaining(JSON.stringify(data).slice(1, -1))
		});
	await expect(mcpResult(all, { name: 'inspect_item', arguments: args })).resolves.toEqual({
		content: [
			delivered({ status: 'delivered', delivered: 3, produced: 3, pageCount: 3, imageIndex: 0 }),
			expect.objectContaining({ type: 'image' })
		]
	});
	expect(encode).toHaveBeenCalledExactlyOnceWith(
		all.images![0].page,
		all.images!.slice(1).map(({ page }) => page)
	);

	for (const [imageIndex, kind] of [
		[1, 'worn'],
		[2, 'source']
	] as const) {
		encode.mockClear();
		const result = await callTool('inspect_item', { ...args, imageIndex }, signal);
		expect(result.images?.map(({ page }) => page.kind)).toEqual([kind]);
		expect(result.data).toMatchObject({
			evidence: [{ kind: 'item' }, { kind: 'worn' }, { kind: 'source' }]
		});
		await expect(
			mcpResult(result, { name: 'inspect_item', arguments: { ...args, imageIndex } })
		).resolves.toEqual({
			content: [
				delivered({ status: 'delivered', delivered: 1, produced: 1, pageCount: 3, imageIndex }),
				expect.objectContaining({ type: 'image' })
			]
		});
		expect(encode).toHaveBeenCalledExactlyOnceWith(result.images![0].page, []);
	}

	encode.mockResolvedValue('a'.repeat(100 * 1024));
	const large = await callTool('inspect_item', { ...args, imageIndex: 2 }, signal);
	// This single frame and facing was tried at source scale, so there is no smaller request for this target.
	const omitted = await mcpResult(large, {
		name: 'inspect_item',
		arguments: { ...args, imageIndex: 2 }
	});
	expect(omitted.isError).toBeUndefined();
	expect(omitted.content).toHaveLength(1);
	const status = JSON.parse((omitted.content[0] as { text: string }).text).imageDelivery;
	expect(status).toMatchObject({
		status: 'omitted',
		delivered: 0,
		reason: 'size_limit',
		imageIndex: 2,
		nextImageIndex: null,
		retry: null
	});
	expect(encode).toHaveBeenLastCalledWith(expect.objectContaining({ scale: 1 }), []);
	expect(status.note).not.toMatch(/renumber/);
	await expect(callTool('inspect_item', { ...args, imageIndex: 3 }, signal)).rejects.toThrow(
		'imageIndex'
	);
});

test.each(['undo', 'redo'] as const)(
	'%s requires Studio to confirm that the step applied',
	async (name) => {
		await openDemoFixture();
		const run = name === 'undo' ? undo : redo;
		const { signal } = new AbortController();
		const args = { characterId: doc.id };
		const entry = { label: { key: 'common.undo' } as Message };
		doc[name] = [entry];
		run.mockImplementationOnce(async () => {
			// An obsolete step is dropped after Studio refuses it.
			doc[name] = [];
		});
		await expect(callTool(name, args, signal)).rejects.toMatchObject({ code: 'failed' });
		expect(save).not.toHaveBeenCalled();

		doc[name] = [entry];
		run.mockImplementationOnce(async (applied) => {
			doc[name] = [];
			doc[name === 'undo' ? 'redo' : 'undo'] = [entry];
			applied?.();
		});
		await expect(callTool(name, args, signal)).resolves.toMatchObject({ data: { saved: true } });
		expect(save).toHaveBeenCalledOnce();
	}
);

// A browser download only starts: it must never read as a verified file.
test.each([
	['saved', 'started', { delivery: 'started', package: 'normal' }],
	['recovery', 'recovery_started', { delivery: 'started', package: 'recovery' }],
	['pending', 'pending', { delivery: 'pending', package: 'normal' }],
	['failed', 'failed', {}]
])('reports export download status %s as %s', async (status, result, delivery) => {
	await openDemoFixture();
	const { signal } = new AbortController();
	const args = { characterId: doc.id };
	download.mockResolvedValue(status);
	const { data } = await callTool('export_character', { ...args, delivery: 'download' }, signal);
	expect(data).toMatchObject({ ...args, result, engine: 'generic', ...delivery });
	if (!('delivery' in delivery)) expect(data).not.toHaveProperty('delivery');
	if (status === 'recovery') expect(data).toHaveProperty('packageNote');
	expect(download).toHaveBeenCalledWith(doc.id, undefined, signal, undefined, undefined);
});

/** The demo's items are copies without a saved design; this one gets the design pose_equipment poses from. */
function withDesign(project: Project, item: Item) {
	Object.assign(item, {
		route: 'skeleton-pose',
		key: 'green',
		baseHash: project.manifest.rig.baseHash,
		dressed: { south: 'design' }
	});
}

test('an export names the worn item moves it has no frames for and poses them', async () => {
	// Without Standing art joint follow cannot show the item there (coverageGaps.ts), so the frames are a real gap.
	const project = withoutStanding(structuredClone(await openDemoFixture()));
	const [unworn, item] = project.manifest.items.filter(
		({ id, status }) => id !== project.manifest.rig.baseItem && status === 'accepted'
	);
	withDesign(project, item);
	for (const layer of [...item.layers, ...unworn.layers]) delete layer.cells?.walk?.south;
	exportSource.mockResolvedValue({
		id: doc.id,
		project,
		look: { items: { [item.slot]: item.id }, variants: {} }
	});
	download.mockResolvedValue('saved');
	const { data } = await callTool(
		'export_character',
		{ characterId: doc.id, delivery: 'download' },
		new AbortController().signal
	);
	const gap = { itemId: item.id, item: item.name, moveId: 'walk' };
	expect(data).toMatchObject({
		missingCoverage: expect.arrayContaining([
			{ ...gap, directions: expect.arrayContaining(['south']), fixable: 'pose' }
		])
	});
	expect(JSON.stringify(data)).not.toContain(`"itemId":"${unworn.id}"`);
	expect((data as { next: unknown[] }).next).toContainEqual(
		expect.objectContaining({
			tool: 'pose_equipment',
			why: expect.stringContaining('Pose it (paid)'),
			args: expect.objectContaining({ itemId: item.id })
		})
	);
});

test('a saved item names only its own missing moves, so its next step poses it with real ids', async () => {
	const project = withoutStanding(structuredClone(await openDemoFixture()));
	const [other, item] = project.manifest.items.filter(
		({ id, status }) => id !== project.manifest.rig.baseItem && status === 'accepted'
	);
	withDesign(project, item);
	for (const layer of [...item.layers, ...other.layers]) delete layer.cells?.walk?.south;
	exportSource.mockResolvedValue({
		id: doc.id,
		project,
		look: { items: { [item.slot]: item.id, [other.slot]: other.id }, variants: {} }
	});
	const { data } = await callTool(
		'inspect_item',
		{
			detail: 'full',
			characterId: doc.id,
			itemId: item.id,
			clipId: 'walk',
			directions: ['south'],
			frames: [0]
		},
		new AbortController().signal
	);
	const gaps = (data as { missingCoverage: { itemId: string; moveId: string }[] }).missingCoverage;
	expect(gaps[0]).toMatchObject({ itemId: item.id, moveId: 'walk' });
	expect(gaps.every(({ itemId }) => itemId === item.id)).toBe(true);
	expect((data as { next: unknown[] }).next).toContainEqual(
		expect.objectContaining({
			tool: 'pose_equipment',
			args: { characterId: doc.id, itemId: item.id, moveId: 'walk' }
		})
	);
});

test('an export gap says when the item has no design to pose or the body lacks the facing', async () => {
	const project = structuredClone(await openDemoFixture());
	const m = project.manifest;
	const item = m.items.find(({ id, status }) => id !== m.rig.baseItem && status === 'accepted')!;
	const base = m.items.find(({ id }) => id === m.rig.baseItem)!;
	for (const layer of item.layers) delete layer.cells?.walk?.south;
	for (const layer of [...item.layers, ...base.layers]) delete layer.cells?.walk?.north;
	exportSource.mockResolvedValue({
		id: doc.id,
		project,
		look: { items: { [item.slot]: item.id }, variants: {} }
	});
	download.mockResolvedValue('saved');
	const { data } = await callTool(
		'export_character',
		{ characterId: doc.id, delivery: 'download' },
		new AbortController().signal
	);
	const gaps = (data as { missingCoverage: Record<string, unknown>[] }).missingCoverage.filter(
		(gap) => gap.moveId === 'walk'
	);
	expect(gaps).toHaveLength(2);
	expect(gaps).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ directions: ['north'], fixable: 'bodyMissing' }),
			expect.objectContaining({
				directions: ['south'],
				fixable: 'remake',
				slot: item.slot,
				prompt: item.prompt
			})
		])
	);
	expect((data as { next: { tool: string }[] }).next.map(({ tool }) => tool)).toEqual([
		'create_item',
		'add_move'
	]);
});

test('routes an engine ZIP request through the shared Studio download', async () => {
	await openDemoFixture();
	const args = {
		characterId: doc.id,
		engine: 'godot',
		delivery: 'download',
		options: { includeEditable: false, dressedCharacterSheets: true, mirroredFrames: true }
	};
	const { signal } = new AbortController();
	download.mockResolvedValue('saved');
	await expect(callTool('export_character', args, signal)).resolves.toMatchObject({
		data: { characterId: doc.id, engine: 'godot', result: 'started', delivery: 'started' }
	});
	expect(download).toHaveBeenCalledWith(doc.id, 'godot', signal, undefined, args.options);
	download.mockClear();
	await expect(
		callTool('export_character', { ...args, options: { directionStrips: true } }, signal)
	).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('generic') });
	expect(download).not.toHaveBeenCalled();
});

test('keeps an already-saved selection visible by applying Studio hand preview rules', async () => {
	const project = await openDemoFixture();
	const item = project.manifest.items.find(({ slot }) => slot === 'main_hand')!;
	doc.items = { main_hand: item.id };
	view.items.off_hand = 'shared-preview';
	reconcileWornPreview.mockImplementation((slot) => {
		expect(slot).toBe('main_hand');
		delete view.items.off_hand;
		view.items.main_hand = item.id;
	});
	await expect(
		callTool('wear_items', { characterId: doc.id, wear: [item.id] }, new AbortController().signal)
	).resolves.toMatchObject({ data: { changed: true, worn: { main_hand: item.id } } });
	expect(commit).not.toHaveBeenCalled();
});

test('shows shared drafts without disclosing their paid receipt lookup identifiers', async () => {
	await openDemoFixture();
	gens.push({
		draft: {
			rigId: doc.id,
			spec: { id: 'hat-draft', slot: 'head' },
			activityScope: 'paid:private'
		},
		input: { name: 'Hat', slot: 'head', prompt: 'A pointed hat' },
		phase: 'review'
	});
	const { data } = await callTool(
		'inspect_character',
		{ characterId: doc.id, detail: 'full' },
		new AbortController().signal,
		'second'
	);
	expect(data).toMatchObject({ drafts: [{ id: 'hat-draft', name: 'Hat' }] });
	expect(JSON.stringify(data)).not.toContain('paid:private');
});

test('an Activity wait on ids with an explicit wait ignores progress and wakes when the work settles', async () => {
	await openDemoFixture();
	const activityId = 'paid:waited-item';
	const receipt = { activityId, kind: 'item', outcome: 'running', percent: 10 };
	paidActivity.mockImplementation(async () => ({ agentWork: [receipt], budget: null }));
	vi.useFakeTimers();
	try {
		const pending = callTool(
			'get_activity',
			{ ids: [activityId], waitSeconds: 5 },
			new AbortController().signal,
			'first'
		);
		const finished = vi.fn();
		void pending.then(finished);
		await vi.advanceTimersByTimeAsync(0);
		receipt.percent = 80;
		await vi.advanceTimersByTimeAsync(1_000);
		expect(finished).not.toHaveBeenCalled();
		receipt.outcome = 'saved';
		await vi.advanceTimersByTimeAsync(1_000);
		const { data } = await pending;
		expect(data).toMatchObject({
			changed: true,
			stillRunning: false,
			activities: [{ activityId, outcome: 'saved' }]
		});
	} finally {
		vi.useRealTimers();
	}
});

test('an AI app known to allow long calls waits past 50 seconds, by the name its call carries', async () => {
	await openDemoFixture();
	const activityId = 'paid:long-wait';
	paidActivity.mockImplementation(async () => ({
		agentWork: [{ activityId, kind: 'item', outcome: 'running' }],
		budget: null
	}));
	vi.useFakeTimers();
	try {
		const wait = (client?: string) => {
			const { signal } = new AbortController();
			if (client)
				bindContext(signal, { transport: 'desktop', session: 'first', modes: [], client });
			const finished = vi.fn();
			void callTool('get_activity', { ids: [activityId], waitSeconds: 110 }, signal, 'first').then(
				finished
			);
			return finished;
		};
		const unnamed = wait();
		await vi.advanceTimersByTimeAsync(51_000);
		expect(unnamed).toHaveBeenCalledOnce();
		const opencode = wait('opencode');
		await vi.advanceTimersByTimeAsync(55_000);
		expect(opencode).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(56_000);
		expect(opencode).toHaveBeenCalledOnce();
	} finally {
		vi.useRealTimers();
	}
});

test('activity waits through progress and returns one concise entry when work settles', async () => {
	await openDemoFixture();
	const activityId = 'paid:compact-item';
	const receipt = {
		activityId,
		kind: 'item',
		outcome: 'queued',
		percent: 10,
		quote: 'long quote',
		draftId: 'hat'
	};
	paidActivity.mockImplementation(async () => ({ agentWork: [receipt], budget: null }));
	vi.useFakeTimers();
	try {
		const args = {};
		const pending = callTool('get_activity', args, new AbortController().signal, 'first');
		const finished = vi.fn();
		void pending.then(finished);
		await vi.advanceTimersByTimeAsync(0);
		receipt.outcome = 'running';
		receipt.percent = 80;
		await vi.advanceTimersByTimeAsync(1_000);
		expect(finished).not.toHaveBeenCalled();
		receipt.outcome = 'saved';
		await vi.advanceTimersByTimeAsync(1_000);
		const { data } = await pending;
		expect(data).toMatchObject({
			changed: true,
			stillRunning: false,
			activities: [
				{
					activityId,
					kind: 'item',
					outcome: 'saved'
				}
			]
		});
		expect(data).not.toHaveProperty('queue');
		expect(data).not.toHaveProperty('matched');
		expect(JSON.stringify(data)).not.toContain('long quote');
		const full = await callTool(
			'get_activity',
			{ ...args, detail: 'full' },
			new AbortController().signal,
			'first'
		);
		expect(full.data).toMatchObject({ agentWork: [{ activityId, quote: 'long quote' }] });
	} finally {
		vi.useRealTimers();
	}
});

test('Activity without ids shows Studio drafts but both modes suggest actions only for agent work', async () => {
	await openDemoFixture();
	gens.push({
		draft: { rigId: doc.id, spec: { id: 'studio-draft', slot: 'head' }, calls: [] },
		input: { name: 'Studio hat', slot: 'head', prompt: 'A tall hat' },
		phase: 'review'
	});
	paidActivity.mockResolvedValue({
		agentWork: [
			{
				activityId: 'paid:own',
				kind: 'item',
				outcome: 'review',
				characterId: doc.id,
				draftId: 'agent-draft'
			}
		],
		budget: null
	});
	const { signal } = new AbortController();
	const concise = await callTool('get_activity', {}, signal, 'first');
	const full = await callTool('get_activity', { detail: 'full' }, signal, 'first');
	const next = [
		{
			tool: 'inspect_item',
			args: { characterId: doc.id, draftId: 'agent-draft' },
			why: expect.stringContaining('candidateId')
		}
	];
	expect(concise.data).toMatchObject({
		activities: [
			{ draftId: 'agent-draft' },
			{
				draftId: 'studio-draft',
				outcome: 'review',
				candidateId: expect.stringMatching(/^[a-f0-9]{16}$/)
			}
		],
		next
	});
	expect(full.data).toMatchObject({ next });
});

test('Activity reports a waited-on id that vanishes', async () => {
	const activityId = 'paid:vanishing';
	paidActivity
		.mockResolvedValueOnce({ agentWork: [{ activityId, outcome: 'running' }], budget: null })
		.mockResolvedValue({ agentWork: [], budget: null });
	vi.useFakeTimers();
	try {
		const { signal } = new AbortController();
		const pending = callTool('get_activity', { ids: [activityId] }, signal, 'first');
		await vi.advanceTimersByTimeAsync(1_000);
		await expect(pending).resolves.toEqual({
			data: {
				activities: [{ activityId, outcome: 'not_found' }],
				changed: true,
				stillRunning: false
			}
		});
	} finally {
		vi.useRealTimers();
	}
});

test('concise Activity retains decisions about charges, saved items and fitting failures', async () => {
	const detail = {
		activityId: 'paid:fit',
		kind: 'equipment',
		outcome: 'stopped',
		chargePending: true,
		chargeNote: 'Do not tell the user what it cost yet.',
		itemOutcomes: [
			{ itemId: 'hat', outcome: 'saved' },
			{ itemId: 'boots', outcome: 'stopped' }
		],
		facingGates: { south: 'No joints found' },
		canceledBeforeSubmit: true,
		keptReviewId: 'review',
		hasPendingJobs: null
	};
	paidActivity.mockResolvedValue({
		agentWork: [{ ...detail, quote: 'original quote' }],
		budget: null
	});
	const { signal } = new AbortController();
	const { data } = await callTool(
		'get_activity',
		{ ids: [detail.activityId], waitSeconds: 0 },
		signal,
		'first'
	);
	expect(data).toMatchObject({
		activities: [detail],
		moreDetail: 'Use detail full for quotes, draft prompts and recovery diagnostics.'
	});
	expect(JSON.stringify(data)).not.toContain('original quote');
});

test('a plain Activity lookup returns immediately during unrelated Studio work', async () => {
	const snapshot = queue.snapshot();
	vi.spyOn(queue, 'snapshot').mockReturnValue({
		...snapshot,
		counts: { ...snapshot.counts, running: 1 }
	});
	paidActivity.mockResolvedValue({ agentWork: [], budget: null });
	vi.useFakeTimers();
	try {
		const { signal } = new AbortController();
		const finished = vi.fn();
		const lookup = callTool('get_activity', {}, signal, 'first').then(finished);
		await vi.advanceTimersByTimeAsync(0);
		// Unrelated Studio work is neither waited for nor suggested as the next wait.
		expect(finished).toHaveBeenCalledExactlyOnceWith({
			data: { stillRunning: false, changed: false }
		});
		await lookup;
	} finally {
		vi.useRealTimers();
	}
});

test('character summary points to detailed sections without embedding their rows', async () => {
	await openDemoFixture();
	const signal = new AbortController().signal;
	const { data } = await callTool('inspect_character', {}, signal);
	expect(data).toMatchObject({
		id: doc.id,
		sections: { categories: expect.any(Number) },
		clips: expect.any(Array),
		// Slot ids and item ids are enough to create or wear an item without a detail full read.
		slots: expect.arrayContaining(['head']),
		items: expect.arrayContaining([
			expect.objectContaining({ id: expect.any(String), slot: expect.any(String) })
		])
	});
	expect(data).not.toHaveProperty('categories');
	expect(data).not.toHaveProperty('mountSeatOffsets');
	await expect(
		callTool('inspect_character', { section: 'categories' }, signal)
	).resolves.toMatchObject({
		data: { categories: expect.arrayContaining([expect.objectContaining({ slot: 'head' })]) }
	});
});

test('a reconnected app sees an earlier connection’s generating draft and is told to wait for it', async () => {
	await openDemoFixture();
	paidActivity.mockResolvedValue({ agentWork: [], budget: null });
	gens.push({
		draft: { rigId: doc.id, spec: { id: 'hood', slot: 'head' }, activityScope: 'paid:earlier' },
		input: { name: 'Hood', slot: 'head', prompt: 'A fur hood' },
		phase: 'running' as 'review'
	});
	const { signal } = new AbortController();
	const { data } = await callTool(
		'get_activity',
		{ detail: 'full', waitSeconds: 0 },
		signal,
		'second'
	);
	expect(data).toMatchObject({
		itemDrafts: [{ id: 'hood', outcome: 'running', ownedByThisConnection: false }],
		stillRunning: true
	});
	// Waiting needs ids and progress, not what another connection asked for.
	expect((data as { itemDrafts: object[] }).itemDrafts[0]).not.toHaveProperty('qaWarnings');
	expect(JSON.stringify(data)).not.toMatch(/fur hood|Hood|"head"/);
	// A partial preview is still changing, so a running draft is never reviewable.
	store.results.hood = { preview: view.project } as (typeof store.results)[string];
	try {
		await expect(
			callTool('inspect_item', { characterId: doc.id, draftId: 'hood' }, signal)
		).rejects.toMatchObject({
			code: 'not_ready',
			message: expect.stringMatching(/still generating.*waitSeconds 25; do not cancel or restart/)
		});
	} finally {
		delete store.results.hood;
	}
});

test('inspecting a draft that saved meanwhile shows the saved item it became', async () => {
	await openDemoFixture();
	vi.spyOn(evidence, 'encodeSheet').mockResolvedValue('cG5n');
	const { signal } = new AbortController();
	const args = { characterId: doc.id, clipId: 'walk', directions: ['south'], frames: [0] };
	const { data } = await callTool('inspect_item', { ...args, draftId: 'sword_steel' }, signal);
	expect(data).toMatchObject({ id: 'sword_steel', status: 'accepted' });
	await expect(
		callTool('inspect_item', { ...args, draftId: 'never-made' }, signal)
	).rejects.toMatchObject({ code: 'not_found', message: expect.stringContaining('No draft') });
});

test('a coverage read failure after a finished export is reported beside it, not as an error', async () => {
	exportSource.mockRejectedValue(new Error('unreadable'));
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	await expect(missingCoverage('rig-other')).resolves.toEqual({ coverageUnavailable: true });
	expect(warn).toHaveBeenCalledOnce();
});

test('copying the demo again says it returned the existing copy', async () => {
	await openDemoFixture();
	readCharacterForExport.mockResolvedValue({ project: view.project });
	saveCopy.mockResolvedValue('rig-demo-copy');
	const get = vi.spyOn(db, 'get').mockResolvedValue(undefined);
	const { signal } = new AbortController();
	expect((await callTool('copy_demo_character', {}, signal)).data).toMatchObject({
		characterId: 'rig-demo-copy',
		reused: false
	});
	// Named as the demo's copy, so a demo that rides itself stays riding itself.
	expect(saveCopy.mock.calls[0][2]).toBe('fixture:s2');
	get.mockResolvedValue({ id: 'rig-demo-copy' });
	expect((await callTool('copy_demo_character', {}, signal)).data).toMatchObject({
		reused: true,
		note: expect.stringContaining('No new copy')
	});
});

test('shows another connection’s paid queue jobs only while they run, marked as not owned', async () => {
	const job = {
		id: 'job-one',
		state: 'running',
		activityScope: 'paid:one',
		label: 'Creating item',
		gens: 1,
		usd: 0.01,
		jobs: []
	} as unknown as JobRec;
	const snapshot = queue.snapshot();
	const mock = vi.spyOn(queue, 'snapshot').mockReturnValue({ ...snapshot, jobs: [job] });
	paidActivity.mockImplementation(async (session) => ({
		agentWork: session === 'first' ? [{ activityId: 'paid:one', outcome: 'running' }] : [],
		budget: null
	}));
	const { signal } = new AbortController();
	try {
		const args = { ids: [job.id] };
		const result = await callTool(
			'get_activity',
			{ ...args, detail: 'full', waitSeconds: 0 },
			signal,
			'first'
		);
		expect(result.data).toMatchObject({ matched: [{ id: job.id }], stillRunning: true });
		expect(paidActivity).toHaveBeenCalledWith('first', [job.id, job.activityScope], [job.id]);
		// A reconnected app must wait for running work it may have started, not buy it again.
		expect(
			(
				await callTool(
					'get_activity',
					{ ...args, detail: 'full', waitSeconds: 0 },
					signal,
					'second'
				)
			).data
		).toMatchObject({
			matched: [{ id: job.id, ownedByThisConnection: false }],
			stillRunning: true,
			next: [{ tool: 'get_activity', why: expect.stringContaining('do not cancel or restart') }]
		});
		// A lost job may have been charged, so it stays visible after it stops running.
		job.state = 'lost';
		expect(
			(
				await callTool(
					'get_activity',
					{ ...args, detail: 'full', waitSeconds: 0 },
					signal,
					'second'
				)
			).data
		).toMatchObject({
			matched: [{ id: job.id, state: 'lost', ownedByThisConnection: false }]
		});
		job.state = 'done';
		await expect(
			callTool('get_activity', { ...args, detail: 'full', waitSeconds: 0 }, signal, 'second')
		).rejects.toMatchObject({
			code: 'not_found'
		});
	} finally {
		mock.mockRestore();
	}
});

test('Activity marks a different session’s running Move as not owned', async () => {
	moveWorkBlock.mockReturnValue('busy');
	moving.spec = { id: 'running-move', activityScope: 'paid:other' };
	moving.projectId = 'rig-other';
	paidActivity.mockResolvedValue({ agentWork: [], budget: null });
	const result = await callTool(
		'get_activity',
		{ detail: 'full', waitSeconds: 0 },
		new AbortController().signal,
		'other'
	);
	expect(result.data).toMatchObject({
		move: { move: 'running-move', running: true, ownedByThisConnection: false },
		stillRunning: true
	});
});

test.each(['stopped_work'] as const)(
	'Activity reports %s without leaking a different session’s Move',
	async (block) => {
		moveWorkBlock.mockReturnValue(block);
		moving.spec = { id: 'private-move', activityScope: 'paid:other' };
		moving.projectId = 'rig-private';
		paidActivity.mockResolvedValue({ agentWork: [], budget: null });
		const result = await callTool(
			'get_activity',
			{ detail: 'full', waitSeconds: 0 },
			new AbortController().signal,
			'other'
		);
		expect(result.data).toMatchObject({
			move: null,
			moveAdmission: { code: block, nextAction: expect.any(String) }
		});
		expect(JSON.stringify(result.data)).not.toMatch(/private-move|rig-private|paid:other/);
		expect(stoppedMoveDetails).not.toHaveBeenCalled();
	}
);

test('Activity reports partial stopped work and preserves receipt charge uncertainty', async () => {
	moveWorkBlock.mockReturnValue('stopped_work');
	moving.spec = { id: 'walk', activityScope: 'paid:walk' };
	moving.projectId = 'rig-other';
	moving.error = 'Saved partial work before stopping';
	stoppedMoveDetails.mockReturnValue({
		partialResultSaved: true,
		hasPendingJobs: true,
		repairReviewPending: false,
		mayHaveUnknownCharge: false
	});
	paidActivity.mockResolvedValue({
		agentWork: [{ activityId: 'paid:walk', mayHaveUnknownCharge: true }],
		budget: null
	});
	const result = await callTool(
		'get_activity',
		{ detail: 'full', waitSeconds: 0 },
		new AbortController().signal,
		'first'
	);
	expect(result.data).toMatchObject({
		move: {
			outcome: 'stopped',
			partialResultSaved: true,
			hasPendingJobs: true,
			mayHaveUnknownCharge: true,
			nextAction: expect.stringMatching(/review_paid_attempt.*recovery options/)
		},
		moveAdmission: {
			nextAction: expect.stringMatching(/review_paid_attempt.*recovery options/)
		}
	});
	stoppedMoveDetails.mockReturnValue({
		partialResultSaved: true,
		hasPendingJobs: false,
		repairReviewPending: true
	});
	const review = await callTool(
		'get_activity',
		{ detail: 'full', waitSeconds: 0 },
		new AbortController().signal,
		'first'
	);
	expect(review.data).toMatchObject({
		move: {
			repairReviewPending: true,
			nextAction: expect.stringMatching(/review_item_fix, then accept_item_fix or delete_result/)
		},
		moveAdmission: {
			nextAction: expect.stringMatching(/review_item_fix, then accept_item_fix or delete_result/)
		}
	});
	stoppedMoveDetails.mockReturnValue({ hasPendingJobs: null, mayHaveUnknownCharge: null });
	const unknown = await callTool(
		'get_activity',
		{ detail: 'full', waitSeconds: 0 },
		new AbortController().signal,
		'first'
	);
	expect(unknown.data).toMatchObject({
		stillRunning: false,
		move: {
			hasPendingJobs: null,
			nextAction: expect.stringMatching(/pending is unknown.*get_activity again/i)
		}
	});
	moving.queued = [{ projectId: 'rig-other', spec: { id: 'run' } }];
	stoppedMoveDetails.mockReturnValue({ hasPendingJobs: false });
	const queued = await callTool(
		'get_activity',
		{ detail: 'full', waitSeconds: 0 },
		new AbortController().signal,
		'first'
	);
	expect(queued.data).toMatchObject({
		moveAdmission: { nextAction: expect.stringMatching(/ask the user.*moves waiting/i) }
	});
});

test('a Compact proxy runs the tool it names, only within its own risk class', async () => {
	const args = { activityId: 'paid:stopped', characterId: doc.id, action: 'dismiss' };
	paidTools.resolve_stopped_move.mockResolvedValueOnce({ data: { dismissed: true } });
	const signal = new AbortController().signal;
	const proxy = (name: string, tool: string, inner: object = args) =>
		callTool(name, { tool, arguments: inner }, signal, 'client-a', undefined, 'desktop', 'compact');
	await expect(proxy('pixeldoll_change', 'resolve_stopped_move')).resolves.toMatchObject({
		data: { dismissed: true }
	});
	expect(paidTools.resolve_stopped_move).toHaveBeenCalledExactlyOnceWith(
		args,
		expect.any(AbortSignal),
		'client-a',
		undefined
	);
	// A read proxy never runs a change, and a change proxy never a permanent delete: the refusal names the right one.
	await expect(proxy('pixeldoll_read', 'resolve_stopped_move')).rejects.toMatchObject({
		code: 'invalid',
		next: [{ tool: 'pixeldoll_change', args: { tool: 'resolve_stopped_move', arguments: args } }]
	});
	await expect(
		proxy('pixeldoll_change', 'delete_trash_entry', { entryId: 'trash:1' })
	).rejects.toMatchObject({ code: 'invalid', next: [{ tool: 'pixeldoll_delete' }] });
	await expect(proxy('pixeldoll_change', 'pixeldoll_read')).rejects.toMatchObject({
		code: 'invalid'
	});
	// Discovery hides intake tools without a folder picker, but desktop still runs them by name, so the risk class holds.
	expect(isListed('desktop', 'apply_import')).toBe(false);
	await expect(proxy('pixeldoll_read', 'apply_import', {})).rejects.toMatchObject({
		code: 'invalid',
		next: [{ tool: 'pixeldoll_change' }]
	});
	await expect(proxy('pixeldoll_change', 'no_such_tool')).rejects.toMatchObject({
		code: 'not_found'
	});
	expect(paidTools.resolve_stopped_move).toHaveBeenCalledOnce();
	// Only the desktop broker serves profiles.
	await expect(
		callTool('pixeldoll_read', { tool: 'list_trash' }, signal, undefined, undefined, 'assistant')
	).rejects.toMatchObject({ code: 'unsupported' });
});

test('deleting a result passes only its target and selects deletion on dual-purpose handlers', () => {
	const at = { characterId: doc.id };
	expect(routed('delete_result', { result: 'draft', ...at, draftId: 'd1' })).toEqual([
		'delete_draft',
		{ ...at, draftId: 'd1' }
	]);
	expect(
		routed('delete_result', { result: 'move', ...at, moveId: 'm1', candidateId: 'c1' })
	).toEqual(['delete_new_move', { ...at, moveId: 'm1', candidateId: 'c1' }]);
	expect(routed('delete_result', { result: 'state', ...at, stateId: 's1' })).toEqual([
		'delete_new_state',
		{ ...at, stateId: 's1' }
	]);
	expect(
		routed('delete_result', { result: 'item_fix', ...at, activityId: 'paid:f', candidateId: 'c1' })
	).toEqual([
		'accept_or_delete_item_fix',
		{ ...at, activityId: 'paid:f', candidateId: 'c1', decision: 'delete' }
	]);
	expect(routed('delete_result', { result: 'appearance_edit', ...at, candidateId: 'c1' })).toEqual([
		'accept_or_delete_appearance_edit',
		{ ...at, candidateId: 'c1', decision: 'delete' }
	]);
});

test('a merged tool runs the handler of the old name it took over, which still runs unlisted', async () => {
	const signal = new AbortController().signal;
	paidTools.delete_failed_character.mockResolvedValue({ data: { deleted: true } });
	const remove = (args: object) => callTool('delete_result', args, signal, 'client-a');
	await expect(remove({ result: 'failed_character', activityId: 'paid:x' })).resolves.toMatchObject(
		{
			data: { deleted: true }
		}
	);
	expect(paidTools.delete_failed_character).toHaveBeenLastCalledWith(
		{ activityId: 'paid:x' },
		expect.any(AbortSignal),
		'client-a',
		undefined
	);
	// A field of another kind of result is refused, not dropped.
	await expect(
		remove({ result: 'failed_character', activityId: 'paid:x', draftId: 'd' })
	).rejects.toMatchObject({ code: 'invalid' });
	await expect(
		callTool('delete_failed_character', { activityId: 'paid:x' }, signal, 'client-a')
	).resolves.toMatchObject({ data: { deleted: true } });
	expect(paidTools.delete_failed_character).toHaveBeenCalledTimes(2);
	paidTools.delete_failed_character.mockReset();
	// An alias keeps its risk class: the old Keep-or-Delete tool never runs through the change proxy.
	await expect(
		callTool(
			'pixeldoll_change',
			{ tool: 'accept_or_delete_item_fix', arguments: {} },
			signal,
			'client-a',
			undefined,
			'desktop',
			'compact'
		)
	).rejects.toMatchObject({ code: 'invalid', next: [{ tool: 'pixeldoll_delete' }] });
});

test('in Compact, every hint for a tool it leaves out is a ready proxy call', async () => {
	const review = {
		tool: 'review_paid_attempt',
		why: 'See it.',
		args: { activityId: 'paid:stopped' }
	};
	const args = { activityId: 'paid:stopped', characterId: doc.id, action: 'dismiss' };
	const signal = new AbortController().signal;
	const call = (profile?: 'compact') =>
		callTool('resolve_stopped_move', args, signal, 'client-a', undefined, 'desktop', profile);
	paidTools.resolve_stopped_move.mockResolvedValue({
		data: { dismissed: true, next: [review, { tool: 'get_activity', why: 'Follow.' }] }
	});
	await expect(call()).resolves.toMatchObject({
		data: { next: [review, { tool: 'get_activity' }] }
	});
	await expect(call('compact')).resolves.toMatchObject({
		data: {
			next: [
				{
					tool: 'pixeldoll_read',
					why: 'See it.',
					args: { tool: 'review_paid_attempt', arguments: { activityId: 'paid:stopped' } }
				},
				{ tool: 'get_activity' }
			]
		}
	});
	paidTools.resolve_stopped_move.mockRejectedValueOnce(
		new AgentError('Review it first.', 'busy', [review])
	);
	await expect(call('compact')).rejects.toMatchObject({
		next: [{ tool: 'pixeldoll_read', args: { tool: 'review_paid_attempt' } }]
	});
	paidTools.resolve_stopped_move.mockReset();
});

test('the overview gives one tool’s arguments and, in Compact, the proxy for every tool it leaves out', async () => {
	vi.stubGlobal('__APP_VERSION__', 'test');
	const signal = new AbortController().signal;
	const described = await callTool(
		'pixeldoll_overview',
		{ tool: 'delete_trash_entry' },
		signal,
		'client-a',
		undefined,
		'desktop',
		'compact'
	);
	expect(described.data).toMatchObject({
		tool: 'delete_trash_entry',
		call: 'pixeldoll_delete',
		arguments: { type: 'object' }
	});
	const full = await callTool('pixeldoll_overview', { tool: 'render_frames' }, signal, 'client-a');
	expect(full.data).not.toHaveProperty('call');
	const { data } = await callTool(
		'pixeldoll_overview',
		{},
		signal,
		'client-a',
		undefined,
		'desktop',
		'compact'
	);
	const unlisted = (data as { unlisted: Record<string, string[]> }).unlisted;
	expect(unlisted.pixeldoll_read).toContain('list_trash');
	expect(unlisted.pixeldoll_change).toContain('edit_slot');
	expect(unlisted.pixeldoll_delete).toContain('delete_trash_entry');
	expect(
		Object.values(unlisted)
			.flat()
			.filter((name) => ALIASES.has(name))
	).toEqual([]);
	expect(Object.values(unlisted).flat()).not.toContain('render_frames');
	expect((await callTool('pixeldoll_overview', {}, signal, 'client-a')).data).not.toHaveProperty(
		'unlisted'
	);
});

test('the overview topic enum names every recipe and nothing else', () => {
	const topic = catalog.find(({ name }) => name === 'pixeldoll_overview')!.inputSchema.properties
		?.topic as { enum: string[] };
	expect(topic.enum).toEqual([
		...Object.keys(recipes(() => true, 'folder')),
		'guide',
		'tips',
		'unavailable',
		'studioOnly'
	]);
});

test('a decision on work an earlier connection started asks for control itself, then decides', async () => {
	const args = { activityId: 'paid:earlier', characterId: doc.id };
	const control = { tool: 'request_operation_control', why: 'Ask.', args };
	paidTools.cancel_operation
		.mockRejectedValueOnce(new AgentError('No matching operation.', 'not_found', [control]))
		.mockResolvedValueOnce({ data: { canceled: true } });
	paidTools.request_operation_control.mockResolvedValueOnce({ data: { control: 'granted' } });
	const signal = new AbortController().signal;
	await expect(
		callTool('cancel_operation', { activityId: 'paid:earlier' }, signal, 'client-b', 'Agent B')
	).resolves.toMatchObject({ data: { canceled: true } });
	expect(paidTools.request_operation_control).toHaveBeenCalledExactlyOnceWith(
		args,
		expect.any(AbortSignal),
		'client-b',
		'Agent B'
	);
	// A declined control prompt is the answer: the decision is not tried again.
	paidTools.cancel_operation.mockRejectedValueOnce(
		new AgentError('No matching operation.', 'not_found', [control])
	);
	paidTools.request_operation_control.mockRejectedValueOnce(
		new AgentError('The user declined.', 'needs_user')
	);
	await expect(
		callTool('cancel_operation', { activityId: 'paid:earlier' }, signal, 'client-b', 'Agent B')
	).rejects.toThrow('The user declined.');
	expect(paidTools.cancel_operation).toHaveBeenCalledTimes(3);
});

test('a standard-timeout decision whose control prompt waits returns a pending reply instead of holding the call', async () => {
	const args = { activityId: 'paid:earlier', characterId: doc.id };
	const control = { tool: 'request_operation_control', why: 'Ask.', args };
	paidTools.resolve_stopped_move
		.mockRejectedValueOnce(new AgentError('No matching operation.', 'not_found', [control]))
		.mockResolvedValueOnce({ data: { resolved: true } });
	let grant!: () => void;
	paidTools.request_operation_control.mockReturnValueOnce(
		new Promise((resolve) => (grant = () => resolve({ data: { control: 'granted' } })))
	);
	vi.useFakeTimers();
	try {
		const reply = callTool(
			'resolve_stopped_move',
			{ ...args, action: 'dismiss' },
			new AbortController().signal,
			'client-b',
			'Agent B'
		);
		await vi.advanceTimersByTimeAsync(INTERACTION_GRACE_MS);
		await expect(reply).resolves.toMatchObject({
			data: {
				tool: 'resolve_stopped_move',
				outcome: 'pending',
				next: [{ tool: 'get_activity' }]
			}
		});
		grant();
		await vi.waitFor(() => expect(paidTools.resolve_stopped_move).toHaveBeenCalledTimes(2));
	} finally {
		vi.useRealTimers();
	}
});

/** The demo's sword with a stowed look drawn for Walk facing south only: the demo has no Standing clip to move the look
 *  from, so it shows where it is drawn and hides in the other facings. A fresh fixture per call (views are memoized). */
async function stowedDemo() {
	const project = await openDemoFixture();
	const sword = project.manifest.items.find(({ id }) => id === 'sword_steel')!;
	const [main] = sword.layers;
	sword.stow = {
		target: 'back',
		layer: { ...main, id: 'stow', cells: { walk: { south: main.cells!.walk!.south } } },
		provenance: []
	};
	return { project, sword };
}

/** The pixels of the first frame on a result's page. */
function drawn(
	result: { images?: { page: { rows: { cells: { image: unknown }[] }[] } }[] },
	page: number
) {
	const { image } = result.images![page].page.rows[0].cells[0];
	const img = (typeof image === 'function' ? image() : image) as { data: Uint8Array } | null;
	return img && Buffer.from(img.data).toString('base64');
}

test('render_frames stowed puts held items away and names what a stowed view hides', async () => {
	const { signal } = new AbortController();
	await stowedDemo();
	const outfit = { main_hand: 'sword_steel' };
	const args = { characterId: doc.id, clipId: 'walk', frames: [0], outfit };
	const south = await callTool(
		'render_frames',
		{ ...args, directions: ['south'], stowed: true },
		signal
	);
	expect(south.data).toMatchObject({ clipId: 'walk', stowed: true });
	expect(south.data).not.toHaveProperty('stowHidden');
	expect(south.images![0].page.label).toContain('(stowed)');
	// The stowed frame is other art than the same frame with the sword in hand.
	const held = await callTool('render_frames', { ...args, directions: ['south'] }, signal);
	expect(held.data).not.toHaveProperty('stowed');
	expect(drawn(south, 0)).not.toBe(drawn(held, 0));

	// No stowed art and no Standing frame to move it from: the look hides there, and the result says where.
	const east = await callTool(
		'render_frames',
		{ ...args, directions: ['south', 'east'], stowed: true },
		signal
	);
	expect(east.data).toMatchObject({
		stowHidden: [
			{
				itemId: 'sword_steel',
				directions: ['east'],
				reason: expect.stringContaining('cannot show')
			}
		]
	});

	// A held item without a look hides everywhere, and the result names the call that draws one.
	await openDemoFixture();
	const none = await callTool(
		'render_frames',
		{ ...args, directions: ['south'], stowed: true },
		signal
	);
	expect(none.data).toMatchObject({
		stowed: true,
		stowHidden: [
			{ itemId: 'sword_steel', reason: expect.stringContaining('pose_equipment with stowed true') }
		]
	});
	// Nothing in the hands: nothing to name.
	const bare = await callTool(
		'render_frames',
		{ characterId: doc.id, clipId: 'walk', frames: [0], directions: ['south'], stowed: true },
		signal
	);
	expect(bare.data).not.toHaveProperty('stowHidden');
});

test('render_frames refuses stowed where Studio never shows held items put away', async () => {
	const { signal } = new AbortController();
	await stowedDemo();
	await expect(
		callTool('render_frames', { characterId: doc.id, stowed: true, review: true }, signal)
	).rejects.toThrow('omit review');
	// Stow is independent of combat: an attack keeps held items put away, in Play and here.
	const attack = await callTool(
		'render_frames',
		{ characterId: doc.id, stowed: true, playRole: 'attack', directions: ['south'] },
		signal
	);
	expect(attack.data).toMatchObject({ stowed: true });
	expect(attack.images![0].page.label).toContain('(stowed)');
});

test('inspect_item shows a held item put away and says what its stowed look covers', async () => {
	const { signal } = new AbortController();
	await stowedDemo();
	const args = { characterId: doc.id, itemId: 'sword_steel', clipId: 'walk', frames: [0] };
	const shown = await callTool(
		'inspect_item',
		{ ...args, directions: ['south'], stowed: true },
		signal
	);
	expect(shown.data).toMatchObject({ stowed: true, stowedLook: { saved: true } });
	expect(shown.images!.map(({ page }) => page.label)).toEqual([
		expect.stringContaining('stowed, alone'),
		expect.stringContaining('stowed, on the base body')
	]);
	// The look alone has a frame where its art is: it is not drawn as a missing frame for want of a coverage record.
	expect(shown.images![0].page.rows[0].cells[0].covered).toBe(true);
	const inHand = await callTool('inspect_item', { ...args, directions: ['south'] }, signal);
	expect(inHand.data).not.toHaveProperty('stowed');
	expect(drawn(inHand, 1)).not.toBe(drawn(shown, 1));
	await expect(
		callTool('inspect_item', { ...args, stowed: true, source: true }, signal)
	).rejects.toThrow('omit it with stowed');
	// Only held items have one, and the facts appear only for them.
	await expect(
		callTool('inspect_item', { characterId: doc.id, itemId: 'cape_red', stowed: true }, signal)
	).rejects.toThrow('Only a saved item in a hand slot');
	const cape = await callTool('inspect_item', { characterId: doc.id, itemId: 'cape_red' }, signal);
	expect(cape.data).not.toHaveProperty('stowedLook');

	// Without a look the item hides while stowed: the error names the call that draws one, and the facts say why this
	// character cannot have one drawn (here, a demo without its Standing frame).
	withoutStanding(await openDemoFixture());
	await expect(callTool('inspect_item', { ...args, stowed: true }, signal)).rejects.toThrow(
		'pose_equipment with stowed true'
	);
	const plain = await callTool('inspect_item', args, signal);
	expect(plain.data).toMatchObject({
		stowedLook: { saved: false, cannotDraw: expect.any(String) }
	});
	const listed = await callTool(
		'inspect_character',
		{ characterId: doc.id, section: 'items' },
		signal
	);
	expect(JSON.stringify(listed.data)).toContain('"hasStowedLook":false');
});
