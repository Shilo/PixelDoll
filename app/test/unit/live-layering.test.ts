import { expect, test, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { exportFiles } from '../../src/lib/export/export.ts';
import { bakedSheet } from '../../src/lib/export/sheets.ts';
import type { BodyFitting } from '../../src/lib/frames/body-fit-record.ts';
import { planBodyEdit } from '../../src/lib/frames/body-edit.ts';
import { applyBodyEdit } from '../../src/lib/frames/body-revision.ts';
import {
	buildPresentation,
	renderPresentation,
	resolvePreview
} from '../../src/studio/experience/presentation.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { decodePngBytes } from '../../src/lib/image/pngraw.ts';
import { cellHash } from '../../src/lib/rig/rig.ts';
import {
	actionHip,
	actionSeamLimits,
	actionSetScore,
	actionWaist,
	canExportLayerAction,
	composeLayeredAction,
	exportedActionDraws,
	exportOutfit,
	holdActionWalk,
	layerOffset,
	over,
	splitLower,
	splitUpper
} from '../../src/lib/runtime/paperdoll.js';
import { CURRENT_FORMAT, type Item, type Project } from '../../src/lib/store/manifest.ts';

async function bodyAPoses(direction: 'south' | 'east' | 'north' = 'south') {
	const root = new URL('../fixtures/bench/', import.meta.url);
	const { rig, rows, cols } = JSON.parse(readFileSync(new URL('bodyA.json', root), 'utf8')) as {
		rig: Project['manifest']['rig'];
		rows: string[];
		cols: string[];
	};
	const atlas = await decodePngBytes(readFileSync(new URL('bodyA.png', root)));
	const startRow = rows.indexOf(direction) * 64;
	return (clip: string, cell: number) => {
		const image = makeImg(64, 64);
		const column = cols.indexOf(`${clip}/${cell}`) * 64;
		for (let row = 0; row < 64; row++) {
			const offset = ((startRow + row) * atlas.w + column) * 4;
			image.data.set(atlas.data.subarray(offset, offset + 256), row * 256);
		}
		return { image, hip: actionHip(rig, clip, direction, cell)! };
	};
}

test('bodyA south walk 1 drops the walking hand and slash 1 keeps its below-waist hand', async () => {
	const pose = await bodyAPoses();
	const walk = pose('walk', 1),
		slash = pose('slash', 1);
	const lower = splitLower(walk.image, walk.hip);
	const upper = splitUpper(slash.image, slash.hip);
	const alpha = (x: number, y: number) => (y * 64 + x) * 4 + 3;
	const walkHand = alpha(23, 48),
		slashHand = alpha(38, 46),
		knee = alpha(29, 52);
	expect(walk.image.data[walkHand]).toBe(255);
	expect(lower.image.data[walkHand]).toBe(0);
	expect(lower.image.data[knee]).toBe(255);
	expect(slash.image.data[slashHand]).toBe(255);
	expect(upper.image.data[slashHand]).toBe(255);
	expect(upper.seamMask?.has((slashHand - 3) / 4)).toBe(false);
	expect(upper.image.data[knee]).toBe(0);
	expect(Math.abs(layerOffset(lower, upper).hipDeparture)).toBeLessThanOrEqual(1);
});

test('bodyA south placement stays within one pixel of both hips and changes by at most two per frame', async () => {
	const pose = await bodyAPoses();
	const fragments = (clip: string, split: typeof splitLower) =>
		Array.from({ length: 8 }, (_, cell) => {
			const { image, hip } = pose(clip, cell);
			return split(image, hip);
		});
	const lower = fragments('walk', splitLower);
	const upper = fragments('slash', splitUpper);
	const placements = lower.map((bottom) =>
		upper.map((top) => {
			const offset = layerOffset(bottom, top);
			for (const axis of ['x', 'y'] as const)
				expect(
					Math.abs(offset[axis] - Math.round(bottom.hip[axis] - top.hip[axis]))
				).toBeLessThanOrEqual(1);
			return offset;
		})
	);
	for (const [walk, actionPlacements] of placements.entries())
		for (const [action, current] of actionPlacements.entries()) {
			const nextWalk = (walk + 1) % lower.length;
			const nextAction = Math.min(action + 1, upper.length - 1);
			for (const next of [
				placements[nextWalk][action],
				placements[walk][nextAction],
				placements[nextWalk][nextAction]
			])
				for (const axis of ['x', 'y'] as const)
					expect(Math.abs(next[axis] - current[axis])).toBeLessThanOrEqual(2);
		}
});

test.each([
	{ direction: 'south', hipError: 0, worst: 7, median: 0, maxSharedShift: 0, fallback: null },
	{ direction: 'east', hipError: 0, worst: 6, median: 3, maxSharedShift: 2, fallback: null },
	{ direction: 'north', hipError: 0, worst: 7, median: 0, maxSharedShift: 0, fallback: null },
	{ direction: 'south', hipError: 4, worst: 7, median: 1, maxSharedShift: 3, fallback: 'seam' }
] as const)(
	'scores bodyA $direction with a $hipError px hip error',
	async ({ direction, hipError, ...expected }) => {
		const pose = await bodyAPoses(direction);
		const lower = Array.from({ length: 8 }, (_, cell) => {
			const { image, hip } = pose('walk', cell);
			return splitLower(image, hip);
		});
		const upper = Array.from({ length: 8 }, (_, cell) => {
			const { image, hip } = pose('slash', cell);
			if (cell === 3) hip.hip.x += hipError;
			return splitUpper(image, hip);
		});
		const pairs = lower.flatMap((bottom) => upper.map((top) => layerOffset(bottom, top)));
		expect(actionSetScore(pairs, 64)).toEqual(expected);
	}
);

function pixels(left: number, top: number, width: number, height: number, red: number) {
	const image = makeImg(64, 64);
	for (let x = left; x < left + width; x++)
		for (let y = top; y < top + height; y++) image.data.set([red, 0, 0, 255], (y * 64 + x) * 4);
	return image;
}

async function fixture(): Promise<Project> {
	const body = pixels(26, 14, 12, 37, 70);
	const boot = pixels(26, 46, 12, 5, 20);
	const weapon = pixels(38, 35, 12, 2, 200);
	weapon.data.set([201, 0, 0, 255], 63 * 4);
	const wrongBoot = pixels(26, 46, 12, 5, 100);
	const walkWeapon = pixels(8, 34, 5, 3, 190);
	const trousers = pixels(24, 30, 5, 18, 120);
	const cape = pixels(29, 39, 11, 4, 150);
	const capeFront = pixels(48, 22, 1, 1, 160);
	const [
		baseHash,
		bootHash,
		weaponHash,
		otherBoot,
		walkWeaponHash,
		trousersHash,
		capeHash,
		frontHash
	] = await Promise.all(
		[body, boot, weapon, wrongBoot, walkWeapon, trousers, cape, capeFront].map(cellHash)
	);
	const item = (id: string, slot: string, walk = baseHash, attack = walk): Item => ({
		id,
		name: id,
		slot,
		baseHash,
		status: 'accepted',
		mirror: 'flip',
		materials: [],
		prompt: '',
		provenance: [],
		// Equipment records the cells it covers (manifest-spec); the base has none.
		...(slot === 'body'
			? {}
			: { coverage: ['walk/south/0', 'walk/south/1', 'slash/south/0', 'slash/south/1'] }),
		layers: [
			{
				id: 'main',
				role: slot === 'back' ? 'bg' : 'fg',
				z: slot === 'back' ? 1 : slot === 'body' ? 10 : 20,
				cells: { walk: { south: [walk, walk] }, slash: { south: [attack, attack] } }
			}
		]
	});
	const capeItem = item('cape', 'back', walkWeaponHash, capeHash);
	capeItem.layers[0].id = 'bg';
	capeItem.layers.push({
		...capeItem.layers[0],
		id: 'fg',
		role: 'fg',
		z: 20,
		cells: { walk: { south: [frontHash, frontHash] }, slash: { south: [frontHash, frontHash] } }
	});
	return {
		images: new Map([
			[baseHash, body],
			[bootHash, boot],
			[weaponHash, weapon],
			[otherBoot, wrongBoot],
			[walkWeaponHash, walkWeapon],
			[trousersHash, trousers],
			[capeHash, cape],
			[frontHash, capeFront]
		]),
		manifest: {
			format: CURRENT_FORMAT,
			name: 'Layered fixture',
			app: 'test',
			materials: [],
			presets: [],
			rig: {
				cell: { w: 64, h: 64 },
				pivot: { x: 32, y: 51 },
				baseItem: 'base',
				baseHash,
				directions: [{ id: 'south' }],
				animations: ['walk', 'slash'].map((id) => ({
					id,
					cells: 2,
					loop: id === 'walk',
					frames: [
						{ cell: 0, ms: 50 },
						{ cell: 1, ms: 50 }
					]
				})),
				anchors: {
					hip: {
						walk: {
							south: [
								[32, 32],
								[32, 32]
							]
						},
						slash: {
							south: [
								[32, 32],
								[32, 33]
							]
						}
					}
				}
			},
			slots: [
				{ id: 'body', class: 'base', z: 10 },
				{ id: 'feet', class: 'worn', z: 20 },
				{ id: 'legs', class: 'worn', z: 20 },
				{ id: 'back', class: 'worn', z: 1 },
				{ id: 'main_hand', class: 'held', z: 25 }
			],
			items: [
				item('base', 'body'),
				item('boots', 'feet', bootHash, otherBoot),
				item('sword', 'main_hand', walkWeaponHash, weaponHash),
				item('trousers', 'legs', trousersHash, otherBoot),
				capeItem
			]
		}
	};
}

test('registration triggers a fit even for a one-pixel shift from an infinite seam', () => {
	const image = pixels(26, 14, 12, 37, 70);
	const geometry = { hip: { x: 32, y: 32 }, feet: [], source: 'anchor' } as const;
	const lower = splitLower(image, { ...geometry, feet: [] });
	const upper = splitUpper(image, { ...geometry, feet: [] });
	upper.hip = { x: 32, y: 33 };
	expect(layerOffset(lower, upper)).toEqual({
		x: 0,
		y: 0,
		seam: 0,
		sharedShift: 0,
		source: 'fit',
		hipDeparture: 1,
		hipDepartureX: 0
	});
	expect(actionWaist(-14)).toBe(-4);
	expect(actionWaist(14)).toBe(4);
});

test('chooses a near-equal seam that avoids an invalid shared shift', () => {
	const hip = { x: 35, y: 32 };
	const lower = { image: pixels(30, 32, 10, 10, 70), hip, waist: 32, source: 'anchor' as const };
	const above = pixels(34, 31, 10, 1, 70);
	over(above, pixels(33, 30, 13, 1, 70));
	const upper = { image: above, hip, waist: 32, source: 'anchor' as const };
	expect(layerOffset(lower, upper, 92)).toMatchObject({ x: -1, y: 1, seam: 7, sharedShift: 2 });
});

test.each([
	{ seams: [8, 0, 5, 3], worst: 8, median: 4, fallback: null },
	{ seams: [9, 0, 5, 3], worst: 9, median: 4, fallback: 'seam' },
	{ seams: [8, 0, 6, 4], worst: 8, median: 5, fallback: 'seam' },
	{ seams: [0, 0, Infinity], worst: Infinity, median: 0, fallback: 'seam' }
])('scores the set $seams = $worst / $median', ({ seams, ...score }) => {
	expect(
		actionSetScore(
			seams.map((seam) => ({ seam, sharedShift: 0 })),
			92
		)
	).toEqual({
		...score,
		maxSharedShift: 0
	});
});

test.each([
	{ shift: 3, sharedShift: 2, fallback: null },
	{ shift: -3, sharedShift: 2, fallback: null },
	{ shift: 4, sharedShift: 3, fallback: 'seam' },
	{ shift: -4, sharedShift: 3, fallback: 'seam' }
])(
	'scores a $sharedShift px shared shift after fitting from $shift px',
	({ shift, sharedShift, fallback }) => {
		const geometry = { hip: { x: 32, y: 32 }, feet: [], source: 'anchor' } as const;
		const lower = splitLower(pixels(27, 14, 10, 37, 70), { ...geometry, feet: [] });
		const upper = splitUpper(pixels(27 + shift, 14, 10, 37, 70), { ...geometry, feet: [] });
		const pair = layerOffset(lower, upper);
		expect(pair).toMatchObject({ seam: 2 * sharedShift, sharedShift });
		expect(actionSetScore([pair, { seam: 0, sharedShift: 0 }], 92)).toMatchObject({
			worst: 2 * sharedShift,
			median: sharedShift,
			maxSharedShift: sharedShift,
			fallback
		});
	}
);

test.each(['one failing seam pair', 'one unusable limb split', 'missing action hips'] as const)(
	'%s makes the whole action full-body in Live and exports',
	async (caseName) => {
		const project = await fixture();
		const frame = { w: 64, h: 64, x: 32, y: 51 };
		const base = project.manifest.items[0];
		const wideWalk = pixels(24, 14, 16, 37, 70);
		const narrowSlash = pixels(29, 14, 6, 37, 70);
		const missingHip = caseName === 'missing action hips';
		const missingLegs = caseName === 'one unusable limb split';
		if (missingHip) delete project.manifest.rig.anchors!.hip!.slash.south;
		else
			for (const [clip, image] of missingLegs
				? ([['walk', pixels(32, 14, 1, 18, 70)]] as const)
				: ([
						['walk', wideWalk],
						['slash', narrowSlash]
					] as const)) {
				const hash = await cellHash(image);
				project.images.set(hash, image);
				base.layers[0].cells![clip].south![1] = hash;
			}
		const rejected: number[][] = [];
		for (const walkCell of [0, 1])
			for (const actionCell of [0, 1]) {
				const walk = { clip: 'walk', direction: 'south', cell: walkCell } as const;
				const action = { ...walk, clip: 'slash', cell: actionCell };
				const fragment = (pose: typeof walk | typeof action, split: typeof splitLower) =>
					split(
						project.images.get(base.layers[0].cells![pose.clip].south![pose.cell]!)!,
						actionHip(project.manifest.rig, pose.clip, pose.direction, pose.cell)!
					);
				if (
					!missingHip &&
					layerOffset(fragment(walk, splitLower), fragment(action, splitUpper)).seam >
						actionSeamLimits(64).worst
				)
					rejected.push([walkCell, actionCell]);
				const result = composeLayeredAction(project, {}, walk, action, 0, frame);
				expect(result.fallback).toBe(missingHip ? 'hip' : 'seam');
				expect(result.image).toBeNull();
			}
		expect(rejected).toEqual(
			missingHip
				? []
				: missingLegs
					? [
							[1, 0],
							[1, 1]
						]
					: [[1, 1]]
		);
		const result = await exportFiles(project, {
			engines: ['phaser'],
			baked: false,
			actionLayering: { waist: 0, walk: ['walk'], attacks: ['slash'] }
		});
		expect(result.errors).toEqual([]);
		const manifest = JSON.parse(
			new TextDecoder().decode(result.entries.find(({ name }) => name === 'manifest.json')?.data)
		) as Project['manifest'];
		expect(manifest.actionLayers?.pairs ?? []).toEqual([]);
		for (const cell of [0, 1]) {
			const walk = { clip: 'walk', direction: 'south', cell } as const;
			const action = { ...walk, clip: 'slash' };
			const draws = exportedActionDraws(manifest, {}, action, walk, true);
			expect(draws.map(({ clip, part }) => [clip, part])).toEqual([['slash', null]]);
		}
	}
);

test('Live shares shaped body trimming and keeps the attack sword and walk boots', async () => {
	const project = await fixture();
	const frame = { w: 64, h: 64, x: 32, y: 51 };
	const walk = { clip: 'walk', direction: 'south', cell: 0 } as const;
	const attack = { ...walk, clip: 'slash' };
	const items = { feet: 'boots', main_hand: 'sword', legs: 'trousers', back: 'cape' };
	expect(actionHip(project.manifest.rig, 'walk', 'south', 0)).toMatchObject({
		source: 'anchor',
		hip: { x: 32.5, y: 32.5 }
	});
	const render = () => composeLayeredAction(project, items, walk, attack, 0, frame);
	const first = render();
	expect(first.fallback).toBeNull();
	const red = (result: typeof first, x: number, y: number) =>
		result.image?.data[
			((y + result.frame.y - frame.y) * result.frame.w + x + result.frame.x - frame.x) * 4
		];
	expect(red(first, 30, 50)).toBe(20);
	expect(red(first, 45, 35)).toBe(200);
	expect(red(first, 9, 35)).toBe(0);
	expect(red(first, 24, 30)).toBe(120);
	expect(red(first, 30, 40)).toBe(70);
	expect(red(first, 38, 40)).toBe(150);
	const next = composeLayeredAction(
		project,
		items,
		{ ...walk, cell: 1 },
		{ ...attack, cell: 1 },
		0,
		frame
	);
	expect(next.fallback).toBeNull();
	expect(next.frame).toEqual(first.frame);
	expect(first.frame).toEqual({ w: 64, h: 66, x: 32, y: 52 });
	expect(red(next, 45, 34)).toBe(200);
	expect(red(next, 63, -1)).toBe(201);
	expect(render()).toEqual(first);
	expect(
		composeLayeredAction(project, items, walk, { ...attack, direction: 'east' }, 0, frame).fallback
	).toBe('direction');
});

test.each([
	[25, false],
	[10, false],
	[25, true]
] as const)(
	'a knee covers only the drawn rear blade at depth %i (reversed west layers: %s)',
	async (depth, reversed) => {
		const p = await fixture();
		const { rig, items, slots } = p.manifest;
		const [body] = items[0].layers;
		const knee = pixels(24, 39, 2, 1, 70);
		over(knee, p.images.get(rig.baseHash)!);
		const kneeHash = await cellHash(knee);
		p.images.set(kneeHash, knee);
		body.cells!.walk!.south![1] = kneeHash;
		body.cells!.default = { south: [rig.baseHash] };
		// The slash rides one pixel higher on the walk. The knee only reaches the translated blade.
		rig.anchors!.hip!.slash!.south![0] = [32, 33];
		rig.directions.push({ id: 'west', mirrorOf: 'south' });
		rig.animations.unshift({ id: 'default', cells: 1, loop: true, frames: [{ cell: 0, ms: 50 }] });
		rig.anchors!.hand_r = {
			default: { south: [[25, 36]] },
			slash: {
				south: [
					[25, 36],
					[25, 36]
				]
			}
		};
		slots.find((s) => s.id === 'main_hand')!.anchor = 'hand_r';
		if (reversed)
			slots.find((s) => s.id === 'main_hand')!.zOverrides = [
				{ dir: 'west', anim: 'slash', layer: 'fg', z: 1 },
				{ dir: 'west', anim: 'slash', layer: 'bg', z: 25 }
			];
		const blade = pixels(20, 40, 6, 1, 200);
		blade.data.set([200, 0, 0, 128], (40 * 64 + 25) * 4);
		const hash = await cellHash(blade);
		p.images.set(hash, blade);
		const sword = items.find((it) => it.id === 'sword')!;
		// The first slash cell follows Standing. The second has identical pixels, deliberately drawn behind.
		sword.coverage = ['default/south/0', 'slash/south/1'];
		sword.follow = 'move';
		sword.layers = [
			{
				id: 'fg',
				role: 'fg',
				z: depth,
				cells: { default: { south: [null] }, slash: { south: [null, null] } }
			},
			{
				id: 'bg',
				role: 'bg',
				z: 1,
				cells: { default: { south: [hash] }, slash: { south: [hash, hash] } }
			}
		];
		// Stowing changes nothing for an item kept in the hand, a walking attack included.
		sword.keepInHand = true;
		const a = buildPresentation(p);
		const red = (cell: number, x: number, direction: 'south' | 'west' = 'south') => {
			const walk = resolvePreview(a, { clip: 'walk', direction });
			const slash = resolvePreview(a, { clip: 'slash', direction });
			const [result, stowed] = [false, true].map((put) =>
				renderPresentation(
					a,
					{ main_hand: 'sword' },
					slash,
					cell,
					undefined,
					{ pose: walk, cell: 1, waist: 0 },
					put
				)
			);
			expect(result.attackLayered).toBe(true);
			expect(stowed.attackLayered).toBe(true);
			expect(stowed.image!.data).toEqual(result.image!.data);
			return result.image!.data[
				((39 + result.frame.y - 51) * result.frame.w + x + result.frame.x - 32) * 4
			];
		};
		expect(red(1, 24)).toBe(70);
		expect(red(0, 24)).toBe(200);
		expect(red(0, 25)).toBe(135);
		expect(red(0, 63 - 25, 'west')).toBe(135);
		const files = await exportFiles(p, {
			engines: ['javascript'],
			baked: false,
			actionLayering: { waist: 0, walk: ['walk'], attacks: ['slash'] }
		});
		expect(files.errors).toEqual([]);
		const file = (name: string) => files.entries.find((entry) => entry.name === name)!.data;
		const m = JSON.parse(new TextDecoder().decode(file('manifest.json'))) as Project['manifest'];
		expect(m.export?.rows).toEqual(reversed ? undefined : ['south']);
		const [front, back] = m.items.find((it) => it.id === 'sword')!.layers;
		const alpha = async (name: string) => {
			const sheet = await decodePngBytes(file(name));
			return [23, 24, 25, 64 + 24].map((x) => sheet.data[(40 * sheet.w + x) * 4 + 3]);
		};
		expect(await alpha(front.actionSheets!.upper!.slash)).toEqual([0, 255, 128, 0]);
		expect(await alpha(back.actionSheets!.upper!.slash)).toEqual([255, 0, 0, 255]);
		const [stowedFront, stowedBack] = m.items.find((it) => it.id === 'sword@stowed')!.layers;
		expect(await alpha(stowedFront.actionSheets!.upper!.slash)).toEqual([0, 255, 128, 0]);
		expect(await alpha(stowedBack.actionSheets!.upper!.slash)).toEqual([255, 0, 0, 255]);
		expect(await alpha(back.sheets!.slash)).toEqual([255, 255, 128, 255]);
		if (reversed) {
			const west = async (name: string) => {
				const sheet = await decodePngBytes(file(name));
				return sheet.data[((64 + 40) * sheet.w + 63 - 25) * 4 + 3];
			};
			expect(await west(front.actionSheets!.upper!.slash)).toBe(0);
			expect(await west(back.actionSheets!.upper!.slash)).toBe(128);
		}
	}
);

test('Studio layers matching accepted fitting selections and falls back on mixed source cells', async () => {
	const original = await fixture();
	for (const item of original.manifest.items.slice(1))
		item.coverage = ['walk/south/0', 'walk/south/1', 'slash/south/0', 'slash/south/1'];
	const edit = async (project: Project, clip: string, fitting?: BodyFitting) => {
		const body = project.manifest.items[0];
		const source = project.images.get(body.layers[0].cells![clip].south![1]!)!;
		const after = { ...source, data: source.data.slice() };
		after.data[(20 * 64 + 32) * 4]++;
		const plan = (await planBodyEdit(
			project,
			{ clip, direction: 'south', cell: 1 },
			source,
			after
		))!;
		const next = await applyBodyEdit(project, plan, clip + '-edit', fitting);
		return {
			project: { manifest: next.manifest, images: new Map([...project.images, ...next.images]) },
			fitting: next.bodyFitting
		};
	};
	const walkEdit = await edit(original, 'walk');
	const accepted = await edit(walkEdit.project, 'slash', walkEdit.fitting);
	const assets = buildPresentation(accepted.project, { bodyFitting: accepted.fitting });
	const walk = resolvePreview(assets, { clip: 'walk', direction: 'south' });
	const attack = resolvePreview(assets, { clip: 'slash', direction: 'south' });
	const outfit = { feet: 'boots', main_hand: 'sword' };
	const render = (lowerCell: number, upperCell: number) =>
		renderPresentation(assets, outfit, attack, upperCell, undefined, {
			pose: walk,
			cell: lowerCell,
			waist: 0
		});
	const red = (result: ReturnType<typeof render>, x: number, y: number) =>
		result.image?.data[((y + result.frame.y - 51) * result.frame.w + x + result.frame.x - 32) * 4];

	const wearing = render(0, 0);
	expect(wearing.attackLayered).toBe(true);
	expect(red(wearing, 30, 50)).toBe(20); // gait boots
	expect(red(wearing, 45, 35)).toBe(200); // action sword
	const pending = render(1, 1);
	expect(pending.attackLayered).toBe(true);
	expect(red(pending, 30, 50)).toBe(70);
	expect(red(pending, 45, 34)).toBe(0);

	const pendingAction = render(0, 1);
	expect(pendingAction.attackFallback).toBe('fitting');
	expect(red(pendingAction, 30, 50)).toBe(70);
	expect(red(pendingAction, 45, 35)).toBe(0);
	const pendingGait = render(1, 0);
	expect(pendingGait.attackFallback).toBe('fitting');
	expect(red(pendingGait, 30, 50)).toBe(100); // ordinary action boots, no gait boots
	expect(red(pendingGait, 45, 35)).toBe(200);
	expect(render(0, 0).image).toEqual(wearing.image);
	expect(outfit).toEqual({ feet: 'boots', main_hand: 'sword' });
});

test('exports ship precut source layers and exact integer hip registration only when enabled', async () => {
	const p = await fixture();
	const opts = { engines: ['phaser', 'gdevelop', 'godot', 'unity'] as const, baked: false };
	const off = await exportFiles(p, { ...opts, engines: ['phaser'] });
	expect(off.entries.some((f) => f.name.match(/\.(lower|upper)\.png$/))).toBe(false);
	expect(off.errors).toEqual([]);
	const on = await exportFiles(p, {
		...opts,
		engines: [...opts.engines],
		actionLayering: { waist: 0, walk: ['walk'], attacks: ['slash'] }
	});
	expect(on.errors).toEqual([]);
	const text = (name: string) =>
		new TextDecoder().decode(on.entries.find((f) => f.name === name)?.data);
	const m = JSON.parse(text('manifest.json')) as Project['manifest'];
	expect(m.actionLayers?.planes[0].anchors[0].cells).toEqual([
		[33, 33],
		[33, 33]
	]);
	expect(m.actionLayers?.pairs[0]).toMatchObject({
		blocked: [],
		cells: Array.from({ length: 4 }, () => ({ x: 0, y: 0 }))
	});
	expect(
		on.entries.filter(({ name }) => name.match(/\.(lower|upper)\.png$/)).map(({ name }) => name)
	).toEqual(['layers/base/walk.lower.png', 'layers/base/slash.upper.png']);
	expect(m.items.find(({ id }) => id === 'base')?.layers[0].actionSheets).toEqual({
		lower: { walk: 'layers/base/walk.lower.png' },
		upper: { slash: 'layers/base/slash.upper.png' }
	});
	expect(m.items.find(({ id }) => id === 'sword')?.layers[0].actionSheets?.upper?.slash).toBe(
		'layers/sword/slash.png'
	);
	const upper = on.entries.find((f) => f.name === 'layers/base/slash.upper.png');
	expect(upper).toBeDefined();
	const image = await decodePngBytes(upper!.data);
	expect(image.data[(40 * image.w + 32) * 4 + 3]).toBe(0);
	const walk = { clip: 'walk', direction: 'south', cell: 0 } as const;
	const attack = { ...walk, clip: 'slash' };
	const draws = exportedActionDraws(
		m,
		{ feet: 'boots', main_hand: 'sword', legs: 'trousers', back: 'cape' },
		attack,
		walk,
		true
	);
	expect(draws[0].item.id).toBe('cape');
	expect(draws.filter((d) => d.item.id === 'boots').map((d) => d.part)).toEqual(['lower']);
	expect(draws.filter((d) => d.item.id === 'sword').map((d) => d.part)).toEqual(['upper']);
	expect(draws.filter((d) => d.item.id === 'base').map((d) => d.part)).toEqual(['lower', 'upper']);
	expect(text('godot/paperdoll.gd')).toContain('func can_layer_action');
	expect(text('unity/Runtime/Paperdoll.cs')).toContain('public string PlayAction');
	expect(text('gdevelop/game.json')).toContain('upper_PD_');

	// JavaScript reads the same prepared fragments and keeps the gait clock underneath the action.
	const js = await exportFiles(p, {
		engines: ['javascript'],
		baked: false,
		actionLayering: { waist: 0, walk: ['walk'], attacks: ['slash'] }
	});
	expect(js.errors).toEqual([]);
	const files = new Map(js.entries.map(({ name, data }) => [name, data]));
	const module = Buffer.from(files.get('javascript/paperdoll.mjs')!);
	const { loadPaperdoll, Paperdoll } = await import(
		`data:text/javascript;base64,${module.toString('base64')}`
	);
	const root = 'https://example.test/hero/';
	const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
		const bytes = files.get(String(url).slice(root.length));
		return bytes ? new Response(bytes.slice()) : new Response(null, { status: 404 });
	});
	const asset = await loadPaperdoll(new URL('manifest.json', root)).finally(() =>
		fetch.mockRestore()
	);
	const doll = new Paperdoll(asset, {
		items: { feet: 'boots', main_hand: 'sword', legs: 'trousers', back: 'cape' },
		variants: {}
	});
	doll.play('walk', 'south');
	expect(doll.playAction('slash', 'south')).toBe('full');
	expect(
		doll.layers().every(({ sheet }: { sheet: string }) => !sheet.match(/\.(lower|upper)\.png$/))
	).toBe(true);
	const actionFrame = doll.frame();
	expect(() => doll.playAction('missing', 'south')).toThrow('unavailable');
	expect(doll.frame()).toBe(actionFrame);
	doll.cancelAction();
	expect(doll.actionPlaying).toBe(false);
	expect(doll.cell).toBe(0);
	doll.setActionLayering(true);
	expect(doll.playAction('slash', 'south')).toBe('layered');
	expect(
		doll
			.layers()
			.map(({ sheet }: { sheet: string }) => sheet)
			.filter((sheet: string) => sheet.match(/\.(lower|upper)\.png$/))
	).toEqual(['layers/base/walk.lower.png', 'layers/base/slash.upper.png']);
	const frame = doll.frame();
	const studio = composeLayeredAction(
		p,
		{ feet: 'boots', main_hand: 'sword', legs: 'trousers', back: 'cape' },
		walk,
		attack,
		0,
		frame
	);
	expect(studio.fallback).toBeNull();
	const aligned = makeImg(studio.frame.w, studio.frame.h);
	over(aligned, frame, studio.frame.x - frame.x, studio.frame.y - frame.y);
	expect(aligned.data).toEqual(studio.image?.data);
	doll.update(50);
	expect(doll.actionPlaying).toBe(true);
	expect(doll.cell).toBe(1);
	doll.update(1000);
	expect(doll.actionPlaying).toBe(false);

	// A descriptor-only host can steer the gait and keep the last compatible lower pose.
	const manifest = structuredClone(asset.manifest) as Project['manifest'];
	manifest.rig.directions.push({ id: 'east' });
	manifest.rig.animations.find(({ id }) => id === 'walk')!.directions!.push('east');
	manifest.actionLayers!.pairs[0].blocked.push('boots');
	const steered = new Paperdoll({ manifest });
	steered.play('walk', 'south');
	steered.setActionLayering(true);
	expect(steered.playAction('slash', 'south')).toBe('layered');
	const lower = () =>
		steered.layers().find(({ sheet }: { sheet: string }) => sheet.endsWith('.lower.png'));
	steered.setDirection('east');
	steered.update(50);
	expect(lower().sx).toBe(0);
	steered.setDirection('south');
	expect(lower().sx).toBe(64);
	steered.equip('feet', 'boots');
	expect(lower()).toBeUndefined();
	steered.equip('feet', null);
	expect(lower()).toBeUndefined();
	expect(steered.actionPlaying).toBe(true);
	expect(steered.playAction('slash', 'south')).toBe('layered');
});

test('an attack made from the walk layers over the walking legs in exports, as in Play mode', async () => {
	const result = await exportFiles(await fixture(), {
		engines: ['javascript'],
		baked: false,
		roles: { attack: [{ clip: 'walk~attack', directions: ['south'] }] },
		actionLayering: { waist: 0, walk: ['walk'], attacks: ['walk~attack'] }
	});
	expect(result.errors).toEqual([]);
	const files = new Map(result.entries.map(({ name, data }) => [name, data]));
	const m = JSON.parse(new TextDecoder().decode(files.get('manifest.json'))) as Project['manifest'];
	expect(
		m.actionLayers?.pairs.map(({ walk, action, direction }) => [walk, action, direction])
	).toEqual([['walk', 'walk-attack', 'south']]);
	expect(files.has('layers/base/walk-attack.upper.png')).toBe(true);
	const module = Buffer.from(files.get('javascript/paperdoll.mjs')!);
	const { loadPaperdoll, Paperdoll } = await import(
		`data:text/javascript;base64,${module.toString('base64')}`
	);
	const root = 'https://example.test/hero/';
	const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
		const bytes = files.get(String(url).slice(root.length));
		return bytes ? new Response(bytes.slice()) : new Response(null, { status: 404 });
	});
	const asset = await loadPaperdoll(new URL('manifest.json', root)).finally(() =>
		fetch.mockRestore()
	);
	const doll = new Paperdoll(asset);
	doll.play('walk', 'south');
	doll.setActionLayering(true);
	expect(doll.canLayerAction('walk-attack', 'south')).toBe(true);
	expect(doll.playAction('walk-attack', 'south')).toBe('layered');
});

test('a compact export draws a mirrored layered action exactly as the full export does', async () => {
	const p = withGearCoverageGaps(await fixture());
	p.manifest.rig.directions.push({ id: 'west', mirrorOf: 'south' });
	// Raised arms left of the pivot make both precut fragments asymmetric, so a missing or misplaced flip shows.
	const base = p.manifest.items[0].layers[0].cells!;
	const arms = structuredClone(p.images.get(base.slash.south![0]!)!);
	arms.data.set([90, 0, 0, 255], (20 * 64 + 20) * 4);
	arms.data.set([90, 0, 0, 255], (49 * 64 + 22) * 4);
	const armsHash = await cellHash(arms);
	p.images.set(armsHash, arms);
	base.slash.south = [armsHash, armsHash];
	const load = async (mirroredFrames: boolean) => {
		const exported = await exportFiles(p, {
			engines: ['javascript'],
			baked: false,
			mirroredFrames,
			actionLayering: { waist: 0, walk: ['walk'], attacks: ['slash'] }
		});
		expect(exported.errors).toEqual([]);
		const files = new Map(exported.entries.map(({ name, data }) => [name, data]));
		const module = Buffer.from(files.get('javascript/paperdoll.mjs')!);
		const { loadPaperdoll, Paperdoll } = await import(
			`data:text/javascript;base64,${module.toString('base64')}`
		);
		const root = 'https://example.test/hero/';
		const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
			const bytes = files.get(String(url).slice(root.length));
			return bytes ? new Response(bytes.slice()) : new Response(null, { status: 404 });
		});
		const asset = await loadPaperdoll(new URL('manifest.json', root)).finally(() =>
			fetch.mockRestore()
		);
		const doll = new Paperdoll(asset);
		doll.setActionLayering(true);
		return { rows: asset.manifest.export.rows, doll };
	};
	const compact = await load(false),
		full = await load(true);
	expect(compact.rows).toEqual(['south']);
	expect(full.rows).toBeUndefined();
	for (const direction of ['west', 'south']) {
		for (const { doll } of [compact, full]) {
			doll.play('walk', direction, true);
			expect(doll.playAction('slash', direction)).toBe('layered');
		}
		for (let step = 0; step < 4; step++) {
			const fragments = compact.doll
				.layers()
				.filter(({ sheet }: { sheet: string }) => /\.(lower|upper)\.png$/.test(sheet));
			expect(fragments).toHaveLength(2);
			expect(
				fragments.every(({ flipX }: { flipX: boolean }) => flipX === (direction === 'west'))
			).toBe(true);
			expect(compact.doll.frame(), `${direction} step ${step}`).toEqual(full.doll.frame());
			for (const { doll } of [compact, full]) doll.update(30);
		}
	}
});

function withGearCoverageGaps(project: Project) {
	const [, boots, , trousers, cape] = project.manifest.items;
	delete cape.layers[0].cells!.slash;
	delete boots.layers[0].cells!.slash;
	delete trousers.layers[0].cells!.walk;
	return project;
}

test('only gear visible through the full attack can block the layered attack', async () => {
	const project = withGearCoverageGaps(await fixture());
	const walk = { clip: 'walk', direction: 'south', cell: 0 } as const;
	const action = { ...walk, clip: 'slash' };
	const frame = { w: 64, h: 64, x: 32, y: 51 };
	const gear = { back: 'cape', feet: 'boots' };
	const plain = composeLayeredAction(project, {}, walk, action, 0, frame);
	expect(plain.image).not.toBeNull();
	expect(composeLayeredAction(project, gear, walk, action, 0, frame)).toEqual(plain);
	expect(
		composeLayeredAction(project, { ...gear, legs: 'trousers' }, walk, action, 0, frame)
	).toMatchObject({ image: null, fallback: 'gear-loss' });
	const files = await exportFiles(project, {
		engines: ['phaser'],
		baked: false,
		actionLayering: { waist: 0, walk: ['walk'], attacks: ['slash'] }
	});
	expect(files.errors).toEqual([]);
	const manifest = JSON.parse(
		new TextDecoder().decode(files.entries.find(({ name }) => name === 'manifest.json')!.data)
	);
	// Every clip's facing lists the gear Play mode hides there, the action's included.
	expect(manifest.export.omissions).toEqual([
		{ clip: 'walk', direction: 'south', items: ['trousers'] },
		{ clip: 'slash', direction: 'south', items: ['boots', 'cape'] }
	]);
	expect(manifest.actionLayers.omissions).toBeUndefined();
	// The export notes name exactly the gear the omissions hide.
	expect(
		files.warnings.filter((text) => text.includes('No frames') || text.includes('frames are empty'))
	).toEqual([
		'trousers: No frames for walk facing south.',
		'boots: No frames for slash facing south.',
		'cape: No frames for slash facing south.'
	]);
	expect(manifest.actionLayers.pairs[0].blocked).toEqual(['trousers']);
	for (const layered of [true, false])
		expect(
			exportedActionDraws(manifest, gear, action, walk, layered).map(({ item }) => item.id)
		).toEqual(layered ? ['base', 'base'] : ['base']);
	const turned = holdActionWalk(walk, { ...walk, direction: 'east', cell: 1 }, action.direction);
	const drawCells = (lower: typeof turned, upperCell: number, layered = true) =>
		exportedActionDraws(manifest, gear, { ...action, cell: upperCell }, lower, layered).map(
			({ part, direction, cell }) => [part, direction, cell]
		);
	expect(drawCells(turned, 1)).toEqual([
		['lower', 'south', 0],
		['upper', 'south', 1]
	]);
	const resumed = holdActionWalk(turned, { ...walk, cell: 1 }, action.direction);
	expect(drawCells(resumed, 1)).toEqual([
		['lower', 'south', 1],
		['upper', 'south', 1]
	]);
	const supported = canExportLayerAction(
		manifest,
		{ ...gear, legs: 'trousers' },
		walk.clip,
		walk.direction,
		action.clip
	);
	expect(supported).toBe(false);
	expect(drawCells(resumed, 1, supported)).toEqual([[null, 'south', 1]]);
});

test.each([
	[48, 8, 4, 2],
	[92, 8, 4, 2],
	[128, 11, 6, 3],
	[256, 22, 11, 6]
])('scales seam gates to a %i px cell', (width, worst, median, shared) => {
	expect(actionSeamLimits(width)).toEqual({ worst, median, shared });
	const pairs = [
		{ seam: 0, sharedShift: 0 },
		{ seam: median, sharedShift: 0 },
		{ seam: worst, sharedShift: shared }
	];
	expect(actionSetScore(pairs, width).fallback).toBeNull();
	for (const [index, score] of [
		[2, { seam: worst + 1, sharedShift: shared }],
		[1, { seam: median + 1, sharedShift: 0 }],
		[2, { seam: worst, sharedShift: shared + 1 }]
	] as const)
		expect(actionSetScore(pairs.with(index, score), width).fallback).toBe('seam');
});

test.each([46.5, 47.5])(
	'recovers an off-silhouette hip at y=%f at the top of the Bonequin East walk 4 shape',
	(hipY) => {
		const image = pixels(29, 48, 4, 10, 70);
		const geometry = { hip: { x: 28.5, y: hipY }, feet: [], source: 'anchor' } as const;
		const lower = splitLower(image, { ...geometry, feet: [] });
		expect(lower).toMatchObject({ waist: 48, hip: { x: 29.5, y: 48.5 } });
		expect(lower.image.data[(48 * 64 + 29) * 4 + 3]).toBe(255);
		expect(
			splitLower(image, {
				...geometry,
				feet: [],
				alternatives: [{ hip: { x: 30.5, y: 49.5 }, source: 'measured' }]
			})
		).toMatchObject({ waist: 49, source: 'measured' });
	}
);

test.skipIf(!process.env.GODOT_BIN)(
	'Godot draws the precut stacks while the native walk clock stays active',
	async () => {
		const p = withGearCoverageGaps(await fixture());
		p.manifest.rig.directions.push({ id: 'west', mirrorOf: 'south' });
		const exported = await exportFiles(p, {
			engines: ['godot'],
			baked: false,
			actionLayering: { waist: 0, walk: ['walk'], attacks: ['slash'] }
		});
		expect(exported.errors).toEqual([]);
		const folder = mkdtempSync(join(tmpdir(), 'pixeldoll-action-godot-'));
		const godot = (...args: string[]) =>
			spawnSync(process.env.GODOT_BIN!, ['--headless', '--path', folder, ...args], {
				encoding: 'utf8',
				timeout: 40000,
				windowsHide: true,
				env: { ...process.env, APPDATA: folder, LOCALAPPDATA: folder, TEMP: folder, TMP: folder }
			});
		try {
			for (const { name, data } of exported.entries) {
				const path = join(folder, name);
				mkdirSync(dirname(path), { recursive: true });
				writeFileSync(path, data);
			}
			writeFileSync(
				join(folder, 'project.godot'),
				'config_version=5\n[rendering]\nrenderer/rendering_method="gl_compatibility"\n'
			);
			writeFileSync(
				join(folder, 'verify.gd'),
				`extends SceneTree
func _initialize():
	call_deferred("verify")
func verify():
	var doll = load("res://godot/Paperdoll.tscn").instantiate()
	root.add_child(doll)
	var ok = doll.play_anim("walk", "south") and doll.can_layer_action("slash", "south")
	ok = ok and doll.play_action("slash", "south") == "full" and doll.is_action_playing()
	ok = ok and doll.body.animation == "walk_south" and doll.body.is_playing()
	doll.set_action_layering(true)
	ok = ok and doll.play_action("slash", "south") == "layered"
	ok = ok and doll._action_nodes.size() >= 2
	ok = ok and doll._action_nodes[0].texture.atlas.resource_path.ends_with(".lower.png")
	ok = ok and doll._action_nodes[1].texture.atlas.resource_path.ends_with(".upper.png")
	ok = ok and doll.play_action("missing", "south") == "" and doll.is_action_playing()
	doll.set_action_layering(false)
	doll.body.frame = 1
	var lower_region = doll._action_nodes[0].texture.region
	var upper_region = doll._action_nodes[1].texture.region
	ok = ok and doll.set_direction("west") and doll.body.frame == 1
	doll.body.frame = 0
	doll._process(0.06)
	ok = ok and doll.is_action_playing() and doll._action_layered
	ok = ok and doll._action_nodes[0].visible and doll._action_nodes[0].texture.region == lower_region
	ok = ok and doll._action_nodes[1].visible and doll._action_nodes[1].texture.region.position.x != upper_region.position.x
	ok = ok and doll.set_direction("south") and doll.body.frame == 0
	ok = ok and doll._action_nodes[0].texture.region.position.x != lower_region.position.x
	ok = ok and doll._action_elapsed == 60.0
	doll._process(0.05)
	ok = ok and not doll.is_action_playing() and doll.body.is_visible() and doll.body.is_playing()
	doll.set_action_layering(true)
	ok = ok and doll.play_action("slash", "south") == "layered"
	ok = ok and doll.set_direction("west")
	ok = ok and doll.equip("back", "cape") and doll.equip("feet", "boots") and doll._action_layered and doll.is_action_playing()
	doll._process(0.01)
	ok = ok and doll._action_nodes.filter(func(node): return node.visible).size() == 2
	ok = ok and doll.equip("legs", "trousers") and not doll._action_layered and doll.is_action_playing()
	ok = ok and doll.equip("legs", "") and not doll._action_layered and doll.is_action_playing()
	ok = ok and doll.set_direction("south") and not doll._action_layered and doll._action_elapsed == 10.0
	# West mirrors south and the sheets store it once: a west action draws south's fragments flipped.
	ok = ok and not doll.manifest["export"]["rows"].has("west")
	doll.set_action_layering(true)
	ok = ok and doll.play_anim("walk", "west") and doll.play_action("slash", "west") == "layered"
	doll._process(0.01)
	var west_fragments = doll._action_nodes.filter(func(node): return node.visible)
	ok = ok and west_fragments.size() == 2 and west_fragments.all(func(node): return node.flip_h)
	ok = ok and doll.play_anim("walk", "south", true) and doll.play_action("slash", "south") == "layered"
	doll._process(0.01)
	ok = ok and doll._action_nodes.filter(func(node): return node.visible).all(func(node): return not node.flip_h)
	doll.set_action_layering(false)
	doll.play_anim("walk", "south")
	ok = ok and not doll.is_action_playing()
	print("ACTION_GODOT_PASS" if ok else "ACTION_GODOT_FAIL")
	quit(0 if ok else 1)
`
			);
			const imported = godot('--editor', '--import', '--quit');
			expect(imported.status, imported.stdout + imported.stderr).toBe(0);
			const result = godot('--fixed-fps', '60', '--script', 'verify.gd');
			expect(result.status, result.stdout + result.stderr).toBe(0);
			expect(result.stdout).toContain('ACTION_GODOT_PASS');
		} finally {
			rmSync(folder, { recursive: true, force: true });
		}
	},
	90000
);

test('exported dolls hide partly drawn gear for the whole clip facing, as Play mode does', async () => {
	const p = await fixture();
	const cape = p.manifest.items.find(({ id }) => id === 'cape')!;
	// The cape hides the trousers, and its back layer misses the second walk frame.
	cape.hides = ['legs'];
	const row = [cape.layers[0].cells!.walk!.south![0]];
	row.length = 2; // a hole: no entry, unlike null (authored transparency)
	cape.layers[0].cells!.walk!.south = row;
	const items = { feet: 'boots', main_hand: 'sword', legs: 'trousers', back: 'cape' };
	const js = await exportFiles(p, { engines: ['javascript'], baked: true });
	expect(js.errors).toEqual([]);
	const files = new Map(js.entries.map(({ name, data }) => [name, data]));
	const manifest = JSON.parse(new TextDecoder().decode(files.get('manifest.json')!));
	expect(manifest.export.omissions).toEqual([
		{ clip: 'walk', direction: 'south', items: ['cape'] }
	]);
	const module = Buffer.from(files.get('javascript/paperdoll.mjs')!);
	const { Paperdoll } = await import(`data:text/javascript;base64,${module.toString('base64')}`);
	const doll = new Paperdoll({ manifest }, { items, variants: {} });
	const worn = () => [...new Set(doll.layers().map(({ item }: { item: string }) => item))].sort();
	// Hidden for the whole walk, so the trousers it hides show; whole again in the attack.
	doll.play('walk', 'south');
	expect(worn()).toEqual(['base', 'boots', 'sword', 'trousers']);
	doll.update(50);
	expect(doll.cell).toBe(1);
	expect(worn()).toEqual(['base', 'boots', 'sword', 'trousers']);
	doll.play('slash', 'south');
	expect(worn()).toEqual(['base', 'boots', 'cape', 'sword']);
	expect(doll.playAction('walk', 'south')).toBe('full');
	expect(worn()).toEqual(['base', 'boots', 'sword', 'trousers']);
	// Studio's Play mode hides the same gear: the same outfit draws.
	const a = buildPresentation(p);
	for (const clip of ['walk', 'slash'])
		for (const cell of [0, 1]) {
			const shown = renderPresentation(
				a,
				items,
				resolvePreview(a, { clip, direction: 'south' }),
				cell
			);
			expect(shown.hiddenItems.map(({ id }) => id)).toEqual(clip === 'walk' ? ['cape'] : []);
			expect(
				Object.entries(shown.composition!.items)
					.filter(([, id]) => id)
					.sort()
			).toEqual(
				Object.entries(clip === 'walk' ? { ...items, back: null } : items)
					.filter(([, id]) => id)
					.sort()
			);
		}
	// A baked outfit sheet draws what the runtime draws.
	const sheet = bakedSheet(p, items, 'walk', undefined, (worn, dir) =>
		exportOutfit(manifest, worn, 'walk', dir)
	);
	expect(sheet.data).toEqual(bakedSheet(p, { ...items, back: null }, 'walk').data);
	expect(sheet.data).not.toEqual(bakedSheet(p, items, 'walk').data);
});

test('gear an attack leaves out no longer hides what blocks layering, in Studio and the exports', async () => {
	const project = withGearCoverageGaps(await fixture());
	const cape = project.manifest.items.find(({ id }) => id === 'cape')!;
	// The cape (missing from the attack) hides the trousers (missing from the walk).
	cape.hides = ['legs'];
	const walk = { clip: 'walk', direction: 'south', cell: 0 } as const;
	const action = { ...walk, clip: 'slash' };
	const frame = { w: 64, h: 64, x: 32, y: 51 };
	const gear = { back: 'cape', legs: 'trousers' };
	// Studio drops the cape for the attack, so the trousers show and block layering.
	const a = buildPresentation(project);
	const shown = renderPresentation(
		a,
		gear,
		resolvePreview(a, { clip: 'slash', direction: 'south' })
	);
	expect(shown.hiddenItems.map(({ id }) => id)).toEqual(['cape']);
	expect(
		composeLayeredAction(project, shown.composition!.items, walk, action, 0, frame)
	).toMatchObject({ image: null, fallback: 'gear-loss' });
	const files = await exportFiles(project, {
		engines: ['phaser'],
		baked: false,
		actionLayering: { waist: 0, walk: ['walk'], attacks: ['slash'] }
	});
	const manifest = JSON.parse(
		new TextDecoder().decode(files.entries.find(({ name }) => name === 'manifest.json')!.data)
	);
	expect(manifest.actionLayers.pairs[0].blocked).toEqual(['trousers']);
	expect(canExportLayerAction(manifest, gear, 'walk', 'south', 'slash')).toBe(false);
	expect(canExportLayerAction(manifest, { back: 'cape' }, 'walk', 'south', 'slash')).toBe(true);
});

test('an attack frame drawn empty on purpose keeps the gear in layered and full attacks alike', async () => {
	const project = await fixture();
	const sword = project.manifest.items.find(({ id }) => id === 'sword')!;
	// The sword swings out of view on the second frame: authored transparency, not a gap.
	sword.layers[0].cells!.slash!.south = [sword.layers[0].cells!.slash!.south![0], null];
	const walk = { clip: 'walk', direction: 'south', cell: 0 } as const;
	const action = { ...walk, clip: 'slash' };
	const frame = { w: 64, h: 64, x: 32, y: 51 };
	const a = buildPresentation(project);
	const full = renderPresentation(
		a,
		{ main_hand: 'sword' },
		resolvePreview(a, { clip: 'slash', direction: 'south' })
	);
	expect(full.hiddenItems).toEqual([]);
	const layered = composeLayeredAction(project, { main_hand: 'sword' }, walk, action, 0, frame);
	expect(layered.fallback).toBeNull();
	expect(layered.image!.data).not.toEqual(
		composeLayeredAction(project, {}, walk, action, 0, frame).image!.data
	);
	const files = await exportFiles(project, {
		engines: ['phaser'],
		baked: false,
		actionLayering: { waist: 0, walk: ['walk'], attacks: ['slash'] }
	});
	const manifest = JSON.parse(
		new TextDecoder().decode(files.entries.find(({ name }) => name === 'manifest.json')!.data)
	);
	expect(manifest.export.omissions).toBeUndefined();
	expect(manifest.actionLayers.pairs[0].blocked).toEqual([]);
});

test('a lower layer the walk tucks away entirely never blocks the layered attack', async () => {
	const project = await fixture();
	// The cape tucks the boots, and during the walk its long hem hides every boot pixel.
	const hem = pixels(20, 60, 24, 2, 150);
	const hemHash = await cellHash(hem);
	project.images.set(hemHash, hem);
	const cape = project.manifest.items.find(({ id }) => id === 'cape')!;
	cape.layers[0].cells!.walk!.south = [hemHash, hemHash];
	project.manifest.slots.find(({ id }) => id === 'back')!.clips = ['feet'];
	const walk = { clip: 'walk', direction: 'south', cell: 0 } as const;
	const action = { ...walk, clip: 'slash' };
	const frame = { w: 64, h: 64, x: 32, y: 51 };
	const gear = { back: 'cape', feet: 'boots' };
	const studio = composeLayeredAction(project, gear, walk, action, 0, frame);
	expect(studio.fallback).toBeNull();
	expect(studio.image).not.toBeNull();
	const files = await exportFiles(project, {
		engines: ['phaser'],
		baked: false,
		actionLayering: { waist: 0, walk: ['walk'], attacks: ['slash'] }
	});
	expect(files.errors).toEqual([]);
	const manifest = JSON.parse(
		new TextDecoder().decode(files.entries.find(({ name }) => name === 'manifest.json')!.data)
	);
	// The baked tuck variant stores the fully hidden walk cells as authored transparency, not gaps.
	const tucked = manifest.items.find(
		(item: Item) => item.variantOf === 'boots' && item.under === 'cape'
	);
	expect(tucked).toBeDefined();
	expect(manifest.export.omissions).toBeUndefined();
	expect(manifest.actionLayers.pairs[0].blocked).toEqual([]);
	expect(canExportLayerAction(manifest, gear, 'walk', 'south', 'slash')).toBe(true);
	const drawn = (layered: boolean) =>
		exportedActionDraws(manifest, gear, action, walk, layered).map(({ item }) => item.id);
	expect(drawn(true)).toContain(tucked.id);
	expect(drawn(false)).toContain(tucked.id);
});
