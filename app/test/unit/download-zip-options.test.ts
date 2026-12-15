import { readFile } from 'node:fs/promises';
import { expect, test, vi } from 'vitest';
import { loadFixture } from '../../src/lib/compose/fixture.ts';
import { buildExport } from '../../src/lib/export/build.ts';
import { defaultExportSettings, readExportSettings } from '../../src/lib/store/export-settings.ts';
import { downloadCharacterZip, downloadOutfitZip } from '../../src/studio/download.svelte.ts';
import { mountPair } from '../../src/studio/experience/mountExport.ts';
import { readCharacterForExport } from '../../src/studio/state.svelte.ts';

vi.mock('../../src/lib/export/build.ts', () => ({ buildExport: vi.fn() }));
vi.mock('../../src/lib/store/export-settings.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../src/lib/store/export-settings.ts')>()),
	readExportSettings: vi.fn()
}));
vi.mock('whisper-i18n/svelte', () => ({ t: (key: string) => key }));
vi.mock('../../src/lib/renderer.ts', () => ({ automationEnabled: () => true }));
vi.mock('../../src/studio/audio.svelte.ts', () => ({ playAudioCue: vi.fn() }));
vi.mock('../../src/studio/experience/liveViews.ts', () => ({
	exportPlayRoles: vi.fn(),
	currentLiveLayering: () => ({ waist: 2 }),
	currentLiveClips: () => ({ walk: ['walk'], attack: ['slash'], attackUp: [], attackDown: [] })
}));
// The demo rides its bundled Griffin; mount.json has its own tests, so the link resolves to nothing here.
vi.mock('../../src/studio/mountLink.svelte.ts', () => ({
	loadedMount: async () => ({ kind: 'missing' })
}));
vi.mock('../../src/studio/experience/mountExport.ts', () => ({ mountPair: vi.fn(() => null) }));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	doc: { id: '' },
	store: { projects: [] },
	readCharacterForExport: vi.fn(),
	lookOf: vi.fn(() => ({ items: {}, variants: {} }))
}));

test('applies per-ZIP overrides while preserving quick defaults and saved outfit scope', async () => {
	const dir = new URL('../../public/fixtures/s2/', import.meta.url);
	const project = await loadFixture((name) => readFile(new URL(name, dir)));
	const outfit = project.manifest.presets[0]!;
	const id = 'saved';
	const look = { items: outfit.items, variants: outfit.variants ?? {} };
	const { signal } = new AbortController();
	const deliver = vi.fn(async () => {});
	vi.mocked(readCharacterForExport).mockResolvedValue({ project, current: outfit });
	const preferences = { ...defaultExportSettings(), directionStrips: true, mirroredFrames: true };
	const initialPreferences = { ...preferences };
	vi.mocked(readExportSettings).mockResolvedValue(preferences);
	vi.mocked(buildExport).mockResolvedValue({
		kind: 'requested',
		zip: new Uint8Array([1]),
		warnings: [],
		entries: [],
		errors: []
	});

	await expect(downloadCharacterZip(id, undefined, signal, deliver)).resolves.toBe('saved');
	expect(buildExport).toHaveBeenLastCalledWith(
		project,
		expect.objectContaining({
			engine: 'generic',
			baked: false,
			includeEditable: true,
			directionStrips: undefined,
			mirroredFrames: true
		})
	);
	await expect(downloadCharacterZip(id, 'generic', signal, deliver)).resolves.toBe('saved');
	expect(buildExport).toHaveBeenLastCalledWith(
		project,
		expect.objectContaining({ directionStrips: true, mirroredFrames: true })
	);

	const zipOptions = {
		includeEditable: false,
		dressedCharacterSheets: true,
		directionStrips: false,
		mirroredFrames: false
	};
	const expectedOptions = {
		engine: 'generic',
		baked: true,
		includeEditable: false,
		directionStrips: false,
		mirroredFrames: false
	};
	await expect(downloadCharacterZip(id, 'generic', signal, deliver, zipOptions)).resolves.toBe(
		'saved'
	);
	expect(buildExport).toHaveBeenLastCalledWith(project, expect.objectContaining(expectedOptions));

	await expect(
		downloadOutfitZip(outfit.id, {
			// Wearing something else now: mount.json must follow the outfit in the ZIP.
			source: { id, project, look: { ...look, items: {} } },
			engine: 'generic',
			signal,
			deliver,
			zipOptions
		})
	).resolves.toBe('saved');
	expect(buildExport).toHaveBeenLastCalledWith(
		project,
		expect.objectContaining({ ...expectedOptions, scope: { outfitId: outfit.id } })
	);
	expect(mountPair).toHaveBeenLastCalledWith(id, project, outfit.items, { kind: 'missing' });
	expect(preferences).toEqual(initialPreferences);
});

test('play once, action layers and the RPG Maker walk apply to one ZIP without saving them', async () => {
	const dir = new URL('../../public/fixtures/s2/', import.meta.url);
	const project = await loadFixture((name) => readFile(new URL(name, dir)));
	const { signal } = new AbortController();
	const deliver = vi.fn(async () => {});
	vi.mocked(readCharacterForExport).mockResolvedValue({
		project,
		current: project.manifest.presets[0]
	});
	const preferences = { ...defaultExportSettings(), playOnce: ['jump'] };
	vi.mocked(readExportSettings).mockResolvedValue(preferences);
	vi.mocked(buildExport).mockResolvedValue({
		kind: 'requested',
		zip: new Uint8Array([1]),
		warnings: [],
		entries: [],
		errors: []
	});

	await downloadCharacterZip('saved', 'phaser', signal, deliver, {
		playOnce: ['walk', 'slash'],
		actionLayers: true,
		rpgMakerWalk: 'walk'
	});
	expect(buildExport).toHaveBeenLastCalledWith(
		project,
		expect.objectContaining({
			settings: { ...preferences, playOnce: ['slash', 'walk'] },
			rpgWalk: 'walk',
			actionLayering: { waist: 2, walk: ['walk'], attacks: ['slash'] }
		})
	);
	await downloadCharacterZip('saved', 'phaser', signal, deliver);
	expect(buildExport).toHaveBeenLastCalledWith(
		project,
		expect.objectContaining({
			settings: preferences,
			rpgWalk: undefined,
			actionLayering: undefined
		})
	);
	expect(preferences.playOnce).toEqual(['jump']);
});
