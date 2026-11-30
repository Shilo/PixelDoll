import { expect, test } from 'vitest';
import { bakedFrame, cellImg, composeCell } from '../../src/lib/compose/compose.ts';
import { recolor } from '../../src/lib/dress/dress.ts';
import { exportFiles, exportZip } from '../../src/lib/export/export.ts';
import { buildExport } from '../../src/lib/export/build.ts';
import { exportManifest, validate } from '../../src/lib/export/generic.ts';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import { decodePngBytes } from '../../src/lib/image/pngraw.ts';
import { cellHash } from '../../src/lib/rig/rig.ts';
import { projectEntries, readCharacterZip } from '../../src/lib/store/import.ts';
import { defaultExportSettings } from '../../src/lib/store/export-settings.ts';
import type { Manifest, Project } from '../../src/lib/store/manifest.ts';
import { zip } from '../../src/lib/store/zip.ts';
import { expectPixels } from './pixels.ts';
import { CURRENT_FORMAT } from '../../src/lib/store/manifest.ts';

const hash = `sha256:${'0'.repeat(64)}` as const;
const options = {
	engines: ['generic'] as const,
	baked: true,
	exportedAt: '2026-10-23T00:00:00.000Z'
};
const opts = () => ({ ...options, engines: [...options.engines] });
const crop = (im: Img, x: number, y: number, w: number, h: number): Img => {
	const out = makeImg(w, h);
	for (let row = 0; row < h; row++)
		out.data.set(
			im.data.subarray(((y + row) * im.w + x) * 4, ((y + row) * im.w + x + w) * 4),
			row * w * 4
		);
	return out;
};

async function fixture(): Promise<Project> {
	const body = makeImg(64, 64),
		second = makeImg(64, 64),
		sword = makeImg(96, 96);
	body.data.set([100, 100, 100, 255], (10 * 64 + 10) * 4);
	second.data.set([100, 100, 100, 255], (11 * 64 + 11) * 4);
	// One pixel outside the body cell and one pixel over it, so a clipped/misaligned bake fails.
	sword.data.set([128, 128, 128, 255], 0);
	sword.data.set([128, 128, 128, 255], (26 * 96 + 26) * 4);
	const b = await cellHash(body),
		b2 = await cellHash(second),
		sw = await cellHash(sword);
	return {
		images: new Map([
			[b, body],
			[b2, second],
			[sw, sword]
		]),
		manifest: {
			name: 'Export contract',
			app: 'test',
			format: CURRENT_FORMAT,
			rig: {
				baseItem: 'base',
				baseHash: hash,
				cell: { w: 64, h: 64 },
				pivot: { x: 32, y: 60 },
				directions: [{ id: 'south' }, { id: 'east' }, { id: 'west', mirrorOf: 'east' }],
				animations: [
					{
						id: 'walk',
						cells: 2,
						loop: false,
						frames: [
							{ cell: 1, ms: 80 },
							{ cell: 0, ms: 180 },
							{ cell: 1, ms: 100 }
						]
					},
					{
						id: 'strike',
						cells: 2,
						loop: true,
						frames: [
							{ cell: 0, ms: 200 },
							{ cell: 1, ms: 100 }
						]
					}
				]
			},
			slots: [
				{ id: 'body', z: 10, class: 'base' },
				{ id: 'main_hand', z: 20, class: 'held' }
			],
			items: [
				{
					id: 'base',
					name: 'Body',
					slot: 'body',
					status: 'accepted',
					baseHash: hash,
					mirror: 'flip',
					materials: ['skin'],
					provenance: [],
					prompt: '',
					layers: [
						{
							id: 'main',
							role: 'fg',
							z: 10,
							cells: { walk: { south: [b, null], east: [b2, b] }, strike: { south: [b, null] } }
						}
					]
				},
				{
					id: 'sword',
					name: 'Sword',
					slot: 'main_hand',
					status: 'accepted',
					baseHash: hash,
					mirror: 'flip',
					materials: ['metal'],
					provenance: [],
					prompt: '',
					layers: [
						{
							id: 'main',
							role: 'fg',
							z: 20,
							cell: { w: 96, h: 96 },
							pivot: { x: 48, y: 76 },
							cells: { walk: { south: [sw, null], east: [sw, sw] } }
						}
					]
				}
			],
			materials: [
				{
					id: 'skin',
					owner: 'base',
					label: 'Skin',
					ramp: ['#646464'],
					defaultVariant: 'azure',
					variants: {}
				},
				{
					id: 'metal',
					owner: 'sword',
					label: 'Metal',
					ramp: ['#808080'],
					linkTo: 'skin',
					variants: {}
				}
			],
			presets: [
				{ id: 'default', name: 'Default', items: { main_hand: 'sword' }, variants: {} },
				{
					id: 'red',
					name: 'Red',
					items: { main_hand: 'sword' },
					variants: { skin: 'tint:#ff0000' }
				}
			]
		}
	};
}

test('public export materializes procedural defaults, linked defaults and every preset without changing the source', async () => {
	const p = await fixture(),
		before = structuredClone(p.manifest);
	const { manifest: m } = exportManifest(p, opts());
	for (const mat of m.materials) {
		expect(mat.variants.azure).toHaveLength(1);
		expect(mat.variants['tint:#ff0000']).toHaveLength(1);
	}
	expect(m.items[1].layers[0].sourceSheets?.walk).toBe(
		'sources/layers/main_hand/sword/main/walk.png'
	);
	expect(p.manifest).toEqual(before);
	const result = await exportFiles(p, opts());
	expect(result.errors).toEqual([]);
	const files = new Map(result.entries.map((e) => [e.name, e.data]));
	for (const item of m.items) {
		const l = item.layers[0],
			src = p.manifest.items.find((it) => it.id === item.id)!.layers[0];
		const canonical = await decodePngBytes(files.get(l.sheets!.walk)!);
		const source = await decodePngBytes(files.get(l.sourceSheets!.walk)!);
		const w = l.cell!.w,
			h = l.cell!.h;
		expectPixels(
			crop(canonical, 0, 0, w, h),
			cellImg(recolor(p, {}), src, 'walk', 'south', 0),
			item.id
		);
		expectPixels(crop(source, 0, 0, w, h), cellImg(p, src, 'walk', 'south', 0), item.id);
	}
});

test('encoded strips and oversized baked sheets match the compositor, including mirrored rows and preset palettes', async () => {
	const p = await fixture(),
		result = await exportFiles(p, opts());
	expect(result.errors).toEqual([]);
	const files = new Map(result.entries.map((e) => [e.name, e.data]));
	const m = JSON.parse(new TextDecoder().decode(files.get('manifest.json'))) as Manifest;
	expect(m.export?.bakedCell).toEqual({ w: 96, h: 96 });
	expect(m.export?.bakedPivot).toEqual({ x: 48, y: 76 });
	for (const pr of m.presets)
		for (const a of m.rig.animations) {
			const baked = await decodePngBytes(files.get(`baked/${pr.id}/${a.id}.png`)!);
			for (const [row, d] of m.rig.directions.entries())
				for (let c = 0; c < a.cells; c++) {
					expectPixels(
						crop(baked, c * 96, row * 96, 96, 96),
						composeCell(recolor(p, pr.variants), pr.items, a.id, d.id, c, bakedFrame(m)),
						`${pr.id}/${a.id}/${d.id}/${c}`
					);
				}
		}
	const strips = [...files.keys()].filter(
		(path) => path.startsWith('generic/') && path.endsWith('.png')
	);
	expect(strips).toContain('generic/sword_main/walk_west_strip2.png');
	expect(strips).not.toContain('generic/sword_main/strike_south_strip2.png');
	expect(strips).not.toContain('generic/base_main/strike_east_strip2.png');
	const west = await decodePngBytes(files.get('generic/sword_main/walk_west_strip2.png')!);
	const expected = cellImg(recolor(p, {}), p.manifest.items[1].layers[0], 'walk', 'west', 0)!;
	expectPixels(crop(west, 0, 0, 96, 96), expected);
	expect(m.rig.animations[0].frames).toEqual(p.manifest.rig.animations[0].frames);
	expect(new TextDecoder().decode(files.get('generic/README.txt'))).toContain(
		'including repeated indices'
	);
});

test('raw export round-trips through editable archives with exact outfit pixels', async () => {
	const p = await fixture(),
		result = await exportFiles(p, opts()),
		restored = (await readCharacterZip(await zip(result.entries))).project;
	for (const pr of p.manifest.presets)
		for (const dir of p.manifest.rig.directions)
			for (let c = 0; c < 2; c++) {
				expectPixels(
					composeCell(
						recolor(restored, pr.variants),
						pr.items,
						'walk',
						dir.id,
						c,
						bakedFrame(p.manifest)
					),
					composeCell(recolor(p, pr.variants), pr.items, 'walk', dir.id, c, bakedFrame(p.manifest)),
					`${pr.id}/${dir.id}/${c}`
				);
			}
});

test('PNG + JSON cycles asymmetric facings together while other engines retain source labels', async () => {
	const p = await fixture();
	p.manifest.gameFacings = { south: 'east', east: 'west', west: 'south' };
	p.manifest.slots[1].zOverrides = [
		{ layer: 'fg', dir: 'east', anim: 'walk', z: 0 },
		{ layer: 'fg', dir: 'south', anim: 'walk', z: 25 }
	];
	p.manifest.rig.anchors = {
		hip: {
			walk: {
				south: [
					[9, 10],
					[5, 6]
				],
				east: [
					[7, 8],
					[3, 4]
				]
			}
		}
	};
	p.manifest.rig.mountSeatOffsets = { west: { x: 4, y: -1 } };
	p.manifest.rig.animations[0].exportId = 'stride';
	const result = await exportFiles(p, opts());
	expect(result.errors).toEqual([]);
	const files = new Map(result.entries.map(({ name, data }) => [name, data]));
	const exported = JSON.parse(new TextDecoder().decode(files.get('manifest.json'))) as Manifest;
	expect(exported.gameFacings).toBeUndefined();
	expect(exported.rig.directions).toEqual([
		{ id: 'south', mirrorOf: 'west' },
		{ id: 'east' },
		{ id: 'west' }
	]);
	expect(exported.rig.animations.map(({ id, directions }) => [id, directions])).toEqual([
		['stride', ['south', 'east', 'west']],
		['strike', ['east']]
	]);
	expect(exported.rig.mountSeatOffsets).toEqual({ south: { x: 4, y: -1 } });
	expect(exported.rig.anchors?.hip?.stride).toEqual({
		east: [
			[9, 10],
			[5, 6]
		],
		west: [
			[7, 8],
			[3, 4]
		]
	});
	expect(exported.slots[1].zOverrides).toEqual([
		{ layer: 'fg', dir: 'west', anim: 'stride', z: 0 },
		{ layer: 'fg', dir: 'east', anim: 'stride', z: 25 }
	]);
	const frame = bakedFrame(exported);
	const baked = await decodePngBytes(files.get('baked/default/stride.png')!);
	for (const [row, direction] of (['west', 'south', 'east'] as const).entries())
		expectPixels(
			crop(baked, 0, row * frame.h, frame.w, frame.h),
			composeCell(recolor(p, {}), p.manifest.presets[0].items, 'walk', direction, 0, frame)
		);
	expect(files.has('generic/base_main/strike_east_strip2.png')).toBe(true);
	expect(files.has('generic/base_main/strike_south_strip2.png')).toBe(false);
	const native = await exportFiles(p, { ...opts(), engines: ['godot'] });
	expect(native.errors).toEqual([]);
	const original = JSON.parse(
		new TextDecoder().decode(native.entries.find(({ name }) => name === 'manifest.json')!.data)
	) as Manifest;
	expect(original.rig.directions).toEqual(p.manifest.rig.directions);
	expect(original.rig.animations[1].directions).toEqual(['south']);
	expect((await exportFiles(p, { ...opts(), engines: ['generic', 'godot'] })).errors).toEqual([
		'Game-facing overrides require a separate PNG + JSON export.'
	]);
	p.manifest.gameFacings = { south: 'east' };
	expect((await exportFiles(p, opts())).errors).toEqual([]);
	p.manifest.gameFacings = { south: 'east', west: 'east' };
	expect((await exportFiles(p, opts())).errors).toEqual([
		'Every enabled direction must have a different standard game facing.'
	]);
});

test('disabled sources bake effective mirrors, with masks, anchors and seats, only into engine assets', async () => {
	const p = await fixture();
	const [base, sword] = p.manifest.items;
	const body = base.layers[0].cells!.walk.south![0]!;
	const [first] = sword.layers[0].cells!.walk.east!;
	const prior = makeImg(96, 96);
	prior.data.set([5, 10, 15, 255], 8);
	const previous = await cellHash(prior);
	p.images.set(previous, prior);
	sword.layers[0].cells!.walk.south = [previous, null];
	p.manifest.activeDirections = ['west'];
	p.manifest.gameFacings = { west: 'north-west' };
	p.manifest.rig.animations.push(
		{
			id: 'ride',
			kind: 'state',
			cells: 1,
			loop: false,
			frames: [{ cell: 0, ms: 100 }],
			seatPoints: { west: { x: 53, y: 34, body, source: 'east' } }
		},
		{
			id: 'crouch',
			kind: 'state',
			cells: 1,
			loop: false,
			frames: [{ cell: 0, ms: 100 }]
		}
	);
	base.layers[0].cells!.ride = { east: [body] };
	base.layers[0].cells!.crouch = { south: [body] };
	p.manifest.rig.anchors = { hip: { ride: { east: [[9, 10]] } } };
	p.manifest.rig.mountSeatOffsets = { west: { x: 5, y: 2 }, east: { x: 2, y: 5 } };
	sword.layers[0].cells!.walk.west = [null, null];
	sword.layers[0].cells!.ride = { east: [first] };
	sword.coverage = ['walk/east/0', 'walk/east/1', 'ride/east/0'];
	sword.baseCut = { walk: { east: [[11 * 64 + 11], null] } };
	p.manifest.slots[1].zOverrides = [{ layer: 'fg', dir: 'west', anim: 'ride', z: 9 }];
	sword.frameEdits = [
		{
			version: 'frames-v1',
			id: 'edit-1',
			anim: 'ride',
			frames: [
				{
					dir: 'east',
					cell: 0,
					layers: [{ id: 'main', before: previous, after: first }],
					cut: { before: null, after: null }
				}
			]
		}
	];
	const before = structuredClone(p.manifest);
	const result = await buildExport(p, {
		engine: 'generic',
		baked: true,
		settings: defaultExportSettings(),
		look: p.manifest.presets[0]
	});
	expect(result.errors).toEqual([]);
	expect(result.kind, result.problem).toBe('requested');
	const files = new Map(result.entries.map(({ name, data }) => [name, data]));
	const exported = JSON.parse(new TextDecoder().decode(files.get('manifest.json'))) as Manifest;
	expect(exported.activeDirections).toBeUndefined();
	expect(exported.gameFacings).toBeUndefined();
	expect(exported.rig.directions).toEqual([{ id: 'north-west' }]);
	expect(exported.rig.animations.map(({ id, directions }) => [id, directions])).toEqual([
		['walk', ['north-west']],
		['strike', []],
		['ride', ['north-west']],
		['crouch', []]
	]);
	expect(result.warnings).toEqual(
		expect.arrayContaining(['strike: No body frames to play.', 'crouch: No body frames to play.'])
	);
	expect(result.warnings.some((warning) => warning.includes('other views are empty'))).toBe(false);
	expect(exported.rig.animations[2].riderSeat).toEqual({ 'north-west': { x: 21, y: -26 } });
	expect(exported.rig.anchors?.hip?.ride).toEqual({ 'north-west': [[54, 10]] });
	expect(exported.rig.mountSeatOffsets).toEqual({ 'north-west': { x: 5, y: 2 } });
	// Walk has an explicit West row; only Ride actually follows the source's coverage.
	expect(exported.items[1].coverage).toEqual(['ride/north-west/0']);
	expect(exported.items[1].baseCut).toEqual({ walk: { 'north-west': [[11 * 64 + 52], null] } });
	expect(exported.items[1].layers[0].pivot).toEqual({ x: 48, y: 76 });
	expect(files.has('generic/sword_main/walk_north-west_strip2.png')).toBe(false);
	expect(files.has('generic/sword_main/ride_north-west_strip1.png')).toBe(true);
	const frame = bakedFrame(exported);
	for (const clip of ['walk', 'ride']) {
		const sheet = await decodePngBytes(files.get(`baked/default/${clip}.png`)!);
		expect(sheet.h).toBe(frame.h);
		expectPixels(
			crop(sheet, 0, 0, frame.w, frame.h),
			composeCell(recolor(p, {}), p.manifest.presets[0].items, clip, 'west', 0, frame),
			clip
		);
	}
	const editable = JSON.parse(new TextDecoder().decode(files.get('project.json')))
		.manifest as Manifest;
	expect(editable.rig.directions).toEqual(before.rig.directions);
	expect(editable.activeDirections).toEqual(['west']);
	expect(editable.gameFacings).toEqual({ west: 'north-west' });
	expect(editable.items).toEqual(before.items);
	expect(editable.rig.animations.map(({ id }) => id)).toEqual(
		before.rig.animations.map(({ id }) => id)
	);
	expect([...files.keys()].filter((name) => name.startsWith('cells/')).sort()).toEqual(
		[...p.images.keys()].map((hash) => `cells/${hash.slice(7)}.png`).sort()
	);
	const restored = (await readCharacterZip(result.zip!)).project;
	expect(restored.manifest.items).toEqual(before.items);
	expectPixels(restored.images.get(previous), prior);
	expect(p.manifest).toEqual(before);
});

test('projection preflight distinguishes explicitly transparent equipment from missing coverage', async () => {
	const p = await fixture();
	p.manifest.activeDirections = ['west'];
	p.manifest.gameFacings = { west: 'south' };
	const sword = p.manifest.items[1];
	sword.layers[0].cells!.walk.east = [null, null];
	sword.coverage = ['walk/east/0', 'walk/south/0'];
	const result = await buildExport(p, {
		engine: 'generic',
		baked: false,
		settings: defaultExportSettings(),
		look: p.manifest.presets[0]
	});
	expect(result.kind).toBe('requested');
	expect(result.warnings).toContain('Sword: 1 of 2 frames are empty for walk facing south.');
	expect(
		result.warnings.some(
			(warning) => warning.includes('facing east') || warning.includes('facing west')
		)
	).toBe(false);
});

test.each(['phaser', 'phaser-ae', 'godot', 'unity', 'gdevelop', 'aseprite'] as const)(
	'%s export accepts unavailable clips and uses enabled source rows',
	async (engine) => {
		const p = await fixture();
		p.manifest.activeDirections = ['west'];
		p.manifest.gameFacings = { west: 'north-west' };
		p.manifest.rig.animations.push({
			id: 'ride',
			kind: 'state',
			cells: 1,
			loop: false,
			frames: [{ cell: 0, ms: 100 }]
		});
		const base = p.manifest.items[0].layers[0].cells!;
		base.ride = { south: [base.walk.south![0]] };
		const result = await exportFiles(p, { ...opts(), engines: [engine] });
		expect(result.errors).toEqual([]);
		const manifest = JSON.parse(
			new TextDecoder().decode(result.entries.find(({ name }) => name === 'manifest.json')!.data)
		) as Manifest;
		expect(manifest.rig.directions).toEqual([{ id: 'west' }]);
		expect(manifest.rig.animations.map(({ directions }) => directions)).toEqual([['west'], [], []]);
		expect(manifest.rig.animations[2].kind).toBe('state');
	}
);

test('RPG Maker preflight checks the enabled cardinal sources', async () => {
	const p = await fixture();
	p.manifest.rig.directions.push({ id: 'north' });
	const body = p.manifest.items[0].layers[0].cells!;
	body.walk.north = body.walk.south;
	p.manifest.activeDirections = ['south', 'east', 'west'];
	p.manifest.gameFacings = { south: 'north' };
	const result = await exportFiles(p, { ...opts(), engines: ['rpg-maker'] });
	expect(result.errors[0]).toContain('this one has no north view');
	expect(result.entries).toEqual([]);
});

test('stale exclusion preserves linked outfit palettes while removing dangling owners and worn stale items', async () => {
	const p = await fixture();
	const stale = structuredClone(p.manifest.items[1]);
	stale.id = 'old';
	stale.materials = ['old_palette'];
	stale.baseHash = `sha256:${'1'.repeat(64)}`;
	p.manifest.items.push(stale);
	p.manifest.materials.push({
		id: 'old_palette',
		owner: 'old',
		label: 'Old',
		ramp: ['#909090'],
		variants: {},
		defaultVariant: 'azure'
	});
	p.manifest.materials[1].linkTo = 'old_palette';
	p.manifest.presets[0].items.main_hand = 'old';
	p.manifest.presets[1].variants = { old_palette: 'tint:#ff0000' };
	const result = await exportFiles(p, opts());
	expect(result.errors).toEqual([]);
	expect(result.warnings).toContain(
		`${stale.name}: Left out because it no longer matches the body.`
	);
	const files = new Map(result.entries.map((e) => [e.name, e.data]));
	const m = JSON.parse(new TextDecoder().decode(files.get('manifest.json'))) as Manifest;
	expect(m.items.map((it) => it.id)).toEqual(['base', 'sword']);
	expect(m.materials.map((mat) => mat.id)).toEqual(['skin', 'metal']);
	expect(m.materials[1].linkTo).toBeUndefined();
	expect(m.materials[1].defaultVariant).toBe('azure');
	expect(m.presets[1].variants.metal).toBe('tint:#ff0000');
	expect(m.presets[0].items.main_hand).toBeNull();
	for (const [i, pr] of m.presets.entries()) {
		const expected = composeCell(
			recolor(
				{
					...p,
					manifest: { ...p.manifest, items: p.manifest.items.filter((it) => it.id !== 'old') }
				},
				p.manifest.presets[i].variants
			),
			pr.items,
			'walk',
			'south',
			0,
			bakedFrame(m)
		);
		expectPixels(
			crop(await decodePngBytes(files.get(`baked/${pr.id}/walk.png`)!), 0, 0, 96, 96),
			expected,
			pr.id
		);
	}
});

test('export refuses fractional indices, stale or invisible bodies, duplicate output paths and unsafe paths', async () => {
	const fractional = await fixture();
	fractional.manifest.rig.animations[0].frames[0].cell = 0.5;
	fractional.manifest.rig.animations[1].cells = 1.5;
	expect(validate(fractional).filter((e) => e.includes('integer'))).toHaveLength(2);
	const stale = await fixture();
	stale.manifest.items[0].baseHash = `sha256:${'1'.repeat(64)}`;
	expect((await exportFiles(stale, opts())).errors.join()).toContain('base body is stale');
	const invisible = await fixture();
	invisible.manifest.items[0].layers[0].cells = {};
	expect((await exportFiles(invisible, opts())).errors.join()).toContain('no visible');
	const missingSource = await fixture();
	missingSource.manifest.activeDirections = ['west'];
	missingSource.images.delete(missingSource.manifest.items[0].layers[0].cells!.walk.east![0]!);
	expect((await exportFiles(missingSource, opts())).errors.join()).toMatch(/image .*missing/);
	const duplicate = await fixture();
	duplicate.manifest.presets[1].id = duplicate.manifest.presets[0].id;
	const dup = await exportZip(duplicate, opts());
	expect(dup.zip).toBeNull();
	expect(dup.entries).toEqual([]);
	expect(dup.errors.join()).toContain('duplicate preset id');
	const unsafe = await fixture();
	unsafe.manifest.presets[0].id = '../outside';
	const bad = await exportZip(unsafe, opts());
	expect(bad.zip).toBeNull();
	expect(bad.entries).toEqual([]);
	expect(bad.errors.join()).toContain('preset id "../outside" is invalid');
});

test('sparse moves remain exportable and empty moves produce an explicit playback warning', async () => {
	const p = await fixture();
	p.manifest.items[0].layers[0].cells!.strike = {};
	const result = await exportFiles(p, opts());
	expect(result.errors).toEqual([]);
	expect(result.warnings).toContain('strike: No body frames to play.');
	expect(result.entries.some((e) => e.name === 'generic/base_main/walk_south_strip2.png')).toBe(
		true
	);
});

test('Aseprite native limits surface as actionable export errors with no partial archive', async () => {
	const p = await fixture();
	p.manifest.rig.animations[0].frames[0].ms = 65536;
	const result = await exportZip(p, { ...opts(), engines: ['aseprite'] });
	expect(result.errors.join()).toContain('Aseprite frame duration');
	expect(result.zip).toBeNull();
	expect(result.entries).toEqual([]);
});

test('foreground layer contracts reject broken clock layouts on import and every export target', async () => {
	for (const layout of ['background-only', 'duplicate', 'mismatched-role', 'empty'] as const) {
		const p = await fixture(),
			layers = p.manifest.items[0].layers;
		if (layout === 'background-only') Object.assign(layers[0], { id: 'bg', role: 'bg' });
		if (layout === 'duplicate') layers.push(structuredClone(layers[0]));
		if (layout === 'mismatched-role') Object.assign(layers[0], { id: 'main', role: 'bg' });
		if (layout === 'empty') layers.length = 0;
		expect(validate(p).join()).toContain('foreground');
		await expect(readCharacterZip(await zip(await projectEntries(p)))).rejects.toThrow(
			/foreground/
		);
		for (const engine of ['godot', 'unity', 'phaser', 'gdevelop', 'aseprite', 'generic'] as const) {
			const result = await exportZip(p, { ...opts(), engines: [engine] });
			expect(result.errors.join()).toContain('foreground');
			expect(result.zip).toBeNull();
			expect(result.entries).toEqual([]);
		}
	}
	const split = await fixture(),
		fg = split.manifest.items[0].layers[0];
	fg.id = 'fg';
	split.manifest.items[0].layers.push({ ...structuredClone(fg), id: 'bg', role: 'bg' });
	expect(validate(split)).toEqual([]);
});

test('invalid source and variant RGB values fail before image processing or native code generation', async () => {
	for (const value of ['#gggggg', '#123', '#12345678', 123, null]) {
		for (const variant of [false, true]) {
			const p = await fixture();
			const ramp = [value] as unknown as `#${string}`[];
			if (variant) p.manifest.materials[0].variants.bad = ramp;
			else p.manifest.materials[0].ramp = ramp;
			const result = await exportZip(p, opts());
			expect(result.errors.join()).toContain('#RRGGBB');
			expect(result.zip).toBeNull();
		}
	}
});

test('export refuses simultaneous clipping slots but permits alternate items, empty slots and stale covers', async () => {
	const p = await fixture();
	p.manifest.slots.push(
		{ id: 'head', z: 100, class: 'rigid', clips: ['main_hand'] },
		{ id: 'face_acc', z: 110, class: 'rigid', clips: ['main_hand'] }
	);
	const cover = (id: string, slot: string) => ({
		...structuredClone(p.manifest.items[0]),
		id,
		slot,
		materials: []
	});
	p.manifest.items.push(cover('hat', 'head'), cover('cap', 'head'));
	expect((await exportFiles(p, opts())).errors).toEqual([]); // two hats cannot be equipped together
	p.manifest.items.push(cover('mask', 'face_acc'));
	expect(validate(p)).toEqual([]); // preview/import retain their richer clipping rules
	const result = await exportZip(p, opts());
	expect(result.errors.join()).toContain('head, face_acc can cover it together');
	expect(result.zip).toBeNull();
	expect(result.entries).toEqual([]);
	p.manifest.slots.find((s) => s.id === 'head')!.hides = ['main_hand'];
	expect((await exportFiles(p, opts())).errors).toEqual([]); // covered item is always hidden
	p.manifest.items.find((it) => it.id === 'hat')!.hides = []; // an item can override its slot's hiding
	expect((await exportFiles(p, opts())).errors.join()).toContain('head, face_acc');
	p.manifest.items.at(-1)!.baseHash = `sha256:${'1'.repeat(64)}`;
	expect((await exportFiles(p, opts())).errors).toEqual([]);
});

test('export scale accepts fractions and refuses invalid values without a partial archive', async () => {
	const p = await fixture();
	for (const pixelsPerUnit of [0, -1, NaN, Infinity, null as unknown as number]) {
		const result = await exportZip(p, { ...opts(), pixelsPerUnit });
		expect(result.errors.join()).toContain('positive finite');
		expect(result.zip).toBeNull();
		expect(result.entries).toEqual([]);
	}
	const result = await exportFiles(p, { ...opts(), pixelsPerUnit: 2.5 });
	expect(result.errors).toEqual([]);
	const m = JSON.parse(
		new TextDecoder().decode(result.entries.find((e) => e.name === 'manifest.json')!.data)
	) as Manifest;
	expect(m.export!.pixelsPerUnit).toBe(2.5);
});

test('fractional and nonfinite depths cannot silently collapse in native integer properties', async () => {
	for (const z of [1.5, NaN, Infinity, 2147483648, -2147483649]) {
		for (const location of ['layer', 'slot', 'override']) {
			const p = await fixture();
			if (location === 'layer') p.manifest.items[0].layers[0].z = z;
			if (location === 'slot') p.manifest.slots[0].z = z;
			if (location === 'override') p.manifest.slots[0].zOverrides = [{ layer: 'fg', z }];
			expect((await exportFiles(p, opts())).errors.join()).toContain('finite integer');
		}
	}
});
