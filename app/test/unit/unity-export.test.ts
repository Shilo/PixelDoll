import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { loadFixture } from '../../src/lib/compose/fixture.ts';
import { exportManifest } from '../../src/lib/export/generic.ts';
import { unityFiles, unityJson } from '../../src/lib/export/unity.ts';
import { composeCell, over } from '../../src/lib/compose/compose.ts';
import { exportFiles } from '../../src/lib/export/export.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { decodePngBytes } from '../../src/lib/image/pngraw.ts';
import { cellHash } from '../../src/lib/rig/rig.ts';
import type { Item, Project } from '../../src/lib/store/manifest.ts';
import { CURRENT_FORMAT } from '../../src/lib/store/manifest.ts';

async function manifest() {
	const project = await loadFixture(async (path) =>
		readFile(new URL(`../../public/fixtures/s2/${path}`, import.meta.url))
	);
	return exportManifest(project, { engines: ['unity'], baked: false }).manifest;
}

test('Unity expands two-handed targets to copied hand slots', async () => {
	const m = await manifest();
	m.slots.push(
		{ id: 'weapon_extra', class: 'held', anchor: 'hand_r', z: 150 },
		{ id: 'shield_extra', class: 'held', anchor: 'hand_l', z: 110 }
	);
	m.items.push({
		...structuredClone(m.items[0]),
		id: 'custom_greatsword',
		slot: 'weapon_extra',
		hides: ['off_hand'],
		materials: []
	});
	expect(unityJson(m).items.find((item) => item.id === 'custom_greatsword')!.hides).toContain(
		'shield_extra'
	);
});

test('Unity carries the stow rule data and builds a node for every layer role', async () => {
	const m = await manifest();
	m.slots.push({ id: 'weapon_extra', class: 'held', anchor: 'hand_r', z: 150 });
	const sword: Item = {
		...structuredClone(m.items[0]),
		id: 'sword',
		slot: 'weapon_extra',
		materials: []
	};
	m.items.push(sword, {
		...structuredClone(sword),
		id: 'sword@stowed',
		variantOf: 'sword',
		stowed: true,
		layers: sword.layers.map((layer) => ({ ...layer, role: 'stow_back' as const }))
	});
	const json = unityJson(m);
	expect(json.slots.find((slot) => slot.id === 'weapon_extra')).toMatchObject({ held: true });
	expect(json.slots.filter((slot) => 'held' in slot)).toHaveLength(
		m.slots.filter((slot) => slot.class === 'held').length
	);
	expect(json.items.find((item) => item.id === 'sword@stowed')).toMatchObject({
		variantOf: 'sword',
		stowed: true
	});
	expect(json.items.find((item) => item.id === 'sword')).not.toHaveProperty('stowed');
	const files = unityFiles(m);
	const get = (name: string) => String(files.find((f) => f.name === name)!.data);
	const runtime = get('unity/Runtime/Paperdoll.cs');
	expect(runtime).toContain('public void SetStowed(bool on)');
	expect(runtime).toContain('public bool IsStowed() => stowed;');
	expect(runtime).toContain(
		'if (stowed && Slot(Item(id)?.slot)?.held == true)\n                return Array.Find(data.items, v => v.variantOf == id && v.stowed)?.id ?? "";'
	);
	// The omission lookup is cached per stowed flag.
	expect(runtime).toContain('stowed == drawnStowed');
	const importer = get('unity/Editor/PixelDollImporter.cs');
	expect(importer).toContain('.OrderBy(r => r == "bg" ? 0 : r == "fg" ? 1 : 2)');
	expect(importer).not.toContain('new[] { "bg", "fg" }');
	expect(get('unity/README.txt')).toContain('SetStowed(on), IsStowed()');
});

test('Unity native export declares only required assemblies and isolates character types', async () => {
	const m = await manifest();
	const files = unityFiles(m);
	const get = (name: string) => String(files.find((f) => f.name === name)!.data);
	const runtime = JSON.parse(get('unity/Runtime/PixelDoll.Runtime.asmdef')) as { name: string };
	const editor = JSON.parse(get('unity/Editor/PixelDoll.Editor.asmdef')) as {
		references: string[];
		includePlatforms: string[];
	};
	expect(editor.references).toEqual([runtime.name, 'Unity.2D.Sprite.Editor']);
	expect(editor.includePlatforms).toEqual(['Editor']);
	expect(get('unity/Editor/PixelDollImporter.cs')).not.toContain('SpriteLibraryAsset');
	expect(get('unity/Runtime/Paperdoll.cs')).toContain(
		`namespace ${runtime.name.slice(0, -'.Runtime'.length)}`
	);
	const second = unityFiles({ ...m, name: `${m.name} 2` });
	expect(second.find((f) => f.name.endsWith('Runtime.asmdef'))!.data).not.toEqual(
		get('unity/Runtime/PixelDoll.Runtime.asmdef')
	);
	expect(unityFiles(structuredClone(m))).toEqual(files);
});

test('Unity flattens Play mode roles for JsonUtility and exposes the role helpers', async () => {
	const m = await manifest();
	expect(unityJson(m).roles).toEqual([]);
	m.export!.roles = {
		walk: [
			{ clip: 'walk', directions: ['south', 'east'] },
			{ clip: 'idle', directions: ['south'] }
		],
		attack: [{ clip: 'cross-punch', directions: ['south'] }]
	};
	// JsonUtility cannot read nested dictionaries, so each candidate becomes one row, still in fallback order.
	expect(unityJson(m).roles).toEqual([
		{ role: 'walk', clip: 'walk', directions: ['south', 'east'] },
		{ role: 'walk', clip: 'idle', directions: ['south'] },
		{ role: 'attack', clip: 'cross-punch', directions: ['south'] }
	]);
	const data = String(unityFiles(m).find((f) => f.name === 'unity/Runtime/Paperdoll.cs')!.data);
	expect(data).toContain('public PdRole[] roles;');
	expect(data).toContain('public string Direction => shownFacing;');
	expect(data).toContain(
		'public bool ResolveRole(string role, string dir, out string clip, out string direction)'
	);
	expect(data).toContain('public bool PlayRole(string role, string dir, bool restart = false)');
	expect(data).not.toContain('RoleClip');
});

test('Unity serializes fractional pixels per unit as a native float', async () => {
	const m = await manifest();
	m.export!.pixelsPerUnit = 2.5;
	expect(unityJson(m).ppu).toBe(2.5);
	const data = String(unityFiles(m).find((f) => f.name === 'unity/Runtime/Paperdoll.cs')!.data);
	expect(data).toContain('public float ppu;');
});

test('Unity JSON retains all presets, original source sheets and item-local palette metadata', async () => {
	const m = await manifest();
	m.materials.push({
		id: 'body_color',
		owner: m.items[0].id,
		label: 'Body',
		ramp: ['#112233'],
		variants: {}
	});
	m.items[0].materials = ['body_color'];
	m.materials[0].defaultVariant = 'warm';
	m.materials[0].variants.warm = m.materials[0].ramp.map(() => '#ff0000');
	m.presets[0].variants = { [m.materials[0].id]: 'warm' };
	m.presets.push({ id: 'empty', name: 'Empty', items: { head: null }, variants: {} });
	m.items[0].layers[0].sourceSheets = { walk: 'sources/body-walk.png' };
	const u = unityJson(m);
	expect(u.presets.map((p) => p.id)).toEqual(m.presets.map((p) => p.id));
	expect(u.presets[1].items).toContainEqual({ slot: 'head', item: '' });
	expect(u.presets[0].variants).toContainEqual({ id: m.materials[0].id, variant: 'warm' });
	expect(u.materials[0].variants).toContainEqual({
		id: 'warm',
		ramp: m.materials[0].variants.warm
	});
	expect(u.items[0].materials).toEqual(m.items[0].materials);
	const walk = m.rig.animations.findIndex((a) => a.id === 'walk');
	expect(u.items[0].layers[0].sourceSheets[walk]).toBe('sources/body-walk.png');
	expect(u.animations.find((a) => a.id === 'cross-punch')!.directions).toEqual(['south']);
});

test('Unity importer preserves native asset references and lossless geometry settings', async () => {
	const m = await manifest();
	const cs = String(
		unityFiles(m).find((f) => f.name === 'unity/Editor/PixelDollImporter.cs')!.data
	);
	expect(cs).not.toContain('AssetDatabase.DeleteAsset(');
	expect(cs).toContain('EditorUtility.CopySerialized(asset, existing)');
	expect(cs).toContain('TextureImporterNPOTScale.None');
	expect(cs).toContain('SpriteMeshType.FullRect');
	expect(cs).toContain('l.pivotX / l.cellW');
	expect(cs).toContain('1f - (float)l.pivotY / l.cellH');
	expect(cs).toContain('layers.First(l => l.role == "fg")');
	expect(cs).toContain('EditorCurveBinding.PPtrCurve("clock"');
	expect(cs).toContain('time = elapsedMs / 1000f');
	expect(cs).toContain(
		'if (a.frames.Last().ms > gcd) keys.Add(new ObjectReferenceKeyframe { time = (elapsedMs - gcd) / 1000f'
	);
	expect(cs).toContain('var initial = d.animations.First(a => a.directions.Length > 0)');
	expect(cs).not.toContain('d.animations[0].directions[0]');
});

test('Unity resolves a clipped canonical body for both the prefab preview and runtime', async () => {
	const body = makeImg(64, 64),
		hat = makeImg(64, 64);
	body.data.set([255, 0, 0, 255], (5 * 64 + 10) * 4); // Must disappear above the hat's brim.
	body.data.set([255, 0, 0, 255], (30 * 64 + 10) * 4); // Must remain below the brim.
	hat.data.set([0, 0, 255, 255], (10 * 64 + 10) * 4);
	const b = await cellHash(body),
		h = await cellHash(hat),
		baseHash = `sha256:${'0'.repeat(64)}` as const;
	const item = (id: string, slot: string, z: number, image: typeof b): Item => ({
		id,
		name: id,
		slot,
		status: 'accepted',
		baseHash,
		mirror: 'flip',
		materials: [],
		provenance: [],
		prompt: '',
		layers: [
			{
				id: 'main',
				role: 'fg',
				z,
				cells: {
					idle: { south: [image] },
					walk: { south: [image, image], east: [image, image] },
					attack: { south: [image, image] }
				}
			}
		],
		...(slot === 'body'
			? {}
			: {
					coverage: [
						'idle/south/0',
						'walk/south/0',
						'walk/south/1',
						'walk/east/0',
						'walk/east/1',
						'attack/south/0',
						'attack/south/1'
					]
				})
	});
	const project: Project = {
		images: new Map([
			[b, body],
			[h, hat]
		]),
		manifest: {
			name: 'Clipped body',
			app: 'test',
			format: CURRENT_FORMAT,
			rig: {
				baseItem: 'base',
				baseHash,
				cell: { w: 64, h: 64 },
				pivot: { x: 32, y: 60 },
				directions: [{ id: 'south' }, { id: 'east' }],
				animations: [
					{ id: 'idle', cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] },
					...['walk', 'attack'].map((id) => ({
						id,
						cells: 2,
						loop: id === 'walk',
						frames: [
							{ cell: 0, ms: 100 },
							{ cell: 1, ms: 100 }
						]
					}))
				]
			},
			slots: [
				{ id: 'body', class: 'base', z: 10 },
				{ id: 'hair', class: 'rigid', z: 120 },
				{ id: 'head', class: 'rigid', z: 130, clips: ['body'], hides: ['hair'] }
			],
			items: [
				item('base', 'body', 10, b),
				item('hair', 'hair', 120, h),
				item('hat', 'head', 130, h)
			],
			materials: [],
			presets: [
				{
					id: 'default',
					name: 'Default',
					items: { body: 'base', hair: 'hair', head: 'hat' },
					variants: {}
				}
			]
		}
	};
	const hatItem = project.manifest.items[2];
	hatItem.layers[0].cells!.walk!.south![1] = null;
	hatItem.layers[0].cells!.attack!.south![1] = null;
	hatItem.coverage = hatItem.coverage!.filter(
		(cell) => cell !== 'walk/south/1' && cell !== 'attack/south/1'
	);
	const exported = await exportFiles(project, { engines: ['unity'], baked: true });
	expect(exported.errors).toEqual([]);
	const files = new Map(exported.entries.map((entry) => [entry.name, entry.data]));
	const clipped = await decodePngBytes(files.get('layers/base~hat/idle.png')!);
	expect([...clipped.data.slice((5 * 64 + 10) * 4, (5 * 64 + 10) * 4 + 4)]).toEqual([0, 0, 0, 0]);
	expect([...clipped.data.slice((30 * 64 + 10) * 4, (30 * 64 + 10) * 4 + 4)]).toEqual([
		255, 0, 0, 255
	]);
	const visible = makeImg(64, 64);
	over(visible, clipped);
	over(visible, hat);
	const expected = composeCell(project, project.manifest.presets[0].items, 'idle', 'south', 0);
	expect(visible).toEqual(expected);
	const idleSheet = await decodePngBytes(files.get('outfits/default/idle.png')!);
	expect(idleSheet.w).toBe(expected.w);
	expect(idleSheet.data.slice(0, expected.data.length)).toEqual(expected.data);
	const text = new TextDecoder(),
		data = JSON.parse(text.decode(files.get('unity/pixeldoll_unity.json'))) as ReturnType<
			typeof unityJson
		>;
	expect(data.items.find((entry) => entry.id === 'base~hat')?.variantOf).toBe('base');
	expect(data.omissions).toEqual([
		{ clip: 'walk', direction: 'south', items: ['hat'] },
		{ clip: 'attack', direction: 'south', items: ['hat'] }
	]);
	const m = JSON.parse(text.decode(files.get('manifest.json'))) as Project['manifest'];
	delete m.export?.omissions;
	expect(unityJson(m).omissions).toEqual([]);
	expect(data.slots.find((slot) => slot.id === 'head')?.hides).toContain('hair');
	// The generated C# cannot be executed by Vitest: guard the resolver integration as well as the actual PNGs.
	const runtime = text.decode(files.get('unity/Runtime/Paperdoll.cs'));
	expect(runtime).toMatch(
		/Item\(Shown\(n\.slot == BaseSlot \? data\.baseItem : outfit\.Find\(x => x\.slot == n\.slot\)\?\.item, outfit\)\)/
	);
	expect(runtime).toContain('row.clip == anim && row.direction == dir');
	expect(runtime).toContain(
		'var (outfit, hidden) = DrawOutfit(action?.id ?? anim, action == null ? dir : actionDirection);'
	);
	// Kept until the clip, facing or equipment changes, so Sync doesn't rebuild it every frame.
	expect(runtime).toContain('if (same) return drawn;');
	expect(runtime).toContain('drawn = (outfit, HiddenSlots(outfit));');
	expect(runtime).toContain('foreach (var e in outfit)');
	expect(runtime).toContain('RenderStack(visible, anim, dir, cell, "", outfit, hidden');
	expect(runtime).toContain(
		'RenderStack(visible, action.id, actionDirection, upperCell, "", outfit, hidden'
	);
	expect(runtime).toContain(
		'RenderStack(visible, actionWalk, actionDirection, actionLowerCell, "lower", outfit, hidden'
	);
	expect(runtime).toContain(
		'RenderStack(visible, action.id, actionDirection, upperCell, "upper", outfit, hidden'
	);
	expect(runtime).toContain('var (outfit, hidden) = DrawOutfit(anim, dir);');
	const importer = text.decode(files.get('unity/Editor/PixelDollImporter.cs'));
	expect(importer.indexOf('doll.Sync();')).toBeGreaterThan(
		importer.indexOf('doll.clock.sprite = body[')
	);
	expect(importer.indexOf('PrefabUtility.SaveAsPrefabAsset(')).toBeGreaterThan(
		importer.indexOf('doll.Sync();')
	);
});
