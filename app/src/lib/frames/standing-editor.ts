import { rigFrame } from '../compose/compose.ts';
import { LocalizedError } from '../message.ts';
import { DEFAULT_MOVE, type DirectionName } from '../rig/rig.ts';
import {
	prepareStandingRevision,
	type StandingRevision,
	type StandingRevisionInput
} from '../rig/standing-revision.ts';
import * as db from '../store/db.ts';
import { supportedFormat, type Manifest, type Project } from '../store/manifest.ts';
import { readStoredImage, type StoredProject } from '../store/project.ts';

export interface StandingEditorIntent {
	kind: 'standing';
	projectId: string;
	facing: DirectionName;
}

/** Bind the protected artwork and revision to the facing whose joints were measured. */
export function standingEditorReference(
	project: Project,
	projectId: string,
	direction: DirectionName,
	current?: StandingRevision
) {
	const { rig } = project.manifest;
	const image = rig.rest?.[direction]?.image;
	if (!image) return;
	const input: StandingRevisionInput = { rig, target: { projectId, direction }, image, current };
	const baseline = prepareStandingRevision(input);
	const artwork = project.images.get(image);
	if (baseline && artwork?.w === rig.cell.w && artwork.h === rig.cell.h)
		return { input, baseline, artwork };
}

function standingScope({ rig, items }: Manifest, intent: StandingEditorIntent) {
	if (!intent.projectId.startsWith('rig-')) return;
	const requested = rig.directions.find(({ id }) => id === intent.facing);
	if (
		!requested ||
		!items.some(({ id }) => id === rig.baseItem) ||
		!rig.animations.some(({ id }) => id === DEFAULT_MOVE)
	)
		return;
	return {
		projectId: intent.projectId,
		itemId: rig.baseItem,
		clip: DEFAULT_MOVE,
		sourceFacing: requested.mirrorOf ?? requested.id
	};
}

export function standingEditorTarget(
	project: Project,
	intent: StandingEditorIntent,
	revisions?: Partial<Record<DirectionName, StandingRevision>>
) {
	const scope = standingScope(project.manifest, intent);
	if (!scope) return;
	const { sourceFacing } = scope;
	const reference = standingEditorReference(
		project,
		scope.projectId,
		sourceFacing,
		revisions?.[sourceFacing]
	);
	if (reference)
		return {
			...reference,
			scope,
			requested: intent.facing,
			bounds: rigFrame(project.manifest.rig)
		};
}

export const standingEditorUnavailable = () =>
	new LocalizedError(
		'The standing joints are unavailable for this facing.',
		'frameEditor.standing.unavailable'
	);

export async function openStandingEditor(intent: StandingEditorIntent) {
	const rec = await db.get<StoredProject>('projects', intent.projectId);
	if (!rec || !supportedFormat(rec.manifest?.format)) throw standingEditorUnavailable();
	const { manifest } = rec;
	const scope = standingScope(manifest, intent);
	const image = scope && manifest.rig.rest?.[scope.sourceFacing]?.image;
	if (!image) throw standingEditorUnavailable();
	const images = new Map([[image, await readStoredImage(image)]]);
	const target = standingEditorTarget({ manifest, images }, intent, rec.standingRevisions);
	if (!target) throw standingEditorUnavailable();
	return { rec, target };
}
