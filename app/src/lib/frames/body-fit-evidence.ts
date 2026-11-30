import { hidesOf, layerFrame, resolveZ } from '../compose/compose.ts';
import { stableStringify } from '../image/hash.ts';
import { flipH } from '../rig/mirror.ts';
import { cellHash, type DirectionName, type Sha256 } from '../rig/rig.ts';
import { artworkHashPattern, matchesArtworkSize } from '../store/artwork.ts';
import type { CellKey, Item, Layer, Manifest, Project } from '../store/manifest.ts';

export interface FittingScope {
	key: CellKey;
	revisionId: string;
	beforeBody: Sha256 | null;
	afterBody: Sha256;
}

export interface ExactFittingReceipt extends FittingScope {
	kind: 'exact-compatible';
	itemId: string;
	binding: string;
}

type FittingImage = {
	hash: Sha256;
	frame: ReturnType<typeof layerFrame>;
};

export const fittingArtworkHash = (value: unknown): value is Sha256 =>
	typeof value === 'string' && value.startsWith('sha256:') && artworkHashPattern.test(value);

/** Resolve the display address against the same stored-row precedence as the compositor. */
export function fittingEvidence(
	manifest: Manifest,
	item: Item,
	scope: FittingScope,
	coverage: ReadonlySet<CellKey>
) {
	const [anim, dir, index] = scope.key.split('/') as [string, DirectionName, string];
	const cell = Number(index);
	const { rig } = manifest;
	const clip = rig.animations.find(({ id }) => id === anim);
	const direction = rig.directions.find(({ id }) => id === dir);
	const mirroredFrom = direction?.mirrorOf;
	const mirror = mirroredFrom && rig.directions.find(({ id }) => id === mirroredFrom);
	const body = manifest.items.find(({ id }) => id === rig.baseItem);
	const main = body?.layers.find(({ id }) => id === 'main');
	const slot = manifest.slots.find(({ id }) => id === item.slot);
	if (
		!clip ||
		!direction ||
		(direction.mirrorOf && (!mirror || mirror.mirrorOf)) ||
		!Number.isInteger(cell) ||
		cell < 0 ||
		cell >= clip.cells ||
		scope.key !== `${anim}/${dir}/${cell}` ||
		!body ||
		!main ||
		body.baseHash !== rig.baseHash ||
		!slot ||
		!item.layers.length
	)
		return;

	const inherited = mirroredFrom ?? dir;
	function addressed(layer: Layer) {
		const rows = layer.cells?.[anim];
		const source = rows?.[dir] ? dir : inherited;
		const hash = rows?.[source]?.[cell];
		const frame = layerFrame(rig, layer);
		if (
			(hash !== null && !fittingArtworkHash(hash)) ||
			!Number.isSafeInteger(frame.w) ||
			!Number.isSafeInteger(frame.h) ||
			frame.w < 1 ||
			frame.h < 1 ||
			!Number.isInteger(frame.x) ||
			!Number.isInteger(frame.y)
		)
			return;
		return { id: layer.id, source, hash, frame };
	}

	const bodyFrame = addressed(main);
	if (!bodyFrame?.hash || (bodyFrame.source === dir && bodyFrame.hash !== scope.afterBody)) return;
	const layers = [];
	const images: FittingImage[] = [{ hash: bodyFrame.hash, frame: bodyFrame.frame }];
	for (const layer of item.layers) {
		const view = addressed(layer);
		// A baked layer needs coverage for its own address. A reflected layer can inherit it.
		if (!view) return;
		const covered: CellKey = coverage.has(scope.key) ? scope.key : `${anim}/${view.source}/${cell}`;
		if (!coverage.has(covered)) return;
		layers.push({ ...view, covered, role: layer.role, z: resolveZ(slot, layer, anim, dir, cell) });
		if (view.hash) images.push({ hash: view.hash, frame: view.frame });
	}
	const cutRows = item.baseCut?.[anim];
	const cutSource = cutRows?.[dir] ? dir : inherited;
	const cut = cutRows?.[cutSource]?.[cell] ?? null;
	if (
		cut !== null &&
		(!Array.isArray(cut) ||
			cut.some(
				(pixel) => !Number.isInteger(pixel) || pixel < 0 || pixel >= rig.cell.w * rig.cell.h
			))
	)
		return;

	return {
		binding: stableStringify({
			body: bodyFrame,
			baseHash: item.baseHash,
			layers,
			cut: cut && { source: cutSource, pixels: cut },
			slot: item.slot,
			mirror: item.mirror,
			hides: hidesOf(manifest, item),
			tucks: slot.clips
		}),
		images,
		reflected: bodyFrame.source !== dir
	};
}

/** Verify decoded original pixels. Native dimensions are part of the evidence because cell hashes
 * cover pixel bytes alone. Share the hash cache only for a single immutable image snapshot. */
export async function verifiedFittingImage(
	images: Project['images'],
	hash: Sha256,
	frame: Pick<FittingImage['frame'], 'w' | 'h'>,
	verified: Set<Sha256>
) {
	const image = images.get(hash);
	if (
		!image ||
		!matchesArtworkSize(image, frame) ||
		image.data.length !== frame.w * frame.h * 4 ||
		(!verified.has(hash) && (await cellHash(image)) !== hash)
	)
		return;
	verified.add(hash);
	return image;
}

export async function verifyFittingEvidence(
	images: Project['images'],
	scope: FittingScope,
	evidence: NonNullable<ReturnType<typeof fittingEvidence>>,
	{ verified, displayed }: { verified: Set<Sha256>; displayed: Map<string, Sha256 | null> }
) {
	const [base, ...gear] = evidence.images;
	const body = await verifiedFittingImage(images, base.hash, base.frame, verified);
	if (!body) return false;
	const key = `${base.hash}/${base.frame.w}/${base.frame.h}/${evidence.reflected}`;
	// Many wardrobe items can cite the same displayed body. Derive and hash a reflection once.
	if (!displayed.has(key)) {
		const visible = body.data.some((value, index) => index % 4 === 3 && value !== 0);
		displayed.set(
			key,
			visible ? (evidence.reflected ? await cellHash(flipH(body)) : base.hash) : null
		);
	}
	if (displayed.get(key) !== scope.afterBody) return false;
	for (const { hash, frame } of gear)
		if (!(await verifiedFittingImage(images, hash, frame, verified))) return false;
	return true;
}
