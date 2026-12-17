import { expect, test, vi } from 'vitest';
import {
	itemProject,
	outfitProject,
	moveProject,
	buildExport
} from '../../src/lib/export/build.ts';
import { recoverArtwork } from '../../src/lib/export/recovery.ts';
import { retainMoves, retainMoveMetadata } from '../../src/lib/rig/moves.ts';
import { variantOf } from '../../src/lib/dress/dress.ts';
import { restoreOriginals } from '../../src/lib/frames/fix.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { decodePngBytes } from '../../src/lib/image/pngraw.ts';
import { baseHashOf, cellHash, DEFAULT_MOVE } from '../../src/lib/rig/rig.ts';
import { defaultExportSettings } from '../../src/lib/store/export-settings.ts';
import { readCharacterZip } from '../../src/lib/store/import.ts';
import {
	CURRENT_FORMAT,
	SHEET_LAYOUT,
	type ItemQa,
	type Manifest,
	type Project
} from '../../src/lib/store/manifest.ts';
import { unzip, zip } from '../../src/lib/store/zip.ts';

async function project(): Promise<Project> {
	const image = makeImg(32, 32);
	image.data.set([17, 34, 51, 255], 0);
	const hash = await cellHash(image);
	return {
		images: new Map([[hash, image]]),
		manifest: {
			format: CURRENT_FORMAT,
			app: 'PixelDoll',
			name: 'Review',
			rig: {
				cell: { w: 32, h: 32 },
				pivot: { x: 16, y: 31 },
				baseItem: 'base',
				baseHash: hash,
				directions: [{ id: 'south' }],
				animations: [{ id: 'idle', cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] }]
			},
			slots: [
				{ id: 'body', z: 10, class: 'base' },
				{ id: 'hair', z: 20, class: 'worn' },
				{ id: 'head', z: 30, class: 'rigid' }
			],
			items: ['base', 'hair', 'hat'].map((id, index) => ({
				id,
				name: id,
				slot: ['body', 'hair', 'head'][index],
				status: 'accepted',
				mirror: 'generate',
				materials: [`${id}_tone`],
				prompt: '',
				provenance: [],
				baseHash: hash,
				layers: [{ id: 'main', role: 'fg', z: 10 + index * 10, cells: { idle: { south: [hash] } } }]
			})),
			materials: ['base', 'hair', 'hat'].map((id) => ({
				id: `${id}_tone`,
				owner: id,
				label: id,
				ramp: ['#112233'],
				variants: { gold: ['#aabbcc'] }
			})),
			presets: []
		}
	};
}

test('item ZIP imports back with only body and item without mutating source', async () => {
	const source = await project(),
		before = structuredClone(source.manifest);
	const selected = itemProject(source, 'hair', {
		items: { body: 'base', hair: 'hair', head: 'hat' },
		variants: { hair_tone: 'gold' }
	});
	const result = await buildExport(selected.project, {
		engine: 'generic',
		baked: false,
		includeEditable: true,
		look: selected.look,
		settings: defaultExportSettings()
	});
	expect(result.errors).toEqual([]);
	expect(result.zip).toBeTruthy();
	const imported = await readCharacterZip(result.zip!);
	expect(imported.project.manifest.items.map((item) => item.id)).toEqual(['base', 'hair']);
	expect(imported.project.manifest.presets[0].variants.hair_tone).toBe('gold');
	expect(imported.project.manifest.materials.map((material) => material.owner)).not.toContain(
		'hat'
	);
	expect(source.manifest).toEqual(before);
});

test('a scoped item export keeps its public ID when another item reserves a suffix', async () => {
	const source = await project();
	source.manifest.items[1].exportId = 'base';
	source.manifest.items[2].exportId = 'base_2';
	const options = {
		engine: 'generic' as const,
		baked: false,
		look: { items: { body: 'base', hair: 'hair', head: 'hat' }, variants: {} },
		settings: defaultExportSettings()
	};
	const full = await buildExport(source, options);
	const scoped = await buildExport(source, { ...options, scope: { itemId: 'hair' } });
	const exported = (result: typeof full): Manifest => {
		expect(result.kind).toBe('requested');
		const manifest = result.entries.find(({ name }) => name === 'manifest.json')!;
		return JSON.parse(new TextDecoder().decode(manifest.data));
	};
	const fullItems = exported(full).items;
	expect(fullItems.find(({ name }) => name === 'hair')?.id).toBe('base_3');
	expect(exported(scoped).items.map(({ id }) => id)).toEqual([
		'base',
		fullItems.find(({ name }) => name === 'hair')!.id
	]);
});

test('only a ZIP with every riding clip carries mount.json', async () => {
	const source = await project();
	const mount = {
		format: 'pixeldoll-mount' as const,
		version: 1 as const,
		mount: { name: 'Horse' },
		facings: {}
	};
	const options = {
		engine: 'generic' as const,
		baked: false,
		look: { items: { body: 'base' }, variants: {} },
		settings: defaultExportSettings(),
		mount
	};
	const hasMount = async (scope?: { moveId: string }) =>
		(await buildExport(source, { ...options, scope })).entries.some(
			({ name }) => name === 'mount.json'
		);
	expect(await hasMount()).toBe(true);
	expect(await hasMount({ moveId: 'idle' })).toBe(false);
	// A mount left out says so, but only where its file would have been.
	const warned = async (more: Partial<Parameters<typeof buildExport>[1]> = {}) => {
		const built = await buildExport(source, { ...options, mount: 'unreadable', ...more });
		return (
			'warningMessages' in built &&
			[...(built.warningMessages?.keys() ?? [])].some((text) =>
				text.startsWith('The linked mount could not be read')
			)
		);
	};
	expect(await warned()).toBe(true);
	expect(await warned({ scope: { moveId: 'idle' } })).toBe(false);
	expect(await warned({ engine: 'rpg-maker' })).toBe(false);
});

test('Character ZIP keeps frame edit PNGs for Restore originals beside identical engine files', async () => {
	const source = await project();
	const body = source.manifest.items[0];
	const [current] = body.layers[0].cells!.idle.south!;
	source.manifest.rig.animations[0].id = DEFAULT_MOVE;
	for (const item of source.manifest.items) {
		const { idle } = item.layers[0].cells!;
		item.layers[0].cells = { [DEFAULT_MOVE]: idle };
	}
	const saved = new Map(
		await Promise.all(
			[61, 62, 63].map(async (red) => {
				const im = makeImg(32, 32);
				im.data.set([red, 34, 51, 255]);
				return [await cellHash(im), im] as const;
			})
		)
	);
	const [original, intermediate, rest] = [...saved.keys()];
	body.frameEdits = [original, intermediate].map((before, index) => ({
		version: 'frames-v1',
		id: `edit-${index}`,
		anim: DEFAULT_MOVE,
		frames: [
			{
				dir: 'south',
				cell: 0,
				layers: [{ id: 'main', before, after: index === 0 ? intermediate : current }],
				cut: { before: null, after: null },
				...(index === 0 ? { rest } : {})
			}
		]
	}));
	const options = {
		engine: 'generic' as const,
		includeEditable: true,
		baked: false,
		look: { items: { body: 'base', hair: 'hair', head: 'hat' }, variants: {} },
		settings: defaultExportSettings(),
		exportedAt: '2026-11-30T00:00:00.000Z'
	};
	const reads: string[] = [];
	const withHistory = await buildExport(source, {
		...options,
		readFrameArtwork: async (hash) => {
			reads.push(hash);
			return saved.get(hash)!;
		}
	});
	expect(withHistory.kind).toBe('requested');
	expect(withHistory.warnings).toEqual([]);
	expect(reads.sort()).toEqual([...saved.keys()].sort());
	expect(source.images.size).toBe(1);

	const withoutHistory = await buildExport(source, options);
	expect(withHistory.entries.filter(({ name }) => !name.startsWith('.pixeldoll/cells/'))).toEqual(
		withoutHistory.entries.filter(({ name }) => !name.startsWith('.pixeldoll/cells/'))
	);
	const readLeanHistory = vi.fn(async () => {
		throw new Error('Lean exports must not read frame history.');
	});
	const lean = await buildExport(source, {
		...options,
		includeEditable: false,
		readFrameArtwork: readLeanHistory
	});
	expect(lean.kind).toBe('requested');
	expect(lean.entries.some(({ name }) => name.startsWith('.pixeldoll/'))).toBe(false);
	expect(readLeanHistory).not.toHaveBeenCalled();

	const imported = await readCharacterZip(withHistory.zip!);
	expect(imported.warnings).toEqual([]);
	const { manifest, images } = imported.project;
	const importedBody = manifest.items[0];
	expect(importedBody.frameEdits).toEqual(body.frameEdits);
	for (const [hash, im] of saved) expect(images.get(hash)).toEqual(im);
	const restored = restoreOriginals(manifest, importedBody);
	expect(restored?.item.layers[0].cells?.[DEFAULT_MOVE]?.south).toEqual([original]);
	expect(restored?.frames[0].first.rest).toBe(rest);

	// A history PNG with a valid ZIP checksum but mismatched artwork cannot replace the original.
	const originalPath = `.pixeldoll/cells/${original.slice(7)}.png`;
	const corrupt = await zip(
		withHistory.entries.map((entry) =>
			entry.name === originalPath
				? {
						...entry,
						data: withHistory.entries.find(
							({ name }) => name === `.pixeldoll/cells/${rest.slice(7)}.png`
						)!.data
					}
				: entry
		)
	);
	const incomplete = await readCharacterZip(corrupt);
	expect(incomplete.warningKeys).toContainEqual(
		expect.objectContaining({ key: 'import.warning.historyDropped' })
	);
	expect(incomplete.project.images.has(original)).toBe(false);
	expect(incomplete.project.images.has(rest)).toBe(false);
	expect(incomplete.project.manifest.items[0].frameEdits?.map(({ id }) => id)).toEqual(['edit-1']);
});

test('editable exports retain owned mirror cells in scope without exposing marks to engines', async () => {
	const source = await project();
	const { rig } = source.manifest;
	rig.directions.push({ id: 'east' }, { id: 'west', mirrorOf: 'east' });
	rig.animations.push({ id: 'walk', cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] });
	const layer = source.manifest.items[1].layers[0];
	const hash = layer.cells!.idle.south![0]!;
	layer.cells!.idle.east = [hash];
	layer.cells!.idle.west = [hash];
	layer.cells!.walk = { west: [null] };
	source.manifest.items[0].layers[0].cells!.walk = { south: [hash] };
	layer.independentMirrors = {
		'idle/west/0': hash,
		'walk/west/0': null,
		'idle/east/0': hash,
		'idle/west/1': null,
		'missing/west/0': hash
	};
	const options = {
		engine: 'generic' as const,
		includeEditable: true,
		baked: false,
		look: { items: { body: 'base', hair: 'hair' }, variants: {} },
		settings: defaultExportSettings()
	};
	const before = structuredClone(source.manifest);
	const decoder = new TextDecoder();
	for (const moveId of [undefined, 'walk']) {
		const result = await buildExport(source, {
			...options,
			...(moveId && { scope: { moveId } })
		});
		expect(result.errors).toEqual([]);
		const files = await unzip(result.zip!);
		const editable = JSON.parse(decoder.decode(files.get('.pixeldoll/project.json')));
		const runtime = JSON.parse(decoder.decode(files.get('manifest.json')));
		const expected = moveId
			? { 'walk/west/0': null }
			: { 'idle/west/0': hash, 'walk/west/0': null };
		expect(editable.manifest.items[1].layers[0].independentMirrors).toEqual(expected);
		expect(runtime.items[1].layers[0]).not.toHaveProperty('independentMirrors');
		const imported = await readCharacterZip(result.zip!);
		expect(imported.project.manifest.items[1].layers[0].independentMirrors).toEqual(expected);
	}
	expect(source.manifest).toEqual(before);
});

test('editable export retains the original compass artwork and active angled artwork', async () => {
	const source = await project();
	const rig = source.manifest.rig;
	const compass = makeImg(32, 32);
	compass.data.set([20, 40, 60, 255], 0);
	const registrationImage = await cellHash(compass);
	source.images.set(registrationImage, compass);
	rig.view = 'side';
	rig.sideFacingAngle = 45;
	rig.directions = [{ id: 'east' }];
	rig.rest = { east: { image: rig.baseHash, keypoints: [], registrationImage } };
	for (const item of source.manifest.items) {
		const idle = item.layers[0].cells!.idle!;
		idle.east = idle.south;
		delete idle.south;
	}

	const result = await buildExport(source, {
		engine: 'generic',
		baked: false,
		includeEditable: true,
		look: { items: { body: 'base' }, variants: {} },
		settings: defaultExportSettings()
	});
	expect(result.kind).toBe('requested');
	const { project: imported } = await readCharacterZip(result.zip!);
	expect(imported.manifest.rig.sideFacingAngle).toBe(45);
	expect(imported.manifest.rig.rest?.east).toEqual(rig.rest.east);
	expect(imported.images.get(registrationImage)).toEqual(compass);
});

test('detaching omitted palette owner preserves uncolored selection', async () => {
	const source = await project();
	const hair = source.manifest.materials.find((material) => material.id === 'hair_tone')!;
	hair.defaultVariant = 'gold';
	hair.linkTo = 'hat_tone';
	const look = { items: { body: 'base', hair: 'hair', head: 'hat' }, variants: {} };
	expect(variantOf(source.manifest, look.variants, hair.id)).toBeUndefined();
	const selected = itemProject(source, 'hair', look);
	expect(variantOf(selected.project.manifest, selected.look.variants, hair.id)).toBeUndefined();
});

test('outfit ZIP uses only the selected saved look without changing the live character', async () => {
	const source = await project();
	source.manifest.presets = [
		{
			id: 'gold',
			name: 'Gold',
			items: { body: 'base', hair: 'hair' },
			variants: { hair_tone: 'gold' }
		},
		{ id: 'hat', name: 'Hat', items: { head: 'hat' }, variants: {} }
	];
	const before = structuredClone(source.manifest);
	const selected = outfitProject(source, 'gold');
	const result = await buildExport(selected.project, {
		engine: 'generic',
		baked: false,
		includeEditable: true,
		look: selected.look,
		settings: defaultExportSettings()
	});
	expect(result.errors).toEqual([]);
	const imported = await readCharacterZip(result.zip!);
	expect(imported.project.manifest.presets).toHaveLength(1);
	expect(imported.project.manifest.presets[0]).toMatchObject({ id: 'gold', name: 'Gold' });
	expect(imported.project.manifest.presets[0].items.hair).toBe('hair');
	expect(imported.project.manifest.presets[0].variants.hair_tone).toBe('gold');
	expect(source.manifest).toEqual(before);
	expect(() => outfitProject(source, 'gone')).toThrow('no longer available');
});

test('unavailable outfit equipment does not block character ZIPs or change the saved outfits', async () => {
	const source = await project();
	source.manifest.presets = [
		{
			id: 'wizard',
			name: 'Wizard',
			items: { body: 'base', facial_hair: null, head: 'hat' },
			variants: {}
		}
	];
	const look = { items: { hair: 'hair', head: 'missing' }, variants: { hair_tone: 'gold' } };
	const before = structuredClone({ manifest: source.manifest, look });
	for (const engine of ['generic', 'godot'] as const) {
		const result = await buildExport(source, {
			engine,
			baked: true,
			includeEditable: true,
			look,
			settings: defaultExportSettings()
		});
		expect(result.errors).toEqual([]);
		expect(result.warnings).toContain('Current look: Missing equipment was left out (Head).');
		const imported = await readCharacterZip(result.zip!);
		expect(imported.project.manifest.presets).toMatchObject([
			{ id: 'current', items: { hair: 'hair' }, variants: { hair_tone: 'gold' } },
			{ id: 'wizard', items: { body: 'base', head: 'hat' } }
		]);
		expect(imported.project.manifest.presets[0].items).not.toHaveProperty('head');
		expect(imported.project.manifest.presets[1].items).not.toHaveProperty('facial_hair');
		expect({ manifest: source.manifest, look }).toEqual(before);
	}
});

const exportOptions = {
	look: { items: {}, variants: {} },
	settings: defaultExportSettings(),
	baked: true
};

test('PNG + JSON starts with only playback essentials and adds strips on request', async () => {
	const source = await project();
	const settings = defaultExportSettings();
	const options = {
		...exportOptions,
		engine: settings.engine,
		baked: settings.dressedCharacterSheets,
		exportedAt: '2026-10-23T00:00:00.000Z',
		settings
	};
	const lean = await buildExport(source, options);
	expect(lean.errors).toEqual([]);
	await expect(readCharacterZip(lean.zip!)).rejects.toThrow(
		'turn on Include PixelDoll project before downloading'
	);
	const files = await unzip(lean.zip!);
	expect([...files.keys()].sort()).toEqual([
		'AGENTS.md',
		'CLAUDE.md',
		'README.txt',
		'layers/base/idle.png',
		'layers/hair/idle.png',
		'layers/hat/idle.png',
		'manifest.json'
	]);
	const manifest = JSON.parse(new TextDecoder().decode(files.get('manifest.json'))) as Manifest;
	expect(manifest.export?.layout).toBe(SHEET_LAYOUT);
	expect(manifest.export?.baked).toBeUndefined();
	for (const item of manifest.items) {
		const layer = item.layers[0];
		const sheet = `layers/${item.id}/idle.png`;
		expect(layer.sheets).toEqual({ idle: sheet });
		expect(layer.sourceSheets).toBeUndefined();
		expect(await decodePngBytes(files.get(sheet)!)).toEqual(
			source.images.get(source.manifest.rig.baseHash)
		);
	}
	const strips = await buildExport(source, { ...options, directionStrips: true });
	expect(strips.errors).toEqual([]);
	const stripFiles = await unzip(strips.zip!);
	const added = [...stripFiles.keys()].filter((name) => !files.has(name)).sort();
	expect(added).toHaveLength(3);
	[
		/^strips\/base\/review_base_idle_south_0e97_strip1\.png$/,
		/^strips\/hair\/review_hair_idle_south_0e97_strip1\.png$/,
		/^strips\/hat\/review_hat_idle_south_0e97_strip1\.png$/
	].forEach((expected, index) => expect(added[index]).toMatch(expected));
	for (const [name, data] of files)
		if (name !== 'README.txt') expect(stripFiles.get(name), name).toEqual(data);
});

function acceptedQa(clips: ItemQa['clips']): ItemQa {
	return { ...acceptedSummary, cells: {}, clips, rerolls: 0 };
}

const acceptedSummary = {
	status: 'accepted',
	minKeyKept: 1,
	maxKeyOutside: 0,
	minAreaRatio: 1,
	maxAreaCV: 0,
	maxPaletteDist: 0,
	clipPx: 0
} as const;

test('layered ZIP and Project folder carry the same scoped accepted artwork findings', async () => {
	const source = await project();
	const [, hair, hat] = source.manifest.items;
	source.manifest.rig.animations[0].exportId = 'rest-loop';
	hair.exportId = 'curly-hair';
	hair.standing = 'idle';
	// The numeric size variation cannot be attributed to a QA finding from this summary.
	hair.qa = acceptedQa({
		'idle/south': { ...acceptedSummary, detailReviewFrames: 1, clipPx: 1, maxAreaCV: 0.25 }
	});
	hair.designWarnings = [
		'D1 keyframe rest/south/0: 18 % gray smudges in a colorful design',
		'D1 keyframe idle/north/0: a dark patch not seen in the other views, possibly not part of the design',
		'global design note containing private-prompt-sentinel'
	];
	hat.qa = acceptedQa({ 'idle/south': { ...acceptedSummary, status: 'warn', fillReviewClips: 1 } });
	const options = {
		...exportOptions,
		engine: 'godot' as const,
		baked: false,
		includeEditable: true
	};
	const zip = await buildExport(source, options);
	const folder = await buildExport(source, { ...options, layout: 'folder', baked: true });
	if (zip.kind !== 'requested' || folder.kind !== 'requested') throw new Error('Export failed.');
	expect(zip.entries.some(({ name }) => name === '.pixeldoll/project.json')).toBe(true);
	expect(folder.entries.some(({ name }) => name.startsWith('.pixeldoll/'))).toBe(false);
	expect(folder.entries.some(({ name }) => name === 'manifest.json')).toBe(true);
	expect(zip.appearanceNotes).toEqual(folder.appearanceNotes);
	expect(zip.appearanceNotes?.map(({ display }) => display.vars)).toMatchObject(
		Array.from({ length: 2 }, () => ({
			item: 'hair',
			view: { vars: { move: { move: 'idle' }, direction: { direction: 'south' } } }
		}))
	);
	const readme = (
		entries: typeof zip.entries | readonly (typeof zip.entries)[number][] | undefined
	) => new TextDecoder().decode(entries?.find(({ name }) => name === 'README.txt')?.data);
	const section = (text: string) => text.slice(text.indexOf('Accepted artwork findings')).trimEnd();
	const entry = new TextDecoder().decode((await unzip(zip.zip!)).get('README.txt'));
	expect(section(readme(zip.withoutEditable))).toBe(section(entry));
	expect(section(readme(folder.entries))).toBe(section(entry));
	expect(readme(folder.retime?.('2026-02-02T00:00:00.000Z') ?? undefined)).toBe(
		readme(folder.entries)
	);
	expect(section(entry)).toBe(
		'Accepted artwork findings\n' +
			'hair (curly-hair), rest-loop facing south: The design has gray smudges\n' +
			'hair (curly-hair), rest-loop facing south: A detail of the design is missing or recolored in some frames'
	);
	expect(zip.warnings).toEqual([]);
});

test.each(['rpg-maker', 'rpg-maker-xp'] as const)(
	'%s reports findings only where the written composite contains the art',
	async (engine) => {
		const source = await project();
		const { rig, items } = source.manifest;
		rig.directions = [
			{ id: 'south' },
			{ id: 'east' },
			{ id: 'north' },
			{ id: 'west', mirrorOf: 'east' }
		];
		rig.animations[0] = { ...rig.animations[0], id: 'default', kind: 'state' };
		rig.animations.push(
			{ ...rig.animations[0], id: 'hit', kind: 'move' },
			{
				id: 'walk',
				kind: 'move',
				cells: 5,
				loop: true,
				frames: Array.from({ length: 5 }, (_, cell) => ({ cell, ms: 100 }))
			}
		);
		for (const item of items) {
			const south = item.layers[0].cells!.idle.south;
			item.layers[0].cells = {
				default: { south, east: south, north: south },
				hit: { south },
				walk: { south: Array.from({ length: 5 }, () => south![0]) }
			};
		}
		items[1].qa = acceptedQa({
			'default/south': { ...acceptedSummary, detailReviewFrames: 1 },
			'hit/south': { ...acceptedSummary, fillReviewClips: 1 },
			'walk/south': { ...acceptedSummary, fillReviewClips: 1 }
		});
		const shown = await buildExport(source, {
			...exportOptions,
			engine,
			look: { items: { hair: 'hair' }, variants: {} }
		});
		if (shown.kind !== 'requested') throw new Error('Export failed.');
		expect(shown.appearanceNotes?.map(({ text }) => text)).toEqual([
			'hair (hair), standing facing south: A detail of the design is missing or recolored in some frames'
		]);
		expect(shown.warnings.join('\n')).toContain('hit is left out');
		// The hat is opaque over every hair pixel in this synthetic outfit.
		const covered = await buildExport(source, {
			...exportOptions,
			engine,
			look: { items: { hair: 'hair', head: 'hat' }, variants: {} }
		});
		if (covered.kind !== 'requested') throw new Error('Export failed.');
		expect(covered.appearanceNotes).toEqual([]);
	}
);

test.each([
	'generic',
	'godot',
	'unity',
	'phaser',
	'gdevelop',
	'aseprite',
	'rpg-maker',
	'rpg-maker-xp'
] as const)('%s recovers surviving artwork when the body no longer matches', async (engine) => {
	const source = await project();
	const missing = `sha256:${'a'.repeat(64)}` as const;
	source.manifest.rig.rest = { south: { image: missing, keypoints: [] } };
	source.manifest.items[1].dressed = { south: missing };
	source.manifest.items[0].baseHash = missing;
	const result = await buildExport(source, { ...exportOptions, engine });
	expect(result.kind).toBe('recovery');
	expect(result.problem).toBe('The body frames no longer match this character.');
	expect(result.warnings).toEqual(['Some source images could not be included.']);
	expect([...(await unzip(result.zip!)).keys()]).toEqual([
		'README.txt',
		'frames.json',
		'frames/1.png'
	]);
	expect(source.manifest.rig.rest.south?.image).toBe(missing);
});

test('recovery counts repeated frame references toward its ZIP limit', async () => {
	const source = await project();
	const cells = source.manifest.items[0].layers[0].cells!.idle!.south!;
	cells.push(...Array.from({ length: 200 }, () => cells[0]));
	const result = await recoverArtwork(source, 'Could not export.', 1600);
	expect(result?.skipped).toBe(true);
	expect(result?.zip.length).toBeLessThanOrEqual(1600);
	const files = await unzip(result!.zip);
	const tracks = JSON.parse(new TextDecoder().decode(files.get('frames.json')));
	expect(tracks[0].frameCount).toBe(cells.length);
	expect(tracks[0].images.length).toBeGreaterThan(0);
	expect(tracks[0].images.length).toBeLessThan(cells.length);
	expect([...files.keys()]).toEqual(['README.txt', 'frames.json', 'frames/1.png']);
});

test('no ZIP is offered when none of the recorded images can be read', async () => {
	const source = await project();
	source.images.clear();
	const result = await buildExport(source, { ...exportOptions, engine: 'generic' });
	expect(result).toMatchObject({ kind: 'failed', zip: null, retryable: false });
});

test('a visible foreground exports and imports even when the first body layer is empty', async () => {
	const source = await project();
	const body = source.manifest.items[0];
	const layer = body.layers[0];
	body.layers = [
		{ ...layer, id: 'bg', role: 'bg', cells: { idle: { south: [null] } } },
		{ ...layer, id: 'fg' }
	];
	const result = await buildExport(source, {
		...exportOptions,
		engine: 'generic',
		includeEditable: true
	});
	expect(result.kind).toBe('requested');
	const imported = await readCharacterZip(result.zip!);
	expect(imported.project.manifest.items[0].layers).toEqual(body.layers);
});

test.each(['rpg-maker', 'rpg-maker-xp'] as const)(
	'%s offers source artwork instead of pretending to make a walking sheet',
	async (engine) => {
		const source = await project();
		const result = await buildExport(source, { ...exportOptions, engine });
		expect(result.kind).toBe('recovery');
		const files = await unzip(result.zip!);
		expect([...files.keys()]).toEqual(['README.txt', 'frames.json', 'frames/1.png']);
		const image = await decodePngBytes(files.get('frames/1.png')!);
		expect(image).toEqual([...source.images.values()][0]);
		expect(new TextDecoder().decode(files.get('README.txt'))).toContain('not a game-ready export');
	}
);

test('a missing equipment frame is left empty without losing the rest of the export', async () => {
	const source = await project();
	const cells = source.manifest.items[1].layers[0].cells!.idle!.south!;
	const missing = `sha256:${'a'.repeat(64)}` as const;
	cells[0] = missing;
	source.manifest.items[1].qa = acceptedQa({
		'idle/south': { ...acceptedSummary, detailReviewFrames: 1 }
	});
	source.manifest.rig.rest = { north: { image: missing, keypoints: [] } };
	source.manifest.items[1].dressed = { south: missing };
	const result = await buildExport(source, {
		...exportOptions,
		engine: 'generic',
		includeEditable: true
	});
	expect(result.kind).toBe('requested');
	expect(result.warnings).toContain('hair: 1 frame was left empty.');
	const imported = await readCharacterZip(result.zip!);
	expect(imported.project.manifest.items[1].layers[0].cells!.idle!.south).toEqual([null]);
	expect(imported.project.manifest.rig.rest).toEqual({});
	expect(imported.project.manifest.items[1].dressed).toEqual({});
	const notes = new TextDecoder().decode((await unzip(result.zip!)).get('README.txt'));
	expect(notes).toContain('Missing body reference images');
	expect(notes).toContain('hair: Missing reference images');
	expect(notes).not.toContain('Accepted artwork findings');
	expect(cells[0]).toBe(missing);
	expect(source.manifest.rig.rest.north?.image).toBe(missing);
	expect(source.manifest.items[1].dressed.south).toBe(missing);
});

test('a damaged frame suppresses clip-wide findings but keeps findings on delivered frames', async () => {
	const source = await project();
	const clip = source.manifest.rig.animations[0];
	clip.cells = 2;
	clip.frames.push({ cell: 1, ms: 100 });
	clip.exportId = 'rest-pose';
	for (const item of source.manifest.items) {
		const track = item.layers[0].cells!.idle!.south!;
		track.push(track[0]);
	}
	const hair = source.manifest.items[1];
	hair.exportId = 'hero-hair';
	hair.layers[0].cells!.idle!.south![0] = `sha256:${'a'.repeat(64)}`;
	hair.coverage = ['idle/south/1'];
	hair.qa = acceptedQa({ 'idle/south': { ...acceptedSummary, detailReviewFrames: 1 } });
	hair.designWarnings = ['D1 keyframe idle/south/1: 18 % gray smudges in a colorful design'];
	const result = await buildExport(source, { ...exportOptions, engine: 'generic' });
	expect(result.kind).toBe('requested');
	if (result.kind !== 'requested') throw new Error(result.errors.join('\n'));
	expect(result.warnings).toContain('hair: 1 frame was left empty.');
	expect(result.appearanceNotes?.map(({ text }) => text)).toEqual([
		'hair (hero-hair), rest-pose facing south: The design has gray smudges'
	]);
	const notes = new TextDecoder().decode((await unzip(result.zip!)).get('README.txt'));
	expect(notes).toContain('hair: 1 of 2 frames are empty for rest-pose facing south.');
});

test('move ZIP and deletion filtering retain only matching tracks and leave the source intact', async () => {
	const source = await project();
	const manifest = source.manifest;
	manifest.rig.animations.push({ ...manifest.rig.animations[0], id: 'walk' });
	manifest.rig.anchors = { head: { idle: { south: [[1, 2]] }, walk: { south: [[3, 4]] } } };
	manifest.slots[1].zOverrides = [
		{ layer: 'fg', z: 5, anim: 'walk' },
		{ layer: 'fg', z: 6 }
	];
	for (const item of manifest.items) {
		item.layers[0].cells!.walk = structuredClone(item.layers[0].cells!.idle);
		item.coverage = ['idle/south/0', 'walk/south/0'];
		item.baseCut = { idle: { south: [[1]] }, walk: { south: [[2]] } };
		item.anchorCell = 'walk/south/0';
		item.standing = 'walk';
		const summary = {
			minKeyKept: 1,
			maxKeyOutside: 0,
			minAreaRatio: 1,
			maxAreaCV: 0,
			maxPaletteDist: 0,
			clipPx: 0,
			status: 'pass' as const
		};
		item.qa = {
			...summary,
			status: 'fail',
			rerolls: 2,
			clips: { 'idle/south': summary, 'walk/south': { ...summary, status: 'fail', clipPx: 9 } },
			cells: {}
		};
	}
	const before = structuredClone(manifest);
	const filtered = await retainMoves(manifest, new Set(['idle']));
	const expectedHash = await baseHashOf(filtered.rig, {
		'idle/south/0': filtered.items[0].layers[0].cells!.idle.south![0]!
	});
	expect(filtered.rig.baseHash).toBe(expectedHash);
	expect(filtered.items.every((item) => item.baseHash === expectedHash)).toBe(true);
	expect(filtered.rig.animations.map((move) => move.id)).toEqual(['idle']);
	expect(Object.keys(filtered.rig.anchors!.head!)).toEqual(['idle']);
	expect(filtered.slots[1].zOverrides).toEqual([{ layer: 'fg', z: 6 }]);
	for (const item of filtered.items) {
		expect(Object.keys(item.layers[0].cells!)).toEqual(['idle']);
		expect(Object.keys(item.baseCut!)).toEqual(['idle']);
		expect(item.coverage).toEqual(['idle/south/0']);
		expect(item.anchorCell).toBeUndefined();
		expect(item.standing).toBeUndefined();
		expect(item.qa).toMatchObject({ status: 'pass', clipPx: 0, rerolls: 2 });
		expect(Object.keys(item.qa!.clips)).toEqual(['idle/south']);
	}
	const result = await buildExport(
		{ ...source, manifest: filtered },
		{
			engine: 'generic',
			baked: false,
			includeEditable: true,
			look: { items: { body: 'base', hair: 'hair' }, variants: {} },
			settings: defaultExportSettings()
		}
	);
	expect(result.errors).toEqual([]);
	const imported = await readCharacterZip(result.zip!);
	expect(imported.project.manifest.rig.animations.map((move) => move.id)).toEqual(['idle']);
	expect(manifest).toEqual(before);
});

test('move metadata keeps matching skeletons, QA and unscoped warnings without mutating the record', () => {
	const metadata = {
		skeletons: {},
		rigQa: {
			warnings: ['walk/south: failed', 'idle/south: note', 'General note'],
			clips: { 'walk/south': { status: 'fail' }, 'idle/south': { status: 'pass' } }
		}
	};
	const before = structuredClone(metadata);
	const filtered = retainMoveMetadata(metadata, new Set(['idle']));
	expect(filtered.rigQa).toEqual({
		warnings: ['idle/south: note', 'General note'],
		clips: { 'idle/south': { status: 'pass' } }
	});
	expect(metadata).toEqual(before);
});

test('move filtering accepts partial directions and mirrors without rebasing stale items', async () => {
	const source = await project();
	source.manifest.rig.directions.push({ id: 'east' }, { id: 'west', mirrorOf: 'east' });
	source.manifest.rig.animations.push({ ...source.manifest.rig.animations[0], id: 'walk' });
	source.manifest.items[2].baseHash = 'sha256:stale';
	const hash = source.manifest.items[0].layers[0].cells!.idle.south![0]!;
	const filtered = await retainMoves(source.manifest, new Set(['idle']));
	expect(filtered.rig.baseHash).toBe(await baseHashOf(filtered.rig, { 'idle/south/0': hash }));
	expect(filtered.items[1].baseHash).toBe(filtered.rig.baseHash);
	expect(filtered.items[2].baseHash).toBe('sha256:stale');
	for (const item of source.manifest.items) item.layers[0].cells!.idle.east = [hash];
	const mirrored = await retainMoves(source.manifest, new Set(['idle']));
	expect(mirrored.rig.baseHash).toBe(
		await baseHashOf(mirrored.rig, {
			'idle/south/0': hash,
			'idle/east/0': hash
		})
	);
});

test('move ZIP retains standing-reference moves so the imported character remains editable', async () => {
	const source = await project();
	for (const id of ['default', 'walk']) {
		source.manifest.rig.animations.push({ ...source.manifest.rig.animations[0], id });
		for (const item of source.manifest.items)
			item.layers[0].cells![id] = structuredClone(item.layers[0].cells!.idle);
	}
	source.manifest.items[1].standing = 'default';
	const selected = await moveProject(source, 'walk');
	expect(selected.manifest.rig.animations.map((move) => move.id)).toEqual(['default', 'walk']);
	expect(selected.manifest.items[1].standing).toBe('default');
	const result = await buildExport(selected, {
		engine: 'generic',
		baked: false,
		includeEditable: true,
		look: { items: { body: 'base', hair: 'hair' }, variants: {} },
		settings: defaultExportSettings()
	});
	expect(result.errors).toEqual([]);
	const imported = await readCharacterZip(result.zip!);
	expect(imported.project.manifest.rig.animations.map((move) => move.id)).toEqual([
		'default',
		'walk'
	]);
	expect(imported.project.manifest.items[1].standing).toBe('default');
	await expect(moveProject(source, 'gone')).rejects.toThrow('no longer available');
});

test.each(['generic', 'godot', 'unity', 'phaser', 'gdevelop', 'aseprite'] as const)(
	'%s exports a State saved without some facings, with their mirrors left out',
	async (engine) => {
		const source = await project();
		const { rig } = source.manifest;
		rig.directions = [{ id: 'south' }, { id: 'east' }, { id: 'west', mirrorOf: 'east' }];
		rig.animations.push({
			id: 'glow',
			kind: 'state',
			cells: 1,
			loop: false,
			frames: [{ cell: 0, ms: 100 }]
		});
		for (const item of source.manifest.items) {
			const cells = item.layers[0].cells!;
			cells.idle.east = [...cells.idle.south!];
		}
		// The east facing of the State came back blank, so it was saved with south only.
		source.manifest.items[0].layers[0].cells!.glow = {
			south: [source.manifest.items[0].layers[0].cells!.idle.south![0]]
		};
		const result = await buildExport(source, { ...exportOptions, engine });
		expect(result.errors).toEqual([]);
		expect(result.kind).toBe('requested');
	}
);
