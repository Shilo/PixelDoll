import { expect, test } from 'vitest';
import { demoFixture } from './demo-fixture.ts';
import { withTuckVariants } from '../../src/lib/compose/compose.ts';
import { exportFiles } from '../../src/lib/export/export.ts';
import { projectExportIdentity } from '../../src/lib/export/identity.ts';
import type { Manifest, Sha256 } from '../../src/lib/store/manifest.ts';
import { editIdentity } from '../../src/lib/store/identity.ts';
import { readCharacterZip } from '../../src/lib/store/import.ts';
import { zip } from '../../src/lib/store/zip.ts';
import { drawList, resolvePreset, validEquipment } from '../../src/lib/runtime/paperdoll.js';
import { variantOf } from '../../src/lib/runtime/colors.js';

const tuckedIds = async (p: Awaited<ReturnType<typeof demoFixture>>) =>
	(await withTuckVariants(p)).manifest.items
		.filter((i) => i.variantOf && i.slot === 'hair')
		.map((i) => i.id);

test('public IDs reach paths and runtime equipment without rekeying the editable character', async () => {
	const project = await demoFixture();
	const source = project.manifest;
	const base = source.rig.baseItem;
	const hair = 'hair_brown';
	const hat = 'hat_wizard';
	const internal = 'rig-test';
	editIdentity(source, internal, undefined, '旅人', 'travel_hero');
	expect(() => editIdentity(source, internal, base, undefined, 'travel_body')).toThrow(/always/);
	editIdentity(source, internal, base, 'Travel Body');
	editIdentity(source, internal, hair, 'Braids', 'travel_hair');
	editIdentity(source, internal, hat, undefined, 'travel_hat');
	const hairItem = source.items.find(({ id }) => id === hair)!;
	const hatItem = source.items.find(({ id }) => id === hat)!;
	for (const [item, id] of [
		[hairItem, 'internal_hair_color'],
		[hatItem, 'internal_hat_color']
	] as const) {
		item.materials = [id];
		source.materials.push({
			owner: item.id,
			id,
			label: item.name,
			ramp: ['#45382e'],
			variants: { red: ['#a84637'] }
		});
	}
	source.materials[0].linkTo = 'internal_hat_color';
	source.presets[0].variants = { internal_hat_color: 'red' };
	const layer = hairItem.layers[0];
	const [after, before] = layer.cells!.walk!.south!;
	hairItem.paletteRepairs = [
		{
			version: 'neutral-owned-v1',
			materialId: 'internal_hair_color',
			anim: 'walk',
			dir: 'south',
			frames: [
				{ cell: 0, changedPixels: 1, layers: [{ id: layer.id, before: before!, after: after! }] }
			]
		}
	];
	const editable = structuredClone(source);
	expect(() => editIdentity(source, internal, hat, undefined, 'travel_hair')).toThrow(
		/already|uses/
	);
	for (const invalid of ['CON', 'aux', 'a'.repeat(41), '../hair'])
		expect(() => editIdentity(source, internal, hat, undefined, invalid)).toThrow(/Invalid/);
	const result = await exportFiles(project, {
		engines: ['phaser', 'godot', 'unity', 'gdevelop'],
		baked: true,
		includeEditable: true
	});
	expect(result.errors).toEqual([]);
	const paths = new Set(result.entries.map((entry) => entry.name));
	const exported: Manifest = JSON.parse(
		new TextDecoder().decode(result.entries.find((entry) => entry.name === 'manifest.json')!.data)
	);
	expect(exported).toMatchObject({
		name: '旅人',
		exportId: 'travel_hero',
		rig: { baseItem: 'base' }
	});
	expect(exported.items.find((item) => item.id === 'travel_hair~travel_hat')).toMatchObject({
		variantOf: 'travel_hair',
		under: 'travel_hat',
		materials: ['travel_hair_1']
	});
	expect(exported.materials).toEqual([
		expect.objectContaining({ id: 'travel_hair_1', owner: 'travel_hair', linkTo: 'travel_hat_1' }),
		expect.objectContaining({ id: 'travel_hat_1', owner: 'travel_hat' })
	]);
	expect(exported.presets[0].variants).toEqual({ travel_hat_1: 'red' });
	expect(variantOf(exported, exported.presets[0].variants, 'travel_hair_1')).toBe('red');
	// Color repairs are an authoring record: renamed with their material for the export checks, then left out of the game file.
	const publicHair = ({ id }: { id: string }) => id === 'travel_hair';
	expect(
		projectExportIdentity(project).manifest.items.find(publicHair)!.paletteRepairs![0].materialId
	).toBe('travel_hair_1');
	expect(exported.items.find(publicHair)).not.toHaveProperty('paletteRepairs');
	expect(validEquipment(exported, 'hair', 'travel_hair')).toBe(true);
	expect(validEquipment(exported, 'hair', hair)).toBe(false);
	expect(resolvePreset(exported, exported.presets[0]).items.base).toBe('base');
	for (const item of exported.items)
		for (const layer of item.layers)
			for (const path of Object.values(layer.sheets ?? {})) expect(paths.has(path)).toBe(true);
	expect(
		exported.materials.every((material) =>
			exported.items.some((item) => item.id === material.owner)
		)
	).toBe(true);
	const restored = await readCharacterZip(await zip(result.entries));
	expect(restored.project.manifest).toEqual(editable);
	expect(source).toEqual(editable);
	expect(source.rig.baseItem).toBe(base);
	expect(source.items.find((item) => item.id === hair)).toMatchObject({
		name: 'Braids',
		exportId: 'travel_hair'
	});
});

test('every current hair gets a tucked copy under every current head item that clips it', async () => {
	const p = await demoFixture(),
		hairs = p.manifest.items.filter((i) => i.slot === 'hair'),
		heads = p.manifest.items.filter((i) => i.slot === 'head');
	expect(hairs.length * heads.length).toBeGreaterThan(0);
	expect((await tuckedIds(p)).sort()).toEqual(
		hairs.flatMap((h) => heads.map((o) => `${h.id}~${o.id}`)).sort()
	);
});

test('a stale head item gets no tucked copy, so the export never points at an excluded item', async () => {
	const p = await demoFixture();
	p.manifest.items.find((i) => i.id === 'hat_wizard')!.baseHash = 'sha256:stale' as Sha256;
	expect(await tuckedIds(p)).not.toContain('hair_brown~hat_wizard');
	const r = await exportFiles(p, { engines: ['generic'], baked: false, exportedAt: 'x' });
	const man = JSON.parse(
		new TextDecoder().decode(r.entries.find((e) => e.name === 'manifest.json')!.data)
	) as Manifest;
	const ids = new Set(man.items.map((i) => i.id));
	expect(r.errors).toEqual([]);
	expect(man.items.filter((i) => i.under && !ids.has(i.under)).map((i) => i.id)).toEqual([]);
	expect(ids.has('hair_brown~helmet_steel')).toBe(true); // current covers keep theirs
});

test('a stale hair gets no tucked copies', async () => {
	const p = await demoFixture();
	p.manifest.items.find((i) => i.id === 'hair_brown')!.baseHash = 'sha256:stale' as Sha256;
	expect((await tuckedIds(p)).filter((id) => id.startsWith('hair_brown~'))).toEqual([]);
});

test('a head item that hides the hair gets no tucked copy (the hair never shows under it)', async () => {
	const p = await demoFixture();
	p.manifest.items.find((i) => i.id === 'helmet_steel')!.hides = ['hair'];
	const ids = await tuckedIds(p);
	expect(ids).not.toContain('hair_brown~helmet_steel');
	expect(ids).toContain('hair_brown~hat_wizard');
});

test('tucked copies grow as hairs x clipping head items, minus covers that hide the hair', async () => {
	const p = await demoFixture(),
		m = p.manifest;
	const clone = (id: string, n: number) => {
		const src = m.items.find((i) => i.id === id)!;
		for (let k = 0; k < n; k++) m.items.push({ ...structuredClone(src), id: `${id}_${k}` });
	};
	const hairs = m.items.filter((i) => i.slot === 'hair').length,
		heads = m.items.filter((i) => i.slot === 'head').length;
	clone('hair_brown', 2);
	clone('helmet_steel', 2);
	expect((await tuckedIds(p)).length).toBe((hairs + 2) * (heads + 2));
	m.items.find((i) => i.id === 'helmet_steel_0')!.hides = ['hair'];
	expect((await tuckedIds(p)).length).toBe((hairs + 2) * (heads + 1));
});

test('a head item set to show all of the hair under it is never tucked over, in Studio or in exports', async () => {
	const p = await demoFixture(),
		hair = p.manifest.items.find((i) => i.slot === 'hair')!,
		heads = p.manifest.items.filter((i) => i.slot === 'head'),
		[crown, helmet] = heads;
	expect(helmet).toBeDefined();
	crown.untucks = ['hair'];
	expect(await tuckedIds(p)).not.toContain(`${hair.id}~${crown.id}`);
	expect(await tuckedIds(p)).toContain(`${hair.id}~${helmet.id}`);
	const draws = (head: string) =>
		drawList(
			p.manifest,
			{ body: p.manifest.rig.baseItem, hair: hair.id, head },
			'default',
			'south',
			0
		);
	expect(draws(crown.id).find((d) => d.item.id === hair.id)!.under).toEqual([]);
	expect(draws(helmet.id).find((d) => d.item.id === hair.id)!.under).toEqual([helmet]);
	const result = await exportFiles(p, { engines: ['phaser'], baked: false });
	expect(result.errors).toEqual([]);
	const exported: Manifest = JSON.parse(
		new TextDecoder().decode(result.entries.find((entry) => entry.name === 'manifest.json')!.data)
	);
	expect(exported.items.find((item) => item.id === crown.id)?.untucks).toEqual(['hair']);
});

test('a second slot that clips hair does not block export when its item shows all of the hair', async () => {
	const p = await demoFixture(),
		m = p.manifest,
		head = m.items.find((i) => i.slot === 'head')!;
	m.slots.push({
		...structuredClone(
			m.slots.find((s) => s.id === 'head') ?? { id: 'head', z: 130, class: 'rigid' }
		),
		id: 'crown',
		profile: 'head',
		clips: ['hair']
	});
	m.items.push({ ...structuredClone(head), id: 'circlet', slot: 'crown', untucks: ['hair'] });
	expect((await exportFiles(p, { engines: ['generic'], baked: false })).errors).toEqual([]);
	delete m.items.at(-1)!.untucks;
	expect((await exportFiles(p, { engines: ['generic'], baked: false })).errors.join()).toContain(
		'one populated clipping slot'
	);
});
