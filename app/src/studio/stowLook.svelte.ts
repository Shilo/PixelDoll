// Drawing and removing a held item's stowed look from its item details. Drawing is paid: the button shows the estimate,
// withKey carries it through a connection step, and the calls run once through the queue (Activity lists them). The
// result and a removal are ordinary undoable item edits (saveStowedLook). A drawn look that fails to save stays here for
// the session, so saving it again is free and a new paid request is never the only way to keep it.
import { t } from 'whisper-i18n/svelte';
import type { Img } from '../lib/image/png.ts';
import { generateStow, planStow, stowSource } from '../lib/items/stow-generate.ts';
import { LocalizedError, errorMessage, message, type Message } from '../lib/message.ts';
import { STANDING_ITEM_FLASH_MINIMUM_TIER } from '../lib/pixellab/plans.ts';
import type { ItemStow, Sha256 } from '../lib/store/manifest.ts';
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
	let drawn: Unsaved | undefined;
	try {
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
		const result = await generateStow(project, itemId, o);
		// A canceled run still returns what landed (a sent call is paid); with nothing landed it has nothing to report.
		if (!result.stow && result.canceled) return false;
		if (!result.stow)
			throw new LocalizedError(
				'PixelLab returned no usable stowed look. Nothing was saved.',
				'itemPane.stow.errors.nothingDrawn'
			);
		drawn = {
			fresh: result.stow,
			images: result.images,
			label: message(item.stow ? 'itemPane.stow.historyRedraw' : 'itemPane.stow.historyAdd', {
				name: item.name
			})
		};
		unsaved = withoutKey(key);
		runs[key] = 'save';
		await save(projectId, itemId, drawn, drawnFrom);
		return true;
	} catch (error) {
		// Paid art that did not save is kept for a free retry (the error says why it failed).
		if (drawn) unsaved = { ...unsaved, [key]: drawn };
		throw error;
	} finally {
		delete runs[key];
	}
}

/** Studio's button: runStowedLook with a failure said in a toast. */
async function draw(projectId: string, itemId: string, approved: number, drawnFrom: string) {
	if (runs[runKey(projectId, itemId)]) return;
	// Read now: the error names the item on the character the run was ordered for.
	const project = store.project;
	try {
		await runStowedLook(projectId, itemId, approved, drawnFrom);
	} catch (error) {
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
		await save(projectId, itemId, look);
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
