import { cellImg, drawList, layerFrame, type Draw } from '../../lib/compose/compose.ts';
import { layerCell, tucked } from '../../lib/runtime/paperdoll.js';
import type { DirectionName, Item, Project, Preset } from '../../lib/store/manifest.ts';
import { slotBracket } from '../creation/slotBracket.ts';
import { paintedPixels } from './bounds.ts';
import type { Box } from './geometry.ts';
import {
	drawnCells,
	presentationOutfit,
	type PresentationAvailability,
	type BodySequence,
	type RenderedPresentation
} from './presentation.ts';

type Composition = NonNullable<RenderedPresentation['composition']>;

/** Sample the same gear layers as composeCell, in coordinates relative to the rig pivot.
 * Keep the original image for mirrored layers so picking never has to flip a whole sheet. */
export function gearTargets(
	clip: string,
	direction: DirectionName,
	sequence?: BodySequence,
	fitting?: { available: PresentationAvailability; outfit: Preset['items'] }
) {
	const boxes = new Map<string, Box | null>();
	function read(project: Project, { layer }: Draw, cell: number) {
		const frame = layerFrame(project.manifest.rig, layer);
		const { image, source } = layerCell(project, layer, clip, direction, cell);
		if (!image) return null;
		let flip = false;
		for (let d: DirectionName | undefined = direction; d && d !== source;) {
			d = project.manifest.rig.directions.find((entry) => entry.id === d)?.mirrorOf;
			flip = !flip;
		}
		return { image, frame, flip };
	}
	function layers({ project, items, cell, stowed }: Composition) {
		const m = project.manifest;
		return drawList(m, items, clip, direction, cell, stowed)
			.reverse()
			.filter(({ item }) => (item.variantOf ?? item.id) !== m.rig.baseItem)
			.map((draw) => {
				const pixels = read(project, draw, cell);
				if (!pixels) return null;
				const { image, frame, flip } = pixels;
				// A tuck can only remove pixels. Avoid constructing a mask unless
				// the pointer reaches real ink on this layer, then reuse it for this pose.
				let masked: typeof image | null | undefined;
				function ink(col: number, row: number) {
					if (!image.data[(row * image.w + (flip ? image.w - 1 - col : col)) * 4 + 3]) return false;
					if (!draw.under.length) return true;
					if (masked === undefined)
						masked = tucked(
							project,
							flip ? cellImg(project, draw.layer, clip, direction, cell) : image,
							draw.layer,
							draw.under,
							clip,
							direction,
							cell
						);
					return !!masked?.data[(row * image.w + col) * 4 + 3];
				}
				return { draw, frame, image, ink };
			})
			.filter((layer) => layer !== null);
	}
	// Retain only the last sampled pose. Animation ticks alone never request a new one.
	let last: Composition | undefined, samples: ReturnType<typeof layers>;
	function at(
		pose: Composition,
		x: number,
		y: number,
		reach: number,
		painted = false
	): Item | null {
		if (last !== pose) {
			samples = layers(pose);
			last = pose;
		}
		let best: Item | null = null,
			nearest = Infinity;
		for (const { draw, image, frame, ink } of samples) {
			const u = x + frame.x,
				v = y + frame.y;
			const col = Math.floor(u),
				row = Math.floor(v);
			if (col >= 0 && col < image.w && row >= 0 && row < image.h && ink(col, row)) return draw.item;
		}
		if (reach <= 0) return painted ? behindBody(x, y) : null;
		// Measure distance to the painted squares in the small pointer neighborhood.
		// Frontmost wins ties. Never treat the empty interior of a swing as a hit.
		for (const { draw, image, frame, ink } of samples) {
			const u = x + frame.x,
				v = y + frame.y;
			for (
				let sy = Math.max(0, Math.ceil(v - reach) - 1);
				sy <= Math.min(image.h - 1, v + reach);
				sy++
			) {
				const dy = Math.max(0, sy - v, v - sy - 1);
				for (
					let sx = Math.max(0, Math.ceil(u - reach) - 1);
					sx <= Math.min(image.w - 1, u + reach);
					sx++
				) {
					if (!ink(sx, sy)) continue;
					const dx = Math.max(0, sx - u, u - sx - 1),
						d = dx * dx + dy * dy;
					if (d < nearest && d <= reach * reach) {
						nearest = d;
						best = draw.item;
					}
				}
			}
		}
		return best ?? (painted ? behindBody(x, y) : null);
	}
	// Some capes are cut out behind the torso. After nearby gear, bridge
	// only a painted body pixel between two edges of the same item on this row.
	function behindBody(x: number, y: number) {
		for (const { draw } of samples) {
			if ((draw.slot?.profile ?? draw.item.slot) !== 'back') continue;
			let left = false,
				right = false;
			for (const layer of samples) {
				if (layer.draw.item !== draw.item) continue;
				const row = Math.floor(y + layer.frame.y),
					col = Math.floor(x + layer.frame.x),
					{ w, h } = layer.image;
				if (row < 0 || row >= h) continue;
				for (let i = Math.min(w - 1, col - 1); !left && i >= 0; i--) left = layer.ink(i, row);
				for (let i = Math.max(0, col + 1); !right && i < w; i++) right = layer.ink(i, row);
				if (left && right) return draw.item;
			}
		}
		return null;
	}
	// Frame the item's own art, including portions covered by other layers.
	// Measuring a marker never composites or cuts the other frames.
	function bounds(pose: Composition, slot: string, key = pose.items[slot]): Box | null {
		const known = boxes.get(slot);
		if (known !== undefined) return known;
		let l = Infinity,
			t = Infinity,
			r = -Infinity,
			b = -Infinity;
		const { project, items, cell, stowed } = pose;
		const own = (d: Draw) => (d.item.variantOf ?? d.item.id) === key;
		// Depth can vary by cell, but order does not affect a union. Only carried
		// outfits can change which layers are present during the same sequence.
		const draws =
			fitting || !key
				? undefined
				: drawList(project.manifest, items, clip, direction, cell, stowed).filter(own);
		const cells = sequence ? drawnCells(sequence) : [cell];
		for (const index of new Set(cells)) {
			// Only an empty slot uses the New item landmarks. Hidden gear stays hidden.
			if (!key) {
				const { manifest } = project;
				const box = slotBracket(manifest, slot, clip, direction, index);
				if (!box) continue;
				const { x, y } = manifest.rig.pivot;
				l = Math.min(l, box.x0 - x);
				t = Math.min(t, box.y0 - y);
				r = Math.max(r, box.x1 - x);
				b = Math.max(b, box.y1 - y);
				continue;
			}
			const current =
				fitting &&
				presentationOutfit(
					fitting.available,
					fitting.outfit,
					clip,
					direction,
					index,
					cells,
					!!stowed
				);
			const active = current
				? drawList(
						current.project.manifest,
						current.filtered,
						clip,
						direction,
						index,
						stowed
					).filter(own)
				: draws!;
			for (const draw of active) {
				const pixels = read(current?.project ?? project, draw, index);
				if (!pixels) continue;
				const { image, frame, flip } = pixels,
					box = paintedPixels(image);
				if (!box) continue;
				l = Math.min(l, (flip ? image.w - box.right : box.left) - frame.x);
				t = Math.min(t, box.top - frame.y);
				r = Math.max(r, (flip ? image.w - box.left : box.right) - frame.x);
				b = Math.max(b, box.bottom - frame.y);
			}
		}
		const box = l < r ? { l, t, r, b } : null;
		boxes.set(slot, box);
		return box;
	}
	return { at, bounds };
}
