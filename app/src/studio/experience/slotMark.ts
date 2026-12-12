import type { Box } from './geometry.ts';
import { zoomBox, zoomPoint, type SceneCamera, type ScenePoint } from './zoom.ts';

/** The stage and obstacles are in screen CSS pixels. The camera places the art in that space. */
interface SlotArea {
	stage: Box;
	obstacles: Box[];
	camera: Pick<SceneCamera, 'anchor' | 'value' | 'offset'>;
}

function fits({ stage, obstacles }: SlotArea, { l, t, r, b }: Box) {
	// Leave room for the focus outline of any neighboring control.
	const gap = 4;
	return (
		l >= stage.l + gap &&
		r <= stage.r - gap &&
		t >= stage.t + gap &&
		b <= stage.b - gap &&
		obstacles.every((c) => r + gap <= c.l || l - gap >= c.r || b + gap <= c.t || t - gap >= c.b)
	);
}

/** The sidebar already names the slot. Show its full, unscaled label only when it fits above the art. */
export function slotLabelPosition(
	area: SlotArea,
	target: ScenePoint,
	standing: number,
	{ width, height }: { width: number; height: number }
): ScenePoint | undefined {
	const { anchor, value, offset } = area.camera;
	// A caption that rivals a tiny figure dominates the selection, even on an otherwise empty stage.
	if (height * 3 > standing * value || width > Math.min(180, standing * value)) return;
	const head = zoomPoint(target, anchor, value, offset);
	const x = Math.round(head.x - width / 2);
	const y = Math.floor(head.y - height - 12);
	if (fits(area, { l: x, t: y, r: x + width, b: y + height })) return { x, y };
}

export function drawSlotBracket(
	g: CanvasRenderingContext2D,
	area: SlotArea,
	target: Box,
	dpr: number,
	colors: { accent: string; onAccent: string }
) {
	const { anchor, value, offset } = area.camera;
	const box = zoomBox(target, anchor, value, offset);
	const size = Math.min(box.r - box.l, box.b - box.t);
	const pad = Math.max(2, (12 - size) / 2, Math.min(6, size / 10));
	const arm = Math.round(Math.min(14, (size + 2 * pad) / 4) * dpr) / dpr;
	// Snap the stroke edges to device pixels. Keep one device pixel of contrast against artwork.
	const stroke = Math.max(1, Math.round(Math.min(2, Math.max(1.25, size / 28)) * dpr)) / dpr;
	const snap = (v: number) => Math.round((v - stroke / 2) * dpr) / dpr + stroke / 2;
	const rim = stroke / 2 + 1 / dpr;
	g.save();
	g.beginPath();
	for (const [x, dx] of [
		[snap(box.l - pad), 1],
		[snap(box.r + pad), -1]
	] as const) {
		for (const [y, dy] of [
			[snap(box.t - pad), 1],
			[snap(box.b + pad), -1]
		] as const) {
			const endX = x + dx * arm;
			const endY = y + dy * arm;
			// A zoomed target may be partially offstage. Keep only complete, unobstructed corners.
			if (
				!fits(area, {
					l: Math.min(x, endX) - rim,
					t: Math.min(y, endY) - rim,
					r: Math.max(x, endX) + rim,
					b: Math.max(y, endY) + rim
				})
			)
				continue;
			g.moveTo(endX, y);
			g.lineTo(x, y);
			g.lineTo(x, endY);
		}
	}
	g.strokeStyle = colors.onAccent;
	g.lineWidth = 2 * rim;
	g.stroke();
	g.strokeStyle = colors.accent;
	g.lineWidth = stroke;
	g.stroke();
	g.restore();
}
