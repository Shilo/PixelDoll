// What AI apps cannot do here yet. pixeldoll_overview lists every line (instructions.md points there) and a dry run shows
// the lines for its kind, so an agent tells the user instead of substituting another tool. Remove a line when its tools ship.
import type { Kind } from './paid/ledger.ts';

export const STUDIO_ONLY: readonly { text: string; kinds: readonly Kind[] }[] = [
	{
		text: 'Steering the character in real time in Play is only in Studio. render_play_sequence shows any scripted sequence.',
		kinds: []
	},
	{
		text: 'Drawing art by hand and bringing in plain images are only in Studio (Your art in New item, New move, New state and Try on), as is using PixelLab objects and Creator gallery images as items (New item and Try on).',
		kinds: []
	},
	{
		text: 'The user grants AI app access and signs in to GitHub in Studio; open_studio shows them where. connect_pixellab and connect_cloud_sync only start a sign-in the user finishes.',
		kinds: []
	},
	{
		text: 'Deleting all local work (Settings > Library) is only in Studio, on purpose: it permanently removes the whole library on this device.',
		kinds: []
	},
	{
		text: 'Turning on confirmation in chat or notifications and changing their limits is only in Studio (Settings > AI apps), on purpose: an AI app cannot raise its own authority. confirm_request never covers sign-ins, keys, folder access or permanent deletion.',
		kinds: []
	}
];

export const studioOnlyFor = (kind?: Kind) =>
	STUDIO_ONLY.filter(({ kinds }) => kind === undefined || kinds.includes(kind)).map(
		({ text }) => text
	);
