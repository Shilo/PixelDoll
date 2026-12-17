import { DIRECTIONS, type DirectionName, type Rig, type Sha256 } from '../rig/rig.ts';
import { hasAll, LABELS } from '../rig/poses.ts';
import { effectiveStandingCalibration, type StandingRevision } from '../rig/standing-revision.ts';
import { artworkHashPattern } from './artwork.ts';
import type { StoredProject } from './project.ts';

const plainObject = (value: unknown): value is Record<string, unknown> =>
	!!value && typeof value === 'object' && !Array.isArray(value);

type StandingHeads = NonNullable<StoredProject['standingRevisions']>;
const boundedId = (value: unknown): value is string =>
	typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(value);
const normalizedCoordinate = (value: unknown) =>
	typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
const jointEdits = (value: unknown): value is StandingRevision['after'] =>
	Array.isArray(value) &&
	value.length <= LABELS.length &&
	Array.from(value).every(
		(edit) =>
			plainObject(edit) &&
			Object.keys(edit).length === 3 &&
			typeof edit.label === 'string' &&
			LABELS.includes(edit.label) &&
			normalizedCoordinate(edit.x) &&
			normalizedCoordinate(edit.y)
	);

/** Validate heads against the current drawn references. Archives verify the referenced artwork separately. */
export function validateStandingRevisions(
	value: unknown,
	rig: Rig,
	owner?: string
): StandingHeads | undefined {
	if (
		!plainObject(value) ||
		!plainObject(rig) ||
		!plainObject(rig.cell) ||
		Object.keys(rig.cell).length !== 2 ||
		!Number.isInteger(rig.cell.w) ||
		rig.cell.w !== rig.cell.h ||
		rig.cell.w < 32 ||
		rig.cell.w > 256 ||
		!Array.isArray(rig.directions) ||
		Array.from(rig.directions).some((facing) => !plainObject(facing))
	)
		return undefined;
	const directions = Object.keys(value) as DirectionName[];
	if (!directions.length || directions.length > DIRECTIONS.length) return undefined;
	const heads: StandingHeads = {};
	let projectId = owner;
	for (const direction of directions) {
		const head = value[direction];
		const rest = rig.rest?.[direction];
		if (!DIRECTIONS.includes(direction) || !plainObject(head)) return undefined;
		const facings = rig.directions.filter(({ id }) => id === direction);
		const { version, id, parentId, target, image, measurement, before, after } = head;
		if (
			Object.keys(head).length !== 8 ||
			facings.length !== 1 ||
			facings[0].mirrorOf !== undefined ||
			version !== 1 ||
			!boundedId(id) ||
			(parentId !== null && (!boundedId(parentId) || parentId === id)) ||
			!plainObject(target) ||
			Object.keys(target).length !== 2 ||
			!boundedId(target.projectId) ||
			target.direction !== direction ||
			(projectId !== undefined && projectId !== target.projectId) ||
			typeof image !== 'string' ||
			!image.startsWith('sha256:') ||
			!artworkHashPattern.test(image) ||
			!plainObject(rest) ||
			rest.image !== image ||
			rest.registrationOnly !== undefined ||
			typeof measurement !== 'string' ||
			!measurement.length ||
			measurement.length > 8192 ||
			!jointEdits(before) ||
			!jointEdits(after) ||
			(parentId === null && before.length !== 0)
		)
			return undefined;
		if (
			!hasAll(rest.keypoints) ||
			Array.from(rest.keypoints).some(
				(point) =>
					!plainObject(point) ||
					Object.keys(point).some(
						(key) => !['label', 'x', 'y', 'depth', 'z_index'].includes(key)
					) ||
					(point.depth !== undefined &&
						(!Number.isFinite(point.depth) || point.depth < 0 || point.depth > 255)) ||
					(point.z_index !== undefined && !Number.isFinite(point.z_index))
			)
		)
			return undefined;
		projectId = target.projectId;
		const revision: StandingRevision = {
			version,
			id,
			parentId,
			target: { projectId, direction },
			image: image as Sha256,
			measurement,
			before,
			after
		};
		const binding = { rig, target: revision.target, image: revision.image };
		const previous = effectiveStandingCalibration({
			...binding,
			current: { ...revision, after: before }
		});
		const current = effectiveStandingCalibration({ ...binding, current: revision });
		if (
			!previous ||
			!current ||
			current.points.every(
				({ x, y }, index) => x === previous.points[index].x && y === previous.points[index].y
			)
		)
			return undefined;
		heads[direction] = revision;
	}
	return heads;
}

/** Keep every revision field when assigning an imported head to its new local character. */
export function rebindStandingRevisions(heads: StandingHeads, projectId: string): StandingHeads {
	return Object.fromEntries(
		Object.entries(heads).map(([direction, head]) => [
			direction,
			{ ...head, target: { ...head.target, projectId } }
		])
	);
}

/** Point what a copied character says about itself at its new ID: current and saved direction calibrations, and its mount
 *  when it rides itself. */
export function rebindCopiedCharacter(record: StoredProject, from: string, projectId: string) {
	const { manifest } = record;
	if (manifest.rig.mount?.character === from)
		record.manifest = {
			...manifest,
			rig: { ...manifest.rig, mount: { character: projectId } }
		};
	if (record.standingRevisions)
		record.standingRevisions = rebindStandingRevisions(record.standingRevisions, projectId);
	for (const version of record.directionVersions ?? [])
		if (version.standingRevisions)
			version.standingRevisions = rebindStandingRevisions(version.standingRevisions, projectId);
}
