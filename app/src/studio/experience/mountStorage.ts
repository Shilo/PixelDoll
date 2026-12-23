// Mount preferences survive reloads in this browser (preferenceStore.ts).
import type { MountLegMode } from './mountLegs.ts';
import { parseObject, preferenceStore } from './preferenceStore.ts';

export const MOUNT_KEY = 'pixeldoll.mount';
const LEG_MODES: readonly MountLegMode[] = ['none', 'far', 'both'];
export interface MountPreferences {
	show: boolean;
	legs: MountLegMode;
	/** The Riding pose chosen per character ID. */
	poses: Record<string, string>;
	/** Stow (R): held items are put away in every character view, kept like the mount's show choice. */
	stowed: boolean;
	/** A linked mount that can fly carries its rider in the air in Preview (characterMount.ts); kept like Show mount.
	 *  Play has its own Fly, which starts on the ground. */
	flying: boolean;
	/** Characters whose mount attacks in Play instead of them, by character ID; the rest attack themselves. */
	mountAttacks: Record<string, true>;
}
export const MOUNT_DEFAULTS: Readonly<MountPreferences> = Object.freeze({
	show: false,
	legs: 'far',
	poses: {},
	stowed: false,
	flying: false,
	mountAttacks: {}
});
const entries = (value: unknown): [string, unknown][] =>
	value && typeof value === 'object' ? Object.entries(value) : [];

/** Validates every field on its own, so one bad value never discards the others. */
export function parseMountPreferences(text: string | null): MountPreferences {
	const value = parseObject(text) as Partial<MountPreferences>;
	return {
		show: value.show === true,
		legs: LEG_MODES.includes(value.legs as MountLegMode)
			? (value.legs as MountLegMode)
			: MOUNT_DEFAULTS.legs,
		poses: Object.fromEntries(
			entries(value.poses).filter(
				(entry): entry is [string, string] => typeof entry[1] === 'string'
			)
		),
		stowed: value.stowed === true,
		flying: value.flying === true,
		mountAttacks: Object.fromEntries(
			entries(value.mountAttacks).filter((entry): entry is [string, true] => entry[1] === true)
		)
	};
}

export const mountPreferences = preferenceStore(MOUNT_KEY, parseMountPreferences);
export const readMountPreferences = mountPreferences.read;
export const updateMountPreferences = mountPreferences.update;
