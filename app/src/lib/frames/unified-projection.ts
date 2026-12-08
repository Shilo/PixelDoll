import type {
	CelAddress,
	Clip,
	DisplaySource,
	EditPolicy,
	EditProposal,
	HostLayerInfo,
	HostSessionInput,
	HostSessionMapping,
	SourceCelCopy
} from 'pixiful';
import {
	compareDraws,
	hidesOf,
	layerFrame,
	over,
	resolveZ,
	rigFrame,
	unionFrame,
	type Frame
} from '../compose/compose.ts';
import { fromHex, lab, toHex } from '../dress/palette.ts';
import { makeImg, type Img } from '../image/png.ts';
import { LocalizedError } from '../message.ts';
import { flipH } from '../rig/mirror.ts';
import { DEFAULT_MOVE, type Sha256 } from '../rig/rig.ts';
import { dollPixels, equipped as wornItems, hiddenSlots } from '../runtime/paperdoll.js';
import type { DirectionName, Item, Layer, Preset, Project } from '../store/manifest.ts';
import { bodyEditorFrame, bodyEditorUnavailable } from './body-editor.ts';
import { STOW_TARGETS } from '../compose/stow.ts';
import { itemArtLayers } from '../store/artwork.ts';
import {
	canEditEquipmentFrame,
	frameLayers,
	independentEquipmentCel,
	withCarriedEditorArtwork
} from './editor.ts';
import { artLayer } from './history.ts';
import { mirrorFollowsSource } from './mirror-ownership.ts';
import type { BodyFitting } from './body-fit-record.ts';

export interface UnifiedEditorIntent {
	projectId: string;
	itemId: string;
	clip: string;
	facing: DirectionName;
	/** Zero-based position in the visible playlist, independent of its stored cell index. */
	occurrence: number;
	source?: { facing: DirectionName; cell: number };
	tool: 'pencil' | 'eraser' | 'picker' | 'move' | 'hand' | 'joints';
	standing?: true;
	layerId?: string;
	outfit?: { items: Preset['items']; revealSlot?: string };
}

export interface UnifiedRasterEdit {
	itemId: string;
	clip: string;
	facing: DirectionName;
	cell: number;
	/** All native pieces of the addressed item and cell, including transparent pieces. */
	pieces: ReadonlyMap<string, Img>;
}

export interface UnifiedOccurrence {
	frameKey: string;
	alternateKey?: string;
	cell: number;
	duration: number;
}

export interface UnifiedContext {
	key: string;
	name: string;
	clip: string;
	facing: DirectionName;
	sourceFacing: DirectionName;
	standing: boolean;
	occurrences: readonly UnifiedOccurrence[];
}

export interface UnifiedMoveRange {
	contextKey: string;
	/** Current position, even when several positions use the same frame id. */
	occurrence: number;
	start: number;
	end: number;
}

interface ProjectionOptions {
	bodyOnly?: boolean;
	bodyFitting?: BodyFitting;
	outfit?: Preset['items'];
	restored?: readonly UnifiedRasterEdit[];
	drafts?: HostSessionInput['drafts'];
	clipName?: (context: Omit<UnifiedContext, 'name' | 'occurrences'>) => string;
	/** `depth` is set only on a layer split into rows by depth (one row per depth it draws at, such as a stowed look over
	 *  the body from behind and under it elsewhere): which side of the body this row draws on, so the rows read apart. */
	layerName?: (item: Item, layer: Layer, depth?: 'front' | 'behind') => string;
	messages?: { moveRange?: string; bodyEmpty?: string };
	maxBytes?: number;
}

interface Piece {
	item: Item;
	layer: Layer;
	z: number;
	key: string;
}

interface Raster {
	frame: string;
	piece: Piece;
	bounds: Frame;
	image: Img | null;
	writable: boolean;
}

type FrameSource = Omit<UnifiedRasterEdit, 'itemId' | 'pieces'> & {
	standing: boolean;
	linkedFacing?: DirectionName;
};
type ReadCel = (address: CelAddress) => SourceCelCopy | undefined;

const key = (...parts: (string | number | boolean)[]) => JSON.stringify(parts);
const maxLiveBytes = 512 * 1024 * 1024;
const historyHeadroom = 128 * 1024 * 1024;
const groupKey = ({ itemId, clip, facing, cell }: Omit<UnifiedRasterEdit, 'pieces'>) =>
	key(itemId, clip, facing, cell);
const validImage = (image: Img | undefined, { w, h }: Frame): image is Img =>
	!!image && image.w === w && image.h === h && image.data.length === w * h * 4;
const matches = (data: Uint8ClampedArray, image: Img | null) =>
	data.every((byte, index) => byte === (image?.data[index] ?? 0));
const budgetExceeded = () =>
	new LocalizedError(
		'This character is too large for the image editor.',
		'imageEditor.unified.projectLimit'
	);
/** Put distinct source shades first so the visible strip spans the artwork's palette. */
function paintSwatches(colors: readonly number[]) {
	const remaining = colors.map((color) => ({ color, lab: lab(color), distance: Infinity }));
	const leading: number[] = [];
	while (leading.length < 10 && remaining.length) {
		let next = 0;
		for (let i = 1; i < remaining.length; i++)
			if (remaining[i].distance > remaining[next].distance) next = i;
		const [picked] = remaining.splice(next, 1);
		leading.push(picked.color);
		for (const candidate of remaining) {
			const [l, a, b] = candidate.lab;
			const [pl, pa, pb] = picked.lab;
			const distance = (l - pl) ** 2 + (a - pa) ** 2 + (b - pb) ** 2;
			candidate.distance = Math.min(candidate.distance, distance);
		}
	}
	return [...leading, ...remaining.map(({ color }) => color)].map(toHex);
}

const colorAt = (data: Uint8ClampedArray, i: number) =>
	(data[i] << 16) | (data[i + 1] << 8) | data[i + 2];

/** Project a saved character into one fixed-structure editor session. */
export function projectUnifiedEditor(
	project: Project,
	intent: UnifiedEditorIntent,
	options: ProjectionOptions = {}
) {
	const { manifest, images } = withCarriedEditorArtwork(project, options.bodyFitting);
	const { rig } = manifest;
	const selectedItem = manifest.items.find(({ id }) => id === intent.itemId);
	const body = manifest.items.find(({ id }) => id === rig.baseItem);
	if (
		!intent.projectId.startsWith('rig-') ||
		!body ||
		!selectedItem ||
		selectedItem.variantOf ||
		selectedItem.status === 'draft'
	)
		throw bodyEditorUnavailable();

	const outfit = intent.outfit?.items ?? options.outfit ?? manifest.presets[0]?.items;
	const initiallyVisible = (item: Item) =>
		item === body ||
		item === selectedItem ||
		(item.slot !== selectedItem.slot && outfit?.[item.slot] === item.id);
	// Opened on a stowed look, the item shows that look instead of its hand art; elsewhere the look starts hidden.
	const stowOpen = intent.layerId === 'stow';
	const pieceVisible = (item: Item, layer: Layer) =>
		initiallyVisible(item) &&
		(layer === item.stow?.layer
			? stowOpen && item === selectedItem
			: !stowOpen || item !== selectedItem);
	const items = manifest.items.filter(
		(item) =>
			!item.variantOf &&
			(item === body ||
				item === selectedItem ||
				(item.status === 'accepted' && item.baseHash === rig.baseHash))
	);
	const bounds = unionFrame([
		rigFrame(rig),
		...items.flatMap((item) => itemArtLayers(item).map((layer) => layerFrame(rig, layer)))
	]);
	const slots = new Map(manifest.slots.map((slot) => [slot.id, slot]));
	const compare = compareDraws(manifest);
	const sourceProject: Project = { manifest, images };
	const bodyLayer = body.layers.find(({ id }) => id === 'main');
	const standingLayer = bodyLayer ?? body.layers[0];
	const rastersByFrame = new Map<string, Raster[]>();
	const frameSources = new Map<string, FrameSource>();
	const emptyAlternateFrames = new Set<string>();
	const pieces = new Map<string, Piece>();
	const contexts: UnifiedContext[] = [];
	const groups = new Map<
		string,
		{ target: Omit<UnifiedRasterEdit, 'pieces'>; rasters: Raster[] }
	>();

	function nativeSource(p: Project, item: Item, layer: Layer, source: FrameSource, geo: Frame) {
		const hash = source.standing
			? p.manifest.rig.rest?.[source.facing]?.image
			: layer.cells?.[source.clip]?.[source.facing]?.[source.cell];
		if (hash === null && item.id !== rig.baseItem) return null;
		const image = hash ? p.images.get(hash) : undefined;
		return validImage(image, geo) ? (source.linkedFacing ? flipH(image) : image) : undefined;
	}

	function addFrame(source: FrameSource): string;
	function addFrame(source: FrameSource, optional: true): string | undefined;
	function addFrame(source: FrameSource, optional?: true) {
		const frame = key(source.standing, source.clip, source.facing, source.cell);
		if (rastersByFrame.has(frame)) return frame;
		if (emptyAlternateFrames.has(frame)) return;
		const rasters: Raster[] = [];
		for (const item of source.standing ? [body!] : items) {
			if (source.linkedFacing && (item === body || options.bodyOnly)) continue;
			const target = {
				itemId: item.id,
				clip: source.clip,
				facing: source.facing,
				cell: source.cell
			};
			const nativeLayers = source.standing
				? item.layers.filter((layer) => layer === standingLayer)
				: frameLayers(item, source.clip, source.facing, source.cell);
			const natives = nativeLayers.map((layer) => {
				const geo = source.standing ? rigFrame(rig) : layerFrame(rig, layer);
				if (!source.linkedFacing)
					return { layer, geo, image: nativeSource(sourceProject, item, layer, source, geo) };
				const image = independentEquipmentCel(
					sourceProject,
					layer,
					source.clip,
					source.linkedFacing,
					source.facing,
					source.cell
				);
				return { layer, geo, image: image ? flipH(image) : image };
			});
			const writable =
				!source.standing &&
				(!options.bodyOnly || item === body) &&
				(source.linkedFacing
					? natives.some(({ image }) => image !== undefined)
					: natives.every(({ image }) => image !== undefined)) &&
				(item === body
					? !!bodyEditorFrame(sourceProject, target)
					: canEditEquipmentFrame(sourceProject, target));
			if (source.linkedFacing && !writable) continue;
			for (const { layer, geo, image } of natives) {
				if (image === undefined) continue;
				const stow = layer === item.stow?.layer && STOW_TARGETS[item.stow.target];
				// A stowed look draws at its target's depth in this facing, as Play shows it (stowView).
				const depth = stow && (item.stow!.outer ? stow.depth.outer : stow.depth);
				const z =
					stow && depth
						? stow.depth.over.includes(source.facing)
							? depth.overZ
							: depth.underZ
						: resolveZ(slots.get(item.slot), layer, source.clip, source.facing, source.cell);
				// The package's layer order is global. Each cel occupies only its resolved depth row.
				const row = key(item.id, layer.id, z);
				const piece = pieces.get(row) ?? { item, layer, z, key: row };
				pieces.set(row, piece);
				rasters.push({
					frame,
					piece,
					bounds: geo,
					image,
					writable: writable && (item !== body || layer === bodyLayer)
				});
			}
			if (writable)
				groups.set(groupKey(target), {
					target,
					rasters: rasters.filter((r) => r.piece.item === item && r.writable)
				});
		}
		if (optional && !rasters.length) {
			emptyAlternateFrames.add(frame);
			return;
		}
		rastersByFrame.set(frame, rasters);
		frameSources.set(frame, source);
		return frame;
	}

	const drawn = new Set(rig.directions.filter(({ mirrorOf }) => !mirrorOf).map(({ id }) => id));
	for (const direction of rig.directions) {
		const sourceFacing = direction.mirrorOf ?? direction.id;
		if (!drawn.has(sourceFacing)) continue;
		for (const clip of rig.animations) {
			const row = bodyLayer?.cells?.[clip.id]?.[sourceFacing];
			if (!row?.some(Boolean) || !clip.frames.length) continue;
			addContext(
				clip.id,
				direction.id,
				sourceFacing,
				false,
				clip.frames.map(({ cell, ms }) => ({
					cell,
					duration: Math.min(65_535, Math.max(1, Math.round(ms))),
					frameKey: addFrame({ clip: clip.id, facing: sourceFacing, cell, standing: false }),
					alternateKey:
						direction.mirrorOf &&
						addFrame(
							{
								clip: clip.id,
								facing: direction.id,
								cell,
								standing: false,
								linkedFacing: sourceFacing
							},
							true
						)
				}))
			);
		}
		const rest = rig.rest?.[sourceFacing]?.image;
		if (rest && validImage(images.get(rest), rigFrame(rig)))
			addContext(DEFAULT_MOVE, direction.id, sourceFacing, true, [
				{
					cell: 0,
					duration: 100,
					frameKey: addFrame({ clip: DEFAULT_MOVE, facing: sourceFacing, cell: 0, standing: true })
				}
			]);
	}

	function addContext(
		clip: string,
		facing: DirectionName,
		sourceFacing: DirectionName,
		standing: boolean,
		occurrences: readonly UnifiedOccurrence[]
	) {
		const context = { key: key(standing, clip, facing), clip, facing, sourceFacing, standing };
		const name = options.clipName?.(context) ?? `${clip} · ${facing}`;
		contexts.push({ ...context, name: name.slice(0, 200), occurrences });
	}

	const initial = contexts.find(
		(c) => c.clip === intent.clip && c.facing === intent.facing && c.standing === !!intent.standing
	);
	const initialOccurrence = initial?.occurrences[intent.occurrence];
	if (
		!initial ||
		!initialOccurrence ||
		(intent.source &&
			(intent.source.facing !== initial.sourceFacing ||
				intent.source.cell !== initialOccurrence.cell))
	)
		throw bodyEditorUnavailable();
	const combinedLayers = new Map<string, Raster[]>();
	const layersAt = ({ frameKey, alternateKey }: UnifiedOccurrence) => {
		const linked = rastersByFrame.get(frameKey) ?? [];
		if (!alternateKey) return linked;
		const cached = combinedLayers.get(alternateKey);
		if (cached) return cached;
		const separate = rastersByFrame.get(alternateKey) ?? [];
		const overrides = new Set(separate.map(({ piece }) => piece.layer));
		const rows = [...separate, ...linked.filter(({ piece }) => !overrides.has(piece.layer))];
		combinedLayers.set(alternateKey, rows);
		return rows;
	};
	const frameRasters = layersAt(initialOccurrence);
	const initialLayer =
		intent.layerId ??
		(intent.standing
			? standingLayer
			: (selectedItem.layers.find(({ role }) => role === 'fg') ?? selectedItem.layers[0])
		)?.id;
	const initialRaster = frameRasters.find(
		({ piece }) => piece.item === selectedItem && piece.layer.id === initialLayer
	);
	if (!initialRaster) throw bodyEditorUnavailable();

	const restored = new Map<string, Img>();
	for (const edit of options.restored ?? []) {
		const group = groups.get(groupKey(edit));
		if (!group || group.rasters.length !== edit.pieces.size) throw bodyEditorUnavailable();
		for (const raster of group.rasters) {
			const image = edit.pieces.get(raster.piece.layer.id);
			if (!validImage(image, raster.bounds)) throw bodyEditorUnavailable();
			restored.set(
				key(raster.frame, raster.piece.key),
				frameSources.get(raster.frame)?.linkedFacing ? flipH(image) : image
			);
		}
	}
	const flat = [...rastersByFrame.values()].flat();
	const restoredImage = (r: Raster) => restored.get(key(r.frame, r.piece.key)) ?? r.image;
	const nativeBytes = (r: Raster) => r.bounds.w * r.bounds.h * 4;
	const bytesPerProjection = bounds.w * bounds.h * 4;
	const allocatedBytes = flat.filter((r) => restoredImage(r)).length * bytesPerProjection;
	const potentialLiveBytes =
		flat.filter((r) => r.writable || restoredImage(r)).length * bytesPerProjection;
	const captureBytes = flat.reduce((sum, r) => sum + nativeBytes(r), 0);
	// Include a detached capture, plus one additional projected buffer per writable cel for grouped Move previews.
	const backingBuffers = new Set(
		[...images.values(), ...restored.values()].map(({ data }) => data.buffer)
	);
	for (const { image } of flat) if (image) backingBuffers.add(image.data.buffer);
	const sourceBytes = [...backingBuffers].reduce((sum, buffer) => sum + buffer.byteLength, 0);
	const estimatedPeakBytes =
		sourceBytes +
		historyHeadroom +
		potentialLiveBytes +
		captureBytes +
		flat.filter((r) => r.writable).length * bytesPerProjection;
	const memory = {
		sourceBytes,
		allocatedBytes,
		potentialLiveBytes,
		captureBytes,
		estimatedPeakBytes
	};
	if (
		estimatedPeakBytes > Math.min(maxLiveBytes, options.maxBytes ?? maxLiveBytes) ||
		pieces.size > 256 ||
		rastersByFrame.size > 4096 ||
		contexts.filter((c) => !c.standing && c.clip !== DEFAULT_MOVE).length > 256
	)
		throw budgetExceeded();

	// Seed Pixiful’s native palette once, using the selected artwork for the first swatch.
	const colors = new Set<number>();
	const paletteImages = new Set<Img>();
	for (const { image } of [initialRaster, ...flat]) {
		if (!image || paletteImages.has(image)) continue;
		paletteImages.add(image);
		for (let i = 0; i < image.data.length; i += 4)
			if (image.data[i + 3]) colors.add(colorAt(image.data, i));
	}
	const includedItems = new Set(flat.map(({ piece }) => piece.item.id));
	for (const material of manifest.materials)
		if (includedItems.has(material.owner))
			for (const shade of material.ramp) colors.add(fromHex(shade));

	const rect = (r: Raster) => ({
		x: bounds.x - r.bounds.x,
		y: bounds.y - r.bounds.y,
		width: r.bounds.w,
		height: r.bounds.h
	});
	const validCel = (r: Raster, cel: SourceCelCopy) => {
		const expected = rect(r);
		if (
			cel.x !== expected.x ||
			cel.y !== expected.y ||
			cel.width !== expected.width ||
			cel.height !== expected.height ||
			cel.data.length !== nativeBytes(r)
		)
			throw bodyEditorUnavailable();
	};
	const rasterByHostKey = new Map(flat.map((r) => [key(r.frame, r.piece.key), r]));
	const rowsPerLayer = new Map<Layer, number>();
	for (const { layer } of pieces.values())
		rowsPerLayer.set(layer, (rowsPerLayer.get(layer) ?? 0) + 1);
	const splitRows = new Set([...rowsPerLayer].filter(([, n]) => n > 1).map(([layer]) => layer));
	let boundPolicy: EditPolicy | undefined;
	const session: HostSessionInput = {
		title: manifest.name,
		width: bounds.w,
		height: bounds.h,
		layers: [...pieces.values()].sort(compare).map(({ key, item, layer, z }) => {
			const depth = splitRows.has(layer) ? (z > standingLayer.z ? 'front' : 'behind') : undefined;
			return {
				key,
				visible: pieceVisible(item, layer),
				name:
					options.layerName?.(item, layer, depth) ??
					[item.layers.length === 1 ? item.name : `${item.name} · ${layer.id}`, depth]
						.filter(Boolean)
						.join(' · ')
			};
		}),
		frames: [...rastersByFrame.keys()].map((key) => ({ key })),
		cels: flat.map((r) => ({
			frame: r.frame,
			layer: r.piece.key,
			...rect(r),
			data: restoredImage(r)?.data
		})),
		palette: paintSwatches([...colors]),
		drafts: options.drafts,
		target: { frame: initialRaster.frame, layer: initialRaster.piece.key },
		policy: {
			preset: 'fixed-structure',
			writable: (address) => boundPolicy?.writable?.(address) ?? false,
			moveGroup: (address) => boundPolicy?.moveGroup?.(address) ?? [],
			previewPaint: (proposal) => boundPolicy?.previewPaint?.(proposal),
			preflight: (proposal) => boundPolicy?.preflight?.(proposal)
		}
	};

	function bind(
		mapping: HostSessionMapping,
		getMoveRange?: () => UnifiedMoveRange | undefined,
		getContext?: () => UnifiedContext | undefined
	) {
		const addressOf = (r: Raster): CelAddress => ({
			frameId: mapping.frames[r.frame],
			layerId: mapping.layers[r.piece.key]
		});
		const rasterByAddress = new Map(
			flat.map((r) => {
				const { frameId, layerId } = addressOf(r);
				return [key(frameId, layerId), r];
			})
		);
		const lookup = ({ frameId, layerId }: CelAddress) => rasterByAddress.get(key(frameId, layerId));
		const frameKeyById = new Map(Object.entries(mapping.frames).map(([key, id]) => [id, key]));
		const pieceById = new Map(
			[...pieces.values()].map((piece) => [mapping.layers[piece.key], piece])
		);
		const contextByKey = new Map(contexts.map((c) => [c.key, c]));

		function locate(address: CelAddress) {
			const frameKey = frameKeyById.get(address.frameId);
			if (frameKey === undefined) return;
			const source = frameSources.get(frameKey);
			if (!source) return;
			const raster = lookup(address);
			const piece = pieceById.get(address.layerId);
			return {
				...source,
				frameKey,
				itemId: piece?.item.id,
				layerId: piece?.layer.id,
				hasCel: raster !== undefined,
				writable: raster?.writable ?? false
			};
		}

		function target(
			context: UnifiedContext,
			occurrence: number,
			itemId = intent.itemId,
			layerId?: string
		) {
			const position = context.occurrences[occurrence];
			if (!position) return;
			const { frameKey: frame } = position;
			const rows = layersAt(position);
			const found =
				rows.find((r) => r.piece.item.id === itemId && r.piece.layer.id === layerId) ??
				rows.find((r) => r.piece.item.id === itemId && r.piece.layer.role === 'fg') ??
				rows.find((r) => r.piece.item.id === itemId);
			if (found) return addressOf(found);
			// Keep uncovered artwork on its own layer so the host policy refuses edits to the missing cel.
			const itemRows = [...pieceById].filter(([, piece]) => piece.item.id === itemId);
			const emptyRow =
				itemRows.find(([, piece]) => piece.layer.id === layerId) ??
				itemRows.find(([, piece]) => piece.layer.role === 'fg') ??
				itemRows[0];
			if (emptyRow) return { frameId: mapping.frames[frame], layerId: emptyRow[0] };
			const base = rows.find((r) => r.piece.item === body && r.piece.layer === bodyLayer);
			return base ? addressOf(base) : undefined;
		}

		const linkedByFacing = new Map<UnifiedContext['facing'], WeakMap<Raster, boolean>>();

		function linkedRaster(raster: Raster, context: UnifiedContext): boolean {
			if (context.facing === context.sourceFacing) return true;
			let cache = linkedByFacing.get(context.facing);
			if (!cache) linkedByFacing.set(context.facing, (cache = new WeakMap()));
			const cached = cache.get(raster);
			if (cached !== undefined) return cached;
			const source = frameSources.get(raster.frame);
			const linked =
				!!source &&
				mirrorFollowsSource(
					raster.piece.layer,
					images,
					source.clip,
					context.sourceFacing,
					context.facing,
					source.cell
				);
			cache.set(raster, linked);
			return linked;
		}

		function movePlan(address: CelAddress, range = getMoveRange?.()) {
			const raster = lookup(address);
			if (!raster?.writable) return;
			const context = range ? contextByKey.get(range.contextKey) : getContext?.();
			const position = (entry: UnifiedOccurrence) =>
				entry.frameKey === raster.frame || entry.alternateKey === raster.frame;
			const groupFor = (entry: UnifiedOccurrence) => {
				// Move takes the item's hand layers together; its stowed look moves on its own.
				const stowed = (r: Raster) => r.piece.layer.id === 'stow';
				const parts = layersAt(entry).filter(
					(r) => r.piece.item === raster.piece.item && stowed(r) === stowed(raster)
				);
				return parts.every(
					(part) =>
						part.writable &&
						(!context || frameSources.get(part.frame)?.linkedFacing || linkedRaster(part, context))
				)
					? parts
					: undefined;
			};
			if (!range) {
				const entry = context?.occurrences.find(position) ?? {
					frameKey: raster.frame,
					cell: 0,
					duration: 0
				};
				return groupFor(entry)?.map(addressOf);
			}
			const { start, end, occurrence } = range;
			if (
				!context ||
				![start, end, occurrence].every(Number.isInteger) ||
				start < 0 ||
				end >= context.occurrences.length ||
				occurrence < start ||
				occurrence > end ||
				!context.occurrences[occurrence] ||
				!position(context.occurrences[occurrence])
			)
				return;
			const frames = new Map(context.occurrences.slice(start, end + 1).map((o) => [o.frameKey, o]));
			const batch = [...frames.values()].map(groupFor);
			if (batch.some((parts) => !parts?.length)) return;
			return batch.flatMap((parts) => parts!.map(addressOf));
		}

		function validatePixels(proposal: EditProposal) {
			for (const change of proposal.changes) {
				if (change.kind !== 'pixels') continue;
				if (lookup(change)?.piece.item !== body) continue;
				const data = proposal.readProposed(change)?.data;
				if (data && !data.some((alpha, index) => index % 4 === 3 && alpha !== 0))
					return options.messages?.bodyEmpty ?? false;
			}
		}

		let moveTargets: Set<string> | undefined;
		boundPolicy = {
			writable: (address) => lookup(address)?.writable === true,
			// The editor always includes the active cel. Recheck the batch so an invalid scope cannot become a single-cel write.
			moveGroup(address) {
				const batch = movePlan(address);
				moveTargets = batch && new Set(batch.map(({ frameId, layerId }) => key(frameId, layerId)));
				return batch ?? [];
			},
			previewPaint: validatePixels,
			preflight(proposal) {
				if (
					proposal.origin === 'user' &&
					proposal.label === 'Move' &&
					proposal.changes.some(
						(change) =>
							change.kind === 'pixels' && !moveTargets?.has(key(change.frameId, change.layerId))
					)
				)
					return options.messages?.moveRange ?? false;
				return validatePixels(proposal);
			}
		};

		const clips: Clip[] = contexts
			.filter((c) => !c.standing && c.clip !== DEFAULT_MOVE)
			.map((c) => ({
				key: c.key,
				name: c.name,
				occurrences: c.occurrences.map(({ frameKey, alternateKey, duration }) => ({
					frameId: mapping.frames[frameKey],
					alternateFrameId: alternateKey ? mapping.frames[alternateKey] : undefined,
					duration
				}))
			}));

		function linkedTarget(context: UnifiedContext, address: CelAddress): boolean {
			const raster = lookup(address);
			const source = raster && frameSources.get(raster.frame);
			return !!(
				raster &&
				source &&
				source.facing === context.sourceFacing &&
				source.clip === context.clip &&
				source.standing === context.standing &&
				(source.standing || linkedRaster(raster, context))
			);
		}

		function display(
			context: UnifiedContext,
			readCel: ReadCel,
			layerViews?: () => readonly Pick<HostLayerInfo, 'id' | 'opacity' | 'visible'>[]
		): DisplaySource | null {
			if (context.facing === context.sourceFacing) return null;
			const occurrenceByFrame = new Map(
				context.occurrences.flatMap((entry) => [
					[entry.frameKey, entry] as const,
					...(entry.alternateKey ? [[entry.alternateKey, entry] as const] : [])
				])
			);
			return {
				editable(address) {
					const raster = lookup(address);
					// The controller policy guards protected raster tools and Standing uses host Joints.
					const source = raster && frameSources.get(raster.frame);
					if (
						!raster ||
						(!linkedTarget(context, address) &&
							!(source?.linkedFacing && occurrenceByFrame.has(raster.frame)))
					)
						return null;
					return { reflectX: { x: bounds.x - raster.bounds.x, width: raster.bounds.w } };
				},
				render(frameId) {
					const entry = occurrenceByFrame.get(frameKeyById.get(frameId) ?? '');
					const source = entry && frameSources.get(entry.frameKey);
					const output = makeImg(bounds.w, bounds.h);
					if (
						source &&
						entry &&
						source.facing === context.sourceFacing &&
						source.clip === context.clip &&
						source.standing === context.standing
					) {
						const rows = layersAt(entry);
						if (source.standing) {
							const reference = rows.find(
								({ piece }) => piece.item === body && piece.layer === standingLayer
							);
							if (reference?.image)
								over(
									output,
									flipH(reference.image),
									bounds.x - reference.bounds.x,
									bounds.y - reference.bounds.y
								);
						} else {
							const views = new Map(layerViews?.().map((view) => [view.id, view]));
							const equipped: Preset['items'] = {};
							const layerImages: NonNullable<Project['layerImages']> = new Map();
							const visibility = new Map<Layer, number>();
							const viewItems = items.map((item) => {
								const layers = item.layers.map((layer) => {
									const raster = rows.find((r) => r.piece.item === item && r.piece.layer === layer);
									const view = raster && views.get(mapping.layers[raster.piece.key]);
									if (!(view?.visible ?? pieceVisible(item, layer))) return layer;
									const current = raster?.writable ? readCel(addressOf(raster)) : undefined;
									if (
										!current ||
										!raster ||
										matches(current.data, raster.image) ||
										(item !== body &&
											!frameSources.get(raster.frame)?.linkedFacing &&
											!linkedRaster(raster, context))
									) {
										visibility.set(layer, view?.opacity ?? 1);
										return layer;
									}
									const hash: Sha256 = 'sha256:editor-mirror-draft';
									const clipRows = layer.cells?.[source.clip];
									const row = [...(clipRows?.[context.facing] ?? [])];
									row[source.cell] = hash;
									const draftLayer = {
										...layer,
										cells: { ...layer.cells, [source.clip]: { ...clipRows, [context.facing]: row } }
									};
									layerImages.set(
										draftLayer,
										new Map([
											[
												hash,
												flipH({
													w: current.width,
													h: current.height,
													data: current.data
												})
											]
										])
									);
									visibility.set(draftLayer, view?.opacity ?? 1);
									return draftLayer;
								});
								if (
									layers.some((layer) => visibility.has(layer)) &&
									(!equipped[item.slot] || item === selectedItem)
								)
									equipped[item.slot] = item.id;
								const revealSlot = intent.outfit?.revealSlot;
								return revealSlot
									? {
											...item,
											layers,
											hides: hidesOf(manifest, item).filter((slot) => slot !== revealSlot)
										}
									: { ...item, layers };
							});
							const view = { manifest: { ...manifest, items: viewItems }, images, layerImages };
							const draws = [
								...dollPixels(view, equipped, source.clip, context.facing, source.cell)
							];
							const hidden = hiddenSlots(view.manifest, wornItems(view.manifest, equipped));
							// The outfit compositor has one item per slot. The editor can explicitly
							// show other layers in that slot, so include them as editable overlays.
							for (const item of viewItems) {
								const worn = equipped[item.slot];
								if (
									!worn ||
									worn === item.id ||
									hidden.has(item.slot) ||
									item.id === manifest.rig.baseItem
								)
									continue;
								if (!item.layers.some((layer) => visibility.has(layer))) continue;
								const alternate = { ...equipped, [item.slot]: item.id };
								for (const draw of dollPixels(
									view,
									alternate,
									source.clip,
									context.facing,
									source.cell
								))
									if (draw.item.id === item.id) draws.push(draw);
							}
							for (const draw of draws.sort(compareDraws(manifest))) {
								const opacity = visibility.get(draw.layer);
								if (!opacity) continue;
								const { image, frame } = draw;
								const rgba = opacity === 1 ? image : { ...image, data: image.data.slice() };
								if (opacity !== 1)
									for (let i = 3; i < rgba.data.length; i += 4)
										rgba.data[i] = Math.round(rgba.data[i] * opacity);
								over(output, rgba, bounds.x - frame.x, bounds.y - frame.y);
							}
						}
					}
					return { width: output.w, height: output.h, data: output.data };
				}
			};
		}

		/** Compare against this session's last acknowledged publication when saving again. */
		function edits(cels: Iterable<SourceCelCopy>, accepted = project): UnifiedRasterEdit[] {
			const candidates = new Map<Raster, SourceCelCopy>();
			const changedGroups = new Set<string>();
			const baselines = new Map<Raster, Img | null>();
			const baseline = (r: Raster, source: FrameSource) => {
				if (accepted === project) return r.image;
				if (baselines.has(r)) return baselines.get(r)!;
				const item = accepted.manifest.items.find(({ id }) => id === r.piece.item.id);
				const layer = item && artLayer(item, r.piece.layer.id);
				if (!item || !layer) throw bodyEditorUnavailable();
				const geometry = layerFrame(accepted.manifest.rig, layer);
				if (
					geometry.x !== r.bounds.x ||
					geometry.y !== r.bounds.y ||
					geometry.w !== r.bounds.w ||
					geometry.h !== r.bounds.h
				)
					throw bodyEditorUnavailable();
				const image = nativeSource(accepted, item, layer, source, r.bounds);
				if (image === undefined) throw bodyEditorUnavailable();
				baselines.set(r, image);
				return image;
			};
			for (const cel of cels) {
				if (!cel.frameKey || !cel.layerKey) continue;
				const r = rasterByHostKey.get(key(cel.frameKey, cel.layerKey));
				if (!r?.writable) continue;
				validCel(r, cel);
				candidates.set(r, cel);
				const source = frameSources.get(r.frame)!;
				if (!matches(cel.data, baseline(r, source)))
					changedGroups.add(groupKey({ ...source, itemId: r.piece.item.id }));
			}
			return [...changedGroups].map((id) => {
				const group = groups.get(id)!;
				return {
					...group.target,
					pieces: new Map(
						group.rasters.map((r) => {
							const cel = candidates.get(r);
							if (!cel) throw bodyEditorUnavailable();
							const image = { w: cel.width, h: cel.height, data: cel.data };
							return [
								r.piece.layer.id,
								frameSources.get(r.frame)?.linkedFacing ? flipH(image) : image
							];
						})
					)
				};
			});
		}

		/** Expand a sparse set from commit events to the complete native save groups. */
		function readEdits(addresses: Iterable<CelAddress>, readCel: ReadCel, accepted = project) {
			const changed = new Set<Raster>();
			for (const address of addresses) {
				const r = lookup(address);
				if (!r?.writable) continue;
				const source = frameSources.get(r.frame)!;
				for (const part of groups.get(groupKey({ ...source, itemId: r.piece.item.id }))!.rasters)
					changed.add(part);
			}
			return edits(
				[...changed].map((r) => {
					const cel = readCel(addressOf(r));
					if (!cel) throw bodyEditorUnavailable();
					return cel;
				}),
				accepted
			);
		}

		function restoredAddresses(edits: readonly UnifiedRasterEdit[]) {
			return edits.flatMap((edit) => groups.get(groupKey(edit))?.rasters.map(addressOf) ?? []);
		}

		return {
			clips,
			target,
			locate,
			linkedTarget,
			display,
			edits,
			readEdits,
			restoredAddresses,
			movePlan
		};
	}

	return { projectId: intent.projectId, bounds, session, contexts, initial, memory, bind };
}
