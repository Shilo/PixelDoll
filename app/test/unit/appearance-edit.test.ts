import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { loadFixture } from '../../src/lib/compose/fixture.ts';
import { cellImg, composeCell, layerFrame } from '../../src/lib/compose/compose.ts';
import { validate } from '../../src/lib/export/generic.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { relocateItem } from '../../src/lib/items/relocate.ts';
import { itemAnimationSlot, requireSlot } from '../../src/lib/items/slots.ts';
import { DEFAULT_MOVE, cellHash } from '../../src/lib/rig/rig.ts';
import { projectEntries, readCharacterZip } from '../../src/lib/store/import.ts';
import { zip } from '../../src/lib/store/zip.ts';
import {
	appearancePrompt,
	appearanceSource,
	editedCharacter,
	editedItem
} from '../../src/studio/appearanceSource.ts';

const fixture = () =>
	loadFixture((path) => readFile(new URL(`../../public/fixtures/s2/${path}`, import.meta.url)));

test('an imported character without Standing can use its first complete move as the source', async () => {
	const project = await fixture();
	// The bundled demo has Standing; take it away to stand in for an import that has none.
	const { rig, items } = project.manifest;
	rig.animations = rig.animations.filter(({ id }) => id !== DEFAULT_MOVE);
	for (const item of items) for (const layer of item.layers) delete layer.cells![DEFAULT_MOVE];
	const standing = await appearanceSource(project, { projectId: 'rig-imported' });
	expect(standing?.clip).toBe('walk');
	expect(standing?.views.map(({ direction }) => direction)).toEqual(['south', 'east', 'north']);
});

test('publishes edited Standing as a new character without carrying move art, skeletons, gear or mirror requests', async () => {
	const source = await fixture();
	const { rig, items } = source.manifest;
	const original = items.find(({ id }) => id === rig.baseItem)!;
	// The bundled demo stands on its first walk frame (fixture-standing.test.ts).
	expect(original.layers[0].cells![DEFAULT_MOVE]).toBeTruthy();
	const target = { projectId: 'rig-source' };
	const frozen = await appearanceSource(source, target);
	expect(frozen?.views.map(({ direction }) => direction)).toEqual(['south', 'east', 'north']);
	const results = await Promise.all(
		frozen!.views.map(async ({ direction, image }) => {
			const changed = structuredClone(image);
			for (let i = 0; i < changed.data.length; i += 4)
				if (changed.data[i + 3]) changed.data[i] ^= 1;
			return { direction, image: changed, hash: await cellHash(changed) };
		})
	);
	const copy = await editedCharacter(source, results, 'Change the shirt', []);
	expect(validate(copy)).toEqual([]);
	const reread = await readCharacterZip(await zip(await projectEntries(copy)));
	const after = await appearanceSource(reread.project, target);
	expect(after?.views.map(({ hash }) => hash)).toEqual(results.map(({ hash }) => hash));
	expect(reread.project.manifest.rig.pivot).toEqual(rig.pivot);
	expect(reread.project.manifest.rig.animations.map(({ id }) => id)).toEqual([DEFAULT_MOVE]);
	expect(reread.project.manifest.rig.rest).toBeUndefined();
	expect(reread.project.manifest.items).toHaveLength(1);
	expect(rig.animations.some(({ id }) => id === 'walk')).toBe(true);
	expect((await appearanceSource(source, target))?.version).toBe(frozen?.version);
});

test.each([false, true])(
	'edits a padded item and keeps the reviewed move frame and pivot (reassigned: %s)',
	async (reassigned) => {
		const project = await fixture();
		const { rig, items } = project.manifest;
		const item = items.find(({ slot }) => slot === 'main_hand')!;
		const layer = item.layers[0];
		item.layers = [layer];
		layer.cell = { w: 96, h: 96 };
		layer.pivot = { x: rig.pivot.x + 16, y: rig.pivot.y + 16 };
		const pixels = makeImg(96, 96);
		pixels.data.set([218, 185, 143, 255], (54 * 96 + 55) * 4);
		const originalHash = await cellHash(pixels);
		project.images.set(originalHash, pixels);
		layer.cells = { walk: { south: [originalHash] } };
		item.prompt = '';
		const selected = reassigned
			? relocateItem(project.manifest, item, requireSlot(project.manifest, 'legs'))!
			: item;
		const source = await appearanceSource(project, {
			projectId: 'rig-source',
			itemId: item.id,
			clip: 'walk'
		});
		expect(source?.size).toEqual({ width: 96, height: 96 });
		expect(source?.views.map(({ hash }) => hash)).toEqual([originalHash]);
		const changed = structuredClone(pixels);
		changed.data.set([233, 185, 100, 255], (55 * 96 + 55) * 4);
		const hash = await cellHash(changed);
		const result = await editedItem(
			project,
			source!,
			[{ hash, direction: 'south', image: changed }],
			'edited-sword',
			'Edited sword',
			'Change the hilt',
			[]
		);
		expect(result.item.coverage).toEqual(['walk/south/0']);
		expect(result.item).not.toHaveProperty('untucks');
		expect(result.item).not.toHaveProperty('follow');
		expect(result.item.slot).toBe(selected.slot);
		expect(result.item.drawnFor).toBe(selected.drawnFor);
		expect(itemAnimationSlot(project.manifest, result.item).anchor).toBe('hand_r');
		expect(layerFrame(rig, result.item.layers[0])).toEqual(layerFrame(rig, layer));
		expect(result.item.id).not.toBe(item.id);
		expect(result.item.layers[0].cells!.walk!.south).toEqual([hash]);
		expect(cellImg(project, layer, 'walk', 'south', 0)).toBe(pixels);
		const combined = {
			manifest: { ...project.manifest, items: [...items, result.item] },
			images: new Map([...project.images, ...result.images])
		};
		expect(
			composeCell(
				combined,
				{ [item.slot]: result.item.id },
				'walk',
				'south',
				0,
				layerFrame(rig, layer)
			).w
		).toBe(96);
	}
);

test('a standing item recolor keeps its alignment and survives unrelated body frames', async () => {
	const project = await fixture();
	const { rig, items } = project.manifest;
	const body = items.find(({ id }) => id === rig.baseItem)!;
	const hat = items.find(({ id }) => id === 'hat_wizard')!;
	for (const item of [body, hat])
		for (const layer of item.layers)
			layer.cells![DEFAULT_MOVE] = { south: [layer.cells!.walk!.south![0]] };
	hat.baseCut = { [DEFAULT_MOVE]: { south: [[11]] } };
	hat.anchorCell = 'default/south/0';

	const target = { projectId: 'rig-source', itemId: hat.id };
	const defaultRules = (await appearanceSource(project, target))!;
	hat.untucks = ['hair'];
	hat.follow = 'off';
	hat.keepInHand = true;
	expect((await appearanceSource(project, target))?.version).toBe(defaultRules.version);
	hat.hides = ['face'];
	const source = (await appearanceSource(project, target))!;
	expect(source.version).not.toBe(defaultRules.version);
	rig.baseHash = hat.baseHash = 'sha256:with-another-move';
	expect((await appearanceSource(project, target))?.version).toBe(source.version);

	const recolor = structuredClone(source.views[0].image);
	const pixel = recolor.data.findIndex((value, i) => i % 4 === 3 && value > 0);
	recolor.data[pixel - 3] ^= 1;
	const variant = async (image: typeof recolor) =>
		editedItem(
			project,
			source,
			[{ direction: 'south', image, hash: await cellHash(image) }],
			'edited-hat',
			'Red hat',
			'Red hat',
			[]
		);
	const edited = await variant(recolor);
	expect(edited.item).toMatchObject({
		hides: ['face'],
		untucks: ['hair'],
		follow: 'off',
		keepInHand: true
	});
	expect(edited.item.untucks).not.toBe(hat.untucks);
	expect(edited.item.baseCut).toEqual(hat.baseCut);
	expect(edited.item.anchorCell).toBe(hat.anchorCell);
	recolor.data[pixel] = 0;
	expect((await variant(recolor)).item.baseCut).toBeUndefined();

	body.layers[0].cells![DEFAULT_MOVE].south = [body.layers[0].cells!.walk!.south![1]];
	expect((await appearanceSource(project, target))?.version).not.toBe(source.version);
});

test('character presets change clothing without asking for a new pose or hairstyle', () => {
	expect(appearancePrompt('underwear', '', false)).toContain('plain white underwear');
	expect(appearancePrompt('bare', '', false)).toContain('nothing worn');
	expect(appearancePrompt('custom', '  ', false)).toBe('');
	expect(appearancePrompt('custom', 'Change the hilt', true)).toContain('only the equipment');
});
