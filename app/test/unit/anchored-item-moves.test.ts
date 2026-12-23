import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { equipmentFixture } from './equipment-fixture.ts';
import {
	animateAnchoredItem,
	ITEM_MOVE_SAVE_CONFLICT,
	PartialMoveError,
	type RigCtx
} from '../../src/lib/items/run.ts';
import { anchorable, itemDrawingFor, planAnchoredMove } from '../../src/lib/items/items.ts';
import { relocateItem } from '../../src/lib/items/relocate.ts';
import { requireSlot } from '../../src/lib/items/slots.ts';
import { missingItemMoves, itemMoveOffer } from '../../src/studio/create.ts';
import { movePlan } from '../../src/studio/apiPlans.ts';
import { bytesToBase64, makeImg } from '../../src/lib/image/png.ts';
import { cellHash } from '../../src/lib/rig/rig.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { encodePngBytes, decodePngBytes } from '../../src/lib/image/pngraw.ts';
import { toChroma } from '../../src/lib/image/chroma.ts';
import * as db from '../../src/lib/store/db.ts';
import { saveItem } from '../../src/lib/store/project.ts';
import { queue, requestIdentity, type JobRec } from '../../src/lib/pixellab/queue.ts';
import { sha256 } from '../../src/lib/image/hash.ts';
import { message } from '../../src/lib/message.ts';
import { composeCell } from '../../src/lib/runtime/paperdoll.js';
import type { Req } from '../../src/lib/pixellab/routes.ts';

const ledger = vi.hoisted(() => ({
	records: [] as JobRec[],
	listeners: new Set<(s: { jobs: JobRec[] }) => void>(),
	blobs: new Map<string, Blob>(),
	failAt: -1,
	billed: 0,
	transparent: false,
	colors: [] as number[][]
}));
vi.mock('../../src/lib/pixellab/queue.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/pixellab/queue.ts')>()),
	queue: {
		subscribe: (cb: (s: { jobs: JobRec[] }) => void) => {
			ledger.listeners.add(cb);
			cb({ jobs: ledger.records });
			return () => ledger.listeners.delete(cb);
		},
		enqueue: vi.fn(),
		planBlocks: () => null
	}
}));
vi.mock('../../src/lib/store/project.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/store/project.ts')>()),
	saveItem: vi.fn(async () => {})
}));
beforeEach(() => {
	ledger.records.splice(0);
	ledger.blobs.clear();
	ledger.failAt = -1;
	ledger.billed = 0;
	ledger.transparent = false;
	ledger.colors = [];
	vi.mocked(saveItem).mockClear();
});
afterEach(() => vi.restoreAllMocks());

async function fixture(frames = 18): Promise<RigCtx> {
	const project = await equipmentFixture(),
		m = project.manifest,
		body = m.items[0].layers[0].cells!.rest!.south![0]!;
	m.rig.directions = [{ id: 'east' }, { id: 'west' }];
	m.rig.animations = [
		{ id: 'stand_any_name', cells: 1, frames: [{ cell: 0, ms: 100 }], loop: true },
		{
			id: 'custom_18',
			cells: frames,
			frames: Array.from({ length: frames }, (_, cell) => ({ cell, ms: 100 })),
			loop: true
		}
	];
	m.items[0].layers[0].cells = {
		stand_any_name: { east: [body], west: [body] },
		custom_18: { east: Array(frames).fill(body) }
	};
	const raw = toChroma(project.images.get(body)!, 'green');
	raw.data.set([180, 20, 30, 255], (18 * 64 + 20) * 4);
	const reference = await cellHash(raw);
	project.images.set(reference, raw);
	ledger.blobs.set(
		reference.slice(7),
		new Blob([(await encodePngBytes(raw)) as Uint8Array<ArrayBuffer>])
	);
	const item = m.items[1];
	item.route = 'ea2-anchor';
	item.key = 'green';
	item.standing = 'stand_any_name';
	item.dressed = { east: reference, west: reference };
	item.layers[0].cells = { stand_any_name: { east: [null], west: [null] } };
	item.coverage = ['stand_any_name/east/0', 'stand_any_name/west/0']; // accepted standing output declares authored transparency
	vi.spyOn(db, 'getBlob').mockImplementation(async (h) => ledger.blobs.get(h));
	vi.mocked(queue.enqueue)
		.mockReset()
		.mockImplementation(async (req: Req) => {
			expect(req.path).toBe('/edit-animation-v2');
			const { requestHash: id } = await requestIdentity(req),
				old = ledger.records.find((r) => r.id === id);
			if (old) return old;
			const params = req.body as { frames: { image: { base64: string } }[] };
			const outputs = [];
			for (const [i, frame] of params.frames.entries()) {
				const image = await decodePngBytes(
					Uint8Array.from(atob(frame.image.base64), (ch) => ch.charCodeAt(0))
				);
				const pad = (image.w - 64) / 2;
				if (!ledger.transparent || i === 0)
					image.data.set([180, 20, 30, 255], ((18 + pad) * image.w + 20 + pad) * 4);
				const paint = i > 0 && ledger.colors[i - 1];
				if (paint) for (let x = 20; x < 24; x++) image.data.set(paint, (18 * 64 + x) * 4);
				const bytes = await encodePngBytes(image),
					hash = await sha256(bytes);
				ledger.blobs.set(hash, new Blob([bytes as Uint8Array<ArrayBuffer>]));
				outputs.push({ label: String(i), sha: hash });
			}
			const rec = {
				id,
				state: ledger.billed++ === ledger.failAt ? 'failed' : 'done',
				method: req.method,
				endpoint: req.path,
				params: req.body,
				requestHash: id,
				createdAt: 0,
				gens: 10,
				usd: 0,
				jobs: [{ results: outputs, done: true }]
			} as unknown as JobRec;
			ledger.records.push(rec);
			ledger.listeners.forEach((cb) => cb({ jobs: ledger.records }));
			return rec;
		});
	return {
		rec: { id: 'rig-imported-two-view', savedAt: '', origin: 'studio', manifest: m },
		project
	};
}

test('two-view unrigged imports extend just the chosen sparse move, reusing their standing purchase', async () => {
	const ctx = await fixture(),
		m = ctx.rec.manifest,
		item = m.items[1],
		original = structuredClone(item);
	const [spec] = missingItemMoves(m, item.id, 'anchor', 77),
		offer = itemMoveOffer(m, [spec]);
	expect(spec).toMatchObject({
		id: 'custom_18',
		dirs: ['east'],
		itemsOnly: true,
		itemMethod: 'anchor'
	});
	expect(offer.gens).toBe(20);
	const preview = movePlan(ctx.rec, spec).filter((c) => c.method === 'POST');
	expect(preview.map((c) => c.path)).toEqual(['/edit-animation-v2', '/edit-animation-v2']);
	const saved = vi.mocked(saveItem);
	await animateAnchoredItem(ctx, item, spec.id, spec.dirs!, spec.seed, undefined, {
		title: (anim, dir) =>
			message('activity.titleItemView', { item: item.name, move: anim, direction: dir })
	});
	expect(saved).toHaveBeenCalledOnce();
	const result = saved.mock.calls[0][1];
	expect(result.route).toBe('ea2-anchor');
	expect(result.dressed).toEqual(original.dressed);
	expect(result.layers[0].cells!.stand_any_name).toEqual(original.layers[0].cells!.stand_any_name);
	expect(result.layers[0].cells!.custom_18!.east).toHaveLength(18);
	expect(result.layers[0].cells!.custom_18!.west).toBeUndefined();
	expect(result.provenance).toHaveLength(2);
	expect(result.provenance.flatMap((p) => p.produced)).toHaveLength(18);
	for (const [i, call] of vi.mocked(queue.enqueue).mock.calls.entries()) {
		const body = call[0].body as { frames: { image: { base64: string } }[]; description: string };
		expect(body.frames).toHaveLength((i ? 3 : 15) + 1);
		expect(body.frames[0].image.base64).toBe(
			bytesToBase64(
				new Uint8Array(await ledger.blobs.get(item.dressed!.east!.slice(7))!.arrayBuffer())
			)
		);
		expect(body.description).toContain('frame 1');
		expect(call[1]).toMatchObject({ minimumTier: 1 });
		// Activity names the item, move and view each redraw request draws, not "request 1 of 2".
		expect(call[1]?.title).toMatchObject({
			key: 'activity.titleItemView',
			vars: { item: item.name, move: 'custom_18', direction: 'east' }
		});
	}
	expect(ledger.billed).toBe(2);
});

test('a Face item reassigned to Legs uses its saved design and normal quote', async () => {
	const ctx = await fixture(3),
		m = ctx.rec.manifest,
		item = m.items[1];
	const face = requireSlot(m, 'face_acc');
	m.slots.push(face);
	item.slot = face.id;
	const moved = relocateItem(m, item, requireSlot(m, 'legs'))!;
	const [spec] = missingItemMoves(m, moved.id, 'anchor', 77);
	expect(spec).toMatchObject({ id: 'custom_18', itemMethod: 'anchor', dirs: ['east'] });
	expect(itemMoveOffer(m, [spec]).gens).toBe(10);
	await animateAnchoredItem(ctx, moved, spec.id, spec.dirs!, spec.seed);
	const saved = vi.mocked(saveItem).mock.calls[0][1];
	expect(saved.slot).toBe('legs');
	expect(saved.dressed).toEqual(item.dressed);
	expect(saved.layers[0].cells?.stand_any_name).toEqual(item.layers[0].cells?.stand_any_name);
	expect(saved.layers[0].cells?.custom_18?.east).toHaveLength(3);
});

test('extension pads a split item and its saved frame history around the same pivot', async () => {
	const ctx = await fixture(3),
		m = ctx.rec.manifest,
		item = m.items[1];
	const back = requireSlot(m, 'back');
	m.slots.push(back);
	item.slot = back.id;
	const standing = makeImg(64, 64);
	standing.data.set([17, 31, 53, 127], (18 * 64 + 20) * 4);
	const hash = await cellHash(standing);
	ctx.project.images.set(hash, standing);
	const { x, y } = m.rig.pivot;
	m.rig.directions[1].mirrorOf = 'east';
	item.mirror = 'flip';
	const backArt = makeImg(96, 96);
	backArt.data.set([220, 33, 88, 255], (7 * 96 + 9) * 4);
	const backHash = await cellHash(backArt);
	ctx.project.images.set(backHash, backArt);
	item.layers = [
		{ id: 'fg', role: 'fg', z: back.z, cells: { stand_any_name: { east: [hash] } } },
		{
			id: 'bg',
			role: 'bg',
			z: back.bgZ!,
			cell: { w: 96, h: 96 },
			pivot: { x: x + 16, y: y + 16 },
			cells: { stand_any_name: { east: [backHash] } }
		}
	];
	item.frameEdits = [
		{
			version: 'frames-v1',
			id: 'edited',
			anim: 'stand_any_name',
			frames: [
				{
					dir: 'east',
					cell: 0,
					layers: [{ id: 'fg', before: null, after: hash }],
					cut: { before: null, after: null }
				}
			]
		}
	];
	const moved = relocateItem(m, item, requireSlot(m, 'legs'))!;
	const [spec] = missingItemMoves(m, moved.id, 'anchor', 77);
	expect(spec.itemMethod).toBe('anchor');
	await animateAnchoredItem(ctx, moved, spec.id, spec.dirs!, spec.seed);
	const [, saved, images] = vi.mocked(saveItem).mock.calls[0];
	const [fg, bg] = saved.layers;
	expect(fg.cell).toEqual(bg.cell);
	expect(fg.pivot).toEqual(bg.pivot);
	expect(fg.pivot).toEqual({ x: x + 16, y: y + 16 });
	const newHash = fg.cells!.stand_any_name.east![0]!;
	expect(saved.frameEdits![0].frames[0].layers[0].after).toBe(newHash);
	const resized = images.get(newHash)!;
	expect([...resized.data.subarray((34 * 96 + 36) * 4, (34 * 96 + 36) * 4 + 4)]).toEqual([
		17, 31, 53, 127
	]);
	expect(bg.cells?.custom_18?.east).toHaveLength(3);
	expect(bg.cells?.stand_any_name?.east).toEqual([backHash]);
	const render = (it: typeof item) => {
		const project = {
			manifest: { ...m, items: [m.items[0], it] },
			images: new Map([...ctx.project.images, ...images])
		};
		const look = { [it.slot]: it.id };
		const frame = { w: 96, h: 96, x: x + 16, y: y + 16 };
		return (['east', 'west'] as const).map(
			(dir) => composeCell(project, look, 'stand_any_name', dir, 0, frame).data
		);
	};
	const before = render(moved);
	expect(before[0]).not.toEqual(before[1]);
	expect(render(saved)).toEqual(before);
	const [request] = vi.mocked(queue.enqueue).mock.calls[0];
	const { frames } = request.body as { frames: { image: { base64: string } }[] };
	for (const frame of frames) {
		const image = await decodePngBytes(
			Uint8Array.from(atob(frame.image.base64), (ch) => ch.charCodeAt(0))
		);
		expect([image.w, image.h]).toEqual([96, 96]);
	}
});

test.each([159, 160])(
	'an asymmetric frame trims at the model limit only when its margin is transparent (%i)',
	async (px) => {
		const ctx = await fixture(2);
		const item = ctx.rec.manifest.items[1];
		const layer = item.layers[0];
		const art = makeImg(200, 64);
		art.data.set([183, 71, 22, 255], (18 * art.w + px) * 4);
		const hash = await cellHash(art);
		ctx.project.images.set(hash, art);
		layer.cell = { w: art.w, h: art.h };
		layer.cells!.stand_any_name.east = [hash];
		const run = () => animateAnchoredItem(ctx, item, 'custom_18', ['east'], 77);
		if (px === 160) {
			await expect(run()).rejects.toThrow('cut painted pixels');
			expect(queue.enqueue).not.toHaveBeenCalled();
			expect(saveItem).not.toHaveBeenCalled();
			return;
		}
		await run();
		const [, saved, images] = vi.mocked(saveItem).mock.calls[0];
		const next = saved.layers[0];
		expect(next.cell).toEqual({ w: 256, h: 256 });
		const fitted = images.get(next.cells!.stand_any_name.east![0]!)!;
		const offset = ((18 + 96) * fitted.w + 255) * 4;
		expect([...fitted.data.slice(offset, offset + 4)]).toEqual([183, 71, 22, 255]);
	}
);

/** The fixture's item as one made by posing: the anchored route is a choice, not its own route. */
async function posedFixture() {
	const ctx = await fixture(),
		m = ctx.rec.manifest,
		item = m.items[1];
	item.route = 'skeleton-pose';
	return { ctx, m, item, move: m.rig.animations.find((a) => a.id === 'custom_18')! };
}

test('the request chooses how an item is drawn even when the move has an old preference', async () => {
	const { m, item, move } = await posedFixture();
	move.itemDrawing = 'skeleton';
	expect(itemDrawingFor(m, item, 'anchor', ['east'])).toBe('anchor');
	move.itemDrawing = 'anchor';
	expect(itemDrawingFor(m, item, 'skeleton', ['east'])).toBe('skeleton');
	expect(anchorable(m).map((i) => i.id)).toEqual([item.id]);
});

test('missing item moves follow the request, with priced fallbacks for missing joints', async () => {
	const { ctx, m, item, move } = await posedFixture();
	const [redraw] = missingItemMoves(m, item.id, 'anchor', 5);
	expect(redraw).toMatchObject({
		id: 'custom_18',
		frames: 18,
		items: [item.id],
		dirs: ['east'],
		itemsOnly: true,
		seed: 5,
		itemMethod: 'anchor'
	});
	expect(missingItemMoves(m, item.id, 'skeleton', 5)).toEqual([redraw]);
	const points = LABELS.map((label, i) => ({ label, x: 0.5, y: (i + 1) / (LABELS.length + 1) }));
	const joints = Array.from({ length: 18 }, () => points);
	move.sources = {
		east: { route: 'skeleton-v3', reference: 'sha256:r', keypoints: joints, provenance: [] }
	};
	expect(missingItemMoves(m, item.id, 'skeleton', 5)).toEqual([redraw]);
	m.rig.rest = { east: { image: 'sha256:r', keypoints: points } };
	const [posed] = missingItemMoves(m, item.id, 'skeleton', 5);
	expect(posed).toMatchObject({ id: 'custom_18', dirs: ['east'] });
	expect(posed.itemMethod).toBeUndefined();
	expect(movePlan(ctx.rec, posed).some((c) => c.path === '/animate-with-skeleton-v3')).toBe(true);
	move.itemDrawing = 'anchor';
	expect(missingItemMoves(m, item.id, 'skeleton', 5)).toEqual([posed]);
	move.itemDrawing = 'skeleton';
	expect(missingItemMoves(m, item.id, 'anchor', 5)).toEqual([redraw]);
	const body = m.items[0].layers[0].cells!.custom_18!;
	body.west = body.east;
	expect(
		missingItemMoves(m, item.id, 'skeleton', 5).map(({ itemMethod, dirs }) => [itemMethod, dirs])
	).toEqual([
		[undefined, ['east']],
		['anchor', ['west']]
	]);
	item.slot = 'main_hand';
	const plans = missingItemMoves(m, item.id, 'skeleton', 5);
	expect(plans[1]).toMatchObject({ itemMethod: 'grid', dirs: ['west'], measureItemJoints: true });
	m.rig.rest.west = { image: 'sha256:r', keypoints: points };
	const [needsJoints] = missingItemMoves(m, item.id, 'skeleton', 5, undefined, ['west']);
	expect(needsJoints).toMatchObject({ dirs: ['west'], measureItemJoints: true });
	expect(needsJoints.itemMethod).toBeUndefined();
	expect(
		movePlan(ctx.rec, needsJoints)
			.filter(({ method }) => method === 'POST')
			.map(({ path, generations }) => [path, generations])
	).toEqual([
		['/estimate-skeleton', 0.1],
		['/animate-with-skeleton-v3', 3],
		['/animate-with-skeleton-v3', 3]
	]);
	delete item.dressed!.east;
	expect(missingItemMoves(m, item.id, 'skeleton', 5, undefined, ['east'])).toEqual([]);
	expect(missingItemMoves(m, item.id, 'anchor', 5, undefined, ['east'])).toEqual([]);
});

test('an item made with Close standing fit is posed only where its design matches the standing body', async () => {
	const ctx = await fixture(4),
		m = ctx.rec.manifest;
	const [base, item] = m.items;
	const layer = base.layers[0];
	const standing = layer.cells!.stand_any_name!;
	const points = LABELS.map((label, i) => ({ label, x: 0.5, y: (i + 1) / (LABELS.length + 1) }));
	const move = m.rig.animations[1];
	m.rig.rest = {
		east: { image: standing.east![0]!, keypoints: points },
		west: { image: 'sha256:different', keypoints: points }
	};
	const source = {
		route: 'skeleton-v3' as const,
		reference: standing.east![0]!,
		keypoints: Array(4).fill(points),
		provenance: []
	};
	move.sources = { east: source, west: source };
	layer.cells!.custom_18!.west = layer.cells!.custom_18!.east;
	expect(
		missingItemMoves(m, item.id, 'skeleton', 5).map(({ itemMethod, dirs }) => [itemMethod, dirs])
	).toEqual([
		[undefined, ['east']],
		['anchor', ['west']]
	]);
	item.route = 'diff';
	delete item.key;
	expect(missingItemMoves(m, item.id, 'skeleton', 5)).toEqual([]);
});

test('an item made by posing is drawn on the move frames without changing its route', async () => {
	const { ctx, m, item } = await posedFixture();
	const [spec] = missingItemMoves(m, item.id, 'anchor', 77);
	expect(itemMoveOffer(m, [spec]).gens).toBe(20);
	expect(
		movePlan(ctx.rec, spec)
			.filter((c) => c.method === 'POST')
			.map((c) => c.path)
	).toEqual(['/edit-animation-v2', '/edit-animation-v2']);
	await animateAnchoredItem(ctx, item, spec.id, spec.dirs!, spec.seed);
	const result = vi.mocked(saveItem).mock.calls[0][1];
	expect(result.route).toBe('skeleton-pose');
	expect(result.anchorCell).toBeUndefined();
	expect(result.layers[0].cells!.custom_18!.east).toHaveLength(18);
	expect(ledger.billed).toBe(2);
});

test('resuming an interrupted anchored move reattaches deterministic paid calls and never resends terminal failures', async () => {
	const ctx = await fixture(),
		item = ctx.rec.manifest.items[1];
	ledger.failAt = 1;
	await expect(animateAnchoredItem(ctx, item, 'custom_18', ['east'], 99)).rejects.toThrow();
	const hashes = ledger.records.map((r) => r.requestHash);
	expect(hashes).toHaveLength(2);
	await expect(animateAnchoredItem(ctx, item, 'custom_18', ['east'], 99)).rejects.toThrow();
	expect(ledger.billed).toBe(2);
	expect(ledger.records.map((r) => r.requestHash)).toEqual(hashes);
});

test('a facing keeps its finished anchored batch when a later batch fails', async () => {
	// The first batch's 15 frames are paid and identifiable; they used to be discarded with the failed second batch.
	const ctx = await fixture(),
		item = ctx.rec.manifest.items[1];
	ledger.failAt = 1;
	const error = await animateAnchoredItem(ctx, item, 'custom_18', ['east'], 99).catch(
		(e: unknown) => e
	);
	expect(error).toBeInstanceOf(PartialMoveError);
	expect((error as PartialMoveError).savedDirs).toEqual([]);
	expect((error as PartialMoveError).savedFrames).toEqual([
		{ dir: 'east', frames: Array.from({ length: 15 }, (_, i) => i) }
	]);
	const saved = vi.mocked(saveItem).mock.calls.at(-1)![1];
	const row = saved.layers[0].cells!.custom_18!.east!;
	expect(row).toHaveLength(18);
	expect(row.slice(15)).toEqual([null, null, null]);
	expect(saved.coverage?.filter((key) => key.startsWith('custom_18/east/'))).toHaveLength(15);
	expect(saved.provenance).toHaveLength(1);
});

test('anchored extension validates standing reference dimensions and presence before the first paid call', async () => {
	const ctx = await fixture(1),
		item = ctx.rec.manifest.items[1];
	ctx.project.images.delete(item.dressed!.east!);
	await expect(animateAnchoredItem(ctx, item, 'custom_18', ['east'], 99)).rejects.toThrow(
		'same frame size'
	);
	expect(queue.enqueue).not.toHaveBeenCalled();
	delete item.dressed!.east;
	expect(() => planAnchoredMove(ctx.rec.manifest.rig, item, 'custom_18', ['east'])).toThrow(
		'No saved standing design'
	);
});

test('recovery publishes the same completed requests without enqueuing or changing their seed', async () => {
	const ctx = await fixture(),
		item = ctx.rec.manifest.items[1],
		stored = structuredClone(ctx.rec);
	const save = vi.mocked(saveItem);
	stored.manifest.items[1].prompt = 'different artwork';
	save.mockImplementationOnce(async (_id, _item, _images, _ladder, guard) => guard!(stored));
	await expect(animateAnchoredItem(ctx, item, 'custom_18', ['east'], 99)).rejects.toThrow(
		ITEM_MOVE_SAVE_CONFLICT
	);
	expect(ledger.billed).toBe(2);

	const enqueue = vi.mocked(queue.enqueue);
	enqueue.mockClear();
	await expect(
		animateAnchoredItem(ctx, item, 'custom_18', ['east'], 100, undefined, { savedOnly: true })
	).rejects.toThrow('No generation was requested');
	expect(save).toHaveBeenCalledOnce();

	stored.manifest.items[1] = { ...item, materials: ['saved-dye'], hides: ['hair'] };
	save.mockImplementationOnce(async (_id, _item, _images, _ladder, guard) => guard!(stored));
	await animateAnchoredItem(ctx, item, 'custom_18', ['east'], 99, undefined, { savedOnly: true });
	expect(enqueue).not.toHaveBeenCalled();
	expect(ledger.billed).toBe(2);
	expect(save.mock.calls[1][1]).toMatchObject({ materials: ['saved-dye'], hides: ['hair'] });
	expect(save.mock.calls[1][1].provenance.map((p) => p.requestHash)).toEqual(
		ledger.records.map((r) => `sha256:${r.requestHash}`)
	);
});

test('recovery can publish the remaining view with its original paid seed', async () => {
	const ctx = await fixture(3),
		item = ctx.rec.manifest.items[1];
	ctx.rec.manifest.items[0].layers[0].cells!.custom_18!.west = [
		...ctx.rec.manifest.items[0].layers[0].cells!.custom_18!.east!
	];
	await animateAnchoredItem(ctx, item, 'custom_18', ['east', 'west'], 71);
	const enqueue = vi.mocked(queue.enqueue);
	enqueue.mockClear();
	await animateAnchoredItem(ctx, item, 'custom_18', ['west'], 71, undefined, {
		savedOnly: true,
		plannedDirs: ['east', 'west']
	});
	expect(enqueue).not.toHaveBeenCalled();
	const saved = vi.mocked(saveItem).mock.calls.at(-1)![1];
	expect(saved.provenance).toHaveLength(1);
	expect(saved.provenance[0].requestHash).toBe(`sha256:${ledger.records[1].requestHash}`);
});

test('a failed view keeps the finished views it paid for, so only the missing one is bought again', async () => {
	const ctx = await fixture(3),
		item = ctx.rec.manifest.items[1];
	ctx.rec.manifest.items[0].layers[0].cells!.custom_18!.west = [
		...ctx.rec.manifest.items[0].layers[0].cells!.custom_18!.east!
	];
	ledger.failAt = 1;
	const error = await animateAnchoredItem(ctx, item, 'custom_18', ['east', 'west'], 71).catch(
		(e: unknown) => e
	);
	expect(error).toBeInstanceOf(PartialMoveError);
	expect((error as PartialMoveError).savedDirs).toEqual(['east']);
	const saved = vi.mocked(saveItem).mock.calls.at(-1)![1];
	expect(saved.layers[0].cells!.custom_18!.east).toHaveLength(3);
	expect(saved.layers[0].cells!.custom_18!.west).toBeUndefined();
	expect(saved.provenance).toHaveLength(1);
});

test('saved transparent generated views retain explicit coverage and are never offered for purchase again', async () => {
	const ctx = await fixture(2),
		item = ctx.rec.manifest.items[1];
	ledger.transparent = true;
	await animateAnchoredItem(ctx, item, 'custom_18', ['east'], 77);
	const saved = vi.mocked(saveItem).mock.calls[0][1];
	expect(saved.layers[0].cells!.custom_18!.east).toEqual([null, null]);
	expect(saved.coverage).toContain('custom_18/east/0');
	expect(saved.coverage).toContain('custom_18/east/1');
	ctx.rec.manifest.items[1] = saved;
	expect(missingItemMoves(ctx.rec.manifest, saved.id, 'anchor')).toEqual([]);
});

test.each([false, true])(
	'matches close generated dyes and flags a distant frame when the standing dyes are unsaved: %s',
	async (unsaved) => {
		const ctx = await fixture(8),
			item = ctx.rec.manifest.items[1];
		const approved = [...ctx.project.images.values()][1],
			standing = await cellHash(approved);
		item.layers[0].cells!.stand_any_name!.east = [standing];
		if (unsaved) {
			item.materials = [];
			ctx.rec.manifest.materials = ctx.rec.manifest.materials.filter((m) => m.owner !== item.id);
		}
		const stored = structuredClone(ctx.rec);
		vi.mocked(saveItem).mockImplementationOnce(async (_id, _item, _images, _ladder, guard) =>
			guard!(stored)
		);
		ledger.colors = Array.from({ length: 8 }, (_, i) =>
			i === 3 ? [220, 220, 220, 255] : [113, 122, 125, 255]
		);

		await animateAnchoredItem(ctx, item, 'custom_18', ['east'], 77);
		const [, saved, images] = vi.mocked(saveItem).mock.calls[0],
			frames = saved.layers[0].cells!.custom_18!.east!;
		const at = (18 * 64 + 20) * 4;
		expect(images.get(frames[0]!)!.data.slice(at, at + 4)).toEqual(
			new Uint8ClampedArray([120, 120, 120, 255])
		);
		expect(images.get(frames[3]!)!.data.slice(at, at + 4)).toEqual(
			new Uint8ClampedArray([220, 220, 220, 255])
		);
		expect(saved.qa?.clips?.['custom_18/east']).toMatchObject({
			status: 'warn',
			maxPaletteDist: 100
		});
		expect(stored.manifest.materials.find((m) => m.owner === saved.id)?.ramp).toEqual(['#787878']);
		expect(saved.materials).toEqual(
			stored.manifest.materials.filter((m) => m.owner === saved.id).map((m) => m.id)
		);
		const raw = await decodePngBytes(
			new Uint8Array(
				await ledger.blobs.get(ledger.records[0].jobs[0].results[1].sha)!.arrayBuffer()
			)
		);
		expect(raw.data.slice(at, at + 4)).toEqual(new Uint8ClampedArray([113, 122, 125, 255]));
	}
);

// A standing id that no longer names a one-frame clip also redraws from the rest design (itemDesignClip).
test.each([
	['no standing clip', undefined],
	['a stale standing id', 'removed_standing']
])(
	'a redraw from the registered rest design snaps to that design and derives its dyes (%s)',
	async (_, standing) => {
		const ctx = await fixture(8),
			m = ctx.rec.manifest,
			item = m.items[1];
		// An item posed from the rest design has no standing clip; its design is its dressed reference on the rest body.
		const body = m.items[0].layers[0].cells!.stand_any_name!.east![0]!;
		m.rig.rest = { east: { image: body, keypoints: [] }, west: { image: body, keypoints: [] } };
		const reference = toChroma(ctx.project.images.get(body)!, 'green');
		for (const x of [20, 21]) reference.data.set([120, 120, 120, 255], (18 * 64 + x) * 4);
		const hash = await cellHash(reference);
		ctx.project.images.set(hash, reference);
		ledger.blobs.set(
			hash.slice(7),
			new Blob([(await encodePngBytes(reference)) as Uint8Array<ArrayBuffer>])
		);
		item.route = 'skeleton-pose';
		if (standing) item.standing = standing;
		else delete item.standing;
		item.dressed = { east: hash, west: hash };
		item.layers[0].cells = {};
		item.coverage = [];
		item.materials = [];
		m.materials = m.materials.filter((material) => material.owner !== item.id);
		const stored = structuredClone(ctx.rec);
		vi.mocked(saveItem).mockImplementationOnce(async (_id, _item, _images, _ladder, guard) =>
			guard!(stored)
		);
		ledger.colors = Array.from({ length: 8 }, () => [113, 122, 125, 255]);

		await animateAnchoredItem(ctx, item, 'custom_18', ['east'], 77);
		const [, saved, images] = vi.mocked(saveItem).mock.calls[0],
			frames = saved.layers[0].cells!.custom_18!.east!;
		const at = (18 * 64 + 20) * 4;
		expect(images.get(frames[0]!)!.data.slice(at, at + 4)).toEqual(
			new Uint8ClampedArray([120, 120, 120, 255])
		);
		expect(stored.manifest.materials.find((m) => m.owner === saved.id)?.ramp).toEqual(['#787878']);
	}
);

test('changing the item’s outfit rules while its move generates keeps the finished frames', async () => {
	const ctx = await fixture(),
		item = ctx.rec.manifest.items[1],
		stored = structuredClone(ctx.rec);
	stored.manifest.items[1].untucks = ['hair'];
	stored.manifest.items[1].keepInHand = true;
	const save = vi.mocked(saveItem);
	save.mockImplementationOnce(async (_id, _item, _images, _ladder, guard) => guard!(stored));
	await animateAnchoredItem(ctx, item, 'custom_18', ['east'], 99);
	expect(save.mock.calls.at(-1)![1].layers[0].cells!.custom_18?.east).toHaveLength(18);
	expect(save.mock.calls.at(-1)![1]).toMatchObject({ untucks: ['hair'], keepInHand: true });
});
