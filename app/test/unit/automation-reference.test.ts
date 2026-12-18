import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import catalog from '../../src/studio/automation/catalog.json';
import {
	characterDraftWithDefaults,
	openingCreationSettings
} from '../../src/studio/creationSettings.ts';
import type { CharacterDraft } from '../../src/studio/characterConfig.ts';

const live = vi.hoisted(() => ({
	ui: { sheet: null as string | null },
	createPresentation: { id: '' },
	creates: [],
	// Which screen is up: New character opens as a creation screen, not a sheet.
	screen: 'characters' as 'characters' | 'newCharacter'
}));
const forms = vi.hoisted(() => ({
	formDrafts: {} as { character?: CharacterDraft }
}));

vi.mock('../../src/studio/state.svelte.ts', () => ({
	...live,
	ui: live.ui,
	createPresentation: live.createPresentation,
	openNewCharacter: () => (live.screen = 'newCharacter')
}));
vi.mock('../../src/studio/experience/state.svelte.ts', () => ({
	creatingCharacter: () => live.screen === 'newCharacter'
}));
vi.mock('../../src/studio/formDrafts.ts', () => forms);
vi.mock('../../src/studio/automation/activity.ts', () => ({ ready: async () => {} }));

import { prepareCharacterReference } from '../../src/studio/automation/referenceTools.ts';

const signal = new AbortController().signal;

beforeEach(() => {
	live.ui.sheet = null;
	live.createPresentation.id = '';
	live.screen = 'characters';
	forms.formDrafts.character = undefined;
});

afterEach(() => {
	vi.unstubAllGlobals();
});

test('catalog exposes a free, user-picked step with no file payload', () => {
	const tool = catalog.find(({ name }) => name === 'prepare_character_reference');
	expect(tool).toBeDefined();
	expect(tool!.inputSchema.required).toEqual(['details']);
	expect(Object.keys(tool!.inputSchema.properties ?? {})).toEqual(['details', 'name']);
	expect(tool!.annotations).toMatchObject({
		readOnlyHint: false,
		consequentialHint: false,
		destructiveHint: false
	});
	for (const key of ['path', 'url', 'bytes', 'image', 'file'])
		expect(tool!.inputSchema.properties ?? {}).not.toHaveProperty(key);
});

test('opens New character from normal defaults with the description and name', async () => {
	const fetch = vi.fn();
	vi.stubGlobal('fetch', fetch);
	const result = await prepareCharacterReference(
		{ details: ' A green elf ranger ', name: ' Rowan ' },
		signal
	);
	const opening = characterDraftWithDefaults(openingCreationSettings('characters'));
	const draft = forms.formDrafts.character!;
	expect(live.screen).toBe('newCharacter');
	expect(live.ui.sheet).toBeNull();
	expect(live.createPresentation.id).toBe('');
	expect(draft.name).toBe('Rowan');
	expect(draft.details).toBe('A green elf ranger');
	expect(draft.prompt).toContain('A green elf ranger');
	for (const key of ['model', 'body', 'frame', 'auto', 'view', 'selected', 'mirrors'] as const)
		expect(draft[key]).toEqual(opening[key]);
	expect(result.data).toMatchObject({
		ready: true,
		target: 'New character',
		name: 'Rowan',
		description: 'A green elf ranger',
		submitted: false
	});
	expect(fetch).not.toHaveBeenCalled();
});

test('refuses while a sheet is open', async () => {
	live.ui.sheet = 'settings';
	await expect(prepareCharacterReference({ details: 'A knight' }, signal)).rejects.toMatchObject({
		code: 'busy'
	});
	expect(forms.formDrafts.character).toBeUndefined();
	expect(live.ui.sheet).toBe('settings');
});

test('refuses while New character is already open, keeping its live draft', async () => {
	live.screen = 'newCharacter';
	await expect(prepareCharacterReference({ details: 'A knight' }, signal)).rejects.toMatchObject({
		code: 'busy'
	});
	expect(forms.formDrafts.character).toBeUndefined();
	expect(live.screen).toBe('newCharacter');
});

test('refuses to replace a parked New character draft', async () => {
	const parked = characterDraftWithDefaults(openingCreationSettings('characters'));
	parked.name = 'Keep me';
	forms.formDrafts.character = parked;
	await expect(prepareCharacterReference({ details: 'A knight' }, signal)).rejects.toMatchObject({
		code: 'busy'
	});
	expect(forms.formDrafts.character).toBe(parked);
	expect(parked.name).toBe('Keep me');
	expect(live.screen).toBe('characters');
});

test('rejects an empty description without opening New character', async () => {
	await expect(prepareCharacterReference({ details: '   ' }, signal)).rejects.toThrow(
		'Describe the character first.'
	);
	expect(forms.formDrafts.character).toBeUndefined();
	expect(live.screen).toBe('characters');
});
