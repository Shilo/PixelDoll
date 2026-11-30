import { LocalizedError } from '../lib/message.ts';
import { assignGameFacing } from '../lib/rig/gameFacings.ts';
import type { DirectionName } from '../lib/rig/rig.ts';
import { update } from '../lib/store/db.ts';
import type { StoredProject } from '../lib/store/project.ts';
import { doc, notifyLibraryChanged, store, syncStoredProject } from './state.svelte.ts';

export async function saveGameFacings(
	id: string,
	assignment?: { source: DirectionName; target: DirectionName }
) {
	const saved = await update<StoredProject>('projects', id, (record) => {
		if (record?.origin !== 'studio')
			throw new LocalizedError(
				'This saved character is no longer available.',
				'directionsSheet.characterUnavailable'
			);
		const manifest = record.manifest;
		if (assignment && !manifest.rig.directions.some(({ id }) => id === assignment.source))
			throw new LocalizedError(
				'That direction is not available for this character.',
				'directionProblem.unavailable'
			);
		const next = assignment
			? assignGameFacing(
					manifest.rig.directions.map(({ id }) => id),
					manifest.gameFacings,
					assignment.source,
					assignment.target
				)
			: undefined;
		if (next) manifest.gameFacings = next;
		else delete manifest.gameFacings;
		record.savedAt = new Date().toISOString();
		return record;
	});
	const project = store.project;
	if (project && doc.id === id) {
		const { gameFacings } = saved.manifest;
		// Publish only the saved mapping so unsaved artwork, outfit or other metadata stays live.
		const manifest = { ...project.manifest };
		if (gameFacings) manifest.gameFacings = gameFacings;
		else delete manifest.gameFacings;
		store.project = { ...project, manifest };
		doc.rev++;
	}
	notifyLibraryChanged(id);
	void syncStoredProject(id);
}
