// Mount settings: whether the mount shows, which legs it hides, and the saved State or Move each character holds
// as its Riding pose (docs/research/2026-11-21-riding-state/README.md), plus Stow, which persists the same way. Choices
// persist through mountStorage.ts.
import { clipKind } from '../../lib/runtime/timeline.js';
import { DEFAULT_MOVE, type DirectionName } from '../../lib/rig/rig.ts';
import { ridesMount } from '../../lib/rig/mount-link.ts';
import type { Manifest } from '../../lib/store/manifest.ts';
import type { MountLegMode } from './mountLegs.ts';
import {
	MOUNT_DEFAULTS,
	mountPreferences,
	readMountPreferences,
	updateMountPreferences,
	type MountPreferences
} from './mountStorage.ts';
import { experience } from './state.svelte.ts';

export interface RiderPoseOption {
	id: string;
	/** Facings without complete body art, mirrors resolved; a pose with any is listed but disabled. */
	missing: DirectionName[];
}

/** Every saved State or Move except Standing, with the facings it cannot show completely. */
export function riderPoseOptions(manifest: Manifest | undefined): RiderPoseOption[] {
	if (!manifest) return [];
	const { rig } = manifest;
	const body = manifest.items.find((item) => item.id === rig.baseItem)?.layers[0];
	// A mirrored facing is one hop from its drawn source (the rig validates that).
	const drawn = (clip: string, cells: readonly number[], direction: DirectionName) => {
		const source = rig.directions.find(({ id }) => id === direction)?.mirrorOf ?? direction;
		return cells.length > 0 && cells.every((cell) => !!body?.cells?.[clip]?.[source]?.[cell]);
	};
	return rig.animations
		.filter((clip) => clip.id !== DEFAULT_MOVE)
		.map((animation) => {
			const cells = animation.frames.map(({ cell }) => cell);
			return {
				id: animation.id,
				missing: rig.directions
					.map((d) => d.id)
					.filter((direction) => !drawn(animation.id, cells, direction))
			};
		});
}

/** A State other than Standing is drawn seated, so mounted leg cutting never applies to it. */
export function legsKept(manifest: Manifest | undefined, clip: string | null) {
	const animation = clip ? manifest?.rig.animations.find(({ id }) => id === clip) : undefined;
	return !!animation && clipKind(animation) === 'state' && animation.id !== DEFAULT_MOVE;
}

/** The Riding pose for this character, if it is still one of its States or Moves. */
export function activeRiderPose(projectId: string, manifest: Manifest | undefined) {
	const chosen = experience.ridingPoses[projectId];
	if (!chosen) return undefined;
	return riderPoseOptions(manifest).some(({ id }) => id === chosen) ? chosen : undefined;
}

/**
 * Preview shows the selected clip, so mounting with a Riding pose selects it there and dismounting restores what it
 * replaced, unless the selection has changed since. Returns the clip Preview should show.
 */
export function syncRiderPose(projectId: string, manifest: Manifest | undefined, selected: string) {
	// A character that rides nothing stays on foot, so Preview keeps its own clip.
	const pose =
		experience.mountShown && ridesMount(manifest?.rig.mount)
			? activeRiderPose(projectId, manifest)
			: undefined;
	const replaced = experience.riderPoseReplaced;
	const own = replaced?.projectId === projectId ? replaced : null;
	if (own && own.pose !== pose) {
		experience.riderPoseReplaced = null;
		if (selected === own.pose) selected = own.clip;
	}
	if (pose && selected !== pose) {
		experience.riderPoseReplaced = { projectId, clip: selected, pose };
		selected = pose;
	}
	return selected;
}

function apply(preferences: MountPreferences) {
	experience.mountShown = preferences.show;
	experience.mountLegs = preferences.legs;
	experience.ridingPoses = preferences.poses;
	experience.stowed = preferences.stowed;
	experience.flying = preferences.flying;
	experience.mountAttacks = preferences.mountAttacks;
}
/** The choices as this tab shows them. */
const shown = (): MountPreferences => ({
	show: experience.mountShown,
	legs: experience.mountLegs,
	poses: { ...experience.ridingPoses },
	stowed: experience.stowed,
	flying: experience.flying,
	mountAttacks: { ...experience.mountAttacks }
});
// After a refused save, this tab's choices are newer than storage, so later changes build on them instead.
let unsaved = false;
/** Each setter returns false when the browser refused to save; the choice still applies for this session. */
function update(change: (current: MountPreferences) => MountPreferences) {
	const { preferences, saved } = updateMountPreferences(change, unsaved ? shown() : undefined);
	unsaved = !saved;
	apply(preferences);
	return saved;
}
export const setShowMount = (show: boolean) => update((current) => ({ ...current, show }));
export const setStowedPreference = (stowed: boolean) =>
	update((current) => ({ ...current, stowed }));
export const setFlying = (flying: boolean) => update((current) => ({ ...current, flying }));
export const setMountLegs = (legs: MountLegMode) => update((current) => ({ ...current, legs }));
export function setRidingPose(projectId: string, clip: string) {
	return update((current) => {
		const poses = { ...current.poses };
		if (clip) poses[projectId] = clip;
		else delete poses[projectId];
		return { ...current, poses };
	});
}
/** Whether the mount attacks in Play instead of this character, its rider, while the mount has an Attack
 *  (characterMount.ts mountAttackClip). */
export const setMountAttacks = (projectId: string, on: boolean) =>
	update((current) => {
		const mountAttacks = { ...current.mountAttacks };
		if (on) mountAttacks[projectId] = true;
		else delete mountAttacks[projectId];
		return { ...current, mountAttacks };
	});
/** Forget a removed State or Move, so a later clip with the same ID is not chosen by itself, or without a `clip`
 *  everything chosen for a deleted character. */
export function forgetRidingPose(projectId: string, clip?: string) {
	// Checked against the same preferences it writes, so another tab's newer pose is never cleared.
	update((current) => {
		const saved = current.poses[projectId];
		const pose = saved !== undefined && (clip === undefined || saved === clip),
			attacks = clip === undefined && current.mountAttacks[projectId];
		if (!pose && !attacks) return current;
		const poses = { ...current.poses },
			mountAttacks = { ...current.mountAttacks };
		if (pose) delete poses[projectId];
		if (attacks) delete mountAttacks[projectId];
		return { ...current, poses, mountAttacks };
	});
}

/** Like Wardrobe, the page resets the open character's Riding pose and Attack with; Reset all clears every character's.
 *  Stow is not a Mount setting, so resets keep it. */
export const mountAtDefaults = (projectId: string) =>
	experience.mountShown === MOUNT_DEFAULTS.show &&
	experience.mountLegs === MOUNT_DEFAULTS.legs &&
	experience.flying === MOUNT_DEFAULTS.flying &&
	!experience.ridingPoses[projectId] &&
	!experience.mountAttacks[projectId];
/** Whether any character has a Riding pose or Attack with choice of its own. */
export const riderChoicesSaved = () =>
	Object.keys(experience.ridingPoses).length + Object.keys(experience.mountAttacks).length > 0;
export function resetMount(projectId: string | null) {
	return update((current) => {
		const poses = projectId === null ? {} : { ...current.poses },
			mountAttacks = projectId === null ? {} : { ...current.mountAttacks };
		if (projectId !== null) {
			delete poses[projectId];
			delete mountAttacks[projectId];
		}
		return { ...MOUNT_DEFAULTS, poses, mountAttacks, stowed: current.stowed };
	});
}

/** Another tab's mount choices apply here too; `changed` gets what they replaced, so Preview can follow them. */
export function watchMountPreferences(changed: (previous: MountPreferences) => void) {
	return mountPreferences.watch(() => {
		const previous = shown();
		apply(readMountPreferences());
		unsaved = false;
		changed(previous);
	});
}
