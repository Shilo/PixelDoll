import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import {
	addedMoves,
	billingCyclesNeeded,
	characterCost,
	characterOf,
	currentGens,
	newCharacter,
	projectedUsd,
	savingTips,
	seedInputs,
	type CostInputs
} from '../../src/studio/costEstimate.ts';
import { planRate, pricedTier, spentUsd, usdOf } from '../../src/lib/pixellab/plans.ts';
import type { Balance } from '../../src/lib/pixellab/routes.ts';
import {
	characterRecordedCost,
	charactersRecordedCost,
	generationDetails
} from '../../src/lib/store/generation.ts';
import {
	builtInMotion,
	estimate,
	moveEstimate,
	moveTemplate
} from '../../src/studio/movePricing.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { borrowedFrom } from '../../src/studio/itemGeneration.ts';
import { poseCallGens, poseGensFor } from '../../src/lib/rig/clips.ts';
import { itemPoseBatches, planAnchoredMove, planGens } from '../../src/lib/items/items.ts';
import { DEFAULT_MOVE, type DirectionName, type RigDirection } from '../../src/lib/rig/rig.ts';
import type { CellKey, Item, Manifest, Provenance, Sha256 } from '../../src/lib/store/manifest.ts';
import { CURRENT_FORMAT } from '../../src/lib/store/manifest.ts';

const EIGHT: RigDirection[] = [
	{ id: 'south' },
	{ id: 'south-east' },
	{ id: 'east' },
	{ id: 'north-east' },
	{ id: 'north' },
	{ id: 'north-west', mirrorOf: 'north-east' },
	{ id: 'west', mirrorOf: 'east' },
	{ id: 'south-west', mirrorOf: 'south-east' }
];
const FOUR: RigDirection[] = [{ id: 'south' }, { id: 'east' }, { id: 'north' }, { id: 'west' }];
/** Four facings with west mirrored, which Studio can register with PixelLab for a template move. */
const MIRRORED_FOUR: RigDirection[] = [
	{ id: 'south' },
	{ id: 'east' },
	{ id: 'north' },
	{ id: 'west', mirrorOf: 'east' }
];
const hash = (n: number) => `sha256:${String(n).padStart(64, '0')}` as Sha256;
const baseHash = hash(1);
const joints = () => LABELS.map((label, i) => ({ label, x: 0.5, y: (i + 1) / 20 }));
const call = (
	endpoint: string,
	generations: number,
	extra: Partial<Provenance> = {}
): Provenance => ({
	endpoint,
	params: {},
	seed: 1,
	requestHash: hash(99),
	usage: { generations },
	createdAt: '2026-11-22T00:00:00Z',
	produced: [],
	...extra
});
interface MoveDef {
	id: string;
	cells: number;
	route?: 'skeleton-v3' | 'pixminimax' | 'v3' | 'import';
	motion?: string;
}
interface ItemDef {
	id: string;
	slot?: string;
	route?: Item['route'];
	extra?: Partial<Item>;
}
function manifest(o: {
	cell: number;
	directions: RigDirection[];
	moves?: MoveDef[];
	items?: ItemDef[];
	base?: Provenance[];
}): Manifest {
	const drawn = o.directions.filter((d) => !d.mirrorOf).map((d) => d.id);
	const rest = Object.fromEntries(
		drawn.map((d, i) => [d, { image: hash(10 + i), keypoints: joints() }])
	);
	const move = ({ id, cells, route = 'skeleton-v3', motion }: MoveDef) => ({
		id,
		cells,
		loop: true,
		frames: Array.from({ length: cells }, (_, cell) => ({ cell, ms: 100 })),
		sources: Object.fromEntries(
			drawn.map((d) => [
				d,
				{
					route,
					reference: hash(2),
					motion,
					keypoints: Array.from({ length: cells }, joints),
					provenance: [0]
				}
			])
		)
	});
	const moves = o.moves ?? [];
	const cells = Object.fromEntries(
		[{ id: DEFAULT_MOVE, cells: 1 }, ...moves].map((a) => [
			a.id,
			Object.fromEntries(
				drawn.map((d, i) => [d, Array.from({ length: a.cells }, (_, f) => hash(10 + i + f * 100))])
			)
		])
	);
	const item = ({ id, slot = 'torso_inner', route = 'skeleton-pose', extra }: ItemDef): Item => ({
		id,
		name: id,
		slot,
		status: 'accepted',
		mirror: 'flip',
		materials: [],
		prompt: id,
		layers: [{ id: 'main', role: 'fg', z: 100, cells: {} }],
		baseHash,
		route,
		key: 'green',
		standing: DEFAULT_MOVE,
		dressed: Object.fromEntries(drawn.map((d) => [d, hash(50)])),
		coverage: [],
		provenance: [call('/edit-animation-v2', 10)],
		...extra
	});
	return {
		format: CURRENT_FORMAT,
		name: 'Test',
		app: 'test',
		rig: {
			cell: { w: o.cell, h: o.cell },
			pivot: { x: o.cell / 2, y: o.cell },
			directions: o.directions,
			animations: [
				{ id: DEFAULT_MOVE, cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] },
				...moves.map(move)
			],
			baseItem: 'base',
			baseHash,
			rest
		},
		materials: [],
		slots: [
			{ id: 'body', class: 'base', z: 10 },
			{ id: 'torso_inner', class: 'worn', z: 100 },
			{ id: 'main_hand', class: 'held', z: 200 }
		],
		items: [
			{
				id: 'base',
				name: 'base',
				slot: 'body',
				status: 'accepted',
				mirror: 'flip',
				materials: [],
				prompt: '',
				layers: [{ id: 'main', role: 'fg', z: 10, cells }],
				baseHash,
				provenance: o.base ?? [
					call('/create-character-v3', 2.25, { params: { image_size: { width: o.cell } } })
				]
			},
			...(o.items ?? []).map(item)
		],
		presets: []
	};
}
/** The bundled demo as the Studio opens it: its sheets cut into hashed cells (one per frame), like openFixture. */
function demoFixture(): Manifest {
	const m = JSON.parse(
		readFileSync(new URL('../../public/fixtures/s2/fixture.json', import.meta.url), 'utf8')
	) as Manifest;
	let n = 1000;
	const drawn = m.rig.directions.filter((d) => !d.mirrorOf).map((d) => d.id);
	for (const item of m.items) {
		const layer = item.layers[0];
		layer.cells = {};
		for (const a of m.rig.animations) {
			layer.cells[a.id] = {};
			for (const d of drawn)
				layer.cells[a.id][d] = Array.from({ length: a.cells }, (_, i) =>
					item.id === m.rig.baseItem || item.coverage?.includes(`${a.id}/${d}/${i}`)
						? hash(n++)
						: null
				);
		}
	}
	return m;
}
const defaults = {
	moveModel: 'skeleton-v3' as const,
	stateModel: 'pro' as const,
	itemDrawing: 'skeleton' as const,
	itemModel: 'automatic' as const
};
const of = (m: Manifest, id = 'rig-test') => characterOf(id, m, defaults);
const firstPass = (inputs: CostInputs) => ({ ...inputs, retries: 0 });

describe('cost estimate', () => {
	test('a new move of an animal is priced on the model the account can use', () => {
		const human = manifest({ cell: 64, directions: FOUR }),
			animal = manifest({ cell: 64, directions: FOUR });
		animal.rig.template = 'horse';
		const trial = { subscription: { status: 'trial', plan: 'Free' } } as Balance;
		expect(of(animal).moveModel).toBe('pixminimax');
		expect(characterOf('rig-test', animal, { ...defaults, balance: trial }).moveModel).toBe('v3');
		expect(characterOf('rig-test', human, { ...defaults, balance: trial }).moveModel).toBe(
			'skeleton-v3'
		);
	});
	test('prices shared standing inpaint receipts once and local artwork at zero', () => {
		const batch = call('/inpaint-v3', 10, {
			jobId: 'standing-batch',
			produced: ['default/south/0']
		});
		const m = manifest({
			cell: 64,
			directions: [{ id: 'south' }],
			items: [
				{ id: 'hat', route: 'ea2-anchor', extra: { provenance: [batch] } },
				{ id: 'coat', route: 'ea2-anchor', extra: { provenance: [{ ...batch }] } },
				{ id: 'local', extra: { route: undefined, provenance: [] } }
			]
		});
		const c = of(m);
		const seed = firstPass(seedInputs(c));
		const result = characterCost(c, seed);
		expect(result.items).toEqual({ gens: 10, toGo: 0 });
		expect(result.item(0).gens).toBe(5);
		expect(result.item(1).gens).toBe(5);
		expect(result.item(2).gens).toBe(0);
		expect(characterCost(c, { ...seed, items: 4 }).items).toEqual({ gens: 15, toGo: 5 });
		// Pro Flash sheets and multi-frame Pro edits also share one charge across the looks they made.
		for (const endpoint of ['/edit-image-pro-flash', '/edit-animation-v2']) {
			const looks = call(endpoint, 6, { jobId: `looks-${endpoint}` });
			const shared = of(
				manifest({
					cell: 64,
					directions: [{ id: 'south' }],
					items: [
						{ id: 'hat', route: 'ea2-anchor', extra: { provenance: [looks] } },
						{ id: 'coat', route: 'ea2-anchor', extra: { provenance: [{ ...looks }] } }
					]
				})
			);
			const cost = characterCost(shared, firstPass(seedInputs(shared)));
			expect(cost.items.gens, endpoint).toBe(6);
			expect(cost.item(0).gens, endpoint).toBe(3);
		}
		// One look kept from a Pro Flash sheet carries the whole sheet's charge, not a single-image estimate.
		const sheet = call('/edit-image-pro-flash', 6, { jobId: 'one-look' });
		const kept = of(
			manifest({
				cell: 64,
				directions: [{ id: 'south' }],
				items: [{ id: 'hat', route: 'ea2-anchor', extra: { provenance: [sheet] } }]
			})
		);
		expect(characterCost(kept, firstPass(seedInputs(kept))).item(0).gens).toBe(6);
		// A backup blanks the provider job ID of Try on looks but keeps their request's local receipt ID: a look kept before
		// the backup and one kept after it share one purchase in both the estimate and Spent.
		const looksOf = (...receipts: Provenance[]) =>
			manifest({
				cell: 64,
				directions: [{ id: 'south' }],
				items: receipts.map((receipt, index) => ({
					id: `look-${index}`,
					route: 'ea2-anchor' as const,
					extra: { provenance: [receipt] }
				}))
			});
		// Spent beyond the fixture's own body receipts.
		const spent = (m: Manifest) => {
			const [cost, body] = [characterRecordedCost(m), characterRecordedCost(looksOf())];
			return {
				generations: cost.generations - body.generations,
				usd: cost.usd - body.usd,
				calls: cost.calls - body.calls
			};
		};
		const before = call('/edit-image-pro-flash', 6, { jobId: 'sheet-job', lookRequest: 'sheet' });
		const after = { ...before, jobId: '' };
		const mixed = looksOf(before, after);
		expect(characterCost(of(mixed), firstPass(seedInputs(of(mixed)))).items.gens).toBe(6);
		expect(spent(mixed)).toMatchObject({ generations: 6, calls: 1 });
		// Two purchases with the same request (same hash, a repeated seed) stay two purchases, with or without job IDs.
		for (const ids of [
			[{ lookRequest: 'first' }, { lookRequest: 'second' }],
			[{ jobId: 'first-job' }, { jobId: 'second-job' }],
			[{}, {}]
		]) {
			const twice = looksOf(...ids.map((id) => call('/edit-image-pro-flash', 6, id)));
			expect(characterCost(of(twice), firstPass(seedInputs(of(twice)))).items.gens).toBe(12);
			expect(spent(twice)).toMatchObject({ generations: 12, calls: 2 });
		}
		const paidInUsd = call('/edit-animation-v2', 0, {
			lookRequest: 'usd',
			usage: { usd: 0.03 }
		});
		expect(spent(looksOf(paidInUsd, { ...paidInUsd }))).toMatchObject({
			usd: 0.03,
			calls: 1
		});
		// A USD-only receipt is not a free design.
		const usd = of(
			manifest({
				cell: 64,
				directions: [{ id: 'south' }],
				items: [
					{
						id: 'hat',
						route: 'ea2-anchor',
						extra: { provenance: [call('/edit-image-pro-flash', 0, { usage: { usd: 0.03 } })] }
					}
				]
			})
		);
		expect(characterCost(usd, firstPass(seedInputs(usd))).item(0).gens).toBeGreaterThan(0);
	});

	test('prices standing items with the current model preference and Studio fallback', () => {
		const price = (
			model: 'automatic' | 'pro-flash' | 'pro',
			cell: number,
			directions: RigDirection[]
		) => {
			const c = newCharacter(
				{ body: cell, frame: cell, directions },
				{ ...defaults, itemModel: model }
			);
			return characterCost(c, { ...firstPass(seedInputs(c)), items: 1 }).items.toGo;
		};
		const mirrored: RigDirection[] = [{ id: 'east' }, { id: 'west', mirrorOf: 'east' }];
		expect(price('automatic', 64, mirrored)).toBe(5);
		expect(price('pro-flash', 128, mirrored)).toBe(6);
		expect(price('pro', 64, mirrored)).toBe(10);
		expect(price('pro-flash', 80, mirrored)).toBe(5);
		expect(price('pro-flash', 64, FOUR)).toBe(10);
	});

	test('keeps the saved standing model and budgets a new design when a new view needs artwork', () => {
		const directions: RigDirection[] = [{ id: 'east' }, { id: 'west', mirrorOf: 'east' }];
		const m = manifest({ cell: 64, directions, items: [{ id: 'coat' }] });
		const c = of(m);
		const seed = firstPass(seedInputs(c));
		expect(characterCost(c, seed).item(0)).toMatchObject({ gens: 10, toGo: 0 });
		expect(
			characterCost(c, { ...seed, directions: [{ id: 'east' }, { id: 'west' }] }).item(0)
		).toMatchObject({ gens: 10, toGo: 10, remake: true });
		m.items[1].provenance = [call('/edit-image-pro-flash', 5)];
		const pro = characterOf('rig-test', m, { ...defaults, itemModel: 'pro' });
		expect(characterCost(pro, seed).item(0)).toMatchObject({ gens: 5, toGo: 0 });
	});

	test('a keyless saved item is remade at the price of a new design and its skeleton fits', () => {
		const directions: RigDirection[] = [{ id: 'east' }, { id: 'west', mirrorOf: 'east' }];
		const m = manifest({
			cell: 80,
			directions,
			moves: [{ id: 'walk', cells: 8, route: 'skeleton-v3' }],
			items: [{ id: 'pants', route: undefined, extra: { key: undefined, dressed: undefined } }]
		});
		const c = of(m);
		const seed = firstPass(seedInputs(c));
		const r = characterCost(c, { ...seed, items: 2 });
		expect(r.item(0).remake).toBe(true);
		// The remake fits by skeleton like the new item, not by an anchored edit.
		expect(r.item(0).toGo).toBe(r.item(1).toGo);
	});

	test('reuses joint checks for standing items that fit the same saved body frames', () => {
		const m = manifest({
			cell: 64,
			directions: [{ id: 'south' }],
			moves: [{ id: 'slash', cells: 8, route: 'import' }],
			items: [{ id: 'coat' }, { id: 'hat' }]
		});
		delete m.rig.animations[1].sources!.south!.keypoints;
		const c = of(m);
		const seed = firstPass(seedInputs(c));
		const result = characterCost(c, { ...seed, retries: 2 });
		expect(result.item(0).toGo).toBe(9);
		expect(result.item(1).toGo).toBe(9);
		expect(result.itemJointGens).toBeCloseTo(0.8);
		expect(result.items.toGo).toBeCloseTo(18.8);
		expect(
			characterCost(c, {
				...seed,
				coverage: { 0: { all: false, except: [] }, 1: { all: false, except: [] } }
			}).itemJointGens
		).toBe(0);
	});
	test('reproduces the v4 Adventurer first pass and matches the Studio quotes', () => {
		const names = ['idle', 'slash', 'cast', 'hurt', 'ride', 'death'];
		const m = manifest({
			cell: 64,
			directions: EIGHT,
			moves: names.map((id) => ({ id, cells: 8, motion: `authored:${id}` })),
			items: [
				...Array.from({ length: 8 }, (_, i) => ({ id: `worn${i}` })),
				{ id: 'sword', slot: 'main_hand' },
				{ id: 'staff', slot: 'main_hand' }
			]
		});
		const c = of(m);
		const inputs = {
			...firstPass(seedInputs(c)),
			coverage: { 8: { all: false, except: [1, 2, 3] }, 9: { all: false, except: [1, 3, 4] } }
		};
		const r = characterCost(c, inputs);
		expect(r.setup.gens).toBeCloseTo(estimate({ directions: EIGHT, size: 64 }).maxGens);
		expect(r.setup.gens).toBeCloseTo(2);
		expect(r.moves.gens).toBeCloseTo(
			names.reduce(
				(n, id) =>
					n +
					moveEstimate(m, {
						id,
						action: id,
						frames: 8,
						animation: { model: 'skeleton-v3', frameCount: 8 },
						items: []
					}).body,
				0
			)
		);
		expect(r.moves.gens).toBeCloseTo(114);
		expect(r.item(0).gens).toBeCloseTo(10 + 6 * 5 * 3);
		expect(r.item(8).gens).toBeCloseTo(20 + 3 * 5 * 3);
		expect(r.total).toBeCloseTo(1046);
		// Two extra attempts on every paid step.
		expect(characterCost(c, { ...inputs, retries: 2 }).total).toBeCloseTo(3138);
		expect(usdOf(3138, planRate(2))).toBeCloseTo(15.0624);
		expect(usdOf(3138, planRate(2), 'low')).toBeCloseTo(13.8072);
	});

	test('re-prices a saved template move as its template and a saved authored move as authored', () => {
		const priced = (motion: string, id: string, cells = 8) => {
			const m = manifest({ cell: 64, directions: FOUR, moves: [{ id, cells, motion }] });
			return { m, gens: characterCost(of(m), firstPass(seedInputs(of(m)))).moves.gens };
		};
		// A linked animal's rig may not name its body; the saved clip's mode still says it was an animal template, and its
		// length picks the body among those sharing the clip name (Eating is 11 frames for a bear, 7 for a cat or lion).
		const eat = priced('managed-template:eating', 'eat', 7);
		expect(eat.gens).toBeCloseTo(
			moveEstimate(eat.m, {
				id: 'eat',
				frames: 7,
				motionSource: 'managed',
				animation: {
					model: 'skeleton-v3',
					frameCount: 7,
					skeletonPreset: { body: 'cat', clip: 'eating' }
				},
				items: []
			}).body
		);
		const run = priced('managed-skeleton-v3:running-8-frames', 'run');
		const template = moveEstimate(run.m, {
			id: 'run',
			action: 'run',
			frames: 8,
			animation: { model: 'skeleton-v3', frameCount: 8 },
			items: []
		}).body;
		expect(run.gens).toBeCloseTo(template);
		// The template's motion and its joint checks are part of the price.
		const slash = priced('authored:slash', 'slash');
		expect(run.gens).toBeGreaterThan(slash.gens);
		expect(slash.gens).toBeCloseTo(
			moveEstimate(slash.m, {
				id: 'slash',
				action: 'slash',
				frames: 8,
				motionSource: 'standalone',
				animation: { model: 'skeleton-v3', frameCount: 8 },
				items: []
			}).body
		);
	});

	test('plans suggestions on the template route only where Studio can register the character', () => {
		const draw = newCharacter({ body: 48, frame: 64, directions: MIRRORED_FOUR }, defaults);
		const walk = (c: ReturnType<typeof newCharacter>) =>
			addedMoves(c).suggested.find((spec) => spec.action === 'walk')!;
		expect(moveTemplate(walk(draw))?.template).toBe('walking-8-frames');
		// Studio registers only south, east and north views, so an independently drawn west takes the standalone route.
		expect(
			moveTemplate(walk(newCharacter({ body: 48, frame: 64, directions: FOUR }, defaults)))
		).toBeUndefined();
		// An imported character may not be registered with PixelLab, so it is planned on the standalone route.
		const imported = { ...draw, setup: { kind: 'import' as const, gens: 0 } };
		expect(moveTemplate(walk(imported))).toBeUndefined();
	});

	test('knows when a suggestion uses its own motion instead of the prompt', () => {
		const spec = (
			action?: string,
			model: 'skeleton-v3' | 'pixminimax' = 'skeleton-v3',
			frames = 8,
			extra: { motionSource?: 'standalone' | 'managed' } = {}
		) => ({
			id: action ?? 'walk',
			action,
			frames,
			...extra,
			animation: { model, frameCount: frames }
		});
		expect(builtInMotion(spec('walk'))).toBe(true);
		// Past the template's own frame count the prompt draws the motion instead, and Jump's cap is 7, not 8.
		expect(builtInMotion(spec('walk', 'skeleton-v3', 9))).toBe(false);
		expect(builtInMotion(spec('jump', 'skeleton-v3', 7))).toBe(true);
		expect(builtInMotion(spec('jump', 'skeleton-v3', 8))).toBe(false);
		expect(builtInMotion(spec('walk', 'pixminimax'))).toBe(false);
		// A character PixelLab did not register has no template to run.
		expect(builtInMotion(spec('walk', 'skeleton-v3', 8, { motionSource: 'standalone' }))).toBe(
			false
		);
		// PixelDoll's authored keyframes count too, but a native model only reads the text.
		expect(builtInMotion(spec('slash'))).toBe(true);
		expect(builtInMotion(spec('slash', 'pixminimax'))).toBe(false);
		// No action means the prompt is the motion.
		expect(builtInMotion(spec())).toBe(false);
	});

	test('prices pose batches at 3, 12, 15 and 16 frames like itemPoseGens', () => {
		const at = (cells: number) => {
			const m = manifest({
				cell: 64,
				directions: FOUR,
				moves: [{ id: 'slash', cells, motion: 'authored:slash' }],
				items: [{ id: 'coat' }]
			});
			const r = characterCost(of(m), firstPass(seedInputs(of(m))));
			return r.item(0).gens - 10;
		};
		expect(at(3)).toBeCloseTo(4 * 2);
		expect(at(12)).toBeCloseTo(4 * 3);
		expect(at(15)).toBeCloseTo(4 * 4);
		expect(at(16)).toBeCloseTo(4 * 6);
	});

	test('excludes a verified saved pose batch from the remaining fit', () => {
		const m = manifest({
			cell: 64,
			directions: [{ id: 'south' }],
			moves: [{ id: 'slash', cells: 16, motion: 'authored:slash' }],
			items: [{ id: 'coat' }]
		});
		const item = m.items[1];
		const [batch] = itemPoseBatches(m, item, 'slash', 16, ['south']);
		const index = item.provenance.length;
		item.coverage = batch.cells as CellKey[];
		item.provenance.push(
			call('/animate-with-skeleton-v3', 3, {
				itemPoseInputs: batch.inputs,
				produced: item.coverage
			})
		);
		item.qa = {
			cells: Object.fromEntries(batch.cells.map((key) => [key, { provenance: index }]))
		} as Item['qa'];
		const c = of(m);
		const result = characterCost(c, firstPass(seedInputs(c)));
		expect(result.item(0)).toMatchObject({ gens: 16, toGo: 3 });
	});

	test('uses the selected plan’s repair-grid packing for held items', () => {
		const m = manifest({
			cell: 64,
			directions: [{ id: 'south' }],
			moves: [{ id: 'slash', cells: 8, motion: 'authored:slash' }],
			items: [{ id: 'sword', slot: 'main_hand' }]
		});
		m.items[1].layers[0].cell = { w: 96, h: 96 };
		m.items[1].layers[0].pivot = { x: m.rig.pivot.x + 16, y: m.rig.pivot.y + 16 };
		const c = characterOf('rig-test', m, { ...defaults, itemDrawing: 'anchor' });
		const seed = firstPass(seedInputs(c));
		expect(characterCost(c, seed).items.toGo).toBe(15);
		expect(characterCost(c, seed, true).items.toGo).toBe(30);
	});

	test('prices native moves and held padding by frame size', () => {
		const m = manifest({
			cell: 128,
			directions: FOUR,
			moves: [{ id: 'attack', cells: 12, route: 'pixminimax', motion: 'pixminimax:attack' }],
			items: [{ id: 'sword', slot: 'main_hand' }]
		});
		const r = characterCost(of(m), firstPass(seedInputs(of(m))));
		expect(r.moves.gens).toBeCloseTo(4 * (2 + 1.2));
		// 128 px + 2 × 16 px pad = 160 px: four views in one 15-gen call, then four pose calls.
		expect(r.item(0).gens).toBeCloseTo(15 + 4 * 3);
		const wide = manifest({
			cell: 256,
			directions: FOUR,
			items: [{ id: 'sword', slot: 'main_hand' }]
		});
		expect(characterCost(of(wide), firstPass(seedInputs(of(wide)))).items.gens).toBeCloseTo(25);
	});

	test('reports recorded import setup spend without projecting optional setup or changing history when facings change', () => {
		const unmeasured = of(manifest({ cell: 92, directions: FOUR, base: [] }));
		expect(unmeasured.setup).toEqual({ kind: 'import', gens: 0 });
		expect(characterCost(unmeasured, firstPass(seedInputs(unmeasured))).setup.gens).toBe(0);
		const m = manifest({
			cell: 92,
			directions: FOUR,
			base: [
				call('/estimate-skeleton', 0.1),
				call('/create-character-v3', 0.25, { params: { direction_images: {} } })
			]
		});
		const c = of(m);
		const r = characterCost(c, firstPass(seedInputs(c)));
		expect(c.setup).toEqual({ kind: 'import', gens: 0.35 });
		expect(r.setup.gens).toBe(0);
		expect(r.toGo).toBe(0);
		// The estimate's planning controls do not add optional setup.
		expect(
			characterCost(c, {
				...firstPass(seedInputs(c)),
				directions: [
					{ id: 'south' },
					{ id: 'east' },
					{ id: 'north' },
					{ id: 'west', mirrorOf: 'east' }
				]
			}).setup.gens
		).toBe(0);
	});

	test('prices redraws from a named standing clip or a registered rest design', () => {
		const m = manifest({
			cell: 92,
			directions: FOUR,
			items: [{ id: 'a' }, { id: 'b', extra: { standing: undefined } }]
		});
		const chosen = characterOf('rig-test', m, { ...defaults, itemDrawing: 'anchor' });
		const seed = { ...firstPass(seedInputs(chosen)), moves: 1 };
		const anchored = characterCost(chosen, seed),
			posed = characterCost(of(m), seed);
		const idle = {
			...m.rig,
			animations: [
				...m.rig.animations,
				{ id: 'idle', cells: 4, loop: true, frames: [{ cell: 0, ms: 100 }] }
			]
		};
		const perView = planGens(planAnchoredMove(idle, m.items[1], 'idle', ['south']), m.rig.cell);
		expect(perView).not.toBeCloseTo(3);
		// Both items redraw in all four views, including the item whose saved design uses registered rest.
		expect(anchored.item(0).toGo).toBeCloseTo(4 * perView);
		expect(anchored.item(1).toGo).toBeCloseTo(4 * perView);
		expect(posed.item(0).toGo).toBeCloseTo(4 * 3);
		expect(posed.item(1).toGo).toBeCloseTo(4 * 3);
	});

	test('plans an item sheet with whole-frame cells, and anchored when those do not fit: never below what runs', () => {
		const m = manifest({ cell: 92, directions: FOUR, items: [{ id: 'a' }] });
		const sheet = characterOf('rig-test', m, { ...defaults, itemDrawing: 'sheet' }),
			anchor = characterOf('rig-test', m, { ...defaults, itemDrawing: 'anchor' });
		const seed = { ...firstPass(seedInputs(sheet)), moves: 1 };
		// Idle, 4 frames: rows of five whole 92 px cells for four views fit one 460 x 368 sheet (25 gens).
		expect(characterCost(sheet, seed).item(0).toGo).toBeCloseTo(25);
		// Six frames: seven whole frames are 644 px wide. A real crop may still be too wide (74 px is 518), so the plan is the
		// anchored route the offer would fall back to, not an estimated sheet.
		const six = { ...seed, frames: { 0: 6 } };
		expect(characterCost(sheet, six).item(0).toGo).toBeCloseTo(
			characterCost(anchor, six).item(0).toGo
		);
	});

	test('fits every item to every added move, with nothing to go for saved work', () => {
		const m = manifest({
			cell: 92,
			directions: FOUR,
			items: [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
		});
		const c = of(m);
		const seed = firstPass(seedInputs(c));
		expect(characterCost(c, seed).toGo).toBe(0);
		// The first added move is the Moves sheet's first suggestion: authored Idle, four frames.
		const one = characterCost(c, { ...seed, moves: 1 });
		expect(one.move(0)).toMatchObject({ id: 'idle', frames: 4, added: true });
		expect(one.moves.toGo).toBeCloseTo(4 * (3 + 0.4));
		expect(one.items.toGo).toBeCloseTo(3 * 4 * 3);
		const six = characterCost(c, { ...seed, moves: 6 });
		expect(six.items.toGo).toBeCloseTo(
			3 * [0, 1, 2, 3, 4, 5].reduce((n, i) => n + 4 * poseGensFor(six.move(i).frames), 0)
		);
		expect(six.item(1).covered).toBe(6);
		// Copies beyond the suggestions repeat one typical move.
		const many = characterCost(c, { ...seed, moves: 20 });
		expect(many.move(19).id).toBe('cost-move');
	});

	test('copied and bundled art is free, excluded from spending and remade for new moves', () => {
		const m = manifest({
			cell: 128,
			directions: FOUR,
			base: [call('/estimate-skeleton', 0.1), call('/animate-pixminimax', 1)],
			items: [
				{ id: 'own' },
				{
					id: 'copy',
					route: undefined,
					extra: {
						copiedFrom: { id: 'rig-other', name: 'Other' },
						dressed: undefined,
						provenance: [call('/edit-animation-v2', 10)]
					}
				}
			]
		});
		const c = of(m);
		expect(c.spent.generations).toBeCloseTo(0.1 + 1 + 10);
		const seed = firstPass(seedInputs(c));
		expect(characterCost(c, seed).item(1).gens).toBe(0);
		const next = characterCost(c, { ...seed, moves: 1 });
		expect(next.item(1)).toMatchObject({ remake: true, inherited: true });
		expect(next.item(1).toGo).toBeCloseTo(10 + 4 * 3);
		expect(next.item(0)).toMatchObject({ remake: false });
		expect(next.item(0).toGo).toBeCloseTo(4 * 3);

		// The demo's items have no standing design to extend, and its walk lacks a north view: that is where the demo stops, not work to finish.
		const bundledHash = { requestHash: '' as Sha256 };
		const demoCopy = manifest({
			cell: 64,
			directions: FOUR,
			moves: [{ id: 'walk', cells: 8 }],
			base: [call('/create-character-v3', 0, bundledHash)],
			items: [
				{
					id: 'vest',
					route: undefined,
					extra: {
						dressed: undefined,
						provenance: [call('/edit-animation-v2', 10, bundledHash)]
					}
				}
			]
		});
		delete demoCopy.items[0].layers[0].cells!.walk.north;
		for (const kind of ['copy', 'demo'] as const) {
			const c = kind === 'copy' ? of(demoCopy) : characterOf('fixture:s2', demoCopy, defaults);
			expect(c.kind).toBe(kind);
			expect(c.spent.generations).toBe(0);
			const seed = firstPass(seedInputs(c));
			expect(characterCost(c, seed)).toMatchObject({ total: 0, toGo: 0 });
			// Changes from the saved character are priced. A copied item on a new move is remade: a new design, fitted again
			// to both moves.
			const added = characterCost(c, { ...seed, moves: 2 });
			expect(added.item(0)).toMatchObject({ remake: true, inherited: true });
			expect(added.item(0).toGo).toBeCloseTo(10 + 2 * 4 * 3);
			expect(added.toGo).toBeCloseTo(added.total);
			expect(characterCost(c, { ...seed, items: 2 }).toGo).toBeCloseTo(10 + 4 * 3);
		}
	});

	test('records spending with re-rolls and USD, at the tier list rate', () => {
		const m = manifest({
			cell: 64,
			directions: FOUR,
			items: [
				{
					id: 'a',
					extra: {
						provenance: [
							call('/edit-animation-v2', 10),
							call('/edit-animation-v2', 10, { replaced: true }),
							call('/inpaint-v3', 0, { usage: { usd: 0.08 } })
						]
					}
				}
			]
		});
		const spent = of(m).spent;
		expect(spent.generations).toBeCloseTo(22.25);
		expect(spent.replaced).toBe(1);
		expect(spentUsd(spent, planRate(2))).toBeCloseTo((22.25 * 24) / 5000 + 0.08);
		expect([pricedTier(0), pricedTier(null), pricedTier(4), pricedTier(3)]).toEqual([1, 1, 1, 3]);
		expect(planRate(2)).toEqual({ tier: 2, generations: 5000 });
		expect(planRate(0)).toEqual({ tier: 1, generations: 2000 });
	});

	test('prices a new character from creation defaults', () => {
		const c = newCharacter({ body: 64, frame: 80, model: 'v3', directions: EIGHT }, defaults);
		const seed = seedInputs(c);
		expect(seed).toMatchObject({ moves: 0, items: 0, states: 0, retries: 1 });
		const standing = characterCost(c, firstPass(seed));
		expect(standing.states.toGo).toBe(0);
		expect(standing.toGo).toBeCloseTo(estimate({ directions: EIGHT, size: 64 }).maxGens);
		const r = characterCost(c, { ...firstPass(seed), moves: 1, states: 1 });
		expect(r.setup.toGo).toBe(standing.setup.toGo);
		expect(r.move(0)).toMatchObject({ id: 'idle', frames: 4 });
		expect(r.moves.gens).toBeCloseTo(5 * 3.4);
		expect(r.states.gens).toBeGreaterThan(0);
		expect(r.toGo).toBeCloseTo(r.total);
	});

	test('counts full monthly allowances for remaining generations on the selected paid tier', () => {
		const tierOne = planRate(1);
		expect(billingCyclesNeeded(0, tierOne)).toBe(0);
		expect(billingCyclesNeeded(0.1, tierOne)).toBe(1);
		expect(billingCyclesNeeded(2000.0000000000002, tierOne)).toBe(1);
		expect(billingCyclesNeeded(2000.01, tierOne)).toBe(2);
		expect(billingCyclesNeeded(2000.01, planRate(2))).toBe(1);
	});

	test('offers quality-safe savings that apply the change', () => {
		const m = manifest({
			cell: 64,
			directions: FOUR,
			moves: [
				{ id: 'slash', cells: 16, motion: 'authored:slash' },
				{ id: 'cast', cells: 8, motion: 'authored:cast' }
			],
			items: [{ id: 'coat' }, { id: 'sword', slot: 'main_hand' }]
		});
		const c = of(m);
		const inputs = seedInputs(c);
		const tips = savingTips(c, inputs, planRate(2));
		expect(tips.length).toBeLessThanOrEqual(2);
		expect(tips.every((tip) => tip.saving > 0)).toBe(true);
		const kinds = tips.map((tip) => tip.kind);
		expect(kinds).toContain('mirror');
		const all = [
			...tips,
			...savingTips(
				c,
				{
					...inputs,
					directions: FOUR.map((d) =>
						d.id === 'west' ? { id: 'west' as DirectionName, mirrorOf: 'east' as DirectionName } : d
					)
				},
				planRate(2)
			)
		];
		const trim = all.find((tip) => tip.kind === 'trim');
		expect(trim).toMatchObject({ move: 0 });
		if (trim?.kind === 'trim') expect(trim.frames).toBeGreaterThanOrEqual(8);
		// Only work still to go can get cheaper.
		for (const tip of tips)
			expect(characterCost(c, tip.inputs).toGo).toBeLessThan(characterCost(c, inputs).toGo);
	});

	test('projects the end cost as money spent plus the work still to go', () => {
		const rate = planRate(2);
		const fresh = newCharacter({ body: 64, frame: 64, model: 'v3', directions: FOUR }, defaults);
		const planned = characterCost(fresh, { ...seedInputs(fresh), moves: 2, items: 3 });
		// Nothing exists yet: no current work, and the end cost is the whole estimate.
		expect(currentGens(planned)).toBe(0);
		expect(projectedUsd(fresh.spent, planned.toGo, rate)).toBeCloseTo(usdOf(planned.total, rate));

		const m = manifest({
			cell: 64,
			directions: FOUR,
			items: [{ id: 'a', extra: { provenance: [call('/edit-animation-v2', 10)] } }]
		});
		const c = of(m);
		const r = characterCost(c, { ...seedInputs(c), moves: 1 });
		// Current work is priced once, without retries; its real price is what was spent.
		expect(currentGens(r)).toBeCloseTo((r.total - r.toGo) / r.attempts);
		expect(projectedUsd(c.spent, r.toGo, rate)).toBeCloseTo(
			spentUsd(c.spent, rate) + usdOf(r.toGo, rate)
		);
		expect(projectedUsd(c.spent, r.toGo, rate, 'low')).toBeLessThan(
			projectedUsd(c.spent, r.toGo, rate)
		);
	});

	test('the bundled demo and a demo copy price changes without throwing', () => {
		const fixture = demoFixture();
		const copy = structuredClone(fixture);
		copy.rig.animations.unshift({
			id: DEFAULT_MOVE,
			cells: 1,
			loop: true,
			frames: [{ cell: 0, ms: 100 }]
		});
		for (const c of [characterOf('fixture:s2', fixture, defaults), of(copy, 'rig-copy')]) {
			const seed = seedInputs(c);
			expect(characterCost(c, seed)).toMatchObject({ total: 0, toGo: 0 });
			const changes: Partial<CostInputs>[] = [
				{ moves: seed.moves + 1 },
				{ moves: seed.moves + 3 },
				{ items: seed.items + 1 },
				{ states: seed.states + 1 },
				{ directions: [...seed.directions.filter((d) => d.id !== 'west'), { id: 'west' }] },
				{ frames: { 0: 12 } }
			];
			for (const change of changes) {
				const r = characterCost(c, { ...seed, ...change });
				expect(r.total).toBeGreaterThan(0);
				expect(r.toGo).toBeCloseTo(r.total);
			}
			expect(characterCost(c, { ...seed, moves: 0, items: 0, states: 0 }).total).toBe(0);
		}
	});

	test('never throws across a sweep of inputs', () => {
		const fixture = demoFixture();
		const own = manifest({
			cell: 64,
			directions: FOUR,
			moves: [{ id: 'slash', cells: 8, motion: 'authored:slash' }],
			items: [
				{ id: 'coat' },
				{ id: 'sword', slot: 'main_hand' },
				{ id: 'cape', route: 'ea2-anchor' }
			]
		});
		for (const c of [characterOf('fixture:s2', fixture, defaults), of(own)]) {
			const seed = seedInputs(c);
			const mirrored = seed.directions.map((d) =>
				d.id === 'west' ? { id: d.id, ...(d.mirrorOf ? {} : { mirrorOf: 'east' as const }) } : d
			);
			// Without a move, every frame override produces the same input.
			for (let moves = 0; moves <= 8; moves++)
				for (let extra = 0; extra <= 3; extra++)
					for (const directions of [seed.directions, mirrored])
						for (const frames of moves ? [undefined, 3, 12, 16] : [undefined]) {
							const inputs = {
								...seed,
								moves,
								items: seed.items + extra,
								directions,
								frames: frames === undefined ? {} : { [moves - 1]: frames }
							};
							const r = characterCost(c, inputs);
							expect(Number.isFinite(r.total) && r.total >= 0).toBe(true);
							expect(Number.isFinite(r.toGo) && r.toGo >= 0).toBe(true);
							for (let i = 0; i < moves; i++) r.move(i);
							for (let i = 0; i < inputs.items; i++) r.item(i);
						}
		}
	});

	test('the demo budgets Idle starting checks and fitting without adding full setup', () => {
		const m = demoFixture();
		const c = characterOf('fixture:s2', m, defaults);
		const r = characterCost(c, { ...seedInputs(c), moves: 3, retries: 0 });
		expect(r.move(2)).toMatchObject({ id: 'idle', frames: 8, added: true });
		expect(r.setup.toGo).toBe(0);
		// Idle: an authored Skeleton V3 render plus eight output joint checks and one starting check per drawn view.
		expect(r.moves.toGo).toBeCloseTo(3 * (poseCallGens(8) + 9 * 0.1));
		// Worn gear uses anchored changes, while the held sword needs checks on its saved target frames.
		expect(r.itemJointGens).toBeCloseTo(4.2);
		for (let i = 0; i < c.items.length; i++)
			expect(r.item(i)).toMatchObject({
				remake: true,
				toGo: 100
			});
	});

	test('a demo copy keeps its free baseline after paid work', () => {
		const m = demoFixture();
		m.rig.animations.unshift({
			id: DEFAULT_MOVE,
			cells: 1,
			loop: true,
			frames: [{ cell: 0, ms: 100 }]
		});
		m.rig.animations.push({
			id: 'happy',
			kind: 'state',
			cells: 1,
			loop: false,
			frames: [{ cell: 0, ms: 100 }],
			source: { endpoint: '/edit-image-pixen' }
		});
		m.items[0].provenance.push(call('/edit-image-pixen', 1));
		const c = of(m, 'rig-copy');
		expect(c.kind).toBe('copy');
		expect(c.spent.generations).toBe(1);
		const r = characterCost(c, firstPass(seedInputs(c)));
		expect(r.setup.gens).toBe(0);
		expect(r.toGo).toBe(0);
		// The paid State is the only paid art on the copy.
		expect(r.total).toBe(r.states.gens);
		expect(r.states).toMatchObject({ route: 'pixen', assumed: false });
	});

	test('recorded character spend counts only its own distinct paid receipts', () => {
		const m = demoFixture();
		expect(characterRecordedCost(m)).toEqual({
			generations: 0,
			usd: 0,
			unknown: 0,
			calls: 0,
			replaced: 0
		});
		const jointCheck = call('/estimate-skeleton', 0.1);
		m.items[0].provenance.push(
			jointCheck,
			{ ...jointCheck, produced: ['walk/south/0'] },
			{ ...jointCheck, createdAt: '2026-11-22T00:01:00Z', replaced: true }
		);
		const dollars = call('/edit-image-pro-flash', 0, { jobId: 'item-job', usage: { usd: 0.08 } });
		m.items[1].provenance.push(
			{ ...dollars, usage: undefined },
			dollars,
			{ ...dollars, jobId: 'item-job-retry', replaced: true },
			call('/edit-animation-v2', 0, { jobId: 'empty-report', usage: {} }),
			call('/edit-animation-v2', 0, { jobId: 'missing-report', usage: undefined })
		);
		m.items[2].copiedFrom = { id: 'rig-other', name: 'Other' };
		m.items[2].provenance.push(call('/edit-animation-v2', 10, { jobId: 'another-characters-job' }));

		expect(characterRecordedCost(m, 'body')).toEqual({
			generations: 0.2,
			usd: 0,
			unknown: 0,
			calls: 2,
			replaced: 1
		});
		const total = characterRecordedCost(m);
		expect(characterRecordedCost(m, 'setup').generations).toBe(0.2);
		expect(total).toEqual({ generations: 0.2, usd: 0.16, unknown: 2, calls: 6, replaced: 2 });
		expect(of(m).spent).toEqual(total);
		expect(spentUsd(total, planRate(1))).toBeCloseTo(0.1612);

		// A move's own joint check is move spend, not setup.
		const moveCheck = { ...jointCheck, createdAt: '2026-11-22T00:02:00Z' };
		const index = m.items[0].provenance.push(moveCheck) - 1;
		m.rig.animations.push({
			id: 'wave',
			kind: 'move',
			cells: 1,
			loop: true,
			frames: [{ cell: 0, ms: 100 }],
			sources: { south: { route: 'v3', reference: moveCheck.requestHash, provenance: [index] } }
		});
		expect(characterRecordedCost(m, 'setup').generations).toBe(0.2);
		expect(characterRecordedCost(m).generations).toBeCloseTo(0.3);
	});

	test("a stowed look's receipts count in the character's and the item's recorded cost", () => {
		const m = demoFixture();
		const sword = m.items[1];
		const before = generationDetails(m, sword).cost;
		sword.stow = {
			target: 'back',
			layer: { id: 'stow', role: 'stow_back', z: 0 },
			provenance: [
				call('/edit-image-pro-flash', 6, { jobId: 'stow-old', replaced: true }),
				call('/edit-image-pro-flash', 6, { jobId: 'stow-new' })
			]
		};
		expect(characterRecordedCost(m)).toMatchObject({ generations: 12, calls: 2, replaced: 1 });
		expect(generationDetails(m, sword).cost).toMatchObject({
			generations: before.generations + 12,
			calls: before.calls + 2
		});
	});

	test('all characters count a provider job kept by a restored copy once', () => {
		const original = demoFixture();
		original.items[0].provenance.push(call('/edit-animation-v2', 10, { jobId: 'shared-job' }));
		const restored = structuredClone(original);
		expect(charactersRecordedCost([original, restored]).generations).toBe(10);
	});

	test('prices each facing of a saved move by its own route', () => {
		const m = manifest({
			cell: 64,
			directions: FOUR,
			moves: [{ id: 'slash', cells: 8, motion: 'authored:slash' }]
		});
		m.rig.animations[1].sources!.north = {
			route: 'pixminimax',
			reference: hash(2),
			motion: 'pixminimax:slash',
			provenance: [0]
		};
		const r = characterCost(of(m), firstPass(seedInputs(of(m))));
		const authored = moveEstimate(m, {
			id: 'slash',
			action: 'slash',
			frames: 8,
			animation: { model: 'skeleton-v3', frameCount: 8 },
			items: [],
			dirs: ['south', 'east', 'west']
		}).body;
		const native = moveEstimate(m, {
			id: 'slash',
			frames: 8,
			animation: { model: 'pixminimax', frameCount: 8 },
			items: [],
			dirs: ['north']
		}).body;
		expect(r.moves.gens).toBeCloseTo(authored + native);
	});

	test('a facing that was mirrored is not credited with the mirrored frames', () => {
		const mirrored: RigDirection[] = [
			{ id: 'south' },
			{ id: 'east' },
			{ id: 'north' },
			{ id: 'west', mirrorOf: 'east' }
		];
		const m = manifest({
			cell: 64,
			directions: mirrored,
			moves: [{ id: 'slash', cells: 8, motion: 'authored:slash' }],
			items: [{ id: 'coat' }]
		});
		const coat = m.items[1];
		coat.layers[0].cells = {
			slash: Object.fromEntries(
				['south', 'east', 'north'].map((d, i) => [
					d,
					Array.from({ length: 8 }, (_, f) => hash(300 + i * 10 + f))
				])
			)
		};
		coat.coverage = (['south', 'east', 'north'] as const).flatMap((d) =>
			Array.from({ length: 8 }, (_, f) => `slash/${d}/${f}` as const)
		);
		coat.dressed!.west = hash(51);
		const c = of(m);
		expect(characterCost(c, firstPass(seedInputs(c))).item(0).toGo).toBe(0);
		const unmirrored = { ...firstPass(seedInputs(c)), directions: FOUR };
		// West is now drawn: its body and its coat fit are new work, though east's frames would mirror into it.
		// The quote uses anchored fitting for West until a drawn standing pose with joints exists there.
		expect(characterCost(c, unmirrored).item(0).toGo).toBeCloseTo(10);
	});

	test('added States keep a saved managed route', () => {
		const m = manifest({ cell: 92, directions: FOUR });
		m.rig.animations.push({
			id: 'happy',
			kind: 'state',
			cells: 1,
			loop: false,
			frames: [{ cell: 0, ms: 100 }],
			source: { endpoint: '/create-character-state' }
		});
		const c = of(m);
		expect(c.addedState).toEqual({ route: 'managed', assumed: false });
		const r = characterCost(c, { ...firstPass(seedInputs(c)), states: 2 });
		// 15 gens plus one 0.1 joint check per drawn facing once it is saved.
		expect(r.states.toGo).toBeCloseTo(15.4);
		const unsaved = of(manifest({ cell: 92, directions: FOUR }));
		expect(
			characterCost(unsaved, { ...firstPass(seedInputs(unsaved)), states: 1 }).states
		).toMatchObject({
			route: 'pro',
			assumed: true
		});
	});

	test('prices saved riding States and Pro Flash States by their own routes', () => {
		const m = manifest({ cell: 64, directions: FOUR });
		m.rig.animations.push({
			id: 'riding',
			kind: 'state',
			cells: 1,
			loop: false,
			frames: [{ cell: 0, ms: 100 }],
			source: { endpoint: '/animate-with-skeleton-v3' }
		});
		const c = characterOf('rig-test', m, { ...defaults, stateModel: 'pro-flash' });
		const r = characterCost(c, { ...firstPass(seedInputs(c)), states: 2 });
		// Riding poses each of the four facings with a 3-frame skeleton-v3 call (2 gens); the added State packs the four
		// 64 px facings into one 128 px Pro Flash edit (6 gens, as quoted live), not Pro's price. Only the Pro Flash State
		// has its four facings' joints measured; riding poses on known joints.
		expect(r.states.gens).toBeCloseTo(4 * 2 + 6.4);
		expect(r.states.toGo).toBeCloseTo(6.4);
		expect(r.states.route).toBe('pro-flash');
	});

	test('forecasts managed Pro States for eligible registered and planned characters', () => {
		const m = manifest({ cell: 128, directions: FOUR });
		const linked = characterOf('rig-test', m, defaults, true);
		const unlinked = characterOf('rig-test', m, defaults);
		const planned = newCharacter({ body: 104, frame: 128, directions: MIRRORED_FOUR }, defaults);
		// The State's own price, without the 0.1 joint check per drawn facing that follows its save.
		const price = (c: typeof linked, moves = 0) => {
			const r = characterCost(c, { ...firstPass(seedInputs(c)), states: 1, moves });
			return { ...r.states, toGo: +(r.states.toGo - r.drawn.length * 0.1).toFixed(2) };
		};
		expect(price(linked)).toMatchObject({ route: 'managed', toGo: 25 });
		// A new character is registered only by its first template move (Walk is the second suggestion).
		expect(price(planned)).toMatchObject({ route: 'pro', toGo: 10 });
		expect(price(planned, 2)).toMatchObject({ route: 'managed', toGo: 25 });
		expect(price(unlinked)).toMatchObject({ route: 'pro', toGo: 10 });
		// PixelLab prices the drawn artwork, forecast from the body size. Live receipts (2026-12-04) by body.
		for (const [body, billed] of [
			[48, 10],
			[68, 10],
			[72, 10],
			[76, 15],
			[84, 15],
			[92, 15],
			[100, 15],
			[104, 25],
			[120, 25]
		]) {
			const drawn = newCharacter({ body, frame: 128, directions: MIRRORED_FOUR }, defaults);
			expect(price(drawn, 2)).toMatchObject({ route: 'managed', toGo: billed });
		}
		// Nothing registers a character whose west is drawn on its own, so its States stay local Pro edits.
		const westDrawn = newCharacter({ body: 96, frame: 128, directions: FOUR }, defaults);
		expect(price(westDrawn, 2)).toMatchObject({ route: 'pro', toGo: 10 });
	});

	test('measures each saved State once, outside the retries', () => {
		const c = of(manifest({ cell: 64, directions: FOUR }));
		const added = (retries: number) =>
			characterCost(c, { ...firstPass(seedInputs(c)), states: 1, retries }).states;
		expect(added(0)).toMatchObject({ route: 'pro', toGo: 10.4 });
		// Four drawn facings add 0.4 gens of joint checks, measured once however many retries are budgeted.
		expect(added(2).toGo).toBeCloseTo(3 * 10 + 0.4);
	});

	test('registers a planned character once, outside the retries', () => {
		const planned = newCharacter({ body: 96, frame: 128, directions: MIRRORED_FOUR }, defaults);
		for (const retries of [0, 2]) {
			const moves = (registered: boolean) =>
				characterCost(
					{ ...planned, registered },
					{ ...firstPass(seedInputs(planned)), moves: 2, retries }
				).moves.gens;
			expect(moves(false) - moves(true)).toBeCloseTo(0.25);
		}
	});
});

test('a borrowed item without its own standing design points to a copy for this character', () => {
	const m = manifest({
		cell: 64,
		directions: [{ id: 'south' }] as RigDirection[],
		items: [
			{ id: 'own' },
			{
				id: 'copy',
				route: undefined,
				extra: { copiedFrom: { id: 'rig-other', name: 'Other' }, dressed: undefined }
			}
		]
	});
	m.items[2].layers[0].cells = {};
	expect(borrowedFrom(m, m.items[1])).toBeUndefined();
	expect(borrowedFrom(m, m.items[2])).toBe('Other');
});
