// The Import sheet's Directions choice for agents: keep some of a ZIP's directions and draw others as mirrors of their
// partner, applied with the same configureImportedDirections the sheet saves with.
import { configureImportedDirections } from '../../lib/rig/directions.ts';
import { mirrorPartner } from '../../lib/rig/mirror.ts';
import { DIRECTIONS, type DirectionName, type RigDirection } from '../../lib/rig/rig.ts';
import type { ImportedCharacter } from '../../lib/store/import.ts';
import { LocalizedError } from '../../lib/message.ts';
import { AgentError } from './contract.ts';

/** A ZIP's directions as the inputs name them: every direction, and which of them are mirrors. */
export function describeDirections(directions: readonly RigDirection[]) {
	return {
		directions: directions.map(({ id }) => id),
		mirrored: directions.flatMap(({ id, mirrorOf }) => (mirrorOf ? [id] : []))
	};
}

/** The directions to import, as the sheet's editDirectionChoice builds them: a listed direction keeps the ZIP's own view
 *  (a mirror stays a mirror), and one in `mirrored` is drawn from its partner, which must keep drawn artwork. */
export function chosenDirections(
	original: readonly RigDirection[],
	directions: readonly DirectionName[],
	mirrored: readonly DirectionName[] = []
): RigDirection[] {
	const extra = mirrored.find((id) => !directions.includes(id));
	if (extra) throw new AgentError(`Also list mirrored direction ${extra} in directions.`);
	return DIRECTIONS.filter((id) => directions.includes(id)).map((id) => {
		if (mirrored.includes(id)) {
			const partner = mirrorPartner(id);
			const source = original.find((view) => view.id === partner && !view.mirrorOf);
			if (!partner || !source || !directions.includes(partner) || mirrored.includes(partner))
				throw new AgentError(
					`${id} can only mirror ${partner ?? 'no direction'}, which must be listed, not mirrored, and drawn in this ZIP.`
				);
			return { id, mirrorOf: partner };
		}
		const view = original.find((candidate) => candidate.id === id);
		if (!view)
			throw new AgentError(
				`This ZIP has no ${id} artwork. Mirror it from its partner or leave it out.`,
				'not_found'
			);
		return view;
	});
}

/** The import with only the chosen directions, or unchanged when the choice is the ZIP's own. Moves without artwork in
 *  the chosen directions are left out, as in the sheet; their ids are returned. */
export async function withDirections(
	imported: ImportedCharacter,
	directions: readonly DirectionName[] | undefined,
	mirrored: readonly DirectionName[] | undefined
): Promise<{ imported: ImportedCharacter; leftOutClips: string[] }> {
	if (!directions) {
		if (mirrored) throw new AgentError('Pass mirrored together with directions.');
		return { imported, leftOutClips: [] };
	}
	const original = imported.project.manifest.rig.directions;
	const chosen = chosenDirections(original, directions, mirrored);
	if (chosen.length === original.length && chosen.every((dir, index) => dir === original[index]))
		return { imported, leftOutClips: [] };
	try {
		const before = new Set(imported.project.manifest.rig.animations.map(({ id }) => id));
		const { metadata, ...project } = await configureImportedDirections(
			imported.project,
			chosen,
			imported.extra
		);
		for (const { id } of project.manifest.rig.animations) before.delete(id);
		return {
			imported: { ...imported, project, extra: { ...imported.extra, ...metadata } },
			leftOutClips: [...before]
		};
	} catch (error) {
		if (error instanceof LocalizedError) throw new AgentError(error.message, 'invalid');
		throw error;
	}
}
