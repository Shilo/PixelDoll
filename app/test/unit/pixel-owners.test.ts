import { expect, test } from 'vitest';
import { bakedFrame, composeCell, ownerNear, pixelOwners } from '../../src/lib/compose/compose.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { cellHash } from '../../src/lib/rig/rig.ts';
import type { DirectionName, Item, Project } from '../../src/lib/store/manifest.ts';
import { CURRENT_FORMAT } from '../../src/lib/store/manifest.ts';

// Selecting an item from the drawing (WorldStage) asks which layer shows a pixel of the composed hero.
async function project(): Promise<Project> {
	const dot = (w: number, points: [number, number][]) => {
		const im = makeImg(w, w);
		for (const [x, y] of points) im.data.set([90, 60, 30, 255], (y * w + x) * 4);
		return im;
	};
	const body = dot(64, [
			[10, 10],
			[11, 10]
		]),
		shirt = dot(64, [
			[11, 10],
			[12, 10]
		]),
		// A held item's oversize cell pads 16 px around the rig cell: its (46, 36) is the rig cell's (30, 20).
		sword = dot(96, [[46, 36]]);
	const [b, s, w] = await Promise.all([body, shirt, sword].map(cellHash));
	const baseHash = `sha256:${'0'.repeat(64)}` as const;
	const item = (
		id: string,
		slot: string,
		z: number,
		cells: Item['layers'][0]['cells'],
		extra = {}
	) =>
		({
			id,
			name: id,
			slot,
			status: 'accepted',
			baseHash,
			mirror: 'flip',
			materials: [],
			provenance: [],
			prompt: '',
			layers: [{ id: 'main', role: 'fg', z, cells, ...extra }]
		}) satisfies Item;
	const east = (hash: typeof b) => ({ idle: { east: [hash] } });
	return {
		images: new Map([
			[b, body],
			[s, shirt],
			[w, sword]
		]),
		manifest: {
			name: 'Owners',
			app: 'test',
			format: CURRENT_FORMAT,
			rig: {
				baseItem: 'base',
				baseHash,
				cell: { w: 64, h: 64 },
				pivot: { x: 32, y: 60 },
				directions: [{ id: 'east' }, { id: 'west', mirrorOf: 'east' }],
				animations: [{ id: 'idle', cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] }]
			},
			slots: [
				{ id: 'body', class: 'base', z: 10 },
				{ id: 'torso', class: 'worn', z: 50 },
				{ id: 'main_hand', class: 'held', z: 140 }
			],
			items: [
				item('base', 'body', 10, east(b)),
				item('shirt', 'torso', 50, east(s)),
				item('sword', 'main_hand', 140, east(w), {
					cell: { w: 96, h: 96 },
					pivot: { x: 48, y: 76 }
				})
			],
			materials: [],
			presets: [
				{
					id: 'default',
					name: 'Default',
					items: { body: 'base', torso: 'shirt', main_hand: 'sword' },
					variants: {}
				}
			]
		}
	} as unknown as Project;
}

test('the topmost drawn layer owns each pixel, the body owns none, and mirrored views follow their source', async () => {
	const p = await project();
	const items = p.manifest.presets[0].items,
		frame = bakedFrame(p.manifest);
	const ownerAt = (dir: DirectionName, x: number, y: number) => {
		const owners = pixelOwners(p, items, 'idle', dir, 0, frame);
		// Rig-cell coordinates, placed in the baked frame the way composeCell places them.
		const i = owners.at[(y + frame.y - 60) * owners.w + x + frame.x - 32];
		return i < 0 ? 'none' : (owners.items[i]?.id ?? 'body');
	};
	expect(ownerAt('east', 10, 10)).toBe('body');
	expect(ownerAt('east', 11, 10)).toBe('shirt');
	expect(ownerAt('east', 12, 10)).toBe('shirt');
	expect(ownerAt('east', 13, 10)).toBe('none');
	expect(ownerAt('east', 30, 20)).toBe('sword');
	expect(ownerAt('west', 63 - 12, 10)).toBe('shirt');
	expect(ownerAt('west', 63 - 10, 10)).toBe('body');
	expect(ownerAt('west', 63 - 30, 20)).toBe('sword');
	// Every owned pixel is a drawn pixel of the composed image, and the other way round.
	const image = composeCell(p, items, 'idle', 'east', 0, frame),
		owners = pixelOwners(p, items, 'idle', 'east', 0, frame);
	expect(owners.at.every((owner, i) => owner < 0 === !image.data[i * 4 + 3])).toBe(true);
});

test('a touch on empty space takes the nearest item within reach, but a press on the body keeps the body', async () => {
	const p = await project();
	const frame = bakedFrame(p.manifest),
		owners = pixelOwners(p, p.manifest.presets[0].items, 'idle', 'east', 0, frame);
	const near = (x: number, y: number, reach: number) =>
		ownerNear(owners, x + frame.x - 32, y + frame.y - 60, reach)?.id ?? 'none';
	// The shirt's last pixel is (12, 10): two pixels right of it is empty.
	expect(near(14, 10, 1)).toBe('none');
	expect(near(14, 10, 2)).toBe('shirt');
	// Equally close to nothing but the sword below: (30, 20) is the sword's only pixel.
	expect(near(30, 22, 2)).toBe('sword');
	// The body's own pixel selects nothing, however close an item is.
	expect(near(10, 10, 5)).toBe('none');
});
