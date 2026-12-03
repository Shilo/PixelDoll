// Which State or Move each Live Views action plays (docs/design/live-view-controls-plan.md). Pure: the saved choices
// live in liveSettings.ts. Exports and generation never read these; they only drive Top-down and Side-scroller.
import { clipKind } from '../../lib/runtime/timeline.js';
import { moveWords } from '../../lib/rig/clips.ts';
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

/** Words in a Move's ID or name that name an action; a trailing * also matches any word starting with it ("walk*" takes
 * "walking" and "walkcycle"). Short words that begin unrelated ones (stab, cast, hop) match whole. Run names only a
 * sustained gait, never a dash. */
const ROLE_WORDS: Record<Exclude<LiveRole, 'attackUp' | 'attackDown'>, readonly string[]> = {
	idle: ['idle*', 'idling', 'breath*'],
	walk: ['walk*', 'stroll*'],
	run: ['run*', 'jog*', 'sprint*'],
	attack: [
		'attack*',
		'slash*',
		'punch*',
		'strik*',
		'stab',
		'stabs',
		'stabbing',
		'swing*',
		'kick*',
		'shoot*',
		'cast',
		'casts',
		'casting',
		'thrust*'
	],
	jump: ['jump*', 'leap*', 'hop', 'hops', 'hopping']
};
const names = (words: readonly string[]) => (word: string) =>
	words.some((w) => (w.endsWith('*') ? word.startsWith(w.slice(0, -1)) : word === w));
const namesAction = names([...ROLE_WORDS.attack, ...ROLE_WORDS.jump]);

/**
 * The clip Automatic plays for a role: the Move with the role's own ID, then the first Move whose ID or name has one of
 * the role's words, in the character's order, then a State with the role's own ID. A State is one held pose, so it never
 * stands in by its words alone. Idle, Walk and Run skip Moves that also name an attack or jump, so a "walk-attack" never
 * stands in for the walk. Attack up and down have none: they fall back to Attack.
 */
export function automaticClip(
	animations: readonly RigAnimation[],
	role: LiveRole
): string | undefined {
	if (role === 'attackUp' || role === 'attackDown') return undefined;
	const moves = animations.filter((clip) => clip.id !== DEFAULT_MOVE && clipKind(clip) === 'move');
	if (moves.some((clip) => clip.id === role)) return role;
	const namesRole = names(ROLE_WORDS[role]);
	const gait = role !== 'attack' && role !== 'jump';
	const named = moves.find((clip) => {
		const words = [...moveWords(clip.id), ...moveWords(clip.name ?? '')];
		return words.some(namesRole) && !(gait && words.some(namesAction));
	})?.id;
	return named ?? (animations.some((clip) => clip.id === role) ? role : undefined);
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
