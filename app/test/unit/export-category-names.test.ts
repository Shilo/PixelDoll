import { expect, test } from 'vitest';
import { readFile } from 'node:fs/promises';
import { loadFixture } from '../../src/lib/compose/fixture.ts';
import { exportFiles } from '../../src/lib/export/export.ts';
import { validate } from '../../src/lib/export/generic.ts';
import { projectExportIdentity } from '../../src/lib/export/identity.ts';
import { behaviorOf, exportSlotIds, EXPORT_SLOT_NAMES, SLOTS } from '../../src/lib/items/slots.ts';
import { baseSlot, composeCell, resolvePreset } from '../../src/lib/runtime/paperdoll.js';
import type { Manifest, Project } from '../../src/lib/store/manifest.ts';
import { addCustom, categories, iconOf, profileOf } from '../../src/studio/slots.ts';

const fixture = () =>
	loadFixture(
		async (path) =>
			new Uint8Array(await readFile(new URL(`../../public/fixtures/s2/${path}`, import.meta.url)))
	);
const decode = (data: Uint8Array) => JSON.parse(new TextDecoder().decode(data));

test('every built-in category exports under its English label in snake case', () => {
	// Independent oracle: the English names the owner approved, keyed by the permanent saved IDs.
	expect(Object.fromEntries(EXPORT_SLOT_NAMES)).toEqual({
		body: 'base',
		underwear: 'underwear',
		feet: 'feet',
		legs: 'legs',
		torso_inner: 'body',
		waist: 'waist',
		torso_outer: 'outerwear',
		shoulders: 'shoulders',
		arms: 'hands',
		arm_acc: 'arms',
		neck: 'neck',
		back: 'back',
		facial_hair: 'facial_hair',
		hair: 'hair',
		face_acc: 'face',
		head: 'head',
		off_hand: 'off_hand',
		main_hand: 'main_hand'
	});
	for (const slot of SLOTS)
		expect(EXPORT_SLOT_NAMES.get(slot.id)).toBe(slot.label!.toLowerCase().replaceAll(' ', '_'));
});

test('custom categories keep their key unless it is a built-in export name, then take the first free suffix', () => {
	const ids = exportSlotIds(
		['body', 'arms', 'face', 'face_2', 'hands', 'cape', 'outerwear', 'pixellab-arms'].map((id) => ({
			id
		}))
	);
	expect(Object.fromEntries(ids)).toEqual({
		body: 'base',
		arms: 'hands',
		face: 'face_3',
		face_2: 'face_2',
		hands: 'hands_2',
		cape: 'cape',
		outerwear: 'outerwear_2',
		'pixellab-arms': 'pixellab-arms'
	});
	expect(new Set(ids.values()).size).toBe(ids.size);
});

test('exports name folders, manifests and outfits by export name while project.json keeps saved IDs', async () => {
	const p = await fixture();
	const result = await exportFiles(p, {
		engines: ['generic', 'phaser', 'godot', 'unity', 'gdevelop', 'aseprite'],
		baked: true,
		includeEditable: true,
		directionStrips: true,
		exportedAt: '2026-01-01T00:00:00.000Z'
	});
	expect(result.errors).toEqual([]);
	const names = result.entries.map((entry) => entry.name);
	const shirt = p.manifest.items.find((item) => item.slot === 'torso_inner')!;
	expect(names.some((name) => name.startsWith('sprites/layers/base/'))).toBe(true);
	expect(names.some((name) => name.startsWith('sprites/layers/body/'))).toBe(true);
	expect(
		names.some((name) =>
			/^sprites\/layers\/(torso_inner|arm_acc|face_acc|torso_outer)\//.test(name)
		)
	).toBe(false);
	const manifest: Manifest = decode(
		result.entries.find((entry) => entry.name === 'manifest.json')!.data
	);
	expect(manifest.export?.layout).toBe('pixeldoll-sheets/2');
	expect(baseSlot(manifest)).toBe('base');
	expect(names.some((name) => name.startsWith('extras/strips/base/'))).toBe(true);
	expect(names.some((name) => name.startsWith('extras/strips/body/'))).toBe(true);
	expect(manifest.items.find((item) => item.slot === 'body')?.layers[0].sheets).toBeTruthy();
	expect(manifest.slots.map((slot) => slot.id)).not.toContain('torso_inner');
	const outfit = resolvePreset(manifest, manifest.presets[0]);
	expect(outfit.items.base).toBe(manifest.rig.baseItem);
	expect(Object.keys(outfit.items)).not.toContain('torso_inner');
	if (p.manifest.presets[0].items.torso_inner)
		expect(outfit.items.body).toBe(p.manifest.presets[0].items.torso_inner);
	const editable = decode(
		result.entries.find((entry) => entry.name === 'source/project.json')!.data
	);
	expect(editable.manifest.items.find((item: { id: string }) => item.id === shirt.id).slot).toBe(
		'torso_inner'
	);
	expect(editable.manifest.rig.baseItem).toBe(p.manifest.rig.baseItem);
	expect(
		editable.manifest.items.find((item: { id: string }) => item.id === p.manifest.rig.baseItem).slot
	).toBe('body');
});

test('the runtime draws a renamed export exactly like the saved character, shirt and base apart', async () => {
	const saved = await fixture();
	const exported = projectExportIdentity(saved);
	expect(validate(exported, { exported: true })).toEqual([]);
	const before = resolvePreset(saved.manifest, saved.manifest.presets[0]).items;
	const after = resolvePreset(exported.manifest, exported.manifest.presets[0]).items;
	for (const move of saved.manifest.rig.animations.slice(0, 2))
		for (const { id: dir } of saved.manifest.rig.directions)
			for (let cell = 0; cell < move.cells; cell++) {
				const a = composeCell(saved, before, move.id, dir, cell);
				const b = composeCell(exported, after, move.id, dir, cell);
				expect(Buffer.from(b.data).equals(Buffer.from(a.data)), `${move.id}/${dir}/${cell}`).toBe(
					true
				);
			}
	// The shirt is ordinary equipment under its new name: it can be taken off; the base cannot move.
	const bare = { ...after, body: null };
	expect(() => resolvePreset(exported.manifest, { items: bare, variants: {} })).not.toThrow();
	expect(baseSlot(saved.manifest)).toBe('body');
});

test('characters saved while Hands was keyed hands still load, validate and export', async () => {
	const p: Project = await fixture();
	const m = p.manifest;
	// 2026-11-30 window: Hands saved with key and profile hands, Arms saved under arms (z 72).
	const hands = { ...structuredClone(SLOTS.find((slot) => slot.id === 'arms')!), id: 'hands' };
	hands.profile = 'hands' as never;
	hands.origin = 'hands' as never;
	const arms = {
		...structuredClone(SLOTS.find((slot) => slot.id === 'arms')!),
		label: 'Arms',
		z: 72
	};
	m.slots.push(hands, arms);
	// Gloves saved then sit in the window's hands category and its outfit.
	const gloves = m.items.find((item) => item.slot === 'torso_inner')!;
	const outfit = m.presets[0].items;
	delete outfit.torso_inner;
	outfit.hands = gloves.id;
	gloves.slot = 'hands';
	expect(behaviorOf(hands)).toBe('arms');
	expect(profileOf(m, 'hands')).toBe('arms');
	expect(iconOf(m, 'hands')).toBe('arms');
	expect(categories(m).map(({ key, label }) => [key, label])).toEqual(
		expect.arrayContaining([
			['hands', 'Hands'],
			['arms', 'Arms']
		])
	);
	expect(validate(p)).toEqual([]);
	const result = await exportFiles(p, {
		engines: ['generic'],
		baked: false,
		exportedAt: '2026-01-01T00:00:00.000Z'
	});
	expect(result.errors).toEqual([]);
	const manifest: Manifest = decode(
		result.entries.find((entry) => entry.name === 'manifest.json')!.data
	);
	expect(manifest.slots.map((slot) => slot.id)).toEqual(
		expect.arrayContaining(['hands', 'hands_2'])
	);
	expect(manifest.items.find((item) => item.id === gloves.id)?.slot).toBe('hands_2');
	expect(resolvePreset(manifest, manifest.presets[0]).items.hands_2).toBe(gloves.id);

	addCustom(m, { label: 'Hands 2' }, new Set());
	const next = await exportFiles(p, { engines: ['generic'], baked: false });
	expect(next.errors).toEqual([]);
	const nextManifest: Manifest = decode(
		next.entries.find(({ name }) => name === 'manifest.json')!.data
	);
	expect(resolvePreset(nextManifest, nextManifest.presets[0]).items.hands_2).toBe(gloves.id);
	expect(nextManifest.items.find(({ id }) => id === gloves.id)?.layers[0].sheets).toEqual(
		manifest.items.find(({ id }) => id === gloves.id)?.layers[0].sheets
	);
});

test('saved characters keep Base under body: a renamed base category is rejected', async () => {
	const p = await fixture();
	const m = p.manifest;
	const base = m.items.find((item) => item.id === m.rig.baseItem)!;
	m.slots.find((slot) => slot.id === 'body')!.id = 'base_alt';
	base.slot = 'base_alt';
	for (const preset of m.presets) {
		preset.items.base_alt = preset.items.body;
		delete preset.items.body;
	}
	expect(validate(p).join()).toContain('exactly one item in slot "body" must be rig.baseItem');
});
