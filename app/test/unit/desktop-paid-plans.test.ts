import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { readAgentZip } from '../../src/desktop/agentFolder.ts';
import { sha256, stableStringify } from '../../src/lib/image/hash.ts';
import { decodePngBytes, encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { readReference } from '../../src/lib/image/reference.ts';
import { itemPoseBatches } from '../../src/lib/items/items.ts';
import * as db from '../../src/lib/store/db.ts';
import * as dress from '../../src/lib/dress/dress.ts';
import * as projects from '../../src/lib/store/project.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import type { Project } from '../../src/lib/store/manifest.ts';
import { zip } from '../../src/lib/store/zip.ts';
import { DEFAULT_MOVE } from '../../src/lib/rig/rig.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import * as reframe from '../../src/lib/rig/reframe.ts';
import { readStandingInput } from '../../src/lib/rig/standing-input.ts';
import { itemRoute } from '../../src/studio/itemRoute.ts';
import { estimate, moveEstimate } from '../../src/studio/movePricing.ts';
import * as moveRegistration from '../../src/studio/moveRegistration.ts';
import * as characterLink from '../../src/studio/pixelLabCharacterLink.ts';
import * as creationSettings from '../../src/studio/creationSettings.ts';
import type { CreateSpec, MoveSpec } from '../../src/studio/create.ts';
import * as itemFitLabels from '../../src/studio/itemFitLabels.ts';
import {
	characterPlan,
	equipmentPlan,
	importedMotionPlan,
	equipmentReference,
	itemPlan,
	movePlan
} from '../../src/studio/automation/paid/plans.ts';
import { importedMotionRow } from '../../src/studio/automation/assetImport.ts';
import type { Receipt } from '../../src/studio/automation/paid/ledger.ts';
import { planQuote } from '../../src/studio/automation/paid/quote.ts';
import { setupRigPlan } from '../../src/studio/automation/paid/setupPlan.ts';
import * as setup from '../../src/studio/setup.ts';
import * as create from '../../src/studio/create.ts';
import { LocalizedError, message, PreflightWarning } from '../../src/lib/message.ts';
import type { Balance } from '../../src/lib/pixellab/routes.ts';
import { equipmentFixture } from './equipment-fixture.ts';

const fixture = vi.hoisted(() => ({
	app: { key: '', keyRejected: false, balance: null as Balance | null },
	project: undefined as Project | undefined,
	record: undefined as StoredProject | undefined,
	startCreate: vi.fn(),
	startItem: vi.fn(),
	startMove: vi.fn(),
	startSetup: vi.fn(),
	adjustCharacter: vi.fn(),
	setupWorkBlock: vi.fn<() => 'running' | 'stopped' | undefined>(),
	moveWorkBlock: vi.fn<() => 'stopped_work' | 'move_review' | 'busy' | undefined>(),
	moving: { spec: null as { activityScope?: string } | null },
	settingUp: { spec: null as { activityScope?: string } | null },
	desktop: true,
	worn: {} as Record<string, string>,
	variants: {} as Record<string, string>
}));
vi.mock('../../src/desktop/native.ts', async (original) => ({
	...(await original<typeof import('../../src/desktop/native.ts')>()),
	isDesktop: () => fixture.desktop
}));
vi.mock('../../src/studio/automation/assetImport.ts', () => ({ importedMotionRow: vi.fn() }));
vi.mock('../../src/desktop/agentFolder.ts', () => ({ readAgentZip: vi.fn() }));
vi.mock('../../src/lib/image/reference.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/image/reference.ts')>()),
	readReference: vi.fn()
}));
vi.mock('../../src/lib/app.svelte.ts', () => ({ app: fixture.app }));
vi.mock('whisper-i18n/svelte', () => ({ t: (key: string) => key, formatNumber: String }));
vi.mock('../../src/lib/i18n.ts', () => ({
	displayNestedMessage: (value: string | { key: string }) =>
		typeof value === 'string' ? value : value.key
}));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	doc: { id: 'rig-fixture', items: fixture.worn, variants: fixture.variants },
	openingProjectId: () => '',
	flushSave: async () => {},
	pendingMoves: () => [],
	moveWorkBlock: fixture.moveWorkBlock,
	moving: fixture.moving,
	settingUp: fixture.settingUp,
	startCreate: fixture.startCreate,
	startItem: fixture.startItem,
	startMove: fixture.startMove,
	startSetup: fixture.startSetup,
	adjustCharacter: fixture.adjustCharacter,
	frameEditsBlocked: () => '',
	setupWorkBlock: fixture.setupWorkBlock,
	stoppedSetup: () =>
		fixture.setupWorkBlock() === 'stopped'
			? { projectId: 'rig-stopped', activityScope: 'paid:stopped-setup' }
			: null,
	paidItemCompletion: () => Promise.resolve()
}));
vi.mock('../../src/studio/promptSuggestions.svelte.ts', () => ({ promptSuggestions: () => [] }));
vi.mock('../../src/studio/settingsDefaults.svelte.ts', () => ({
	currentItemDrawing: () => 'skeleton'
}));

const characterId = 'rig-fixture';
const activityId = 'paid:fixture';
const signal = new AbortController().signal;
const setTarget = vi.fn(async (_id: string) => {});
const quoteOf = async (planned: Awaited<ReturnType<typeof movePlan>>) => {
	if (!('plan' in planned)) throw new Error('Expected a priced plan.');
	return planQuote(planned.plan);
};
const launch = (kind: Receipt['kind']) => ({
	revision: 9,
	setTarget,
	note: async () => {},
	receipt: {
		activityId,
		kind,
		characterId,
		fingerprint: 'test',
		name: 'Fixture',
		startedAt: new Date().toISOString(),
		started: true,
		outcome: 'queued',
		price: {}
	} satisfies Receipt
});

beforeEach(async () => {
	vi.clearAllMocks();
	delete fixture.variants.hat;
	fixture.app.key = '';
	fixture.moveWorkBlock.mockReturnValue(undefined);
	fixture.setupWorkBlock.mockReturnValue(undefined);
	const project = (fixture.project = await equipmentFixture());
	const { rig, items } = project.manifest;
	rig.animations[0].id = DEFAULT_MOVE;
	for (const item of items) {
		const cells = item.layers[0].cells!;
		cells[DEFAULT_MOVE] = cells.rest;
		delete cells.rest;
	}
	const base = items[0].layers[0].cells![DEFAULT_MOVE].south![0]!;
	const points = LABELS.map((label) => ({ label, x: 0.5, y: 0.5 }));
	rig.rest = { south: { image: base, keypoints: points } };
	rig.animations.push({
		id: 'walk',
		cells: 3,
		frames: [0, 1, 2].map((cell) => ({ cell, ms: 100 })),
		loop: true,
		sources: {
			south: {
				route: 'import',
				reference: base,
				keypoints: [points, points, points],
				motion: 'estimated:frozen-import',
				provenance: []
			}
		}
	});
	items[0].layers[0].cells!.walk = { south: [base, base, base] };
	items[1].dressed = { south: items[1].layers[0].cells![DEFAULT_MOVE].south![0]! };
	items[1].route = 'skeleton-pose';
	items[1].key = 'green';
	items[1].standing = DEFAULT_MOVE;
	fixture.record = { id: characterId, savedAt: '', origin: 'studio', manifest: project.manifest };
	vi.spyOn(projects, 'loadProject').mockResolvedValue({ rec: fixture.record, project });
	vi.spyOn(db, 'get').mockImplementation(() => Promise.resolve(fixture.record as never));
});

test('rig setup quotes the exact saved artwork and refuses changed inputs or stopped setup', async () => {
	const args = { characterId, appearance: 'Green coat', standingClipId: DEFAULT_MOVE };
	const record = fixture.record!;
	vi.spyOn(setup, 'savedSetupPlan').mockResolvedValue({
		restAnim: DEFAULT_MOVE,
		rest: {},
		registrationDirections: 4,
		fixedRest: true,
		frames: new Map(),
		skipped: [],
		gens: 0.25,
		warnings: [],
		reconnect: true
	});
	vi.spyOn(setup, 'setupGens').mockResolvedValue(0.25);
	const quoted = await setupRigPlan({ ...args, dryRun: true }, signal);
	if ('blocked' in quoted) throw new Error('Expected a setup quote.');
	const price = quoted.plan.price;
	expect(price).toMatchObject({ reconnect: true, framesForMeasurement: 0 });
	expect(fixture.startSetup).not.toHaveBeenCalled();
	const quote = await quoteOf(quoted);
	const request = { ...args, requestId: crypto.randomUUID(), expectedQuote: quote };
	record.manifest.rig.pivot.x++;
	expect(await quoteOf(await setupRigPlan(request, signal))).not.toBe(quote);
	record.manifest.rig.pivot.x--;
	const admitted = await setupRigPlan(request, signal);
	expect(await quoteOf(admitted)).toBe(quote);
	if ('blocked' in admitted) throw new Error('Expected a setup plan.');
	await admitted.plan.start(launch('setup'));
	expect(fixture.startSetup).toHaveBeenCalledExactlyOnceWith(
		expect.objectContaining({
			projectId: characterId,
			activityScope: activityId,
			restAnim: DEFAULT_MOVE,
			approvedGens: 0.25,
			approvedArtwork: await setup.setupArtwork(record)
		})
	);
	fixture.setupWorkBlock.mockReturnValue('stopped');
	await expect(setupRigPlan({ ...args, dryRun: true }, signal)).rejects.toMatchObject({
		code: 'stopped_work',
		next: [
			{
				tool: 'resolve_stopped_move',
				args: { activityId: 'paid:stopped-setup', characterId: 'rig-stopped', action: 'dismiss' }
			}
		]
	});
});
afterEach(() => vi.restoreAllMocks());

test('busy or stopped Move work still prices but blocks admission without starting a generation', async () => {
	const args = { characterId, redraw: 'walk', prompt: 'A slower walk', acceptWarnings: true };
	const quoted = await movePlan(args, signal);
	if (!('plan' in quoted)) throw new Error('Expected the fixture Move to be priced.');
	fixture.moveWorkBlock.mockReturnValue('stopped_work');
	const stopped = { code: 'stopped_work', message: expect.stringContaining('get_activity') };
	// Pricing is read-only: a dry run quotes the same while a Move is stopped or running.
	await expect(movePlan(args, signal)).resolves.toMatchObject({
		plan: { price: quoted.plan.price }
	});
	expect(() => quoted.plan.admit?.()).toThrow(expect.objectContaining(stopped));
	await expect(quoted.plan.start(launch('move'))).rejects.toMatchObject(stopped);
	fixture.moveWorkBlock.mockReturnValue('busy');
	fixture.moving.spec = { activityScope: 'paid:running' };
	await expect(movePlan(args, signal)).resolves.toMatchObject({
		plan: { price: quoted.plan.price }
	});
	// A refused start names the running work to wait on.
	expect(() => quoted.plan.admit?.()).toThrow(
		expect.objectContaining({
			code: 'busy',
			message: expect.stringContaining('Wait for paid:running with get_activity'),
			next: [
				expect.objectContaining({
					tool: 'get_activity',
					args: { ids: ['paid:running'], waitSeconds: 50 }
				})
			]
		})
	);
	fixture.moving.spec = null;
	fixture.moveWorkBlock.mockReturnValue('move_review');
	expect(() => quoted.plan.admit?.()).toThrow(
		expect.objectContaining({
			code: 'needs_user',
			message: expect.stringContaining('review_item_fix, then accept_item_fix or delete_result')
		})
	);
	expect(fixture.startMove).not.toHaveBeenCalled();
});

test('an unfinished rig setup blocks a Move start before it is charged, naming the step that unblocks it', async () => {
	const args = { characterId, redraw: 'walk', prompt: 'A slower walk', acceptWarnings: true };
	const quoted = await movePlan(args, signal);
	if (!('plan' in quoted)) throw new Error('Expected the fixture Move to be priced.');
	fixture.setupWorkBlock.mockReturnValue('running');
	fixture.settingUp.spec = { activityScope: 'paid:setup' };
	expect(() => quoted.plan.admit?.()).toThrow(
		expect.objectContaining({
			code: 'busy',
			message: expect.stringContaining('Wait for the rig setup to finish'),
			next: [
				expect.objectContaining({
					tool: 'get_activity',
					args: { ids: ['paid:setup'], waitSeconds: 50 }
				})
			]
		})
	);
	fixture.settingUp.spec = null;
	fixture.setupWorkBlock.mockReturnValue('stopped');
	expect(() => quoted.plan.admit?.()).toThrow(
		expect.objectContaining({
			code: 'stopped_work',
			next: [expect.objectContaining({ tool: 'resolve_stopped_move' })]
		})
	);
	await expect(quoted.plan.start(launch('move'))).rejects.toMatchObject({ code: 'stopped_work' });
	expect(fixture.startMove).not.toHaveBeenCalled();
});

test('character automation quotes the current V3 standing draw and forwards its activity scope', async () => {
	const args = { details: 'A green knight', name: 'Knight', acceptWarnings: true };
	const result = await characterPlan(args, signal);
	expect(result).toHaveProperty('plan');
	if (!('plan' in result)) return;
	// The fresh seed and character id belong to the run, not the quote.
	expect(await quoteOf(result)).toBe(await quoteOf(await characterPlan(args, signal)));
	expect(result.plan.purpose).toMatchObject({
		key: 'desktop.generationPurpose.character',
		vars: { character: 'Knight' }
	});
	await result.plan.start(launch('character'));
	const spec = fixture.startCreate.mock.calls[0][0] as CreateSpec;
	expect(result.plan.maximum).toBe(estimate(spec).maxGens);
	expect(spec).toMatchObject({
		activityScope: activityId,
		projectId: characterId,
		name: 'Knight',
		exactPrompt: true
	});
});

test('a character model choice changes the price and quote, and the dry run prices every model', async () => {
	const args = { details: 'A green knight', name: 'Knight', acceptWarnings: true, dryRun: true };
	const v3 = await characterPlan(args, signal);
	const pro = await characterPlan({ ...args, model: 'pro' }, signal);
	if (!('plan' in v3) || !('plan' in pro)) throw new Error('Expected priced character plans.');
	expect(v3.plan.price.model).toBe('v3');
	expect(pro.plan.price.model).toBe('pro');
	expect(pro.plan.maximum).not.toBe(v3.plan.maximum);
	expect(await quoteOf(pro)).not.toBe(await quoteOf(v3));
	expect(v3.modelSelection).toMatchObject({
		eligible: true,
		resolvedModels: ['V3'],
		default: { source: 'characterDefault', reason: expect.stringContaining('every angle') }
	});
	expect(pro.modelSelection).toMatchObject({
		resolvedModels: ['Pro', 'V3'],
		default: { source: 'explicit' }
	});
	const options = v3.modelOptions as { id: string; generations: number }[];
	expect(options.map(({ id }) => id)).toEqual(['v3', 'pro', 'pro-flash', 'standard']);
	expect(options[0]).toMatchObject({
		label: 'Consistent character views',
		recommended: true,
		default: true,
		eligible: true,
		generations: v3.plan.maximum
	});
	expect(options[1]).toMatchObject({
		generations: pro.plan.maximum,
		retry: { ...args, model: 'pro' }
	});
	await pro.plan.start(launch('character'));
	expect(fixture.startCreate).toHaveBeenCalledWith(expect.objectContaining({ model: 'pro' }));
	await expect(characterPlan({ ...args, model: 'v4' }, signal)).rejects.toThrow(
		'Choose a character model: v3, pro, pro-flash, standard.'
	);
});

test('a character model that cannot draw the body answers with a priced correction', async () => {
	const args = { details: 'A green knight', bodySize: 160, model: 'standard', dryRun: true };
	const result = await characterPlan(args, signal);
	if (!('blocked' in result)) throw new Error('Expected Standard to refuse a 160 px body.');
	const retry = { details: 'A green knight', bodySize: 160, model: 'v3', dryRun: true };
	expect(result.blocked).toMatchObject({
		model: 'standard',
		errors: [expect.stringContaining('Standard')],
		correction: { model: 'v3', retry }
	});
	expect(result.modelSelection).toMatchObject({ eligible: false, correction: { retry } });
	expect(result.modelOptions).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ id: 'standard', eligible: false }),
			expect.objectContaining({ id: 'v3', eligible: true })
		])
	);
	expect(await characterPlan(retry, signal)).toHaveProperty('plan');
});

test('character planning binds approved reference input to its ZIP checksum', async () => {
	const png = await encodePngBytes({ w: 1, h: 1, data: new Uint8ClampedArray([20, 40, 80, 255]) });
	const archive = await zip([{ name: 'reference.png', data: png }]);
	const fileName = 'knight-reference.zip';
	vi.mocked(readAgentZip).mockResolvedValue({
		file: new File([archive as Uint8Array<ArrayBuffer>], fileName),
		commit: (save) => save()
	});
	const args = {
		details: 'A green knight',
		referenceZip: { fileName, archiveSha256: 'A'.repeat(64) }
	};
	await expect(characterPlan(args, signal)).rejects.toMatchObject({ code: 'invalid' });
	expect(readAgentZip).not.toHaveBeenCalled();
	args.referenceZip.archiveSha256 = '0'.repeat(64);
	await expect(characterPlan(args, signal)).rejects.toMatchObject({ code: 'not_ready' });
	expect(readReference).not.toHaveBeenCalled();
	expect(fixture.startCreate).not.toHaveBeenCalled();

	const reference = { base64: 'png', width: 1, height: 1 };
	vi.mocked(readReference).mockResolvedValue({
		...reference,
		name: 'reference.png',
		previewBox: '0 0 1 1'
	});
	args.referenceZip.archiveSha256 = await sha256(archive);
	const result = await characterPlan(args, signal);
	if (!('plan' in result)) throw new Error('Expected the reference to be priced.');
	expect(readAgentZip).toHaveBeenLastCalledWith(fileName, signal);
	const readFile = vi.mocked(readReference).mock.calls[0][0];
	expect(new Uint8Array(await readFile.arrayBuffer())).toEqual(png);
	expect(result.plan.price.reference).toEqual({ width: 1, height: 1 });
	expect(fixture.startCreate).not.toHaveBeenCalled();
	await result.plan.start(launch('character'));
	expect(fixture.startCreate).toHaveBeenCalledWith(expect.objectContaining({ reference }));
});

test.each(['extra file', 'oversized PNG'])(
	'character reference planning rejects an archive with %s before decoding',
	async (problem) => {
		const png = await encodePngBytes({
			w: 1,
			h: 1,
			data: new Uint8ClampedArray([20, 40, 80, 255])
		});
		if (problem === 'oversized PNG') new DataView(png.buffer, png.byteOffset).setUint32(16, 257);
		const entries = [{ name: 'reference.png', data: png }];
		if (problem === 'extra file') entries.push({ name: 'other.png', data: png });
		const archive = await zip(entries);
		const fileName = 'reference.zip';
		vi.mocked(readAgentZip).mockResolvedValue({
			file: new File([archive as Uint8Array<ArrayBuffer>], fileName),
			commit: (save) => save()
		});
		await expect(
			characterPlan(
				{ details: 'A knight', referenceZip: { fileName, archiveSha256: await sha256(archive) } },
				signal
			)
		).rejects.toMatchObject({ code: 'invalid' });
		expect(readReference).not.toHaveBeenCalled();
	}
);

test('posing an item that already covers a move says so and steers away from other paid tools', async () => {
	const offer = vi.spyOn(itemFitLabels, 'quotedItemOffer').mockReturnValue(null);
	const missing = vi.spyOn(dress, 'missingDirections').mockReturnValue([]);
	const args = { characterId, itemId: 'hat', moveId: 'walk', dryRun: true };
	try {
		await expect(equipmentPlan(args)).rejects.toMatchObject({
			code: 'unsupported',
			message: expect.stringMatching(
				/already has frames for every direction of walk.*fix "repair".*"redraw".*directions.*Do not use add_move or create_item/
			)
		});
		// Frames still missing but no offer: the generic refusal, never a claim of full coverage.
		missing.mockReturnValue(['south']);
		await expect(equipmentPlan(args)).rejects.toThrow(/no priced missing frames/);
	} finally {
		offer.mockRestore();
		missing.mockRestore();
	}
});

test('a new item for a character that is not open names the call that opens it', async () => {
	await expect(
		itemPlan({ characterId: 'rig-other', slot: 'head', prompt: 'A brown hood', dryRun: true })
	).rejects.toMatchObject({
		code: 'not_ready',
		next: [{ tool: 'open_character', args: { characterId: 'rig-other' } }]
	});
});

test('item automation passes the current standing quote and its credential revision to Studio', async () => {
	fixture.startItem.mockResolvedValue('hood');
	const args = { characterId, slot: 'head', prompt: 'A brown hood', poseOn: [] };
	const result = await itemPlan(args);
	expect(result).toHaveProperty('plan');
	if (!('plan' in result)) return;
	expect(await quoteOf(result)).toBe(await quoteOf(await itemPlan(args)));
	await result.plan.start(launch('item'));
	const [[input, consent]] = fixture.startItem.mock.calls;
	expect(result.plan.purpose).toMatchObject({
		key: 'desktop.generationPurpose.item',
		vars: { character: 'Fixture', item: input.name, slot: { key: 'studioSlots.labels.head' } }
	});
	const ctx = { rec: fixture.record!, project: fixture.project! };
	expect(result.plan.maximum).toBe(itemRoute.plan(ctx.rec.manifest.rig, ctx, input).gens);
	expect(result.plan.price).toMatchObject({
		standingClip: DEFAULT_MOVE,
		directions: ['south'],
		model: input.model
	});
	expect(result.plan.price.clipDirections).toEqual({ [DEFAULT_MOVE]: ['south'] });
	// Posing on saved Moves is not in this price, so the quote says so before the user approves it.
	expect(result.plan.price.posingNotIncluded).toMatchObject({
		moves: ['walk'],
		note: expect.stringContaining('pose_equipment')
	});
	expect(consent).toMatchObject({ projectId: characterId, keyRevision: 9, paidScope: activityId });
	expect(setTarget).toHaveBeenCalledWith('hood');
});

test('item pose issues are priced warnings to review, as in Studio, not a refusal', async () => {
	const original = itemRoute.plan.bind(itemRoute);
	const plan = vi.spyOn(itemRoute, 'plan').mockImplementation((...input) => ({
		...original(...input),
		poseIssues: ['Pose needs review.']
	}));
	try {
		const args = { characterId, slot: 'head', prompt: 'A brown hood', poseOn: [] };
		const dryRun = await itemPlan({ ...args, dryRun: true });
		if (!('plan' in dryRun)) throw new Error('Expected a priced item plan.');
		expect(dryRun.plan.price.warnings).toEqual(['Pose needs review.']);
		expect(dryRun).toMatchObject({ unacceptedWarnings: true });
		await expect(itemPlan({ ...args, acceptWarnings: true })).resolves.toMatchObject({
			unacceptedWarnings: false
		});
	} finally {
		plan.mockRestore();
	}
});

test('a held item prices the padded Studio route, setup warnings and fitting before any paid work', async () => {
	const { rig, slots } = fixture.record!.manifest;
	slots.push({ id: 'main_hand', class: 'held', anchor: 'hand_r', z: 140 });
	const rest = rig.rest!;
	rig.rest = {};
	mockItemSetup(() => {
		rig.rest = rest;
	}, ['Imported poses will be checked.']);
	const held = await itemPlan({
		characterId,
		slot: 'main_hand',
		prompt: 'a sword',
		poseOn: 'all'
	});
	if (!('plan' in held)) throw new Error('Expected a priced item.');
	expect(held.plan.price).toMatchObject({
		method: 'skel',
		cell: expect.any(Number),
		rigSetupFirst: {
			tool: 'setup_character_rig',
			generations: 0.75,
			warnings: ['Imported poses will be checked.']
		},
		warnings: ['Imported poses will be checked.'],
		itemsAfterReview: { moveIds: ['walk'], generations: expect.any(Number) }
	});
	expect(held.plan.price.cell).toBeGreaterThan(rig.cell.w);
	expect(held.plan.purpose).toMatchObject({
		key: 'desktop.generationPurpose.chained',
		vars: {
			parts: [
				message('desktop.generationPurpose.rigFirst'),
				message('desktop.generationPurpose.movesAfterKeep', { moves: [message('moveNames.walk')] })
			]
		}
	});
	expect(held.plan.checks).toBe(2);
	expect(held).toMatchObject({ unacceptedWarnings: true });
	expect(fixture.startSetup).not.toHaveBeenCalled();
	await held.plan.start(launch('item'));
	expect(fixture.startSetup).toHaveBeenCalledWith(
		expect.objectContaining({ activityScope: activityId, approvedGens: 0.75 })
	);
	expect(fixture.startItem).toHaveBeenCalledWith(
		expect.objectContaining({ method: 'skel' }),
		expect.objectContaining({ explicitReview: true, paidScope: activityId })
	);
	expect(fixture.startSetup.mock.invocationCallOrder[0]).toBeLessThan(
		fixture.startItem.mock.invocationCallOrder[0]
	);
	expect(fixture.startMove).not.toHaveBeenCalled();
});

function mockItemSetup(afterSetup: () => void = () => {}, warnings: string[] = []) {
	vi.spyOn(setup, 'savedSetupPlan').mockResolvedValue({ frames: new Map(), warnings } as never);
	vi.spyOn(setup, 'setupQuote').mockResolvedValue({ gens: 0.75, checks: 2 });
	vi.spyOn(setup, 'setupInputs').mockResolvedValue({} as never);
	vi.spyOn(setup, 'setupArtwork').mockResolvedValue({} as never);
	fixture.record!.character = { ...fixture.record!.character, looks: 'a knight' } as never;
	fixture.startSetup.mockImplementationOnce(async () => {
		fixture.record!.setupReceipt = activityId;
		afterSetup();
	});
	fixture.startItem.mockResolvedValueOnce('draft-sword');
}

test('a held item stops with a new quote action when its Studio route changes after setup', async () => {
	const { rig, slots } = fixture.record!.manifest;
	slots.push({ id: 'off_hand', class: 'held', anchor: 'hand_l', z: 140 });
	rig.rest = {};
	mockItemSetup();
	const held = await itemPlan({ characterId, slot: 'off_hand', prompt: 'a bow' });
	if (!('plan' in held)) throw new Error('Expected a priced item.');
	expect(held.plan.price.method).toBe('skel');
	await expect(held.plan.start(launch('item'))).rejects.toMatchObject({
		reason: 'item_after_setup_changed',
		message: expect.stringContaining('fresh create_item dry run')
	});
	expect(fixture.startItem).not.toHaveBeenCalled();
});

test('held item setup needing setup-only inputs points to setup_character_rig', async () => {
	const { rig, slots } = fixture.record!.manifest;
	slots.push({ id: 'off_hand', class: 'held', anchor: 'hand_l', z: 140 });
	rig.rest = {};
	fixture.record!.manifest.items[0].prompt = '';
	const args = { characterId, slot: 'off_hand', prompt: 'a bow' };
	await expect(itemPlan(args)).resolves.toMatchObject({
		blocked: {
			reason: expect.stringContaining('appearance'),
			nextAction: expect.stringContaining('setup_character_rig')
		}
	});
	mockItemSetup();
	vi.mocked(setup.savedSetupPlan).mockRejectedValueOnce(
		new LocalizedError('Choose a reference.', 'setup.errors.chooseReference')
	);
	await expect(itemPlan(args)).resolves.toMatchObject({
		blocked: {
			reason: expect.stringContaining('standingClipId'),
			nextAction: expect.stringContaining('setup_character_rig')
		}
	});
	expect(fixture.startSetup).not.toHaveBeenCalled();
	expect(fixture.startItem).not.toHaveBeenCalled();
});

test('a bow priced for the right hand is a warning that names off_hand, as Studio hints', async () => {
	fixture.project!.manifest.slots.push({
		id: 'main_hand',
		class: 'held',
		anchor: 'hand_r',
		z: 140
	} as never);
	vi.spyOn(setup, 'savedSetupPlan').mockResolvedValue({} as never);
	vi.spyOn(setup, 'setupGens').mockResolvedValue(0.75);
	const bow = await itemPlan({ characterId, slot: 'main_hand', prompt: 'a wooden longbow' });
	if (!('plan' in bow)) throw new Error('Expected a priced item plan.');
	expect(bow.plan.price.warnings).toContainEqual(expect.stringMatching(/slot off_hand/));
	const sword = await itemPlan({ characterId, slot: 'main_hand', prompt: 'a steel sword' });
	if (!('plan' in sword)) throw new Error('Expected a priced item plan.');
	expect(sword.plan.price.warnings ?? []).not.toContainEqual(
		expect.stringMatching(/slot off_hand/)
	);
});

test('an unnamed item is named after its description, not the last word or slot', async () => {
	const result = await itemPlan({
		characterId,
		slot: 'head',
		prompt: 'a tall pointed wizard hat on the head'
	});
	expect(result).toHaveProperty('plan.name', 'Tall pointed wizard hat');
});

test('a linked move only uses a managed template for verified target directions', async () => {
	fixture.app.key = 'offline-test-key';
	fixture.record!.character = { id: 'linked-test', looks: '', verifyStanding: true };
	const probe = vi.spyOn(characterLink, 'managedMoveAccess').mockResolvedValue({
		source: 'managed',
		templateDirections: []
	});
	const args = { characterId, action: 'run', model: 'skeleton-v3', acceptWarnings: true };
	const described = await movePlan(args, signal);
	if (!('plan' in described)) throw new Error('Expected a described move quote.');
	await described.plan.start(launch('move'));
	expect(fixture.startMove.mock.calls[0][1]).toMatchObject({ motionSource: 'managed' });
	expect(fixture.startMove.mock.calls[0][1].action).toBeUndefined();
	expect(probe).toHaveBeenCalledWith(
		fixture.app.key,
		fixture.record!.character,
		fixture.project,
		signal
	);

	probe.mockResolvedValue({ source: 'managed', templateDirections: ['south'] });
	const verified = await movePlan(args, signal);
	if (!('plan' in verified)) throw new Error('Expected a verified template quote.');
	await verified.plan.start(launch('move'));
	expect(fixture.startMove.mock.calls[1][1]).toMatchObject({
		motionSource: 'managed',
		action: 'run'
	});
});

test('a native action quote binds its provider route, original canvas and compatible models', async () => {
	fixture.app.key = 'offline-test-key';
	fixture.record!.character = { id: 'linked-test', looks: '', verifyStanding: true };
	const probe = vi.spyOn(characterLink, 'managedMoveAccess').mockResolvedValue({
		source: 'managed',
		skeletonBody: 'mannequin',
		templateDirections: ['south'],
		actionTemplateDirections: ['south'],
		templateCell: { w: 80, h: 80 }
	});
	const result = await movePlan(
		{ characterId, preset: 'sprint', model: 'v3', dryRun: true },
		signal
	);
	if (!('plan' in result)) throw new Error('Expected a native action quote.');
	expect(result.plan.price).toMatchObject({ preset: 'sprint', model: 'v3', frames: 8 });
	expect(result.modelOptions).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ id: 'skeleton-v3', eligible: false }),
			expect.objectContaining({ id: 'pixminimax', eligible: true, frames: 8 })
		])
	);
	await result.plan.start(launch('move'));
	expect(fixture.startMove.mock.calls[0][1]).toMatchObject({
		motionSource: 'managed',
		templateCharacterId: 'linked-test',
		animation: { model: 'v3', templateAction: 'sprint', templateCell: { w: 80, h: 80 } }
	});
	expect(probe).toHaveBeenCalledOnce();
	// Without Skeleton V3, Full sprint defaults to V3: PixMiniMax turned frames almost side-on in the December study.
	const unchosen = await movePlan({ characterId, preset: 'sprint', dryRun: true }, signal);
	expect(unchosen).toMatchObject({
		plan: { price: { model: 'v3' } },
		modelSelection: { default: { source: 'sourceFallback' } }
	});
});

test('a new Move is refused before a quote when a State or a State being made has its name', async () => {
	fixture.record!.stateGenerations = {
		pending: { id: 'sprint' } as NonNullable<StoredProject['stateGenerations']>[string]
	};
	await expect(
		movePlan(
			{
				characterId,
				prompt: 'Sprint forward in place',
				name: 'Sprint',
				acceptWarnings: true,
				dryRun: true
			},
			signal
		)
	).rejects.toThrow(/State/);
	delete fixture.record!.stateGenerations;
});

test('add_move names a new Move from name, and a redraw keeps its name', async () => {
	const named = await movePlan(
		{ characterId, prompt: 'Draw and loose an arrow', name: 'Bow shot', acceptWarnings: true },
		signal
	);
	if (!('plan' in named)) throw new Error('Expected a named move quote.');
	await named.plan.start(launch('move'));
	expect(fixture.startMove.mock.calls[0][1]).toMatchObject({ id: 'bow-shot' });
	await expect(movePlan({ characterId, redraw: 'walk', name: 'Stroll' }, signal)).rejects.toThrow(
		'edit_identity'
	);
});

test('a preset redraw keeps its source clip and uses saved wording only as an override', async () => {
	fixture.app.key = 'offline-test-key';
	const record = fixture.record!;
	record.character = { id: 'linked-test', looks: '' };
	const walk = record.manifest.rig.animations.find(({ id }) => id === 'walk')!;
	walk.sources!.south!.motion = 'managed-skeleton-v3:walking-8-frames';
	walk.source = {
		endpoint: '/characters/animations',
		mode: 'skeleton-v3',
		template_animation_id: 'walking-8-frames',
		action_description: 'Eyes looking down'
	};
	vi.spyOn(characterLink, 'managedMoveAccess').mockResolvedValue({
		source: 'managed',
		bodyTemplate: 'mannequin',
		skeletonBody: 'mannequin',
		templateDirections: ['south']
	});
	const result = await movePlan({ characterId, redraw: 'walk' }, signal);
	if (!('plan' in result)) throw new Error('Expected a Skeleton V3 action quote.');
	// A start plans again and must reach the quote the user approved.
	expect(await quoteOf(await movePlan({ characterId, redraw: 'walk' }, signal))).toBe(
		await quoteOf(result)
	);
	expect(result.modelSelection).toMatchObject({
		fit: { motion: 'builtIn', action: expect.stringMatching(/^walk/) }
	});
	await result.plan.start(launch('move'));
	expect(fixture.startMove.mock.calls[0][1]).toMatchObject({
		id: 'walk',
		text: expect.stringContaining('walking'),
		animation: {
			skeletonPreset: { body: 'mannequin', clip: 'walking-8-frames' },
			templatePrompt: 'Eyes looking down'
		}
	});
});

test('a saved action PixelLab cannot run on this character is redrawn from its description', async () => {
	const walk = fixture.record!.manifest.rig.animations.find(({ id }) => id === 'walk')!;
	walk.sources = {};
	walk.source = {
		endpoint: '/characters/animations',
		mode: 'skeleton-v3',
		template_animation_id: 'walking-8-frames'
	};
	const result = await movePlan(
		{ characterId, redraw: 'walk', model: 'v3', acceptWarnings: true },
		signal
	);
	if (!('plan' in result)) throw new Error('Expected a described redraw quote.');
	await result.plan.start(launch('move'));
	const spec = fixture.startMove.mock.calls[0][1];
	expect(spec).toMatchObject({ id: 'walk', replace: true, motionSource: 'standalone' });
	expect(spec.animation).not.toHaveProperty('skeletonPreset');
	expect(spec.animation).not.toHaveProperty('templateAction');
	expect(spec.text).toMatch(/^walking, continuous/);

	// Saved wording is kept, and a link PixelLab no longer finds is described too.
	walk.source.action_description = 'Eyes looking down';
	fixture.app.key = 'offline-test-key';
	fixture.record!.character = { id: 'deleted-test', looks: '' };
	vi.spyOn(characterLink, 'managedMoveAccess').mockResolvedValue({
		source: 'standalone',
		templateDirections: []
	});
	const worded = await movePlan(
		{ characterId, redraw: 'walk', model: 'v3', acceptWarnings: true },
		signal
	);
	if (!('plan' in worded)) throw new Error('Expected a described redraw quote.');
	await worded.plan.start(launch('move'));
	expect(fixture.startMove.mock.calls[1][1]).toMatchObject({
		motionSource: 'standalone',
		text: expect.stringMatching(/^walking, continuous.*\nEyes looking down$/)
	});

	// A full redraw keeps the saved clip's own length, not eight frames.
	walk.source = { ...walk.source, template_animation_id: 'walking-6-frames' };
	walk.cells = 6;
	walk.frames = walk.frames.slice(0, 6);
	const six = await movePlan(
		{ characterId, redraw: 'walk', model: 'v3', acceptWarnings: true },
		signal
	);
	if (!('plan' in six)) throw new Error('Expected a described redraw quote.');
	expect(six.plan.price).toMatchObject({ model: 'v3', frames: 6 });
	await six.plan.start(launch('move'));
	expect(fixture.startMove.mock.calls[2][1]).toMatchObject({ frames: 6, replace: true });
});

test('an action named without a preset never sends a mannequin clip to an animal', async () => {
	fixture.app.key = 'offline-test-key';
	fixture.record!.character = { id: 'linked-test', looks: '' };
	const access = vi.spyOn(characterLink, 'managedMoveAccess').mockResolvedValue({
		source: 'managed',
		bodyTemplate: 'cat',
		skeletonBody: 'cat',
		templateDirections: ['south'],
		actionTemplateDirections: ['south']
	});
	const args = { characterId, action: 'run', model: 'skeleton-v3', acceptWarnings: true };
	const cat = await movePlan(args, signal);
	if (!('plan' in cat)) throw new Error('Expected a described move quote.');
	await cat.plan.start(launch('move'));
	expect(fixture.startMove.mock.calls[0][1].action).toBeUndefined();

	access.mockResolvedValue({
		source: 'managed',
		bodyTemplate: 'mannequin',
		skeletonBody: 'mannequin',
		templateDirections: ['south']
	});
	const humanoid = await movePlan(args, signal);
	if (!('plan' in humanoid)) throw new Error('Expected a template move quote.');
	await humanoid.plan.start(launch('move'));
	expect(fixture.startMove.mock.calls[1][1].action).toBe('run');
});

test('a preset for an unlinked character registers it under the same activity', async () => {
	fixture.app.key = 'offline-test-key';
	vi.spyOn(moveRegistration, 'standingRegistrationPlan').mockReturnValue({
		views: new Map(),
		looks: 'Green coat',
		view: 'low top-down',
		body: 'mannequin',
		requestInput: 'request',
		input: 'input'
	});
	const result = await movePlan({ characterId, preset: 'sprint', model: 'v3' }, signal);
	if (!('plan' in result)) throw new Error('Expected a preset quote.');
	await result.plan.start(launch('move'));
	for (const spec of [fixture.startMove.mock.calls[0][1], ...result.plan.moveSpecs!(activityId)])
		expect(spec).toMatchObject({
			activityScope: activityId,
			templateCredential: expect.anything(),
			templateRegistration: { scope: activityId }
		});
});

test('move automation stages a body review and retains the priced starting views', async () => {
	const result = await movePlan(
		{
			characterId,
			prompt: 'Jump forward in place',
			model: 'v3',
			acceptWarnings: true,
			dryRun: true
		},
		signal
	);
	expect(result).toHaveProperty('plan');
	if (!('plan' in result)) return;
	expect(result.modelOptions).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ id: 'v3', model: 'V3', frameCounts: expect.arrayContaining([4]) }),
			expect.objectContaining({ id: 'skeleton-v3', recommended: true })
		])
	);
	expect(result.plan.purpose).toMatchObject({
		key: 'desktop.generationPurpose.addMove',
		vars: { character: 'Fixture', move: 'Jump forward' }
	});
	await result.plan.start(launch('move'));
	const [[target, spec]] = fixture.startMove.mock.calls as [string, MoveSpec][];
	expect(target).toBe(characterId);
	expect(result.plan.maximum).toBe(Math.ceil(moveEstimate(fixture.record!.manifest, spec).gens));
	expect(spec).toMatchObject({
		id: 'jump-forward',
		activityScope: activityId,
		reviewBeforePublish: true,
		approvedDirs: ['south'],
		approvedStartImages: { south: expect.stringMatching(/^sha256:/) },
		items: []
	});
	fixture.record!.manifest.rig.animations.find((move) => move.id === 'walk')!.name = 'Scout walk';
	const redraw = await movePlan(
		{ characterId, redraw: 'walk', model: 'v3', acceptWarnings: true },
		signal
	);
	if (!('plan' in redraw)) throw new Error('Expected a redraw quote.');
	expect(redraw.plan.purpose).toMatchObject({
		key: 'desktop.generationPurpose.redrawMove',
		vars: { character: 'Fixture', move: 'Scout walk' }
	});
});

test('a Move dry run warns when its prompt names an item, a redraw strands items, or the frame is tight', async () => {
	const { manifest } = fixture.project!;
	const hatCells = manifest.items[1].layers[0].cells![DEFAULT_MOVE].south!;
	manifest.items.push({
		...structuredClone(manifest.items[1]),
		id: 'scarf',
		name: 'Wool scarf',
		route: undefined,
		dressed: undefined,
		key: undefined,
		layers: [
			{
				id: 'main',
				role: 'fg',
				z: 130,
				cells: { walk: { south: [...hatCells, ...hatCells, ...hatCells] } }
			}
		],
		coverage: ['walk/south/0', 'walk/south/1', 'walk/south/2']
	});
	const room = vi
		.spyOn(create, 'movePreflightWarnings')
		.mockReturnValue([new PreflightWarning('frame-room-move', 'Tight.', 'moveSheet.frameRoom')]);
	try {
		const named = await movePlan(
			{ characterId, prompt: 'Tip the hat and wave', model: 'v3', dryRun: true },
			signal
		);
		if (!('plan' in named)) throw new Error('Expected a move quote.');
		expect(named.plan.price.warnings).toEqual([
			{ id: 'frame-room-move', text: expect.stringContaining('make_frame_room') },
			{ id: 'prompt-names-items', text: expect.stringContaining('The prompt names hat.') }
		]);
		const redraw = await movePlan(
			{ characterId, redraw: 'walk', model: 'v3', dryRun: true },
			signal
		);
		if (!('plan' in redraw)) throw new Error('Expected a redraw quote.');
		expect(redraw).toMatchObject({ unacceptedWarnings: true });
		expect(redraw.plan.price.warnings).toContainEqual({
			id: 'redraw-strands-items',
			text: expect.stringMatching(/no saved design to pose again: Wool scarf\./)
		});
		// Only the Studio warnings are the spec's accepted ids; the agent ones gate the start only.
		await redraw.plan.start(launch('move'));
		expect(fixture.startMove.mock.calls[0][1].acceptedWarnings).toEqual(['frame-room-move']);
	} finally {
		room.mockRestore();
	}
});

test('an item with nothing to pose says whether to remake it or redraw the body facing', async () => {
	const offer = vi.spyOn(itemFitLabels, 'quotedItemOffer').mockReturnValue(null);
	const { manifest } = fixture.project!;
	try {
		manifest.items.push({
			...structuredClone(manifest.items[1]),
			id: 'scarf',
			name: 'Wool scarf',
			route: undefined
		});
		await expect(
			equipmentPlan({ characterId, itemId: 'scarf', moveId: 'walk', dryRun: true })
		).rejects.toThrow(/"Wool scarf" has no saved design to pose from.*create_item in slot head/);
		// A fix of the same item gives the same remedy, not a Studio-only one.
		await expect(
			equipmentPlan({
				characterId,
				itemId: 'scarf',
				moveId: 'walk',
				fix: 'repair',
				directions: ['south'],
				dryRun: true
			})
		).rejects.toThrow(/"Wool scarf" has no saved design to pose from.*create_item in slot head/);
		delete manifest.items[0].layers[0].cells!.walk;
		await expect(
			equipmentPlan({ characterId, itemId: 'hat', moveId: 'walk', dryRun: true })
		).rejects.toThrow(/The body has no walk frames facing south.*add_move redraw walk/);
	} finally {
		offer.mockRestore();
	}
});

test('a standing-source Move quote changes when the Move model default changes', async () => {
	const args = { characterId, prompt: 'Jump forward in place', acceptWarnings: true };
	const before = await movePlan({ ...args, dryRun: true }, signal);
	const defaults = creationSettings.openingCreationSettings('moves');
	const model = defaults.model === 'pixminimax' ? 'skeleton-v3' : 'pixminimax';
	vi.spyOn(creationSettings, 'openingCreationSettings').mockReturnValue({ ...defaults, model });
	const after = await movePlan(args, signal);
	expect(after).toMatchObject({ plan: { price: { model } } });
	expect(await quoteOf(after)).not.toBe(await quoteOf(before));
});

test('a chosen Move source needs a matching quote and remains pinned through admission', async () => {
	const args = {
		characterId,
		prompt: 'Jump forward in place',
		model: 'v3',
		startFrom: { clip: 'walk', cell: 1 },
		acceptWarnings: true
	};
	const dryRun = await movePlan({ ...args, dryRun: true }, signal);
	if (!('plan' in dryRun)) throw new Error('Expected a quote for the saved starting cell.');
	expect(dryRun.plan.price.startFrom).toEqual(args.startFrom);
	const expectedQuote = await quoteOf(dryRun);
	expect(expectedQuote).toEqual(expect.stringMatching(/^[0-9a-f]{64}$/));
	expect(
		await quoteOf(await movePlan({ ...args, startFrom: { clip: 'walk', cell: 0 } }, signal))
	).not.toBe(expectedQuote);
	await expect(
		movePlan({ ...args, startFrom: { clip: DEFAULT_MOVE, cell: 0 }, dryRun: true }, signal)
	).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('Omit startFrom') });

	const result = await movePlan({ ...args, expectedQuote }, signal);
	if (!('plan' in result)) throw new Error('Expected the quoted Move plan.');
	expect(await quoteOf(result)).toBe(expectedQuote);
	await result.plan.start(launch('move'));
	expect(fixture.startMove.mock.calls[0][1]).toMatchObject({
		startFrom: {
			...args.startFrom,
			views: { south: { image: expect.stringMatching(/^sha256:/) } }
		},
		motionSource: 'standalone'
	});
	const latest = structuredClone(fixture.record!);
	latest.manifest.items[0].layers[0].cells!.walk.south![1] = null;
	vi.mocked(db.get).mockResolvedValue(latest);
	await expect(result.plan.start(launch('move'))).rejects.toMatchObject({ code: 'busy' });
	expect(fixture.startMove).toHaveBeenCalledOnce();
});

test('a saved source quote includes missing joint checks and rejects changed joint input', async () => {
	const walk = fixture.record!.manifest.rig.animations.find(({ id }) => id === 'walk')!;
	const joints = walk.sources!.south!;
	joints.measured = joints.keypoints;
	const args = {
		characterId,
		prompt: 'Jump forward in place',
		model: 'skeleton-v3',
		startFrom: { clip: walk.id, cell: 1 },
		acceptWarnings: true
	};
	const fit = await movePlan({ ...args, dryRun: true }, signal);
	if (!('plan' in fit)) throw new Error('Expected a quote for the fitted source.');
	expect(fit.plan.price.startingJointChecks).toEqual([]);
	delete walk.sources;
	const unfitted = await movePlan({ ...args, dryRun: true }, signal);
	if (!('plan' in unfitted)) throw new Error('Expected a quote with a joint check.');
	expect(await quoteOf(unfitted)).not.toBe(await quoteOf(fit));
	expect(unfitted.plan.price.startingJointChecks).toEqual(['south']);
	await unfitted.plan.start(launch('move'));
	const spec = fixture.startMove.mock.calls[0][1] as MoveSpec;
	expect(spec.approvedStartChecks).toEqual(['south']);
	expect(unfitted.plan.maximum).toBe(Math.ceil(moveEstimate(fixture.record!.manifest, spec).gens));
	walk.frames = walk.frames.filter(({ cell }) => cell !== 1);
	await expect(movePlan({ ...args, dryRun: true }, signal)).rejects.toMatchObject({
		code: 'invalid',
		message: expect.stringContaining('playback')
	});
});

test('an explicit pose redraw does not default to an incompatible prior skeleton model', async () => {
	const walk = fixture.record!.manifest.rig.animations.find(({ id }) => id === 'walk')!;
	walk.sources!.south!.route = 'skeleton-v3';
	const args = {
		characterId,
		redraw: 'walk',
		prompt: 'Walk with extra weight',
		startFrom: { clip: 'walk', cell: 1 },
		acceptWarnings: true,
		dryRun: true
	};
	const redraw = await movePlan(args, signal);
	if (!('plan' in redraw)) throw new Error('Expected a quote for the redraw.');
	expect(redraw.plan.price.model).toBe('pixminimax');
});

test('an incompatible Move model and frame count returns a typed correction instead of throwing', async () => {
	const args = {
		characterId,
		prompt: 'Jump forward in place',
		model: 'pixminimax',
		frames: 6,
		acceptWarnings: true
	};
	const retry = { ...args, frames: 4, dryRun: true };
	const dryRun = await movePlan({ ...args, dryRun: true }, signal);
	if (!('blocked' in dryRun)) throw new Error('Expected an ineligible dry run.');
	expect(dryRun.blocked).toMatchObject({
		eligible: false,
		model: 'pixminimax',
		frames: 6,
		reason: expect.stringContaining('PixMiniMax supports 4, 8'),
		correction: { model: 'pixminimax', frames: 4, retry }
	});
	expect(dryRun.modelSelection).toMatchObject({
		eligible: false,
		default: { source: 'explicit' },
		correction: { retry }
	});
	expect(dryRun.modelOptions).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ id: 'pixminimax', eligible: false }),
			expect.objectContaining({
				id: 'skeleton-v3',
				eligible: true,
				frames: 6,
				generations: expect.any(Number),
				retry: { ...args, model: 'skeleton-v3', dryRun: true }
			}),
			expect.objectContaining({ id: 'v3', eligible: true, frames: 6 })
		])
	);
	const start = await movePlan({ ...args, requestId: crypto.randomUUID() }, signal);
	expect(start).toMatchObject({ blocked: { eligible: false, correction: { retry } } });
	expect(fixture.startMove).not.toHaveBeenCalled();
});

/** A frame ZIP in the approved folder, as add_move frameZip reads it; each PNG decodes to its own name. */
async function frameZip(names: string[]) {
	const png = await encodePngBytes({ w: 1, h: 1, data: new Uint8ClampedArray([20, 40, 80, 255]) });
	const archive = await zip(names.map((name) => ({ name, data: png })));
	vi.mocked(readAgentZip).mockResolvedValue({
		file: new File([archive as Uint8Array<ArrayBuffer>], 'frames.zip'),
		commit: (save) => save()
	});
	vi.mocked(readReference).mockImplementation(async (file) => ({
		base64: file.name,
		width: 64,
		height: 64,
		name: file.name,
		previewBox: '0 0 64 64'
	}));
	return { fileName: 'frames.zip', archiveSha256: await sha256(archive) };
}

test('add_move frameZip starts and ends a Move on images checked as Studio checks a picked frame', async () => {
	const args = { characterId, prompt: 'Jump forward in place', acceptWarnings: true };
	const both = await frameZip(['start/south.png', 'end/south.png']);
	const result = await movePlan({ ...args, model: 'v3', frameZip: both }, signal);
	if (!('plan' in result)) throw new Error('Expected a priced Move.');
	const cell = fixture.record!.manifest.rig.cell;
	expect(readReference).toHaveBeenCalledWith(
		expect.any(File),
		{ width: cell.w, height: cell.h },
		false,
		true
	);
	expect(result.plan.price.frameImages).toEqual({ start: ['south'], end: ['south'] });
	await result.plan.start(launch('move'));
	const [[, spec]] = fixture.startMove.mock.calls as [string, MoveSpec][];
	expect(spec.animation?.references).toEqual({
		south: {
			start: { base64: 'start/south.png', width: 64, height: 64 },
			end: { base64: 'end/south.png', width: 64, height: 64 }
		}
	});

	// Skeleton V3 takes no end frame, as in Studio's form: a correction instead of a silent drop.
	const skeleton = await movePlan({ ...args, model: 'skeleton-v3', frameZip: both }, signal);
	expect(skeleton).toMatchObject({
		blocked: { eligible: false, reason: expect.stringContaining('takes no end frame') }
	});
	// A custom Skeleton V3 start is a warning to accept, as Studio confirms it.
	const start = await movePlan(
		{
			characterId,
			prompt: 'Jump forward in place',
			model: 'skeleton-v3',
			frameZip: await frameZip(['start/south.png']),
			dryRun: true
		},
		signal
	);
	expect(start).toMatchObject({
		unacceptedWarnings: true,
		plan: {
			price: { warnings: expect.arrayContaining([expect.objectContaining({ id: 'custom-start' })]) }
		}
	});
	await expect(
		movePlan({ ...args, frameZip: await frameZip(['start/north.png']) }, signal)
	).rejects.toMatchObject({ code: 'invalid' });
});

test('add_move importedMotion is Studio’s Use motion request on the imported poses', async () => {
	const points = LABELS.map((label) => ({ label, x: 0.5, y: 0.5 }));
	vi.mocked(importedMotionRow).mockResolvedValue({
		rec: fixture.record!,
		row: {
			id: 'leap',
			kind: 'move',
			cells: 2,
			action: 'motion',
			targetId: 'leap',
			items: [],
			left: [],
			poses: { south: [points, points] }
		},
		clips: [{ id: 'leap', cells: 2, frames: [], loop: false }]
	} as unknown as Awaited<ReturnType<typeof importedMotionRow>>);
	const importedMotion = { fileName: 'friend.zip', archiveSha256: 'a'.repeat(64), clipId: 'leap' };
	await expect(
		importedMotionPlan({ characterId, importedMotion, prompt: 'leap' }, signal)
	).rejects.toMatchObject({ code: 'invalid' });
	fixture.desktop = false;
	await expect(importedMotionPlan({ characterId, importedMotion }, signal)).rejects.toMatchObject({
		code: 'unsupported'
	});
	fixture.desktop = true;
	const result = await importedMotionPlan(
		{ characterId, importedMotion, acceptWarnings: true },
		signal
	);
	if (!('plan' in result)) throw new Error('Expected a priced redraw.');
	expect(importedMotionRow).toHaveBeenCalledWith({ characterId, ...importedMotion }, signal);
	expect(result.plan.price).toMatchObject({
		moveId: 'leap',
		model: 'skeleton-v3',
		directions: ['south'],
		importedMotion: { fileName: 'friend.zip', clipId: 'leap' }
	});
	expect(result.modelSelection).toMatchObject({ default: { source: 'importedMotion' } });
	await result.plan.start(launch('move'));
	const [[target, spec]] = fixture.startMove.mock.calls as [string, MoveSpec][];
	expect(target).toBe(characterId);
	expect(result.plan.maximum).toBe(Math.ceil(moveEstimate(fixture.record!.manifest, spec).gens));
	expect(spec).toMatchObject({
		id: 'leap',
		poses: { south: [points, points] },
		animation: { model: 'skeleton-v3', loop: false },
		reviewBeforePublish: true,
		approvedDirs: ['south'],
		activityScope: activityId
	});
});

test('Move guidance names the steps, the job it fits and where the default came from', async () => {
	const args = { characterId, prompt: 'Jump forward in place', acceptWarnings: true, dryRun: true };
	const fresh = await movePlan(args, signal);
	if (!('plan' in fresh)) throw new Error('Expected a quote for a new Move.');
	expect(fresh.remoteVerification).toBeUndefined();
	expect(fresh.modelSelection).toMatchObject({
		eligible: true,
		resolvedModels: ['PixMiniMax', 'Skeleton V3', 'Estimate Skeleton'],
		default: { source: 'settings' },
		fit: { source: 'standing', motion: 'described', directions: ['south'], canvas: 64 },
		summary: expect.stringMatching(/^PixMiniMax \+ Skeleton V3 \+ Estimate Skeleton for \d+ frames/)
	});
	const prices = fresh.modelOptions as { id: string; generations?: number }[];
	expect(prices.find(({ id }) => id === 'skeleton-v3')?.generations).toBe(fresh.plan.maximum);

	const walk = fixture.record!.manifest.rig.animations.find(({ id }) => id === 'walk')!;
	walk.sources!.south!.route = 'v3';
	const retained = await movePlan({ redraw: 'walk', ...args, frames: 4 }, signal);
	expect(retained.modelSelection).toMatchObject({ default: { source: 'retained' } });
	expect('plan' in retained && retained.plan.price.model).toBe('v3');

	walk.sources!.south!.route = 'skeleton-v3';
	const fallback = await movePlan(
		{ redraw: 'walk', ...args, startFrom: { clip: 'walk', cell: 1 } },
		signal
	);
	expect(fallback.modelSelection).toMatchObject({ default: { source: 'sourceFallback' } });
	expect(fallback.modelOptions).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ id: 'skeleton-v3', sourceNote: expect.any(String) })
		])
	);
});

const trialBalance: Balance = {
	credits: { type: 'usd', usd: 0 },
	subscription: { type: 'generations', status: 'trial', plan: 'Free', generations: 10, total: 40 }
};

test('a four-legged character never defaults to the humanoid-only Skeleton V3', async () => {
	const { rig } = fixture.record!.manifest;
	rig.template = 'lion';
	for (const { sources } of rig.animations)
		for (const source of Object.values(sources ?? {})) source!.route = 'skeleton-v3';
	const args = { characterId, prompt: 'Trot forward in place', acceptWarnings: true, dryRun: true };
	for (const request of [args, { redraw: 'walk', ...args }]) {
		const plan = await movePlan(request, signal);
		expect('plan' in plan && plan.plan.price.model).toBe('pixminimax');
		expect(plan.modelSelection).toMatchObject({ default: { source: 'bodyFallback' } });
	}
	// PixMiniMax needs a paid plan, so an account known to be on a trial gets Text V3.
	fixture.app.balance = trialBalance;
	const trial = await movePlan(args, signal);
	expect('plan' in trial && trial.plan.price.model).toBe('v3');
	fixture.app.balance = null;
	const posed = await movePlan(
		{ redraw: 'walk', ...args, startFrom: { clip: 'walk', cell: 1 } },
		signal
	);
	expect('plan' in posed && posed.plan.price.model).not.toBe('skeleton-v3');
	expect(posed).toHaveProperty('plan');

	// Asked for by name on a linked character, it is refused before anything asks PixelLab or needs a connection.
	fixture.record!.character = { id: 'linked-test', looks: '', verifyStanding: true };
	const access = vi.spyOn(characterLink, 'managedMoveAccess');
	const refused = await movePlan({ ...args, model: 'skeleton-v3' }, signal);
	expect(refused).not.toHaveProperty('plan');
	expect(access).not.toHaveBeenCalled();

	// Its ready-made actions are PixelLab's native templates alone, quoted on the registered canvas without joint checks.
	// A linked animal whose rig.template is unset keeps its animal clips and their humanoid joint checks.
	fixture.app.key = 'offline-test-key';
	access.mockResolvedValue({
		source: 'managed',
		bodyTemplate: 'lion',
		skeletonBody: 'lion',
		templateDirections: ['south'],
		actionTemplateDirections: ['south'],
		templateCell: { w: 80, h: 80 }
	});
	const sprint = { characterId, preset: 'sprint', model: 'v3', dryRun: true };
	const native = await movePlan(sprint, signal);
	if (!('plan' in native)) throw new Error('Expected a native action quote.');
	expect(native.plan.price).toMatchObject({ preset: 'sprint', model: 'v3', frames: 8 });
	expect(await movePlan({ characterId, preset: 'sprint', dryRun: true }, signal)).toMatchObject({
		plan: { price: { model: 'pixminimax' } }
	});
	// PixelLab's own Breathing idle needs PixMiniMax: an account without it gets the idle drawn from words on Text V3.
	const idle = { characterId, preset: 'breathing-idle', dryRun: true };
	expect(await movePlan(idle, signal)).toMatchObject({ plan: { price: { model: 'pixminimax' } } });
	fixture.app.balance = trialBalance;
	expect(await movePlan(idle, signal)).toMatchObject({
		plan: { price: { model: 'v3', presetNote: expect.any(String) } }
	});
	fixture.app.balance = null;
	const graze = { characterId, preset: 'drinking', name: 'Graze', dryRun: true };
	await expect(movePlan(graze, signal)).rejects.toThrow(/Choose a preset/);
	delete rig.template;
	const linkedAnimal = await movePlan(sprint, signal);
	if (!('plan' in linkedAnimal)) throw new Error('Expected a linked animal quote.');
	expect(Number(linkedAnimal.plan.price.generations)).toBeGreaterThan(
		Number(native.plan.price.generations)
	);
	expect(await movePlan(graze, signal)).toHaveProperty('plan');
	rig.template = 'lion';
	delete fixture.record!.character;

	// Twelve frames on a 256 px canvas: V3 cannot keep them when only one facing is redrawn, PixMiniMax can.
	rig.cell = { w: 256, h: 256 };
	const walk = rig.animations.find(({ id }) => id === 'walk')!;
	walk.cells = 12;
	rig.directions.push({ id: 'north' });
	rig.rest!.north = rig.rest!.south;
	for (const cells of Object.values(fixture.record!.manifest.items[0].layers[0].cells!))
		cells.north = cells.south;
	const partial = await movePlan({ redraw: 'walk', ...args, directions: ['south'] }, signal);
	expect('plan' in partial && partial.plan.price.model).toBe('pixminimax');
});

test('a four-legged character PixelLab does not hold gets every ready-made action from its description', async () => {
	fixture.record!.manifest.rig.template = 'lion';
	const priced = async (request: Record<string, unknown>) => {
		const planned = await movePlan({ characterId, dryRun: true, ...request }, signal);
		if (!('plan' in planned)) throw new Error('Expected a priced plan.');
		return planned.plan;
	};
	const bite = await priced({ preset: 'bite' });
	expect(bite.price).toMatchObject({ preset: 'bite', moveId: 'bite', frames: 8 });
	expect(bite.price).not.toHaveProperty('presetNote');
	// PixelLab's own Full sprint needs its registered body; the note says this one is drawn from words.
	const sprint = await priced({ preset: 'sprint' });
	expect(sprint.price).toMatchObject({ preset: 'sprint', model: 'pixminimax', frames: 8 });
	expect(sprint.price.presetNote).toEqual(expect.any(String));
	// A basic action takes the animal's wording, not a person's, and keeps a chosen length.
	const hurt = await priced({ action: 'hurt', frames: 12 });
	expect(hurt.price).toMatchObject({ moveId: 'hurt', frames: 12 });
	await hurt.start(launch('move'));
	expect((fixture.startMove.mock.lastCall![1] as MoveSpec).text).toMatch(/recoiling/);
	const trot = await priced({ preset: 'run', name: 'Trot' });
	await trot.start(launch('move'));
	expect(fixture.startMove.mock.lastCall![1]).toMatchObject({ action: 'run' });
	// PixelLab's walk, redrawn from words, keeps the animal's wording: with a person's, some views stood still.
	const walk = fixture.record!.manifest.rig.animations.find(({ id }) => id === 'walk')!;
	for (const source of Object.values(walk.sources!))
		source!.motion = 'template-action:pixminimax:walk';
	const again = await priced({ redraw: 'walk' });
	await again.start(launch('move'));
	expect(fixture.startMove.mock.lastCall![1]).toMatchObject({
		action: 'walk',
		text: expect.stringMatching(/each leg in turn/)
	});
	// It has no version of a person's sword slash or spell, but takes one described in words.
	await expect(priced({ action: 'slash' })).rejects.toThrow(/no "slash" action.*claw-swipe/);
	expect(await priced({ prompt: 'Swing the tail like a sword' })).toHaveProperty('price');
});

test('a linked Skeleton V3 dry run discloses its free PixelLab verification', async () => {
	fixture.app.key = 'offline-test-key';
	fixture.record!.character = { id: 'linked-test', looks: '', verifyStanding: true };
	vi.spyOn(characterLink, 'managedMoveAccess').mockResolvedValue({
		source: 'managed',
		templateDirections: ['south']
	});
	const args = { characterId, action: 'run', acceptWarnings: true, dryRun: true };
	const linked = await movePlan({ ...args, model: 'skeleton-v3' }, signal);
	expect(linked.remoteVerification).toContain('free GET');
	// A failed read still sent a GET, but must not claim the template was verified.
	vi.mocked(characterLink.managedMoveAccess).mockResolvedValueOnce({
		source: 'standalone',
		templateDirections: []
	});
	const unverified = await movePlan({ ...args, model: 'skeleton-v3' }, signal);
	expect(unverified.remoteVerification).toContain('could not verify');
	const local = await movePlan({ ...args, model: 'pixminimax' }, signal);
	expect(local.remoteVerification).toBeUndefined();
	expect(characterLink.managedMoveAccess).toHaveBeenCalledTimes(2);
	expect(local.modelOptions).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ id: 'skeleton-v3', verification: expect.any(String) })
		])
	);
});

test('equipment quotes bind remaining saved pose batches and pass the reviewed Standing to startMove', async () => {
	const rec = fixture.record!;
	const { rig, items } = rec.manifest;
	const [body, hat] = items;
	const walk = rig.animations[1];
	const rest = rig.rest!.south!;
	walk.cells = 18;
	walk.frames = Array.from({ length: walk.cells }, (_, cell) => ({ cell, ms: 100 }));
	walk.sources!.south!.keypoints = walk.frames.map(() => rest.keypoints);
	body.layers[0].cells!.walk.south = walk.frames.map(() => rest.image);

	const standing = readStandingInput(rec, 'south');
	if (standing.status !== 'ready') throw new Error('Expected measured Standing.');
	const revisionId = 'revised-standing';
	rec.standingRevisions = {
		south: {
			version: 1,
			id: revisionId,
			parentId: null,
			target: { projectId: characterId, direction: 'south' },
			image: standing.stamp.image,
			measurement: standing.stamp.measurement,
			before: [],
			after: [{ label: 'NECK', x: 0.5, y: 0.55 }]
		}
	};
	const [saved, remaining] = itemPoseBatches(
		rec.manifest,
		hat,
		walk.id,
		walk.cells,
		['south'],
		undefined,
		rec
	);
	const artwork = hat.dressed!.south!;
	hat.layers[0].cells!.walk = {
		south: walk.frames.map(({ cell }) => (cell < saved.cells.length ? artwork : null))
	};
	const coverage = [...hat.coverage!, ...saved.cells];
	hat.coverage = coverage;
	hat.provenance = [
		{
			endpoint: '/animate-with-skeleton-v3',
			params: {},
			seed: 42,
			requestHash: artwork,
			createdAt: '',
			produced: saved.cells,
			itemPoseInputs: saved.inputs
		}
	];
	hat.qa = {
		status: 'pass',
		minKeyKept: 1,
		maxKeyOutside: 0,
		minAreaRatio: 1,
		maxAreaCV: 0,
		maxPaletteDist: 0,
		clipPx: 0,
		rerolls: 0,
		clips: {},
		cells: Object.fromEntries(
			saved.cells.map((key) => [key, { route: 'posed' as const, provenance: 0, area: 1 }])
		)
	};

	const args = { characterId, itemId: 'hat', moveId: 'walk' };
	const dryRun = { ...args, dryRun: true };
	const quoted = await equipmentPlan(dryRun);
	if ('blocked' in quoted) throw new Error('Expected an equipment quote.');
	const price = quoted.plan.price;
	const quote = await quoteOf(quoted);
	expect(price).toMatchObject({
		directions: ['south'],
		generations: 3,
		methods: ['skeleton'],
		warnings: []
	});
	expect(await quoteOf(await equipmentPlan(dryRun))).toBe(quote);
	const request = { ...args, requestId: crypto.randomUUID(), expectedQuote: quote };
	hat.coverage = coverage.slice(0, -1);
	const fewer = await equipmentPlan(request);
	expect(fewer).toMatchObject({ plan: { price: { generations: 6 } } });
	expect(await quoteOf(fewer)).not.toBe(quote);
	expect(fixture.startMove).not.toHaveBeenCalled();
	hat.coverage = coverage;

	const result = await equipmentPlan(request);
	if ('blocked' in result) throw new Error('Expected the approved equipment plan.');
	expect(await quoteOf(result)).toBe(quote);
	hat.coverage = coverage.slice(0, -1);
	await expect(result.plan.start(launch('equipment'))).rejects.toMatchObject({
		reason: 'move_changed'
	});
	expect(fixture.startMove).not.toHaveBeenCalled();
	hat.coverage = coverage;
	expect(result.plan.purpose).toMatchObject({
		key: 'desktop.generationPurpose.equipment',
		vars: { character: 'Fixture', item: 'hat', slot: { key: 'studioSlots.labels.head' } }
	});
	await result.plan.start(launch('equipment'));
	expect(fixture.startMove).toHaveBeenCalledExactlyOnceWith(
		characterId,
		expect.objectContaining({
			id: 'walk',
			activityScope: activityId,
			itemsOnly: true,
			dirs: ['south'],
			seed: expect.any(Number),
			itemFitStanding: {
				hat: expect.objectContaining({ facings: { south: { ...standing.stamp, revisionId } } })
			},
			itemReview: expect.objectContaining({
				gens: 3,
				batches: [stableStringify([hat.id, 'pose', remaining.cells, rig.cell])]
			})
		}),
		false,
		expect.any(Function)
	);
	const originalOffer = itemFitLabels.quotedItemOffer;
	const offerWithWarnings = vi
		.spyOn(itemFitLabels, 'quotedItemOffer')
		.mockImplementation((...input) => {
			const offer = originalOffer(...input);
			return offer && { ...offer, poseIssues: ['Pose needs review.'] };
		});
	try {
		const reviewed = await equipmentPlan(dryRun);
		if ('blocked' in reviewed) throw new Error('Expected a complete dry run price.');
		const warnedPrice = reviewed.plan.price;
		expect(warnedPrice.warnings).toEqual(['Pose needs review.']);
		expect(reviewed).toMatchObject({ unacceptedWarnings: true });
		const startWithWarning = { ...request, expectedQuote: await quoteOf(reviewed) };
		await expect(equipmentPlan(startWithWarning)).resolves.toMatchObject({
			unacceptedWarnings: true,
			plan: { price: warnedPrice }
		});
		await expect(
			equipmentPlan({ ...startWithWarning, acceptWarnings: true })
		).resolves.toMatchObject({
			unacceptedWarnings: false,
			plan: { price: warnedPrice }
		});
	} finally {
		offerWithWarnings.mockRestore();
	}
});

test("pose_equipment repairs or redraws saved item frames with Studio's per-view fix", async () => {
	const args = { characterId, itemId: 'hat', moveId: 'walk', directions: ['south'], dryRun: true };
	const repair = await equipmentPlan({ ...args, fix: 'repair' });
	const redraw = await equipmentPlan({ ...args, fix: 'redraw' });
	if (!('plan' in repair) || !('plan' in redraw)) throw new Error('Expected priced fixes.');
	expect(repair.plan.price).toMatchObject({
		fix: 'repair',
		directions: ['south'],
		facings: ['south']
	});
	expect(redraw.plan.price).toMatchObject({ fix: 'redraw', generations: 10, minimumTier: 0 });
	// At this size both fixes cost the same; the quote still tells them apart.
	expect(await quoteOf(redraw)).not.toBe(await quoteOf(repair));
	expect(redraw.plan.purpose).toMatchObject({ key: 'desktop.generationPurpose.redrawEquipment' });
	expect(redraw.modelOptions).toEqual([
		expect.objectContaining({
			id: 'repair',
			model: 'Inpaint V3',
			eligible: true,
			generations: Math.ceil(repair.plan.price.generations as number),
			retry: { ...args, fix: 'repair' }
		}),
		expect.objectContaining({ id: 'redraw', model: 'Pro', eligible: true, generations: 10 })
	]);

	const start = { ...args, dryRun: false, requestId: crypto.randomUUID() };
	const approved = await equipmentPlan({ ...start, fix: 'redraw' });
	if (!('plan' in approved)) throw new Error('Expected the approved redraw.');
	expect(await quoteOf(approved)).toBe(await quoteOf(redraw));
	await approved.plan.start(launch('equipment'));
	expect(fixture.startMove).toHaveBeenCalledExactlyOnceWith(
		characterId,
		expect.objectContaining({
			id: 'walk',
			items: ['hat'],
			dirs: ['south'],
			itemMethod: 'grid',
			redrawItem: true,
			itemsOnly: true,
			activityScope: activityId
		}),
		false,
		expect.any(Function)
	);

	await expect(equipmentPlan({ ...args, fix: 'repair', directions: ['east'] })).rejects.toThrow(
		'Name the facings to fix in directions: south.'
	);
	await expect(equipmentPlan({ ...args, fix: 'mend' })).rejects.toThrow('Choose fix');
	await expect(equipmentPlan(args)).rejects.toThrow('Add fix "repair" or "redraw"');
});

test('an ineligible item fix answers with the other fix as a correction', async () => {
	// Redraw sends one sheet per view; 64 frames of a 64 px item exceed its largest request, so only Repair fits.
	const walk = fixture.record!.manifest.rig.animations[1];
	const points = walk.sources!.south!.keypoints![0];
	walk.cells = 64;
	walk.frames = Array.from({ length: 64 }, (_, cell) => ({ cell, ms: 100 }));
	walk.sources!.south!.keypoints = walk.frames.map(() => points);
	const args = {
		characterId,
		itemId: 'hat',
		moveId: 'walk',
		fix: 'redraw',
		directions: ['south'],
		dryRun: true
	};
	const result = await equipmentPlan(args);
	if (!('blocked' in result)) throw new Error('Expected the redraw to be ineligible.');
	const retry = { ...args, fix: 'repair' };
	expect(result.blocked).toMatchObject({
		fix: 'redraw',
		eligible: false,
		reason: expect.stringContaining('redrawTooLarge'),
		correction: { fix: 'repair', retry }
	});
	expect(result.modelSelection).toMatchObject({ eligible: false, correction: { retry } });
	expect(await equipmentPlan(retry)).toHaveProperty('plan');
});

test('complete coverage points pose_equipment to the fix arguments', async () => {
	const hat = fixture.record!.manifest.items[1];
	const cells = [0, 1, 2].map((cell) => `walk/south/${cell}` as const);
	hat.layers[0].cells!.walk = { south: cells.map(() => hat.dressed!.south!) };
	hat.coverage = [...(hat.coverage ?? []), ...cells];
	await expect(
		equipmentPlan({ characterId, itemId: 'hat', moveId: 'walk', dryRun: true })
	).rejects.toMatchObject({
		code: 'unsupported',
		message: expect.stringContaining('with fix "repair"')
	});
});

test('create_character takes custom facings, camera, frame and seed, and each one changes the quote', async () => {
	const args = { details: 'A green knight', acceptWarnings: true, dryRun: true };
	const base = await quoteOf(await characterPlan(args, signal));
	const options = {
		facings: ['south', 'east', 'west'],
		mirrors: { west: 'east' },
		camera: 'high top-down',
		frameSize: 96,
		seed: 7
	};
	for (const [key, value] of Object.entries(options)) {
		const one = key === 'mirrors' ? { facings: options.facings, mirrors: value } : { [key]: value };
		expect(await quoteOf(await characterPlan({ ...args, ...one }, signal)), key).not.toBe(base);
	}
	const result = await characterPlan({ ...args, ...options }, signal);
	if (!('plan' in result)) throw new Error('Expected a priced character.');
	expect(result.plan.price).toMatchObject({ frame: 96, camera: 'high top-down' });
	// A chosen seed is part of the request, so the same seed quotes the same and another seed does not.
	expect(await quoteOf(await characterPlan({ ...args, ...options }, signal))).toBe(
		await quoteOf(result)
	);
	expect(await quoteOf(await characterPlan({ ...args, ...options, seed: 8 }, signal))).not.toBe(
		await quoteOf(result)
	);
	await result.plan.start(launch('character'));
	expect(fixture.startCreate.mock.calls[0][0]).toMatchObject({
		frame: 96,
		view: 'high top-down',
		seed: 7,
		directions: expect.arrayContaining([
			{ id: 'south' },
			{ id: 'east' },
			{ id: 'west', mirrorOf: 'east' }
		])
	});
	await expect(characterPlan({ ...args, ...options, directions: 'four' }, signal)).rejects.toThrow(
		'either directions'
	);
	await expect(characterPlan({ ...args, mirrors: { west: 'east' } }, signal)).rejects.toThrow(
		'mirrors needs facings'
	);
	await expect(
		characterPlan({ ...args, facings: ['east'], mirrors: { west: 'east' } }, signal)
	).rejects.toThrow('mirrors key');
	// An invalid mirror pair is Studio's own validation error, not a price.
	const invalid = await characterPlan(
		{ ...args, facings: ['south', 'east'], mirrors: { south: 'east' } },
		signal
	);
	expect(invalid).toMatchObject({ blocked: { errors: [expect.stringContaining('mirror')] } });
});

test('create_item takes a color hint and a model like the New item form, each bound into the quote', async () => {
	fixture.startItem.mockResolvedValue('hood');
	const args = { characterId, slot: 'head', prompt: 'A brown hood', poseOn: [] };
	const plain = await itemPlan(args);
	const [swatch] = Object.keys(dress.SWATCHES);
	const colored = await itemPlan({ ...args, color: swatch });
	if (!('plan' in plain) || !('plan' in colored)) throw new Error('Expected priced items.');
	expect(colored.plan.price.color).toBe(swatch);
	expect(await quoteOf(colored)).not.toBe(await quoteOf(plain));
	await colored.plan.start(launch('item'));
	expect(fixture.startItem.mock.calls[0][0].prompt).toBe(`A brown hood, ${swatch} colored`);
	await expect(itemPlan({ ...args, color: 'plaid' })).rejects.toThrow('Choose a color hint');

	const pro = await itemPlan({ ...args, model: 'pro' });
	if (!('plan' in pro)) throw new Error('Expected a priced Pro item.');
	expect(pro.plan.price.model).toBe('pro');
	expect(await quoteOf(pro)).not.toBe(await quoteOf(plain));
	await expect(itemPlan({ ...args, model: 'v3' })).rejects.toThrow('Choose an item model');
	// Without a model, Studio's Settings default decides, and a changed default changes the quote.
	const defaults = creationSettings.openingCreationSettings('items');
	vi.spyOn(creationSettings, 'openingCreationSettings').mockReturnValue({
		...defaults,
		model: 'pro'
	});
	expect(await quoteOf(await itemPlan(args))).toBe(await quoteOf(pro));
});

test('create_item reads a reference from an intake ZIP or a saved item and binds it into the quote', async () => {
	fixture.startItem.mockResolvedValue('hood');
	const args = { characterId, slot: 'head', prompt: 'A brown hood', poseOn: [] };
	const plain = await quoteOf(await itemPlan(args));
	const keyCollisions = { green: 9, magenta: 0, blue: 3, azure: 4 };
	vi.mocked(readReference).mockResolvedValue({
		base64: 'png',
		width: 20,
		height: 30,
		name: 'reference.png',
		previewBox: '0 0 20 30',
		keyCollisions
	});
	const fromItem = await itemPlan({ ...args, referenceItem: 'hat' });
	if (!('plan' in fromItem)) throw new Error('Expected a priced item.');
	const [[file, max, inspectColors]] = vi.mocked(readReference).mock.calls;
	expect(file.type).toBe('image/png');
	expect(max.width).toBeGreaterThanOrEqual(64);
	expect(inspectColors).toBe(true);
	expect(fromItem.plan.price.reference).toEqual({ source: 'hat', width: 20, height: 30 });
	expect(await quoteOf(fromItem)).not.toBe(plain);
	await fromItem.plan.start(launch('item'));
	expect(fixture.startItem.mock.calls[0][0]).toMatchObject({
		reference: { base64: 'png', width: 20, height: 30 },
		key: 'magenta'
	});

	const png = await encodePngBytes({ w: 1, h: 1, data: new Uint8ClampedArray([20, 40, 80, 255]) });
	const archive = await zip([{ name: 'reference.png', data: png }]);
	vi.mocked(readAgentZip).mockResolvedValue({
		file: new File([archive as Uint8Array<ArrayBuffer>], 'hood.zip'),
		commit: (save) => save()
	});
	const referenceZip = { fileName: 'hood.zip', archiveSha256: await sha256(archive) };
	const fromZip = await itemPlan({ ...args, referenceZip });
	if (!('plan' in fromZip)) throw new Error('Expected a priced item.');
	expect(fromZip.plan.price.reference).toMatchObject({ source: 'zip' });
	await expect(itemPlan({ ...args, referenceZip, referenceItem: 'hat' })).rejects.toThrow(
		'either referenceZip or referenceItem'
	);
	await expect(itemPlan({ ...args, referenceItem: 'cloak' })).rejects.toMatchObject({
		code: 'not_found'
	});
});

test('a saved item is a reference as the Wardrobe shows it, and a redraw keeps the colors its prompt describes', async () => {
	vi.mocked(readReference).mockResolvedValue({
		base64: 'png',
		width: 64,
		height: 64,
		name: 'hat.png',
		previewBox: '0 0 64 64'
	});
	const pixels = async (file: File) => decodePngBytes(new Uint8Array(await file.arrayBuffer()));
	const args = {
		characterId,
		slot: 'head',
		prompt: 'A brown hood',
		poseOn: [],
		referenceItem: 'hat'
	};
	fixture.variants.hat = 'blue';
	await itemPlan(args);
	await itemPlan({ ...args, replaces: 'hat' });
	// Redrawn after another item, it takes that one as it is worn.
	const { items } = fixture.project!.manifest;
	items.push({ ...structuredClone(items.find(({ id }) => id === 'hat')!), id: 'cap', name: 'cap' });
	await itemPlan({ ...args, replaces: 'cap' });
	const at = (18 * 64 + 20) * 4;
	const [worn, original, other] = await Promise.all(
		vi.mocked(readReference).mock.calls.map(([file]) => pixels(file))
	);
	expect([...worn.data.slice(at, at + 4)]).toEqual([0, 0, 255, 255]);
	expect([...original.data.slice(at, at + 4)]).toEqual([120, 120, 120, 255]);
	expect([...other.data.slice(at, at + 4)]).toEqual([0, 0, 255, 255]);

	// Too large for the new item's frame: the empty edges go before any pixel is resized.
	const small = await equipmentReference(args, fixture.project!, { width: 32, height: 64 }, signal);
	expect(await pixels(small!.file)).toMatchObject({ w: 1, h: 1 });
});

test('create_item replaces a saved item in its slot, as Studio redraws it, and binds that into the quote', async () => {
	fixture.startItem.mockResolvedValue('hood');
	const args = { characterId, slot: 'head', prompt: 'A brown hood', poseOn: [] };
	const plain = await quoteOf(await itemPlan(args));
	const result = await itemPlan({ ...args, replaces: 'hat' });
	if (!('plan' in result)) throw new Error('Expected a priced replacement.');
	expect(result.plan.price.replaces).toBe('hat');
	expect(await quoteOf(result)).not.toBe(plain);
	await result.plan.start(launch('item'));
	// acceptGen repoints outfits to the kept item and trashes the old one from input.supersedes.
	expect(fixture.startItem.mock.calls[0][0]).toMatchObject({ supersedes: 'hat', slot: 'head' });
	await expect(itemPlan({ ...args, replaces: 'base' })).rejects.toMatchObject({
		code: 'not_found'
	});
	fixture.project!.manifest.slots.push({ id: 'neck', class: 'rigid', anchor: 'head', z: 131 });
	await expect(itemPlan({ ...args, slot: 'neck', replaces: 'hat' })).rejects.toThrow(
		'same slot: head'
	);
});

test('add_move reserves fitting in the same quote but stages the body alone for review', async () => {
	const args = { characterId, prompt: 'Jump forward in place', acceptWarnings: true, dryRun: true };
	const plain = await movePlan(args, signal);
	const result = await movePlan({ ...args, itemIds: ['hat'] }, signal);
	if (!('plan' in plain) || !('plan' in result)) throw new Error('Expected priced moves.');
	expect(result.plan.price.itemsAfterReview).toMatchObject({
		itemIds: ['hat'],
		generations: expect.any(Number)
	});
	expect(result.plan.purpose).toMatchObject({
		vars: { parts: [message('desktop.generationPurpose.itemsAfterKeep', { items: ['hat'] })] }
	});
	// Studio reviews a move body-only first: this start buys only the body.
	expect(result.plan.maximum).toBeGreaterThan(plain.plan.maximum);
	expect(await quoteOf(result)).not.toBe(await quoteOf(plain));
	await result.plan.start(launch('move'));
	expect(fixture.startMove.mock.calls[0][1]).toMatchObject({ items: [] });
	await expect(movePlan({ ...args, itemIds: ['cloak'] }, signal)).rejects.toMatchObject({
		code: 'not_found'
	});
});

test('Make room is priced using the expanded frame and runs before the body review starts', async () => {
	const before = fixture.record!;
	const project = fixture.project!;
	const size = before.manifest.rig.cell.w;
	const expanded = structuredClone(before);
	const after = size + 16;
	expanded.manifest.rig.cell = { w: after, h: after };
	vi.spyOn(create, 'movePreflightWarnings')
		.mockReturnValueOnce([new PreflightWarning('frame-room-move', 'Tight.', 'moveSheet.frameRoom')])
		.mockReturnValueOnce([]);
	vi.spyOn(reframe, 'frameFacts').mockResolvedValueOnce({ size } as reframe.FrameFacts);
	vi.spyOn(reframe, 'makeRoom').mockReturnValueOnce({ size: after, dy: 0 } as reframe.RoomPlan);
	vi.spyOn(reframe, 'reframeCharacter').mockResolvedValueOnce({
		record: expanded,
		newImages: project.images as Map<`sha256:${string}`, never>
	});
	fixture.adjustCharacter.mockImplementationOnce(async () => {
		fixture.record = expanded;
	});
	const result = await movePlan({ characterId, prompt: 'Jump up', makeRoom: true }, signal);
	if (!('plan' in result)) throw new Error('Expected a priced Move.');
	expect(result.plan.price.frameRoomFirst).toEqual({ before: size, after, generations: 0 });
	expect(fixture.adjustCharacter).not.toHaveBeenCalled();
	await result.plan.start(launch('move'));
	expect(fixture.adjustCharacter.mock.invocationCallOrder[0]).toBeLessThan(
		fixture.startMove.mock.invocationCallOrder[0]
	);
	expect(fixture.startMove).toHaveBeenCalledWith(
		characterId,
		expect.objectContaining({ reviewBeforePublish: true }),
		false,
		expect.any(Function)
	);
});

test('pose_equipment itemIds fits several items on one move in one start and prices each one', async () => {
	const { manifest } = fixture.record!;
	manifest.items.push({ ...structuredClone(manifest.items[1]), id: 'cape', name: 'Cape' });
	const single = await equipmentPlan({ characterId, itemId: 'hat', moveId: 'walk', dryRun: true });
	if (!('plan' in single)) throw new Error('Expected a priced fit.');
	const args = { characterId, itemIds: ['hat', 'cape'], moveId: 'walk', dryRun: true };
	const result = await equipmentPlan(args);
	if (!('plan' in result)) throw new Error('Expected a priced batch.');
	const { price } = result.plan;
	expect(price).toMatchObject({
		itemIds: ['hat', 'cape'],
		items: [
			{ itemId: 'hat', directions: ['south'] },
			{ itemId: 'cape', directions: ['south'] }
		]
	});
	expect(price).not.toHaveProperty('itemId');
	expect(result.plan.targetId).toBeUndefined();
	const items = price.items as { generations: number }[];
	expect(price.generations).toBeCloseTo(items[0].generations + items[1].generations);
	expect(price.generations).toBeCloseTo(2 * (single.plan.price.generations as number));
	expect(result.plan.purpose).toMatchObject({
		key: 'desktop.generationPurpose.equipmentItems',
		vars: { items: 'hat, Cape' }
	});
	expect(await quoteOf(result)).not.toBe(await quoteOf(single));
	const reversed = await equipmentPlan({ ...args, itemIds: ['cape', 'hat'] });
	expect(await quoteOf(reversed)).not.toBe(await quoteOf(result));

	await result.plan.start(launch('equipment'));
	expect(fixture.startMove.mock.calls.map(([, spec]) => spec.items)).toEqual([['hat'], ['cape']]);

	await expect(equipmentPlan({ ...args, itemId: 'hat' })).rejects.toThrow(
		'either itemId or itemIds'
	);
	await expect(equipmentPlan({ ...args, fix: 'repair', directions: ['south'] })).rejects.toThrow(
		'A fix requires one itemId'
	);
	manifest.items.push({
		...structuredClone(manifest.items[1]),
		id: 'scarf',
		name: 'Wool scarf',
		route: undefined
	});
	await expect(equipmentPlan({ ...args, itemIds: ['hat', 'scarf'] })).resolves.toMatchObject({
		plan: {
			price: {
				priced: [{ itemId: 'hat', moveId: 'walk' }],
				skipped: [
					{ itemId: 'scarf', moveId: 'walk', reason: expect.stringContaining('no saved design') }
				]
			}
		}
	});
});

test('omitted equipment targets price only worn items across Moves with gaps', async () => {
	fixture.worn.head = 'hat';
	try {
		const plan = await equipmentPlan({ characterId, dryRun: true });
		expect(plan).toMatchObject({
			plan: { price: { priced: [{ itemId: 'hat', moveId: 'walk' }], skipped: [] } }
		});
		expect(fixture.startMove).not.toHaveBeenCalled();
		if ('plan' in plan) await plan.plan.start(launch('equipment'));
		expect(fixture.startMove).toHaveBeenCalledTimes(1);
	} finally {
		delete fixture.worn.head;
	}
});

test('create_item keeps the Studio Standing route and prices only explicitly requested fitting after keep', async () => {
	const input = { characterId, prompt: 'an orange hood', slot: 'head' };
	const defaultPlan = await itemPlan(input);
	const empty = await itemPlan({ ...input, poseOn: [] });
	const fitted = await itemPlan({ ...input, poseOn: ['walk'] });
	const all = await itemPlan({ ...input, poseOn: 'all' });
	if (!('plan' in defaultPlan) || !('plan' in fitted)) throw new Error('Expected prices.');
	const standing = defaultPlan.plan;
	expect(await quoteOf(empty)).toBe(await quoteOf(defaultPlan));
	expect(await quoteOf(all)).toBe(await quoteOf(fitted));
	expect(standing.price).not.toHaveProperty('itemsAfterReview');
	expect(standing.price).toMatchObject({ posingNotIncluded: { moves: ['walk'] } });
	expect(fitted.plan.maximum).toBeGreaterThan(standing.maximum);
	expect(fitted.plan.price).toMatchObject({
		method: standing.price.method,
		model: standing.price.model,
		clipDirections: standing.price.clipDirections,
		itemsAfterReview: { moveIds: ['walk'] }
	});
	fixture.startItem.mockResolvedValue('draft-hood');
	await standing.start(launch('item'));
	expect(fixture.startItem.mock.calls[0][1]).not.toHaveProperty('explicitReview');
	await fitted.plan.start(launch('item'));
	expect(fixture.startItem).toHaveBeenLastCalledWith(
		expect.objectContaining({ method: standing.price.method, model: standing.price.model }),
		expect.objectContaining({ explicitReview: true, gens: standing.maximum, paidScope: activityId })
	);
	expect(fixture.startItem.mock.calls[1][0]).not.toHaveProperty('poseOn');
	expect(fixture.startMove).not.toHaveBeenCalled();
});

test('equipment batch names every priced Move and records a later admission refusal', async () => {
	const { manifest } = fixture.record!;
	const walk = manifest.rig.animations.find(({ id }) => id === 'walk')!;
	manifest.rig.animations.push({ ...walk, id: 'run' });
	const body = manifest.items[0].layers[0].cells!;
	body.run = body.walk;
	const result = await equipmentPlan({ characterId, itemId: 'hat' });
	if (!('plan' in result)) throw new Error('Expected a priced equipment batch.');
	const { plan } = result;
	expect(plan).toMatchObject({
		name: 'walk, run',
		purpose: message('desktop.generationPurpose.equipmentMoves', {
			character: manifest.name,
			items: ['hat'],
			moves: [message('moveNames.walk'), message('moveNames.run')]
		}),
		price: { priced: [{ moveId: 'walk' }, { moveId: 'run' }], generations: plan.maximum }
	});
	expect(plan.maximum).toBeCloseTo(
		2 * (plan.price.priced as { generations: number }[])[0].generations
	);
	fixture.startMove.mockImplementationOnce(async () => {
		fixture.moveWorkBlock.mockReturnValue('busy');
	});
	await expect(plan.start(launch('equipment'))).rejects.toMatchObject({ reason: 'busy' });
	expect(fixture.startMove).toHaveBeenCalledTimes(1);
	fixture.moveWorkBlock.mockReturnValue('stopped_work');
	await expect(plan.start(launch('equipment'))).rejects.toMatchObject({ reason: 'stopped_work' });
	expect(fixture.startMove).toHaveBeenCalledTimes(1);
});
