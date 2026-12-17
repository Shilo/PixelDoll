// Stowed-look drawings in progress, kept from before their request is queued until the look is saved (or the request ended
// without one), so a reload finishes a paid drawing from the job ledger instead of losing it (studio/stowLook.svelte.ts).
import type { StowTicket } from '../items/stow-generate.ts';
import * as db from './db.ts';

export const STOW_RUNS_KEY = 'studio-stow'; // projects store, no `manifest` -> ignored by project listings
export interface StowRun {
	projectId: string;
	itemId: string;
	/** The held art it was ordered for (stowArtVersion): a save refuses a look drawn from art changed meanwhile. */
	drawnFrom: string;
	ticket: StowTicket;
}
interface StowRuns {
	id: typeof STOW_RUNS_KEY;
	/** By request hash, which names the request's ledger record. */
	runs: Record<string, StowRun>;
}

export const stowRunsIn = (record: unknown): Record<string, StowRun> =>
	(record as StowRuns | undefined)?.runs ?? {};
export const loadStowRuns = async () => stowRunsIn(await db.get('projects', STOW_RUNS_KEY));
export const keepStowRun = (run: StowRun) =>
	db.update<StowRuns>('projects', STOW_RUNS_KEY, (saved) => ({
		id: STOW_RUNS_KEY,
		runs: { ...stowRunsIn(saved), [run.ticket.requestHash]: run }
	}));
export const dropStowRun = (requestHash: string) =>
	db.update<StowRuns>('projects', STOW_RUNS_KEY, (saved) => {
		const { [requestHash]: _done, ...runs } = stowRunsIn(saved);
		return { id: STOW_RUNS_KEY, runs };
	});
