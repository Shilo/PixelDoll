import { cellImg, layerFrame } from '../compose/compose.ts';
import { hasCells } from '../dress/dress.ts';
import { replayable } from '../frames/history.ts';
import type { Img } from '../image/png.ts';
import { translate } from '../items/items.ts';
import { retainItemQa } from '../items/qa-summary.ts';
import { itemAnimationSlot, retainSlotDirections } from '../items/slots.ts';
import { LocalizedError } from '../message.ts';
import type { Item, Manifest, Project } from '../store/manifest.ts';
import { artworkHashPattern, artworkRefs } from '../store/artwork.ts';
import type { StoredProject } from '../store/project.ts';
import { centeredMirrorFrame, flipH, flipX, mirrorPartner } from './mirror.ts';
import { opaqueBox } from './normalize.ts';
import { retainMoveMetadata, retainMoves } from './moves.ts';
import { flipSkeleton } from './skeleton.ts';
import { isHorizontalFacing } from './sideFacing.ts';
import {
	ANCHORS,
	baseHashOf,
	cellHash,
	cellKey,
	DEFAULT_MOVE,
	DIRECTIONS,
	storedCellHashes,
	type DirectionName,
	type Keypoint,
	type RigDirection,
	type Sha256
} from './rig.ts';

export const directionLabel = (id: DirectionName) =>
	id[0].toUpperCase() + id.slice(1).replace('-', ' ');

const visibleCells = new WeakMap<Img, boolean>();

/** Compare the visible pixels in frame coordinates. The placement is a suggestion even when
 * the colors differ. Only exact matches are eligible for automatic reuse. */
export function directionAlignment(source: Img, target: Img) {
	const from = opaqueBox(source),
		to = opaqueBox(target);
	if (!from || !to || source.w !== target.w || source.h !== target.h) return;
	const dx = to.x0 - from.x0,
		dy = to.y0 - from.y0;
	const compare = (dx: number, dy: number) => {
		let different = 0;
		let union = 0;
		for (let y = Math.min(0, dy); y < Math.max(target.h, source.h + dy); y++) {
			for (let x = Math.min(0, dx); x < Math.max(target.w, source.w + dx); x++) {
				const sx = x - dx,
					sy = y - dy;
				const a = (sy * source.w + sx) * 4;
				const b = (y * target.w + x) * 4;
				const aa = sx >= 0 && sx < source.w && sy >= 0 && sy < source.h ? source.data[a + 3] : 0;
				const ba = x >= 0 && x < target.w && y >= 0 && y < target.h ? target.data[b + 3] : 0;
				if (!aa && !ba) continue;
				union++;
				if (
					aa !== ba ||
					source.data[a] !== target.data[b] ||
					source.data[a + 1] !== target.data[b + 1] ||
					source.data[a + 2] !== target.data[b + 2]
				)
					different++;
			}
		}
		return { dx, dy, different, union };
	};
	let best = compare(dx, dy);
	if (!best.different) return best;
	// A stray outline pixel can move the bounding box without moving the body.
	for (let y = dy - 1; y <= dy + 1; y++) {
		for (let x = dx - 1; x <= dx + 1; x++) {
			if (x === dx && y === dy) continue;
			const candidate = compare(x, y);
			const score = candidate.different * best.union - best.different * candidate.union;
			if (
				score < 0 ||
				(score === 0 && Math.abs(x) + Math.abs(y) < Math.abs(best.dx) + Math.abs(best.dy))
			)
				best = candidate;
		}
	}
	return best;
}

/** Small changes along the pixel outline can keep the same fit. A displaced interior cannot. */
function standingOutlinesAlign(source: Img, target: Img, dx: number, dy: number) {
	const opaque = (image: Img, x: number, y: number) =>
		x >= 0 && y >= 0 && x < image.w && y < image.h && image.data[(y * image.w + x) * 4 + 3] > 0;
	const outline = (image: Img, x: number, y: number) =>
		!opaque(image, x - 1, y) ||
		!opaque(image, x + 1, y) ||
		!opaque(image, x, y - 1) ||
		!opaque(image, x, y + 1);
	const near = (image: Img, x: number, y: number) => {
		for (let sy = y - 1; sy <= y + 1; sy++)
			for (let sx = x - 1; sx <= x + 1; sx++) if (opaque(image, sx, sy)) return true;
		return false;
	};
	for (let y = Math.min(0, dy); y < Math.max(target.h, source.h + dy); y++) {
		for (let x = Math.min(0, dx); x < Math.max(target.w, source.w + dx); x++) {
			const sx = x - dx;
			const sy = y - dy;
			const a = opaque(source, sx, sy);
			const b = opaque(target, x, y);
			if (
				a !== b &&
				!(a
					? outline(source, sx, sy) && near(target, x, y)
					: outline(target, x, y) && near(source, sx, sy))
			)
				return false;
		}
	}
	return true;
}

/** Never cut through visible artwork. An empty layer stays empty. */
export function translateDirectionArtwork(image: Img, dx: number, dy: number): Img | undefined {
	if (!dx && !dy) return image;
	const box = opaqueBox(image);
	if (!box) return image;
	if (box.x0 + dx < 0 || box.y0 + dy < 0 || box.x1 + dx >= image.w || box.y1 + dy >= image.h)
		return;
	return translate(image, dx, dy);
}

/** One standing fit. The caller chooses the destination and decides whether to apply the preview. */
export async function fitStandingDirection(
	source: Project,
	item: Item,
	from: DirectionName,
	target: Project,
	view: RigDirection,
	clip = DEFAULT_MOVE
) {
	const sourceRig = source.manifest.rig,
		targetRig = target.manifest.rig;
	const sourceBody = source.manifest.items.find(({ id }) => id === sourceRig.baseItem)?.layers[0];
	const targetBody = target.manifest.items.find(({ id }) => id === targetRig.baseItem)?.layers[0];
	const slot = source.manifest.slots.find(({ id }) => id === item.slot);
	if (
		!sourceBody ||
		!targetBody ||
		!slot ||
		itemAnimationSlot(source.manifest, item).class === 'held' ||
		item.hides?.length ||
		sourceRig.pivot.x !== targetRig.pivot.x ||
		sourceRig.pivot.y !== targetRig.pivot.y ||
		sourceRig.animations.find(({ id }) => id === clip)?.cells !== 1 ||
		targetRig.animations.find(({ id }) => id === clip)?.cells !== 1
	)
		return;
	const a = cellImg(source, sourceBody, clip, from, 0);
	const b = cellImg(target, targetBody, clip, view.id, 0);
	if (!a || !b) return;
	const alignment = directionAlignment(a, b);
	if (!alignment) return;
	const { dx, dy } = alignment;
	const authored = view.mirrorOf ?? view.id;
	const mirroredSource = sourceRig.directions.find(({ id }) => id === from)?.mirrorOf;
	const ownCut = item.baseCut?.[clip]?.[from];
	const cut = (ownCut ?? item.baseCut?.[clip]?.[mirroredSource ?? from])?.[0];
	const cutIndices: number[] = [];
	for (const index of cut ?? []) {
		const x = index % a.w;
		const movedX = (mirroredSource && !ownCut ? flipX(x, a.w) : x) + dx;
		const movedY = Math.floor(index / a.w) + dy;
		if (movedX < 0 || movedX >= b.w || movedY < 0 || movedY >= b.h) return;
		const originalX = mirroredSource && !ownCut ? flipX(x, a.w) : x;
		const original = (Math.floor(index / a.w) * a.w + originalX) * 4;
		const destination = (movedY * b.w + movedX) * 4;
		if (!b.data[destination + 3]) continue;
		if (
			[0, 1, 2, 3].some((channel) => a.data[original + channel] !== b.data[destination + channel])
		)
			return;
		cutIndices.push(movedY * b.w + (view.mirrorOf ? flipX(movedX, b.w) : movedX));
	}
	const images = new Map<Sha256, Img>();
	const layers: Item['layers'] = [];
	for (const layer of item.layers) {
		const image = cellImg(source, layer, clip, from, 0);
		let hash: Sha256 | null = null;
		if (image) {
			if (view.mirrorOf && !centeredMirrorFrame(targetRig, layerFrame(targetRig, layer))) return;
			const moved = translateDirectionArtwork(image, dx, dy);
			if (!moved) return;
			const stored = view.mirrorOf ? flipH(moved) : moved;
			hash = await cellHash(stored);
			images.set(hash, stored);
		}
		layers.push({ ...layer, cells: { [clip]: { [authored]: [hash] } } });
	}
	if (!images.size) return;
	return {
		alignment,
		alignedOutline: standingOutlinesAlign(a, b, dx, dy),
		authored,
		layers,
		images,
		cut: cutIndices.length ? cutIndices.sort((a, b) => a - b) : undefined
	};
}

/** A linked view can display the same fit when the body and item frames share the rig's reflection. */
export function standingFitMirrors(
	project: Project,
	clip: string,
	authored: DirectionName,
	layers: Item['layers']
) {
	const { rig, items } = project.manifest;
	const mirrored = rig.directions.filter(({ mirrorOf }) => mirrorOf === authored);
	if (!mirrored.length) return true;
	const body = items.find(({ id }) => id === rig.baseItem)?.layers[0];
	const source = body && cellImg(project, body, clip, authored, 0);
	if (!source || !layers.every((layer) => centeredMirrorFrame(rig, layerFrame(rig, layer))))
		return false;
	const flipped = flipH(source);
	return mirrored.every(({ id }) => {
		const target = cellImg(project, body, clip, id, 0);
		const alignment = target && directionAlignment(flipped, target);
		return alignment?.dx === 0 && alignment.dy === 0 && alignment.different === 0;
	});
}

export function addStandingDirectionFit(
	item: Item,
	fit: NonNullable<Awaited<ReturnType<typeof fitStandingDirection>>>,
	clip = DEFAULT_MOVE
) {
	for (const [index, layer] of item.layers.entries())
		((layer.cells ??= {})[clip] ??= {})[fit.authored] =
			fit.layers[index].cells![clip][fit.authored];
	const coverage = `${clip}/${fit.authored}/0` as const;
	if (!(item.coverage ??= []).includes(coverage)) item.coverage.push(coverage);
	if (fit.cut) ((item.baseCut ??= {})[clip] ??= {})[fit.authored] = [fit.cut];
}

export function directionArtwork(original: readonly RigDirection[], direction: RigDirection) {
	const existing = original.find(({ id }) => id === direction.id);
	const from = direction.mirrorOf ?? (!existing ? mirrorPartner(direction.id) : undefined);
	return from && (!existing || existing.mirrorOf !== direction.mirrorOf)
		? { id: from, flip: true }
		: { id: direction.id, flip: false };
}

export function availableDirectionViews(original: readonly RigDirection[]) {
	const available = new Set(original.map(({ id }) => id));
	return DIRECTIONS.filter((id) => {
		const partner = mirrorPartner(id);
		return available.has(id) || (partner && available.has(partner));
	});
}

export function editDirectionChoice(
	original: readonly RigDirection[],
	selected: readonly RigDirection[],
	id: DirectionName,
	control: 'direction' | 'mirror'
): RigDirection[] {
	const choices = new Map(selected.map((view) => [view.id, view]));
	const current = choices.get(id);
	const partner = mirrorPartner(id);
	if (control === 'direction' && current) choices.delete(id);
	else if (control === 'mirror' && current?.mirrorOf) choices.set(id, { id });
	else {
		const existing = original.find((view) => view.id === id);
		if (control === 'direction' && existing && !existing.mirrorOf) choices.set(id, existing);
		else if (partner) {
			const source = choices.get(partner);
			if (!source || source.mirrorOf) choices.set(partner, { id: partner });
			choices.set(id, { id, mirrorOf: partner });
		}
	}
	return DIRECTIONS.flatMap((dir) => {
		const choice = choices.get(dir);
		return choice ? [choice] : [];
	});
}

export function directionProblemError(
	manifest: Manifest,
	directions: readonly RigDirection[]
): LocalizedError | undefined {
	if (!directions.length)
		return new LocalizedError('Keep at least one direction.', 'directionProblem.keepOne');
	const original = new Map(manifest.rig.directions.map((dir) => [dir.id, dir]));
	const angle = manifest.rig.sideFacingAngle;
	if (angle && directions.some(({ id }) => !isHorizontalFacing(id)))
		return new LocalizedError(
			'This facing angle supports east and west.',
			'create.errors.facingAngleUnavailable'
		);
	if (
		angle === 22.5 &&
		directions.some(
			({ id, mirrorOf }) => !mirrorOf && (!original.has(id) || original.get(id)?.mirrorOf)
		)
	)
		return new LocalizedError(
			'Keep the mirrored facing. It needs its own slight-turn artwork to be used independently.',
			'directionProblem.slightTurnMirror'
		);
	if (new Set(directions.map(({ id }) => id)).size !== directions.length)
		return new LocalizedError('A direction can only be used once.', 'directionProblem.duplicate');
	for (const { id, mirrorOf } of directions) {
		const artwork = directionArtwork(manifest.rig.directions, { id, mirrorOf });
		if (!DIRECTIONS.includes(id) || !original.has(artwork.id))
			return new LocalizedError(
				'That direction is not available for this character.',
				'directionProblem.unavailable'
			);
		if (
			mirrorOf &&
			(mirrorPartner(id) !== mirrorOf ||
				!directions.some((source) => source.id === mirrorOf && !source.mirrorOf))
		)
			return new LocalizedError(
				`Keep ${directionLabel(mirrorOf)} or turn off its ${directionLabel(id)} mirror.`,
				'directionProblem.mirrorSource',
				{ source: mirrorOf, mirror: id }
			);
	}
	const artwork = directions.map((dir) => directionArtwork(manifest.rig.directions, dir));
	if (
		artwork.some(({ flip }) => flip) &&
		manifest.items.some((item) =>
			item.layers.some(
				(layer) => !centeredMirrorFrame(manifest.rig, layerFrame(manifest.rig, layer))
			)
		)
	)
		return new LocalizedError(
			'This character has an off-center layer that cannot be mirrored.',
			'directionProblem.offCenterLayer'
		);
	const empty = movesWithoutArtwork(manifest, directions);
	if (empty.length)
		return new LocalizedError(
			`Keep a direction with artwork for ${empty.map(({ id }) => id.replaceAll(/[-_]/g, ' ')).join(', ')}.`,
			'directionProblem.moveArtwork',
			{ moves: empty.map(({ id }) => id), moveIds: manifest.rig.animations.map(({ id }) => id) }
		);
	return undefined;
}

/** Equipment whose last visible fitted frame would be removed or replaced. */
export function itemsLosingArtwork(
	{ manifest, images }: Project,
	directions: readonly RigDirection[]
): Item[] {
	const original = manifest.rig.directions;
	const originalIds = original.map(({ id }) => id);
	const retained = directions.map((dir) => directionArtwork(original, dir).id);
	const visible = (hash: Sha256) => {
		const image = images.get(hash);
		if (!image) return false;
		const cached = visibleCells.get(image);
		if (cached !== undefined) return cached;
		const opaque = !!opaqueBox(image);
		visibleCells.set(image, opaque);
		return opaque;
	};
	const hasArtwork = (item: Item, views: readonly DirectionName[]) =>
		views.some((dir) =>
			manifest.rig.animations.some((move) => hasCells(manifest, item, move.id, dir, visible))
		);
	return manifest.items.filter(
		(item) =>
			item.slot !== 'body' &&
			!item.variantOf &&
			!hasArtwork(item, retained) &&
			hasArtwork(item, originalIds)
	);
}

/** Moves whose base has no artwork in any of `directions`, counting a mirror as its source's artwork. */
export function movesWithoutArtwork(manifest: Manifest, directions: readonly RigDirection[]) {
	const base = manifest.items.find(({ id }) => id === manifest.rig.baseItem);
	const artworkDirs = directions.map((dir) => directionArtwork(manifest.rig.directions, dir).id);
	return manifest.rig.animations.filter(
		({ id }) => !artworkDirs.some((dir) => hasCells(manifest, base, id, dir))
	);
}

/** An import leaves out the moves that have no artwork in the chosen directions instead of refusing the choice: a
 *  side-scroller import of a character whose PixelLab moves were made only for south keeps its standing views. The
 *  standing move is never left out, so a choice without any of its views still reports the problem. */
export function importDirectionChoice(project: Project, directions: readonly RigDirection[]) {
	const { manifest } = project;
	const leftOut = movesWithoutArtwork(manifest, directions).filter(({ id }) => id !== DEFAULT_MOVE);
	const kept = leftOut.length
		? {
				...project,
				manifest: {
					...manifest,
					rig: {
						...manifest.rig,
						animations: manifest.rig.animations.filter((move) => !leftOut.includes(move))
					}
				}
			}
		: project;
	const problem = directionProblemError(kept.manifest, directions);
	const lostItems = problem ? [] : itemsLosingArtwork(kept, directions).map(({ name }) => name);
	return {
		problem:
			problem ??
			(lostItems.length
				? new LocalizedError(
						`Keep a direction with artwork for ${lostItems.join(', ')}.`,
						'directionProblem.equipmentArtwork',
						{ items: lostItems }
					)
				: undefined),
		leftOut: leftOut.map(({ id }) => id)
	};
}

function pruneDirections<T>(
	entries: Partial<Record<DirectionName, T>> | undefined,
	keep: Set<DirectionName>
) {
	if (entries) for (const dir of DIRECTIONS) if (!keep.has(dir)) delete entries[dir];
}

/** Recompute `baseHash` from the base cells and move the items made for the previous body to it. */
export async function rehash(manifest: Manifest) {
	const base = manifest.items.find(({ id }) => id === manifest.rig.baseItem)!;
	const previous = manifest.rig.baseHash;
	manifest.rig.baseHash = await baseHashOf(
		manifest.rig,
		storedCellHashes(manifest.rig, base.layers[0].cells)
	);
	for (const item of manifest.items)
		if (item.baseHash === previous) item.baseHash = manifest.rig.baseHash;
}

function keepStandingReferences(manifest: Manifest, retained: Set<DirectionName>) {
	const { rig } = manifest;
	const standing = manifest.items.find(({ id }) => id === rig.baseItem)?.layers[0].cells?.[
		DEFAULT_MOVE
	];
	for (const dir of rig.directions) {
		const image = !dir.mirrorOf && !retained.has(dir.id) && standing?.[dir.id]?.[0];
		if (image && !rig.rest?.[dir.id])
			(rig.rest ??= {})[dir.id] = { image, keypoints: [], registrationOnly: true };
	}
}

type DirectionData = Pick<
	StoredProject,
	'manifest' | 'skeletons' | 'rigQa' | 'moveRecovery' | 'itemVariations'
>;

export async function configureDirections<Data extends DirectionData>(
	record: Data,
	directions: RigDirection[],
	images: Project['images']
): Promise<{ record: Data; newImages: Map<Sha256, Img> }> {
	const problem = directionProblemError(record.manifest, directions);
	if (problem) throw problem;
	const result = structuredClone(record);
	for (const batch of Object.values(result.itemVariations ?? {})) {
		batch.directionSource ??= {
			manifest: structuredClone({
				...record.manifest,
				items: record.manifest.items.filter(({ id }) => id === record.manifest.rig.baseItem),
				presets: []
			}),
			skeletons: structuredClone(record.skeletons)
		};
	}
	const { manifest } = result;
	const original = record.manifest.rig;
	const { rig } = manifest;
	const keepOriginal = new Set(directions.filter(({ mirrorOf }) => !mirrorOf).map(({ id }) => id));
	keepStandingReferences(manifest, keepOriginal);
	const newImages = new Map<Sha256, Img>();
	const mirrored = new Map<Sha256, Promise<Sha256>>();
	const flipImage = (hash: Sha256) => {
		let flipped = mirrored.get(hash);
		if (!flipped) {
			const image = images.get(hash);
			if (!image) throw new Error(`Direction artwork is missing: ${hash}`);
			const img = flipH(image);
			flipped = cellHash(img).then((key) => {
				if (!images.has(key)) newImages.set(key, img);
				return key;
			});
			mirrored.set(hash, flipped);
		}
		return flipped;
	};
	const changed = new Set<DirectionName>();
	const width = rig.cell.w;
	const flipPose = (pose: Keypoint[]) => pose.map((point) => ({ ...point, x: 1 - point.x }));
	for (const direction of directions) {
		const { id, mirrorOf } = direction;
		const existing = original.directions.find((dir) => dir.id === id);
		if (existing && existing.mirrorOf === mirrorOf) continue;
		changed.add(id);
		const artwork = directionArtwork(original.directions, direction);
		const fallback = original.directions.find(({ id }) => id === artwork.id)?.mirrorOf;
		const rigSource = fallback ?? artwork.id;
		const flipRig = artwork.flip !== !!fallback;
		const rest = original.rest?.[rigSource];
		if (mirrorOf || !rest) {
			const target = rig.rest?.[id];
			if (target) target.registrationOnly = true;
		} else {
			(rig.rest ??= {})[id] = {
				...rest,
				registrationImage: original.rest?.[id]?.registrationImage,
				image: flipRig ? await flipImage(rest.image) : rest.image,
				keypoints: flipRig ? flipPose(rest.keypoints) : structuredClone(rest.keypoints)
			};
		}
		for (const [index, move] of rig.animations.entries()) {
			const oldMove = original.animations[index];
			if (move.sources) delete move.sources[id];
			const oldSource = oldMove.sources?.[rigSource];
			if (!mirrorOf && oldSource && rig.rest?.[id]) {
				(move.sources ??= {})[id] = {
					route: 'import',
					reference: rig.rest[id].image,
					...(oldSource.motion === 'imported-rest' && { motion: oldSource.motion }),
					keypoints: flipRig
						? oldSource.keypoints?.map(flipPose)
						: structuredClone(oldSource.keypoints),
					measured: flipRig
						? oldSource.measured?.map(flipPose)
						: structuredClone(oldSource.measured),
					provenance: []
				};
			}
			for (let index = 0; index < move.cells; index++) {
				const key = cellKey(move.id, id, index);
				const direct = record.skeletons?.[cellKey(move.id, artwork.id, index)];
				const source = direct ?? record.skeletons?.[cellKey(move.id, rigSource, index)];
				if (result.skeletons) delete result.skeletons[key];
				if (source)
					(result.skeletons ??= {})[key] = (direct ? artwork.flip : flipRig)
						? flipSkeleton(source, width)
						: structuredClone(source);
			}
		}
		for (const anchor of ANCHORS)
			for (const [move, rows] of Object.entries(rig.anchors?.[anchor] ?? {})) {
				const old = original.anchors?.[anchor]?.[move];
				const source = old?.[artwork.id] ?? old?.[rigSource];
				delete rows[id];
				if (source)
					rows[id] = source.map(([x, y]) => [
						(old?.[artwork.id] ? artwork.flip : flipRig) ? flipX(x, width) : x,
						y
					]);
			}
		for (const [index, item] of manifest.items.entries()) {
			const old = record.manifest.items[index];
			for (const [layerIndex, layer] of item.layers.entries())
				for (const [move, rows] of Object.entries(layer.cells ?? {})) {
					const oldRows = old.layers[layerIndex].cells?.[move];
					const direct = oldRows?.[artwork.id];
					const source = direct ?? oldRows?.[rigSource];
					delete rows[id];
					if (source)
						rows[id] = (direct ? artwork.flip : flipRig)
							? await Promise.all(source.map((hash) => (hash ? flipImage(hash) : null)))
							: [...source];
				}
			for (const [move, rows] of Object.entries(item.baseCut ?? {})) {
				const direct = old.baseCut?.[move]?.[artwork.id];
				const source = direct ?? old.baseCut?.[move]?.[rigSource];
				delete rows[id];
				if (!mirrorOf && source)
					rows[id] = source.map((mask) =>
						mask && (direct ? artwork.flip : flipRig)
							? mask
									.map((pixel) => pixel - (pixel % width) + flipX(pixel % width, width))
									.sort((left, right) => left - right)
							: (mask?.slice() ?? null)
					);
			}
			if (item.dressed) delete item.dressed[id];
			const dressed = old.dressed?.[rigSource];
			if (!mirrorOf && dressed)
				(item.dressed ??= {})[id] = flipRig ? await flipImage(dressed) : dressed;
			if (item.coverage) {
				const coverage = (old.coverage ?? []).map(
					(key) => key.split('/') as [string, DirectionName, string]
				);
				const direct = new Set(
					coverage
						.filter(([, dir]) => dir === artwork.id)
						.map(([move, , frame]) => `${move}/${frame}`)
				);
				item.coverage = item.coverage.filter((key) => key.split('/')[1] !== id);
				for (const [move, dir, frame] of coverage)
					if (dir === artwork.id || (dir === rigSource && !direct.has(`${move}/${frame}`)))
						item.coverage.push(`${move}/${id}/${Number(frame)}`);
			}
		}
		for (const [index, slot] of manifest.slots.entries()) {
			if (!artwork.flip) continue;
			const overrides = record.manifest.slots[index].zOverrides;
			if (slot.zOverrides && overrides)
				slot.zOverrides = [
					...slot.zOverrides.filter(({ dir }) => dir !== id),
					...overrides
						.filter(({ dir }) => dir === artwork.id)
						.map((entry) => ({ ...entry, dir: id }))
				];
		}
	}
	pruneCharacterDirections(result, directions, changed);
	await rehash(manifest);
	return { record: result, newImages };
}

function pruneCharacterDirections(
	result: DirectionData,
	directions: RigDirection[],
	changed: Set<DirectionName>
) {
	const { manifest } = result;
	const { rig } = manifest;
	const keep = new Set(directions.map(({ id }) => id));
	const unchangedMirrors = new Set(
		directions.flatMap(({ id, mirrorOf }) =>
			mirrorOf && !changed.has(id) && !changed.has(mirrorOf) ? [id] : []
		)
	);
	const keepKey = (key: string) => keep.has(key.split('/')[1] as DirectionName);
	const keepQa = (key: string) => keepKey(key) && !changed.has(key.split('/')[1] as DirectionName);
	const directionsChanged = changed.size > 0 || keep.size !== rig.directions.length;
	rig.directions = directions.map((dir) => ({ ...dir }));
	for (const move of rig.animations) {
		pruneDirections(move.sources, keep);
		if (move.directions) {
			const base = manifest.items.find(({ id }) => id === rig.baseItem);
			move.directions = directions
				.map(({ id }) => id)
				.filter((id) => hasCells(manifest, base, move.id, id));
		}
	}
	for (const track of Object.values(rig.anchors ?? {}))
		for (const row of Object.values(track)) pruneDirections(row, keep);
	manifest.slots = retainSlotDirections(manifest.slots, rig.directions);
	for (const item of manifest.items) {
		for (const layer of item.layers) {
			for (const row of Object.values(layer.cells ?? {})) pruneDirections(row, keep);
			if (!layer.independentMirrors) continue;
			layer.independentMirrors = Object.fromEntries(
				Object.entries(layer.independentMirrors).filter(([key]) =>
					unchangedMirrors.has(key.split('/')[1] as DirectionName)
				)
			);
			if (!Object.keys(layer.independentMirrors).length) delete layer.independentMirrors;
		}
		for (const row of Object.values(item.baseCut ?? {})) pruneDirections(row, keep);
		pruneDirections(item.dressed, keep);
		for (const key of ['coverage', 'pending'] as const)
			if (item[key]) item[key] = item[key].filter(keepKey);
		item.mirror = directions.some(({ mirrorOf }) => mirrorOf) ? 'flip' : 'generate';
		if (item.anchorCell && !keepQa(item.anchorCell)) delete item.anchorCell;
		if (item.refit) item.refit = item.refit.filter(({ dir }) => keepQa(`/${dir}`));
		if (item.unfitted) item.unfitted = item.unfitted.filter(({ dir }) => !dir || keepQa(`/${dir}`));
		if (item.paletteRepairs)
			item.paletteRepairs = item.paletteRepairs.filter(({ dir }) => keepQa(`/${dir}`));
		if (item.slot !== 'body' && directionsChanged && item.frameEdits) {
			// Rebuilt rows can still match the old hashes. Restoring just the source of a rebuilt
			// stored mirror could also leave the pair out of sync.
			item.frameEdits = item.frameEdits.filter(replayable).flatMap((edit) => {
				const frames = edit.frames.filter(({ dir, cell }) => {
					if (!keepQa(`/${dir}`)) return false;
					const rebuilt = directions.find(
						({ id, mirrorOf }) => mirrorOf === dir && !unchangedMirrors.has(id)
					);
					return (
						!rebuilt ||
						!item.layers.some(({ cells }) => cells?.[edit.anim]?.[rebuilt.id]?.[cell] !== undefined)
					);
				});
				return frames.length ? [{ ...edit, frames }] : [];
			});
			if (!item.frameEdits.length) delete item.frameEdits;
		}
		retainItemQa(item, keepQa);
	}
	for (const key of Object.keys(result.skeletons ?? {}))
		if (!keepKey(key)) delete result.skeletons![key];
	if (result.rigQa && typeof result.rigQa === 'object') {
		const qa = result.rigQa as {
			clips?: Record<string, unknown>;
			tracks?: { animDir: string }[];
			warnings?: string[];
			pivotFrom?: string;
		};
		for (const key of Object.keys(qa.clips ?? {})) if (!keepQa(key)) delete qa.clips![key];
		if (Array.isArray(qa.tracks)) qa.tracks = qa.tracks.filter((track) => keepQa(track.animDir));
		if (Array.isArray(qa.warnings))
			qa.warnings = qa.warnings.filter((warning) => {
				const scoped = /^(?:[^/ :]+\/)?([^/ :]+):? /.exec(warning);
				return !DIRECTIONS.includes(scoped?.[1] as DirectionName) || keepQa(`/${scoped![1]}`);
			});
		if (qa.pivotFrom && !keepQa(qa.pivotFrom)) delete qa.pivotFrom;
	}
	delete result.moveRecovery;
}

export async function configureImportedDirections(
	project: Project,
	directions: RigDirection[],
	extra: Pick<StoredProject, 'skeletons' | 'rigQa'> = {}
) {
	const { problem, leftOut } = importDirectionChoice(project, directions);
	if (problem) throw problem;
	if (leftOut.length) {
		const keep = new Set(
			project.manifest.rig.animations.map(({ id }) => id).filter((id) => !leftOut.includes(id))
		);
		project = { ...project, manifest: await retainMoves(project.manifest, keep) };
		extra = retainMoveMetadata(extra, keep);
	}
	const { record, newImages } = await configureDirections(
		{ manifest: project.manifest, ...extra },
		directions,
		project.images
	);
	const { manifest, ...metadata } = record;
	const images = new Map<string, Img>();
	for (const [hash] of artworkRefs(manifest)) {
		if (typeof hash !== 'string' || !artworkHashPattern.test(hash) || images.has(hash)) continue;
		const image = newImages.get(hash as Sha256) ?? project.images.get(hash);
		if (image) images.set(hash, image);
	}
	return { manifest, images, metadata };
}
