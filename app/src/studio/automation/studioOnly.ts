// What AI apps cannot do here. instructions.md names each `name` up front, pixeldoll_overview lists every line and a
// dry run shows the lines for its kind, so an agent tells the user instead of substituting another tool.
import type { Kind } from './paid/ledger.ts';

export const STUDIO_ONLY: readonly { name: string; text: string; kinds: readonly Kind[] }[] = [
	{
		name: 'frame pixel edits',
		text: 'Editing the pixels of individual frames is only in Studio.',
		kinds: ['item', 'move', 'equipment']
	},
	{
		name: 'new State artwork',
		text: 'Generating new State artwork (a new expression or pose) is only in Studio. capture_state only copies an existing frame.',
		kinds: []
	},
	{
		name: 'character models other than V3',
		text: 'Character drawing models other than V3 are only in Studio.',
		kinds: ['character']
	},
	{ name: 'Play', text: 'Playing the character in Play is only in Studio.', kinds: [] },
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
