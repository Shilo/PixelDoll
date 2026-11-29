import { afterEach, expect, test, vi } from 'vitest';
import { checkedKeypoints, createCharacter, joints } from '../../src/studio/create.ts';
import { queue, type JobRec } from '../../src/lib/pixellab/queue.ts';
import * as db from '../../src/lib/store/db.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { DIRECTIONS, type Keypoint } from '../../src/lib/rig/rig.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { encodePngBytes } from '../../src/lib/image/pngraw.ts';

afterEach(() => vi.restoreAllMocks());
const valid = (): Keypoint[] =>
	LABELS.map((label, i) => ({ label, x: 0.25 + i * 0.01, y: 0.3 + i * 0.02 }));

test('valid normalized measurements can be reordered and rounded without mutating the originals', () => {
	const raw = valid().reverse(),
		before = structuredClone(raw);
	raw[0].x = 0.99996;
	before[0].x = raw[0].x;
	const out = checkedKeypoints(raw)!;
	expect(out.map((p) => p.label)).toEqual(LABELS);
	expect(out.find((p) => p.label === raw[0].label)?.x).toBe(1);
	expect(raw).toEqual(before);
});

test.each([null, '0.5', NaN, Infinity, -Infinity, -0.00004, 1.00004, 32])(
	'unrounded invalid coordinate %s is rejected before it reaches the saved pose',
	(bad) => {
		const raw = valid() as unknown as { label: string; x: unknown; y: unknown }[];
		raw[0].x = bad;
		expect(checkedKeypoints(raw)).toBeUndefined();
	}
);

test.each([
	() => [...valid(), valid()[0]],
	() => [...valid().slice(1), valid()[1]],
	() => valid().map((p, i) => (i ? p : { ...p, label: 'UNKNOWN' })),
	() => valid().slice(1)
])(
	'raw estimator cannot hide duplicate, unknown, extra or missing labels through reordering',
	(make) => {
		expect(checkedKeypoints(make())).toBeUndefined();
	}
);

test('joints validates actual raw API output before rounding a just-outside coordinate into range', async () => {
	const raw = valid();
	raw[0].x = 1.00004;
	const enqueue = vi
		.spyOn(queue, 'enqueue')
		.mockResolvedValue({ state: 'done', response: { keypoints: raw } } as JobRec);
	await expect(joints(makeImg(64, 64))).resolves.toBeUndefined();
	expect(enqueue).toHaveBeenCalledOnce();
	expect(enqueue.mock.calls[0][0].path).toBe('/estimate-skeleton');
});

test('creation saves artwork even if a draw reports an unusable skeleton', async () => {
	vi.spyOn(db, 'get').mockResolvedValue(undefined);
	const im = makeImg(48, 48);
	for (let y = 8; y < 44; y++)
		for (let x = 20; x < 27; x++) im.data.set([170, 120, 90, 255], (y * 48 + x) * 4);
	const blob = new Blob([(await encodePngBytes(im)) as Uint8Array<ArrayBuffer>], {
		type: 'image/png'
	});
	vi.spyOn(db, 'getBlob').mockResolvedValue(blob);
	const publish = vi.spyOn(db, 'putCharacter').mockResolvedValue();
	vi.spyOn(db, 'askPersist').mockImplementation(() => {});
	const enqueue = vi.spyOn(queue, 'enqueue').mockImplementation(async (req) => {
		if (
			req.path !== '/create-character-v3' ||
			(req.body as { reference_image?: unknown }).reference_image
		)
			throw new Error('Unexpected preparation while drawing');
		return {
			state: 'done',
			method: 'POST',
			endpoint: req.path,
			params: req.body,
			requestHash: 'drawn',
			gens: 2,
			createdAt: 1,
			response: { character_id: 'fixture-draw', skeletons: { '2d_references': 'invalid' } },
			jobs: [{ results: DIRECTIONS.map((label) => ({ label, sha: label })) }]
		} as JobRec;
	});
	await expect(
		createCharacter({
			name: 'Fixture',
			description: 'body',
			seed: 1,
			size: 48,
			directions: [{ id: 'south' }, { id: 'east' }, { id: 'north' }, { id: 'west' }],
			projectId: 'rig-rest-validation'
		})
	).resolves.toBe('rig-rest-validation');
	expect(enqueue.mock.calls.map(([r]) => r.path)).toEqual(['/create-character-v3']);
	const stored = publish.mock.calls[0][1] as StoredProject;
	expect(stored.character?.id).toBe('');
	expect(Object.values(stored.manifest.rig.rest ?? {}).map((view) => view?.keypoints)).toEqual(
		DIRECTIONS.map(() => [])
	);
});
