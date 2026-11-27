// Advanced creation options (model, outline, detail, item method) and the generation details read from provenance.
import { expect, test } from 'vitest';
import { createCharacter, drawRequest, labelViews } from '../../src/studio/create.ts';
import { estimate } from '../../src/studio/movePricing.ts';
import { createPlan, itemPlan } from '../../src/studio/apiPlans.ts';
import { itemRoute } from '../../src/studio/itemRoute.ts';
import {
	MODELS,
	MODEL_IDS,
	bodyErrors,
	draftErrors,
	modelOf,
	newCharacterDraft,
	styleOf
} from '../../src/studio/characterConfig.ts';
import { DIRECTIONS } from '../../src/lib/rig/rig.ts';
import {
	costText,
	generationDetails,
	recordedCost,
	requestPromptOf,
	seedOf,
	toolOf
} from '../../src/lib/store/generation.ts';
import type { Item, Manifest, Provenance } from '../../src/lib/store/manifest.ts';
import type { RigCtx } from '../../src/lib/items/run.ts';
import { equipmentFixture } from './equipment-fixture.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';

const four = (['south', 'east', 'north', 'west'] as const).map((id) => ({ id }));
const spec = { description: 'farmer', name: 'F', size: 48, seed: 7, directions: four };

test('Standard uses the eight-view template draw and keeps V3 registration', () => {
	const standard = {
		...spec,
		exactPrompt: true,
		model: 'standard',
		detail: 'highly detailed'
	} as const;
	expect(drawRequest(standard, 7)).toEqual({
		method: 'POST',
		path: '/create-character-with-8-directions',
		body: {
			description: 'farmer',
			image_size: { width: 48, height: 48 },
			view: 'low top-down',
			template_id: 'mannequin',
			seed: 7,
			mode: 'standard',
			detail: 'high detail'
		}
	});
	expect(
		createPlan(standard)
			.slice(0, 2)
			.map(({ path, generations }) => [path, generations])
	).toEqual([
		['/create-character-with-8-directions', 1],
		['/create-character-v3', 0.25]
	]);
});

test('a default creation sends the same V3 body as before Advanced existed', () => {
	expect(drawRequest({ ...spec, exactPrompt: true }, 7)).toEqual({
		method: 'POST',
		path: '/create-character-v3',
		body: {
			description: 'farmer',
			image_size: { width: 48, height: 48 },
			view: 'low top-down',
			template_id: 'mannequin',
			seed: 7,
			no_background: true
		}
	});
	expect(styleOf({})).toEqual({});
	expect(styleOf({ model: 'v3', outline: '', detail: '' })).toEqual({});
});

test('V3 style hints reach the request; Pro Flash drops them and no_background', () => {
	const v3 = drawRequest(
		{ ...spec, exactPrompt: true, outline: 'lineless', detail: 'highly detailed' },
		7
	);
	expect(v3.body).toMatchObject({ outline: 'lineless', detail: 'highly detailed' });
	const flash = drawRequest({ ...spec, exactPrompt: true, model: 'pro-flash' }, 7);
	expect(flash.path).toBe('/create-character-pro-flash');
	expect(flash.body).toEqual({
		description: 'farmer',
		image_size: { width: 48, height: 48 },
		view: 'low top-down',
		template_id: 'mannequin',
		seed: 7
	});
	// The form never sends hints with Pro Flash.
	expect(styleOf({ model: 'pro-flash', outline: 'lineless', detail: 'low detail' })).toEqual({
		model: 'pro-flash'
	});
});

test('Pro draws from text with a transparent background and no V3 hints', () => {
	const pro = drawRequest({ ...spec, exactPrompt: true, model: 'pro' }, 7);
	expect(pro.path).toBe('/create-character-pro');
	expect(pro.body).toEqual({
		description: 'farmer',
		image_size: { width: 48, height: 48 },
		view: 'low top-down',
		template_id: 'mannequin',
		seed: 7,
		no_background: true
	});
	expect(styleOf({ model: 'pro', outline: 'lineless' })).toEqual({ model: 'pro' });
	expect(toolOf({ endpoint: '/create-character-pro', params: {} })).toBe('Character Pro');
});

test('character references use the selected model’s documented image field and keep artwork out of the plan', async () => {
	const reference = { width: 48, height: 64, base64: 'picked-image' };
	const image = { type: 'base64', format: 'png', base64: reference.base64 };
	const standard = { ...spec, size: 64, reference, model: 'standard' } as const;
	expect(drawRequest(standard, 7)).toMatchObject({
		path: '/create-character-with-8-directions',
		body: { mode: 'standard', directions: { south: image } }
	});
	expect(JSON.stringify(createPlan(standard))).not.toContain(reference.base64);
	await expect(createCharacter({ ...standard, size: 48 })).rejects.toThrow(/Increase Body size/);
	expect(drawRequest({ ...spec, reference }, 7).body).toMatchObject({ reference_image: image });
	expect(drawRequest({ ...spec, reference, model: 'pro' }, 7).body).toMatchObject({
		method: 'create_from_concept',
		concept_image: image
	});
	expect(drawRequest({ ...spec, size: 64, reference, model: 'pro-flash' }, 7).body).toMatchObject({
		style_image: { image, size: { width: 48, height: 64 } }
	});
	expect(estimate({ ...spec, reference }).gens).toBe(1.25);
	expect(JSON.stringify(createPlan({ ...spec, reference }))).not.toContain(reference.base64);
	await expect(
		createCharacter({ ...spec, frame: 64, reference: { ...reference, height: 65 } })
	).rejects.toThrow(/Increase Frame/);
	await expect(
		createCharacter({ ...spec, model: 'pro', reference: { ...reference, height: 1025 } })
	).rejects.toThrow(/1024 × 1024/);
	await expect(createCharacter({ ...spec, model: 'pro-flash', reference })).rejects.toThrow(
		/Increase Body size/
	);
});

test('every model limit comes from the MODELS table, in the form and before spending', async () => {
	expect(MODEL_IDS).toEqual(['v3', 'pro', 'pro-flash', 'standard']);
	expect(modelOf(undefined)).toBe(MODELS.v3);
	expect(modelOf('nonsense')).toBe(MODELS.v3);
	expect(MODEL_IDS.map((id) => [id, MODELS[id].body.max, MODELS[id].styleHints])).toEqual([
		['v3', 256, true],
		['pro', 168, false],
		['pro-flash', 256, false],
		['standard', 128, true]
	]);
	const proError = 'Body size must be 32–168 whole pixels with Pro.';
	expect(bodyErrors(172, 'pro').map((e) => e.message)).toEqual([proError]);
	expect(bodyErrors(168, 'pro')).toEqual([]);
	expect(bodyErrors(172, 'v3')).toEqual([]);
	expect(bodyErrors(170, 'v3').map((e) => e.message)).toEqual([
		'Body size must use 4 px steps (32, 36, …, 256).'
	]);
	const d = { ...newCharacterDraft(), prompt: 'A knight', body: 172, model: 'pro' as const };
	expect(draftErrors(d).map((e) => e.message)).toContain(proError);
	expect(draftErrors({ ...d, body: 168 })).toEqual([]);
	expect(draftErrors({ ...d, model: 'v3' })).toEqual([]);
	for (const frame of [256, undefined]) {
		const e = await createCharacter({ ...spec, size: 172, frame, model: 'pro' }).catch(
			(e: Error) => e.message
		);
		expect(e).toMatch(/Body size must be 32–168/);
	}
	// A limit change is a one-line edit: raising Pro's maximum lets 172 through everywhere.
	const max = MODELS.pro.body.max;
	MODELS.pro.body.max = 176;
	try {
		expect(draftErrors(d)).toEqual([]);
	} finally {
		MODELS.pro.body.max = max;
	}
});

test('only models with style hints send outline and detail', async () => {
	expect(styleOf({ model: 'v3', outline: 'lineless' })).toEqual({ outline: 'lineless' });
	expect(styleOf({ model: 'pro', outline: 'lineless' })).toEqual({ model: 'pro' });
	const e = await createCharacter({ ...spec, model: 'pro', detail: 'low detail' }).catch(
		(e: Error) => e.message
	);
	expect(e).toContain('Outline and detail do not apply to Pro.');
});

test("Pro's unlabeled views map to PixelLab's direction order; labeled views pass through", () => {
	const unlabeled = DIRECTIONS.map((_, i) => ({ label: String(i) }));
	expect(labelViews('pro', unlabeled).map((v) => v.label)).toEqual(DIRECTIONS);
	const labeled = [{ label: 'south' }, { label: 'east' }];
	expect(labelViews('pro-flash', labeled)).toBe(labeled);
	expect(labelViews(undefined, labeled)).toBe(labeled);
});

test('Pro Flash estimates follow the measured /pro-flash/cost table', () => {
	const flash = (size: number) => estimate({ directions: four, size, model: 'pro-flash' }).gens;
	expect(flash(48)).toBe(6.25); // billed 6 + 0.25 registration live (2026-11-12)
	expect(flash(96)).toBe(7.25);
	expect(flash(128)).toBe(8.25);
	expect(flash(200)).toBe(11.25);
	expect(flash(256)).toBe(17.25);
	expect(estimate({ directions: four, size: 48 }).gens).toBe(2.25);
	// Pro: billed 10 gens at 48 px and 25 at 128 px (live 2026-11-13); other sizes disclose a range up to a safe bound.
	const pro = (size: number) => estimate({ directions: four, size, model: 'pro' });
	expect(pro(48)).toMatchObject({ gens: 10.25, maxGens: 10.65 });
	expect(pro(128)).toMatchObject({ gens: 25.25, maxGens: 25.65 });
	expect(pro(96)).toMatchObject({ gens: 19.25, maxGens: 25.65 });
	expect(pro(168)).toMatchObject({ gens: 25.25, maxGens: 33.65 });
	// The API preview discloses the same Pro range as the footer, not only its low end.
	const note = createPlan({ ...spec, size: 96, model: 'pro' })[0].note;
	expect(note).toContain('about 19–25 gens at 96 px');
	expect(createPlan({ ...spec, size: 48, model: 'pro' })[0].note).toContain('about 10 gens');
	// The preview's first call is the draw at the same price.
	const plan = createPlan({ ...spec, model: 'pro-flash' });
	expect(plan[0].path).toBe('/create-character-pro-flash');
	expect(plan[0].generations).toBe(6);
});

test('cost estimates clamp out-of-range body sizes and references to the model limits', () => {
	for (const model of [undefined, 'pro-flash', 'standard'] as const) {
		const { min, max } = MODELS[model ?? 'v3'].body;
		expect(estimate({ directions: four, size: 512, model })).toEqual(
			estimate({ directions: four, size: max, model })
		);
		expect(estimate({ directions: four, size: 0, model })).toEqual(
			estimate({ directions: four, size: min, model })
		);
	}
	expect(estimate({ directions: four, size: 400, model: 'pro' })).toEqual(
		estimate({ directions: four, size: MODELS.pro.body.max, model: 'pro' })
	);
	// The form can hold artwork larger than V3 accepts; that artwork is never created, so it never raises the price.
	expect(
		estimate({ directions: four, size: 48, reference: { width: 300, height: 300, base64: '' } })
	).toEqual(
		estimate({
			directions: four,
			size: 48,
			reference: { width: 256, height: 256, base64: '' }
		})
	);
});

test('creation refuses unknown models, hints and hints combined with Pro Flash before spending', async () => {
	const bad = async (extra: Record<string, unknown>) =>
		createCharacter({ ...spec, ...extra } as Parameters<typeof createCharacter>[0]).catch(
			(e: Error) => e.message
		);
	expect(await bad({ model: 'pro-max' })).toContain('Invalid model.');
	expect(await bad({ outline: 'thick' })).toContain('Invalid outline.');
	expect(await bad({ detail: 'ultra' })).toContain('Invalid detail.');
	expect(await bad({ model: 'pro-flash', outline: 'lineless' })).toContain(
		'Outline and detail do not apply to Pro Flash.'
	);
});

async function posableCtx(): Promise<RigCtx> {
	const project = await equipmentFixture(),
		rec = { id: 'fixture', savedAt: '', origin: 'studio' as const, manifest: project.manifest };
	const points = LABELS.map((label) => ({ label, x: 0.5, y: 0.5 })),
		reference = project.manifest.items[0].layers[0].cells!.rest!.south![0]!;
	project.manifest.rig.rest = { south: { image: reference, keypoints: points } };
	project.manifest.rig.animations[0].sources = {
		south: { route: 'skeleton-v3', reference, keypoints: [points], provenance: [] }
	};
	return { rec, project };
}

test('the item animation method is honored, previewed and never silently replaced', async () => {
	const ctx = await posableCtx(),
		rig = ctx.rec.manifest.rig,
		input = { name: 'Hood', slot: 'head', prompt: 'brown hood' };
	expect(itemRoute.draft(ctx, input, []).spec.method).toBe('skel');
	expect(itemRoute.draft(ctx, { ...input, method: 'anchor' }, []).spec.method).toBe('anchor');
	expect(itemPlan(ctx, { ...input, method: 'anchor' }).map((c) => c.path)).toContain(
		'/edit-animation-v2'
	);
	// A rig without stored joints cannot pose: an explicit request fails before any plan or spend.
	ctx.rec.manifest.rig.rest = {};
	expect(() => itemRoute.plan(rig, ctx, { ...input, method: 'skel' })).toThrow(
		'Skeleton posing is not available'
	);
	expect(itemRoute.draft(ctx, input, []).spec.method).toBe('anchor');
});

const prov = (p: Partial<Provenance>): Provenance => ({
	endpoint: '/edit-animation-v2',
	params: {},
	seed: 1,
	requestHash: 'sha256:x',
	createdAt: '2026-11-12T10:00:00.000Z',
	produced: [],
	...p
});

test('generation details summarize tools, prompts, settings and recorded cost from provenance', async () => {
	const { manifest } = await equipmentFixture();
	const base = manifest.items.find((i) => i.id === manifest.rig.baseItem)!;
	base.prompt = 'farmer';
	base.provenance = [
		prov({
			endpoint: '/create-character-v3',
			params: {
				description: 'farmer, guidance',
				image_size: { width: 48, height: 48 },
				seed: 9,
				outline: 'lineless',
				detail: 'highly detailed'
			},
			seed: 9,
			usage: { generations: 2 },
			createdAt: '2026-11-12T10:05:00.000Z'
		}),
		prov({
			endpoint: '/create-character-v3',
			params: { description: 'farmer', reference_image: { sha256: 'a' }, direction_images: {} },
			createdAt: '2026-11-12T10:01:00.000Z'
		}),
		prov({
			endpoint: '/characters/animations',
			params: { mode: 'skeleton-v3' },
			usage: { generations: 3 }
		})
	];
	const g = generationDetails(manifest, base);
	expect(g.prompt).toBe('farmer');
	expect(g.requestPrompts).toEqual(['farmer, guidance', 'farmer']);
	expect(g.tools).toEqual([
		{ name: 'Character V3', calls: 2 },
		{ name: 'Character animation (Skeleton V3)', calls: 1 }
	]);
	const settings = Object.fromEntries(g.settings.map((s) => [s.label, s.value]));
	expect(settings).toMatchObject({ Body: '48 px', Outline: 'None', Detail: 'High', Seed: '9' });
	expect(g.cost).toEqual({ generations: 5, usd: 0, unknown: 1, calls: 3, replaced: 0 });
	expect(g.createdAt).toBe('2026-11-12T10:00:00.000Z');
	base.provenance[0].params.reference_image = { sha256: 'b' };
	base.provenance.reverse();
	const referenceSettings = Object.fromEntries(
		generationDetails(manifest, base).settings.map((setting) => [setting.label, setting.value])
	);
	expect(referenceSettings).toMatchObject({ Reference: 'Starting sprite', Seed: '9' });
	expect(referenceSettings).not.toHaveProperty('Body');
	// An item made before details existed, with nothing recorded, shows nothing rather than failing.
	const bare = { ...base, id: 'x', provenance: [] } as Item;
	expect(generationDetails(manifest, bare)).toMatchObject({
		requestPrompts: [],
		tools: [],
		cost: { calls: 0 }
	});
	expect(generationDetails(manifest, bare).createdAt).toBeUndefined();
});

test('re-rolled attempts count toward the recorded cost', async () => {
	const { manifest } = await equipmentFixture();
	const item = manifest.items.find((i) => i.id !== manifest.rig.baseItem)!;
	item.provenance = [
		prov({ params: { description: 'hood, on green key' }, usage: { generations: 4 }, jobId: 'a' }),
		prov({ usage: { generations: 4, usd: 0.01 }, replaced: true, jobId: 'b' })
	];
	const cost = recordedCost(item.provenance);
	expect(cost).toEqual({ generations: 8, usd: 0.01, unknown: 0, calls: 2, replaced: 1 });
	expect(costText(cost)).toBe('8 gens · $0.010');
	expect(toolOf(item.provenance[0])).toBe('Edit animation V2');
	expect(requestPromptOf(item.provenance[0])).toBe('hood, on green key');
});

test('details never invent a seed, a date or a cost', () => {
	const est = prov({ endpoint: '/estimate-skeleton', params: {}, seed: 0 });
	expect(seedOf(est)).toBeUndefined();
	expect(seedOf(prov({ params: { seed: 0 } }))).toBe(0);
	expect(toolOf(prov({ endpoint: '/characters/abc' }))).toBe('Character read');
	// Reported zero cost is free; absent usage is unknown; malformed usage adds nothing.
	expect(costText(recordedCost([prov({ usage: { generations: 0, usd: 0 } })]))).toBe('Free');
	expect(costText(recordedCost([]))).toBe('');
	expect(
		recordedCost([prov({ usage: { generations: 'x' as unknown as number, usd: 0.0004 } })])
	).toMatchObject({ generations: 0, usd: 0.0004 });
	expect(costText(recordedCost([prov({ usage: { usd: 0.0004 } })]))).toBe('$0.0004');
});

test('the earliest call is the creation date whatever the order or offset', async () => {
	const { manifest } = await equipmentFixture();
	const item = manifest.items.find((i) => i.id !== manifest.rig.baseItem)!;
	item.provenance = [
		prov({ createdAt: '2026-11-12T10:00:00+02:00' }),
		prov({ createdAt: '2026-11-12T09:00:00.000Z' }),
		prov({ createdAt: 'not a date' })
	];
	expect(generationDetails(manifest, item).createdAt).toBe('2026-11-12T08:00:00.000Z');
});
