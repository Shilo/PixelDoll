import { expect, test } from 'vitest';
import {
	autoFrame,
	draftFromSpec,
	draftErrors,
	facingErrors,
	facingOf,
	isNudeBase,
	newCharacterDraft,
	PRESETS,
	presetOf,
	readPrompt,
	setPreset,
	toggleDirection,
	toggleMirror,
	UNSET,
	writeBodyType,
	writeDetails,
	writeNudeBase,
	writeTrait
} from '../../src/studio/characterConfig.ts';
import { BASE_BODY, UNDERWEAR_BODY } from '../../src/studio/model.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { skeletonInput, unpadSkeleton } from '../../src/lib/rig/estimate.ts';
import { buildRig } from '../../src/lib/rig/freeze.ts';
import { flipH } from '../../src/lib/rig/mirror.ts';
import { padOf } from '../../src/lib/items/items.ts';

test.each(PRESETS)('$label selects a valid, independent mirror plan', (preset) => {
	const d = newCharacterDraft();
	setPreset(d, preset.id);
	expect(facingErrors(facingOf(d))).toEqual([]);
	expect(presetOf(d)).toBe(preset.id);
	expect(d.view).toBe(preset.view);
});
test('mirrors reverse atomically and deleting a source promotes the surviving view', () => {
	const d = newCharacterDraft();
	toggleMirror(d, 'east');
	expect(d.mirrors.east).toBe('west');
	expect(d.mirrors.west).toBeUndefined();
	expect(toggleDirection(d, 'west')).toBe('east');
	expect(d.selected).toContain('east');
	expect(d.mirrors.east).toBeUndefined();
	toggleMirror(d, 'west');
	expect(d.selected).toContain('west');
	expect(d.mirrors.west).toBe('east');
	toggleMirror(d, 'north');
	expect(d.mirrors.north).toBeUndefined();
});
test('rejects a cyclic mirror plan', () => {
	expect(
		facingErrors([
			{ id: 'west', mirrorOf: 'east' },
			{ id: 'east', mirrorOf: 'west' }
		])
	).not.toEqual([]);
});
test('new drafts request underwear and require an explicit nude choice', () => {
	const draft = newCharacterDraft();
	expect(draft.prompt).toBe(UNDERWEAR_BODY);
	expect(draft.prompt).toContain('wearing a plain white underwear set');
	expect(isNudeBase(draft)).toBe(false);
	writeDetails(draft, 'an adult human woman');
	writeNudeBase(draft, true);
	expect(draft.prompt).toBe(`an adult human woman\n${BASE_BODY}`);
	expect(isNudeBase(draft)).toBe(true);
	writeTrait(draft, 'skin', 'Tan');
	writeDetails(draft, 'an adult human man');
	writeNudeBase(draft, false);
	expect(draft.prompt).toBe(`an adult human man\nSkin: Tan\n${UNDERWEAR_BODY}`);
	expect(draft.details).toBe('an adult human man');
	expect(isNudeBase(draft)).toBe(false);
	expect(newCharacterDraft().prompt).toBe(UNDERWEAR_BODY);
	readPrompt(draft, `an elf, ${UNDERWEAR_BODY}, green eyes`);
	writeNudeBase(draft, true);
	expect(draft.prompt).toBe(`an elf, ${BASE_BODY}, green eyes`);
	expect(isNudeBase(draft)).toBe(true);
});

test.each([BASE_BODY, UNDERWEAR_BODY])(
	'coverage survives exact parsing and appearance edits: %s',
	(body) => {
		const draft = newCharacterDraft();
		readPrompt(draft, `freckles\n${body}`);
		expect(draft.details).toBe('freckles');
		expect(isNudeBase(draft)).toBe(body === BASE_BODY);
		writeTrait(draft, 'kind', 'Elf');
		writeDetails(draft, 'a calm face ');
		expect(draft.prompt).toBe(`a calm face \nKind: Elf\n${body}`);
	}
);

test('custom and conflicting exact prompts are untouched until coverage is explicitly changed', () => {
	const draft = newCharacterDraft();
	for (const prompt of [
		'a knight in armor\n',
		`${BASE_BODY}\n${UNDERWEAR_BODY}`,
		`${BASE_BODY}\n${BASE_BODY}`
	]) {
		readPrompt(draft, prompt);
		expect(draft.prompt).toBe(prompt);
		expect(isNudeBase(draft)).toBe(false);
		writeNudeBase(draft, false);
		expect(draft.prompt.split(UNDERWEAR_BODY)).toHaveLength(2);
		expect(draft.prompt).not.toContain(BASE_BODY);
	}
});

test('raw prompts are lossless and prose is never guessed as a trait', () => {
	const d = newCharacterDraft(),
		text = 'Not an elf. No pale skin.\n\nKind: Elf\nBuild: Broad\n  keep this  \n';
	readPrompt(d, text);
	expect(d.prompt).toBe(text);
	expect(d.kind).toBe('Elf');
	expect(d.skin).toBe(UNSET);
	expect(d.details).toBe('Not an elf. No pale skin.\n\n  keep this');
	writeTrait(d, 'build', 'Rounded');
	expect(d.prompt).toBe(text.replace('Build: Broad', 'Build: Rounded'));
	writeTrait(d, 'kind', UNSET);
	expect(d.prompt).not.toContain('Kind: Elf');
	expect(d.prompt).toContain('Not an elf. No pale skin.');
});
test('conflicting trait lines remain editable prose until explicitly replaced', () => {
	const d = newCharacterDraft();
	readPrompt(d, 'Kind: Elf\nKind: Orc\nSkin: Pale');
	expect(d.kind).toBe(UNSET);
	expect(d.details).toContain('Kind: Orc');
	writeTrait(d, 'kind', 'Human');
	expect(d.prompt).toBe('Kind: Human\nSkin: Pale');
	writeDetails(d, 'A friendly face');
	expect(d.prompt).toBe('A friendly face\nKind: Human\nSkin: Pale');
});

test('canonical trait lines entered in Details synchronize immediately and survive subsequent trait edits', () => {
	const d = newCharacterDraft();
	writeDetails(d, 'Kind: Elf\nBuild: Broad\nA friendly face');
	expect(d.kind).toBe('Elf');
	expect(d.build).toBe('Broad');
	expect(d.details).toBe('A friendly face');
	const before = d.prompt;
	writeTrait(d, 'skin', 'Pale');
	expect(d.details).toBe('A friendly face');
	expect(d.prompt).toContain(before.split('\n')[0]);
	expect(d.prompt.match(/Kind: Elf/g)).toHaveLength(1);
});

test('Details preserves intermediate whitespace during normal multiword typing', () => {
	const d = newCharacterDraft(),
		text = 'A freckled elf\n\nWith a kind face ';
	for (let i = 1; i <= text.length; i++) {
		writeDetails(d, text.slice(0, i));
		expect(d.details).toBe(text.slice(0, i));
	}
});
test('details and traits produce one exact prompt without accumulating base hints', () => {
	const d = newCharacterDraft();
	// Only the untouched template (either base clothing) or nothing at all blocks Create; any change counts.
	for (const prompt of ['', '  \n', UNDERWEAR_BODY, BASE_BODY, `\n${BASE_BODY}\n`]) {
		readPrompt(d, prompt);
		expect(draftErrors(d).map((e) => e.message)).toEqual(['Describe your character.']);
	}
	for (const prompt of [`${BASE_BODY}.`, `Kind: Elf\n${UNDERWEAR_BODY}`, 'a knight']) {
		readPrompt(d, prompt);
		expect(draftErrors(d)).toEqual([]);
	}
	// A reference image describes the look by itself; an empty prompt still has nothing to send.
	const referenced = {
		...newCharacterDraft(),
		reference: { base64: 'AA==', width: 40, height: 40, name: 'guide.png', previewBox: '' }
	};
	expect(draftErrors(referenced)).toEqual([]);
	expect(draftErrors({ ...referenced, prompt: '' }).map((e) => e.message)).toContain(
		'Describe your character.'
	);
	readPrompt(d, BASE_BODY);
	writeDetails(d, 'freckled dwarf');
	writeTrait(d, 'kind', 'Dwarf');
	writeDetails(d, 'elderly dwarf');
	expect(d.prompt).toBe(`elderly dwarf\nKind: Dwarf\n${BASE_BODY}`);
	expect(draftErrors(d)).toEqual([]);
	d.seed = '1e3';
	expect(draftErrors(d).map((e) => e.message)).toContain(
		'Seed must be a safe, non-negative whole number.'
	);
	d.seed = '0';
	expect(draftErrors(d)).toEqual([]);
	d.body = 224;
	d.frame = autoFrame(d.body);
	expect(draftErrors(d)).toEqual([]);
	d.body = 257;
	expect(draftErrors(d)[0].message).toContain('32–256');
});
test('skeleton estimation pads without scaling and restores fractional coordinates', () => {
	const source = makeImg(81, 81);
	source.data.set([1, 2, 3, 255], (17 * 81 + 19) * 4);
	const input = skeletonInput(source);
	expect(input.image.w).toBe(128);
	expect(input.x).toBe(23);
	expect([
		...input.image.data.slice(((17 + 23) * 128 + 19 + 23) * 4, ((17 + 23) * 128 + 19 + 23) * 4 + 4)
	]).toEqual([1, 2, 3, 255]);
	const [k] = unpadSkeleton(
		[{ label: 'HEAD', x: (19.5 + 23) / 128, y: (17.5 + 23) / 128 }],
		input,
		source
	);
	expect(k.x).toBeCloseTo(19.5 / 81);
	expect(k.y).toBeCloseTo(17.5 / 81);
	const square = makeImg(256, 256);
	expect(skeletonInput(square).image).toBe(square);
	expect(() => skeletonInput(makeImg(257, 257))).toThrow('256');
});
test.each([81, 256])(
	'freeze supports %ipx frames, no south, and east mirrored from west',
	async (size) => {
		const im = makeImg(size, size);
		for (let y = 12; y < size - 4; y++)
			for (let x = 15; x < 23; x++) im.data.set([120, 70, 40, 255], (y * size + x) * 4);
		const b = await buildRig([{ id: 'idle', dirs: { west: [im, im] } }], {
			size,
			directions: [{ id: 'east', mirrorOf: 'west' }, { id: 'west' }]
		});
		expect(b.errors).toEqual([]);
		expect(b.warnings).toEqual([]);
		expect(b.rig.pivot.x).toBe(Math.floor(size / 2));
		expect(b.cells['idle/east/0'].img.data).toEqual(flipH(im).data);
		expect(b.rig.directions).toEqual([{ id: 'east', mirrorOf: 'west' }, { id: 'west' }]);
	}
);
test('trying Four-legged and going back restores the humanoid choices, never over newer ones', () => {
	const d = newCharacterDraft();
	writeTrait(d, 'kind', 'Elf');
	writeTrait(d, 'skin', 'Tan');
	writeNudeBase(d, true);
	const prompt = d.prompt;
	const left = writeBodyType(d, 'four-legged');
	expect(d).toMatchObject({ kind: UNSET, skin: UNSET });
	writeBodyType(d, 'humanoid', left);
	expect(d).toMatchObject({ kind: 'Elf', skin: 'Tan' });
	expect(isNudeBase(d)).toBe(true);
	expect(d.prompt.split('\n').sort()).toEqual(prompt.split('\n').sort());

	const again = writeBodyType(d, 'four-legged');
	readPrompt(d, `${d.prompt}\nSkin: Pale\n${UNDERWEAR_BODY}`);
	writeBodyType(d, 'humanoid', again);
	expect(d).toMatchObject({ kind: 'Elf', skin: 'Pale' });
	expect(isNudeBase(d)).toBe(false);
});
test('a saved creation fills the form again with everything but its seed', () => {
	const d = newCharacterDraft();
	d.name = 'Wolf';
	setPreset(d, PRESETS[1].id);
	writeBodyType(d, 'four-legged');
	writeDetails(d, 'A calm wolf');
	Object.assign(d, { body: 72, bodyPreset: null, auto: false, frame: 112, outline: 'lineless' });
	const reference = { base64: 'pixels', width: 20, height: 30 };
	const spec = {
		name: 'Wolf',
		description: d.prompt,
		exactPrompt: true,
		seed: 7,
		size: 72,
		frame: 112,
		view: d.view,
		directions: facingOf(d),
		bodyType: 'four-legged' as const,
		outline: 'lineless',
		reference
	};
	const filled = draftFromSpec(spec);
	// The creation lists its directions in the standard order, whatever order they were chosen in.
	const selected = spec.directions.map(({ id }) => id);
	expect(filled).toMatchObject({ ...d, selected, reference, seed: '' });
	expect(facingOf(filled)).toEqual(spec.directions);
	expect(spec.directions.some(({ mirrorOf }) => mirrorOf)).toBe(true);
	expect(draftErrors(filled)).toEqual([]);
	const plain = draftFromSpec({
		name: 'Character',
		unnamed: true,
		description: 'A knight',
		seed: 1,
		size: 64,
		directions: [{ id: 'south' }]
	});
	expect(plain).toMatchObject({ name: '', body: 64, bodyPreset: 64, frame: 80, auto: true });
	expect(plain.prompt).toContain('A knight');
	expect(plain.bodyType).toBeUndefined();
});
test('held equipment padding stays symmetric and within the 256 px API limit', () => {
	for (const size of [64, 81, 160, 224, 225, 240, 255, 256]) {
		const pad = padOf('main_hand', 'skel', { w: size, h: size });
		expect(Number.isInteger(pad)).toBe(true);
		expect(pad).toBeGreaterThanOrEqual(0);
		expect(size + 2 * pad).toBeLessThanOrEqual(256);
	}
	expect(padOf('main_hand', 'skel', { w: 240, h: 240 })).toBe(8);
	expect(padOf('main_hand', 'skel', { w: 256, h: 256 })).toBe(0);
});
