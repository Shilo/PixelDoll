// Drawing and removing a held item's stowed look from its item details. Drawing is paid: the button shows the estimate,
// withKey carries it through a connection step, and the calls run once through the queue (Activity lists them). The
// result and a removal are ordinary undoable item edits (saveStowedLook). A drawing is recorded before it is sent and until
// its look is saved or given up (stow-runs.ts), and it is always finished from the job ledger: after a reload
// (recoverStowedLooks) or a failed save, keeping it never needs a new paid request. While an item has one, nothing new is
// drawn for it. A look drawn for art or a look that changed meanwhile replaces nothing unasked: the user picks one.
import { t } from 'whisper-i18n/svelte';
import {
	finishSentStow,
	generateStow,
	planStow,
	StowError,
	stowSource,
	type StowResult
} from '../lib/items/stow-generate.ts';
import { LocalizedError, errorMessage, message } from '../lib/message.ts';
import { STANDING_ITEM_FLASH_MINIMUM_TIER } from '../lib/pixellab/plans.ts';
import { queue, type JobRec } from '../lib/pixellab/queue.ts';
import * as db from '../lib/store/db.ts';
import type { Item, Project } from '../lib/store/manifest.ts';
import { loadProject, ProjectNotFoundError } from '../lib/store/project.ts';
import {
	dropStowRun,
	keepStowRun,
	loadStowRuns,
	stowRunOf,
	stowUnfinished,
	type StowRun
} from '../lib/store/stow-runs.ts';
import {
	doc,
	generationPurchase,
	refreshCharacter,
	saveStowedLook,
	store,
	toast,
	withKey
} from './state.svelte.ts';
import { mergeStow, stowErrorMessage, stowNeedsLocks, stowVersion } from './stowOffer.ts';

/** Items busy drawing or saving their stowed look, by `<character>/<item>`: one run at a time per item. */
const runs = $state<Record<string, 'draw' | 'save'>>({});
/** Paid drawings that could not be saved, by `<character>/<item>`, until they are saved or given up. Raw: a run is what
 *  the item details show and what a later click names, so another drawing is never saved or discarded in its place. */
let kept = $state.raw<Record<string, StowRun>>({});
const runKey = (projectId: string, itemId: string) => `${projectId}/${itemId}`;
export const stowDrawing = (projectId: string, itemId: string) =>
	runs[runKey(projectId, itemId)] === 'draw';
export const stowBusy = (projectId: string, itemId: string) => !!runs[runKey(projectId, itemId)];
export const stowKept = (projectId: string, itemId: string): StowRun | undefined =>
	kept[runKey(projectId, itemId)];
export const stowUnsaved = (projectId: string, itemId: string) => !!stowKept(projectId, itemId);

const keep = (run: StowRun) => (kept = { ...kept, [runKey(run.projectId, run.itemId)]: run });
function unkeep(run: StowRun) {
	const key = runKey(run.projectId, run.itemId);
	if (kept[key]?.ticket.scope === run.ticket.scope)
		kept = Object.fromEntries(Object.entries(kept).filter(([entry]) => entry !== key));
}
/** The run is saved or came to nothing. One left in storage by a failure here is finished by the next start, which finds its
 *  look saved. */
async function forget(run: StowRun) {
	unkeep(run);
	await dropStowRun(run).catch((error: unknown) => console.error('stow', error));
}
/** Whether another tab saved or discarded `run` before the lock was free: the open character then shows what it left. */
async function settledElsewhere(run: StowRun) {
	if ((await loadStowRuns())[run.ticket.scope]) return false;
	unkeep(run);
	await refreshCharacter(run.projectId);
	return true;
}
/** The ledger record of `run`'s request, as stored: this tab's copy may still be loading. */
const sentJob = async ({ ticket }: StowRun) =>
	(await db.all<JobRec>('jobs')).find(
		(job) => job.requestHash === ticket.requestHash && job.activityScope === ticket.scope
	);
const itemOf = (project: Project | null, itemId: string) =>
	project?.manifest.items.find((entry) => entry.id === itemId);

/** Draw item `itemId`'s stowed look on the open character for the `gens` shown on the button (Add, Redraw): one call
 *  draws the item, and every facing is baked from it. */
export function drawStowedLook(itemId: string, gens: number) {
	const projectId = doc.id,
		item = itemOf(store.project, itemId);
	if (!item || stowBusy(projectId, itemId)) return;
	// What the button showed: a save never replaces art or a look changed meanwhile.
	const shown = stowVersion(store.project!.manifest, item);
	withKey(
		() => void draw(projectId, itemId, gens, shown),
		STANDING_ITEM_FLASH_MINIMUM_TIER,
		generationPurchase(t('itemPane.stow.purchase', { name: item.name }), gens)
	);
}

/** Run `work` as the only run of this item in any tab. One under way elsewhere is waited for, or without `wait` throws
 *  StowBusyError. The lock goes with its page, so after a reload the stored run is free to be finished. Without Web Locks
 *  it throws and touches nothing: a stored run stays for a browser that has them. */
async function onlyRun<T>(key: string, wait: boolean, work: () => Promise<T>): Promise<T> {
	if (!navigator.locks) throw stowNeedsLocks();
	return navigator.locks.request(`pixeldoll-stow:${key}`, { ifAvailable: !wait }, (lock) => {
		if (!lock) throw new StowBusyError();
		return work();
	}) as Promise<T>;
}

/** runStowedLook was asked for an item whose look is being drawn or saved (stowBusy): nothing was sent. */
export class StowBusyError extends Error {
	constructor() {
		super('This stowed look is already being drawn or saved.');
	}
}

/** Draw and save item `itemId`'s stowed look on the open character for the `approved` generations: one call draws the
 *  item for every facing, so nothing lands in part. The caller has shown that price and the item as `shown` (stowVersion)
 *  and holds the user's consent (Studio's button through withKey, an AI app's start through its paid approval, which passes
 *  its `activityScope`). Returns whether it saved a look: false when it was canceled with nothing drawn. Throws before
 *  anything is sent when the saved character or the price changed, an earlier paid drawing is not saved yet (finished now
 *  instead) or the call could not be queued, and after a paid draw when nothing usable came back or the save failed; such a
 *  drawing is kept (stowKept) for saveUnsavedStowedLook. One run at a time per item (StowBusyError). */
export async function runStowedLook(
	projectId: string,
	itemId: string,
	approved: number,
	shown: string,
	o: { activityScope?: string; signal?: AbortSignal } = {}
): Promise<boolean> {
	const key = runKey(projectId, itemId);
	if (runs[key]) throw new StowBusyError();
	if (kept[key]) throw stowUnfinished();
	// Nothing has been sent: the user moved to another character before connecting finished.
	if (doc.id !== projectId || !store.project)
		throw new LocalizedError(
			'The open character changed before drawing started.',
			'itemPane.stow.errors.characterChanged'
		);
	runs[key] = 'draw';
	let earlier: StowRun | undefined;
	try {
		return await onlyRun(key, false, async () => {
			earlier = stowRunOf(await loadStowRuns(), projectId, itemId);
			// Closed before its request was queued: nothing was bought.
			if (earlier && !(await sentJob(earlier))) {
				await dropStowRun(earlier);
				earlier = undefined;
			}
			if (earlier) throw stowUnfinished();
			// The saved character, not this tab's copy: another tab may have changed the item, or bought the look already.
			const saved = (await loadProject(projectId)).project,
				item = itemOf(saved, itemId);
			if (
				!item ||
				stowVersion(saved.manifest, item) !== shown ||
				planStow(stowSource(saved, itemId)).gens !== approved
			) {
				await refreshCharacter(projectId);
				throw new LocalizedError(
					'This item or character changed. Check the price again.',
					'itemPane.stow.errors.changed'
				);
			}
			return drawAndSave(saved, projectId, item, shown, o);
		});
	} finally {
		delete runs[key];
		if (earlier) void recover(earlier);
	}
}

async function drawAndSave(
	project: Project,
	projectId: string,
	item: Item,
	drawnFrom: string,
	o: { activityScope?: string; signal?: AbortSignal }
): Promise<boolean> {
	let run: StowRun | undefined;
	try {
		const result = await generateStow(project, item.id, {
			...o,
			keep: async (ticket) => {
				const claimed = { projectId, itemId: item.id, drawnFrom, ticket };
				await keepStowRun(claimed);
				run = claimed;
			}
		});
		return await saveDrawn(run!, item, result, drawnFrom);
	} catch (error) {
		// Still unsettled: one not queued bought nothing, and one sent is kept to be finished from the ledger.
		if (run && (await loadStowRuns())[run.ticket.scope]) {
			if (await sentJob(run)) keep(run);
			else await forget(run);
		}
		throw error;
	}
}

/** Save what `run`'s settled request drew for `item`, over the item as `shown`; false when it was canceled with nothing
 *  drawn. Throws when nothing usable came back, or when the save failed: then the drawing is kept. */
async function saveDrawn(
	run: StowRun,
	item: Item,
	result: StowResult & { canceled?: true },
	shown: string
): Promise<boolean> {
	const { projectId, itemId } = run,
		{ stow } = result;
	if (!stow) {
		await forget(run);
		if (result.unconfirmed)
			throw new LocalizedError(
				'PixelDoll could not confirm this drawing, so nothing was saved. It may have been charged; check Activity before drawing again.',
				'itemPane.stow.errors.unconfirmed'
			);
		// A canceled run still returns what landed (a sent call is paid); with nothing landed it has nothing to report.
		if (result.canceled) return false;
		throw new LocalizedError(
			'PixelLab returned no usable stowed look. Nothing was saved.',
			'itemPane.stow.errors.nothingDrawn'
		);
	}
	runs[runKey(projectId, itemId)] = 'save';
	await saveStowedLook(
		projectId,
		itemId,
		(current) => mergeStow(current, stow),
		result.images,
		message(item.stow ? 'itemPane.stow.historyRedraw' : 'itemPane.stow.historyAdd', {
			name: item.name
		}),
		shown
	);
	await forget(run);
	return true;
}

/** Finish the drawings an earlier page sent and did not save (a reload or a closed tab): each waits for its request in the
 *  ledger and saves the look as the run would have. Nothing is ever sent. A run another tab owns is waited for, so it is
 *  finished here when that tab closes first. */
export async function recoverStowedLooks() {
	for (const run of Object.values(await loadStowRuns())) void recover(run);
}
async function recover(run: StowRun) {
	try {
		await finish(run, true);
	} catch (error) {
		if (error instanceof StowBusyError) return; // another run here has it
		say(error);
	}
}

/** Save `run`'s look from its ledger record over the item as `shown`; false when there is nothing to save: another tab
 *  settled it, its character is gone or it drew nothing. Throws when it cannot be saved, and keeps it. */
async function finish(run: StowRun, wait: boolean, shown = run.drawnFrom): Promise<boolean> {
	const { projectId, itemId, ticket } = run,
		key = runKey(projectId, itemId);
	return onlyRun(key, wait, async () => {
		if (await settledElsewhere(run)) return false;
		const job = await sentJob(run);
		if (!job) {
			await forget(run); // closed before the request was queued
			return false;
		}
		if (runs[key]) throw new StowBusyError();
		runs[key] = 'draw';
		let project: Project | undefined;
		try {
			const settled = await queue.settled(job.id);
			project = (await loadProject(projectId)).project;
			const item = itemOf(project, itemId);
			if (!item) {
				await forget(run);
				return false;
			}
			const result = await finishSentStow(project, itemId, ticket, settled);
			return await saveDrawn(
				run,
				item,
				{ ...result, ...(settled.state === 'canceled' ? { canceled: true as const } : {}) },
				shown
			);
		} catch (error) {
			if (error instanceof ProjectNotFoundError) {
				await forget(run); // its character is gone
				return false;
			}
			if ((await loadStowRuns())[ticket.scope]) keep(run);
			if (project && error instanceof StowError) {
				const said = stowErrorMessage(project, itemId, error);
				if (typeof said !== 'string') throw new LocalizedError(error.message, said.key, said.vars);
			}
			throw error;
		} finally {
			delete runs[key];
		}
	});
}

/** Nothing was sent or replaced, and the item details show what to do next: a warning, not a failure to report. */
const EXPECTED = new Set([
	'itemPane.stow.errors.characterChanged',
	'itemPane.stow.errors.unfinished',
	'itemPane.stow.errors.changed',
	'itemPane.stow.errors.artChanged',
	'itemPane.stow.errors.saveChanged',
	'itemPane.stow.errors.locksRequired'
]);
function say(error: unknown, text = errorMessage(error)) {
	const expected = error instanceof LocalizedError && EXPECTED.has(error.translation.key);
	toast(text, expected ? { tone: 'warning' } : { tone: 'danger', error });
}

/** Studio's button: runStowedLook with a failure said in a toast. */
async function draw(projectId: string, itemId: string, approved: number, shown: string) {
	if (runs[runKey(projectId, itemId)]) return;
	// Read now: the error names the item on the character the run was ordered for.
	const project = store.project;
	try {
		await runStowedLook(projectId, itemId, approved, shown);
	} catch (error) {
		// Another tab is drawing it: nothing was sent here.
		if (error instanceof StowBusyError) return toast(message('itemPane.stow.drawingHelp'));
		say(error, project ? stowErrorMessage(project, itemId, error) : undefined);
	}
}

/** Save the kept drawing `run` (free, the same undoable step); false when it is no longer there to save. It replaces only
 *  what it was ordered for, or with `shown` (stowVersion) the item as whoever chose the new drawing saw it: anything newer
 *  is refused, and shown for another choice. */
export async function saveUnsavedStowedLook(run: StowRun, shown?: string): Promise<boolean> {
	return finish(run, false, shown);
}

/** Give up the kept drawing `run`, never another one; its request stays in Activity. False when another tab settled it. */
export async function discardStowedLook(run: StowRun): Promise<boolean> {
	const key = runKey(run.projectId, run.itemId);
	if (runs[key]) throw new StowBusyError();
	return onlyRun(key, false, async () => {
		if (await settledElsewhere(run)) return false;
		await dropStowRun(run);
		unkeep(run);
		return true;
	});
}

/** Studio's "Try saving again", "Use new drawing" (with the item as shown) and discard, with a failure said in a toast. */
export async function settleKept(run: StowRun, choice: 'save' | 'discard', shown?: string) {
	try {
		const settled = await (choice === 'save'
			? saveUnsavedStowedLook(run, shown)
			: discardStowedLook(run));
		if (!settled) toast(message('itemPane.stow.notWaiting'));
	} catch (error) {
		if (error instanceof StowBusyError) return toast(message('itemPane.stow.drawingHelp'));
		say(error);
	}
}

/** Remove item `itemId`'s stowed look from the open character `projectId` as one undoable step; false when it has none.
 *  Throws when the save fails or the look is no longer the one shown. */
export async function takeOffStowedLook(projectId: string, itemId: string) {
	const item = itemOf(store.project, itemId);
	if (doc.id !== projectId || !item?.stow) return false;
	await saveStowedLook(
		projectId,
		itemId,
		undefined,
		new Map(),
		message('itemPane.stow.historyRemove', { name: item.name }),
		stowVersion(store.project!.manifest, item)
	);
	return true;
}

/** Studio's Remove: takeOffStowedLook on the open character (Undo brings the look back). */
export function removeStowedLook(itemId: string) {
	void takeOffStowedLook(doc.id, itemId).catch((error: unknown) => say(error));
}
