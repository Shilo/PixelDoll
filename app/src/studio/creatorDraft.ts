import { workspaceCopy, workspaceKeys } from '../lib/store/workspace-mode.ts';
import { DIRECTIONS } from '../lib/rig/rig.ts';
import {
	bodyTypeOf,
	MODEL_IDS,
	newCharacterDraft,
	type CharacterDraft,
	type HumanoidChoices
} from './characterConfig.ts';

// The text and choices typed into New character, so closing or reloading PixelDoll keeps them. It stays on this device
// and out of backups, sync and problem reports. The reference image is too large for this storage: only its absence is kept.
const key = workspaceKeys.creatorDraft;
/** What this tab last saved or restored, as stored. Each save carries its own write ID, so another tab's save is never
 *  this tab's, even with the same text. */
let own: string | null = null;
/** The text and choices of `own`: saving them again is no edit. */
let ownContent: string | null = null;
/** A kept draft shown over another tab's saved one: saving it again is no edit, but the saved one stays the other tab's. */
let shown: string | null = null;

/** Names one save, and is never part of the draft read back. */
const WRITE = 'write';

function serialize(draft: CharacterDraft) {
	const { reference, ...kept } = draft;
	return JSON.stringify({
		...kept,
		...(reference && { referenceMissing: true })
	});
}

/** Saves what was typed or chosen. Showing a draft again saves nothing, so it never replaces one another tab saved since. */
export function saveCreatorDraft(draft: CharacterDraft) {
	if (workspaceCopy) return;
	const content = serialize(draft);
	if (content === ownContent || content === shown) return;
	const value = JSON.stringify({ ...JSON.parse(content), [WRITE]: crypto.randomUUID() });
	try {
		localStorage.setItem(key, value);
		own = value;
		ownContent = content;
		shown = null;
	} catch {
		// Site storage is optional: the open form still has everything.
	}
}

function stored(): { value: string; draft: CharacterDraft } | undefined {
	if (workspaceCopy) return undefined;
	try {
		const value = localStorage.getItem(key);
		const draft = JSON.parse(value ?? 'null');
		if (value === null || !valid(draft)) return undefined;
		const saved: CharacterDraft & { [WRITE]?: string } = draft;
		delete saved[WRITE];
		return { value, draft: saved };
	} catch {
		return undefined;
	}
}

/** The saved draft, or nothing when it is missing or does not fit this version. */
export function readCreatorDraft(): CharacterDraft | undefined {
	const saved = stored();
	if (!saved) return undefined;
	own = saved.value;
	ownContent = serialize(saved.draft);
	shown = null;
	delete saved.draft.reference;
	return saved.draft;
}

/** Shows again a draft this tab kept in memory after leaving New character, which cleared its saved copy. A draft
 *  another tab saved since stays until this one is edited; otherwise the shown one is saved for a reload. */
export function showCreatorDraft(draft: CharacterDraft) {
	if (workspaceCopy) return;
	if (stored()) shown = serialize(draft);
	else saveCreatorDraft(draft);
}

/** The saved draft, read without taking it over: clearing or replacing it stays with the tab that saved it. */
export const peekCreatorDraft = (): CharacterDraft | undefined => stored()?.draft;

/** Names the draft saved now, whichever tab saved it, without taking it over. */
export const waitingCreatorDraft = () => stored()?.value ?? null;

/** Saves `draft` over the waiting one and returns the way back, which leaves a draft saved since alone. Nothing when it
 *  could not be saved: whatever it was made from must stay. */
export function replaceCreatorDraft(draft: CharacterDraft): (() => void) | undefined {
	// A copy keeps nothing past this page, its attempts included, so the open form is as safe as they are.
	if (workspaceCopy) return () => {};
	const waiting = waitingCreatorDraft(),
		before = own,
		beforeContent = ownContent;
	own = ownContent = shown = null;
	saveCreatorDraft(draft);
	const replaced = own;
	if (replaced === null) {
		own = before;
		ownContent = beforeContent;
		return undefined;
	}
	return () => {
		clearCreatorDraft(replaced);
		own = before;
		ownContent = beforeContent;
		try {
			if (waiting !== null && localStorage.getItem(key) === null)
				localStorage.setItem(key, waiting);
		} catch {
			// Nothing was replaced without site storage.
		}
	};
}

/** Names the draft this tab saved, so a submitted one can be cleared later without touching a newer one. */
export const savedCreatorDraft = () => own;

/** After Discard, or once Create has saved the attempt. */
export function clearCreatorDraft(saved = own) {
	try {
		if (saved !== null && localStorage.getItem(key) === saved) localStorage.removeItem(key);
	} catch {
		// Nothing was saved without site storage.
	}
	if (own === saved) own = ownContent = null;
	shown = null;
}

/** Delete local work removes it whichever tab saved it. */
export function deleteCreatorDraft() {
	own = ownContent = shown = null;
	try {
		localStorage.removeItem(key);
	} catch {
		// Nothing was saved without site storage.
	}
}

const validChoices = (value: HumanoidChoices | null) =>
	typeof value?.nude === 'boolean' &&
	!!value.traits &&
	Object.values(value.traits).every((trait) => typeof trait === 'string');

function valid(value: unknown): value is CharacterDraft {
	if (!value || typeof value !== 'object') return false;
	const draft = value as CharacterDraft;
	const { body: _body, bodyPreset: _preset, frame: _frame, ...rest } = newCharacterDraft();
	const size = (n: unknown) => n === undefined || n === null || typeof n === 'number';
	const direction = (name: unknown) => DIRECTIONS.some((known) => known === name);
	return (
		Object.entries(rest).every(
			([name, fresh]) => typeof draft[name as keyof CharacterDraft] === typeof fresh
		) &&
		size(draft.body) &&
		size(draft.bodyPreset) &&
		size(draft.frame) &&
		(draft.model === undefined || MODEL_IDS.includes(draft.model)) &&
		// A body this version does not know must not come back as a humanoid.
		draft.bodyType === bodyTypeOf(draft).bodyType &&
		(draft.humanoidChoices === undefined || validChoices(draft.humanoidChoices)) &&
		Array.isArray(draft.selected) &&
		draft.selected.every(direction) &&
		!!draft.mirrors &&
		Object.entries(draft.mirrors).flat().every(direction)
	);
}
