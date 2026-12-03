import { hidesOf } from '../compose/compose.ts';
import { itemVariantVersionInput } from '../items/variations.ts';
import { LocalizedError } from '../message.ts';
import { clipKeypoints } from '../items/items.ts';
import { ANCHORS, type AnchorId, type DirectionName } from '../rig/rig.ts';
import { reviewedSeatPoint } from '../rig/riderSeat.ts';
import { withoutCharacters } from '../store/db.ts';
import type { CellKey } from '../store/manifest.ts';
import type { StoredProject } from '../store/project.ts';
import type { planBodyEdit, BodyEditPlan } from './body-edit.ts';
import { bodyGuideImpact } from './body-fit-record.ts';

type BodyTarget = Parameters<typeof planBodyEdit>[1];

export interface InvalidatedBodyGuide {
	readonly key: CellKey;
	/** Displayed cell whose effective stored skeleton is invalid, even if none is currently saved. */
	readonly skeleton: boolean;
	/** Address of the historical pose input that must stop serving as a guide for this displayed cell. */
	readonly poseSource?: CellKey;
	/** Effective anchors and their actual stored addresses, including a mirrored hip fallback. */
	readonly anchors: ReadonlyArray<{ anchor: AnchorId; source: CellKey }>;
	readonly reviewedSeat: boolean;
}

export interface BodySaveChange {
	readonly before: StoredProject;
	readonly after: StoredProject;
	readonly blobs: ReadonlyMap<string, Blob>;
}

export function assertFrameEditPreservesShopDrafts(before: StoredProject, after: StoredProject) {
	const slots = new Set(
		Object.values(before.itemVariations ?? {}).map(({ plan }) => plan.spec.slot)
	);
	if (
		[...slots].some(
			(slot) => itemVariantVersionInput(before, slot) !== itemVariantVersionInput(after, slot)
		)
	)
		throw new LocalizedError(
			'Keep or dismiss this character’s item drafts before replacing body frames.',
			'fixFrames.errors.resolveDrafts'
		);
}

export function retainedWork(record: StoredProject, records: unknown[]) {
	const ids = new Set([record.id]);
	return (
		Object.keys(record.moveReviews ?? {}).length > 0 ||
		Object.keys(record.stateGenerations ?? {}).length > 0 ||
		Object.keys(record.appearanceEdits ?? {}).length > 0 ||
		records.some((entry) => withoutCharacters(entry, ids))
	);
}

export function guideInputs(
	record: StoredProject,
	{ clip, direction, cell }: BodyTarget,
	plan: BodyEditPlan
) {
	const { rig } = record.manifest;
	const move = rig.animations.find(({ id }) => id === clip);
	return plan.impact.map((frame) => {
		const { facing, poseFacing, rasterChanged, poseSource } = bodyGuideImpact(
			move,
			frame,
			direction
		);
		const pose = poseSource ? move?.sources?.[poseFacing] : undefined;
		const anchors = ANCHORS.flatMap((anchor) => {
			const rows = rig.anchors?.[anchor]?.[clip];
			const own = rows?.[facing]?.[cell];
			const source = !own && anchor === 'hip' ? (frame.mirrorOf ?? facing) : facing;
			const point = rows?.[source]?.[cell];
			if (!point || (!rasterChanged && source === facing)) return [];
			return [{ anchor, source, point }];
		});
		return {
			key: frame.key,
			facing,
			poseSource,
			skeleton: poseSource ? record.skeletons?.[frame.key] : undefined,
			pose: poseSource
				? {
						facing: poseFacing,
						route: pose?.route,
						reference: pose?.reference,
						referenceKeypoints: pose?.referenceKeypoints,
						requested: pose?.keypoints?.[cell],
						measured: pose?.measured?.[cell],
						requestAvailable: !!clipKeypoints(rig, clip, poseFacing)
					}
				: undefined,
			anchors,
			seat:
				rasterChanged && cell === 0 ? reviewedSeatPoint(record.manifest, move, facing) : undefined
		};
	});
}

export function reviewedArtwork(
	record: StoredProject,
	{ clip, cell }: BodyTarget,
	plan: BodyEditPlan
) {
	const { manifest } = record;
	const body = manifest.items.find(({ id }) => id === plan.itemId);
	const gear = new Set(plan.impact.flatMap(({ fitting }) => fitting.map(({ itemId }) => itemId)));
	return {
		body: {
			regions: body?.regions,
			cuts: plan.writes.map(({ key }) => {
				const [, facing] = key.split('/') as [string, DirectionName];
				return body?.baseCut?.[clip]?.[facing]?.[cell] ?? null;
			})
		},
		gear: manifest.items
			.filter(({ id }) => gear.has(id))
			.toSorted((a, b) => a.id.localeCompare(b.id))
			.map((item) => {
				const slot = manifest.slots.find(({ id }) => id === item.slot);
				return {
					id: item.id,
					slot: item.slot,
					mirror: item.mirror,
					hides: hidesOf(manifest, item),
					tucks: slot?.clips,
					anchor: slot?.anchor,
					z: slot?.z,
					bgZ: slot?.bgZ,
					zOverrides: slot?.zOverrides,
					layers: item.layers.map(({ id, role, z }) => ({ id, role, z }))
				};
			})
	};
}

export function invalidateGuides(
	next: StoredProject,
	{ clip, cell }: BodyTarget,
	inputs: ReturnType<typeof guideInputs>
): InvalidatedBodyGuide[] {
	const move = next.manifest.rig.animations.find(({ id }) => id === clip)!;
	return inputs
		.map<InvalidatedBodyGuide>(({ key, facing, poseSource, skeleton, anchors, seat }) => {
			if (skeleton) delete next.skeletons![key];
			for (const { anchor, source } of anchors) {
				// Leave the other indices in place. Splicing would attach their anchors to different artwork.
				const row = next.manifest.rig.anchors![anchor]![clip][source]!;
				delete row[cell];
			}
			if (seat) delete move.seatPoints![facing];
			return {
				key,
				skeleton: !!poseSource,
				poseSource,
				anchors: anchors.map(({ anchor, source }) => ({
					anchor,
					source: `${clip}/${source}/${cell}`
				})),
				reviewedSeat: !!seat
			};
		})
		.filter(
			({ skeleton, anchors, reviewedSeat }) => skeleton || anchors.length > 0 || reviewedSeat
		);
}
