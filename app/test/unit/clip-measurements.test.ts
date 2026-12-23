import { afterEach, expect, test, vi } from 'vitest';
import { addMove } from '../../src/studio/create.ts';
import { queue, type JobRec } from '../../src/lib/pixellab/queue.ts';
import * as db from '../../src/lib/store/db.ts';
import * as projects from '../../src/lib/store/project.ts';
import { base64ToBytes, makeImg } from '../../src/lib/image/png.ts';
import { decodePngBytes, encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { buildRig } from '../../src/lib/rig/freeze.ts';
import { cellHash, type Keypoint, type Rig } from '../../src/lib/rig/rig.ts';
import { LABELS, hasAll } from '../../src/lib/rig/poses.ts';
import { clipQa } from '../../src/lib/rig/clips.ts';
import { bodyQualityNote, plainReasonMessage, setupWarningNote } from '../../src/studio/model.ts';
import type { Manifest } from '../../src/lib/store/manifest.ts';
import { CURRENT_FORMAT } from '../../src/lib/store/manifest.ts';

afterEach(() => vi.restoreAllMocks());
const points = (): Keypoint[] =>
	LABELS.map((label, i) => ({ label, x: 0.35 + i * 0.01, y: 0.3 + i * 0.015 }));
function body(warning = false, marker = 0) {
	const im = makeImg(64, 64);
	for (let y = warning ? 0 : 10; y < 60; y++)
		for (let x = 25; x < 39; x++)
			im.data.set(warning ? [30, 50, 220, 255] : [180, 140, 120, 255], (y * 64 + x) * 4);
	if (marker) im.data.set([marker, 140, 120, 255], (10 * 64 + 25) * 4);
	return im;
}
async function fixture(validAttempts: boolean[]) {
	const rest = body(),
		hash = await cellHash(rest),
		k = points();
	const rig: Rig = {
		cell: { w: 64, h: 64 },
		pivot: { x: 32, y: 60 },
		baseHash: hash,
		baseItem: 'base',
		directions: [{ id: 'south' }],
		rest: { south: { image: hash, keypoints: k } },
		animations: [
			{
				id: 'idle',
				cells: 1,
				loop: true,
				frames: [{ cell: 0, ms: 100 }],
				sources: {
					south: {
						route: 'skeleton-v3',
						reference: hash,
						keypoints: [k],
						measured: [k],
						provenance: []
					}
				}
			}
		]
	};
	const manifest: Manifest = {
		format: CURRENT_FORMAT,
		name: 'Fixture',
		app: '',
		rig,
		items: [
			{
				id: 'base',
				name: 'Body',
				slot: 'body',
				mirror: 'generate',
				status: 'accepted',
				prompt: '',
				materials: [],
				provenance: [],
				baseHash: hash,
				layers: [{ id: 'main', role: 'fg', z: 0, cells: { idle: { south: [hash] } } }]
			}
		],
		materials: [],
		slots: [{ id: 'body', z: 0, class: 'rigid' }],
		presets: []
	};
	let saved: projects.StoredProject = {
		id: 'rig-measured',
		savedAt: 'original',
		origin: 'studio',
		manifest,
		character: { id: 'managed', looks: 'body' }
	};
	const original = structuredClone(saved),
		blobs = new Map<string, Blob>(),
		requested = new Map<number, Keypoint[]>();
	let raws = 0;
	vi.spyOn(projects, 'loadProject').mockImplementation(async () => {
		const rec = structuredClone(saved);
		return { rec, project: { manifest: rec.manifest, images: new Map([[hash, rest]]) } };
	});
	vi.spyOn(db, 'get').mockImplementation(async () => structuredClone(saved));
	vi.spyOn(db, 'getBlob').mockImplementation(async (id) => blobs.get(id));
	const put = vi.spyOn(db, 'put').mockResolvedValue(undefined);
	const update = vi.spyOn(db, 'update').mockImplementation(async (_store, _id, change) => {
		saved = change(structuredClone(saved)) as projects.StoredProject;
	});
	const atomic = vi.spyOn(db, 'updateCharacter').mockImplementation(async (_id, images, change) => {
		const next = change(structuredClone(saved)) as projects.StoredProject;
		for (const [h, blob] of images) blobs.set(h, blob);
		saved = next;
	});
	vi.spyOn(queue, 'enqueue').mockImplementation(async (req) => {
		if (req.path === '/animate-with-skeleton-v3') {
			const attempt = raws++,
				keypoints = (req.body as { keypoints: Keypoint[][] }).keypoints;
			const frames = await Promise.all(
				keypoints.map(async (kp, i) => {
					const marker = 100 + attempt * 10 + i,
						sha = `raw-${attempt}-${i}`;
					requested.set(marker, kp);
					blobs.set(
						sha,
						new Blob(
							[
								(await encodePngBytes(
									body(validAttempts[attempt], marker)
								)) as Uint8Array<ArrayBuffer>
							],
							{ type: 'image/png' }
						)
					);
					return { label: String(i), sha };
				})
			);
			return {
				id: `raw-${attempt}`,
				state: 'done',
				params: req.body,
				endpoint: req.path,
				requestHash: 'test',
				createdAt: 0,
				gens: 3,
				usd: 0,
				jobs: [{ id: 'job', results: frames }]
			} as unknown as JobRec;
		}
		if (req.path === '/estimate-skeleton') {
			const image = await decodePngBytes(
				base64ToBytes((req.body as { image: { base64: string } }).image.base64)
			);
			const marker = image.data[(10 * 64 + 25) * 4],
				attempt = Math.floor((marker - 100) / 10);
			return {
				id: `check-${marker}`,
				state: 'done',
				endpoint: req.path,
				params: req.body,
				requestHash: `check-${marker}`,
				createdAt: 0,
				response: { keypoints: validAttempts[attempt] ? requested.get(marker) : [] },
				jobs: []
			} as unknown as JobRec;
		}
		throw new Error(`Unexpected route ${req.path}`);
	});
	return {
		run: () =>
			addMove(saved.id, {
				id: 'idle',
				action: 'idle',
				seed: 7,
				frames: 4,
				items: [],
				replace: true
			}),
		original,
		saved: () => saved,
		raws: () => raws,
		put,
		update,
		atomic
	};
}

test('incomplete measurements stop without buying a replacement body or publishing any cell', async () => {
	const f = await fixture([false, false]);
	await expect(f.run()).rejects.toThrow('valid joints were not found on every frame');
	expect(f.raws()).toBe(1);
	expect(f.put).not.toHaveBeenCalled();
	expect(f.update).not.toHaveBeenCalled();
	expect(f.atomic).not.toHaveBeenCalled();
	expect(f.saved()).toEqual(f.original);
});

test('complete artwork with review notes is saved without buying another candidate', async () => {
	const qa = clipQa({
		anim: 'idle',
		rest: body(),
		frames: [body(true)],
		requested: [points()],
		measured: [points()],
		stray: 0
	});
	expect(qa.fails).toHaveLength(0);
	// The frame is recolored whole: off the standing palette, at the border, and the standing color is gone.
	expect(qa.warnings).toHaveLength(3);
	const f = await fixture([true, false]);
	const result = await f.run();
	expect(result.warnings).toEqual(
		expect.arrayContaining([
			expect.stringContaining('palette similarity'),
			expect.stringContaining('frame border')
		])
	);
	expect(f.raws()).toBe(1);
	expect(f.atomic).toHaveBeenCalledOnce();
	const saved = f.saved(),
		source = saved.manifest.rig.animations[0].sources!.south!;
	expect(source.measured).toHaveLength(4);
	expect(source.measured!.every(hasAll)).toBe(true);
	expect(Object.keys(saved.skeletons!)).toHaveLength(4);
	expect((saved.rigQa as { warnings: string[] }).warnings).toEqual(
		expect.arrayContaining([
			expect.stringContaining('palette similarity'),
			expect.stringContaining('frame border')
		])
	);
});

test('every note of the body checks has plain words, matched on the text the checks write', async () => {
	const shoulders = (left: number, right: number) =>
		points().map((p) => ({
			...p,
			x: p.label === 'LEFT SHOULDER' ? left : p.label === 'RIGHT SHOULDER' ? right : p.x
		}));
	const tall = body();
	for (let x = 25; x < 39; x++)
		for (let y = 60; y < 63; y++)
			tall.data.set(tall.data.subarray((59 * 64 + x) * 4, (59 * 64 + x) * 4 + 4), (y * 64 + x) * 4);
	const bubble = body();
	bubble.data.set([180, 140, 120, 255], (4 * 64 + 50) * 4);
	const check = (
		frames: ReturnType<typeof body>[],
		measured: (Keypoint[] | undefined)[],
		requested = measured.map((k) => k ?? points())
	) =>
		clipQa({
			anim: 'walk',
			rest: body(),
			frames,
			requested,
			measured,
			stray: 0,
			disconnectedPixels: frames.includes(bubble) ? 1 : 0,
			facing: { dir: 'south', rest: shoulders(0.6, 0.4) }
		});
	const wide = shoulders(0.6, 0.4);
	const findings = [
		check([body(true)], [points().map((p) => ({ ...p, x: p.x + 0.2 }))], [points()]),
		check([tall, bubble, body()], [shoulders(0.51, 0.49), shoulders(0.4, 0.6), wide]),
		check([makeImg(64, 64)], [undefined], [points(), points()])
	].flatMap((qa) => [...qa.fails, ...qa.warnings]);
	const built = await buildRig(
		[{ id: 'idle', dirs: { south: [body(), body(true), makeImg(64, 64)] } }],
		{ directions: [{ id: 'south' }] }
	);
	findings.push(...built.warnings.map((note) => note.replace(/^idle\/south: /, '')));
	const keys = findings.map((finding) => {
		const plain = plainReasonMessage(finding);
		return typeof plain === 'string' ? plain : plain.key.replace('studioModel.body.', '');
	});
	expect(new Set(keys)).toEqual(
		new Set([
			'arms',
			'feet',
			'colors',
			'edge',
			'lostColors',
			'looseMarks',
			'sideways',
			'turnsAway',
			'emptyFrame',
			'headroom',
			'missingJoints',
			'frameCount'
		])
	);
});

test('a body check note names the move and the view as the reader sees them', () => {
	const said: unknown[] = [];
	const translate = ((key: string, vars: Record<string, unknown> = {}) => {
		said.push([key, vars]);
		return key;
	}) as Parameters<typeof bodyQualityNote>[1];
	bodyQualityNote(
		'war-cry/south: colors of the standing body are missing in frames 2, 3; check for a lost part such as hair',
		translate,
		() => 'Süden',
		() => 'Kriegsschrei'
	);
	expect(said).toEqual([
		['studioModel.body.lostColors', { frames: '2, 3', count: 2 }],
		[
			'studioModel.bodyQuality',
			{ move: 'Kriegsschrei', direction: 'Süden', reason: 'studioModel.body.lostColors' }
		]
	]);
});

test('a new character’s headroom note is worded like the one of setup', () => {
	const translate = ((key: string, vars: Record<string, unknown> = {}) =>
		`${key} ${vars.direction} ${vars.count}`) as Parameters<typeof setupWarningNote>[1];
	for (const note of [
		'south-east leaves 3 px above the head; tall hair or hats may need a larger frame.',
		'south-east: standing headroom 3 px; tall hair or hats may need a larger frame'
	])
		expect(setupWarningNote(note, translate)).toBe('setup.warnings.headroom south-east 3');
});
