import type { StoredProject } from '../lib/store/project.ts';
import { retainItemQa } from '../lib/items/qa-summary.ts';
import { dropCut } from '../lib/compose/compose.ts';
import {
	DEFAULT_MOVE,
	rigArtworkVersion,
	type DirectionName,
	type Rig,
	type Sha256
} from '../lib/rig/rig.ts';
import type { Skeleton } from '../lib/rig/skeleton.ts';
import type { Layer, Manifest, Provenance } from '../lib/store/manifest.ts';
import type { RigAnimation } from '../lib/rig/rig.ts';
import type { ClipQa } from '../lib/rig/clips.ts';
import type { MoveSpec } from './create.ts';
import { moveSourceMatches, moveStartMatches } from './moveSource.ts';

type MovePlayback = Pick<RigAnimation, 'loop' | 'moveLoop'>;

export interface MoveCandidate {
	spec: MoveSpec;
	input: string;
	dirs: DirectionName[];
	animation: RigAnimation;
	basePlayback?: MovePlayback;
	cells: NonNullable<Layer['cells']>[string];
	provenance: Provenance[];
	provenanceStart: number;
	anchors: Rig['anchors'];
	skeletons: Record<string, Skeleton>;
	checks: Record<string, ClipQa>;
	warnings: string[];
	/** The recovery receipt a staged recovery result publishes on Save (StoredProject.moveRecovery, without the body version
	 *  that only Save fixes), so retry eligibility after Save matches a direct recovery. */
	moveRecovery?: Omit<NonNullable<StoredProject['moveRecovery']>, 'bodyRigVersion'>;
}

export function applyMoveLoop(
	animation: RigAnimation,
	requested: boolean | undefined,
	baseline: MovePlayback | undefined,
	current: MovePlayback | undefined
): void {
	if (requested !== undefined && !movePlaybackChanged(baseline, current))
		animation.loop = animation.moveLoop = requested;
}

export function movePlaybackChanged(
	baseline: MovePlayback | undefined,
	current: MovePlayback | undefined
): boolean {
	return current?.loop !== baseline?.loop || current?.moveLoop !== baseline?.moveLoop;
}

export function moveCandidateHasStructuralFailure(candidate: MoveCandidate): boolean {
	return Object.values(candidate.checks).some(({ fails }) => fails.length > 0);
}

export function moveCandidateInput(record: StoredProject, id: string): string {
	const rig = record.manifest.rig;
	const base = record.manifest.items.find((item) => item.id === rig.baseItem);
	return rigArtworkVersion(
		{
			...rig,
			baseHash: '' as Sha256,
			anchors: undefined,
			animations: rig.animations.filter((move) => move.id === id)
		},
		[
			record.character?.id || undefined,
			base?.layers[0].cells?.[id],
			...rig.directions.flatMap(({ id, mirrorOf }) =>
				mirrorOf || (rig.rest?.[id] && !rig.rest[id]?.registrationOnly)
					? []
					: [base?.layers[0].cells?.[DEFAULT_MOVE]?.[id]?.[0]]
			)
		]
	);
}

export function moveCandidateMatches(record: StoredProject, candidate: MoveCandidate): boolean {
	const { spec, dirs } = candidate;
	return (
		moveCandidateInput(record, spec.id) === candidate.input &&
		moveStartMatches(record, spec, dirs) &&
		(!spec.startFrom ||
			moveSourceMatches(record.manifest, spec.startFrom, dirs, record.bodyFitting))
	);
}

/** Include western mirror children whenever their authored source changes. */
export function affectedMoveDirections(
	rig: Pick<Rig, 'directions'>,
	dirs?: readonly DirectionName[]
): DirectionName[] {
	const changed = new Set(dirs ?? rig.directions.map((d) => d.id));
	for (let i = 0; i < rig.directions.length; i++)
		for (const d of rig.directions) if (d.mirrorOf && changed.has(d.mirrorOf)) changed.add(d.id);
	return rig.directions.filter((d) => changed.has(d.id)).map((d) => d.id);
}

/** A replaced body clip invalidates every fitted item, including items not selected for re-posing. */
export function invalidateMoveItems(
	manifest: Manifest,
	anim: string,
	dirs?: readonly DirectionName[]
): void {
	const changed = new Set(affectedMoveDirections(manifest.rig, dirs));
	const belongs = (key: string) => {
		const [a, d] = key.split('/');
		return a === anim && changed.has(d as DirectionName);
	};
	for (const item of manifest.items) {
		if (item.id === manifest.rig.baseItem) continue;
		for (const layer of item.layers) {
			if (layer.cells?.[anim]) {
				for (const d of changed) delete layer.cells[anim]![d];
				if (!Object.keys(layer.cells[anim]!).length) delete layer.cells[anim];
			}
			if (layer.sheets) delete layer.sheets[anim];
		}
		dropCut(item, anim, changed); // the hidden ear px belong to the old body frames
		if (item.anchorCell && belongs(item.anchorCell)) delete item.anchorCell;
		if (item.coverage) item.coverage = item.coverage.filter((key) => !belongs(key));
		retainItemQa(item, (key) => !belongs(key));
	}
}

/** Old joints must not stand in for measurements missing from a replacement clip. */
export function clearMovePoseData(
	rig: Manifest['rig'],
	skeletons: Record<string, Skeleton>,
	anim: string,
	dirs?: readonly DirectionName[]
): void {
	const changed = new Set(affectedMoveDirections(rig, dirs));
	for (const key of Object.keys(skeletons)) {
		const [a, d] = key.split('/');
		if (a === anim && changed.has(d as DirectionName)) delete skeletons[key];
	}
	for (const track of Object.values(rig.anchors ?? {}))
		if (track?.[anim]) {
			for (const d of changed) delete track[anim]![d];
			if (!Object.keys(track[anim]!).length) delete track[anim];
		}
}

/** Optimistic generation input version: excludes outfits/materials, includes same-body rig setup/reference changes. The body
 * hash is left out: only the first-open garment-region split (saveSplit) changes it on a saved rig, and that split keeps every
 * frame a move publishes into the re-read record. Counting it failed every move started before the character first opened
 * (Add idle + walk from the creator) with a false "changed in another tab" (2026-11-07 live test). */
export const moveRigVersion = (record: Pick<StoredProject, 'manifest' | 'character'>): string =>
	rigArtworkVersion(
		{ ...record.manifest.rig, baseHash: '' as Sha256 },
		record.character?.id || undefined
	);
