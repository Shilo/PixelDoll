import { expect, test, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { exportFiles } from '../../src/lib/export/export.ts';
import { godotFiles, paperdollTscn, spriteFramesTres } from '../../src/lib/export/godot.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { cellHash } from '../../src/lib/rig/rig.ts';
import type { Item, Manifest, Project, Sha256 } from '../../src/lib/store/manifest.ts';
import { CURRENT_FORMAT } from '../../src/lib/store/manifest.ts';
import { bodyOnly, equipmentFixture } from './equipment-fixture.ts';

async function fixture(): Promise<Project> {
	const im = makeImg(64, 64);
	im.data.set([100, 100, 100, 255], (21 * 64 + 32) * 4);
	const hash = await cellHash(im);
	const item = (id: string, slot: string): Item => ({
		id,
		name: id,
		slot,
		status: 'accepted',
		mirror: 'flip',
		materials: [id],
		prompt: '',
		baseHash: hash,
		provenance: [],
		layers: [
			{
				id: 'main',
				role: 'fg',
				z: slot === 'body' ? 10 : 110,
				cells: {
					'walk-fast': { south: [hash, hash] },
					walk_fast: { south: [hash, hash] },
					once: { south: [hash, hash] }
				}
			}
		]
	});
	return {
		images: new Map([[hash, im]]),
		manifest: {
			format: CURRENT_FORMAT,
			name: 'Godot regression',
			app: 'test',
			rig: {
				cell: { w: 64, h: 64 },
				pivot: { x: 32, y: 56 },
				baseItem: 'base',
				baseHash: hash,
				directions: [{ id: 'south' }],
				animations: ['walk-fast', 'walk_fast', 'once'].map((id) => ({
					id,
					cells: 2,
					loop: id !== 'once',
					frames: [
						{ cell: 1, ms: 125 },
						{ cell: 0, ms: 50 },
						{ cell: 1, ms: 75 }
					]
				}))
			},
			slots: [
				{ id: 'body', class: 'base', z: 10 },
				{ id: 'hair', class: 'rigid', z: 110 }
			],
			materials: ['base', 'a', 'b'].map((id) => ({
				id,
				owner: id,
				label: id,
				ramp: ['#646464'],
				variants: { blue: ['#0000ff'], red: ['#ff0000'] },
				...(id === 'a' ? { defaultVariant: 'blue' } : {})
			})),
			items: [item('base', 'body'), item('a', 'hair'), item('b', 'hair')],
			presets: [
				{ id: 'default', name: 'Default', items: { body: null, hair: 'a' }, variants: {} },
				{ id: 'red', name: 'Red', items: { hair: 'a' }, variants: { a: 'red' } }
			]
		}
	};
}

test('Godot retains every alternate item as a scene dependency and uses raw sources for palette swaps', async () => {
	const result = await exportFiles(await fixture(), { engines: ['godot'], baked: true });
	expect(result.errors).toEqual([]);
	const files = new Map(
		result.entries.map((file) => [file.name, new TextDecoder().decode(file.data)])
	);
	expect(files.get('godot/Paperdoll.tscn')).toContain('library = ExtResource("library")');
	const library = files.get('godot/library.tres')!;
	for (const name of ['base', 'a', 'b']) expect(library).toContain(`path="${name}_main.tres"`);
	expect(library).toContain('metadata/manifest = {');
	expect(files.get('godot/a_main.tres')).toContain('../layers/a/walk-fast.source.png');
	expect(files.get('godot/README.txt')).toContain('selected-scene');
});

test('Godot initial equipment ignores inherited outfit entries', async () => {
	const m = (await fixture()).manifest;
	m.presets[0].items = Object.create({ hair: 'a' });
	expect(paperdollTscn(m)).not.toContain('path="a_main.tres"');
	m.presets[0].items.hair = 'a';
	expect(paperdollTscn(m)).toContain('path="a_main.tres"');
});

test('Godot move resource IDs remain unique for hyphens and underscores and preserve playlist timing', async () => {
	const m = (await fixture()).manifest;
	for (const item of m.items)
		for (const layer of item.layers)
			layer.sheets = Object.fromEntries(m.rig.animations.map((a) => [a.id, `${a.id}.png`]));
	const text = spriteFramesTres(m, 'base', 'main');
	const ids = [...text.matchAll(/\[(?:ext|sub)_resource[^\n]* id="([^"]+)"\]/g)].map(
		(match) => match[1]
	);
	expect(new Set(ids).size).toBe(ids.length);
	expect(text).toContain('&"walk-fast_south"');
	expect(text).toContain('&"walk_fast_south"');
	expect(text).toContain('"duration": 2.5');
	expect(text).toContain('"duration": 1.5');
	expect(text).toContain('"speed": 20.0');
	expect(godotFiles(m).find((f) => f.name === 'godot/library.tres')).toBeDefined();
});

test('Godot scene maps large manifest depths and initial-cell overrides to bounded stable ranks', async () => {
	const m = (await fixture()).manifest;
	m.items[0].layers[0].z = 10000;
	for (const item of m.items.slice(1)) item.layers[0].z = 9999;
	m.slots[1].zOverrides = [{ layer: 'fg', cell: 1, z: 10001 }];
	const text = paperdollTscn(m);
	expect(text).toMatch(/name="body_fg"[^\n]*\]\nz_index = 0\n/);
	expect(text).toMatch(/name="hair_fg"[^\n]*\]\nz_index = 1\n/);
	m.slots[1].zOverrides = [{ layer: 'fg', z: 10000 }];
	expect(paperdollTscn(m)).toMatch(/name="body_fg"[^\n]*\]\nz_index = 0\n/);
	expect(paperdollTscn(m)).toMatch(/name="hair_fg"[^\n]*\]\nz_index = 1\n/);
	expect(m.items[0].layers[0].z).toBe(10000);
	expect(m.items[1].layers[0].z).toBe(9999);
});

test('Godot scene ties equal depths by slot, then bg, fg and any other role', async () => {
	const m = (await fixture()).manifest;
	const hair = m.items.find((item) => item.id === 'a')!;
	// Listed before its owner, so a tie order that lumps every non-bg role together keeps stow_back first.
	m.items.unshift({
		...structuredClone(hair),
		id: 'a@stowed',
		variantOf: 'a',
		stowed: true,
		layers: [{ ...hair.layers[0], id: 'stow', role: 'stow_back' }]
	});
	hair.layers.push({ ...hair.layers[0], id: 'bg', role: 'bg' });
	const text = paperdollTscn(m);
	const at = (role: string) => text.indexOf(`[node name="hair_${role}"`);
	expect(at('bg')).toBeGreaterThan(0);
	expect(at('bg')).toBeLessThan(at('fg'));
	expect(at('fg')).toBeLessThan(at('stow_back'));
	const rank = (role: string) => Number(text.slice(at(role)).match(/z_index = (-?\d+)/)![1]);
	expect(rank('bg')).toBeLessThan(rank('fg'));
	expect(rank('fg')).toBeLessThan(rank('stow_back'));
});

test('Godot refuses more layer nodes than its native z range can represent', async () => {
	const m = (await fixture()).manifest,
		item = m.items[0],
		layer = item.layers[0];
	m.slots = Array.from({ length: 4097 }, (_, i) => ({
		...m.slots[0],
		id: i ? `slot${i}` : 'body'
	}));
	m.items = m.slots.map((slot, i) => ({
		...item,
		id: i ? `item${i}` : 'base',
		slot: slot.id,
		layers: [
			{ ...layer, id: 'fg', role: 'fg' },
			{ ...layer, id: 'bg', role: 'bg' }
		]
	}));
	expect(() => paperdollTscn(m)).toThrow('Godot: supports at most 8193');
});

const nativeBodyId = 'base';
const nativeHatId = 'alt_hat'.padEnd(40, 'a');
const nativeCapeId = 'woven_cape'.padEnd(40, 'c');

async function mountedExports() {
	// Use Studio's automatic clip choices without opening a tab.
	vi.doMock('../../src/studio/experience/state.svelte.ts', () => ({
		experience: { liveRoles: {}, ridingPoses: {} }
	}));
	const { mountPair } = await import('../../src/studio/experience/mountExport.ts');
	const rider = bodyOnly(await equipmentFixture());
	const horse = bodyOnly(await equipmentFixture());
	for (const project of [horse, rider]) {
		const riding = project === rider;
		const { rig, items } = project.manifest;
		const id = riding ? 'ride' : 'walk';
		project.manifest.exportId = riding ? 'rider' : 'horse';
		rig.animations = [
			{
				id,
				exportId: riding ? 'seated' : 'trot',
				cells: 2,
				loop: true,
				frames: riding
					? [
							{ cell: 0, ms: 160 },
							{ cell: 1, ms: 160 }
						]
					: [
							{ cell: 1, ms: 80 },
							{ cell: 0, ms: 180 }
						]
			}
		];
		rig.directions.push({ id: 'east' });
		const rows: Record<'south' | 'east', Sha256[]> = { south: [], east: [] };
		items[0].layers[0].cells = { [id]: rows };
		for (const facing of ['south', 'east'] as const) {
			const hip = facing === 'south' ? 25 : 28;
			if (riding) {
				rig.anchors ??= { hip: { ride: {} } };
				rig.anchors.hip!.ride[facing] = [
					[hip, 40],
					[hip, 40]
				];
			}
			for (const cell of [0, 1]) {
				// Top-left ink marks the hip or the back. Only the mount bobs.
				const image = makeImg(64, 64);
				const x = riding ? hip : 32;
				const y = riding ? 40 : (facing === 'south' ? 34 : 32) - 3 * cell;
				for (const pixel of [y * 64 + x, (y + 1) * 64 + x + (riding ? cell : 0)])
					image.data.set([180, 120, 90, 255], pixel * 4);
				const hash = await cellHash(image);
				project.images.set(hash, image);
				rows[facing].push(hash);
			}
		}
	}
	rider.manifest.rig.mount = { character: 'horse' };
	const mount = mountPair('rider', rider, rider.manifest.presets[0].items, {
		kind: 'character',
		mount: { id: 'horse', name: 'Horse', project: horse, items: horse.manifest.presets[0].items }
	});
	if (!mount) throw new Error('No mounted playback exported');
	const entries = [];
	for (const project of [horse, rider]) {
		const output = await exportFiles(project, {
			engines: ['godot'],
			baked: false,
			mount: project === rider ? mount : undefined
		});
		expect(output.errors).toEqual([]);
		for (const { name, data } of output.entries)
			entries.push({ name: project.manifest.exportId + '/' + name, data });
	}
	return entries;
}

// Opt-in native smoke/regression: GODOT_BIN=<Godot console executable> npm test -- godot-export
test.skipIf(!process.env.GODOT_BIN)(
	'Godot natively runs palettes, presets, ownership, links, equipment guards and mounted playback',
	async ({ onTestFinished }) => {
		const directory = mkdtempSync(join(tmpdir(), 'pixeldoll-godot-export-'));
		onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
		const project = await fixture();
		const body = project.images.get(
			project.manifest.items[0].layers[0].cells!['walk-fast']!.south![0]!
		)!;
		const cutBody = { ...body, data: body.data.slice() };
		for (const pixel of [12 * 64 + 20, 16 * 64 + 44])
			cutBody.data.set([100, 100, 100, 255], pixel * 4);
		const bodyHash = await cellHash(cutBody),
			empty = makeImg(64, 64),
			emptyHash = await cellHash(empty);
		project.images.set(bodyHash, cutBody);
		project.images.set(emptyHash, empty);
		for (const dirs of Object.values(project.manifest.items[0].layers[0].cells!))
			dirs!.south = [bodyHash, bodyHash];
		// Non-default one-cell State whose pixels no Move cell has: (5, 5) marks it on the body and hair layers.
		const marked = async (image: typeof body) => {
			const copy = { ...image, data: image.data.slice() };
			copy.data.set([0, 200, 0, 255], (5 * 64 + 5) * 4);
			const markedHash = await cellHash(copy);
			project.images.set(markedHash, copy);
			return markedHash;
		};
		const stateBodyHash = await marked(cutBody),
			stateLayerHash = await marked(body);
		project.manifest.rig.animations.push({
			id: 'ready-stance',
			kind: 'state',
			cells: 1,
			loop: false,
			frames: [{ cell: 0, ms: 150 }]
		});
		for (const item of project.manifest.items)
			item.layers[0].cells!['ready-stance'] = {
				south: [item.slot === 'body' ? stateBodyHash : stateLayerHash]
			};
		for (const [id, slot, pixel] of [
			['hat', 'head', 12 * 64 + 20],
			['cape', 'back', 16 * 64 + 44]
		] as const) {
			project.manifest.slots.push({ id: slot, class: 'rigid', z: 130 });
			project.manifest.items.push({
				...structuredClone(project.manifest.items[0]),
				id,
				name: id,
				slot,
				materials: [],
				layers: [
					{
						id: 'main',
						role: 'fg',
						z: 130,
						cells: Object.fromEntries(
							project.manifest.rig.animations.map((anim) => [
								anim.id,
								{ south: Array.from({ length: anim.cells }, () => emptyHash) }
							])
						)
					}
				],
				baseCut: Object.fromEntries(
					project.manifest.rig.animations.map((anim) => [
						anim.id,
						{ south: Array.from({ length: anim.cells }, () => [pixel]) }
					])
				)
			});
			project.manifest.presets[0].items[slot] = id;
		}
		for (const [id, anchor] of [
			['weapon_extra', 'hand_r'],
			['shield_extra', 'hand_l']
		] as const) {
			project.manifest.slots.push({
				id,
				class: 'held',
				anchor,
				z: 150,
				profile: anchor === 'hand_l' ? 'off_hand' : 'main_hand'
			});
			project.manifest.items.push({
				...structuredClone(project.manifest.items[0]),
				id,
				name: id,
				slot: id,
				materials: [],
				hides: id === 'weapon_extra' ? ['off_hand'] : []
			});
		}
		project.manifest.rig.directions.push({ id: 'west', mirrorOf: 'south' });
		project.manifest.slots.push({ id: 'hood', profile: 'head', class: 'rigid', z: 140 });
		const hood = structuredClone(project.manifest.items[1]);
		Object.assign(hood, { id: 'hood', name: 'Hood', slot: 'hood', hides: ['hair'], materials: [] });
		const hoodHash = project.manifest.rig.baseHash;
		hood.layers[0].cells!['walk-fast'] = { south: [null, hoodHash], west: [hoodHash, hoodHash] };
		hood.layers[0].cells!.once = { south: [null, hoodHash] };
		hood.baseCut = { 'walk-fast': { south: [[21 * 64 + 32], [21 * 64 + 32]] } };
		project.manifest.items.push(hood);
		for (const item of project.manifest.items.slice(1))
			item.coverage = Object.entries(item.layers[0].cells!).flatMap(([clip, rows]) =>
				Object.entries(rows).flatMap(([dir, cells]) =>
					cells.flatMap((hash, index) => (hash ? [`${clip}/${dir}/${index}` as const] : []))
				)
			) as Item['coverage'];
		project.manifest.rig.directions.unshift({ id: 'east' });
		project.manifest.rig.animations.unshift({
			id: 'empty',
			cells: 1,
			loop: false,
			frames: [{ cell: 0, ms: 100 }]
		});
		project.manifest.items[0].layers[0].z = 10000;
		for (const item of project.manifest.items.slice(1)) item.layers[0].z = 9999;
		project.manifest.slots[1].zOverrides = [{ layer: 'fg', cell: 0, z: 10001 }];
		project.manifest.exportId = 'native_doll';
		project.manifest.items[0].exportId = 'body'.padEnd(40, 'b');
		project.manifest.items.find((item) => item.id === 'hat')!.exportId = nativeHatId;
		project.manifest.items.find((item) => item.id === 'cape')!.exportId = nativeCapeId;
		const output = await exportFiles(project, {
			engines: ['godot'],
			baked: true,
			roles: {
				walk: [{ clip: 'walk-fast', directions: ['south', 'west', 'east'] }],
				idle: [
					{ clip: 'ready-stance', directions: ['south', 'west'] },
					{ clip: 'walk-fast', directions: ['south', 'west'] }
				],
				attack: [
					{ clip: 'ready-stance', directions: ['south'] },
					{ clip: 'walk-fast', directions: ['south', 'west'] }
				]
			}
		});
		expect(output.errors).toEqual([]);
		const decoder = new TextDecoder();
		const m = JSON.parse(
			decoder.decode(output.entries.find((entry) => entry.name === 'manifest.json')!.data)
		) as Manifest;
		expect(m.export?.omissions).toContainEqual({
			clip: 'walk-fast',
			direction: 'south',
			items: ['hood']
		});
		// Use ordinary sheets as action planes so this check isolates native outfit resolution.
		m.actionLayers = {
			planes: [
				{
					clip: 'walk_fast',
					part: 'lower',
					anchors: [
						{
							direction: 'south',
							cells: [
								[0, 0],
								[0, 0]
							]
						}
					]
				},
				{
					clip: 'once',
					part: 'upper',
					anchors: [
						{
							direction: 'south',
							cells: [
								[0, 0],
								[0, 0]
							]
						}
					]
				}
			],
			pairs: [
				{
					walk: 'walk_fast',
					action: 'once',
					direction: 'south',
					upperCells: 2,
					blocked: [],
					cells: Array.from({ length: 4 }, () => ({ x: 3, y: 0 }))
				}
			]
		};
		// A stowed look for the two-handed weapon, as export's materializeStow ships it: its own pivot marks its draws.
		const weapon = m.items.find((item) => item.slot === 'weapon_extra')!;
		expect(weapon.id).toBe('weapon_extra');
		const { hides: _hides, ...weaponLook } = structuredClone(weapon);
		m.items.push({
			...weaponLook,
			id: 'weapon_extra@stowed',
			variantOf: weapon.id,
			stowed: true,
			layers: weaponLook.layers.map((layer) => ({
				...layer,
				role: 'stow_back' as const,
				pivot: { x: 32, y: 50 }
			}))
		});
		// A wide item in the same slot, whose stowed look has the outer role.
		const wide = { ...structuredClone(weaponLook), id: 'weapon_wide', exportId: 'weapon_wide' };
		m.items.push(wide, {
			...structuredClone(wide),
			id: 'weapon_wide@stowed',
			variantOf: wide.id,
			stowed: true,
			layers: structuredClone(wide.layers).map((layer) => ({
				...layer,
				role: 'stow_back_outer' as const,
				pivot: { x: 32, y: 48 }
			}))
		});
		for (const item of m.items)
			for (const layer of item.layers)
				layer.actionSheets = {
					lower: { walk_fast: layer.sheets!.walk_fast },
					upper: { once: layer.sheets!.once }
				};
		for (const entry of [
			...output.entries.filter((entry) => !entry.name.startsWith('godot/')),
			...godotFiles(m),
			...(await mountedExports())
		]) {
			const path = join(directory, entry.name);
			mkdirSync(dirname(path), { recursive: true });
			if (typeof entry.data !== 'string' && !(entry.data instanceof Uint8Array))
				throw new Error(`Unexpected image output at ${entry.name}`);
			writeFileSync(path, entry.data);
		}
		writeFileSync(
			join(directory, 'project.godot'),
			'config_version=5\n[application]\nconfig/name="Godot export regression"\n[rendering]\nrenderer/rendering_method="gl_compatibility"\n'
		);
		writeFileSync(join(directory, 'verify.gd'), NATIVE_TEST);
		const options = {
			encoding: 'utf8' as const,
			timeout: 60_000,
			env: {
				...process.env,
				APPDATA: directory,
				LOCALAPPDATA: directory,
				TEMP: directory,
				TMP: directory
			}
		};
		const imported = spawnSync(
			process.env.GODOT_BIN!,
			['--headless', '--path', directory, '--editor', '--import', '--quit'],
			options
		);
		expect(imported.status, imported.stdout + imported.stderr).toBe(0);
		expect(imported.stdout + imported.stderr).not.toMatch(
			/SCRIPT ERROR|Parse Error|Failed loading resource/
		);
		const run = spawnSync(
			process.env.GODOT_BIN!,
			['--headless', '--path', directory, '--fixed-fps', '60', '--script', 'verify.gd'],
			options
		);
		writeFileSync(join(directory, 'native.log'), run.stdout + run.stderr);
		expect(run.status, run.stdout + run.stderr).toBe(0);
		expect(run.stdout + run.stderr).not.toMatch(/SCRIPT ERROR|ERROR:/);
		expect((run.stderr.match(/WARNING: PixelDoll:/g) ?? []).length).toBe(11);
		expect(run.stdout).toContain('GODOT_EXPORT_PASS');
		expect(readFileSync(join(directory, 'native.log'), 'utf8')).toContain('GODOT_EXPORT_PASS');
		writeFileSync(
			join(directory, 'export_presets.cfg'),
			'[preset.0]\nname="Regression"\nplatform="Windows Desktop"\nrunnable=true\nexport_filter="scenes"\nexport_files=PackedStringArray("res://godot/Paperdoll.tscn", "res://horse/godot/Paperdoll.tscn", "res://rider/godot/Paperdoll.tscn")\ninclude_filter="rider/mount.json"\nexclude_filter=""\n[preset.0.options]\nbinary_format/architecture="x86_64"\n'
		);
		const pack = join(directory, 'regression.pck');
		const packaged = spawnSync(
			process.env.GODOT_BIN!,
			['--headless', '--path', directory, '--export-pack', 'Regression', pack],
			options
		);
		writeFileSync(join(directory, 'pack.log'), packaged.stdout + packaged.stderr);
		expect(packaged.status, packaged.stdout + packaged.stderr).toBe(0);
		expect(packaged.stdout + packaged.stderr).not.toMatch(/ERROR:/);
		// The verifier stays outside the PCK; every resource it tests must be loaded through the selected-scene pack.
		const packed = spawnSync(
			process.env.GODOT_BIN!,
			[
				'--headless',
				'--main-pack',
				pack,
				'--fixed-fps',
				'60',
				'--script',
				join(directory, 'verify.gd')
			],
			options
		);
		writeFileSync(join(directory, 'packed-runtime.log'), packed.stdout + packed.stderr);
		expect(packed.status, packed.stdout + packed.stderr).toBe(0);
		expect(packed.stdout + packed.stderr).not.toMatch(/ERROR:/);
		expect((packed.stderr.match(/WARNING: PixelDoll:/g) ?? []).length).toBe(11);
		expect(packed.stdout).toContain('GODOT_EXPORT_PASS');
	},
	120_000
);

const NATIVE_TEST = `extends SceneTree
var fails := 0
func check(ok: bool, message: String) -> void:
	if not ok:
		fails += 1
		printerr(message)
func color(doll: Node, slot: String) -> Color:
	var node: AnimatedSprite2D = doll.get_node(slot + "_fg")
	return node.sprite_frames.get_frame_texture(node.animation, node.frame).get_image().get_pixel(32, 21)
func state_marked(doll: Node, slot: String, x: int) -> bool:
	var node: AnimatedSprite2D = doll.get_node(slot + "_fg")
	var image := node.sprite_frames.get_frame_texture(node.animation, node.frame).get_image()
	# The displayed pixel: a mirrored view shows its source's frame through flip_h.
	return image.get_pixel(image.get_width() - 1 - x if node.flip_h else x, 5) == Color8(0, 200, 0)
func ink_bounds(body: AnimatedSprite2D) -> Rect2:
	check(body.is_visible_in_tree() and not body.centered and not body.flip_h, "Mounted artwork draws from the authored top left")
	var image := body.sprite_frames.get_frame_texture(body.animation, body.frame).get_image()
	var ink := image.get_used_rect()
	return Rect2(body.to_global(body.offset + Vector2(ink.position)), Vector2(ink.size))
func check_mounted() -> void:
	var pair = JSON.parse_string(FileAccess.get_file_as_string("res://rider/mount.json"))
	var horse = load("res://horse/godot/Paperdoll.tscn").instantiate()
	var rider = load("res://rider/godot/Paperdoll.tscn").instantiate()
	root.add_child(horse)
	root.add_child(rider)
	check(horse.name == pair.mount.exportId, "The mounted character links the exported horse")
	var mode = pair.facings.south.walk
	check(horse.play_anim(mode.mount.clip, mode.mount.direction, true), "Start the horse")
	check(rider.play_anim(mode.rider.clip, mode.rider.direction, true), "Start the rider")
	var ground := Vector2(100, 200)
	var steps := []
	for tick in 30:
		var state := Vector2i(horse.body.frame, rider.body.frame)
		if steps.is_empty() or steps.back() != state:
			steps.append(state)
		if state.y == 1:
			mode = pair.facings.east.walk
			check(horse.set_direction(mode.mount.direction) and rider.set_direction(mode.rider.direction), "Turn both actors mid-stride")
		var step = mode.frames[horse.body.frame]
		horse.position = ground + Vector2(mode.mount.offset.x, mode.mount.offset.y)
		rider.position = ground + Vector2(step.rider.x, step.rider.y)
		root.move_child(horse if mode.mountInFront else rider, -1)
		check((horse.get_index() > rider.get_index()) == (state.y != 1), "Mount leads south and rider leads east")
		var seat := ink_bounds(horse.body).position + Vector2.DOWN
		var pose := ink_bounds(rider.body)
		check(pose.position == seat, "The rider hip follows the drawn seat at tick %d" % tick)
		check(pose.size.x == 1 + state.y, "The rider shows its own pose through the turn")
		if state.y == 1:
			check(horse.body.animation == "trot_east" and rider.body.animation == "seated_east", "Both sprites face east")
			check(seat == ground + Vector2(0, -23), "Turning preserves the second step and shows the east artwork")
			break
		check(seat == ground + Vector2(0, -24 if state.x == 0 else -21), "The south gait moves the seat three pixels")
		await process_frame
	check(steps == [Vector2i(0, 0), Vector2i(1, 0), Vector2i(1, 1)], "The horse steps before the rider changes pose: %s" % [steps])
	horse.queue_free()
	rider.queue_free()
func _initialize() -> void:
	run.call_deferred()
func run() -> void:
	await check_mounted()
	var doll = load("res://godot/Paperdoll.tscn").instantiate()
	root.add_child(doll)
	await process_frame
	check(doll.name == "native_doll", "Scene identity uses the character export ID")
	check(doll.anim == "walk-fast" and doll.dir == "south", "Startup skips empty moves and unavailable first rig view")
	check(doll._shown("base") == "${nativeBodyId}~${nativeHatId}~${nativeCapeId}", "Both cutters select the combined body")
	var image: Image = doll.body.sprite_frames.get_frame_texture(doll.body.animation, doll.body.frame).get_image()
	check(image.get_pixel(20, 12).a == 0 and image.get_pixel(44, 16).a == 0, "Both cuts remain transparent")
	doll.equip("head", "")
	check(doll._shown("base") == "${nativeBodyId}~${nativeCapeId}", "One removed cutter restores its original body pixels")
	doll.equip("back", "")
	check(doll._shown("base") == "${nativeBodyId}", "Removing all cutters restores the original body")
	doll.equip("back", "${nativeCapeId}")
	doll.equip("head", "${nativeHatId}")
	check(doll._shown("base") == "${nativeBodyId}~${nativeHatId}~${nativeCapeId}", "Equipment order leaves both cuts applied")
	doll.play_anim("walk-fast", "west")
	image = doll.body.sprite_frames.get_frame_texture(doll.body.animation, doll.body.frame).get_image()
	check(image.get_pixel(43, 12).a == 0 and image.get_pixel(19, 16).a == 0, "Mirrored combined cuts remain transparent")
	doll.play_anim("walk-fast", "south")
	check(doll.get_node("hair_fg").z_index < doll.body.z_index, "Large source depths retain initial relative ordering")
	check(doll.manifest.items[0].layers[0].z == 10000 and doll.manifest.items[1].layers[0].z == 9999, "Native ranks must retain original manifest depths")
	doll.body.set_frame_and_progress(1, 0.2)
	check(doll.get_node("hair_fg").z_index > doll.body.z_index, "Cell override crosses large source depths using bounded ranks")
	doll.manifest.slots[1]["zOverrides"] = [{"layer": "fg", "z": 10000}]
	doll._sync()
	check(doll.body.z_index < doll.get_node("hair_fg").z_index, "Equal-depth ranks preserve manifest slot order")
	doll.manifest.slots[1]["zOverrides"] = [{"layer": "fg", "cell": 0, "z": 10001}]
	doll.body.set_frame_and_progress(0, 0.0)
	check(not doll.play_anim("walk-fast", "east"), "Unavailable view reports failure")
	check(doll.dir == "south", "Unavailable view must not replace active playback")
	check(not doll.play_anim("empty", "south"), "Unavailable move reports failure")
	check(doll.anim == "walk-fast", "Empty move must not replace active playback")
	doll.manifest.presets[0].items["base"] = null
	check(doll.set_preset(doll.manifest.presets[0].id), "Default outfit can be restored")
	check(doll.equipped.base == "${nativeBodyId}", "Default must retain frozen base even with base:null")
	check(color(doll, "hair") == Color.BLUE, "Default must use sourceSheets and defaultVariant")
	check(color(doll, "base") == Color8(100, 100, 100), "Equal source RGBs must remain owner-local")
	doll.play_anim("walk_fast", "south")
	doll.body.set_frame_and_progress(1, 0.4)
	doll.set_preset("red")
	check(color(doll, "hair") == Color.RED, "Preset variant must replace default")
	check(doll.body.frame == 1 and is_equal_approx(doll.body.frame_progress, 0.4) and doll.body.is_playing(), "Palette changes must preserve playback")
	doll.set_variant("a_1", null)
	check(color(doll, "hair") == Color.BLUE, "Clearing a selection restores its material default without changing equipment")
	check(doll.equipped.hair == "a" and doll.body.frame == 1 and is_equal_approx(doll.body.frame_progress, 0.4), "Clearing a selection preserves equipment and playback")
	doll.set_variant("a_1", "")
	check(color(doll, "hair") == Color8(100, 100, 100), "Empty selection means source colors, not the material default")
	doll.set_variant("a_1", null)
	doll.play_anim("walk_fast", "south")
	check(doll.body.frame == 1 and is_equal_approx(doll.body.frame_progress, 0.4), "Repeated play preserves active progress")
	doll.play_anim("walk_fast", "south", true)
	check(doll.body.frame == 0 and is_zero_approx(doll.body.frame_progress), "Explicit restart returns to the first playlist entry")
	# The last entry repeats cell 1 with its own 75 ms, so only a kept playlist index (2, not 0) passes.
	var turns := [0]
	var count_turn := func(): turns[0] += 1
	doll.body.animation_finished.connect(count_turn)
	doll.body.animation_looped.connect(count_turn)
	doll.body.set_frame_and_progress(2, 0.4)
	check(doll.set_direction("west"), "Turning to an available view succeeds")
	check(doll.anim == "walk_fast" and doll.dir == "west" and doll.body.animation == "walk_fast_west" and doll.get_node("hair_fg").animation == "walk_fast_west", "Turning changes only the facing on every layer")
	check(doll.body.frame == 2 and is_equal_approx(doll.body.frame_progress, 0.4) and doll.body.is_playing() and doll.get_node("hair_fg").frame == 2, "Turning keeps the playlist entry, progress and playback")
	check(doll.set_direction("west") and doll.body.frame == 2 and is_equal_approx(doll.body.frame_progress, 0.4), "Turning to the current view is a no-op")
	check(not doll.set_direction("east"), "Turning to an unavailable view reports failure")
	check(doll.dir == "west" and doll.body.animation == "walk_fast_west" and doll.body.frame == 2 and is_equal_approx(doll.body.frame_progress, 0.4), "A rejected turn preserves playback")
	check(doll.set_direction("south") and turns[0] == 0, "Turning replays no lifecycle signals")
	doll.body.animation_finished.disconnect(count_turn)
	doll.body.animation_looped.disconnect(count_turn)
	var idle = load("res://godot/Paperdoll.tscn").instantiate()
	check(not idle.set_direction("south"), "Turning without an active move reports failure")
	idle.free()
	check(not doll.equip("base", ""), "Frozen-body mutation reports failure")
	check(not doll.equip("hair", "${nativeBodyId}"), "Wrong-slot equipment reports failure")
	check(doll.equipped.base == "${nativeBodyId}" and doll.equipped.hair == "a", "Frozen base and wrong-slot guards")
	check(doll.equip("shield_extra", "shield_extra"), "Custom left-hand equipment loads")
	check(doll.equip("weapon_extra", "weapon_extra"), "Custom right-hand equipment loads")
	check(not doll.get_node("shield_extra_fg").visible, "Two-handed custom weapon hides copied off-hand slots")
	doll.equip("weapon_extra", "")
	check(doll.get_node("shield_extra_fg").visible, "Removing custom weapon restores copied off-hand slot")
	doll.equip("shield_extra", "")
	var weapon_hand: AnimatedSprite2D = doll.get_node("weapon_extra_fg")
	var weapon_back: AnimatedSprite2D = doll.get_node("weapon_extra_stow_back")
	var shield: AnimatedSprite2D = doll.get_node("shield_extra_fg")
	doll.body.set_frame_and_progress(1, 0.4)
	var hair_shown: String = doll._shown("hair")
	check(not doll.is_stowed() and not weapon_back.visible, "Stowing starts off")
	check(doll.equip("weapon_extra", "weapon_extra") and weapon_hand.visible, "The weapon shows in hand")
	doll.set_stowed(true)
	check(doll.is_stowed() and weapon_back.visible and not weapon_hand.visible and weapon_back.offset == Vector2(-32, -50), "Stowing draws the stowed look in place of the hand art")
	check(doll._shown("hair") == hair_shown and doll.get_node("hair_fg").visible, "Stowing leaves non-held slots unchanged")
	check(doll.body.frame == 1 and is_equal_approx(doll.body.frame_progress, 0.4) and doll.body.is_playing() and weapon_back.frame == 1, "Stowing redraws without restarting playback")
	var weapon_outer: AnimatedSprite2D = doll.get_node("weapon_extra_stow_back_outer")
	check(not weapon_outer.visible and doll.equip("weapon_extra", "weapon_wide") and weapon_outer.visible and not weapon_back.visible and not weapon_hand.visible and weapon_outer.offset == Vector2(-32, -48), "A wide item in the same slot draws its own outer look while stowed")
	check(weapon_outer.frame == 1 and is_equal_approx(doll.body.frame_progress, 0.4), "Swapping stowed items keeps playback")
	check(doll.equip("weapon_extra", "weapon_extra") and weapon_back.visible and not weapon_outer.visible, "Swapping back hides the outer look")
	check(doll.equip("shield_extra", "shield_extra") and not shield.visible, "A stowed two-hander still hides the off hand")
	doll.equip("weapon_extra", "")
	check(doll.is_stowed() and not shield.visible and not weapon_back.visible, "A held item without a stowed look hides while stowed")
	doll.equip("shield_extra", "")
	doll.set_preset(doll.manifest.presets[0].id)
	doll.equip("weapon_extra", "weapon_extra")
	check(doll.is_stowed() and weapon_back.visible and not weapon_hand.visible, "Equipment and outfit changes keep the stowed flag")
	doll.set_stowed(false)
	check(not doll.is_stowed() and weapon_hand.visible and not weapon_back.visible, "Unstowing restores the hand art")
	doll.equip("weapon_extra", "")
	var before := JSON.stringify({"items": doll.equipped, "variants": doll.variants})
	check(not doll.set_preset("missing"), "Unknown outfit reports failure")
	check(not doll.set_preset(""), "An empty outfit ID must not silently clear equipment")
	check(not doll.set_variant("missing", "red"), "Unknown material reports failure")
	check(not doll.set_variant("a_1", 42), "Invalid color type reports failure before mutation")
	check(JSON.stringify({"items": doll.equipped, "variants": doll.variants}) == before, "Rejected outfit and material preserve state")
	doll.equip("hair", "b")
	check(color(doll, "hair") == Color8(100, 100, 100), "Unworn alternate equipment must load without palette bleed")
	doll.set_variant("b_1", "blue")
	check(color(doll, "hair") == Color.BLUE, "Runtime variant")
	doll.manifest.materials[2]["linkTo"] = "a_1"
	doll.set_variant("a_1", "red")
	check(color(doll, "hair") == Color.RED, "Linked material selection")
	doll.manifest.materials[1]["linkTo"] = "b_1"
	doll.set_variant("a_1", "blue")
	check(color(doll, "hair") == Color8(100, 100, 100), "Linked cycles must retain source palette")
	doll.equip("head", "${nativeHatId}")
	doll.equip("back", "${nativeCapeId}")
	for it in doll.manifest.items:
		if it.id == "${nativeHatId}":
			it["hides"] = ["back"]
		if it.id == "${nativeCapeId}":
			it["hides"] = ["head"]
	doll._refresh()
	check(doll.get_node("back_fg").visible and not doll.get_node("head_fg").visible, "Two items that hide each other keep the later slot visible")
	for it in doll.manifest.items:
		if it.id == "${nativeHatId}" or it.id == "${nativeCapeId}":
			it.erase("hides")
	doll._refresh()
	check(doll.get_node("back_fg").visible and doll.get_node("head_fg").visible, "Both show again without hides")
	doll.play_anim("walk-fast", "south", true)
	for tick in 9:
		await process_frame
	check(doll.body.frame > 0 and not state_marked(doll, "base", 5), "The Move animates without State pixels")
	check(doll.play_anim("ready-stance", "south"), "Explicit State selection uses its public ID")
	check(doll.anim == "ready-stance" and doll.body.animation == "ready-stance_south" and doll.get_node("hair_fg").animation == "ready-stance_south", "State selection drives every layer")
	check(doll.body.frame == 0 and state_marked(doll, "base", 5) and state_marked(doll, "hair", 5), "Selecting a State during a Move shows the State cell")
	for tick in 20:
		await process_frame
	check(doll.body.sprite_frames.get_frame_count("ready-stance_south") == 1 and not doll.body.is_playing() and doll.body.frame == 0, "Non-looping State completes on its one cell")
	check(state_marked(doll, "base", 5) and state_marked(doll, "hair", 5), "Completed State holds its cell on every layer")
	doll.play_anim("ready-stance", "west")
	check(doll.body.frame == 0 and state_marked(doll, "base", 58) and state_marked(doll, "hair", 58), "Mirrored State shows the mirrored State cell")
	# The hood draws its own west art, so west keeps its rows; live-layering covers a compact west natively.
	check(not doll.manifest["export"].has("rows") and not doll.body.flip_h and not doll.get_node("hair_fg").flip_h, "A mirrored view with its own artwork keeps its rows unflipped")
	doll.play_anim("ready-stance", "west")
	doll.play_anim("walk-fast", "south")
	check(doll.body.animation == "walk-fast_south" and doll.body.frame == 0 and doll.body.is_playing() and not state_marked(doll, "base", 5), "Selecting a Move after a State starts the Move")
	doll.play_anim("once", "south", true)
	for tick in 20:
		await process_frame
	check(not doll.body.is_playing() and doll.body.frame == 2, "Once-only playback completes and holds the final playlist entry")
	check(doll.set_direction("west") and not doll.body.is_playing() and doll.body.animation == "once_west" and doll.body.frame == 2, "Turning a completed once-only clip holds its final entry")
	doll.set_direction("south")
	doll.play_anim("once", "south")
	check(doll.body.is_playing() and doll.body.frame == 0 and is_zero_approx(doll.body.frame_progress), "Selecting a completed once-only clip replays it")
	for a in doll.manifest.rig.animations:
		if a.has("directions") and a.directions.is_empty():
			continue
		doll.play_anim(a.id, "south")
		for i in 45:
			await process_frame
			check(doll.get_node("hair_fg").frame == doll.body.frame, "Layer frame synchronization")
	var pick: Dictionary = doll.resolve_role("walk", "west")
	check(pick.get("clip") == "walk-fast" and pick.get("direction") == "west" and pick.get("intended") == "west", "Roles resolve a mirrored facing")
	pick = doll.resolve_role("walk", "east")
	check(pick.get("clip") == "walk-fast" and pick.get("direction") == "south" and pick.get("intended") == "east", "Walking east without east art turns to the nearest facing with art")
	pick = doll.resolve_role("walk", "north-west")
	check(pick.get("direction") == "west", "A diagonal turns to the nearest facing with art")
	check(doll.resolve_role("jump", "south").is_empty() and doll.resolve_role("walk", "up").is_empty() and doll.resolve_role("toString", "south").is_empty(), "Unknown roles and facings resolve to nothing")
	check(doll.resolve_role("idle", "south").get("clip") == "ready-stance", "A State can serve a role")
	doll.play_anim("walk-fast", "south", true)
	doll.body.set_frame_and_progress(1, 0.3)
	check(doll.play_role("walk", "south").get("clip") == "walk-fast" and doll.body.frame == 1 and is_equal_approx(doll.body.frame_progress, 0.3), "play_role keeps progress like play_anim")
	check(doll.play_role("walk", "south", true).get("clip") == "walk-fast" and doll.body.frame == 0, "play_role restart starts over")
	check(doll.play_role("jump", "south").is_empty() and doll.anim == "walk-fast" and doll.dir == "south", "A missing role warns and keeps playback")
	check(doll.play_role("idle", "west").get("clip") == "ready-stance" and doll.anim == "ready-stance" and doll.dir == "west", "play_role switches clip and facing")
	check(doll.resolve_role("walk", Vector2(-1, 0.2)).get("direction") == "west" and doll.resolve_role("idle", Vector2.ZERO).get("direction") == "west", "Stick vectors resolve like compass ids, and zero keeps the facing shown")
	doll.play_role("walk", "south", true)
	doll.body.set_frame_and_progress(1, 0.3)
	check(doll.play_role("walk", "west").get("direction") == "west" and doll.dir == "west" and doll.body.frame == 1 and is_equal_approx(doll.body.frame_progress, 0.3), "A gait keeps its progress through a turn, as Play mode does")
	doll.play_role("walk", "south", true)
	check(doll.resolve_role("attack", Vector2(-1, 1)).get("clip") == "ready-stance", "A top-down attack faces the nearest art to the aim")
	doll.side_scroller = true
	var side_hit: Dictionary = doll.resolve_role("attack", Vector2(-1, 1))
	check(side_hit.get("clip") == "walk-fast" and side_hit.get("direction") == "west", "A side-scroller attack shows only side profiles")
	doll.side_scroller = false
	check(doll.play_role("idle", "south").get("direction") == "south", "Idle turns to the asked facing when it has art")
	var hair_node: AnimatedSprite2D = doll.get_node("hair_fg")
	var hood_node: AnimatedSprite2D = doll.get_node("hood_fg")
	doll.equip("hood", "hood")
	doll.play_anim("walk-fast", "south", true)
	for entry in 3:
		doll.body.set_frame_and_progress(entry, 0.4)
		check(hair_node.visible and not hood_node.visible, "An incomplete hood stays omitted on every entry and stops hiding hair")
		check(color(doll, "base").a == 1, "The omitted hood no longer cuts the body")
	check(doll.equipped.hood == "hood", "An omission leaves the equipped item intact")
	check(doll.set_direction("west") and hood_node.visible and not hair_node.visible, "The hood shows and hides hair in the complete facing")
	check(doll.body.frame == 2 and is_equal_approx(doll.body.frame_progress, 0.4), "Turning to a different outfit keeps the gait clock")
	image = doll.body.sprite_frames.get_frame_texture(doll.body.animation, doll.body.frame).get_image()
	check(image.get_pixel(31, 21).a == 0, "Turning to a complete facing restores the hood's body cut")
	doll.play_anim("walk_fast", "south", true)
	check(hood_node.visible and not hair_node.visible, "The hood shows and hides hair in another clip")
	doll.manifest.actionLayers.pairs[0].blocked = ["hood"]
	check(doll.can_layer_action("once", "south"), "Gear the action leaves out cannot block layering, as in Play mode")
	doll.manifest.actionLayers.pairs[0].blocked = ["b"]
	check(not doll.can_layer_action("once", "south"), "Hair the omitted hood stops hiding can block layering")
	doll.manifest.actionLayers.pairs[0].blocked = []
	doll.set_action_layering(true)
	check(doll.play_action("once", "south") == "layered", "The action can draw both parts")
	var hair_parts := []
	for node in doll._action_nodes:
		if node.visible:
			var atlas: AtlasTexture = node.texture
			check(not atlas.atlas.resource_path.contains("/hood/"), "The action omits the hood across both parts")
			if atlas.atlas.resource_path.contains("/b/"):
				hair_parts.append(node.position.x)
	hair_parts.sort()
	check(hair_parts == [0.0, 3.0], "Both parts use the action outfit and draw the hair")
	doll.play_anim("walk_fast", "south")
	doll.set_action_layering(false)
	check(doll.play_action("once", "south") == "full", "The action can draw in full mode")
	var full_hair := false
	for node in doll._action_nodes:
		if node.visible:
			var atlas: AtlasTexture = node.texture
			check(not atlas.atlas.resource_path.contains("/hood/"), "The full action also omits the hood")
			full_hair = full_hair or atlas.atlas.resource_path.contains("/b/")
	check(full_hair, "The full action draws the revealed hair")
	doll.play_anim("walk_fast", "south")
	doll.equip("weapon_extra", "weapon_extra")
	doll.set_stowed(true)
	doll.manifest.actionLayers.pairs[0].blocked = ["weapon_extra"]
	check(doll.can_layer_action("once", "south"), "Layering checks the stowed look, not the hand item it replaces")
	doll.manifest.actionLayers.pairs[0].blocked = ["weapon_extra@stowed"]
	check(not doll.can_layer_action("once", "south"), "A blocked stowed look blocks layering")
	doll.manifest.actionLayers.pairs[0].blocked = []
	doll.set_action_layering(true)
	check(doll.play_action("once", "south") == "layered", "A stowed outfit can layer an action")
	var back_parts := 0
	var hand_parts := 0
	for node in doll._action_nodes:
		if node.visible and (node.texture as AtlasTexture).atlas.resource_path.contains("/weapon_extra/"):
			if node.offset == Vector2(-32, -50):
				back_parts += 1
			else:
				hand_parts += 1
	check(back_parts == 2 and hand_parts == 0, "A layered action while stowed keeps the weapon on the back")
	doll.set_stowed(false)
	doll.equip("weapon_extra", "")
	doll.manifest["export"].erase("omissions")
	doll.equip("hood", "hood")
	doll.play_anim("walk-fast", "south", true)
	check(hood_node.visible and not hair_node.visible, "Without the field the normal outfit and its hides apply")
	doll.queue_free()
	await process_frame
	print("GODOT_EXPORT_PASS" if fails == 0 else "GODOT_EXPORT_FAIL: %s" % fails)
	quit(0 if fails == 0 else 1)
`;
