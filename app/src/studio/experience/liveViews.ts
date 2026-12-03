// The open tab's Live Views choices (experience.liveRoles), saved through liveSettings.ts.
import type { DirectionName, PlayRole, Project, RigAnimation } from '../../lib/store/manifest.ts';
import { buildPresentation } from './presentation.ts';
import { liveClips, type LiveRole } from './liveRoles.ts';
import {
	DEFAULT_LIVE_LAYERING,
	forgetLiveRoles,
	livePreferences,
	resetLiveRoles,
	setLiveRole,
	setLiveLayering,
	type LiveLayering,
	type LivePreferences
} from './liveSettings.ts';
import { experience } from './state.svelte.ts';

// After a refused save, this tab's choices are newer than storage, so later changes build on them instead.
let unsaved = false;
function apply(result: { preferences: LivePreferences; saved: boolean }) {
	unsaved = !result.saved;
	experience.liveRoles = result.preferences.roles;
	experience.liveLayering = result.preferences.layering ?? {};
	return result.saved;
}
const base = () =>
	unsaved
		? { roles: { ...experience.liveRoles }, layering: { ...experience.liveLayering } }
		: undefined;

export const currentLiveLayering = (projectId: string) =>
	experience.liveLayering[projectId] ?? DEFAULT_LIVE_LAYERING;
export const chooseLiveLayering = (projectId: string, value: LiveLayering) =>
	apply(setLiveLayering(projectId, value, base()));

/** False when the browser refused to save; the choice still applies for this session. An empty clip is Automatic. */
export const chooseLiveRole = (projectId: string, role: LiveRole, clip: string) =>
	apply(setLiveRole(projectId, role, clip, base()));
export const forgetLiveChoices = (projectId: string, clip?: string) =>
	apply(forgetLiveRoles(projectId, clip, base()));
export const resetLiveViews = (projectId: string | null) =>
	apply(resetLiveRoles(projectId, base()));
export const liveViewsAtDefaults = (projectId: string) =>
	!experience.liveRoles[projectId] && !experience.liveLayering[projectId];
export const liveRolesSaved = () =>
	Object.keys(experience.liveRoles).length + Object.keys(experience.liveLayering).length > 0;

/** The clips the open character plays in Top-down and Side-scroller. */
export const currentLiveClips = (projectId: string, animations: readonly RigAnimation[]) =>
	liveClips(animations, experience.liveRoles[projectId]);

/** For each Play mode action and facing, the clips Play mode can play there, best first: the same candidates and body
 *  artwork checks as Play mode, without its nearest-facing fallback. The export keeps the first one it includes. */
export function exportPlayRoles(projectId: string, project: Project) {
	try {
		return playRolesOf(projectId, project);
	} catch {
		// Damaged data: the export ships without roles and its own checks report or recover the rest.
		return undefined;
	}
}
function playRolesOf(projectId: string, project: Project) {
	const { rig } = project.manifest;
	const clips = currentLiveClips(projectId, rig.animations);
	const { animations } = buildPresentation(project);
	const roles: Partial<Record<PlayRole, Partial<Record<DirectionName, string[]>>>> = {};
	for (const [role, ids] of Object.entries(clips) as [PlayRole, string[]][]) {
		const facings: Partial<Record<DirectionName, string[]>> = {};
		for (const { id: direction } of rig.directions) {
			const playable = ids.filter((id) => animations.get(id)?.has(direction));
			if (playable.length) facings[direction] = playable;
		}
		if (Object.keys(facings).length) roles[role] = facings;
	}
	return roles;
}

/** Another tab's choices apply here too. */
export const watchLivePreferences = () =>
	livePreferences.watch(() => {
		const preferences = livePreferences.read();
		experience.liveRoles = preferences.roles;
		experience.liveLayering = preferences.layering ?? {};
		unsaved = false;
	});
