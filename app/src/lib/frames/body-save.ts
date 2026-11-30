import { hidesOf } from '../compose/compose.ts';
import { stableStringify } from '../image/hash.ts';
import type { Img } from '../image/png.ts';
import { clipKeypoints } from '../items/items.ts';
import { ANCHORS, type AnchorId, type DirectionName } from '../rig/rig.ts';
import { reviewedSeatPoint } from '../rig/riderSeat.ts';
import {
	editIdleCharacter,
	get,
	IdleCharacterWorkError,
	withoutCharacters,
	type CharacterCheckpoint
} from '../store/db.ts';
import { supportedFormat, type CellKey, type Project } from '../store/manifest.ts';
import { pngBlobs, rememberDecoded, type StoredProject } from '../store/project.ts';
import { planBodyEdit, type BodyEditPlan } from './body-edit.ts';
import { applyBodyEdit, type UnresolvedBodyFitting } from './body-revision.ts';
import { holds, replayable } from './history.ts';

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

export type BodySaveResult =
	| {
			readonly status: 'applied';
			readonly revisionId: string;
			readonly change: BodySaveChange;
			readonly invalidatedGuides: readonly InvalidatedBodyGuide[];
			readonly unresolvedFitting: readonly UnresolvedBodyFitting[];
	  }
	| { readonly status: 'already-applied'; readonly revisionId: string }
	| { readonly status: 'active-work' | 'stale-binding' }
	| { readonly status: 'conflict'; readonly cause?: unknown };

type BodySavePreparation =
	| { readonly status: 'ready'; readonly publish: () => Promise<BodySaveResult> }
	| { readonly status: 'unchanged' | 'empty-body' };

function retainedWork(record: StoredProject, records: unknown[]) {
	const ids = new Set([record.id]);
	return (
		Object.keys(record.moveReviews ?? {}).length > 0 ||
		Object.keys(record.stateGenerations ?? {}).length > 0 ||
		Object.keys(record.appearanceEdits ?? {}).length > 0 ||
		records.some((entry) => withoutCharacters(entry, ids))
	);
}

function guideInputs(
	record: StoredProject,
	{ clip, direction, cell }: BodyTarget,
	plan: BodyEditPlan
) {
	const { rig } = record.manifest;
	const move = rig.animations.find(({ id }) => id === clip);
	return plan.impact.map((frame) => {
		const [, facing] = frame.key.split('/') as [string, DirectionName];
		const rasterChanged = frame.before !== frame.after;
		const poseFacing = move?.sources?.[facing] ? facing : (frame.mirrorOf ?? facing);
		const affectsPose = rasterChanged || poseFacing === direction;
		const pose = affectsPose ? move?.sources?.[poseFacing] : undefined;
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
			affectsPose,
			skeleton: affectsPose ? record.skeletons?.[frame.key] : undefined,
			pose: affectsPose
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

function reviewedArtwork(record: StoredProject, { clip, cell }: BodyTarget, plan: BodyEditPlan) {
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

function invalidateGuides(
	next: StoredProject,
	{ clip, cell }: BodyTarget,
	inputs: ReturnType<typeof guideInputs>
): InvalidatedBodyGuide[] {
	const move = next.manifest.rig.animations.find(({ id }) => id === clip)!;
	return inputs
		.map<InvalidatedBodyGuide>(({ key, facing, affectsPose, skeleton, pose, anchors, seat }) => {
			if (skeleton) delete next.skeletons![key];
			for (const { anchor, source } of anchors) {
				// Leave the other indices in place. Splicing would attach their anchors to different artwork.
				const row = next.manifest.rig.anchors![anchor]![clip][source]!;
				delete row[cell];
			}
			if (seat) delete move.seatPoints![facing];
			return {
				key,
				skeleton: affectsPose,
				poseSource: pose && `${clip}/${pose.facing}/${cell}`,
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

function hasReceipt(
	live: StoredProject,
	target: BodyTarget,
	plan: BodyEditPlan,
	revisionId: string
) {
	const item = live.manifest.items.find(({ id }) => id === plan.itemId);
	const entries = item?.frameEdits?.filter(({ id }) => id === revisionId) ?? [];
	const [entry] = entries;
	if (!entries.length) return undefined;
	return (
		!!item &&
		entries.length === 1 &&
		replayable(entry) &&
		entry.anim === target.clip &&
		entry.frames.length === plan.writes.length &&
		plan.writes.every(({ key, layerId, before, after }) => {
			const frame = entry.frames.find(({ dir, cell }) => key === `${entry.anim}/${dir}/${cell}`);
			const layer = frame?.layers[0];
			return (
				frame &&
				frame.layers.length === 1 &&
				layer?.id === layerId &&
				layer.before === before &&
				layer.after === after &&
				holds(live.manifest, item, entry.anim, frame)
			);
		})
	);
}

/** Prepare a local edit against the opened project and its native images. Use a fresh revision ID
 * for each proposal, including its checkpoint, and retry an uncertain save with the same preparation.
 * Guide addresses describe the effects of this commit. Consumers that fall back to historical
 * ClipSource tracks need a durable, image-bound availability check before this route is exposed.
 */
export async function prepareBodySave(
	baseline: StoredProject,
	images: Project['images'],
	target: BodyTarget,
	before: Img,
	after: Img,
	revisionId: string,
	checkpoint?: CharacterCheckpoint
): Promise<BodySavePreparation> {
	const { id } = baseline;
	if (!id.startsWith('rig-')) throw new Error('Expected an editable saved character.');
	if (!revisionId || revisionId.length > 100) throw new Error('Expected a body edit revision ID.');
	const address = { ...target };
	const plan = await planBodyEdit({ manifest: baseline.manifest, images }, address, before, after);
	if (!plan) return { status: 'unchanged' };
	if (plan.emptyBody) return { status: 'empty-body' };

	const reviewedGuides = stableStringify(guideInputs(baseline, address, plan));
	const reviewedGear = stableStringify(reviewedArtwork(baseline, address, plan));
	const blobs = await pngBlobs(plan.images);

	return {
		status: 'ready',
		async publish() {
			// Hashing and native image encoding cannot run in an IndexedDB callback. Restage over
			// concurrent writes, then use a synchronous compare-and-swap under the work guard.
			for (let attempt = 0; attempt < 3; attempt++) {
				const current = await get<StoredProject>('projects', id);
				if (!current || !supportedFormat(current.manifest?.format))
					return { status: 'stale-binding' };
				const version = stableStringify(current);
				const receipt = hasReceipt(current, address, plan, revisionId);
				let result: BodySaveResult;
				let next: StoredProject | undefined;
				if (receipt !== undefined) {
					// Frame history alone cannot confirm the state of an opaque side checkpoint.
					result =
						receipt && !checkpoint
							? { status: 'already-applied', revisionId }
							: { status: 'conflict' };
				} else {
					const guides = guideInputs(current, address, plan);
					if (
						stableStringify(guides) !== reviewedGuides ||
						stableStringify(reviewedArtwork(current, address, plan)) !== reviewedGear
					)
						return { status: 'conflict' };
					// Reviewed hashes name immutable images. The fresh plan checks each selected reference.
					let revision;
					try {
						revision = await applyBodyEdit(
							{ manifest: current.manifest, images },
							plan,
							revisionId,
							current.bodyFitting
						);
					} catch (cause) {
						return { status: 'conflict', cause };
					}
					next = structuredClone({
						...current,
						manifest: revision.manifest,
						bodyFitting: revision.bodyFitting,
						savedAt: new Date().toISOString()
					});
					const invalidatedGuides = invalidateGuides(next, address, guides);
					result = {
						status: 'applied',
						revisionId,
						change: { before: current, after: next, blobs },
						invalidatedGuides,
						unresolvedFitting: revision.unresolvedFitting
					};
				}

				let raced = false;
				try {
					await editIdleCharacter(
						id,
						'calibrate',
						(projects, records) => {
							const live = records.find((record) => record?.id === id) as StoredProject | undefined;
							if (!live || !supportedFormat(live.manifest?.format)) {
								result = { status: 'stale-binding' };
								return false;
							}
							if (stableStringify(live) !== version) {
								raced = true;
								return false;
							}
							if (!next) return false;
							if (retainedWork(live, records)) {
								result = { status: 'active-work' };
								return false;
							}
							projects.put(next, id);
						},
						blobs,
						false,
						checkpoint
					);
				} catch (error) {
					if (error instanceof IdleCharacterWorkError) return { status: 'active-work' };
					throw error;
				}
				if (raced) continue;
				if (result.status === 'applied')
					for (const [hash, image] of plan.images) rememberDecoded(hash, image);
				return result;
			}
			return { status: 'conflict' };
		}
	};
}
