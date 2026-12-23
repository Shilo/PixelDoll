import type { JobRec } from '../lib/pixellab/queue.ts';

/** A row of the open Activity window. `started`: PixelLab accepted the job, or it ended other than by being canceled.
 *  While it is being sent it still waits: PixelLab may refuse it again and again for lack of room. */
export interface ListedJob {
	id: string;
	started: boolean;
}

/** The rows after a queue change. Jobs keep the order in which they were first listed while any is live, and later ones
 *  join at the end: one that finishes, is canceled or is refused never puts another job's Stop or Cancel under the
 *  pointer. With none live, all are grouped again. `jobs` are the queue's, oldest first. */
export function listJobs(
	listed: readonly ListedJob[],
	jobs: readonly Pick<JobRec, 'id' | 'state'>[]
): ListedJob[] {
	const inState = (state: JobRec['state']) => jobs.filter((r) => r.state === state);
	// Running ones newest first, like Recent. Then in the order they start.
	const live = [...inState('running').reverse(), ...inState('submitting'), ...inState('queued')];
	// Clear can remove an ended job while others are live.
	const kept = live.length ? listed.filter(({ id }) => jobs.some((r) => r.id === id)) : [];
	const added = live
		.filter(({ id }) => !kept.some((row) => row.id === id))
		.map(({ id }) => ({ id, started: false }));
	const notStarted = [...inState('submitting'), ...inState('queued'), ...inState('canceled')];
	return [...kept, ...added].map(({ id, started }) => ({
		id,
		started: started || !notStarted.some((r) => r.id === id)
	}));
}

/** How many rows stand above the Waiting heading: all down to the last job that has started. A start moves only the
 *  heading. A job that still waits, or was canceled, above a started one stays above it: its own text says so. */
export const startedRows = (listed: readonly ListedJob[]) =>
	listed.findLastIndex(({ started }) => started) + 1;
