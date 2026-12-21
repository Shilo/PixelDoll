import { beforeEach, expect, test, vi } from 'vitest';
import { CREATOR_REFERENCE_PREFIX } from '../../src/lib/store/creator-reference.ts';
import type { PickedReference } from '../../src/lib/image/reference.ts';
import { bytesToBase64, makeImg } from '../../src/lib/image/png.ts';
import { encodePngBytes } from '../../src/lib/image/pngraw.ts';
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
const database = vi.hoisted(() => new Map<string, unknown>());
const writes = vi.hoisted(() =>
	vi.fn(async (_store: string, key: string, value: unknown) => {
		database.set(key, value);
	})
);
vi.mock('../../src/lib/store/db.ts', () => ({
	get: async (_store: string, key: string) => database.get(key),
	put: writes,
	del: async (_store: string, key: string) => database.delete(key)
}));
const pixels = makeImg(1, 1);
pixels.data.fill(255);
const base64 = bytesToBase64(await encodePngBytes(pixels));
const image = (name = 'hero.png'): PickedReference => ({
	base64,
	name,
	width: 1,
	height: 1,
	previewBox: '0 0 1 1'
});
function holdReferenceWrite() {
	let finish!: () => void;
	writes.mockImplementationOnce(
		(_store, id, value) =>
			new Promise<void>((resolve) => {
				finish = () => {
					database.set(id, value);
					resolve();
				};
			})
	);
	return () => finish();
}
/** Each call is another tab over the same storage. */
async function tab() {
	vi.resetModules();
	return import('../../src/studio/creatorDraft.ts');
}

beforeEach(() => {
	stored = new Map();
	database.clear();
	writes.mockClear();
	vi.stubGlobal('localStorage', {
		getItem: (name: string) => stored.get(name) ?? null,
		setItem: (name: string, value: string) => void stored.set(name, value),
		removeItem: (name: string) => void stored.delete(name)
	});
});

test('attempt setup keeps the form and reference details without storing the image twice', async () => {
	const { readCreateSetup, saveCreateSetup } = await tab();
	const draft = {
		...newCharacterDraft(),
		name: 'Rowan',
		auto: false,
		seed: '231',
		reference: image()
	};
	const setup = saveCreateSetup(draft);
	expect(setup.reference).not.toHaveProperty('base64');
	expect(readCreateSetup(setup, image())).toEqual(draft);
	expect(readCreateSetup(setup, undefined)?.referenceMissing).toBe(true);
});

test('publishes the reference ID only once its image is stored, and keeps it across text edits', async () => {
	const { saveCreatorDraft } = await tab();
	const draft = { ...newCharacterDraft(), name: 'Rowan', body: undefined };
	const pending = saveCreatorDraft({ ...draft, reference: image() });
	expect(stored.get(key)).not.toContain('referenceId');
	await pending;
	const id = JSON.parse(stored.get(key)!).referenceId;
	expect(database.has(CREATOR_REFERENCE_PREFIX + id)).toBe(true);
	expect(stored.get(key)).not.toContain(image().base64);
	saveCreatorDraft({ ...draft, name: 'Ash', reference: image() });
	expect(JSON.parse(stored.get(key)!).referenceId).toBe(id);
	expect(writes).toHaveBeenCalledTimes(1);
	const reader = await tab();
	expect(reader.readCreatorDraft()).toEqual({
		...draft,
		name: 'Ash',
		referenceMissing: true,
		referenceId: id
	});
	expect(await reader.readCreatorReference(id)).toEqual(image());
});

test('a draft parked before hydration still points to its image when opened again', async () => {
	const original = await tab();
	await original.saveCreatorDraft({ ...newCharacterDraft(), reference: image() });
	const reader = await tab();
	const parked = reader.readCreatorDraft()!;
	reader.clearCreatorDraft();
	reader.showCreatorDraft(parked);
	expect(reader.readCreatorDraft()?.referenceId).toBe(parked.referenceId);
	expect(await reader.readCreatorReference(parked.referenceId)).toEqual(image());
});

test('finishing hydration is no edit and leaves the draft another tab saved since', async () => {
	const other = await tab();
	await other.saveCreatorDraft({ ...newCharacterDraft(), name: 'Old', reference: image() });
	const reader = await tab();
	const draft = reader.readCreatorDraft()!;
	const hydration = reader.readCreatorReference(draft.referenceId);
	other.saveCreatorDraft({ ...newCharacterDraft(), name: 'Newer' });
	reader.saveCreatorDraft({ ...draft, reference: await hydration, referenceMissing: undefined });
	expect(reader.peekCreatorDraft()?.name).toBe('Newer');
});

test('a late image write cannot replace a newer draft or bring back a cleared one', async () => {
	const first = await tab(),
		second = await tab();
	const draft = { ...newCharacterDraft(), name: 'Left', reference: image('left.png') };
	const finish = holdReferenceWrite();
	const oldWrite = first.saveCreatorDraft(draft);
	await Promise.resolve();
	second.saveCreatorDraft({ ...newCharacterDraft(), name: 'Right' });
	finish();
	await oldWrite;
	expect(first.peekCreatorDraft()?.name).toBe('Right');
	expect(first.waitingCreatorDraft()).not.toContain('referenceId');

	const newerWrite = first.saveCreatorDraft({ ...draft, reference: image('new-left.png') });
	first.clearCreatorDraft();
	await newerWrite;
	expect(first.peekCreatorDraft()).toBeUndefined();
	expect(database.size).toBe(0);
});

test('a failed image write keeps text and the missing-reference guard', async () => {
	const first = await tab();
	writes.mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError'));
	await first.saveCreatorDraft({ ...newCharacterDraft(), name: 'Kept', reference: image() });
	const reader = await tab();
	expect(reader.readCreatorDraft()).toMatchObject({ name: 'Kept', referenceMissing: true });
	expect(reader.readCreatorReference(reader.readCreatorDraft()?.referenceId)).toBeUndefined();
	await first.saveCreatorDraft({ ...newCharacterDraft(), name: 'Edited', reference: image() });
	expect(first.waitingCreatorDraft()).toContain('referenceId');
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
	await other.saveCreatorDraft({ ...newCharacterDraft(), name: 'Waiting', reference: image() });
	const waiting = here.waitingCreatorDraft();
	expect(waiting).toContain('Waiting');
	const restore = (await here.replaceCreatorDraft({ ...newCharacterDraft(), name: 'Attempt' }))!;
	if (typeof restore !== 'function') throw Error('Draft replacement did not return a rollback');
	expect((await tab()).readCreatorDraft()?.name).toBe('Attempt');
	restore();
	expect(here.waitingCreatorDraft()).toBe(waiting);
	const restored = here.readCreatorDraft();
	expect(await here.readCreatorReference(restored?.referenceId)).toEqual(image());
	const late = (await here.replaceCreatorDraft({ ...newCharacterDraft(), name: 'Attempt' }))!;
	if (typeof late !== 'function') throw Error('Draft replacement did not return a rollback');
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
	expect(
		await here.replaceCreatorDraft({ ...newCharacterDraft(), name: 'Attempt' })
	).toBeUndefined();
	expect(here.waitingCreatorDraft()).toContain('Newer');
});

test('Edit setup asks again when its image is still saving and another tab edits the waiting draft', async () => {
	const here = await tab(),
		other = await tab();
	other.saveCreatorDraft({ ...newCharacterDraft(), name: 'Waiting' });
	const finish = holdReferenceWrite();
	const replacing = here.replaceCreatorDraft({
		...newCharacterDraft(),
		name: 'Attempt',
		reference: image()
	});
	await Promise.resolve();
	other.saveCreatorDraft({ ...newCharacterDraft(), name: 'Newer' });
	finish();
	expect(await replacing).toBe('changed');
	expect(here.peekCreatorDraft()?.name).toBe('Newer');
	expect(database.size).toBe(0);
});

test('Edit setup cannot delete a form image that publishes while the setup image is saving', async () => {
	const here = await tab();
	const finishForm = holdReferenceWrite();
	const form = { ...newCharacterDraft(), name: 'Form', reference: image('form.png') };
	const saving = here.saveCreatorDraft(form);
	await Promise.resolve();
	const finishSetup = holdReferenceWrite();
	const setup = here.replaceCreatorDraft({
		...form,
		name: 'Setup',
		reference: image('setup.png')
	});
	await Promise.resolve();
	finishForm();
	await saving;
	finishSetup();
	expect(await setup).toBe('changed');
	const reader = await tab();
	const restored = reader.readCreatorDraft();
	expect(restored?.name).toBe('Form');
	expect(await reader.readCreatorReference(restored?.referenceId)).toEqual(form.reference);
	expect(database.size).toBe(1);
});

test('in a temporary copy a replaced draft succeeds without touching the saved one', async () => {
	(await tab()).saveCreatorDraft({ ...newCharacterDraft(), name: 'In the library' });
	const library = stored.get(key);
	vi.stubGlobal('location', new URL('https://pixeldoll.app/?workspace-copy'));
	try {
		const copy = await tab();
		const restore = await copy.replaceCreatorDraft({ ...newCharacterDraft(), name: 'Attempt' });
		if (typeof restore !== 'function') throw Error('Draft replacement did not return a rollback');
		expect([...stored]).toEqual([[key, library]]);
		restore();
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

	// Two tabs typing the same text with different images each own only their own save.
	const third = await tab(),
		fourth = await tab();
	const same = { ...newCharacterDraft(), name: 'Twin' };
	await third.saveCreatorDraft({ ...same, reference: image('left.png') });
	await fourth.saveCreatorDraft({ ...same, reference: image('right.png') });
	expect(stored.get(key)).not.toMatch(/left|right/);
	third.clearCreatorDraft();
	expect((await tab()).peekCreatorDraft()).toMatchObject({ ...same, referenceMissing: true });
	// Saving the same text again is no edit, so it writes nothing.
	const kept = stored.get(key);
	fourth.saveCreatorDraft({ ...same, reference: image('right.png') });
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
