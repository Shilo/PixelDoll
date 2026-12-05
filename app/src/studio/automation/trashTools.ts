import { LocalizedError } from '../../lib/message.ts';
import { readDeleted, RECENTLY_DELETED_PREFIX } from '../../lib/store/recently-deleted.ts';
import { restoreDeletedCharacter } from '../state.svelte.ts';
import { ready } from './activity.ts';
import { AgentError, checkAbort, type ToolHandler } from './contract.ts';

const list_trash: ToolHandler = async (args, signal) => {
	await ready(signal);
	const entries = await readDeleted();
	checkAbort(signal);
	const offset = Number(args.offset ?? 0);
	const limit = Number(args.limit ?? 25);
	const page = entries.slice(offset, offset + limit);
	return {
		data: {
			entries: page.map(({ id, kind, projectId, name, context, deletedAt }) => ({
				id,
				kind,
				projectId,
				name: name.slice(0, 160),
				context: context.slice(0, 160),
				deletedAt
			})),
			total: entries.length,
			nextOffset: offset + page.length < entries.length ? offset + page.length : null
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

export const trashTools = { list_trash, restore_character_from_trash };
