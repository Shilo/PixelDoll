import { accountBalance } from './account-fixture.ts';
import { afterEach, expect, test, vi } from 'vitest';
import {
	addMove,
	assertReframedMoveReplay,
	b64,
	bodyPaletteRepairPlan,
	measurementRecoveryPlan,
	moveMotionRequest,
	parallelGeneration,
	resolveMoveCandidate,
	reviewMoveRecovery,
	reviewMoveResults,
	run,
	type MoveSpec
} from '../../src/studio/create.ts';
import {
	Queue,
	queue,
	requestIdentity,
	type Deps,
	type JobRec
} from '../../src/lib/pixellab/queue.ts';
import { ApiError } from '../../src/lib/pixellab/client.ts';
import { BASE_ANIMS, baseAnimation, png, routes } from '../../src/lib/pixellab/routes.ts';
import { LABELS, authoredPoses, fromApi, toApi } from '../../src/lib/rig/poses.ts';
import { repairBodyPalette } from '../../src/lib/rig/palette.ts';
import { rawClip } from '../../src/lib/rig/clips.ts';
import { reframeCharacter } from '../../src/lib/rig/reframe.ts';
import { cellHash, type Keypoint } from '../../src/lib/rig/rig.ts';
import { makeImg, base64ToBytes, decodePng } from '../../src/lib/image/png.ts';
import { encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { sha256 } from '../../src/lib/image/hash.ts';
import * as db from '../../src/lib/store/db.ts';
import * as projects from '../../src/lib/store/project.ts';
import type { Manifest } from '../../src/lib/store/manifest.ts';
import * as itemRun from '../../src/lib/items/run.ts';
import * as characterLink from '../../src/studio/pixelLabCharacterLink.ts';
import { CURRENT_FORMAT } from '../../src/lib/store/manifest.ts';

afterEach(() => vi.restoreAllMocks());
async function fixture(
	palette: boolean | 'partial' | 'broad' | 'feet' = false,
	/** `managed-walk`: a described walk on the managed character whose motion sent back a standing view first that is not ours
	 *  (an outfit the registered view had), the shape of the 2026-11-23 report. */
	motionRoute?: 'text' | 'walk' | 'managed-walk'
) {
	// 'feet' raises every generated silhouette 2 px: a warning-only body, like a seated pose, with no color drift.
	const feet = palette === 'feet';
	if (feet) palette = false;
	const count = motionRoute === 'walk' || motionRoute === 'managed-walk' ? 8 : 4;
	const im = makeImg(64, 64);
	for (let y = 10; y < 60; y++)
		for (let x = 25; x < 39; x++) im.data.set([180, 140, 120, 255], (y * 64 + x) * 4);
	if (palette) im.data.set([0, 0, 0, 255], (10 * 64 + 25) * 4);
	const hash = await cellHash(im),
		points: Keypoint[] = LABELS.map((label, i) => ({
			label,
			x: 0.3 + i * 0.01,
			y: 0.3 + i * 0.015
		})),
		dirs = ['south', 'east', 'north', 'west'] as const;
	const rig: Manifest['rig'] = {
		cell: { w: 64, h: 64 },
		pivot: { x: 32, y: 60 },
		baseHash: hash,
		baseItem: 'base',
		directions: dirs.map((id) => ({ id })),
		animations: [
			{
				id: 'idle',
				cells: count,
				loop: true,
				frames: Array.from({ length: count }, (_, cell) => ({ cell, ms: 100 })),
				sources: Object.fromEntries(
					dirs.map((d) => [
						d,
						{
							route: 'skeleton-v3',
							reference: hash,
							keypoints: Array.from({ length: count }, () => points),
							measured: Array.from({ length: count }, () => points),
							motion: 'old',
							provenance: []
						}
					])
				)
			}
		],
		rest: Object.fromEntries(dirs.map((d) => [d, { image: hash, keypoints: points }]))
	};
	const manifest: Manifest = {
		format: CURRENT_FORMAT,
		name: 'Recover',
		app: '',
		rig,
		slots: [],
		materials: [],
		presets: [],
		items: [
			{
				id: 'base',
				name: 'Body',
				slot: 'body',
				status: 'accepted',
				mirror: 'generate',
				prompt: 'body',
				materials: [],
				baseHash: hash,
				provenance: [],
				layers: [
					{
						id: 'main',
						role: 'fg',
						z: 0,
						cells: {
							idle: Object.fromEntries(
								dirs.map((d) => [d, Array.from({ length: count }, () => hash)])
							)
						}
					}
				]
			}
		]
	};
	let saved: projects.StoredProject = {
		id: 'rig-recover',
		savedAt: 'old',
		origin: 'studio',
		manifest,
		character: { id: 'managed', looks: 'body' },
		skeletons: {},
		rigQa: { warnings: [] }
	};
	const before = structuredClone(saved),
		records = new Map<string, JobRec>(),
		blobs = new Map<string, Blob>(),
		expected = new Map<string, Keypoint[]>();
	let time = 10,
		posts = 0,
		inflight = 0,
		maxInflight = 0,
		bad = false,
		failOnce = false;
	blobs.set(
		hash.slice(7),
		new Blob([(await encodePngBytes(im)) as Uint8Array<ArrayBuffer>], { type: 'image/png' })
	);
	const spec: MoveSpec = {
		id: 'idle',
		action:
			motionRoute === 'text'
				? undefined
				: motionRoute === 'managed-walk'
					? 'walk'
					: (motionRoute ?? 'idle'),
		...(motionRoute === 'text' ? { text: 'wave slowly' } : {}),
		...(motionRoute === 'managed-walk' ? { motionSource: 'managed' as const } : {}),
		frames: count,
		items: [],
		seed: 23,
		replace: true,
		dirs: ['east', 'west'],
		poseStyle: 'visible-side-v1'
	};
	const lostIds: string[] = [];
	for (const [di, d] of (['east', 'west'] as const).entries()) {
		const keypoints = motionRoute
				? Array.from({ length: count }, () => toApi(fromApi(points, rig.cell), rig.cell))
				: authoredPoses('idle', fromApi(points, rig.cell), d, 64, spec.poseStyle).map((p) =>
						toApi(p, rig.cell)
					),
			outputs = [],
			frames = [];
		for (let i = 0; i < count; i++) {
			const frame = structuredClone(im);
			frame.data[(10 * 64 + 26) * 4] = 181 + di * 4 + i;
			if (feet)
				for (let y = 58; y < 60; y++)
					for (let x = 25; x < 39; x++) frame.data.set([0, 0, 0, 0], (y * 64 + x) * 4);
			if (palette && d === 'west' && i > 0)
				for (let j = 0; j < (palette === 'partial' ? 40 : palette === 'broad' ? 60 : 30); j++) {
					const x = 25 + (j % 14),
						y = 12 + Math.floor(j / 14);
					frame.data.set(
						palette === 'partial' && j >= 5 ? [40, 0, 0, 255] : [13, 5, 2, 255],
						(y * 64 + x) * 4
					);
				}
			frames.push(frame);
			const bytes = await encodePngBytes(frame),
				sha = await sha256(bytes);
			blobs.set(sha, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
			outputs.push({ label: String(i), sha });
			expected.set(sha, keypoints[i]);
			const measurement = await requestIdentity(routes.estimateSkeleton(png(await b64(frame))));
			if (d === 'west') {
				const id = 'old-' + i;
				lostIds.push(id);
				records.set(id, {
					id,
					method: 'POST',
					endpoint: '/estimate-skeleton',
					label: id,
					...measurement,
					state: i < 2 ? 'lost' : 'canceled',
					...(i >= 2 ? { autoCanceledAttempts: [23] } : {}),
					createdAt: time++,
					attempts: 1,
					nextAt: 0,
					jobs: [],
					gens: 0,
					usd: 0,
					error: 'HTTP 500'
				});
			}
		}
		if (palette && palette !== 'broad' && d === 'west') {
			const fixed = repairBodyPalette(im, frames);
			for (let i = 0; i < fixed.frames.length; i++)
				expected.set(await sha256(await encodePngBytes(fixed.frames[i])), keypoints[i]);
		}
		if (motionRoute) {
			const motionResults = [];
			if (motionRoute === 'text') motionResults.push({ label: '0', sha: hash.slice(7) });
			if (motionRoute === 'managed-walk') {
				const outfit = structuredClone(im);
				for (let y = 20; y < 30; y++)
					for (let x = 22; x < 42; x++) outfit.data.set([40, 90, 160, 255], (y * 64 + x) * 4);
				const bytes = await encodePngBytes(outfit),
					sha = await sha256(bytes);
				blobs.set(sha, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
				motionResults.push({ label: '0', sha });
			}
			for (let index = 0; index < count; index++) {
				const frame = structuredClone(im);
				frame.data[(10 * 64 + 26) * 4] = 200 + di * 8 + index;
				const bytes = await encodePngBytes(frame),
					sha = await sha256(bytes),
					measurement = routes.estimateSkeleton(png(await b64(frame))),
					id = `motion-check-${d}-${index}`;
				blobs.set(sha, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
				motionResults.push({ label: String(motionResults.length), sha });
				records.set(id, {
					id,
					label: id,
					method: 'POST',
					endpoint: measurement.path,
					...(await requestIdentity(measurement)),
					state: 'done',
					createdAt: time++,
					attempts: 1,
					nextAt: 0,
					jobs: [],
					response: { keypoints: points },
					gens: 0.1,
					usd: 0
				});
			}
			const request =
				motionRoute === 'managed-walk'
					? moveMotionRequest(saved, spec, d)
					: routes.animateCharacter(
							motionRoute === 'walk'
								? baseAnimation('skeleton-v3', 'managed', BASE_ANIMS[1], [d], spec.seed)
								: {
										character_id: 'managed',
										mode: 'pixminimax',
										action_description: `${spec.text}, unarmed, no weapon, no props, no other people, no effects`,
										frame_count: count,
										keep_first_frame: false,
										animation_name: spec.id,
										directions: [d],
										seed: spec.seed
									}
						);
			records.set('motion-' + d, {
				id: 'motion-' + d,
				label: 'motion ' + d,
				method: 'POST',
				endpoint: request.path,
				...(await requestIdentity(request)),
				state: 'done',
				createdAt: time++,
				attempts: 1,
				nextAt: 0,
				jobs: [
					{ id: 'remote-motion-' + d, status: 'completed', done: true, results: motionResults }
				],
				response: { directions: [d] },
				gens: 1,
				usd: 0
			});
		}
		const raw = rawClip({
			first: await b64(im),
			rest: points,
			keypoints,
			description: 'body',
			action: 'breathing idle, empty hands, no weapon, no props, no effects',
			dir: d,
			seed: spec.seed + 101
		});
		records.set('raw-' + d, {
			id: 'raw-' + d,
			label: 'raw ' + d,
			method: 'POST',
			endpoint: raw.path,
			...(await requestIdentity(raw)),
			state: 'done',
			createdAt: time++,
			attempts: 1,
			nextAt: 0,
			jobs: [{ id: 'remote-' + d, status: 'completed', done: true, results: outputs }],
			gens: 3,
			usd: 0
		});
	}
	const deps: Partial<Deps> = {
		locks: null,
		online: () => true,
		now: () => ++time,
		put: async (id, r) => {
			records.set(id, structuredClone(r));
		},
		get: async (id) => structuredClone(records.get(id)),
		all: async () => [...records.values()].map((r) => structuredClone(r)),
		putBlob: async (bytes) => {
			const h = await sha256(bytes);
			blobs.set(h, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
			return h;
		},
		getBlob: async (h) => blobs.get(h),
		claimEstimate: async (r, choose) => {
			const prior = choose([...records.values()].map((v) => structuredClone(v)));
			if (prior) return prior;
			if (records.has(r.id)) throw Error('duplicate');
			records.set(r.id, structuredClone(r));
			return r;
		},
		api: async <T>(_key: string, _method: string, path: string, body?: unknown): Promise<T> => {
			if (path === '/balance') return accountBalance as T;
			expect(path).toBe('/estimate-skeleton');
			posts++;
			inflight++;
			maxInflight = Math.max(maxInflight, inflight);
			await new Promise((r) => setTimeout(r, 1));
			const h = await sha256(base64ToBytes((body as { image: { base64: string } }).image.base64));
			inflight--;
			if (failOnce) {
				failOnce = false;
				throw new ApiError(500, 'retry', 'HTTP 500');
			}
			const ps = expected.get(h)!;
			expect(ps).toBeTruthy();
			return {
				keypoints: ps.map((p) => ({
					...p,
					x: bad && p.label.includes('ARM') ? Math.min(1, p.x + 0.2) : p.x
				})),
				usage: { type: 'generations', generations: 0.1 }
			} as T;
		}
	};
	const q = new Queue(deps);
	q.setKey('synthetic-key');
	await q.load();
	const finishOriginalChecks = async () => {
		for (const raw of [...records.values()].filter(
			(r) => r.endpoint === '/animate-with-skeleton-v3'
		))
			for (const out of raw.jobs[0].results) {
				const bytes = new Uint8Array(await blobs.get(out.sha)!.arrayBuffer());
				const request = routes.estimateSkeleton(
					png(
						await b64(
							await (await import('../../src/lib/image/png.ts')).decodePng(new Blob([bytes]))
						)
					)
				);
				await q.enqueue(request, { estimateRetry: { id: 'original-checks', recordIds: lostIds } });
				await q.tick();
			}
	};
	vi.spyOn(queue, 'snapshot').mockImplementation(() => q.snapshot());
	vi.spyOn(queue, 'settled').mockImplementation((id) => q.settled(id));
	// Queue.tick() returns early while another tick's work() runs, so this wake-up relies on work() awaiting only microtasks
	// (fake storage and API). If work() ever awaits a timer or real IndexedDB, a lost wake-up leaves the job queued and the test fails loudly.
	const enqueue = vi.spyOn(queue, 'enqueue').mockImplementation(async (...args) => {
		const r = await q.enqueue(...args);
		queueMicrotask(() => void q.tick());
		return r;
	});
	vi.spyOn(projects, 'loadProject').mockImplementation(async () => {
		const rec = structuredClone(saved);
		return { rec, project: { manifest: rec.manifest, images: new Map([[hash, im]]) } };
	});
	vi.spyOn(db, 'updateCharacter').mockImplementation(async (_id, _blobs, change) => {
		saved = change(structuredClone(saved)) as projects.StoredProject;
	});
	vi.spyOn(db, 'get').mockImplementation(async () => structuredClone(saved));
	vi.spyOn(db, 'getBlob').mockImplementation(async (h) => blobs.get(h));
	const publishedReceipts = new Map<string, unknown>();
	const put = vi.spyOn(db, 'put').mockResolvedValue(undefined),
		update = vi
			.spyOn(db, 'update')
			.mockImplementation(async (_s, _id, fn, ...options: unknown[]) => {
				const previous = structuredClone(saved);
				const preserve = options[1] as
					| ((
							previous: projects.StoredProject,
							related: unknown[]
					  ) => { key: string; record: unknown } | undefined)
					| undefined;
				const archived = preserve?.(previous, []);
				saved = fn(previous) as projects.StoredProject;
				if (archived) publishedReceipts.set(archived.key, archived.record);
			});
	return {
		spec,
		q,
		records,
		blobs,
		lostIds,
		finishOriginalChecks,
		before,
		saved: () => saved,
		posts: () => posts,
		max: () => maxInflight,
		enqueue,
		put,
		update,
		publishedReceipts,
		bad: () => {
			bad = true;
		},
		failCheck: () => {
			failOnce = true;
		},
		changeRig: () => {
			saved.manifest.rig.pivot.x++;
		},
		addItem: () => {
			const it = structuredClone(saved.manifest.items[0]);
			it.id = 'hat';
			it.slot = 'head';
			it.route = 'skeleton-pose';
			it.key = 'green';
			it.dressed = Object.fromEntries(
				Object.entries(saved.manifest.rig.rest!).map(([dir, view]) => [dir, view.image])
			);
			saved.manifest.items.push(it);
			spec.items = ['hat'];
		},
		recovery: async () => {
			const plan = await measurementRecoveryPlan('rig-recover', spec);
			return {
				...spec,
				measurementRecovery: {
					id: 'explicit-review',
					recordIds: plan.recordIds,
					checkHashes: plan.checkHashes,
					rigVersion: plan.rigVersion
				}
			};
		}
	};
}

function addUnrelatedMove(record: projects.StoredProject) {
	const animation = structuredClone(record.manifest.rig.animations[0]);
	const original = animation.id;
	animation.id = 'another-move';
	record.manifest.rig.animations.push(animation);
	for (const layer of record.manifest.items.find(
		(item) => item.id === record.manifest.rig.baseItem
	)!.layers)
		layer.cells![animation.id] = structuredClone(layer.cells![original]);
}

test.each(['new', 'partial', 'mirrored', 'kept'] as const)(
	'publishes a %s move without requiring pixels in untouched sparse or implicit views',
	async (mode) => {
		const f = await fixture(mode === 'kept' ? 'feet' : false);
		await f.finishOriginalChecks();
		const record = f.saved(),
			rig = record.manifest.rig,
			layer = record.manifest.items[0].layers[0];
		addUnrelatedMove(record);
		layer.cells!['another-move'].east = Array(4).fill(null);
		delete layer.cells!['another-move'].north;
		delete layer.cells!['another-move'].west;
		if (mode === 'new') {
			rig.directions = [{ id: 'east' }, { id: 'west' }];
			rig.animations[0].id = 'old-idle';
			layer.cells!['old-idle'] = layer.cells!.idle;
			delete layer.cells!.idle;
			f.spec.replace = false;
		} else {
			layer.cells!.idle.south = Array(4).fill(null);
			if (mode === 'mirrored') {
				rig.directions.find((direction) => direction.id === 'west')!.mirrorOf = 'east';
				delete layer.cells!.idle.west;
				f.spec.dirs = ['east'];
			}
		}
		const before = structuredClone(record),
			posts = f.posts();
		const spec =
			mode === 'kept'
				? keepConsent(f.spec, (await reviewMoveRecovery('rig-recover', f.spec)).keep!)
				: f.spec;
		await addMove('rig-recover', spec);
		const saved = f.saved(),
			cells = saved.manifest.items[0].layers[0].cells!;
		expect(cells['another-move']).toEqual(
			before.manifest.items[0].layers[0].cells!['another-move']
		);
		expect(
			saved.manifest.rig.animations.find((animation) => animation.id === 'another-move')
		).toEqual(before.manifest.rig.animations.find((animation) => animation.id === 'another-move'));
		for (const direction of ['east', 'west'] as const)
			expect(cells[f.spec.id][direction]?.filter(Boolean)).toHaveLength(4);
		if (mode === 'mirrored')
			for (let cell = 0; cell < 4; cell++) {
				const images = await Promise.all(
					(['east', 'west'] as const).map(async (direction) => {
						const hash = cells.idle[direction]![cell]!.slice(7);
						const blob = f.blobs.get(hash) ?? f.put.mock.calls.find((call) => call[1] === hash)![2];
						return decodePng(blob as Blob);
					})
				);
				const [east, west] = images;
				for (let row = 0; row < east.h; row++)
					for (let column = 0; column < east.w; column++) {
						const source = (row * east.w + column) * 4;
						const reflected = (row * west.w + west.w - 1 - column) * 4;
						expect(west.data.slice(reflected, reflected + 4)).toEqual(
							east.data.slice(source, source + 4)
						);
					}
				for (const [label, point] of Object.entries(saved.skeletons![`idle/east/${cell}`]))
					expect(saved.skeletons![`idle/west/${cell}`][label]).toEqual({
						...point,
						x: rig.cell.w - point.x
					});
			}
		if (mode === 'new')
			expect(cells['old-idle']).toEqual(before.manifest.items[0].layers[0].cells!['old-idle']);
		else {
			expect(cells.idle.south).toEqual(before.manifest.items[0].layers[0].cells!.idle.south);
			expect(cells.idle.north).toEqual(before.manifest.items[0].layers[0].cells!.idle.north);
		}
		expect(f.posts()).toBe(posts);
	}
);

test.each(['playlist', 'anchor'] as const)(
	'refuses invalid untouched %s structure before publishing a move',
	async (kind) => {
		const f = await fixture();
		await f.finishOriginalChecks();
		const record = f.saved();
		addUnrelatedMove(record);
		if (kind === 'playlist') record.manifest.rig.animations[1].frames[0].ms = 0;
		else
			record.manifest.rig.anchors = {
				hand_r: { 'another-move': { south: [[1, 1]] } }
			};
		const before = structuredClone(record),
			posts = f.posts();
		await expect(addMove('rig-recover', f.spec)).rejects.toThrow(
			kind === 'playlist' ? 'another-move: bad frame' : 'anchor hand_r another-move/south'
		);
		expect(f.saved()).toEqual(before);
		expect(f.posts()).toBe(posts);
	}
);

test('a missing cached raw frame cannot publish a partial move or buy a replacement during recovery', async () => {
	const f = await fixture();
	await f.finishOriginalChecks();
	const spec = await f.recovery(),
		before = structuredClone(f.saved()),
		posts = f.posts();
	f.records.get('raw-east')!.jobs[0].results.splice(1, 1);
	await f.q.sync();
	await expect(addMove('rig-recover', spec)).rejects.toThrow();
	expect(f.saved()).toEqual(before);
	expect(f.posts()).toBe(posts);
	expect(f.enqueue).not.toHaveBeenCalled();
});

test('a rig change at the publication transaction preserves the current record without a recovery receipt', async () => {
	const f = await fixture();
	await f.finishOriginalChecks();
	const spec = await f.recovery(),
		before = structuredClone(f.saved()),
		posts = f.posts();
	f.update.mockImplementationOnce(async (_store, _id, change) => {
		f.changeRig();
		change(structuredClone(f.saved()));
	});
	await expect(addMove('rig-recover', spec)).rejects.toThrow(
		'changed in another tab before the move could be saved'
	);
	before.manifest.rig.pivot.x++;
	expect(f.saved()).toEqual(before);
	expect(f.saved().moveRecovery).toBeUndefined();
	expect(f.posts()).toBe(posts);
});

test('review is API-free and finds only exact cached raw-frame checks with honest estimates', async () => {
	const f = await fixture(),
		plan = await measurementRecoveryPlan('rig-recover', f.spec);
	expect(plan).toMatchObject({ recordIds: f.lostIds.sort(), checks: 8, gens: 0.8, usd: 0.04104 });
	expect(plan.rawHashes).toHaveLength(2);
	expect(f.enqueue).not.toHaveBeenCalled();
	expect(f.posts()).toBe(0);
});

test('recovery reads only selected standing and cached raw images, never the full equipment project', async () => {
	const f = await fixture();
	vi.mocked(projects.loadProject).mockRejectedValue(
		new Error('Unrelated equipment must not be decoded')
	);
	const plan = await measurementRecoveryPlan('rig-recover', f.spec);
	expect(plan.recordIds).toEqual(f.lostIds.sort());
	expect(projects.loadProject).not.toHaveBeenCalled();
	expect(db.getBlob).toHaveBeenCalledTimes(9);
	expect(f.enqueue).not.toHaveBeenCalled();
});

test('one combined review skips color work while joint checks are unfinished and decodes repeated images once', async () => {
	const f = await fixture(),
		first = f.records.get('raw-west')!.jobs[0].results[0].sha;
	for (const raw of ['raw-east', 'raw-west'])
		for (const result of f.records.get(raw)!.jobs[0].results) result.sha = first;
	await f.q.sync();
	const review = await reviewMoveRecovery('rig-recover', f.spec);
	expect(review.recovery).toMatchObject({ recordIds: ['old-0'], checks: 1 });
	expect(review.colorRepair).toBeUndefined();
	expect(db.getBlob).toHaveBeenCalledTimes(2);
	expect(f.enqueue).not.toHaveBeenCalled();
});

test('recovery cannot reuse a custom start without its cached joint check', async () => {
	const f = await fixture();
	const start = makeImg(64, 64);
	start.data.set([120, 140, 180, 255], (32 * 64 + 32) * 4);
	const review = await reviewMoveRecovery('rig-recover', {
		...f.spec,
		animation: {
			model: 'skeleton-v3',
			references: { east: { start: { width: 64, height: 64, base64: await b64(start) } } }
		}
	});
	expect(review).toMatchObject({
		unavailable: 'Cached body reuse requires completed joint checks.'
	});
	expect(review.recovery).toBeUndefined();
	expect(review.keep).toBeUndefined();
	expect(review.colorRepair).toBeUndefined();
	expect(f.enqueue).not.toHaveBeenCalled();
});

test('paid move continuation prices an unbought custom start without losing loop or frame count', async () => {
	const f = await fixture();
	const start = makeImg(64, 64);
	start.data.set([120, 140, 180, 255], (32 * 64 + 32) * 4);
	const animation = { model: 'skeleton-v3', frameCount: 6, loop: true } as const;
	const spec = { ...f.spec, animation };
	const baseline = (await reviewMoveResults('rig-recover', spec))!;
	const withStart = {
		...animation,
		references: { east: { start: { width: 64, height: 64, base64: await b64(start) } } }
	};
	const review = (await reviewMoveResults('rig-recover', { ...spec, animation: withStart }))!;
	expect(review.options[0].gens).toBeCloseTo(baseline.options[0].gens + 0.1);
	expect(review.options[0]).toMatchObject({
		id: 'resume',
		spec: { animation: withStart, items: [] }
	});
	expect(f.enqueue).not.toHaveBeenCalled();
});

test('combined review distinguishes ineligibility from real storage failures and does not cache across reviews', async () => {
	const f = await fixture();
	expect(await reviewMoveRecovery('rig-recover', { ...f.spec, action: undefined })).toEqual({});
	f.records.delete('raw-west');
	await f.q.sync();
	expect((await reviewMoveRecovery('rig-recover', f.spec)).unavailable).toContain('unavailable');
	vi.mocked(db.getBlob).mockRejectedValue(new Error('Storage read failed'));
	await expect(reviewMoveRecovery('rig-recover', f.spec)).rejects.toThrow('Storage read failed');
	expect(f.posts()).toBe(0);
});

test('combined review shares image reads with color checking after all original joint checks finish', async () => {
	const f = await fixture(true);
	await f.finishOriginalChecks();
	vi.mocked(db.getBlob).mockClear();
	const before = f.posts(),
		review = await reviewMoveRecovery('rig-recover', f.spec);
	expect(review.recovery).toBeUndefined();
	expect(review.colorRepair).toMatchObject({ directions: ['west'], changedPixels: 90, checks: 3 });
	expect(db.getBlob).toHaveBeenCalledTimes(9);
	expect(f.posts()).toBe(before);
});

test('completed original checks with no color drift need no recovery notice', async () => {
	const f = await fixture();
	await f.finishOriginalChecks();
	const before = f.posts();
	expect(await reviewMoveRecovery('rig-recover', f.spec)).toEqual({});
	await expect(bodyPaletteRepairPlan('rig-recover', f.spec)).rejects.toThrow(
		'No palette-only body failure'
	);
	expect(f.posts()).toBe(before);
});

test('broad color drift is an explained policy limit rather than a failed cached-frame check', async () => {
	const f = await fixture('broad');
	await f.finishOriginalChecks();
	const before = f.posts(),
		review = await reviewMoveRecovery('rig-recover', f.spec);
	// Color matching's limit no longer hides the free Keep choice for the warning-only frames.
	expect(review.unavailable).toBe(
		'Too much color drift for a small palette repair. Existing artwork was kept.'
	);
	expect(review.colorRepair).toBeUndefined();
	expect(review.keep?.directions.find((d) => d.dir === 'west')?.warnings.join(' ')).toContain(
		'palette similarity'
	);
	expect(f.posts()).toBe(before);
});

/** The trial shape: a brand-new authored move covering every drawn view, with no replace flag. */
function asNewMove(record: projects.StoredProject) {
	const rig = record.manifest.rig;
	rig.directions = rig.directions.filter((d) => d.id === 'east' || d.id === 'west');
	rig.animations = [];
	for (const item of record.manifest.items)
		for (const layer of item.layers) delete layer.cells!.idle;
}
const keepConsent = (spec: MoveSpec, plan: { qaHash: string; rigVersion: string }): MoveSpec => ({
	...spec,
	items: [],
	measurementRecovery: {
		id: 'keep-review',
		recordIds: [],
		checkHashes: [],
		rigVersion: plan.rigVersion,
		keep: { qaHash: plan.qaHash }
	}
});
/** Numbers-only body results are staged for a free Save or Discard instead of thrown away (soft gates); this discards it. */
function discardStaged(record: projects.StoredProject, before: projects.StoredProject) {
	expect(record.manifest).toEqual(before.manifest);
	expect(record.moveReviews?.idle?.spec).toMatchObject({ items: [], reviewBeforePublish: true });
	delete record.moveReviews;
	expect(record).toEqual(before);
}
const cellsOf = (record: projects.StoredProject, item: string, dir: 'east' | 'west' | 'south') =>
	record.manifest.items.find((i) => i.id === item)!.layers[0].cells?.idle?.[dir];

test('warning-only cached body is staged, then reviewed free and kept exactly, body only, with no request', async () => {
	const f = await fixture('feet');
	f.addItem();
	await f.finishOriginalChecks();
	const posts = f.posts(),
		before = structuredClone(f.saved());
	await expect(addMove('rig-recover', await f.recovery())).resolves.toMatchObject({
		moveReview: 'idle'
	});
	discardStaged(f.saved(), before);
	const calls = f.enqueue.mock.calls.length,
		review = await reviewMoveRecovery('rig-recover', f.spec);
	expect(review.recovery).toBeUndefined();
	const keep = review.keep!;
	expect(keep.directions.map((d) => d.dir)).toEqual(['east', 'west']);
	for (const view of keep.directions) {
		expect(view.frames).toHaveLength(4);
		expect(view.warnings).toEqual([
			`idle/${view.dir}: silhouette bottom differs up to 2 px from standing reference`
		]);
	}
	expect(keep.rawHashes).toEqual([
		f.records.get('raw-east')!.requestHash,
		f.records.get('raw-west')!.requestHash
	]);
	// Equipment must never ride along on a free Keep.
	await expect(
		addMove('rig-recover', { ...keepConsent(f.spec, keep), items: f.spec.items })
	).rejects.toThrow('saves only the body');
	await expect(
		addMove('rig-recover', keepConsent(f.spec, { ...keep, qaHash: '0'.repeat(64) }))
	).rejects.toThrow('changed since review');
	expect(f.saved()).toEqual(before);
	// Views the user just kept despite their numbers are not offered a paid redraw as the follow-up.
	expect((await addMove('rig-recover', keepConsent(f.spec, keep))).qualityDirs).toBeUndefined();
	expect(f.enqueue.mock.calls).toHaveLength(calls);
	expect(f.posts()).toBe(posts);
	const saved = f.saved();
	expect(saved.moveRecovery?.id).toBe('keep-review');
	for (const view of keep.directions)
		expect(cellsOf(saved, 'base', view.dir as 'east' | 'west')).toEqual(
			await Promise.all(view.frames.map((frame) => cellHash(frame)))
		);
	// The accepted replacement hides old equipment only on the replaced views.
	expect(cellsOf(saved, 'hat', 'east')).toBeUndefined();
	expect(cellsOf(saved, 'hat', 'south')).toEqual(cellsOf(before, 'hat', 'south'));
	expect((saved.rigQa as { warnings: string[] }).warnings).toContain(
		'idle/east: silhouette bottom differs up to 2 px from standing reference'
	);
});

test.each(['text', 'walk'] as const)(
	'%s warning-only body replays completed motion and exact requested poses on Keep without any enqueue',
	async (route) => {
		const f = await fixture('feet', route);
		await f.finishOriginalChecks();
		const before = structuredClone(f.saved()),
			posts = f.posts();
		await expect(measurementRecoveryPlan('rig-recover', f.spec)).rejects.toThrow(
			'original authored body-repair settings'
		);
		await expect(addMove('rig-recover', f.spec)).resolves.toMatchObject({ moveReview: 'idle' });
		discardStaged(f.saved(), before);
		expect(f.posts()).toBe(posts);
		const calls = f.enqueue.mock.calls.length,
			review = await reviewMoveRecovery('rig-recover', f.spec),
			keep = review.keep!;
		expect(review.recovery).toBeUndefined();
		expect(keep.directions.map((direction) => direction.dir)).toEqual(['east', 'west']);
		expect(keep.rawHashes).toEqual([
			f.records.get('motion-east')!.requestHash,
			f.records.get('raw-east')!.requestHash,
			f.records.get('motion-west')!.requestHash,
			f.records.get('raw-west')!.requestHash
		]);
		await addMove('rig-recover', keepConsent(f.spec, keep));
		expect(f.enqueue.mock.calls).toHaveLength(calls);
		expect(f.posts()).toBe(posts);
		const animation = f.saved().manifest.rig.animations.find((entry) => entry.id === f.spec.id)!;
		for (const direction of keep.directions) {
			expect(direction.frames).toHaveLength(route === 'walk' ? 8 : 4);
			expect(direction.warnings).toContain(
				`idle/${direction.dir}: silhouette bottom differs up to 2 px from standing reference`
			);
			expect(cellsOf(f.saved(), 'base', direction.dir as 'east' | 'west')).toEqual(
				await Promise.all(direction.frames.map((frame) => cellHash(frame)))
			);
			expect(animation.sources![direction.dir]!.keypoints).toEqual(
				(f.records.get('raw-' + direction.dir)!.params as { keypoints: Keypoint[][] }).keypoints
			);
		}
	}
);

test('a cached motion check that completed without joints is bridged and disclosed; a lost one is never bridged', async () => {
	const f = await fixture('feet', 'text');
	await f.finishOriginalChecks();
	const check = f.records.get('motion-check-east-1')!;
	check.response = { keypoints: [] };
	await f.q.sync();
	const note = 'idle/east: joints of motion frame 2 of 4 were inferred from its neighbors';
	const keep = (await reviewMoveRecovery('rig-recover', f.spec)).keep!;
	expect(keep.directions.find((d) => d.dir === 'east')?.warnings).toContain(note);
	expect(keep.directions.find((d) => d.dir === 'west')?.warnings.join(' ')).not.toContain(
		'inferred'
	);
	const calls = f.enqueue.mock.calls.length;
	await addMove('rig-recover', keepConsent(f.spec, keep));
	expect(f.enqueue.mock.calls).toHaveLength(calls);
	const saved = f.saved();
	expect(saved.manifest.rig.animations[0].sources?.east?.motionBridged).toEqual([1]);
	expect((saved.rigQa as { warnings: string[] }).warnings).toContain(note);
	// A check that never completed is unknown, not a missing joint: nothing is inferred from it.
	const g = await fixture('feet', 'text');
	await g.finishOriginalChecks();
	g.records.set('motion-check-east-1', { ...g.records.get('motion-check-east-1')!, state: 'lost' });
	await g.q.sync();
	const lost = await reviewMoveRecovery('rig-recover', g.spec);
	expect(lost.keep).toBeUndefined();
	expect(lost.unavailable).toContain('no valid completed joint checks');
});

test.each(['text', 'walk'] as const)(
	'%s Keep refuses stale or missing motion cache without calls or publication',
	async (route) => {
		const f = await fixture('feet', route);
		await f.finishOriginalChecks();
		const keep = (await reviewMoveRecovery('rig-recover', f.spec)).keep!,
			before = structuredClone(f.saved()),
			posts = f.posts();
		await expect(
			addMove('rig-recover', { ...keepConsent(f.spec, keep), seed: f.spec.seed + 1 })
		).rejects.toThrow('original completed motion is unavailable');
		const missing = f.records.get('motion-west')!;
		f.records.delete(missing.id);
		await f.q.sync();
		expect((await reviewMoveRecovery('rig-recover', f.spec)).unavailable).toContain(
			'original completed motion is unavailable'
		);
		await expect(addMove('rig-recover', keepConsent(f.spec, keep))).rejects.toThrow(
			'original completed motion is unavailable'
		);
		expect(f.enqueue).not.toHaveBeenCalled();
		expect(f.posts()).toBe(posts);
		expect(f.saved()).toEqual(before);
	}
);

test.each(['motion-check', 'body-check', 'motion-image'] as const)(
	'described Keep refuses a missing %s and never offers paid joint recovery',
	async (missing) => {
		const f = await fixture('feet', 'text');
		await f.finishOriginalChecks();
		const keep = (await reviewMoveRecovery('rig-recover', f.spec)).keep!,
			before = structuredClone(f.saved()),
			posts = f.posts();
		if (missing === 'motion-image')
			f.blobs.delete(f.records.get('motion-west')!.jobs[0].results[1].sha);
		else if (missing === 'motion-check') f.records.delete('motion-check-west-0');
		else {
			const result = f.records.get('raw-west')!.jobs[0].results[0],
				frame = await decodePng(f.blobs.get(result.sha)!),
				hash = (await requestIdentity(routes.estimateSkeleton(png(await b64(frame))))).requestHash;
			for (const record of f.records.values())
				if (record.requestHash === hash) f.records.delete(record.id);
		}
		await f.q.sync();
		if (missing === 'motion-image')
			await expect(reviewMoveRecovery('rig-recover', f.spec)).rejects.toThrow('missing in storage');
		else {
			const review = await reviewMoveRecovery('rig-recover', f.spec);
			expect(review.keep).toBeUndefined();
			expect(review.recovery).toBeUndefined();
			expect(review.unavailable).toContain('joint checks');
		}
		await expect(addMove('rig-recover', keepConsent(f.spec, keep))).rejects.toThrow();
		expect(f.enqueue).not.toHaveBeenCalled();
		expect(f.posts()).toBe(posts);
		expect(f.saved()).toEqual(before);
	}
);

test('described Keep cannot enqueue motion removed after preflight', async () => {
	const f = await fixture('feet', 'text');
	await f.finishOriginalChecks();
	const keep = (await reviewMoveRecovery('rig-recover', f.spec)).keep!,
		before = structuredClone(f.saved()),
		posts = f.posts();
	await expect(
		addMove('rig-recover', keepConsent(f.spec, keep), (progress) => {
			if (progress.step === 'animate' && progress.done === 0)
				vi.spyOn(queue, 'snapshot').mockImplementation(() => ({
					...f.q.snapshot(),
					jobs: f.q.snapshot().jobs.filter((record) => record.id !== 'motion-west')
				}));
		})
	).rejects.toThrow('cannot generate or re-roll body artwork');
	expect(f.enqueue).not.toHaveBeenCalled();
	expect(f.posts()).toBe(posts);
	expect(f.saved()).toEqual(before);
});

test('a new authored move without replace can be kept from its cached frames', async () => {
	const f = await fixture('feet');
	await f.finishOriginalChecks();
	asNewMove(f.saved());
	const spec: MoveSpec = { ...f.spec, replace: undefined };
	const plan = await measurementRecoveryPlan('rig-recover', spec),
		unsaved = structuredClone(f.saved());
	await expect(
		addMove('rig-recover', {
			...spec,
			measurementRecovery: {
				id: 'reuse',
				recordIds: [],
				checkHashes: plan.checkHashes,
				rigVersion: plan.rigVersion
			}
		})
	).resolves.toMatchObject({ moveReview: 'idle' });
	discardStaged(f.saved(), unsaved);
	const calls = f.enqueue.mock.calls.length,
		posts = f.posts(),
		keep = (await reviewMoveRecovery('rig-recover', spec)).keep!;
	expect(keep.directions.map((d) => d.dir)).toEqual(['east', 'west']);
	await addMove('rig-recover', keepConsent(spec, keep));
	expect(f.enqueue.mock.calls).toHaveLength(calls);
	expect(f.posts()).toBe(posts);
	expect(f.saved().manifest.rig.animations.map((a) => a.id)).toEqual(['idle']);
	expect(cellsOf(f.saved(), 'base', 'east')).toHaveLength(4);
});

test('stale Keep consent is refused without spending or saving', async () => {
	const f = await fixture('feet');
	await f.finishOriginalChecks();
	const keep = (await reviewMoveRecovery('rig-recover', f.spec)).keep!,
		calls = f.enqueue.mock.calls.length,
		posts = f.posts();
	f.changeRig();
	const before = structuredClone(f.saved());
	await expect(addMove('rig-recover', keepConsent(f.spec, keep))).rejects.toThrow('changed');
	expect(f.enqueue.mock.calls).toHaveLength(calls);
	expect(f.posts()).toBe(posts);
	expect(f.saved()).toEqual(before);
});

test('missing or malformed measurements can never be kept', async () => {
	const f = await fixture('feet'),
		missing = await reviewMoveRecovery('rig-recover', f.spec);
	expect(missing.keep).toBeUndefined();
	expect(missing.recovery?.checks).toBeGreaterThan(0);
	await expect(
		addMove(
			'rig-recover',
			keepConsent(f.spec, { qaHash: 'a'.repeat(64), rigVersion: missing.recovery!.rigVersion })
		)
	).rejects.toThrow('joint-check outcome changed');
	expect(f.enqueue).not.toHaveBeenCalled();
	await f.finishOriginalChecks();
	const keep = (await reviewMoveRecovery('rig-recover', f.spec)).keep!;
	for (const r of f.records.values())
		if (r.endpoint === '/estimate-skeleton' && r.state === 'done') r.response = { keypoints: [] };
	await f.q.sync();
	await expect(reviewMoveRecovery('rig-recover', f.spec)).rejects.toThrow('invalid measurements');
	const calls = f.enqueue.mock.calls.length,
		posts = f.posts(),
		before = structuredClone(f.saved());
	await expect(addMove('rig-recover', keepConsent(f.spec, keep))).rejects.toThrow(
		'invalid measurements'
	);
	expect(f.enqueue.mock.calls).toHaveLength(calls);
	expect(f.posts()).toBe(posts);
	expect(f.saved()).toEqual(before);
});

test('explicit recovery reuses both body renders, checks sequentially and publishes genuine measured output', async () => {
	const f = await fixture(),
		spec = await f.recovery(),
		old = f.lostIds.map((id) => structuredClone(f.records.get(id)));
	await addMove('rig-recover', spec);
	expect(f.posts()).toBe(8);
	expect(f.max()).toBe(1);
	expect(f.update).toHaveBeenCalledTimes(1);
	for (let i = 0; i < f.lostIds.length; i++) expect(f.records.get(f.lostIds[i])).toEqual(old[i]);
	expect(f.saved().manifest.rig.animations[0].sources!.east!.measured).toHaveLength(4);
	expect(f.saved().manifest.rig.animations[0].sources!.west!.measured).toHaveLength(4);
});

test('stale rig consent and unrelated reviewed check IDs fail before any enqueue', async () => {
	const f = await fixture(),
		spec = await f.recovery();
	f.changeRig();
	await expect(addMove('rig-recover', spec)).rejects.toThrow('changed');
	expect(f.enqueue).not.toHaveBeenCalled();
	expect(f.posts()).toBe(0);
	vi.restoreAllMocks();
	const g = await fixture(),
		invalid = await g.recovery();
	invalid.measurementRecovery.recordIds.push('unrelated');
	await expect(addMove('rig-recover', invalid)).rejects.toThrow('do not match');
	expect(g.enqueue).not.toHaveBeenCalled();
});

test('an unrelated move invalidates old consent but permits a fresh exact-frame review and new consent', async () => {
	const f = await fixture(),
		spec = await f.recovery();
	addUnrelatedMove(f.saved());
	await expect(addMove('rig-recover', spec)).rejects.toThrow('changed');
	expect(f.enqueue).not.toHaveBeenCalled();
	const fresh = (await reviewMoveRecovery('rig-recover', spec)).recovery!;
	expect(fresh).toMatchObject({ recordIds: f.lostIds.sort(), checks: 8 });
	expect(fresh.rigVersion).not.toBe(spec.measurementRecovery.rigVersion);
	expect(f.posts()).toBe(0);
	await addMove('rig-recover', {
		...spec,
		measurementRecovery: {
			id: 'fresh-explicit-review',
			recordIds: fresh.recordIds,
			checkHashes: fresh.checkHashes,
			rigVersion: fresh.rigVersion
		}
	});
	expect(f.posts()).toBe(8);
	expect(f.saved().moveRecovery?.id).toBe('fresh-explicit-review');
});

test('an interrupted joint-recovery publication can offer already measured cached frames after an unrelated move', async () => {
	const f = await fixture(),
		spec = await f.recovery();
	await expect(
		addMove('rig-recover', spec, (progress) => {
			if (progress.step === 'save') throw new Error('Interrupted before body publication');
		})
	).rejects.toThrow('Interrupted before body publication');
	expect(f.posts()).toBe(8);
	expect(f.saved().moveRecovery).toBeUndefined();
	addUnrelatedMove(f.saved());
	await expect(addMove('rig-recover', spec)).rejects.toThrow('changed');
	const fresh = await measurementRecoveryPlan('rig-recover', {
		...spec,
		measurementRecovery: undefined
	});
	expect(fresh).toMatchObject({ checks: 0, recordIds: [], gens: 0, usd: 0 });
	const reviewed = (await reviewMoveRecovery('rig-recover', spec)).recovery!;
	expect(reviewed).toBeDefined();
	expect(reviewed.rawHashes).toEqual(fresh.rawHashes);
	expect(reviewed.rigVersion).toBe(fresh.rigVersion);
	const calls = f.enqueue.mock.calls.length;
	await addMove('rig-recover', {
		...spec,
		measurementRecovery: {
			id: 'cached-body-consent',
			recordIds: [],
			checkHashes: reviewed.checkHashes,
			rigVersion: reviewed.rigVersion
		}
	});
	expect(f.posts()).toBe(8);
	expect(f.enqueue.mock.calls).toHaveLength(calls);
	expect(f.saved().moveRecovery?.id).toBe('cached-body-consent');
});

test.each([false, true])(
	'empty reviewed IDs cannot authorize unfinished or unknown joint checks (missing=%s)',
	async (missing) => {
		const f = await fixture(),
			plan = await measurementRecoveryPlan('rig-recover', f.spec);
		if (missing) {
			for (const record of f.records.values())
				if (record.endpoint === '/estimate-skeleton') f.records.delete(record.id);
			await f.q.sync();
		}
		await expect(
			addMove('rig-recover', {
				...f.spec,
				measurementRecovery: {
					id: 'empty-is-not-paid-consent',
					recordIds: [],
					checkHashes: plan.checkHashes,
					rigVersion: plan.rigVersion
				}
			})
		).rejects.toThrow();
		expect(f.posts()).toBe(0);
		expect(f.enqueue).not.toHaveBeenCalled();
	}
);

test('cached reuse cannot enqueue a missing measurement removed after its strict preflight', async () => {
	const f = await fixture();
	await f.finishOriginalChecks();
	const plan = await measurementRecoveryPlan('rig-recover', f.spec);
	expect(plan.checks).toBe(0);
	const spec: MoveSpec = {
		...f.spec,
		measurementRecovery: {
			id: 'cached-only-consent',
			recordIds: [],
			checkHashes: plan.checkHashes,
			rigVersion: plan.rigVersion
		}
	};
	const load = vi.mocked(projects.loadProject).getMockImplementation()!,
		before = f.posts();
	let loads = 0;
	vi.mocked(projects.loadProject).mockImplementation(async (...args) => {
		if (++loads === 2) {
			// addMove completed the exact, zero-check preflight; remove its cached measurements before body execution.
			for (const record of f.records.values())
				if (record.endpoint === '/estimate-skeleton') f.records.delete(record.id);
			await f.q.sync();
		}
		return load(...args);
	});
	await expect(addMove('rig-recover', spec)).rejects.toThrow('Cached joint results changed');
	expect(loads).toBe(2);
	expect(f.posts()).toBe(before);
	expect(f.enqueue).not.toHaveBeenCalled();
	expect(f.saved().moveRecovery).toBeUndefined();
});

test('a rig change between strict recovery preflight and body execution cannot spend or publish', async () => {
	const f = await fixture(),
		spec = await f.recovery();
	const load = vi.mocked(projects.loadProject).getMockImplementation()!;
	let loads = 0;
	vi.mocked(projects.loadProject).mockImplementation(async (...args) => {
		if (++loads === 2) f.changeRig();
		return load(...args);
	});
	await expect(addMove('rig-recover', spec)).rejects.toThrow(
		'changed since these joint checks were reviewed'
	);
	expect(loads).toBe(2);
	expect(f.posts()).toBe(0);
	expect(f.enqueue).not.toHaveBeenCalled();
	expect(f.update).not.toHaveBeenCalled();
	expect(f.saved().moveRecovery).toBeUndefined();
});

test.each([
	'null',
	'primitive',
	'missing-records',
	'non-array',
	'hole',
	'giant-hole',
	'empty-id',
	'numeric-id',
	'whitespace-id',
	'invalid-record',
	'empty-record',
	'duplicate',
	'invalid-version'
] as const)('strict recovery rejects malformed %s intent without spending', async (broken) => {
	const f = await fixture(),
		plan = await measurementRecoveryPlan('rig-recover', f.spec);
	const valid = {
		id: 'reviewed',
		rigVersion: plan.rigVersion,
		recordIds: [...f.lostIds],
		checkHashes: plan.checkHashes
	};
	let intent: unknown = valid;
	if (broken === 'null') intent = null;
	if (broken === 'primitive') intent = 'reviewed';
	if (broken === 'missing-records') intent = { id: valid.id, rigVersion: valid.rigVersion };
	if (broken === 'non-array') intent = { ...valid, recordIds: 'old-0' };
	if (broken === 'hole') intent = { ...valid, recordIds: Array<string>(2) };
	if (broken === 'giant-hole') {
		const ids = Array<string>(2 ** 31);
		ids[0] = 'old-0';
		intent = { ...valid, recordIds: ids };
	}
	if (broken === 'empty-id') intent = { ...valid, id: '' };
	if (broken === 'numeric-id') intent = { ...valid, id: 42 };
	if (broken === 'whitespace-id') intent = { ...valid, id: ' ' };
	if (broken === 'invalid-record') intent = { ...valid, recordIds: [42] };
	if (broken === 'empty-record') intent = { ...valid, recordIds: [''] };
	if (broken === 'duplicate') intent = { ...valid, recordIds: ['old-0', 'old-0'] };
	if (broken === 'invalid-version') intent = { ...valid, rigVersion: 42 };
	const spec = { ...f.spec, measurementRecovery: intent } as unknown as MoveSpec;
	await expect(measurementRecoveryPlan('rig-recover', spec)).rejects.toThrow(
		'recovery intent is invalid'
	);
	await expect(addMove('rig-recover', spec)).rejects.toThrow('recovery intent is invalid');
	expect(f.posts()).toBe(0);
	expect(f.enqueue).not.toHaveBeenCalled();
	expect(f.update).not.toHaveBeenCalled();
});

test.each([{}, { recordIds: [] }, { id: 'old', rigVersion: 'old' }])(
	'a fresh API-free review ignores malformed old consent %j but execution never trusts it',
	async (intent) => {
		const f = await fixture();
		const spec = { ...f.spec, measurementRecovery: intent } as unknown as MoveSpec;
		expect((await reviewMoveRecovery('rig-recover', spec)).recovery).toMatchObject({
			checks: 8,
			recordIds: f.lostIds.sort()
		});
		await expect(addMove('rig-recover', spec)).rejects.toThrow('recovery intent is invalid');
		expect(f.posts()).toBe(0);
		expect(f.enqueue).not.toHaveBeenCalled();
	}
);

test.each(['before-preflight', 'after-preflight'] as const)(
	'a priced recovery cannot buy a previously completed check evicted %s',
	async (timing) => {
		const f = await fixture();
		await f.finishOriginalChecks();
		const completed = [...f.records.values()].filter(
			(record) => record.endpoint === '/estimate-skeleton' && record.state === 'done'
		);
		const forbidden = completed[0].requestHash;
		f.records.delete(completed.at(-1)!.id);
		await f.q.sync();
		const spec = await f.recovery(),
			plan = await measurementRecoveryPlan('rig-recover', f.spec);
		expect(plan.checks).toBe(1);
		const evict = async () => {
			for (const record of f.records.values())
				if (record.requestHash === forbidden) f.records.delete(record.id);
			await f.q.sync();
		};
		if (timing === 'before-preflight') await evict();
		else {
			const load = vi.mocked(projects.loadProject).getMockImplementation()!;
			let loads = 0;
			vi.mocked(projects.loadProject).mockImplementation(async (...args) => {
				if (++loads === 2) await evict();
				return load(...args);
			});
		}
		const before = f.posts();
		await expect(addMove('rig-recover', spec)).rejects.toThrow();
		const submitted = await Promise.all(
			f.enqueue.mock.calls.map(async ([request]) => (await requestIdentity(request)).requestHash)
		);
		expect(submitted).not.toContain(forbidden);
		if (timing === 'before-preflight') expect(f.posts()).toBe(before);
		else expect(f.posts() - before).toBeLessThanOrEqual(1);
		expect(f.saved().moveRecovery).toBeUndefined();
	}
);

test.each([false, true])(
	'a reviewed measurement hash is consumed once even if its completed row later disappears (already completed=%s)',
	async (cached) => {
		const f = await fixture();
		await f.finishOriginalChecks();
		const image = f.records.get('raw-east')!.jobs[0].results[0].sha;
		const request = routes.estimateSkeleton(png(await b64(await decodePng(f.blobs.get(image)!))));
		const { requestHash } = await requestIdentity(request);
		const evict = async () => {
			for (const record of f.records.values())
				if (record.requestHash === requestHash) f.records.delete(record.id);
			await f.q.sync();
		};
		if (!cached) await evict();
		const before = f.posts();
		await expect(
			parallelGeneration(
				[
					async (signal) => {
						await run(request, 'Reviewed check', 'test', true, true, signal);
						await evict();
						await run(request, 'Repeated frame', 'test', true, true, signal);
					}
				],
				f.spec.seed,
				{
					intent: { id: 'one-check-consent', recordIds: [] },
					rawHashes: new Set(),
					checkHashes: new Set([requestHash]),
					tail: Promise.resolve()
				}
			)
		).rejects.toThrow('Cached joint results changed');
		expect(f.posts() - before).toBe(cached ? 0 : 1);
		expect(f.enqueue).toHaveBeenCalledTimes(cached ? 0 : 1);
	}
);

test.each([
	'missing',
	'non-array',
	'hole',
	'giant-hole',
	'invalid',
	'uppercase',
	'duplicate'
] as const)(
	'both persisted recovery kinds reject %s check-hash authorization before execution',
	async (broken) => {
		const f = await fixture(),
			plan = await measurementRecoveryPlan('rig-recover', f.spec);
		let hashes: unknown;
		if (broken === 'non-array') hashes = 'a'.repeat(64);
		if (broken === 'hole') hashes = Array<string>(2);
		if (broken === 'giant-hole') {
			const array = Array<string>(2 ** 31);
			array[0] = 'a'.repeat(64);
			hashes = array;
		}
		if (broken === 'invalid') hashes = ['not-a-request-hash'];
		if (broken === 'uppercase') hashes = ['A'.repeat(64)];
		if (broken === 'duplicate') hashes = ['a'.repeat(64), 'a'.repeat(64)];
		for (const kind of ['measurementRecovery', 'bodyPaletteRepair'] as const) {
			const intent =
				kind === 'measurementRecovery'
					? {
							id: 'consent',
							rigVersion: plan.rigVersion,
							recordIds: plan.recordIds,
							checkHashes: hashes
						}
					: {
							id: 'consent',
							rigVersion: plan.rigVersion,
							version: 'near-rest-v1',
							checkHashes: hashes
						};
			const spec = { ...f.spec, [kind]: intent } as MoveSpec;
			await expect(measurementRecoveryPlan('rig-recover', spec)).rejects.toThrow(
				'reviewed joint-check hashes are invalid'
			);
			await expect(addMove('rig-recover', spec)).rejects.toThrow(
				'reviewed joint-check hashes are invalid'
			);
		}
		expect(f.posts()).toBe(0);
		expect(f.enqueue).not.toHaveBeenCalled();
	}
);

test('completing reviewed checks before execution reduces the allowlist to cached-only reuse', async () => {
	const f = await fixture(),
		spec = await f.recovery();
	expect(spec.measurementRecovery.checkHashes).toHaveLength(8);
	await f.finishOriginalChecks();
	const plan = await measurementRecoveryPlan('rig-recover', spec);
	expect(plan.checkHashes).toEqual([]);
	expect(plan.checks).toBe(0);
	const before = f.posts();
	await addMove('rig-recover', spec);
	expect(f.posts()).toBe(before);
	expect(f.enqueue).not.toHaveBeenCalled();
	expect(f.saved().moveRecovery?.id).toBe(spec.measurementRecovery.id);
});

test.each(['rest', 'action', 'seed', 'raw'] as const)(
	'fresh review cannot use old cached identity after %s changes',
	async (changed) => {
		const f = await fixture(),
			spec = await f.recovery();
		if (changed === 'rest') f.saved().manifest.rig.rest!.east!.keypoints[0].x += 0.01;
		if (changed === 'action') spec.action = 'slash';
		if (changed === 'seed') spec.seed++;
		if (changed === 'raw') {
			f.records.delete('raw-west');
			await f.q.sync();
		}
		const review = await reviewMoveRecovery('rig-recover', spec);
		expect(review.recovery).toBeUndefined();
		expect(review.colorRepair).toBeUndefined();
		expect(review.unavailable).toContain('original completed body render is unavailable');
		await expect(addMove('rig-recover', spec)).rejects.toThrow();
		expect(f.enqueue).not.toHaveBeenCalled();
		expect(f.posts()).toBe(0);
	}
);

test('missing original raw results or a changed original seed cannot buy replacement artwork', async () => {
	const f = await fixture();
	f.records.delete('raw-west');
	await f.q.sync();
	await expect(measurementRecoveryPlan('rig-recover', f.spec)).rejects.toThrow('unavailable');
	expect(f.enqueue).not.toHaveBeenCalled();
	vi.restoreAllMocks();
	const g = await fixture();
	await expect(measurementRecoveryPlan('rig-recover', { ...g.spec, seed: 99 })).rejects.toThrow(
		'unavailable'
	);
	expect(g.posts()).toBe(0);
});

test('bad real recovered measurements never trigger an uncached raw reroll and are staged for review, never published', async () => {
	const f = await fixture(),
		spec = await f.recovery();
	f.bad();
	await expect(addMove('rig-recover', spec)).resolves.toMatchObject({ moveReview: 'idle' });
	expect(f.enqueue.mock.calls.filter(([r]) => r.path === '/animate-with-skeleton-v3')).toHaveLength(
		0
	);
	expect(f.posts()).toBeLessThanOrEqual(8);
	expect(f.put).not.toHaveBeenCalled();
	expect(f.update).not.toHaveBeenCalled();
	discardStaged(f.saved(), f.before);
});

test('body publication receipt survives a failed item step and resumes only missing equipment without rerender', async () => {
	const f = await fixture();
	f.addItem();
	const spec = await f.recovery();
	const pose = vi
		.spyOn(itemRun, 'poseItemClip')
		.mockRejectedValueOnce(Error('synthetic item failure'))
		.mockResolvedValue({} as Awaited<ReturnType<typeof itemRun.poseItemClip>>);
	await expect(addMove('rig-recover', spec)).rejects.toThrow('synthetic item failure');
	expect(f.posts()).toBe(8);
	expect(f.saved().moveRecovery?.id).toBe('explicit-review');
	const published = structuredClone(f.saved().manifest.rig);
	vi.mocked(db.getBlob).mockClear();
	expect(await reviewMoveRecovery('rig-recover', spec)).toEqual({});
	expect(db.getBlob).not.toHaveBeenCalled();
	const calls = f.enqueue.mock.calls.length;
	await addMove('rig-recover', spec);
	expect(f.posts()).toBe(8);
	expect(f.enqueue.mock.calls).toHaveLength(calls);
	expect(f.saved().manifest.rig).toEqual(published);
	expect(pose).toHaveBeenCalledTimes(2);
});

test.each([false, true])(
	'only an exact publication receipt skips fresh evidence review; execution remains strict (palette=%s)',
	async (palette) => {
		const f = await fixture(palette);
		f.addItem();
		if (palette) await f.finishOriginalChecks();
		const plan = palette
			? await bodyPaletteRepairPlan('rig-recover', f.spec)
			: await measurementRecoveryPlan('rig-recover', f.spec);
		const spec: MoveSpec = palette
			? {
					...f.spec,
					bodyPaletteRepair: {
						id: 'published-colors',
						version: 'near-rest-v1',
						checkHashes: plan.checkHashes,
						rigVersion: plan.rigVersion
					}
				}
			: {
					...f.spec,
					measurementRecovery: {
						id: 'published-checks',
						recordIds: plan.recordIds,
						checkHashes: plan.checkHashes,
						rigVersion: plan.rigVersion
					}
				};
		const pose = vi
			.spyOn(itemRun, 'poseItemClip')
			.mockRejectedValueOnce(Error('synthetic item failure'))
			.mockResolvedValue({} as Awaited<ReturnType<typeof itemRun.poseItemClip>>);
		await expect(addMove('rig-recover', spec)).rejects.toThrow('synthetic item failure');
		const receipt = structuredClone(f.saved().moveRecovery!),
			before = f.posts(),
			calls = f.enqueue.mock.calls.length;
		vi.mocked(db.getBlob).mockClear();
		expect(await reviewMoveRecovery('rig-recover', spec)).toEqual({});
		expect(db.getBlob).not.toHaveBeenCalled();
		for (const field of ['id', 'originalRigVersion', 'bodyRigVersion', 'specHash'] as const) {
			f.saved().moveRecovery = { ...receipt, [field]: 'not-the-published-intent' };
			vi.mocked(db.getBlob).mockClear();
			const refreshed = await reviewMoveRecovery('rig-recover', spec);
			expect(refreshed.recovery).toMatchObject({ checks: 0, recordIds: [] });
			if (palette) expect(refreshed.recovery?.palette).toMatchObject({ changedPixels: 90 });
			expect(db.getBlob).toHaveBeenCalled();
			await expect(addMove('rig-recover', spec)).rejects.toThrow('changed');
		}
		f.saved().moveRecovery = receipt;
		expect(
			(await reviewMoveRecovery('rig-recover', { ...spec, seed: spec.seed + 1 })).unavailable
		).toContain('original completed body render is unavailable');
		await expect(addMove('rig-recover', { ...spec, seed: spec.seed + 1 })).rejects.toThrow(
			'changed'
		);
		await addMove('rig-recover', spec);
		expect(pose).toHaveBeenCalledTimes(2);
		expect(f.posts()).toBe(before);
		expect(f.enqueue.mock.calls).toHaveLength(calls);
		f.changeRig();
		vi.mocked(db.getBlob).mockClear();
		const refreshed = await reviewMoveRecovery('rig-recover', spec);
		expect(refreshed.recovery).toMatchObject({ checks: 0, recordIds: [] });
		if (palette) expect(refreshed.recovery?.palette).toMatchObject({ changedPixels: 90 });
		expect(db.getBlob).toHaveBeenCalled();
		await expect(addMove('rig-recover', spec)).rejects.toThrow('changed');
		expect(f.posts()).toBe(before);
		expect(f.enqueue.mock.calls).toHaveLength(calls);
	}
);

test('bounded color plan is API-free and reuses complete real original measurements', async () => {
	const f = await fixture(true);
	await expect(bodyPaletteRepairPlan('rig-recover', f.spec)).rejects.toThrow(
		'all original joint checks'
	);
	await f.finishOriginalChecks();
	const before = f.posts(),
		plan = await bodyPaletteRepairPlan('rig-recover', f.spec);
	expect(plan.directions).toEqual(['west']);
	expect(plan.changedPixels).toBe(90);
	expect(plan.rawOutliers).toBe(90);
	expect(plan.remainingOutliers).toBe(0);
	expect(plan.changedFrames).toBe(3);
	expect(plan.checks).toBe(3);
	expect(plan.gens).toBeCloseTo(0.3);
	expect(f.posts()).toBe(before);
});

test('color repair remeasures only changed PNGs and persists exact raw/final provenance without body generation', async () => {
	const f = await fixture(true);
	await f.finishOriginalChecks();
	const plan = await bodyPaletteRepairPlan('rig-recover', f.spec),
		before = f.posts();
	const spec: MoveSpec = {
		...f.spec,
		bodyPaletteRepair: {
			id: 'color-consent',
			version: 'near-rest-v1',
			checkHashes: plan.checkHashes,
			rigVersion: plan.rigVersion
		}
	};
	await addMove('rig-recover', spec);
	expect(f.posts() - before).toBe(3);
	expect(f.max()).toBe(1);
	const source = f.saved().manifest.rig.animations[0].sources!.west!,
		processing = source.processing!;
	expect(processing).toMatchObject({
		version: 'near-rest-v1',
		changedPixels: 90,
		rawOutliers: 90,
		remainingOutliers: 0,
		changedFrames: [1, 2, 3]
	});
	expect(processing.rawPaletteFit).toBeLessThan(0.97);
	expect(processing.inputHashes[0]).toBe(processing.rawInputHashes[0]);
	for (const i of [1, 2, 3])
		expect(processing.inputHashes[i]).not.toBe(processing.rawInputHashes[i]);
	expect(source.measured).toHaveLength(4);
	expect(f.saved().manifest.rig.animations[0].sources!.east!.processing).toBeUndefined();
	const calls = f.enqueue.mock.calls.length;
	await addMove('rig-recover', spec);
	expect(f.posts() - before).toBe(3);
	expect(f.enqueue.mock.calls).toHaveLength(calls);
	expect(f.saved().moveRecovery?.id).toBe('color-consent');
});

test('palette-only repair refuses failed real pose checks before buying any color check', async () => {
	const f = await fixture(true);
	f.bad();
	await f.finishOriginalChecks();
	const before = f.posts();
	await expect(bodyPaletteRepairPlan('rig-recover', f.spec)).rejects.toThrow('cannot repair pose');
	expect(f.posts()).toBe(before);
	expect(f.update).not.toHaveBeenCalled();
});

test('unknown corrected-PNG checks require new explicit consent and never reopen body renders', async () => {
	const f = await fixture(true);
	await f.finishOriginalChecks();
	const plan = await bodyPaletteRepairPlan('rig-recover', f.spec),
		before = f.posts();
	const spec: MoveSpec = {
		...f.spec,
		bodyPaletteRepair: {
			id: 'color-consent',
			version: 'near-rest-v1',
			checkHashes: plan.checkHashes,
			rigVersion: plan.rigVersion
		}
	};
	f.failCheck();
	await expect(addMove('rig-recover', spec)).rejects.toThrow('lost');
	expect(f.posts() - before).toBe(1);
	expect(f.update).not.toHaveBeenCalled();
	await expect(addMove('rig-recover', spec)).rejects.toThrow('lost');
	expect(f.posts() - before).toBe(1);
	const review = await reviewMoveRecovery('rig-recover', spec);
	expect(review.recovery?.recordIds).toHaveLength(1);
	expect(review.recovery?.checks).toBe(3);
	expect(review.colorRepair).toBeUndefined();
	const retry = await measurementRecoveryPlan('rig-recover', spec);
	expect(retry.recordIds).toHaveLength(1);
	expect(retry.checks).toBe(3);
	await addMove('rig-recover', {
		...spec,
		measurementRecovery: {
			id: 'explicit-corrected-checks',
			recordIds: retry.recordIds,
			checkHashes: retry.checkHashes,
			rigVersion: retry.rigVersion
		}
	});
	expect(f.posts() - before).toBe(4);
	expect(f.saved().manifest.rig.animations[0].sources!.west!.processing?.changedPixels).toBe(90);
	expect(f.saved().moveRecovery?.id).toBe('explicit-corrected-checks');
});

test('stale unpublished color consent reviews the corrected PNGs and requires new consent for the current rig', async () => {
	const f = await fixture(true);
	await f.finishOriginalChecks();
	const plan = await bodyPaletteRepairPlan('rig-recover', f.spec);
	const spec: MoveSpec = {
		...f.spec,
		bodyPaletteRepair: {
			id: 'original-color-consent',
			version: 'near-rest-v1',
			checkHashes: plan.checkHashes,
			rigVersion: plan.rigVersion
		}
	};
	f.failCheck();
	await expect(addMove('rig-recover', spec)).rejects.toThrow('lost');
	expect(f.posts()).toBe(9);
	expect(f.saved().moveRecovery).toBeUndefined();
	addUnrelatedMove(f.saved());
	await expect(addMove('rig-recover', spec)).rejects.toThrow('changed');
	await expect(measurementRecoveryPlan('rig-recover', spec)).rejects.toThrow('changed');
	const fresh = (await reviewMoveRecovery('rig-recover', spec)).recovery!;
	expect(fresh).toMatchObject({
		checks: 3,
		rawHashes: plan.rawHashes,
		palette: { directions: ['west'], changedPixels: 90 }
	});
	expect(fresh.recordIds).toHaveLength(1);
	expect(fresh.rigVersion).not.toBe(plan.rigVersion);
	expect(f.posts()).toBe(9);
	await addMove('rig-recover', {
		...spec,
		bodyPaletteRepair: { ...spec.bodyPaletteRepair!, rigVersion: fresh.rigVersion },
		measurementRecovery: {
			id: 'fresh-corrected-frame-consent',
			recordIds: fresh.recordIds,
			checkHashes: fresh.checkHashes,
			rigVersion: fresh.rigVersion
		}
	});
	expect(f.posts()).toBe(12);
	expect(
		f.saved().manifest.rig.animations.find((animation) => animation.id === 'idle')!.sources!.west!
			.processing?.changedPixels
	).toBe(90);
	expect(f.saved().moveRecovery?.id).toBe('fresh-corrected-frame-consent');
});

test('a color publication interrupted after completed checks offers fresh consent without buying checks again', async () => {
	const f = await fixture(true);
	await f.finishOriginalChecks();
	const plan = await bodyPaletteRepairPlan('rig-recover', f.spec);
	const spec: MoveSpec = {
		...f.spec,
		bodyPaletteRepair: {
			id: 'unpublished-color-consent',
			version: 'near-rest-v1',
			checkHashes: plan.checkHashes,
			rigVersion: plan.rigVersion
		}
	};
	await expect(
		addMove('rig-recover', spec, (progress) => {
			if (progress.step === 'save') throw new Error('Interrupted before body publication');
		})
	).rejects.toThrow('Interrupted before body publication');
	expect(f.posts()).toBe(11);
	expect(f.saved().moveRecovery).toBeUndefined();
	addUnrelatedMove(f.saved());
	await expect(addMove('rig-recover', spec)).rejects.toThrow('changed');
	const fresh = (await reviewMoveRecovery('rig-recover', spec)).recovery!;
	expect(fresh).toMatchObject({
		checks: 0,
		recordIds: [],
		gens: 0,
		usd: 0,
		rawHashes: plan.rawHashes,
		palette: { directions: ['west'], changedPixels: 90 }
	});
	expect(fresh.rigVersion).not.toBe(plan.rigVersion);
	const calls = f.enqueue.mock.calls.length;
	await addMove('rig-recover', {
		...spec,
		bodyPaletteRepair: { ...spec.bodyPaletteRepair!, rigVersion: fresh.rigVersion },
		measurementRecovery: {
			id: 'fresh-cached-color-consent',
			recordIds: [],
			checkHashes: fresh.checkHashes,
			rigVersion: fresh.rigVersion
		}
	});
	expect(f.posts()).toBe(11);
	expect(f.enqueue.mock.calls).toHaveLength(calls);
	expect(f.saved().moveRecovery?.id).toBe('fresh-cached-color-consent');
	expect(
		f.saved().manifest.rig.animations.find((animation) => animation.id === 'idle')!.sources!.west!
			.processing?.changedPixels
	).toBe(90);
});

test.each(['version', 'id'] as const)(
	'fresh color review rejects an invalid %s instead of replacing its policy',
	async (field) => {
		const f = await fixture(true);
		await f.finishOriginalChecks();
		const plan = await bodyPaletteRepairPlan('rig-recover', f.spec);
		const spec: MoveSpec = {
			...f.spec,
			bodyPaletteRepair: {
				id: 'color-consent',
				version: 'near-rest-v1',
				checkHashes: plan.checkHashes,
				rigVersion: plan.rigVersion
			}
		};
		if (field === 'version')
			(spec.bodyPaletteRepair as { version: string }).version = 'unknown-policy';
		else spec.bodyPaletteRepair!.id = '';
		addUnrelatedMove(f.saved());
		const before = f.posts();
		await expect(reviewMoveRecovery('rig-recover', spec)).rejects.toThrow(
			'color-repair policy changed'
		);
		await expect(addMove('rig-recover', spec)).rejects.toThrow('color-repair policy changed');
		expect(f.posts()).toBe(before);
	}
);

test('known insufficient bounded color correction refuses new paid measurements before enqueue', async () => {
	const f = await fixture('partial');
	await f.finishOriginalChecks();
	const before = f.posts(),
		enqueues = f.enqueue.mock.calls.length;
	await expect(bodyPaletteRepairPlan('rig-recover', f.spec)).rejects.toThrow(
		'still fails the palette quality check'
	);
	expect(f.posts()).toBe(before);
	expect(f.enqueue.mock.calls).toHaveLength(enqueues);
	expect(f.update).not.toHaveBeenCalled();
});

test('an overflowing paid motion is reviewed from the cache with a priced lift and per-view re-roll, never a request', async () => {
	const f = await fixture(false, 'walk');
	await f.finishOriginalChecks();
	// PixelLab's managed canvas is larger than the cell: the stepping foot falls 2 rows below a 64 px frame.
	const tall = makeImg(72, 72);
	for (let y = 14; y < 70; y++)
		for (let x = 30; x < 42; x++) tall.data.set([180, 140, 120, 255], (y * 72 + x) * 4);
	const bytes = await encodePngBytes(tall);
	for (const result of f.records.get('motion-east')!.jobs[0].results)
		f.blobs.set(result.sha, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
	await expect(addMove('rig-recover', f.spec)).rejects.toThrow('does not fit the 64 px frame');
	const calls = f.enqueue.mock.calls.length,
		posts = f.posts();
	const review = (await reviewMoveResults('rig-recover', f.spec))!;
	expect(f.enqueue.mock.calls).toHaveLength(calls);
	expect(f.posts()).toBe(posts);
	expect(review.views.map((view) => view.state)).toEqual(['failed', 'ready']);
	expect(review.views[0].frames).toHaveLength(8);
	expect(review.recordIds).toContain('motion-east');
	expect(review.options.map((option) => option.id)).toEqual(['lift', 'enlarge-frame', 'reroll']);
	const [lift, enlarge, reroll] = review.options;
	// Make room moves the art up 2 px at the same size (the stepping foot overflowed 2 rows): Adjust frame keeps character.id,
	// so both paid motions are reused from the cache, placed by the same artOffset; every view's inputs moved, so each needs
	// new motion checks, a body render and its checks. Nothing was requested to price it.
	expect(enlarge).toMatchObject({
		change: { size: 64, dy: -2 },
		detail: { key: 'moveReview.makeRoomDetail' },
		paid: true,
		primary: false,
		spec: { seed: f.spec.seed }
	});
	expect(enlarge.spec.motionLift).toBeUndefined();
	expect(enlarge.gens).toBeCloseTo(2 * (0.8 + 3 + 0.8));
	expect(lift.spec).toMatchObject({ seed: f.spec.seed, motionLift: { east: Array(8).fill(2) } });
	// Lifted frames are new joint checks; the body render and its checks follow. West is reused as is.
	expect(lift.gens).toBeCloseTo(0.8 + 3 + 0.8);
	expect(lift.detail?.key).toBe('moveReview.liftDetailReview');
	expect(reroll.spec.reroll?.east?.motion).toBeGreaterThan(0);
	expect(reroll.spec.reroll?.west).toBeUndefined();
	expect(reroll.gens).toBeCloseTo(3 + 0.8 + 3 + 0.8);
	// Every way on is body only and stops in the staged visual review: a move asked with equipment is quoted and continued
	// without it, so items wait for their own quote and consent after Save.
	const withItems = (await reviewMoveResults('rig-recover', { ...f.spec, items: ['base'] }))!;
	expect(withItems.options.map((option) => option.gens)).toEqual(
		review.options.map((option) => option.gens)
	);
	for (const option of [...review.options, ...withItems.options])
		expect(option.spec).toMatchObject({ items: [], reviewBeforePublish: true });
	const animation = { model: 'skeleton-v3', frameCount: 12, loop: true } as const;
	const longer = (await reviewMoveResults('rig-recover', {
		...f.spec,
		animation,
		dirs: undefined
	}))!;
	// Changed 2026-11-24: a template is never stretched to more frames than it has (invented in-betweens), so a 12-frame
	// walk takes the described route, whose motion was never bought. It is offered as a priced resume, never a lift of the
	// cached 8-frame template motion, and pricing it still sends nothing.
	expect(longer.options.map((option) => option.id)).toEqual(['resume']);
	expect(longer.options[0]).toMatchObject({
		paid: true,
		spec: expect.objectContaining({ animation })
	});
	// Fewer frames than the template sample its cached motion down, so the lift that reuses it is still offered.
	const shorter = { model: 'skeleton-v3', frameCount: 6, loop: true } as const;
	const sampled = (await reviewMoveResults('rig-recover', {
		...f.spec,
		animation: shorter,
		dirs: undefined
	}))!;
	expect(sampled.options).toEqual(
		expect.arrayContaining([
			expect.objectContaining({
				id: 'lift',
				spec: expect.objectContaining({
					animation: shorter,
					motionLift: { east: Array(8).fill(2) }
				})
			}),
			expect.objectContaining({ id: 'enlarge-frame', change: { size: 64, dy: -2 } })
		])
	);
	expect(f.posts()).toBe(posts);
});

test('Make room plans only the motion frames, never the start frame a managed motion sent back first', async () => {
	const f = await fixture(false, 'managed-walk');
	await f.finishOriginalChecks();
	// The stepping foot falls 2 rows below the frame in every motion frame; the dropped leading echo is a canvas-filling
	// image that no frame change could fit.
	const png = async (size: number, rows: [number, number], cols: [number, number]) => {
		const im = makeImg(size, size);
		for (let y = rows[0]; y < rows[1]; y++)
			for (let x = cols[0]; x < cols[1]; x++) im.data.set([180, 140, 120, 255], (y * size + x) * 4);
		return new Blob([(await encodePngBytes(im)) as Uint8Array<ArrayBuffer>], { type: 'image/png' });
	};
	const tall = await png(72, [14, 70], [30, 42]),
		huge = await png(72, [0, 72], [0, 72]);
	const [echo, ...motion] = f.records.get('motion-east')!.jobs[0].results;
	f.blobs.set(echo.sha, huge);
	for (const result of motion) f.blobs.set(result.sha, tall);
	await expect(addMove('rig-recover', f.spec)).rejects.toThrow('does not fit the 64 px frame');
	const review = (await reviewMoveResults('rig-recover', f.spec))!;
	const enlarge = review.options.find((option) => option.id === 'enlarge-frame')!;
	expect(enlarge).toMatchObject({
		change: { size: 64, dy: -2 }
	});
	const { rec, project } = await projects.loadProject('rig-recover');
	const { record } = await reframeCharacter(rec, project.images, enlarge.change!);
	await assertReframedMoveReplay(record, enlarge.spec);
	const receipt = f.records.get('motion-east')!;
	f.records.delete(receipt.id);
	f.records.set('substituted-motion', { ...receipt, id: 'substituted-motion' });
	await f.q.sync();
	await expect(assertReframedMoveReplay(record, enlarge.spec)).rejects.toThrow(
		'saved results changed'
	);
	expect(f.saved().manifest.rig.pivot).toEqual(rec.manifest.rig.pivot);
});

test('a view whose paid request is still at PixelLab is reviewed as running, not as unbought', async () => {
	const f = await fixture(false, 'walk');
	await f.finishOriginalChecks();
	// A sibling view's body render was sent before another view stopped the move; PixelLab is still working on it.
	const jobs = f.q.snapshot().jobs;
	vi.spyOn(queue, 'snapshot').mockImplementation(() => ({
		...f.q.snapshot(),
		jobs: jobs.map((record) =>
			record.id === 'raw-west' ? { ...record, state: 'running' } : record
		)
	}));
	const review = (await reviewMoveResults('rig-recover', f.spec))!;
	expect(review.views.map((view) => view.state)).toEqual(['ready', 'running']);
});

test('a view whose joint check is still at PixelLab is reviewed as running', async () => {
	const f = await fixture(false, 'walk');
	await f.finishOriginalChecks();
	const jobs = f.q.snapshot().jobs,
		last = jobs
			.filter((record) => record.endpoint === '/estimate-skeleton')
			.reduce((a, b) => (b.createdAt > a.createdAt ? b : a));
	vi.spyOn(queue, 'snapshot').mockImplementation(() => ({
		...f.q.snapshot(),
		jobs: jobs.map((record) => (record.id === last.id ? { ...record, state: 'running' } : record))
	}));
	const review = (await reviewMoveResults('rig-recover', f.spec))!;
	expect(review.views.map((view) => view.state)).toEqual(['ready', 'running']);
});

test('a view the stopped attempt canceled before sending is unbought, and continuing sends it on a new attempt', async () => {
	const f = await fixture(false, 'walk');
	await f.finishOriginalChecks();
	const jobs = f.q.snapshot().jobs;
	vi.spyOn(queue, 'snapshot').mockImplementation(() => ({
		...f.q.snapshot(),
		jobs: jobs.map((record) =>
			record.id === 'raw-west'
				? {
						// canceled before it was sent: no send time and no job receipt, as the queue records it
						...record,
						state: 'canceled',
						requestStarted: false,
						submittedAt: undefined,
						jobs: [],
						autoCanceledAttempts: [f.spec.seed]
					}
				: record
		)
	}));
	const review = (await reviewMoveResults('rig-recover', f.spec))!;
	expect(review.views.map((view) => view.state)).toEqual(['ready', 'pending']);
	const resume = review.options.find((option) => option.id === 'resume')!;
	expect(resume.paid).toBe(true);
	expect(resume.spec.seed).toBe(f.spec.seed);
	expect(resume.spec.attempt).not.toBe(f.spec.seed);
});

test('a move review whose joint check was lost says its spent total is only a known part', async () => {
	const f = await fixture(false, 'walk');
	const lost = (await reviewMoveResults('rig-recover', f.spec))!;
	expect(lost.spentUnknown).toBe(true);
	// A stopped check that did report its charge counts toward the spent total, once.
	f.records.set('old-1', { ...f.records.get('old-1')!, gens: 0.1 });
	await f.q.sync();
	const charged = (await reviewMoveResults('rig-recover', f.spec))!;
	expect(charged.spent).toBeCloseTo(lost.spent + 0.1);
	expect(charged.recordIds.filter((id) => id === 'old-1')).toHaveLength(1);
	await f.finishOriginalChecks();
	expect((await reviewMoveResults('rig-recover', f.spec))!.spentUnknown).toBeUndefined();
});

test.each(['character description', 'cached receipt'] as const)(
	'a paid move continuation needs a new quote when its %s changes before dispatch',
	async (changed) => {
		const f = await fixture(false, 'walk');
		await f.finishOriginalChecks();
		// West still needs a body render. East is already paid and excluded from the estimate.
		f.records.delete('raw-west');
		await f.q.sync();
		const review = await reviewMoveResults('rig-recover', f.spec);
		expect(review?.views.map((view) => view.state)).toEqual(['ready', 'pending']);
		const resume = review?.options.find((option) => option.id === 'resume');
		expect(resume?.paid).toBe(true);
		if (changed === 'character description') {
			f.saved().character!.looks = 'A new description changes the body render request';
		} else {
			const cached = { ...f.records.get('raw-east')!, id: 'another-east-receipt' };
			f.records.delete('raw-east');
			f.records.set(cached.id, cached);
			await f.q.sync();
		}
		const before = f.posts();
		await expect(addMove('rig-recover', resume!.spec)).rejects.toMatchObject({
			translation: { key: 'moveSheet.checkpoint.changed' }
		});
		expect(f.enqueue).not.toHaveBeenCalled();
		expect(f.posts()).toBe(before);
		expect(f.update).not.toHaveBeenCalled();
	}
);

test('a new move with a stopped view can save only its finished views, free, without requesting anything', async () => {
	const f = await fixture(false, 'walk');
	await f.finishOriginalChecks();
	asNewMove(f.saved());
	const spec: MoveSpec = {
		...f.spec,
		replace: undefined,
		dirs: undefined,
		reviewBeforePublish: true
	};
	// The west render was never bought: that view is still to buy, east finished.
	f.records.delete('raw-west');
	await f.q.sync();
	const review = (await reviewMoveResults('rig-recover', spec))!;
	expect(review.views.map((view) => view.state)).toEqual(['ready', 'pending']);
	const save = review.options.find((option) => option.id === 'keep-finished')!;
	// The free save leads; every paid way on stays available after it.
	expect(review.options[0]).toBe(save);
	expect(review.options.filter((option) => option.primary)).toEqual([save]);
	expect(save).toMatchObject({
		gens: 0,
		paid: false,
		spec: { finishedViews: true, dirs: ['east'], approvedDirs: ['east'], items: [] }
	});
	expect(save.detail).toMatchObject({
		vars: { missing: [{ key: 'directionNames.west' }], count: 1 }
	});
	const posts = f.posts();
	await expect(addMove('rig-recover', save.spec)).resolves.toMatchObject({ moveReview: 'idle' });
	// Every request is answered from the cache: nothing reaches PixelLab, and the west render is not bought.
	expect(f.posts()).toBe(posts);
	expect(
		f.enqueue.mock.calls.some(([r]) => (r.body as { direction?: string })?.direction === 'west')
	).toBe(false);
	const draft = f.saved().moveReviews!.idle!;
	expect(draft.dirs).toEqual(['east']);
	expect(Object.keys(draft.cells)).toEqual(['east']);
	// Without that consent a new move still needs every drawn view (checked once the draft is discarded).
	delete f.saved().moveReviews;
	await expect(
		addMove('rig-recover', {
			...save.spec,
			finishedViews: undefined,
			reviewedReceipts: undefined,
			reviewBeforePublish: undefined
		})
	).rejects.toThrow('every independently drawn direction');
});

test('a direct run is refused up front while the same move waits in review, and a failed staging write stays free to resume', async () => {
	const f = await fixture('feet', 'walk');
	await f.finishOriginalChecks();
	// The staging write fails once after the paid render (a draft landed from another tab, or storage refused it).
	vi.mocked(db.updateCharacter).mockRejectedValueOnce(new Error('Synthetic staging failure'));
	await expect(addMove('rig-recover', f.spec)).rejects.toThrow('Synthetic staging failure');
	expect(f.saved().moveReviews).toBeUndefined();
	// The paid frames stay in the ledger: the review resumes from the cache for free into the staged review.
	const posts = f.posts(),
		review = (await reviewMoveResults('rig-recover', f.spec))!;
	const resume = review.options.find((option) => option.id === 'resume')!;
	expect(resume).toMatchObject({ gens: 0, paid: false });
	await expect(addMove('rig-recover', resume.spec)).resolves.toMatchObject({ moveReview: 'idle' });
	expect(f.posts()).toBe(posts);
	// With that draft waiting, a direct run of the move is refused before anything is sent.
	const calls = f.enqueue.mock.calls.length;
	await expect(addMove('rig-recover', { ...f.spec, seed: f.spec.seed + 1 })).rejects.toThrow(
		'waiting in its review'
	);
	expect(f.enqueue.mock.calls).toHaveLength(calls);
	expect(f.posts()).toBe(posts);
});

test('a staged recovery result carries its receipt through reload and Save', async () => {
	const f = await fixture('feet');
	await f.finishOriginalChecks();
	const spec = await f.recovery();
	// Staged frames land in storage with the draft, as the real transaction writes them.
	const stage = vi.mocked(db.updateCharacter).getMockImplementation()!;
	vi.mocked(db.updateCharacter).mockImplementation(async (id, blobs, change, guard) => {
		for (const [sha, blob] of blobs) f.blobs.set(sha, blob);
		return stage(id, blobs, change, guard);
	});
	await expect(addMove('rig-recover', spec)).resolves.toMatchObject({ moveReview: 'idle' });
	// Stored with the draft (a reload reads it back), never published before Save.
	const draft = structuredClone(f.saved().moveReviews!.idle!);
	expect(draft.moveRecovery).toMatchObject({ id: 'explicit-review' });
	expect(f.saved().moveRecovery).toBeUndefined();
	await resolveMoveCandidate('rig-recover', draft, true);
	const saved = f.saved();
	expect(saved.moveRecovery).toMatchObject({
		id: 'explicit-review',
		originalRigVersion: spec.measurementRecovery!.rigVersion
	});
	// The published receipt matches this recovery, so it is not offered or charged again.
	expect(await reviewMoveRecovery('rig-recover', spec)).toEqual({});
});

test('a free Save of finished views never sends a request when a reviewed result vanished; it asks for review', async () => {
	const f = await fixture(false, 'walk');
	await f.finishOriginalChecks();
	asNewMove(f.saved());
	const spec: MoveSpec = {
		...f.spec,
		replace: undefined,
		dirs: undefined,
		reviewBeforePublish: true
	};
	f.records.delete('raw-west');
	await f.q.sync();
	const save = (await reviewMoveResults('rig-recover', spec))!.options.find(
		(option) => option.id === 'keep-finished'
	)!;
	// A completed joint check of the kept view is gone from the ledger after the review.
	f.records.delete('motion-check-east-0');
	await f.q.sync();
	const posts = f.posts();
	await expect(addMove('rig-recover', save.spec)).rejects.toThrow('no longer saved');
	expect(f.posts()).toBe(posts);
	expect(f.saved().moveReviews).toBeUndefined();
});

test('a finished render whose joint check stopped is kept free without poses; the check is never sent again', async () => {
	const f = await fixture(false, 'walk');
	await f.finishOriginalChecks();
	// One west body-frame check ended without an answer (lost): its outcome is unknown. (The last west frame: earlier ones
	// share pixels with east frames in this fixture.)
	const lost = f.records.get('old-7')!.requestHash;
	for (const record of f.records.values())
		if (record.requestHash === lost) f.records.set(record.id, { ...record, state: 'lost' });
	await f.q.sync();
	const review = (await reviewMoveResults('rig-recover', f.spec))!;
	expect(review.views.map((view) => view.state)).toEqual(['ready', 'failed']);
	const keep = review.options.find((option) => option.id === 'keep-unposed')!;
	expect(keep).toMatchObject({ gens: 0, paid: false });
	expect(keep.spec.reviewedReceipts).toEqual(expect.arrayContaining(['raw-east', 'raw-west']));
	const posts = f.posts();
	// Bound to the reviewed receipts: a different record of the same request is not what was reviewed.
	const raw = f.records.get('raw-east')!;
	f.records.delete('raw-east');
	f.records.set('raw-east-other', {
		...raw,
		id: 'raw-east-other',
		createdAt: raw.createdAt + 1000
	});
	await f.q.sync();
	await expect(addMove('rig-recover', keep.spec)).rejects.toThrow('no longer saved');
	f.records.delete('raw-east-other');
	f.records.set('raw-east', raw);
	await f.q.sync();
	await addMove('rig-recover', keep.spec);
	expect(f.posts()).toBe(posts);
	const saved = f.saved(),
		idle = saved.manifest.rig.animations[0];
	expect(idle.sources!.west).toBeUndefined();
	expect(idle.sources!.east?.keypoints).toHaveLength(idle.cells);
	expect((saved.rigQa as { redo?: string[] }).redo).toEqual(['idle/west']);
});

test('a replay settles every frame check before pricing, so a stopped check never hides an unbought sibling', async () => {
	const f = await fixture(false, 'walk');
	await f.finishOriginalChecks();
	// West frame 5's check was lost; frame 8, checked after it, was never checked at all.
	// Frame 6's check also stopped, after reporting its charge.
	const stopped = f.records.get('old-4')!.requestHash,
		charged = f.records.get('old-5')!.requestHash,
		unbought = f.records.get('old-7')!.requestHash,
		chargedIds: string[] = [];
	for (const record of [...f.records.values()]) {
		if (record.requestHash === stopped) f.records.set(record.id, { ...record, state: 'lost' });
		if (record.requestHash === charged) {
			f.records.set(record.id, { ...record, state: 'failed', gens: 0.1 });
			chargedIds.push(record.id);
		}
		if (record.requestHash === unbought) f.records.delete(record.id);
	}
	await f.q.sync();
	const review = (await reviewMoveResults('rig-recover', f.spec))!;
	// Every sibling receipt is counted, also those met after the first stop.
	expect(review.recordIds.some((id) => chargedIds.includes(id))).toBe(true);
	expect(review.spentUnknown).toBe(true);
	// The unbought check is priced, so keeping is not free and is not offered as such.
	expect(review.views[1]).toMatchObject({ state: 'failed' });
	expect(review.options.find((option) => option.id === 'keep-unposed')).toBeUndefined();
});

test('a view whose stopped check has a sibling still at PixelLab is reviewed as running, with no free Keep yet', async () => {
	const f = await fixture(false, 'walk');
	await f.finishOriginalChecks();
	const stopped = f.records.get('old-4')!.requestHash,
		running = f.records.get('old-5')!.requestHash;
	for (const record of [...f.records.values()]) {
		if (record.requestHash === stopped) f.records.set(record.id, { ...record, state: 'lost' });
		if (record.requestHash === running) f.records.set(record.id, { ...record, state: 'running' });
	}
	await f.q.sync();
	const review = (await reviewMoveResults('rig-recover', f.spec))!;
	// Still at PixelLab: the review holds every choice (PaidReview, Generate again) until it finishes.
	expect(review.views.map((view) => view.state)).toEqual(['ready', 'running']);
	expect(review.views[1].notes).toContainEqual(
		expect.objectContaining({ key: 'create.errors.requestStoppedResume' })
	);
	expect(review.options.find((option) => option.id === 'keep-unposed')).toBeUndefined();
});

test('a body move stopped after every view was bought resumes free with the same seed', async () => {
	const f = await fixture(false, 'walk');
	await f.finishOriginalChecks();
	const review = (await reviewMoveResults('rig-recover', f.spec))!;
	expect(review.views.map((view) => view.state)).toEqual(['ready', 'ready']);
	expect(review.options).toMatchObject([{ id: 'resume', gens: 0, paid: false }]);
	expect(review.options[0].spec.seed).toBe(f.spec.seed);
});

test.each(['running', 'done', 'lost'] as const)(
	'a restored reviewed move reattaches to its own %s submission without buying it again',
	async (state) => {
		const f = await fixture(false, 'walk');
		await f.finishOriginalChecks();
		const requestHash = f.records.get('old-7')!.requestHash;
		const done = [...f.records.values()].find(
			(record) => record.requestHash === requestHash && record.state === 'done'
		)!;
		for (const [id, record] of f.records)
			if (record.requestHash === requestHash) f.records.delete(id);
		await f.q.sync();
		const review = (await reviewMoveResults('rig-recover', { ...f.spec, activityScope: 'prior' }))!;
		const resume = review.options.find((option) => option.id === 'resume')!;
		expect(resume.gens).toBeCloseTo(0.1);
		expect(resume.spec.activityScope).toBeUndefined();
		const spec = { ...resume.spec, activityScope: 'persisted-continuation' };
		if (state === 'done') {
			f.records.set(done.id, { ...done, activityScope: 'another-continuation' });
			await f.q.sync();
			await expect(addMove('rig-recover', spec)).rejects.toThrow('saved results changed');
		}
		f.records.set(done.id, { ...done, state, activityScope: spec.activityScope });
		await f.q.sync();
		if (state === 'running') {
			const settled = vi.mocked(queue.settled),
				original = settled.getMockImplementation()!;
			settled.mockImplementation((id) => (id === done.id ? Promise.resolve(done) : original(id)));
		}
		const posts = f.posts();
		if (state === 'lost') await expect(addMove('rig-recover', spec)).rejects.toThrow('lost');
		else await expect(addMove('rig-recover', spec)).resolves.toMatchObject({ moveReview: spec.id });
		expect(f.posts()).toBe(posts);
	}
);

test('a targeted view that misses only numerical body checks is not failed: it resumes free into the staged review', async () => {
	// Before soft gates, a numbers-only view of a targeted move counted as failed and the review pushed a paid re-roll.
	const f = await fixture('feet', 'walk');
	await f.finishOriginalChecks();
	expect(f.spec.dirs?.length).toBeGreaterThan(0);
	const review = (await reviewMoveResults('rig-recover', f.spec))!;
	expect(review.views.map((view) => view.state)).toEqual(['ready', 'ready']);
	expect(review.options).toMatchObject([
		{ id: 'resume', gens: 0, paid: false, spec: { reviewBeforePublish: true } }
	]);
});

test('a managed walk whose paid motion sent back a standing that is not ours resumes free from the cache', async () => {
	// 9 frames for 8 with frame 0 PixelLab's registered standing in an outfit ours lacks, and no Fix frames history: before
	// the echo was dropped by position, every view failed on the frame count and the review offered a paid re-roll that had
	// to fail the same way.
	const f = await fixture(false, 'managed-walk');
	await f.finishOriginalChecks();
	const posts = f.posts();
	const review = (await reviewMoveResults('rig-recover', f.spec))!;
	expect(review.views.map((view) => view.state)).toEqual(['ready', 'ready']);
	expect(review.options).toMatchObject([{ id: 'resume', gens: 0, paid: false }]);
	expect(f.enqueue).not.toHaveBeenCalled();
	expect(f.posts()).toBe(posts);
	// The cached-recovery inspection reads the same paid motion records and accepts them the same way: a warning-only body
	// of that shape is offered as a free Keep instead of failing on the frame count.
	const warned = await fixture('feet', 'managed-walk');
	await warned.finishOriginalChecks();
	const recovery = await reviewMoveRecovery('rig-recover', warned.spec);
	expect(recovery.unavailable).toBeUndefined();
	expect(recovery.keep?.directions.map((view) => view.dir)).toEqual(['east', 'west']);
	expect(warned.enqueue).not.toHaveBeenCalled();
	// Keeping them publishes the dropped echo's evidence with each recovered clip.
	const access = vi
		.spyOn(characterLink, 'managedMoveAccess')
		.mockRejectedValue(new Error('PixelLab is offline.'));
	const originalKey = queue.key;
	queue.key = 'synthetic-key';
	const activityScope = 'paid:offline-keep';
	try {
		await addMove('rig-recover', { ...keepConsent(warned.spec, recovery.keep!), activityScope });
	} finally {
		queue.key = originalKey;
	}
	expect(access).not.toHaveBeenCalled();
	expect(warned.enqueue).not.toHaveBeenCalled();
	expect(warned.publishedReceipts.get(projects.keptMoveReceiptKey(activityScope))).toEqual({
		characterId: 'rig-recover',
		moveId: warned.spec.id,
		reviewId: recovery.keep!.qaHash
	});
	const sources = warned.saved().manifest.rig.animations.find((a) => a.id === 'idle')!.sources!;
	for (const dir of ['east', 'west'] as const)
		expect(sources[dir]?.motionEcho?.maskIoU).toBeLessThan(1);
});
