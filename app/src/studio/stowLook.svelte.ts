// Drawing and removing a held item's stowed look from its item details. Drawing is paid: the button shows the estimate,
// withKey carries it through a connection step, and the calls run once through the queue (Activity lists them). The
// result and a removal are ordinary undoable item edits (saveStowedLook). A drawing is recorded before it is sent and until
// its look is saved (stow-runs.ts), so a reload finishes it from the job ledger (recoverStowedLooks) and a look that
// failed to save can be saved again: a new paid request is never the only way to keep it.
import { t } from 'whisper-i18n/svelte';
import type { Img } from '../lib/image/png.ts';
import {
	finishSentStow,
	generateStow,
	planStow,
	stowSource,
	type StowResult
} from '../lib/items/stow-generate.ts';
import { LocalizedError, errorMessage, message, type Message } from '../lib/message.ts';
import { STANDING_ITEM_FLASH_MINIMUM_TIER } from '../lib/pixellab/plans.ts';
import { queue, type JobRec } from '../lib/pixellab/queue.ts';
import * as db from '../lib/store/db.ts';
import type { Item, ItemStow, Project, Sha256 } from '../lib/store/manifest.ts';
import { loadProject, ProjectNotFoundError } from '../lib/store/project.ts';
import { dropStowRun, keepStowRun, loadStowRuns, type StowRun } from '../lib/store/stow-runs.ts';
import { doc, generationPurchase, saveStowedLook, store, toast, withKey } from './state.svelte.ts';
import { mergeStow, stowArtVersion, stowErrorMessage } from './stowOffer.ts';

/** Items busy drawing or saving their stowed look, by `<character>/<item>`: one run at a time per item. */
const runs = $state<Record<string, 'draw' | 'save'>>({});
/** Drawn looks whose save failed, by `<character>/<item>`, kept for a free "Try saving again". Raw: the look and its
 *  images are saved as they are, never through a proxy. `fresh` is what this run drew; saving merges it with the look
 *  saved then, keeping its receipts for the recorded cost. */
interface Unsaved {
	fresh: ItemStow;
	images: Map<Sha256, Img>;
	label: Message;
	/** Its stored run, dropped once it is saved. */
	requestHash: string;
}
let unsaved = $state.raw<Record<string, Unsaved>>({});
const runKey = (projectId: string, itemId: string) => `${projectId}/${itemId}`;
export const stowDrawing = (projectId: string, itemId: string) =>
	runs[runKey(projectId, itemId)] === 'draw';
export const stowBusy = (projectId: string, itemId: string) => !!runs[runKey(projectId, itemId)];
export const stowUnsaved = (projectId: string, itemId: string) =>
	!!unsaved[runKey(projectId, itemId)];
/** The look kept for a free save, as an opaque token (undefined when none): another token after a run than before it
 *  means that run drew a look and could not save it, whatever an earlier run left behind. */
export const stowKept = (projectId: string, itemId: string): unknown =>
	unsaved[runKey(projectId, itemId)];

/** Draw item `itemId`'s stowed look on the open character for the `gens` shown on the button (Add, Redraw): one call
 *  draws the item, and every facing is baked from it. */
export function drawStowedLook(itemId: string, gens: number) {
	const projectId = doc.id,
		item = store.project?.manifest.items.find((entry) => entry.id === itemId);
	if (!item || stowBusy(projectId, itemId)) return;
	// What the look is drawn from, as the button showed it: a save refuses a look drawn from art changed meanwhile.
	const drawnFrom = stowArtVersion(store.project!.manifest, item);
	withKey(
		() => void draw(projectId, itemId, gens, drawnFrom),
		STANDING_ITEM_FLASH_MINIMUM_TIER,
		generationPurchase(t('itemPane.stow.purchase', { name: item.name }), gens)
	);
}

/** Run `work` as the only drawing of this item in any tab, or return undefined when one is under way. The lock goes with
 *  its page, so after a reload the stored run is free to be finished. */
function onlyRun<T>(key: string, work: () => Promise<T>): Promise<T | undefined> {
	return navigator.locks
		? navigator.locks.request(`pixeldoll-stow:${key}`, { ifAvailable: true }, async (lock) =>
				lock ? work() : undefined
			)
		: work();
}

/** runStowedLook was asked for an item whose look is being drawn or saved (stowBusy): nothing was sent. */
export class StowBusyError extends Error {
	constructor() {
		super('This stowed look is already being drawn or saved.');
	}
}

/** Draw and save item `itemId`'s stowed look on the open character for the `approved` generations: one call draws the
 *  item for every facing, so nothing lands in part. The caller has shown that price and holds the user's consent (Studio's
 *  button through withKey, an AI app's start through its paid approval, which passes its `activityScope`). Returns whether
 *  it saved a look: false when it was canceled with nothing drawn. Throws before anything is sent when the character or the
 *  price changed or the call could not be queued, and after a paid draw when nothing usable came back or the save failed; a
 *  look that failed to save is kept for saveUnsavedStowedLook, so keeping it never needs a new paid request. One run at a
 *  time per item (StowBusyError). */
export async function runStowedLook(
	projectId: string,
	itemId: string,
	approved: number,
	drawnFrom: string,
	o: { activityScope?: string; signal?: AbortSignal } = {}
): Promise<boolean> {
	const project = store.project,
		key = runKey(projectId, itemId);
	if (runs[key]) throw new StowBusyError();
	// Nothing has been sent: the user moved to another character before connecting finished.
	if (doc.id !== projectId || !project)
		throw new LocalizedError(
			'The open character changed before drawing started.',
			'itemPane.stow.errors.characterChanged'
		);
	runs[key] = 'draw';
	try {
		const saved = await onlyRun(key, () =>
			drawAndSave(project, projectId, itemId, approved, drawnFrom, o)
		);
		if (saved === undefined) throw new StowBusyError();
		return saved;
	} finally {
		delete runs[key];
	}
}

async function drawAndSave(
	project: Project,
	projectId: string,
	itemId: string,
	approved: number,
	drawnFrom: string,
	o: { activityScope?: string; signal?: AbortSignal }
): Promise<boolean> {
	let requestHash = '';
	// The price shown is the price sent: a character changed meanwhile (here or after connecting) asks again.
	const item = project.manifest.items.find((entry) => entry.id === itemId);
	if (
		!item ||
		stowArtVersion(project.manifest, item) !== drawnFrom ||
		planStow(stowSource(project, itemId)).gens !== approved
	)
		throw new LocalizedError(
			'This item or character changed. Check the price again.',
			'itemPane.stow.errors.changed'
		);
	const result = await generateStow(project, itemId, {
		...o,
		keep: async (ticket) => {
			await keepStowRun({ projectId, itemId, drawnFrom, ticket });
			requestHash = ticket.requestHash;
		}
	});
	return saveDrawn({ projectId, itemId, drawnFrom, requestHash }, item, result);
}

/** Save what a settled request drew for `item`; false when it was canceled with nothing drawn. Throws when nothing usable
 *  came back, or when the save failed: that look and its stored run are kept, so saving it stays free. */
async function saveDrawn(
	run: Omit<StowRun, 'ticket'> & { requestHash: string },
	item: Item,
	result: StowResult & { canceled?: true }
): Promise<boolean> {
	const { projectId, itemId, requestHash } = run,
		key = runKey(projectId, itemId);
	if (!result.stow) {
		await dropStowRun(requestHash);
		// A canceled run still returns what landed (a sent call is paid); with nothing landed it has nothing to report.
		if (result.canceled) return false;
		throw new LocalizedError(
			'PixelLab returned no usable stowed look. Nothing was saved.',
			'itemPane.stow.errors.nothingDrawn'
		);
	}
	const drawn: Unsaved = {
		fresh: result.stow,
		images: result.images,
		label: message(item.stow ? 'itemPane.stow.historyRedraw' : 'itemPane.stow.historyAdd', {
			name: item.name
		}),
		requestHash
	};
	// A newer drawing replaces one kept after a failed save.
	const older = unsaved[key];
	if (older) await dropStowRun(older.requestHash);
	unsaved = withoutKey(key);
	runs[key] = 'save';
	try {
		await save(projectId, itemId, drawn, run.drawnFrom);
		return true;
	} catch (error) {
		// Paid art that did not save is kept for a free retry (the error says why it failed).
		unsaved = { ...unsaved, [key]: drawn };
		throw error;
	}
}

/** Finish the drawings an earlier page sent and did not save (a reload or a closed tab): each waits for its request in the
 *  ledger and saves the look as the run would have. Nothing is ever sent. A run another tab still owns is left to it. */
export async function recoverStowedLooks() {
	for (const run of Object.values(await loadStowRuns()))
		void recover(run).catch((error: unknown) =>
			toast(errorMessage(error), { tone: 'danger', error })
		);
}
async function recover(run: StowRun) {
	const { projectId, itemId, ticket } = run,
		{ requestHash } = ticket,
		key = runKey(projectId, itemId);
	if (runs[key]) return;
	await onlyRun(key, async () => {
		// Another tab may have finished it before the lock was free.
		if (!(await loadStowRuns())[requestHash]) return;
		// The stored ledger, not this tab's copy of it, which may still be loading.
		const job = (await db.all<JobRec>('jobs')).find((entry) => entry.requestHash === requestHash);
		// Closed before the request was queued, or cleared since: nothing to finish.
		if (!job) return void (await dropStowRun(requestHash));
		runs[key] = 'draw';
		try {
			const settled = await queue.settled(job.id);
			const { project } = await loadProject(projectId);
			const item = project.manifest.items.find((entry) => entry.id === itemId);
			const saved = item?.stow?.provenance.some(
				(receipt) => receipt.requestHash === `sha256:${requestHash}`
			);
			// The item is gone, or the page closed right after saving the look.
			if (!item || saved) return void (await dropStowRun(requestHash));
			try {
				const result = await finishSentStow(project, itemId, ticket, settled);
				await saveDrawn({ ...run, requestHash }, item, {
					...result,
					...(settled.state === 'canceled' ? { canceled: true as const } : {})
				});
			} catch (error) {
				toast(stowErrorMessage(project, itemId, error), { tone: 'danger', error });
			}
		} catch (error) {
			if (!(error instanceof ProjectNotFoundError)) throw error;
			await dropStowRun(requestHash); // its character is gone
		} finally {
			delete runs[key];
		}
	});
}

/** Studio's button: runStowedLook with a failure said in a toast. */
async function draw(projectId: string, itemId: string, approved: number, drawnFrom: string) {
	if (runs[runKey(projectId, itemId)]) return;
	// Read now: the error names the item on the character the run was ordered for.
	const project = store.project;
	try {
		await runStowedLook(projectId, itemId, approved, drawnFrom);
	} catch (error) {
		// Another tab is drawing it: nothing was sent here.
		if (error instanceof StowBusyError) return toast(message('itemPane.stow.drawingHelp'));
		const changed =
			error instanceof LocalizedError &&
			error.translation.key === 'itemPane.stow.errors.characterChanged';
		toast(
			changed || !project ? errorMessage(error) : stowErrorMessage(project, itemId, error),
			changed ? { tone: 'warning' } : { tone: 'danger', error }
		);
	}
}

async function save(projectId: string, itemId: string, look: Unsaved, drawnFrom?: string) {
	await saveStowedLook(
		projectId,
		itemId,
		(current) => mergeStow(current, look.fresh),
		look.images,
		look.label,
		drawnFrom
	);
	// Saved: a run left behind is dropped by the next start, which finds its look saved.
	await dropStowRun(look.requestHash).catch((error: unknown) => console.error('stow', error));
}

const withoutKey = (key: string) =>
	Object.fromEntries(Object.entries(unsaved).filter(([entry]) => entry !== key));

/** Save item `itemId`'s drawn look again after a failed save (free, the same undoable step); false when none is kept or
 *  the item is busy. Whoever asks has seen why it failed, so art changed meanwhile no longer refuses it; a save racing
 *  another change still does, and throws. */
export async function saveUnsavedStowedLook(projectId: string, itemId: string): Promise<boolean> {
	const key = runKey(projectId, itemId),
		look = unsaved[key];
	if (!look || runs[key]) return false;
	runs[key] = 'save';
	try {
		// Another tab that started meanwhile may have saved it.
		if ((await loadStowRuns())[look.requestHash]) await save(projectId, itemId, look);
		unsaved = withoutKey(key);
		return true;
	} finally {
		delete runs[key];
	}
}

/** Studio's "Try saving again": saveUnsavedStowedLook on the open character, with a failure said in a toast. */
export async function retryStowedLook(itemId: string) {
	try {
		await saveUnsavedStowedLook(doc.id, itemId);
	} catch (error) {
		toast(errorMessage(error), { tone: 'danger', error });
	}
}

/** Remove item `itemId`'s stowed look from the open character `projectId` as one undoable step; false when it has none.
 *  Throws when the save fails. */
export async function takeOffStowedLook(projectId: string, itemId: string) {
	const item = store.project?.manifest.items.find((entry) => entry.id === itemId);
	if (doc.id !== projectId || !item?.stow) return false;
	await saveStowedLook(
		projectId,
		itemId,
		undefined,
		new Map(),
		message('itemPane.stow.historyRemove', { name: item.name })
	);
	return true;
}

/** Studio's Remove: takeOffStowedLook on the open character (Undo brings the look back). */
export function removeStowedLook(itemId: string) {
	void takeOffStowedLook(doc.id, itemId).catch((error: unknown) =>
		toast(errorMessage(error), { tone: 'danger', error })
	);
}
