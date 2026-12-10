import { afterEach, expect, test, vi } from 'vitest';
import { creationLooks, drawRequest, parallelGeneration, run } from '../../src/studio/create.ts';
import {
	bodyTypeOf,
	newCharacterDraft,
	writeBodyType,
	writeDetails,
	writeTrait
} from '../../src/studio/characterConfig.ts';
import { estimate } from '../../src/studio/movePricing.ts';
import { queue, type JobRec } from '../../src/lib/pixellab/queue.ts';
import { DIRECTIONS } from '../../src/lib/rig/rig.ts';

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}
afterEach(() => vi.restoreAllMocks());

test('first failed direction prevents a submitted sibling from starting follow-up work or progress', async () => {
	const sent = deferred<void>(),
		siblingFinished = deferred<void>(),
		failure = new Error('synthetic lost estimate');
	const calls: string[] = [];
	const pending = parallelGeneration([
		async (signal) => {
			try {
				calls.push('already submitted');
				await sent.promise; // represents an already sent paid request: it is allowed to finish
				signal.throwIfAborted();
				calls.push('follow-up estimate or reroll');
				return 'late';
			} finally {
				siblingFinished.resolve();
			}
		},
		async () => {
			throw failure;
		}
	]);
	await expect(pending).rejects.toBe(failure);
	sent.resolve();
	await siblingFinished.promise;
	expect(calls).toEqual(['already submitted']);
	// A deliberate new attempt owns an independent scope.
	await expect(
		parallelGeneration([
			async (signal) => {
				signal.throwIfAborted();
				return 'new attempt';
			}
		])
	).resolves.toEqual(['new attempt']);
});

test('aborting one direction consumer leaves shared cancellation to the queue and ignores its late result', async () => {
	const record = { id: 'synthetic-record', state: 'queued' } as JobRec;
	const finished = deferred<JobRec>(),
		scope = new AbortController(),
		failure = new Error('sibling failed');
	const enqueue = vi.spyOn(queue, 'enqueue').mockResolvedValue(record);
	vi.spyOn(queue, 'settled').mockReturnValue(finished.promise);
	const cancel = vi.spyOn(queue, 'cancel').mockResolvedValue();
	const result = run(
		{ method: 'POST', path: '/synthetic', body: { seed: 1 } },
		'test',
		'test',
		false,
		true,
		scope.signal
	);
	await Promise.resolve();
	await Promise.resolve();
	scope.abort(failure);
	expect(enqueue.mock.calls[0][1]?.signal).toBe(scope.signal);
	expect(cancel).not.toHaveBeenCalled();
	finished.resolve({ ...record, state: 'done' });
	await expect(result).rejects.toBe(failure);
});

test('a four-legged body draws on the quadruped template without humanoid prompt text, at the same price', () => {
	const draft = newCharacterDraft();
	writeTrait(draft, 'skin', 'Tan');
	writeDetails(draft, 'a gray war horse');
	writeBodyType(draft, 'four-legged');
	const spec = {
		description: draft.prompt,
		exactPrompt: true,
		size: 64,
		...bodyTypeOf(draft)
	};
	const request = drawRequest(spec, 7) as { path: string; body: Record<string, unknown> };
	expect(request.path).toBe('/create-character-v3');
	expect(request.body).toMatchObject({ template_id: 'lion', description: 'a gray war horse' });
	expect(creationLooks(spec)).toBe('a gray war horse, no rider, no weapon');
	expect(estimate(spec)).toEqual(estimate({ size: 64 }));
	writeBodyType(draft, 'humanoid');
	const humanoid = { description: draft.prompt, exactPrompt: true, size: 64, ...bodyTypeOf(draft) };
	expect(drawRequest(humanoid, 7)).toMatchObject({
		body: { template_id: 'mannequin', description: draft.prompt }
	});
	expect(draft.prompt).toContain('a gray war horse\nplain bald paperdoll base body');
});

test('creation estimate covers only the standing draw regardless of facing plan', () => {
	const east = { id: 'east' as const },
		west = { id: 'west' as const };
	for (const [directions] of [
		[[{ id: 'south' as const }, east, { id: 'north' as const }, west], 4],
		[
			[
				{ id: 'south' as const },
				east,
				{ id: 'north' as const },
				{ ...west, mirrorOf: 'east' as const }
			],
			3
		],
		[DIRECTIONS.map((id) => ({ id })), 8]
	] as const) {
		const cost = estimate({ size: 48, directions: [...directions] });
		expect(cost.gens).toBe(2);
		expect(cost.maxGens).toBe(cost.gens);
	}
});

test('explicit generation seed identifies safe automatic-unsent recovery attempts', async () => {
	const record = { id: 'synthetic-done', state: 'done' } as JobRec;
	const enqueue = vi.spyOn(queue, 'enqueue').mockResolvedValue(record);
	await parallelGeneration(
		[
			async (signal) =>
				run({ method: 'POST', path: '/synthetic' }, 'test', 'test', true, true, signal)
		],
		456
	);
	expect(enqueue.mock.calls[0][1]?.attempt).toBe(456);
});

test.each([0, 1, 2])(
	'body requests carry mandatory workflow Tier %i without an unconditional paid tier',
	async (minimumTier) => {
		const record = { id: 'synthetic-done', state: 'done' } as JobRec;
		const enqueue = vi.spyOn(queue, 'enqueue').mockResolvedValue(record);
		await parallelGeneration(
			[
				async (signal) =>
					run(
						{ method: 'POST', path: '/create-character-v3' },
						'test',
						'studio-base',
						false,
						true,
						signal
					)
			],
			undefined,
			undefined,
			minimumTier
		);
		expect(enqueue.mock.calls[0][1]?.minimumTier).toBe(minimumTier);
	}
);
