// What AI apps cannot do here. instructions.md names each `name` up front, pixeldoll_overview lists every line and a
// dry run shows the lines for its kind, so an agent tells the user instead of substituting another tool.
import type { Kind } from './paid/ledger.ts';

export const STUDIO_ONLY: readonly { name: string; text: string; kinds: readonly Kind[] }[] = [
	{
		name: 'hand edits of frame pixels',
		text: 'Hand-editing individual frame pixels (for example one eye) is only in Studio. pose_equipment fix repairs or redraws a whole saved item layer on a move; it cannot change the body or single pixels.',
		kinds: ['item', 'move', 'equipment']
	},
	{
		name: 'simulating the character in Play',
		text: 'Simulating the character in Play is only in Studio. set_play_role and set_mount_seat only choose what Play uses.',
		kinds: []
	},
	{
		name: 'Cloud Sync and settings',
		text: 'Cloud Sync and Studio settings are only in Studio.',
		kinds: []
	}
];

export const studioOnlyFor = (kind?: Kind) =>
	STUDIO_ONLY.filter(({ kinds }) => kind === undefined || kinds.includes(kind)).map(
		({ text }) => text
	);
