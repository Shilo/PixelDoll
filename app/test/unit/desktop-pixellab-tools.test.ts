import { beforeEach, expect, test, vi } from 'vitest';
import { AgentError } from '../../src/studio/automation/contract.ts';
import { standingArchive } from '../../src/lib/handmade/character.ts';
import { encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { cell, noisy } from './import-fixtures.ts';

const ID = '123e4567-e89b-42d3-a456-426614174000';
const OTHER = '223e4567-e89b-42d3-a456-426614174000';
const h = vi.hoisted(() => ({
	app: { key: 'secret-token', keyRejected: false },
	revision: 1,
	listCharacters: vi.fn(),
	listObjects: vi.fn(),
	getObject: vi.fn(),
	downloadArt: vi.fn(),
	listGallery: vi.fn(),
	readGalleryFrame: vi.fn(),
	loadProject: vi.fn(),
	addHandItem: vi.fn(),
	downloadCharacter: vi.fn(),
	downloadEquipment: vi.fn(),
	readCharacterZip: vi.fn(),
	saveImportedCharacter: vi.fn(),
	linkPixelLabCharacter: vi.fn(),
	readCharacterForExport: vi.fn(),
	openProject: vi.fn(),
	openingProjectId: vi.fn(),
	blocked: '' as unknown,
	doc: { id: 'rig-a' }
}));

vi.mock('../../src/lib/app.svelte.ts', () => ({ app: h.app, getKeyRevision: () => h.revision }));
vi.mock('../../src/lib/i18n.ts', () => ({ displayMessage: String }));
vi.mock('../../src/studio/wardrobeVisibility.svelte.ts', () => ({
	sharedItemsHidden: () => false
}));
vi.mock('../../src/lib/pixellab/client.ts', () => ({
	ApiError: class extends Error {
		constructor(readonly status: number) {
			super('x');
		}
	}
}));
vi.mock('../../src/lib/pixellab/library.ts', async () => ({
	...(await vi.importActual<object>('../../src/lib/pixellab/library.ts')),
	listCharacters: h.listCharacters,
	listObjects: h.listObjects,
	getObject: h.getObject,
	downloadArt: h.downloadArt,
	downloadCharacter: h.downloadCharacter,
	downloadEquipment: h.downloadEquipment
}));
vi.mock('../../src/lib/pixellab/gallery.ts', () => ({
	listGallery: h.listGallery,
	readGalleryFrame: h.readGalleryFrame
}));
vi.mock('../../src/lib/store/project.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/store/project.ts')>()),
	loadProject: h.loadProject
}));
vi.mock('../../src/lib/store/import.ts', () => ({
	CharacterImportError: class extends Error {},
	readCharacterZip: h.readCharacterZip,
	saveImportedCharacter: h.saveImportedCharacter
}));
vi.mock('../../src/studio/pixelLabCharacterLink.ts', () => ({
	linkPixelLabCharacter: h.linkPixelLabCharacter
}));
vi.mock('../../src/studio/automation/activity.ts', () => ({ ready: async () => {} }));
vi.mock('../../src/studio/automation/freeTools.ts', () => ({ listed: async () => {} }));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	addHandItem: h.addHandItem,
	doc: h.doc,
	flushSave: async () => {},
	isDemo: () => false,
	duringCharacterEdit: (write: () => Promise<unknown>) => write(),
	openProject: h.openProject,
	openingProjectId: h.openingProjectId,
	pixelLabLinkBlocked: () => h.blocked,
	readCharacterForExport: h.readCharacterForExport,
	refreshProjects: async () => true,
	store: { project: null }
}));

const { pixelLabTools } = await import('../../src/studio/automation/pixelLabTools.ts');
const { sharedWardrobeTools } = await import('../../src/studio/automation/sharedWardrobeTools.ts');
const signal = () => new AbortController().signal;
const { readCharacterZip: readFixture } = await vi.importActual<
	typeof import('../../src/lib/store/import.ts')
>('../../src/lib/store/import.ts');

beforeEach(() => {
	vi.resetAllMocks();
	h.app.key = 'secret-token';
	h.app.keyRejected = false;
	h.revision = 1;
	h.blocked = '';
	h.doc.id = 'rig-a';
});

test('lists a page without prompts, preview URLs or the token', async () => {
	h.listCharacters.mockResolvedValue({
		total: 25,
		characters: [
			{
				id: ID,
				name: 'Hero',
				prompt: 'secret prompt',
				directions: 8,
				animation_count: 2,
				preview_url: 'https://x.test/a.png',
				size: { width: 64, height: 64 }
			},
			{ id: 'not-a-uuid', name: 'bad', directions: 4, animation_count: 0 }
		]
	});
	const { data } = await pixelLabTools.list_pixellab_characters({ cursor: '20' }, signal());
	expect(h.listCharacters).toHaveBeenCalledWith('secret-token', 20, expect.any(AbortSignal));
	expect(data).toMatchObject({
		total: 25,
		nextCursor: '22',
		characters: [{ id: ID, name: 'Hero', directions: 8, animationCount: 2 }]
	});
	const text = JSON.stringify(data);
	expect(text).not.toMatch(/secret|https:/);
});

test('refuses to list without a connection and when the credential changes mid-call', async () => {
	h.app.key = '';
	await expect(pixelLabTools.list_pixellab_characters({}, signal())).rejects.toMatchObject({
		code: 'needs_user'
	});
	h.app.key = 'secret-token';
	h.listCharacters.mockImplementation(async () => {
		h.revision++;
		return { total: 0, characters: [] };
	});
	await expect(pixelLabTools.list_pixellab_characters({}, signal())).rejects.toMatchObject({
		code: 'not_ready'
	});
});

test('lists only ready PixelLab objects and uses each available facing on import', async () => {
	const { project } = await readFixture(
		await standingArchive('Body', new Map([['south', cell()]]))
	);
	h.loadProject.mockResolvedValue({ rec: { manifest: project.manifest } });
	h.listObjects.mockResolvedValue({
		total: 2,
		objects: [
			{
				id: ID,
				name: 'Cap',
				status: 'completed',
				prompt: 'unshared text',
				preview_url: 'https://cdn.example/cap.png'
			},
			{ id: OTHER, name: 'Waiting', status: 'processing' }
		]
	});
	const listed = await sharedWardrobeTools.list_shared_items({ source: 'objects' }, signal());
	expect(listed.data).toMatchObject({
		entries: [{ candidateId: ID, name: 'Cap' }],
		nextCursor: null
	});
	expect(JSON.stringify(listed.data)).not.toMatch(/unshared|https|Waiting/);
	h.getObject.mockResolvedValue({
		rotation_urls: { south: 'https://cdn.example/cap.png', east: 'https://cdn.example/east.png' }
	});
	const bytes = new Uint8Array(await encodePngBytes(noisy()));
	h.downloadArt.mockResolvedValue(new File([bytes], 'south.png', { type: 'image/png' }));
	h.addHandItem.mockResolvedValue({ item: { id: 'hat', name: 'Cap' }, notes: [], worn: true });
	await expect(
		sharedWardrobeTools.keep_shared_item(
			{ characterId: 'rig-a', source: 'objects', candidateId: ID, name: 'Cap', slot: 'head' },
			signal()
		)
	).resolves.toMatchObject({
		data: { characterId: 'rig-a', itemId: 'hat', facings: ['south'], worn: true }
	});
	expect(h.downloadArt).toHaveBeenCalledExactlyOnceWith(
		'https://cdn.example/cap.png',
		'south.png',
		expect.any(AbortSignal)
	);
});

test('does not import a delayed Gallery image after reconnecting with the same key', async () => {
	const { project } = await readFixture(
		await standingArchive('Body', new Map([['south', cell()]]))
	);
	h.loadProject.mockResolvedValue({ rec: { manifest: project.manifest } });
	h.listGallery.mockResolvedValue({
		total: 3,
		images: [
			{ id: 'gallery:unrecognized-id', description: 'Skip' },
			{ id: `GALLERY:${ID}`, description: 'Cap' }
		]
	});
	const listed = await sharedWardrobeTools.list_shared_items({ source: 'gallery' }, signal());
	expect(listed.data).toMatchObject({
		entries: [{ candidateId: `gallery:${ID}`, name: 'Cap' }],
		nextCursor: '2'
	});
	h.readGalleryFrame.mockImplementationOnce(async () => {
		h.revision++;
		return new Blob();
	});
	await expect(
		sharedWardrobeTools.keep_shared_item(
			{
				characterId: 'rig-a',
				source: 'gallery',
				candidateId: `GALLERY:${ID}`,
				name: 'Cap',
				slot: 'head'
			},
			signal()
		)
	).rejects.toMatchObject({ code: 'not_ready' });
	expect(h.readGalleryFrame).toHaveBeenCalledExactlyOnceWith(
		expect.any(String),
		`gallery:${ID}`,
		expect.any(AbortSignal)
	);
	expect(h.addHandItem).not.toHaveBeenCalled();
});

test('import accepts only IDs or pixellab.ai links and saves a new character', async () => {
	await expect(
		pixelLabTools.import_pixellab_character({ pixelLabId: 'https://evil.test/' + ID }, signal())
	).rejects.toBeInstanceOf(AgentError);
	expect(h.downloadCharacter).not.toHaveBeenCalled();

	h.downloadCharacter.mockResolvedValue(new Uint8Array([1]));
	h.readCharacterZip.mockResolvedValue({
		project: {
			manifest: {
				name: 'Hero',
				rig: { directions: [{ id: 'south' }], animations: [{ id: 'walk' }] },
				items: [{ slot: 'body' }, { slot: 'hair' }]
			}
		},
		extra: { character: { id: ID, verifyStanding: true } },
		warnings: []
	});
	h.saveImportedCharacter.mockResolvedValue('rig-new');
	const { data } = await pixelLabTools.import_pixellab_character(
		{ pixelLabId: `https://www.pixellab.ai/create-character/${ID}` },
		signal()
	);
	expect(h.downloadCharacter).toHaveBeenCalledWith(ID, expect.any(AbortSignal));
	expect(h.readCharacterZip).toHaveBeenCalledWith(
		expect.any(Uint8Array),
		ID,
		'all',
		{ exclude: [] },
		expect.any(Function)
	);
	const saved = h.saveImportedCharacter.mock.calls[0][0];
	expect(saved.extra.character).toEqual({ id: ID });
	expect(data).toMatchObject({ characterId: 'rig-new', opened: false, items: 1 });
});

test('import stops when canceled before saving', async () => {
	const controller = new AbortController();
	h.downloadCharacter.mockImplementation(async () => {
		controller.abort();
		return new Uint8Array();
	});
	await expect(
		pixelLabTools.import_pixellab_character({ pixelLabId: ID }, controller.signal)
	).rejects.toMatchObject({ code: 'canceled' });
	expect(h.saveImportedCharacter).not.toHaveBeenCalled();
});

test('link verifies through the shared link and never overwrites another link silently', async () => {
	h.readCharacterForExport.mockResolvedValue({
		project: { manifest: {} },
		record: { character: { id: OTHER } }
	});
	await expect(
		pixelLabTools.link_pixellab_character({ characterId: 'rig-b', pixelLabId: ID }, signal())
	).rejects.toMatchObject({ code: 'invalid' });
	expect(h.linkPixelLabCharacter).not.toHaveBeenCalled();

	await expect(
		pixelLabTools.link_pixellab_character({ characterId: 'fixture:s2', pixelLabId: ID }, signal())
	).rejects.toBeInstanceOf(AgentError);

	const { data } = await pixelLabTools.link_pixellab_character(
		{ characterId: 'rig-b', pixelLabId: ID, replace: true },
		signal()
	);
	expect(h.linkPixelLabCharacter).toHaveBeenCalledWith(
		'rig-b',
		expect.anything(),
		ID,
		expect.objectContaining({ expectedId: OTHER })
	);
	expect(data).toMatchObject({ linked: true, replaced: true });
	expect(h.openProject).not.toHaveBeenCalled();
});

test('link of the open character reloads it and an unchanged link makes no request', async () => {
	h.readCharacterForExport.mockResolvedValue({ project: {}, record: {} });
	h.doc.id = 'rig-a';
	await pixelLabTools.link_pixellab_character({ characterId: 'rig-a', pixelLabId: ID }, signal());
	expect(h.openProject).toHaveBeenCalledWith('rig-a', { quiet: true });

	h.readCharacterForExport.mockResolvedValue({ project: {}, record: { character: { id: ID } } });
	h.linkPixelLabCharacter.mockClear();
	await expect(
		pixelLabTools.link_pixellab_character({ characterId: 'rig-a', pixelLabId: ID }, signal())
	).resolves.toMatchObject({ data: { unchanged: true } });
	expect(h.linkPixelLabCharacter).not.toHaveBeenCalled();
});

const THIRD = '323e4567-e89b-42d3-a456-426614174000';
const states = [
	{ id: ID, name: 'Hero', animations: 2 },
	{ id: OTHER, name: 'Armored', animations: 1, poseCompatible: true },
	{ id: THIRD, name: 'Caped', animations: 0, poseCompatible: true }
];
/** A PixelLab ZIP read that layers the equipment of every State it lists, as readCharacterZip does. */
function pixelLabRead() {
	h.downloadCharacter.mockResolvedValue(new Uint8Array([1]));
	h.readCharacterZip.mockImplementation(
		async (
			_bytes: Uint8Array,
			stateId: string,
			_moves: unknown,
			_poses: unknown,
			equipment?: (ids: string[]) => Promise<Map<string, Uint8Array>>
		) => {
			const found = equipment ? await equipment([ID, OTHER, THIRD]) : new Map();
			return {
				project: {
					manifest: {
						name: 'Hero',
						rig: { directions: [{ id: 'south' }], animations: [] },
						items: [{ slot: 'body' }, ...[...found.keys()].map(() => ({ slot: 'hair' }))]
					}
				},
				extra: { character: { id: ID } },
				warnings: [],
				states,
				stateId
			};
		}
	);
}

test('import takes State choices and brings only the chosen States’ items; a dry run saves nothing', async () => {
	pixelLabRead();
	h.downloadEquipment.mockResolvedValue(new Uint8Array([2]));
	const { data } = await pixelLabTools.import_pixellab_character(
		{
			pixelLabId: ID,
			standingStateId: OTHER,
			moveStateIds: [OTHER],
			poseStateIds: [],
			dryRun: true
		},
		signal()
	);
	expect(h.readCharacterZip).toHaveBeenCalledWith(
		expect.any(Uint8Array),
		OTHER,
		[OTHER],
		[],
		expect.any(Function)
	);
	// Only the standing State is taken, so only its equipment is downloaded, with the account's key.
	expect(h.downloadEquipment).toHaveBeenCalledTimes(1);
	expect(h.downloadEquipment).toHaveBeenCalledWith('secret-token', OTHER, expect.any(AbortSignal));
	expect(h.saveImportedCharacter).not.toHaveBeenCalled();
	expect(data).toMatchObject({
		saved: false,
		items: 1,
		equipment: { included: true },
		states: [{ id: ID }, { id: OTHER, standing: true }, { id: THIRD }]
	});
	expect(JSON.stringify(data)).not.toContain('secret-token');
});

test('import reports States whose items were left out, and asks to connect for items', async () => {
	pixelLabRead();
	h.downloadEquipment.mockImplementation(async (_key: string, id: string) => {
		if (id === THIRD) throw new Error('equipment download failed');
		return new Uint8Array([2]);
	});
	h.saveImportedCharacter.mockResolvedValue('rig-new');
	const { data } = await pixelLabTools.import_pixellab_character({ pixelLabId: ID }, signal());
	expect(h.downloadEquipment).toHaveBeenCalledTimes(3);
	expect(data).toMatchObject({
		characterId: 'rig-new',
		items: 2,
		equipment: {
			included: true,
			leftOutStates: ['Caped'],
			reason: expect.stringContaining('equipment download failed')
		}
	});

	h.app.key = '';
	h.downloadEquipment.mockClear();
	const { data: offline } = await pixelLabTools.import_pixellab_character(
		{ pixelLabId: ID, dryRun: true },
		signal()
	);
	expect(h.downloadEquipment).not.toHaveBeenCalled();
	expect(offline).toMatchObject({ items: 0, equipment: { included: false } });
});
