import { beforeEach, expect, test, vi } from 'vitest';
import { queue, type JobRec } from '../../src/lib/pixellab/queue.ts';
import type { EditAnimationV2, InpaintV3, Req } from '../../src/lib/pixellab/routes.ts';
import type { Item, Manifest } from '../../src/lib/store/manifest.ts';
import { loadProject, type StoredProject } from '../../src/lib/store/project.ts';
import type { LocalizedError } from '../../src/lib/message.ts';
import { base64ToBytes, bytesToBase64, makeImg, type Img } from '../../src/lib/image/png.ts';
import { sha256 } from '../../src/lib/image/hash.ts';
import { decodePngBytes, encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { cellHash, DIRECTIONS, type Keypoint } from '../../src/lib/rig/rig.ts';
import { fromApi, LABELS } from '../../src/lib/rig/poses.ts';
import { importedPoseIssues } from '../../src/lib/rig/pose-review.ts';
import { readStandingInput } from '../../src/lib/rig/standing-input.ts';
import { toChroma } from '../../src/lib/image/chroma.ts';
import { over } from '../../src/lib/compose/compose.ts';
import {
	cutGrid,
	HAND_MARK,
	itemPoseBatches,
	itemRoute,
	packGrid,
	padImg,
	padKeypoints,
	registerTryOnFrame,
	translate
} from '../../src/lib/items/items.ts';
import { clipAppearanceFindings } from '../../src/lib/items/appearance-findings.ts';
import { acceptQa } from '../../src/lib/items/qa-summary.ts';
import { requireSlot } from '../../src/lib/items/slots.ts';
import {
	assertItemVariantPlan,
	defaultItemVariantCount,
	planItemVariants,
	itemVariantHandUnguided,
	prepareRigSetupLooks,
	quoteItemVariants,
	itemVariantCounts,
	itemVariantFlashReason,
	shopInpaintGens
} from '../../src/lib/items/variations.ts';
import {
	acceptItem,
	draftItemVariant,
	evaluateItem,
	finishItemVariant,
	gensOf,
	gridRepairRequest,
	isClean,
	newDraft,
	poseItemClip,
	rerollCall,
	runItem,
	standingItemVariantFinish,
	SAVED_FRAMES_UNAVAILABLE,
	type Draft,
	type RigCtx
} from '../../src/lib/items/run.ts';
import { draftQueueIds, movePlan } from '../../src/studio/apiPlans.ts';
import {
	addMove,
	itemMoveOffer,
	itemMoveReviewMatches,
	moveMinimumTier,
	reviewItemMove,
	type MoveSpec
} from '../../src/studio/create.ts';
import { moveEstimate } from '../../src/studio/movePricing.ts';
import { clipItemOffer } from '../../src/studio/itemGeneration.ts';
import { CURRENT_FORMAT } from '../../src/lib/store/manifest.ts';

const ledger = vi.hoisted(() => ({
	records: new Map<string, JobRec>(),
	requests: [] as Req[],
	blobs: new Map<string, Blob>(),
	identities: new Map<string, string>(),
	listeners: new Set<(s: { jobs: JobRec[] }) => void>(),
	next: 0,
	enqueues: 0,
	project: null as StoredProject | null,
	output: null as null | ((req: Req) => Promise<Img[] | 'lost' | { keypoints: Keypoint[] }>)
}));
vi.mock('../../src/lib/pixellab/queue.ts', () => ({
	live: () => false,
	requestIdentity: async (req: Req) => ({
		requestHash: ledger.identities.get(JSON.stringify(req)) ?? 'never-sent'
	}),
	queue: {
		observeScope() {},
		subscribe(cb: (s: { jobs: JobRec[] }) => void) {
			ledger.listeners.add(cb);
			cb({ jobs: [...ledger.records.values()] });
			return () => ledger.listeners.delete(cb);
		},
		planBlocks: () => null,
		async enqueue(req: Req, meta: { label: string; standingReview?: JobRec['standingReview'] }) {
			ledger.enqueues++;
			if (req.path === '/edit-animation-v2')
				expect((req.body as { frames: unknown[] }).frames.length).toBeGreaterThanOrEqual(2);
			const fingerprint = JSON.stringify(req),
				existing = ledger.identities.get(fingerprint);
			if (existing) return ledger.records.get(existing)!;
			const id = `automatic-${ledger.next++}`,
				outputs = await ledger.output!(req),
				results = [];
			for (const [index, im] of (Array.isArray(outputs) ? outputs : []).entries()) {
				const sha = `${id}-${index}`,
					bytes = await encodePngBytes(im);
				ledger.blobs.set(sha, new Blob([bytes as Uint8Array<ArrayBuffer>]));
				results.push({ sha, label: String(index) });
			}
			const params = structuredClone(req.body),
				inputs: string[] = [];
			if (req.path === '/inpaint-v3') {
				const mask = (params as { mask_image: { image: { base64?: string; $blob?: string } } })
					.mask_image.image;
				const bytes = base64ToBytes(mask.base64!),
					hash = await sha256(bytes);
				ledger.blobs.set(hash, new Blob([bytes as Uint8Array<ArrayBuffer>]));
				delete mask.base64;
				mask.$blob = hash;
				inputs.push(hash);
			}
			const rec = {
				id,
				label: meta.label,
				method: 'POST',
				endpoint: req.path,
				params,
				inputs,
				requestHash: id,
				standingReview: meta.standingReview,
				state: outputs === 'lost' ? 'lost' : 'done',
				attempts: 1,
				nextAt: 0,
				createdAt: 1,
				gens: req.path === '/animate-with-skeleton-v3' ? 2 : 10,
				usd: 0,
				jobs:
					outputs === 'lost' ? [] : [{ id: `${id}-job`, done: true, status: 'completed', results }],
				...(!Array.isArray(outputs) && outputs !== 'lost' ? { response: outputs } : {}),
				...(outputs === 'lost' ? { gens: 0, costUnknown: true } : {})
			} as JobRec;
			ledger.identities.set(fingerprint, id);
			ledger.records.set(id, rec);
			ledger.requests.push(req);
			for (const cb of ledger.listeners) cb({ jobs: [...ledger.records.values()] });
			return rec;
		}
	}
}));
vi.mock('../../src/lib/store/db.ts', () => ({
	get: async (_store: string, id: string) =>
		ledger.project?.id === id ? structuredClone(ledger.project) : undefined,
	getBlob: async (sha: string) => ledger.blobs.get(sha),
	async update(_store: string, id: string, fn: (p: StoredProject | undefined) => StoredProject) {
		ledger.project = fn(ledger.project?.id === id ? structuredClone(ledger.project) : undefined);
		return structuredClone(ledger.project);
	},
	async updateCharacter(
		_id: string,
		blobs: Map<string, Blob>,
		fn: (p: StoredProject | undefined) => StoredProject
	) {
		ledger.project = fn(ledger.project ? structuredClone(ledger.project) : undefined);
		for (const [hash, blob] of blobs) ledger.blobs.set(hash, blob);
	}
}));
beforeEach(() => {
	ledger.records.clear();
	ledger.requests.splice(0);
	ledger.blobs.clear();
	ledger.identities.clear();
	ledger.project = null;
	ledger.enqueues = 0;
	for (const cb of ledger.listeners) cb({ jobs: [] });
});
function paint(im: Img, x: number, y: number, w: number, h: number, rgb: number[]) {
	for (let Y = y; Y < y + h; Y++)
		for (let X = x; X < x + w; X++) im.data.set([...rgb, 255], (Y * im.w + X) * 4);
}
async function fixture(suspicious = false) {
	const body = makeImg(32, 32),
		skin = [180, 130, 100];
	paint(body, 13, 4, 6, 7, skin);
	paint(body, 15, 11, 2, 2, skin);
	paint(body, 12, 13, 8, 8, skin);
	paint(body, 12, 21, 3, 7, skin);
	paint(body, 17, 21, 3, 7, skin);
	paint(body, 10, 28, 5, 2, skin);
	paint(body, 17, 28, 5, 2, skin);
	const layer = makeImg(32, 32);
	paint(layer, 12, 13, 8, 8, [35, 35, 40]);
	paint(layer, 12, 21, 3, 7, [35, 35, 40]);
	paint(layer, 17, 21, 3, 7, [35, 35, 40]);
	paint(layer, 10, 28, 5, 2, [220, 220, 210]);
	paint(layer, 17, 28, 5, 2, [220, 220, 210]);
	const dressed = toChroma(body, 'green');
	over(dressed, layer);
	const missing = structuredClone(dressed);
	const keyBody = toChroma(body, 'green');
	for (let y = 27; y < 30; y++)
		for (let x = 9; x < 16; x++)
			missing.data.set(
				keyBody.data.subarray((y * 32 + x) * 4, (y * 32 + x) * 4 + 4),
				(y * 32 + x) * 4
			);
	const h = await cellHash(body),
		dh = await cellHash(dressed),
		lh = await cellHash(layer);
	const pointMap: Record<string, [number, number]> = {
		NECK: [16, 12],
		NOSE: [16, 7],
		'LEFT SHOULDER': [12, 13],
		'RIGHT SHOULDER': [20, 13],
		'LEFT ELBOW': [10, 17],
		'RIGHT ELBOW': [22, 17],
		'LEFT ARM': [10, 21],
		'RIGHT ARM': [22, 21],
		'LEFT HIP': [14, 20],
		'RIGHT HIP': [18, 20],
		'LEFT KNEE': [13, 24],
		'RIGHT KNEE': [19, 24],
		'LEFT LEG': [12, 29],
		'RIGHT LEG': [19, 29],
		'LEFT EAR': [13, 6],
		'RIGHT EAR': [19, 6]
	};
	const points: Keypoint[] = LABELS.map((label) => ({
		label,
		x: (pointMap[label]?.[0] ?? 16) / 32,
		y: (pointMap[label]?.[1] ?? 7) / 32
	}));
	const broken = points.map((p) =>
		/SHOULDER|HIP/.test(p.label)
			? { ...p, x: 1 - p.x }
			: p.label === 'LEFT EAR'
				? { ...p, x: 19 / 32 }
				: p
	);
	const poses = [points, suspicious ? broken : points, points];
	const item: Item = {
		id: 'outfit',
		name: 'Outfit',
		slot: 'torso_inner',
		prompt: 'a black robe and white boots',
		status: 'accepted',
		mirror: 'generate',
		materials: [],
		baseHash: h,
		key: 'green',
		route: 'skeleton-pose',
		dressed: { south: dh },
		provenance: [],
		layers: [{ id: 'main', role: 'fg', z: 40, cells: { default: { south: [lh] } } }]
	};
	const manifest: Manifest = {
		format: CURRENT_FORMAT,
		app: 'test',
		name: 'Synthetic',
		materials: [],
		slots: [],
		presets: [],
		rig: {
			cell: { w: 32, h: 32 },
			pivot: { x: 16, y: 31 },
			baseHash: h,
			baseItem: 'base',
			directions: [{ id: 'south' }],
			rest: { south: { image: h, keypoints: points } },
			animations: [
				{
					id: 'walking',
					cells: 3,
					loop: true,
					frames: [0, 1, 2].map((cell) => ({ cell, ms: 100 })),
					sources: {
						south: {
							route: suspicious ? 'import' : 'skeleton-v3',
							reference: h,
							keypoints: poses,
							measured: poses,
							provenance: []
						}
					}
				}
			]
		},
		items: [
			{
				id: 'base',
				exportId: 'base',
				name: 'Base',
				slot: 'body',
				prompt: '',
				status: 'accepted',
				mirror: 'generate',
				materials: [],
				baseHash: h,
				provenance: [],
				layers: [{ id: 'main', role: 'fg', z: 10, cells: { walking: { south: [h, h, h] } } }]
			},
			item
		]
	};
	const images = new Map([
		[h, body],
		[dh, dressed],
		[lh, layer]
	]);
	for (const [hash, im] of images)
		ledger.blobs.set(
			hash.slice(7),
			new Blob([(await encodePngBytes(im)) as Uint8Array<ArrayBuffer>])
		);
	const ctx: RigCtx = {
		rec: {
			id: 'synthetic-auto',
			savedAt: '',
			origin: 'studio',
			manifest,
			skeletons: Object.fromEntries(
				poses.map((p, i) => [`walking/south/${i}`, fromApi(p, manifest.rig.cell)])
			)
		},
		project: { manifest, images }
	};
	ledger.project = structuredClone(ctx.rec);
	const grid = (im: Img) => packGrid([im, im, im, dressed], [null, null, null, null]).image;
	return { ctx, item, dressed, missing, grid };
}

async function longMoveFixture(suspicious = false) {
	const f = await fixture(suspicious),
		rig = f.ctx.rec.manifest.rig,
		move = rig.animations[0],
		source = move.sources!.south!,
		rest = rig.rest!.south!;
	move.cells = 18;
	move.frames = Array.from({ length: 18 }, (_, cell) => ({ cell, ms: 100 }));
	source.keypoints = [...source.keypoints!, ...Array(15).fill(rest.keypoints)];
	source.measured = structuredClone(source.keypoints);
	const body = f.ctx.rec.manifest.items[0];
	body.layers[0].cells!.walking!.south = Array(18).fill(rest.image);
	body.regions = 'shirt-shorts';
	f.ctx.rec.skeletons = Object.fromEntries(
		source.measured.map((points, index) => [`walking/south/${index}`, fromApi(points, rig.cell)])
	);
	ledger.project = structuredClone(f.ctx.rec);
	return { ...f, rig, move, body };
}

test('the shared edit builder duplicates one input without changing multi-frame requests or canvas size', () => {
	const input = ['first'],
		cell = { w: 48, h: 48 };
	const one = itemRoute.edit(input, 'standing clothing', 7, cell).body as {
		frames: { image: { base64: string }; size: { width: number; height: number } }[];
		image_size: { width: number; height: number };
	};
	expect(input).toEqual(['first']);
	expect(one.frames.map((f) => f.image.base64)).toEqual(['first', 'first']);
	expect(one.image_size).toEqual({ width: 48, height: 48 });
	expect(one.frames.every((f) => f.size.width === 48 && f.size.height === 48)).toBe(true);
	const two = itemRoute.edit(['first', 'second'], 'two views', 7, cell).body as typeof one;
	expect(two.frames.map((f) => f.image.base64)).toEqual(['first', 'second']);
});

async function singleStandingFixture() {
	const f = await fixture(),
		animation = f.ctx.rec.manifest.rig.animations[0],
		source = animation.sources!.south!;
	animation.cells = 1;
	animation.frames = [animation.frames[0]];
	source.motion = 'imported-rest';
	source.keypoints = source.keypoints!.slice(0, 1);
	source.measured = source.measured!.slice(0, 1);
	f.ctx.rec.manifest.items[0].layers[0].cells!.walking!.south = [
		f.ctx.rec.manifest.rig.rest!.south!.image
	];
	const draft = newDraft(f.ctx, {
		name: 'One standing view',
		slot: 'torso_inner',
		prompt: f.item.prompt!,
		key: 'green',
		anims: ['walking'],
		dirs: ['south']
	});
	expect(draft.calls.map((c) => c.cells)).toEqual([['rest/south/0']]);
	ledger.project = structuredClone(f.ctx.rec);
	return { ...f, draft };
}

test('canceling an item before starting submits no paid request', async () => {
	const fixture = await singleStandingFixture(),
		controller = new AbortController();
	controller.abort();
	await expect(
		runItem(fixture.draft, fixture.ctx, { signal: controller.signal })
	).rejects.toThrow();
	expect(ledger.enqueues).toBe(0);
});

test('canceling a submitted design stops waiting without deleting paid history or starting dependent calls', async () => {
	const fixtureData = await fixture(),
		controller = new AbortController();
	const draft = newDraft(fixtureData.ctx, {
		name: 'Cancelable submitted item',
		slot: 'torso_inner',
		prompt: fixtureData.item.prompt!,
		key: 'green',
		anims: ['walking'],
		dirs: ['south']
	});
	ledger.output = async () => [fixtureData.dressed, fixtureData.dressed];
	let reached!: () => void;
	const persisted = new Promise<void>((resolve) => {
		reached = resolve;
	});
	const listenerCount = ledger.listeners.size;
	const running = runItem(draft, fixtureData.ctx, {
		signal: controller.signal,
		persist: async () => {
			const record = ledger.records.get(draft.calls[0].recId!);
			if (record) {
				record.state = 'running';
				reached();
			}
		}
	});
	await persisted;
	controller.abort();
	await running;
	expect(ledger.enqueues).toBe(1);
	expect(ledger.records.get(draft.calls[0].recId!)?.state).toBe('running');
	expect(ledger.listeners.size).toBe(listenerCount);
});

test('cancellation drains a delayed parallel enqueue before the runner settles', async () => {
	const data = await singleStandingFixture(),
		controller = new AbortController();
	const draft = data.draft;
	const dress = { ...draft.calls[0], kind: 'dress' as const };
	draft.calls = Array.from({ length: 3 }, (_, index) => ({
		...dress,
		seed: dress.seed + index,
		old: []
	}));
	let release!: () => void,
		entered!: () => void,
		outputs = 0,
		finished = false;
	const waiting = new Promise<void>((resolve) => {
		entered = resolve;
	});
	ledger.output = async () => {
		if (++outputs === 3) {
			entered();
			await new Promise<void>((resolve) => {
				release = resolve;
			});
		}
		return [data.dressed, data.dressed];
	};
	const running = runItem(draft, data.ctx, {
		signal: controller.signal,
		persist: async () => {
			const record = ledger.records.get(draft.calls[1].recId!);
			if (record) record.state = 'running';
		}
	}).then(() => {
		finished = true;
	});
	await waiting;
	controller.abort();
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(finished).toBe(false);
	release();
	await running;
	expect(draft.calls.every((call) => !!call.recId)).toBe(true);
	expect(ledger.enqueues).toBe(3);
	expect(draft.log).toEqual([]);
});

test('canceling during design preserves its ledger record and starts no dependent request', async () => {
	const fixtureData = await fixture(),
		controller = new AbortController();
	const draft = newDraft(fixtureData.ctx, {
		name: 'Cancelable item',
		slot: 'torso_inner',
		prompt: fixtureData.item.prompt!,
		key: 'green',
		anims: ['walking'],
		dirs: ['south']
	});
	expect(draft.calls.length).toBeGreaterThan(1);
	ledger.output = async () => {
		controller.abort();
		return [fixtureData.dressed, fixtureData.dressed];
	};
	await runItem(draft, fixtureData.ctx, { signal: controller.signal });
	expect(ledger.enqueues).toBe(1);
	expect(ledger.requests.map((request) => request.path)).toEqual(['/edit-animation-v2']);
	expect(draft.calls[0].recId).toBeTruthy();
	expect(ledger.records.size).toBe(1);
});

async function retainedMaskedGrid(badMask?: 'gray' | 'alpha' | 'canvas') {
	const f = await fixture(),
		rig = f.ctx.rec.manifest.rig,
		animation = rig.animations[0];
	animation.cells = 2;
	animation.frames = animation.frames.slice(0, 2);
	animation.sources!.south!.keypoints = animation.sources!.south!.keypoints!.slice(0, 2);
	animation.sources!.south!.measured = animation.sources!.south!.measured!.slice(0, 2);
	const body = f.ctx.project.images.get(rig.rest!.south!.image)!;
	const base = padImg(body, 16),
		input = toChroma(base, 'green'),
		bits = new Uint8Array(64 * 64);
	const output = { ...input, data: new Uint8ClampedArray(input.data) };
	for (let y = 31; y < 36; y++)
		for (let x = 34; x < 44; x++) {
			bits[y * 64 + x] = 1;
			output.data.set([160, 160, 170, 255], (y * 64 + x) * 4);
		}
	// This real body pixel is a protected finger-shaped hole that closeGrip would otherwise refill.
	bits[33 * 64 + 35] = 0;
	output.data.set(input.data.subarray((33 * 64 + 35) * 4, (33 * 64 + 36) * 4), (33 * 64 + 35) * 4);
	// Connected provider repaint outside the saved permission, but inside today's broad wrist circle.
	paint(output, 32, 29, 2, 2, [120, 80, 40]);
	const grid = packGrid([input, input, input], [bits, bits, null]);
	const result = packGrid([output, output, input], [null, null, null]).image;
	// Unused tail cells are not target permissions and may have transparent pixels.
	for (let y = 0; y < 64; y++)
		for (let x = 192; x < 256; x++)
			grid.mask.data.fill(0, (y * 256 + x) * 4, (y * 256 + x + 1) * 4);
	if (badMask === 'gray') grid.mask.data.set([127, 127, 127, 255], (32 * 256 + 34) * 4);
	if (badMask === 'alpha') grid.mask.data.set([255, 255, 255, 0], (32 * 256 + 34) * 4);
	const put = async (image: Img) => {
		const bytes = await encodePngBytes(image),
			hash = await sha256(bytes);
		ledger.blobs.set(hash, new Blob([bytes as Uint8Array<ArrayBuffer>]));
		return hash;
	};
	const maskHash = await put(badMask === 'canvas' ? makeImg(128, 64) : grid.mask),
		resultHash = await put(result);
	const record: JobRec = {
		id: 'retained-mask',
		method: 'POST',
		endpoint: '/inpaint-v3',
		label: 'Saved grid',
		params: {
			inpainting_image: { size: { width: 256, height: 64 } },
			mask_image: { image: { type: 'base64', $blob: maskHash }, size: { width: 256, height: 64 } }
		},
		inputs: [maskHash],
		requestHash: 'retained-identity',
		state: 'done',
		attempts: 1,
		nextAt: 0,
		createdAt: 1,
		gens: 10,
		usd: 0,
		jobs: [
			{
				id: 'retained-remote',
				status: 'completed',
				done: true,
				results: [{ label: '0', sha: resultHash }]
			}
		]
	};
	const draft: Draft = {
		rigId: f.ctx.rec.id,
		spec: {
			id: 'masked',
			name: 'Masked sword',
			slot: 'main_hand',
			prompt: 'steel sword',
			key: 'green',
			method: 'skel',
			anims: ['walking'],
			dirs: ['south']
		},
		calls: [
			{
				kind: 'grid',
				cells: ['walking/south/0', 'walking/south/1'],
				seed: 7,
				recId: record.id,
				rerolls: 0,
				old: []
			}
		],
		log: []
	};
	ledger.records.set(record.id, record);
	const publish = () => {
		for (const cb of ledger.listeners) cb({ jobs: [...ledger.records.values()] });
	};
	publish();
	return { ...f, base, input, bits, maskHash, record, draft, put, publish };
}

test('restored inpaint uses its saved mask, retains allowed foreground, and cannot regrow protected body or finger pixels', async () => {
	const f = await retainedMaskedGrid(),
		result = await evaluateItem(f.draft, f.ctx);
	expect(result.g1.size).toBe(0);
	expect(result.cells).toHaveLength(2);
	for (const cell of result.cells) {
		expect(cell.stencil).toEqual(f.bits);
		expect(cell.offset.every((v) => v === 0)).toBe(true);
		expect(f.base.data[(32 * 64 + 34) * 4 + 3]).toBe(255);
		expect(cell.layer.data[(32 * 64 + 34) * 4 + 3]).toBe(255); // genuine foreground over the body
		for (const p of [29 * 64 + 32, 30 * 64 + 33, 33 * 64 + 35]) {
			expect(cell.mask[p]).toBe(0);
			expect(cell.layer.data.subarray(p * 4, p * 4 + 4)).toEqual(new Uint8ClampedArray(4));
			expect(cell.cut?.[p] ?? 0).toBe(0);
		}
		for (let p = 0; p < f.bits.length; p++) if (!f.bits[p]) expect(cell.mask[p]).toBe(0);
	}
	expect(ledger.enqueues).toBe(0); // reload evaluates retained artwork without sending anything
});

test.each([0, 2])(
	'a restored repair with %i output images requires review without making another request',
	async (count) => {
		const f = await retainedMaskedGrid(),
			job = f.record.jobs[0],
			output = job.results![0];
		job.results = Array.from({ length: count }, (_, index) => ({
			...output,
			label: String(index)
		}));
		f.publish();
		const result = await evaluateItem(f.draft, f.ctx);
		expect(result.g1.get(0)).toBe('G1 expected exactly one repair grid');
		expect(result.cells).toHaveLength(0);
		expect(ledger.enqueues).toBe(0);
	}
);

test('mutating returned extraction arrays cannot change the next evaluation of the same draft', async () => {
	const f = await retainedMaskedGrid(),
		first = await evaluateItem(f.draft, f.ctx);
	const expected = first.cells.map((cell) => ({
		layer: cell.layer.data.slice(),
		mask: cell.mask.slice(),
		stencil: cell.stencil!.slice()
	}));
	for (const cell of first.cells) {
		cell.layer.data.fill(0);
		cell.mask.fill(0);
		cell.stencil!.fill(1);
	}
	const next = await evaluateItem(f.draft, f.ctx);
	expect(next.g1.size).toBe(0);
	expect(next.cells).toHaveLength(2);
	for (const [i, cell] of next.cells.entries()) {
		expect(cell.layer.data).toEqual(expected[i].layer);
		expect(cell.mask).toEqual(expected[i].mask);
		expect(cell.stencil).toEqual(expected[i].stencil);
		expect(cell.stencil).not.toBe(first.cells[i].stencil);
	}
	expect(ledger.enqueues).toBe(0);
});

test('a changed valid saved mask invalidates cached extraction for the same draft and output record', async () => {
	const f = await retainedMaskedGrid(),
		first = await evaluateItem(f.draft, f.ctx);
	expect(first.cells[0].area).toBeGreaterThan(0);
	expect(first.cells[1].area).toBeGreaterThan(0);
	const mask = await decodePngBytes(
		new Uint8Array(await ledger.blobs.get(f.maskHash)!.arrayBuffer())
	);
	for (let y = 0; y < 64; y++)
		for (let x = 0; x < 64; x++) mask.data.set([0, 0, 0, 255], (y * mask.w + x) * 4);
	const hash = await f.put(mask),
		params = f.record.params as { mask_image: { image: { $blob: string } } };
	params.mask_image.image.$blob = hash;
	f.record.inputs = [hash];
	f.publish();
	const next = await evaluateItem(f.draft, f.ctx);
	expect(next.g1.size).toBe(0);
	expect(next.cells).toHaveLength(2);
	expect(next.cells[0].key).toBe(first.cells[0].key);
	expect(next.cells[0].area).toBe(0);
	expect(next.cells[0].stencil!.every((v) => v === 0)).toBe(true);
	expect(next.cells[0].layer.data.every((v) => v === 0)).toBe(true);
	expect(next.cells[1].stencil).toEqual(f.bits);
	expect(next.cells[1].mask).toEqual(first.cells[1].mask);
	expect(next.cells[1].layer.data).toEqual(first.cells[1].layer.data);
	expect(ledger.enqueues).toBe(0);
});

test('returned body cuts cannot mutate cached keyframe or posed cuts on reevaluation', async () => {
	const f = await singleStandingFixture(),
		rig = f.ctx.rec.manifest.rig;
	f.draft.spec.slot = 'head';
	const output = toChroma(f.ctx.project.images.get(rig.rest!.south!.image)!, 'green');
	paint(output, 14, 3, 4, 4, [130, 130, 140]);
	for (let y = 4; y < 7; y++) output.data.fill(0, (y * 32 + 13) * 4, (y * 32 + 14) * 4);
	ledger.output = async () => [output, output];
	const first = (await runItem(f.draft, f.ctx))!;
	expect(first.g1.size).toBe(0);
	expect(first.cells).toHaveLength(1);
	const cut = first.cells[0].cut!,
		expected = cut.slice();
	expect(cut.some(Boolean)).toBe(true);
	cut.fill(1);
	const next = await evaluateItem(f.draft, f.ctx);
	expect(next.cells[0].cut).toEqual(expected);
	expect(next.cells[0].cut).not.toBe(cut);
	expect(ledger.enqueues).toBe(1);
});

test.each(['identity', 'input', 'missing', 'hash', 'declared'] as const)(
	'unavailable or changed saved inpaint mask %s is a visible structural failure',
	async (mode) => {
		const f = await retainedMaskedGrid();
		const params = f.record.params as {
			mask_image: { image: { $blob?: string }; size: { width: number } };
		};
		if (mode === 'identity') delete params.mask_image.image.$blob;
		if (mode === 'input') f.record.inputs = [];
		if (mode === 'missing') ledger.blobs.delete(f.maskHash);
		if (mode === 'hash')
			ledger.blobs.set(
				f.maskHash,
				new Blob([(await encodePngBytes(makeImg(256, 64))) as Uint8Array<ArrayBuffer>])
			);
		if (mode === 'declared') params.mask_image.size.width = 128;
		const result = await evaluateItem(f.draft, f.ctx);
		expect(result.cells).toHaveLength(0);
		expect(result.g1.get(0)).toMatch(/G1.*(?:mask|layout)/);
		expect(result.preview).toBeNull();
		expect(ledger.enqueues).toBe(0);
	}
);

test.each(['gray', 'alpha', 'canvas'] as const)(
	'invalid saved target-mask %s cannot fall back to an unbounded extraction',
	async (mode) => {
		const f = await retainedMaskedGrid(mode),
			result = await evaluateItem(f.draft, f.ctx);
		expect(result.cells).toHaveLength(0);
		expect(result.g1.get(0)).toMatch(/G1.*(?:binary|canvas)/);
		expect(ledger.enqueues).toBe(0);
	}
);

test('raw skeleton outputs retain their existing one-pixel registration and have no inpaint stencil', async () => {
	const f = await retainedMaskedGrid(),
		shifted = makeImg(64, 64);
	for (let y = 0; y < 64; y++)
		for (let x = 0; x < 63; x++)
			shifted.data.set(
				f.input.data.subarray((y * 64 + x) * 4, (y * 64 + x + 1) * 4),
				(y * 64 + x + 1) * 4
			);
	const hash = await f.put(shifted);
	f.draft.calls[0].kind = 'pose';
	f.record.endpoint = '/animate-with-skeleton-v3';
	f.record.params = {};
	f.record.inputs = [];
	f.record.jobs[0].results = [0, 1, 2].map((i) => ({ label: String(i), sha: hash }));
	f.publish();
	const result = await evaluateItem(f.draft, f.ctx);
	expect(result.g1.size).toBe(0);
	expect(result.cells).toHaveLength(2);
	for (const cell of result.cells) {
		expect(cell.stencil).toBeUndefined();
		expect(cell.offset).toEqual([-1, -0]);
	}
});

test('a padded single-view edit retains only the first logical artwork and provenance', async () => {
	const f = await singleStandingFixture(),
		extra = structuredClone(f.dressed);
	paint(extra, 12, 13, 8, 8, [200, 40, 40]);
	ledger.output = async () => [f.dressed, extra];
	const result = await runItem(f.draft, f.ctx);
	expect(ledger.requests.map((r) => r.path)).toEqual(['/edit-animation-v2']);
	expect((ledger.requests[0].body as { frames: unknown[] }).frames).toHaveLength(2);
	expect(result!.g1.size).toBe(0);
	expect(result!.cells.map((c) => c.key)).toEqual(['walking/south/0']);
	const accepted = await acceptItem(f.draft, f.ctx, result!);
	expect(accepted.item.dressed!.south).toBe(await cellHash(f.dressed));
	expect(accepted.item.provenance[0].produced).toEqual(['rest/south/0']);
	expect(accepted.item.layers[0].cells!.walking!.south).toHaveLength(1);
});

test('tiny natural eye colors pass the real dress runner without a smudge reroll', async () => {
	const f = await singleStandingFixture();
	f.draft.spec.slot = 'face_acc';
	f.draft.spec.prompt = 'serious eyes and subtle eyebrows';
	const eyes = toChroma(
		f.ctx.project.images.get(f.ctx.rec.manifest.rig.rest!.south!.image)!,
		'green'
	);
	paint(eyes, 14, 6, 2, 2, [180, 90, 20]);
	paint(eyes, 14, 8, 2, 1, [40, 40, 40]);
	ledger.output = async () => [eyes, eyes];
	const result = await runItem(f.draft, f.ctx);
	expect(ledger.requests.map((r) => r.path)).toEqual(['/edit-animation-v2']);
	expect(result!.g1.size).toBe(0);
	expect(result!.cells).toHaveLength(1);
	expect(result!.cells[0].area).toBe(6);
	const saved = await acceptItem(f.draft, f.ctx, result!);
	expect(saved.item.designWarnings).toBeUndefined();
});

test('a single-view edit ignores its unused wrong-size padding frame', async () => {
	// Padding is never used, so its size no longer makes the requested frame unusable (it failed structurally before).
	const f = await singleStandingFixture();
	ledger.output = async () => [f.dressed, makeImg(16, 16)];
	const result = await runItem(f.draft, f.ctx);
	expect([...result!.g1.values()].some((reason) => reason.startsWith('G1 '))).toBe(false);
	expect(result!.cells).toHaveLength(1);
});

test.each(['one output', 'three outputs'] as const)(
	'a single-view edit with %s fails structurally and cannot be accepted',
	async (variant) => {
		const f = await singleStandingFixture();
		ledger.output = async () =>
			variant === 'one output' ? [f.dressed] : [f.dressed, f.dressed, f.dressed];
		const result = await runItem(f.draft, f.ctx);
		expect(ledger.requests.every((r) => r.path === '/edit-animation-v2')).toBe(true);
		expect([...result!.g1.values()].some((reason) => reason.startsWith('G1 '))).toBe(true);
		expect(result!.cells).toHaveLength(0);
		await expect(acceptItem(f.draft, f.ctx, result!)).rejects.toThrow(
			'missing or malformed frames'
		);
	}
);

async function standingFixture() {
	const f = await fixture(),
		rig = f.ctx.rec.manifest.rig,
		source = rig.animations[0].sources!.south!,
		points = rig.rest!.south!.keypoints,
		bodyHash = rig.rest!.south!.image;
	rig.directions = DIRECTIONS.map((id) => ({ id }));
	rig.rest = Object.fromEntries(
		DIRECTIONS.map((dir) => [dir, { image: bodyHash, keypoints: points }])
	);
	rig.animations[0].sources = Object.fromEntries(
		DIRECTIONS.map((dir) => [dir, structuredClone(source)])
	);
	f.ctx.rec.manifest.items[0].layers[0].cells!.walking = Object.fromEntries(
		DIRECTIONS.map((dir) => [dir, [bodyHash, bodyHash, bodyHash]])
	);
	f.ctx.rec.skeletons = Object.fromEntries(
		DIRECTIONS.flatMap((dir) =>
			[0, 1, 2].map((i) => [`walking/${dir}/${i}`, fromApi(points, rig.cell)])
		)
	);
	const good = structuredClone(f.dressed);
	paint(good, 12, 18, 8, 1, [220, 220, 220]);
	const absent = new Set(['north-east', 'north', 'north-west']),
		refs = DIRECTIONS.map((dir) => (absent.has(dir) ? f.dressed : good));
	ledger.project = structuredClone(f.ctx.rec);
	const draft = newDraft(f.ctx, {
		name: 'Waist outfit',
		slot: 'torso_inner',
		prompt: 'a black robe and white boots with a white sash around the waist',
		key: 'green',
		anims: ['walking'],
		dirs: [...DIRECTIONS]
	});
	return { ...f, draft, good, refs };
}

async function facingFixture(opposite = true, occluded = false) {
	const f = await fixture(),
		rig = f.ctx.rec.manifest.rig,
		front = structuredClone(f.dressed);
	paint(front, 14, 13, 4, 3, [220, 220, 210]);
	if (opposite) {
		rig.directions.push({ id: 'north' });
		rig.rest!.north = structuredClone(rig.rest!.south!);
		rig.animations[0].sources!.north = structuredClone(rig.animations[0].sources!.south!);
		f.ctx.rec.manifest.items[0].layers[0].cells!.walking!.north = [
			...f.ctx.rec.manifest.items[0].layers[0].cells!.walking!.south!
		];
	}
	if (occluded) {
		const hidden = rig.rest!.south!.keypoints.map((p) =>
			p.label === 'LEFT ELBOW'
				? { ...p, x: 16 / 32, y: 13 / 32 }
				: p.label === 'LEFT ARM'
					? { ...p, x: 16 / 32, y: 15 / 32 }
					: p
		);
		rig.animations[0].sources!.south!.keypoints = Array(3).fill(hidden);
		rig.animations[0].sources!.south!.measured = Array(3).fill(hidden);
	}
	ledger.project = structuredClone(f.ctx.rec);
	return { ...f, front };
}

test('footwear observations retain the first result and cost with no automatic reroll, key change or grid', async () => {
	const f = await fixture(),
		baseBefore = structuredClone(f.ctx.rec.manifest.items[0]);
	ledger.output = async (req) =>
		req.path === '/edit-animation-v2' ? [f.dressed, f.dressed] : Array(3).fill(f.missing);
	const draft = newDraft(f.ctx, {
		name: 'Review outfit',
		slot: 'torso_inner',
		prompt: f.item.prompt!,
		key: 'green',
		anims: ['walking'],
		dirs: ['south']
	});
	const result = await runItem(draft, f.ctx);
	expect(ledger.requests.map((r) => r.path)).toEqual([
		'/edit-animation-v2',
		'/animate-with-skeleton-v3'
	]);
	expect(result!.qa!.failCalls.size).toBe(0);
	expect(result!.qa!.qa).toMatchObject({ status: 'warn', footwearReviewFrames: 3 });
	expect(result!.qa!.warnings.some((w) => w.startsWith('G12 '))).toBe(true);
	expect(isClean(result!)).toBe(false);
	expect(draft.spec.key).toBe('green');
	expect(draft.calls.every((c) => !c.old.length && !c.rerolls)).toBe(true);
	expect(gensOf(draft)).toBe(12);
	const chosen = draft.calls[1].recId!,
		accepted = await acceptItem(draft, f.ctx, result!);
	expect(accepted.item.provenance.at(-1)!.jobId).toBe(`${chosen}-job`);
	expect(accepted.item.qa!.footwearReviewFrames).toBe(3);
	expect(ledger.project!.manifest.items[0]).toEqual(baseBefore);
	const count = ledger.enqueues;
	await runItem(JSON.parse(JSON.stringify(draft)), f.ctx);
	expect(ledger.enqueues).toBe(count);
});

function shopStanding(ctx: RigCtx, id = 'default') {
	const { rig } = ctx.rec.manifest;
	rig.animations.push({ id, cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] });
	ctx.rec.manifest.items[0].layers[0].cells![id] = { south: [rig.rest!.south!.image] };
}

test('packs the maximum variation sheet at each tier even when the source pose has no saved joints', async () => {
	const { ctx } = await fixture();
	expect(quoteItemVariants(ctx, 'torso_inner', 64)).toBeNull();
	shopStanding(ctx);
	delete ctx.rec.skeletons;
	for (const rest of Object.values(ctx.rec.manifest.rig.rest ?? {})) if (rest) rest.keypoints = [];
	for (const clip of ctx.rec.manifest.rig.animations) delete clip.sources;

	expect(quoteItemVariants(ctx, 'torso_inner', 64)).toMatchObject({
		layout: { w: 256, h: 256, cols: 8 },
		minimumTier: 1,
		gens: 10
	});
	const { request, plan } = await planItemVariants(
		ctx,
		{ name: 'Shirts', slot: 'torso_inner', prompt: 'linen shirts', count: 256 },
		29
	);
	expect(request.path).toBe('/inpaint-v3');
	expect(plan).toMatchObject({ layout: { w: 512, h: 512, cols: 16 }, minimumTier: 2, gens: 25 });
	const input = request.body as InpaintV3;
	const mask = await decodePngBytes(base64ToBytes(input.mask_image.image.base64));
	expect(mask.data.every((channel) => channel === 255)).toBe(true);
	expect(input.description).toContain('16-column, 16-row sprite grid');
	expect(quoteItemVariants(ctx, 'torso_inner', 257)).toBeNull();
});

test('Try on fits armor and pants to the mannequin at its original scale', async () => {
	const { ctx } = await fixture();
	shopStanding(ctx);
	for (const [slot, count, fit, model] of [
		['torso_inner', 64, 'Fit the garment to the existing shoulders and torso.', 'automatic'],
		['legs', 3, 'Fit the waistband to the existing hips.', 'automatic'],
		['head', 3, 'Center the design on the existing head', 'pro']
	] as const) {
		const { request } = await planItemVariants(
			ctx,
			{ name: 'Look', slot, prompt: 'steel armor', count, model },
			29
		);
		const { description } = request.body as InpaintV3 | EditAnimationV2;
		expect(description).toContain(fit);
		expect(description).toContain('original pixel scale');
		expect(description).not.toContain('Vary the cut, proportions');
	}
});

test('Try on dresses held slots, custom ones included, on the padded canvas with the wrist dot', async () => {
	const { ctx } = await fixture();
	shopStanding(ctx);
	const m = ctx.rec.manifest;
	m.slots.push({ ...requireSlot(m, 'main_hand'), id: 'custom_7', anchor: 'hand_l' });
	const plan = (slot: string) =>
		planItemVariants(
			ctx,
			{ name: 'Sword', slot, prompt: 'a steel sword', count: 3, model: 'pro' },
			29
		);
	for (const [slot, hand] of [
		['main_hand', 'right'],
		['custom_7', 'left']
	] as const) {
		const { request, plan: saved } = await plan(slot);
		const body = request.body as EditAnimationV2;
		expect(saved.pad).toBe(16);
		expect(body.frames[0].size).toEqual({ width: 64, height: 64 });
		expect(body.description).toContain(
			`character's ${hand} hand, the hand marked with a small red dot`
		);
		expect(await marked(request)).toBeGreaterThan(0);
		expect(itemVariantHandUnguided(ctx, slot)).toBe(false);
		expect(quoteItemVariants(ctx, slot, 3, false, 'pro-flash')).toBeNull();
		expect(itemVariantFlashReason(ctx, slot, false)).toBe('modelPicker.itemStanding.categoryLimit');
	}
	expect(itemVariantHandUnguided(ctx, 'torso_inner')).toBe(false);
	// The dot follows the requested joints the G8 grip review measures, not a measured pose that disagrees with them.
	const dotAt = async () => {
		const { request } = await plan('main_hand');
		const im = await decodePngBytes(
			base64ToBytes((request.body as EditAnimationV2).frames[0].image.base64)
		);
		return [...Array(im.w * im.h).keys()].filter((i) =>
			HAND_MARK.every((v, c) => im.data[i * 4 + c] === v)
		);
	};
	const requested = await dotAt();
	const standing = m.rig.animations.find(({ id }) => id === 'default')!,
		rest = m.rig.rest!.south!.keypoints;
	standing.sources = {
		south: {
			keypoints: [rest],
			measured: [rest.map((k) => (k.label === 'RIGHT ARM' ? { ...k, x: 1 - k.x } : k))]
		}
	} as typeof standing.sources;
	expect(await dotAt()).toEqual(requested);
	delete standing.sources;
	// Sheets lock the body outside the marked hand, so the arm cannot move away from the grip.
	const sheet = (
		await planItemVariants(
			ctx,
			{ name: 'Sword', slot: 'main_hand', prompt: 'a steel sword', count: 3 },
			29
		)
	).request.body as InpaintV3;
	const [art, mask] = await Promise.all(
		[sheet.inpainting_image, sheet.mask_image].map(({ image }) =>
			decodePngBytes(base64ToBytes(image.base64))
		)
	);
	const at = (im: Img, i: number) => im.data.subarray(i * 4, i * 4 + 4);
	const dots: number[] = [],
		body: number[] = [],
		empty: number[] = [];
	for (let i = 0; i < 64 * art.w; i++) {
		if (i % art.w >= 64) continue;
		if (HAND_MARK.every((v, c) => at(art, i)[c] === v)) dots.push(i);
		else if (at(art, i)[3]) body.push(i);
		else empty.push(i);
	}
	const near = (i: number) =>
		dots.some(
			(d) =>
				Math.hypot((d % art.w) - (i % art.w), Math.floor(d / art.w) - Math.floor(i / art.w)) <= 4
		);
	expect(dots.length).toBeGreaterThan(0);
	expect([...dots, ...empty].every((i) => at(mask, i)[0] === 255)).toBe(true);
	const locked = body.filter((i) => !near(i));
	expect(locked.length).toBeGreaterThan(0);
	expect(locked.every((i) => at(mask, i)[0] === 0)).toBe(true);
	// Without joints that place the wrist, the look keeps the hand wording alone and the form says so.
	for (const rest of Object.values(m.rig.rest ?? {})) if (rest) rest.keypoints = [];
	for (const clip of m.rig.animations) delete clip.sources;
	delete ctx.rec.skeletons;
	const { request } = await plan('main_hand');
	expect((request.body as EditAnimationV2).description).toContain(
		"held naturally in the character's right hand; exactly one held item"
	);
	expect(await marked(request)).toBe(0);
	expect(itemVariantHandUnguided(ctx, 'main_hand')).toBe(true);
});

test('a held look finishes with the wrist dot only when its design was dressed with one', async () => {
	const finishFor = async (denySouth: boolean) => {
		const f = await fixture();
		const { rig } = f.ctx.rec.manifest;
		rig.directions.push({ id: 'east' });
		rig.rest!.east = structuredClone(rig.rest!.south!);
		shopStanding(f.ctx);
		f.ctx.rec.manifest.items[0].layers[0].cells!.default.east = [rig.rest!.south!.image];
		if (denySouth)
			f.ctx.rec.bodyFitting = {
				guideDenials: [{ key: 'default/south/0' }]
			} as unknown as typeof f.ctx.rec.bodyFitting;
		const { plan, request } = await planItemVariants(
			f.ctx,
			{ name: 'Sword', slot: 'main_hand', prompt: 'a steel sword', count: 3, model: 'pro' },
			29
		);
		const dressed = padImg(f.dressed, plan.pad);
		ledger.output = async () => (request.body as EditAnimationV2).frames.map(() => dressed);
		const preview = await queue.enqueue(request, { label: 'Held preview' });
		preview.requestHash = plan.requestHash;
		const draft = await finishItemVariant(
			f.ctx,
			await draftItemVariant(f.ctx, plan, preview.id, 0, 'held')
		);
		let finish: Req | undefined;
		ledger.output = async (q) => {
			finish = q;
			throw new Error('stop before transport');
		};
		await runItem(draft, f.ctx).catch(() => undefined);
		return finish!.body as EditAnimationV2;
	};
	expect((await finishFor(false)).description).toContain('the hand marked with a small red dot');
	// A stale south guide left the design undotted, so the east view goes undotted with plain hand wording too.
	const unmarked = (await finishFor(true)).description;
	expect(unmarked).not.toContain('red dot');
	expect(unmarked).toContain('held naturally');
});

test('Try on keeps front-facing capes behind the mannequin without giving rear views front instructions', async () => {
	const { ctx } = await fixture();
	shopStanding(ctx);
	const planCape = async (model: 'automatic' | 'pro') => {
		const { request } = await planItemVariants(
			ctx,
			{ name: 'Cape', slot: 'back', prompt: 'red cape', count: 3, model },
			29
		);
		return (request.body as InpaintV3 | EditAnimationV2).description;
	};
	for (const model of ['pro', 'automatic'] as const) {
		expect(await planCape(model)).toContain('The gear hangs behind the torso and arms');
	}
	const rig = ctx.rec.manifest.rig;
	rig.directions = [{ id: 'north' }];
	const body = ctx.rec.manifest.items[0].layers[0];
	body.cells!.default!.north = body.cells!.default!.south;
	expect(await planCape('automatic')).not.toContain(
		'Keep the original front of the character visible'
	);
	rig.view = 'side';
	rig.directions = [{ id: 'east' }];
	body.cells!.default!.east = body.cells!.default!.south;
	rig.sideFacingAngle = 22.5;
	expect(await planCape('pro')).toContain('facing east with the slight turn toward the viewer');
	rig.sideFacingAngle = 45;
	expect(await planCape('pro')).toContain('facing south-east (front three-quarter view)');
	for (const model of ['pro', 'automatic'] as const)
		expect(await planCape(model)).toContain('The gear hangs behind the torso and arms');
});

test('Try on keeps intentionally wide gear, clipped cells and weak alignment evidence as returned', async () => {
	const { ctx, dressed } = await fixture();
	const base = ctx.project.images.get(ctx.rec.manifest.rig.baseHash)!;
	const wide = structuredClone(dressed);
	paint(wide, 5, 5, 20, 3, [225, 140, 20]);
	expect(registerTryOnFrame(base, wide, 'green')).toBe(wide);
	const againstSeam = translate(dressed, 2, -1);
	paint(againstSeam, 31, 12, 1, 1, [225, 140, 20]);
	expect(registerTryOnFrame(base, againstSeam, 'green')).toBe(againstSeam);
	const tooCovered = makeImg(32, 32);
	paint(tooCovered, 12, 9, 13, 17, [220, 80, 50]);
	paint(tooCovered, 16, 6, 3, 3, [10, 210, 10]);
	expect(registerTryOnFrame(base, tooCovered, 'green')).toBe(tooCovered);

	const rectangle = makeImg(32, 32);
	paint(rectangle, 10, 8, 10, 14, [170, 130, 90]);
	const occluded = makeImg(32, 32);
	paint(occluded, 11, 8, 10, 14, [220, 80, 50]);
	paint(occluded, 18, 8, 2, 14, [10, 210, 10]);
	expect(registerTryOnFrame(rectangle, occluded, 'green')).toBe(occluded);

	const atFloor = makeImg(32, 32);
	paint(atFloor, 12, 19, 8, 13, [10, 210, 10]);
	expect(registerTryOnFrame(atFloor, translate(atFloor, 0, -1), 'green')).toEqual(atFloor);
});

test('referenced looks price a protected source cell and publish only the selected dressed frame', async () => {
	const f = await fixture();
	shopStanding(f.ctx);
	ledger.project = structuredClone(f.ctx.rec);
	const concept = makeImg(8, 8);
	paint(concept, 0, 0, 8, 8, [225, 170, 20]);
	const input = {
		name: 'Robe',
		slot: 'torso_inner',
		prompt: f.item.prompt!,
		reference: { base64: bytesToBase64(await encodePngBytes(concept)), width: 8, height: 8 }
	};
	const decoded = (base64: string) => decodePngBytes(base64ToBytes(base64));
	const expectedReference = makeImg(32, 32);
	paint(expectedReference, 12, 12, 8, 8, [225, 170, 20]);
	expect(quoteItemVariants(f.ctx, input.slot, 63, true)).toMatchObject({
		layout: { w: 256, h: 256, cols: 8 },
		minimumTier: 1,
		gens: 10,
		referenceCell: true
	});
	expect(quoteItemVariants(f.ctx, input.slot, 64, true)).toBeNull();

	for (const [count, model] of [
		[3, 'pro'],
		[3, 'automatic'],
		[6, 'automatic']
	] as const) {
		const { plan, request } = await planItemVariants(f.ctx, { ...input, count, model }, 29);
		const quote = quoteItemVariants(f.ctx, input.slot, count, true, model)!;
		expect(plan).toMatchObject({
			endpoint: quote.endpoint,
			layout: quote.layout,
			gens: quote.gens,
			minimumTier: quote.minimumTier,
			referenceCell: true
		});
		expect(plan.spec.reference).toBeUndefined();
		if (model === 'pro') {
			const { frames, description } = request.body as EditAnimationV2;
			expect(frames).toHaveLength(count + 1);
			expect(description).toContain('Frame 1 shows the reference item only.');
			expect(description).toContain(`Frame ${count + 1}: `);
			expect(await decoded(frames[0].image.base64)).toEqual(expectedReference);
			ledger.output = async () => [
				expectedReference,
				...Array.from({ length: count }, (_, index) =>
					index === count - 1 ? translate(f.dressed, -2, 1) : f.missing
				)
			];
		} else {
			const { inpainting_image, mask_image } = request.body as InpaintV3;
			const cols = count === 3 ? 2 : 3;
			const total = cols * Math.ceil((count + 1) / cols);
			expect(plan.layout).toEqual({ cols, w: cols * 32, h: (total / cols) * 32 });
			const cells = cutGrid(await decoded(inpainting_image.image.base64), total, 32, 32, cols);
			expect(cells[0]).toEqual(expectedReference);
			const masks = cutGrid(await decoded(mask_image.image.base64), total, 32, 32, cols);
			expect(masks.map(({ data }) => data[(16 * 32 + 16) * 4])).toEqual(
				Array.from({ length: total }, (_, index) => (index > 0 && index <= count ? 255 : 0))
			);
			const grid = packGrid(
				Array.from({ length: total }, (_, index) =>
					index === 0
						? expectedReference
						: index === count
							? translate(f.dressed, -2, 1)
							: f.missing
				),
				Array<null>(total).fill(null),
				cols
			);
			ledger.output = async () => [grid.image];
		}
		const receipt = await queue.enqueue(request, { label: 'Referenced previews' });
		receipt.requestHash = plan.requestHash;
		const candidate = await draftItemVariant(
			f.ctx,
			plan,
			receipt.id,
			count - 1,
			`robe-${model}-${count}`
		);
		const draft = await finishItemVariant(f.ctx, candidate);
		const result = await evaluateItem(draft, f.ctx);
		const { item } = await acceptItem(draft, f.ctx, result);
		expect(item.dressed?.south).toBe(await cellHash(f.dressed));
	}
	expect(ledger.enqueues).toBe(3);
});

test('Shop uses published rectangular prices and defaults to the most drafts in the cheapest accessible band', async () => {
	for (const [w, h, gens] of [
		[288, 232, 10],
		[300, 224, 10],
		[316, 212, 10],
		[344, 192, 10],
		[384, 309, 15],
		[400, 298, 15],
		[421, 282, 15],
		[458, 256, 15],
		[432, 240, 15],
		[480, 270, 25]
	]) {
		expect(shopInpaintGens(w, h), `${w}×${h}`).toBe(gens);
		expect(shopInpaintGens(h, w), `${h}×${w}`).toBe(gens);
	}
	expect(shopInpaintGens(360, 168)).toBe(10);
	expect(shopInpaintGens(168, 360)).toBe(15);
	expect(shopInpaintGens(512, 64)).toBe(15);
	expect(shopInpaintGens(512, 128)).toBe(15);
	expect(shopInpaintGens(448, 256)).toBe(25);

	const { ctx } = await fixture();
	shopStanding(ctx);
	const { rig } = ctx.rec.manifest;
	const slot = 'torso_inner';
	const setCell = (w: number, h: number) => {
		rig.cell = { w, h };
		const body = makeImg(w, h);
		paint(body, 0, 0, 1, 1, [180, 130, 100]);
		ctx.project.images.set(rig.baseHash, body);
	};
	for (const [w, h, sheetWidth, sheetHeight] of [
		[96, 232, 288, 232],
		[232, 96, 232, 288]
	]) {
		setCell(w, h);
		expect(quoteItemVariants(ctx, slot, 3)).toMatchObject({
			layout: { w: sheetWidth, h: sheetHeight },
			gens: 10,
			minimumTier: 2
		});
	}
	for (const [side, tierOneCount, tierTwoCount] of [
		[64, 16, 16],
		[80, 9, 9],
		[92, 4, 6]
	]) {
		setCell(side, side);
		const counts = itemVariantCounts(ctx, slot);
		if (side === 64) expect(counts).toEqual([3, 6, 16, 25, 64]);
		const choices = counts.map((count) => {
			const { gens, minimumTier: tier } = quoteItemVariants(ctx, slot, count)!;
			return { count, gens, tier };
		});
		expect(defaultItemVariantCount(choices, 1), `${side} px on Tier 1`).toBe(tierOneCount);
		expect(defaultItemVariantCount(choices, 2), `${side} px on Tier 2`).toBe(tierTwoCount);
		expect(choices.find(({ count }) => count === tierTwoCount)?.gens).toBe(10);
	}
});

test('finishing one indexed variation preserves its selected pixels and buys only standing coverage', async () => {
	const f = await fixture();
	const manifest = f.ctx.rec.manifest,
		rig = manifest.rig,
		body = manifest.items[0].layers[0],
		hash = rig.rest!.south!.image;
	rig.directions.push({ id: 'east' }, { id: 'west', mirrorOf: 'east' });
	rig.rest!.east = { image: hash, keypoints: [] };
	for (const id of ['default', 'still-alias']) {
		shopStanding(f.ctx, id);
		body.cells![id]!.east = [hash];
	}
	const tintedRest = structuredClone(f.ctx.project.images.get(hash)!);
	paint(tintedRest, 13, 4, 1, 1, [170, 120, 90]);
	const tintedHash = await cellHash(tintedRest);
	f.ctx.project.images.set(tintedHash, tintedRest);
	body.cells!['still-alias'].south = [tintedHash];
	const alias = rig.animations.find(({ id }) => id === 'still-alias')!;
	alias.sources = {
		south: { ...rig.animations[0].sources!.south!, motion: 'imported-rest', reference: hash }
	};
	body.cells!.walking!.east = [hash, null, hash];
	body.cells!.walking!.west = [hash, hash, hash];
	ledger.project = structuredClone(f.ctx.rec);
	const { plan, request } = await planItemVariants(
		f.ctx,
		{ name: 'Variations', slot: 'torso_inner', prompt: f.item.prompt!, count: 3 },
		28
	);
	expect(request.path).toBe('/inpaint-v3');
	const input = request.body as InpaintV3;
	expect(input).toMatchObject({
		crop_to_mask: false,
		inpainting_image: { size: { width: 64, height: 64 } },
		mask_image: { size: { width: 64, height: 64 } }
	});
	expect(input.description).toMatch(/Top left: .+Top right: .+Bottom left:/);
	const mask = await decodePngBytes(base64ToBytes(input.mask_image.image.base64));
	const quadrants = cutGrid(mask, 4, 32, 32, 2);
	expect(quadrants.map((cell) => [cell.data[0], cell.data[(16 * 32 + 16) * 4]])).toEqual([
		[0, 255],
		[0, 255],
		[0, 255],
		[0, 0]
	]);
	expect(quoteItemVariants(f.ctx, 'torso_inner', 3)).toMatchObject({
		endpoint: '/inpaint-v3',
		layout: { w: 64, h: 64, cols: 2 },
		gens: 10,
		minimumTier: 1
	});
	expect(quoteItemVariants(f.ctx, 'main_hand', 3)).toMatchObject({ endpoint: '/inpaint-v3' });
	expect(plan).toMatchObject({
		endpoint: '/inpaint-v3',
		layout: { w: 64, h: 64, cols: 2 },
		cell: 'default/south/0',
		aliases: [
			{ from: 'default/south/0', to: 'still-alias/south/0' },
			{ from: 'default/east/0', to: 'still-alias/east/0' }
		],
		batches: [['default/east/0']],
		gens: 10,
		finishGens: 10
	});

	const grid = packGrid([f.missing, f.missing, f.dressed, f.missing], Array(4).fill(null), 2);
	ledger.output = async () => [translate(grid.image, 2, -1)];
	const receipt = await queue.enqueue(request, { label: 'Variation set' });
	receipt.requestHash = plan.requestHash;
	const first = await draftItemVariant(f.ctx, plan, receipt.id, 0, 'first'),
		selected = await draftItemVariant(f.ctx, plan, receipt.id, 2, 'selected');
	const area = (await evaluateItem(first, f.ctx)).cells[0].area;
	const preview = await evaluateItem(selected, f.ctx);
	const selection = preview.cells.find((cell) => cell.key === plan.cell)!;
	expect(selection.area).toBeGreaterThan(area);
	expect(selection.out).toEqual(f.dressed);
	const oldPlan = { ...plan };
	delete oldPlan.register;
	const old = await draftItemVariant(f.ctx, oldPlan, receipt.id, 2, 'old');
	expect((await evaluateItem(old, f.ctx)).cells[0].out).toEqual(translate(f.dressed, 2, -1));
	const archivedReceipt = { ...structuredClone(receipt), params: {}, inputs: [] };
	ledger.records.delete(receipt.id);
	for (const cb of ledger.listeners) cb({ jobs: [...ledger.records.values()] });
	const restored = await draftItemVariant(f.ctx, plan, receipt.id, 2, 'restored', archivedReceipt);
	expect((await evaluateItem(restored, f.ctx)).cells[0].out).toEqual(f.dressed);
	const beforeSetup = structuredClone(f.ctx.rec);
	const batch = {
		id: 'look',
		input: { name: 'Variations', slot: plan.spec.slot, prompt: plan.spec.prompt, count: 3 },
		plan,
		receiptId: receipt.id,
		savedSource: archivedReceipt,
		finishes: {},
		accepted: []
	};
	beforeSetup.itemVariations = {
		live: batch,
		archived: {
			...batch,
			id: 'archived',
			directionSource: {
				manifest: structuredClone(beforeSetup.manifest),
				skeletons: beforeSetup.skeletons
			}
		}
	};
	const afterSetup = structuredClone(beforeSetup);
	afterSetup.character = { id: 'new-registration', looks: '' };
	afterSetup.manifest.rig.template = 'mannequin';
	const changed = structuredClone(afterSetup);
	changed.manifest.rig.pivot.x++;
	(await prepareRigSetupLooks(beforeSetup, changed))(changed);
	expect(changed.itemVariations!.live.plan.version).toBe(plan.version);
	(await prepareRigSetupLooks(beforeSetup, afterSetup))(afterSetup);
	for (const updated of Object.values(afterSetup.itemVariations!)) {
		const rec = { ...afterSetup, ...updated.directionSource };
		const ctx = { rec, project: { ...f.ctx.project, manifest: rec.manifest } };
		await assertItemVariantPlan(rec, updated.plan);
		const recovered = await draftItemVariant(
			ctx,
			updated.plan,
			receipt.id,
			2,
			'recovered',
			updated.savedSource
		);
		expect((await evaluateItem(recovered, ctx)).cells[0].out).toEqual(f.dressed);
	}
	expect(ledger.enqueues).toBe(1);
	ledger.records.set(receipt.id, receipt);
	for (const cb of ledger.listeners) cb({ jobs: [...ledger.records.values()] });

	const full = await finishItemVariant(f.ctx, JSON.parse(JSON.stringify(selected)));
	full.activityScope = 'item-variation:selected';
	const admission = vi.fn((_callIndex: number) => ({
		projectId: full.rigId,
		admit: () => undefined
	}));
	ledger.output = async (req) =>
		(req.body as EditAnimationV2).frames.map(() => translate(f.missing, -2, 1));
	const enqueue = vi.spyOn(queue, 'enqueue');
	const result = (await runItem(full, f.ctx, { admission }))!;
	expect(admission.mock.calls).toEqual([[1]]);
	expect(enqueue).toHaveBeenCalledWith(
		expect.objectContaining({ path: '/edit-animation-v2' }),
		expect.objectContaining({
			tag: 'studio-item-variations',
			activityScope: 'item-variation:selected:1',
			projectAdmission: admission.mock.results[0].value
		})
	);
	enqueue.mockRestore();
	expect(ledger.enqueues).toBe(2);
	const [anchor] = (ledger.requests[1].body as EditAnimationV2).frames;
	expect((await decodePngBytes(base64ToBytes(anchor.image.base64))).data).toEqual(f.dressed.data);
	expect(result.cells.find((cell) => cell.key === plan.cell)?.layer.data).toEqual(
		selection.layer.data
	);
	expect(result.cells.find((cell) => cell.key === 'default/east/0')?.out).toEqual(f.missing);
	const { item } = await acceptItem(full, f.ctx, result);
	expect(item.dressed?.south).toBe(await cellHash(f.dressed));
	expect(item.coverage).toEqual([
		'default/south/0',
		'default/east/0',
		'still-alias/south/0',
		'still-alias/east/0'
	]);
	const cell = item.layers[0].cells!.default!.south![0];
	expect(cell).toBe(await cellHash(selection.layer));
	expect(item.layers[0].cells!['still-alias']!.south![0]).toBe(cell);
});

test('Try on makes several looks on one Pro Flash sheet or one Pro edit, never one look', async () => {
	const f = await fixture();
	shopStanding(f.ctx);
	ledger.project = structuredClone(f.ctx.rec);
	const slot = 'torso_inner';
	expect(itemVariantCounts(f.ctx, slot)).not.toContain(1);
	// Both models stop at the 9 looks live tests covered, even where the canvas or frame cap allows more.
	expect(itemVariantCounts(f.ctx, slot, false, 'pro-flash')).toEqual([3, 6, 9]);
	expect(itemVariantCounts(f.ctx, slot, false, 'pro')).toEqual([3, 6, 9]);
	expect(itemVariantCounts(f.ctx, slot, true, 'pro')).toEqual([3, 6, 8]);
	for (const model of ['automatic', 'pro-flash', 'pro'] as const)
		expect(quoteItemVariants(f.ctx, slot, 1, false, model)).toBeNull();
	expect(quoteItemVariants(f.ctx, slot, 9, false, 'pro-flash')).toMatchObject({
		layout: { w: 96, h: 96, cols: 3 },
		gens: 5
	});
	expect(quoteItemVariants(f.ctx, slot, 36, false, 'pro-flash')).toBeNull();
	expect(quoteItemVariants(f.ctx, slot, 16, false, 'pro')).toBeNull();
	expect(quoteItemVariants(f.ctx, slot, 3, true, 'pro-flash')).toBeNull();
	expect(itemVariantFlashReason(f.ctx, slot, true)).toBe('modelPicker.removePicture');

	const input = {
		name: 'Flash looks',
		slot,
		prompt: 'gray suit',
		count: 4,
		model: 'pro-flash' as const
	};
	expect(itemVariantCounts(f.ctx, slot, false, 'pro-flash')).not.toContain(4);
	await expect(planItemVariants(f.ctx, input, 28)).rejects.toThrow();
	const { plan, request } = await planItemVariants(f.ctx, { ...input, count: 6 }, 28);
	expect(plan).toMatchObject({
		endpoint: '/edit-image-pro-flash',
		layout: { w: 64, h: 96, cols: 2 },
		gens: 5,
		minimumTier: 1,
		count: 6
	});
	const body = request.body as { image: { base64: string }; description: string };
	expect(body).toMatchObject({ method: 'text', seed: 28, no_background: true });
	expect(body.description).toContain('Row 3, column 2: distinct finishing details.');
	const sheet = await decodePngBytes(base64ToBytes(body.image.base64));
	expect([sheet.w, sheet.h]).toEqual([64, 96]);
	const mannequin = cutGrid(sheet, 6, 32, 32, 2);
	expect(mannequin.every(({ data }) => data.join() === mannequin[0].data.join())).toBe(true);
	ledger.output = async () => [
		packGrid(
			Array.from({ length: 6 }, (_, index) => (index === 5 ? f.dressed : f.missing)),
			Array<null>(6).fill(null),
			2
		).image
	];
	const receipt = await queue.enqueue(request, { label: input.name });
	receipt.requestHash = plan.requestHash;
	const draft = await draftItemVariant(f.ctx, plan, receipt.id, 5, 'flash');
	const full = await finishItemVariant(f.ctx, draft);
	expect(full.calls).toHaveLength(1);
	const { item } = await acceptItem(full, f.ctx, await evaluateItem(full, f.ctx));
	expect(item.dressed?.south).toBe(await cellHash(f.dressed));

	// Pro returns one frame per look; a receipt with any other frame count is not a look.
	const pro = await planItemVariants(f.ctx, { ...input, count: 3, model: 'pro' }, 29);
	expect(pro.plan).toMatchObject({ endpoint: '/edit-animation-v2', layout: null, gens: 10 });
	const frames = (pro.request.body as EditAnimationV2).frames;
	expect(frames).toHaveLength(3);
	expect((pro.request.body as EditAnimationV2).description).toContain(
		'These are separate design options, not an animation'
	);
	// The longest request the form allows still fits PixelLab's 2,000-character description at the most looks.
	for (const model of ['pro', 'pro-flash'] as const) {
		const long = await planItemVariants(
			f.ctx,
			{ ...input, prompt: 'a'.repeat(600), count: 9, model },
			30
		);
		expect(
			(long.request.body as { description: string }).description.length,
			model
		).toBeLessThanOrEqual(2000);
	}
	ledger.output = async () => [f.missing, f.missing];
	const short = await queue.enqueue(pro.request, { label: 'Short' });
	short.requestHash = pro.plan.requestHash;
	await expect(draftItemVariant(f.ctx, pro.plan, short.id, 0, 'short')).rejects.toThrow();
});

test('older Shop previews can reuse a matching standing anchor and keep admitted finish receipts', async () => {
	const f = await fixture();
	shopStanding(f.ctx);
	const { rig } = f.ctx.rec.manifest;
	rig.directions.push({ id: 'east' });
	f.ctx.rec.manifest.items[0].layers[0].cells!.default!.east = [rig.baseHash];
	shopStanding(f.ctx, 'old-still');
	f.ctx.rec.manifest.items[0].layers[0].cells!['old-still'].east = [rig.baseHash];
	ledger.project = structuredClone(f.ctx.rec);
	const { plan, request } = await planItemVariants(
		f.ctx,
		{ name: 'Variations', slot: 'torso_inner', prompt: f.item.prompt!, count: 3, model: 'pro' },
		28
	);
	// A stored preview may have used a motion frame and originally requested every move.
	const legacy = {
		...plan,
		cell: 'walking/south/0' as const,
		spec: {
			...plan.spec,
			anims: ['walking', 'old-still', 'default'],
			standing: undefined,
			clipDirs: {
				...plan.spec.clipDirs,
				walking: ['south' as const],
				'old-still': ['east' as const]
			}
		}
	};
	ledger.output = async () => [f.dressed, f.dressed, f.dressed];
	const preview = await queue.enqueue(request, { label: 'Purchased preview' });
	preview.requestHash = legacy.requestHash;
	const draft = await draftItemVariant(f.ctx, legacy, preview.id, 0, 'legacy');
	const planned = await finishItemVariant(f.ctx, draft);
	expect(planned.calls.map(({ cells }) => cells)).toEqual([
		['walking/south/0'],
		['default/east/0']
	]);
	expect(planned.spec.anims).toEqual(['default']);

	ledger.output = async () => [f.dressed, f.dressed, f.dressed];
	const admitted = await queue.enqueue(
		{ ...request, body: { ...(request.body as EditAnimationV2), seed: 29 } },
		{ label: 'Admitted legacy finish' }
	);
	draft.calls.push(
		{
			kind: 'edit',
			cells: ['walking/south/1', 'old-still/east/0'],
			seed: 29,
			recId: admitted.id,
			old: [],
			rerolls: 0
		},
		{ kind: 'edit', cells: ['walking/south/2'], seed: 30, old: [], rerolls: 0 }
	);
	const resumed = await finishItemVariant(f.ctx, draft);
	expect(resumed.variation?.plan).toEqual(draft.variation?.plan);
	expect(resumed.calls[1]).toEqual(draft.calls[1]);
	const result = (await runItem(resumed, f.ctx))!;
	expect(ledger.enqueues).toBe(2);
	const { item } = await acceptItem(resumed, f.ctx, result);
	expect(item.coverage).toEqual(['default/south/0', 'default/east/0']);
	expect(item.provenance.map(({ jobId }) => jobId)).toEqual([
		`${preview.id}-job`,
		`${admitted.id}-job`
	]);
	expect(item.dressed?.south).toBe(await cellHash(f.dressed));
	// A fully admitted motion-only finish keeps its receipts without publishing if Standing is absent.
	rig.animations = rig.animations.filter(({ id }) => id !== 'default' && id !== 'old-still');
	expect(
		standingItemVariantFinish(f.ctx, { ...draft, calls: draft.calls.slice(0, 2) })
	).toBeUndefined();
});

test('an explicit pose reroll authorizes one additional batch and does not launch child retries', async () => {
	const f = await fixture();
	ledger.output = async (req) =>
		req.path === '/edit-animation-v2' ? [f.dressed, f.dressed] : Array(3).fill(f.missing);
	const draft = newDraft(f.ctx, {
		name: 'Manual retry',
		slot: 'torso_inner',
		prompt: f.item.prompt!,
		key: 'green',
		anims: ['walking'],
		dirs: ['south']
	});
	await runItem(draft, f.ctx);
	const original = draft.calls[1].recId,
		design = draft.calls[0].recId;
	rerollCall(draft, 1, 'player requested one paid attempt');
	const result = await runItem(draft, f.ctx);
	expect(ledger.requests.map((r) => r.path)).toEqual([
		'/edit-animation-v2',
		'/animate-with-skeleton-v3',
		'/animate-with-skeleton-v3'
	]);
	expect(draft.calls[0].recId).toBe(design);
	expect(draft.calls[1].old).toEqual([original]);
	expect(draft.calls[1].rerolls).toBe(1);
	expect(draft.calls[1].recId).not.toBe(original);
	expect(result!.qa!.qa.footwearReviewFrames).toBe(3);
	expect(isClean(result!)).toBe(false);
	expect(gensOf(draft)).toBe(14);
	expect(draft.spec.key).toBe('green');
	const count = ledger.enqueues;
	await runItem(JSON.parse(JSON.stringify(draft)), f.ctx);
	expect(ledger.enqueues).toBe(count);
});

test('body-preservation failures retain the first checked artwork without paying for an alternate', async () => {
	const f = await fixture(),
		damaged = structuredClone(f.dressed);
	for (let y = 4; y < 11; y++)
		for (let x = 13; x < 19; x++) damaged.data.fill(0, (y * 32 + x) * 4, (y * 32 + x) * 4 + 4);
	ledger.output = async (req) =>
		req.path === '/edit-animation-v2' ? [f.dressed, f.dressed] : Array(3).fill(damaged);
	const draft = newDraft(f.ctx, {
		name: 'Damaged art',
		slot: 'torso_inner',
		prompt: f.item.prompt!,
		key: 'green',
		anims: ['walking'],
		dirs: ['south']
	});
	const result = await runItem(draft, f.ctx);
	expect(ledger.requests.map((r) => r.path)).toEqual([
		'/edit-animation-v2',
		'/animate-with-skeleton-v3'
	]);
	expect([...result!.qa!.failCalls.values()].flat().some((w) => w.startsWith('G2 '))).toBe(true);
	expect(result!.qa!.qa.status).toBe('fail');
	expect(isClean(result!)).toBe(false);
	expect(gensOf(draft)).toBe(12);
	expect(draft.calls[1].old).toEqual([]);
});

test('lower garment loss is a hard observation rather than authorization for another paid call', async () => {
	const f = await fixture(),
		missing = structuredClone(f.dressed),
		body = toChroma(f.ctx.project.images.get(f.ctx.rec.manifest.rig.rest!.south!.image)!, 'green');
	for (let y = 23; y < 32; y++)
		for (let x = 0; x < 32; x++)
			missing.data.set(
				body.data.subarray((y * 32 + x) * 4, (y * 32 + x) * 4 + 4),
				(y * 32 + x) * 4
			);
	ledger.output = async (req) =>
		req.path === '/edit-animation-v2' ? [f.dressed, f.dressed] : Array(3).fill(missing);
	const draft = newDraft(f.ctx, {
		name: 'Missing pants',
		slot: 'torso_inner',
		prompt: f.item.prompt!,
		key: 'green',
		anims: ['walking'],
		dirs: ['south']
	});
	const result = await runItem(draft, f.ctx);
	expect(result!.qa!.qa.missingLowerFrames).toBe(3);
	expect([...result!.qa!.failCalls.values()].flat().some((w) => w.startsWith('G11 '))).toBe(true);
	expect(ledger.requests.map((r) => r.path)).toEqual([
		'/edit-animation-v2',
		'/animate-with-skeleton-v3'
	]);
	expect(draft.calls.every((c) => !c.rerolls && !c.old.length)).toBe(true);
});

test('a D1 standing palette defect is retained for review without a dress retry', async () => {
	const f = await singleStandingFixture(),
		smudged = structuredClone(f.dressed);
	const clothing = f.ctx.project.images.get(f.item.layers[0].cells!.default!.south![0]!)!;
	for (let p = 0; p < clothing.w * clothing.h; p++)
		if (clothing.data[p * 4 + 3]) smudged.data.set([190, 30, 45, 255], p * 4);
	paint(smudged, 12, 13, 6, 2, [90, 90, 90]);
	f.draft.spec.prompt = 'a scarlet tunic';
	ledger.output = async () => [smudged, smudged];
	const result = await runItem(f.draft, f.ctx);
	expect([...result!.g1.values()].some((w) => w.startsWith('D1 '))).toBe(true);
	expect(isClean(result!)).toBe(false);
	expect(ledger.requests.map((r) => r.path)).toEqual(['/edit-animation-v2']);
	expect(gensOf(f.draft)).toBe(10);
	expect(f.draft.calls[0].old).toEqual([]);
});

test('a G6 soft palette failure cannot spend another pose or fallback call', async () => {
	const f = await facingFixture(),
		drifted = structuredClone(f.dressed);
	paint(drifted, 12, 13, 8, 8, [190, 30, 45]);
	ledger.output = async (req) =>
		req.path === '/edit-animation-v2'
			? [f.dressed, f.dressed]
			: Array(3).fill(
					(req.body as { direction: string }).direction === 'north' ? drifted : f.dressed
				);
	const draft = newDraft(f.ctx, {
		name: 'Palette drift',
		slot: 'torso_inner',
		prompt: f.item.prompt!,
		key: 'green',
		anims: ['walking'],
		dirs: ['south', 'north']
	});
	const result = await runItem(draft, f.ctx);
	expect(result!.qa!.softCalls.has(2)).toBe(true);
	expect(result!.qa!.warnings.some((w) => w.startsWith('G6 '))).toBe(true);
	expect(isClean(result!)).toBe(false);
	expect(ledger.requests.map((r) => r.path)).toEqual([
		'/edit-animation-v2',
		'/animate-with-skeleton-v3',
		'/animate-with-skeleton-v3'
	]);
	expect(draft.calls.every((c) => !c.rerolls && !c.old.length)).toBe(true);
});

test('a standing chroma collision is flagged while the approved initial coverage keeps the same key', async () => {
	const f = await fixture(),
		collision = structuredClone(f.dressed),
		key = toChroma(f.ctx.project.images.get(f.ctx.rec.manifest.rig.rest!.south!.image)!, 'green');
	for (let y = 4; y < 25; y++)
		for (let x = 0; x < 4; x++)
			collision.data.set(
				key.data.subarray((10 * 32 + 16) * 4, (10 * 32 + 16) * 4 + 4),
				(y * 32 + x) * 4
			);
	ledger.output = async (req) =>
		req.path === '/edit-animation-v2' ? [collision, collision] : Array(3).fill(f.dressed);
	const draft = newDraft(f.ctx, {
		name: 'Collision',
		slot: 'torso_inner',
		prompt: f.item.prompt!,
		key: 'green',
		anims: ['walking'],
		dirs: ['south']
	});
	const result = await runItem(draft, f.ctx);
	expect([...result!.g1.values()].some((w) => w.includes('G3 keyframe'))).toBe(true);
	expect(ledger.requests.map((r) => r.path)).toEqual([
		'/edit-animation-v2',
		'/animate-with-skeleton-v3'
	]);
	expect(draft.spec.key).toBe('green');
	expect(draft.calls.every((c) => !c.old.length && !c.rerolls)).toBe(true);
	expect(result!.cells).toHaveLength(3);
	expect(isClean(result!)).toBe(false);
});

test.each(['missing frames', 'empty response', 'wrong canvas'] as const)(
	'malformed pose %s stops once and cannot be accepted or retried on reload',
	async (variant) => {
		const f = await fixture();
		ledger.output = async (req) =>
			req.path === '/edit-animation-v2'
				? [f.dressed, f.dressed]
				: variant === 'empty response'
					? []
					: variant === 'missing frames'
						? [f.dressed, f.dressed]
						: Array(3).fill(makeImg(16, 16));
		const draft = newDraft(f.ctx, {
			name: 'Malformed pose',
			slot: 'torso_inner',
			prompt: f.item.prompt!,
			key: 'green',
			anims: ['walking'],
			dirs: ['south']
		});
		const result = await runItem(draft, f.ctx);
		expect(ledger.requests.map((r) => r.path)).toEqual([
			'/edit-animation-v2',
			'/animate-with-skeleton-v3'
		]);
		expect([...result!.g1.values()].some((w) => w.startsWith('G1 '))).toBe(true);
		await expect(acceptItem(draft, f.ctx, result!)).rejects.toThrow('missing or malformed frames');
		const count = ledger.enqueues;
		await runItem(JSON.parse(JSON.stringify(draft)), f.ctx);
		expect(ledger.enqueues).toBe(count);
	}
);

test('missing durable draft records fail closed without any new submission', async () => {
	const f = await fixture(),
		draft = newDraft(f.ctx, {
			name: 'Missing history',
			slot: 'torso_inner',
			prompt: f.item.prompt!,
			key: 'green',
			anims: ['walking'],
			dirs: ['south']
		});
	draft.calls[0].recId = 'missing-paid-record';
	const result = await runItem(draft, f.ctx);
	expect(ledger.enqueues).toBe(0);
	expect(ledger.requests).toHaveLength(0);
	expect(result).toBeNull();
	expect(draft.log.join(' ')).toMatch(/record|history|unavailable|missing/i);
});

test('an unknown paid result never grants a fresh request or seed', async () => {
	const f = await fixture(),
		draft = newDraft(f.ctx, {
			name: 'Unknown outcome',
			slot: 'torso_inner',
			prompt: f.item.prompt!,
			key: 'green',
			anims: ['walking'],
			dirs: ['south']
		});
	draft.calls[0].recId = 'unknown-paid-record';
	ledger.records.set('unknown-paid-record', {
		id: 'unknown-paid-record',
		state: 'lost',
		jobs: [],
		error: 'outcome unknown'
	} as unknown as JobRec);
	for (const cb of ledger.listeners) cb({ jobs: [...ledger.records.values()] });
	const seed = draft.calls[0].seed;
	await runItem(draft, f.ctx);
	await runItem(JSON.parse(JSON.stringify(draft)), f.ctx);
	expect(ledger.enqueues).toBe(0);
	expect(draft.calls[0].seed).toBe(seed);
	expect(draft.calls[0].old).toEqual([]);
});

test('standing waist differences remain reviewable without a hidden standing repair or changed references', async () => {
	const f = await standingFixture(),
		base = structuredClone(f.ctx.rec.manifest.items[0]);
	ledger.output = async (req) => {
		if (req.path === '/edit-animation-v2') return f.refs;
		expect(req.path).toBe('/animate-with-skeleton-v3');
		const b = req.body as { first_frame: { base64: string }; direction: string };
		const first = await decodePngBytes(Buffer.from(b.first_frame.base64, 'base64'));
		expect(first.data).toEqual(
			f.refs[DIRECTIONS.indexOf(b.direction as (typeof DIRECTIONS)[number])].data
		);
		return Array(3).fill(first);
	};
	const result = await runItem(f.draft, f.ctx);
	expect(ledger.requests.map((r) => r.path)).toEqual([
		'/edit-animation-v2',
		...Array(8).fill('/animate-with-skeleton-v3')
	]);
	expect([...result!.g1.values()].join(';')).toContain('D2');
	expect(result!.cells).toHaveLength(24);
	expect(isClean(result!)).toBe(false);
	expect(gensOf(f.draft)).toBe(26);
	expect(new Set(draftQueueIds(f.draft)).size).toBe(9);
	const accepted = await acceptItem(f.draft, f.ctx, result!);
	expect(accepted.item.designWarnings!.some((w) => w.startsWith('D2 '))).toBe(true);
	for (const [i, dir] of DIRECTIONS.entries()) {
		const bytes = ledger.blobs.get(accepted.item.dressed![dir]!.slice(7))!;
		expect((await decodePngBytes(new Uint8Array(await bytes.arrayBuffer()))).data).toEqual(
			f.refs[i].data
		);
	}
	expect(ledger.project!.manifest.items[0]).toEqual(base);
	const count = ledger.enqueues;
	await runItem(JSON.parse(JSON.stringify(f.draft)), f.ctx);
	expect(ledger.enqueues).toBe(count);
});

test('a visible walking waistband omission stays flagged and incurs only its planned call', async () => {
	const f = await fixture(),
		good = structuredClone(f.dressed);
	paint(good, 12, 18, 8, 1, [220, 220, 220]);
	ledger.output = async (req) =>
		req.path === '/edit-animation-v2' ? [good, good] : Array(3).fill(f.dressed);
	const draft = newDraft(f.ctx, {
		name: 'Belted outfit',
		slot: 'torso_inner',
		prompt: 'a black robe and white boots with a white waistband',
		key: 'green',
		anims: ['walking'],
		dirs: ['south']
	});
	const result = await runItem(draft, f.ctx);
	expect(ledger.requests.map((r) => r.path)).toEqual([
		'/edit-animation-v2',
		'/animate-with-skeleton-v3'
	]);
	expect(result!.qa!.qa).toMatchObject({ status: 'warn', waistReviewFrames: 3 });
	expect(result!.qa!.qa.clips!['walking/south'].waistReviewFrames).toBe(3);
	expect(result!.qa!.warnings.some((w) => w.startsWith('G13 '))).toBe(true);
	const count = ledger.enqueues;
	await runItem(JSON.parse(JSON.stringify(draft)), f.ctx);
	expect(ledger.enqueues).toBe(count);
});

test.each(['occluded', 'no intent', 'no positive reference'] as const)(
	'%s waistband evidence neither diagnoses an omission nor spends extra',
	async (mode) => {
		const f = await fixture(),
			good = structuredClone(f.dressed);
		paint(good, 12, 18, 8, 1, [220, 220, 220]);
		if (mode === 'occluded') {
			const source = f.ctx.rec.manifest.rig.animations[0].sources!.south!;
			const hidden = f.ctx.rec.manifest.rig.rest!.south!.keypoints.map((p) =>
				p.label === 'LEFT ELBOW'
					? { ...p, x: 16 / 32, y: 16 / 32 }
					: p.label === 'LEFT ARM'
						? { ...p, x: 16 / 32, y: 20 / 32 }
						: p
			);
			source.keypoints = Array(3).fill(hidden);
			source.measured = Array(3).fill(hidden);
		}
		ledger.output = async (req) =>
			req.path === '/edit-animation-v2'
				? Array(2).fill(mode === 'no positive reference' ? f.dressed : good)
				: Array(3).fill(f.dressed);
		const draft = newDraft(f.ctx, {
			name: 'Outfit',
			slot: 'torso_inner',
			prompt:
				mode === 'no intent'
					? f.item.prompt!
					: 'a black robe and white boots with a white waistband',
			key: 'green',
			anims: ['walking'],
			dirs: ['south']
		});
		const result = await runItem(draft, f.ctx);
		expect(result!.qa!.warnings.some((w) => w.startsWith('G13 '))).toBe(false);
		expect(ledger.requests.map((r) => r.path)).toEqual([
			'/edit-animation-v2',
			'/animate-with-skeleton-v3'
		]);
	}
);

test('strong opposite-torso evidence stays visible without a paid alternate or automatic acceptance', async () => {
	const f = await facingFixture();
	ledger.output = async (req) =>
		req.path === '/edit-animation-v2' ? [f.front, f.dressed] : Array(3).fill(f.dressed);
	const draft = newDraft(f.ctx, {
		name: 'Facing trial',
		slot: 'torso_inner',
		prompt: f.item.prompt!,
		key: 'green',
		anims: ['walking'],
		dirs: ['south', 'north']
	});
	const result = await runItem(draft, f.ctx);
	expect(ledger.requests.map((r) => r.path)).toEqual([
		'/edit-animation-v2',
		'/animate-with-skeleton-v3',
		'/animate-with-skeleton-v3'
	]);
	expect(result!.qa!.qa).toMatchObject({ status: 'warn', facingReviewFrames: 3 });
	expect(result!.qa!.warnings.some((w) => w.startsWith('G14 '))).toBe(true);
	expect(isClean(result!)).toBe(false);
	const count = ledger.enqueues;
	await runItem(JSON.parse(JSON.stringify(draft)), f.ctx);
	expect(ledger.enqueues).toBe(count);
});

test.each(['symmetric references', 'opposite absent', 'occluded'] as const)(
	'%s cannot diagnose the opposite torso or trigger extra submissions',
	async (mode) => {
		const f = await facingFixture(mode !== 'opposite absent', mode === 'occluded');
		const refs =
			mode === 'opposite absent' || mode === 'symmetric references'
				? [f.front, f.front]
				: [f.front, f.dressed];
		ledger.output = async (req) =>
			req.path === '/edit-animation-v2'
				? refs
				: Array(3).fill(
						(req.body as { direction: string }).direction === 'north' &&
							mode === 'symmetric references'
							? f.front
							: f.dressed
					);
		const draft = newDraft(f.ctx, {
			name: 'Uncertain facing',
			slot: 'torso_inner',
			prompt: f.item.prompt!,
			key: 'green',
			anims: ['walking'],
			dirs: mode === 'opposite absent' ? ['south'] : ['south', 'north']
		});
		const result = await runItem(draft, f.ctx);
		expect(result!.qa!.warnings.some((w) => w.startsWith('G14 '))).toBe(false);
		expect(ledger.requests.filter((r) => r.path === '/animate-with-skeleton-v3')).toHaveLength(
			mode === 'opposite absent' ? 1 : 2
		);
		expect(ledger.requests.filter((r) => r.path === '/inpaint-v3')).toHaveLength(0);
	}
);

test('posing accepted equipment submits one batch, preserves its warnings and source provenance', async () => {
	const f = await fixture(),
		base = structuredClone(f.ctx.rec.manifest.items[0]);
	ledger.output = async () => Array(3).fill(f.missing);
	const qa = await poseItemClip(f.ctx, f.item, 'walking');
	expect(ledger.requests.map((r) => r.path)).toEqual(['/animate-with-skeleton-v3']);
	expect(qa.qa).toMatchObject({ status: 'warn', footwearReviewFrames: 3 });
	const saved = ledger.project!.manifest.items.find((i) => i.id === f.item.id)!;
	expect(saved.provenance.at(-1)!.jobId).toBe([...ledger.records.values()][0].jobs[0].id);
	expect(saved.qa!.footwearReviewFrames).toBe(3);
	expect(ledger.project!.manifest.items[0]).toEqual(base);
	const count = ledger.requests.length;
	await poseItemClip(
		{ rec: ledger.project!, project: { ...f.ctx.project, manifest: ledger.project!.manifest } },
		saved,
		'walking'
	);
	expect(ledger.requests).toHaveLength(count);
});

test('a direction that fails does not discard the finished ones, and retrying requests only the missing view', async () => {
	const f = await facingFixture();
	f.item.dressed!.north = f.item.dressed!.south;
	ledger.project = structuredClone(f.ctx.rec);
	ledger.output = async (req) =>
		(req.body as { direction: string }).direction === 'north'
			? [f.dressed]
			: Array(3).fill(f.missing);
	await expect(poseItemClip(f.ctx, f.item, 'walking')).rejects.toThrow(
		/malformed.*The finished views were saved\.$/
	);
	expect(ledger.requests).toHaveLength(2);
	let saved = ledger.project!.manifest.items.find((i) => i.id === f.item.id)!;
	expect(saved.layers[0].cells!.walking!.south).toHaveLength(3);
	expect(saved.layers[0].cells!.walking!.north).toBeUndefined();
	// Try again skips complete directions (addMove), so only north is requested
	ledger.output = async () => Array(3).fill(f.missing);
	await poseItemClip(
		{ rec: ledger.project!, project: { ...f.ctx.project, manifest: ledger.project!.manifest } },
		saved,
		'walking',
		() => {},
		99,
		['north']
	);
	expect(ledger.requests).toHaveLength(3);
	saved = ledger.project!.manifest.items.find((i) => i.id === f.item.id)!;
	expect(saved.layers[0].cells!.walking!.north).toHaveLength(3);
	expect(saved.layers[0].cells!.walking!.south).toHaveLength(3);
});

test('a failed direction plus a save conflict keeps the conflict first, so free recovery stays offered', async () => {
	const { ITEM_MOVE_SAVE_CONFLICT } = await import('../../src/lib/items/run.ts');
	const f = await facingFixture();
	f.item.dressed!.north = f.item.dressed!.south;
	ledger.project = structuredClone(f.ctx.rec);
	ledger.output = async (req) =>
		(req.body as { direction: string }).direction === 'north'
			? [f.dressed]
			: Array(3).fill(f.missing);
	ledger.project!.manifest.rig.pivot = { x: 15, y: 31 }; // another tab changed the rig while the move generated
	const error = await poseItemClip(f.ctx, f.item, 'walking').catch((e: Error) => e);
	expect((error as Error).message.startsWith(ITEM_MOVE_SAVE_CONFLICT)).toBe(true);
	expect((error as Error).message).toMatch(/malformed/);
	// the translated stop keeps both: the conflict's code (free recovery routes on it) and the other view's reason
	const translation = (error as LocalizedError).translation;
	expect(translation.key).toBe('itemRoute.errors.itemMoveSaveConflictAlso');
	expect((translation.vars as { reason?: unknown } | undefined)?.reason).toBeTruthy();
});

test('saved frames reattach completed pose requests without sending one, and refuse when none match', async () => {
	const f = await fixture(),
		before = structuredClone(ledger.project);
	ledger.output = async () => Array(3).fill(f.missing);
	await poseItemClip(f.ctx, f.item, 'walking', () => {}, 77);
	const sent = ledger.enqueues,
		requests = ledger.requests.length;
	// a save conflict left the project as it was; the same seed reattaches the finished job
	ledger.project = structuredClone(before);
	const qa = await poseItemClip(f.ctx, f.item, 'walking', () => {}, 77, undefined, undefined, true);
	expect(ledger.enqueues).toBe(sent);
	expect(ledger.requests).toHaveLength(requests);
	expect(qa.qa.footwearReviewFrames).toBe(3);
	expect(
		ledger.project!.manifest.items.find((i) => i.id === f.item.id)!.layers[0].cells!.walking!.south
	).toHaveLength(3);
	// another seed has no finished job: nothing is sent and the artwork is kept
	ledger.project = structuredClone(before);
	await expect(
		poseItemClip(f.ctx, f.item, 'walking', () => {}, 78, undefined, undefined, true)
	).rejects.toThrow(SAVED_FRAMES_UNAVAILABLE);
	expect(ledger.enqueues).toBe(sent);
	expect(ledger.project).toEqual(before);
});

test('a long accepted-item move makes one request for each planned batch and keeps each source identity', async () => {
	const f = await longMoveFixture();
	ledger.output = async (req) =>
		Array((req.body as { keypoints: unknown[] }).keypoints.length).fill(f.missing);
	const qa = await poseItemClip(f.ctx, f.item, 'walking');
	expect(ledger.requests.map((r) => r.path)).toEqual([
		'/animate-with-skeleton-v3',
		'/animate-with-skeleton-v3'
	]);
	expect(ledger.requests.map((r) => (r.body as { keypoints: unknown[] }).keypoints.length)).toEqual(
		[9, 9]
	);
	expect(qa.qa.footwearReviewFrames).toBe(18);
	expect(qa.qa.rerolls).toBe(0);
	const saved = ledger.project!.manifest.items.find((i) => i.id === f.item.id)!;
	expect(saved.provenance.map((p) => p.produced.length)).toEqual([9, 9]);
	for (let i = 0; i < 18; i++) {
		const source = saved.qa!.cells[`walking/south/${i}`].provenance;
		expect(saved.provenance[source!].jobId).toBe(
			[...ledger.records.values()][i < 9 ? 0 : 1].jobs[0].id
		);
	}
});

test('Fit again quotes both long batches and resumes only its own unfinished batches', async () => {
	const f = await longMoveFixture();
	ledger.output = async (req) =>
		Array((req.body as { keypoints: unknown[] }).keypoints.length).fill(f.missing);
	await poseItemClip(f.ctx, f.item, 'walking');
	const rec = structuredClone(ledger.project!);
	const refit: MoveSpec = {
		id: 'walking',
		frames: 18,
		items: [f.item.id],
		dirs: ['south'],
		itemsOnly: true,
		fitItem: true,
		replaceItemFrames: true,
		seed: 57
	};
	const quoted = itemMoveOffer(rec.manifest, [refit]);
	expect(quoted.gens).toBe(6);
	expect(
		movePlan(rec, refit).filter((call) => call.path === '/animate-with-skeleton-v3')
	).toHaveLength(2);

	const [approved] = quoted.specs;
	let replacementCalls = 0;
	ledger.output = async (req) =>
		++replacementCalls === 2
			? []
			: Array((req.body as { keypoints: unknown[] }).keypoints.length).fill(f.missing);
	const saveReview = vi.fn(async () => {});
	await expect(addMove(rec.id, approved, undefined, saveReview)).rejects.toThrow(
		/finished frames/i
	);
	expect(saveReview).toHaveBeenCalledOnce();
	expect(approved.itemPoseApproval?.batches).toHaveLength(2);
	expect(ledger.requests).toHaveLength(4);
	const partlyReplaced = ledger.project!;
	expect(itemMoveReviewMatches(partlyReplaced.manifest, approved)).toBe(true);
	expect(
		movePlan(partlyReplaced, approved).filter((call) => call.path === '/animate-with-skeleton-v3')
	).toHaveLength(1);
});

test.each(['malformed', 'lost'] as const)(
	'a long move keeps only the completed batch after a %s outcome and reload',
	async (failure) => {
		const f = await longMoveFixture();
		// The last frame had current artwork from an earlier edit.
		const previousRow = Array<`sha256:${string}` | null>(18).fill(null);
		previousRow[17] = f.item.layers[0].cells!.default.south![0];
		f.item.layers[0].cells!.walking = { south: previousRow };
		f.item.coverage = ['walking/south/17'];
		ledger.project = structuredClone(f.ctx.rec);
		const old = ledger.project.manifest.items.find((i) => i.id === f.item.id)!;
		const before = structuredClone(old.layers[0].cells?.walking?.south ?? []);
		let calls = 0;
		// A response without usable frames may be charged, as may a request with an unknown outcome.
		ledger.output = async (req) =>
			++calls === 2
				? failure === 'lost'
					? 'lost'
					: []
				: Array((req.body as { keypoints: unknown[] }).keypoints.length).fill(f.missing);
		const stopped = poseItemClip(f.ctx, f.item, 'walking', () => {}, 76);
		await expect(stopped).rejects.toMatchObject({
			savedDirs: [],
			savedFrames: [{ dir: 'south', frames: Array.from({ length: 9 }, (_, i) => i) }],
			reason: {
				translation: {
					key:
						failure === 'lost'
							? 'itemRoute.errors.requestLost'
							: 'itemRoute.errors.poseFramesMalformed'
				}
			}
		});
		expect(ledger.requests).toHaveLength(2);
		const saved = ledger.project!.manifest.items.find((i) => i.id === f.item.id)!;
		const row = saved.layers[0].cells!.walking!.south!;
		expect(row).toHaveLength(18);
		expect(saved.provenance.at(-1)?.produced).toHaveLength(9);
		expect(
			Array.from({ length: 18 }, (_, i) => !!saved.coverage?.includes(`walking/south/${i}`))
		).toEqual(
			Array.from({ length: 18 }, (_, i) => i < 9 || !!old.coverage?.includes(`walking/south/${i}`))
		);
		expect(row.slice(9)).toEqual(before.length ? before.slice(9) : Array(9).fill(null));

		// A newly approved seed after reload should buy only the unfinished batch.
		const reloaded = structuredClone(ledger.project!);
		const accepted = reloaded.manifest.items.find((item) => item.id === saved.id)!;
		accepted.qa = acceptQa(accepted.qa!);
		ledger.project = structuredClone(reloaded);
		const retry: MoveSpec = {
			id: 'walking',
			frames: 18,
			items: [saved.id],
			itemsOnly: true,
			seed: 77
		};
		const stale = { ...retry, frames: 8 };
		expect(itemMoveOffer(reloaded.manifest, [stale]).gens).toBeNull();
		expect(() => moveEstimate(reloaded.manifest, stale)).toThrow(/frame count/i);
		expect(() => moveMinimumTier(reloaded.manifest, stale)).toThrow(/frame count/i);
		expect(movePlan(reloaded, stale)).toEqual([]);
		await expect(addMove(reloaded.id, stale)).rejects.toThrow(/frame count/i);
		expect(ledger.requests).toHaveLength(2);

		const dangling = structuredClone(reloaded);
		const danglingItem = dangling.manifest.items.find((item) => item.id === saved.id)!;
		danglingItem.qa!.cells['walking/south/4'].provenance = danglingItem.provenance.length;
		expect(itemMoveOffer(dangling.manifest, [retry]).gens).toBeNull();
		expect(movePlan(dangling, retry)).toEqual([]);
		expect(() => moveMinimumTier(dangling.manifest, retry)).toThrow(/saved batch/i);
		await expect(
			poseItemClip({ ...f.ctx, rec: dangling }, danglingItem, 'walking')
		).rejects.toThrow(/saved batch/i);
		expect(ledger.requests).toHaveLength(2);

		const legacy = structuredClone(reloaded);
		delete legacy.manifest.items.find((item) => item.id === saved.id)!.provenance[0].itemPoseInputs;
		expect(itemMoveOffer(legacy.manifest, [retry]).gens).toBeNull();
		expect(movePlan(legacy, retry)).toEqual([]);
		const ctx = { ...f.ctx, rec: legacy, project: { ...f.ctx.project, manifest: legacy.manifest } };
		await expect(
			poseItemClip(
				ctx,
				legacy.manifest.items.find((item) => item.id === saved.id)!,
				'walking'
			)
		).rejects.toThrow(/saved batch/i);
		expect(ledger.requests).toHaveLength(2);

		const unrelated = structuredClone(reloaded.manifest);
		unrelated.rig.animations.push({
			id: 'wave',
			cells: 1,
			loop: false,
			frames: [{ cell: 0, ms: 80 }]
		});
		unrelated.rig.baseHash = 'sha256:another-move';
		for (const item of unrelated.items) item.baseHash = unrelated.rig.baseHash;
		expect(moveEstimate(unrelated, retry).items).toBe(3);
		const fit = (seed: number, savedOnly = false) =>
			poseItemClip(
				{ ...f.ctx, rec: reloaded, project: { ...f.ctx.project, manifest: reloaded.manifest } },
				reloaded.manifest.items.find((i) => i.id === saved.id)!,
				'walking',
				() => {},
				seed,
				undefined,
				undefined,
				savedOnly
			);
		await expect(fit(76)).rejects.toThrow();
		await expect(fit(76, true)).rejects.toThrow();
		expect(ledger.requests).toHaveLength(2);
		expect(ledger.project).toEqual(reloaded);

		expect(moveEstimate(reloaded.manifest, retry).items).toBe(3);
		expect(movePlan(reloaded, retry).filter((call) => call.method === 'POST')).toMatchObject([
			{ path: '/animate-with-skeleton-v3', label: expect.stringContaining('10–18'), generations: 3 }
		]);
		expect(itemMoveReviewMatches(reloaded.manifest, retry)).toBe(false);
		await expect(addMove(reloaded.id, retry)).rejects.toMatchObject({
			translation: { key: 'create.errors.characterItemPriceChanged' }
		});
		expect(ledger.requests).toHaveLength(2);
		const reviewed = reviewItemMove(reloaded.manifest, retry);
		expect(itemMoveReviewMatches(reloaded.manifest, reviewed)).toBe(true);

		// An explicit retry can also be lost. Store its exact consent before its first request.
		ledger.output = async () => 'lost';
		const saveApproval = vi.fn(async () => {
			expect(ledger.requests).toHaveLength(2);
			expect(reviewed.itemPoseApproval?.batches).toHaveLength(1);
			expect(reviewed.itemReview).toBeUndefined();
		});
		await expect(addMove(reloaded.id, reviewed, undefined, saveApproval)).rejects.toMatchObject({
			translation: { key: 'itemRoute.errors.requestLost' }
		});
		expect(saveApproval).toHaveBeenCalledOnce();
		const approved = structuredClone(reviewed);
		expect(itemMoveReviewMatches(reloaded.manifest, approved)).toBe(true);
		expect(itemMoveReviewMatches(unrelated, approved)).toBe(true);
		expect(itemMoveReviewMatches(reloaded.manifest, { ...approved, seed: 78 })).toBe(false);
		expect(itemMoveReviewMatches(reloaded.manifest, { ...approved, itemMethod: 'anchor' })).toBe(
			false
		);
		const changed = structuredClone(reloaded.manifest);
		changed.items[0].layers[0].cells!.walking!.south![0] = 'sha256:changed';
		expect(itemMoveReviewMatches(changed, approved)).toBe(false);
		expect(moveEstimate(changed, retry).items).toBe(6);
		const changedRoute = structuredClone(reloaded.manifest);
		changedRoute.items.find((item) => item.id === saved.id)!.route = 'ea2-anchor';
		expect(itemMoveReviewMatches(changedRoute, approved)).toBe(false);

		// Replaying it stays free, and the next reviewed attempt still preserves the first batch.
		await expect(addMove(reloaded.id, approved)).rejects.toMatchObject({
			translation: { key: 'itemRoute.errors.requestLost' }
		});
		expect(ledger.requests).toHaveLength(3);
		expect(ledger.project).toEqual(reloaded);
		expect(moveEstimate(reloaded.manifest, retry).items).toBe(3);
		ledger.output = async (req) =>
			Array((req.body as { keypoints: unknown[] }).keypoints.length).fill(f.dressed);
		const next = reviewItemMove(reloaded.manifest, { ...retry, seed: 78 });
		await addMove(reloaded.id, next);
		expect(ledger.requests).toHaveLength(4);
		const finished = ledger.project!.manifest.items.find((i) => i.id === saved.id)!;
		expect(finished.qa?.clips['walking/south']).toMatchObject({
			status: 'accepted',
			footwearReviewFrames: 9
		});
		expect(clipAppearanceFindings(finished.qa!.clips['walking/south'])).toContain('G12');
		expect(finished.layers[0].cells!.walking!.south!.slice(0, 9)).toEqual(row.slice(0, 9));
		expect(finished.provenance.map((p) => p.jobId)).toEqual([
			saved.provenance[0].jobId,
			[...ledger.records.values()][3].jobs[0].id
		]);
		expect(itemMoveReviewMatches(ledger.project!.manifest, next)).toBe(true);
		expect(moveEstimate(ledger.project!.manifest, retry).items).toBe(0);
	}
);

test.each([false, true])(
	'continuation checks held shape across retained and new batches (area change: %s)',
	async (areaChanged) => {
		const f = await longMoveFixture();
		f.item.slot = 'main_hand';
		f.item.layers = [
			{ ...f.item.layers[0], id: 'fg', z: 150 },
			{ id: 'bg', role: 'bg', z: 1 }
		];
		const body = f.ctx.project.images.get(f.rig.rest!.south!.image)!,
			first = toChroma(body, 'green'),
			second = toChroma(body, 'green');
		paint(first, 22, 20, 8, 2, [220, 220, 210]);
		paint(second, 22, areaChanged ? 5 : 14, 2, areaChanged ? 17 : 8, [220, 220, 210]);
		ledger.project = structuredClone(f.ctx.rec);
		let called = 0;
		ledger.output = async () => (++called === 1 ? Array(9).fill(first) : []);
		await expect(poseItemClip(f.ctx, f.item, 'walking', undefined, 1)).rejects.toMatchObject({
			savedFrames: [{ dir: 'south', frames: Array.from({ length: 9 }, (_, i) => i) }]
		});
		const current = await loadProject(f.ctx.rec.id);
		const old = current.rec.manifest.items.find((item) => item.id === f.item.id)!;
		expect(old.qa!.clips['walking/south'].maxAreaCV).toBe(0);

		ledger.output = async () => Array(9).fill(second);
		const continued = await poseItemClip(current, old, 'walking', undefined, 2);
		const findings = [...continued.failCalls.values()].flat();
		expect(findings).toEqual(
			expect.arrayContaining([expect.stringMatching(/^G9 walking\/south:/)])
		);
		expect(findings.some((finding) => finding.startsWith('G5 walking/south:'))).toBe(areaChanged);
		expect(ledger.requests).toHaveLength(3);
		const saved = ledger.project!.manifest.items.find((item) => item.id === f.item.id)!;
		const summary = saved.qa!.clips['walking/south'];
		expect(summary.status).toBe('fail');
		expect(clipAppearanceFindings(summary).includes('G5')).toBe(areaChanged);
		for (const [index, layer] of old.layers.entries())
			expect(saved.layers[index].cells!.walking!.south!.slice(0, 9)).toEqual(
				layer.cells!.walking!.south!.slice(0, 9)
			);
		for (const key of old.coverage!) expect(saved.qa!.cells[key]).toEqual(old.qa!.cells[key]);
		expect(saved.provenance[0]).toEqual(old.provenance[0]);
	}
);

test('long frozen-grid fitting builds its mask from the measured joints in the approved move', async () => {
	const f = await longMoveFixture(true),
		cells = Array.from({ length: 9 }, (_, i) => `walking/south/${i}`),
		canonical = await gridRepairRequest(f.ctx, f.item, 'walking', 'south', 1, cells);
	// The older record-level cache claims a very different garment position on every frozen frame.
	for (const cell of cells)
		for (const point of Object.values(f.ctx.rec.skeletons![cell])) point.y += 8;
	const stale = await gridRepairRequest(f.ctx, f.item, 'walking', 'south', 1, cells);
	const mask = (req: Req) => (req.body as { mask_image: unknown }).mask_image;
	expect(mask(stale)).not.toEqual(mask(canonical));
	ledger.project = structuredClone(f.ctx.rec);
	ledger.output = async (req) => {
		if (req.path !== '/inpaint-v3') return [];
		const { size } = (req.body as { inpainting_image: { size: { width: number } } })
			.inpainting_image;
		const frames = Array<Img>(10).fill(f.dressed);
		return [
			packGrid(
				frames,
				frames.map(() => null),
				size.width / f.rig.cell.w
			).image
		];
	};
	const spec: MoveSpec = {
		id: 'walking',
		frames: 18,
		items: [f.item.id],
		itemsOnly: true,
		seed: 81
	};
	const reviewed = reviewItemMove(f.ctx.rec.manifest, spec);
	expect(movePlan(f.ctx.rec, reviewed).filter(({ method }) => method === 'POST')).toMatchObject([
		{ path: '/inpaint-v3', generations: 10 },
		{ path: '/animate-with-skeleton-v3', generations: 3 }
	]);
	expect(reviewed.itemReview?.gens).toBe(13);
	await expect(addMove(f.ctx.rec.id, reviewed)).rejects.toMatchObject({
		translation: { key: 'create.errors.partialPoseSaved' }
	});
	expect(ledger.requests.map((req) => req.path)).toEqual([
		'/inpaint-v3',
		'/animate-with-skeleton-v3'
	]);
	expect(mask(ledger.requests[0])).toEqual(mask(canonical));
	expect(moveEstimate(ledger.project!.manifest, spec).items).toBe(3);
	const changed = structuredClone(ledger.project!.manifest);
	changed.rig.animations[0].sources!.south!.measured![0].find(({ label }) => label === 'NECK')!.y +=
		4 / f.rig.cell.h;
	expect(moveEstimate(changed, spec).items).toBe(13);
	expect(itemMoveReviewMatches(changed, reviewed)).toBe(false);
});

test('a possibly charged loss takes precedence over a malformed sibling while keeping finished batches', async () => {
	const f = await longMoveFixture();
	f.rig.directions.push({ id: 'north' });
	f.rig.rest!.north = f.rig.rest!.south;
	f.move.sources!.north = f.move.sources!.south;
	f.body.layers[0].cells!.walking!.north = f.body.layers[0].cells!.walking!.south;
	f.item.dressed!.north = f.item.dressed!.south;
	ledger.project = structuredClone(f.ctx.rec);
	let south = 0;
	ledger.output = async (req) => {
		const { direction, keypoints } = req.body as { direction: string; keypoints: unknown[] };
		if (direction === 'north') return 'lost';
		return ++south === 1 ? Array(keypoints.length).fill(f.dressed) : [];
	};
	await expect(poseItemClip(f.ctx, f.item, 'walking')).rejects.toMatchObject({
		savedFrames: [{ dir: 'south', frames: Array.from({ length: 9 }, (_, i) => i) }],
		reason: { translation: { key: 'itemRoute.errors.requestLost' } }
	});
	expect(ledger.requests).toHaveLength(3);
});

test('another attempt cannot buy the same long item move while its first review is dispatching', async () => {
	const f = await longMoveFixture();
	const reviewed = (seed: number) =>
		reviewItemMove(f.ctx.rec.manifest, {
			id: 'walking',
			frames: 18,
			items: [f.item.id],
			itemsOnly: true,
			seed
		});
	let markStarted!: () => void;
	let release!: () => void;
	const started = new Promise<void>((resolve) => (markStarted = resolve));
	const released = new Promise<void>((resolve) => (release = resolve));
	let locked = false;
	vi.stubGlobal('navigator', {
		locks: {
			async request(name: string, options: LockOptions, run: (lock: unknown) => Promise<unknown>) {
				expect(name).toMatch(/pixeldoll-clip:.*:walking$/);
				expect(options.ifAvailable).toBe(true);
				if (locked) return run(null);
				locked = true;
				try {
					return await run({ name });
				} finally {
					locked = false;
				}
			}
		}
	});
	ledger.output = async (req) =>
		Array((req.body as { keypoints: unknown[] }).keypoints.length).fill(f.dressed);
	const first = addMove(f.ctx.rec.id, reviewed(81), undefined, async () => {
		markStarted();
		await released;
	});
	try {
		await Promise.race([started, first]);
		await expect(addMove(f.ctx.rec.id, reviewed(82))).rejects.toMatchObject({
			translation: { key: 'directionsSheet.waitForGeneration' }
		});
		expect(ledger.requests).toHaveLength(0);
	} finally {
		release();
		try {
			await first;
		} finally {
			vi.unstubAllGlobals();
		}
	}
	expect(ledger.requests).toHaveLength(2);
});

test.each(['empty', 'count', 'canvas'] as const)(
	'malformed accepted-item %s output fails after one request and keeps existing artwork',
	async (variant) => {
		const f = await fixture(),
			before = structuredClone(ledger.project);
		ledger.output = async () =>
			variant === 'empty' ? [] : variant === 'count' ? [f.dressed] : Array(3).fill(makeImg(16, 16));
		await expect(poseItemClip(f.ctx, f.item, 'walking')).rejects.toThrow(
			/missing|malformed|invalid|frame/i
		);
		expect(ledger.requests.map((r) => r.path)).toEqual(['/animate-with-skeleton-v3']);
		expect(ledger.project).toEqual(before);
	}
);

test('suspicious imported targets use one priced frozen-grid request without a quality retry', async () => {
	const f = await fixture(true);
	ledger.output = async () => [f.grid(f.missing)];
	const qa = await poseItemClip(f.ctx, f.item, 'walking');
	expect(ledger.requests.map((r) => r.path)).toEqual(['/inpaint-v3']);
	expect(qa.qa.footwearReviewFrames).toBe(3);
	// A held item cannot use the grid: it used to be refused here, and is now posed on the valid measured joints with the
	// finding kept on that move's saved checks.
	const g = await fixture(true),
		before = ledger.requests.length;
	for (const rec of [g.ctx.rec, ledger.project!])
		rec.manifest.items.find((i) => i.id === g.item.id)!.slot = 'main_hand';
	ledger.output = async () => Array(3).fill(g.dressed);
	const held = await poseItemClip(g.ctx, { ...g.item, slot: 'main_hand' }, 'walking');
	expect(ledger.requests.slice(before).map((r) => r.path)).toEqual(['/animate-with-skeleton-v3']);
	expect(held.qa.clips['walking/south']?.jointReviewFrames).toBe(1);
	expect(held.warnings).toEqual(
		expect.arrayContaining([expect.stringContaining('suspicious estimated joints')])
	);
	const saved = ledger.project!.manifest.items.find((i) => i.id === g.item.id)!;
	expect(saved.qa?.clips['walking/south']?.jointReviewFrames).toBe(1);
	expect(saved.qa?.jointReviewFrames).toBe(1);
});

test('an initial frozen-grid item retains its first flagged grid and never submits a refinement on reload', async () => {
	const f = await fixture(true);
	ledger.output = async (req) =>
		req.path === '/edit-animation-v2' ? [f.dressed, f.dressed] : [f.grid(f.missing)];
	const draft = newDraft(f.ctx, {
		name: 'Frozen art',
		slot: 'torso_inner',
		prompt: f.item.prompt!,
		key: 'green',
		anims: ['walking'],
		dirs: ['south']
	});
	const result = await runItem(draft, f.ctx);
	expect(ledger.requests.map((r) => r.path)).toEqual(['/edit-animation-v2', '/inpaint-v3']);
	expect(result!.qa!.qa.footwearReviewFrames).toBe(3);
	expect(draft.calls[1].old).toEqual([]);
	const count = ledger.enqueues;
	await runItem(JSON.parse(JSON.stringify(draft)), f.ctx);
	expect(ledger.enqueues).toBe(count);
});

test('a kept item saves its dark-patch review note, beside the gray smudge note (2026-11-07 session counter-review F2)', async () => {
	const saved: Record<string, string[] | undefined> = {};
	for (const [name, rgb] of [
		['dark', [12, 12, 12]],
		['gray', [140, 140, 140]],
		['none', null]
	] as const) {
		const f = await singleStandingFixture(),
			rig = f.ctx.rec.manifest.rig;
		for (const dir of ['east', 'north'] as const) {
			// three standing views, so one view can differ from the others
			rig.directions.push({ id: dir });
			rig.rest![dir] = structuredClone(rig.rest!.south!);
			rig.animations[0].sources![dir] = structuredClone(rig.animations[0].sources!.south!);
			f.ctx.rec.manifest.items[0].layers[0].cells!.walking![dir] = [rig.rest!.south!.image];
			f.ctx.rec.skeletons![`walking/${dir}/0`] = f.ctx.rec.skeletons!['walking/south/0'];
		}
		const body = f.ctx.project.images.get(rig.rest!.south!.image)!;
		const views = [0, 1, 2].map((i) => {
			const o = toChroma(body, 'green');
			paint(o, 12, 13, 8, 8, [200, 40, 50]);
			if (i === 0 && rgb) paint(o, 14, 14, 4, 4, [...rgb]);
			return o;
		});
		ledger.output = async () => views;
		ledger.project = structuredClone(f.ctx.rec);
		const d = newDraft(f.ctx, {
			name: `N ${name}`,
			slot: 'back',
			prompt: 'a red cloak',
			key: 'green',
			anims: ['walking'],
			dirs: ['south', 'east', 'north']
		});
		const r = (await runItem(d, f.ctx))!;
		if (name === 'dark') expect(r.qa!.warnings.some((w) => w.includes('dark patch'))).toBe(true);
		const { item } = await acceptItem(d, f.ctx, r);
		saved[name] = ledger.project.manifest.items.find((i) => i.id === item.id)!.designWarnings;
	}
	expect(saved.dark).toEqual([
		expect.stringMatching(/^D1 keyframe .*south.*: a dark patch not seen in the other views/)
	]);
	expect(saved.gray).toEqual([expect.stringMatching(/^D1 keyframe .*gray smudges/)]);
	expect(saved.none).toBeUndefined();
});

const marked = async (req: Req) => {
	const f = (req.body as { frames: { image: { base64: string } }[] }).frames[0],
		im = await decodePngBytes(base64ToBytes(f.image.base64));
	let n = 0;
	for (let p = 0; p < im.w * im.h; p++)
		if (HAND_MARK.every((v, i) => im.data[p * 4 + i] === v)) n++;
	return n;
};
test('a held dress keeps its hand wording and wrist dot on an unpadded 256 px cell (2026-11-07 session counter-review F3)', async () => {
	for (const size of [64, 256])
		for (const slot of ['main_hand', 'off_hand']) {
			const f = await fixture();
			f.ctx.rec.manifest.rig.cell = { w: size, h: size };
			f.ctx.rec.manifest.items[0].layers[0].cell = { w: size, h: size };
			for (const [hash] of f.ctx.project.images) {
				const b = makeImg(size, size);
				paint(b, size / 2 - 3, 8, 6, 20, [180, 130, 100]);
				for (const x of [10, 22])
					paint(b, (x * size) / 32 - 2, (21 * size) / 32 - 2, 4, 4, [180, 130, 100]);
				/* hands at the fixture wrists */ f.ctx.project.images.set(hash, b);
				ledger.blobs.set(
					hash.slice(7),
					new Blob([(await encodePngBytes(b)) as Uint8Array<ArrayBuffer>])
				);
			}
			let req: Req | undefined;
			ledger.output = async (q) => {
				req = q;
				throw new Error('stop before transport');
			};
			const d = newDraft(f.ctx, {
				name: 'P',
				slot,
				prompt: slot === 'off_hand' ? 'a wooden shield' : 'a steel sword',
				key: 'green',
				anims: ['walking'],
				dirs: ['south']
			});
			await runItem(d, f.ctx).catch(() => undefined); // the capture stops the run before any output
			const body = req!.body as { description: string; image_size: { width: number } },
				hand = slot === 'off_hand' ? 'left' : 'right';
			expect(body.image_size.width, `${size} ${slot}`).toBe(Math.min(size + 32, 256)); // the canvas cap is unchanged
			expect(body.description, `${size} ${slot}`).toContain(
				`in the character's ${hand} hand, the hand marked with a small red dot`
			);
			expect(body.description, `${size} ${slot}`).toContain('exactly one');
			expect(await marked(req!), `${size} ${slot}`).toBeGreaterThan(0);
		}
	// a worn item gets no hand wording
	const f = await fixture();
	let req: Req | undefined;
	ledger.output = async (q) => {
		req = q;
		throw new Error('stop before transport');
	};
	await runItem(
		newDraft(f.ctx, {
			name: 'C',
			slot: 'back',
			prompt: 'a red cloak',
			key: 'green',
			anims: ['walking'],
			dirs: ['south']
		}),
		f.ctx
	).catch(() => undefined);
	expect((req!.body as { description: string }).description).not.toMatch(
		/in the character's (?:right|left) hand/
	);
	expect(await marked(req!)).toBe(0);
});

test('implicit standing equipment binds corrected joints through pose decoding and refuses a changed binding', async () => {
	const { ctx, dressed } = await fixture();
	const { rig } = ctx.rec.manifest;
	const rest = rig.rest!.south!;
	const poseSource = rig.animations[0].sources!.south!;
	poseSource.keypoints = [
		rest.keypoints,
		rest.keypoints.map((point) => ({ ...point, x: point.x - 2 / 32 })),
		rest.keypoints
	];
	rig.animations.push({ id: 'idle', cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] });
	ctx.rec.manifest.items[0].layers[0].cells!.idle = { south: [rest.image] };
	const historical = structuredClone(rig);
	const original = readStandingInput(ctx.rec, 'south');
	if (original.status !== 'ready') throw new Error('The fixture needs measured standing joints');
	const corrected = rest.keypoints.map((point) => ({ ...point, x: point.x + 2 / 32 }));
	const revision = {
		version: 1 as const,
		id: 'correction',
		parentId: null,
		target: { projectId: ctx.rec.id, direction: 'south' as const },
		image: original.stamp.image,
		measurement: original.stamp.measurement,
		before: [],
		after: corrected.map(({ label, x, y }) => ({ label, x, y }))
	};
	const input: Parameters<typeof newDraft>[1] = {
		name: 'Sword',
		slot: 'main_hand',
		prompt: 'steel sword',
		key: 'green',
		standing: 'idle',
		anims: ['idle', 'walking'],
		dirs: ['south']
	};
	ctx.rec.standingRevisions = { south: { ...revision, measurement: 'obsolete' } };
	expect(() => newDraft(ctx, input)).toThrow('Reopen it and review the attempt');

	ctx.rec.standingRevisions = { south: revision };
	const draft = JSON.parse(JSON.stringify(newDraft(ctx, input))) as Draft;
	ledger.project = structuredClone(ctx.rec);
	ledger.project.standingRevisions = { south: { ...revision, id: 'replacement' } };
	await expect(runItem(draft, ctx)).rejects.toThrow('Reopen it and review the attempt');
	expect(ledger.enqueues).toBe(0);

	ledger.project = structuredClone(ctx.rec);
	const frames = Array.from({ length: 3 }, (_, i) => {
		const frame = padImg(dressed, 16);
		paint(frame, 35, 35, 8, 2, [200 + i, 145, 100]);
		return frame;
	});
	ledger.output = async (request) => {
		if (request.path === '/edit-animation-v2') return [frames[0], frames[0]];
		expect(request.path).toBe('/animate-with-skeleton-v3');
		expect(request.body).toMatchObject({
			first_frame_keypoints: padKeypoints(corrected, rig.cell, 16),
			keypoints: poseSource.keypoints!.map((points) => padKeypoints(points, rig.cell, 16))
		});
		return frames;
	};
	const result = (await runItem(draft, ctx))!;
	expect(result.cells.find((cell) => cell.key === 'walking/south/0')?.out.data).toEqual(
		frames[0].data
	);
	expect(ctx.rec.manifest.rig).toEqual(historical);

	ledger.project.standingRevisions = { south: { ...revision, id: 'replacement' } };
	await expect(acceptItem(draft, ctx, result)).rejects.toThrow('Reopen it and review the attempt');
	expect(ledger.project.manifest.items.some((item) => item.id === draft.spec.id)).toBe(false);
});

function correctFitStanding(rec: StoredProject) {
	const input = readStandingInput(rec, 'south');
	if (input.status !== 'ready') throw new Error('Expected measured Standing');
	const neck = input.points.find(({ label }) => label === 'NECK')!;
	const revision = {
		version: 1 as const,
		id: 'fit-standing-correction',
		parentId: null,
		target: { projectId: rec.id, direction: 'south' as const },
		image: input.stamp.image,
		measurement: input.stamp.measurement,
		before: [],
		after: [{ ...neck, y: neck.y + 4 / rec.manifest.rig.cell.h }]
	};
	rec.standingRevisions = { south: revision };
	return revision;
}

test('a reviewed short equipment fit uses corrected Standing and the original selected move source', async () => {
	const { ctx, item, dressed } = await fixture();
	const { rec } = ctx;
	const { rig } = rec.manifest;
	const source = rig.animations[0].sources!.south!;
	source.referenceKeypoints = source.keypoints![1].map((point) => ({
		...point,
		x: point.x + 1 / 32
	}));
	const historical = structuredClone(source);
	const measured = structuredClone(rec.skeletons);
	const revision = correctFitStanding(rec);
	const effective = readStandingInput(rec, 'south');
	if (effective.status !== 'ready') throw new Error('Expected corrected Standing');
	ledger.project = structuredClone(rec);
	const spec: MoveSpec = {
		id: 'walking',
		frames: 3,
		items: [item.id],
		itemsOnly: true,
		fitItem: true,
		seed: 81
	};
	const unbound = reviewItemMove(rec.manifest, spec);
	await expect(addMove(rec.id, unbound)).rejects.toThrow('Reopen it and review the attempt');
	expect(ledger.enqueues).toBe(0);
	const reviewed = reviewItemMove(rec.manifest, spec, [], rec);
	expect(itemMoveReviewMatches(rec.manifest, reviewed, [], rec)).toBe(true);
	ledger.output = async (req) => {
		expect(req.body).toMatchObject({
			first_frame_keypoints: effective.points,
			keypoints: historical.keypoints
		});
		return [dressed, dressed, dressed];
	};
	await addMove(rec.id, reviewed);
	expect([...ledger.records.values()][0].standingReview).toMatchObject({
		kind: 'equipment',
		projectId: rec.id,
		facings: { south: { revisionId: revision.id } }
	});
	expect(ledger.project!.manifest.items[1].provenance.at(-1)?.itemPoseInputs).toContain(
		revision.id
	);
	expect(ledger.project!.manifest.rig.animations[0].sources!.south).toEqual(historical);
	expect(ledger.project!.skeletons).toEqual(measured);
});

test('an implicit grid fit uses corrected Standing and keeps current art if the head changes before save', async () => {
	const { ctx, item, dressed } = await fixture(true);
	const { rec } = ctx;
	const baseline = await gridRepairRequest(ctx, item, 'walking', 'south', 1);
	const revision = correctFitStanding(rec);
	const effective = readStandingInput(rec, 'south');
	if (effective.status !== 'ready') throw new Error('Expected corrected Standing');
	const corrected = structuredClone(rec.manifest);
	corrected.rig.rest!.south!.keypoints = effective.points;
	const correctedCtx = { ...ctx, rec: { ...rec, manifest: corrected } };
	const expected = await gridRepairRequest(correctedCtx, item, 'walking', 'south', 1);
	const mask = (req: Req) => (req.body as { mask_image: unknown }).mask_image;
	expect(mask(baseline)).not.toEqual(mask(expected));
	const before = structuredClone(rec.manifest);
	ledger.project = structuredClone(rec);
	ledger.output = async (req) => {
		expect(req.path).toBe('/inpaint-v3');
		expect(mask(req)).toEqual(mask(expected));
		ledger.project!.standingRevisions = { south: { ...revision, id: 'changed-during-fit' } };
		const { width } = (req.body as { inpainting_image: { size: { width: number } } })
			.inpainting_image.size;
		return [packGrid(Array(4).fill(dressed), Array(4).fill(null), width / 32).image];
	};
	await expect(poseItemClip(ctx, item, 'walking')).rejects.toMatchObject({
		translation: { key: 'itemRoute.errors.itemMoveSaveConflict' }
	});
	expect(ledger.requests).toHaveLength(1);
	expect(ledger.project!.manifest).toEqual(before);
});

test('a long fit keeps the old receipt identity on unchanged Standing and binds each corrected batch', async () => {
	const { ctx, item, rig } = await longMoveFixture();
	const { rec } = ctx;
	const plan = (record?: StoredProject) =>
		itemPoseBatches(rec.manifest, item, 'walking', 18, ['south'], undefined, record);
	const historical = plan();
	const rest = structuredClone(rig.rest);
	expect(plan(rec).map(({ inputs }) => inputs)).toEqual(historical.map(({ inputs }) => inputs));
	const revision = correctFitStanding(rec);
	const corrected = plan(rec);
	expect(corrected).toHaveLength(2);
	for (const [index, batch] of corrected.entries()) {
		expect(batch.inputs).toContain(revision.id);
		expect(batch.observed).toEqual(historical[index].observed);
	}
	expect(rig.rest).toEqual(rest);
});

test('a clip fit and API plan quote the same remaining batches for corrected Standing', async () => {
	const f = await longMoveFixture();
	const revision = correctFitStanding(f.ctx.rec);
	ledger.project = structuredClone(f.ctx.rec);
	let requests = 0;
	ledger.output = async (req) =>
		++requests === 1
			? Array((req.body as { keypoints: unknown[] }).keypoints.length).fill(f.missing)
			: 'lost';
	await expect(poseItemClip(f.ctx, f.item, 'walking')).rejects.toThrow();

	const record = structuredClone(ledger.project!);
	const quote = (rec: StoredProject) =>
		clipItemOffer(rec.manifest, f.item.id, 'walking', 'skeleton', { record: rec });
	const offer = quote(record)!;
	const [approved] = offer.specs;
	expect(offer.gens).toBe(3);
	expect(approved.itemFitStanding?.[f.item.id].facings.south?.revisionId).toBe(revision.id);
	expect(movePlan(record, approved).filter((call) => call.method === 'POST')).toMatchObject([
		{ path: '/animate-with-skeleton-v3', label: expect.stringContaining('10–18'), generations: 3 }
	]);
	expect(itemMoveReviewMatches(record.manifest, approved, [], record)).toBe(true);

	record.standingRevisions = { south: { ...revision, id: 'new-standing-head' } };
	expect(quote(record)?.gens).toBe(6);
	expect(itemMoveReviewMatches(record.manifest, approved, [], record)).toBe(false);
	expect(ledger.requests).toHaveLength(2);
});

test.each(['unchanged', 'changed before admission', 'changed before save'] as const)(
	'frozen move joint review uses effective Standing and its reviewed head (%s)',
	async (scenario) => {
		const { ctx, item } = await fixture();
		const { rec } = ctx;
		const { manifest } = rec;
		const { rig } = manifest;
		const [move] = rig.animations;
		delete move.sources!.south;
		delete rec.skeletons;
		const rest = rig.rest!.south!;
		const torso = rest.keypoints.filter(({ label }) => /SHOULDER|HIP/.test(label));
		const measured = rest.keypoints.map(({ label, x, y }) => ({
			label,
			x: +(label === 'LEFT EAR' ? 19 / 32 : x).toFixed(4),
			y: +(label === 'NECK' ? y + 1 / 32 : y).toFixed(4)
		}));
		rest.keypoints = rest.keypoints.map((point) =>
			torso.includes(point) ? { ...point, x: 1 - point.x } : point
		);
		const input = readStandingInput(rec, 'south');
		if (input.status !== 'ready') throw new Error('Expected measured Standing');
		const revision = {
			version: 1 as const,
			id: 'standing-for-move-qa',
			parentId: null,
			target: { projectId: rec.id, direction: 'south' as const },
			image: input.stamp.image,
			measurement: input.stamp.measurement,
			before: [],
			after: torso
		};
		rec.standingRevisions = { south: revision };
		const frozen = structuredClone(ctx.project.images.get(rest.image)!);
		paint(frozen, 15, 14, 1, 1, [179, 129, 99]);
		const hash = await cellHash(frozen);
		ledger.blobs.set(
			hash.slice(7),
			new Blob([(await encodePngBytes(frozen)) as Uint8Array<ArrayBuffer>])
		);
		const track = manifest.items[0].layers[0].cells!.walking!;
		track.south = Array(move.cells).fill(hash);
		ledger.project = structuredClone(rec);
		const [approved] = itemMoveOffer(
			manifest,
			[
				{
					id: move.id,
					frames: move.cells,
					items: [item.id],
					dirs: ['south'],
					itemsOnly: true,
					fitItem: true,
					itemMethod: 'grid',
					measureItemJoints: true,
					seed: 81
				}
			],
			[],
			rec
		).specs;
		expect(approved.itemJointStanding).toEqual({
			south: { ...input.stamp, projectId: rec.id, direction: 'south', revisionId: revision.id }
		});
		const changeHead = () => {
			ledger.project!.standingRevisions = { south: { ...revision, id: 'new-head' } };
		};
		ledger.output = async (request) => {
			expect(request.path).toBe('/estimate-skeleton');
			const { image } = request.body as { image: { base64: string } };
			expect((await decodePngBytes(base64ToBytes(image.base64))).data).toEqual(frozen.data);
			if (scenario === 'changed before save') changeHead();
			return { keypoints: measured };
		};
		const stop = new Error('Stop after saving the frozen joints');
		const attempt = addMove(rec.id, approved, (progress) => {
			if (progress.step === 'items') throw stop;
			if (scenario === 'changed before admission' && progress.step === 'joints') changeHead();
		});
		if (scenario === 'unchanged') {
			await expect(attempt).rejects.toBe(stop);
			const saved = ledger.project!;
			const savedRig = saved.manifest.rig;
			const source = savedRig.animations[0].sources!.south!;
			const poses = Array(move.cells).fill(measured);
			expect(source).toMatchObject({ reference: rest.image, keypoints: poses, measured: poses });
			expect(saved.skeletons?.['walking/south/0']).toEqual(fromApi(measured, rig.cell));
			expect(savedRig.rest).toEqual(rig.rest);
			expect(importedPoseIssues(savedRig, { dirs: ['south'] })).not.toHaveLength(0);
			const previewFit = (record?: StoredProject) =>
				itemPoseBatches(saved.manifest, item, move.id, move.cells, ['south'], undefined, record);
			expect(previewFit()).toMatchObject([{ kind: 'grid' }]);
			expect(previewFit(saved)).toMatchObject([{ kind: 'pose' }]);
			expect(saved.rigQa).toMatchObject({ clips: { 'walking/south': { warnings: [] } } });
		} else {
			await expect(attempt).rejects.toMatchObject({
				translation: { key: 'moveSheet.checkpoint.changed' }
			});
			expect(ledger.project!.manifest).toEqual(rec.manifest);
			expect(ledger.project!.skeletons).toBeUndefined();
		}
		expect(ledger.enqueues).toBe(scenario === 'changed before admission' ? 0 : 1);
		if (scenario !== 'changed before admission')
			expect([...ledger.records.values()][0].standingReview).toEqual(
				approved.itemJointStanding?.south
			);
	}
);
