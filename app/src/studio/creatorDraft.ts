import { workspaceCopy, workspaceKeys } from '../lib/store/workspace-mode.ts';
import { CREATOR_REFERENCE_PREFIX } from '../lib/store/creator-reference.ts';
import * as db from '../lib/store/db.ts';
import { base64ToBytes, bytesToBase64, decodePng, pngSize } from '../lib/image/png.ts';
import {
	REFERENCE_MAX_MB,
	type ImageReference,
	type PickedReference
} from '../lib/image/reference.ts';
import { DIRECTIONS } from '../lib/rig/rig.ts';
import {
	bodyTypeOf,
	characterReference,
	MODEL_IDS,
	newCharacterDraft,
	type CharacterDraft,
	type HumanoidChoices
} from './characterConfig.ts';

// The text and choices typed into New character, so closing or reloading PixelDoll keeps them. It stays on this device
// and out of backups, sync and problem reports. Only the reference ID goes in localStorage.
const key = workspaceKeys.creatorDraft;
/** What this tab last saved or restored, as stored. Each save carries its own write ID, so another tab's save is never
 *  this tab's, even with the same text. */
let own: string | null = null;
/** The text and choices of `own`: saving them again is no edit. */
let ownContent: string | null = null;
/** A kept draft shown over another tab's saved one: saving it again is no edit, but the saved one stays the other tab's. */
let shown: { content: string; image?: PickedReference; id?: string } | null = null;
let publicationEpoch = 0;
type ReferenceWrite = {
	image: PickedReference;
	id: string;
	saved: boolean;
	published: boolean;
	ready: Promise<boolean>;
};
let referenceWrite: ReferenceWrite | undefined;
let pendingPublication: { write: ReferenceWrite; task: Promise<boolean> } | undefined;

/** Names one save, and is never part of the draft read back. */
const WRITE = 'write';
const REFERENCE = 'referenceId';

function referenceId(value: unknown): string | undefined {
	return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)
		? value
		: undefined;
}

function serialize(draft: CharacterDraft, id?: string) {
	const { reference, referenceId: _id, ...kept } = draft;
	return JSON.stringify({
		...kept,
		...((reference || id) && { referenceMissing: true }),
		...(id && { [REFERENCE]: id })
	});
}

type StoredReference = Omit<PickedReference, 'base64'> & { png: Blob };

function sameImage(a: PickedReference, b: PickedReference) {
	return (
		a.base64 === b.base64 &&
		a.name === b.name &&
		a.width === b.width &&
		a.height === b.height &&
		a.previewBox === b.previewBox &&
		a.resizedFrom?.width === b.resizedFrom?.width &&
		a.resizedFrom?.height === b.resizedFrom?.height
	);
}

function prepareReference(image: PickedReference): ReferenceWrite {
	if (referenceWrite && sameImage(referenceWrite.image, image)) return referenceWrite;
	const id = crypto.randomUUID();
	const { base64, ...metadata } = image;
	const write: ReferenceWrite = {
		image,
		id,
		saved: false,
		published: false,
		ready: Promise.resolve(false)
	};
	write.ready = Promise.resolve()
		.then(() => {
			const record: StoredReference = {
				...metadata,
				png: new Blob([base64ToBytes(base64) as Uint8Array<ArrayBuffer>], { type: 'image/png' })
			};
			return db.put('projects', CREATOR_REFERENCE_PREFIX + id, record);
		})
		.then(
			() => (write.saved = true),
			() => {
				if (referenceWrite === write) referenceWrite = undefined;
				return false;
			}
		);
	referenceWrite = write;
	return write;
}

function publish(content: string, id?: string, write = referenceWrite): string | null {
	const value = JSON.stringify({ ...JSON.parse(content), [WRITE]: crypto.randomUUID() });
	try {
		localStorage.setItem(key, value);
		own = value;
		ownContent = content;
		publicationEpoch++;
		if (id && write?.id === id) write.published = true;
		shown = null;
		return value;
	} catch {
		// Site storage is optional: the open form still has everything.
		return null;
	}
}

/** Saves what was typed or chosen. Showing a draft again saves nothing, so it never replaces one another tab saved since. */
export function saveCreatorDraft(draft: CharacterDraft) {
	if (workspaceCopy) return;
	const image = draft.reference;
	const cached =
		image && referenceWrite && sameImage(referenceWrite.image, image) && referenceWrite;
	const id = referenceId(draft.referenceId) ?? (cached && cached.saved ? cached.id : undefined);
	const content = serialize(draft, id);
	if (
		(content === ownContent && (!image || id || cached)) ||
		(shown !== null &&
			serialize(draft) === shown.content &&
			(shown.id && shown.id === id
				? true
				: image && shown.image
					? sameImage(image, shown.image)
					: image === shown.image))
	)
		return pendingPublication?.task;
	const provisional = publish(content, id);
	pendingPublication = undefined;
	if (!provisional) return image ? Promise.resolve(false) : undefined;
	if (!image || id) return;
	const write = prepareReference(image);
	const epoch = publicationEpoch;
	const task = write.ready
		.then((saved) => {
			if (!saved || epoch !== publicationEpoch || own !== provisional || !stillSaved(provisional))
				return false;
			return !!publish(serialize(draft, write.id), write.id, write);
		})
		.finally(() => {
			if (pendingPublication?.task === task) pendingPublication = undefined;
			if (pendingPublication?.write !== write) dropUnpublished(write);
		});
	pendingPublication = { write, task };
	return task;
}

function dropUnpublished(write: ReferenceWrite) {
	if (!write.saved || write.published) return;
	if (referenceWrite === write) referenceWrite = undefined;
	// Only a never-published ID is safe to remove while another tab might hold an older draft.
	void db.del('projects', CREATOR_REFERENCE_PREFIX + write.id).catch(() => {
		// A closed or sealed store leaves this record for Delete local work.
	});
}

function stillSaved(value: string) {
	try {
		return localStorage.getItem(key) === value;
	} catch {
		return false;
	}
}

function stored(): { value: string; draft: CharacterDraft; id?: string } | undefined {
	if (workspaceCopy) return undefined;
	try {
		const value = localStorage.getItem(key);
		const draft = JSON.parse(value ?? 'null');
		if (value === null || !valid(draft)) return undefined;
		const saved: CharacterDraft & { [WRITE]?: string; [REFERENCE]?: string } = draft;
		const id = referenceId(saved[REFERENCE]);
		delete saved[WRITE];
		delete saved[REFERENCE];
		delete saved.reference;
		if (id) saved.referenceId = id;
		return { value, draft: saved, id };
	} catch {
		return undefined;
	}
}

/** The saved draft, or nothing when it is missing or does not fit this version. */
export function readCreatorDraft(): CharacterDraft | undefined {
	const saved = stored();
	if (!saved) return undefined;
	own = saved.value;
	ownContent = serialize(saved.draft, saved.id);
	shown = null;
	return saved.draft;
}

export type SavedCreateSetup = Omit<CharacterDraft, 'reference' | 'referenceId'> & {
	reference?: Omit<PickedReference, 'base64'>;
};

/** Only the form choices and image presentation. The attempt already stores the submitted image in its request. */
export function saveCreateSetup(draft: CharacterDraft): SavedCreateSetup {
	const { reference, referenceId: _referenceId, ...form } = draft;
	if (!reference) return form;
	const { base64: _base64, ...metadata } = reference;
	return { ...form, reference: metadata };
}

export function readCreateSetup(
	setup: SavedCreateSetup | undefined,
	image: ImageReference | undefined
): CharacterDraft | undefined {
	if (!setup) return undefined;
	const { reference, ...form } = setup;
	if (!valid(form)) return undefined;
	if (reference && image) return { ...form, reference: { ...reference, ...image } };
	return reference ? { ...form, referenceMissing: true } : form;
}

/** Only hydrate the reference that belongs to this tab's restored draft. */
export function readCreatorReference(
	id: string | undefined
): Promise<PickedReference | undefined> | undefined {
	id = referenceId(id);
	if (!id || workspaceCopy) return;
	const max = Math.max(...Object.values(characterReference).map(({ max }) => max));
	return db
		.get<StoredReference>('projects', CREATOR_REFERENCE_PREFIX + id)
		.then(async (stored) => {
			if (
				!stored ||
				!(stored.png instanceof Blob) ||
				!stored.png.size ||
				stored.png.type !== 'image/png' ||
				stored.png.size > REFERENCE_MAX_MB * 1024 * 1024 ||
				!Number.isSafeInteger(stored.width) ||
				stored.width <= 0 ||
				stored.width > max ||
				!Number.isSafeInteger(stored.height) ||
				stored.height <= 0 ||
				stored.height > max ||
				typeof stored.name !== 'string' ||
				typeof stored.previewBox !== 'string'
			)
				return;
			const { png, ...metadata } = stored;
			const bytes = new Uint8Array(await png.arrayBuffer());
			const size = pngSize(bytes);
			if (size?.w !== metadata.width || size.h !== metadata.height) return;
			const decoded = await decodePng(bytes);
			if (decoded.w !== size.w || decoded.h !== size.h) return;
			return { ...metadata, base64: bytesToBase64(bytes) };
		})
		.catch(() => undefined);
}

/** Shows again a draft this tab kept in memory after leaving New character, which cleared its saved copy. A draft
 *  another tab saved since stays until this one is edited; otherwise the shown one is saved for a reload. */
export function showCreatorDraft(draft: CharacterDraft) {
	if (workspaceCopy) return;
	if (stored())
		shown = {
			content: serialize(draft),
			image: draft.reference,
			id: referenceId(draft.referenceId)
		};
	else saveCreatorDraft(draft);
}

/** The saved draft, read without taking it over: clearing or replacing it stays with the tab that saved it. */
export const peekCreatorDraft = (): CharacterDraft | undefined => stored()?.draft;

/** Names the draft saved now, whichever tab saved it, without taking it over. */
export const waitingCreatorDraft = () => stored()?.value ?? null;

/** Saves `draft` over the waiting one and returns the way back, which leaves a draft saved since alone. Nothing when it
 *  could not be saved: whatever it was made from must stay. A newer saved draft requires a new decision. */
export async function replaceCreatorDraft(
	draft: CharacterDraft
): Promise<(() => void) | 'changed' | undefined> {
	// A copy keeps nothing past this page, its attempts included, so the open form is as safe as they are.
	if (workspaceCopy) return () => {};
	const waiting = waitingCreatorDraft(),
		before = own,
		beforeContent = ownContent,
		epoch = publicationEpoch;
	const image = draft.reference && prepareReference(draft.reference);
	if (image && !(await image.ready)) return;
	if (epoch !== publicationEpoch || waitingCreatorDraft() !== waiting) {
		if (image && pendingPublication?.write !== image) dropUnpublished(image);
		return 'changed';
	}
	const id = image?.id ?? referenceId(draft.referenceId);
	const replaced = publish(serialize(draft, id), id, image || undefined);
	if (!replaced) {
		if (image) dropUnpublished(image);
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

export function cancelCreatorDraftPublication() {
	publicationEpoch++;
	pendingPublication = undefined;
}

/** After Discard, or once Create has saved the attempt. */
export function clearCreatorDraft(saved = own) {
	try {
		if (saved !== null && localStorage.getItem(key) === saved) localStorage.removeItem(key);
	} catch {
		// Nothing was saved without site storage.
	}
	if (own === saved) {
		cancelCreatorDraftPublication();
		own = ownContent = null;
	}
	shown = null;
}

/** Delete local work removes it whichever tab saved it. */
export function deleteCreatorDraft() {
	cancelCreatorDraftPublication();
	own = ownContent = shown = null;
	referenceWrite = undefined;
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
