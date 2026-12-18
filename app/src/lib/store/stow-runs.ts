// Stowed-look drawings in progress, kept from before their request is queued until the look is saved or given up, so a
// paid drawing is finished from the job ledger after a reload instead of being lost, and an item with one is never bought
// another (studio/stowLook.svelte.ts).
import type { StowTicket } from '../items/stow-generate.ts';
import { LocalizedError } from '../message.ts';
import * as db from './db.ts';

export const STOW_RUNS_KEY = 'studio-stow'; // projects store, no `manifest` -> ignored by project listings
export interface StowRun {
	projectId: string;
	itemId: string;
	/** The held art and saved look it was ordered for (stowVersion): a save refuses to replace anything newer unasked. */
	drawnFrom: string;
	ticket: StowTicket;
}
interface StowRuns {
	id: typeof STOW_RUNS_KEY;
	/** By the ticket's scope, which no other order shares. */
	runs: Record<string, StowRun>;
}

/** An earlier paid drawing of this item is not saved yet: nothing new was sent. */
export const stowUnfinished = () =>
	new LocalizedError(
		'An earlier drawing of this item is paid for but not saved yet. Nothing new was sent.',
		'itemPane.stow.errors.unfinished'
	);

export const stowRunsIn = (record: unknown): Record<string, StowRun> =>
	(record as StowRuns | undefined)?.runs ?? {};
export const loadStowRuns = async () => stowRunsIn(await db.get('projects', STOW_RUNS_KEY));
export const stowRunOf = (runs: Record<string, StowRun>, projectId: string, itemId: string) =>
	Object.values(runs).find((run) => run.projectId === projectId && run.itemId === itemId);
/** Claim the item for `run` before anything is sent, under its lock (onlyRun). */
export const keepStowRun = (run: StowRun) =>
	db.update<StowRuns>('projects', STOW_RUNS_KEY, (saved) => {
		const runs = stowRunsIn(saved);
		if (stowRunOf(runs, run.projectId, run.itemId)) throw stowUnfinished();
		return { id: STOW_RUNS_KEY, runs: { ...runs, [run.ticket.scope]: run } };
	});
/** The end of `run`, and of no other: a save of its look stores both in one transaction (saveItem), so neither is ever
 *  stored alone. */
export const endStowRun = ({ ticket }: StowRun) => ({
	key: STOW_RUNS_KEY,
	update: (saved: unknown): StowRuns => {
		const { [ticket.scope]: _done, ...runs } = stowRunsIn(saved);
		return { id: STOW_RUNS_KEY, runs };
	}
});
export const dropStowRun = (run: StowRun) => {
	const { key, update } = endStowRun(run);
	return db.update('projects', key, update);
};
