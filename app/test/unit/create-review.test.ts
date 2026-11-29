import { afterEach, expect, test, vi } from 'vitest';
import {
	createCharacter,
	drawRequest,
	reviewCreateResults,
	type CreateSpec
} from '../../src/studio/create.ts';
import * as queueModule from '../../src/lib/pixellab/queue.ts';
import { queue, type JobRec } from '../../src/lib/pixellab/queue.ts';
import * as db from '../../src/lib/store/db.ts';
import { DIRECTIONS } from '../../src/lib/rig/rig.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { encodePngBytes } from '../../src/lib/image/pngraw.ts';

afterEach(() => vi.restoreAllMocks());

const record = (id: string, requestHash: string, extra: Partial<JobRec>): JobRec =>
	({
		id,
		label: id,
		method: 'POST',
		endpoint: '/create-character-v3',
		params: {},
		inputs: [],
		requestHash,
		state: 'done',
		attempts: 1,
		nextAt: 0,
		createdAt: 1,
		jobs: [],
		gens: 0,
		usd: 0,
		...extra
	}) as JobRec;

test('reuses the approved draw after a save failure and refuses to resend a missing receipt', async () => {
	vi.spyOn(db, 'get').mockResolvedValue(undefined);
	const im = makeImg(48, 48);
	for (let y = 8; y < 44; y++)
		for (let x = 20; x < 27; x++) im.data.set([170, 120, 90, 255], (y * 48 + x) * 4);
	const blob = new Blob([(await encodePngBytes(im)) as Uint8Array<ArrayBuffer>], {
		type: 'image/png'
	});
	vi.spyOn(db, 'getBlob').mockResolvedValue(blob);
	const spec: CreateSpec = {
		name: 'Fixture',
		description: 'body',
		seed: 7,
		size: 48,
		directions: [{ id: 'south' }, { id: 'east' }, { id: 'north' }, { id: 'west' }],
		projectId: 'rig-create-review'
	};
	const draw = await queueModule.requestIdentity(drawRequest(spec, spec.seed));
	const snapshot = vi.spyOn(queue, 'snapshot').mockReturnValue({
		jobs: [
			record('draw', draw.requestHash, {
				gens: 2,
				jobs: [
					{
						id: 'remote',
						status: 'completed',
						done: true,
						results: DIRECTIONS.map((label) => ({ label, sha: label }))
					}
				]
			})
		]
	} as ReturnType<typeof queue.snapshot>);
	const enqueue = vi.spyOn(queue, 'enqueue');
	const review = (await reviewCreateResults(spec))!;
	expect(review.spent).toBe(2);
	expect(review.recordIds).toEqual(['draw']);
	expect(review.views).toHaveLength(8);
	expect(review.views.every((view) => view.state === 'ready' && view.frames.length === 1)).toBe(
		true
	);
	expect(review.options).toHaveLength(1);
	const [option] = review.options;
	expect(option).toMatchObject({ id: 'resume', gens: 0, paid: false, spec: { seed: 7 } });
	snapshot.mockReturnValue({ ...snapshot(), jobs: [] });
	await expect(createCharacter(option.spec)).rejects.toMatchObject({
		translation: { key: 'create.errors.resultMissingStorage' }
	});
	expect(enqueue).not.toHaveBeenCalled();
	vi.mocked(db.get).mockRejectedValueOnce(new Error('Interrupted review read'));
	await expect(reviewCreateResults(spec)).rejects.toThrow('Interrupted review read');
});

test('fits the original paid artwork in a different frame for free', async () => {
	vi.spyOn(db, 'get').mockResolvedValue(undefined);
	// A 48 px body drawn into a 44 px frame (the frame-room warning was accepted): the art reaches 1 row below the frame.
	const im = makeImg(48, 48);
	for (let y = 4; y < 47; y++)
		for (let x = 20; x < 27; x++) im.data.set([170, 120, 90, 255], (y * 48 + x) * 4);
	const blob = new Blob([(await encodePngBytes(im)) as Uint8Array<ArrayBuffer>], {
		type: 'image/png'
	});
	vi.spyOn(db, 'getBlob').mockResolvedValue(blob);
	const spec: CreateSpec = {
		name: 'Fixture',
		description: 'body',
		seed: 7,
		size: 48,
		frame: 44,
		acceptedWarnings: ['frame-room'],
		directions: [{ id: 'south' }, { id: 'east' }, { id: 'north' }, { id: 'west' }],
		projectId: 'rig-create-overflow'
	};
	const draw = await queueModule.requestIdentity(drawRequest(spec, spec.seed));
	vi.spyOn(queue, 'snapshot').mockReturnValue({
		jobs: [
			record('draw', draw.requestHash, {
				gens: 2,
				jobs: [
					{
						id: 'remote',
						status: 'completed',
						done: true,
						results: DIRECTIONS.map((label) => ({ label, sha: label }))
					}
				]
			})
		]
	} as unknown as ReturnType<typeof queue.snapshot>);
	const enqueue = vi.spyOn(queue, 'enqueue');
	const review = (await reviewCreateResults(spec))!;
	expect(enqueue).not.toHaveBeenCalled();
	expect(review.views.every((view) => view.state === 'failed')).toBe(true);
	// The view is named inside the sentence as the language writes it there ("the south view"), never by its id.
	expect(review.views[0].notes[0]).toEqual({
		key: 'create.errors.viewDoesFitPx',
		vars: { direction: { key: 'directionInline.south' }, cell: 44 }
	});
	// Both placements reuse the paid draw.
	expect(review.options).toMatchObject([
		{ id: 'lift', gens: 0, paid: false, primary: true, spec: { frame: 44, lift: 1 } },
		{
			id: 'enlarge-frame',
			gens: 0,
			paid: false,
			primary: false,
			label: { key: 'createReview.largerFrame', vars: { size: 48 } },
			spec: { frame: 48 }
		}
	]);
	for (const option of review.options) {
		// The drawing request never includes the frame or the placement: the same seed is a cache hit.
		const again = await queueModule.requestIdentity(drawRequest(option.spec, option.spec.seed));
		expect(again.requestHash).toBe(draw.requestHash);
		expect(option.spec).toMatchObject({
			seed: 7,
			projectId: spec.projectId,
			acceptedWarnings: ['frame-room']
		});
	}
	// The initial replay and its preview read all views. Fail only when pricing a placement choice.
	let availableReads = 2 * DIRECTIONS.length;
	vi.mocked(db.getBlob).mockImplementation(async () => {
		if (availableReads-- === 0) throw new Error('Interrupted placement artwork read');
		return blob;
	});
	await expect(reviewCreateResults(spec)).rejects.toThrow('Interrupted placement artwork read');
});
