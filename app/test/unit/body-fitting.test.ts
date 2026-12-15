import { expect, test } from 'vitest';
import { composeCell } from '../../src/lib/compose/compose.ts';
import { planBodyEdit } from '../../src/lib/frames/body-edit.ts';
import { planBodyFittingConfirmation } from '../../src/lib/frames/body-fit-record.ts';
import {
	composeFittingPreview,
	fittingExportExclusions,
	fittingSelectionForCell,
	prepareBodyFitting,
	projectBodyFitting
} from '../../src/lib/frames/body-fitting.ts';
import { applyBodyEdit } from '../../src/lib/frames/body-revision.ts';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import { flipH } from '../../src/lib/rig/mirror.ts';
import { cellHash } from '../../src/lib/rig/rig.ts';
import { recolor } from '../../src/lib/runtime/colors.js';
import type { CellKey, Item, Project } from '../../src/lib/store/manifest.ts';
import {
	advancePlayback,
	buildPresentation,
	renderPresentation,
	resolvePreview
} from '../../src/studio/experience/presentation.ts';
import { equipmentFixture } from './equipment-fixture.ts';

const target = { clip: 'walk', direction: 'east', cell: 1 } as const;
const bodyPixel = 50 * 64 + 20;
const hatPixel = 18 * 64 + 20;
const hairPixel = 16 * 64 + 19;
const pinPixel = 24 * 64 + 22;

function pixel(image: Img, index: number) {
	return Array.from(image.data.subarray(index * 4, index * 4 + 4));
}

async function fixture(storedMirrorAlreadyMatches = false) {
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
	if (storedMirrorAlreadyMatches) {
		const mirror = flipH(after);
		const hash = await cellHash(mirror);
		images.set(hash, mirror);
		body.layers[0].cells!.walk.west = [null, hash];
	}
	const hatArt = hat.layers[0].cells!.rest.south![0]!;
	hat.layers[0].cells!.walk = { east: [hatArt, hatArt] };
	hat.coverage!.push('walk/east/0', 'walk/east/1');
	hat.baseCut = { rest: { south: [[bodyPixel]] }, walk: { east: [[bodyPixel], [bodyPixel]] } };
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

test('projects successive accepted edits at source and linked mirror cells while keeping unaffected cuts', async () => {
	const { project, staged, preview } = await fixture();
	const other = { ...target, cell: 0 };
	const original = project.images.get(project.manifest.items[0].layers[0].cells!.walk.east![0]!)!;
	const edited = { ...original, data: original.data.slice() };
	edited.data[bodyPixel * 4] += 2;
	const plan = (await planBodyEdit(preview, other, original, edited))!;
	const second = await applyBodyEdit(preview, plan, 'body-r2', staged.bodyFitting);
	const accepted: Project = {
		manifest: second.manifest,
		images: new Map([...preview.images, ...second.images])
	};
	const outfit = accepted.manifest.presets[0].items;
	const originalOutfit = { ...outfit };
	const fitting = structuredClone(second.bodyFitting);

	for (const cell of [0, 1])
		for (const dir of ['east', 'west'] as const) {
			const projected = projectBodyFitting(accepted, outfit, fitting, `walk/${dir}/${cell}`);
			expect(projected.items.head).toBeUndefined();
			const image = composeCell(projected.project, projected.items, 'walk', dir, cell);
			const displayed = (index: number) => (dir === 'east' ? index : index - 2 * (index % 64) + 63);
			expect(pixel(image, displayed(bodyPixel))).toEqual([182 - cell, 120, 90, 255]);
			expect(pixel(image, displayed(hatPixel))[3]).toBe(0);
			expect(pixel(image, displayed(pinPixel))[3]).toBe(255);
		}

	const colored = recolor(accepted, { hat: 'blue', 'spare-hat': 'red' });
	const projected = projectBodyFitting(colored, outfit, fitting, 'rest/south/0');
	const [body, hat] = accepted.manifest.items;
	expect(projected.project.manifest.rig).toBe(accepted.manifest.rig);
	expect(projected.project.manifest.items[0]).toBe(body);
	expect(projected.project.manifest.items[1].layers).toBe(hat.layers);
	expect(projected.project.layerImages).toBe(colored.layerImages);
	expect(projected.items).toBe(outfit);
	const unaffected = composeCell(projected.project, projected.items, 'rest', 'south', 0);
	expect(pixel(unaffected, bodyPixel)[3]).toBe(0);
	expect(pixel(unaffected, hatPixel)).toEqual([0, 0, 255, 255]);
	expect(pixel(composeCell(colored, outfit, 'rest', 'south', 0), bodyPixel)[3]).toBe(255);
	expect(hat.baseHash).toBe(project.manifest.rig.baseHash);
	expect(outfit).toEqual(originalOutfit);
});

test('uses the displayed mirror key when a linked stored mirror already matched the body edit', async () => {
	const { preview, staged } = await fixture(true);
	const outfit = preview.manifest.presets[0].items;
	const east = projectBodyFitting(preview, outfit, staged.bodyFitting, 'walk/east/1');
	const west = projectBodyFitting(preview, outfit, staged.bodyFitting, 'walk/west/1');
	expect(east.items.head).toBeUndefined();
	expect(west.items.head).toBe('hat');
	const image = composeCell(west.project, west.items, 'walk', 'west', 1);
	expect(pixel(image, 50 * 64 + 43)[3]).toBe(0);
	expect(pixel(image, 18 * 64 + 43)[3]).toBe(255);
});

test('preview restores a reviewed mirror independently and keeps it visible through an edit at another cell', async () => {
	const { preview, staged } = await fixture();
	const outfit = preview.manifest.presets[0].items;
	const { bodyFitting } = (await planBodyFittingConfirmation(preview, staged.bodyFitting, {
		itemId: 'hat',
		key: 'walk/west/1',
		revisionId: 'body-r1'
	}))!;
	const select = prepareBodyFitting(preview, outfit, bodyFitting);
	expect(select('walk/east/1').items.head).toBeUndefined();
	const mirror = select('walk/west/1');
	const image = composeCell(mirror.project, mirror.items, 'walk', 'west', 1);
	expect(pixel(image, 18 * 64 + 43)[3]).toBe(255);
	expect(pixel(image, 50 * 64 + 43)[3]).toBe(0);

	const before = preview.images.get(preview.manifest.items[0].layers[0].cells!.walk.east![0]!)!;
	const after = { ...before, data: before.data.slice() };
	after.data[bodyPixel * 4] += 2;
	const plan = (await planBodyEdit(preview, { ...target, cell: 0 }, before, after))!;
	const next = await applyBodyEdit(preview, plan, 'body-r2', bodyFitting);
	const accepted = {
		manifest: next.manifest,
		images: new Map([...preview.images, ...next.images])
	};
	const nextSelection = prepareBodyFitting(accepted, outfit, next.bodyFitting);
	expect(nextSelection('walk/west/1').items.head).toBe('hat');
	expect(nextSelection('walk/west/0').items.head).toBeUndefined();
});

test('withholds gear with ambiguous recorded fitting and preserves the existing stale preview', async () => {
	const { project, preview, staged } = await fixture();
	const outfit = preview.manifest.presets[0].items;
	const fitting = staged.bodyFitting;
	const hat = preview.manifest.items[1];
	const changedGear: Project = {
		...preview,
		manifest: {
			...preview.manifest,
			items: preview.manifest.items.map((item) =>
				item === hat ? { ...item, baseCut: undefined } : item
			)
		}
	};
	for (const [current, record] of [
		[preview, { ...fitting, revisionId: 'wrong-revision' }],
		[project, fitting],
		[changedGear, fitting],
		[preview, { ...fitting, carried: [...fitting.carried, fitting.carried[0]] }]
	] satisfies [Project, typeof fitting][]) {
		const projected = projectBodyFitting(current, outfit, record, 'rest/south/0');
		expect(projected.items.head).toBeUndefined();
		expect(projected.project.images).toBe(current.images);
		expect(projected.project.manifest.items.find(({ id }) => id === hat.id)).toBe(
			current.manifest.items.find(({ id }) => id === hat.id)
		);
	}

	const stale: Project = {
		...preview,
		manifest: {
			...preview.manifest,
			items: preview.manifest.items.map((item) =>
				item === hat ? { ...item, status: 'stale' } : item
			)
		}
	};
	const projected = projectBodyFitting(stale, outfit, fitting, 'rest/south/0');
	expect(projected.project.manifest.items.find(({ id }) => id === hat.id)).toBe(
		stale.manifest.items.find(({ id }) => id === hat.id)
	);
	expect(projected.items).toBe(outfit);
	const image = composeCell(projected.project, projected.items, 'rest', 'south', 0);
	expect(pixel(image, hatPixel)[3]).toBe(255);
	expect(pixel(image, bodyPixel)[3]).toBe(255);
});

test('Studio projects accepted fitting on the displayed animation cell before visibility and cuts', async () => {
	const { preview, staged } = await fixture();
	const outfit = Object.freeze({ ...preview.manifest.presets[0].items });
	const select = prepareBodyFitting(preview, outfit, staged.bodyFitting);
	expect(select('walk/east/1')).toBe(select('walk/east/1'));
	expect(select('walk/east/1').project).toBe(select('walk/east/0').project);

	const available = buildPresentation(preview, { bodyFitting: staged.bodyFitting });
	const pose = resolvePreview(available, { clip: 'walk', direction: 'east' });
	const first = advancePlayback(pose, undefined, 0);
	const next = advancePlayback(pose, first, 100);
	const repeat = advancePlayback(pose, next, 100);
	expect([first.cell, next.cell, repeat.cell]).toEqual([1, 0, 1]);

	const pending = renderPresentation(available, outfit, pose, first.cell);
	const unaffected = renderPresentation(available, outfit, pose, next.cell);
	expect(pixel(pending.image!, bodyPixel)).toEqual([181, 120, 90, 255]);
	expect(pixel(pending.image!, hatPixel)[3]).toBe(0);
	expect(pixel(pending.image!, pinPixel)[3]).toBe(255);
	expect(pixel(unaffected.image!, bodyPixel)[3]).toBe(0);
	expect(pixel(unaffected.image!, hatPixel)[3]).toBe(255);
	expect(pixel(unaffected.image!, pinPixel)[3]).toBe(0);
	expect(renderPresentation(available, outfit, pose, repeat.cell).image).toEqual(pending.image);
	expect(pending.composition?.items.head).toBeUndefined();
	expect(unaffected.composition?.items.head).toBe('hat');
	expect(pending.composition?.project).toBe(unaffected.composition?.project);
	expect(outfit.head).toBe('hat');
});
