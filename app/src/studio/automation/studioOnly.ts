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
		text: 'States made in several requests are only in Studio.',
		kinds: ['state']
	},
	{
		text: 'Queueing a paid Move behind running work is only in Studio.',
		kinds: ['move']
	},
	{
		text: 'Importing an outfit ZIP, choosing directions and mirrors during import, export options (play once, action layers, RPG Maker walk) and archived backups are only in Studio.',
		kinds: []
	},
	{
		text: 'Controlling the character live in Play is only in Studio. render_frames playRole and mounted show what Play plays.',
		kinds: []
	},
	{
		text: 'Cloud Sync, project folder linking and conflict decisions are only in Studio. The user connects PixelLab and grants AI app access; open_studio shows them where.',
		kinds: []
	}
];

export const studioOnlyFor = (kind?: Kind) =>
	STUDIO_ONLY.filter(({ kinds }) => kind === undefined || kinds.includes(kind)).map(
		({ text }) => text
	);
