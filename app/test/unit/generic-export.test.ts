import { expect, test } from 'vitest';
import { bakedFrame, cellImg, composeCell } from '../../src/lib/compose/compose.ts';
import { flipH, sheetFacing } from '../../src/lib/runtime/paperdoll.js';
import { recolor } from '../../src/lib/dress/dress.ts';
import { exportFiles, exportZip } from '../../src/lib/export/export.ts';
import { exportManifest, validate } from '../../src/lib/export/generic.ts';
import { projectExportIdentity } from '../../src/lib/export/identity.ts';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import { decodePngBytes } from '../../src/lib/image/pngraw.ts';
import { cellHash } from '../../src/lib/rig/rig.ts';
import { projectEntries, readCharacterZip } from '../../src/lib/store/import.ts';
import type { Item, Manifest, Project } from '../../src/lib/store/manifest.ts';
import { zip } from '../../src/lib/store/zip.ts';
import { expectPixels } from './pixels.ts';
import { CURRENT_FORMAT } from '../../src/lib/store/manifest.ts';

const hash = `sha256:${'0'.repeat(64)}` as const;
const options = {
	engines: ['generic'] as const,
	baked: true,
	exportedAt: '2026-10-23T00:00:00.000Z'
};
const opts = () => ({ ...options, engines: [...options.engines] });
const crop = (im: Img, x: number, y: number, w: number, h: number): Img => {
	const out = makeImg(w, h);
	for (let row = 0; row < h; row++)
		out.data.set(
			im.data.subarray(((y + row) * im.w + x) * 4, ((y + row) * im.w + x + w) * 4),
			row * w * 4
		);
	return out;
};

async function fixture(): Promise<Project> {
	const body = makeImg(64, 64),
		second = makeImg(64, 64),
		sword = makeImg(96, 96);
	body.data.set([100, 100, 100, 255], (10 * 64 + 10) * 4);
	second.data.set([100, 100, 100, 255], (11 * 64 + 11) * 4);
	// One pixel outside the body cell and one pixel over it, so a clipped/misaligned bake fails.
	sword.data.set([128, 128, 128, 255], 0);
	sword.data.set([128, 128, 128, 255], (26 * 96 + 26) * 4);
	const b = await cellHash(body),
		b2 = await cellHash(second),
		sw = await cellHash(sword);
	return {
		images: new Map([
			[b, body],
			[b2, second],
			[sw, sword]
		]),
		manifest: {
			name: 'Export contract',
			app: 'test',
			format: CURRENT_FORMAT,
			rig: {
				baseItem: 'base',
				baseHash: hash,
				cell: { w: 64, h: 64 },
				pivot: { x: 32, y: 60 },
				directions: [{ id: 'south' }, { id: 'east' }, { id: 'west', mirrorOf: 'east' }],
				animations: [
					{
						id: 'walk',
						cells: 2,
						loop: false,
						frames: [
							{ cell: 1, ms: 80 },
							{ cell: 0, ms: 180 },
							{ cell: 1, ms: 100 }
						]
					},
					{
						id: 'strike',
						cells: 2,
						loop: true,
						frames: [
							{ cell: 0, ms: 200 },
							{ cell: 1, ms: 100 }
						]
					}
				]
			},
			slots: [
				{ id: 'body', z: 10, class: 'base' },
				{ id: 'main_hand', z: 20, class: 'held' }
			],
			items: [
				{
					id: 'base',
					name: 'Body',
					slot: 'body',
					status: 'accepted',
					baseHash: hash,
					mirror: 'flip',
					materials: ['skin'],
					provenance: [],
					prompt: '',
					layers: [
						{
							id: 'main',
							role: 'fg',
							z: 10,
							cells: { walk: { south: [b, null], east: [b2, b] }, strike: { south: [b, null] } }
						}
					]
				},
				{
					id: 'sword',
					name: 'Sword',
					slot: 'main_hand',
					status: 'accepted',
					baseHash: hash,
					mirror: 'flip',
					materials: ['metal'],
					provenance: [],
					prompt: '',
					layers: [
						{
							id: 'main',
							role: 'fg',
							z: 20,
							cell: { w: 96, h: 96 },
							pivot: { x: 48, y: 76 },
							cells: { walk: { south: [sw, null], east: [sw, sw] } }
						}
					]
				}
			],
			materials: [
				{
					id: 'skin',
					owner: 'base',
					label: 'Skin',
					ramp: ['#646464'],
					defaultVariant: 'azure',
					variants: {}
				},
				{
					id: 'metal',
					owner: 'sword',
					label: 'Metal',
					ramp: ['#808080'],
					linkTo: 'skin',
					variants: {}
				}
			],
			presets: [
				{ id: 'default', name: 'Default', items: { main_hand: 'sword' }, variants: {} },
				{
					id: 'red',
					name: 'Red',
					items: { main_hand: 'sword' },
					variants: { skin: 'tint:#ff0000' }
				}
			]
		}
	};
}

test('public export materializes procedural defaults, linked defaults and every preset without changing the source', async () => {
	const p = await fixture(),
		before = structuredClone(p.manifest);
	const { manifest: m } = exportManifest(projectExportIdentity(p), opts());
	for (const mat of m.materials) {
		expect(mat.variants.azure).toHaveLength(1);
		expect(mat.variants['tint:#ff0000']).toHaveLength(1);
	}
	expect(m.items[1].layers[0].sourceSheets?.walk).toBe('layers/sword/walk.source.png');
	expect(p.manifest).toEqual(before);
	const result = await exportFiles(p, opts());
	expect(result.errors).toEqual([]);
	const files = new Map(result.entries.map((e) => [e.name, e.data]));
	for (const item of m.items)
		for (const layer of item.layers)
			for (const clip of m.rig.animations) {
				expect(layer.sheets?.[clip.id]).toBe(`layers/${item.id}/${clip.id}.png`);
				expect(layer.sourceSheets?.[clip.id]).toBe(`layers/${item.id}/${clip.id}.source.png`);
				expect(files.has(layer.sheets![clip.id])).toBe(true);
				expect(files.has(layer.sourceSheets![clip.id])).toBe(true);
			}
	for (const item of m.items) {
		const l = item.layers[0],
			src = p.manifest.items.find(
				(it) => it.id === (item.id === m.rig.baseItem ? p.manifest.rig.baseItem : item.id)
			)!.layers[0];
		const canonical = await decodePngBytes(files.get(l.sheets!.walk)!);
		const source = await decodePngBytes(files.get(l.sourceSheets!.walk)!);
		const w = l.cell!.w,
			h = l.cell!.h;
		expectPixels(
			crop(canonical, 0, 0, w, h),
			cellImg(recolor(p, {}), src, 'walk', 'south', 0),
			item.id
		);
		expectPixels(crop(source, 0, 0, w, h), cellImg(p, src, 'walk', 'south', 0), item.id);
	}
});

test('manifest.json stays small and readable, and leaves how the art was made to the editable copy', async () => {
	const p = await fixture();
	const cells = Object.fromEntries(
		Array.from({ length: 200 }, (_, i) => [`walk/south/${i}`, { route: 'posed' as const }])
	);
	const item = p.manifest.items.find(({ id }) => id !== p.manifest.rig.baseItem)!;
	item.provenance = [
		{
			endpoint: '/animate-with-skeleton-v3',
			params: { description: 'a private prompt' },
			seed: 1,
			requestHash: hash,
			jobId: 'job-1',
			createdAt: options.exportedAt,
			produced: []
		}
	];
	item.qa = { cells, clips: {}, rerolls: 0, status: 'pass' } as unknown as Item['qa'];
	item.baseCut = { walk: { south: [Array.from({ length: 300 }, (_, i) => i), null] } };
	const files = new Map(
		(await exportFiles(p, opts())).entries.map(({ name, data }) => [
			name,
			new TextDecoder().decode(data)
		])
	);
	const text = files.get('manifest.json')!;
	const m = JSON.parse(text) as Manifest;
	expect(text).not.toMatch(/job-1|"qa"/);
	expect(m.items.map(({ provenance }) => provenance)).toEqual(m.items.map(() => []));
	const exported = m.items.find(({ name }) => name === item.name)!;
	expect(exported.baseCut!.walk.south![0]).toHaveLength(300);
	// The cut's 300 numbers keep to one line; the structure around them still reads as one entry a line.
	const lines = text.split('\n');
	expect(lines.filter((line) => line.includes('298,299'))).toHaveLength(1);
	expect(lines).toContain(`  "name": ${JSON.stringify(m.name)},`);
});

test('encoded strips and oversized baked sheets match the compositor, including mirrored rows and preset palettes', async () => {
	const p = await fixture(),
		result = await exportFiles(p, { ...opts(), directionStrips: true });
	expect(result.errors).toEqual([]);
	const files = new Map(result.entries.map((e) => [e.name, e.data]));
	const m = JSON.parse(new TextDecoder().decode(files.get('manifest.json'))) as Manifest;
	expect(m.export?.bakedCell).toEqual({ w: 96, h: 96 });
	expect(m.export?.bakedPivot).toEqual({ x: 48, y: 76 });
	for (const pr of p.manifest.presets)
		for (const a of m.rig.animations) {
			const baked = await decodePngBytes(files.get(`outfits/${pr.id}/${a.id}.png`)!);
			for (const d of m.rig.directions)
				for (let c = 0; c < a.cells; c++) {
					// A compact export draws a mirrored view from its source's row, flipped.
					const { row, flipX } = sheetFacing(m, d.id);
					const cell = crop(baked, c * 96, row * 96, 96, 96);
					expectPixels(
						flipX ? flipH(cell) : cell,
						composeCell(recolor(p, pr.variants), pr.items, a.id, d.id, c, bakedFrame(m)),
						`${pr.id}/${a.id}/${d.id}/${c}`
					);
				}
		}
	const strips = [...files.keys()].filter(
		(path) => path.startsWith('strips/') && path.endsWith('.png')
	);
	expect(strips).toEqual(
		expect.arrayContaining([
			expect.stringMatching(/^strips\/sword\/export_contract_sword_walk_west_ed26_strip2\.png$/)
		])
	);
	expect(strips).not.toEqual(
		expect.arrayContaining([
			expect.stringMatching(/^strips\/sword\/export_contract_sword_strike_south_ed26_strip2\.png$/)
		])
	);
	expect(strips).not.toEqual(
		expect.arrayContaining([
			expect.stringMatching(/^strips\/base\/export_contract_base_strike_east_ed26_strip2\.png$/)
		])
	);
	const west = await decodePngBytes(
		files.get(
			strips.find((path) =>
				/^strips\/sword\/export_contract_sword_walk_west_ed26_strip2\.png$/.test(path)
			)!
		)!
	);
	const expected = cellImg(recolor(p, {}), p.manifest.items[1].layers[0], 'walk', 'west', 0)!;
	expectPixels(crop(west, 0, 0, 96, 96), expected);
	expect(m.rig.animations[0].frames).toEqual(p.manifest.rig.animations[0].frames);
	expect(new TextDecoder().decode(files.get('AGENTS.md'))).toContain('Keep repeated entries');
});

test('opt-in source in a PNG + JSON ZIP round-trips with exact outfit pixels', async () => {
	const p = await fixture();
	const result = await exportZip(p, { ...opts(), baked: false, includeEditable: true });
	expect(result.errors).toEqual([]);
	const sourcePaths = result.entries
		.filter(({ name }) => name.startsWith('.pixeldoll/'))
		.map(({ name }) => name);
	expect(sourcePaths.sort()).toEqual([
		...[...p.images.keys()].map((hash) => `.pixeldoll/cells/${hash.slice(7)}.png`).sort(),
		'.pixeldoll/project.json'
	]);
	const restored = (await readCharacterZip(result.zip!)).project;
	for (const pr of p.manifest.presets)
		for (const dir of p.manifest.rig.directions)
			for (let c = 0; c < 2; c++) {
				expectPixels(
					composeCell(
						recolor(restored, pr.variants),
						pr.items,
						'walk',
						dir.id,
						c,
						bakedFrame(p.manifest)
					),
					composeCell(recolor(p, pr.variants), pr.items, 'walk', dir.id, c, bakedFrame(p.manifest)),
					`${pr.id}/${dir.id}/${c}`
				);
			}
});

test('stale exclusion preserves linked outfit palettes while removing dangling owners and worn stale items', async () => {
	const p = await fixture();
	const stale = structuredClone(p.manifest.items[1]);
	stale.id = 'old';
	stale.materials = ['old_palette'];
	stale.baseHash = `sha256:${'1'.repeat(64)}`;
	p.manifest.items.push(stale);
	p.manifest.materials.push({
		id: 'old_palette',
		owner: 'old',
		label: 'Old',
		ramp: ['#909090'],
		variants: {},
		defaultVariant: 'azure'
	});
	p.manifest.materials[1].linkTo = 'old_palette';
	p.manifest.presets[0].items.main_hand = 'old';
	p.manifest.presets[1].variants = { old_palette: 'tint:#ff0000' };
	const result = await exportFiles(p, opts());
	expect(result.errors).toEqual([]);
	expect(result.warnings).toContain(
		`${stale.name}: Left out because it no longer matches the body.`
	);
	const files = new Map(result.entries.map((e) => [e.name, e.data]));
	const m = JSON.parse(new TextDecoder().decode(files.get('manifest.json'))) as Manifest;
	expect(m.items.map((it) => it.id)).toEqual(['base', 'sword']);
	expect(m.materials.map((mat) => mat.id)).toEqual(['base_1', 'sword_1']);
	expect(m.materials[1].linkTo).toBeUndefined();
	expect(m.materials[1].defaultVariant).toBe('azure');
	expect(m.presets[1].variants.sword_1).toBe('tint:#ff0000');
	expect(m.presets[0].items.main_hand).toBeNull();
	for (const [i, pr] of m.presets.entries()) {
		const expected = composeCell(
			recolor(
				{
					...p,
					manifest: { ...p.manifest, items: p.manifest.items.filter((it) => it.id !== 'old') }
				},
				p.manifest.presets[i].variants
			),
			pr.items,
			'walk',
			'south',
			0,
			bakedFrame(m)
		);
		expectPixels(
			crop(await decodePngBytes(files.get(`outfits/${pr.id}/walk.png`)!), 0, 0, 96, 96),
			expected,
			pr.id
		);
	}
});

test('export refuses fractional indices, stale or invisible bodies, duplicate output paths and unsafe paths', async () => {
	const fractional = await fixture();
	fractional.manifest.rig.animations[0].frames[0].cell = 0.5;
	fractional.manifest.rig.animations[1].cells = 1.5;
	expect(validate(fractional).filter((e) => e.includes('integer'))).toHaveLength(2);
	const stale = await fixture();
	stale.manifest.items[0].baseHash = `sha256:${'1'.repeat(64)}`;
	expect((await exportFiles(stale, opts())).errors.join()).toContain('base body is stale');
	const invisible = await fixture();
	invisible.manifest.items[0].layers[0].cells = {};
	expect((await exportFiles(invisible, opts())).errors.join()).toContain('no visible');
	const duplicate = await fixture();
	duplicate.manifest.presets[1].id = duplicate.manifest.presets[0].id;
	const dup = await exportZip(duplicate, opts());
	expect(dup.zip).toBeNull();
	expect(dup.entries).toEqual([]);
	expect(dup.errors.join()).toContain('duplicate preset id');
	const unsafe = await fixture();
	unsafe.manifest.presets[0].id = '../outside';
	const bad = await exportZip(unsafe, opts());
	expect(bad.zip).toBeNull();
	expect(bad.entries).toEqual([]);
	expect(bad.errors.join()).toContain('preset id "../outside" is invalid');
});

test('sparse moves remain exportable and empty moves produce an explicit playback warning', async () => {
	const p = await fixture();
	p.manifest.items[0].layers[0].cells!.strike = {};
	const result = await exportFiles(p, { ...opts(), directionStrips: true });
	expect(result.errors).toEqual([]);
	expect(result.warnings).toContain('strike: No body frames to play.');
	expect(
		result.entries.some((e) =>
			/^strips\/base\/export_contract_base_walk_south_ed26_strip2\.png$/.test(e.name)
		)
	).toBe(true);
});

test('Aseprite native limits surface as actionable export errors with no partial archive', async () => {
	const p = await fixture();
	p.manifest.rig.animations[0].frames[0].ms = 65536;
	const result = await exportZip(p, { ...opts(), engines: ['aseprite'] });
	expect(result.errors.join()).toContain('Aseprite frame duration');
	expect(result.zip).toBeNull();
	expect(result.entries).toEqual([]);
});

test('foreground layer contracts reject broken clock layouts on import and every export target', async () => {
	for (const layout of ['background-only', 'duplicate', 'mismatched-role', 'empty'] as const) {
		const p = await fixture(),
			layers = p.manifest.items[0].layers;
		if (layout === 'background-only') Object.assign(layers[0], { id: 'bg', role: 'bg' });
		if (layout === 'duplicate') layers.push(structuredClone(layers[0]));
		if (layout === 'mismatched-role') Object.assign(layers[0], { id: 'main', role: 'bg' });
		if (layout === 'empty') layers.length = 0;
		expect(validate(p).join()).toContain('foreground');
		await expect(readCharacterZip(await zip(await projectEntries(p)))).rejects.toThrow(
			/foreground/
		);
		for (const engine of ['godot', 'unity', 'phaser', 'gdevelop', 'aseprite', 'generic'] as const) {
			const result = await exportZip(p, { ...opts(), engines: [engine] });
			expect(result.errors.join()).toContain('foreground');
			expect(result.zip).toBeNull();
			expect(result.entries).toEqual([]);
		}
	}
	const split = await fixture(),
		fg = split.manifest.items[0].layers[0];
	fg.id = 'fg';
	split.manifest.items[0].layers.push({ ...structuredClone(fg), id: 'bg', role: 'bg' });
	expect(validate(split)).toEqual([]);
});

test('invalid source and variant RGB values fail before image processing or native code generation', async () => {
	for (const value of ['#gggggg', '#123', '#12345678', 123, null]) {
		for (const variant of [false, true]) {
			const p = await fixture();
			const ramp = [value] as unknown as `#${string}`[];
			if (variant) p.manifest.materials[0].variants.bad = ramp;
			else p.manifest.materials[0].ramp = ramp;
			const result = await exportZip(p, opts());
			expect(result.errors.join()).toContain('#RRGGBB');
			expect(result.zip).toBeNull();
		}
	}
});

test('export refuses simultaneous clipping slots but permits alternate items, empty slots and stale covers', async () => {
	const p = await fixture();
	p.manifest.slots.push(
		{ id: 'head', z: 100, class: 'rigid', clips: ['main_hand'] },
		{ id: 'face_acc', z: 110, class: 'rigid', clips: ['main_hand'] }
	);
	const cover = (id: string, slot: string) => ({
		...structuredClone(p.manifest.items[0]),
		id,
		slot,
		materials: []
	});
	p.manifest.items.push(cover('hat', 'head'), cover('cap', 'head'));
	expect((await exportFiles(p, opts())).errors).toEqual([]); // two hats cannot be equipped together
	p.manifest.items.push(cover('mask', 'face_acc'));
	expect(validate(p)).toEqual([]); // preview/import retain their richer clipping rules
	const result = await exportZip(p, opts());
	expect(result.errors.join()).toContain('head, face_acc can cover it together');
	expect(result.zip).toBeNull();
	expect(result.entries).toEqual([]);
	p.manifest.slots.find((s) => s.id === 'head')!.hides = ['main_hand'];
	expect((await exportFiles(p, opts())).errors).toEqual([]); // covered item is always hidden
	p.manifest.items.find((it) => it.id === 'hat')!.hides = []; // an item can override its slot's hiding
	expect((await exportFiles(p, opts())).errors.join()).toContain('head, face_acc');
	p.manifest.items.at(-1)!.baseHash = `sha256:${'1'.repeat(64)}`;
	expect((await exportFiles(p, opts())).errors).toEqual([]);
});

test('export scale accepts fractions and refuses invalid values without a partial archive', async () => {
	const p = await fixture();
	for (const pixelsPerUnit of [0, -1, NaN, Infinity, null as unknown as number]) {
		const result = await exportZip(p, { ...opts(), pixelsPerUnit });
		expect(result.errors.join()).toContain('positive finite');
		expect(result.zip).toBeNull();
		expect(result.entries).toEqual([]);
	}
	const result = await exportFiles(p, { ...opts(), pixelsPerUnit: 2.5 });
	expect(result.errors).toEqual([]);
	const m = JSON.parse(
		new TextDecoder().decode(result.entries.find((e) => e.name === 'manifest.json')!.data)
	) as Manifest;
	expect(m.export!.pixelsPerUnit).toBe(2.5);
});

test('fractional and nonfinite depths cannot silently collapse in native integer properties', async () => {
	for (const z of [1.5, NaN, Infinity, 2147483648, -2147483649]) {
		for (const location of ['layer', 'slot', 'override']) {
			const p = await fixture();
			if (location === 'layer') p.manifest.items[0].layers[0].z = z;
			if (location === 'slot') p.manifest.slots[0].z = z;
			if (location === 'override') p.manifest.slots[0].zOverrides = [{ layer: 'fg', z }];
			expect((await exportFiles(p, opts())).errors.join()).toContain('finite integer');
		}
	}
});
