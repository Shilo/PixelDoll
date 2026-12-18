import { beforeEach, expect, test, vi } from 'vitest';
import {
	draftChanged,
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

test('keeps text and choices, but never the image', async () => {
	const { saveCreatorDraft } = await tab();
	const draft = { ...newCharacterDraft(), name: 'Rowan', body: undefined };
	saveCreatorDraft({
		...draft,
		reference: { base64: 'pixels', width: 1, height: 1 } as never
	});
	expect(stored.get(key)).not.toContain('pixels');
	expect((await tab()).readCreatorDraft()).toEqual({ ...draft, referenceMissing: true });
});

test('a saved draft can be read without taking it over', async () => {
	const draft = { ...newCharacterDraft(), name: 'Mica' };
	(await tab()).saveCreatorDraft(draft);
	const reader = await tab();
	expect(reader.peekCreatorDraft()).toMatchObject({ name: 'Mica' });
	// Nothing this tab saved, so clearing its own draft leaves the waiting one.
	reader.clearCreatorDraft();
	expect(stored.has(key)).toBe(true);
});

test('a four-legged draft stays one, and going back to Humanoid still finds its choices', async () => {
	const draft = newCharacterDraft();
	writeTrait(draft, 'skin', 'Tan');
	writeNudeBase(draft, true);
	draft.humanoidChoices = writeBodyType(draft, 'four-legged');
	(await tab()).saveCreatorDraft(draft);
	const restored = (await tab()).readCreatorDraft()!;
	expect(restored).toEqual(draft);
	writeBodyType(restored, 'humanoid', restored.humanoidChoices);
	expect(restored.skin).toBe('Tan');
	expect(isNudeBase(restored)).toBe(true);
});

test('a choice or an image alone is kept', () => {
	const opening = newCharacterDraft();
	expect(draftChanged({ ...opening }, opening)).toBe(false);
	expect(draftChanged({ ...opening, body: 72 }, opening)).toBe(true);
	expect(draftChanged({ ...opening, model: 'pro' }, opening)).toBe(true);
	expect(draftChanged({ ...opening, selected: ['south'] }, opening)).toBe(true);
	expect(draftChanged({ ...opening, reference: {} as never }, opening)).toBe(true);
	expect(draftChanged({ ...opening, referenceMissing: true }, opening)).toBe(true);
});

test('showing a draft again never overwrites the one another tab saved since, editing it does', async () => {
	const first = await tab(),
		second = await tab();
	const old = { ...newCharacterDraft(), name: 'Old' };
	first.saveCreatorDraft(old);
	second.saveCreatorDraft({ ...old, name: 'New' });
	first.saveCreatorDraft(old); // back from Settings, nothing edited
	expect((await tab()).readCreatorDraft()?.name).toBe('New');
	first.saveCreatorDraft({ ...old, name: 'Older' });
	expect((await tab()).readCreatorDraft()?.name).toBe('Older');
});

test('a draft kept after leaving shows again without replacing one saved since, and is saved when none is', async () => {
	const first = await tab(),
		second = await tab();
	const kept = { ...newCharacterDraft(), name: 'Kept' };
	first.saveCreatorDraft(kept);
	first.clearCreatorDraft(); // leaving New character keeps the draft in memory only
	second.saveCreatorDraft({ ...kept, name: 'Newer' });
	first.showCreatorDraft(kept);
	first.saveCreatorDraft(kept); // the reopened form saves what it shows
	expect((await tab()).readCreatorDraft()?.name).toBe('Newer');
	first.saveCreatorDraft({ ...kept, name: 'Edited' });
	expect((await tab()).readCreatorDraft()?.name).toBe('Edited');

	// The same text saved by the other tab is still that tab's: leaving the shown copy unedited keeps it.
	const third = await tab(),
		fourth = await tab();
	third.saveCreatorDraft(kept);
	third.clearCreatorDraft();
	fourth.saveCreatorDraft(kept);
	third.showCreatorDraft(kept);
	third.saveCreatorDraft(kept);
	third.clearCreatorDraft();
	expect((await tab()).readCreatorDraft()?.name).toBe('Kept');

	stored.clear();
	const alone = await tab();
	alone.showCreatorDraft(kept);
	expect((await tab()).readCreatorDraft()?.name).toBe('Kept');
});

test('a draft put in place of a waiting one can give way to it again, but not to one saved since', async () => {
	const here = await tab(),
		other = await tab();
	other.saveCreatorDraft({ ...newCharacterDraft(), name: 'Waiting' });
	const waiting = here.waitingCreatorDraft();
	expect(waiting).toContain('Waiting');
	const restore = here.replaceCreatorDraft({ ...newCharacterDraft(), name: 'Attempt' })!;
	expect((await tab()).readCreatorDraft()?.name).toBe('Attempt');
	restore();
	expect(here.waitingCreatorDraft()).toBe(waiting);
	const late = here.replaceCreatorDraft({ ...newCharacterDraft(), name: 'Attempt' })!;
	other.saveCreatorDraft({ ...newCharacterDraft(), name: 'Newer' });
	late();
	expect((await tab()).readCreatorDraft()?.name).toBe('Newer');

	// With no room to save it, the caller must keep what the draft was made from.
	vi.stubGlobal('localStorage', {
		...localStorage,
		setItem: () => {
			throw new DOMException('full', 'QuotaExceededError');
		}
	});
	expect(here.replaceCreatorDraft({ ...newCharacterDraft(), name: 'Attempt' })).toBeUndefined();
	expect(here.waitingCreatorDraft()).toContain('Newer');
});

test('in a temporary copy a replaced draft succeeds without touching the saved one', async () => {
	(await tab()).saveCreatorDraft({ ...newCharacterDraft(), name: 'In the library' });
	const library = stored.get(key);
	vi.stubGlobal('location', new URL('https://pixeldoll.app/?workspace-copy'));
	try {
		const copy = await tab();
		const restore = copy.replaceCreatorDraft({ ...newCharacterDraft(), name: 'Attempt' });
		expect(restore).toBeTypeOf('function');
		expect([...stored]).toEqual([[key, library]]);
		restore!();
		expect([...stored]).toEqual([[key, library]]);
	} finally {
		vi.unstubAllGlobals();
	}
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

	// Two tabs typing the same text (their images differ, and neither is kept) each own only their own save.
	const third = await tab(),
		fourth = await tab();
	const same = { ...newCharacterDraft(), name: 'Twin' };
	third.saveCreatorDraft({ ...same, reference: { base64: 'left' } as never });
	fourth.saveCreatorDraft({ ...same, reference: { base64: 'right' } as never });
	expect(stored.get(key)).not.toMatch(/left|right/);
	third.clearCreatorDraft();
	expect((await tab()).peekCreatorDraft()).toEqual({ ...same, referenceMissing: true });
	// Saving the same text again is no edit, so it writes nothing.
	const kept = stored.get(key);
	fourth.saveCreatorDraft({ ...same, reference: { base64: 'right' } as never });
	expect(stored.get(key)).toBe(kept);
	fourth.clearCreatorDraft();
	expect(stored.has(key)).toBe(false);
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
