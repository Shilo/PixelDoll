import { expect, test } from 'vitest';
import type { JobRec } from '../../src/lib/pixellab/queue.ts';
import { listJobs, startedRows, type ListedJob } from '../../src/studio/activityOrder.ts';

/** Activity open through these queue states, each written as "job:state" oldest first: its rows after the last one. */
function rowsAfter(...changes: string[]) {
	let listed: ListedJob[] = [];
	for (const change of changes)
		listed = listJobs(
			listed,
			change.split(' ').map((job) => {
				const [id, state] = job.split(':');
				return { id, state: state as JobRec['state'] };
			})
		);
	const ids = listed.map(({ id }) => id),
		started = startedRows(listed);
	return { generating: ids.slice(0, started), waiting: ids.slice(started) };
}

test('waiting jobs cross the Waiting heading as they start, and finished ones keep their row', () => {
	expect(
		rowsAfter(
			'a:running b:running c:queued d:queued',
			'a:running b:done c:running d:queued',
			'a:done b:done c:running d:queued e:queued'
		)
	).toEqual({ generating: ['b', 'a', 'c'], waiting: ['d', 'e'] });
	// With nothing live, the next job starts a new list.
	expect(
		rowsAfter('a:running b:queued', 'a:done b:canceled', 'a:done b:canceled c:queued')
	).toEqual({ generating: [], waiting: ['c'] });
});

test('a job canceled while it waits stays under Waiting', () => {
	expect(rowsAfter('a:queued b:queued', 'a:canceled b:queued')).toEqual({
		generating: [],
		waiting: ['a', 'b']
	});
	expect(rowsAfter('a:running b:queued c:queued', 'a:running b:canceled c:queued')).toEqual({
		generating: ['a'],
		waiting: ['b', 'c']
	});
	// Clear removes it from the queue, and the job that still waits stays where it is.
	expect(
		rowsAfter('a:queued b:queued c:queued', 'a:queued b:canceled c:queued', 'a:queued c:queued')
	).toEqual({ generating: [], waiting: ['a', 'c'] });
	// One stopped while it ran is not one that waited.
	expect(rowsAfter('a:running b:queued', 'a:canceled b:queued')).toEqual({
		generating: ['a'],
		waiting: ['b']
	});
});

test('a job stays under Waiting until PixelLab accepts it, so refusals for lack of room move nothing', () => {
	const waiting = { generating: ['a'], waiting: ['b', 'c'] };
	expect(rowsAfter('a:running b:queued c:queued', 'a:running b:submitting c:queued')).toEqual(
		waiting
	);
	expect(rowsAfter('a:running b:submitting c:queued', 'a:running b:queued c:queued')).toEqual(
		waiting
	);
	// A later job already runs below it: the rows stay, and its own text says that it waits.
	expect(rowsAfter('a:queued b:queued', 'a:submitting b:submitting', 'a:queued b:running')).toEqual(
		{ generating: ['a', 'b'], waiting: [] }
	);
});
