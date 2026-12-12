let measurer: CanvasRenderingContext2D | null | undefined;
/** New item's slot on a figure: brackets around its box and a tag above the figure, in the theme's
 *  accent (the lineup ring's color). `box` is in the canvas's CSS px. */
export function drawSlotBracket(
	g: CanvasRenderingContext2D,
	box: {
		l: number;
		t: number;
		r: number;
		b: number;
	},
	colors: { accent: string; onAccent: string }
) {
	const pad = 6;
	const l = Math.round(box.l - pad),
		t = Math.round(box.t - pad),
		r = Math.round(box.r + pad),
		b = Math.round(box.b + pad);
	const arm = Math.max(4, Math.min(21, (r - l) / 3, (b - t) / 3));
	g.save();
	g.strokeStyle = colors.onAccent;
	g.lineWidth = 6;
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
	g.strokeStyle = colors.accent;
	g.lineWidth = 3;
	g.stroke();

	g.restore();
}

export function drawSlotLabel(
	g: CanvasRenderingContext2D,
	box: { labelTop: number; labelCenter: number; headerBottom: number; room: number },
	label: string,
	colors: { accent: string; onAccent: string; font: string }
) {
	const pad = 6;
	g.save();
	// The slot is also named in the sidebar. Never put its tag over the header.
	const clearance = Math.round(box.labelTop) - pad - box.headerBottom;
	if (clearance < 24 || box.room < 44) {
		g.restore();
		return;
	}
	const compact = clearance < 36;
	const font = `600 ${compact ? 12 : 14}px ${colors.font}`;
	// The stage draws into a recording (paint.ts), which cannot measure text.
	measurer ??= document.createElement('canvas').getContext('2d');
	if (measurer) measurer.font = font;
	g.font = font;
	g.textBaseline = 'middle';
	const width = Math.min(
			box.room,
			Math.ceil(measurer?.measureText(label).width ?? label.length * 8) + 20
		),
		height = compact ? 20 : 26,
		x = Math.round(box.labelCenter - width / 2),
		y = Math.round(box.labelTop) - pad - height - (compact ? 3 : 8);
	g.fillStyle = colors.accent;
	g.beginPath();
	g.roundRect(x, y, width, height, height / 2);
	g.strokeStyle = colors.onAccent;
	g.lineWidth = 3;
	g.stroke();
	g.fill();
	g.fillStyle = colors.onAccent;
	g.fillText(label, x + 10, y + height / 2 + 0.5, width - 20);
	g.restore();
}
