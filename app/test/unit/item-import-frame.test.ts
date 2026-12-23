// Import items: a PixelLab character framed for a larger move and its standing State's equipment export, framed smaller,
// are the same body, so the export's items copy exactly once lined up with the character's frame.
import { expect, test } from 'vitest';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import { encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { splitBase } from '../../src/lib/dress/regions.ts';
import { sharedFit } from '../../src/lib/equipment/copy.ts';
import { sameBodyOnFrame, type MoveImportTarget } from '../../src/lib/rig/moveImport.ts';
import { readCharacterZip } from '../../src/lib/store/import.ts';
import { zip } from '../../src/lib/store/zip.ts';
import type { Sha256 } from '../../src/lib/rig/rig.ts';

const enc = new TextEncoder();
const idle = '99999999-9999-4999-8999-99999999999d',
	fish = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaae';
const DIRS = ['east', 'west'] as const;

/** A `size` px picture with a column of `red` at x..x+9 from row `top` down to row `size - 14`. */
function figure(size: number, red: number, x: number, top = 20) {
	const im = makeImg(size, size);
	for (let y = top; y < size - 14; y++)
		for (let dx = 0; dx < 10; dx++) im.data.set([red, 90, 60, 255], (y * size + x + dx) * 4);
	return im;
}
const png = async (name: string, im: Img) => ({ name, data: await encodePngBytes(im) });

/** A character ZIP of two 92 px States whose Fish cast is drawn on 96 px (a rod past the frame): the character is 96. */
async function characterZip(body: Img, { view = 'side', castTop = 6 } = {}) {
	return zip([
		{
			name: 'metadata.json',
			data: enc.encode(
				JSON.stringify({
					states: [
						{
							character: { id: idle, name: 'Idle', view, size: { width: 92, height: 92 } },
							folder: 'Idle',
							frames: {
								rotations: Object.fromEntries(DIRS.map((d) => [d, `Idle/rotations/${d}.png`]))
							}
						},
						{
							character: { id: fish, name: 'Fish', view, size: { width: 92, height: 92 } },
							folder: 'Fish',
							frames: {
								rotations: Object.fromEntries(DIRS.map((d) => [d, `Fish/rotations/${d}.png`])),
								animations: {
									cast: Object.fromEntries(
										DIRS.map((d) => [d, [`Fish/animations/cast/${d}/frame_000.png`]])
									)
								}
							}
						}
					]
				})
			)
		},
		...(await Promise.all(DIRS.map((d) => png(`Idle/rotations/${d}.png`, body)))),
		...(await Promise.all(DIRS.map((d) => png(`Fish/rotations/${d}.png`, figure(92, 90, 40))))),
		...(await Promise.all(
			DIRS.map((d) => png(`Fish/animations/cast/${d}/frame_000.png`, figure(96, 90, 44, castTop)))
		))
	]);
}

/** Idle's equipment export on its own 92 px frame. */
async function equipmentZip(body: Img) {
	const outfit = {
		character: 'Idle',
		canvas: { width: 92, height: 92 },
		directions: DIRS,
		draw_order: ['head'],
		items: [{ slot: 'head', name: 'Cap', worn: true, folder: 'items/head-cap-1' }],
		animations: []
	};
	return zip([
		{ name: 'outfit.json', data: enc.encode(JSON.stringify(outfit)) },
		...(await Promise.all(DIRS.map((d) => png(`bare/rotations/${d}.png`, body)))),
		...(await Promise.all(
			DIRS.map((d) => png(`items/head-cap-1/rotations/${d}.png`, figure(92, 60, 38, 16)))
		))
	]);
}

async function side(
	bytes: Uint8Array,
	stateId?: string,
	moves: readonly string[] | 'all' = 'all',
	equipment?: Parameters<typeof readCharacterZip>[4]
): Promise<MoveImportTarget> {
	const imported = await readCharacterZip(bytes, stateId, moves, [], equipment);
	return {
		record: { ...imported.extra, manifest: imported.project.manifest },
		images: imported.project.images
	};
}
const loader = (a: MoveImportTarget, b: MoveImportTarget) => async (h: Sha256) => {
	const im = a.images.get(h) ?? b.images.get(h);
	if (!im) throw new Error(`missing ${h}`);
	return im;
};
const cap = (s: MoveImportTarget) => s.record.manifest.items.find((item) => item.name === 'Cap')!;

test('equipment exported on a smaller frame copies exactly onto the same body framed for a larger move', async () => {
	const body = figure(92, 100, 40);
	const target = await side(await characterZip(body));
	const source = await side(await equipmentZip(body));
	expect(target.record.manifest.rig.cell.w).toBeGreaterThan(source.record.manifest.rig.cell.w);
	// As drawn: made for another body.
	expect(
		(
			await sharedFit(
				source.record.manifest,
				cap(source),
				target.record.manifest,
				loader(target, source)
			)
		).fit
	).toBe('unfitted');
	const lined = (await sameBodyOnFrame(target, source))!;
	expect(lined).toBeDefined();
	expect(lined.record.manifest.rig.cell).toEqual(target.record.manifest.rig.cell);
	expect(lined.record.manifest.rig.pivot).toEqual(target.record.manifest.rig.pivot);
	const choice = await sharedFit(
		lined.record.manifest,
		cap(lined),
		target.record.manifest,
		loader(target, lined)
	);
	expect(choice.fit).toBe('copy');
	expect([...choice.cells].sort()).toEqual(['default/east/0', 'default/west/0']);
	// The source as read is left alone.
	expect(source.record.manifest.rig.cell.w).toBe(92);
});

test('a character whose shirt and shorts got their marks is still the body in its ZIP', async () => {
	const body = figure(92, 100, 40);
	for (let i = 36 * 92 * 4; i < 64 * 92 * 4; i += 4)
		if (body.data[i + 3]) body.data.set([109, 125, 135, 255], i);
	const target = await side(await characterZip(body)),
		source = await side(await equipmentZip(body));
	const { changed } = await splitBase({
		manifest: target.record.manifest,
		images: target.images as Map<Sha256, Img>
	});
	expect(changed).toBeGreaterThan(0);
	expect(await sameBodyOnFrame(target, source)).toBeDefined();
});

test('a body one pixel apart, another direction layout or the same frame size is offered as it is', async () => {
	const body = figure(92, 100, 40);
	const target = await side(await characterZip(body));
	// One pixel of one standing view differs.
	const touched = figure(92, 100, 40);
	touched.data.set([1, 2, 3, 255], (30 * 92 + 41) * 4);
	const near = await side(await equipmentZip(touched));
	expect(await sameBodyOnFrame(target, near)).toBeUndefined();
	// Another body further across the frame.
	const moved = await side(await equipmentZip(figure(92, 100, 30)));
	expect(await sameBodyOnFrame(target, moved)).toBeUndefined();
	// Same frame size: nothing to line up.
	const source = await side(await equipmentZip(body));
	expect(await sameBodyOnFrame(source, source)).toBeUndefined();
	// A body standing on another pivot.
	const pivot = structuredClone(source.record.manifest);
	pivot.rig.pivot = { ...pivot.rig.pivot, y: pivot.rig.pivot.y - 1 };
	expect(
		await sameBodyOnFrame(target, { record: { manifest: pivot }, images: source.images })
	).toBeUndefined();
	// Another direction layout.
	const west = structuredClone(source.record.manifest);
	west.rig.directions = west.rig.directions.filter((d) => d.id !== 'west');
	expect(
		await sameBodyOnFrame(target, { record: { manifest: west }, images: source.images })
	).toBeUndefined();
});

test('the larger character lines up onto a smaller frame when no art would be cut, and not when it would', async () => {
	const body = figure(92, 100, 40);
	const equipment = await equipmentZip(body);
	// This character took only Idle (92 px); the ZIP is the whole character with its equipment (96 px).
	const small = await side(await characterZip(body), idle, [idle]);
	const whole = (castTop?: number) =>
		characterZip(body, { castTop }).then((bytes) =>
			side(bytes, idle, 'all', async () => new Map([[idle, equipment]]))
		);
	const big = await whole();
	expect([small.record.manifest.rig.cell.w, big.record.manifest.rig.cell.w]).toEqual([92, 96]);
	const shrunk = (await sameBodyOnFrame(small, big))!;
	expect(shrunk.record.manifest.rig.cell).toEqual({ w: 92, h: 92 });
	expect(
		(
			await sharedFit(
				shrunk.record.manifest,
				cap(shrunk),
				small.record.manifest,
				loader(small, shrunk)
			)
		).fit
	).toBe('copy');
	// A cast drawn to the top edge of its 96 px frame would lose its top rows: offered as it is.
	expect(await sameBodyOnFrame(small, await whole(0))).toBeUndefined();
});

test('the same pixels seen by another camera are another drawing', async () => {
	const body = figure(92, 100, 40);
	const target = await side(await characterZip(body, { view: 'low top-down' }));
	const source = await side(await equipmentZip(body));
	expect(source.record.manifest.rig.view).toBe('side');
	expect(await sameBodyOnFrame(target, source)).toBeUndefined();
});
