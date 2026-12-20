import { expect, test, vi } from 'vitest';
import { bakedFrame, composeCell } from '../../src/lib/compose/compose.ts';
import { gearTargets } from '../../src/studio/experience/gearTargets.ts';
import { GearFeedback } from '../../src/studio/experience/gearFeedback.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { cellHash } from '../../src/lib/rig/rig.ts';
import type { DirectionName, Item, Project } from '../../src/lib/store/manifest.ts';
import { CURRENT_FORMAT } from '../../src/lib/store/manifest.ts';

// The picker uses sprite coordinates relative to the same pivot as the compositor.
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

test('a picker closing after the first paint keeps the new item marked, without reviving an old choice', () => {
	const marks = new GearFeedback();
	const outfit = { head: 'hat', back: 'cape' };
	const frame = (changed = false, pointing?: string) =>
		marks.target(performance.now(), 'hero', outfit, changed, pointing);
	marks.inspect('head', true);
	expect(frame(false, 'back')).toBe('head');
	marks.change('hero', 'head', 'hat');
	expect(frame(true)).toBe('head');
	marks.inspect('');
	expect(frame()).toBe('head');
	expect(frame(false, 'back')).toBe('back');
	expect(frame()).toBeUndefined();
	marks.change('another', 'head', 'hat');
	expect(frame(true)).toBeUndefined();
	marks.change('hero', 'head', 'helmet');
	expect(frame(true)).toBeUndefined();
	marks.tap('back');
	expect(frame(true)).toBeUndefined();
});

test('direct hits follow the rendered gear, including padded cells and mirrors, through the base body', async () => {
	const p = await project(),
		items = p.manifest.presets[0].items,
		pose = { project: p, items, cell: 0 };
	for (const dir of ['east', 'west'] as const) {
		const targets = gearTargets('idle', dir);
		const at = (x: number, y: number) =>
			targets.at(pose, (dir === 'east' ? x : 63 - x) - 32 + 0.5, y - 60 + 0.5, 0)?.id;
		expect(at(10, 10)).toBeUndefined();
		expect(at(11, 10)).toBe('shirt');
		expect(at(12, 10)).toBe('shirt');
		expect(at(13, 10)).toBeUndefined();
		expect(at(30, 20)).toBe('sword');
		// Every gear pixel is painted, and every painted pixel belongs to gear or the base.
		const frame = bakedFrame(p.manifest),
			image = composeCell(p, items, 'idle', dir, 0, frame),
			body = composeCell(p, {}, 'idle', dir, 0, frame);
		for (let i = 0; i < frame.w * frame.h; i++) {
			const gear = targets.at(
				pose,
				(i % frame.w) - frame.x + 0.5,
				Math.floor(i / frame.w) - frame.y + 0.5,
				0
			);
			if (!!image.data[4 * i + 3] !== (!!gear || !!body.data[4 * i + 3]))
				throw Error('Mismatched coverage at ' + i);
		}
	}
	const shirt = p.manifest.items[1];
	shirt.layers[0].z = 0;
	const targets = gearTargets('idle', 'east');
	expect(targets.at(pose, 11 - 32, 10 - 60, 0)?.id).toBe('shirt');
});

test('tucked pixels cannot be picked even through the body, and measuring never rebuilds their masks', async () => {
	const p = await project(),
		items = p.manifest.presets[0].items,
		pose = { project: p, items, cell: 0 };
	const shirt = p.manifest.items[1];
	// Tuck the shirt under the sword. Its pixels lie above the blade, so the brim cuts them both.
	p.manifest.slots[2].clips = ['torso'];
	const read = vi.spyOn(p.images, 'get');
	const pick = gearTargets('idle', 'west');
	const box = pick.bounds(pose, shirt.slot);
	expect(box).toEqual({ l: 19, t: -50, r: 21, b: -49 });
	expect(read).not.toHaveBeenCalledWith(p.manifest.items[2].layers[0].cells!.idle.east![0]);
	expect(pick.at(pose, 20.5, -49.5, 1, true)).toBeNull();
	expect(pick.at(pose, 1.5, -39.5, 0)).toBe(p.manifest.items[2]);
});

test('a cape cut out behind the torso is reachable through the body, never across empty space or front gear', async () => {
	const p = await project();
	const cape = makeImg(64, 64);
	for (const x of [3, 19]) cape.data[(10 * 64 + x) * 4 + 3] = 255;
	const hash = await cellHash(cape);
	p.images.set(hash, cape);
	p.manifest.slots.push({ id: 'back', class: 'worn', z: 0 });
	p.manifest.items.push({
		...p.manifest.items[1],
		id: 'cape',
		slot: 'back',
		layers: [{ id: 'main', role: 'bg', z: 0, cells: { idle: { east: [hash] } } }]
	});
	const pose = { project: p, items: { ...p.manifest.presets[0].items, back: 'cape' }, cell: 0 };
	const pick = gearTargets('idle', 'east');
	const at = (x: number, painted: boolean) => pick.at(pose, x - 32, 10 - 60, 0, painted)?.id;
	expect(at(10, true)).toBe('cape');
	expect(at(11, true)).toBe('shirt');
	expect(at(8, false)).toBeUndefined();
	expect(at(23, true)).toBeUndefined();
	expect(pick.at(pose, 10.5 - 32, 10.5 - 60, 1, true)?.id).toBe('shirt');
	// The same cape can be split into a front and a rear layer.
	const split = p.manifest.items.at(-1)!;
	for (const [i, x] of [3, 19].entries()) {
		const side = makeImg(64, 64);
		side.data[(10 * 64 + x) * 4 + 3] = 255;
		const h = await cellHash(side);
		p.images.set(h, side);
		const role = i ? 'fg' : 'bg';
		split.layers[i] = { id: role, role, z: i * 20, cells: { idle: { east: [h] } } };
	}
	expect(gearTargets('idle', 'east').at(pose, 10 - 32, 10 - 60, 0, true)?.id).toBe('cape');
});

test('nearest painted edge wins a miss, with front gear first on ties and direct hits ahead of proximity', async () => {
	const p = await project(),
		items = p.manifest.presets[0].items,
		pose = { project: p, items, cell: 0 };
	const targets = gearTargets('idle', 'east');
	const near = (x: number, y: number, reach: number) => targets.at(pose, x - 32, y - 60, reach)?.id;
	expect(near(14.5, 10.5, 1)).toBeUndefined();
	expect(near(14.5, 10.5, 2)).toBe('shirt');
	expect(near(14.5, 10.5, 1.5)).toBe('shirt');
	expect(near(30.5, 22.5, 1.5)).toBe('sword');
	expect(near(30.5, 22.5, 2)).toBe('sword');
	expect(near(10.5, 10.5, 1)).toBe('shirt');
	expect(near(12, 10, 30)).toBe('shirt');
	// Add front pixels above and beside the shirt.
	const blade = p.images.get(p.manifest.items[2].layers[0].cells!.idle.east![0]!)!;
	for (const x of [11, 16]) blade.data[((10 + 16) * blade.w + x + 16) * 4 + 3] = 255;
	expect(near(11, 10, 1)).toBe('sword');
	expect(near(14.5, 10.5, 2)).toBe('sword');
	expect(near(12, 10, 2)).toBe('shirt');
});

test('only a marked item reads its other played cells, once per facing, without turning the gap into a target', async () => {
	const p = await project(),
		items = p.manifest.presets[0].items,
		pose = { project: p, items, cell: 0 };
	const blade = p.manifest.items[2],
		row = blade.layers[0].cells!.idle.east!;
	const shifted = makeImg(96, 96);
	shifted.data[(46 * 96 + 60) * 4 + 3] = 255;
	const hash = await cellHash(shifted);
	p.images.set(hash, shifted);
	row.push(hash, null);
	const read = vi.spyOn(p.images, 'get');
	const frames = [0, 1, 1].map((cell) => ({ cell, ms: 100 }));
	const pick = gearTargets('idle', 'west', {
		clip: 'idle',
		direction: 'west',
		frames,
		duration: 300
	});
	expect(read).not.toHaveBeenCalled();
	expect(pick.at(pose, 1.5, -39.5, 0)?.id).toBe('sword');
	expect(read).not.toHaveBeenCalledWith(hash);
	expect(read).not.toHaveBeenCalledWith(p.manifest.items[0].layers[0].cells!.idle.east![0]);
	read.mockClear();
	expect(pick.at(pose, -5, -34, 1)).toBeNull();
	expect(read).not.toHaveBeenCalled();
	const box = pick.bounds(pose, blade.slot);
	expect(box).toEqual({ l: -13, t: -40, r: 2, b: -29 });
	expect(read.mock.calls.map(([key]) => key)).toEqual([row[0], hash]);
	read.mockClear();
	expect(pick.bounds({ ...pose, cell: 1 }, blade.slot)).toBe(box);
	expect(read).not.toHaveBeenCalled();
	expect(pick.at({ ...pose, cell: 1 }, -12.5, -29.5, 0)).toBe(blade);
});
