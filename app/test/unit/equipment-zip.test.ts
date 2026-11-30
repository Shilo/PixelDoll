import { expect, test } from 'vitest';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import { encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { pixelLabCharacterPage } from '../../src/lib/pixellab/library.ts';
import { readCharacterZip } from '../../src/lib/store/import.ts';
import { zip } from '../../src/lib/store/zip.ts';
import {
	isEquipmentZip,
	sameStandingArt,
	watchFolder,
	type WatchedFolder
} from '../../src/studio/equipmentZip.ts';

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
const characterZip = async (im: Img) =>
	zip([
		{ name: 'metadata.json', data: enc.encode(JSON.stringify({ name: 'Hero' })) },
		await png('rotations/east.png', im)
	]);
/** PixelLab's Equipment spritesheets ZIP for the same body (here drawn on a larger canvas) with one item. */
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

test('an equipment ZIP is recognized and matched to the picked character by its body art', async () => {
	const picked = (await readCharacterZip(await characterZip(body(100)))).project;
	const same = await equipmentZip(body(100));
	expect(await isEquipmentZip(same)).toBe(true);
	expect(await isEquipmentZip(await characterZip(body(100)))).toBe(false);
	expect(sameStandingArt(picked, (await readCharacterZip(same)).project)).toBe(true);
	// The same body on a wider PixelLab canvas still matches: the art is compared, not the cell.
	const wider = makeImg(96, 96);
	for (let y = 0; y < 48; y++)
		wider.data.set(body(100).data.subarray(y * 48 * 4, (y + 1) * 48 * 4), ((y + 24) * 96 + 24) * 4);
	expect(sameStandingArt(picked, (await readCharacterZip(await equipmentZip(wider))).project)).toBe(
		true
	);
	expect(
		sameStandingArt(picked, (await readCharacterZip(await equipmentZip(body(200)))).project)
	).toBe(false);
});

test('the folder watch offers a new ZIP once its size settles, skips older files, and stops when one is taken', async () => {
	const now = Date.now();
	const files: { name: string; file: File }[] = [
		{
			name: 'Old.zip',
			file: new File([new Uint8Array(3)], 'Old.zip', { lastModified: now - 60_000 })
		},
		{ name: 'notes.txt', file: new File(['x'], 'notes.txt', { lastModified: now + 1 }) }
	];
	const folder: WatchedFolder = {
		async *values() {
			for (const { name, file } of files) yield { kind: 'file', name, getFile: async () => file };
		}
	};
	const offered: string[] = [];
	const stop = new AbortController();
	const watching = watchFolder(
		folder,
		now - 1000,
		async (file) => {
			offered.push(file.name);
			return file.name === 'Hero.zip';
		},
		stop.signal,
		1
	);
	// Two downloads land later: another ZIP the caller declines, then this character's, which ends the watch.
	await new Promise((done) => setTimeout(done, 5));
	files.push({
		name: 'Other.zip',
		file: new File([new Uint8Array(4)], 'Other.zip', { lastModified: now + 2 })
	});
	files.push({
		name: 'Hero.zip',
		file: new File([new Uint8Array(9)], 'Hero.zip', { lastModified: now + 3 })
	});
	const ended = await Promise.race([
		watching.then(() => 'taken'),
		new Promise((done) => setTimeout(() => done('timed out'), 2000))
	]);
	stop.abort();
	expect(ended).toBe('taken');
	expect(offered).toEqual(['Other.zip', 'Hero.zip']);
});

test('the folder watch offers a file again after a busy answer or a read that fails for now', async () => {
	const now = Date.now();
	const hero = new File([new Uint8Array(9)], 'Hero.zip', { lastModified: now + 3 });
	let locked = 2;
	const folder: WatchedFolder = {
		async *values() {
			yield {
				kind: 'file',
				name: 'Hero.zip',
				getFile: async () => {
					if (locked-- > 0) throw new DOMException('Saving', 'NotReadableError');
					return hero;
				}
			};
		}
	};
	let offers = 0;
	const stop = new AbortController();
	const watching = watchFolder(
		folder,
		now,
		// Busy on the first offer, taken on the next.
		async () => (offers++ === 0 ? null : true),
		stop.signal,
		1
	);
	const ended = await Promise.race([
		watching.then(() => 'taken'),
		new Promise((done) => setTimeout(() => done('timed out'), 2000))
	]);
	stop.abort();
	expect(ended).toBe('taken');
	expect(offers).toBe(2);
});
