/// <reference types="svelte" />
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import type { MoveSpec, Progress } from '../../src/studio/create.ts';
import type { RepairReview } from '../../src/lib/items/run.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import type { Manifest } from '../../src/lib/store/manifest.ts';
import type { Balance } from '../../src/lib/pixellab/routes.ts';
import type { JobRec } from '../../src/lib/pixellab/queue.ts';
import type { Gen } from '../../src/studio/state.svelte.ts';
import { message } from '../../src/lib/message.ts';
import { encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { characterFacts } from '../../src/studio/model.ts';
import { readFileSync } from 'node:fs';
import { equipmentFixture } from './equipment-fixture.ts';

const mocks = vi.hoisted(() => ({
	create: vi.fn(),
	move: vi.fn(),
	moveReview: vi.fn(),
	moveItems: vi.fn(),
	setup: vi.fn(),
	recovery: vi.fn(),
	keep: vi.fn(),
	palette: vi.fn(),
	match: vi.fn(),
	applyRepair: vi.fn(),
	repairApplied: vi.fn(),
	load: vi.fn(),
	source: vi.fn(),
	put: vi.fn(),
	get: vi.fn(),
	del: vi.fn(),
	update: vi.fn(),
	commitDrafts: vi.fn<() => Promise<void>>(),
	clear: vi.fn(),
	subscribe: vi.fn(),
	handoff: vi.fn(),
	savedWorkNeedsKey: vi.fn(),
	all: vi.fn(),
	cancelScoped: vi.fn(),
	observe: vi.fn(),
	getBlob: vi.fn(),
	updateCharacter: vi.fn(),
	saveIdle: vi.fn(),
	playAudioCue: vi.fn()
}));
const ledger = vi.hoisted(() => ({ jobs: [] as JobRec[] }));
const mockAccount = vi.hoisted(() => ({ key: '', balance: null as Balance | null, revision: 0 }));
const mockQueueKey = vi.hoisted(() => ({ current: 'synthetic-queue-key' }));
const ownershipYield = vi.hoisted(() => Symbol('test queue ownership yielded'));
// The drawing module names its menu icons; Node cannot load Lucide's .svelte files.
vi.mock('../../src/studio/icons.ts', () => ({ ImagePlus: {}, Import: {} }));
vi.mock('../../src/studio/audio.svelte.ts', () => ({
	playAudioCue: mocks.playAudioCue,
	studioInUse: () => true
}));
vi.mock('../../src/studio/create.ts', () => ({
	createCharacter: mocks.create,
	cellBlob: async () => new Blob(),
	nameActivityScope: () => {},
	addMove: mocks.move,
	itemMoveReviewMatches: (manifest: Manifest, spec: MoveSpec) => {
		if (!spec.itemReview) return !spec.reviewedMoveItems;
		const reviewed = mocks.moveReview(manifest, spec).itemReview;
		return reviewed.artwork === spec.itemReview.artwork && reviewed.gens === spec.itemReview.gens;
	},
	moveItems: mocks.moveItems,
	reviewMoveRecovery: async (...args: unknown[]) => ({
		recovery: await mocks.recovery(...args),
		keep: await mocks.keep(...args)
	}),
	bodyPaletteRepairPlan: mocks.palette,
	saveCopy: vi.fn()
}));
vi.mock('../../src/studio/setup.ts', async (original) => ({
	setupCharacter: mocks.setup,
	saveLooks: (await original<typeof import('../../src/studio/setup.ts')>()).saveLooks
}));
vi.mock('../../src/lib/items/run.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/items/run.ts')>()),
	matchItemColors: mocks.match,
	applyRepairReview: mocks.applyRepair,
	repairAlreadyApplied: mocks.repairApplied
}));
vi.mock('../../src/lib/store/project.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/store/project.ts')>()),
	loadProject: mocks.load
}));
vi.mock('../../src/lib/dress/project.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/dress/project.ts')>()),
	openSource: mocks.source
}));

vi.mock('../../src/lib/store/db.ts', async (original) => ({
	CREATE_DRAFT_PREFIX: (await original<typeof import('../../src/lib/store/db.ts')>())
		.CREATE_DRAFT_PREFIX,
	REQUEST_TEXT: (await original<typeof import('../../src/lib/store/db.ts')>()).REQUEST_TEXT,
	requestTextOf: (await original<typeof import('../../src/lib/store/db.ts')>()).requestTextOf,
	withoutCharacters: (await original<typeof import('../../src/lib/store/db.ts')>())
		.withoutCharacters,
	asLoaded: (await original<typeof import('../../src/lib/store/db.ts')>()).asLoaded,
	getBlob: mocks.getBlob,
	updateCharacter: mocks.updateCharacter,
	saveIdleCharacter: mocks.saveIdle,
	put: mocks.put,
	get: mocks.get,
	del: mocks.del,
	deleteProjectRecords: async (select: (values: readonly unknown[]) => Iterable<string>) => {
		const keys = select(await mocks.all('projects'));
		await Promise.all([...keys].map((key) => mocks.del('projects', key)));
	},
	update: mocks.update,
	all: mocks.all
}));
vi.mock('../../src/lib/app.svelte.ts', () => ({
	app: mockAccount,
	getKeyRevision: () => mockAccount.revision
}));
vi.mock('../../src/lib/pixellab/queue.ts', () => ({
	live: (r?: JobRec) => !!r && ['queued', 'submitting', 'running'].includes(r.state),
	queueOwnershipYield: ownershipYield,
	queue: {
		role: 'leader',
		get key() {
			return mockQueueKey.current;
		},
		snapshot: () => ({ jobs: ledger.jobs }),
		subscribe: mocks.subscribe,
		requestHandoff: mocks.handoff,
		setSavedWorkNeedsKey: mocks.savedWorkNeedsKey,
		idle: () => true,
		clearFinished: mocks.clear,
		observeScope: mocks.observe,
		cancelAbortedScope: mocks.cancelScoped
	}
}));

function stubGlobals() {
	// Isolate asynchronous controller logic; no rendering or Svelte reactivity is under test.
	const identity = <T>(value: T) => value;
	vi.stubGlobal('$state', Object.assign(identity, { raw: identity, snapshot: identity }));
	vi.stubGlobal('$derived', Object.assign(identity, { by: () => undefined }));
	vi.stubGlobal('innerWidth', 1440);
	vi.stubGlobal('innerHeight', 900);
	vi.stubGlobal('devicePixelRatio', 1);
	vi.stubGlobal('matchMedia', () => ({ matches: false }));
	vi.stubGlobal('document', { querySelector: () => null });
}
// Build the module graph once outside any test's timeout; each test's fresh import after resetModules is then fast.
beforeAll(async () => {
	stubGlobals();
	await import('../../src/studio/state.svelte.ts');
	vi.unstubAllGlobals();
});
const DRAFTS_KEY = 'studio-drafts';
type DraftRecord = { id: string; gens: Gen[] };
let draftStorage: { record?: DraftRecord; commits: DraftRecord[] };
const draftsSaved = () => draftStorage.commits;

beforeEach(() => {
	vi.resetModules();
	Object.values(mocks).forEach((m) => m.mockReset());
	ledger.jobs = [];
	mockAccount.key = '';
	mockAccount.balance = null;
	mockAccount.revision = 0;
	mockQueueKey.current = 'synthetic-queue-key';
	mocks.put.mockResolvedValue(undefined);
	const storage: typeof draftStorage = { commits: [] };
	draftStorage = storage;
	mocks.get.mockImplementation(async (_store, key) =>
		key === DRAFTS_KEY ? structuredClone(storage.record) : undefined
	);
	mocks.commitDrafts.mockResolvedValue(undefined);
	let draftTransaction = Promise.resolve();
	mocks.update.mockImplementation(async (store, key, change, _relatedKeys, preserve) => {
		if (store === 'projects' && key === DRAFTS_KEY) {
			// Read the last committed record and publish the cloned write only after the transaction succeeds.
			const write = draftTransaction.then(async () => {
				const saved: DraftRecord = change(structuredClone(storage.record), () => undefined);
				const snapshot = structuredClone(saved);
				await mocks.commitDrafts();
				storage.record = snapshot;
				storage.commits.push(snapshot);
				return saved;
			});
			draftTransaction = write.then(
				() => undefined,
				() => undefined
			);
			return write;
		}
		if (!preserve) return;
		const previous = await mocks.get(store, key);
		const archived = preserve(previous);
		const saved = change(previous, () => undefined);
		if (archived) await mocks.put(store, archived.key, archived.record);
		await mocks.put(store, key, saved);
		return saved;
	});
	mocks.del.mockResolvedValue(undefined);
	mocks.clear.mockResolvedValue(0);
	mocks.all.mockResolvedValue([]);
	stubGlobals();
});

test('the Studio owner keeps ownership until startup has restored saved work', async () => {
	const state = await import('../../src/studio/state.svelte.ts');
	const { queue } = await import('../../src/lib/pixellab/queue.ts');
	state.startupBegan();
	expect(queue.canYield()).toBe(false);
	expect(queue.canYieldToConnected()).toBe(false);
	state.startupResumed();
	expect(queue.canYield()).toBe(true);
	expect(queue.canYieldToConnected()).toBe(true);
});

test('a failed queue recovery explains why update and local deletion are unavailable', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	s.startupResumed();
	s.doc.loading = false;
	const notify = mocks.subscribe.mock.calls.at(-1)![0];
	notify({ role: 'follower', recovering: false, recoveryFailed: true });
	expect(s.updateBlocked()).toMatchObject({ key: 'state.update.loadFailed' });
	expect(s.localWorkDeletionBlocked()).toMatchObject({
		translation: { key: 'state.update.loadFailed' }
	});
});

test('desktop spending waits for the saved queue to finish recovering', async () => {
	vi.stubGlobal('window', { __TAURI__: { core: { invoke: vi.fn() } } });
	try {
		const s = await import('../../src/studio/state.svelte.ts');
		s.doc.loading = false;
		expect(s.paidStudioReady()).toBe(false);
		s.startupResumed();
		expect(s.paidStudioReady()).toBe(true);
		const notify = mocks.subscribe.mock.calls.at(-1)![0];
		notify({ role: 'follower', recovering: true, recoveryFailed: false });
		expect(s.paidStudioReady()).toBe(false);
		notify({ role: 'follower', recovering: false, recoveryFailed: false });
		expect(s.paidStudioReady()).toBe(true);
	} finally {
		vi.unstubAllGlobals();
	}
});

test('an open drawing blocks a PixelDoll reload until it closes', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	const { closeDrawing, drawNewCharacter } = await import('../../src/studio/drawing.svelte.ts');
	const { newCharacterDraft } = await import('../../src/studio/characterConfig.ts');
	s.startupResumed();
	s.doc.loading = false;
	drawNewCharacter(newCharacterDraft());
	expect(s.updateBlocked()).toMatchObject({ key: 'state.update.openPanel' });
	closeDrawing(false);
	expect(s.updateBlocked()).toBe('');
	// So does Try on's PixelLab picker, opened over no sheet.
	s.ui.artPicker = true;
	expect(s.updateBlocked()).toMatchObject({ key: 'state.update.openPanel' });
	s.ui.artPicker = false;
});

test('Draw character uses the New character form and falls back for invalid size and facings', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	const { newCharacterDraft } = await import('../../src/studio/characterConfig.ts');
	const { closeDrawing, drawing, drawNewCharacter, takeCharacterImport } =
		await import('../../src/studio/drawing.svelte.ts');
	const { readCharacterZip } = await import('../../src/lib/store/import.ts');
	s.startupResumed();
	s.doc.loading = false;
	const draft = {
		...newCharacterDraft(),
		name: 'Mica',
		body: 80,
		bodyPreset: null,
		selected: ['north' as const, 'south' as const],
		mirrors: {}
	};
	const drawn = (form: typeof draft) => {
		drawNewCharacter(form);
		const request = drawing.request;
		closeDrawing(false);
		return request && { name: request.art.name, size: request.width, facings: request.facings };
	};

	expect(drawn(draft)).toEqual({ name: 'Mica', size: 80, facings: ['south', 'north'] });
	// Choices this version cannot draw fall back to the saved New character settings.
	const defaults = newCharacterDraft();
	expect(drawn({ ...draft, body: 5000, selected: [] })).toEqual({
		name: 'Mica',
		size: defaults.body,
		facings: defaults.selected.filter((id) => !(id in defaults.mirrors))
	});
	// The drawn character is saved with the body chosen in the form, so a four-legged one never becomes a mannequin.
	for (const [bodyType, template] of [
		['four-legged', 'lion'],
		[undefined, 'mannequin']
	] as const) {
		drawNewCharacter({ ...draft, ...(bodyType && { bodyType }) });
		const request = drawing.request!;
		const south = makeImg(request.width, request.height);
		for (let y = Math.round(request.height * 0.25); y < request.height - 4; y++)
			for (let x = Math.round(request.width * 0.375); x < Math.round(request.width * 0.625); x++)
				south.data.set([200, 150, 120, 255], (y * south.w + x) * 4);
		await request.save(new Map([['south' as const, [south]]]));
		closeDrawing(false);
		const [file] = takeCharacterImport()!.files;
		const read = await readCharacterZip(new Uint8Array(await file.arrayBuffer()));
		expect(read.project.manifest.rig.template).toBe(template);
	}
});

test('a picture still being read opens no drawing once it is no longer wanted', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	const { cancelLaunch, closeDrawing, drawing, drawItem } =
		await import('../../src/studio/drawing.svelte.ts');
	s.startupResumed();
	s.doc.loading = false;
	s.doc.id = 'mine';
	s.store.project = {
		manifest: {
			rig: {
				cell: { w: 8, h: 8 },
				baseItem: 'base',
				directions: [{ id: 'south' }],
				animations: [{ id: 'default', cells: 1 }]
			},
			items: [],
			slots: []
		},
		images: new Map()
	} as unknown as NonNullable<typeof s.store.project>;
	const bytes = await encodePngBytes({ w: 1, h: 1, data: new Uint8ClampedArray([1, 2, 3, 255]) });
	/** A picture whose reading ends when `read` is called. */
	const slow = (content: Uint8Array) => {
		const file = new File([content as Uint8Array<ArrayBuffer>], 'hat.png', { type: 'image/png' });
		let read = () => {};
		const gate = new Promise<void>((resolve) => (read = resolve));
		const slice = file.slice.bind(file);
		file.slice = (...range) => {
			const part = slice(...range);
			const whole = part.arrayBuffer.bind(part);
			part.arrayBuffer = () => gate.then(whole);
			return part;
		};
		return { file, read: () => read() };
	};
	const launch = async (during: () => void, content = bytes, still?: () => boolean) => {
		const { file, read } = slow(content);
		const opened = drawItem('head', 'Late hat', [file], still);
		during();
		read();
		await opened;
		return drawing.request?.art.name;
	};
	const toast = s.ui.toasts.at(-1)?.text;

	expect(await launch(() => undefined)).toBe('Late hat');
	closeDrawing(false);
	// Its Import page was left, or another character is loading.
	expect(await launch(cancelLaunch)).toBeUndefined();
	expect(await launch(() => (s.doc.loading = true))).toBeUndefined();
	s.doc.loading = false;
	// What asked closed without changing the sheet (Try on's New previews).
	let asked = true;
	expect(
		await launch(
			() => (asked = false),
			bytes,
			() => asked
		)
	).toBeUndefined();
	// A newer launch opened first: its drawing stays, and a failed older picture says nothing over it.
	const newer = () => void drawItem('head', 'New hat');
	expect(await launch(newer)).toBe('New hat');
	closeDrawing(false);
	expect(await launch(newer, bytes.slice(0, 30))).toBe('New hat');
	closeDrawing(false);
	expect(s.ui.toasts.at(-1)?.text).toBe(toast);
});

test('an Equipped choice reuses a pending shared preview without leaving a late marker', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	const { gearFeedback } = await import('../../src/studio/experience/gearFeedback.ts');
	const source = await equipmentFixture();
	const target = await equipmentFixture();
	target.manifest.items = target.manifest.items.filter((item) => item.slot !== 'head');
	s.doc.id = 'mine';
	s.store.project = target;
	s.ui.anim = 'rest';
	s.ui.dir = 'south';
	const entry: Parameters<typeof s.previewShared>[0] = {
		sourceId: 'other',
		sourceName: source.manifest.name,
		source: source.manifest,
		item: source.manifest.items.find((item) => item.slot === 'head')!,
		variants: {},
		savedAt: '',
		at: '',
		fit: 'copy',
		cells: ['rest/south/0'],
		images: source.images
	};
	const pending = s.previewShared(entry);
	expect(s.previewShared(entry, { mark: false })).toBe(pending);
	await pending;
	expect(s.sharedPreviews.slots.head?.entry).toBe(entry);
	expect(gearFeedback.active).toBe(false);
});

test('picking an outfit-only item drawn on the stage selects no Wardrobe tile and clears no filter', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	const project = await equipmentFixture();
	const hat = project.manifest.items.find((item) => item.slot === 'head')!;
	// A shared outfit keeps its artwork in the character without a Wardrobe tile.
	const kept = { ...structuredClone(hat), id: 'outfit-hat', outfitOnly: true };
	project.manifest.items.push(kept);
	s.doc.id = 'mine';
	s.store.project = project as unknown as NonNullable<typeof s.store.project>;
	expect(s.wardrobeKey(hat)).toBe(hat.id);
	expect(s.wardrobeKey(kept)).toBeNull();
	s.ui.selected = '';
	s.ui.wardrobeUnfilter = '';
	expect(s.selectDrawn(kept)).toBeNull();
	expect(s.ui.selected).toBe('');
	expect(s.ui.wardrobeUnfilter).toBe('');
});

test('art brought in is named after its source, not the way it faces', async () => {
	const { artName } = await import('../../src/studio/drawing.svelte.ts');
	const file = (name: string) => new File([], name);
	expect(artName([file('east.png')], 'red health potion in round glass')).toBe('Red health potion');
	expect(artName([file('gallery.png')], '')).toBe('');
	expect(artName([file('iron_pot.png')])).toBe('Iron pot');
	expect(artName([file('south-east.png')])).toBe('');
	expect(artName([file('a.png'), file('b.png')])).toBe('');
});

test('an image editor opened directly from the stage blocks a PixelDoll reload', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	const { launchUnifiedEditor } = await import('../../src/studio/unifiedEditorLaunch.svelte.ts');
	s.startupResumed();
	s.doc.loading = false;
	expect(s.ui.sheet).toBeNull();
	expect(s.updateBlocked()).toBe('');

	expect(
		launchUnifiedEditor({
			projectId: 'rig-editor',
			itemId: 'body',
			clip: 'walk',
			facing: 'south',
			occurrence: 0,
			tool: 'pencil'
		})
	).toBe(true);
	expect(s.updateBlocked()).toMatchObject({ key: 'state.update.openPanel' });
	await expect(s.prepareForUpdate()).rejects.toMatchObject({
		translation: { key: 'state.update.openPanel' }
	});
});

test('the keyless Studio owner keeps a generation approval while Connect is open', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	const { queue } = await import('../../src/lib/pixellab/queue.ts');
	s.startupResumed();
	s.withKey(vi.fn());
	expect(s.ui.sheet).toBe('connect');
	expect(queue.canYieldToConnected()).toBe(false);
	s.clearPendingConnection();
	expect(queue.canYieldToConnected()).toBe(true);
});
test('leaving creation cancels a paid click that is still waiting for another tab', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	const { queue } = await import('../../src/lib/pixellab/queue.ts');
	s.startupResumed();
	queue.role = 'follower';
	try {
		for (const open of [() => s.openNewItem('head'), () => s.openNewMove()]) {
			open();
			const approved = vi.fn();
			s.withKey(approved);
			expect(s.ui.waitingForTab).toBe(true);
			s.leaveCreation();
			expect(s.ui.waitingForTab).toBe(false);
			expect(mocks.handoff).toHaveBeenLastCalledWith(false);
			expect(approved).not.toHaveBeenCalled();
		}
	} finally {
		s.cancelWaitingForTab();
		queue.role = 'leader';
	}
});
afterEach(() => vi.unstubAllGlobals());
test('a review draft whose frames cannot be read says so and reads them again for free', async () => {
	const state = await import('../../src/studio/state.svelte.ts');
	const g = {
		draft: { rigId: 'rig-unread', spec: { id: 'unread_hat' }, calls: [] }
	} as unknown as Parameters<typeof state.readGenReview>[0];
	mocks.load.mockRejectedValueOnce(new Error('storage unavailable'));
	await state.readGenReview(g);
	expect(state.store.resultsUnread.unread_hat).toBe(true);
	expect(state.store.results.unread_hat).toBeUndefined();
	mocks.load.mockRejectedValueOnce(new Error('still unavailable'));
	await state.readGenReview(g);
	expect(mocks.load).toHaveBeenLastCalledWith('rig-unread');
	expect(state.store.resultsUnread.unread_hat).toBe(true);
});

test('canceling from a follower explains that generation has not stopped without opening Activity', async () => {
	const state = await import('../../src/studio/state.svelte.ts');
	const { queue } = await import('../../src/lib/pixellab/queue.ts');
	queue.role = 'follower';
	try {
		state.ui.sheet = null;
		const generation = {
			phase: 'running',
			draft: { spec: { id: 'follower-cancel' } }
		} as import('../../src/studio/state.svelte.ts').Gen;
		await expect(state.cancelGen(generation)).rejects.toThrow(
			'This tab has not stopped the generation'
		);
		expect(state.ui.sheet).toBeNull();
		expect(generation.phase).toBe('running');
		expect(generation.canceled).toBeUndefined();
		expect(mocks.handoff).not.toHaveBeenCalled();
	} finally {
		queue.role = 'leader';
	}
});

test('a move saved for another character refreshes its listed summary', async () => {
	const state = await import('../../src/studio/state.svelte.ts');
	const fixture = await equipmentFixture();
	const savedAt = '2026-11-21T10:00:00.000Z';
	const manifest = {
		...structuredClone(fixture.manifest),
		name: 'Other',
		rig: {
			...fixture.manifest.rig,
			animations: [
				...fixture.manifest.rig.animations,
				{ id: 'cast', cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] }
			]
		}
	};
	// The open character is not the one the move is for: its save must still reach the list row.
	state.doc.id = 'rig-open';
	state.store.projects = [
		{ id: 'rig-open', name: 'Open', demo: false, dev: false, savedAt: '', look: '' },
		{ id: 'rig-other', name: 'Stale', demo: false, dev: false, savedAt: '', look: '' }
	];
	mocks.get.mockImplementation(async (_store: string, id: string) =>
		id === 'rig-other'
			? { id, origin: 'studio', savedAt, manifest: structuredClone(manifest) }
			: undefined
	);
	mocks.move.mockResolvedValue({ warnings: [], qualityDirs: [] });
	await state.startMove('rig-other', {
		id: 'cast',
		action: 'cast',
		frames: 1,
		items: [],
		seed: 1
	});
	expect(state.store.projects.find((entry) => entry.id === 'rig-other')).toMatchObject({
		name: 'Other',
		savedAt,
		facts: characterFacts(manifest)
	});
});

test('a failed review write leaves the paid candidate available and a cache-only recovery record', async () => {
	const state = await import('../../src/studio/state.svelte.ts');
	const { errorText, errorTranslation } = await import('../../src/lib/message.ts');
	const itemReview = { gens: 10, artwork: 'reviewed' };
	const candidate = { findings: ['visual issue'] } as RepairReview;
	const spec: MoveSpec = {
		id: 'walk',
		frames: 8,
		seed: 271,
		items: ['coat'],
		dirs: ['south'],
		itemsOnly: true,
		itemMethod: 'grid',
		itemReview,
		reuseItemFrames: true
	};
	mocks.load.mockResolvedValue({ rec: { manifest: {} } });
	mocks.moveReview.mockReturnValue({ itemReview });
	mocks.move.mockResolvedValue({ warnings: [], repairReview: candidate });
	mocks.put.mockImplementation(async (_store, _key, record) => {
		if (record.status === 'review') throw new Error('Quota exceeded');
	});
	await state.startMove('project', spec);
	expect(state.moving.repairReview).toEqual(candidate);
	expect(errorTranslation(state.moving.error)).toEqual(message('repairReview.unsaved'));
	expect(errorText(state.moving.error)).toContain('available in this tab');
	expect(mocks.put.mock.calls.at(-1)?.[2]).toMatchObject({
		status: 'failed',
		spec: { itemReview, reuseItemFrames: true },
		error: expect.stringContaining('without another charge')
	});
	// It reports the saved decision, so an AI app's accept_or_delete_item_fix can tell the user.
	expect(await state.resolveRepairReview(false)).toBe(true);
	expect(state.moving.done).toBe(true);
	expect(mocks.move).toHaveBeenCalledOnce();
	expect(mocks.applyRepair).not.toHaveBeenCalled();
});

test('a committed repair survives a failed move handoff without offering to keep the replaced frames', async () => {
	const state = await import('../../src/studio/state.svelte.ts');
	const { errorText, errorTranslation } = await import('../../src/lib/message.ts');
	const candidate = { findings: ['visual issue'] } as RepairReview;
	mocks.get.mockResolvedValue({
		status: 'review',
		projectId: 'project',
		repairReview: candidate,
		spec: { id: 'walk', items: ['coat'], itemMethod: 'grid', seed: 5, itemsOnly: true }
	});
	mocks.repairApplied.mockResolvedValue(true);
	await state.resumeMove();
	expect(state.moving.repairApplied).toBe(true);
	expect(await state.resolveRepairReview(false)).toBe(false);
	expect(errorTranslation(state.moving.error)).toEqual(message('repairReview.alreadySaved'));
	expect(errorText(state.moving.error)).toContain('already saved');
	expect(mocks.del).not.toHaveBeenCalled();
	expect(await state.resolveRepairReview(true)).toBe(true);
	expect(state.moving.done).toBe(true);
	expect(mocks.move).not.toHaveBeenCalled();
	expect(mocks.applyRepair).not.toHaveBeenCalled();
});

type State = typeof import('../../src/studio/state.svelte.ts');
const dismissNewest = (s: State) => s.dismissToast(s.ui.toasts.at(-1)!.id);
const activateNewest = (s: State) => s.activateToast(s.ui.toasts.at(-1)!.id);
function pending<T>() {
	let resolve!: (value: T) => void, reject!: (error: unknown) => void;
	const promise = new Promise<T>((a, b) => {
		resolve = a;
		reject = b;
	});
	return { promise, resolve, reject };
}
const progress = (step: string, done: number): Progress => ({ step, done, total: 69, recIds: [] });
/** The flow's progress callback: createCharacter takes a views callback after it, addMove and setup end with it. */
const progressOf = (kind: 'create' | 'move' | 'setup', args: unknown[]) =>
	(kind === 'create' ? args[1] : args.at(-1)) as (p: Progress) => void;

test.each(['create', 'move', 'setup'] as const)(
	'%s ignores late sibling progress after failure, during retry, and after termination',
	async (kind) => {
		const first = pending<string>(),
			second = pending<string>(),
			callbacks: ((p: Progress) => void)[] = [];
		const flow = mocks[kind];
		flow
			.mockImplementationOnce((...args: unknown[]) => {
				callbacks.push(progressOf(kind, args));
				return first.promise;
			})
			.mockImplementationOnce((...args: unknown[]) => {
				callbacks.push(progressOf(kind, args));
				return second.promise;
			});
		const s = await import('../../src/studio/state.svelte.ts');
		const stateOf = () =>
			kind === 'create' ? s.creates[0] : kind === 'move' ? s.moving : s.settingUp;
		const start = (seed: number) =>
			kind === 'create'
				? s.startCreate({
						description: 'body',
						name: 'Fixture',
						projectId: 'rig-fixture',
						seed,
						size: 48,
						directions: [{ id: 'south' as const }]
					})
				: kind === 'move'
					? s.startMove('project', { id: 'cast', action: 'cast', frames: 8, items: [], seed })
					: s.startSetup(
							{
								projectId: 'project',
								baseHash: 'sha256:' + 'a'.repeat(64),
								restAnim: 'idle',
								looks: 'body',
								seed
							},
							true,
							s.settingUp.spec ?? undefined
						);
		const initial = start(1);
		const state = stateOf();
		await vi.waitFor(() => expect(callbacks).toHaveLength(1));
		callbacks[0](progress('animate', 10));
		first.reject(new Error('First branch failed'));
		await initial;
		callbacks[0](progress('animate', 47));
		expect(state.progress).toEqual(progress('animate', 10));
		expect(state.error).toBe('First branch failed');
		const retry = start(2);
		await vi.waitFor(() => expect(callbacks).toHaveLength(2));
		callbacks[1](progress('draw', 1));
		callbacks[0](progress('animate', 48));
		expect(state.progress).toEqual(progress('draw', 1));
		expect(state.error).toBe('');
		second.reject(new Error('Current branch failed'));
		await retry;
		callbacks[0](progress('save', 69));
		callbacks[1](progress('animate', 49));
		expect(state.progress).toEqual(progress('draw', 1));
		expect(state.error).toBe('Current branch failed');
	}
);

test('creation identity is persisted before paid work, survives failed resume, and fresh attempts get a new identity', async () => {
	const persisted = pending<void>();
	mocks.put.mockImplementationOnce(() => persisted.promise);
	mocks.create.mockRejectedValue(new Error('fixture stops before paid work'));
	const s = await import('../../src/studio/state.svelte.ts');
	const form = {
		description: 'body',
		name: 'Pending',
		seed: 1,
		size: 48,
		directions: [{ id: 'south' as const }]
	};
	const run = s.startCreate(form);
	expect(mocks.create).not.toHaveBeenCalled();
	const saved = mocks.put.mock.calls[0][2].spec;
	expect(saved.projectId).toMatch(/^rig-[a-f0-9-]+$/);
	expect(saved).toEqual({
		...form,
		projectId: saved.projectId,
		activityScope: expect.any(String)
	});
	persisted.resolve();
	await run;
	expect(mocks.create.mock.calls[0][0].projectId).toBe(saved.projectId);
	await s.startCreate(structuredClone(saved));
	expect(mocks.create.mock.calls[1][0].projectId).toBe(saved.projectId);
	await s.startCreate({ ...saved, seed: 2, projectId: undefined });
	expect(mocks.create.mock.calls[2][0].projectId).not.toBe(saved.projectId);
});

test('a published creation remains ready when removing its recovery draft fails', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	mocks.create.mockResolvedValue('rig-published');
	mocks.del.mockRejectedValueOnce(new Error('Could not remove draft'));
	await s.startCreate(
		{
			projectId: 'rig-published',
			description: 'body',
			name: 'Published',
			seed: 1,
			size: 48,
			directions: [{ id: 'south' }]
		},
		true
	);
	expect(s.creates[0]).toMatchObject({ projectId: 'rig-published', error: '', running: false });
	expect(mocks.put).toHaveBeenCalledOnce();
	expect(s.ui.toasts.at(-1)?.text).toEqual(
		message('state.couldNotSaveReason', { reason: 'Could not remove draft' })
	);
	// Leaving New character (its teardown) ends the presentation and drops the finished attempt.
	s.endCreatePresentation();
	expect(s.createPresentation.id).toBe('');
	expect(s.creates).toHaveLength(0);
});

test('reviewing a failed attempt over a Ready one lets the Ready one leave as it would on exit', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	const form = {
		description: 'body',
		seed: 1,
		size: 48,
		directions: [{ id: 'south' as const }]
	};
	mocks.create.mockResolvedValueOnce('rig-ready');
	await s.startCreate({ ...form, projectId: 'rig-ready', name: 'Ready' }, true);
	mocks.create.mockRejectedValueOnce(new Error('Fixture failed'));
	await s.startCreate({ ...form, projectId: 'rig-failed', name: 'Failed' });
	expect(s.createPresentation.id).toBe('rig-ready');
	s.reviewFailedCreate('rig-failed');
	expect(s.createPresentation.id).toBe('rig-failed');
	expect(s.creates.map((run) => run.id)).toEqual(['rig-failed']);
});

test('discarding a failed creation cannot race a retry for the same draft', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	const form = {
		projectId: 'rig-failed',
		description: 'body',
		name: 'Failed',
		seed: 1,
		size: 48,
		directions: [{ id: 'south' as const }]
	};
	mocks.create.mockRejectedValueOnce(new Error('Fixture failed'));
	await s.startCreate(form, true);
	const deletion = pending<void>();
	mocks.del.mockReturnValueOnce(deletion.promise);
	const removing = s.discardCreate('rig-failed');
	await s.startCreate({ ...form, projectId: undefined, seed: 2 }, true, 'rig-failed');
	expect(mocks.create).toHaveBeenCalledOnce();
	deletion.resolve();
	await removing;
	expect(s.creates).toHaveLength(0);
	const { creatingCharacter } = await import('../../src/studio/experience/state.svelte.ts');
	expect(creatingCharacter()).toBe(true);
	expect(s.createPresentation.id).toBe('');
});

test('a new creation fixes its walk-room lift, and a resumed one keeps the lift its registration was sent with', async () => {
	mocks.create.mockResolvedValue('rig-done');
	const s = await import('../../src/studio/state.svelte.ts');
	const spec = {
		description: 'body',
		name: 'Fixture',
		seed: 1,
		size: 96,
		frame: 128,
		directions: [{ id: 'south' as const }]
	};
	await s.startCreate(spec);
	expect(mocks.create.mock.calls[0][0]).toMatchObject({ lift: 5 });
	// A draft started before placement was lifted resumes with its stored spec: changing its pixels would re-buy registration.
	await s.startCreate({ ...spec, projectId: 'rig-old' }, false, 'old-draft');
	expect(mocks.create.mock.calls[1][0].lift).toBeUndefined();
});

test('a paid step failure keeps its review across a reload', async () => {
	// An overflowing motion is lifted from its review; after a reload only the full retry would remain, re-buying it.
	const { PaidStepError } = await import('../../src/lib/pixellab/paid-results.ts');
	const step = { step: 'motion', failure: 'overflow' as const, recordId: 'motion-record' };
	mocks.move.mockRejectedValueOnce(
		new PaidStepError(
			'Motion overflow',
			'create.errors.motionExceedsPxFrame',
			{ move: 'Cast', direction: 'South', size: 64 },
			step
		)
	);
	const first = await import('../../src/studio/state.svelte.ts');
	await first.startMove('project', { id: 'cast', action: 'cast', frames: 8, items: [], seed: 1 });
	const stored = mocks.put.mock.calls.findLast(
		([, , record]) => (record as { status?: string }).status === 'failed'
	)![2];
	vi.resetModules();
	const paid = await import('../../src/lib/pixellab/paid-results.ts');
	const s = await import('../../src/studio/state.svelte.ts');
	mocks.get.mockImplementation(async (_store, id) => (id === 'studio-move' ? stored : undefined));
	await s.resumeMove();
	expect(s.moving.error).toBeInstanceOf(paid.PaidStepError);
	expect((s.moving.error as InstanceType<typeof paid.PaidStepError>).paid).toEqual(step);
});

test('a terminal request keeps its ledger ID and translation across a reload without adding a paid step', async () => {
	const { RequestStoppedError } = await import('../../src/lib/pixellab/paid-results.ts');
	const key = 'itemRoute.errors.poseStopped',
		vars = { item: 'Cape', state: message('activity.state.failed') },
		recordId = 'pose-request';
	mocks.move.mockRejectedValueOnce(new RequestStoppedError('Pose stopped', key, vars, recordId));
	const first = await import('../../src/studio/state.svelte.ts');
	await first.startMove('project', { id: 'cast', frames: 8, items: ['cape'], seed: 1 });
	const stored = mocks.put.mock.calls.findLast(
		([, , record]) => (record as { status?: string }).status === 'failed'
	)![2];
	expect(stored).toMatchObject({ message: { key, vars }, requestRecordId: recordId });
	expect(stored).not.toHaveProperty('paid');
	vi.resetModules();
	const { RequestStoppedError: Restored } = await import('../../src/lib/pixellab/paid-results.ts');
	const state = await import('../../src/studio/state.svelte.ts');
	mocks.get.mockImplementation(async (_store, id) => (id === 'studio-move' ? stored : undefined));
	await state.resumeMove();
	expect(state.moving.error).toBeInstanceOf(Restored);
	expect(state.moving.error).toMatchObject({ recordId, translation: { key, vars } });
});

test('an empty quick fit explains why it cannot queue without asking for a key', async () => {
	const state = await import('../../src/studio/state.svelte.ts');
	state.doc.id = 'project';
	state.ui.sheet = 'inspect';
	state.queueQuickFit('project', 'walk', [], 0);
	expect(state.ui.toasts.at(-1)?.text).toMatchObject({ key: 'itemGeneration.noneAvailable' });
	expect(state.ui.sheet).toBe('inspect');
	expect(state.moving.queued).toHaveLength(0);
});

test('any translated move failure keeps its code across a reload, so recovery never reads its English', async () => {
	const { LocalizedError: Thrown } = await import('../../src/lib/message.ts');
	mocks.move.mockRejectedValueOnce(
		new Thrown('Saved frames changed.', 'itemRoute.errors.itemMoveSaveConflict', { n: 1 })
	);
	const first = await import('../../src/studio/state.svelte.ts');
	await first.startMove('project', { id: 'cast', action: 'cast', frames: 8, items: [], seed: 1 });
	const stored = mocks.put.mock.calls.findLast(
		([, , record]) => (record as { status?: string }).status === 'failed'
	)![2];
	vi.resetModules();
	const message = await import('../../src/lib/message.ts');
	const s = await import('../../src/studio/state.svelte.ts');
	mocks.get.mockImplementation(async (_store, id) => (id === 'studio-move' ? stored : undefined));
	await s.resumeMove();
	expect(message.errorKey(s.moving.error)).toBe('itemRoute.errors.itemMoveSaveConflict');
	expect(message.errorTranslation(s.moving.error)?.vars).toEqual({ n: 1 });
});

test.each(['failed', 'running'] as const)(
	'clears %s rig setup work for a missing character without reopening or restarting it',
	async (status) => {
		const state = await import('../../src/studio/state.svelte.ts');
		const projectId = 'rig-missing';
		mocks.get.mockImplementation(async (_store, id) =>
			id === 'studio-setup'
				? { spec: { projectId }, status, requestText: state.REQUEST_TEXT }
				: undefined
		);
		await state.resumeSetup();
		expect(mocks.del).toHaveBeenCalledWith('projects', 'studio-setup');
		expect(state.settingUp.spec).toBeNull();
		expect(mocks.load).not.toHaveBeenCalled();
		expect(mocks.setup).not.toHaveBeenCalled();
	}
);

test('an interrupted MCP setup waits for fresh approval after reload', async () => {
	const state = await import('../../src/studio/state.svelte.ts');
	const spec = { projectId: 'rig-fixture', activityScope: 'paid:setup-approval', seed: 1 };
	mocks.get.mockImplementation(async (_store, id) =>
		id === 'studio-setup'
			? { spec, status: 'running', requestText: state.REQUEST_TEXT }
			: { id: spec.projectId }
	);
	await state.resumeSetup();
	expect(state.settingUp.spec).toEqual(spec);
	expect(state.settingUp.error).toMatchObject({
		translation: message('generation.outcome.setupStopped')
	});
	expect(mocks.setup).not.toHaveBeenCalled();
	expect(state.studioRetrySpec(spec).activityScope).toBeUndefined();
});

test.each(['read the character', 'remove the stale setup'])(
	'keeps setup available for review without restarting if storage cannot %s',
	async (operation) => {
		const state = await import('../../src/studio/state.svelte.ts');
		const spec = { projectId: 'rig-missing' };
		const record = { spec, status: 'running', requestText: state.REQUEST_TEXT };
		const failure = new Error('IndexedDB unavailable');
		mocks.get.mockImplementation(async (_store, id) => {
			if (id === 'studio-setup') return record;
			if (operation === 'read the character') throw failure;
		});
		if (operation === 'remove the stale setup') mocks.del.mockRejectedValueOnce(failure);
		await state.resumeSetup();
		expect(state.settingUp.spec).toEqual(spec);
		expect(state.settingUp.error).toMatchObject({
			translation: message('generation.outcome.setupStopped')
		});
		expect(mocks.setup).not.toHaveBeenCalled();
		if (operation === 'read the character') expect(mocks.del).not.toHaveBeenCalled();
	}
);

test.each(['move', 'setup'] as const)(
	'an unreadable saved %s fails its resume instead of reading as nothing saved, and is read again later',
	async (kind) => {
		const state = await import('../../src/studio/state.svelte.ts');
		const resume = kind === 'move' ? state.resumeMove : state.resumeSetup;
		const failure = new Error('IndexedDB unavailable');
		mocks.get.mockRejectedValueOnce(failure);
		await expect(resume()).rejects.toBe(failure);
		await resume();
		expect(mocks.get.mock.calls).toEqual([
			['projects', `studio-${kind}`],
			['projects', `studio-${kind}`]
		]);
	}
);

test('setup recovery never deletes a draft after handing off during the character read', async () => {
	const state = await import('../../src/studio/state.svelte.ts');
	const { queue } = await import('../../src/lib/pixellab/queue.ts');
	const record = { spec: { projectId: 'rig-missing' }, status: 'failed' };
	const character = pending<undefined>();
	mocks.get.mockImplementation(async (_store, id) =>
		id === 'studio-setup' ? record : character.promise
	);
	const resumed = state.resumeSetup();
	await vi.waitFor(() => expect(mocks.get).toHaveBeenCalledWith('projects', 'rig-missing'));
	expect(queue.canYield()).toBe(false);
	queue.role = 'follower';
	try {
		character.resolve(undefined);
		await resumed;
		expect(mocks.del).not.toHaveBeenCalled();
		expect(state.settingUp.spec).toBeNull();
	} finally {
		queue.role = 'leader';
	}
});

for (const kind of ['create', 'move', 'setup'] as const) {
	const key = kind === 'create' ? 'studio-create:rig-fixture' : 'studio-' + kind;
	const spec =
		kind === 'create'
			? {
					description: 'body',
					name: 'Fixture',
					projectId: 'rig-fixture',
					seed: 1,
					size: 48,
					directions: [{ id: 'south' as const }]
				}
			: kind === 'move'
				? { id: 'cast', action: 'cast', frames: 8, items: [], seed: 1 }
				: {
						projectId: 'rig-fixture',
						baseHash: 'sha256:' + 'a'.repeat(64),
						restAnim: 'idle',
						looks: 'body',
						seed: 1
					};
	const stateOf = (s: typeof import('../../src/studio/state.svelte.ts')) =>
		kind === 'create' ? s.creates[0] : kind === 'move' ? s.moving : s.settingUp;
	const start = (
		s: typeof import('../../src/studio/state.svelte.ts'),
		next: typeof spec & { activityScope?: string } = spec,
		retry = false
	) =>
		kind === 'create'
			? s.startCreate(next as Parameters<typeof s.startCreate>[0])
			: kind === 'move'
				? s.startMove('project', next as Parameters<typeof s.startMove>[1])
				: s.startSetup(
						next as Parameters<typeof s.startSetup>[0],
						true,
						retry ? (s.settingUp.spec ?? undefined) : undefined
					);
	const resume = (s: typeof import('../../src/studio/state.svelte.ts')) =>
		kind === 'create' ? s.resumeCreate() : kind === 'move' ? s.resumeMove() : s.resumeSetup();

	test(`${kind} persists terminal failure, restores it after module reload without running, and explicit retry clears status`, async () => {
		const records = new Map<string, any>();
		if (kind === 'setup') records.set('rig-fixture', { id: 'rig-fixture' });
		mocks.put.mockImplementation(async (_store, id, value) => {
			records.set(id, structuredClone(value));
		});
		mocks.get.mockImplementation(async (_store, id) => structuredClone(records.get(id)));
		mocks.all.mockImplementation(async () => [...records.values()]);
		mocks[kind].mockRejectedValue(new Error('Known terminal failure'));
		const first = await import('../../src/studio/state.svelte.ts');
		const activityScope = 'paid:expired-grant';
		await start(first, { ...spec, activityScope });
		const failed = structuredClone(records.get(key));
		expect(failed).toMatchObject({ status: 'failed', error: 'Known terminal failure', spec });
		expect(stateOf(first).error).toBe('Known terminal failure');
		// a failed move holds the queue while its sheet is closed, so it says so
		if (kind === 'move')
			expect(first.ui.toasts.at(-1)).toMatchObject({
				// The move's localized name; no locale is loaded here, so its key stands in.
				text: message('state.moveFailedOpen', { moveName: 'moveNames.cast' }),
				tone: 'danger'
			});
		mocks[kind].mockClear();
		vi.resetModules();
		const restored = await import('../../src/studio/state.svelte.ts');
		await resume(restored);
		restored.doc.loading = false;
		restored.startupResumed();
		expect(mocks[kind]).not.toHaveBeenCalled();
		expect(stateOf(restored)).toMatchObject({
			spec: failed.spec,
			error: 'Known terminal failure',
			progress: null
		});
		expect(stateOf(restored).spec?.activityScope).toBe(activityScope);
		const { queue } = await import('../../src/lib/pixellab/queue.ts');
		expect(queue.canYield()).toBe(false);
		await expect(restored.prepareForUpdate()).resolves.toBeUndefined();
		const retry = pending<string>();
		if (kind === 'setup') {
			await start(restored, { ...failed.spec, seed: 99, projectId: 'rig-another' });
			expect(mocks.setup).not.toHaveBeenCalled();
			expect(records.get(key)).toEqual(failed);
		}
		mocks[kind].mockReturnValueOnce(retry.promise);
		const fresh = { ...failed.spec, seed: 2 };
		const running = start(restored, restored.studioRetrySpec(fresh), true);
		await vi.waitFor(() => expect(mocks[kind]).toHaveBeenCalledOnce());
		expect(records.get(key)).toMatchObject({ status: 'running', spec: { seed: 2 } });
		expect(records.get(key).spec.activityScope).toMatch(new RegExp(`^${kind}:2:`));
		expect(records.get(key).error).toBeUndefined();
		expect(stateOf(restored).error).toBe('');
		retry.reject(new Error('Explicit retry stopped'));
		await running;
	});

	test(`${kind} retains interrupted recovery for a running job`, async () => {
		const s = await import('../../src/studio/state.svelte.ts');
		const record = {
			id: key,
			spec: kind === 'setup' ? spec : { ...spec, activityScope: 'paid:interrupted' },
			projectId: 'project',
			requestText: s.REQUEST_TEXT,
			status: 'running'
		};
		mocks.get.mockResolvedValue(record);
		mocks.all.mockResolvedValue([record]);
		const wait = pending<string>();
		mocks[kind].mockReturnValue(wait.promise);
		await resume(s);
		await vi.waitFor(() => expect(mocks[kind]).toHaveBeenCalledOnce());
		if (kind !== 'setup') expect(stateOf(s).spec?.activityScope).toBe('paid:interrupted');
		if (kind === 'move') expect(mocks.move.mock.calls[0][1]).not.toHaveProperty('poseStyle');
		wait.reject(new Error('Interrupted recovery stopped'));
		await vi.waitFor(() => expect(stateOf(s).error).toBe('Interrupted recovery stopped'));
	});

	test(`${kind} saved with older request wording waits for review instead of resending`, async () => {
		const record = { id: key, spec, projectId: 'project', status: 'running' };
		mocks.get.mockResolvedValue(record);
		mocks.all.mockResolvedValue([record]);
		const s = await import('../../src/studio/state.svelte.ts');
		await resume(s);
		expect(mocks[kind]).not.toHaveBeenCalled();
		expect(stateOf(s).error).toMatchObject({
			message: `${kind === 'setup' ? 'Setup' : 'Generation'} stopped. Review Activity before trying again.`,
			translation: message(
				kind === 'setup' ? 'generation.outcome.setupStopped' : 'generation.outcome.stopped'
			)
		});
		s.doc.loading = false;
		s.startupResumed();
		await expect(s.prepareForUpdate()).resolves.toBeUndefined();
	});

	test.each(['Original failure', ''])(
		`${kind} reports failed-marker storage errors, freezes late progress, and releases its guard (%s)`,
		async (originalFailure) => {
			const saved = pending<void>();
			let callback!: (p: Progress) => void;
			mocks.put.mockImplementation((_store, _id, record) =>
				record.status === 'failed' ? saved.promise : Promise.resolve()
			);
			mocks[kind].mockImplementationOnce((...args: unknown[]) => {
				callback = progressOf(kind, args);
				callback(progress('animate', 4));
				throw new Error(originalFailure);
			});
			const s = await import('../../src/studio/state.svelte.ts');
			const running = start(s);
			await vi.waitFor(() => expect(mocks.put).toHaveBeenCalledTimes(2));
			expect(stateOf(s).error).toBe(originalFailure);
			callback(progress('animate', 47));
			expect(stateOf(s).progress).toEqual(progress('animate', 4));
			saved.reject(new Error('Storage unavailable'));
			await running;
			expect(stateOf(s).error).toMatchObject({
				translation: message('state.couldNotSaveFlowFailure', { error: originalFailure })
			});
			s.doc.loading = false;
			s.startupResumed();
			await expect(s.prepareForUpdate()).rejects.toThrow('could not confirm');
			mocks.put.mockResolvedValue(undefined);
			mocks[kind].mockRejectedValue(new Error('Retry entered'));
			await start(s, spec, true);
			expect(mocks[kind]).toHaveBeenCalledTimes(2);
		}
	);
}

const recoveryPlan = {
	checkHashes: ['a'.repeat(64), 'b'.repeat(64)],
	recordIds: ['lost-west-0', 'canceled-west-1'],
	rigVersion: 'rig-fingerprint',
	checks: 2,
	gens: 0.2,
	usd: 0.01026,
	rawHashes: []
};
const recoverySpec = {
	id: 'slash',
	action: 'slash',
	frames: 8,
	items: ['sword'],
	seed: 2438,
	replace: true,
	dirs: ['east', 'west'] as import('../../src/lib/store/manifest.ts').DirectionName[],
	poseStyle: 'visible-side-v1' as const
};

test('dismissing a stopped Move leaves queued work and pending provider jobs alone', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	const projectId = 'rig-a';
	const activityScope = 'paid:stopped';
	const spec = { ...recoverySpec, activityScope };
	const otherMove = { projectId: 'rig-b', spec: recoverySpec };
	Object.assign(s.moving, { projectId, spec, error: 'Stopped', queued: [otherMove] });
	const saved = { projectId, spec, status: 'failed' };
	const commit = vi.fn(async (_key: string, matches: (value: unknown) => boolean) => {
		expect(matches(saved)).toBe(true);
		expect(matches({ ...saved, status: 'running', requestText: -1 })).toBe(true);
		expect(matches({ ...saved, queued: [otherMove] })).toBe(false);
	});
	await expect(s.dismissStoppedMove(projectId, activityScope, commit)).resolves.toBe(false);
	expect(s.moving.queued).toEqual([otherMove]);
	s.moving.queued = [];
	expect(commit).not.toHaveBeenCalled();
	// Like Studio's Discard, late provider jobs do not block dismissal: they keep running in the queue.
	const pending = { id: 'pending', state: 'running', activityScope } as JobRec;
	ledger.jobs = [pending];

	commit.mockRejectedValueOnce(new Error('Storage full'));
	await expect(s.dismissStoppedMove(projectId, activityScope, commit)).rejects.toThrow(
		'Storage full'
	);
	expect(s.moving.spec).toEqual(spec);
	await expect(s.dismissStoppedMove(projectId, activityScope, commit)).resolves.toBe(true);
	expect(s.moving.spec).toBeNull();
	expect(ledger.jobs).toEqual([pending]);
	ledger.jobs = [];
	expect(mocks.move).not.toHaveBeenCalled();
});

test('stopped Move details distinguish saved partial results and related provider jobs', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	const { LocalizedError } = await import('../../src/lib/message.ts');
	const activityScope = 'paid:stopped';
	Object.assign(s.moving, {
		spec: { ...recoverySpec, activityScope },
		error: new LocalizedError('Saved working views', 'create.errors.partialPoseSaved')
	});
	const lost = { id: 'lost', method: 'POST', state: 'lost', activityScope } as JobRec;
	const unrelated = { id: 'other', state: 'running', activityScope: 'paid:other' } as JobRec;
	expect(s.stoppedMoveDetails([lost, unrelated])).toEqual({
		partialResultSaved: true,
		repairReviewPending: false,
		hasPendingJobs: false,
		mayHaveUnknownCharge: true
	});
	expect(s.stoppedMoveDetails([{ ...lost, state: 'running' }])).toMatchObject({
		hasPendingJobs: true,
		mayHaveUnknownCharge: false
	});
	s.moving.error = new LocalizedError('Saved working views', 'create.errors.partialSaved');
	expect(s.stoppedMoveDetails([]).partialResultSaved).toBe(true);
	s.moving.spec = { ...recoverySpec };
	expect(s.stoppedMoveDetails([unrelated])).toMatchObject({
		hasPendingJobs: null,
		mayHaveUnknownCharge: null
	});
	s.moving.spec = null;
	s.moving.error = '';
});

test('a fresh attempt of a failed move waits while one of its requests is still at PixelLab', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	const failed = { ...recoverySpec, activityScope: 'move:2438:attempt' };
	Object.assign(s.moving, { projectId: 'project', spec: failed, error: 'stopped', done: false });
	ledger.jobs = [{ id: 'render', state: 'running', activityScope: failed.activityScope } as JobRec];
	await s.startMove('project', { ...failed, seed: 99 });
	// Nothing new is bought and the failed move stays as it was.
	expect(mocks.move).not.toHaveBeenCalled();
	expect(s.moving.spec).toBe(failed);
	expect(s.ui.toasts.at(-1)?.text).toMatchObject({ key: 'state.moveStillAtPixelLab' });
	// Once that request has an outcome, the fresh attempt starts.
	ledger.jobs = [{ id: 'render', state: 'done', activityScope: failed.activityScope } as JobRec];
	mocks.move.mockResolvedValue({ warnings: [] });
	await s.startMove('project', { ...failed, seed: 99 });
	expect(mocks.move).toHaveBeenCalledOnce();
	ledger.jobs = [];
});

test('a Studio retry of an AI app move runs its registration under the activity the move runs under', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	const registration = { input: 'standing', moveGens: 3, scope: 'paid:move-approval', seed: 7 };
	mocks.move.mockResolvedValue({ warnings: [] });
	await s.startMove(
		'project',
		s.studioRetrySpec({
			...recoverySpec,
			activityScope: 'paid:move-approval',
			templateRegistration: registration
		})
	);
	// The worker refuses a registration on another activity; its same seed lets the queue reuse the bought result.
	const sent = mocks.move.mock.calls[0][1];
	expect(sent.activityScope).toMatch(/^move:2438:/);
	expect(sent.templateRegistration).toEqual({ ...registration, scope: sent.activityScope });
});

test('an AI move retains its paid scope after the last assistant chat closes', async () => {
	const { beginAssistantSession } = await import('../../src/lib/renderer.ts');
	const chat = beginAssistantSession();
	const s = await import('../../src/studio/state.svelte.ts');
	const spec = { ...recoverySpec, activityScope: 'paid:closed-chat' };
	mocks.move.mockResolvedValue({ warnings: [] });
	chat.close();
	await s.startMove('project', spec);
	expect(mocks.move).toHaveBeenCalledWith(
		'project',
		expect.objectContaining({ activityScope: 'paid:closed-chat' }),
		expect.anything()
	);
});

test('explicit joint-check recovery preserves the body identity and persists one reviewed intent before work', async () => {
	vi.stubGlobal('window', { __TAURI__: { core: { invoke: vi.fn() } } });
	const paidSpec = { ...recoverySpec, activityScope: 'paid:expired-fixture' };
	const persisted = pending<void>();
	mocks.put.mockImplementationOnce(() => persisted.promise);
	mocks.recovery.mockResolvedValue(recoveryPlan);
	mocks.move.mockRejectedValue(new Error('Offline recovery stopped'));
	const s = await import('../../src/studio/state.svelte.ts');
	Object.assign(s.moving, {
		projectId: 'project',
		spec: structuredClone(paidSpec),
		error: 'Unknown joint check',
		done: false
	});
	const run = s.retryMoveMeasurements('project', structuredClone(paidSpec), recoveryPlan);
	await vi.waitFor(() => expect(mocks.put).toHaveBeenCalledOnce());
	expect(mocks.move).not.toHaveBeenCalled();
	const stored = mocks.put.mock.calls[0][2];
	expect(stored).toMatchObject({
		status: 'running',
		projectId: 'project',
		spec: {
			...recoverySpec,
			measurementRecovery: {
				recordIds: recoveryPlan.recordIds,
				rigVersion: recoveryPlan.rigVersion
			}
		}
	});
	expect(stored.spec.activityScope).toMatch(/^move:2438:/);
	expect(stored.spec.measurementRecovery.id).toMatch(/^[a-f0-9-]{36}$/);
	expect(s.moving.error).toBe('');
	persisted.resolve();
	await run;
	expect(mocks.move).toHaveBeenCalledOnce();
	expect(mocks.move.mock.calls[0][1]).toEqual(stored.spec);
	expect(mocks.put.mock.calls[1][2]).toMatchObject({ status: 'failed', spec: stored.spec });
	mocks.move.mockClear();
	mocks.recovery.mockClear();
	vi.resetModules();
	mocks.get.mockResolvedValue(mocks.put.mock.calls[1][2]);
	const reloaded = await import('../../src/studio/state.svelte.ts');
	await reloaded.resumeMove();
	expect(mocks.move).not.toHaveBeenCalled();
	expect(mocks.recovery).not.toHaveBeenCalled();
	expect(reloaded.moving.spec).toEqual(stored.spec);
});

test('joint recovery rejects a changed plan without clearing the failure or writing consent', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	Object.assign(s.moving, {
		projectId: 'project',
		spec: structuredClone(recoverySpec),
		error: 'Original failure',
		done: false
	});
	const changes = {
		recordIds: ['another-record'],
		rigVersion: 'changed-rig',
		checks: 3,
		checkHashes: ['c'.repeat(64), 'd'.repeat(64)],
		rawHashes: ['changed-art'],
		gens: 0.9,
		usd: 0.99,
		palette: {
			directions: ['west'],
			changedPixels: 4,
			rawOutliers: 4,
			remainingOutliers: 0,
			changedFrames: 1
		},
		empty: null,
		unavailable: undefined
	};
	for (const [field, value] of Object.entries(changes)) {
		mocks.recovery.mockResolvedValue(
			value === undefined
				? undefined
				: value === null
					? { ...recoveryPlan, recordIds: [], checks: 0 }
					: { ...recoveryPlan, [field]: value }
		);
		await expect(
			s.retryMoveMeasurements('project', structuredClone(recoverySpec), recoveryPlan),
			field
		).rejects.toThrow('Review their cost again');
		expect(s.moving.error, field).toBe('Original failure');
		expect(mocks.move, field).not.toHaveBeenCalled();
		expect(mocks.put, field).not.toHaveBeenCalled();
	}
});

test.each([false, true])(
	'fresh recovery consent replaces the stale rig version only after durable review (palette=%s)',
	async (palette) => {
		const current = {
			...recoveryPlan,
			rigVersion: 'current-rig',
			rawHashes: ['exact-original-art'],
			...(palette
				? {
						palette: {
							directions: ['west'] as import('../../src/lib/store/manifest.ts').DirectionName[],
							changedPixels: 39,
							rawOutliers: 39,
							remainingOutliers: 0,
							changedFrames: 3
						}
					}
				: {})
		};
		const spec = {
			...recoverySpec,
			measurementRecovery: {
				id: 'old-joint-consent',
				recordIds: ['old-check'],
				rigVersion: 'old-rig',
				checkHashes: []
			},
			...(palette
				? {
						bodyPaletteRepair: {
							id: 'original-color-policy',
							version: 'near-rest-v1' as const,
							rigVersion: 'old-rig',
							checkHashes: []
						}
					}
				: {})
		};
		const persisted = pending<void>();
		mocks.recovery.mockResolvedValue(current);
		mocks.put.mockImplementationOnce(() => persisted.promise);
		mocks.move.mockRejectedValue(new Error('Offline after fresh consent'));
		const s = await import('../../src/studio/state.svelte.ts');
		Object.assign(s.moving, {
			projectId: 'project',
			spec: structuredClone(spec),
			error: 'Unknown joint check',
			done: false
		});
		const running = s.retryMoveMeasurements('project', structuredClone(spec), current);
		await vi.waitFor(() => expect(mocks.put).toHaveBeenCalledOnce());
		expect(mocks.recovery).toHaveBeenCalledWith('project', spec);
		expect(mocks.move).not.toHaveBeenCalled();
		const stored = mocks.put.mock.calls[0][2];
		expect(stored).toMatchObject({
			status: 'running',
			spec: {
				...recoverySpec,
				measurementRecovery: { recordIds: current.recordIds, rigVersion: 'current-rig' }
			}
		});
		expect(stored.spec.measurementRecovery.id).not.toBe('old-joint-consent');
		expect(stored.spec.measurementRecovery.id).toMatch(/^[a-f0-9-]{36}$/);
		if (palette)
			expect(stored.spec.bodyPaletteRepair).toEqual({
				id: 'original-color-policy',
				version: 'near-rest-v1',
				checkHashes: current.checkHashes,
				rigVersion: 'current-rig'
			});
		else expect(stored.spec.bodyPaletteRepair).toBeUndefined();
		persisted.resolve();
		await running;
		expect(mocks.move).toHaveBeenCalledOnce();
		expect(mocks.move.mock.calls[0][1]).toEqual(stored.spec);
	}
);

test('corrected-frame consent cannot proceed if the fresh review loses the palette candidate', async () => {
	const spec = {
		...recoverySpec,
		bodyPaletteRepair: {
			id: 'color-policy',
			version: 'near-rest-v1' as const,
			rigVersion: 'old-rig',
			checkHashes: []
		}
	};
	mocks.recovery.mockResolvedValue(recoveryPlan);
	const s = await import('../../src/studio/state.svelte.ts');
	Object.assign(s.moving, {
		projectId: 'project',
		spec: structuredClone(spec),
		error: 'Original corrected-frame failure',
		done: false
	});
	await expect(s.retryMoveMeasurements('project', spec, recoveryPlan)).rejects.toThrow(
		'Review their cost again'
	);
	expect(mocks.put).not.toHaveBeenCalled();
	expect(mocks.move).not.toHaveBeenCalled();
});

test('joint recovery refuses a superseded pending operation and a failed durable-intent write cannot start paid work', async () => {
	const check = pending<typeof recoveryPlan>();
	mocks.recovery.mockReturnValue(check.promise);
	const s = await import('../../src/studio/state.svelte.ts');
	Object.assign(s.moving, {
		projectId: 'project',
		spec: structuredClone(recoverySpec),
		error: 'Original failure',
		done: false
	});
	const run = s.retryMoveMeasurements('project', structuredClone(recoverySpec), recoveryPlan);
	s.moving.spec = { ...recoverySpec, seed: 9832 };
	check.resolve(recoveryPlan);
	await expect(run).rejects.toThrow('Review their cost again');
	expect(mocks.put).not.toHaveBeenCalled();
	expect(mocks.move).not.toHaveBeenCalled();
	s.moving.spec = structuredClone(recoverySpec);
	mocks.recovery.mockResolvedValue(recoveryPlan);
	mocks.put.mockRejectedValue(new Error('Storage blocked'));
	await s.retryMoveMeasurements('project', structuredClone(recoverySpec), recoveryPlan);
	expect(mocks.move).not.toHaveBeenCalled();
	expect(s.moving.error).toMatchObject({
		translation: message('state.couldNotSaveFlowFailure', { error: 'Storage blocked' })
	});
});

test('Keep saves only the reviewed cached body with its exact seed and refuses a changed review before any work', async () => {
	const keepPlan = {
		qaHash: 'c'.repeat(64),
		rigVersion: 'rig-fingerprint',
		rawHashes: ['d'.repeat(64)],
		directions: []
	};
	mocks.keep.mockResolvedValue(keepPlan);
	mocks.move.mockResolvedValue({ warnings: ['slash/east: silhouette bottom differs'] });
	const s = await import('../../src/studio/state.svelte.ts');
	Object.assign(s.moving, {
		projectId: 'project',
		spec: structuredClone(recoverySpec),
		error: 'The replacement still fails body-pose quality checks.',
		done: false
	});
	await expect(
		s.keepMoveBody('project', structuredClone(recoverySpec), {
			...keepPlan,
			qaHash: 'e'.repeat(64)
		})
	).rejects.toThrow('changed');
	expect(mocks.put).not.toHaveBeenCalled();
	expect(mocks.move).not.toHaveBeenCalled();
	await s.keepMoveBody('project', structuredClone(recoverySpec), keepPlan);
	expect(mocks.move).toHaveBeenCalledOnce();
	const kept = mocks.move.mock.calls[0][1] as MoveSpec;
	expect(kept).toMatchObject({
		...recoverySpec,
		items: [],
		seed: recoverySpec.seed,
		measurementRecovery: {
			recordIds: [],
			checkHashes: [],
			rigVersion: keepPlan.rigVersion,
			keep: { qaHash: keepPlan.qaHash }
		}
	});
	expect(s.moving.done).toBe(true);
	expect(s.moving.warnings).toEqual(['slash/east: silhouette bottom differs']);
});

test('a paid-scope cache recovery finishes before a new Studio Move can enter its queue', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	const spec = { ...recoverySpec, activityScope: 'paid:recover' };
	const review = { qaHash: 'c'.repeat(64), rigVersion: 'rig-fingerprint' };
	mocks.keep.mockResolvedValue(review);
	let finish!: (result: { warnings: string[] }) => void;
	mocks.move.mockResolvedValue({ warnings: [] }).mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				finish = resolve;
			})
	);
	Object.assign(s.moving, {
		projectId: 'project',
		spec,
		error: 'Stopped',
		done: false,
		queued: []
	});
	const keeping = s.keepMoveBody('project', structuredClone(spec), review);
	await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledOnce());
	const waiting = s.queueMoves('another-project', [{ ...recoverySpec, itemsOnly: true }]);
	try {
		await Promise.resolve();
		expect(s.moving.queued).toEqual([]);
		expect(mocks.move).toHaveBeenCalledOnce();
	} finally {
		finish({ warnings: [] });
		await Promise.all([keeping, waiting]);
	}
	expect(mocks.move.mock.calls.map(([id]) => id)).toEqual(['project', 'another-project']);
});

const palettePlan = {
	...recoveryPlan,
	checkHashes: ['a', 'b', 'c', 'd'].map((value) => value.repeat(64)),
	recordIds: [],
	rawHashes: ['cached-body-hash'],
	checks: 4,
	gens: 0.4,
	usd: 0.02052,
	directions: ['west'] as import('../../src/lib/store/manifest.ts').DirectionName[],
	changedPixels: 39,
	rawOutliers: 177,
	remainingOutliers: 138,
	changedFrames: 4,
	itemGens: 6
};
const paletteSpec = {
	...recoverySpec,
	measurementRecovery: {
		id: 'previous-joint-consent',
		recordIds: ['old-lost'],
		rigVersion: 'rig-fingerprint',
		checkHashes: []
	}
};

test('body color consent preserves the raw render identity, clears old check consent, and persists before work', async () => {
	const persisted = pending<void>();
	mocks.put.mockImplementationOnce(() => persisted.promise);
	mocks.palette.mockResolvedValue(palettePlan);
	mocks.move.mockRejectedValue(new Error('Offline corrected check stopped'));
	const s = await import('../../src/studio/state.svelte.ts');
	Object.assign(s.moving, {
		projectId: 'project',
		spec: structuredClone(paletteSpec),
		error: 'Palette fit failed',
		done: false
	});
	const run = s.matchMoveBodyColors('project', structuredClone(paletteSpec), palettePlan);
	await vi.waitFor(() => expect(mocks.put).toHaveBeenCalledOnce());
	expect(mocks.palette).toHaveBeenCalledWith('project', {
		...paletteSpec,
		measurementRecovery: undefined
	});
	expect(mocks.move).not.toHaveBeenCalled();
	const stored = mocks.put.mock.calls[0][2];
	expect(stored).toMatchObject({
		status: 'running',
		spec: {
			...recoverySpec,
			bodyPaletteRepair: { version: 'near-rest-v1', rigVersion: palettePlan.rigVersion }
		}
	});
	expect(stored.spec.bodyPaletteRepair.id).toMatch(/^[a-f0-9-]{36}$/);
	expect(stored.spec.measurementRecovery).toBeUndefined();
	persisted.resolve();
	await run;
	expect(mocks.move.mock.calls[0][1]).toEqual(stored.spec);
	expect(mocks.put.mock.calls[1][2]).toMatchObject({ status: 'failed', spec: stored.spec });
	mocks.move.mockClear();
	mocks.palette.mockClear();
	vi.resetModules();
	mocks.get.mockResolvedValue(mocks.put.mock.calls[1][2]);
	const restored = await import('../../src/studio/state.svelte.ts');
	await restored.resumeMove();
	expect(mocks.move).not.toHaveBeenCalled();
	expect(mocks.palette).not.toHaveBeenCalled();
	expect(restored.moving.spec).toEqual(stored.spec);
});

test.each([false, true])(
	'all-cached reuse saves a fresh current-rig intent before work (palette=%s)',
	async (palette) => {
		const current = {
			...recoveryPlan,
			recordIds: [],
			checkHashes: [],
			rigVersion: 'current-rig',
			checks: 0,
			gens: 0,
			usd: 0,
			...(palette
				? {
						palette: {
							directions: ['west'] as import('../../src/lib/store/manifest.ts').DirectionName[],
							changedPixels: 39,
							rawOutliers: 39,
							remainingOutliers: 0,
							changedFrames: 3
						}
					}
				: {})
		};
		const spec = {
			...recoverySpec,
			// Color-only recovery has no outstanding measurement authorization.
			...(palette
				? {
						bodyPaletteRepair: {
							id: 'old-color-consent',
							version: 'near-rest-v1' as const,
							rigVersion: 'old-rig',
							checkHashes: []
						}
					}
				: {
						measurementRecovery: {
							id: 'old-check-consent',
							recordIds: ['old-lost-check'],
							rigVersion: 'old-rig',
							checkHashes: []
						}
					})
		};
		const persisted = pending<void>();
		mocks.recovery.mockResolvedValue(current);
		mocks.put.mockImplementationOnce(() => persisted.promise);
		mocks.move.mockRejectedValue(new Error('Offline after fresh color consent'));
		const s = await import('../../src/studio/state.svelte.ts');
		Object.assign(s.moving, {
			projectId: 'project',
			spec: structuredClone(spec),
			error: 'Publication interrupted',
			done: false
		});
		const running = s.retryMoveMeasurements('project', structuredClone(spec), current);
		await vi.waitFor(() => expect(mocks.put).toHaveBeenCalledOnce());
		expect(mocks.move).not.toHaveBeenCalled();
		const stored = mocks.put.mock.calls[0][2];
		expect(stored.spec.measurementRecovery).toMatchObject({
			recordIds: [],
			rigVersion: 'current-rig'
		});
		expect(stored.spec.measurementRecovery.id).not.toBe('old-check-consent');
		expect(stored.spec.measurementRecovery.id).toMatch(/^[a-f0-9-]{36}$/);
		if (palette)
			expect(stored.spec.bodyPaletteRepair).toEqual({
				id: 'old-color-consent',
				version: 'near-rest-v1',
				checkHashes: current.checkHashes,
				rigVersion: 'current-rig'
			});
		else expect(stored.spec.bodyPaletteRepair).toBeUndefined();
		persisted.resolve();
		await running;
		expect(mocks.move.mock.calls[0][1]).toEqual(stored.spec);
	}
);

test('body color consent rejects changed fields without paid work', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	Object.assign(s.moving, {
		projectId: 'project',
		spec: structuredClone(paletteSpec),
		error: 'Palette fit failed',
		done: false
	});

	for (const [field, value] of Object.entries({
		rawHashes: ['different-body'],
		checkHashes: ['e'.repeat(64)],
		rigVersion: 'changed-rig',
		changedPixels: 999,
		checks: 999,
		itemGens: 999
	})) {
		mocks.palette.mockResolvedValue({ ...palettePlan, [field]: value });
		await expect(
			s.matchMoveBodyColors('project', structuredClone(paletteSpec), palettePlan),
			field
		).rejects.toThrow('Review their cost again');
		expect(mocks.put, field).not.toHaveBeenCalled();
		expect(mocks.move, field).not.toHaveBeenCalled();
		expect(s.moving.error, field).toBe('Palette fit failed');
	}
});

test('existing body color intent cannot be applied twice and interrupted resume retains its identity', async () => {
	const spec = {
		...recoverySpec,
		bodyPaletteRepair: {
			id: 'existing-color-consent',
			version: 'near-rest-v1' as const,
			checkHashes: palettePlan.checkHashes,
			rigVersion: palettePlan.rigVersion
		}
	};
	const s = await import('../../src/studio/state.svelte.ts');
	Object.assign(s.moving, {
		projectId: 'project',
		spec,
		error: 'A corrected check stopped',
		done: false
	});
	await expect(s.matchMoveBodyColors('project', spec, palettePlan)).rejects.toThrow(
		'Review the body colors again'
	);
	expect(mocks.palette).not.toHaveBeenCalled();
	expect(mocks.move).not.toHaveBeenCalled();
	vi.resetModules();
	mocks.get.mockResolvedValue({
		id: 'studio-move',
		spec,
		projectId: 'project',
		status: 'running',
		requestText: s.REQUEST_TEXT
	});
	mocks.move.mockRejectedValue(new Error('Interrupted corrected check stopped'));
	const restored = await import('../../src/studio/state.svelte.ts');
	await restored.resumeMove();
	await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledOnce());
	expect(mocks.move.mock.calls[0][1]).toEqual({ ...spec, activityScope: expect.any(String) });
});

test('body color consent storage failure cannot start paid work', async () => {
	mocks.palette.mockResolvedValue(palettePlan);
	mocks.put.mockRejectedValue(new Error('Consent storage blocked'));
	const s = await import('../../src/studio/state.svelte.ts');
	Object.assign(s.moving, {
		projectId: 'project',
		spec: structuredClone(paletteSpec),
		error: 'Palette fit failed',
		done: false
	});
	await s.matchMoveBodyColors('project', structuredClone(paletteSpec), palettePlan);
	expect(mocks.move).not.toHaveBeenCalled();
	expect(s.moving.error).toMatchObject({
		translation: message('state.couldNotSaveFlowFailure', { error: 'Consent storage blocked' })
	});
});

const itemColorPlan = {
	version: 'neutral-owned-v1' as const,
	fingerprint: 'reviewed-item-and-rig',
	materialId: 'sword-metal',
	changedPixels: 20,
	changedFrames: [0, 1],
	unmatchedPixels: 0,
	missingFrames: []
};

test('free item palette refresh preserves the outfit, selected view and inspector without invoking paid flow', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	s.doc.id = 'project';
	s.doc.items = { main_hand: 'sword' };
	s.doc.variants = { 'sword-metal': 'azure' };
	s.ui.selected = 'sword';
	s.ui.anim = 'slash';
	s.ui.dir = 'west';
	s.ui.frame = 3;
	const project = {
		manifest: { ...fixtureManifest(), name: 'Refreshed palette' },
		images: new Map()
	};
	mocks.match.mockResolvedValue(undefined);
	mocks.load.mockResolvedValue({ project, rec: { manifest: project.manifest } });
	await s.matchItemPalette('project', 'sword', 'slash', 'west', itemColorPlan);
	expect(mocks.match).toHaveBeenCalledWith(
		'project',
		'sword',
		'slash',
		'west',
		itemColorPlan,
		expect.any(Function)
	);
	expect(s.store.project).toBe(project);
	expect(s.doc.items).toEqual({ main_hand: 'sword' });
	expect(s.doc.variants).toEqual({ 'sword-metal': 'azure' });
	expect(s.ui).toMatchObject({ selected: 'sword', anim: 'slash', dir: 'west', frame: 3 });
	expect(mocks.move).not.toHaveBeenCalled();
	expect(mocks.create).not.toHaveBeenCalled();
	expect(mocks.setup).not.toHaveBeenCalled();
});

test('free item palette cannot replace a newer pending navigation even while the old project remains displayed', async () => {
	const work = pending<void>(),
		navigation = pending<never>();
	mocks.match.mockReturnValue(work.promise);
	mocks.source.mockReturnValue(navigation.promise);
	const s = await import('../../src/studio/state.svelte.ts');
	s.doc.id = 'old-project';
	const run = s.matchItemPalette('old-project', 'sword', 'slash', 'west', itemColorPlan);
	await vi.waitFor(() => expect(mocks.match).toHaveBeenCalledOnce());
	void s.openProject('new-project');
	await vi.waitFor(() => expect(mocks.source).toHaveBeenCalledOnce());
	expect(s.doc.id).toBe('old-project');
	work.resolve();
	await run;
	expect(mocks.load).not.toHaveBeenCalled();
});

test('free item palette applies only the newest refresh when two item corrections complete close together', async () => {
	const older = pending<{ project: any; rec?: { manifest: unknown } }>(),
		newer = pending<{ project: any; rec: { manifest: unknown } }>();
	mocks.match.mockResolvedValue(undefined);
	mocks.load.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
	const s = await import('../../src/studio/state.svelte.ts');
	s.doc.id = 'project';
	const first = s.matchItemPalette('project', 'first-item', 'slash', 'west', itemColorPlan);
	await vi.waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(1));
	const second = s.matchItemPalette('project', 'second-item', 'slash', 'west', itemColorPlan);
	await vi.waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(2));
	const currentProject = {
		manifest: { ...fixtureManifest(), name: 'Both corrections' },
		images: new Map()
	};
	newer.resolve({ project: currentProject, rec: { manifest: currentProject.manifest } });
	await second;
	older.resolve({
		project: { manifest: { ...fixtureManifest(), name: 'Older snapshot' }, images: new Map() }
	});
	await first;
	expect(s.store.project).toBe(currentProject);
});

test('a palette refresh re-reads export preferences saved after its project read started', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	const original = { manifest: fixtureManifest(), images: new Map() },
		first = pending<{ project: typeof original }>();
	s.doc.id = 'project';
	s.store.project = structuredClone(original);
	mocks.match.mockResolvedValue(undefined);
	mocks.load.mockReturnValueOnce(first.promise).mockImplementationOnce(async () => {
		const project = structuredClone(s.store.project!);
		return { project, rec: { manifest: project.manifest } };
	});
	const refreshing = s.matchItemPalette('project', 'sword', 'walk', 'south', itemColorPlan);
	await vi.waitFor(() => expect(mocks.load).toHaveBeenCalledOnce());
	s.store.project.manifest.rig.animations[0].loop = false;
	s.doc.rev++;
	first.resolve({ project: original });
	await refreshing;
	expect(mocks.load).toHaveBeenCalledTimes(2);
	expect(s.store.project.manifest.rig.animations[0].loop).toBe(false);
	expect(mocks.match).toHaveBeenCalledOnce();
});

test('merged move flow keeps durable guards while publishing its warnings', async () => {
	const body = pending<{ warnings: string[] }>();
	let callback!: (p: Progress) => void;
	mocks.move.mockImplementation((_project, _spec, onProgress) => {
		callback = onProgress;
		return body.promise;
	});
	const s = await import('../../src/studio/state.svelte.ts');
	s.moving.warnings = ['old-warning'];
	const spec = { ...recoverySpec };
	const run = s.startMove('other-project', spec);
	await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledOnce());
	expect(mocks.put.mock.calls[0][2]).toMatchObject({ status: 'running', spec });
	expect(s.moving.warnings).toEqual([]);
	callback(progress('animate', 3));
	await s.startMove('other-project', { ...spec, seed: 987 });
	expect(mocks.move).toHaveBeenCalledOnce();
	body.resolve({ warnings: ['Review equipment separately'] });
	await run;
	expect(s.moving.warnings).toEqual(['Review equipment separately']);
	expect(s.moving.done).toBe(true);
	expect(mocks.del).toHaveBeenCalledWith('projects', 'studio-move');
	callback(progress('animate', 99));
	expect(s.moving.progress).toEqual(progress('animate', 3));
	await s.dismissMove();
	expect(s.moving.warnings).toEqual([]);
});

test('concurrent item starts claim distinct draft ids while the item pipeline loads', async () => {
	const manifest = JSON.parse(
		readFileSync(new URL('../../public/fixtures/s2/fixture.json', import.meta.url), 'utf8')
	);
	// Initial creation now needs a genuine still instead of spending on the fixture's animations.
	manifest.rig.animations.unshift({
		id: 'default',
		cells: 1,
		frames: [{ cell: 0, ms: 100 }],
		loop: true
	});
	const base = manifest.items.find((i: { id: string }) => i.id === manifest.rig.baseItem);
	base.layers[0].cells = {
		default: Object.fromEntries(
			manifest.rig.directions
				.filter((d: { mirrorOf?: string }) => !d.mirrorOf)
				.map((d: { id: string }) => [d.id, ['sha256:standing-fixture']])
		)
	};
	mocks.load.mockResolvedValue({ rec: { id: 'project', manifest } });
	const s = await import('../../src/studio/state.svelte.ts');
	const input = { name: 'Hat', slot: 'head', prompt: 'a hat' };
	await Promise.all([s.startItem(input), s.startItem(input)]);
	const ids = s.gens.map((g) => g.draft.spec.id);
	expect(ids).toHaveLength(2);
	expect(new Set(ids).size).toBe(2);
	// Each start also runs its draft (the mocked queue cannot submit, so both end failed); let that finish inside the test.
	await vi.waitFor(() => expect(s.gens.map((g) => g.phase)).toEqual(['failed', 'failed']));
	await vi.waitFor(() => expect(draftsSaved().length).toBeGreaterThanOrEqual(4));
	expect(
		draftsSaved()
			.at(-1)
			?.gens.map((g) => g.draft.spec.id)
	).toEqual(ids);
});

const fixtureManifest = () =>
	JSON.parse(
		readFileSync(new URL('../../public/fixtures/s2/fixture.json', import.meta.url), 'utf8')
	);
/** The demo without its Standing state, like an imported character that has none: it opens on Walk. */
const walkOnlyManifest = () => {
	const manifest = fixtureManifest();
	manifest.rig.animations = manifest.rig.animations.filter(
		({ id }: { id: string }) => id !== 'default'
	);
	for (const item of manifest.items) for (const layer of item.layers) delete layer.sheets.default;
	return manifest;
};

test('an AI item draft retains its paid scope if the last chat closes while loading', async () => {
	const { beginAssistantSession } = await import('../../src/lib/renderer.ts');
	const { reviewItemStanding } = await import('../../src/lib/items/run.ts');
	const { itemRoute, newItemSpec } = await import('../../src/studio/itemRoute.ts');
	const project = await equipmentFixture();
	const rec = { id: 'project', manifest: project.manifest } as StoredProject;
	const ctx = { rec, project };
	const loaded = pending<typeof ctx>();
	mocks.load.mockReturnValue(loaded.promise);
	const s = await import('../../src/studio/state.svelte.ts');
	s.doc.id = rec.id;
	const input = { name: 'Hat', slot: 'head', prompt: 'a hat', method: 'anchor' } as const;
	const chat = beginAssistantSession();
	const starting = s.startItem(input, {
		projectId: rec.id,
		gens: itemRoute.plan(rec.manifest.rig, ctx, input).gens,
		standingInputs: reviewItemStanding(rec, newItemSpec(ctx, input)),
		paidScope: 'paid:closed-chat'
	});
	await vi.waitFor(() => expect(mocks.load).toHaveBeenCalled());
	chat.close();
	loaded.resolve(ctx);
	expect(await starting).toBeTypeOf('string');
	expect(s.gens[0]?.draft.activityScope).toBe('paid:closed-chat');
	await vi.waitFor(() => expect(s.gens[0]?.phase).toBe('failed'));
});

test.each(['same character', 'another character', 'another selection'])(
	'standing preview after draft persistence respects %s',
	async (target) => {
		const project = await equipmentFixture(),
			held = pending<void>(),
			storing = pending<void>();
		mocks.load.mockResolvedValue({ rec: { id: 'project', manifest: project.manifest }, project });
		mocks.commitDrafts.mockImplementationOnce(() => {
			storing.resolve();
			return held.promise;
		});
		const s = await import('../../src/studio/state.svelte.ts');
		s.doc.id = 'project';
		s.ui.anim = 'walk';
		const starting = s.startItem({ name: 'Hat', slot: 'head', prompt: 'a hat' });
		await storing.promise;
		if (target === 'another character') s.doc.id = 'other-project';
		if (target === 'another selection') s.ui.selected = 'another-item';
		held.resolve();
		await starting;
		expect(s.ui.anim).toBe(target === 'same character' ? 'rest' : 'walk');
		await vi.waitFor(() => expect(s.gens[0].phase).toBe('failed'));
	}
);
test('putting on an item the shown move has no frames for shows it standing instead of invisible', async () => {
	const project = await equipmentFixture(),
		m = project.manifest,
		body = m.items[0].layers[0],
		hat = m.items[1];
	// Standing and Walk bodies; the hat was made for standing only.
	m.rig.animations = [
		{ id: 'default', cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] },
		{ id: 'walk', cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] }
	];
	body.cells = { default: body.cells!.rest, walk: body.cells!.rest };
	hat.layers[0].cells = { default: hat.layers[0].cells!.rest };
	hat.coverage = ['default/south/0'];
	const s = await import('../../src/studio/state.svelte.ts');
	s.store.project = project;
	s.doc.items = { body: 'base' };
	s.ui.anim = 'walk';
	s.wear('hat');
	expect(s.doc.items.head).toBe('hat');
	expect(s.ui.anim).toBe('default');
	// Taking it off changes no move, and neither does an item the shown move can show.
	s.ui.anim = 'walk';
	s.wear('hat');
	expect([s.doc.items.head, s.ui.anim]).toEqual([null, 'walk']);
	// Top-down and Side-scroller pick the move from movement, not from this choice: wearing there changes no state.
	const { experience } = await import('../../src/studio/experience/state.svelte.ts');
	for (const mode of ['topdown', 'side'] as const) {
		experience.mode = mode;
		s.wear('hat');
		expect([s.doc.items.head, s.ui.anim]).toEqual(['hat', 'walk']);
		s.wear('hat');
		expect([s.doc.items.head, s.ui.anim]).toEqual([null, 'walk']);
	}
	experience.mode = 'preview';
	hat.layers[0].cells!.walk = hat.layers[0].cells!.default;
	hat.coverage.push('walk/south/0');
	s.wear('hat');
	expect([s.doc.items.head, s.ui.anim]).toEqual(['hat', 'walk']);
});

test('a layer step skips layers it does not visibly cross', async () => {
	// The fixture's hat and body share no pixel, so moving the hat past the body would change nothing anyone sees.
	const project = await equipmentFixture();
	const s = await import('../../src/studio/state.svelte.ts');
	s.store.project = project;
	s.doc.id = 'layer-order-apart';
	s.doc.items = { body: 'base', head: 'hat' };
	s.ui.anim = 'rest';
	s.ui.dir = 'south';
	expect(s.itemLayerNeighbors('hat')).toEqual({ behind: undefined, ahead: undefined });
	// Its place counts only layers it overlaps, so the body it never touches is not part of its order.
	expect(s.itemLayerPosition('hat')).toEqual({ position: 1, count: 1 });
	expect(s.moveLayer('hat', -1, false)).toBeUndefined();
	expect(project.manifest.slots.find((slot) => slot.id === 'head')!.zOverrides).toBeUndefined();
});

test('an unworn item can be ordered among the worn layers, and a hidden one cannot', async () => {
	const project = await equipmentFixture();
	// The body reaches under the hat, so crossing it changes the picture.
	const base = project.manifest.items.find((item) => item.id === 'base')!;
	project.images
		.get(base.layers[0].cells!.rest!.south![0]!)!
		.data.set([180, 120, 90, 255], (18 * 64 + 20) * 4);
	const s = await import('../../src/studio/state.svelte.ts');
	s.store.project = project;
	s.doc.id = 'layer-order';
	s.doc.items = { body: 'base' };
	s.ui.anim = 'rest';
	s.ui.dir = 'south';
	s.ui.frame = 0;
	const head = project.manifest.slots.find((slot) => slot.id === 'head')!;
	// Not worn: the hat is placed as if worn, so it can be ordered before wearing it.
	expect(s.itemLayerNeighbors('hat').behind).toBeDefined();
	expect(s.itemLayerNeighbors('hat').ahead).toBeUndefined();
	// Each step moves its place among the layers it overlaps by exactly one.
	expect(s.itemLayerPosition('hat')).toEqual({ position: 2, count: 2 });
	s.moveLayer('hat', -1, false);
	expect(head.zOverrides).toEqual([{ layer: 'fg', z: 9 }]);
	expect(s.itemLayerPosition('hat')).toEqual({ position: 1, count: 2 });
	expect(s.itemLayerNeighbors('hat').ahead).toBeDefined();
	// Forward again draws exactly what the default order draws (the hat only shows facing south here), so the step saves
	// the default order instead of a rule that changes nothing.
	s.moveLayer('hat', 1, true);
	expect(head.zOverrides).toEqual([]);
	// A step for this facing only adds a rule for it alone.
	s.moveLayer('hat', -1, true);
	expect(head.zOverrides).toEqual([{ layer: 'fg', z: expect.any(Number), dir: 'south' }]);
	expect(s.itemLayerNeighbors('hat').behind).toBeUndefined();
	expect(s.itemLayerNeighbors('hat').ahead).toBeDefined();
	// A worn item that hides the body's slot leaves it out of the draw order: its arrows do nothing.
	const hat = project.manifest.items.find((item) => item.id === 'hat')!;
	hat.hides = ['body'];
	s.doc.items = { body: 'base', head: 'hat' };
	expect(s.itemLayerNeighbors('base').behind).toBeUndefined();
	s.moveLayer('base', -1, false);
	expect(project.manifest.slots.find((slot) => slot.id === 'body')!.zOverrides).toBeUndefined();
});

test('a step back to the default look saves the default order', async () => {
	const project = await equipmentFixture();
	// The body reaches under the hat, so the hat has a place behind it and one in front.
	const base = project.manifest.items.find((item) => item.id === 'base')!;
	project.images
		.get(base.layers[0].cells!.rest!.south![0]!)!
		.data.set([180, 120, 90, 255], (18 * 64 + 20) * 4);
	const s = await import('../../src/studio/state.svelte.ts');
	const { defaultFrontOrder } = await import('../../src/studio/slots.ts');
	s.store.project = project;
	s.doc.id = 'layer-order-default';
	s.doc.items = { body: 'base', head: 'hat' };
	s.ui.anim = 'rest';
	s.ui.dir = 'south';
	const hat = project.manifest.items.find((item) => item.id === 'hat')!;
	const head = project.manifest.slots.find((slot) => slot.id === 'head')!;
	const ladder = defaultFrontOrder(project.manifest, hat);
	const front = () => (head.zOverrides ?? []).filter((rule) => rule.layer === 'fg');
	s.moveLayer('hat', -1, false, 'rest', 'south', ladder);
	expect(front()).not.toEqual(ladder);
	// Back, then Forward again: the same picture as the default, so the order reads as unchanged.
	s.moveLayer('hat', 1, false, 'rest', 'south', ladder);
	expect(front()).toEqual(ladder);
	// Leave no save pending for the tests that follow.
	await s.flushSave();
});

describe('undo history', () => {
	/** Saved records in memory, written through the same db calls the Studio uses. */
	function records() {
		const saved = new Map<string, any>();
		mocks.get.mockImplementation(async (_store, id) => structuredClone(saved.get(id)));
		mocks.put.mockImplementation(async (_store, id, value) => {
			saved.set(id, structuredClone(value));
		});
		mocks.update.mockImplementation(async (_store, id, change) => {
			const next = change(structuredClone(saved.get(id)), (key: string) =>
				structuredClone(saved.get(key))
			);
			saved.set(id, structuredClone(next));
			return next;
		});
		mocks.updateCharacter.mockImplementation(async (id, _blobs, change) => {
			saved.set(id, structuredClone(change(structuredClone(saved.get(id)))));
		});
		mocks.saveIdle.mockImplementation(async (original, next) => {
			saved.set(original.id, structuredClone(next));
		});
		return saved;
	}
	/** Saved characters `ids`, with the first one open. */
	async function opened(...ids: string[]) {
		const s = await import('../../src/studio/state.svelte.ts');
		const saved = records();
		for (const id of ids)
			saved.set(id, {
				id,
				savedAt: '',
				origin: 'studio',
				manifest: fixtureManifest(),
				dress: { current: { items: { body: 'base' }, variants: {} } }
			});
		mocks.source.mockImplementation(async (id: string) => ({
			project: { manifest: structuredClone(saved.get(id).manifest), images: new Map() },
			current: structuredClone(saved.get(id).dress?.current),
			record: structuredClone(saved.get(id))
		}));
		s.store.projects = ids.map((id) => ({
			id,
			name: id,
			demo: false,
			dev: false,
			savedAt: '',
			look: ''
		}));
		await s.openProject(ids[0]);
		return { s, saved };
	}
	const hat = () => message('history.wear', { name: 'Wizard hat' });
	/** An artwork step as an edit records it once its save landed (the new artwork is already stored here). */
	const pushed = async (
		s: typeof import('../../src/studio/state.svelte.ts'),
		o: Parameters<typeof s.prepareArtworkStep>[0]
	) => s.recordArtworkStep(o.projectId, await s.prepareArtworkStep(o, new Map()));
	const itemIn = (record: any, id: string) =>
		record.manifest.items.find((item: { id: string }) => item.id === id);

	test('creation returns to the invoking play view and exits if another character opens', async () => {
		const { s } = await opened('rig-a', 'rig-b');
		const { customize, experience, setMode } =
			await import('../../src/studio/experience/state.svelte.ts');
		customize();
		setMode('topdown');
		s.openNewItem('head');
		expect(experience.mode).toBe('preview');
		await s.openProject('rig-a', { quiet: true });
		expect(experience.creation?.projectId).toBe('rig-a');
		s.leaveCreation();
		expect(experience.mode).toBe('topdown');
		s.openNewItem('head');
		await s.openProject('rig-b');
		expect(experience.creation).toBeNull();
		expect(experience.screen).toBe('studio');
		expect(s.doc.id).toBe('rig-b');
	});

	test('leaving New item cancels switching to the demo copy while it loads', async () => {
		const { s } = await opened('fixture:s2', 'rig-b');
		const { customize, experience } = await import('../../src/studio/experience/state.svelte.ts');
		const { saveCopy } = await import('../../src/studio/create.ts');
		vi.mocked(saveCopy).mockResolvedValue('rig-b');
		customize();
		s.openNewItem('head');
		const screen = experience.creation;
		const read = pending<void>();
		const source = mocks.source.getMockImplementation()!;
		mocks.source.mockImplementationOnce(async (id) => {
			await read.promise;
			return source(id);
		});
		const copy = s.copyDemo(() => experience.creation === screen);
		try {
			await vi.waitFor(() => expect(mocks.source.mock.calls.at(-1)?.[0]).toBe('rig-b'));
			s.leaveCreation();
		} finally {
			read.resolve();
			await copy;
		}
		expect(s.doc.id).toBe('fixture:s2');
		expect(experience.screen).toBe('studio');
	});

	test('an item drawn on one character and saved after switching to another leaves the other in view', async () => {
		const { s, saved } = await opened('rig-a', 'rig-b');
		const { manifest } = saved.get('rig-a');
		manifest.rig.animations.push({
			id: 'default',
			cells: 1,
			loop: true,
			frames: [{ cell: 0, ms: 100 }]
		});
		const { drawnFacings, standingArt } = await import('../../src/lib/handmade/item.ts');
		const write = mocks.updateCharacter.getMockImplementation()!;
		mocks.updateCharacter.mockImplementationOnce(async (...args: Parameters<typeof write>) => {
			await s.openProject('rig-b');
			return write(...args);
		});
		const { w, h } = manifest.rig.cell;
		const art = { w, h, data: new Uint8ClampedArray(w * h * 4) };
		art.data.set([200, 40, 40, 255], (h / 2) * w * 4 + w * 2);
		await s.addHandItem(
			'rig-a',
			{ name: 'Hat', slot: 'head', art: new Map([[drawnFacings(manifest)[0], art]]) },
			standingArt(manifest)
		);
		expect(itemIn(saved.get('rig-a'), saved.get('rig-a').manifest.items.at(-1).id).name).toBe(
			'Hat'
		);
		expect(s.doc.id).toBe('rig-b');
	});

	test('reopening the open character keeps its history, and each character keeps its own until it is deleted', async () => {
		const { s } = await opened('rig-a', 'rig-b');
		const listed = s.store.projects;
		s.wear('hat_wizard');
		// Setup, a new move and Keep it reload the open character like this.
		await s.openProject('rig-a');
		expect(s.doc.undo.map((step) => step.label)).toEqual([hat()]);
		await s.undo();
		expect(s.doc.items.head ?? null).toBeNull();
		await s.redo();
		expect(s.doc.items.head).toBe('hat_wizard');
		await s.openProject('rig-b');
		expect([s.doc.undo, s.doc.redo]).toEqual([[], []]);
		await s.openProject('rig-a');
		expect(s.doc.undo.map((step) => step.label)).toEqual([hat()]);
		await s.undo();
		expect(s.doc.items.head ?? null).toBeNull();
		// A character no longer listed when it closes (deleted) keeps no history, also when it comes back.
		s.store.projects = listed.filter((p) => p.id !== 'rig-a');
		await s.openProject('rig-b');
		s.store.projects = listed;
		await s.openProject('rig-a');
		expect([s.doc.undo, s.doc.redo]).toEqual([[], []]);
	});

	test('a finished setup keeps the history of the character it reloads', async () => {
		const { s } = await opened('rig-a');
		s.wear('hat_wizard');
		mocks.setup.mockResolvedValue(undefined);
		await s.startSetup({
			projectId: 'rig-a',
			baseHash: 'sha256:' + 'a'.repeat(64),
			restAnim: 'idle',
			looks: 'body',
			seed: 1
		});
		expect(s.ui.toasts.at(-1)?.text).toEqual(
			message('state.characterReadyForSkeletonPosedItemsAnd')
		);
		expect(s.doc.undo.map((step) => step.label)).toEqual([hat()]);
		await s.undo();
		expect(s.doc.items.head ?? null).toBeNull();
		await s.redo();
		expect(s.doc.items.head).toBe('hat_wizard');
	});

	test('Undo never wears an item deleted for good since its step', async () => {
		const { s } = await opened('rig-a');
		s.wear('hat_wizard');
		s.clearSlots(['head']);
		const m = s.store.project!.manifest;
		m.items = m.items.filter((item) => item.id !== 'hat_wizard');
		await s.undo();
		expect(s.doc.items.head ?? null).toBeNull();
	});

	test('an artwork step writes back the record it replaced, keeps newer live parts, and refuses a changed artwork', async () => {
		const { s, saved } = await opened('rig-a');
		const added = 'b'.repeat(64);
		const before = structuredClone(saved.get('rig-a')),
			after = structuredClone(before);
		after.manifest.rig.cell = { w: 96, h: 96 };
		after.manifest.rig.rest = { south: { image: `sha256:${added}` } };
		saved.set('rig-a', structuredClone(after));
		mocks.getBlob.mockResolvedValue(new Blob(['png']));
		await pushed(s, {
			projectId: 'rig-a',
			label: message('adjustFrame.title'),
			before,
			after,
			action: 'change the frame of'
		});
		expect(mocks.getBlob).toHaveBeenCalledWith(added);
		// Renamed since (here or in another tab): a live part the step keeps.
		saved.get('rig-a').manifest.name = 'Renamed';
		await s.undo();
		expect(saved.get('rig-a').manifest.rig.cell).toEqual(before.manifest.rig.cell);
		expect(saved.get('rig-a').manifest.rig.rest).toEqual(before.manifest.rig.rest);
		expect(saved.get('rig-a').manifest.name).toBe('Renamed');
		expect([...mocks.saveIdle.mock.calls.at(-1)![2].keys()]).toEqual([added]);
		expect(s.doc.redo.map((step) => step.label)).toEqual([message('adjustFrame.title')]);
		await s.redo();
		expect(saved.get('rig-a').manifest.rig.cell).toEqual({ w: 96, h: 96 });
		expect(saved.get('rig-a').manifest.name).toBe('Renamed');
		// Artwork changed since (a new move): writing the old record back would lose it, so the step refuses, for good, and
		// is removed so the steps behind it stay reachable.
		saved.get('rig-a').manifest.rig.animations.push({ id: 'new', cells: 1, frames: [] });
		await s.undo();
		expect(s.ui.toasts.at(-1)?.text).toEqual(message('history.changed'));
		expect([s.doc.undo, s.doc.redo]).toEqual([[], []]);
		expect(saved.get('rig-a').manifest.rig.cell).toEqual({ w: 96, h: 96 });
	});

	test('a step refused for good is removed so the older steps stay reachable; one refused for now stays', async () => {
		const { s, saved } = await opened('rig-a');
		s.wear('hat_wizard');
		await s.flushSave();
		const before = structuredClone(saved.get('rig-a')),
			after = structuredClone(before);
		after.manifest.rig.cell = { w: 96, h: 96 };
		saved.set('rig-a', structuredClone(after));
		await pushed(s, {
			projectId: 'rig-a',
			label: message('adjustFrame.title'),
			before,
			after,
			action: 'change the frame of'
		});
		// Refused for now (the character is still loading): it stays and says why.
		s.doc.loading = true;
		await s.undo();
		expect(s.ui.toasts.at(-1)?.text).toEqual(message('state.waitForCharacter'));
		expect(s.doc.undo.map((step) => step.label)).toEqual([hat(), message('adjustFrame.title')]);
		s.doc.loading = false;
		// Refused for good: removed, and the wear behind it undoes next.
		saved.get('rig-a').manifest.rig.animations.push({ id: 'new', cells: 1, frames: [] });
		dismissNewest(s);
		await s.undo();
		expect(s.ui.toasts.at(-1)?.text).toEqual(message('history.changed'));
		expect(s.doc.undo.map((step) => step.label)).toEqual([hat()]);
		await s.undo();
		expect(s.doc.items.head ?? null).toBeNull();
	});

	test("undoing a direction removal brings back that direction's layer order and keeps slot edits made since", async () => {
		const { s, saved } = await opened('rig-a');
		const before = structuredClone(saved.get('rig-a')),
			after = structuredClone(before);
		const slot = (r: any, id: string) => r.manifest.slots.find((x: { id: string }) => x.id === id);
		slot(before, 'head').zOverrides = [{ layer: 'fg', z: 77, dir: 'north' }];
		after.manifest.rig.directions = after.manifest.rig.directions.filter(
			(d: { id: string }) => d.id !== 'north'
		);
		saved.set('rig-a', structuredClone(after));
		await pushed(s, {
			projectId: 'rig-a',
			label: message('history.changeDirections'),
			before,
			after,
			action: 'change directions for'
		});
		// A layer order edit made since, in the same slot list.
		slot(saved.get('rig-a'), 'hair').zOverrides = [{ layer: 'fg', z: 55 }];
		await s.undo();
		expect(saved.get('rig-a').manifest.rig.directions).toEqual(before.manifest.rig.directions);
		expect(slot(saved.get('rig-a'), 'head').zOverrides).toEqual([
			{ layer: 'fg', z: 77, dir: 'north' }
		]);
		expect(slot(saved.get('rig-a'), 'hair').zOverrides).toEqual([{ layer: 'fg', z: 55 }]);
		await s.redo();
		expect(slot(saved.get('rig-a'), 'head').zOverrides ?? []).toEqual([]);
		expect(slot(saved.get('rig-a'), 'hair').zOverrides).toEqual([{ layer: 'fg', z: 55 }]);
	});

	test('a draft saving itself keeps Redo, while Keep it clears it', async () => {
		const { s } = await opened('rig-a');
		s.wear('helmet_steel');
		await s.undo();
		expect(s.doc.redo).toHaveLength(1);
		await s.openProject('rig-a', { quiet: true, wear: 'hat_wizard' });
		expect(s.doc.undo.map((step) => step.label)).toEqual([hat()]);
		expect(s.doc.redo).toHaveLength(1);
		await s.undo();
		await s.openProject('rig-a', { wear: 'hat_wizard' });
		expect(s.doc.redo).toEqual([]);
	});

	test('one step for several items undoes and redoes only them, after their saves moved them, keeping other edits', async () => {
		const { s, saved } = await opened('rig-a');
		const before = structuredClone(saved.get('rig-a')),
			after = structuredClone(before);
		const look = (r: any, id: string) => itemIn(r, id).layers[0].sheets.walk;
		for (const id of ['vest_leather', 'cape_red'])
			itemIn(after, id).layers[0].sheets.walk = `cleaned/${id}.png`;
		// Saving an item moves it to the end of the list.
		const vest = after.manifest.items.findIndex((it: { id: string }) => it.id === 'vest_leather');
		after.manifest.items.push(...after.manifest.items.splice(vest, 1));
		saved.set('rig-a', structuredClone(after));
		const step = (await s.prepareArtworkStep(
			{
				projectId: 'rig-a',
				label: message('fixFrames.title'),
				before,
				after,
				itemIds: ['vest_leather', 'cape_red']
			},
			new Map()
		))!;
		s.recordArtworkStep('rig-a', step);
		// Another edit lands on an item outside the step.
		const other = structuredClone(saved.get('rig-a'));
		itemIn(other, 'hair_brown').layers[0].sheets.walk = 'repainted.png';
		saved.set('rig-a', other);
		await s.undo();
		const undone = saved.get('rig-a');
		expect(['vest_leather', 'cape_red', 'hair_brown'].map((id) => look(undone, id))).toEqual([
			look(before, 'vest_leather'),
			look(before, 'cape_red'),
			'repainted.png'
		]);
		await s.redo();
		const redone = saved.get('rig-a');
		expect(['vest_leather', 'cape_red', 'hair_brown'].map((id) => look(redone, id))).toEqual([
			'cleaned/vest_leather.png',
			'cleaned/cape_red.png',
			'repainted.png'
		]);
	});

	test('a finished Redo always rejoins Undo; a finished Undo joins Redo unless a new action cleared it', async () => {
		const { s, saved } = await opened('rig-a');
		const before = structuredClone(saved.get('rig-a')),
			after = structuredClone(before);
		after.manifest.rig.cell = { w: 96, h: 96 };
		saved.set('rig-a', structuredClone(after));
		const frame = message('adjustFrame.title');
		const step = (await s.prepareArtworkStep(
			{ projectId: 'rig-a', label: frame, before, after, action: 'change the frame of' },
			new Map()
		))!;
		s.recordArtworkStep('rig-a', step);
		/** The next write waits until `land` is called while something else happens. */
		const held = () => {
			const gate: { land?: () => void } = {};
			mocks.saveIdle.mockImplementationOnce(
				(original, next) =>
					new Promise<void>((resolve) => {
						gate.land = () => {
							saved.set(original.id, structuredClone(next));
							resolve();
						};
					})
			);
			return gate;
		};
		const labels = () => [
			s.doc.undo.map((entry) => entry.label),
			s.doc.redo.map((entry) => entry.label)
		];
		await s.undo();
		// A notice's Undo of a step no longer in the history says so.
		await s.undoStep('rig-a', step);
		expect(s.ui.toasts.at(-1)?.text).toEqual(message('history.notInHistory'));
		// A Redo that lands after a new action still rejoins Undo: its change is in storage.
		let gate = held();
		const redoing = s.redo();
		await vi.waitFor(() => expect(gate.land).toBeDefined());
		s.wear('hat_wizard');
		gate.land!();
		await redoing;
		expect(labels()).toEqual([[hat(), frame], []]);
		// A Trash refresh that removes no steps keeps their identities while Undo is saving.
		gate = held();
		const undoing = s.undo();
		await vi.waitFor(() => expect(gate.land).toBeDefined());
		const stacks = [s.doc.undo, s.doc.redo];
		expect(s.historyBusy()).toBe(true);
		await s.refreshRecentlyDeleted();
		expect(s.doc.undo).toBe(stacks[0]);
		expect(s.doc.redo).toBe(stacks[1]);
		gate.land!();
		await undoing;
		expect(s.historyBusy()).toBe(false);
		expect(labels()).toEqual([[hat()], [frame]]);
		// An Undo landing after a new action, which cleared Redo, joins neither.
		await s.redo();
		gate = held();
		const cleared = s.undo();
		await vi.waitFor(() => expect(gate.land).toBeDefined());
		s.wear('helmet_steel');
		gate.land!();
		await cleared;
		expect(labels()).toEqual([[hat(), message('history.wear', { name: 'Steel helmet' })], []]);
		expect(saved.get('rig-a').manifest.rig.cell).toEqual(before.manifest.rig.cell);
	});

	test('a step stays on its stack while its write runs, and a write that fails or never finishes neither loses it nor silently stops Undo', async () => {
		const { s, saved } = await opened('rig-a');
		const before = structuredClone(saved.get('rig-a')),
			after = structuredClone(before);
		after.manifest.rig.cell = { w: 96, h: 96 };
		saved.set('rig-a', structuredClone(after));
		await pushed(s, {
			projectId: 'rig-a',
			label: message('adjustFrame.title'),
			before,
			after,
			action: 'change the frame of'
		});
		const frame = [message('adjustFrame.title')];
		// A failed write keeps the step where it was and says why.
		mocks.saveIdle.mockRejectedValueOnce(new Error('Disk full'));
		await s.undo();
		expect(s.ui.toasts.at(-1)?.text).toBe('Disk full');
		expect([s.doc.undo.map((step) => step.label), s.doc.redo]).toEqual([frame, []]);
		// A write that never finishes: the step stays on its stack, and a later Undo says what it waits for.
		mocks.saveIdle.mockReturnValueOnce(new Promise(() => {}));
		void s.undo();
		await vi.waitFor(() => expect(mocks.saveIdle).toHaveBeenCalledTimes(2));
		expect([s.doc.undo.map((step) => step.label), s.doc.redo]).toEqual([frame, []]);
		dismissNewest(s);
		await s.undo();
		expect(s.ui.toasts.at(-1)?.text).toEqual(message('history.busy'));
		expect(s.doc.undo.map((step) => step.label)).toEqual(frame);
	});

	test('Match item colors is a step that writes back only that item', async () => {
		const { s, saved } = await opened('rig-a');
		const matched = 'c'.repeat(64);
		mocks.load.mockImplementation(async () => ({
			rec: saved.get('rig-a'),
			project: { manifest: saved.get('rig-a').manifest, images: new Map() }
		}));
		mocks.match.mockImplementation(async (_p, _i, _a, _d, _r, beforeWrite) => {
			const before = structuredClone(saved.get('rig-a')),
				after = structuredClone(before);
			itemIn(after, 'hat_wizard').dressed = { south: `sha256:${matched}` };
			// The new frame is in what the save writes, not yet stored.
			await beforeWrite({ before, after }, new Map([[matched, new Blob(['png'])]]));
			saved.set('rig-a', structuredClone(after));
		});
		mocks.all.mockResolvedValue([saved.get('rig-a')]);
		await s.refreshProjects();
		const revision = s.savedRevision('rig-a');
		expect(revision).toBeDefined();
		await s.matchItemPalette('rig-a', 'hat_wizard', 'walk', 'south', itemColorPlan);
		// Characters riding this one reload its new artwork.
		expect(s.savedRevision('rig-a')).not.toBe(revision);
		expect(s.doc.undo.map((step) => step.label)).toEqual([message('itemPane.matchItemColors')]);
		// Changes since to other items and to this item's name stay.
		const hat = () => itemIn(saved.get('rig-a'), 'hat_wizard');
		const liveRules = { name: 'Pointy hat', untucks: ['hair'], follow: 'move' };
		Object.assign(hat(), liveRules);
		itemIn(saved.get('rig-a'), 'cape_red').prompt = 'newer cape';
		await s.undo();
		expect(itemIn(saved.get('rig-a'), 'hat_wizard').dressed).toBeUndefined();
		expect(hat()).toMatchObject(liveRules);
		expect(itemIn(saved.get('rig-a'), 'cape_red').prompt).toBe('newer cape');
		expect([...mocks.updateCharacter.mock.calls.at(-1)![1].keys()]).toEqual([matched]);
		await s.redo();
		expect(itemIn(saved.get('rig-a'), 'hat_wizard').dressed).toEqual({
			south: `sha256:${matched}`
		});
		expect(hat()).toMatchObject(liveRules);
		// The same item's artwork changed since (another tab): Undo refuses rather than revert that change, and the step goes.
		itemIn(saved.get('rig-a'), 'hat_wizard').prompt = 'redrawn elsewhere';
		await s.undo();
		expect(s.ui.toasts.at(-1)?.text).toEqual(message('history.changed'));
		expect(itemIn(saved.get('rig-a'), 'hat_wizard').prompt).toBe('redrawn elsewhere');
		expect(itemIn(saved.get('rig-a'), 'hat_wizard').dressed).toEqual({
			south: `sha256:${matched}`
		});
		expect(s.doc.undo).toEqual([]);
	});

	test.each([true, false])(
		'a quiet reload keeps moved-item rules intact (scoped snapshot=%s)',
		async (scoped) => {
			const { s, saved } = await opened('rig-a');
			const { dressOf } = await import('../../src/lib/dress/project.ts');
			const pending = new Map<string, string>();
			vi.stubGlobal('localStorage', {
				getItem: (key: string) => pending.get(key) ?? null,
				setItem: (key: string, value: string) => pending.set(key, value),
				removeItem: (key: string) => pending.delete(key)
			});
			const record = saved.get('rig-a');
			const initial = structuredClone(record.dress.current);
			const ruleBase = dressOf(record.manifest).rules;
			const draft: Manifest = structuredClone(record.manifest);
			Object.assign(
				draft.items.find((item) => item.id === 'hat_wizard')!,
				{
					hides: ['hair'],
					follow: 'turn',
					untucks: ['hair']
				}
			);
			Object.assign(
				draft.items.find((item) => item.id === 'cape_red')!,
				{
					hides: ['feet'],
					untucks: ['body']
				}
			);
			const key = 'pixeldoll.unsaved.rig-a';
			pending.set(
				key,
				JSON.stringify({
					...dressOf(draft, {
						...initial,
						items: { ...initial.items, head: 'hat_wizard' }
					}),
					outfitBase: initial,
					ruleBase,
					ruleSlots: scoped ? { hat_wizard: 'head', cape_red: 'back' } : undefined
				})
			);
			record.dress.current.items.back = 'cape_red';
			const moved = itemIn(record, 'hat_wizard');
			moved.slot = 'torso_inner';
			moved.hides = ['back'];
			moved.follow = 'off';
			moved.untucks = ['back'];

			await s.openProject('rig-a', { quiet: true });

			expect(s.doc.items).toMatchObject({ torso_inner: 'hat_wizard', back: 'cape_red' });
			expect(saved.get('rig-a').dress.current.items).toMatchObject({
				torso_inner: 'hat_wizard',
				back: 'cape_red'
			});
			expect(itemIn(saved.get('rig-a'), 'hat_wizard')).toMatchObject({
				hides: ['back'],
				follow: 'off',
				untucks: ['back']
			});
			expect(itemIn(saved.get('rig-a'), 'cape_red').hides ?? null).toEqual(
				scoped ? ['feet'] : null
			);
			expect(itemIn(saved.get('rig-a'), 'cape_red').untucks ?? null).toEqual(
				scoped ? ['body'] : null
			);
			expect(pending.has(key)).toBe(false);
		}
	);

	test('a dress step made before Adjust frame still undoes and redoes over the changed frame', async () => {
		const { s, saved } = await opened('rig-a');
		s.wear('hat_wizard');
		await s.flushSave();
		// What Adjust frame saves and reloads quietly: the same dress state over a new frame.
		saved.get('rig-a').manifest.rig.cell = { w: 96, h: 96 };
		await s.openProject('rig-a', { quiet: true });
		const { slots, materials, presets } = structuredClone(s.store.project!.manifest);
		await s.undo();
		expect(s.doc.items.head ?? null).toBeNull();
		await s.redo();
		expect(s.doc.items.head).toBe('hat_wizard');
		await s.flushSave();
		const m = s.store.project!.manifest;
		expect(m.rig.cell).toEqual({ w: 96, h: 96 });
		expect({ slots: m.slots, materials: m.materials, presets: m.presets }).toEqual({
			slots,
			materials,
			presets
		});
		expect(saved.get('rig-a').manifest.rig.cell).toEqual({ w: 96, h: 96 });
		expect(saved.get('rig-a').dress.current.items.head).toBe('hat_wizard');
	});

	test('a never-opened character is split before a free edit, so opening it later changes nothing the edit compares', async () => {
		const { s, saved } = await opened('rig-a', 'rig-b');
		const base = (id: string) => itemIn(saved.get(id), saved.get(id).manifest.rig.baseItem);
		expect(base('rig-a').regions).toBe('shirt-shorts');
		expect(base('rig-b').regions).toBeUndefined();
		await s.splitBeforeEdit('rig-b');
		expect(base('rig-b').regions).toBe('shirt-shorts');
		const split = structuredClone(saved.get('rig-b'));
		mocks.source.mockClear();
		await s.splitBeforeEdit('rig-b');
		expect(mocks.source).not.toHaveBeenCalled();
		await s.openProject('rig-b');
		const { savedAt: _openedAt, dress: _openedDress, ...opened2 } = saved.get('rig-b');
		const { savedAt: _splitAt, dress: _splitDress, ...before } = split;
		expect(opened2).toEqual(before);
	});

	test('a mount choice never replaces one another tab saved, shows it here and keeps the unsaved outfit', async () => {
		const { s, saved } = await opened('rig-a');
		const { update } = await import('../../src/lib/store/db.ts');
		const shown = () => s.store.project?.manifest.rig.mount?.character;
		const stored = () => saved.get('rig-a').manifest.rig.mount?.character;
		await s.saveMountLink('rig-a', { character: 'rig-horse' });
		expect([stored(), shown()]).toEqual(['rig-horse', 'rig-horse']);

		// Another tab picks a different mount; this one still shows the first while an outfit change waits to save.
		saved.get('rig-a').manifest.rig.mount = { character: 'rig-griffin' };
		s.wear('hat_wizard');
		const before = vi.mocked(update).mock.calls.length;
		await expect(s.saveMountLink('rig-a', null)).rejects.toThrow('another tab');
		expect(vi.mocked(update).mock.calls.length).toBeGreaterThan(before);
		expect([stored(), shown()]).toEqual(['rig-griffin', 'rig-griffin']);
		expect(s.doc.items.head).toBe('hat_wizard');

		// Seen now, so choosing again replaces it.
		await s.saveMountLink('rig-a', null);
		expect([stored(), shown()]).toEqual([undefined, undefined]);
	});

	test('Play choices are saved with the character, one change at a time, beside another tab’s', async () => {
		const { s, saved } = await opened('rig-a');
		const { update } = await import('../../src/lib/store/db.ts');
		const shown = () => s.store.project?.manifest.play;
		const stored = () => saved.get('rig-a').manifest.play;
		s.wear('hat_wizard');
		const { savedAt } = saved.get('rig-a');
		// Quick steps build on what is shown, before the first one is saved.
		const step = () =>
			s.savePlay('rig-a', (play) => ({
				...play,
				layering: { on: true, waist: (play.layering?.waist ?? 0) + 1 }
			}));
		const steps = [step(), step()];
		expect(shown()).toEqual({ layering: { on: true, waist: 2 } });
		await Promise.all(steps);
		expect([stored(), shown()]).toEqual([shown(), { layering: { on: true, waist: 2 } }]);
		expect(saved.get('rig-a').savedAt).not.toBe(savedAt);

		// Another tab chose an Attack meanwhile: both stay.
		saved.get('rig-a').manifest.play.roles = { attack: 'punch' };
		const both = {
			roles: { attack: 'punch' },
			layering: { on: true, waist: 2 },
			ridingPose: 'sit'
		};
		expect(await s.savePlay('rig-a', (play) => ({ ...play, ridingPose: 'sit' }))).toEqual(both);
		expect([stored(), shown()]).toEqual([both, both]);

		// A failed save says so and shows what is saved again.
		vi.mocked(update).mockRejectedValueOnce(new Error('storage is full'));
		const failed = s.savePlay('rig-a', () => ({}));
		expect(shown()).toBeUndefined();
		await expect(failed).rejects.toThrow('storage is full');
		expect([stored(), shown()]).toEqual([both, both]);

		// Back at its defaults, the character stores nothing.
		await s.savePlay('rig-a', () => ({}));
		expect('play' in saved.get('rig-a').manifest).toBe(false);
		expect(s.doc.items.head).toBe('hat_wizard');
	});

	test('only a new mount or Riding pose moves Preview, not another Play choice', async () => {
		const { s } = await opened('rig-a');
		const { experience } = await import('../../src/studio/experience/state.svelte.ts');
		experience.mountShown = true;
		try {
			await s.saveMountLink('rig-a', { character: 'rig-horse' });
			await s.savePlay('rig-a', (play) => ({ ...play, ridingPose: 'walk' }));
			expect(s.ui.anim).toBe('walk');
			s.ui.anim = 'default';
			s.ui.frame = 3;
			await s.savePlay('rig-a', (play) => ({ ...play, roles: { run: 'walk' } }));
			expect([s.ui.anim, s.ui.frame]).toEqual(['default', 3]);
			await s.savePlay('rig-a', (play) => ({ ...play, ridingPose: undefined }));
			await s.savePlay('rig-a', (play) => ({ ...play, ridingPose: 'walk' }));
			expect([s.ui.anim, s.ui.frame]).toEqual(['walk', 0]);
		} finally {
			experience.mountShown = false;
		}
	});

	test('a full browser says a mount or Play choice was not saved', async () => {
		const { s } = await opened('rig-a');
		const { update } = await import('../../src/lib/store/db.ts');
		const full = new DOMException('no space', 'QuotaExceededError');
		for (const save of [
			() => s.savePlay('rig-a', () => ({ mountAttacks: true })),
			() => s.saveMountLink('rig-a', { character: 'rig-horse' })
		]) {
			vi.mocked(update).mockRejectedValueOnce(full);
			await expect(save()).rejects.toMatchObject({
				translation: { key: 'settings.choiceNoSpace' }
			});
		}
	});

	test('deleting a move for good drops its Play choice, unless a newer move has its ID', async () => {
		const { s, saved } = await opened('rig-a');
		const entry = (moveId: string) => ({
			id: `recently-deleted:${moveId}`,
			version: 1,
			kind: 'move',
			projectId: 'rig-a',
			lineageId: 'rig-a',
			name: moveId,
			context: '',
			deletedAt: new Date().toISOString(),
			scope: { moveId },
			before: { id: 'rig-a', manifest: fixtureManifest() }
		});
		mocks.all.mockResolvedValue([entry('walk'), entry('gone')]);
		await s.savePlay('rig-a', () => ({ roles: { walk: 'walk', jump: 'gone' } }));
		await s.deleteDeletedForever('recently-deleted:walk');
		await s.deleteDeletedForever('recently-deleted:gone');
		await vi.waitFor(() =>
			expect(saved.get('rig-a').manifest.play).toEqual({ roles: { walk: 'walk' } })
		);
	});

	test('a Play choice made while a paid State is saved stays, and the State is saved', async () => {
		const { s, saved } = await opened('rig-a');
		const project = await equipmentFixture();
		const token = 'attempt';
		Object.assign(saved.get('rig-a'), {
			manifest: project.manifest,
			stateGenerations: { [token]: { token, plan: {} } }
		});
		const { asLoaded } = await import('../../src/lib/store/db.ts');
		mocks.load.mockImplementation(async () => {
			const rec = asLoaded(structuredClone(saved.get('rig-a')))!;
			return { rec, project: { ...project, manifest: structuredClone(rec.manifest) } };
		});
		const { stateGenerationSource } = await import('../../src/studio/stateGenerationSource.ts');
		const { saveState } = await import('../../src/studio/stateGeneration.ts');
		const source = { clip: 'rest', frame: 0 };
		const write = mocks.updateCharacter.getMockImplementation()!;
		mocks.updateCharacter.mockImplementationOnce(async (...args: Parameters<typeof write>) => {
			saved.get('rig-a').manifest.play = { roles: { idle: 'rest' } };
			return write(...args);
		});
		await saveState({
			projectId: 'rig-a',
			id: 'sit',
			source,
			token,
			sourceVersion: stateGenerationSource(project, source)!.version,
			endpoint: '/edit-images-v2',
			views: [{ direction: 'south', image: [...project.images.values()][0] }],
			missing: [],
			unfetched: [],
			canceled: [],
			unmade: [],
			ungrounded: {},
			provenance: []
		});
		const { manifest, stateGenerations } = saved.get('rig-a');
		expect(manifest.rig.animations.map(({ id }: { id: string }) => id)).toContain('sit');
		expect(manifest.play).toEqual({ roles: { idle: 'rest' } });
		expect(stateGenerations).toEqual({});
	});

	test('a character that is not open takes a Play choice too, and its riders read it again', async () => {
		const { s, saved } = await opened('rig-a', 'rig-b');
		await s.refreshProjects();
		const before = s.linkedRevision('rig-b');
		await s.savePlay('rig-b', (play) => ({ ...play, roles: { ...play.roles, fly: '-' } }));
		expect(saved.get('rig-b').manifest.play).toEqual({ roles: { fly: '-' } });
		expect(s.linkedRevision('rig-b')).not.toBe(before);
		expect(s.store.project?.manifest.play).toBeUndefined();
		await expect(s.savePlay('rig-gone', () => ({ mountAttacks: true }))).rejects.toThrow('saved');
	});

	test('a tab showing a character follows the mount and Play choices another tab saved for it', async () => {
		vi.stubGlobal('addEventListener', vi.fn());
		vi.stubGlobal('removeEventListener', vi.fn());
		vi.stubGlobal('document', {
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
			documentElement: { dataset: {}, style: {} }
		});
		const channel = {
			onmessage: (_event: MessageEvent) => {},
			postMessage: vi.fn(),
			close: vi.fn()
		};
		vi.stubGlobal(
			'BroadcastChannel',
			vi.fn(function () {
				return channel;
			})
		);
		const { s, saved } = await opened('rig-a');
		const dispose = s.initUi();
		try {
			s.wear('hat_wizard');
			saved.get('rig-a').manifest.rig.mount = { character: 'rig-horse' };
			saved.get('rig-a').manifest.play = { ridingPose: 'sit' };
			channel.onmessage(
				new MessageEvent('message', { data: { choices: true, projectId: 'rig-a' } })
			);
			await vi.waitFor(() =>
				expect(s.store.project?.manifest.rig.mount).toEqual({ character: 'rig-horse' })
			);
			expect(s.store.project?.manifest.play).toEqual({ ridingPose: 'sit' });
			expect(s.doc.items.head).toBe('hat_wizard');

			// One this tab cannot save gives way to what the other tab saved while it tried.
			const { update } = await import('../../src/lib/store/db.ts');
			let fail!: (error: Error) => void;
			vi.mocked(update).mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
			const lost = s.savePlay('rig-a', () => ({ mountAttacks: true }));
			saved.get('rig-a').manifest.play = { ridingPose: 'kneel' };
			channel.onmessage(
				new MessageEvent('message', { data: { choices: true, projectId: 'rig-a' } })
			);
			await new Promise((resolve) => setTimeout(resolve));
			expect(s.store.project?.manifest.play).toEqual({ mountAttacks: true });
			fail(new Error('storage is full'));
			await expect(lost).rejects.toThrow('storage is full');
			expect(s.store.project?.manifest.play).toEqual({ ridingPose: 'kneel' });
			await s.saveMountLink('rig-a', null);
			expect(channel.postMessage).toHaveBeenCalledWith({ choices: true, projectId: 'rig-a' });

			// With the list unread, a mount's saves still reach its riders, and so does the next read of the list.
			const unread = s.linkedRevision('rig-horse');
			mocks.all.mockRejectedValueOnce(new Error('IndexedDB unavailable'));
			expect(await s.refreshProjects()).toBe(false);
			expect(s.savedRevision('rig-horse')).toBeUndefined();
			const before = s.linkedRevision('rig-horse');
			expect(before).not.toBe(unread);
			saved.set('rig-horse', { ...structuredClone(saved.get('rig-a')), id: 'rig-horse' });
			mocks.all.mockImplementation(async () => [...saved.values()]);
			channel.onmessage(
				new MessageEvent('message', { data: { contentSaved: true, projectId: 'rig-horse' } })
			);
			expect(s.linkedRevision('rig-horse')).not.toBe(before);
			// Its row follows the save too, moves included, without announcing it back to the tab that made it.
			await vi.waitFor(() => expect(s.savedRevision('rig-horse')).toBeDefined());
			channel.postMessage.mockClear();
			const horse = saved.get('rig-horse');
			horse.savedAt = new Date(1).toISOString();
			horse.manifest.name = 'Pony';
			horse.manifest.rig.animations[0].name = 'Resting';
			channel.onmessage(
				new MessageEvent('message', { data: { contentSaved: true, projectId: 'rig-horse' } })
			);
			await vi.waitFor(() =>
				expect(s.store.projects.find(({ id }) => id === 'rig-horse')?.name).toBe('Pony')
			);
			expect(s.savedMoveName('rig-horse', horse.manifest.rig.animations[0].id)).toBe('Resting');
			expect(channel.postMessage).not.toHaveBeenCalled();
			// A save that reloads the open character announces it too, with no outfit left to save and announce itself.
			await s.flushSave();
			saved.get('rig-a').savedAt = new Date(2).toISOString();
			const shown = s.linkedRevision('rig-a');
			channel.postMessage.mockClear();
			await s.openProject('rig-a', { quiet: true });
			expect(channel.postMessage).toHaveBeenCalledWith({
				contentSaved: true,
				projectId: 'rig-a'
			});
			expect(s.linkedRevision('rig-a')).not.toBe(shown);
		} finally {
			dispose();
		}
	});

	test('a mount seat write checks the stored rig and preserves offsets for other facings', async () => {
		const { s, saved } = await opened('rig-a');
		const original = { south: { x: 2, y: -1 }, north: { x: -1, y: 3 } };
		saved.get('rig-a').manifest.rig.mountSeatOffsets = original;
		const change = [{ facing: 'south' as const, before: original.south, after: { x: 0, y: 0 } }];
		await expect(
			s.saveMountSeatOffsets('rig-a', change, (rig) => {
				expect(rig?.mountSeatOffsets).toEqual(original);
				throw new Error('Edit canceled');
			})
		).rejects.toThrow('Edit canceled');
		expect(saved.get('rig-a').manifest.rig.mountSeatOffsets).toEqual(original);
		await expect(s.saveMountSeatOffsets('rig-a', change)).resolves.toEqual({
			north: original.north
		});
		expect(saved.get('rig-a').manifest.rig.mountSeatOffsets).toEqual({ north: original.north });
	});

	test('the first demo mount seat save stores dress state without replay scope', async () => {
		const id = 'fixture:s2';
		const { s, saved } = await opened(id);
		const key = `dress-${id}`;
		expect(saved.has(key)).toBe(false);
		const offset = { x: 2, y: -1 };
		await s.saveMountSeatOffsets(id, [{ facing: 'south', before: { x: 0, y: 0 }, after: offset }]);
		expect(saved.get(key)).toMatchObject({ mountSeatOffsets: { south: offset } });
		expect(saved.get(key)).not.toHaveProperty('ruleSlots');
	});

	test('a demo keeps its Play choices through an outfit save, and one never opened takes them too', async () => {
		const { s, saved } = await opened('fixture:s2', 'fixture:griffin');
		await s.savePlay('fixture:s2', () => ({ mountAttacks: true }));
		s.wear('hat_wizard');
		await s.flushSave();
		expect(saved.get('dress-fixture:s2')).toMatchObject({
			play: { mountAttacks: true },
			current: { items: { head: 'hat_wizard' } }
		});
		expect(s.store.project!.manifest.play).toEqual({ mountAttacks: true });
		// The Griffin, whose Fly its riders choose.
		await s.savePlay('fixture:griffin', () => ({ roles: { fly: '-' } }));
		const griffin = saved.get('dress-fixture:griffin');
		expect(griffin.play).toEqual({ roles: { fly: '-' } });
		expect(griffin.itemIds.length).toBeGreaterThan(0);
	});

	test('setting handedness keeps the target worn, saves its rule and adds only one history step', async () => {
		const { s, saved } = await opened('rig-a');
		const { manifest } = s.store.project!;
		const sword = manifest.items.find(({ slot }) => slot === 'main_hand')!;
		const hand = manifest.slots.find(({ id }) => id === 'main_hand')!;
		manifest.slots.push({ ...hand, id: 'off_hand', anchor: 'hand_l', hides: [] });
		manifest.items.push({ ...sword, id: 'shield', slot: 'off_hand', hides: [] });
		s.toggleTwoHanded(sword.id, false);
		s.wear(sword.id);
		s.wear('shield');
		const historyLength = s.doc.undo.length;
		expect(s.doc.items.off_hand).toBe('shield');
		expect(s.toggleTwoHanded(sword.id, true)).toBe(true);
		expect(s.toggleTwoHanded(sword.id, true)).toBe(false);
		expect(s.doc.items).toMatchObject({ main_hand: sword.id, off_hand: null });
		expect(s.doc.undo).toHaveLength(historyLength + 1);
		await s.flushSave();
		expect(itemIn(saved.get('rig-a'), sword.id).hides).toContain('off_hand');
	});

	test('a rename is a step that writes back only over the name it set', async () => {
		const { s, saved } = await opened('rig-a');
		await expect(
			s.saveIdentity('rig-a', { itemId: 'hat_wizard' }, 'Unsaved hat', undefined, () => {
				throw new Error('Edit canceled');
			})
		).rejects.toThrow('Edit canceled');
		expect(itemIn(saved.get('rig-a'), 'hat_wizard').name).toBe('Wizard hat');
		expect(s.doc.undo).toEqual([]);
		await s.saveIdentity('rig-a', { itemId: 'hat_wizard' }, 'Pointy hat');
		expect(s.doc.undo.map((step) => step.label)).toEqual([message('renameSheet.titleRenameItem')]);
		await expect(
			s.saveIdentity('rig-a', { itemId: 'hat_wizard' }, 'Pointy hat')
		).resolves.toMatchObject({
			name: 'Pointy hat',
			changed: false
		});
		expect(s.doc.undo).toHaveLength(1);
		await s.undo();
		expect(itemIn(saved.get('rig-a'), 'hat_wizard').name).toBe('Wizard hat');
		expect(s.store.project!.manifest.items.find((i) => i.id === 'hat_wizard')!.name).toBe(
			'Wizard hat'
		);
		await s.redo();
		expect(itemIn(saved.get('rig-a'), 'hat_wizard').name).toBe('Pointy hat');
		// Renamed again elsewhere: Undo refuses rather than overwrite it, and the step goes.
		itemIn(saved.get('rig-a'), 'hat_wizard').name = 'Other hat';
		await s.undo();
		expect(itemIn(saved.get('rig-a'), 'hat_wizard').name).toBe('Other hat');
		expect(s.ui.toasts.at(-1)?.text).toEqual(message('history.changed'));
		expect(s.doc.undo).toEqual([]);
	});

	test('an unchanged clip identity reports the effective Export ID without an undo step', async () => {
		const { s } = await opened('rig-a');
		await expect(s.saveIdentity('rig-a', { moveId: 'walk' }, undefined, 'walk')).resolves.toEqual({
			name: 'walk',
			exportId: 'walk',
			changed: false
		});
		expect(s.doc.undo).toHaveLength(0);
	});

	test('undo and redo restore the body name while preserving its reserved export ID', async () => {
		const { s, saved } = await opened('rig-a');
		const body = () => itemIn(saved.get('rig-a'), 'base');
		const original = body().name;
		const target = { itemId: 'base' };
		await s.saveIdentity('rig-a', target, 'Renamed body');
		expect(body()).toMatchObject({ name: 'Renamed body', exportId: 'base' });
		await s.undo();
		expect(body()).toMatchObject({ name: original, exportId: 'base' });
		await s.redo();
		expect(body()).toMatchObject({ name: 'Renamed body', exportId: 'base' });
		await expect(s.saveIdentity('rig-a', target, undefined, 'other')).rejects.toThrow(
			'The body always uses the export ID base.'
		);
	});

	test('a changed move description is a step that Undo and Redo write back', async () => {
		const { s, saved } = await opened('rig-a');
		saved.get('rig-a').character = { id: 'managed', looks: 'old looks' };
		await s.saveDescription('rig-a', ' new looks ');
		expect(saved.get('rig-a').character.looks).toBe('new looks');
		expect(s.doc.undo.map((step) => step.label)).toEqual([message('history.changeDescription')]);
		await s.undo();
		expect(saved.get('rig-a').character.looks).toBe('old looks');
		await s.redo();
		expect(saved.get('rig-a').character.looks).toBe('new looks');
	});

	test('Undo keeps the new category rules when another tab moved the item', async () => {
		const { s, saved } = await opened('rig-a');
		const id = 'hat_wizard';
		const savedItem = () => itemIn(saved.get('rig-a'), id);
		savedItem().hides = ['hair'];
		await s.openProject('rig-a');
		s.toggleHide(id, 'hair');
		await s.flushSave();
		expect(savedItem().hides).toEqual([]);

		await s.undo();
		await s.flushSave();
		expect(savedItem().hides).toEqual(['hair']);
		await s.redo();
		await s.flushSave();

		savedItem().slot = 'torso_inner';
		savedItem().hides = ['back'];
		await s.openProject('rig-a');
		await s.undo();
		await s.flushSave();
		expect(savedItem()).toMatchObject({ slot: 'torso_inner', hides: ['back'] });
		await s.redo();
		await s.flushSave();
		expect(savedItem()).toMatchObject({ slot: 'torso_inner', hides: ['back'] });
	});

	test('deleting an item waits for an edit made while the first save ran, even once its own autosave started', async () => {
		const { s, saved } = await opened('rig-a');
		const write = mocks.updateCharacter.getMockImplementation()!;
		const slow = pending<void>();
		mocks.updateCharacter.mockImplementationOnce(async (...args: Parameters<typeof write>) => {
			await slow.promise;
			return write(...args);
		});
		s.wear('hat_wizard');
		const removed = s.removeItem('hat_wizard');
		await vi.waitFor(() => expect(mocks.updateCharacter).toHaveBeenCalled());
		s.wear('cape_red');
		// What the autosave timer does once the edit settled.
		void s.flushSave();
		slow.resolve();
		await removed;
		expect(itemIn(saved.get('rig-a'), 'hat_wizard')).toBeUndefined();
		expect(saved.get('rig-a').dress.current.items).toMatchObject({ back: 'cape_red' });
	});

	test('moving an item to another category is a step that Undo moves back and Redo moves again', async () => {
		const { s, saved } = await opened('rig-a');
		const rig = saved.get('rig-a');
		const from = 'head',
			to = 'torso_inner';
		const occupied = { [from]: 'hat_wizard', [to]: 'vest_leather' };
		rig.dress.current.items = { ...occupied };
		rig.manifest.presets = [
			{ id: 'occupied', name: 'Occupied', items: { ...occupied }, variants: {} }
		];
		itemIn(rig, 'hat_wizard').hides = [to];
		await s.openProject('rig-a');
		const item = itemIn(rig, 'hat_wizard');
		const selections = () => saved.get('rig-a').dress.current.items;
		const preset = () => saved.get('rig-a').manifest.presets[0].items;
		expect(await s.moveItemToSlot(item.id, to)).toBe(true);
		expect(selections()).toMatchObject({ [from]: null, [to]: item.id });
		expect(preset()).toMatchObject({ [from]: null, [to]: 'vest_leather' });
		expect(s.ui.toasts.at(-1)?.text).toEqual(
			expect.arrayContaining([
				message('wardrobe.moveItemTookOff', { names: itemIn(rig, 'vest_leather').name })
			])
		);
		expect(itemIn(saved.get('rig-a'), item.id).hides).toEqual([]);
		expect(s.doc.undo.map((step) => step.label)).toEqual([
			message('history.moveItem', { name: item.name })
		]);
		await s.undo();
		expect(itemIn(saved.get('rig-a'), item.id).slot).toBe(from);
		expect(itemIn(saved.get('rig-a'), item.id).hides).toEqual([to]);
		expect(selections()).toMatchObject(occupied);
		expect(s.doc.items).toMatchObject(occupied);
		expect(preset()).toMatchObject(occupied);
		expect(s.doc.redo).toHaveLength(1);
		await s.redo();
		expect(itemIn(saved.get('rig-a'), item.id).slot).toBe(to);
		expect(selections()).toMatchObject({ [from]: null, [to]: item.id });
		expect(preset()).toMatchObject({ [from]: null, [to]: 'vest_leather' });
		expect(s.doc.undo).toHaveLength(1);
		// Being made again for now (a draft): the step waits rather than going.
		itemIn(saved.get('rig-a'), item.id).status = 'draft';
		await s.undo();
		expect(s.ui.toasts.at(-1)?.text).toEqual(message('wardrobe.itemNotReady'));
		expect(s.doc.undo).toHaveLength(1);
		itemIn(saved.get('rig-a'), item.id).status = 'accepted';
		// The item deleted since: the step reports it and goes, never failing silently.
		const live = s.store.project!.manifest;
		live.items = live.items.filter((entry) => entry.id !== item.id);
		await s.undo();
		expect(s.ui.toasts.at(-1)?.text).toEqual(message('history.changed'));
		expect(s.doc.undo).toEqual([]);
	});
});

test('saving an outfit never replaces another one, including a default name after a deletion and the reserved current id', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	s.store.project = { manifest: fixtureManifest(), images: new Map() };
	s.doc.id = 'fixture:s2';
	s.savePreset('Outfit 2');
	s.savePreset('Outfit 2');
	s.savePreset('Adventurer');
	s.savePreset('Current');
	s.savePreset('鎧');
	const presets = s.store.project!.manifest.presets;
	expect(presets.map((p) => p.id)).toEqual([
		'adventurer',
		'base-only',
		'outfit-2',
		'outfit-2-2',
		'adventurer-2',
		'current-2',
		'outfit'
	]);
	expect(presets[0].name).toBe('Adventurer'); // the first (default) outfit keeps its place
});

test('saved outfits keep their linked colors and leave other item colors in the current look', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	const manifest = fixtureManifest();
	const material = (owner: string, id: string, linkTo?: string) => {
		manifest.items.find((item: { id: string }) => item.id === owner).materials.push(id);
		return { owner, id, label: id, ramp: ['#123456'], variants: {}, linkTo };
	};
	manifest.materials = [
		material('hat_wizard', 'hat'),
		material('cape_red', 'cape', 'hair'),
		material('hair_brown', 'hair')
	];
	s.store.project = { manifest, images: new Map() };
	s.doc.id = 'fixture:s2';
	s.doc.items = { back: 'cape_red' };
	s.doc.variants = { hair: 'azure' };
	s.savePreset('With a cape');
	const saved = s.store.project!.manifest.presets.at(-1)!;
	s.setVariant('hat', 'gold');
	// Exports call this the current look, so the unworn hat's color stays out of it.
	expect(s.currentLook(manifest)).toEqual({
		items: { back: 'cape_red' },
		variants: { hair: 'azure' }
	});
	// A closed character's download reads its autosaved look, which also keeps the unworn hat's color.
	expect(s.lookOf(manifest, { back: 'cape_red' }, { hair: 'azure', hat: 'gold' }).variants).toEqual(
		{
			hair: 'azure'
		}
	);
	expect(s.sameOutfit(saved)).toBe(true);
	s.setVariant('hair', 'gold');
	expect(s.sameOutfit(saved)).toBe(false);
	s.applyPreset(saved);
	expect(s.doc.variants).toEqual({ hat: 'gold', hair: 'azure' });
	s.savePreset('Another cape outfit');
	expect(s.store.project!.manifest.presets.at(-1)!.variants).toEqual({ hair: 'azure' });
	await s.flushSave();
});

test('Try again keeps the draft when Connect is closed without a key', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	const g = {
		draft: { spec: { id: 'hat' }, rigId: 'project', calls: [], log: [] },
		input: { name: 'Hat', slot: 'head', prompt: 'a hat' },
		phase: 'failed',
		status: ''
	} as unknown as (typeof s.gens)[number];
	s.gens.push(g);
	s.retryGen(g, 10);
	expect(s.ui.sheet).toBe('connect');
	s.clearPendingConnection();
	await Promise.resolve();
	expect(s.gens.map((x) => x.draft.spec.id)).toEqual(['hat']);
	expect(draftsSaved()).toHaveLength(0);
});

test('Connect names a stopped draft and its price before either paid retry', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	const g = {
		draft: { spec: { id: 'hat' }, rigId: 'project', calls: [], log: [] },
		input: { name: 'Hat', slot: 'head', prompt: 'a hat' },
		phase: 'failed',
		status: ''
	} as unknown as (typeof s.gens)[number];
	s.gens.push(g);
	for (const retry of [() => s.retryGen(g, 10), () => s.rerollGen(g, [0], 10, 1)]) {
		retry();
		expect(s.ui.sheet).toBe('connect');
		expect(s.pendingConnectionPurchase()).toEqual(s.generationPurchase('Hat', 10));
		s.clearPendingConnection();
	}
});

const finishedJob = (id: string): JobRec => ({ id, state: 'done', createdAt: 0 }) as JobRec;

test('Clear finished waits for the stored drafts, so their records are kept', async () => {
	const job = finishedJob('paid-call');
	ledger.jobs = [job];
	const stored = pending<unknown>();
	mocks.get.mockImplementation(async (_store, key) =>
		key === 'studio-drafts' ? stored.promise : undefined
	);
	const s = await import('../../src/studio/state.svelte.ts');
	const cleared = s.cleanUp(60_000, false);
	await new Promise((r) => setTimeout(r, 0));
	expect(mocks.clear).not.toHaveBeenCalled();
	void s.loadGens();
	stored.resolve({
		gens: [
			{
				draft: {
					spec: { id: 'hat' },
					rigId: 'project',
					calls: [{ recId: 'paid-call', old: [] }],
					log: []
				},
				input: { name: 'Hat', slot: 'head', prompt: 'a hat' },
				phase: 'failed',
				status: ''
			}
		]
	});
	await cleared;
	expect(mocks.clear).toHaveBeenCalled();
	for (const [keep] of mocks.clear.mock.calls) expect(keep(job)).toBe(true);
});

test('Clear finished keeps all batches for pending State reviews, but not saved attempts', async () => {
	const record = (activityScope: string): JobRec => ({
		...finishedJob(activityScope),
		tag: 'studio-state',
		activityScope
	});
	const first = record('state:pending:0'),
		second = record('state:pending:1'),
		saved = record('state:saved:0');
	ledger.jobs = [first, second, saved];
	mocks.all.mockResolvedValue([
		{
			id: 'rig-pending',
			stateGenerations: { pending: { token: 'pending', plan: { batches: [{}, {}] } } }
		},
		{ id: 'rig-saved' }
	]);
	const s = await import('../../src/studio/state.svelte.ts');
	await s.cleanUp(0, false);
	const [[keep]] = mocks.clear.mock.calls;
	expect(keep(first)).toBe(true);
	expect(keep(second)).toBe(true);
	expect(keep(saved)).toBe(false);
});

test('Clear finished preserves Shop jobs for recoverable Trash entries and jobs admitted during cleanup', async () => {
	const receipt = finishedJob('shop-receipt'),
		finish = finishedJob('shop-finish'),
		replaced = finishedJob('shop-replaced-finish'),
		unreferenced = finishedJob('shop-discarded'),
		newPurchase = finishedJob('shop-new-purchase'),
		draftReceipt = finishedJob('shop-trashed-draft'),
		folderReceipt = finishedJob('shop-trashed-folder'),
		oldReceipt = finishedJob('shop-expired-folder');
	ledger.jobs = [receipt, finish, replaced, unreferenced, draftReceipt, folderReceipt, oldReceipt];
	const character = {
		id: 'recently-deleted:shop',
		version: 1,
		kind: 'character',
		projectId: 'rig-shop',
		lineageId: 'rig-shop',
		name: 'Shop character',
		context: '',
		deletedAt: new Date().toISOString(),
		scope: {},
		before: {
			id: 'rig-shop',
			manifest: fixtureManifest(),
			itemVariations: {
				batch: {
					receiptId: receipt.id,
					finishes: { hat: { draft: { calls: [{ recId: finish.id, old: [replaced.id] }] } } }
				}
			}
		}
	};
	const archived = (id: string, kind: 'shop-draft' | 'shop-folder', receiptId: string) => ({
		...character,
		id: `recently-deleted:${kind}:${id}`,
		kind,
		scope: { shopBatchId: id, shopCandidateIds: [`draft_${id}_0`], shopArt: 'art' },
		before: {
			...character.before,
			itemVariations: {
				[id]: {
					id,
					receiptId,
					input: { slot: 'head', count: 1 },
					plan: { rigId: character.projectId, count: 1, spec: { slot: 'head' } },
					accepted: [],
					finishes: {}
				}
			}
		}
	});
	mocks.all.mockResolvedValue([
		character,
		archived('draft', 'shop-draft', draftReceipt.id),
		archived('folder', 'shop-folder', folderReceipt.id),
		{ ...archived('expired', 'shop-folder', oldReceipt.id), deletedAt: '2020-01-01T00:00:00.000Z' }
	]);
	mocks.clear.mockImplementationOnce(async () => {
		ledger.jobs.push(newPurchase);
		return 0;
	});
	const s = await import('../../src/studio/state.svelte.ts');
	await s.cleanUp(0, false);
	const [[keep]] = mocks.clear.mock.calls;
	expect(ledger.jobs.filter(keep)).toEqual([
		receipt,
		finish,
		replaced,
		draftReceipt,
		folderReceipt,
		newPurchase
	]);
});

test('a failed read of the stored drafts is reported and a new item cannot overwrite them', async () => {
	mocks.get.mockImplementation(async (_store, key) => {
		if (key === 'studio-drafts') throw new Error('read failed');
		return undefined;
	});
	mocks.load.mockResolvedValue({ rec: { id: 'project', manifest: fixtureManifest() } });
	const s = await import('../../src/studio/state.svelte.ts');
	await expect(s.loadGens()).rejects.toThrow('read failed');
	await s.startItem({ name: 'Hat', slot: 'head', prompt: 'a hat' });
	expect(s.gens).toHaveLength(0);
	expect(draftsSaved()).toHaveLength(0);
	expect(s.ui.toasts.at(-1)?.text).toEqual(
		message('state.savedItemDraftsCouldNotBeRead', { reason: 'read failed' })
	);
	await expect(s.cleanUp(60_000, false)).rejects.toThrow('read failed');
	expect(mocks.clear).not.toHaveBeenCalled();
});

test('a character that cannot open says why before the demo replaces it', async () => {
	mocks.source.mockImplementation(async (id: string) => {
		throw new Error(id === 'rig-broken' ? 'broken record' : 'demo unavailable');
	});
	const s = await import('../../src/studio/state.svelte.ts');
	vi.spyOn(console, 'error').mockImplementation(() => {});
	await s.openProject('rig-broken');
	expect(s.ui.toasts.at(-1)?.text).toEqual(
		message('state.couldNotOpenThatCharacterError', { error: 'broken record' })
	);
});

test('a mount that cannot open leaves the current character usable', async () => {
	mocks.source.mockRejectedValue(new Error('broken mount'));
	const s = await import('../../src/studio/state.svelte.ts');
	const project = await equipmentFixture();
	s.doc.id = 'rig-rider';
	s.store.project = project;
	vi.spyOn(console, 'error').mockImplementation(() => {});

	await s.openProject('fixture:griffin', { keepCurrentOnError: true });

	expect(mocks.source).toHaveBeenCalledTimes(1);
	expect(s.doc.id).toBe('rig-rider');
	expect(s.doc.error).toBe('');
	expect(s.doc.loading).toBe(false);
	expect(s.store.project).toBe(project);
	expect(s.ui.toasts.find(({ kind }) => kind === 'problem')?.text).toEqual(
		message('state.couldNotOpenThatCharacterError', { error: 'broken mount' })
	);
});

test('an unreadable character list is reported instead of showing only the demos silently', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	vi.spyOn(console, 'error').mockImplementation(() => {});
	mocks.all.mockRejectedValue(new Error('storage unavailable'));
	await s.refreshProjects(); // listing throws
	// Only the bundled characters: the Adventurer and the Griffin it rides.
	expect(s.store.projects.map((p) => p.id)).toEqual([s.DEMO, 'fixture:griffin']);
	expect(s.ui.toasts.at(-1)?.text).toEqual(
		message('state.couldNotReadYourSavedCharactersReason', { reason: 'storage unavailable' })
	);
});

describe('move queue', () => {
	const idle = { id: 'idle', action: 'idle', frames: 4, items: [], seed: 1 },
		walk = { id: 'walk', action: 'walk', frames: 8, items: [], seed: 1 };
	const done = { warnings: [] };
	function storage() {
		const records = new Map<string, any>();
		mocks.put.mockImplementation(async (_store, id, value) => {
			records.set(id, structuredClone(value));
		});
		mocks.get.mockImplementation(async (_store, id) => structuredClone(records.get(id)));
		mocks.del.mockImplementation(async (_store, id) => {
			records.delete(id);
		});
		return records;
	}

	test('promotion recovers a stopped move even when saved item drafts are unreadable', async () => {
		const { queue } = await import('../../src/lib/pixellab/queue.ts');
		queue.role = 'follower';
		try {
			const s = await import('../../src/studio/state.svelte.ts');
			s.startupBegan();
			mocks.get.mockImplementation(async (_store, id) => {
				if (id === 'studio-drafts') throw new Error('Unreadable item drafts');
				if (id === 'studio-move')
					return {
						projectId: 'project',
						spec: idle,
						status: 'failed',
						requestText: s.REQUEST_TEXT
					};
			});
			await expect(s.loadGens()).rejects.toThrow('Unreadable item drafts');
			await s.resumeMove();
			s.startupResumed();
			expect(s.moving.spec).toBeNull();

			queue.role = 'leader';
			mocks.subscribe.mock.calls.at(-1)![0]({ role: 'leader' });
			await vi.waitFor(() => expect(s.moving.spec).toMatchObject(idle));
			expect(mocks.move).not.toHaveBeenCalled();
			expect(queue.canYield()).toBe(false);
			const action = vi.fn();
			s.withKey(action);
			expect(action).not.toHaveBeenCalled();
		} finally {
			queue.role = 'leader';
		}
	});

	test('queued moves run one at a time in order, and the waiting ones are saved with the running move', async () => {
		const records = storage(),
			first = pending<typeof done>(),
			second = pending<typeof done>();
		mocks.move.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
		const s = await import('../../src/studio/state.svelte.ts');
		const queued = s.queueMoves('project', [idle, walk]);
		await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledOnce());
		expect(mocks.move.mock.calls[0][1]).toMatchObject(idle);
		expect(s.moving.queued).toEqual([{ projectId: 'project', spec: walk }]);
		expect(records.get('studio-move')).toMatchObject({
			status: 'running',
			spec: idle,
			queued: [{ projectId: 'project', spec: walk }]
		});
		first.resolve(done);
		await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledTimes(2));
		expect(mocks.move.mock.calls[1][1]).toMatchObject(walk);
		expect(records.get('studio-move')).toMatchObject({ status: 'running', spec: walk, queued: [] });
		second.resolve(done);
		await queued;
		expect(records.has('studio-move')).toBe(false);
		expect(s.moving).toMatchObject({ spec: walk, done: true, queued: [] });
	});

	test('New move acknowledges one approval once it is saved, before the generation completes', async () => {
		storage();
		const saved = pending<void>();
		mocks.put.mockReturnValueOnce(saved.promise);
		const result = pending<typeof done>();
		mocks.move.mockReturnValueOnce(result.promise);
		const s = await import('../../src/studio/state.svelte.ts');
		const approved = { validate: () => true, accepted: vi.fn() };
		const queued = s.queueMoves('project', [idle], undefined, approved);
		try {
			await vi.waitFor(() => expect(s.pendingMoves('project')).toHaveLength(1));
			expect(approved.accepted).not.toHaveBeenCalled();
			expect(mocks.move).not.toHaveBeenCalled();
			await expect(
				s.queueMoves('project', [{ ...idle, seed: 2 }], undefined, approved)
			).resolves.toBe(false);
			saved.resolve();
			await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledOnce());
			expect(approved.accepted).toHaveBeenCalledOnce();
		} finally {
			saved.resolve();
			result.resolve(done);
			await queued;
			await vi.waitFor(() => expect(s.moving.done).toBe(true));
		}
	});

	test('two New move approvals during the first queue write run in order', async () => {
		storage();
		const saved = pending<void>();
		mocks.put.mockReturnValueOnce(saved.promise);
		const first = pending<typeof done>();
		mocks.move.mockReturnValueOnce(first.promise).mockResolvedValueOnce(done);
		const s = await import('../../src/studio/state.svelte.ts');
		const approved = { validate: () => true, accepted: vi.fn() };
		const initial = s.queueMoves('project', [idle], undefined, approved);
		const next = s.queueMoves('project', [walk], undefined, approved);
		try {
			await vi.waitFor(() => expect(s.pendingMoves('project')).toHaveLength(2));
			saved.resolve();
			await Promise.all([initial, next]);
			await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledOnce());
			expect(approved.accepted).toHaveBeenCalledTimes(2);
			expect(s.pendingMoves('project').map(({ id }) => id)).toEqual(['idle', 'walk']);
		} finally {
			saved.resolve();
			first.resolve(done);
			await Promise.allSettled([initial, next]);
			await vi.waitFor(() => expect(s.moving).toMatchObject({ spec: walk, done: true }));
		}
	});

	test('New move keeps its draft when the approval changes or the queue write fails', async () => {
		storage();
		const s = await import('../../src/studio/state.svelte.ts');
		const accepted = vi.fn();
		await expect(
			s.queueMoves('project', [idle], undefined, { validate: () => false, accepted })
		).resolves.toBe(false);
		expect(mocks.put).not.toHaveBeenCalled();
		mocks.put.mockRejectedValueOnce(new Error('queue unavailable'));
		await expect(
			s.queueMoves('project', [idle], undefined, { validate: () => true, accepted })
		).rejects.toThrow('queue unavailable');
		expect(s.pendingMoves('project')).toEqual([]);
		expect(mocks.move).not.toHaveBeenCalled();
		expect(accepted).not.toHaveBeenCalled();
	});

	test('one successful New move write cannot save a second approval whose write fails', async () => {
		const records = storage();
		const heldWrite = pending<void>();
		const write = mocks.put.getMockImplementation()!;
		let writes = 0;
		mocks.put.mockImplementation(async (...args) => {
			if (++writes === 1) await heldWrite.promise;
			if (writes === 3) throw new Error('write refused');
			return write(...args);
		});
		const first = pending<typeof done>();
		mocks.move.mockReturnValueOnce(first.promise).mockResolvedValueOnce(done);
		const s = await import('../../src/studio/state.svelte.ts');
		const approved = { validate: () => true, accepted: vi.fn() };
		const rejected = { validate: () => true, accepted: vi.fn() };
		const running = s.queueMoves('project', [idle]);
		const queued = s.queueMoves('project', [walk], undefined, approved);
		const refused = expect(
			s.queueMoves('project', [{ ...walk, id: 'run' }], undefined, rejected)
		).rejects.toThrow('write refused');
		try {
			await vi.waitFor(() => expect(s.pendingMoves('project')).toHaveLength(3));
			heldWrite.resolve();
			await Promise.all([queued, refused]);
			expect(approved.accepted).toHaveBeenCalledOnce();
			expect(rejected.accepted).not.toHaveBeenCalled();
			expect(records.get('studio-move').queued).toEqual([{ projectId: 'project', spec: walk }]);
		} finally {
			heldWrite.resolve();
			first.resolve(done);
			await Promise.allSettled([running, queued, refused]);
		}
	});

	test('a move added while one runs waits; a failure holds the queue across reload until it is dismissed', async () => {
		const records = storage(),
			first = pending<typeof done>();
		mocks.move.mockReturnValueOnce(first.promise);
		const s = await import('../../src/studio/state.svelte.ts');
		const running = s.queueMoves('project', [idle]);
		await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledOnce());
		await s.queueMoves('project', [walk]);
		expect(mocks.move).toHaveBeenCalledOnce();
		expect(records.get('studio-move')).toMatchObject({
			spec: idle,
			queued: [{ projectId: 'project', spec: walk }]
		});
		first.reject(new Error('Idle failed'));
		await running;
		expect(mocks.move).toHaveBeenCalledOnce();
		expect(records.get('studio-move')).toMatchObject({
			status: 'failed',
			spec: idle,
			queued: [{ projectId: 'project', spec: walk }]
		});
		vi.resetModules();
		const restored = await import('../../src/studio/state.svelte.ts');
		await restored.resumeMove();
		expect(mocks.move).toHaveBeenCalledOnce();
		expect(restored.moving).toMatchObject({
			spec: idle,
			error: 'Idle failed',
			queued: [{ projectId: 'project', spec: walk }]
		});
		await restored.dismissMove();
		expect(restored.moving.queued).toEqual([]);
		expect(records.has('studio-move')).toBe(false);
	});

	test('updating preserves a halted move and its stored queue, but waits for an unsaved change', async () => {
		const records = storage();
		const id = 'studio-move';
		records.set(id, {
			id,
			spec: idle,
			projectId: 'project',
			status: 'failed',
			error: 'Idle failed',
			queued: [{ projectId: 'project', spec: walk }]
		});
		const s = await import('../../src/studio/state.svelte.ts');
		await s.resumeMove();
		s.doc.loading = false;
		s.startupResumed();
		await expect(s.prepareForUpdate()).resolves.toBeUndefined();

		const reading = pending<void>(),
			read = pending<unknown>(),
			write = pending<void>();
		const saved = structuredClone(records.get(id));
		mocks.get.mockImplementationOnce(() => {
			reading.resolve();
			return read.promise;
		});
		mocks.put.mockReturnValueOnce(write.promise);
		const update = s.prepareForUpdate();
		await reading.promise;
		const adding = s.queueMoves('project', [{ ...walk, id: 'run' }]);
		read.resolve(saved);
		await expect(update).rejects.toThrow('could not confirm');
		write.resolve();
		await adding;
		expect(mocks.move).not.toHaveBeenCalled();
	});

	test('Adjust frame cannot invalidate a saved State generation attempt', async () => {
		const s = await import('../../src/studio/state.svelte.ts');
		s.doc.loading = false;
		mocks.load.mockResolvedValueOnce({
			rec: { stateGenerations: { 'paid-state': { token: 'paid-state' } } }
		});
		await expect(s.adjustCharacter('rig-project', { size: 96, dy: 0 })).rejects.toMatchObject({
			translation: { key: 'adjustFrame.errors.statePending' }
		});
	});

	test('a move queued while the last one finishes is started, not left waiting', async () => {
		const records = storage(),
			removing = pending<void>(),
			second = pending<typeof done>(),
			repair: MoveSpec = { ...idle, replace: true, dirs: ['east'] };
		mocks.del.mockImplementationOnce(async (_store, id) => {
			await removing.promise;
			records.delete(id);
		});
		mocks.move.mockResolvedValueOnce(done).mockReturnValueOnce(second.promise);
		const s = await import('../../src/studio/state.svelte.ts');
		const first = s.queueMoves('project', [repair]);
		await vi.waitFor(() => expect(mocks.del).toHaveBeenCalledOnce());
		expect(s.moving.done).toBe(true);
		expect(s.pendingMoves('project')).toEqual([expect.objectContaining(repair)]);
		const later = s.queueMoves('project', [walk]);
		removing.resolve();
		await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledTimes(2));
		expect(mocks.move.mock.calls[1][1]).toMatchObject(walk);
		expect(s.pendingMoves('project')).toEqual([expect.objectContaining(walk)]);
		await later;
		expect(records.get('studio-move')).toMatchObject({ status: 'running', spec: walk, queued: [] });
		second.resolve(done);
		await first;
		expect(records.has('studio-move')).toBe(false);
	});

	test('queueing during the write of the next move never stores the finished one again or drops the new one', async () => {
		const records = storage(),
			held = pending<void>(),
			late = pending<void>(),
			second = pending<typeof done>(),
			jump = { ...walk, id: 'jump', action: 'jump' };
		let holding = true;
		mocks.put.mockImplementation(async (_store, id, value) => {
			if (holding && value.spec?.id === 'walk') {
				holding = false;
				await held.promise;
			} else if (
				value.spec?.id === 'idle' &&
				value.queued.some((q: { spec: { id: string } }) => q.spec.id === 'jump')
			)
				await late.promise; // a slow write of the queue
			records.set(id, structuredClone(value));
		});
		mocks.move.mockResolvedValueOnce(done).mockReturnValueOnce(second.promise);
		const s = await import('../../src/studio/state.svelte.ts');
		const run = s.queueMoves('project', [idle, walk]);
		await vi.waitFor(() => expect(holding).toBe(false)); // idle is done; the record that starts walk is being written
		const more = s.queueMoves('project', [jump]);
		held.resolve();
		await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledTimes(2));
		late.resolve();
		await more;
		expect(records.get('studio-move')).toMatchObject({
			status: 'running',
			spec: walk,
			queued: [{ projectId: 'project', spec: jump }]
		});
		second.resolve(done);
		await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledTimes(3));
		expect(mocks.move.mock.calls[2][1]).toMatchObject(jump);
		await run;
	});

	test('dismissing a failed move drops the queue of that character only; other characters go on', async () => {
		const records = storage();
		mocks.move.mockRejectedValueOnce(new Error('Idle failed')).mockResolvedValue(done);
		const s = await import('../../src/studio/state.svelte.ts');
		const other = { projectId: 'other', spec: { ...walk, id: 'walk' } };
		s.moving.queued = [];
		await s.queueMoves('project', [idle, walk]);
		await vi.waitFor(() => expect(s.moving.error).toBe('Idle failed'));
		s.moving.queued = [...s.moving.queued, other];
		await s.dismissMove();
		await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledTimes(2));
		expect(mocks.move.mock.calls[1][0]).toBe('other'); // the other character's walk goes on; this one's queued walk is dropped
		await vi.waitFor(() => expect(records.has('studio-move')).toBe(false));
	});

	test('a move started while a dismissed one is cleared keeps the waiting move of another character', async () => {
		const records = storage(),
			clearing = pending<void>();
		mocks.move.mockRejectedValueOnce(new Error('Idle failed')).mockResolvedValue(done);
		const s = await import('../../src/studio/state.svelte.ts');
		await s.queueMoves('project', [idle]);
		await vi.waitFor(() => expect(s.moving.error).toBe('Idle failed'));
		s.moving.queued = [{ projectId: 'other', spec: walk }];
		const put = mocks.put.getMockImplementation()!,
			del = mocks.del.getMockImplementation()!;
		mocks.put.mockImplementationOnce(async (...args) => {
			await clearing.promise;
			return put(...args);
		});
		mocks.del.mockImplementationOnce(async (...args) => {
			await clearing.promise;
			return del(...args);
		});
		const dismissing = s.dismissMove();
		const repair = s.startMove('project', { ...idle, seed: 2 }); // e.g. an item repair, enabled again once the failed move is gone
		clearing.resolve();
		await dismissing;
		await repair;
		await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledTimes(3));
		expect(mocks.move.mock.calls.map((call) => call[0])).toEqual(['project', 'project', 'other']);
		await vi.waitFor(() => expect(records.has('studio-move')).toBe(false));
	});

	test('an interrupted queue resumes its running move and then the waiting one', async () => {
		const records = storage();
		mocks.move.mockResolvedValue(done);
		const s = await import('../../src/studio/state.svelte.ts');
		records.set('studio-move', {
			id: 'studio-move',
			spec: idle,
			projectId: 'project',
			status: 'running',
			requestText: s.REQUEST_TEXT,
			queued: [{ projectId: 'project', spec: walk }]
		});
		await s.resumeMove();
		await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledTimes(2));
		expect(mocks.move.mock.calls.map((call) => call[1].id)).toEqual(['idle', 'walk']);
		await vi.waitFor(() => expect(records.has('studio-move')).toBe(false));
	});

	test('restricted actions explain their numeric tier without reopening Connect or queuing work', async () => {
		storage();
		const { app } = await import('../../src/lib/app.svelte.ts');
		app.key = 'test-key';
		app.balance = {
			credits: { type: 'usd', usd: 0 },
			subscription: {
				type: 'generations',
				status: 'trial',
				plan: 'Free trial',
				generations: 0,
				total: 0
			}
		};
		const s = await import('../../src/studio/state.svelte.ts'),
			run = vi.fn();
		s.withKey(run, 1);
		expect(run).not.toHaveBeenCalled();
		expect(s.ui.sheet).not.toBe('connect');
		expect(s.ui.toasts.at(-1)?.text).toEqual(message('activity.planWait.tier', { tier: 1 }));
		app.balance.subscription = { ...app.balance.subscription, status: 'active', plan: 'Tier 1' };
		s.withKey(run, 2);
		expect(run).not.toHaveBeenCalled();
		expect(s.ui.toasts.at(-1)?.text).toEqual(message('activity.planWait.tier', { tier: 2 }));
		s.withKey(run);
		expect(run).toHaveBeenCalledOnce();
	});

	test('a paid action in a tab that does not run the jobs runs once this tab has taken over, explains a longer wait in Activity, and never runs once canceled', async () => {
		storage();
		const { app } = (await import('../../src/lib/app.svelte.ts')) as unknown as {
			app: { key: string };
		};
		const { queue } = (await import('../../src/lib/pixellab/queue.ts')) as unknown as {
			queue: { role: string };
		};
		app.key = 'test-key';
		queue.role = 'follower';
		try {
			const s = await import('../../src/studio/state.svelte.ts'),
				run = vi.fn();
			const notify = mocks.subscribe.mock.calls.at(-1)![0] as (snapshot: { role: string }) => void;
			// A takeover ends by resuming setup; its prune reads the same record once more.
			const setupReads = () =>
				mocks.get.mock.calls.filter(([, id]) => id === 'studio-setup').length;
			const lead = () => {
					queue.role = 'leader';
					notify({ role: 'leader' });
				},
				follow = () => {
					queue.role = 'follower';
					notify({ role: 'follower' });
				};
			await s.loadGens();
			// An idle leader tab hands over at once: the click waits quietly, without Activity, then runs.
			s.withKey(run);
			expect(run).not.toHaveBeenCalled();
			expect([s.ui.sheet, s.ui.waitingForTab]).toEqual([null, true]);
			expect(mocks.handoff).toHaveBeenLastCalledWith(true); // asks an idle leader tab to hand over now
			notify({ role: 'follower' });
			lead();
			await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
			expect([s.ui.sheet, s.ui.waitingForTab, mocks.handoff.mock.lastCall]).toEqual([
				null,
				false,
				[false]
			]);
			// A busy leader tab keeps the jobs: Activity explains the wait, and the click still runs on takeover.
			follow();
			s.withKey(run);
			await vi.waitFor(() => expect(s.ui.sheet).toBe('activity'), { timeout: 3000 });
			lead();
			await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
			// Canceled (Studio does so when the player leaves Activity): nothing runs on takeover.
			s.ui.sheet = null;
			follow();
			s.withKey(run);
			s.cancelWaitingForTab();
			expect(mocks.handoff).toHaveBeenLastCalledWith(false);
			const reads = setupReads();
			lead();
			await vi.waitFor(() => expect(setupReads()).toBeGreaterThanOrEqual(reads + 2)); // the takeover finished
			expect(run).toHaveBeenCalledTimes(2);
		} finally {
			queue.role = 'leader';
		}
	});

	test('a waiting Add move runs only after this tab resumed the running move of the closed tab, and queues behind it', async () => {
		const records = storage();
		// The old leader tab (now closed) was running idle with walk queued behind it.
		mocks.move.mockReturnValue(new Promise(() => {}));
		const { REQUEST_TEXT } = await import('../../src/studio/state.svelte.ts');
		records.set('studio-move', {
			id: 'studio-move',
			spec: idle,
			projectId: 'project',
			status: 'running',
			requestText: REQUEST_TEXT,
			queued: [{ projectId: 'project', spec: walk }]
		});
		vi.resetModules();
		const { app } = (await import('../../src/lib/app.svelte.ts')) as unknown as {
			app: { key: string };
		};
		const { queue } = (await import('../../src/lib/pixellab/queue.ts')) as unknown as {
			queue: { role: string };
		};
		app.key = 'test-key';
		queue.role = 'follower';
		try {
			const s = await import('../../src/studio/state.svelte.ts');
			const notify = mocks.subscribe.mock.calls.at(-1)![0] as (snapshot: { role: string }) => void;
			await s.loadGens();
			s.withKey(() => {
				void s.queueMoves('project', [{ ...walk, id: 'jump' }]);
			});
			queue.role = 'leader';
			notify({ role: 'leader' });
			await vi.waitFor(() =>
				expect(s.pendingMoves('project').map((m) => m.id)).toEqual(['idle', 'walk', 'jump'])
			);
			expect(mocks.move.mock.calls.map((c) => c[1].id)).toEqual(['idle']);
		} finally {
			queue.role = 'leader';
		}
	});

	test('a tab that handed the jobs over resumes the stored move of another tab when it leads again', async () => {
		const records = storage();
		mocks.move.mockReturnValue(new Promise(() => {}));
		const { queue } = (await import('../../src/lib/pixellab/queue.ts')) as unknown as {
			queue: { role: string };
		};
		try {
			const s = await import('../../src/studio/state.svelte.ts');
			const notify = mocks.subscribe.mock.calls.at(-1)![0] as (snapshot: { role: string }) => void;
			await s.loadGens();
			await s.resumeMove(); // Studio mount as leader
			queue.role = 'follower';
			notify({ role: 'follower' }); // handed the jobs to another tab
			records.set('studio-move', {
				id: 'studio-move',
				spec: idle,
				projectId: 'project',
				status: 'running',
				requestText: s.REQUEST_TEXT,
				queued: []
			});
			queue.role = 'leader';
			notify({ role: 'leader' }); // that tab closed mid-move
			await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledOnce());
		} finally {
			queue.role = 'leader';
		}
	});

	test('this tab never offers its jobs between queued moves or while Connect holds a paid action', async () => {
		const records = storage(),
			first = pending<typeof done>();
		mocks.move.mockReturnValueOnce(first.promise).mockReturnValue(new Promise(() => {}));
		const { app } = (await import('../../src/lib/app.svelte.ts')) as unknown as {
			app: { key: string };
		};
		const s = await import('../../src/studio/state.svelte.ts');
		const { queue } = (await import('../../src/lib/pixellab/queue.ts')) as unknown as {
			queue: { canYield: () => boolean };
		};
		void s.queueMoves('project', [idle, walk]);
		await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledOnce());
		let between: boolean | undefined;
		mocks.put.mockImplementation(async (_store, id, value) => {
			if (id === 'studio-move' && value.spec?.id === 'walk' && between === undefined)
				between = queue.canYield();
			records.set(id, structuredClone(value));
		});
		first.resolve(done);
		await vi.waitFor(() => expect(between).toBe(false));
		vi.resetModules();
		storage();
		const t = await import('../../src/studio/state.svelte.ts');
		const { queue: q } = (await import('../../src/lib/pixellab/queue.ts')) as unknown as {
			queue: { canYield: () => boolean };
		};
		expect(q.canYield()).toBe(true);
		app.key = '';
		t.withKey(vi.fn()); // Connect waits with a paid action
		expect([t.ui.sheet, q.canYield()]).toEqual(['connect', false]);
	});

	const specA = {
		description: 'A body',
		name: 'A',
		seed: 1,
		size: 48,
		directions: [{ id: 'south' as const }],
		projectId: 'rig-a'
	};
	const specB = {
		description: 'B body',
		name: 'B',
		seed: 2,
		size: 48,
		directions: [{ id: 'south' as const }]
	};

	test.each([false, true])(
		'keyless recovery defers saved flows and preserves only valid Connect approvals (Forget: %s)',
		async (forget) => {
			const s = await import('../../src/studio/state.svelte.ts');
			const { queue } = await import('../../src/lib/pixellab/queue.ts');
			const records = storage();
			const running = { status: 'running', requestText: s.REQUEST_TEXT };
			records.set('studio-create:rig-a', { ...running, id: 'studio-create:rig-a', spec: specA });
			records.set('studio-move', {
				...running,
				id: 'studio-move',
				projectId: 'project',
				spec: idle
			});
			records.set('studio-setup', {
				...running,
				id: 'studio-setup',
				spec: { projectId: 'project', seed: 2 }
			});
			mocks.all.mockImplementation(async () => [...records.values()]);
			for (const flow of [mocks.create, mocks.move, mocks.setup])
				flow.mockReturnValue(new Promise(() => {}));
			mockQueueKey.current = '';
			s.startupBegan();
			await s.loadGens();
			await s.resumeCreate();
			await s.resumeMove();
			await s.resumeSetup();
			s.startupResumed();
			for (const flow of [mocks.create, mocks.move, mocks.setup])
				expect(flow).not.toHaveBeenCalled();
			expect(queue.canYield()).toBe(false);
			expect(queue.canYieldToConnected()).toBe(true);
			expect(mocks.savedWorkNeedsKey).toHaveBeenCalledWith(true);
			const approved = vi.fn();
			const purchase = s.generationPurchase('Adventurer', 5);
			s.withKey(approved, 1, purchase);
			expect(s.ui.sheet).toBe('connect');
			expect(s.pendingConnectionPurchase()).toBe(purchase);
			expect(s.pendingConnectionMinimumTier()).toBe(1);
			const deferredRead = pending<unknown[]>();
			mocks.all.mockReturnValueOnce(deferredRead.promise);
			mockAccount.key = 'synthetic-queue-key';
			mockQueueKey.current = 'synthetic-queue-key';
			const notify = mocks.subscribe.mock.calls.at(-1)![0];
			notify({ role: 'leader' });
			s.connected();
			expect(s.ui.sheet).toBe('connect');
			expect(approved).not.toHaveBeenCalled();
			if (forget) {
				mockAccount.key = '';
				mockQueueKey.current = '';
				mockAccount.revision++;
				notify({ role: 'leader' });
				expect(s.pendingConnectionPurchase()).toBeUndefined();
				expect(s.pendingConnectionMinimumTier()).toBeNull();
				mockAccount.key = mockQueueKey.current = 'unverified-replacement';
				mockAccount.revision++;
				notify({ role: 'leader' });
			}
			deferredRead.resolve([...records.values()]);
			await vi.waitFor(() => {
				for (const flow of [mocks.create, mocks.move, mocks.setup])
					expect(flow).toHaveBeenCalledOnce();
				expect(approved).toHaveBeenCalledTimes(forget ? 0 : 1);
			});
			expect(s.ui.sheet).toBe(forget ? 'connect' : null);
			mockQueueKey.current = '';
			expect(queue.canYieldToConnected()).toBe(false);
			expect(mocks.savedWorkNeedsKey).toHaveBeenLastCalledWith(false);
		}
	);

	test('a published Setup resumes its local cleanup without a key', async () => {
		const s = await import('../../src/studio/state.svelte.ts');
		const records = storage();
		const scope = 'setup:2:approved';
		records.set('rig-setup', { setupReceipt: scope });
		records.set('studio-setup', {
			id: 'studio-setup',
			status: 'running',
			requestText: s.REQUEST_TEXT,
			spec: { projectId: 'rig-setup', seed: 2, activityScope: scope }
		});
		mockQueueKey.current = '';
		mocks.setup.mockResolvedValue(undefined);
		await s.resumeSetup();
		await vi.waitFor(() => expect(records.has('studio-setup')).toBe(false));
		expect(mocks.setup).toHaveBeenCalledOnce();
		expect(mocks.savedWorkNeedsKey).not.toHaveBeenCalled();
	});

	test.each([
		{ items: ['coat'], itemsOnly: true, reuseItemFrames: true },
		{ measurementRecovery: { keep: true } }
	])('a saved-frame Move resumes without a key (%o)', async (savedOnly) => {
		const s = await import('../../src/studio/state.svelte.ts');
		const records = storage();
		records.set('studio-move', {
			id: 'studio-move',
			status: 'running',
			requestText: s.REQUEST_TEXT,
			projectId: 'project',
			spec: { ...idle, ...savedOnly }
		});
		mockQueueKey.current = '';
		mocks.move.mockReturnValue(new Promise(() => {}));
		await s.resumeMove();
		await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledOnce());
		expect(mocks.savedWorkNeedsKey).not.toHaveBeenCalled();
	});

	test('a keyless saved-frame Move leaves its paid successor for a connected tab', async () => {
		const s = await import('../../src/studio/state.svelte.ts');
		const { queue } = await import('../../src/lib/pixellab/queue.ts');
		const records = storage();
		records.set('studio-move', {
			id: 'studio-move',
			status: 'running',
			requestText: s.REQUEST_TEXT,
			projectId: 'project',
			spec: { ...idle, items: ['coat'], itemsOnly: true, reuseItemFrames: true },
			queued: [{ projectId: 'project', spec: walk }]
		});
		mocks.move.mockResolvedValueOnce(done).mockReturnValue(new Promise(() => {}));
		mockQueueKey.current = '';
		s.startupBegan();
		await s.loadGens();
		await s.resumeMove();
		s.startupResumed();
		await vi.waitFor(() => expect(mocks.savedWorkNeedsKey).toHaveBeenCalledWith(true));
		expect(mocks.move.mock.calls.map(([, spec]) => spec.id)).toEqual(['idle']);
		expect(records.get('studio-move')).toMatchObject({ spec: { id: 'walk' }, status: 'running' });
		expect(queue.canYieldToConnected()).toBe(true);
		mockQueueKey.current = 'synthetic-queue-key';
		mocks.subscribe.mock.calls.at(-1)![0]({ role: 'leader' });
		await vi.waitFor(() => {
			expect(mocks.move.mock.calls.map(([, spec]) => spec.id)).toEqual(['idle', 'walk']);
		});
	});

	test('records an earlier version saved stay exactly as stored at startup and never resume', async () => {
		const records = storage();
		const { REQUEST_TEXT } = await import('../../src/studio/state.svelte.ts');
		const old = {
			description: 'Old body',
			name: 'Old',
			seed: 1,
			size: 48,
			dirs: 4,
			projectId: 'rig-old'
		};
		// Each would have been deleted (or, for the drafts, pruned) by the startup cleanup this replaces.
		const saved = [
			{ id: 'studio-create', spec: old, status: 'running', requestText: REQUEST_TEXT },
			{ id: 'studio-create:rig-old', spec: old, status: 'running', requestText: REQUEST_TEXT },
			{ id: 'rig-old', origin: 'studio', savedAt: '', manifest: { format: 'pixeldoll/2' } },
			{ id: 'dress-fixture:s2', kind: 'dress', format: 'pixeldoll/2' },
			{ id: 'equipment-fit:old', kind: 'equipment-fit-draft' },
			{ id: 'm3-drafts', drafts: [{ rigId: 'rig-old' }] }
		];
		for (const record of saved) records.set(record.id, structuredClone(record));
		mocks.all.mockImplementation(async () => [...records.values()].map((r) => structuredClone(r)));
		vi.resetModules();
		const s = await import('../../src/studio/state.svelte.ts');
		await s.refreshProjects(); // Studio.svelte runs this before resumeCreate
		await s.resumeCreate();
		await s.cleanUp(0, false);
		expect(mocks.create).not.toHaveBeenCalled();
		expect(s.creates).toHaveLength(0);
		expect(s.store.projects.map((p) => p.id)).not.toContain('rig-old');
		expect(mocks.del).not.toHaveBeenCalled();
		const keys = saved.map((r) => r.id);
		expect(mocks.put.mock.calls.filter(([, id]) => keys.includes(id))).toEqual([]);
		for (const record of saved) expect(records.get(record.id)).toEqual(record);
	});

	test('a running side-facing Create counts as running work, so Delete local work keeps it', async () => {
		const records = storage();
		mocks.create.mockReturnValue(new Promise(() => {}));
		const s = await import('../../src/studio/state.svelte.ts');
		const { runningFlow } = await vi.importActual<typeof import('../../src/lib/store/db.ts')>(
			'../../src/lib/store/db.ts'
		);
		void s.startCreate({
			description: 'body',
			name: 'Side',
			seed: 1,
			size: 48,
			view: 'side',
			sideFacingAngle: 22.5,
			directions: [{ id: 'east' }]
		});
		await vi.waitFor(() =>
			expect([...records.keys()].some((id) => id.startsWith('studio-create:'))).toBe(true)
		);
		const saved = [...records.values()].find((r) => r.id?.startsWith('studio-create:'));
		expect(saved).toMatchObject({ status: 'running', spec: { sideFacingAngle: 22.5 } });
		// It was saved as REQUEST_TEXT + 1, which runningFlow never matched
		expect(runningFlow(saved)).toBe(true);
	});

	test('builds without four-legged bodies cannot see a four-legged create, and one whose results they cleared never buys again by itself', async () => {
		const records = storage();
		mocks.all.mockImplementation(async () => [...records.values()].map((r) => structuredClone(r)));
		mocks.create.mockReturnValue(new Promise(() => {}));
		const { generationWork } = await vi.importActual<typeof import('../../src/lib/store/db.ts')>(
			'../../src/lib/store/db.ts'
		);
		const first = await import('../../src/studio/state.svelte.ts');
		const four = { ...specA, bodyType: 'four-legged' as const };
		void first.startCreate(four);
		await vi.waitFor(() => expect(mocks.create).toHaveBeenCalledOnce());
		const key = 'studio-create:rig-a';
		const saved = structuredClone(records.get(key));
		// Those builds list a create by the character ID inside its spec, and would retry it as a humanoid.
		expect(saved.spec).not.toHaveProperty('projectId');
		expect(saved).toMatchObject({ projectId: 'rig-a', status: 'running' });
		expect(generationWork([saved], [], (r) => r.projectId === 'rig-a')).toBe(true);
		const scope = saved.spec.activityScope;

		const reopen = async (jobs: object[]) => {
			vi.resetModules();
			mocks.create.mockClear();
			ledger.jobs = jobs as typeof ledger.jobs;
			const s = await import('../../src/studio/state.svelte.ts');
			await s.resumeCreate();
			return s;
		};
		const base = { id: 'base', state: 'done', tag: 'studio-base', activityScope: scope };
		await reopen([base]);
		await vi.waitFor(() => expect(mocks.create).toHaveBeenCalledOnce());
		expect(mocks.create.mock.calls[0][0]).toMatchObject({
			projectId: 'rig-a',
			bodyType: 'four-legged'
		});

		// Its base drawing is gone: another create's is no sign of it.
		const stopped = await reopen([{ ...base, activityScope: 'create:other' }]);
		expect(mocks.create).not.toHaveBeenCalled();
		expect(stopped.creates).toMatchObject([
			{ id: 'rig-a', running: false, spec: { projectId: 'rig-a' } }
		]);
		expect(stopped.creates[0].error).toMatchObject({
			translation: message('generation.outcome.stopped')
		});
		expect(records.get(key)).toMatchObject({ status: 'failed', projectId: 'rig-a' });
		expect(records.get(key).spec).not.toHaveProperty('projectId');
		stopped.doc.loading = false;
		stopped.startupResumed();
		await expect(stopped.prepareForUpdate()).resolves.toBeUndefined();
		ledger.jobs = [];
	});

	test.each([
		['finishes its own', false],
		['sends nothing for a different', true]
	])(
		'a connected reload %s published character when its results were cleared and its draft was not',
		async (_name, differs) => {
			const { createCharacter } = await vi.importActual<
				typeof import('../../src/studio/create.ts')
			>('../../src/studio/create.ts');
			const { sha256, stableStringify } = await vi.importActual<
				typeof import('../../src/lib/image/hash.ts')
			>('../../src/lib/image/hash.ts');
			const records = storage();
			mocks.all.mockImplementation(async () =>
				[...records.values()].map((r) => structuredClone(r))
			);
			const { projectId, ...spec } = {
				...specA,
				bodyType: 'four-legged' as const,
				activityScope: 'create:1:a'
			};
			const key = 'studio-create:rig-a';
			mockAccount.key = mockQueueKey.current = 'synthetic-queue-key';
			const s = await import('../../src/studio/state.svelte.ts');
			records.set(key, {
				id: key,
				projectId,
				spec,
				status: 'running',
				requestText: s.requestTextOf(spec)
			});
			// What createCharacter publishes, and the receipt it finds again.
			const receipt = await sha256(stableStringify({ ...spec, activityScope: undefined }));
			const published = {
				id: projectId,
				creationSpec: differs ? 'another creation' : receipt,
				savedAt: '',
				manifest: { name: 'A' }
			};
			records.set(projectId, published);
			ledger.jobs = [];
			const enqueue = vi.fn();
			const { queue } = await import('../../src/lib/pixellab/queue.ts');
			Object.assign(queue, { enqueue });
			mocks.create.mockImplementation(createCharacter as never);
			await s.resumeCreate();
			await vi.waitFor(() => expect(mocks.create).toHaveBeenCalledOnce());
			expect(mocks.create.mock.calls[0][4]).toBe(true); // published only: nothing may be requested
			if (differs) {
				await vi.waitFor(() =>
					expect(s.creates[0].error).toMatchObject({
						translation: message('create.errors.creationIdentityBelongsAnother')
					})
				);
				// Trying the same creation again is refused the same way.
				await s.startCreate(s.creates[0].spec);
				expect(mocks.create).toHaveBeenCalledTimes(2);
				expect(records.get(key)).toMatchObject({ status: 'failed' });
			} else {
				await vi.waitFor(() => expect(records.has(key)).toBe(false));
				expect(s.creates).toHaveLength(0);
			}
			expect(enqueue).not.toHaveBeenCalled();
			expect(records.get(projectId)).toEqual(published);
		}
	);

	test('a waiting Create starts independently after takeover restores the closed tab create', async () => {
		const records = storage();
		mocks.create.mockReturnValue(new Promise(() => {}));
		const { REQUEST_TEXT } = await import('../../src/studio/state.svelte.ts');
		records.set('studio-create:rig-a', {
			id: 'studio-create:rig-a',
			spec: specA,
			status: 'running',
			requestText: REQUEST_TEXT
		});
		records.set('studio-create:rig-c', {
			id: 'studio-create:rig-c',
			spec: { ...specA, name: 'C', projectId: 'rig-rerolled-c', seed: 3 },
			status: 'running',
			requestText: REQUEST_TEXT
		});
		mocks.all.mockImplementation(async () => [...records.values()]);
		vi.resetModules();
		const { app } = (await import('../../src/lib/app.svelte.ts')) as unknown as {
			app: { key: string };
		};
		const { queue } = (await import('../../src/lib/pixellab/queue.ts')) as unknown as {
			queue: { role: string };
		};
		app.key = 'test-key';
		queue.role = 'follower';
		try {
			const s = await import('../../src/studio/state.svelte.ts');
			const notify = mocks.subscribe.mock.calls.at(-1)![0] as (snapshot: { role: string }) => void;
			await s.loadGens();
			let ran = false;
			s.withKey(() => {
				ran = true;
				void s.startCreate(specB, true);
			});
			queue.role = 'leader';
			notify({ role: 'leader' });
			await vi.waitFor(() => expect(ran).toBe(true));
			expect(s.creates.map((run) => [run.spec.name, String(run.error)])).toEqual([
				['A', ''],
				['C', ''],
				['B', '']
			]);
			await vi.waitFor(() =>
				expect(mocks.create.mock.calls.map((c) => c[0].name)).toEqual(['A', 'C', 'B'])
			);
			expect(s.createPresentation.id).toBe(s.creates.find((run) => run.spec.name === 'B')?.id);
			expect(records.get('studio-create:rig-a')?.spec.name).toBe('A');
			expect(records.get('studio-create:rig-c')?.spec.projectId).toBe('rig-rerolled-c');
		} finally {
			queue.role = 'leader';
		}
	});

	test('leaving New character before the handoff notice cancels its waiting action', async () => {
		const s = await import('../../src/studio/state.svelte.ts');
		const { queue } = await import('../../src/lib/pixellab/queue.ts');
		queue.role = 'follower';
		try {
			s.openNewCharacter();
			const create = vi.fn();
			s.withKey(create);
			expect(s.ui.waitingForTab).toBe(true);
			s.leaveCreation();
			s.openNewCharacter();
			expect(s.ui.waitingForTab).toBe(false);
			queue.role = 'leader';
			s.startupResumed();
			expect(create).not.toHaveBeenCalled();
			expect(s.createPresentation.id).toBe('');
		} finally {
			queue.role = 'leader';
		}
	});

	test('a State waits in its own form and cannot submit from the follower tab', async () => {
		const s = await import('../../src/studio/state.svelte.ts');
		const { queue } = await import('../../src/lib/pixellab/queue.ts');
		const run = vi.fn(async () => 'started');
		queue.role = 'follower';
		vi.useFakeTimers();
		try {
			const { experience } = await import('../../src/studio/experience/state.svelte.ts');
			s.openNewState();
			s.withStateHandoff(run);
			await expect(s.withPaidStateOwnership(run)).rejects.toMatchObject({
				translation: { key: 'stateGeneration.changed' }
			});
			await vi.advanceTimersByTimeAsync(1600);
			expect(experience.screen).toBe('creation');
			expect(s.ui.sheet).toBeNull();
			expect(mocks.handoff).toHaveBeenLastCalledWith(true);
			s.leaveCreation();
			expect(mocks.handoff).toHaveBeenLastCalledWith(false);
			queue.role = 'leader';
			s.startupResumed();
			expect(run).not.toHaveBeenCalled();
			await expect(s.withPaidStateOwnership(run)).resolves.toBe('started');
			expect(run).toHaveBeenCalledOnce();
		} finally {
			queue.role = 'leader';
			vi.useRealTimers();
		}
	});

	test('a tab that leads before its drafts loaded runs a waiting click only after the startup resumes', async () => {
		const records = storage();
		mocks.create.mockReturnValue(new Promise(() => {}));
		const { REQUEST_TEXT } = await import('../../src/studio/state.svelte.ts');
		vi.resetModules();
		const drafts = pending<{ gens: ReturnType<typeof draftGen>[] }>();
		const earlier = draftGen('earlier', 'rig-a', 'failed');
		const latest = draftGen('latest', 'rig-a', 'failed');
		let draftReads = 0;
		mocks.get.mockImplementation(async (_store, id) =>
			id === 'studio-drafts'
				? ++draftReads === 1
					? drafts.promise
					: { gens: [earlier, latest] }
				: structuredClone(records.get(id))
		);
		const { app } = (await import('../../src/lib/app.svelte.ts')) as unknown as {
			app: { key: string };
		};
		const { queue } = (await import('../../src/lib/pixellab/queue.ts')) as unknown as {
			queue: { role: string };
		};
		app.key = 'test-key';
		queue.role = 'follower';
		try {
			const s = await import('../../src/studio/state.svelte.ts');
			const notify = mocks.subscribe.mock.calls.at(-1)![0] as (snapshot: { role: string }) => void;
			const loaded = s.loadGens(); // Studio mount, still reading the drafts
			records.set('studio-create:rig-a', {
				id: 'studio-create:rig-a',
				spec: specA,
				status: 'running',
				requestText: REQUEST_TEXT
			}); // the other tab's create
			mocks.all.mockImplementation(async () => [...records.values()]);
			let ran = 0;
			s.withKey(() => {
				ran++;
				void s.startCreate(specB);
			});
			queue.role = 'leader';
			notify({ role: 'leader' }); // the other tab closed
			drafts.resolve({ gens: [earlier] });
			await loaded;
			expect(s.gens.map((g) => g.draft.spec.id)).toEqual(['earlier', 'latest']);
			notify({ role: 'leader' }); // a later queue update
			expect(ran).toBe(0);
			await s.resumeCreate();
			await s.resumeMove();
			await s.resumeSetup(); // Studio mount continues
			s.startupResumed();
			expect(ran).toBe(1);
			await vi.waitFor(() =>
				expect(mocks.create.mock.calls.map((c) => c[0].name)).toEqual(['A', 'B'])
			);
			expect(records.get('studio-create:rig-a')?.spec.name).toBe('A');
		} finally {
			queue.role = 'leader';
		}
	});

	test('Make item keeps the jobs in this tab from the click, before its draft exists', async () => {
		storage();
		const loading = pending<never>();
		mocks.load.mockReturnValue(loading.promise);
		const s = await import('../../src/studio/state.svelte.ts');
		const { queue } = (await import('../../src/lib/pixellab/queue.ts')) as unknown as {
			queue: { canYield: () => boolean };
		};
		await s.loadGens();
		void s.startItem({ slot: 'hat', prompt: 'hat', name: 'Hat' } as never);
		await new Promise((r) => setTimeout(r, 30));
		expect([s.gens.length, queue.canYield()]).toEqual([0, false]);
	});

	test('this tab offers its jobs to another tab only while none of its generation work runs', async () => {
		storage();
		const running = pending<typeof done>();
		mocks.move.mockReturnValueOnce(running.promise);
		const s = await import('../../src/studio/state.svelte.ts');
		const { queue } = (await import('../../src/lib/pixellab/queue.ts')) as unknown as {
			queue: { canYield: () => boolean };
		};
		expect(queue.canYield()).toBe(true);
		const queued = s.queueMoves('project', [idle]);
		await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledOnce());
		expect(queue.canYield()).toBe(false);
		running.resolve(done);
		await queued;
		await vi.waitFor(() => expect(queue.canYield()).toBe(true));
	});

	test('moves already running or queued for an item are pending for it, so it is not offered them at a second price', async () => {
		storage();
		const running = pending<typeof done>();
		mocks.move.mockReturnValueOnce(running.promise);
		const s = await import('../../src/studio/state.svelte.ts');
		const queued = s.queueMoves('project', [
			{ ...idle, items: ['cape'] },
			walk,
			{ ...walk, id: 'jump', items: ['cape'] }
		]);
		await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledOnce());
		void s.queueMoves('other', [{ ...walk, items: ['cape'] }]);
		expect(s.pendingMoves('project', 'cape').map((m) => m.id)).toEqual(['idle', 'jump']);
		expect(s.pendingMoves('project').map((m) => m.id)).toEqual(['idle', 'walk', 'jump']);
		running.resolve(done);
		await vi.waitFor(() =>
			expect(s.pendingMoves('project', 'cape').map((m) => m.id)).toEqual(['jump'])
		);
		await queued;
	});

	describe('paid starts an AI app queued', () => {
		const paid = (id: string) => ({ ...walk, id, activityScope: 'paid:a' });
		async function behindIdle() {
			const records = storage(),
				running = pending<typeof done>();
			mocks.move.mockReturnValueOnce(running.promise);
			const s = await import('../../src/studio/state.svelte.ts');
			const first = s.queueMoves('project', [idle]);
			await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledOnce());
			return { records, s, first, finish: () => running.resolve(done) };
		}

		test('they wait behind running work, are checked at their turn and settle when their last Move ends', async () => {
			const { records, s, first, finish } = await behindIdle();
			const last = pending<typeof done>();
			mocks.move.mockResolvedValueOnce(done).mockReturnValueOnce(last.promise);
			const settled = vi.fn();
			const turn = vi.fn(async () => {
				// Its Moves are out of the queue while the AI app checks its quote.
				expect(s.moving.queued).toEqual([]);
				return true;
			});
			await expect(
				s.queueMoves('project', [paid('walk'), paid('jump')], { turn, settled })
			).resolves.toBe(true);
			expect(turn).not.toHaveBeenCalled();
			expect(records.get('studio-move').queued).toHaveLength(2);
			finish();
			await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledTimes(3));
			expect(turn).toHaveBeenCalledOnce();
			expect(mocks.move.mock.calls.slice(1).map((call) => call[1].id)).toEqual(['walk', 'jump']);
			expect(settled).not.toHaveBeenCalled();
			last.resolve(done);
			await first;
			expect(settled).toHaveBeenCalledOnce();
		});

		test('a turn that declines drops their Moves and the queue goes on', async () => {
			const { s, first, finish } = await behindIdle();
			mocks.move.mockResolvedValueOnce(done);
			const settled = vi.fn();
			await s.queueMoves('project', [paid('walk')], { turn: async () => false, settled });
			await s.queueMoves('project', [{ ...walk, id: 'run' }]);
			finish();
			await first;
			expect(settled).toHaveBeenCalledOnce();
			expect(mocks.move).toHaveBeenCalledTimes(2);
			expect(mocks.move.mock.calls[1][1]).toMatchObject({ id: 'run' });
			expect(s.moving.queued).toEqual([]);
		});

		test('one of their Moves that stops ends the start: its other Moves leave and the rest stay held', async () => {
			const { records, s, first, finish } = await behindIdle();
			mocks.move.mockRejectedValueOnce(new Error('Walk failed'));
			const settled = vi.fn();
			await s.queueMoves('project', [paid('walk'), paid('jump')], {
				turn: async () => true,
				settled
			});
			await s.queueMoves('project', [{ ...walk, id: 'run' }]);
			finish();
			await first;
			expect(settled).toHaveBeenCalledOnce();
			expect(mocks.move).toHaveBeenCalledTimes(2);
			expect(s.stoppedMove()).toBe(true);
			const run = [{ projectId: 'project', spec: { ...walk, id: 'run' } }];
			expect(s.moving.queued).toEqual(run);
			expect(records.get('studio-move')).toMatchObject({ status: 'failed', queued: run });
		});

		test('a waiting start can be canceled once, taking its Moves out of the queue', async () => {
			const { records, s, first, finish } = await behindIdle();
			const turn = vi.fn(async () => true),
				settled = vi.fn();
			await s.queueMoves('project', [paid('walk')], { turn, settled });
			await expect(s.cancelQueuedPaidMoves('paid:a')).resolves.toBe(true);
			await expect(s.cancelQueuedPaidMoves('paid:a')).resolves.toBe(false);
			expect(settled).toHaveBeenCalledOnce();
			expect(s.moving.queued).toEqual([]);
			expect(records.get('studio-move').queued).toEqual([]);
			finish();
			await first;
			expect(turn).not.toHaveBeenCalled();
			expect(mocks.move).toHaveBeenCalledOnce();
		});

		test('between Moves the stored record never runs a waiting paid Move after a reload', async () => {
			const { records, s, first, finish } = await behindIdle();
			mocks.move.mockResolvedValueOnce(done);
			const checked = pending<boolean>(),
				settled = vi.fn();
			const turn = vi.fn(() => checked.promise);
			await s.queueMoves('project', [paid('walk')], { turn, settled });
			await s.queueMoves('project', [{ ...walk, id: 'run' }]);
			finish();
			await vi.waitFor(() => expect(turn).toHaveBeenCalledOnce());
			// A reload now starts the user's own Move; the paid one is dropped with its approval.
			expect(records.get('studio-move')).toMatchObject({
				spec: { id: 'run' },
				status: 'running',
				queued: [{ spec: { id: 'walk', activityScope: 'paid:a' } }]
			});
			checked.resolve(false);
			await first;
			expect(settled).toHaveBeenCalledOnce();
			expect(mocks.move.mock.calls[1][1]).toMatchObject({ id: 'run' });
		});

		test('an admitted start whose Moves wait behind other work is canceled before they run', async () => {
			const { s, first, finish } = await behindIdle();
			const other = pending<typeof done>();
			mocks.move.mockReturnValueOnce(other.promise);
			const settled = vi.fn();
			let run: Promise<boolean> | undefined;
			await s.queueMoves('project', [paid('walk')], {
				// Other work starts while the AI app checks its quote, so its admitted Move waits at the front.
				turn: async () => {
					run = s.queueMoves('project', [{ ...walk, id: 'run' }]);
					await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledTimes(2));
					return true;
				},
				settled
			});
			finish();
			// Out of the queue during its turn, then back at the front once admitted.
			await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledTimes(2));
			await vi.waitFor(() =>
				expect(s.moving.queued).toEqual([{ projectId: 'project', spec: paid('walk') }])
			);
			await expect(s.cancelQueuedPaidMoves('paid:a')).resolves.toBe(true);
			expect(settled).toHaveBeenCalledOnce();
			expect(s.moving.queued).toEqual([]);
			other.resolve(done);
			await run;
			await first;
			expect(mocks.move).toHaveBeenCalledTimes(2);
		});

		test('a reload drops them unstarted: their spending approval ended with the page', async () => {
			const records = storage();
			const kept = [{ projectId: 'project', spec: { ...walk, id: 'run' } }];
			records.set('studio-move', {
				id: 'studio-move',
				spec: idle,
				projectId: 'project',
				status: 'failed',
				error: 'Idle failed',
				queued: [{ projectId: 'project', spec: paid('walk') }, ...kept]
			});
			const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
			const s = await import('../../src/studio/state.svelte.ts');
			await s.resumeMove();
			expect(s.moving.queued).toEqual(kept);
			expect(warn).toHaveBeenCalledWith(expect.stringContaining('AI app queued'));
		});
	});
});

type GenOf<S> = S extends { gens: (infer G)[] } ? G : never;
const draftGen = (id: string, rigId: string, phase = 'running') => ({
	draft: {
		spec: {
			id,
			name: 'New helm',
			slot: 'head',
			prompt: 'a new helm',
			key: 'green',
			anims: ['walk'],
			dirs: ['south']
		},
		rigId,
		calls: [],
		keySwitched: false,
		log: []
	},
	input: { name: 'New helm', slot: 'head', prompt: 'a new helm' },
	phase,
	status: ''
});

test('a cloud deletion removes archived drafts from Activity without clearing other drafts', async () => {
	const state = await import('../../src/studio/state.svelte.ts');
	const { studioHooks } = await import('../../src/lib/sync/connection.ts');
	const archived = draftGen('archived', 'rig-deleted', 'failed') as unknown as Gen;
	const retained = draftGen('retained', 'rig-other', 'failed') as unknown as Gen;
	draftStorage.record = { id: DRAFTS_KEY, gens: [archived, retained] };
	await state.loadGens();
	expect(state.gens).toHaveLength(2);

	draftStorage.record = { id: DRAFTS_KEY, gens: [retained] };
	studioHooks.applied(['rig-deleted']);
	await vi.waitFor(() => expect(state.gens.map((g) => g.draft.spec.id)).toEqual(['retained']));
});

test('a worn draft overlays the outfit but never reaches autosave, undo or saved outfits; a saved item and discard clear it', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	s.store.project = { manifest: fixtureManifest(), images: new Map() };
	s.doc.id = 'fixture:s2';
	s.doc.items = { body: 'base', head: 'hat_wizard' };
	const g = draftGen('new_helm', 'fixture:s2') as unknown as GenOf<typeof s>;
	s.gens.push(g);
	s.wearDraft('new_helm');
	expect(s.doc.drafts).toEqual({ head: 'new_helm' });
	expect(s.doc.items).toEqual({ body: 'base', head: 'hat_wizard' });
	expect(s.ui.selected).toBe('gen:new_helm');
	s.setVariant('any-material', 'azure'); // an edit while the draft is worn: undo entry + autosave
	s.savePreset('With the draft on');
	await s.flushSave();
	const saved = mocks.put.mock.calls
		.filter(([, key]) => key === 'dress-fixture:s2')
		.map((c) => JSON.stringify(c[2]));
	expect(saved.length).toBeGreaterThan(0);
	for (const persisted of [
		...saved,
		JSON.stringify(s.doc.undo),
		JSON.stringify(s.store.project!.manifest)
	])
		expect(persisted).not.toContain('new_helm');
	expect(s.store.project!.manifest.presets.at(-1)!.items.head).toBe('hat_wizard');
	expect(s.doc.drafts).toEqual({ head: 'new_helm' }); // edits elsewhere keep it on
	s.wear('hat_wizard'); // the saved item shows again (it was worn under the draft)
	expect(s.doc.drafts).toEqual({});
	expect(s.doc.items.head).toBe('hat_wizard');
	s.wearDraft('new_helm');
	// Taking off just the draft reveals the saved hat. It does not leave an empty slot.
	s.wearDraft('new_helm');
	const { gearFeedback } = await import('../../src/studio/experience/gearFeedback.ts');
	expect(s.doc.drafts).toEqual({});
	expect(gearFeedback.target(performance.now(), s.doc.id, s.doc.items, true)).toBe('head');
	s.wearDraft('new_helm');
	s.clearSlots(['head']);
	expect(s.doc.drafts).toEqual({});
	s.wearDraft('new_helm');
	expect(await s.discardGen(g)).toBe(true);
	expect(s.doc.drafts).toEqual({});
	s.gens.push(draftGen('other_rig', 'rig-other') as unknown as GenOf<typeof s>);
	s.wearDraft('other_rig'); // drafts of another character cannot be worn here
	expect(s.doc.drafts).toEqual({});
});

test('a saved draft goes on when the user wore it, or when an AI app asked for it and it takes nothing off', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	s.doc.id = 'rig-a';
	s.doc.drafts = {};
	s.doc.items = { body: 'base', head: 'hat_wizard' };
	const saved = (activityScope?: string, supersedes?: string) => ({
		draft: { rigId: 'rig-a', spec: { id: 'new' }, ...(activityScope && { activityScope }) },
		input: { supersedes }
	});
	// A Studio draft is worn only when the user wore it, as before.
	expect(s.savedDraftWorn(saved(), 'back')).toBe(false);
	s.doc.drafts = { back: 'new' };
	expect(s.savedDraftWorn(saved(), 'back')).toBe(true);
	s.doc.drafts = {};
	// An AI app's item goes on an empty slot or in place of the item it replaces, never over another one.
	expect(s.savedDraftWorn(saved('paid:1'), 'back')).toBe(true);
	expect(s.savedDraftWorn(saved('paid:1'), 'head')).toBe(false);
	expect(s.savedDraftWorn(saved('paid:1', 'hat_wizard'), 'head')).toBe(true);
	// Another character is open: nothing to put it on.
	s.doc.id = 'rig-b';
	expect(s.savedDraftWorn(saved('paid:1'), 'back')).toBe(false);
});

describe('accepted draft publication', () => {
	afterEach(() => vi.doUnmock('../../src/studio/itemRoute.ts'));

	async function setup() {
		const project = await equipmentFixture();
		const { SLOTS } = await import('../../src/lib/items/items.ts');
		project.manifest.items[0].regions = 'shirt-shorts';
		const saved = structuredClone(project),
			projectId = 'fixture:acceptance';
		const accept = vi.fn(async (draft: import('../../src/lib/items/run.ts').Draft) => {
			const item = {
				...structuredClone(project.manifest.items[1]),
				id: draft.spec.id,
				name: draft.spec.name,
				slot: draft.spec.slot,
				materials: []
			};
			saved.manifest.items = [...saved.manifest.items.filter((i) => i.id !== item.id), item];
			if (!saved.manifest.slots.some((slot) => slot.id === item.slot))
				saved.manifest.slots.push(structuredClone(SLOTS.find((slot) => slot.id === item.slot)!));
			draft.acceptedAt = new Date().toISOString(); // the real storage boundary marks this only after saveItem commits
			return item;
		});
		vi.doMock('../../src/studio/itemRoute.ts', async (original) => {
			const actual = await original<typeof import('../../src/studio/itemRoute.ts')>();
			return { ...actual, itemRoute: { ...actual.itemRoute, accept } };
		});
		mocks.load.mockResolvedValue({
			rec: { id: projectId, manifest: saved.manifest },
			project: saved
		});
		mocks.source.mockImplementation(async () => ({ project: structuredClone(saved) }));
		const s = await import('../../src/studio/state.svelte.ts');
		s.store.project = project;
		s.doc.id = projectId;
		s.doc.items = { body: 'base', head: 'hat' };
		s.ui.anim = 'rest';
		s.ui.dir = 'south';
		const drafts = [
			['new_hat', 'head'],
			['new_cape', 'back']
		].map(([id, slot]) => {
			const g = draftGen(id, projectId, 'review') as unknown as GenOf<typeof s>;
			g.draft.spec.slot = slot;
			g.draft.spec.anims = ['rest'];
			g.input.slot = slot;
			const item = {
				...structuredClone(project.manifest.items[1]),
				id,
				slot,
				status: 'draft' as const
			};
			s.store.results[id] = {
				cells: [],
				qa: null,
				g1: new Map(),
				preview: {
					...project,
					manifest: { ...project.manifest, items: [...project.manifest.items, item] }
				}
			};
			s.gens.push(g);
			s.wearDraft(id);
			return g;
		});
		draftStorage.record = { id: DRAFTS_KEY, gens: structuredClone(drafts) };
		return { s, project, saved, drafts, accept };
	}

	test.each([false, true])(
		'superseded acceptance retains both worn drafts until their saved project is published (auto=%s)',
		async (auto) => {
			const { s, project, saved, drafts, accept } = await setup();
			const firstRead = pending<{ project: typeof project }>(),
				secondRead = pending<{ project: typeof project }>();
			mocks.source
				.mockReset()
				.mockReturnValueOnce(firstRead.promise)
				.mockReturnValueOnce(secondRead.promise);
			const first = s.acceptGen(drafts[0], auto);
			await vi.waitFor(() => expect(mocks.source).toHaveBeenCalledTimes(1));
			const firstSnapshot = structuredClone(saved);
			const second = s.acceptGen(drafts[1], auto);
			await vi.waitFor(() => expect(mocks.source).toHaveBeenCalledTimes(2));
			firstRead.resolve({ project: firstSnapshot });
			expect(await first).toBe(true);
			expect(s.store.project).toBe(project);
			expect(s.gens.map((g) => g.draft.spec.id)).toEqual(['new_hat', 'new_cape']);
			expect(s.doc.drafts).toEqual({ head: 'new_hat', back: 'new_cape' });
			for (const g of drafts)
				expect(
					s.store.results[g.draft.spec.id]?.preview?.manifest.items.some(
						(i) => i.id === g.draft.spec.id
					)
				).toBe(true);
			secondRead.resolve({ project: structuredClone(saved) });
			expect(await second).toBe(true);
			expect(s.doc.items).toMatchObject({ head: 'new_hat', back: 'new_cape' });
			expect(s.doc.drafts).toEqual({});
			expect(s.gens).toHaveLength(0);
			expect(accept).toHaveBeenCalledTimes(2);
			expect(s.doc.error).toBe('');
			expect(
				mocks.put.mock.calls.filter(([, key]) => key === 'dress-fixture:acceptance').at(-1)![2]
					.current.items
			).toMatchObject({ head: 'new_hat', back: 'new_cape' });
			expect(draftsSaved().map((snapshot) => snapshot.gens.map((g) => g.draft.spec.id))).toEqual([
				['new_cape'],
				[]
			]);
		}
	);

	test('failed draft-ledger persistence keeps the saved draft visible and later snapshots exclude it', async () => {
		const { s, project, saved, drafts, accept } = await setup();
		mocks.commitDrafts.mockRejectedValueOnce(new Error('Draft ledger unavailable'));
		await expect(s.acceptGen(drafts[0], true)).rejects.toThrow('Draft ledger unavailable');
		expect(draftsSaved()).toHaveLength(0);
		expect(drafts[0].draft.acceptedAt).toBeTypeOf('string');
		expect(saved.manifest.items.some((i) => i.id === 'new_hat')).toBe(true);
		expect(s.store.project).toBe(project);
		expect(s.gens).toEqual(drafts);
		expect(s.doc.drafts.head).toBe('new_hat');
		expect(s.store.results.new_hat?.preview?.manifest.items.some((i) => i.id === 'new_hat')).toBe(
			true
		);
		expect(mocks.source).not.toHaveBeenCalled();
		// An independent draft action must not repersist the accepted one while its preview remains in memory.
		expect(await s.discardGen(drafts[1])).toBe(true);
		expect(draftsSaved().at(-1)?.gens).toEqual([]);
		expect(s.gens).toEqual([drafts[0]]);
		expect(await s.acceptGen(drafts[0], true)).toBe(true);
		expect(s.gens).toHaveLength(0);
		expect(s.doc.items.head).toBe('new_hat');
		expect(saved.manifest.items.filter((i) => i.id === 'new_hat')).toHaveLength(1);
		expect(accept).toHaveBeenCalledTimes(2);
	});
});

test.each(['make', 'retry'] as const)(
	'Connect refuses a changed Standing calibration before %s can start',
	async (action) => {
		const project = await equipmentFixture();
		const { LABELS } = await import('../../src/lib/rig/poses.ts');
		const { readStandingInput } = await import('../../src/lib/rig/standing-input.ts');
		const { newItemSpec, itemRoute } = await import('../../src/studio/itemRoute.ts');
		const { reviewItemStanding } = await import('../../src/lib/items/run.ts');
		const s = await import('../../src/studio/state.svelte.ts');
		const { rig } = project.manifest;
		const body = project.manifest.items[0];
		const standingCells = body.layers[0].cells!.rest!;
		const image = standingCells.south![0]!;
		const keypoints = LABELS.map((label) => ({ label, x: 0.5, y: 0.5 }));
		rig.rest = { south: { image, keypoints } };
		if (action === 'make') {
			rig.directions.push({ id: 'east' });
			standingCells.east = [image];
		}
		const rec = {
			id: 'project',
			manifest: project.manifest,
			origin: 'studio' as const,
			savedAt: new Date().toISOString()
		};
		const current = readStandingInput(rec, 'south');
		if (current.status !== 'ready') throw new Error('The fixture needs measured Standing joints');
		const fresh: import('../../src/lib/store/project.ts').StoredProject = {
			...rec,
			standingRevisions: {
				south: {
					version: 1,
					id: 'new-review',
					parentId: null,
					target: { projectId: rec.id, direction: 'south' },
					image,
					measurement: current.stamp.measurement,
					before: [],
					after: [{ label: 'NOSE', x: 0.6, y: 0.5 }]
				}
			}
		};
		mocks.load.mockResolvedValue({ rec: fresh, project });
		s.doc.id = rec.id;
		const input = { name: 'Hat', slot: 'head', prompt: 'a hat', method: 'skel' as const };
		const ctx = { rec, project };
		const plan = itemRoute.plan(rig, ctx, input);
		if (action === 'make') {
			const outcome = pending<unknown>();
			const standingInputs = reviewItemStanding(rec, newItemSpec(ctx, input));
			expect(standingInputs).toMatchObject({ south: current, east: null });
			expect(plan.jointViews).toEqual([{ direction: 'east', hash: image }]);
			s.withKey(() => {
				void s
					.startItem(input, { projectId: rec.id, gens: plan.gens, standingInputs })
					.then(outcome.resolve, outcome.reject);
			});
			expect(s.ui.sheet).toBe('connect');
			s.connected();
			await expect(outcome.promise).rejects.toMatchObject({
				translation: { key: 'state.thisCharacterOrItemChangedReopenIt' }
			});
			expect(s.gens).toHaveLength(0);
		} else {
			const draft = itemRoute.draft(ctx, input, []);
			const stopped: GenOf<typeof s> = { draft, input, phase: 'failed', status: '' };
			s.gens.push(stopped);
			s.retryGen(stopped, plan.gens);
			expect(s.ui.sheet).toBe('connect');
			s.connected();
			await vi.waitFor(() =>
				expect(s.ui.toasts.at(-1)?.text).toEqual(
					message('state.thisCharacterOrItemChangedReopenIt')
				)
			);
			expect(s.gens).toEqual([stopped]);
		}
		expect(draftsSaved()).toHaveLength(0);
		expect(mocks.updateCharacter).not.toHaveBeenCalled();
	}
);

describe('optional review', () => {
	const clean = {
		cells: [{}],
		qa: {
			qa: { status: 'pass' },
			failCalls: new Map(),
			softCalls: new Map(),
			warnings: [] as string[]
		},
		g1: new Map(),
		preview: null
	};
	function routeMock(
		result: (
			d: unknown,
			ctx: unknown,
			h: { result?: (r: unknown) => void; signal?: AbortSignal; persist?: () => Promise<unknown> }
		) => Promise<unknown>,
		price = () => 10
	) {
		const accept = vi.fn(async (d: { spec: { id: string }; acceptedAt?: string }) => {
			d.acceptedAt = new Date().toISOString();
			return { id: d.spec.id, name: 'New helm', slot: 'head' };
		});
		vi.doMock('../../src/studio/itemRoute.ts', () => ({
			itemRoute: {
				plan: () => ({
					gens: price(),
					calls: 1,
					cells: 1,
					minutes: 1,
					minimumTier: 1,
					jointViews: []
				}),
				draft: (
					ctx: { rec: { id: string } },
					input: { name: string; slot: string },
					taken: string[]
				) => ({
					spec: {
						id: `helm${taken.length}`,
						name: input.name,
						slot: input.slot,
						prompt: 'a new helm',
						key: 'green',
						anims: [],
						dirs: []
					},
					rigId: ctx.rec.id,
					calls: [],
					keySwitched: false,
					log: []
				}),
				run: result,
				accept
			}
		}));
		vi.doMock('../../src/lib/dress/regions.ts', () => ({
			splitBase: async () => ({ dirty: false })
		}));
		vi.doMock('../../src/lib/dress/dress.ts', async (original) => ({
			...(await original<typeof import('../../src/lib/dress/dress.ts')>()),
			deriveMaterials: () => {}
		}));
		return accept;
	}
	afterEach(() => {
		vi.doUnmock('../../src/studio/itemRoute.ts');
		vi.doUnmock('../../src/lib/dress/regions.ts');
		vi.doUnmock('../../src/lib/dress/dress.ts');
	});

	test('a yielding tab suspends its item runner and can cancel the restored draft', async () => {
		const started = pending<{ signal?: AbortSignal; persist?: () => Promise<unknown> }>();
		const finish = pending<null>();
		routeMock((_draft, _character, hooks) => {
			started.resolve(hooks);
			return finish.promise;
		});
		const s = await import('../../src/studio/state.svelte.ts');
		const { queue } = await import('../../src/lib/pixellab/queue.ts');
		const draft = {
			...draftGen('transferring_item', 'rig-a'),
			requestText: s.REQUEST_TEXT
		};
		Object.assign(draft.draft, { calls: [{ recId: 'unsent-item-call' }] });
		mocks.load.mockResolvedValue({});
		mocks.get.mockImplementation(async (_store, key) =>
			key === 'studio-drafts' ? { gens: [structuredClone(draft)] } : undefined
		);
		await s.loadGens();
		const original = s.gens[0];
		const hooks = await started.promise;
		const notify = mocks.subscribe.mock.calls.at(-1)![0];
		queue.role = 'follower';
		try {
			notify({ role: 'follower' });
			expect(hooks.signal?.reason).toBe(ownershipYield);
			expect(() => hooks.persist?.()).toThrow();
			expect(draftsSaved()).toEqual([]);
			queue.role = 'leader';
			notify({ role: 'leader' });
			await expect(s.cancelGen(original)).rejects.toMatchObject({
				translation: { key: 'tabGuidance.checking' }
			});
			await vi.waitFor(() => expect(s.gens[0]).not.toBe(original));
			await vi.waitFor(() => expect(s.editRecoveryBlock()).toBe(''));
			const cancel = s.cancelGen(s.gens[0]);
			const [, cancelSignal] = mocks.observe.mock.calls.at(-1)!;
			expect(cancelSignal.aborted).toBe(true);
			expect(cancelSignal).not.toBe(hooks.signal);
			finish.resolve(null);
			await expect(cancel).resolves.toBe(true);
			expect(mocks.cancelScoped).toHaveBeenCalledWith('unsent-item-call');
			expect(draftsSaved()).toHaveLength(1);
		} finally {
			finish.resolve(null);
			queue.role = 'leader';
		}
	});

	test('another draft cannot save cancellation as complete before its ledger writes commit', async () => {
		const hooks: import('../../src/lib/items/run.ts').RunHooks[] = [];
		routeMock((_draft, _ctx, hook) => {
			hooks.push(hook);
			return new Promise((resolve) =>
				hook.signal!.addEventListener('abort', () => resolve(null), { once: true })
			);
		});
		mocks.load.mockResolvedValue({ rec: { id: 'project', manifest: fixtureManifest() } });
		const state = await import('../../src/studio/state.svelte.ts');
		state.doc.id = 'project';
		await state.startItem({ name: 'A', slot: 'head', prompt: 'a helm' });
		await vi.waitFor(() => expect(hooks).toHaveLength(1));
		const generation = state.gens[0],
			write = pending<void>();
		const other = structuredClone(generation);
		other.draft.spec.id = 'other-draft';
		other.phase = 'failed';
		state.gens.push(other);
		draftStorage.record = {
			id: DRAFTS_KEY,
			gens: [...draftStorage.record!.gens, structuredClone(other)]
		};
		generation.draft.calls.push({
			recId: 'cancel-record',
			old: [],
			cells: ['rest/south/0'],
			seed: 1,
			rerolls: 0,
			kind: 'dress'
		});
		mocks.cancelScoped.mockReturnValueOnce(write.promise);
		const cancel = state.cancelGen(generation);
		const failure = expect(cancel).rejects.toThrow('Ledger unavailable');
		await vi.waitFor(() => expect(mocks.cancelScoped).toHaveBeenCalled());
		await state.discardGen(other);
		const snapshot = draftsSaved().at(-1)!;
		expect(snapshot.gens.map((g) => g.draft.spec.id)).toEqual([generation.draft.spec.id]);
		expect(snapshot.gens[0]).toMatchObject({ phase: 'running' });
		expect(snapshot.gens[0].canceled).toBeUndefined();
		write.reject(new Error('Ledger unavailable'));
		await failure;
		expect(generation.cancelSaveFailed).toBe(true);
		mocks.cancelScoped.mockResolvedValue(undefined);
		expect(await state.cancelGen(generation)).toBe(true);
		expect(draftsSaved().at(-1)?.gens[0]).toMatchObject({ phase: 'failed', canceled: true });
	});

	test('a re-roll claims the draft at once, and replaces a cancel whose save failed', async () => {
		const hooks: import('../../src/lib/items/run.ts').RunHooks[] = [];
		routeMock((_draft, _ctx, hook) => {
			hooks.push(hook);
			return new Promise((resolve) =>
				hook.signal!.addEventListener('abort', () => resolve(null), { once: true })
			);
		});
		const ctx = { rec: { id: 'project', manifest: fixtureManifest() } };
		mocks.load.mockResolvedValue(ctx);
		mockAccount.key = 'key';
		const state = await import('../../src/studio/state.svelte.ts');
		state.doc.id = 'project';
		await state.startItem({ name: 'A', slot: 'head', prompt: 'a helm' });
		await vi.waitFor(() => expect(hooks).toHaveLength(1));
		const generation = state.gens[0];
		generation.draft.calls.push({
			recId: 'cancel-record',
			old: [],
			cells: ['rest/south/0'],
			seed: 1,
			rerolls: 0,
			kind: 'dress'
		});
		mocks.cancelScoped.mockResolvedValue(undefined);
		mocks.commitDrafts.mockRejectedValueOnce(new Error('Drafts unavailable'));
		await expect(state.cancelGen(generation)).rejects.toThrow('Drafts unavailable');
		expect(generation).toMatchObject({ phase: 'failed', canceled: true, cancelSaveFailed: true });
		const loading = pending<typeof ctx>(),
			loads = mocks.load.mock.calls.length;
		mocks.load.mockReturnValueOnce(loading.promise);
		state.rerollGen(generation, [], 0, 0);
		state.rerollGen(generation, [], 0, 0); // a double click
		expect(mocks.load).toHaveBeenCalledTimes(loads + 1);
		expect(state.settlingGen(generation.draft.spec.id)).toBe(true);
		loading.resolve(ctx);
		// The re-roll runs although the failed cancel was never saved: it is the user's newer choice.
		await vi.waitFor(() => expect(hooks).toHaveLength(2));
		expect(state.settlingGen(generation.draft.spec.id)).toBe(false);
		expect(generation.phase).toBe('running');
	});

	test('an approved manual re-roll retires the paid scope and preserves reusable records', async () => {
		const run = vi.fn(async () => null);
		routeMock(run);
		const manifest = fixtureManifest();
		mocks.load.mockResolvedValue({ rec: { id: 'project', manifest } });
		mockAccount.key = 'key';
		vi.stubGlobal('window', { __TAURI__: { core: { invoke: vi.fn() } } });
		try {
			const state = await import('../../src/studio/state.svelte.ts');
			const { rerollFailed } = await import('../../src/lib/items/run.ts');
			const first: (typeof state.gens)[number] = {
				input: { name: 'Helm', slot: 'head', prompt: 'a helm' },
				phase: 'failed',
				status: '',
				draft: {
					rigId: 'project',
					activityScope: 'paid:original',
					spec: { id: 'helm', name: 'Helm', slot: 'head', anims: ['walk'] },
					log: [],
					calls: [
						{ seed: 1, recId: 'finished', cells: ['walk/south/0'], rerolls: 0, old: [] },
						{ seed: 2, recId: 'failed', cells: ['walk/north/0'], rerolls: 0, old: [] }
					]
				} as unknown as (typeof state.gens)[number]['draft']
			};
			state.gens.push(first);
			const previous = first.draft;
			const { gens } = rerollFailed(previous, [1], manifest.rig);
			state.rerollGen(first, [1], gens + 1, 0);
			await vi.waitFor(() => expect(state.settlingGen('helm')).toBe(false));
			expect(first.draft).toBe(previous);
			expect(run).not.toHaveBeenCalled();

			state.rerollGen(first, [1], gens, 0);
			await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
			expect(first.draft.activityScope).toBeUndefined();
			expect(first.draft.calls[0].recId).toBe('finished');
			expect(first.draft.calls[1]).toMatchObject({ recId: undefined, old: ['failed'], rerolls: 1 });
			expect(previous.activityScope).toBe('paid:original');
			expect(previous.calls[1].recId).toBe('failed');
		} finally {
			vi.unstubAllGlobals();
		}
	});

	test('a draft review decision refuses a re-roll that finished during validation', async () => {
		const state = await import('../../src/studio/state.svelte.ts');
		const gen = draftGen('helm', 'project', 'review') as unknown as GenOf<typeof state>;
		state.gens.push(gen);
		const expected = { draft: gen.draft, phase: gen.phase };
		gen.draft = structuredClone(gen.draft);
		await expect(state.acceptGen(gen, false, undefined, true, expected)).resolves.toBe(false);
		await expect(state.discardGen(gen, expected)).resolves.toBe(false);
		expect(state.gens).toEqual([gen]);
		expect(mocks.load).not.toHaveBeenCalled();
		expect(mocks.put).not.toHaveBeenCalled();
	});

	test('a clean draft saves itself in place: the worn slot keeps it, the view stays and wearing it is one undo step', async () => {
		const done = pending<typeof clean>(),
			accept = routeMock(() => done.promise);
		const manifest = fixtureManifest();
		mocks.load.mockResolvedValue({ rec: { id: 'project', manifest } });
		const saved = fixtureManifest();
		saved.items.push({
			...saved.items.find((i: { id: string }) => i.id === 'hat_wizard'),
			id: 'helm0',
			name: 'New helm'
		});
		const update = mocks.update.getMockImplementation()!;
		mocks.update.mockImplementation(async (...args) =>
			args[1] === 'project'
				? args[2]({ id: 'project', manifest: structuredClone(saved) })
				: update(...args)
		);
		mocks.source.mockResolvedValue({
			project: { manifest: saved, images: new Map() },
			current: { items: { body: 'base' }, variants: {} }
		});
		const s = await import('../../src/studio/state.svelte.ts');
		s.store.project = { manifest, images: new Map() };
		s.doc.id = 'project';
		s.doc.items = { body: 'base', head: 'hat_wizard' };
		const earlierEdit = { key: 'history.changeColor' } as const;
		s.doc.undo = [{ label: earlierEdit, snap: '{}' }];
		s.ui.anim = 'walk';
		s.ui.frame = 3;
		await s.startItem({ name: 'New helm', slot: 'head', prompt: 'a new helm' });
		s.wearDraft('helm0');
		done.resolve(clean);
		await vi.waitFor(() =>
			expect(s.ui.toasts.at(-1)?.text).toEqual(message('state.nameSaved', { name: 'New helm' }))
		);
		expect(accept).toHaveBeenCalledOnce();
		expect(s.gens).toHaveLength(0);
		expect(s.doc.items.head).toBe('helm0');
		expect(s.doc.drafts).toEqual({});
		expect(s.store.project!.manifest).toEqual(saved);
		// Putting on the saved item is its own step, so undoing the earlier edit never takes it off unannounced; Undo takes it
		// off and Redo puts it back on.
		expect(s.doc.undo.map((u) => u.label)).toEqual([
			earlierEdit,
			message('history.wear', { name: 'New helm' })
		]);
		expect(s.ui).toMatchObject({ selected: 'helm0', frame: 3 });
		await s.undo();
		expect(s.doc.items.head).toBe('hat_wizard');
		await s.redo();
		expect(s.doc.items.head).toBe('helm0');
	});

	test('a saved item never queues paid poses on its own (missing moves are a priced offer)', async () => {
		routeMock(async () => clean);
		mocks.load.mockResolvedValue({ rec: { id: 'project', manifest: fixtureManifest() } });
		mocks.source.mockResolvedValue({
			project: { manifest: fixtureManifest(), images: new Map() },
			current: { items: { body: 'base' }, variants: {} }
		});
		const s = await import('../../src/studio/state.svelte.ts');
		s.doc.id = 'project';
		await s.startItem({ name: 'New helm', slot: 'head', prompt: 'a new helm' });
		await vi.waitFor(() =>
			expect(s.ui.toasts.at(-1)?.text).toEqual(message('state.nameSaved', { name: 'New helm' }))
		);
		expect(mocks.move).not.toHaveBeenCalled();
		expect(s.moving.queued).toEqual([]);
	});

	test.each(['dismiss', 'open'] as const)(
		'quality notification %s never accepts an item or starts another attempt',
		async (action) => {
			const result = {
				...clean,
				qa: { ...clean.qa, warnings: ['G12 walk/south/0: footwear differs'] }
			};
			const run = vi.fn(async () => result),
				accept = routeMock(run),
				manifest = fixtureManifest();
			mocks.load.mockResolvedValue({ rec: { id: 'project', manifest } });
			mocks.source.mockResolvedValue({
				project: { manifest, images: new Map() },
				current: { items: { body: 'base' }, variants: {} }
			});
			const s = await import('../../src/studio/state.svelte.ts');
			s.doc.id = 'project';
			s.store.project = { manifest, images: new Map() };
			await s.startItem({ name: 'New helm', slot: 'head', prompt: 'a new helm' });
			await vi.waitFor(() => expect(s.gens[0]?.phase).toBe('review'));
			await vi.waitFor(() => expect(s.ui.toasts.at(-1)?.action).toBeTypeOf('function'));
			s.ui.selected = '';
			s.ui.tab = 'moves';
			s.ui.sheet = 'activity';
			if (action === 'dismiss') dismissNewest(s);
			else await activateNewest(s);
			expect(run).toHaveBeenCalledOnce();
			expect(accept).not.toHaveBeenCalled();
			expect(s.gens.map((g) => g.phase)).toEqual(['review']);
			if (action === 'open')
				expect(s.ui).toMatchObject({
					selected: 'gen:helm0',
					tab: 'wardrobe',
					sheet: 'gen'
				});
			else expect(s.ui.selected).toBe('');
		}
	);

	test('an explicitly priced retry creates exactly one fresh attempt and leaves any new warning for review', async () => {
		const run = vi.fn(async () => ({
			...clean,
			qa: { ...clean.qa, warnings: ['G12 walk/south/0: footwear differs'] }
		}));
		const accept = routeMock(run),
			manifest = fixtureManifest();
		mocks.load.mockResolvedValue({ rec: { id: 'project', manifest } });
		const s = await import('../../src/studio/state.svelte.ts'),
			{ app } = await import('../../src/lib/app.svelte.ts');
		s.doc.id = 'project';
		s.store.project = { manifest, images: new Map() };
		await s.startItem({ name: 'New helm', slot: 'head', prompt: 'a new helm' });
		await vi.waitFor(() => expect(s.gens[0]?.phase).toBe('review'));
		const original = s.gens[0];
		app.key = 'synthetic-retry-key';
		s.retryGen(original, 10);
		await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
		await vi.waitFor(() => expect(s.gens[0]?.phase).toBe('review'));
		expect(s.gens.map((g) => g.draft.spec.id)).toEqual(['helm1']);
		expect(accept).not.toHaveBeenCalled();
	});

	test('a retry carrying a measured key starts a fresh attempt with that key', async () => {
		// 2026-11-07 review: the consent check compared inputs exactly, so adding the measured key refused every such retry.
		const run = vi.fn(async () => ({
			...clean,
			qa: { ...clean.qa, warnings: ['G12 walk/south/0: footwear differs'] },
			retryKey: 'magenta' as const
		}));
		routeMock(run);
		const manifest = fixtureManifest();
		mocks.load.mockResolvedValue({ rec: { id: 'project', manifest } });
		const s = await import('../../src/studio/state.svelte.ts'),
			{ app } = await import('../../src/lib/app.svelte.ts');
		s.doc.id = 'project';
		s.store.project = { manifest, images: new Map() };
		await s.startItem({ name: 'New helm', slot: 'head', prompt: 'a new helm' });
		await vi.waitFor(() => expect(s.gens[0]?.phase).toBe('review'));
		const original = s.gens[0];
		app.key = 'synthetic-retry-key';
		s.retryGen(original, 10, 'magenta');
		await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
		expect(s.gens.map((g) => g.input.key)).toEqual(['magenta']);
	});

	test.each(['target', 'price', 'rig', 'input', 'draft'] as const)(
		'a deferred retry refuses changed %s without discarding the reviewed item',
		async (changed) => {
			let price = 10;
			const run = vi.fn(async () => ({
				...clean,
				qa: { ...clean.qa, warnings: ['G12 walk/south/0: footwear differs'] }
			}));
			const accept = routeMock(run, () => price),
				manifest = fixtureManifest();
			mocks.load.mockResolvedValue({ rec: { id: 'project', manifest } });
			const s = await import('../../src/studio/state.svelte.ts');
			s.doc.id = 'project';
			s.store.project = { manifest, images: new Map() };
			await s.startItem({ name: 'New helm', slot: 'head', prompt: 'a new helm' });
			await vi.waitFor(() => expect(s.gens[0]?.phase).toBe('review'));
			const { app } = await import('../../src/lib/app.svelte.ts');
			app.key = '';
			await vi.waitFor(() =>
				expect(s.ui.toasts.at(-1)?.text).toEqual(
					message('state.nameHasIssuesToReviewNoPaid', { name: 'New helm' })
				)
			);
			const original = s.gens[0];
			s.retryGen(original, 10);
			expect(s.ui.sheet).toBe('connect');
			if (changed === 'target') s.doc.id = 'other-project';
			if (changed === 'price') price = 20;
			if (changed === 'rig') manifest.rig.baseHash = 'changed-body';
			if (changed === 'input') original.input.prompt = 'different hat';
			if (changed === 'draft') original.draft.log.push('Artwork changed in another tab');
			s.connected();
			await vi.waitFor(() =>
				expect(s.ui.toasts.at(-1)?.text).toEqual(
					message(
						changed === 'price'
							? 'state.theAttemptPriceChangedReviewTheCurrent'
							: 'state.thisCharacterOrItemChangedReopenIt'
					)
				)
			);
			expect(run).toHaveBeenCalledOnce();
			expect(accept).not.toHaveBeenCalled();
			expect(s.gens).toEqual([original]);
			expect(original.phase).toBe('review');
		}
	);

	test.each([false, true])(
		'a follower retry revalidates rehydrated draft content after handoff (changed: %s)',
		async (changed) => {
			const run = vi.fn(async () => ({
				...clean,
				qa: { ...clean.qa, warnings: ['G12 walk/south/0: footwear differs'] }
			}));
			const accept = routeMock(run),
				manifest = fixtureManifest();
			const saved = { ...draftGen('helm0', 'project', 'failed'), requestText: 3 };
			mocks.get.mockImplementation(async (_store, key) =>
				key === 'studio-drafts' ? { gens: [structuredClone(saved)] } : undefined
			);
			mocks.load.mockResolvedValue({ rec: { id: 'project', manifest } });
			const s = await import('../../src/studio/state.svelte.ts');
			const { app } = await import('../../src/lib/app.svelte.ts');
			const { queue } = (await import('../../src/lib/pixellab/queue.ts')) as unknown as {
				queue: { role: string };
			};
			queue.role = 'follower';
			app.key = 'synthetic-retry-key';
			try {
				s.doc.id = 'project';
				s.store.project = { manifest, images: new Map() };
				await s.loadGens();
				const original = s.gens[0];
				s.retryGen(original, 10);
				expect(s.ui.waitingForTab).toBe(true);
				if (changed) (saved.draft.log as string[]).push('The saved artwork changed');
				queue.role = 'leader';
				mocks.subscribe.mock.calls.at(-1)![0]({ role: 'leader' });
				if (changed) {
					await vi.waitFor(() =>
						expect(s.ui.toasts.at(-1)?.text).toEqual(
							message('state.thisCharacterOrItemChangedReopenIt')
						)
					);
					expect(run).not.toHaveBeenCalled();
					expect(s.gens[0]).not.toBe(original);
					expect(s.gens[0].draft.log).toEqual(saved.draft.log);
				} else {
					await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
					await vi.waitFor(() => expect(s.gens[0]?.phase).toBe('review'));
					expect(s.gens.map((g) => g.draft.spec.id)).toEqual(['helm1']);
				}
				expect(accept).not.toHaveBeenCalled();
			} finally {
				queue.role = 'leader';
			}
		}
	);

	test('a worn draft that fails comes off, so the item under it shows again', async () => {
		const done = pending<null>();
		routeMock(() => done.promise);
		mocks.load.mockResolvedValue({ rec: { id: 'project', manifest: fixtureManifest() } });
		const s = await import('../../src/studio/state.svelte.ts');
		s.doc.id = 'project';
		s.doc.items = { body: 'base', head: 'hat_wizard' };
		await s.startItem({ name: 'New helm', slot: 'head', prompt: 'a new helm' });
		s.wearDraft('helm0');
		expect(s.doc.drafts).toEqual({ head: 'helm0' });
		done.resolve(null);
		await vi.waitFor(() => expect(s.gens[0].phase).toBe('failed'));
		expect(s.doc.drafts).toEqual({});
		expect(s.doc.items.head).toBe('hat_wizard');
	});

	test('a draft discarded while it runs keeps no late preview and never saves itself', async () => {
		const done = pending<typeof clean>();
		let hooks: { result?: (r: unknown) => void } | undefined;
		const accept = routeMock((_d, _ctx, h) => {
			hooks = h;
			return done.promise;
		});
		mocks.load.mockResolvedValue({ rec: { id: 'project', manifest: fixtureManifest() } });
		const s = await import('../../src/studio/state.svelte.ts');
		s.doc.id = 'project';
		await s.startItem({ name: 'New helm', slot: 'head', prompt: 'a new helm' });
		await vi.waitFor(() => expect(hooks).toBeDefined());
		expect(await s.discardGen(s.gens[0])).toBe(true);
		hooks!.result!(clean); // a preview that lands after the discard
		done.resolve(clean);
		await new Promise((r) => setTimeout(r, 50));
		expect(s.store.results).toEqual({});
		expect(accept).not.toHaveBeenCalled();
	});

	test('a draft saving itself never cancels the open of another character', async () => {
		const done = pending<typeof clean>(),
			other = pending<unknown>(),
			accept = routeMock(() => done.promise);
		const opened = () => ({
			project: { manifest: fixtureManifest(), images: new Map() },
			current: { items: { body: 'base' }, variants: {} }
		});
		mocks.load.mockResolvedValue({ rec: { id: 'project', manifest: fixtureManifest() } });
		mocks.source.mockImplementation(async (id: string) =>
			id === 'other' ? other.promise : opened()
		);
		const s = await import('../../src/studio/state.svelte.ts');
		s.store.project = { manifest: fixtureManifest(), images: new Map() };
		s.doc.id = 'project';
		s.doc.items = { body: 'base' };
		await s.startItem({ name: 'New helm', slot: 'head', prompt: 'a new helm' });
		const opening = s.openProject('other'); // the user picks another character while the draft finishes
		done.resolve(clean);
		await vi.waitFor(() =>
			expect(s.ui.toasts.at(-1)?.text).toEqual(message('state.nameSaved', { name: 'New helm' }))
		);
		expect(accept).toHaveBeenCalledOnce();
		other.resolve(opened());
		await opening;
		expect(s.doc.id).toBe('other');
	});

	const opened = () => ({
		project: { manifest: walkOnlyManifest(), images: new Map() },
		current: { items: { body: 'base' }, variants: {} }
	});
	const finished = { id: 'cross-punch', action: 'cross-punch', frames: 4, items: [], seed: 1 }; // a move the fixture has, so the view could switch to it
	test.each(['move', 'item poses', 'setup'] as const)(
		'a %s finishing never cancels the open of another character',
		async (kind) => {
			routeMock(async () => null); // only for the mocked base split
			const other = pending<unknown>();
			mocks.source.mockImplementation(async (id: string) =>
				id === 'other' ? other.promise : opened()
			);
			mocks.move.mockResolvedValue({ warnings: [] });
			mocks.setup.mockResolvedValue(undefined);
			const s = await import('../../src/studio/state.svelte.ts');
			s.store.project = { manifest: fixtureManifest(), images: new Map() };
			s.doc.id = 'project';
			s.doc.items = { body: 'base' };
			s.ui.anim = 'walk';
			const opening = s.openProject('other'); // the user picks another character while the work finishes
			if (kind === 'setup')
				await s.startSetup({
					projectId: 'project',
					baseHash: 'sha256:' + 'a'.repeat(64),
					restAnim: 'idle',
					looks: 'body',
					seed: 1
				});
			else
				await s.startMove('project', {
					...finished,
					...(kind === 'item poses' ? { itemsOnly: true } : {})
				});
			other.resolve(opened());
			await opening;
			expect(s.doc.id).toBe('other');
			expect(mocks.source.mock.calls.map((call) => call[0])).toEqual(['other']);
			expect(s.ui.anim).toBe('walk');
		}
	);

	test('a character picked while a finished move reloads its own keeps the move from switching the view', async () => {
		routeMock(async () => null); // only for the mocked base split
		const reload = pending<unknown>();
		mocks.source.mockImplementation(async (id: string) =>
			id === 'project' ? reload.promise : opened()
		);
		mocks.move.mockResolvedValue({ warnings: [] });
		const s = await import('../../src/studio/state.svelte.ts');
		s.store.project = { manifest: fixtureManifest(), images: new Map() };
		s.doc.id = 'project';
		s.doc.items = { body: 'base' };
		s.ui.anim = 'walk';
		const run = s.startMove('project', finished);
		await vi.waitFor(() => expect(mocks.source).toHaveBeenCalledOnce());
		const opening = s.openProject('other');
		reload.resolve(opened());
		await run;
		await opening;
		expect(s.doc.id).toBe('other');
		expect(s.ui.anim).toBe('walk');
	});

	test('a character opens on its standing move, where what it wears is shown', async () => {
		routeMock(async () => null); // only for the mocked base split
		const standing = opened();
		standing.project.manifest.rig.animations.push({
			id: 'default',
			cells: 1,
			loop: true,
			frames: [{ cell: 0, ms: 100 }]
		});
		mocks.source.mockImplementation(async (id: string) =>
			id === 'standing' ? standing : opened()
		);
		const s = await import('../../src/studio/state.svelte.ts');
		await s.openProject('standing');
		expect(s.ui.anim).toBe('default');
		// Reopening the same character keeps the move being looked at.
		s.ui.anim = 'walk';
		await s.openProject('standing');
		expect(s.ui.anim).toBe('walk');
		// Another character starts standing again, whatever move the last one showed: one without Default opens on Walk.
		mocks.source.mockImplementation(async () => standing);
		await s.openProject('standing-too');
		expect(s.ui.anim).toBe('default');
		mocks.source.mockImplementation(async () => opened());
		s.ui.anim = 'cross-punch';
		await s.openProject('other');
		expect(s.ui.anim).toBe('walk');
	});

	test('an edit made while the open character reloads in place is kept', async () => {
		routeMock(async () => null); // only for the mocked base split
		const first = pending<unknown>(),
			stored = fixtureManifest();
		mocks.source
			.mockReturnValueOnce(first.promise)
			.mockImplementationOnce(async () => ({ project: { manifest: stored, images: new Map() } }));
		const s = await import('../../src/studio/state.svelte.ts');
		s.store.project = { manifest: fixtureManifest(), images: new Map() };
		s.doc.id = 'fixture:s2';
		s.doc.items = { body: 'base' };
		const reload = s.openProject('fixture:s2', { quiet: true }); // e.g. a draft saved itself
		await vi.waitFor(() => expect(mocks.source).toHaveBeenCalledOnce());
		s.savePreset('Made during the reload'); // after the read: storage has it once saved, the copy being read does not
		stored.presets = structuredClone(s.store.project.manifest.presets);
		first.resolve({ project: { manifest: fixtureManifest(), images: new Map() } });
		await reload;
		expect(s.store.project.manifest.presets.map((p: { name: string }) => p.name)).toContain(
			'Made during the reload'
		);
	});

	test('a rename broadcast during a character switch prevents opening stale export metadata', async () => {
		routeMock(async () => null);
		vi.stubGlobal('addEventListener', vi.fn());
		vi.stubGlobal('removeEventListener', vi.fn());
		vi.stubGlobal('document', {
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
			documentElement: { dataset: {}, style: {} }
		});
		const channel = { onmessage: (_event: MessageEvent) => {}, close: vi.fn() };
		vi.stubGlobal(
			'BroadcastChannel',
			vi.fn(function () {
				return channel;
			})
		);
		const first = pending<unknown>();
		const stale = opened();
		const latest = opened();
		latest.project.manifest.name = 'Renamed while opening';
		latest.project.manifest.exportId = 'new_character_id';
		mocks.source.mockReturnValueOnce(first.promise).mockResolvedValueOnce(latest);
		const s = await import('../../src/studio/state.svelte.ts');
		const dispose = s.initUi();
		try {
			s.doc.id = 'previous';
			const opening = s.openProject('next');
			await vi.waitFor(() => expect(mocks.source).toHaveBeenCalledOnce());
			channel.onmessage(new MessageEvent('message', { data: { projectId: 'next' } }));
			first.resolve(stale);
			await opening;
			expect(s.doc.id).toBe('next');
			expect(s.store.project?.manifest).toMatchObject({
				name: 'Renamed while opening',
				exportId: 'new_character_id'
			});
		} finally {
			dispose();
		}
	});

	test('Cloud Sync invalidates a stale read of the character that is opening', async () => {
		routeMock(async () => null);
		const first = pending<unknown>();
		const stale = opened();
		const latest = opened();
		latest.project.manifest.name = 'Renamed on the phone';
		mocks.source.mockReturnValueOnce(first.promise).mockResolvedValueOnce(latest);
		const s = await import('../../src/studio/state.svelte.ts');
		const { studioHooks } = await import('../../src/lib/sync/connection.ts');
		s.doc.id = 'previous';
		const opening = s.openProject('next');
		await vi.waitFor(() => expect(mocks.source).toHaveBeenCalledOnce());
		studioHooks.applied(['next']);
		first.resolve(stale);
		await opening;
		expect(s.doc.id).toBe('next');
		expect(s.store.project?.manifest.name).toBe('Renamed on the phone');
	});

	test('a background item save invalidates a stale character read without canceling the switch', async () => {
		const first = pending<unknown>();
		const stale = opened();
		const latest = opened();
		latest.project.manifest.items.push({
			...latest.project.manifest.items[0],
			id: 'shop-hat',
			slot: 'head',
			name: 'Shop hat'
		});
		mocks.source.mockReturnValueOnce(first.promise).mockResolvedValueOnce(latest);
		const s = await import('../../src/studio/state.svelte.ts');
		s.doc.id = 'previous';
		const opening = s.openProject('next');
		await vi.waitFor(() => expect(mocks.source).toHaveBeenCalledOnce());
		await s.syncStoredProject('next');
		first.resolve(stale);
		await opening;
		expect(s.doc.id).toBe('next');
		expect(s.store.project?.manifest.items).toContainEqual(
			expect.objectContaining({ id: 'shop-hat' })
		);
	});

	test('an unreadable record after another tab changed this character keeps it open and says so', async () => {
		routeMock(async () => null);
		vi.stubGlobal('addEventListener', vi.fn());
		vi.stubGlobal('removeEventListener', vi.fn());
		vi.stubGlobal('document', {
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
			documentElement: { dataset: {}, style: {} }
		});
		const channel = { onmessage: (_event: MessageEvent) => {}, close: vi.fn() };
		vi.stubGlobal(
			'BroadcastChannel',
			vi.fn(function () {
				return channel;
			})
		);
		const s = await import('../../src/studio/state.svelte.ts');
		const dispose = s.initUi();
		try {
			s.doc.id = 'rig-open';
			const reads = mocks.source.mock.calls.length;
			mocks.get.mockImplementation(async (_store, key) => {
				if (key === 'rig-open') throw new Error('IndexedDB unavailable');
			});
			channel.onmessage(
				new MessageEvent('message', { data: { libraryChanged: true, projectId: 'rig-open' } })
			);
			await vi.waitFor(() =>
				expect(s.ui.toasts.at(-1)?.text).toMatchObject({ key: 'state.characterRereadFailed' })
			);
			expect(s.doc.id).toBe('rig-open');
			expect(mocks.source).toHaveBeenCalledTimes(reads); // nothing else was opened
		} finally {
			dispose();
		}
	});

	test('a demo whose saved outfits could not be read opens with defaults and never saves over them', async () => {
		routeMock(async () => null); // only for the mocked base split
		mocks.source.mockResolvedValue({ ...opened(), current: undefined, dressUnread: true });
		const s = await import('../../src/studio/state.svelte.ts');
		await s.openProject('fixture:s2');
		expect(s.doc.id).toBe('fixture:s2');
		expect(s.ui.toasts.at(-1)?.text).toMatchObject({ key: 'state.demoOutfitsUnread' });
		const onSaved = vi.fn();
		await expect(s.savePreset('Unavailable save', onSaved)).resolves.toBe(false);
		expect(onSaved).not.toHaveBeenCalled();
		s.setVariant('any-material', 'azure');
		await s.flushSave();
		const dressWrites = [...mocks.put.mock.calls, ...mocks.update.mock.calls].filter(
			([, key]) => key === 'dress-fixture:s2'
		);
		expect(dressWrites).toEqual([]);
	});
});

test('Recently deleted keeps its last list and says so when a read fails', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	const entry = { id: 'kept-entry' } as unknown as (typeof s.deleted.entries)[number];
	s.deleted.entries = [entry];
	mocks.all.mockRejectedValueOnce(new Error('IndexedDB unavailable'));
	await s.refreshRecentlyDeleted();
	expect(s.deleted.entries).toEqual([entry]);
	expect(s.deleted.loadFailed).toBe(true);
	mocks.all.mockResolvedValueOnce([]);
	await s.refreshRecentlyDeleted();
	expect(s.deleted.loadFailed).toBe(false);
});

test('a worn draft saved or discarded in another tab comes off when the drafts are read', async () => {
	mocks.get.mockImplementation(async (_store, key) =>
		key === 'studio-drafts' ? { gens: [] } : undefined
	);
	const s = await import('../../src/studio/state.svelte.ts');
	s.doc.drafts = { head: 'saved_elsewhere' };
	await s.loadGens();
	expect(s.doc.drafts).toEqual({});
});

test('notifications preserve description-only calls, optional titles and persistent errors', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	vi.useFakeTimers();
	try {
		s.toast('Preview details', { title: 'Preview', tone: 'warning', duration: 0 });
		vi.advanceTimersByTime(60_000);
		expect(s.ui.toasts.at(-1)?.text).toBe('Preview details');
		expect(s.ui.toasts.at(-1)?.title).toBe('Preview');
		s.toast('Saved changes');
		expect(s.ui.toasts.at(-1)?.title).toBe('');
		expect(s.ui.toasts.at(-1)?.tone).toBe('info');
		vi.advanceTimersByTime(3999);
		expect(s.ui.toasts.at(-1)?.text).toBe('Saved changes');
		vi.advanceTimersByTime(1);
		expect(s.ui.toasts.map(({ text }) => text)).toEqual(['Preview details']);
		dismissNewest(s);
		s.toast('Check your connection.', { tone: 'warning' });
		vi.advanceTimersByTime(7999);
		expect(s.ui.toasts.at(-1)?.text).toBe('Check your connection.');
		vi.advanceTimersByTime(1);
		expect(s.ui.toasts).toEqual([]);
		s.toast('Could not save', { tone: 'danger' });
		vi.advanceTimersByTime(60_000);
		expect(s.ui.toasts.at(-1)?.text).toBe('Could not save');
		dismissNewest(s);
		s.toast('Legacy duration', 8000);
		vi.advanceTimersByTime(7999);
		expect(s.ui.toasts.at(-1)?.text).toBe('Legacy duration');
		vi.advanceTimersByTime(1);
		expect(s.ui.toasts).toEqual([]);
	} finally {
		s.ui.toasts.forEach(({ id }) => s.dismissToast(id));
		vi.useRealTimers();
	}
});

test('a notice replaces only its own kind: errors, choices such as Undo, and messages in passing', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	const shown = () => s.ui.toasts.map(({ text }) => text);
	vi.useFakeTimers();
	try {
		const undo = { action: () => {}, duration: 10_000 };
		s.toast('Item removed', undo);
		s.toast('Preparing export', { pending: true });
		expect(shown()).toEqual(['Item removed', 'Preparing export']);
		// The result ends the pending step, and an error leaves what the person can still undo.
		s.toast('Could not export', { tone: 'danger' });
		expect(shown()).toEqual(['Item removed', 'Could not export']);
		s.toast('Walk added', { tone: 'success' });
		s.toast('Walk saved', { tone: 'success' });
		expect(shown()).toEqual(['Item removed', 'Could not export', 'Walk saved']);
		// The newest Undo takes the place of the one before it, so nothing moves under the pointer.
		s.toast('Outfit removed', undo);
		expect(shown()).toEqual(['Outfit removed', 'Could not export']);
		vi.advanceTimersByTime(10_000);
		expect(shown()).toEqual(['Could not export']);
	} finally {
		s.ui.toasts.forEach(({ id }) => s.dismissToast(id));
		vi.useRealTimers();
	}
});

test('an unresolved error outranks a reportable warning, whose timer and pauses it keeps', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	vi.useFakeTimers();
	try {
		s.toast('Could not save', { title: 'Storage unavailable', tone: 'danger', duration: 8000 });
		vi.advanceTimersByTime(1000);
		s.pauseToasts('focus');
		const original = [...s.ui.toasts];
		expect(s.toast('Unknown direction', { tone: 'warning', report: true })).toBe(false);
		expect(s.ui.toasts).toEqual(original);
		vi.advanceTimersByTime(60_000);
		expect(s.ui.toasts.at(-1)?.text).toBe('Could not save');
		s.resumeToasts('focus');
		vi.advanceTimersByTime(6999);
		expect(s.ui.toasts.at(-1)?.text).toBe('Could not save');
		vi.advanceTimersByTime(1);
		expect(s.ui.toasts).toEqual([]);
		s.toast('Could not export', { tone: 'danger' });
		s.toast('Could not import', { tone: 'danger' });
		expect(s.ui.toasts.map(({ text }) => text)).toEqual(['Could not import']);
		dismissNewest(s);
		expect(s.toast('Deferred warning', { tone: 'warning', report: true })).not.toBe(false);
		expect(s.ui.toasts.at(-1)?.text).toBe('Deferred warning');
	} finally {
		s.ui.toasts.forEach(({ id }) => s.dismissToast(id));
		vi.useRealTimers();
	}
});

test('toast activation runs its optional action before dismissal, while close only dismisses', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	s.toast('Preview', { duration: 0 });
	await activateNewest(s);
	expect(s.ui.toasts).toEqual([]);
	const action = vi.fn(() => expect(s.ui.toasts.at(-1)?.text).toBe('Open Activity'));
	s.toast('Open Activity', { action, duration: 0 });
	await activateNewest(s);
	expect(action).toHaveBeenCalledOnce();
	expect(s.ui.toasts).toEqual([]);
	s.toast('Close without acting', { action, duration: 0 });
	dismissNewest(s);
	expect(action).toHaveBeenCalledOnce();
	s.toast('No stale action', { duration: 0 });
	await activateNewest(s);
	expect(action).toHaveBeenCalledOnce();
});

test.each([false, true])(
	'toast activation dismisses and surfaces an action failure (async: %s)',
	async (asynchronous) => {
		const s = await import('../../src/studio/state.svelte.ts');
		const error = new Error('Primary action failed');
		s.toast('Try action', {
			duration: 0,
			action: () => {
				if (asynchronous) return Promise.reject(error);
				throw error;
			}
		});
		await expect(activateNewest(s)).rejects.toBe(error);
		expect(s.ui.toasts).toEqual([]);
	}
);

test('async toast activation runs once, pauses expiry and preserves newer notifications', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	vi.useFakeTimers();
	try {
		const work = pending<void>(),
			action = vi.fn(() => work.promise);
		s.toast('Working', { action });
		const activating = activateNewest(s);
		await activateNewest(s);
		s.pauseToasts('pointer');
		s.resumeToasts('pointer');
		vi.advanceTimersByTime(60_000);
		expect(s.ui.toasts.at(-1)?.text).toBe('Working');
		expect(action).toHaveBeenCalledOnce();
		dismissNewest(s);
		s.toast('New message');
		work.resolve();
		await activating;
		expect(s.ui.toasts.at(-1)?.text).toBe('New message');
		vi.advanceTimersByTime(4000);
		expect(s.ui.toasts).toEqual([]);
		s.toast('Create a confirmation', {
			action: () => {
				s.toast('Action completed');
			}
		});
		await activateNewest(s);
		expect(s.ui.toasts.at(-1)?.text).toBe('Action completed');
	} finally {
		s.ui.toasts.forEach(({ id }) => s.dismissToast(id));
		vi.useRealTimers();
	}
});

test.each(['artwork', 'price', 'unchanged'] as const)(
	'delayed item frame work rechecks reviewed %s before running',
	async (change) => {
		const s = await import('../../src/studio/state.svelte.ts');
		const { app } = await import('../../src/lib/app.svelte.ts');
		const reviewed = { gens: 10, artwork: 'original target' };
		const spec: MoveSpec = {
			id: 'walk',
			frames: 3,
			items: ['robe'],
			dirs: ['south'],
			itemMethod: 'grid',
			itemsOnly: true,
			seed: 1,
			itemReview: reviewed
		};
		mocks.load.mockResolvedValue({ rec: { manifest: {} } });
		mocks.moveReview.mockReturnValue({
			...spec,
			itemReview: {
				...reviewed,
				...(change === 'artwork'
					? { artwork: 'changed target' }
					: change === 'price'
						? { gens: 15 }
						: {})
			}
		});
		mocks.move.mockImplementation(async (_projectId, spec, _progress, onReviewed) => {
			delete spec.itemReview;
			await onReviewed?.();
			return { warnings: [] };
		});
		app.key = '';
		s.withKey(() => {
			void s.queueMoves('project', [spec]);
		});
		expect(mocks.move).not.toHaveBeenCalled();
		app.key = 'synthetic';
		s.connected();
		if (change === 'unchanged') {
			await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledOnce());
			expect(mocks.move.mock.calls[0][1]).not.toHaveProperty('itemReview');
			await vi.waitFor(() => expect(s.moving.done).toBe(true));
			expect(
				mocks.put.mock.calls
					.filter((call) => call[1] === 'studio-move' && call[2].status === 'running')
					.at(-1)![2].spec
			).not.toHaveProperty('itemReview');
		} else {
			await vi.waitFor(() =>
				expect(s.moving.error).toMatchObject({
					translation: message('create.errors.characterItemPriceChanged')
				})
			);
			await vi.waitFor(() =>
				expect(mocks.put).toHaveBeenCalledWith(
					'projects',
					'studio-move',
					expect.objectContaining({
						status: 'failed',
						error:
							'This character, item or price changed. Reopen the item and review its current estimate before generating. No paid request was made.'
					})
				)
			);
			expect(mocks.move).not.toHaveBeenCalled();
			expect(s.moving.queued).toEqual([]);
		}
	}
);

test.each([false, true])(
	'item review consumption synchronizes actual Svelte proxy reads and rollback (storage failure: %s)',
	async (fails) => {
		const runtimePath = 'svelte/internal/client',
			runtime = await import(runtimePath);
		const identity = <T>(value: T) => value;
		vi.stubGlobal(
			'$state',
			Object.assign(runtime.proxy, { raw: identity, snapshot: runtime.snapshot })
		);
		const s = await import('../../src/studio/state.svelte.ts'),
			prepared = pending<void>();
		const reviewed = { gens: 10, artwork: 'reviewed target' };
		const spec: MoveSpec = {
			id: 'walk',
			frames: 3,
			items: ['robe'],
			dirs: ['south'],
			itemsOnly: true,
			seed: 1,
			itemReview: reviewed
		};
		mocks.load.mockResolvedValue({ rec: { manifest: {} } });
		mocks.moveReview.mockReturnValue(spec);
		let writes = 0;
		mocks.put.mockImplementation(async () => {
			if (++writes === 2 && fails) throw new Error('Review persistence failed');
		});
		mocks.move.mockImplementation(async (_id, raw, _progress, consumed) => {
			await prepared.promise;
			delete raw.itemReview;
			try {
				await consumed();
			} catch (error) {
				raw.itemReview = reviewed;
				throw error;
			}
			return { warnings: [] };
		});
		const run = s.startMove('project', spec);
		await vi.waitFor(() => expect(mocks.move).toHaveBeenCalledOnce());
		expect(s.moving.spec!.itemReview).toEqual(reviewed); // Cache the proxy read just as MoveSheet does while preparing.
		prepared.resolve();
		await run;
		expect(runtime.snapshot(s.moving.spec).itemReview).toEqual(fails ? reviewed : undefined);
		expect(s.moving.done).toBe(!fails);
	}
);

test('notification timers pause for pointer and focus, and dismissal cannot pause the next message', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	vi.useFakeTimers();
	try {
		s.toast('Saved changes');
		vi.advanceTimersByTime(1000);
		s.pauseToasts('pointer');
		s.pauseToasts('focus');
		vi.advanceTimersByTime(10_000);
		s.resumeToasts('pointer');
		vi.advanceTimersByTime(10_000);
		expect(s.ui.toasts.at(-1)?.text).toBe('Saved changes');
		s.resumeToasts('focus');
		vi.advanceTimersByTime(2999);
		expect(s.ui.toasts.at(-1)?.text).toBe('Saved changes');
		vi.advanceTimersByTime(1);
		expect(s.ui.toasts).toEqual([]);
		s.toast('Dismiss me');
		s.pauseToasts('pointer');
		s.pauseToasts('focus');
		dismissNewest(s);
		s.toast('Next message');
		vi.advanceTimersByTime(4000);
		expect(s.ui.toasts).toEqual([]);
		s.toast('Hovered message');
		s.pauseToasts('pointer');
		s.toast('Replacement');
		vi.advanceTimersByTime(10_000);
		expect(s.ui.toasts.at(-1)?.text).toBe('Replacement');
		s.resumeToasts('pointer');
		vi.advanceTimersByTime(4000);
		expect(s.ui.toasts).toEqual([]);
	} finally {
		s.ui.toasts.forEach(({ id }) => s.dismissToast(id));
		vi.useRealTimers();
	}
});

test('review drafts re-checked together after a reload all keep their results', async () => {
	// 2026-11-07 live test: the results object was copied before each check awaited, so the last check to finish dropped the
	// other draft's result and its card stayed on "Checking the frames" forever.
	const gate = pending<void>(),
		seen: string[] = [];
	vi.doMock('../../src/lib/items/run.ts', async (original) => ({
		...(await original<typeof import('../../src/lib/items/run.ts')>()),
		matchItemColors: mocks.match,
		evaluateItem: async (d: { spec: { id: string } }) => {
			seen.push(d.spec.id);
			if (d.spec.id === 'slow') await gate.promise;
			return { cells: [], qa: null, g1: new Map(), preview: null };
		}
	}));
	try {
		const draft = (id: string) => ({
			draft: { spec: { id, slot: 'head', name: id }, rigId: 'project', calls: [], log: [] },
			input: { name: id, slot: 'head', prompt: id },
			phase: 'review',
			status: ''
		});
		mocks.get.mockImplementation(async (_store: string, id: string) =>
			id === 'studio-drafts' ? { gens: [draft('slow'), draft('fast')] } : undefined
		);
		mocks.load.mockResolvedValue({ rec: { id: 'project', manifest: fixtureManifest() } });
		await import('../../src/lib/items/run.ts'); // resolve the mocked pipeline once, as a loaded page would have it
		const { queue } = (await import('../../src/lib/pixellab/queue.ts')) as unknown as {
			queue: { role: string };
		};
		queue.role = 'follower'; // a follower only re-checks the drafts it mirrors
		try {
			const s = await import('../../src/studio/state.svelte.ts');
			await s.loadGens();
			// The slow check is still waiting when the other draft's result lands.
			await vi.waitFor(() => expect(Object.keys(s.store.results)).toContain('fast'));
			expect(seen).toContain('slow');
			gate.resolve();
			await vi.waitFor(() => expect(Object.keys(s.store.results).sort()).toEqual(['fast', 'slow']));
		} finally {
			queue.role = 'leader';
		}
	} finally {
		vi.doUnmock('../../src/lib/items/run.ts');
	}
});

test('showing a slot at a drop position is one undo step and preserves drawing order', async () => {
	const state = await import('../../src/studio/state.svelte.ts');
	const { shownCategories } = await import('../../src/studio/slots.ts');
	const manifest: Manifest = fixtureManifest();
	state.store.project = { manifest, images: new Map() };
	state.doc.id = 'fixture:s2';
	state.doc.items = { body: 'base' };
	state.doc.undo = [];
	const order = manifest.slots.map((slot) => ({ id: slot.id, z: slot.z }));
	expect(
		shownCategories(manifest, state.busySlots()).some((slot) => slot.key === 'underwear')
	).toBe(false);
	state.showSlotAt('underwear', 1);
	expect(shownCategories(manifest, state.busySlots())[1].key).toBe('underwear');
	expect(state.doc.undo.map((step) => step.label)).toEqual([
		message('history.show', { name: 'Underwear' })
	]);
	expect(
		manifest.slots
			.filter((slot) => order.some((before) => before.id === slot.id))
			.map((slot) => ({ id: slot.id, z: slot.z }))
	).toEqual(order);
	state.undo();
	expect(
		shownCategories(state.store.project!.manifest, state.busySlots()).some(
			(slot) => slot.key === 'underwear'
		)
	).toBe(false);
});

test('category Random switches to another item of that category in its own slot, as one named undo step', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	s.store.project = { manifest: fixtureManifest(), images: new Map() };
	s.doc.id = 'fixture:s2';
	s.doc.items = { body: 'base', head: 'helmet_steel', torso_inner: 'vest_leather' };
	s.doc.variants = { hat_wizard_1: 'azure', helmet_steel_1: 'crimson' };
	s.doc.undo = [];
	// Head holds a helmet (worn) and a wizard hat: only the hat is a choice.
	expect(s.groupRandomChoices('head').map((i) => i.id)).toEqual(['hat_wizard']);
	s.randomizeGroup('head');
	expect(mocks.playAudioCue.mock.calls).toEqual([['recolor']]);
	expect(s.doc.items).toEqual({ body: 'base', head: 'hat_wizard', torso_inner: 'vest_leather' });
	expect(s.doc.variants).toEqual({ hat_wizard_1: 'azure', helmet_steel_1: 'crimson' });
	expect(s.ui.selected).toBe('hat_wizard');
	expect(s.doc.undo.map((u) => u.label)).toEqual([message('history.randomItem', { name: 'head' })]);
	// The visible category name is used for the permanent torso_inner key.
	s.doc.items = { body: 'base' };
	s.randomizeGroup('torso_inner');
	expect(s.doc.items).toEqual({ body: 'base', torso_inner: 'vest_leather' });
	expect(s.doc.undo.at(-1)!.label).toEqual(message('history.randomItem', { name: 'body' }));
});

test('only category Random with color can re-roll the sole worn item', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	const manifest = fixtureManifest();
	manifest.materials = [
		{ id: 'cloth', owner: 'cape_red', ramp: ['#7a1f1f', '#c0392b', '#f1948a'] }
	];
	s.store.project = { manifest, images: new Map() };
	s.doc.id = 'fixture:s2';
	s.doc.items = { body: 'base', back: 'cape_red' };
	s.doc.variants = { cloth: 'crimson' };
	s.doc.undo = [];
	expect(s.groupRandomChoices('back')).toEqual([]);
	s.randomizeGroup('back');
	expect(s.doc.undo).toHaveLength(0);
	expect(s.doc.variants.cloth).toBe('crimson');
	expect(s.groupRandomChoices('back', true).map((i) => i.id)).toEqual(['cape_red']);
	s.randomizeGroup('back', true);
	expect(mocks.playAudioCue.mock.calls).toEqual([['recolor']]);
	expect(s.doc.items).toEqual({ body: 'base', back: 'cape_red' });
	expect(s.doc.variants.cloth).toBeDefined();
	expect(s.doc.variants.cloth).not.toBe('crimson');
	expect(s.doc.undo.map((u) => u.label)).toEqual([
		message('wardrobe.randomLowerItemAndColor', { lower: 'back' })
	]);
	// Without colors to change, or with no items at all, there is nothing to randomize.
	s.store.project!.manifest.materials = [];
	expect(s.groupRandomChoices('back', true)).toEqual([]);
	expect(s.groupRandomChoices('face_acc', true)).toEqual([]);
});

test('Random look keeps dyes and Random look and colors changes equipped dyes in one undo step', async () => {
	const s = await import('../../src/studio/state.svelte.ts');
	const manifest: Manifest = fixtureManifest();
	manifest.materials = [
		{ id: 'bodyColor', owner: 'base', label: 'Body', ramp: ['#303030', '#606060'], variants: {} },
		{
			id: 'hatColor',
			owner: 'hat_wizard',
			label: 'Hat',
			ramp: ['#303030', '#606060'],
			variants: {}
		}
	];
	manifest.items.find(({ id }) => id === 'base')!.materials = ['bodyColor'];
	manifest.items.find(({ id }) => id === 'hat_wizard')!.materials = ['hatColor'];
	s.store.project = { manifest, images: new Map() };
	s.doc.id = 'fixture:s2';
	s.doc.items = { body: 'base', head: 'hat_wizard' };
	s.doc.variants = { bodyColor: 'mint', hatColor: 'azure' };
	s.doc.undo = [];
	vi.spyOn(Math, 'random').mockReturnValue(0);
	s.randomize();
	expect(s.doc.items.head).toBeNull();
	expect(s.doc.variants).toEqual({ bodyColor: 'mint', hatColor: 'azure' });
	expect(mocks.playAudioCue.mock.calls).toEqual([['recolor']]);
	s.randomize(true);
	expect(s.doc.variants.bodyColor).not.toBe('mint');
	expect(s.doc.variants.hatColor).toBe('azure');
	expect(s.doc.undo.map((step) => step.label)).toEqual([
		message('common.randomLook'),
		message('wardrobe.randomLookAndColors')
	]);
});
