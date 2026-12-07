import { LocalizedError, message } from '../../lib/message.ts';
import { outfitOnlyItem } from '../../lib/equipment/outfit-items.ts';
import {
	hasTrashRoom,
	MAX_ENTRIES,
	readDeleted,
	RECENTLY_DELETED_PREFIX
} from '../../lib/store/recently-deleted.ts';
import { connectedHint } from '../../lib/sync/connection.ts';
import { removeMove } from '../moveActions.svelte.ts';
import { removeOutfit } from '../outfitActions.svelte.ts';
import {
	deleteDeletedForever,
	doc,
	openingProjectId,
	removeProject,
	restoreDeletedAsset,
	restoreDeletedCharacter,
	store,
	trashWardrobeSelection
} from '../state.svelte.ts';
import { ready } from './activity.ts';
import {
	AgentError,
	checkAbort,
	pageAfter,
	tryOnLook,
	type ToolHandler,
	type ToolResult
} from './contract.ts';
import { confirmIrreversible } from './paid/approval.ts';

const list_trash: ToolHandler = async (args, signal) => {
	await ready(signal);
	const entries = await readDeleted();
	checkAbort(signal);
	const { page, nextCursor } = pageAfter(
		entries,
		({ id }) => id,
		args.cursor,
		Number(args.limit ?? 25),
		'Trash'
	);
	return {
		data: {
			entries: page.map(({ id, kind, projectId, name, context, deletedAt }) => ({
				id,
				kind,
				characterId: projectId,
				name: name.slice(0, 160),
				context: context.slice(0, 160),
				deletedAt
			})),
			total: entries.length,
			nextCursor
		}
	};
};

const restore_character_from_trash: ToolHandler = async (args, signal) => {
	const id = String(args.trashId);
	if (!id.startsWith(RECENTLY_DELETED_PREFIX))
		throw new AgentError('Choose a character entry ID from list_trash.');
	await ready(signal);
	try {
		const result = await restoreDeletedCharacter(id, () => checkAbort(signal));
		return {
			data: {
				trashId: id,
				characterId: result.id,
				name: result.name,
				copied: result.copied,
				draftsRestored: result.drafts,
				saved: true
			}
		};
	} catch (error) {
		if (error instanceof LocalizedError) {
			switch (error.translation.key) {
				case 'recentlyDeleted.errors.wrongKind':
					throw new AgentError(
						'This entry is not a character. Choose a character from list_trash.'
					);
				case 'recentlyDeleted.errors.gone':
				case 'recentlyDeleted.errors.expired':
					throw new AgentError(
						'This entry is no longer in Trash. If a prior restore may have completed, check list_characters. A restored copy has a new name and ID.',
						'not_found'
					);
				case 'state.finishBeforeRestore':
					throw new AgentError(
						'Wait for pending generation work to finish before restoring. Check get_activity before retrying.',
						'busy'
					);
				case 'recentlyDeleted.errors.missingArtwork':
					throw new AgentError(error.message, 'unsupported');
			}
		}
		throw error;
	}
};

/** While Cloud Sync is connected a removal also reaches the user's other devices (a character's writes a cloud deletion),
 *  so the user approves it in PixelDoll first, naming exactly what goes. Returns whether they did. */
async function approveSyncedRemoval(
	names: readonly string[],
	clientName: string | undefined,
	signal: AbortSignal
) {
	if (!connectedHint()) return false;
	await confirmIrreversible(
		message('desktop.trashPurpose.synced', { names: names.map((name) => `“${name}”`).join(', ') }),
		clientName,
		signal
	);
	return true;
}

/** Checked at the write, against the records it changes. */
function requireTrashRoom(records: readonly unknown[], approved: boolean) {
	if (connectedHint() && !approved)
		throw new AgentError(
			'Cloud Sync connected during this call, so nothing changed. Make the same call again: PixelDoll asks the user to approve it.',
			'not_ready'
		);
	if (!hasTrashRoom(records))
		throw new AgentError(
			`Trash is full (${MAX_ENTRIES} entries), so nothing changed. Ask the user which entry to delete forever with delete_trash_entry (they approve it in PixelDoll) or to restore, then try again.`,
			'needs_user',
			[{ tool: 'list_trash', why: 'Show the user the entries, oldest last.' }]
		);
}

function checkOpenTrashTarget(characterId: string, signal: AbortSignal) {
	checkAbort(signal);
	if (doc.id !== characterId || openingProjectId())
		throw new AgentError(
			'Open the selected character with open_character, then try again.',
			'not_ready'
		);
}

function rethrowTrashRemoval(error: unknown): never {
	if (error instanceof LocalizedError) {
		switch (error.translation.key) {
			case 'state.finishBeforeCharacterRemoval':
				throw new AgentError(
					'Wait for pending generation work to finish before moving this to Trash. Check get_activity.',
					'busy'
				);
			case 'state.waitForCharacter':
			case 'state.manageCharactersInOtherTab':
			case 'tabGuidance.checking':
				throw new AgentError(error.message, 'busy');
			case 'appearance.reviewPending':
			case 'state.update.loadFailed':
			case 'history.saveFailed':
			case 'recentlyDeleted.errors.full':
				throw new AgentError(error.message, 'needs_user');
		}
	}
	throw error;
}

const trash_character: ToolHandler = async (args, signal, _session, clientName) => {
	const id = String(args.characterId);
	if (!id.startsWith('rig-'))
		throw new AgentError('Choose a saved, editable character from list_characters.', 'unsupported');
	await ready(signal);
	// A character that is gone needs no approval: the write below reports it.
	const saved = store.projects.find((project) => project.id === id);
	const approved = saved ? await approveSyncedRemoval([saved.name], clientName, signal) : false;
	try {
		const entry = await removeProject(id, (record, records) => {
			checkAbort(signal);
			if (!record)
				throw new AgentError(
					'The character is no longer saved. Check list_trash if a prior move may have completed.',
					'not_found'
				);
			requireTrashRoom(records, approved);
		});
		if (!entry) throw new AgentError('PixelDoll could not confirm the Trash entry.', 'failed');
		return { data: { characterId: id, trashId: entry.id, name: entry.name, movedToTrash: true } };
	} catch (error) {
		rethrowTrashRemoval(error);
	}
};

const trash_wardrobe_item: ToolHandler = async (args, signal, _session, clientName) => {
	const characterId = String(args.characterId);
	const itemIds = (args.itemIds ?? []) as string[];
	const tryOn = (args.tryOn ?? []) as { batchId: string; candidateId: string }[];
	if (!characterId.startsWith('rig-'))
		throw new AgentError('Choose a saved, editable character from list_characters.', 'unsupported');
	if (!itemIds.length && !tryOn.length)
		throw new AgentError('Add itemIds, tryOn or both: what to move to Trash.');
	await ready(signal);
	const missing = () =>
		new AgentError(
			'An item is no longer in the Wardrobe. Check list_trash if a prior call may have completed.',
			'not_found'
		);
	checkOpenTrashTarget(characterId, signal);
	const items = itemIds.map((id) => {
		const item = store.project?.manifest.items.find((saved) => saved.id === id);
		if (!item) throw missing();
		return item;
	});
	// Grouped by folder, as Studio's bulk edit passes them. Only looks Studio lets the user select can go.
	const looks = new Map<string, string[]>();
	const { itemVariationBatches, itemVariationSaving } = tryOn.length
		? await import('../itemVariations.svelte.ts')
		: { itemVariationBatches: () => [], itemVariationSaving: () => false };
	const lookNames = tryOn.map(({ batchId, candidateId }) => {
		const { candidate } = tryOnLook(itemVariationBatches(), batchId, candidateId);
		if (!candidate.discardable || itemVariationSaving(candidateId))
			throw new AgentError(
				`The look "${candidateId}" is being kept or finished. Check get_activity, then list_try_on_candidates.`,
				'busy'
			);
		looks.set(batchId, [...(looks.get(batchId) ?? []), candidateId]);
		return candidate.name;
	});
	const approved = await approveSyncedRemoval(
		[...items.map((item) => item.name), ...lookNames],
		clientName,
		signal
	);
	checkOpenTrashTarget(characterId, signal);
	let dependentVariants: string[] = [];
	try {
		const entry = await trashWardrobeSelection(itemIds, looks, (record, records) => {
			checkOpenTrashTarget(characterId, signal);
			const manifest = record?.manifest;
			if (!manifest) throw missing();
			for (const itemId of itemIds) {
				const item = manifest.items.find((saved) => saved.id === itemId);
				if (!item) throw missing();
				if (outfitOnlyItem(item))
					throw new AgentError(
						`"${itemId}" belongs to a saved outfit. Use trash_outfit to move the outfit itself to Trash.`,
						'unsupported'
					);
				if (item.id === manifest.rig.baseItem || item.variantOf)
					throw new AgentError(
						`"${itemId}" is not a Wardrobe item. Choose one from inspect_character.`,
						'unsupported'
					);
			}
			// Export-only baked copies stay, as in Studio: export drops a copy whose item is gone, and a restore brings both back.
			dependentVariants = manifest.items
				.filter(({ variantOf, under, underAll }) =>
					[variantOf, under, ...(underAll ?? [])].some((id) => !!id && itemIds.includes(id))
				)
				.map(({ id }) => id);
			requireTrashRoom(records, approved);
		});
		if (!entry) throw missing();
		return {
			data: {
				characterId,
				trashId: entry.id,
				name: entry.name,
				movedToTrash: true,
				...(itemIds.length && { itemIds }),
				...(tryOn.length && { tryOn }),
				...(dependentVariants.length && { dependentVariants })
			}
		};
	} catch (error) {
		if (
			error instanceof LocalizedError &&
			(error.translation.key === 'bulkEdit.changed' ||
				error.translation.key === 'itemRoute.errors.variantChanged')
		)
			throw new AgentError(
				'Check that the items and looks are still on the open character and that their generation work is settled. Use inspect_character, list_try_on_candidates and get_activity.',
				'not_ready'
			);
		rethrowTrashRemoval(error);
	}
};

const trash_clip: ToolHandler = async (args, signal, _session, clientName) => {
	const characterId = String(args.characterId);
	const clipId = String(args.clipId);
	if (!characterId.startsWith('rig-'))
		throw new AgentError('Choose a saved, editable character from list_characters.', 'unsupported');
	await ready(signal);
	checkOpenTrashTarget(characterId, signal);
	const clip = store.project?.manifest.rig.animations.find((saved) => saved.id === clipId);
	if (!clip)
		throw new AgentError(
			'The clip is no longer on this character. Check list_trash if a prior removal may have completed.',
			'not_found'
		);
	const approved = await approveSyncedRemoval([clip.name ?? clip.id], clientName, signal);
	checkOpenTrashTarget(characterId, signal);
	try {
		const entry = await removeMove(clipId, (record, records) => {
			checkOpenTrashTarget(characterId, signal);
			if (!record?.manifest)
				throw new AgentError(
					'This character is no longer saved. Check list_characters.',
					'not_found'
				);
			requireTrashRoom(records, approved);
		});
		if (!entry) throw new AgentError('PixelDoll could not confirm the Trash entry.', 'failed');
		return {
			data: { characterId, clipId, trashId: entry.id, name: entry.name, movedToTrash: true }
		};
	} catch (error) {
		if (error instanceof LocalizedError) {
			switch (error.translation.key) {
				case 'moveRemoval.unavailable':
					throw new AgentError(
						'The clip is no longer on this character. Check list_trash if a prior removal may have completed.',
						'not_found'
					);
				case 'detailsSheet.notSaved':
					throw new AgentError(error.message, 'not_found');
				case 'moveRemoval.keepStanding':
				case 'moveRemoval.keepOne':
				case 'moveRemoval.required':
					throw new AgentError(error.message, 'unsupported');
				case 'moveRemoval.selectedCharacterChanged':
				case 'moveRemoval.concurrentEdit':
					throw new AgentError(
						'Inspect the current character and retry once Studio has saved its latest changes.',
						'not_ready'
					);
				case 'state.manageMovesInOtherTab':
					throw new AgentError(error.message, 'busy');
				case 'state.finishBeforeMoveRemoval':
					throw new AgentError(
						`${error.message} Check get_activity for the current outcome before retrying.`,
						'busy'
					);
				case 'moveRemoval.resolveDrafts':
					throw new AgentError(
						`${error.message} Use accept_draft or discard_draft for drafts available to this connection.`,
						'not_ready'
					);
			}
		}
		rethrowTrashRemoval(error);
	}
};

const trash_outfit: ToolHandler = async (args, signal, _session, clientName) => {
	const characterId = String(args.characterId);
	const outfitId = String(args.outfitId);
	if (!characterId.startsWith('rig-'))
		throw new AgentError('Choose a saved, editable character from list_characters.', 'unsupported');
	await ready(signal);
	checkOpenTrashTarget(characterId, signal);
	const outfit = store.project?.manifest.presets.find((saved) => saved.id === outfitId);
	const approved = outfit ? await approveSyncedRemoval([outfit.name], clientName, signal) : false;
	checkOpenTrashTarget(characterId, signal);
	try {
		const entry = await removeOutfit(outfitId, (_record, records) => {
			checkOpenTrashTarget(characterId, signal);
			requireTrashRoom(records, approved);
		});
		if (!entry) throw new AgentError('PixelDoll could not confirm the Trash entry.', 'failed');
		return {
			data: { characterId, outfitId, trashId: entry.id, name: entry.name, movedToTrash: true }
		};
	} catch (error) {
		if (error instanceof LocalizedError) {
			switch (error.translation.key) {
				case 'savedActions.outfitGone':
					throw new AgentError(
						'The saved outfit is gone. Check list_trash if a prior removal may have completed.',
						'not_found'
					);
				case 'detailsSheet.notSaved':
					throw new AgentError(error.message, 'not_found');
				case 'bulkEdit.changed':
					throw new AgentError(error.message, 'busy');
			}
		}
		rethrowTrashRemoval(error);
	}
};

const restore_asset_from_trash: ToolHandler = async (args, signal): Promise<ToolResult> => {
	const id = String(args.trashId);
	const characterId = String(args.characterId);
	if (!id.startsWith(RECENTLY_DELETED_PREFIX))
		throw new AgentError('Choose an asset entry ID from list_trash.');
	await ready(signal);
	try {
		const result = await restoreDeletedAsset(id, (entry, current) => {
			checkAbort(signal);
			if (entry.kind === 'character')
				throw new AgentError('Restore a character with restore_character_from_trash.');
			if (entry.projectId !== characterId)
				throw new AgentError(
					'The entry belongs to another character. Check projectId in list_trash.'
				);
			if (current && entry.kind === 'items') {
				const ids = new Set(entry.scope.itemIds);
				const archive = entry.before.manifest;
				if (current.manifest.items.some((item) => ids.has(item.id)))
					throw new AgentError(
						'An item ID from this entry is already in the Wardrobe. This entry is still in Trash.',
						'needs_user'
					);
				const slots = new Set([...current.manifest.slots, ...archive.slots].map((slot) => slot.id));
				const items = archive.items.filter((item) => ids.has(item.id));
				if (items.length !== ids.size || items.some((item) => !slots.has(item.slot)))
					throw new AgentError(
						'Some item or category data is missing. PixelDoll kept the entry in Trash.',
						'needs_user'
					);
			}
		});
		const data = {
			trashId: id,
			characterId: result.characterId,
			kind: result.kind,
			name: result.name,
			saved: true
		};
		switch (result.kind) {
			case 'outfit':
				return { data: { ...data, outfitId: result.outfitId } };
			case 'move':
				return { data: { ...data, clipId: result.clipId } };
			case 'items':
			case 'category':
				return {
					data: {
						...data,
						itemsRestored: result.itemsRestored,
						outfitsUpdated: result.outfitsUpdated,
						skipped: result.skipped
					}
				};
			default:
				return { data };
		}
	} catch (error) {
		if (error instanceof LocalizedError) {
			switch (error.translation.key) {
				case 'recentlyDeleted.errors.gone':
				case 'recentlyDeleted.errors.expired':
					throw new AgentError(
						'The entry is no longer in Trash. Check inspect_character if an earlier restore may have completed.',
						'not_found'
					);
				case 'detailsSheet.notSaved':
					throw new AgentError(
						'The original character is unavailable. Check list_trash and list_characters.',
						'not_found'
					);
				case 'recentlyDeleted.errors.wrongKind':
					throw new AgentError(
						'Restore the parent character first, then check list_trash for its new projectId.',
						'not_ready'
					);
				case 'state.finishBeforeMoveRemoval':
				case 'state.manageMovesInOtherTab':
				case 'state.waitForCharacter':
				case 'tabGuidance.checking':
					throw new AgentError(
						'Wait for the pending Studio work before restoring. Check get_activity.',
						'busy'
					);
				case 'moveRemoval.concurrentEdit':
					throw new AgentError(
						'The character changed during the restore. Inspect it and retry.',
						'busy'
					);
				case 'recentlyDeleted.errors.moveItemsMissing':
					throw new AgentError(error.message, 'not_ready');
				case 'recentlyDeleted.errors.movePresent':
				case 'recentlyDeleted.errors.outfitPresent':
				case 'moveRemoval.resolveDrafts':
				case 'state.update.loadFailed':
					throw new AgentError(error.message, 'needs_user');
				case 'recentlyDeleted.errors.missingArtwork':
				case 'recentlyDeleted.errors.partsGeometry':
				case 'recentlyDeleted.errors.moveGeometry':
				case 'history.changed':
					throw new AgentError(error.message, 'unsupported');
			}
		}
		throw error;
	}
};

const delete_trash_entry: ToolHandler = async (args, signal, _session, clientName) => {
	const id = String(args.trashId);
	if (!id.startsWith(RECENTLY_DELETED_PREFIX))
		throw new AgentError('Choose an entry ID from list_trash.');
	await ready(signal);
	const entry = (await readDeleted()).find((deleted) => deleted.id === id);
	if (!entry)
		throw new AgentError(
			'This entry is no longer in Trash. Check list_trash if a prior call may have completed.',
			'not_found'
		);
	// Deleting a character's entry also deletes every entry of it, as Studio's Trash says.
	const withChildren = entry.kind === 'character' && !entry.retainedAfterRevival;
	await confirmIrreversible(
		message(
			withChildren
				? 'desktop.trashPurpose.deleteForeverCharacter'
				: 'desktop.trashPurpose.deleteForever',
			{ name: entry.name }
		),
		clientName,
		signal
	);
	checkAbort(signal);
	await deleteDeletedForever(id);
	return {
		data: { trashId: id, kind: entry.kind, name: entry.name, deletedForever: true }
	};
};

export const trashTools = {
	list_trash,
	restore_character_from_trash,
	trash_character,
	restore_asset_from_trash,
	trash_wardrobe_item,
	trash_clip,
	trash_outfit,
	delete_trash_entry
};
