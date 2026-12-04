import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { afterEach, expect, test, vi } from 'vitest';
import { exportFiles } from '../../src/lib/export/export.ts';
import { javascriptRuntime } from '../../src/lib/export/javascript.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { cellHash, DIRECTIONS, type Sha256 } from '../../src/lib/rig/rig.ts';
import { decodePngBytes } from '../../src/lib/runtime/png.js';
import { runtimeSources } from '../../src/lib/runtime/sources.ts';
import { folderExportFixture } from './export-folder-fixture.ts';
import { exportPlayRoles } from '../../src/studio/experience/liveViews.ts';
import { experience } from '../../src/studio/experience/state.svelte.ts';
import { SHEET_LAYOUT } from '../../src/lib/store/manifest.ts';

vi.hoisted(() => Object.assign(globalThis, { $state: <T>(value: T) => value }));

const root = 'https://example.test/game%20folder/hero/';

afterEach(() => vi.unstubAllGlobals());

test('the exported JavaScript module loads sheet grids and plays, turns and recolors without a DOM', async () => {
	const project = await folderExportFixture();
	const { rig, items, materials, presets } = project.manifest;
	rig.directions = DIRECTIONS.map((id) => (id === 'west' ? { id, mirrorOf: 'east' } : { id }));
	const walk = rig.animations[1];
	walk.frames = [
		{ cell: 1, ms: 70 },
		{ cell: 1, ms: 30 },
		{ cell: 2, ms: 120 }
	];
	walk.loop = false;
	const hat = items[1].layers[0];
	const translucent = makeImg(68, 64);
	translucent.data.set([120, 120, 120, 127], (18 * 68 + 20) * 4);
	const hash = await cellHash(translucent);
	project.images.set(hash, translucent);
	hat.cell = { w: 68, h: 64 };
	hat.pivot = { x: 34, y: 55 };
	hat.z = items[0].layers[0].z;
	materials[1].defaultVariant = 'red';
	presets[0].variants = { hat: 'blue' };
	for (const item of items) {
		const layer = item.layers[0];
		const south = item.id === 'hat' ? [hash, hash, hash] : layer.cells!.walk.south!;
		layer.cells!.walk = Object.fromEntries(
			DIRECTIONS.filter((id) => id !== 'west').map((id) => [id, south])
		);
		if (item.id === 'hat') layer.cells!.rest.south = [hash];
	}
	const result = await exportFiles(project, { engines: ['javascript'], baked: true });
	expect(result.errors).toEqual([]);
	const files = new Map(result.entries.map(({ name, data }) => [name, data]));
	const module = Buffer.from(files.get('javascript/paperdoll.mjs')!);
	const license = await readFile(new URL('../../../LICENSE', import.meta.url), 'utf8');
	expect(module.toString()).toContain(license.replaceAll('\r\n', '\n'));
	for (const source of Object.values(runtimeSources)) expect(module.toString()).toContain(source);
	const { Paperdoll, loadPaperdoll } = await import(
		`data:text/javascript;base64,${module.toString('base64')}`
	);
	const manifestUrl = new URL('manifest.json', root);
	const request = vi.fn(async (url: URL, _options?: RequestInit) => {
		const data = files.get(new URL(url).href.slice(root.length));
		return data ? new Response(data.slice()) : new Response(null, { status: 404 });
	});
	vi.stubGlobal('fetch', request);
	const asset = await loadPaperdoll(manifestUrl);
	expect(asset.manifest.rig.directions).toHaveLength(8);
	expect(new Set(request.mock.calls.map(([url]) => String(url))).size).toBe(
		request.mock.calls.length
	);
	const doll = new Paperdoll(asset);
	const other = new Paperdoll({ manifest: asset.manifest });
	expect(() => doll.setDirection('east')).toThrow('no active move');
	expect(() => other.frame()).toThrow('needs decoded sheets');
	doll.play('walk', 'east');
	other.play('walk', 'east');
	expect(doll.layers()).toEqual(other.layers());
	expect(doll.layers().map(({ item, z }: { item: string; z: number }) => [item, z])).toEqual([
		['base', hat.z],
		['hat', hat.z]
	]);
	const frame = doll.frame();
	expect(frame).toMatchObject({ w: 68, h: 65, x: 34, y: 56 });
	expect(doll.frame()).toBe(frame);
	const pixel = (x: number, y: number) => {
		const { w, data } = doll.frame();
		return [...data.slice((y * w + x) * 4, (y * w + x) * 4 + 4)];
	};
	expect(pixel(20, 19)).toEqual([0, 0, 255, 127]);
	const baked = await decodePngBytes(files.get('outfits/default/walk.png')!);
	for (let row = 0; row < frame.h; row++) {
		const from = ((2 * frame.h + row) * baked.w + frame.w) * 4;
		expect(frame.data.subarray(row * frame.w * 4, (row + 1) * frame.w * 4)).toEqual(
			baked.data.subarray(from, from + frame.w * 4)
		);
	}
	doll.setVariants({});
	expect(pixel(20, 19)).toEqual([255, 0, 0, 127]);
	expect(other.layers().at(-1).colors.get(0x787878)).toBe(0x0000ff);
	doll.setVariants({ hat_1: '' });
	expect(pixel(20, 19)).toEqual([120, 120, 120, 127]);
	doll.update(80);
	doll.play('walk', 'east');
	doll.setDirection('west');
	expect(pixel(47, 19)).toEqual([120, 120, 120, 127]);
	expect(doll.cell).toBe(1);
	doll.update(20);
	expect(doll.cell).toBe(2);
	const before = doll.frame();
	expect(() => doll.applyPreset('missing')).toThrow('unknown outfit');
	expect(() => doll.equip('head', 'base')).toThrow('invalid equipment');
	expect(() => doll.setDirection('missing')).toThrow('unavailable');
	expect(() => doll.update(NaN)).toThrow('nonnegative delta');
	expect(doll.frame()).toBe(before);
	doll.update(999);
	expect(doll.completed).toBe(true);
	doll.setDirection('east');
	expect(doll.completed).toBe(true);
	doll.play('walk', 'east');
	expect(doll.completed).toBe(false);
	expect(doll.cell).toBe(1);
	doll.equip('head', null);
	expect(pixel(20, 19)).toEqual([0, 0, 0, 0]);
	expect(other.layers()).toHaveLength(2);
	doll.applyPreset('default');
	expect(pixel(20, 19)).toEqual([0, 0, 255, 127]);
	doll.update(150);
	doll.play('walk', 'east', true);
	expect(doll.cell).toBe(1);

	for (let tick = 0; tick < 12; tick++) doll.update(1000 / 120);
	expect(doll.cell).toBe(2);
	doll.playAction('rest', 'south');
	for (let tick = 0; tick < 11; tick++) doll.update(1000 / 120);
	expect(doll.actionPlaying).toBe(true);
	doll.update(1000 / 120);
	expect(doll.actionPlaying).toBe(false);

	const source = doll.layers().at(-1).sheet as string;
	const bytes = files.get(source)!;
	files.set(source, new Uint8Array([0]));
	await expect(loadPaperdoll(manifestUrl)).rejects.toThrow(source + ' (png: not a PNG)');
	files.set(source, bytes);
	await expect(loadPaperdoll(manifestUrl)).resolves.toMatchObject({ manifest: asset.manifest });

	const controller = new AbortController();
	const reason = 'Character changed';
	const respond = request.getMockImplementation()!;
	request.mockImplementation(async (url) => {
		const response = await respond(url);
		if (String(url) !== manifestUrl.href) {
			const buffered = await response.arrayBuffer();
			controller.abort(reason);
			return new Response(buffered);
		}
		return response;
	});
	await expect(loadPaperdoll(manifestUrl, { signal: controller.signal })).rejects.toBe(reason);
	const alreadyAborted = AbortSignal.abort();
	await expect(loadPaperdoll(manifestUrl, { signal: alreadyAborted })).rejects.toBe(
		alreadyAborted.reason
	);

	let started = 0;
	let cancelled = 0;
	request.mockImplementation(async (url, options) => {
		if (String(url) === manifestUrl.href) return respond(url);
		if (++started === 1) return new Response(null, { status: 503 });
		const signal = options!.signal!;
		return new Promise((_, reject) => {
			signal.addEventListener(
				'abort',
				() => {
					cancelled++;
					reject(signal.reason);
				},
				{ once: true }
			);
		});
	});
	await expect(loadPaperdoll(manifestUrl)).rejects.toThrow('HTTP 503');
	expect(started).toBe(4);
	expect(cancelled).toBe(3);
	request.mockImplementation(respond);
	await expect(loadPaperdoll(manifestUrl)).resolves.toMatchObject({ manifest: asset.manifest });
});

/** A mirrored rig whose east cells are asymmetric, so a wrong flip or row shows. */
async function mirroredProject() {
	const project = await folderExportFixture();
	const { rig, items } = project.manifest;
	rig.directions = [
		{ id: 'south' },
		{ id: 'east' },
		{ id: 'north' },
		{ id: 'west', mirrorOf: 'east' }
	];
	for (const [index, item] of items.entries()) {
		const cells: Sha256[] = [];
		for (let cell = 0; cell < 3; cell++) {
			const image = makeImg(64, 64);
			image.data.set([40 * index + 10 * cell, 200, 30, 255], (20 * 64 + 3 + cell + index) * 4);
			const hash = await cellHash(image);
			project.images.set(hash, image);
			cells.push(hash);
		}
		const layer = item.layers[0];
		layer.cells!.walk = { south: cells, east: cells, north: cells };
	}
	return project;
}

async function loadExport(files: Map<string, Uint8Array>) {
	const module = Buffer.from(files.get('javascript/paperdoll.mjs')!);
	const runtime = await import(`data:text/javascript;base64,${module.toString('base64')}`);
	vi.stubGlobal('fetch', async (url: URL) => {
		const data = files.get(new URL(url).href.slice(root.length));
		return data ? new Response(data.slice()) : new Response(null, { status: 404 });
	});
	const asset = await runtime.loadPaperdoll(new URL('manifest.json', root));
	return { asset, doll: new runtime.Paperdoll(asset) };
}

test('compact exports store mirrored views once and every runtime frame matches the baked export', async () => {
	const build = async (mirroredFrames: boolean) => {
		const result = await exportFiles(await mirroredProject(), {
			engines: ['javascript', 'generic'],
			baked: true,
			directionStrips: true,
			mirroredFrames
		});
		expect(result.errors).toEqual([]);
		return new Map(result.entries.map(({ name, data }) => [name, data]));
	};
	const compactFiles = await build(false),
		bakedFiles = await build(true);
	const manifest = (files: Map<string, Uint8Array>) =>
		JSON.parse(new TextDecoder().decode(files.get('manifest.json')));
	expect(manifest(compactFiles).export).toMatchObject({
		layout: SHEET_LAYOUT,
		rows: ['south', 'east', 'north']
	});
	expect(manifest(bakedFiles).export.layout).toBe(SHEET_LAYOUT);
	expect(manifest(bakedFiles).export.rows).toBeUndefined();
	for (const [name, data] of compactFiles)
		if (name.startsWith('layers/') || name.startsWith('outfits/')) {
			const compact = await decodePngBytes(data),
				baked = await decodePngBytes(bakedFiles.get(name)!);
			expect(compact.h * 4, name).toBe(baked.h * 3);
		}
	// Strips are standalone images for tools that never read the manifest: every view keeps one.
	const strips = (files: Map<string, Uint8Array>) =>
		[...files.keys()].filter((name) => name.startsWith('strips/')).sort();
	expect(strips(compactFiles)).toEqual(strips(bakedFiles));
	expect(strips(compactFiles).some((name) => name.includes('_west_'))).toBe(true);
	const compact = await loadExport(compactFiles),
		baked = await loadExport(bakedFiles);
	for (const direction of ['south', 'east', 'north', 'west'])
		for (let elapsed = 0; elapsed < 300; elapsed += 50) {
			for (const { doll } of [compact, baked]) {
				doll.play('walk', direction, true);
				doll.update(elapsed);
			}
			const flips = compact.doll.layers().map(({ flipX }: { flipX: boolean }) => flipX);
			expect(flips.every((flip: boolean) => flip === (direction === 'west'))).toBe(true);
			expect(compact.doll.frame(), `${direction} at ${elapsed} ms`).toEqual(baked.doll.frame());
		}
	expect(compact.asset.sheets.size).toBe(baked.asset.sheets.size);
});

test('a mirrored view with its own artwork keeps its sheet rows', async () => {
	const project = await mirroredProject();
	const own = makeImg(64, 64);
	own.data.set([1, 2, 3, 255], (10 * 64 + 50) * 4);
	const hash = await cellHash(own);
	project.images.set(hash, own);
	const layer = project.manifest.items[0].layers[0];
	const east = layer.cells!.walk.east!;
	layer.cells!.walk.west = [east[0], hash, east[2]];
	const result = await exportFiles(project, { engines: ['javascript'], baked: false });
	expect(result.errors).toEqual([]);
	const files = new Map(result.entries.map(({ name, data }) => [name, data]));
	const { export: info } = JSON.parse(new TextDecoder().decode(files.get('manifest.json')));
	expect(info.layout).toBe(SHEET_LAYOUT);
	expect(info.rows).toBeUndefined();
	const { doll } = await loadExport(files);
	doll.play('walk', 'west', true);
	doll.update(100);
	expect(doll.layers().some(({ flipX }: { flipX: boolean }) => flipX)).toBe(false);
});

test('Play mode roles export as fallback chains and play through resolveRole and playRole', async () => {
	const project = await folderExportFixture();
	const { rig, items } = project.manifest;
	rig.directions = [
		{ id: 'south' },
		{ id: 'north' },
		{ id: 'east' },
		{ id: 'west', mirrorOf: 'east' }
	];
	const walk = rig.animations.find(({ id }) => id === 'walk')!;
	walk.exportId = 'stroll';
	rig.animations.push({ ...structuredClone(walk), id: 'run', exportId: undefined });
	const clear = makeImg(rig.cell.w, rig.cell.h),
		clearHash = await cellHash(clear);
	project.images.set(clearHash, clear);
	for (const item of items) {
		const cells = item.layers[0].cells!;
		delete cells.walk.west;
		const [first] = cells.walk.south!;
		// Run is complete facing south, has an authored transparent frame facing north (Play mode plays it) and only
		// fully transparent artwork facing east (Play mode skips it), so east and its mirror west fall back to Walk.
		cells.run = {
			south: [first, first, first],
			north: [first, null, first],
			east: [clearHash, clearHash, clearHash]
		};
	}
	experience.liveRoles = { 'roles-test': { idle: 'rest', attack: 'gone' } };
	const roles = exportPlayRoles('roles-test', project)!;
	experience.liveRoles = {};
	const four = ['south', 'north', 'east', 'west'];
	// Each action lists its clips in fallback order with the facings Play mode can show them in.
	expect(roles.run).toEqual([
		{ clip: 'run', directions: ['south', 'north'] },
		{ clip: 'walk', directions: four },
		{ clip: 'rest', directions: ['south'] }
	]);
	// No attack or jump clip: both play Run's chain, each clip made into an attack or jump (derivedClips.ts).
	expect(roles.attack).toEqual([
		{ clip: 'run~attack', directions: ['south', 'north'] },
		{ clip: 'walk~attack', directions: four },
		{ clip: 'rest~attack', directions: ['south'] }
	]);
	expect(roles.jump).toEqual([
		{ clip: 'run~jump', directions: ['south', 'north'] },
		{ clip: 'walk~jump', directions: four },
		{ clip: 'rest~jump', directions: ['south'] }
	]);
	// Damaged data ships without roles and leaves recovery to the export.
	const damaged = structuredClone(project.manifest);
	(damaged.rig.animations[0] as { frames: unknown }).frames = [null];
	expect(exportPlayRoles('roles-test', { ...project, manifest: damaged })).toBeUndefined();
	const result = await exportFiles(project, { engines: ['javascript'], baked: false, roles });
	expect(result.errors).toEqual([]);
	const files = new Map(result.entries.map(({ name, data }) => [name, data]));
	const manifest = JSON.parse(new TextDecoder().decode(files.get('manifest.json')));
	expect(manifest.export.roles).toEqual({
		idle: [{ clip: 'rest', directions: ['south'] }],
		walk: [
			{ clip: 'stroll', directions: four },
			{ clip: 'rest', directions: ['south'] }
		],
		run: [
			{ clip: 'run', directions: ['south', 'north'] },
			{ clip: 'stroll', directions: four },
			{ clip: 'rest', directions: ['south'] }
		],
		attack: [
			{ clip: 'run-attack', directions: ['south', 'north'] },
			{ clip: 'stroll-attack', directions: four },
			{ clip: 'rest-attack', directions: ['south'] }
		],
		jump: [
			{ clip: 'run-jump', directions: ['south', 'north'] },
			{ clip: 'stroll-jump', directions: four },
			{ clip: 'rest-jump', directions: ['south'] }
		],
		attackUp: [
			{ clip: 'run-attack', directions: ['south', 'north'] },
			{ clip: 'stroll-attack', directions: four },
			{ clip: 'rest-attack', directions: ['south'] }
		],
		attackDown: [
			{ clip: 'run-attack', directions: ['south', 'north'] },
			{ clip: 'stroll-attack', directions: four },
			{ clip: 'rest-attack', directions: ['south'] }
		]
	});
	// Each ships as an ordinary clip of three frames copied from its source's cells, looping as its source does.
	const strollAttack = manifest.rig.animations.find(
		(a: { id: string }) => a.id === 'stroll-attack'
	);
	expect(strollAttack).toMatchObject({ cells: 3, loop: false });
	expect(
		strollAttack.frames.map((f: { ms: number }) => f.ms).reduce((a: number, b: number) => a + b)
	).toBeGreaterThanOrEqual(280);
	const module = Buffer.from(files.get('javascript/paperdoll.mjs')!);
	const { Paperdoll } = await import(`data:text/javascript;base64,${module.toString('base64')}`);
	const doll = new Paperdoll({ manifest });
	expect(doll.direction).toBeNull();
	expect(doll.resolveRole('run', 'north')).toEqual({
		clip: 'run',
		direction: 'north',
		intended: 'north'
	});
	// Run has no side art, so running east keeps Play mode's choice: Run in a facing within 90 degrees.
	expect(doll.resolveRole('run', 'east')).toEqual({
		clip: 'run',
		direction: 'south',
		intended: 'east'
	});
	// Diagonals turn to the nearest facing with art; idle only faces south, so north-east rests facing south.
	expect(doll.resolveRole('walk', 'north-east')).toMatchObject({
		clip: 'stroll',
		direction: 'east'
	});
	expect(doll.resolveRole('idle', 'north')).toBeNull();
	expect(doll.resolveRole('jump', 'south')).toMatchObject({
		clip: 'run-jump',
		direction: 'south'
	});
	expect(doll.resolveRole('jump', 'east')).toMatchObject({
		clip: 'stroll-jump',
		direction: 'east'
	});
	expect(doll.resolveRole('attack', 'south')).toMatchObject({
		clip: 'run-attack',
		direction: 'south'
	});
	expect(doll.resolveRole('toString', 'south')).toBeNull();
	expect(doll.resolveRole('walk', 'nowhere')).toBeNull();
	expect(doll.playRole('walk', 'west')).toEqual({
		clip: 'stroll',
		direction: 'west',
		intended: 'west'
	});
	expect(doll.direction).toBe('west');
	// Facing west, running due north or south is a tie between the two side views: the doll keeps facing west.
	expect(doll.resolveRole('walk', 'north-west')).toMatchObject({ direction: 'west' });
	doll.update(120);
	const before = doll.layers();
	expect(() => doll.playRole('idle', 'north')).toThrow('no clip for role/direction idle/north');
	expect(doll.cell).toBe(1);
	expect(doll.layers()).toEqual(before);
	expect(doll.playRole('run', 'south')).toMatchObject({ clip: 'run', direction: 'south' });
	expect(doll.cell).toBe(0);
	doll.update(120);
	expect(doll.playRole('run', 'south').clip).toBe('run');
	expect(doll.cell).toBe(1);
	expect(doll.playRole('run', 'south', true).clip).toBe('run');
	expect(doll.cell).toBe(0);
	// Play mode's clock: a gait keeps its progress through a turn and starts over when it stops on the same clip.
	const shared = (roles: object) =>
		new Paperdoll({ manifest: { ...manifest, export: { ...manifest.export, roles } } });
	const gait = shared({
		walk: [{ clip: 'stroll', directions: four }],
		idle: [{ clip: 'stroll', directions: four }]
	});
	gait.playRole('walk', 'south');
	gait.update(120);
	expect(gait.cell).toBe(1);
	// A screen-space stick vector: right and a little down walks east.
	expect(gait.playRole('walk', { x: 1, y: 0.2 })).toMatchObject({ direction: 'east' });
	expect([gait.direction, gait.cell]).toEqual(['east', 1]);
	expect(gait.playRole('idle', { x: 0, y: 0 })).toMatchObject({ direction: 'east' });
	expect(gait.cell).toBe(0);
	gait.update(120);
	gait.playRole('idle', 'east');
	expect(gait.cell).toBe(1);
	// A direct play() forgets the gait, so the next role plays as an ordinary play() would.
	gait.play('stroll', 'east');
	gait.playRole('walk', 'west');
	expect([gait.direction, gait.cell]).toEqual(['west', 0]);
	// sideScroller attacks show only side profiles, as the Side-scroller does.
	const fighter = shared({
		attack: [
			{ clip: 'rest', directions: ['south'] },
			{ clip: 'stroll', directions: ['east', 'west'] }
		]
	});
	fighter.play('stroll', 'east');
	expect(fighter.resolveRole('attack', { x: 1, y: 1 })).toMatchObject({
		clip: 'rest',
		direction: 'south'
	});
	fighter.sideScroller = true;
	expect(fighter.resolveRole('attack', { x: 1, y: 1 })).toMatchObject({
		clip: 'stroll',
		direction: 'east'
	});
	// Aimed straight down, a side-scroller attack keeps the side shown.
	fighter.play('stroll', 'west');
	expect(fighter.resolveRole('attack', { x: 0, y: 1 })).toMatchObject({ direction: 'west' });
	expect(fighter.resolveRole('attack', { x: Number.NaN, y: 0 })).toBeNull();
	expect(() => fighter.playRole('attack', { x: Number.NaN, y: 0 })).toThrow(
		'attack/{"x":null,"y":0}'
	);
	// An export without Play mode data keeps ordinary playback and names no role clips.
	const plain = await exportFiles(project, { engines: ['javascript'], baked: false });
	const old = JSON.parse(
		new TextDecoder().decode(plain.entries.find(({ name }) => name === 'manifest.json')!.data)
	);
	expect(old.export.roles).toBeUndefined();
	const legacy = new Paperdoll({ manifest: old });
	expect(legacy.resolveRole('walk', 'south')).toBeNull();
	expect(() => legacy.playRole('walk', 'south')).toThrow('no clip');
	legacy.play('stroll', 'south');
});

test('a standalone TypeScript consumer can use the exported declarations', async () => {
	const directory = await mkdtemp(join(tmpdir(), 'pixeldoll-javascript-types-'));
	try {
		for (const { name, data } of javascriptRuntime.files)
			await writeFile(join(directory, name), data);
		const entry = join(directory, 'consumer.mts');
		await writeFile(
			entry,
			`
			import { Paperdoll, loadPaperdoll, sampleTimeline, type RolePick } from './paperdoll.mjs';
			const asset = await loadPaperdoll(new URL('./manifest.json', import.meta.url));
			const doll = new Paperdoll(asset);
			doll.applyPreset({ items: {}, variants: { hat: null } });
			doll.setVariants({ hat: null });
			const walk: RolePick | null = doll.resolveRole('walk', 'south');
			doll.sideScroller = true;
			const aimed: RolePick | null = doll.resolveRole('attack', { x: 1, y: -0.5 });
			const played: RolePick = doll.playRole('idle', doll.direction ?? 'south', true);
			const clip0: string = played.clip, facing: string = played.direction;
			const clip = doll.manifest.rig.animations[0];
			const cell: number = sampleTimeline(clip.frames, 100, clip.loop);
			const pixels: Uint8ClampedArray = doll.frame().data;
			export { cell, pixels, walk, played, clip0, facing, aimed };
		`
		);
		const program = ts.createProgram([entry], {
			strict: true,
			noEmit: true,
			target: ts.ScriptTarget.ES2023,
			module: ts.ModuleKind.NodeNext,
			types: []
		});
		expect(
			ts
				.getPreEmitDiagnostics(program)
				.map(({ messageText }) => ts.flattenDiagnosticMessageText(messageText, '\n'))
		).toEqual([]);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
