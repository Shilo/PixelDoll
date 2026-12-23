// Which State or Move each Live Views action plays (docs/design/live-view-controls-plan.md). Pure: the saved choices
// live in liveSettings.ts. They drive Top-down and Side-scroller, and exports carry the same chains as export.roles
// (liveViews.ts exportPlayRoles) for every runtime to play; generation never reads them.
import { clipKind } from '../../lib/runtime/timeline.js';
import { moveWords } from '../../lib/rig/clips.ts';
import { DEFAULT_MOVE } from '../../lib/rig/rig.ts';
import { BREATHING, canBreathe, derivedClipId } from '../../lib/rig/derivedClips.ts';
import type { PlayRole, RigAnimation } from '../../lib/store/manifest.ts';
import { ANIMAL_ACTIONS } from '../moveActions.ts';

export const LIVE_ROLES = [
	'idle',
	'walk',
	'run',
	'attack',
	'jump',
	'attackUp',
	'attackDown'
] as const satisfies readonly PlayRole[];
export type LiveRole = PlayRole;
/** Choices about flight (characterMount.ts mountClips): never Play roles, so exports carry them in mount.json alone, not
 *  export.roles. Without a flight move, a mount stays on the ground and a character on foot flies in Idle. */
export const MOUNT_ROLES = ['fly'] as const;
export type MountRole = (typeof MOUNT_ROLES)[number];
export type ChoiceRole = LiveRole | MountRole;
export const CHOICE_ROLES: readonly ChoiceRole[] = [...LIVE_ROLES, ...MOUNT_ROLES];
/** Fly's choice that turns flight off, for a character whose move names suggest flight by accident. Never a clip ID
 *  (rig.ts IDs start with a letter or digit). */
export const NO_FLIGHT = '-';
/** The saved choice per role; a missing role plays its Automatic clip. */
export type LiveRoleChoices = Partial<Record<ChoiceRole, string>>;

/** Words in a clip's ID or name that name an action; a trailing * also matches any word starting with it ("walk*" takes
 * "walking" and "walkcycle"), and two words match only side by side: "rear" alone is a view. Stab matches whole so
 * "stable" never attacks. Run names only a sustained gait, never a dash. */
const ROLE_WORDS: Record<Exclude<LiveRole, 'attackUp' | 'attackDown'>, readonly string[]> = {
	idle: ['idl*', 'breath*'],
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
		'cast*',
		'thrust*',
		'jab*',
		'uppercut*',
		'headbutt*',
		'throw',
		'throws',
		'throwing',
		'fireball*',
		'leg sweep',
		// What an animal does instead (moveActions.ts ANIMAL_ACTIONS).
		'bite*',
		'biting',
		'swip*',
		'pounc*',
		'rear up',
		'rearing'
	],
	jump: ['jump*', 'leap*', 'hop*']
};
const names = (roleWords: readonly string[]) => (words: readonly string[]) =>
	roleWords.some((w) =>
		w.includes(' ')
			? ` ${words.join(' ')} `.includes(` ${w} `)
			: words.some((word) => (w.endsWith('*') ? word.startsWith(w.slice(0, -1)) : word === w))
	);
/** Words that name an attack or jump, so no clip with one stands in for a gait or a mount's flight. */
export const namesAction = names([...ROLE_WORDS.attack, ...ROLE_WORDS.jump]);
/** The punch or kick a character receives is no attack of its own. */
const takesHit = names(['taking punch', 'taking a punch', 'taking a kick']);
/** The ready-made Running slide plays once: a gait repeats. */
const slidesOnce = names(['running slide']);
export const clipWords = (clip: RigAnimation) => [
	...moveWords(clip.id),
	...moveWords(clip.name ?? '')
];
/** The words of the ready-made action each view of a clip was made with (rig.ts ClipSource.motion), which the clip's own
 *  name need not say. An animal's action is saved as its description, then any wording the user added (describedAction). */
function presetWords(clip: RigAnimation) {
	const motions = Object.values(clip.sources ?? {}).flatMap((source) => source?.motion ?? []);
	if (!motions.length) return [moveWords(clip.source?.template_animation_id ?? '')];
	return motions.map((motion) => {
		const preset = /^(?:template-action:[^:]+|managed-[^:]+|authored):(.+)$/.exec(motion)?.[1];
		const [text] = motion.replace(/^[^:]+:/, '').split('\n');
		return moveWords(preset ?? ANIMAL_ACTIONS.find(([, , prompt]) => prompt === text)?.[0] ?? '');
	});
}

/**
 * The clip Automatic plays for a role. Moves are searched first, then States (a State is one held pose, so any Move
 * reads better): in each, the clip with the role's own ID, then the first whose ID or name has one of the role's words,
 * then the first whose every view was made with a ready-made action that has one ("Charge", made as an Uppercut), in the
 * character's order. Idle, Walk and Run skip clips that also name an attack, a jump or a running slide, so a
 * "walk-attack" never stands in for the walk. Standing is never picked: it is the last fallback. Attack up and down have
 * none: they fall back to Attack.
 */
export function automaticClip(
	animations: readonly RigAnimation[],
	role: LiveRole
): string | undefined {
	if (role === 'attackUp' || role === 'attackDown') return undefined;
	const namesRole = names(ROLE_WORDS[role]);
	const gait = role !== 'attack' && role !== 'jump';
	const find = (kind: 'move' | 'state') => {
		const clips = animations.filter((clip) => clip.id !== DEFAULT_MOVE && clipKind(clip) === kind);
		const fits = (words: readonly string[]) =>
			namesRole(words) && !(gait ? namesAction(words) || slidesOnce(words) : takesHit(words));
		return (
			clips.find((clip) => clip.id === role) ??
			clips.find((clip) => fits(clipWords(clip))) ??
			clips.find((clip) => presetWords(clip).every((words) => fits([...clipWords(clip), ...words])))
		)?.id;
	};
	return find('move') ?? find('state');
}

/** A saved choice counts only while that clip exists, so a trashed clip plays Automatic until it is restored. Idle can
 *  also be the breath made from Standing. */
export function chosenClip(
	animations: readonly RigAnimation[],
	choices: LiveRoleChoices | undefined,
	role: ChoiceRole
) {
	const chosen = choices?.[role];
	return chosen &&
		(animations.some((clip) => clip.id === chosen) ||
			(role === 'idle' && chosen === BREATHING && canBreathe(animations)))
		? chosen
		: undefined;
}

export interface LiveClips {
	/** Each list is tried in order, per facing, until one has artwork. */
	idle: string[];
	walk: string[];
	/** Sprinting; falls back to Walk, played faster. */
	run: string[];
	/** Its own clip, then each Run clip but Standing made into an attack (derivedClips.ts). Past the last, the body holds
	 *  its pose for the attack's length. */
	attack: string[];
	/** Its own clip, then each Run clip but Standing made into a jump. Past the last, the body holds its pose in the air. */
	jump: string[];
	attackUp: string[];
	attackDown: string[];
}

/** Idle falls back to Standing, Walk to Idle, Run to Walk. A breath is for standing still, so Walk skips it. Attack and
 *  Jump fall back to Run's clips (Run, then Walk and Idle), each made into an attack or jump from its own frames; past
 *  those the body holds whatever pose it shows, which reads better than snapping to Standing. Attack up and down fall
 *  back to Attack. */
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
	const walk = chain(pick('walk') ?? 'walk', ...idle.filter((clip) => clip !== BREATHING));
	// Run's own clip first: its stride is wider and more forceful than a walk's, and a run has a real airborne phase.
	const gaits = chain(pick('run'), ...walk);
	// Standing has one pose, so an attack or jump made from it is a held pose: holding the current one reads better.
	const moving = gaits.filter((clip) => clip !== DEFAULT_MOVE);
	const attack = chain(pick('attack'), ...moving.map((clip) => derivedClipId(clip, 'attack')));
	return {
		idle,
		walk,
		run: gaits,
		attack,
		jump: chain(pick('jump'), ...moving.map((clip) => derivedClipId(clip, 'jump'))),
		attackUp: chain(pick('attackUp'), ...attack),
		attackDown: chain(pick('attackDown'), ...attack)
	};
}
