// What AI apps cannot do here yet. pixeldoll_overview lists every line (instructions.md points there) and a dry run shows
// the lines for its kind, so an agent tells the user instead of substituting another tool. Remove a line when its tools ship.
import type { Kind } from './paid/ledger.ts';

export const STUDIO_ONLY: readonly { text: string; kinds: readonly Kind[] }[] = [
	{
		text: 'States and edited copies made in several requests are only in Studio.',
		kinds: ['state', 'appearance']
	},
	{
		text: 'Redrawing this character in another body’s imported Move (plan_import action motion, paid) is only in Studio.',
		kinds: ['move']
	},
	{
		text: 'Controlling the character live in Play is only in Studio. render_frames playRole and mounted show what Play plays.',
		kinds: []
	},
	{
		text: 'The user connects PixelLab and Cloud Sync and grants AI app access; open_studio shows them where. Disconnecting, rebuilding or deleting the cloud copy is only in Studio.',
		kinds: []
	},
	{
		text: 'Deleting all local work (Settings > Library) is only in Studio, on purpose: it permanently removes the whole library on this device.',
		kinds: []
	}
];

export const studioOnlyFor = (kind?: Kind) =>
	STUDIO_ONLY.filter(({ kinds }) => kind === undefined || kinds.includes(kind)).map(
		({ text }) => text
	);
