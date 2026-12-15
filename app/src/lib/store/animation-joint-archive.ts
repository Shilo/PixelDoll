import { animationJointObservation } from '../frames/animation-joints.ts';
import type { BodyFitting } from '../frames/body-fit-record.ts';
import { DIRECTIONS, type DirectionName } from '../rig/rig.ts';
import type { Manifest } from './manifest.ts';

const object = (value: unknown): value is Record<string, unknown> =>
	!!value && typeof value === 'object' && !Array.isArray(value);

/** Each correction must resolve against its own native body cell and current provider measurement. */
export function validAnimationJointObservations(
	manifest: Manifest,
	fitting: BodyFitting | undefined
) {
	for (const clip of manifest.rig.animations) {
		const rows: unknown = clip.jointObservations;
		if (rows === undefined) continue;
		if (!object(rows)) return false;
		for (const [key, cells] of Object.entries(rows)) {
			const direction = key as DirectionName;
			if (!DIRECTIONS.includes(direction) || !object(cells) || !Object.keys(cells).length)
				return false;
			for (const [index, head] of Object.entries(cells)) {
				const cell = Number(index);
				if (
					String(cell) !== index ||
					!Number.isInteger(cell) ||
					cell < 0 ||
					cell >= clip.cells ||
					!object(head) ||
					Object.keys(head).length !== 6 ||
					!animationJointObservation(manifest, fitting, { clip: clip.id, direction, cell })
				)
					return false;
			}
		}
	}
	return true;
}
