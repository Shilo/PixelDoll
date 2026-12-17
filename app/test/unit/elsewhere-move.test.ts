import { describe, expect, it } from 'vitest';
import { mirroredMove } from '../../src/studio/elsewhereMove.ts';
import { REQUEST_TEXT, requestTextOf, runningFlow } from '../../src/lib/store/db.ts';

describe('mirroredMove', () => {
	const spec = { id: 'spin', frames: 4, items: [], seed: 1 };
	const queued = { projectId: 'fixture:s2', spec: { id: 'idle', frames: 4, items: [], seed: 2 } };

	it('mirrors the move another tab is running and the moves queued behind it', () => {
		expect(
			mirroredMove({
				projectId: 'fixture:s2',
				spec,
				status: 'running',
				requestText: REQUEST_TEXT,
				queued: [queued]
			})
		).toEqual({ projectId: 'fixture:s2', spec, progress: null, queued: [queued] });
	});

	it('has nothing to show once the record finishes, stops or cannot be read', () => {
		expect(mirroredMove(undefined)).toBeNull();
		expect(
			mirroredMove({ projectId: 'fixture:s2', spec, status: 'failed', requestText: REQUEST_TEXT })
		).toBeNull();
		expect(
			mirroredMove({ projectId: 'fixture:s2', spec, status: 'review', requestText: REQUEST_TEXT })
		).toBeNull();
		expect(
			mirroredMove({ projectId: 'fixture:s2', spec, status: 'running', requestText: 1 })
		).toBeNull();
		expect(mirroredMove({ spec, status: 'running', requestText: REQUEST_TEXT })).toBeNull();
		expect(
			mirroredMove({ projectId: 'fixture:s2', status: 'running', requestText: REQUEST_TEXT })
		).toBeNull();
		expect(
			mirroredMove({
				projectId: 'fixture:s2',
				spec: { id: 'spin', frames: 4, seed: 1 },
				status: 'running',
				requestText: REQUEST_TEXT
			})
		).toBeNull();
	});

	it('keeps a four-legged create from builds that only compare the number, and nothing else', () => {
		const four = { bodyType: 'four-legged' };
		expect(requestTextOf(spec)).toBe(REQUEST_TEXT);
		expect(requestTextOf(four)).not.toBe(REQUEST_TEXT);
		const run = (spec: object, requestText: number | string) =>
			runningFlow({ status: 'running', spec, requestText });
		expect(run(four, requestTextOf(four))).toBe(true);
		expect(run(four, REQUEST_TEXT)).toBe(false);
		// A body this build does not know waits too.
		expect(run({ bodyType: 'winged' }, `${REQUEST_TEXT}:winged`)).toBe(false);
	});

	it('drops queue entries that cannot name a move', () => {
		expect(
			mirroredMove({
				projectId: 'fixture:s2',
				spec,
				status: 'running',
				requestText: REQUEST_TEXT,
				queued: [
					queued,
					null,
					{},
					{ projectId: '', spec },
					{ projectId: 'fixture:s2' },
					{ projectId: 'fixture:s2', spec: { id: 'jump' } }
				]
			})
		).toEqual({ projectId: 'fixture:s2', spec, progress: null, queued: [queued] });
	});
});
