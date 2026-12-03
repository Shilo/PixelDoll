// Which State or Move each Live Views action plays (docs/design/live-view-controls-plan.md). Pure: the saved choices
// live in liveSettings.ts. Exports and generation never read these; they only drive Top-down and Side-scroller.
import { clipKind } from '../../lib/runtime/timeline.js';
import { moveWords, RUN_WORDS, WALK_WORDS } from '../../lib/rig/clips.ts';
import { DEFAULT_MOVE } from '../../lib/rig/rig.ts';
import type { RigAnimation } from '../../lib/store/manifest.ts';

export const LIVE_ROLES = [
	'idle',
	'walk',
	'run',
	'attack',
	'jump',
	'attackUp',
	'attackDown'
] as const;
export type LiveRole = (typeof LIVE_ROLES)[number];
/** The saved choice per role; a missing role plays its Automatic clip. */
export type LiveRoleChoices = Partial<Record<LiveRole, string>>;

/** Whole words in a Move's ID or name that name an action, tried after an exact ID. Run names only a sustained gait,
 * never a dash. */
const ROLE_WORDS: Record<Exclude<LiveRole, 'attackUp' | 'attackDown'>, readonly string[]> = {
	idle: ['idle', 'idling', 'breathe', 'breathing'],
	walk: [...WALK_WORDS, 'stroll', 'strolling'],
	run: [...RUN_WORDS, 'jog', 'jogging', 'sprint', 'sprinting'],
	attack: [
		'attack',
		'attacking',
		'slash',
		'slashing',
		'punch',
		'punching',
		'strike',
		'stab',
		'swing',
		'kick',
		'shoot',
		'shooting',
		'cast',
		'casting',
		'thrust'
	],
	jump: ['jump', 'jumping', 'leap', 'hop']
};
const ACTION_WORDS = [...ROLE_WORDS.attack, ...ROLE_WORDS.jump];

/**
 * The clip Automatic plays for a role: the clip with the role's own ID, then the first Move whose ID or name has one of
 * the role's words, in the character's order. Idle, Walk and Run skip Moves that also name an attack or jump, so a
 * "walk-attack" never stands in for the walk. Attack up and down have none: they fall back to Attack.
 */
export function automaticClip(
	animations: readonly RigAnimation[],
	role: LiveRole
): string | undefined {
	if (role === 'attackUp' || role === 'attackDown') return undefined;
	if (animations.some((clip) => clip.id === role)) return role;
	const words = ROLE_WORDS[role];
	const gait = role !== 'attack' && role !== 'jump';
	return animations.find((clip) => {
		if (clip.id === DEFAULT_MOVE || clipKind(clip) !== 'move') return false;
		const named = [...moveWords(clip.id), ...moveWords(clip.name ?? '')];
		return (
			named.some((word) => words.includes(word)) &&
			!(gait && named.some((word) => ACTION_WORDS.includes(word)))
		);
	})?.id;
}

/** A saved choice counts only while that clip exists, so a trashed clip plays Automatic until it is restored. */
export function chosenClip(
	animations: readonly RigAnimation[],
	choices: LiveRoleChoices | undefined,
	role: LiveRole
) {
	const chosen = choices?.[role];
	return chosen && animations.some((clip) => clip.id === chosen) ? chosen : undefined;
}

export interface LiveClips {
	/** Each list is tried in order, per facing, until one has artwork. */
	idle: string[];
	walk: string[];
	/** Sprinting; falls back to Walk, played faster. */
	run: string[];
	/** Empty when the character has no clip for the action. */
	attack: string[];
	jump: string[];
	attackUp: string[];
	attackDown: string[];
}

/** Idle falls back to Standing, Walk to Idle, Run to Walk; Attack up and down fall back to Attack. */
export function liveClips(
	animations: readonly RigAnimation[],
	choices?: LiveRoleChoices
): LiveClips {
	const pick = (role: LiveRole) =>
		chosenClip(animations, choices, role) ?? automaticClip(animations, role);
	const chain = (...clips: (string | undefined)[]) => [
		...new Set(clips.filter((clip): clip is string => !!clip))
	];
	const idle = chain(pick('idle') ?? 'idle', DEFAULT_MOVE);
	const attack = chain(pick('attack'));
	const walk = chain(pick('walk') ?? 'walk', ...idle);
	return {
		idle,
		walk,
		run: chain(pick('run'), ...walk),
		attack,
		jump: chain(pick('jump')),
		attackUp: chain(pick('attackUp'), ...attack),
		attackDown: chain(pick('attackDown'), ...attack)
	};
}
