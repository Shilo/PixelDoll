// What a character's saved Play choices (playChoices.ts) play: on the stage, in renders for AI apps and in exports.
import type { Manifest, PlayRole, Project, RoleCandidate } from '../../lib/store/manifest.ts';
import { DEFAULT_LIVE_LAYERING } from '../../lib/store/playChoices.ts';
import { buildPresentation, roleCandidates, withDerivedClips } from './presentation.ts';
import { liveClips } from './liveRoles.ts';

export const currentLiveLayering = (manifest: Manifest | undefined) =>
	manifest?.play?.layering ?? DEFAULT_LIVE_LAYERING;

/** The clips a character plays in Top-down and Side-scroller. */
export const currentLiveClips = (manifest: Manifest | undefined) =>
	liveClips(manifest?.rig.animations ?? [], manifest?.play?.roles);

/** Each Play mode action's clips in fallback order, with the facings Play mode can play each in (the same candidates
 *  and body artwork checks as Play mode): what the export writes as `export.roles`. Editable clip ids. */
export function exportPlayRoles(project: Project) {
	try {
		const clips = currentLiveClips(project.manifest);
		// The same derived attacks and jumps Play mode plays; the export ships each as a clip (derivedClips.ts).
		const availability = withDerivedClips(buildPresentation(project), clips);
		const roles: Partial<Record<PlayRole, RoleCandidate[]>> = {};
		for (const [role, ids] of Object.entries(clips) as [PlayRole, string[]][]) {
			const candidates = roleCandidates(availability, ids).filter(
				({ directions }) => directions.length
			);
			if (candidates.length) roles[role] = candidates;
		}
		return roles;
	} catch {
		// Damaged data: the export ships without roles and its own checks report or recover the rest.
		return undefined;
	}
}
