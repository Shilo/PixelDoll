import { expect, test, vi } from 'vitest';
import { equipped, tuckedId } from '../../src/lib/runtime/paperdoll.js';
import { paletteMap, variantOf } from '../../src/lib/runtime/colors.js';
import { projectBodyFittingForExport } from '../../src/lib/export/body-fitting.ts';
import { buildExport } from '../../src/lib/export/build.ts';
import { exportFiles } from '../../src/lib/export/export.ts';
import { exportManifest, validate } from '../../src/lib/export/generic.ts';
import { planBodyEdit } from '../../src/lib/frames/body-edit.ts';
import {
	carryBodyFittingAppend,
	planBodyFittingConfirmation,
	type BodyFitting
} from '../../src/lib/frames/body-fit-record.ts';
import { verifyBodyFittingAppend } from '../../src/lib/frames/body-fitting-append.ts';
import { applyBodyEdit } from '../../src/lib/frames/body-revision.ts';
import { encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { baseHashOf, cellHash, storedCellHashes } from '../../src/lib/rig/rig.ts';
import { defaultExportSettings } from '../../src/lib/store/export-settings.ts';
import { readCharacterZip, scopeImportedItems } from '../../src/lib/store/import.ts';
import type { Item, Manifest, Sha256 } from '../../src/lib/store/manifest.ts';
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
	const imported = {
		project: { manifest: accepted, images: engine.images },
		extra: { bodyFitting: staged.bodyFitting },
		warnings: []
	};
	const scoped = await scopeImportedItems(imported, ['scarf']);
	expect(scoped?.project.manifest.items.map(({ id }) => id)).toEqual(['base', 'scarf']);
	expect(scoped?.extra.bodyFitting?.carried).toEqual(
		staged.bodyFitting.carried.filter(({ itemId }) => itemId !== 'hat')
	);
	expect(scoped?.extra.bodyFitting?.guideDenials).toEqual(staged.bodyFitting.guideDenials);
	expect(scoped?.project.manifest.presets.map(({ variants }) => variants)).toEqual([
		{ scarf: '' },
		{ scarf: 'red' },
		{ scarf: 'blue' }
	]);
	expect(variantOf(scoped!.project.manifest, {}, 'scarf')).toBe('blue');
	expect(
		await scopeImportedItems(
			{ ...imported, extra: { bodyFitting: { ...staged.bodyFitting, body: '' } } },
			['scarf']
		)
	).toBeUndefined();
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
			includeEditable: true,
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
	expect(json('.pixeldoll/project.json')).toMatchObject({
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
		includeEditable: true,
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
		expect(engine.presets[0].variants.base_1).toBe('');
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

test('ZIP item selection keeps a valid tucked body and the original ramp for an unknown linked colorway', async () => {
	const project = await equipmentFixture();
	const { manifest } = project;
	const [base, hat] = manifest.items;
	const variant = tuckedId(base.id, hat.id);
	manifest.slots.find(({ id }) => id === hat.slot)!.clips = ['body'];
	manifest.slots.push({ id: 'neck', class: 'worn', z: 120 });
	manifest.items.push(
		{ ...structuredClone(base), id: variant, variantOf: base.id, under: hat.id },
		{ ...structuredClone(hat), id: 'scarf', slot: 'neck', materials: ['scarf'] }
	);
	manifest.materials.find(({ id }) => id === 'base')!.linkTo = 'scarf';
	manifest.materials.push({
		id: 'scarf',
		owner: 'scarf',
		label: 'Scarf',
		ramp: ['#787878'],
		variants: { customScarf: ['#44cc88'] },
		defaultVariant: 'customScarf'
	});
	const scoped = await scopeImportedItems({ project, extra: {}, warnings: [] }, ['hat']);
	expect(scoped?.project.manifest.items.map(({ id }) => id)).toEqual(['base', 'hat', variant]);
	expect(variantOf(scoped!.project.manifest, {}, 'base')).toBe('');
});

async function appendedFittingFixture() {
	const project = await equipmentFixture();
	const { manifest, images } = project;
	const [body, hat] = manifest.items;
	const rest = body.layers[0].cells!.rest.south![0]!;
	const hatArt = hat.layers[0].cells!.rest.south![0]!;
	const original = images.get(rest)!;
	const tinted = (red: number) => {
		const image = { ...original, data: original.data.slice() };
		image.data[(50 * 64 + 20) * 4] = red;
		return image;
	};
	const privateImage = tinted(160);
	const privateArt = await cellHash(privateImage);
	images.set(privateArt, privateImage);
	const privateHistory = tinted(175);
	const privateHistoryHash = await cellHash(privateHistory);
	images.set(privateHistoryHash, privateHistory);
	const scarf: Item = {
		...structuredClone(hat),
		id: 'private-scarf',
		name: 'Private scarf',
		slot: 'neck',
		materials: ['private-scarf'],
		coverage: ['rest/south/0', 'walk/south/0'],
		frameEdits: [
			{
				version: 'frames-v1',
				id: 'private-edit',
				anim: 'walk',
				frames: [
					{
						dir: 'south',
						cell: 0,
						layers: [{ id: 'main', before: privateHistoryHash, after: privateArt }],
						cut: { before: null, after: null }
					}
				]
			}
		]
	};
	scarf.layers[0].cells = { rest: { south: [privateArt] }, walk: { south: [privateArt] } };
	manifest.items.push(scarf);
	manifest.slots.push({ id: 'neck', class: 'worn', z: 120 });
	manifest.materials.push({
		id: 'private-scarf',
		owner: 'private-scarf',
		label: 'Fabric',
		ramp: ['#a0785a'],
		variants: { blue: ['#223399'] }
	});
	manifest.materials[0].linkTo = 'private-scarf';
	manifest.materials[0].variants.blue = ['#435fac'];
	manifest.presets.push({
		id: 'body-look',
		name: 'Body look',
		items: { body: 'base' },
		variants: { 'private-scarf': 'blue' }
	});
	const clip = (id: string) => ({ ...manifest.rig.animations[0], id });
	manifest.rig.animations.push(clip('walk'));
	body.layers[0].cells!.walk = { south: [rest] };
	hat.layers[0].cells!.walk = { south: [hatArt] };
	hat.coverage!.push('walk/south/0');
	manifest.rig.baseHash = await baseHashOf(
		manifest.rig,
		storedCellHashes(manifest.rig, body.layers[0].cells)
	);
	for (const item of manifest.items) item.baseHash = manifest.rig.baseHash;

	let fitting: BodyFitting | undefined;
	async function edit(
		id: string,
		revision: string,
		before: typeof original,
		after: typeof original
	) {
		const target = { clip: id, direction: 'south', cell: 0 } as const;
		const plan = (await planBodyEdit(project, target, before, after))!;
		const next = await applyBodyEdit(project, plan, revision, fitting);
		fitting = next.bodyFitting;
		project.manifest = next.manifest;
		for (const [hash, image] of next.images) images.set(hash, image);
	}
	async function append(id: string) {
		const prior = project.manifest;
		const after = structuredClone(prior);
		const [nextBody] = after.items;
		after.rig.animations.push(clip(id));
		nextBody.layers[0].cells![id] = { south: [rest] };
		after.rig.baseHash = await baseHashOf(
			after.rig,
			storedCellHashes(after.rig, nextBody.layers[0].cells)
		);
		for (const item of after.items)
			if (item.baseHash === prior.rig.baseHash) item.baseHash = after.rig.baseHash;
		const { operation } = (await verifyBodyFittingAppend(prior, after))!;
		fitting = carryBodyFittingAppend(prior, after, fitting!, operation)!;
		project.manifest = after;
	}

	const intermediate = tinted(140);
	const intermediateHash = await cellHash(intermediate);
	await edit('walk', 'body-r1', original, intermediate);
	await edit('walk', 'body-r2', intermediate, original);
	for (const item of [hat, scarf])
		fitting = (await planBodyFittingConfirmation(project, fitting!, {
			itemId: item.id,
			key: 'walk/south/0',
			revisionId: 'body-r2'
		}))!.bodyFitting;
	await append('slide');
	await append('dash');
	await edit('slide', 'body-r3', original, tinted(150));
	await append('jump');
	images.delete(intermediateHash);

	const readFrameArtwork = vi.fn(async (hash: Sha256) => {
		if (hash !== intermediateHash) throw new Error(`Unexpected history request: ${hash}`);
		return intermediate;
	});
	const options = {
		engine: 'generic',
		includeEditable: true,
		baked: true,
		look: { items: { body: 'base', head: 'hat' }, variants: { 'private-scarf': 'blue' } },
		settings: defaultExportSettings(),
		projectData: { bodyFitting: fitting! },
		readFrameArtwork
	} as const;
	return { project, options, intermediateHash, privateArt, privateHistoryHash };
}

test.each([
	{ scope: { itemId: 'hat' }, retained: ['hat'] },
	{ scope: { outfitId: 'body-look' }, retained: [] as string[] }
])('editable ZIP replays scoped append evidence for $scope', async ({ scope, retained }) => {
	const { project, options, intermediateHash, privateArt, privateHistoryHash } =
		await appendedFittingFixture();
	const source = options.projectData.bodyFitting;
	const sourceSnapshot = structuredClone(source);
	const packed = await buildExport(project, { ...options, scope });
	expect(packed.kind).toBe('requested');
	expect(packed.errors).toEqual([]);
	expect(options.readFrameArtwork).toHaveBeenCalledExactlyOnceWith(intermediateHash);

	const imported = await readCharacterZip(packed.zip!);
	const scoped = imported.extra.bodyFitting!;
	expect(scoped.carried).toEqual(source.carried.filter(({ itemId }) => retained.includes(itemId)));
	expect(scoped.guideDenials).toEqual(source.guideDenials);
	expect(source.appends!.map(({ gearRemaps }) => gearRemaps)).toEqual([
		['hat', 'private-scarf'],
		['hat', 'private-scarf'],
		[]
	]);
	expect(
		scoped.appends!.map(({ clip, rasterHead, gearRemaps }) => [clip, rasterHead, gearRemaps])
	).toEqual([
		['slide', 'body-r2', retained],
		['dash', 'body-r2', retained],
		['jump', 'body-r3', []]
	]);
	for (const [index, operation] of source.appends!.slice(0, 2).entries()) {
		const projected = scoped.appends![index];
		expect(projected.before.baseHash).toBe(operation.before.baseHash);
		expect(projected.after.baseHash).toBe(operation.after.baseHash);
		expect(projected.before.scopeHash).not.toBe(operation.before.scopeHash);
		expect(projected.after.scopeHash).not.toBe(operation.after.scopeHash);
	}
	expect(scoped.appends![2]).toEqual(source.appends![2]);
	expect(source).toEqual(sourceSnapshot);
	expect(imported.project.manifest.items.map(({ id }) => id)).toEqual(['base', ...retained]);
	expect(imported.project.manifest.presets[0].variants).toEqual({ base: 'blue' });
	expect(
		paletteMap(
			imported.project.manifest,
			imported.project.manifest.items[0],
			imported.project.manifest.presets[0].variants
		)
	).toEqual(new Map([[0xb4785a, 0x435fac]]));
	expect(imported.project.images.has(intermediateHash)).toBe(true);

	const decoder = new TextDecoder();
	const text = decoder.decode(
		packed.entries.find(({ name }) => name === '.pixeldoll/project.json')!.data
	);
	const engine: Manifest = JSON.parse(
		decoder.decode(packed.entries.find(({ name }) => name === 'manifest.json')!.data)
	);
	expect(engine.items.map(({ id }) => id)).toEqual(['base', ...retained]);
	expect(text).not.toMatch(/private-scarf|private-edit/);
	for (const hash of [privateArt, privateHistoryHash]) {
		expect(text).not.toContain(hash);
		expect(imported.project.images.has(hash)).toBe(false);
		expect(
			packed.entries.some(({ name }) => name === `.pixeldoll/cells/${hash.slice(7)}.png`)
		).toBe(false);
		const png = await encodePngBytes(project.images.get(hash)!);
		expect(packed.entries.map(({ data }) => data)).not.toContainEqual(png);
	}
});

test.each([
	{ scope: undefined, items: ['base', 'hat', 'private-scarf'] },
	{ scope: { itemId: 'hat' }, items: ['base', 'hat'] },
	{ scope: { outfitId: 'default' }, items: ['base', 'hat'] },
	{ scope: { outfitId: 'body-look' }, items: ['base'] },
	{ scope: { moveId: 'rest' }, items: ['base', 'hat', 'private-scarf'] }
])('lean ZIP with body fitting reads no edit history for $scope', async ({ scope, items }) => {
	const fixture = await appendedFittingFixture();
	const { project } = fixture;
	const options = { ...fixture.options, exportedAt: '2026-01-01T00:00:00.000Z' };
	// Both gear items carry reviewed fitting, so scoping keeps one fitted item and leaves the other out.
	const { carried } = options.projectData.bodyFitting;
	expect(carried.map(({ itemId, reviews }) => [itemId, !!reviews?.length])).toEqual([
		['hat', true],
		['private-scarf', true]
	]);
	const editable = await buildExport(project, { ...options, scope });
	options.readFrameArtwork.mockClear();
	const lean = await buildExport(project, { ...options, includeEditable: false, scope });
	expect(lean.kind).toBe('requested');
	expect(lean.errors).toEqual([]);
	expect(options.readFrameArtwork).not.toHaveBeenCalled();
	expect(lean.entries.some(({ name }) => name.startsWith('.pixeldoll/'))).toBe(false);
	expect(lean.warnings.some((text) => text.startsWith('The editable PixelDoll copy'))).toBe(false);
	expect(lean.warnings).toEqual(
		editable.warnings.filter((text) => !text.startsWith('The editable PixelDoll copy'))
	);
	const engineFiles = (result: typeof lean) =>
		result.entries.filter(({ name }) => !name.startsWith('.pixeldoll/') && name !== 'README.txt');
	expect(engineFiles(lean)).toEqual(engineFiles(editable));
	const engine: Manifest = JSON.parse(
		new TextDecoder().decode(lean.entries.find(({ name }) => name === 'manifest.json')!.data)
	);
	expect(engine.items.map(({ id }) => id)).toEqual(items);
});

test('lean ZIP leaves out gear whose saved fitting no longer matches the body', async () => {
	const { project, options } = await appendedFittingFixture();
	const stale = { ...options.projectData.bodyFitting, revisionId: 'body-r0' };
	const lean = await buildExport(project, {
		...options,
		includeEditable: false,
		scope: { itemId: 'hat' },
		projectData: { bodyFitting: stale }
	});
	expect(lean.kind).toBe('requested');
	expect(options.readFrameArtwork).not.toHaveBeenCalled();
	expect(lean.warnings).toContain(
		'hat: Left out of the game files until its fit on the edited body is reviewed.'
	);
	const engine: Manifest = JSON.parse(
		new TextDecoder().decode(lean.entries.find(({ name }) => name === 'manifest.json')!.data)
	);
	expect(engine.items.map(({ id }) => id)).toEqual(['base']);
});

test.each([
	'append remaps',
	'excluded receipt',
	'excluded receipt pixels',
	'body history'
] as const)('scoped ZIP fails closed for corrupt source %s', async (corruption) => {
	const { project, options, privateArt, intermediateHash } = await appendedFittingFixture();
	const fitting = structuredClone(options.projectData.bodyFitting);
	const omitted = fitting.carried.find(({ itemId }) => itemId === 'private-scarf')!;
	if (corruption === 'append remaps') {
		const [first, ...remaining] = fitting.appends!;
		fitting.appends = [{ ...first, gearRemaps: ['hat'] }, ...remaining];
	} else if (corruption === 'excluded receipt') {
		omitted.reviews![0] = { ...omitted.reviews![0], binding: 'forged' };
	} else {
		const image =
			corruption === 'body history'
				? await options.readFrameArtwork(intermediateHash)
				: project.images.get(privateArt)!;
		const damaged = { ...image, data: image.data.slice() };
		damaged.data[0] ^= 1;
		project.images.set(corruption === 'body history' ? intermediateHash : privateArt, damaged);
	}
	const packed = await buildExport(project, {
		...options,
		scope: { itemId: 'hat' },
		projectData: { bodyFitting: fitting }
	});
	expect(packed.kind).toBe('recovery');
	expect(packed.problemMessage).toMatchObject({ key: 'import.error.unreadableFile' });
	expect(packed.entries.some(({ name }) => name === '.pixeldoll/project.json')).toBe(false);
	const index = packed.entries.find(({ name }) => name === 'frames.json')!;
	expect(new TextDecoder().decode(index.data)).not.toContain('Private scarf');
});
