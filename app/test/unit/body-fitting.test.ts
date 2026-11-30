import { expect, test } from 'vitest';
import { planBodyEdit } from '../../src/lib/frames/body-edit.ts';
import {
	composeFittingPreview,
	fittingExportExclusions,
	fittingSelectionForCell
} from '../../src/lib/frames/body-fitting.ts';
import { applyBodyEdit } from '../../src/lib/frames/body-revision.ts';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import { cellHash } from '../../src/lib/rig/rig.ts';
import type { CellKey, Item } from '../../src/lib/store/manifest.ts';
import { equipmentFixture } from './equipment-fixture.ts';

const target = { clip: 'walk', direction: 'east', cell: 1 } as const;
const bodyPixel = 50 * 64 + 20;
const hatPixel = 18 * 64 + 20;
const hairPixel = 16 * 64 + 19;
const pinPixel = 24 * 64 + 22;

function pixel(image: Img, index: number) {
	return Array.from(image.data.subarray(index * 4, index * 4 + 4));
}

async function fixture() {
	const project = await equipmentFixture();
	const { manifest, images } = project;
	const { items, rig, slots, presets } = manifest;
	const [body, hat] = items;
	const original = body.layers[0].cells!.rest.south![0]!;
	const before = images.get(original)!;
	const after = { ...before, data: before.data.slice() };
	after.data[bodyPixel * 4] += 1;
	rig.directions.push({ id: 'east' }, { id: 'west', mirrorOf: 'east' });
	rig.animations.push({
		id: 'walk',
		cells: 2,
		frames: [1, 0, 1].map((cell) => ({ cell, ms: 100 })),
		loop: true
	});
	body.layers[0].cells!.walk = { east: [original, original] };
	const hatArt = hat.layers[0].cells!.rest.south![0]!;
	hat.layers[0].cells!.walk = { east: [hatArt, hatArt] };
	hat.coverage!.push('walk/east/0', 'walk/east/1');
	hat.baseCut = { walk: { east: [[bodyPixel], [bodyPixel]] } };
	hat.hides = ['accessory'];
	slots[1].clips = ['hair'];
	slots.push({ id: 'hair', class: 'worn', z: 120 }, { id: 'accessory', class: 'rigid', z: 140 });

	const gear = async (
		id: string,
		slot: string,
		index: number,
		coverage: CellKey[]
	): Promise<Item> => {
		const art = makeImg(64, 64);
		art.data.set([95, 47, 25, 255], index * 4);
		const hash = await cellHash(art);
		images.set(hash, art);
		return {
			...hat,
			id,
			name: id,
			slot,
			materials: [id],
			baseCut: undefined,
			hides: undefined,
			coverage,
			layers: [{ id: 'main', role: 'fg', z: 120, cells: { walk: { east: [hash, hash] } } }]
		};
	};
	const hair = await gear('hair', 'hair', hairPixel, ['walk/east/0']);
	const pin = await gear('pin', 'accessory', pinPixel, ['walk/east/0', 'walk/east/1']);
	pin.baseHash = await cellHash(makeImg(64, 64));
	const spareHat = { ...structuredClone(hat), id: 'spare-hat', materials: ['spare-hat'] };
	items.push(hair, pin, spareHat);
	manifest.materials.push({ ...manifest.materials[1], id: 'spare-hat', owner: 'spare-hat' });
	manifest.materials.push({
		id: 'hair',
		owner: 'hair',
		label: 'Hair',
		ramp: ['#5f2f19'],
		variants: {},
		linkTo: 'hat'
	});
	Object.assign(presets[0].items, { hair: hair.id, accessory: pin.id });

	const plan = (await planBodyEdit(project, target, before, after))!;
	const staged = await applyBodyEdit(project, plan, 'body-r1');
	return {
		project,
		staged,
		preview: { manifest: staged.manifest, images: new Map([...images, ...staged.images]) }
	};
}

test('filters equipped slots before composition at the actual source cell', async () => {
	const { project, staged, preview } = await fixture();
	const outfit = staged.manifest.presets[0].items;
	const original = { ...outfit };
	const selection = (key: CellKey) =>
		fittingSelectionForCell(staged.manifest, outfit, staged.unresolvedFitting, key);

	expect(selection('walk/east/0')).toBe(outfit);
	expect(selection('walk/east/1')).toEqual({ body: 'base', hair: 'hair', accessory: 'pin' });
	expect(selection('walk/west/1')).toEqual(selection('walk/east/1'));

	const fittingPreview = (cell: number) =>
		composeFittingPreview(
			preview,
			project.manifest.rig.baseHash,
			outfit,
			staged.unresolvedFitting,
			'walk',
			'east',
			cell
		);
	const edited = fittingPreview(1);
	expect(pixel(edited, bodyPixel)).toEqual([181, 120, 90, 255]);
	expect(pixel(edited, hatPixel)[3]).toBe(0);
	expect(pixel(edited, hairPixel)[3]).toBe(255);
	expect(pixel(edited, pinPixel)[3]).toBe(255);
	const unaffected = fittingPreview(0);
	expect(pixel(unaffected, bodyPixel)[3]).toBe(0);
	expect(pixel(unaffected, hatPixel)[3]).toBe(255);
	expect(pixel(unaffected, hairPixel)[3]).toBe(0);
	expect(pixel(unaffected, pinPixel)[3]).toBe(0);

	expect(outfit).toEqual(original);
});

test('reports each previously current affected item once and preserves editable data', async () => {
	const { project, staged, preview } = await fixture();
	const editable = structuredClone(preview);
	expect(staged.unresolvedFitting).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ itemId: 'hair', key: 'walk/east/1', priorFit: 'missing' }),
			expect.objectContaining({ itemId: 'pin', key: 'walk/east/1', priorFit: 'stale' })
		])
	);
	expect(fittingExportExclusions(staged.manifest, staged.unresolvedFitting)).toEqual([
		'hat',
		'spare-hat'
	]);
	expect(preview).toEqual(editable);
	expect(preview.manifest.items.slice(1)).toEqual(project.manifest.items.slice(1));
	expect(preview.manifest.presets[0].items.head).toBe('hat');
	expect(preview.manifest.materials.find(({ id }) => id === 'hair')?.linkTo).toBe('hat');
	expect(preview.images.get(staged.unresolvedFitting[0].beforeBody!)).toBeDefined();
});
