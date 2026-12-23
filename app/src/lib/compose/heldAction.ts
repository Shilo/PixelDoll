import { components } from '../image/chroma.ts';
import { makeImg, type Img } from '../image/png.ts';
import { maskOf } from '../image/similarity.ts';
import { hasPixels } from '../rig/normalize.ts';
import {
	actionFragment,
	cellImg,
	compareDraws,
	layerFrame,
	layerOffset,
	resolveZ,
	type Frame
} from '../runtime/paperdoll.js';
import type { CellKey, DirectionName, Layer, Project, Sha256 } from '../store/manifest.ts';
import { FollowImages } from './follow.ts';

const views = new WeakMap<Project, Map<string, Project>>();
const prefix = 'held-action:';

/** Only changed attack layers need a separate upper sheet. */
export const hasHeldAction = (layer: Layer, clip: string) =>
	Object.values(layer.cells?.[clip] ?? {}).some((row) => row?.some((h) => h?.startsWith(prefix)));

/** Registered leg images in the back layer's coordinate system. Keep both halves unchanged
 * if even one covered pixel falls outside the front canvas. */
function liftBlade(
	bg: Img,
	pixels: number[],
	back: Frame,
	front: Frame,
	legs: { image: Img; x: number; y: number }[]
) {
	let split: { fg: Img; bg: Img } | undefined;
	for (const pixel of pixels) {
		const x = pixel % bg.w,
			y = Math.floor(pixel / bg.w);
		if (
			!legs.some(({ image, x: dx, y: dy }) => {
				const X = x + dx,
					Y = y + dy;
				return (
					X >= 0 && X < image.w && Y >= 0 && Y < image.h && image.data[(Y * image.w + X) * 4 + 3]
				);
			})
		)
			continue;
		const X = x - back.x + front.x,
			Y = y - back.y + front.y;
		if (X < 0 || Y < 0 || X >= front.w || Y >= front.h) return;
		split ??= { fg: makeImg(front.w, front.h), bg: { ...bg, data: bg.data.slice() } };
		split.fg.data.set(bg.data.subarray(pixel * 4, pixel * 4 + 4), (Y * front.w + X) * 4);
		split.bg.data.fill(0, pixel * 4, pixel * 4 + 4);
	}
	return split;
}

/** A followed blade entirely beside the attack may be in the path of a walking knee. Give just
 * those pixels the same depth they would have if the knee had been in the attack frame. An upper
 * sheet is shared across gait cells, so take the union in attack coordinates. Never replace the
 * ordinary view: full attacks, walking and Standing must keep their original layer order. */
export function heldActionView(
	project: Project,
	walk: readonly string[],
	attacks: readonly string[],
	waist: number,
	live?: { facing: DirectionName; worn: string[] }
): Project {
	let cache = views.get(project);
	if (!cache) views.set(project, (cache = new Map()));
	const key = JSON.stringify([walk, attacks, waist, live]);
	const known = cache.get(key);
	if (known) return known;
	const m = project.manifest;
	const { rig } = m;
	const directions = live ? rig.directions.filter((d) => d.id === live.facing) : rig.directions;
	const body = m.items.find((it) => it.id === rig.baseItem);
	if (!body || body.layers.length !== 1) return project;
	const base = body.layers[0];
	const order = compareDraws(m);
	const bodySlot = m.slots.find((s) => s.id === body.slot);
	const images = new FollowImages(project.images);
	const layerImages = new Map(project.layerImages);
	const lower = new Map<DirectionName, ReturnType<typeof legs>>();
	function legs(direction: DirectionName) {
		return rig.animations
			.filter((a) => walk.includes(a.id))
			.flatMap(({ id: clip, frames }) =>
				[...new Set(frames.map((f) => f.cell))].flatMap((cell) => {
					const fragment = actionFragment(project, { clip, direction, cell }, waist, 'lower');
					return fragment ? [{ fragment, z: resolveZ(bodySlot, base, clip, direction, cell) }] : [];
				})
			);
	}
	const clips = new Set(attacks);
	const items = m.items.map((item) => {
		if (live && !live.worn.includes(item.id)) return item;
		const slot = m.slots.find((s) => s.id === item.slot);
		if (
			slot?.class !== 'held' ||
			// An item kept in the hand while stowed (compose/stow.ts) is the same pair under its stowed ID.
			(item.variantOf && !item.stowed) ||
			item.frameEdits?.length ||
			m.slots.some((s) => s.clips?.includes(item.slot))
		)
			return item;
		const front = item.layers.find((l) => l.role === 'fg');
		const back = item.layers.find((l) => l.role === 'bg');
		if (!front || !back) return item;
		const ff = layerFrame(rig, front),
			fb = layerFrame(rig, back);
		let changed: Layer[] | undefined;
		let coverage: Set<CellKey> | undefined;
		for (const clip of clips)
			for (const { id: direction, mirrorOf } of directions) {
				// Inherit the follow recipe, but evaluate depth and knee overlap in the actual facing.
				const source =
					mirrorOf && !back.cells?.[clip]?.[direction] && !front.cells?.[clip]?.[direction]
						? mirrorOf
						: direction;
				const row = back.cells?.[clip]?.[source];
				const fg = front.cells?.[clip]?.[source];
				if (!row || !fg) continue;
				row.forEach((hash, cell) => {
					// Joint follow gives the pair a shared recipe only when it owns both halves and
					// the body lies between them. Authored, partial and independent mirror rows keep their split.
					if (!hash?.startsWith('follow:') || fg[cell] !== `${hash}>${front.id}`) return;
					const ahead = cellImg(project, front, clip, direction, cell);
					if (!ahead || hasPixels(ahead)) return;
					const bg = cellImg(project, back, clip, direction, cell);
					if (!bg) return;
					// Separate ends disappearing behind the body can be deliberate.
					const pieces = components(maskOf(bg), bg.w, bg.h);
					if (pieces.length !== 1) return;
					const top = actionFragment(project, { clip, direction, cell }, waist, 'upper');
					if (!top) return;
					if (!lower.has(direction)) lower.set(direction, legs(direction));
					const behind = { item, layer: back, z: resolveZ(slot, back, clip, direction, cell) };
					const aheadOfBody = {
						item,
						layer: front,
						z: resolveZ(slot, front, clip, direction, cell)
					};
					const gaits = lower
						.get(direction)!
						.filter(({ z }) => {
							const leg = { item: body, layer: base, z };
							return order(behind, leg) < 0 && order(leg, aheadOfBody) < 0;
						})
						.map(({ fragment }) => {
							const offset = layerOffset(fragment, top);
							return {
								image: fragment.image,
								x: rig.pivot.x - fb.x + offset.x,
								y: rig.pivot.y - fb.y + offset.y
							};
						});
					const split = liftBlade(bg, pieces[0], fb, ff, gaits);
					if (!split) return;
					changed ??= item.layers.map((layer) => {
						const copy = { ...layer, cells: structuredClone(layer.cells) };
						const owned = layerImages.get(layer);
						if (owned) layerImages.set(copy, owned);
						return copy;
					});
					for (const [layer, image] of [
						[front, split.fg],
						[back, split.bg]
					] as const) {
						const rows = changed[item.layers.indexOf(layer)].cells![clip]!;
						const imageKey = (dir: DirectionName, i: number) =>
							`${prefix}${item.id}/${layer.id}/${clip}/${dir}/${i}` as Sha256;
						// A changed source must not leak into a mirror with its own depth overrides.
						// Keep all untouched cells, including artwork drawn on just one half.
						for (const facing of directions) {
							if (facing.mirrorOf !== source || rows[facing.id]) continue;
							rows[facing.id] = row.map((_, i) => {
								// An explicit row no longer inherits its source's coverage in Play mode.
								if (item.coverage?.includes(`${clip}/${source}/${i}`)) {
									coverage ??= new Set(item.coverage);
									coverage.add(`${clip}/${facing.id}/${i}`);
								}
								const original = cellImg(project, layer, clip, facing.id, i);
								if (!original) return null;
								const key = imageKey(facing.id, i);
								images.set(key, original);
								return key;
							});
						}
						const id = imageKey(direction, cell);
						images.set(id, image);
						rows[direction]![cell] = id;
					}
				});
			}
		return changed
			? { ...item, layers: changed, coverage: coverage ? [...coverage] : item.coverage }
			: item;
	});
	const result = items.every((item, i) => item === m.items[i])
		? project
		: {
				...project,
				images,
				layerImages,
				manifest: { ...m, items }
			};
	const oldest = cache.keys().next().value;
	if (cache.size >= 8 && oldest !== undefined) cache.delete(oldest);
	cache.set(key, result);
	return result;
}
