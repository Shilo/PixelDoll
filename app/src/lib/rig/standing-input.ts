import type { StoredProject } from '../store/project.ts';
import type { DirectionName, Keypoint, Sha256 } from './rig.ts';
import { effectiveStandingCalibration } from './standing-revision.ts';

type StandingRecord = Pick<StoredProject, 'id' | 'standingRevisions'> & {
	manifest: Pick<StoredProject['manifest'], 'rig'>;
};

export interface StandingInputStamp {
	readonly image: Sha256;
	readonly measurement: string;
	readonly revisionId: string | null;
}

export type StandingInputResult =
	| { readonly status: 'ready'; readonly stamp: StandingInputStamp; readonly points: Keypoint[] }
	| { readonly status: 'missing' | 'stale' };

/** Resolve a future request's drawn standing input. A stale head needs review before reuse. */
export function readStandingInput(
	record: StandingRecord,
	direction: DirectionName
): StandingInputResult {
	const { rig } = record.manifest;
	const image = rig.rest?.[direction]?.image;
	const current = record.standingRevisions?.[direction];
	const effective =
		image &&
		effectiveStandingCalibration({
			rig,
			target: { projectId: record.id, direction },
			image,
			current
		});
	if (!effective) return { status: current === undefined ? 'missing' : 'stale' };
	const { points, ...stamp } = effective;
	return { status: 'ready', stamp, points };
}
