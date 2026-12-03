import { beforeEach, expect, test, vi } from 'vitest';
import { AgentError } from '../../src/studio/automation/contract.ts';

const ID = '123e4567-e89b-42d3-a456-426614174000';
const OTHER = '223e4567-e89b-42d3-a456-426614174000';
const h = vi.hoisted(() => ({
	app: { key: 'secret-token', keyRejected: false },
	revision: 1,
	listCharacters: vi.fn(),
	downloadCharacter: vi.fn(),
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
	downloadCharacter: h.downloadCharacter
}));
vi.mock('../../src/lib/store/import.ts', () => ({
	readCharacterZip: h.readCharacterZip,
	saveImportedCharacter: h.saveImportedCharacter
}));
vi.mock('../../src/studio/pixelLabCharacterLink.ts', () => ({
	linkPixelLabCharacter: h.linkPixelLabCharacter
}));
vi.mock('../../src/studio/automation/activity.ts', () => ({ ready: async () => {} }));
vi.mock('../../src/studio/automation/freeTools.ts', () => ({ listed: async () => {} }));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	doc: h.doc,
	duringCharacterEdit: (write: () => Promise<unknown>) => write(),
	openProject: h.openProject,
	openingProjectId: h.openingProjectId,
	pixelLabLinkBlocked: () => h.blocked,
	readCharacterForExport: h.readCharacterForExport,
	refreshProjects: async () => true,
	store: { project: null }
}));

const { pixelLabTools } = await import('../../src/studio/automation/pixelLabTools.ts');
const signal = () => new AbortController().signal;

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
	const { data } = await pixelLabTools.list_pixellab_characters({ offset: 20 }, signal());
	expect(h.listCharacters).toHaveBeenCalledWith('secret-token', 20, expect.any(AbortSignal));
	expect(data).toMatchObject({
		total: 25,
		offset: 20,
		nextOffset: 22,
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
	expect(h.readCharacterZip).toHaveBeenCalledWith(expect.any(Uint8Array), ID, 'all', {
		exclude: []
	});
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
