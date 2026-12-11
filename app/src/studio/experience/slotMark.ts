let measurer: CanvasRenderingContext2D | null | undefined;
/** New item's slot on a figure: four corner brackets around its box and a tag naming the slot above it, in the theme's
 *  accent (the lineup ring's color). `box` is in the canvas's CSS px. */
export function drawSlotBracket(
	g: CanvasRenderingContext2D,
	box: { l: number; t: number; r: number; b: number },
	label: string,
	colors: { accent: string; onAccent: string; font: string }
) {
	const pad = 4;
	const l = Math.round(box.l - pad),
		t = Math.round(box.t - pad),
		r = Math.round(box.r + pad),
		b = Math.round(box.b + pad);
	const arm = Math.max(4, Math.min(12, (r - l) / 3, (b - t) / 3));
	g.save();
	g.strokeStyle = colors.accent;
	g.lineWidth = 2;
	g.lineCap = 'square';
	g.beginPath();
	for (const [x, y, dx, dy] of [
		[l, t, 1, 1],
		[r, t, -1, 1],
		[l, b, 1, -1],
		[r, b, -1, -1]
	] as const) {
		g.moveTo(x + dx * arm, y);
		g.lineTo(x, y);
		g.lineTo(x, y + dy * arm);
	}
	g.stroke();
	const font = `600 12px ${colors.font}`;
	// The stage draws into a recording (paint.ts), which cannot measure text.
	measurer ??= document.createElement('canvas').getContext('2d');
	if (measurer) measurer.font = font;
	g.font = font;
	g.textBaseline = 'middle';
	const width = Math.ceil(measurer?.measureText(label).width ?? label.length * 7) + 12,
		height = 20,
		x = Math.round((l + r) / 2 - width / 2),
		y = t - height - 4;
	g.fillStyle = colors.accent;
	g.beginPath();
	g.roundRect(x, y, width, height, height / 2);
	g.fill();
	g.fillStyle = colors.onAccent;
	g.fillText(label, x + 6, y + height / 2 + 0.5);
	g.restore();
}
