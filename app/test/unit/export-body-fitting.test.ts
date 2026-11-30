import { expect, test } from 'vitest';
import { equipped, tuckedId } from '../../src/lib/runtime/paperdoll.js';
import { paletteMap, variantOf } from '../../src/lib/runtime/colors.js';
import { projectBodyFittingForExport } from '../../src/lib/export/body-fitting.ts';
import { exportFiles } from '../../src/lib/export/export.ts';
import { exportManifest, validate } from '../../src/lib/export/generic.ts';
import { planBodyEdit } from '../../src/lib/frames/body-edit.ts';
import { applyBodyEdit } from '../../src/lib/frames/body-revision.ts';
import { baseHashOf, storedCellHashes } from '../../src/lib/rig/rig.ts';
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
	expect(packed.warnings).toContain('Hat: Left out because it no longer matches the body.');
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
