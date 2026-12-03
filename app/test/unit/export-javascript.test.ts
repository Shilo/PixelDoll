import { readFile } from 'node:fs/promises';
import { afterEach, expect, test, vi } from 'vitest';
import { exportFiles } from '../../src/lib/export/export.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { cellHash, DIRECTIONS } from '../../src/lib/rig/rig.ts';
import { decodePngBytes } from '../../src/lib/runtime/png.js';
import { runtimeSources } from '../../src/lib/runtime/sources.ts';
import { folderExportFixture } from './export-folder-fixture.ts';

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
	const request = vi.fn(async (url: URL) => {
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
	doll.setVariants({ hat: '' });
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
	await expect(loadPaperdoll(manifestUrl, { signal: controller.signal })).rejects.toMatchObject({
		cause: reason
	});
});
