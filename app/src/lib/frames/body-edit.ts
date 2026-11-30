import { layerFrame } from '../compose/compose.ts';
import type { Img } from '../image/png.ts';
import { observedKeypoints } from '../items/items.ts';
import { flipH } from '../rig/mirror.ts';
import {
	ANCHORS,
	cellHash,
	DEFAULT_MOVE,
	matchesStanding,
	type DirectionName,
	type Sha256
} from '../rig/rig.ts';
import { reviewedSeatPoint } from '../rig/riderSeat.ts';
import type { CellKey, Item, Project } from '../store/manifest.ts';
import type { LayerId } from './fix.ts';

interface BodyCell {
	clip: string;
	direction: DirectionName;
	cell: number;
}

function nativeSize(image: Img | undefined, { w, h }: Pick<Img, 'w' | 'h'>): image is Img {
	return !!image && image.w === w && image.h === h && image.data.length === w * h * 4;
}

function fittingAt(project: Project, item: Item, target: BodyCell, mirrorOf?: DirectionName) {
	const { rig } = project.manifest;
	const { clip, direction, cell } = target;
	const key: CellKey = `${clip}/${direction}/${cell}`;
	const sourceKey: CellKey | undefined = mirrorOf ? `${clip}/${mirrorOf}/${cell}` : undefined;
	const coverage = item.coverage?.includes(key)
		? key
		: sourceKey && item.coverage?.includes(sourceKey)
			? sourceKey
			: undefined;
	const layers = item.layers.map((layer) => {
		const rows = layer.cells?.[clip];
		const source = rows?.[direction] ? direction : (mirrorOf ?? direction);
		const hash = rows?.[source]?.[cell];
		const frame = layerFrame(rig, layer);
		const available = hash === null || (!!hash && nativeSize(project.images.get(hash), frame));
		return { id: layer.id, source, hash, frame, available };
	});
	const current = item.status === 'accepted' && item.baseHash === rig.baseHash;
	const complete = !!coverage && layers.length > 0 && layers.every(({ available }) => available);
	const cuts = item.baseCut?.[clip];
	const cutSource = cuts?.[direction] ? direction : (mirrorOf ?? direction);
	return {
		itemId: item.id,
		key,
		coverage,
		status: item.status,
		baseHash: item.baseHash,
		impact: !complete ? ('missing' as const) : current ? ('review' as const) : ('stale' as const),
		layers,
		cut: { source: cutSource, before: cuts?.[cutSource]?.[cell]?.slice() },
		// Stored generation lineage. The raster edit does not rewrite these bindings.
		anchorCell: item.anchorCell === key ? item.anchorCell : undefined,
		standing: item.standing === clip && cell === 0
	};
}

/** Plan a single general-purpose edit of existing non-Standing body artwork, without changing the project.
 * The source address is an actual cell index. Derived directions must be selected through their source.
 * Only stored rows produce writes or new images. An undefined storedBefore marks a virtual mirror.
 * Returns null for identical native bytes. Publication must recheck the inputs and enforce fitting/structural gates.
 */
export async function planBodyEdit(project: Project, target: BodyCell, before: Img, after: Img) {
	const { manifest, images } = project;
	const { rig } = manifest;
	const body = manifest.items.find(({ id }) => id === rig.baseItem);
	const layer = body?.layers.find(({ id }) => id === 'main');
	const clip = rig.animations.find(({ id }) => id === target.clip);
	const direction = rig.directions.find(({ id }) => id === target.direction);
	const { cell } = target;
	if (
		!layer ||
		!clip ||
		clip.id === DEFAULT_MOVE ||
		!direction ||
		direction.mirrorOf ||
		(cell === 0 && clip.sources?.[direction.id]?.motion === 'imported-rest') ||
		!Number.isInteger(cell) ||
		cell < 0 ||
		cell >= clip.cells
	)
		throw new Error('Expected an existing non-Standing body source cell.');

	const frame = layerFrame(rig, layer);
	const rows = layer.cells?.[clip.id];
	const sourceHash = rows?.[direction.id]?.[cell];
	if (matchesStanding(rig, clip, direction.id, sourceHash))
		throw new Error('Expected an existing non-Standing body source cell.');
	const source = sourceHash ? images.get(sourceHash) : undefined;
	if (
		!sourceHash ||
		!nativeSize(source, frame) ||
		!nativeSize(before, frame) ||
		!nativeSize(after, frame) ||
		!before.data.every((byte, i) => byte === source.data[i])
	)
		throw new Error('Body edit must match the stored source and its native dimensions.');
	if (after.data.every((byte, i) => byte === source.data[i])) return null;

	const next = { ...after, data: after.data.slice() };
	const mirrors = rig.directions.filter(({ mirrorOf }) => mirrorOf === direction.id);
	const flipped = mirrors.length ? flipH(next) : undefined;
	const inherited = mirrors.some(({ id }) => !rows?.[id]) ? flipH(source) : undefined;
	const [verifiedSourceHash, afterHash, flippedHash, inheritedHash] = await Promise.all([
		cellHash(source),
		cellHash(next),
		flipped && cellHash(flipped),
		inherited && cellHash(inherited)
	]);
	if (verifiedSourceHash !== sourceHash)
		throw new Error('The body source pixels do not match their stored hash.');
	const writes: { key: CellKey; layerId: LayerId; before: Sha256 | null; after: Sha256 }[] = [];
	const newImages = new Map<Sha256, Img>();
	const equipment = manifest.items.filter(
		(item) => item.slot !== 'body' && !item.variantOf && item.status !== 'draft'
	);
	const impact = [direction, ...mirrors].map(({ id, mirrorOf }) => {
		const key: CellKey = `${clip.id}/${id}/${cell}`;
		const row = rows?.[id];
		const storedBefore = row?.[cell];
		if (
			(row && storedBefore === undefined) ||
			(storedBefore && !nativeSize(images.get(storedBefore), frame))
		)
			throw new Error(`Body cell ${key} has invalid stored artwork.`);
		const before = row ? (storedBefore ?? null) : inheritedHash!;
		const after = mirrorOf ? flippedHash! : afterHash;
		const rasterChanged = before !== after;
		if (rasterChanged && storedBefore !== undefined) {
			writes.push({ key, layerId: layer.id, before: storedBefore, after });
			newImages.set(after, mirrorOf ? flipped! : next);
		}

		// Observations on a derived direction can depend on the source even if its baked pixels already match.
		const poseDirection = clip.sources?.[id] ? id : (mirrorOf ?? id);
		const observed = observedKeypoints(rig, clip.id, poseDirection, cell);
		const measured = clip.sources?.[poseDirection]?.measured?.[cell];
		const seat = cell === 0 ? reviewedSeatPoint(manifest, clip, id) : undefined;
		return {
			key,
			mirrorOf,
			storedBefore,
			before,
			after,
			fitting: rasterChanged
				? equipment.map((item) =>
						fittingAt(project, item, { clip: clip.id, direction: id, cell }, mirrorOf)
					)
				: [],
			observation:
				observed && (rasterChanged || poseDirection === direction.id)
					? {
							direction: poseDirection,
							basis: observed === measured ? ('measured' as const) : ('requested' as const),
							points: observed.map((point) => ({ ...point }))
						}
					: undefined,
			anchors: ANCHORS.flatMap((anchor) => {
				const track = rig.anchors?.[anchor]?.[clip.id];
				const own = track?.[id]?.[cell];
				// Layered actions use the source hip when a mirrored facing has no track value.
				const source = !own && mirrorOf && anchor === 'hip' ? mirrorOf : id;
				const point = track?.[source]?.[cell];
				return point && (rasterChanged || source !== id)
					? [{ anchor, source, point: [...point] as [number, number] }]
					: [];
			}),
			seat: rasterChanged && seat ? { ...seat } : undefined
		};
	});
	return {
		itemId: rig.baseItem,
		baseHash: rig.baseHash,
		rigGeometry: { cell: { ...rig.cell }, pivot: { ...rig.pivot } },
		frame,
		writes,
		images: newImages,
		impact,
		emptyBody: !next.data.some((value, index) => index % 4 === 3 && value !== 0)
	};
}

export type BodyEditPlan = NonNullable<Awaited<ReturnType<typeof planBodyEdit>>>;
