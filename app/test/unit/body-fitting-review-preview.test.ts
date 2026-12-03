import { expect, test } from 'vitest';
import { planBodyEdit } from '../../src/lib/frames/body-edit.ts';
import { prepareBodyFittingReviewPreview } from '../../src/lib/frames/body-fitting-review-preview.ts';
import { applyBodyEdit } from '../../src/lib/frames/body-revision.ts';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import { cellHash } from '../../src/lib/rig/rig.ts';
import type { Project } from '../../src/lib/store/manifest.ts';
import { equipmentFixture } from './equipment-fixture.ts';

const source = { itemId: 'hat', key: 'walk/east/1', revisionId: 'body-r1' } as const;
const mirror = { ...source, key: 'walk/west/1' } as const;
const bodyIndex = 50 * 64 + 20;
const cutIndex = bodyIndex + 1;
const gearColor = [90, 40, 10, 255];
const bodyColor = [181, 120, 90, 255];

function pixel({ w, data }: Img, x: number, y: number) {
	const offset = (y * w + x) * 4;
	return [...data.subarray(offset, offset + 4)];
}

async function fixture(transparent = false) {
	const { manifest, images } = await equipmentFixture();
	const { rig } = manifest;
	const [body, hat] = manifest.items;
	rig.directions.push({ id: 'east' }, { id: 'west', mirrorOf: 'east' });
	rig.animations.push({
		id: 'walk',
		cells: 2,
		frames: [
			{ cell: 1, ms: 100 },
			{ cell: 0, ms: 100 }
		],
		loop: true
	});
	const before = { ...images.get(body.layers[0].cells!.rest.south![0]!)! };
	before.data = before.data.slice();
	before.data.set([30, 20, 10, 255], cutIndex * 4);
	const original = await cellHash(before);
	images.set(original, before);
	body.layers[0].cells!.walk = { east: [original, original] };
	const after = { ...before, data: before.data.slice() };
	after.data.set(bodyColor, bodyIndex * 4);

	const gear = makeImg(80, 68);
	gear.data.set(gearColor);
	const hash = await cellHash(gear);
	images.set(hash, gear);
	const main = hat.layers[0];
	main.cell = { w: gear.w, h: gear.h };
	main.pivot = { x: 42, y: 58 };
	main.cells!.walk = { east: [null, transparent ? null : hash] };
	const second = makeImg(64, 64);
	second.data.set(gearColor, 4);
	const secondHash = await cellHash(second);
	images.set(secondHash, second);
	hat.layers.push({
		id: 'bg',
		role: 'bg',
		z: 5,
		cells: { walk: { east: [null, transparent ? null : secondHash], west: [null, null] } }
	});
	hat.coverage!.push(source.key, mirror.key);
	hat.baseCut = { walk: { east: [null, [cutIndex]] } };

	// This outfit item would hide body pixels and enlarge the union if included.
	manifest.slots.push({ id: 'accessory', class: 'rigid', z: 140 });
	manifest.items.push({
		...hat,
		id: 'other',
		slot: 'accessory',
		hides: ['body'],
		layers: [{ ...main, cell: { w: 120, h: 100 }, cells: {} }]
	});
	manifest.presets[0].items.accessory = 'other';

	const project = { manifest, images };
	const plan = (await planBodyEdit(
		project,
		{ clip: 'walk', direction: 'east', cell: 1 },
		before,
		after
	))!;
	const staged = await applyBodyEdit(project, plan, source.revisionId);
	const accepted: Project = {
		manifest: staged.manifest,
		images: new Map([...images, ...staged.images]),
		// Diagnostic art comes from the verified source pixels even in a colored Studio view.
		layerImages: new Map([[main, new Map([[hash, makeImg(gear.w, gear.h)]])]])
	};
	return { accepted, fitting: staged.bodyFitting, gearHash: hash };
}

test('shows the exact source and mirror with padded gear and the canonical body cut', async () => {
	const { accepted, fitting } = await fixture();
	const before = structuredClone(accepted);
	const oldFitting = structuredClone(fitting);
	const east = (await prepareBodyFittingReviewPreview(accepted, fitting, source))!;
	const west = (await prepareBodyFittingReviewPreview(accepted, fitting, mirror))!;

	expect(east.receipt).toMatchObject({ ...source, kind: 'exact-compatible' });
	expect(west.receipt).toMatchObject({ ...mirror, kind: 'exact-compatible' });
	expect(east.frame).toEqual({ w: 80, h: 68, x: 42, y: 58 });
	expect(west.frame).toEqual(east.frame);
	expect(pixel(east.image, 0, 0)).toEqual(gearColor);
	expect(pixel(west.image, 79, 0)).toEqual(gearColor);
	expect(pixel(east.image, 11, 2)).toEqual(gearColor);
	expect(pixel(west.image, 72, 2)[3]).toBe(0);
	expect(pixel(east.image, 30, 52)).toEqual(bodyColor);
	expect(pixel(west.image, 53, 52)).toEqual(bodyColor);
	expect(pixel(east.image, 31, 52)[3]).toBe(0);
	expect(pixel(west.image, 52, 52)[3]).toBe(0);

	east.image.data.fill(0);
	expect(accepted).toEqual(before);
	expect(fitting).toEqual(oldFitting);
});

test('keeps explicit transparent parts eligible and applies their body cut', async () => {
	const { accepted, fitting } = await fixture(true);
	const preview = (await prepareBodyFittingReviewPreview(accepted, fitting, mirror))!;

	expect(preview.receipt).toMatchObject(mirror);
	expect(pixel(preview.image, 79, 0)[3]).toBe(0);
	expect(pixel(preview.image, 53, 52)).toEqual(bodyColor);
	expect(pixel(preview.image, 52, 52)[3]).toBe(0);
});

test('requires the exact pending scope and verified artwork', async () => {
	const { accepted, fitting, gearHash } = await fixture();
	expect(
		await prepareBodyFittingReviewPreview(accepted, fitting, { ...source, key: 'walk/east/0' })
	).toBeUndefined();
	expect(
		await prepareBodyFittingReviewPreview(accepted, fitting, { ...source, revisionId: 'body-r0' })
	).toBeUndefined();
	accepted.images.delete(gearHash);
	expect(await prepareBodyFittingReviewPreview(accepted, fitting, source)).toBeUndefined();
});
