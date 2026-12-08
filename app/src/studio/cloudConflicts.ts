// A Cloud Sync conflict's choices, shared by Settings › Cloud Sync and AI app tools so both settle a conflict the same
// way. Loaded only with the sync client.
import { t } from 'svelte-whisper/svelte';
import { keepBothCharacters, resolve } from '../lib/sync/client.ts';
import type { ConflictNote } from '../lib/sync/core/engine.ts';
import { conflictChoices } from '../lib/sync/core/merge.ts';
import { copyShell } from '../lib/equipment/copy.ts';
import { putItem, slotLadder } from '../lib/items/items.ts';
import { newItemExportId, withDefaultItemExportIds } from '../lib/store/identity.ts';
import type { Item, Manifest } from '../lib/store/manifest.ts';
import { removeItems, type DressedRecord } from '../lib/store/project.ts';

export type ConflictKeep = 'live' | 'other' | 'both';

/** Stable for one conflict while it is open. */
export const conflictKey = (note: ConflictNote) =>
	`${note.path.join('/')}:${note.aRev}:${note.bRev}`;

export const isItemConflict = (note: ConflictNote) =>
	note.path.length === 3 && note.path[0] === 'manifest' && note.path[1] === 'items';

/** What the conflict is about: the whole character, one item (by name), or one field (by its key). */
export function conflictTarget(note: ConflictNote): {
	kind: 'character' | 'item' | 'field';
	name: string;
} {
	if (!note.path.length) return { kind: 'character', name: '' };
	if (isItemConflict(note))
		return {
			kind: 'item',
			name: ((note.a ?? note.b) as Item | undefined)?.name ?? String(note.path[2])
		};
	return { kind: 'field', name: String(note.path.at(-1)) };
}

/** Keep both is offered for a whole character or an item, when neither side is a deletion. */
export function canKeepBoth(note: ConflictNote) {
	const { live, other } = conflictChoices(note);
	return (!note.path.length || isItemConflict(note)) && live !== undefined && other !== undefined;
}

/** Keep this device's item and add the other device's as a copy with its own ids and materials. */
function keepBothItems(record: string, note: ConflictNote) {
	return resolve(record, note, 'live', (value) => {
		const body = value as { manifest: Manifest } | undefined;
		if (!body) throw new Error(t('cloudSync.conflicts.failed'));
		const other = conflictChoices(note).other as Item;
		const { manifest } = body;
		const { item, materials } = copyShell(manifest, other, {}, manifest, other.coverage ?? []);
		// The same character: the other device's coverage and checks still describe the copy as drawn.
		if (other.coverage) item.coverage = other.coverage;
		else delete item.coverage;
		if (other.qa) item.qa = structuredClone(other.qa);
		else delete item.qa;
		manifest.items = withDefaultItemExportIds(manifest.items);
		item.exportId = newItemExportId(manifest.items, item);
		putItem(manifest, item, slotLadder(manifest.rig));
		manifest.materials.push(...materials);
		return body;
	});
}

function chooseOther(record: string, note: ConflictNote) {
	const itemId = note.path[2];
	if (
		conflictChoices(note).other === undefined &&
		isItemConflict(note) &&
		typeof itemId === 'string'
	) {
		return resolve(record, note, 'other', (value) => {
			const body = value as DressedRecord | undefined;
			if (!body) throw new Error(t('cloudSync.conflicts.failed'));
			removeItems(body, new Set([itemId]));
			return body;
		});
	}
	return resolve(record, note, 'other');
}

/** Settles one conflict; resolves false when nothing changed (the conflict or connection changed, or read-only). */
export async function settleConflict(record: string, note: ConflictNote, keep: ConflictKeep) {
	return !!(keep === 'both'
		? note.path.length
			? await keepBothItems(record, note)
			: await keepBothCharacters(record, note)
		: keep === 'other'
			? await chooseOther(record, note)
			: await resolve(record, note, 'live'));
}
