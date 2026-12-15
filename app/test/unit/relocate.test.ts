import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { drawList, resolvePreset } from '../../src/lib/runtime/paperdoll.js';
import { hasCompleteCells, missingFrames } from '../../src/lib/dress/dress.ts';
import { canPoseItem } from '../../src/lib/items/items.ts';
import { alignItemFrame, itemMoveFrame } from '../../src/lib/items/move-frame.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { canRelocateItem, relocateItem } from '../../src/lib/items/relocate.ts';
import {
	behaviorOf,
	createSlot,
	itemAnimationSlot,
	requireSlot,
	slotLadder
} from '../../src/lib/items/slots.ts';
import { buildExport } from '../../src/lib/export/build.ts';
import { readCharacterZip } from '../../src/lib/store/import.ts';
import type { Item, Manifest } from '../../src/lib/store/manifest.ts';
import { moveMinimumTier } from '../../src/studio/create.ts';
import { engines, exportOptions, folderExportFixture } from './export-folder-fixture.ts';

test('saved equipment can be reassigned between every pair of equipment slots', () => {
	const fixture = readFileSync(
		new URL('../../public/fixtures/s2/fixture.json', import.meta.url),
		'utf8'
	);
	const template: Manifest = JSON.parse(fixture);
	const ladder = [
		...slotLadder(template.rig),
		createSlot('custom_off_hand', 'off_hand'),
		createSlot('costume')
	];
	const slots = ladder.filter(({ class: kind }) => kind !== 'base');
	for (const source of slots) {
		for (const target of slots) {
			const manifest: Manifest = JSON.parse(fixture);
			const cape = manifest.items.find(({ id }) => id === 'cape_red')!;
			const item = { ...cape, slot: source.id };
			manifest.slots = [...ladder];
			manifest.items = manifest.items.map((entry) => (entry === cape ? item : entry));
			if (source.id === target.id) {
				expect(relocateItem(manifest, item, target)).toBeUndefined();
				continue;
			}
			const moved = relocateItem(manifest, item, target);
			expect(moved?.slot, `${source.id} to ${target.id}`).toBe(target.id);
			const drawing = itemAnimationSlot(manifest, moved!);
			const keepsAttachment =
				(source.class === 'held' || target.class === 'held') &&
				(source.class !== target.class || source.anchor !== target.anchor);
			expect(drawing.anchor).toBe(
				keepsAttachment ? source.anchor : target.band ? source.anchor : target.anchor
			);
			expect(drawing.bgZ != null).toBe(item.layers.some(({ role }) => role === 'bg'));
			expect(moved?.layers.map(({ z: _z, ...layer }) => layer)).toEqual(
				item.layers.map(({ z: _z, ...layer }) => layer)
			);
			expect(relocateItem(manifest, moved!, source)?.layers).toEqual(item.layers);
		}
	}
});

test('Face to Hair preserves IDs, coverage and outfit conflict rules without creating a back layer', () => {
	const manifest: Manifest = JSON.parse(
		readFileSync(new URL('../../public/fixtures/s2/fixture.json', import.meta.url), 'utf8')
	);
	const face = requireSlot(manifest, 'face_acc');
	const hair = requireSlot(manifest, 'hair');
	hair.zOverrides = [{ layer: 'bg', z: 5, dir: 'south' }];
	const cape = manifest.items.find(({ id }) => id === 'cape_red')!;
	const faceItem: Item = {
		...cape,
		slot: face.id,
		exportId: 'same-export-id',
		untucks: ['hair'], // a setting about the slot it moves into is dropped
		layers: [
			{
				...cape.layers[0],
				z: face.z + 2,
				cell: manifest.rig.cell,
				pivot: manifest.rig.pivot,
				cells: { walk: { south: Array.from({ length: 8 }, () => null) } }
			}
		]
	};
	manifest.items = manifest.items.map((item) => (item === cape ? faceItem : item));
	manifest.slots.push(face);
	manifest.presets = [
		{ id: 'on', name: 'On', items: { face_acc: faceItem.id }, variants: {} },
		{
			id: 'full',
			name: 'Full',
			items: { face_acc: faceItem.id, hair: 'hair_brown' },
			variants: {}
		},
		{ id: 'off', name: 'Off', items: { face_acc: null, hair: 'hair_brown' }, variants: {} }
	];

	expect(canRelocateItem(manifest, faceItem, requireSlot(manifest, 'head'))).toBe(true);
	expect(relocateItem(manifest, faceItem, requireSlot(manifest, 'body'))).toBeUndefined();
	expect(manifest.items.find(({ id }) => id === faceItem.id)).toBe(faceItem);
	const moved = relocateItem(manifest, faceItem, hair)!;
	expect(moved).toEqual({
		...faceItem,
		drawnFor: expect.any(String),
		untucks: undefined,
		slot: hair.id,
		layers: [{ ...faceItem.layers[0], z: hair.z + 2 }]
	});
	expect(
		drawList(manifest, { hair: moved.id }, 'walk', 'south', 0)
			.filter(({ item }) => item.id === moved.id)
			.map(({ layer, z }) => [layer.role, z])
	).toEqual([['fg', hair.z + 2]]);
	expect(hasCompleteCells(manifest, moved, 'walk', 'south')).toBe(true);
	expect(hasCompleteCells(manifest, moved, 'walk', 'east')).toBe(false);
	expect(missingFrames(manifest, moved, 'walk', 'south')).toEqual([]);
	expect(resolvePreset(manifest, 'on').items).toMatchObject({ face_acc: null, hair: moved.id });
	expect(resolvePreset(manifest, 'off').items).toMatchObject({
		face_acc: null,
		hair: 'hair_brown'
	});
	expect(resolvePreset(manifest, 'full').items).toMatchObject({
		face_acc: null,
		hair: 'hair_brown'
	});
	expect(relocateItem(manifest, moved, face)?.drawnFor).toBeUndefined();
});

test('padded and painted layers survive a hand change and a move to Legs and remain animatable', () => {
	const manifest: Manifest = JSON.parse(
		readFileSync(new URL('../../public/fixtures/s2/fixture.json', import.meta.url), 'utf8')
	);
	const hand = requireSlot(manifest, 'main_hand');
	const shield = manifest.items.find((item) => item.slot === hand.id)!;
	const padded: Item = {
		...shield,
		hides: ['off_hand'],
		key: 'green' as const,
		route: 'skeleton-pose' as const,
		dressed: { east: `sha256:${'a'.repeat(64)}` as const },
		layers: [
			{ ...shield.layers[0], cell: { w: 96, h: 96 }, pivot: { x: 48, y: 80 } },
			{ ...shield.layers[0], id: 'bg', role: 'bg' as const, z: hand.bgZ! }
		]
	};
	expect(canPoseItem(manifest, padded, ['east'])).toBe(true);
	const left = relocateItem(manifest, padded, requireSlot(manifest, 'off_hand'))!;
	expect(left.hides).toEqual(['main_hand']);
	expect(itemAnimationSlot(manifest, left).anchor).toBe(hand.anchor);
	const legs = relocateItem(manifest, left, requireSlot(manifest, 'legs'))!;
	expect(legs.hides).toEqual([]);
	expect(behaviorOf(itemAnimationSlot(manifest, legs))).toBe('main_hand');
	expect(itemMoveFrame(manifest.rig, legs)).toEqual(itemMoveFrame(manifest.rig, padded));
	expect(legs.layers.map(({ id, cell, pivot, sheets }) => ({ id, cell, pivot, sheets }))).toEqual(
		padded.layers.map(({ id, cell, pivot, sheets }) => ({ id, cell, pivot, sheets }))
	);
	expect(canPoseItem(manifest, legs, ['east'])).toBe(true);
	expect(() =>
		moveMinimumTier(manifest, { id: 'walk', frames: 8, items: [legs.id], seed: 1 })
	).not.toThrow();
	const returned = relocateItem(manifest, legs, hand)!;
	expect(returned.hides).toEqual(['off_hand']);
	expect(canPoseItem(manifest, returned, ['east'])).toBe(true);
});

test('asymmetric transparent margins can grow or shrink without changing painted pixels relative to the pivot', () => {
	const small = { w: 8, h: 7, x: 2, y: 5 };
	const large = { w: 13, h: 15, x: 6, y: 7 };
	const art = makeImg(small.w, small.h);
	art.data.set([8, 129, 251, 1], (2 * small.w + 1) * 4);
	art.data.set([254, 20, 90, 255], (6 * small.w + 7) * 4);
	const padded = alignItemFrame(art, small, large);
	expect([...padded.data.slice((4 * large.w + 5) * 4, (4 * large.w + 6) * 4)]).toEqual([
		8, 129, 251, 1
	]);
	expect(alignItemFrame(padded, large, small)).toEqual(art);
	expect(alignItemFrame(art, small, small)).toBe(art);
	expect(() => alignItemFrame(art, small, { ...small, w: 7 })).toThrow('cut painted pixels');
	expect(() => alignItemFrame(art, small, { ...small, x: 2.5 })).toThrow('whole pixels');
});

test('a moved split item exports through every engine and reopens with both original layers', async () => {
	const project = await folderExportFixture();
	const m = project.manifest;
	const original = m.items.find(({ id }) => id === 'hat')!;
	const back = requireSlot(m, 'back');
	m.slots.push(back);
	original.slot = back.id;
	original.layers[0].id = 'fg';
	original.layers.push({ ...original.layers[0], id: 'bg', role: 'bg', z: back.bgZ! });
	for (const preset of m.presets) {
		if (preset.items.head !== original.id) continue;
		delete preset.items.head;
		preset.items.back = original.id;
	}
	const moved = relocateItem(m, original, requireSlot(m, 'legs'))!;
	for (const engine of engines) {
		const zip = await buildExport(project, {
			...exportOptions(engine),
			look: { items: { legs: moved.id }, variants: {} },
			includeEditable: engine === 'generic'
		});
		expect(zip.kind, `${engine}: ${zip.errors.join(', ')}`).toBe('requested');
		if (zip.kind !== 'requested' || engine !== 'generic') continue;
		const exported = zip.entries.find(({ name }) => name === 'manifest.json')!;
		const manifest: Manifest = JSON.parse(new TextDecoder().decode(exported.data as Uint8Array));
		const saved = manifest.items.find(({ id }) => id === moved.id)!;
		expect(saved.slot).toBe('legs');
		expect(saved.layers.map(({ id }) => id)).toEqual(['fg', 'bg']);
		expect(saved.drawnFor).toBeUndefined();
		const reopened = (await readCharacterZip(zip.zip!)).project;
		expect(reopened.manifest.items.find(({ id }) => id === moved.id)).toMatchObject({
			drawnFor: moved.drawnFor,
			layers: moved.layers,
			slot: 'legs'
		});
	}
});
