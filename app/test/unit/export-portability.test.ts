import { expect, test } from 'vitest';
import { exportFiles } from '../../src/lib/export/export.ts';
import { unityJson } from '../../src/lib/export/unity.ts';
import { gdCharacterKey } from '../../src/lib/export/gdevelop.ts';
import { exportManifest, genericFiles } from '../../src/lib/export/generic.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { sheetPath, stripPath } from '../../src/lib/export/sheets.ts';
import { cellHash } from '../../src/lib/rig/rig.ts';
import { CURRENT_FORMAT, type Manifest, type Project } from '../../src/lib/store/manifest.ts';
import {
	bakedSheetPath,
	portableAssetName,
	reservedPathSegment
} from '../../src/lib/export/paths.ts';

test('portable names handle Windows device stems without changing ordinary identifiers', () => {
	for (const name of ['CON', 'aux.png', 'nul', 'prn', 'com1', 'LPT9.txt', 'COM¹.png']) {
		expect(reservedPathSegment(name)).toBe(true);
		expect(reservedPathSegment(portableAssetName(name))).toBe(false);
	}
	for (const name of ['Editor', 'RESOURCES', 'Plugins', 'Gizmos', 'StreamingAssets']) {
		expect(reservedPathSegment(name)).toBe(true);
		expect(sheetPath({ id: name }, { id: 'main' }, 'walk')).toBe(`layers/_${name}/walk.png`);
	}
	for (const name of ['control', 'auxiliary', 'com10', 'my-con.png', '_CON']) {
		expect(reservedPathSegment(name)).toBe(false);
		expect(portableAssetName(name)).toBe(name);
	}
	expect(portableAssetName('CON.png')).toBe('CON_.png');
});

test('item directories and dotted layer suffixes keep sheet names distinct', () => {
	const item = { id: 'walk' };
	expect(sheetPath(item, { id: 'main' }, 'walk')).toBe('layers/walk/walk.png');
	expect(sheetPath(item, { id: 'main' }, 'walk_back')).toBe('layers/walk/walk_back.png');
	expect(sheetPath(item, { id: 'bg' }, 'walk')).toBe('layers/walk/walk.behind.png');
	expect(sheetPath(item, { id: 'fg' }, 'walk', 'source')).toBe('layers/walk/walk.source.png');
	expect(sheetPath(item, { id: 'bg' }, 'walk', 'lower')).toBe('layers/walk/walk.behind.lower.png');
	expect(sheetPath({ id: 'aux' }, { id: 'bg' }, 'con')).toBe('layers/_aux/_con.behind.png');
	expect(
		stripPath('hero', { id: 'cape' }, { id: 'bg' }, 'a'.repeat(101), 'south', 12, new Set())
	).toMatch(/^strips\/cape\/hero_cape__[a-f0-9]{16}_south_behind_0a4d_strip12\.png$/);
});

test('GameMaker strip stems stay readable and suffix only names that normalize alike', () => {
	const taken = new Set<string>();
	const name = (item: string, clip: string, layer: 'main' | 'bg' = 'main') =>
		stripPath('7hero', { id: item }, { id: layer }, clip, 'south', 3, taken).split('/').at(-1)!;
	expect(name('hat_1', 'walk')).toBe('pd_7hero_hat_1_walk_south_5c45_strip3.png');
	expect(name('hat-1', 'walk')).toBe('pd_7hero_hat_1_walk_south_2_5c45_strip3.png');
	expect(name('red', 'hat_walk')).toBe('pd_7hero_red_hat_walk_south_5c45_strip3.png');
	expect(name('red_hat', 'walk')).toBe('pd_7hero_red_hat_walk_south_2_5c45_strip3.png');
	expect(name('base~cape', 'walk')).toBe('pd_7hero_base_cape_walk_south_5c45_strip3.png');
	expect(name('base~cape', 'walk', 'bg')).toBe(
		'pd_7hero_base_cape_walk_south_behind_5c45_strip3.png'
	);
});

test('characters that normalize or join alike keep distinct GameMaker strip names', () => {
	const name = (character: string, item: string) =>
		stripPath(character, { id: item }, { id: 'main' }, 'walk', 'south', 6, new Set())
			.split('/')
			.at(-1)!;
	expect(name('fire-knight', 'cape')).toBe('fire_knight_cape_walk_south_34ae_strip6.png');
	expect(name('fire_knight', 'cape')).toBe('fire_knight_cape_walk_south_abf9_strip6.png');
	expect(name('knight', 'red_cape')).toBe('knight_red_cape_walk_south_c6e2_strip6.png');
	expect(name('knight_red', 'cape')).toBe('knight_red_cape_walk_south_c2a4_strip6.png');
});

test('strip stems are unique across the whole export, counting empty strips', () => {
	const sheet = (alpha: number) => ({ w: 1, h: 1, data: new Uint8ClampedArray([9, 9, 9, alpha]) });
	const item = (id: string, path: string) => ({
		id,
		layers: [{ id: 'main', sheets: { walk: path } }]
	});
	const m = {
		exportId: 'hero',
		rig: {
			cell: { w: 1, h: 1 },
			pivot: { x: 0, y: 0 },
			directions: [{ id: 'south' }],
			animations: [{ id: 'walk', cells: 1 }]
		},
		items: [item('hat_1', 'empty.png'), item('hat-1', 'drawn.png')],
		slots: [],
		presets: []
	} as unknown as Manifest;
	const sheets = new Map([
		['empty.png', sheet(0)],
		['drawn.png', sheet(255)]
	]);
	const names = genericFiles({} as Project, m, sheets, { strips: true, baked: false }).map(
		(file) => file.name
	);
	expect(names).toEqual(['strips/hat-1/hero_hat_1_walk_south_2_0a4d_strip1.png']);
});

async function fixture(): Promise<Project> {
	const image = makeImg(64, 64);
	image.data.set([100, 100, 100, 255], 0);
	const hash = await cellHash(image);
	return {
		images: new Map([[hash, image]]),
		manifest: {
			format: CURRENT_FORMAT,
			name: 'Portable',
			app: 'test',
			materials: [],
			rig: {
				cell: { w: 64, h: 64 },
				pivot: { x: 32, y: 60 },
				baseItem: 'base',
				baseHash: hash,
				directions: [{ id: 'south' }],
				animations: [{ id: 'idle', cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] }]
			},
			slots: [{ id: 'body', z: 10, class: 'base' }],
			items: [
				{
					id: 'base',
					name: 'Base',
					slot: 'body',
					status: 'accepted',
					mirror: 'generate',
					materials: [],
					prompt: '',
					provenance: [],
					baseHash: hash,
					layers: [{ id: 'main', role: 'fg', z: 10, cells: { idle: { south: [hash] } } }]
				}
			],
			presets: [{ id: 'default', name: 'Default', items: { body: 'base' }, variants: {} }]
		}
	};
}

test('reserved immutable move and outfit IDs export with portable collision-free paths', async () => {
	const project = await fixture();
	const move = project.manifest.rig.animations[0];
	const previous = move.id;
	move.id = 'con';
	project.manifest.presets[0].id = 'aux';
	for (const item of project.manifest.items)
		for (const layer of item.layers)
			if (layer.cells?.[previous]) {
				layer.cells.con = layer.cells[previous];
				delete layer.cells[previous];
			}
	const result = await exportFiles(project, {
		engines: ['generic', 'phaser', 'godot', 'unity', 'gdevelop'],
		baked: true
	});
	expect(result.errors).toEqual([]);
	expect(result.entries.some((entry) => entry.name === 'outfits/_aux/_con.png')).toBe(true);
	expect(result.entries.some((entry) => entry.name === 'layers/base/_con.png')).toBe(true);
	for (const entry of result.entries)
		if (!entry.name.startsWith('unity/Editor/'))
			expect(entry.name.split('/').some(reservedPathSegment), entry.name).toBe(false);
	const manifest = JSON.parse(
		new TextDecoder().decode(result.entries.find((entry) => entry.name === 'manifest.json')!.data)
	);
	expect(manifest.rig.animations[0].id).toBe('con');
	expect(manifest.presets[0].id).toBe('aux');
	const bakedPath = bakedSheetPath(manifest.export.baked[0], manifest.rig.animations[0].id);
	expect(bakedPath).toBe('outfits/_aux/_con.png');
	expect(result.entries.find((entry) => entry.name === bakedPath)?.data.length).toBeGreaterThan(0);
	expect(manifest.items[0].layers[0].sheets.con).toBe('layers/base/_con.png');
});

test('Resources, Editor and Gizmos keep their IDs but escape Unity folders in exported paths', async () => {
	const project = await fixture();
	const { manifest } = project;
	manifest.slots.push({ id: 'head', z: 100, class: 'rigid' });
	manifest.items.push({
		...structuredClone(manifest.items[0]),
		id: 'hat',
		name: 'Resources',
		exportId: 'resources',
		slot: 'head'
	});
	manifest.presets[0].id = 'editor';
	manifest.presets[0].items.head = 'hat';
	manifest.rig.animations[0].exportId = 'gizmos';
	const result = await exportFiles(project, { engines: ['unity'], baked: true });
	expect(result.errors).toEqual([]);
	const paths = result.entries.map(({ name }) => name);
	expect(paths).toContain('layers/_resources/_gizmos.png');
	expect(paths).toContain('outfits/_editor/_gizmos.png');
	expect(paths).toContain('unity/Editor/PixelDollImporter.cs');
	manifest.rig.animations[0].exportId = 'walk.behind';
	expect((await exportFiles(project, { engines: ['unity'], baked: false })).errors).toContain(
		'Invalid export ID.'
	);
});

test('display names become portable Unity asset and Aseprite file names', async () => {
	const project = await fixture();
	project.manifest.name = 'CON';
	expect(
		unityJson(exportManifest(project, { engines: ['unity'], baked: false }).manifest).name
	).toBe('CON_');
	const result = await exportFiles(project, { engines: ['aseprite'], baked: false });
	expect(result.errors).toEqual([]);
	expect(result.entries.some((entry) => entry.name === 'aseprite/CON_.aseprite')).toBe(true);
});

test('character display names do not change paths or native identity when an Export ID is set', async () => {
	const project = await fixture();
	const build = async () => {
		const result = await exportFiles(project, {
			engines: ['godot', 'phaser', 'unity', 'gdevelop', 'aseprite'],
			baked: false
		});
		expect(result.errors).toEqual([]);
		const manifest = exportManifest(project, { engines: ['unity'], baked: false }).manifest;
		const unity = unityJson(manifest);
		return {
			paths: result.entries.map((entry) => entry.name),
			// The ZIP layout names the export ID; the folder layout has none.
			unity: 'exportId' in unity ? unity.exportId : undefined,
			gdevelop: gdCharacterKey(manifest)
		};
	};
	project.manifest.exportId = 'stable_hero';
	const original = await build();
	project.manifest.name = '旅人';
	expect(await build()).toEqual(original);
	project.manifest.exportId = 'other_hero';
	const renamed = await build();
	expect(renamed.unity).not.toBe(original.unity);
	expect(renamed.gdevelop).not.toBe(original.gdevelop);
	expect(renamed.paths).toContain('aseprite/other_hero.aseprite');
});
