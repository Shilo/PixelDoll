import { hidesOf, layerFrame } from '../compose/compose.ts';
import { withoutDamagedStow } from '../compose/stow.ts';
import { sha256, stableStringify } from '../image/hash.ts';
import { LocalizedError } from '../message.ts';
import type { Img } from '../image/png.ts';
import { recheckStow } from '../items/stow-generate.ts';
import { carryTryOnLooks } from '../items/variations.ts';
import {
	baseHashOf,
	cellHash,
	rigArtworkVersion,
	storedCellHashes,
	type DirectionName,
	type Sha256
} from '../rig/rig.ts';
import { validateBodyFitting } from '../store/body-fitting-archive.ts';
import * as db from '../store/db.ts';
import { itemArtLayers } from '../store/artwork.ts';
import { itemContent } from '../store/identity.ts';
import { supportedFormat, type Item, type ItemFrameEdit, type Project } from '../store/manifest.ts';
import {
	pngBlobs,
	readStoredImage,
	rememberDecoded,
	type StoredProject
} from '../store/project.ts';
import { planBodyEdit } from './body-edit.ts';
import { bodyEditorFrame } from './body-editor.ts';
import { rebindCarriedArtwork, unresolvedFittingScopes } from './body-fit-record.ts';
import { applyBodyEdit, type UnresolvedBodyFitting } from './body-revision.ts';
import {
	guideInputs,
	invalidateGuides,
	retainedWork,
	reviewedArtwork,
	type BodySaveChange,
	type InvalidatedBodyGuide
} from './body-save.ts';
import { equipmentFrame, planEquipmentFrame, withCarriedEditorArtwork } from './editor.ts';
import { applyPlan, type FramesPlan } from './fix.ts';
import { artLayer, holds, replayable } from './history.ts';

export interface UnifiedRasterEdit {
	itemId: string;
	clip: string;
	/** Facing that owns the native pixels, including separately saved equipment. */
	facing: DirectionName;
	cell: number;
	pieces: ReadonlyMap<string, Img>;
}

export interface UnifiedFrameCheckpoint extends db.CharacterCheckpoint {
	/** Find the exact ownership and acceptance receipt among the records in the guarded transaction. */
	readonly isApplied?: (records: readonly unknown[]) => boolean;
}

export type UnifiedFrameTransform = (live: StoredProject, staged: StoredProject) => void;

export type UnifiedFrameSaveResult =
	| {
			status: 'applied';
			revisionId: string;
			change: BodySaveChange;
			images: ReadonlyMap<Sha256, Img>;
			invalidatedGuides: readonly InvalidatedBodyGuide[];
			unresolvedFitting: readonly UnresolvedBodyFitting[];
	  }
	| { status: 'already-applied'; revisionId: string }
	| { status: 'unchanged' | 'empty-body' | 'active-work' | 'stale-binding' }
	| { status: 'conflict'; cause?: unknown };

function editableEquipment(
	record: StoredProject,
	images: Project['images'],
	edit: UnifiedRasterEdit
) {
	const { manifest, bodyFitting } = record;
	const separate = !!manifest.rig.directions.find(({ id }) => id === edit.facing)?.mirrorOf;
	return equipmentFrame(
		withCarriedEditorArtwork({ manifest, images }, bodyFitting),
		edit,
		separate
	);
}

function equipmentBinding(
	record: StoredProject,
	edit: UnifiedRasterEdit,
	source: ReturnType<typeof equipmentFrame>['source']
) {
	const { manifest, bodyFitting } = record;
	const { rig } = manifest;
	const item = manifest.items.find(({ id }) => id === edit.itemId)!;
	const body = manifest.items.find(({ id }) => id === rig.baseItem);
	const directions = rig.directions.filter(
		({ id, mirrorOf }) => id === source.id || mirrorOf === source.id
	);
	const clip = rig.animations.find(({ id }) => id === edit.clip)!;
	const slot = manifest.slots.find(({ id }) => id === item.slot);
	const {
		layers,
		frameEdits: _history,
		coverage,
		baseCut,
		...content
	} = itemContent(withoutDamagedStow(item));
	const cells = (item: typeof body) =>
		item?.layers.map((layer) => ({
			id: layer.id,
			frame: layerFrame(rig, layer),
			cells: directions.map(({ id }) => {
				const row = layer.cells?.[edit.clip]?.[id];
				return {
					present: !!row,
					hash: row?.[edit.cell],
					independent: layer.independentMirrors?.[`${edit.clip}/${id}/${edit.cell}`]
				};
			})
		}));
	return stableStringify({
		content,
		layers: layers.map(({ cells: _cells, independentMirrors: _ownership, ...layer }) => layer),
		rig: { baseItem: rig.baseItem, cell: rig.cell, pivot: rig.pivot, view: rig.view },
		directions: directions.map(({ id, mirrorOf }) => ({ id, mirrorOf })),
		clip: { cells: clip.cells, kind: clip.kind },
		slot,
		hides: hidesOf(manifest, item),
		gear: cells(item),
		body: cells(body),
		coverage: directions.map(({ id }) => ({
			key: id,
			covered: coverage?.includes(`${edit.clip}/${id}/${edit.cell}`)
		})),
		cuts: directions.map(({ id }) => baseCut?.[edit.clip]?.[id]?.[edit.cell] ?? null),
		fitting: bodyFitting?.carried.find(({ itemId }) => itemId === item.id)
	});
}

async function verifyEquipmentSources(
	manifest: Project['manifest'],
	images: Project['images'],
	edit: UnifiedRasterEdit,
	frame: ReturnType<typeof equipmentFrame>
) {
	for (const layer of itemArtLayers(frame.item)) {
		const size = layerFrame(manifest.rig, layer);
		for (const { id, mirrorOf } of manifest.rig.directions) {
			if (id !== frame.source.id && mirrorOf !== frame.source.id) continue;
			const row = layer.cells?.[edit.clip]?.[id];
			if (!row) continue;
			const hash = row[edit.cell];
			if (hash === null) continue;
			const image = hash && images.get(hash);
			if (
				!image ||
				image.w !== size.w ||
				image.h !== size.h ||
				image.data.length !== size.w * size.h * 4 ||
				(await cellHash(image)) !== hash
			)
				throw new Error('The equipment source pixels do not match their stored binding.');
		}
	}
}

interface EquipmentPlan {
	plan: FramesPlan;
	revision: string;
}

interface BodyPlan {
	target: Parameters<typeof planBodyEdit>[1];
	plan: NonNullable<Awaited<ReturnType<typeof planBodyEdit>>>;
	revision: string;
	guides: string;
	artwork: string;
}

function bodyGuideBinding(
	record: StoredProject,
	{ target, plan }: Pick<BodyPlan, 'target' | 'plan'>
) {
	const guides = guideInputs(record, target, plan);
	const move = record.manifest.rig.animations.find(({ id }) => id === target.clip);
	return stableStringify({
		guides,
		jointHeads: guides.map(({ facing, poseSource }) => ({
			facing,
			head: poseSource ? move?.jointObservations?.[facing]?.[target.cell] : undefined
		}))
	});
}

interface HistoryReceipt {
	itemId: string;
	entry: ItemFrameEdit;
	independentMirrors?: FramesPlan['independentMirrors'];
}

function historyReceipt(
	record: StoredProject,
	namespace: string,
	expected: HistoryReceipt[]
): boolean | undefined {
	const pending = new Map(expected.map((row) => [row.entry.id, row]));
	let found = false;
	for (const item of record.manifest.items)
		for (const entry of item.frameEdits ?? []) {
			if (typeof entry?.id !== 'string' || !entry.id.startsWith(namespace)) continue;
			found = true;
			const receipt = pending.get(entry.id);
			if (
				!receipt ||
				receipt.itemId !== item.id ||
				!replayable(entry) ||
				!entry.frames.every((frame) => holds(record.manifest, item, entry.anim, frame)) ||
				receipt.independentMirrors?.some(({ id, key, hash }) => {
					const [, facing, cell] = key.split('/');
					const layer = artLayer(item, id);
					return (
						layer?.independentMirrors?.[key] !== hash ||
						layer?.cells?.[entry.anim]?.[facing as DirectionName]?.[Number(cell)] !== hash
					);
				}) ||
				stableStringify(entry) !== stableStringify(receipt.entry)
			)
				return false;
			pending.delete(entry.id);
		}
	return found ? pending.size === 0 : undefined;
}

/** Older seed artwork can have an identity that was not calculated from all current native cells.
 * Normalize before the first raster revision so replay recovers the same pre-edit equipment binding.
 */
async function canonicalizeBody(next: StoredProject) {
	const { rig, items } = next.manifest;
	const body = items.find(({ id }) => id === rig.baseItem)!;
	const layer = body.layers.find(({ id }) => id === 'main')!;
	const hash = await baseHashOf(rig, storedCellHashes(rig, layer.cells));
	if (hash === rig.baseHash) return;
	if (
		next.bodyFitting ||
		body.frameEdits?.length ||
		items.some((item) => item !== body && item.baseHash === hash)
	)
		throw new Error(
			'The saved body identity cannot be normalized without changing fitting history.'
		);
	for (const item of items)
		if (item === body || item.baseHash === rig.baseHash) item.baseHash = hash;
	rig.baseHash = hash;
}

function stageEquipment(
	next: StoredProject,
	images: Project['images'],
	equipment: readonly EquipmentPlan[]
) {
	const before = next.manifest;
	const manifest = { ...before, items: [...before.items] };
	for (const { plan, revision } of equipment) {
		const index = manifest.items.findIndex(({ id }) => id === plan.itemId);
		manifest.items[index] = applyPlan({ manifest, images }, plan, revision);
		const stowed = plan.changed.filter(({ layers }) => layers.some(({ id }) => id === 'stow'));
		if (stowed.length)
			manifest.items[index] = recheckedStow(
				{ manifest, images },
				manifest.items[index],
				stowed.map(({ dir }) => dir)
			);
	}
	next.manifest = manifest;
	if (next.bodyFitting) {
		const prior = next.bodyFitting;
		next.bodyFitting = rebindCarriedArtwork(
			before,
			manifest,
			prior,
			new Set(equipment.map(({ plan }) => plan.itemId))
		);
		return prior !== next.bodyFitting;
	}
	return false;
}

/** `item` with the free checks of its edited stowed facings `dirs` run again on the saved pixels, so a fixed facing loses
 *  its flags and a broken one gains them. */
function recheckedStow(project: Project, item: Item, dirs: readonly DirectionName[]): Item {
	if (!item.stow) return item;
	const { checks: prior, ...stow } = item.stow,
		checks = { ...prior };
	for (const dir of new Set(dirs)) {
		const found = recheckStow(project, item.id, dir);
		if (found?.length) checks[dir] = found;
		else delete checks[dir];
	}
	return { ...item, stow: { ...stow, ...(Object.keys(checks).length ? { checks } : {}) } };
}

async function verifyReplay(next: StoredProject, images: Project['images']) {
	const body = next.manifest.items.find(({ id }) => id === next.manifest.rig.baseItem)!;
	for (const { frames } of body.frameEdits ?? [])
		for (const { layers } of frames)
			for (const { before, after } of layers)
				for (const hash of [before, after])
					if (hash && !images.has(hash)) images.set(hash, await readStoredImage(hash));
	if (!(await validateBodyFitting(next.bodyFitting, { manifest: next.manifest, images })))
		throw new LocalizedError(
			'This character’s equipment fitting record could not be checked, so nothing was saved. Your draft is still available.',
			'imageEditor.unified.fittingUnchecked'
		);
}

async function stageBody(
	next: StoredProject,
	images: Project['images'],
	body: readonly BodyPlan[],
	added: Map<Sha256, Img>
) {
	if (!body.length) return [];
	await canonicalizeBody(next);
	const invalidatedGuides: InvalidatedBodyGuide[] = [];
	for (const { target, plan, revision, guides: reviewedGuides, artwork } of body) {
		const guides = guideInputs(next, target, plan);
		if (
			bodyGuideBinding(next, { target, plan }) !== reviewedGuides ||
			stableStringify(reviewedArtwork(next, target, plan)) !== artwork
		)
			throw new Error('The body guide or wardrobe changed at an edited cell.');
		const result = await applyBodyEdit(
			{ manifest: next.manifest, images },
			plan,
			revision,
			next.bodyFitting
		);
		// Guard against reviving a historical fit when the edit recreates those body bytes.
		const carried = new Set(result.bodyFitting.carried.map(({ itemId }) => itemId));
		if (
			result.manifest.items.some(
				(item) =>
					item.id !== result.manifest.rig.baseItem &&
					item.status === 'accepted' &&
					!item.variantOf &&
					item.baseHash === result.manifest.rig.baseHash &&
					!carried.has(item.id)
			)
		)
			throw new Error('This body edit would revive a historical equipment fit.');
		next.manifest = result.manifest;
		next.bodyFitting = result.bodyFitting;
		invalidatedGuides.push(...invalidateGuides(next, target, guides));
		for (const [hash, image] of result.images) {
			images.set(hash, image);
			added.set(hash, image);
		}
	}

	return invalidatedGuides;
}

function fittingImpact(
	next: StoredProject,
	body: readonly BodyPlan[],
	equipment: readonly EquipmentPlan[]
) {
	const { manifest, bodyFitting } = next;
	if (!bodyFitting) return [];
	const affected = new Set(body.flatMap(({ plan }) => plan.impact.map(({ key }) => key)));
	const editedGear = new Set(equipment.map(({ plan }) => plan.itemId));
	return manifest.items.flatMap((item) =>
		unresolvedFittingScopes(manifest, bodyFitting, item)
			.filter(({ key }) => affected.has(key) || editedGear.has(item.id))
			.map(({ key, beforeBody, afterBody }) => ({
				itemId: item.id,
				key,
				beforeBody,
				afterBody,
				priorFit: 'review' as const
			}))
	);
}

/** Publish one captured revision. Use a fresh ID for each captured proposal, including its checkpoint
 * and transform. Async staging works from an exact project snapshot; only the guarded transaction
 * can apply the transform, consume the owned draft, and publish its matching records and images.
 * Session artwork fixes equipment mirror ownership as the publication baseline advances.
 */
export async function publishUnifiedFrameEdit(
	baseline: StoredProject,
	images: Project['images'],
	edits: readonly UnifiedRasterEdit[],
	revisionId: string,
	checkpoint?: UnifiedFrameCheckpoint,
	transform?: UnifiedFrameTransform,
	sessionArtwork?: Project
): Promise<UnifiedFrameSaveResult> {
	const { id } = baseline;
	if (!id.startsWith('rig-') || !supportedFormat(baseline.manifest?.format))
		return { status: 'stale-binding' };
	if (!revisionId || revisionId.length > 100) throw new Error('Expected a frame edit revision ID.');

	const equipment: EquipmentPlan[] = [];
	const equipmentInputs: { edit: UnifiedRasterEdit; binding: string }[] = [];
	const body: BodyPlan[] = [];
	const expected: HistoryReceipt[] = [];
	const added = new Map<Sha256, Img>();
	const captured = edits.map((edit) => ({
		...edit,
		pieces: new Map(
			[...edit.pieces].map(([key, image]) => [key, { ...image, data: image.data.slice() }])
		)
	}));
	const address = ({ itemId, clip, facing, cell }: UnifiedRasterEdit) =>
		JSON.stringify([itemId, clip, facing, cell]);
	captured.sort((a, b) => {
		const left = address(a);
		const right = address(b);
		return left < right ? -1 : left > right ? 1 : 0;
	});
	const namespace = `unified-${await sha256(revisionId)}/`;
	let part = 0;

	try {
		if (new Set(captured.map(address)).size !== captured.length)
			throw new Error('A native source cell can only be supplied once.');
		const grouped = new Map<string, FramesPlan>();
		for (const edit of captured) {
			if (edit.itemId === baseline.manifest.rig.baseItem) continue;
			const frame = editableEquipment(baseline, images, edit);
			await verifyEquipmentSources(baseline.manifest, images, edit, frame);
			const plan = await planEquipmentFrame(
				{ manifest: baseline.manifest, images },
				frame,
				edit.pieces,
				sessionArtwork
			);
			if (!plan.changed.length) continue;
			equipmentInputs.push({ edit, binding: equipmentBinding(baseline, edit, frame.source) });
			const key = JSON.stringify([plan.itemId, plan.anim]);
			const group = grouped.get(key);
			if (group) {
				group.changed.push(...plan.changed);
				if (plan.independentMirrors?.length)
					(group.independentMirrors ??= []).push(...plan.independentMirrors);
				for (const [hash, image] of plan.images) group.images.set(hash, image);
			} else grouped.set(key, plan);
			for (const [hash, image] of plan.images) added.set(hash, image);
		}
		for (const plan of grouped.values()) {
			const frames = new Map<string, FramesPlan['changed'][number]>();
			// A linked piece and a separately edited piece can land in the same stored frame.
			for (const change of plan.changed) {
				const key = `${change.dir}/${change.cell}`;
				const prior = frames.get(key);
				if (!prior) {
					frames.set(key, change);
					continue;
				}
				if (change.layers.some(({ id }) => prior.layers.some((layer) => layer.id === id)))
					throw new Error('A native equipment layer can only be saved once per frame.');
				prior.layers.push(...change.layers);
			}
			plan.changed = [...frames.values()];
			equipment.push({ plan, revision: namespace + part++ });
		}

		const reviewed = structuredClone(baseline);
		const reviewedImages = new Map(images);
		for (const [hash, image] of added) reviewedImages.set(hash, image);
		const rebound = stageEquipment(reviewed, reviewedImages, equipment);
		if (captured.some(({ itemId }) => itemId === baseline.manifest.rig.baseItem))
			await canonicalizeBody(reviewed);
		for (const edit of captured) {
			if (edit.itemId !== baseline.manifest.rig.baseItem) continue;
			const project = { manifest: reviewed.manifest, images: reviewedImages };
			const frame = bodyEditorFrame(project, edit);
			const source = frame?.parts[0];
			const pixels = source && edit.pieces.get(source.id);
			if (!source || edit.pieces.size !== 1 || !pixels)
				throw new Error('Expected all native pieces of a drawn body source cell.');
			const target = { clip: edit.clip, direction: edit.facing, cell: edit.cell };
			const plan = await planBodyEdit(project, target, source.image, pixels);
			if (plan?.emptyBody) return { status: 'empty-body' };
			if (!plan) continue;
			body.push({
				target,
				plan,
				revision: namespace + part++,
				guides: bodyGuideBinding(reviewed, { target, plan }),
				artwork: stableStringify(reviewedArtwork(reviewed, target, plan))
			});
		}

		if (!equipment.length && !body.length && !transform) return { status: 'unchanged' };
		const reviewedAdded = new Map(added);
		await stageBody(reviewed, reviewedImages, body, reviewedAdded);
		const priorBody = baseline.manifest.items.find(
			({ id }) => id === baseline.manifest.rig.baseItem
		);
		const legacyHistory = body.length && !baseline.bodyFitting && priorBody?.frameEdits?.length;
		if (rebound || legacyHistory || (body.length && baseline.bodyFitting?.appends?.length))
			await verifyReplay(reviewed, reviewedImages);
		for (const item of reviewed.manifest.items)
			for (const entry of item.frameEdits ?? [])
				if (entry.id.startsWith(namespace))
					expected.push({
						itemId: item.id,
						entry,
						independentMirrors: equipment
							.find(({ revision }) => revision === entry.id)
							?.plan.independentMirrors?.filter(
								({ id, key, hash }) => artLayer(item, id)?.independentMirrors?.[key] === hash
							)
					});
		for (const [hash, image] of reviewedAdded) added.set(hash, image);
	} catch (cause) {
		return { status: 'conflict', cause };
	}

	const blobs = await pngBlobs(added);
	const originals = new Set(
		expected.flatMap(({ entry }) =>
			entry.frames.flatMap(({ layers }) =>
				layers.flatMap(({ before }) => (before && !added.has(before) ? [before.slice(7)] : []))
			)
		)
	);
	for (let attempt = 0; attempt < 3; attempt++) {
		const current = await db.get<StoredProject>('projects', id);
		if (!current || !supportedFormat(current.manifest?.format)) return { status: 'stale-binding' };
		const version = stableStringify(current);
		const receipt = historyReceipt(current, namespace, expected);
		let staged: StoredProject | undefined;
		let result: UnifiedFrameSaveResult = { status: 'conflict' };
		const landed = checkpoint?.isApplied?.([await db.get('projects', checkpoint.key)]) ?? false;
		if (receipt === undefined && !landed) {
			try {
				staged = structuredClone(current);
				const currentImages = new Map(images);
				for (const { edit, binding } of equipmentInputs) {
					const frame = editableEquipment(current, currentImages, edit);
					if (equipmentBinding(current, edit, frame.source) !== binding)
						throw new Error('The equipment binding changed at an edited cell.');
				}
				// Use only the added equipment pixels while planning each body revision.
				for (const { plan } of equipment)
					for (const [hash, image] of plan.images) currentImages.set(hash, image);
				const rebound = stageEquipment(staged, currentImages, equipment);
				const invalidatedGuides = await stageBody(staged, currentImages, body, new Map());
				const previousBody = current.manifest.items.find(
					({ id }) => id === current.manifest.rig.baseItem
				);
				if (
					rebound ||
					(body.length &&
						(current.bodyFitting?.appends?.length ||
							(!current.bodyFitting && previousBody?.frameEdits?.length)))
				)
					await verifyReplay(staged, currentImages);
				if (
					body.length &&
					staged.moveRecovery &&
					staged.moveRecovery.bodyRigVersion ===
						rigArtworkVersion(current.manifest.rig, current.character)
				)
					staged.moveRecovery.bodyRigVersion = rigArtworkVersion(
						staged.manifest.rig,
						staged.character
					);
				if (expected.length && historyReceipt(staged, namespace, expected) !== true)
					throw new Error('The staged frame history no longer matches the captured revision.');
				result = {
					status: 'applied',
					revisionId,
					change: { before: current, after: staged, blobs },
					images: added,
					invalidatedGuides,
					unresolvedFitting: fittingImpact(staged, body, equipment)
				};
				// The write below requires this same record, so what is staged here cannot miss a concurrent change.
				transform?.(current, staged);
				await carryTryOnLooks(current, staged);
			} catch (cause) {
				staged = undefined;
				result = { status: 'conflict', cause };
			}
		}

		let raced = false;
		try {
			await db.editIdleCharacter(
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
					const acknowledged = checkpoint?.isApplied?.(records);
					if (receipt !== undefined || acknowledged) {
						if (
							(receipt === true || (!expected.length && receipt === undefined)) &&
							(checkpoint ? acknowledged : !transform)
						)
							result = { status: 'already-applied', revisionId };
						else result = { status: 'conflict' };
						return false;
					}
					if (!staged) return false;
					if (retainedWork(live, records)) {
						result = { status: 'active-work' };
						return false;
					}

					if (stableStringify(staged) === version) {
						result = { status: 'unchanged' };
						return false;
					}
					staged.savedAt = new Date().toISOString();
					projects.put(staged, id);
				},
				blobs,
				false,
				checkpoint,
				{
					keys: originals,
					missing: () => new Error('The original frame artwork disappeared before saving.')
				}
			);
		} catch (cause) {
			return cause instanceof db.IdleCharacterWorkError
				? { status: 'active-work' }
				: { status: 'conflict', cause };
		}
		if (raced) continue;
		if (result.status === 'applied')
			for (const [hash, image] of added) rememberDecoded(hash, image);
		return result;
	}
	return { status: 'conflict' };
}
