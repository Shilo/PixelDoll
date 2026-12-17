import { workspaceCopy } from '../lib/store/workspace-mode.ts';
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
const key = 'pixeldoll.studio.creatorDraft';
/** What this tab last saved or restored. Another tab's newer draft is never cleared by this one. */
let own: string | null = null;

export function saveCreatorDraft(draft: CharacterDraft) {
	if (workspaceCopy) return;
	// A pending Enhance is a paid step and must never resume by itself.
	const { reference, enhanceOnConnect: _, ...kept } = draft;
	const value = JSON.stringify({
		...kept,
		...(reference && { referenceMissing: true })
	});
	try {
		localStorage.setItem(key, value);
		own = value;
	} catch {
		// Site storage is optional: the open form still has everything.
	}
}

/** The saved draft, or nothing when it is missing or does not fit this version. */
export function readCreatorDraft(): CharacterDraft | undefined {
	if (workspaceCopy) return undefined;
	try {
		const value = localStorage.getItem(key);
		const draft = JSON.parse(value ?? 'null');
		if (!valid(draft)) return undefined;
		own = value;
		delete draft.reference;
		delete draft.enhanceOnConnect;
		return draft;
	} catch {
		return undefined;
	}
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
	if (own === saved) own = null;
}

/** Delete local work removes it whichever tab saved it. */
export function deleteCreatorDraft() {
	own = null;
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
