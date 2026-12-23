// What a character plays in Play mode and how it rides: Studio choices saved with it (Manifest.play), so its copies,
// backups and other devices keep them. Never artwork: exports carry what the choices resolve to (export.roles,
// mount.json, the moving-attack layers) and leave these out.
import { actionWaist } from '../compose/compose.ts';
import type { Manifest, PlayRole } from './manifest.ts';

export const LIVE_ROLES = [
	'idle',
	'walk',
	'run',
	'attack',
	'jump',
	'attackUp',
	'attackDown'
] as const satisfies readonly PlayRole[];
/** Choices about flight (characterMount.ts mountClips): never Play roles, so exports carry them in mount.json alone, not
 *  export.roles. Without a flight move, a mount stays on the ground and a character on foot flies in Idle. */
export const MOUNT_ROLES = ['fly'] as const;
export type ChoiceRole = PlayRole | (typeof MOUNT_ROLES)[number];
const CHOICE_ROLES: readonly string[] = [...LIVE_ROLES, ...MOUNT_ROLES];
/** The saved choice per role; a missing role plays its Automatic clip. */
export type LiveRoleChoices = Partial<Record<ChoiceRole, string>>;
/** Attacks while moving: whether the legs keep walking, and the waist where the two clips meet. */
export interface LiveLayering {
	on: boolean;
	waist: number;
}
export const DEFAULT_LIVE_LAYERING: LiveLayering = { on: true, waist: 0 };

export interface PlayChoices {
	roles?: LiveRoleChoices;
	/** Absent at its default. */
	layering?: LiveLayering;
	/** The State or Move it rides in; without one it rides in its Ride, Riding, Idle or Standing. */
	ridingPose?: string;
	/** Its mount attacks in Play instead of it, while the mount has an Attack (characterMount.ts mountAttackClip). */
	mountAttacks?: true;
}

const object = (value: unknown) =>
	value && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
const clipId = (value: unknown): value is string => typeof value === 'string' && value !== '';

/** The choices in `value` that differ from the defaults, each checked on its own so one bad value never discards the
 *  others; undefined when none do, so a character at its defaults stores nothing. */
export function playChoices(value: unknown): PlayChoices | undefined {
	const saved = object(value),
		layering = object(saved.layering);
	const roles = Object.fromEntries(
		Object.entries(object(saved.roles)).filter(
			([role, clip]) => CHOICE_ROLES.includes(role) && clipId(clip)
		)
	) as LiveRoleChoices;
	const on = layering.on !== false,
		waist = typeof layering.waist === 'number' ? actionWaist(layering.waist) : 0;
	const choices: PlayChoices = {
		...(Object.keys(roles).length && { roles }),
		...((!on || waist) && { layering: { on, waist } }),
		...(clipId(saved.ridingPose) && { ridingPose: saved.ridingPose }),
		...(saved.mountAttacks === true && { mountAttacks: true })
	};
	return Object.keys(choices).length ? choices : undefined;
}

/** A character apart from these choices, for paid work to check that nothing it depends on changed meanwhile. */
export const withoutPlay = (manifest: Manifest | undefined) => ({ ...manifest, play: undefined });

/** The choices without one removed State or Move, so a later clip with the same ID is not chosen by itself. */
export const withoutClip = (play: PlayChoices, clip: string): PlayChoices => ({
	...play,
	roles: Object.fromEntries(Object.entries(play.roles ?? {}).filter(([, id]) => id !== clip)),
	ridingPose: play.ridingPose === clip ? undefined : play.ridingPose
});
