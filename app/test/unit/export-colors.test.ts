import { expect, test } from 'vitest';
import { makeImg } from '../../src/lib/image/png.ts';
import { decodePngBytes } from '../../src/lib/image/pngraw.ts';
import { cellHash } from '../../src/lib/rig/rig.ts';
import { composeCell, bakedFrame, over } from '../../src/lib/compose/compose.ts';
import { recolor } from '../../src/lib/dress/dress.ts';
import { exportFiles } from '../../src/lib/export/export.ts';
import { readAseprite } from '../../src/lib/export/aseprite.ts';
import { readCharacterZip } from '../../src/lib/store/import.ts';
import { zip } from '../../src/lib/store/zip.ts';
import type { Manifest, Project } from '../../src/lib/store/manifest.ts';
import { expectBytes } from './pixels.ts';
import { flipH, sheetFacing } from '../../src/lib/runtime/paperdoll.js';
import { CURRENT_FORMAT } from '../../src/lib/store/manifest.ts';

async function source(): Promise<Project> {
	const images: Project['images'] = new Map(),
		hash = `sha256:${'0'.repeat(64)}` as const;
	const rows = [
		['base', 'body', '#112233', 20, 55],
		['hair', 'hair', '#443322', 5, 18],
		['hat', 'head', '#223344', 4, 10]
	] as const;
	const items = await Promise.all(
		rows.map(async ([id, slot, color, top, bottom], i) => {
			const im = makeImg(64, 64),
				rgb = color.match(/[0-9a-f]{2}/g)!.map((x) => parseInt(x, 16));
			for (let y = top; y < bottom; y++)
				for (let x = 20; x < 35; x++) im.data.set([...rgb, 255], (y * 64 + x) * 4);
			const h = await cellHash(im);
			images.set(h, im);
			return {
				id,
				name: id,
				slot,
				status: 'accepted' as const,
				mirror: 'flip' as const,
				materials: [`${id}_tone`],
				prompt: id,
				provenance: [],
				baseHash: hash,
				layers: [
					{
						id: 'main' as const,
						role: 'fg' as const,
						z: [10, 110, 130][i],
						cells: { idle: { south: [h], east: [h] } }
					}
				]
			};
		})
	);
	return {
		images,
		manifest: {
			format: CURRENT_FORMAT,
			app: 'PixelDoll',
			name: 'Colored',
			rig: {
				cell: { w: 64, h: 64 },
				pivot: { x: 32, y: 60 },
				baseItem: 'base',
				baseHash: hash,
				directions: [{ id: 'south' }, { id: 'east' }, { id: 'west', mirrorOf: 'east' }],
				animations: [{ id: 'idle', cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] }]
			},
			slots: [
				{ id: 'body', z: 10, class: 'base' },
				{ id: 'hair', z: 110, class: 'worn' },
				{ id: 'head', z: 130, class: 'rigid', clips: ['hair'] }
			],
			items,
			materials: rows.map(([id, , color]) => ({
				id: `${id}_tone`,
				owner: id,
				label: id,
				ramp: [color],
				variants: { gold: ['#aabbcc'], rose: ['#cc1122'] }
			})),
			presets: ['gold', 'rose'].map((id) => ({
				id,
				name: id,
				items: { body: 'base', hair: 'hair', head: 'hat' },
				variants: { base_tone: id, hair_tone: id, hat_tone: id }
			}))
		}
	};
}

test('all engine exports preserve body and equipment palettes, tuck masks, mirrored pixels and editable source', async () => {
	const p = await source(),
		before = structuredClone(p.manifest);
	const exported = await exportFiles(p, {
		engines: ['generic', 'godot', 'unity', 'phaser', 'aseprite'],
		baked: true,
		includeEditable: true
	});
	expect(exported.errors).toEqual([]);
	expect(p.manifest).toEqual(before);
	const files = new Map(exported.entries.map((e) => [e.name, e.data])),
		text = new TextDecoder();
	const m = JSON.parse(text.decode(files.get('manifest.json'))) as Manifest;
	for (const preset of p.manifest.presets)
		for (const dir of ['south', 'east', 'west'] as const) {
			const expected = composeCell(
				recolor(p, preset.variants),
				preset.items,
				'idle',
				dir,
				0,
				bakedFrame(p.manifest)
			);
			const baked = await decodePngBytes(files.get(`sprites/outfits/${preset.id}/idle.png`)!);
			const { row, flipX } = sheetFacing(m, dir);
			const cell = {
				w: 64,
				h: 64,
				data: baked.data.slice(row * 64 * 64 * 4, (row + 1) * 64 * 64 * 4)
			};
			expectBytes((flipX ? flipH(cell) : cell).data, expected.data, dir);
		}
	const overlay = m.items.find((it) => it.id === m.presets[0].items.base)!;
	expect(overlay.slot).toBe('base');
	expect(m.items.filter((it) => it.slot === 'base')).toHaveLength(1);
	expect(text.decode(files.get(`godot/${overlay.id}_main.tres`))).toContain(
		overlay.layers[0].sheets!.idle
	);
	const unity = JSON.parse(text.decode(files.get('unity/pixeldoll_unity.json')));
	expect(unity.preset).toContainEqual({ slot: 'base', item: overlay.id });
	expect(unity.items.find((it: { id: string }) => it.id === overlay.id)).toBeTruthy();
	const layer = overlay.layers[0];
	expect(layer.pivot).toEqual({ x: 32, y: 60 });
	expect(layer.cell).toEqual({ w: 64, h: 64 });
	// South, east and west, with west stored once as east's row.
	expect(m.export?.rows).toEqual(['south', 'east']);
	expect(await decodePngBytes(files.get(layer.sheets!.idle)!)).toMatchObject({
		w: 64,
		h: 128
	});
	expect(files.has('phaser/PaperdollContainer.js')).toBe(true);
	expect([...files.keys()].filter((name) => /^phaser\/.*\.json$/.test(name))).toEqual([]);
	const ase = await readAseprite(files.get('aseprite/Colored.aseprite')!);
	expect(ase.layers.find((l) => l.name === 'base.base')!.visible).toBe(true);
	// Aseprite keeps a real frame for every view, the mirrored west included.
	for (const dir of ['south', 'west'] as const) {
		const tag = ase.tags.find((t) => t.name === `idle_${dir}`)!;
		const flat = makeImg(ase.w, ase.h);
		for (const cel of [...ase.frames[tag.from].cels].sort(
			(a, b) => a.layer + a.z - (b.layer + b.z)
		))
			if (ase.layers[cel.layer].visible && cel.img) over(flat, cel.img, cel.x, cel.y);
		expect(flat, dir).toEqual(
			composeCell(
				recolor(p, p.manifest.presets[0].variants),
				p.manifest.presets[0].items,
				'idle',
				dir,
				0
			)
		);
	}
	expect((await readCharacterZip(await zip(exported.entries))).project.manifest).toEqual(before);
	const again = await exportFiles(p, { engines: ['generic'], baked: false });
	const m2 = JSON.parse(
		text.decode(again.entries.find((e) => e.name === 'manifest.json')!.data)
	) as Manifest;
	expect(m2.items.map((it) => it.id)).toEqual(m.items.map((it) => it.id));
});
