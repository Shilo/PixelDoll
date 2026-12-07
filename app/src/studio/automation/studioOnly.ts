// What AI apps cannot do here yet. pixeldoll_overview lists every line (instructions.md points there) and a dry run shows
// the lines for its kind, so an agent tells the user instead of substituting another tool. Remove a line when its tools ship.
import type { Kind } from './paid/ledger.ts';

export const STUDIO_ONLY: readonly { text: string; kinds: readonly Kind[] }[] = [
	{
		text: 'Hand edits of frames are only in Studio: individual pixels (for example one eye), frame offsets, joints, and the character’s directions and mirrors. pose_equipment fix repairs or redraws a whole saved item layer on a move; it cannot change the body or single pixels.',
		kinds: ['item', 'move', 'equipment']
	},
	{
		text: 'Editing the base body’s appearance (for example redrawing it in underwear) is only in Studio.',
		kinds: ['state']
	},
	{
		text: 'Item references and a model choice for create_item, States made in several requests, and items drawn into a new Move are only in Studio.',
		kinds: ['item', 'move', 'state', 'variation']
	},
	{
		text: 'Reviewing a failed or partial paid attempt to retry it or choose an option, resuming a paused queue, and queueing a paid Move behind running work are only in Studio.',
		kinds: ['move', 'equipment', 'state']
	},
	{
		text: 'Wardrobe organization is only in Studio: item layer rules, moving an item to another slot, favorites, categories, matching colors and random looks.',
		kinds: []
	},
	{
		text: 'Permanent deletion from Trash, trashing several items or Try On looks at once, and restoring categories or Try On drafts are only in Studio.',
		kinds: []
	},
	{
		text: 'Importing an outfit ZIP, choosing directions and mirrors during import, export options (play once, action layers, RPG Maker walk) and archived backups are only in Studio.',
		kinds: []
	},
	{
		text: 'Simulating the character in Play and its riding pose are only in Studio. set_play_role and set_mount_seat only choose what Play uses.',
		kinds: []
	},
	{
		text: 'Cloud Sync, account and credential setup, settings, project folder linking and conflict decisions are only in Studio.',
		kinds: []
	}
];

export const studioOnlyFor = (kind?: Kind) =>
	STUDIO_ONLY.filter(({ kinds }) => kind === undefined || kinds.includes(kind)).map(
		({ text }) => text
	);
