import { expect, test } from 'vitest';
import { equipped, tuckedId } from '../../src/lib/runtime/paperdoll.js';
import { paletteMap, variantOf } from '../../src/lib/runtime/colors.js';
import { projectBodyFittingForExport } from '../../src/lib/export/body-fitting.ts';
import { buildExport } from '../../src/lib/export/build.ts';
import { exportFiles } from '../../src/lib/export/export.ts';
import { exportManifest, validate } from '../../src/lib/export/generic.ts';
import { planBodyEdit } from '../../src/lib/frames/body-edit.ts';
import { planBodyFittingConfirmation } from '../../src/lib/frames/body-fit-record.ts';
import { applyBodyEdit } from '../../src/lib/frames/body-revision.ts';
import { baseHashOf, cellHash, storedCellHashes } from '../../src/lib/rig/rig.ts';
import { defaultExportSettings } from '../../src/lib/store/export-settings.ts';
import { readCharacterZip } from '../../src/lib/store/import.ts';
import type { Item, Manifest } from '../../src/lib/store/manifest.ts';
import { equipmentFixture } from './equipment-fixture.ts';

test('engine projection excludes pending gear before baking and keeps the unaffected gear and linked colors', async () => {
	const project = await equipmentFixture();
	const { manifest } = project;
	const [body, hat] = manifest.items;
	const original = body.layers[0].cells!.rest.south![0]!;
	const before = project.images.get(original)!;
	const after = { ...before, data: before.data.slice() };
	after.data[(50 * 64 + 20) * 4]++;
	const scarf: Item = {
		...structuredClone(hat),
		id: 'scarf',
		name: 'Scarf',
		slot: 'neck',
		materials: ['scarf']
	};
	hat.name = 'Hat';
	manifest.items.push(scarf);
	manifest.slots.push({ id: 'neck', class: 'worn', z: 120 });
	manifest.slots[1].clips = ['body', 'neck'];
	manifest.materials[1].defaultVariant = 'blue';
	manifest.materials.push({
		id: 'scarf',
		owner: 'scarf',
		label: 'Fabric',
		ramp: ['#787878'],
		variants: { blue: ['#223399'], red: ['#992233'] },
		defaultVariant: 'red',
		linkTo: 'hat'
	});
	manifest.materials[0].linkTo = 'scarf';
	manifest.presets = [
		{
			id: 'current',
			name: 'Current',
			items: { body: 'base', head: 'hat', neck: 'scarf' },
			variants: { hat: '' }
		},
		{ id: 'red', name: 'Red', items: { neck: 'scarf' }, variants: { hat: 'red' } },
		{ id: 'default', name: 'Default', items: { head: 'hat', neck: 'scarf' }, variants: {} }
	];
	manifest.rig.animations.push({
		id: 'walk',
		cells: 1,
		frames: [{ cell: 0, ms: 100 }],
		loop: true
	});
	body.layers[0].cells!.walk = { south: [original] };
	hat.layers[0].cells!.walk = { south: hat.layers[0].cells!.rest.south!.slice() };
	hat.coverage!.push('walk/south/0');
	manifest.rig.baseHash = await baseHashOf(
		manifest.rig,
		storedCellHashes(manifest.rig, body.layers[0].cells)
	);
	for (const item of manifest.items) item.baseHash = manifest.rig.baseHash;

	const plan = (await planBodyEdit(
		project,
		{ clip: 'walk', direction: 'south', cell: 0 },
		before,
		after
	))!;
	const staged = await applyBodyEdit(project, plan, 'body-r1');
	const accepted = staged.manifest;
	const [newBody] = accepted.items;
	accepted.items.push(
		{ ...newBody, id: tuckedId('base', 'hat'), variantOf: 'base', under: 'hat' },
		{
			...scarf,
			id: tuckedId('scarf', 'hat'),
			variantOf: 'scarf',
			under: 'hat',
			baseHash: accepted.rig.baseHash
		}
	);
	const snapshot = structuredClone(accepted);
	const originalFitting = structuredClone(staged.bodyFitting);
	const unstaged = projectBodyFittingForExport(accepted);
	expect(unstaged).toEqual({ manifest: accepted, excludedItems: [], affectedOutfits: [] });
	expect(unstaged.manifest).toBe(accepted);

	const projected = projectBodyFittingForExport(accepted, staged.bodyFitting);
	expect(projected.excludedItems).toEqual([{ id: 'hat', name: 'Hat' }]);
	expect(projected.affectedOutfits).toEqual([
		{ id: 'current', name: 'Current', itemIds: ['hat'] },
		{ id: 'default', name: 'Default', itemIds: ['hat'] }
	]);
	expect(projected.manifest.items).toEqual([newBody, { ...scarf, baseHash: newBody.baseHash }]);
	expect(projected.manifest.presets.map(({ items }) => items)).toEqual([
		{ body: 'base', neck: 'scarf' },
		{ neck: 'scarf' },
		{ neck: 'scarf' }
	]);
	expect(projected.manifest.presets.map(({ variants }) => variants)).toEqual([
		{ scarf: '' },
		{ scarf: 'red' },
		{ scarf: 'blue' }
	]);
	const engine = {
		manifest: projected.manifest,
		images: new Map([...project.images, ...staged.images])
	};
	expect(validate(engine)).toEqual([]);
	const exported = exportManifest(engine, { engines: ['generic'], baked: true }).manifest;
	const kept = exported.items.find(({ id }) => id === 'scarf')!;
	expect(exported.materials.map(({ id, linkTo }) => [id, linkTo])).toEqual([
		['base', 'scarf'],
		['scarf', undefined]
	]);
	expect(variantOf(exported, {}, 'scarf')).toBe('blue');
	const palettes = [new Map(), new Map([[0x787878, 0x992233]]), new Map([[0x787878, 0x223399]])];
	for (const [index, preset] of exported.presets.entries()) {
		expect(equipped(exported, preset.items).map(({ id }) => id)).toEqual(['base', 'scarf']);
		expect(paletteMap(exported, kept, preset.variants)).toEqual(palettes[index]);
	}
	const advanced = structuredClone(accepted);
	advanced.items.find(({ id }) => id === 'hat')!.baseHash = advanced.rig.baseHash;
	expect(projectBodyFittingForExport(advanced, staged.bodyFitting).excludedItems).toEqual(
		projected.excludedItems
	);
	const ambiguous = structuredClone(staged.bodyFitting);
	ambiguous.carried.push(...structuredClone(ambiguous.carried));
	const ambiguousProjection = projectBodyFittingForExport(accepted, ambiguous);
	expect(ambiguousProjection.excludedItems).toEqual(projected.excludedItems);
	expect(ambiguousProjection.manifest.items.find(({ id }) => id === 'scarf')?.baseHash).toBe(
		scarf.baseHash
	);
	const staleProjection = projectBodyFittingForExport(accepted, {
		...staged.bodyFitting,
		body: ''
	});
	expect(staleProjection.excludedItems).toEqual(projected.excludedItems);
	expect(staleProjection.manifest.items.find(({ id }) => id === 'scarf')?.baseHash).toBe(
		scarf.baseHash
	);
	expect(accepted).toEqual(snapshot);
	expect(staged.bodyFitting).toEqual(originalFitting);
	const packed = await exportFiles(
		{ manifest: accepted, images: engine.images },
		{
			engines: ['generic'],
			baked: true,
			projectData: { bodyFitting: staged.bodyFitting }
		}
	);
	expect(packed.errors).toEqual([]);
	expect(packed.warnings).toContain(
		'Hat: Left out of the game files until its fit on the edited body is reviewed.'
	);
	const json = (name: string) =>
		JSON.parse(new TextDecoder().decode(packed.entries.find((entry) => entry.name === name)!.data));
	const engineFile: Manifest = json('manifest.json');
	expect(engineFile.items.map(({ id }) => id)).toEqual(['base', 'scarf']);
	expect(json('project.json')).toMatchObject({
		format: 'pixeldoll-project/3',
		manifest: accepted,
		editorState: { bodyFitting: staged.bodyFitting }
	});
});

test('engine projection restores gear and its variants only after every display scope is reviewed', async () => {
	const project = await equipmentFixture();
	const { manifest, images } = project;
	const [body, hat] = manifest.items;
	const originalHash = body.layers[0].cells!.rest.south![0]!;
	const before = images.get(originalHash)!;
	const after = { ...before, data: before.data.slice() };
	after.data[(50 * 64 + 20) * 4]++;
	manifest.rig.directions.push({ id: 'east' }, { id: 'west', mirrorOf: 'east' });
	manifest.rig.animations.push({ ...manifest.rig.animations[0], id: 'walk' });
	body.layers[0].cells!.walk = { east: [originalHash] };
	hat.layers[0].cells!.walk = { east: hat.layers[0].cells!.rest.south!.slice() };
	hat.coverage!.push('walk/east/0');
	manifest.slots[1].clips = ['body'];

	const target = { clip: 'walk', direction: 'east', cell: 0 } as const;
	const plan = (await planBodyEdit(project, target, before, after))!;
	const first = await applyBodyEdit(project, plan, 'body-r1');
	const accepted = { manifest: first.manifest, images: new Map([...images, ...first.images]) };
	const baseHash = accepted.manifest.rig.baseHash;
	const variants = [
		{ ...hat, id: tuckedId('hat', 'base'), variantOf: 'hat', under: 'base', baseHash },
		{ ...accepted.manifest.items[0], id: tuckedId('base', 'hat'), variantOf: 'base', under: 'hat' }
	];
	accepted.manifest.items.push(...variants);

	const sourceReview = { itemId: 'hat', key: 'walk/east/0', revisionId: 'body-r1' } as const;
	const source = (await planBodyFittingConfirmation(accepted, first.bodyFitting, sourceReview))!;
	const partial = projectBodyFittingForExport(accepted.manifest, source.bodyFitting);
	expect(partial.excludedItems.map(({ id }) => id)).toEqual(['hat']);
	expect(partial.manifest.items.map(({ id }) => id)).toEqual(['base']);

	const mirror = (await planBodyFittingConfirmation(accepted, source.bodyFitting, {
		...sourceReview,
		key: 'walk/west/0'
	}))!;
	const resolved = projectBodyFittingForExport(accepted.manifest, mirror.bodyFitting);
	expect(resolved.excludedItems).toEqual([]);
	expect(resolved.manifest.items).toEqual([
		accepted.manifest.items[0],
		{ ...hat, baseHash },
		...variants
	]);
	expect(resolved.manifest.presets[0].items.head).toBe('hat');

	const next = await applyBodyEdit(
		accepted,
		(await planBodyEdit(accepted, target, after, before))!,
		'body-r2',
		mirror.bodyFitting
	);
	const reopened = projectBodyFittingForExport(next.manifest, next.bodyFitting);
	expect(reopened.excludedItems.map(({ id }) => id)).toEqual(['hat']);
	expect(reopened.manifest.presets[0].items.head).toBeUndefined();
});

test('scoped ZIPs keep fitting review after the body returns to its previous hash', async () => {
	const source = await equipmentFixture();
	const { manifest, images } = source;
	const [body, hat] = manifest.items;
	const scarf = {
		...structuredClone(hat),
		id: 'scarf',
		name: 'Scarf',
		slot: 'neck',
		materials: []
	};
	manifest.items.push(scarf);
	manifest.slots.push({ id: 'neck', class: 'worn', z: 120 });
	const originalHash = body.layers[0].cells!.rest.south![0]!;
	const original = images.get(originalHash)!;
	const edited = { ...original, data: original.data.slice() };
	edited.data[(50 * 64 + 20) * 4]++;
	const editedHash = await cellHash(edited);
	manifest.rig.animations.push({ ...manifest.rig.animations[0], id: 'walk' });
	body.layers[0].cells!.walk = { south: [originalHash] };
	hat.layers[0].cells!.walk = { south: hat.layers[0].cells!.rest.south!.slice() };
	hat.coverage!.push('walk/south/0');
	manifest.rig.baseHash = await baseHashOf(
		manifest.rig,
		storedCellHashes(manifest.rig, body.layers[0].cells)
	);
	for (const item of manifest.items) item.baseHash = manifest.rig.baseHash;
	manifest.materials[1].defaultVariant = 'blue';
	manifest.materials[0].linkTo = 'hat';
	manifest.materials[0].variants.blue = ['#435fac'];
	manifest.presets[0].variants.hat = '';
	const target = { clip: 'walk', direction: 'south', cell: 0 } as const;
	const first = await applyBodyEdit(
		source,
		(await planBodyEdit(source, target, original, edited))!,
		'body-r1'
	);
	const firstProject = { manifest: first.manifest, images: new Map([...images, ...first.images]) };
	const second = await applyBodyEdit(
		firstProject,
		(await planBodyEdit(firstProject, target, edited, original))!,
		'body-r2',
		first.bodyFitting
	);
	expect(second.manifest.rig.baseHash).toBe(hat.baseHash);
	expect(second.bodyFitting.carried[0].pending).toHaveLength(1);
	const accepted = { manifest: second.manifest, images };
	const look = { items: { body: 'base', head: 'hat' }, variants: { hat: '' } };
	const options = {
		engine: 'generic',
		baked: true,
		look,
		settings: defaultExportSettings(),
		projectData: { bodyFitting: second.bodyFitting },
		readFrameArtwork: async (hash: string) => {
			expect(hash).toBe(editedHash);
			return edited;
		}
	} as const;
	for (const scope of [undefined, { itemId: 'hat' }, { outfitId: 'default' }, { moveId: 'rest' }]) {
		const packed = await buildExport(accepted, { ...options, scope });
		expect(packed.kind).toBe('requested');
		expect(packed.errors).toEqual([]);
		expect(packed.warnings).toContain(
			`${hat.name}: Left out of the game files until its fit on the edited body is reviewed.`
		);
		const engine: Manifest = JSON.parse(
			new TextDecoder().decode(packed.entries.find(({ name }) => name === 'manifest.json')!.data)
		);
		const itemOrOutfit = !!scope && !('moveId' in scope);
		expect(engine.items.map(({ id }) => id)).toEqual(itemOrOutfit ? ['base'] : ['base', 'scarf']);
		expect(engine.presets[0].items.head).toBeUndefined();
		expect(engine.presets[0].variants.base).toBe('');
		const moveOnly = !!scope && 'moveId' in scope;
		expect(engine.rig.animations.map(({ id }) => id)).toEqual(
			moveOnly ? ['rest'] : ['rest', 'walk']
		);
		expect(packed.warnings.some((text) => text.startsWith('The editable PixelDoll copy'))).toBe(
			moveOnly
		);
		const imported = await readCharacterZip(packed.zip!);
		expect(imported.extra.bodyFitting).toEqual({
			...second.bodyFitting,
			carried: itemOrOutfit
				? second.bodyFitting.carried.filter(({ itemId }) => itemId === 'hat')
				: second.bodyFitting.carried
		});
		expect(imported.project.manifest.items.map(({ id }) => id)).toEqual(
			itemOrOutfit ? ['base', 'hat'] : ['base', 'hat', 'scarf']
		);
		expect(imported.project.images.has(editedHash)).toBe(true);
		expect(imported.project.manifest.rig.animations.map(({ id }) => id)).toEqual(['rest', 'walk']);
		expect(imported.project.manifest.presets[0].variants.hat).toBe('');
	}
});
