// Drawing and removing a held item's stowed look from its item details. Drawing is paid: the button shows the estimate,
// withKey carries it through a connection step, and the calls run once through the queue (Activity lists them). The
// result and a removal are ordinary undoable item edits (saveStowedLook). A drawn look that fails to save stays here for
// the session, so saving it again is free and a new paid request is never the only way to keep it.
import { t } from 'svelte-whisper';
import type { Img } from '../lib/image/png.ts';
import { generateStow, planStow, stowSource } from '../lib/items/stow-generate.ts';
import { LocalizedError, errorMessage, message, type Message } from '../lib/message.ts';
import { STANDING_ITEM_FLASH_MINIMUM_TIER } from '../lib/pixellab/plans.ts';
import type { DirectionName, ItemStow, Sha256 } from '../lib/store/manifest.ts';
import { displayDirection } from './displayDirection.ts';
import { formatList } from './displayDirectionProblem.ts';
import {
	doc,
	generationPurchase,
	saveStowedLook,
	store,
	toast,
	ui,
	withKey
} from './state.svelte.ts';
import { mergeStow, stowArtVersion, stowErrorMessage } from './stowOffer.ts';

/** Items busy drawing or saving their stowed look, by `<character>/<item>`: one run at a time per item. */
const runs = $state<Record<string, 'draw' | 'save'>>({});
/** Drawn looks whose save failed, by `<character>/<item>`, kept for a free "Try saving again". Raw: the look and its
 *  images are saved as they are, never through a proxy. `fresh` is what this run drew; saving merges it with the look
 *  saved then, keeping its `kept` facings (not drawn this time), so edits made meanwhile stay. */
interface Unsaved {
	fresh: ItemStow;
	kept: DirectionName[];
	images: Map<Sha256, Img>;
	label: Message;
	missing: DirectionName[];
}
let unsaved = $state.raw<Record<string, Unsaved>>({});
const runKey = (projectId: string, itemId: string) => `${projectId}/${itemId}`;
export const stowDrawing = (projectId: string, itemId: string) =>
	runs[runKey(projectId, itemId)] === 'draw';
export const stowBusy = (projectId: string, itemId: string) => !!runs[runKey(projectId, itemId)];
export const stowUnsaved = (projectId: string, itemId: string) =>
	!!unsaved[runKey(projectId, itemId)];

/** Draw item `itemId`'s stowed look on the open character for the `gens` shown on the button: every facing (Add,
 *  Redraw), or only `dirs` (Draw missing views), keeping the facings already drawn. */
export function drawStowedLook(itemId: string, gens: number, dirs?: readonly DirectionName[]) {
	const projectId = doc.id,
		item = store.project?.manifest.items.find((entry) => entry.id === itemId);
	if (!item || stowBusy(projectId, itemId)) return;
	// What the look is drawn from, as the button showed it: a save refuses a look drawn from art changed meanwhile.
	const drawnFrom = stowArtVersion(store.project!.manifest, item);
	withKey(
		() => void draw(projectId, itemId, gens, drawnFrom, dirs),
		STANDING_ITEM_FLASH_MINIMUM_TIER,
		generationPurchase(t('itemPane.stow.purchase', { name: item.name }), gens)
	);
}

async function draw(
	projectId: string,
	itemId: string,
	approved: number,
	drawnFrom: string,
	dirs: readonly DirectionName[] | undefined
) {
	const project = store.project,
		key = runKey(projectId, itemId);
	if (runs[key]) return;
	// Nothing has been sent: the user moved to another character before connecting finished.
	if (doc.id !== projectId || !project) {
		toast(message('itemPane.stow.errors.characterChanged'), { tone: 'warning' });
		return;
	}
	runs[key] = 'draw';
	let drawn: Unsaved | undefined;
	try {
		// The price shown is the price sent: a character changed meanwhile (here or after connecting) asks again.
		const item = project.manifest.items.find((entry) => entry.id === itemId);
		if (
			!item ||
			stowArtVersion(project.manifest, item) !== drawnFrom ||
			planStow(stowSource(project, itemId), dirs).gens !== approved
		)
			throw new LocalizedError(
				'This item or character changed. Check the price again.',
				'itemPane.stow.errors.changed'
			);
		const result = await generateStow(project, itemId, { dirs });
		// A canceled run, or one whose later call failed to queue, returns what landed: saved like any partial result (its
		// unsent views are `missing`, and the failure is reported); with nothing landed a cancel has nothing to report.
		if (result.failed !== undefined)
			toast(errorMessage(result.failed), { tone: 'danger', error: result.failed });
		if (!result.stow && (result.canceled || result.failed !== undefined)) return;
		if (!result.stow)
			throw new LocalizedError(
				'PixelLab returned no usable stowed look. Nothing was saved.',
				'itemPane.stow.errors.nothingDrawn'
			);
		// Facings not drawn this time keep their saved art: those left out of `dirs`, and those whose call drew nothing.
		const kept = dirs
			? (Object.keys(stowSource(project, itemId).facings) as DirectionName[]).filter(
					(dir) => !dirs.includes(dir)
				)
			: [];
		drawn = {
			fresh: result.stow,
			kept: [...kept, ...result.missing],
			images: result.images,
			label: message(item.stow ? 'itemPane.stow.historyRedraw' : 'itemPane.stow.historyAdd', {
				name: item.name
			}),
			missing: result.missing
		};
		unsaved = withoutKey(key);
		runs[key] = 'save';
		await save(projectId, itemId, drawn, drawnFrom);
	} catch (error) {
		// Paid art that did not save is kept for a free retry (the error says why it failed).
		if (drawn) unsaved = { ...unsaved, [key]: drawn };
		toast(stowErrorMessage(project, itemId, error), { tone: 'danger', error });
	} finally {
		delete runs[key];
	}
}

async function save(projectId: string, itemId: string, look: Unsaved, drawnFrom?: string) {
	let saved: ItemStow | undefined;
	await saveStowedLook(
		projectId,
		itemId,
		(current) => (saved = mergeStow(current, look.fresh, look.kept)),
		look.images,
		look.label,
		drawnFrom
	);
	// A facing whose call drew nothing either has no art (hidden there) or kept its earlier art (a Redraw).
	const has = (dir: DirectionName) =>
		Object.values(saved?.layer.cells ?? {}).some((dirs) => dirs?.[dir]?.some(Boolean));
	const names = (dirs: DirectionName[]) => formatList(dirs.map((dir) => displayDirection(dir)));
	const notDrawn = look.missing.filter((dir) => !has(dir)),
		keptEarlier = look.missing.filter(has);
	if (notDrawn.length)
		toast(message('itemPane.stow.partial', { directions: names(notDrawn) }), { tone: 'warning' });
	if (keptEarlier.length)
		toast(message('itemPane.stow.keptEarlier', { directions: names(keptEarlier) }), {
			tone: 'warning'
		});
}

const withoutKey = (key: string) =>
	Object.fromEntries(Object.entries(unsaved).filter(([entry]) => entry !== key));

/** Save item `itemId`'s drawn look again after a failed save (free, the same undoable step). The user has seen why it
 *  failed, so art changed meanwhile no longer refuses it; a save racing another change still does. */
export async function retryStowedLook(itemId: string) {
	const projectId = doc.id,
		key = runKey(projectId, itemId),
		look = unsaved[key];
	if (!look || runs[key]) return;
	runs[key] = 'save';
	try {
		await save(projectId, itemId, look);
		unsaved = withoutKey(key);
	} catch (error) {
		toast(errorMessage(error), { tone: 'danger', error });
	} finally {
		delete runs[key];
	}
}

/** The item whose details should open on its Stowed look section (the stage note's Add action); the section clears it. */
export const stowFocus = $state({ item: '' });
/** Open item `itemId`'s details on its Stowed look section, where Add shows its price. */
export function openStowedLook(itemId: string) {
	stowFocus.item = itemId;
	ui.selected = itemId;
	ui.sheet = 'item';
}

/** Remove item `itemId`'s stowed look (Undo brings it back). */
export function removeStowedLook(itemId: string) {
	const projectId = doc.id,
		item = store.project?.manifest.items.find((entry) => entry.id === itemId);
	if (!item?.stow) return;
	void saveStowedLook(
		projectId,
		itemId,
		undefined,
		new Map(),
		message('itemPane.stow.historyRemove', { name: item.name })
	).catch((error: unknown) => toast(errorMessage(error), { tone: 'danger', error }));
}
