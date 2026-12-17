import { beforeEach, expect, test, vi } from 'vitest';
import {
	draftTyped,
	isNudeBase,
	newCharacterDraft,
	writeBodyType,
	writeNudeBase,
	writeTrait
} from '../../src/studio/characterConfig.ts';

const key = 'pixeldoll.studio.creatorDraft';
let stored: Map<string, string>;
/** Each call is another tab over the same storage. */
async function tab() {
	vi.resetModules();
	return import('../../src/studio/creatorDraft.ts');
}

beforeEach(() => {
	stored = new Map();
	vi.stubGlobal('localStorage', {
		getItem: (name: string) => stored.get(name) ?? null,
		setItem: (name: string, value: string) => void stored.set(name, value),
		removeItem: (name: string) => void stored.delete(name)
	});
});

test('keeps text and choices, but never the image or a pending paid Enhance', async () => {
	const { saveCreatorDraft } = await tab();
	const draft = { ...newCharacterDraft(), name: 'Rowan', body: undefined };
	saveCreatorDraft({
		...draft,
		reference: { base64: 'pixels', width: 1, height: 1 } as never,
		enhanceOnConnect: 'details'
	});
	expect(stored.get(key)).not.toContain('pixels');
	expect((await tab()).readCreatorDraft()).toEqual({ ...draft, referenceMissing: true });
});

test('a four-legged draft stays one, and going back to Humanoid still finds its choices', async () => {
	const draft = newCharacterDraft();
	writeTrait(draft, 'skin', 'Tan');
	writeNudeBase(draft, true);
	draft.humanoidChoices = writeBodyType(draft, 'four-legged');
	// Nothing typed: the body type alone is worth keeping.
	expect(draftTyped(draft)).toBe(true);
	(await tab()).saveCreatorDraft(draft);
	const restored = (await tab()).readCreatorDraft()!;
	expect(restored).toEqual(draft);
	writeBodyType(restored, 'humanoid', restored.humanoidChoices);
	expect(restored.skin).toBe('Tan');
	expect(isNudeBase(restored)).toBe(true);
});

test.each([
	'',
	'null',
	'{"name":"Rowan"}',
	JSON.stringify({ ...newCharacterDraft(), selected: ['up'] }),
	JSON.stringify({ ...newCharacterDraft(), mirrors: null }),
	JSON.stringify({ ...newCharacterDraft(), model: 'retired' }),
	JSON.stringify({ ...newCharacterDraft(), bodyType: 'winged' }),
	JSON.stringify({ ...newCharacterDraft(), humanoidChoices: { nude: true } })
])('ignores a draft it cannot show: %s', async (value) => {
	stored.set(key, value);
	expect((await tab()).readCreatorDraft()).toBeUndefined();
});

test("discarding in one tab keeps another tab's newer draft", async () => {
	const first = await tab(),
		second = await tab();
	first.saveCreatorDraft({ ...newCharacterDraft(), name: 'Old' });
	second.saveCreatorDraft({ ...newCharacterDraft(), name: 'New' });
	first.clearCreatorDraft();
	expect(second.readCreatorDraft()?.name).toBe('New');
	second.clearCreatorDraft();
	expect(second.readCreatorDraft()).toBeUndefined();
});

test('a submitted draft is cleared once its attempt is saved, but not one typed since', async () => {
	const { saveCreatorDraft, savedCreatorDraft, clearCreatorDraft, readCreatorDraft } = await tab();
	saveCreatorDraft({ ...newCharacterDraft(), name: 'Sent' });
	const sent = savedCreatorDraft();
	saveCreatorDraft({ ...newCharacterDraft(), name: 'Next' });
	clearCreatorDraft(sent);
	expect(readCreatorDraft()?.name).toBe('Next');
	clearCreatorDraft(savedCreatorDraft());
	expect(readCreatorDraft()).toBeUndefined();
});
