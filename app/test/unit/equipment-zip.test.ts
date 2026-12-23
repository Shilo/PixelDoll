import { afterEach, expect, test, vi } from 'vitest';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import { splitBase } from '../../src/lib/dress/regions.ts';
import { encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { pixelLabCharacterPage, previewUrls } from '../../src/lib/pixellab/library.ts';
import { listShared } from '../../src/lib/equipment/shared.ts';
import { readCharacterZip } from '../../src/lib/store/import.ts';
import * as db from '../../src/lib/store/db.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import { zip } from '../../src/lib/store/zip.ts';
import { humanoidBody } from '../../src/lib/rig/rig.ts';
import { registrationOffsets } from '../../src/studio/equipmentZip.ts';
import {
	linkPixelLabCharacter,
	managedMoveAccess
} from '../../src/studio/pixelLabCharacterLink.ts';

afterEach(() => vi.restoreAllMocks());

const enc = new TextEncoder();
const id = '5352683c-54aa-4617-b303-e942e472c66d';
const body = (red: number, size = 48) => {
	const im = makeImg(size, size);
	for (let y = 15; y < 44; y++)
		for (let x = 18; x < 28; x++) im.data.set([red, 90, 60, 255], (y * size + x) * 4);
	return im;
};
const png = async (name: string, im: Img) => ({ name, data: await encodePngBytes(im) });
/** PixelLab's character ZIP: the body alone. */
const characterZip = async (im: Img, template?: string) =>
	zip([
		{
			name: 'metadata.json',
			data: enc.encode(JSON.stringify({ name: 'Hero', template_id: template }))
		},
		await png('rotations/east.png', im)
	]);
/** PixelLab's website paper-doll ZIP for the same body (here drawn on a larger canvas) with one item. */
const equipmentZip = async (im: Img) =>
	zip([
		{
			name: 'layers/paperdoll.json',
			data: enc.encode(
				JSON.stringify({
					size: { width: im.w, height: im.h },
					directions: ['east'],
					slots: [{ name: 'head', variants: [{ description: 'Cap', folder: 'head/1_Cap' }] }],
					poses: [{ name: 'Base', description: null, folder: 'base' }],
					animations: []
				})
			)
		},
		await png('layers/poses/base/east.png', im),
		await png('layers/layers/head/1_Cap/base/east.png', body(30, im.w))
	]);

test('the character page link only takes a PixelLab character ID', () => {
	expect(pixelLabCharacterPage(id)).toBe(`https://www.pixellab.ai/create-character/${id}`);
	expect(() => pixelLabCharacterPage('../account')).toThrow();
});

test('a PixelLab link follows matching artwork through padding, and requires every independent view', async () => {
	const picked = (await readCharacterZip(await characterZip(body(100)), id)).project;
	const same = (await readCharacterZip(await equipmentZip(body(100)))).project;
	expect(registrationOffsets(picked, same)).toEqual({ east: 4 });

	const wider = makeImg(96, 96);
	const original = body(100);
	for (let y = 0; y < original.h; y++)
		wider.data.set(original.data.subarray(y * 48 * 4, (y + 1) * 48 * 4), ((y + 24) * 96 + 24) * 4);
	expect(
		registrationOffsets(picked, (await readCharacterZip(await equipmentZip(wider))).project)
	).toEqual({});
	expect(
		registrationOffsets(picked, (await readCharacterZip(await equipmentZip(body(200)))).project)
	).toBeUndefined();

	same.manifest.rig.directions.push({ id: 'west', mirrorOf: 'east' });
	expect(registrationOffsets(picked, same)).toEqual({ east: 4 });
	same.manifest.rig.directions[1] = { id: 'west' };
	expect(registrationOffsets(picked, same)).toBeUndefined();
});

test('an uploaded ZIP verifies standing artwork for both template families', async () => {
	const bytes = await characterZip(body(100));
	const { project, extra } = await readCharacterZip(bytes, id);
	const remote = {
		id,
		template_id: 'mannequin',
		rotation_urls: { east: 'https://example.com/east.png' }
	};
	const fetch = vi.spyOn(globalThis, 'fetch');
	const access = () =>
		managedMoveAccess('test-key', extra.character, project, new AbortController().signal);

	fetch
		.mockResolvedValueOnce(Response.json({ ...remote, template_id: 'quadruped' }))
		.mockResolvedValueOnce(new Response(Buffer.from(bytes)));
	expect(await access()).toMatchObject({
		source: 'managed',
		templateDirections: [],
		actionTemplateDirections: ['east']
	});
	fetch
		.mockResolvedValueOnce(Response.json(remote))
		.mockResolvedValueOnce(new Response(Buffer.from(bytes)));
	expect(await access()).toMatchObject({ source: 'managed', templateDirections: ['east'] });
	fetch
		.mockResolvedValueOnce(Response.json(remote))
		.mockResolvedValueOnce(new Response(Buffer.from(await characterZip(body(200)))));
	expect(await access()).toMatchObject({
		source: 'managed',
		templateDirections: [],
		actionTemplateDirections: []
	});
});

test('link verification matches standing artwork after Studio marks its garment colors', async () => {
	const gray = body(100);
	// A gray shirt: without one there is nothing to mark.
	for (let y = 20; y < 31; y++)
		for (let x = 18; x < 28; x++) gray.data.set([171, 171, 171, 255], (y * 48 + x) * 4);
	const bytes = await characterZip(gray);
	const { project: source } = await readCharacterZip(bytes, id);
	const { project: saved } = await readCharacterZip(bytes);
	expect((await splitBase(saved)).changed).toBeGreaterThan(0);
	expect(registrationOffsets(source, saved)).toEqual({ east: 4 });

	gray.data.set([175, 171, 171, 255], (22 * 48 + 19) * 4);
	const { project: different } = await readCharacterZip(await characterZip(gray), id);
	expect(registrationOffsets(different, saved)).toBeUndefined();
});

test('replacing a verified link preserves the latest saved character when the prior link changed', async () => {
	const bytes = await characterZip(body(100));
	const { project } = await readCharacterZip(bytes);
	const priorId = '00000000-0000-4000-8000-000000000001';
	let record: StoredProject = {
		id: 'rig-link-test',
		savedAt: '',
		origin: 'studio',
		manifest: project.manifest,
		character: { id: priorId, looks: 'Keep my description' }
	};
	vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(Buffer.from(bytes)));
	vi.spyOn(db, 'updateCharacter').mockImplementation(async (_id, _blobs, apply) => {
		record = apply(record) as StoredProject;
	});
	const replace = () =>
		linkPixelLabCharacter(record.id, project, id, {
			expectedId: priorId,
			signal: new AbortController().signal,
			assertAvailable: () => {}
		});
	await replace();
	expect(record.character).toEqual({ id, looks: 'Keep my description' });
	const latest = record;
	await expect(replace()).rejects.toMatchObject({
		translation: { key: 'moveSheet.templateLinkChanged' }
	});
	expect(record).toBe(latest);
});

test('linking an animal names its body, so its moves are quoted without humanoid joint checks', async () => {
	const { project } = await readCharacterZip(await characterZip(body(100)));
	let record: StoredProject = {
		id: 'rig-link-test',
		savedAt: '',
		origin: 'studio',
		manifest: project.manifest
	};
	expect(humanoidBody(record.manifest.rig)).toBe(true);
	vi.spyOn(db, 'updateCharacter').mockImplementation(async (_id, _blobs, apply) => {
		record = apply(record) as StoredProject;
	});
	const link = async (template?: string) => {
		const bytes = await characterZip(body(100), template);
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(Buffer.from(bytes)));
		await linkPixelLabCharacter(record.id, { ...project, manifest: record.manifest }, id, {
			expectedId: record.character?.id,
			signal: new AbortController().signal,
			assertAvailable: () => {}
		});
	};
	await link('lion');
	expect(record.manifest.rig.template).toBe('lion');
	// A ZIP that names no body proves nothing about it.
	await link();
	expect(record.manifest.rig.template).toBe('lion');
});

test('a library preview falls back to the views a 2-direction character has', () => {
	const south = 'https://backblaze.pixellab.ai/file/c/abc/rotations/south.png?t=1';
	expect(previewUrls(south)).toEqual([
		south,
		'https://backblaze.pixellab.ai/file/c/abc/rotations/east.png?t=1',
		'https://backblaze.pixellab.ai/file/c/abc/rotations/west.png?t=1',
		'https://backblaze.pixellab.ai/file/c/abc/rotations/north.png?t=1'
	]);
	expect(previewUrls('https://example.com/other.png')).toEqual(['https://example.com/other.png']);
	expect(previewUrls('rotations/south.png')).toEqual(['rotations/south.png']);
});

test('equipment added after import fits the body-only character exactly, for free', async () => {
	// New item → Import items on a high top-down character imported without its equipment. The equipment ZIP names no
	// camera, so it must not claim one that would stop the same body matching.
	const im = body(100);
	const saved = (
		await readCharacterZip(
			await zip([
				{
					name: 'metadata.json',
					data: enc.encode(JSON.stringify({ character: { name: 'Hero', view: 'high top-down' } }))
				},
				await png('rotations/south.png', im)
			])
		)
	).project;
	const equipment = (
		await readCharacterZip(
			await zip([
				{
					name: 'layers/paperdoll.json',
					data: enc.encode(
						JSON.stringify({
							size: { width: 48, height: 48 },
							directions: ['south'],
							slots: [{ name: 'head', variants: [{ description: 'Cap', folder: 'head/1_Cap' }] }],
							poses: [{ name: 'Base', description: null, folder: 'base' }],
							animations: []
						})
					)
				},
				await png('layers/poses/base/south.png', im),
				await png('layers/layers/head/1_Cap/base/south.png', body(30))
			])
		)
	).project;
	expect(saved.manifest.rig.view).toBe('high top-down');
	expect(equipment.manifest.rig.view).toBeUndefined();
	const { items, skipped } = await listShared(
		'saved',
		saved.manifest,
		saved.images,
		[
			{
				id: 'zip:equipment',
				manifest: equipment.manifest,
				variants: equipment.manifest.presets[0]?.variants ?? {},
				images: equipment.images
			}
		],
		{ saved: false }
	);
	expect(skipped).toBe(0);
	expect(items.map((entry) => [entry.item.prompt, entry.fit])).toEqual([['Cap', 'copy']]);
});
