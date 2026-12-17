import { expect, test } from 'vitest';
import { dropLoneWhite, dropRepeatedWhite } from '../../src/lib/items/items.ts';
import { makeImg, type Img } from '../../src/lib/image/png.ts';

const paint = (im: Img, x: number, y: number, rgb: [number, number, number]) =>
	im.data.set([...rgb, 255], (y * im.w + x) * 4);

test('a lone white px on a worn outline just outside the body is cleared; white garments, details and body px stay', () => {
	// Reported: single white px at pants hems in most frames of every move.
	const body = makeImg(12, 8),
		layer = makeImg(12, 8);
	for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) paint(body, x, y, [200, 150, 120]);
	for (let y = 2; y < 8; y++) for (let x = 2; x < 6; x++) paint(layer, x, y, [40, 60, 120]);
	paint(layer, 6, 3, [255, 255, 255]); // the lone highlight beside the denim, touching the body
	paint(layer, 6, 7, [255, 255, 255]); // a white stud on the hem below the body: not a mannequin highlight
	paint(layer, 3, 4, [250, 250, 250]); // over the body: the garment's own art
	for (let y = 2; y < 6; y++) for (let x = 8; x < 11; x++) paint(layer, x, y, [245, 245, 240]); // a white garment
	const mask = Uint8Array.from({ length: 96 }, (_, p) => (layer.data[p * 4 + 3] ? 1 : 0));
	expect(dropLoneWhite(layer, mask, body)).toBe(1);
	const alpha = (x: number, y: number) => layer.data[(y * 12 + x) * 4 + 3];
	expect([alpha(6, 3), mask[3 * 12 + 6]]).toEqual([0, 0]);
	expect(alpha(3, 4)).toBe(255);
	expect(alpha(8, 2)).toBe(255);
	expect(alpha(6, 7)).toBe(255);
});

test('pure white px repeated on the mannequin edge across Try on looks are cleared; glints inside an item stay', () => {
	// Reported: an Inpaint V3 grid of 16 looks had #FFFFFF px at the same spots of the mannequin outline in most cells.
	const green: [number, number, number] = [40, 200, 40],
		brown: [number, number, number] = [82, 58, 21],
		white: [number, number, number] = [255, 255, 255];
	const cells = Array.from({ length: 4 }, () => {
		const cell = makeImg(8, 8);
		for (let y = 1; y < 7; y++) for (let x = 1; x < 6; x++) paint(cell, x, y, green);
		return cell;
	});
	for (const cell of cells.slice(0, 3)) {
		paint(cell, 6, 3, white); // on the outline, between the mannequin and the background
		for (let y = 2; y < 5; y++) for (let x = 2; x < 5; x++) paint(cell, x, y, brown);
		paint(cell, 3, 3, white); // the same item's glint, inside its own colors
	}
	paint(cells[3], 6, 5, white); // one look's own white edge detail
	expect(dropRepeatedWhite(cells, 'green')).toBe(3);
	const alpha = (cell: Img, x: number, y: number) => cell.data[(y * 8 + x) * 4 + 3];
	expect(cells.slice(0, 3).map((cell) => alpha(cell, 6, 3))).toEqual([0, 0, 0]);
	expect(cells.slice(0, 3).map((cell) => alpha(cell, 3, 3))).toEqual([255, 255, 255]);
	expect(alpha(cells[3], 6, 5)).toBe(255);
});
