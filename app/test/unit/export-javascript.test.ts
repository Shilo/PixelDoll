import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { afterEach, expect, test, vi } from 'vitest';
import { exportFiles } from '../../src/lib/export/export.ts';
import { javascriptRuntime } from '../../src/lib/export/javascript.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { cellHash, DIRECTIONS } from '../../src/lib/rig/rig.ts';
import { decodePngBytes } from '../../src/lib/runtime/png.js';
import { runtimeSources } from '../../src/lib/runtime/sources.ts';
import { folderExportFixture } from './export-folder-fixture.ts';
import { exportPlayRoles } from '../../src/studio/experience/liveViews.ts';
import { experience } from '../../src/studio/experience/state.svelte.ts';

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
	const baked = await decodePngBytes(files.get('sprites/outfits/default/walk.png')!);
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

test('Play mode roles export per facing and play through playRole', async () => {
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
	expect(roles.run).toEqual({
		south: ['run', 'walk', 'rest'],
		north: ['run', 'walk'],
		east: ['walk'],
		west: ['walk']
	});
	expect(roles.attack).toBeUndefined();
	// Damaged data ships without roles and leaves recovery to the export.
	const damaged = structuredClone(project.manifest);
	(damaged.rig.animations[0] as { frames: unknown }).frames = [null];
	expect(exportPlayRoles('roles-test', { ...project, manifest: damaged })).toBeUndefined();
	const result = await exportFiles(project, { engines: ['javascript'], baked: false, roles });
	expect(result.errors).toEqual([]);
	const files = new Map(result.entries.map(({ name, data }) => [name, data]));
	const manifest = JSON.parse(new TextDecoder().decode(files.get('manifest.json')));
	const everywhere = { south: 'stroll', north: 'stroll', east: 'stroll', west: 'stroll' };
	expect(manifest.export.roles).toEqual({
		idle: { south: 'rest' },
		walk: everywhere,
		run: { ...everywhere, south: 'run', north: 'run' }
	});
	const module = Buffer.from(files.get('javascript/paperdoll.mjs')!);
	const { Paperdoll } = await import(`data:text/javascript;base64,${module.toString('base64')}`);
	const doll = new Paperdoll({ manifest });
	expect(doll.roleClip('run', 'north')).toBe('run');
	expect(doll.roleClip('run', 'east')).toBe('stroll');
	expect(doll.roleClip('jump', 'south')).toBeNull();
	expect(doll.roleClip('toString', 'south')).toBeNull();
	expect(doll.playRole('walk', 'west')).toBe('stroll');
	doll.update(120);
	const before = doll.layers();
	expect(() => doll.playRole('idle', 'north')).toThrow('no clip for role/direction idle/north');
	expect(() => doll.playRole('attack', 'south')).toThrow('no clip');
	expect(doll.cell).toBe(1);
	expect(doll.layers()).toEqual(before);
	expect(doll.playRole('run', 'south')).toBe('run');
	expect(doll.cell).toBe(0);
	doll.update(120);
	expect(doll.playRole('run', 'south')).toBe('run');
	expect(doll.cell).toBe(1);
	expect(doll.playRole('run', 'south', true)).toBe('run');
	expect(doll.cell).toBe(0);
	// An export without Play mode data keeps ordinary playback and names no role clips.
	const plain = await exportFiles(project, { engines: ['javascript'], baked: false });
	const old = JSON.parse(
		new TextDecoder().decode(plain.entries.find(({ name }) => name === 'manifest.json')!.data)
	);
	expect(old.export.roles).toBeUndefined();
	const legacy = new Paperdoll({ manifest: old });
	expect(legacy.roleClip('walk', 'south')).toBeNull();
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
			import { Paperdoll, loadPaperdoll, sampleTimeline } from './paperdoll.mjs';
			const asset = await loadPaperdoll(new URL('./manifest.json', import.meta.url));
			const doll = new Paperdoll(asset);
			doll.applyPreset({ items: {}, variants: { hat: null } });
			doll.setVariants({ hat: null });
			const walk: string | null = doll.roleClip('walk', 'south');
			const played: string = doll.playRole('idle', 'south', true);
			const clip = doll.manifest.rig.animations[0];
			const cell: number = sampleTimeline(clip.frames, 100, clip.loop);
			const pixels: Uint8ClampedArray = doll.frame().data;
			export { cell, pixels, walk, played };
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
