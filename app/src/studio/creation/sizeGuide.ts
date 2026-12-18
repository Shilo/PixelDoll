import type { DirectionName, Rig } from '../../lib/rig/rig.ts';

// One neutral figure with a planted stance and clear gaps between limbs.
// Paths are in a 96-unit square with six units of headroom. Rasterize at the chosen resolution.
export const guideHeight = 90 / 96;

export function guideFacing(facings: readonly { id: DirectionName; mirrored: boolean }[]) {
	const drawn = facings.filter((f) => !f.mirrored);
	return (
		(['south', 'south-east', 'south-west', 'east', 'west'] as const).find((id) =>
			drawn.some((f) => f.id === id)
		) ??
		drawn[0]?.id ??
		facings[0]?.id ??
		'south'
	);
}

// Keep the crown and feet fixed. Looking down reveals more of the head and shoulders,
// foreshortens the body and hides the neck. Low top-down is the original four-head figure.
const cameras = {
	side: { head: 0.9, width: 0.94, height: 1.04 },
	'low top-down': { head: 1, width: 1, height: 1 },
	'high top-down': { head: 1.36, width: 1.2, height: 0.94 }
} satisfies Record<NonNullable<Rig['view']>, { head: number; width: number; height: number }>;

const frontHead = 'M48 6 Q37 6 37 17 L37 21 Q37 25 43 29 L48 29 Z';
const backHead = 'M48 6 Q36 6 36 18 Q36 30 48 30 Z';
const frontHalf =
	'M48 22 H43 V32 L34 35 Q31 36 30 42 L26 59 L27 65 L32 65 L34 59 L38 45 L40 53 L37 63 L36 78 L34 90';
const diagonalHead =
	'M49 6 Q39 6 38 16 L38 22 L43 29 L54 29 L59 27 L59 23 L63 22 L59 18 L59 15 Q58 6 49 6 Z';
const diagonalBack = 'M49 6 Q37 6 37 18 Q37 30 49 30 Q60 30 60 18 Q60 6 49 6 Z';
const diagonal =
	'M43 22 V32 L35 35 Q32 37 31 44 L29 59 L31 66 L37 66 L37 58 L40 48 L40 57 L36 70 L34 90 L33 92 L33 96 L49 96 L48 93 L43 90 L49 75 L51 66 L55 77 L57 87 L56 92 L71 92 L70 89 L65 86 L64 74 L59 56 L60 44 L64 55 L65 60 L70 60 L71 54 L65 39 Q64 35 54 32 V22 Z';
const profileHead =
	'M48 6 Q37 6 37 17 L38 23 L43 29 L53 29 L58 28 L59 23 L62 22 L59 17 Q59 6 48 6 Z';
const profile =
	'M43 22 V32 Q36 34 36 42 L34 51 L35 61 L37 65 L39 74 L34 90 L33 96 L48 96 L47 93 L42 90 L47 76 L48 68 L53 77 L54 89 L53 94 L69 94 L68 91 L62 88 L61 73 L57 64 L57 59 L54 52 L59 43 Q60 38 53 33 V22 Z';
const turnedArms =
	'M41 33 Q35 34 34 42 L31 59 L32 66 L38 66 L39 59 L43 46 Z M55 36 L61 40 L65 58 L64 63 L60 63 L58 54 L54 45 Z';

export function drawSizeGuide(
	canvas: HTMLCanvasElement,
	size: number,
	view: NonNullable<Rig['view']>,
	facing: DirectionName,
	angle: number,
	ink: string,
	fourLegged = false
) {
	// Reset both the bitmap and context, even when only the camera changed. Use the same
	// readback path from the first draw so edge pixels don't change on subsequent reads.
	canvas.width = canvas.height = size;
	const g = canvas.getContext('2d', { willReadFrequently: true })!;
	if (fourLegged) {
		// Always in profile, where an animal reads at any size: turned west with a west facing, else east.
		const u = size / 16;
		const rect = (x: number, y: number, w: number, h: number) =>
			g.fillRect(
				Math.round(x * u),
				Math.round(y * u),
				Math.max(1, Math.round(w * u)),
				Math.max(1, Math.round(h * u))
			);
		g.save();
		g.fillStyle = ink;
		if (facing.endsWith('west')) {
			g.translate(size, 0);
			g.scale(-1, 1);
		}
		rect(11, 1, 1, 3);
		rect(11, 3, 4, 4);
		rect(14, 5, 2, 2);
		rect(9, 5, 4, 5);
		rect(2, 7, 11, 4);
		rect(0, 6, 3, 2);
		for (const leg of [2, 4.5, 9, 11.5]) rect(leg, 10, 1.5, 6);
		g.restore();
		return;
	}
	const camera = cameras[view];
	const front = facing === 'south' || facing === 'north';
	const back = facing.startsWith('north');
	let head: string;
	g.save();
	g.scale(size / 96, size / 96);
	g.translate(48, 96);
	g.scale(camera.width, camera.height);
	g.translate(-48, -96);
	if (front) {
		head = back ? backHead : frontHead;
		const foot = back ? ' L34 96 H43' : ' L30 93 L30 96 H43';
		g.fill(new Path2D(frontHalf + foot + ' L44 89 L48 66 Z'));
	} else if (facing.includes('-') || angle === 45) {
		head = back ? diagonalBack : diagonalHead;
		g.fill(new Path2D(diagonal));
	} else {
		head = profileHead;
		g.fill(new Path2D(profile));
		if (angle === 22.5) g.fill(new Path2D(turnedArms));
	}
	g.restore();

	g.save();
	g.scale(size / 96, size / 96);
	g.translate(48, 6);
	g.scale(camera.head, camera.head);
	g.translate(-48, -6);
	g.fill(new Path2D(head));
	g.restore();

	// Mirror the thresholded mask, so both halves and opposite facings match down to the pixel.
	const pixels = g.getImageData(0, 0, size, size);
	const west = facing.endsWith('west');
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size / 2; x++) {
			const left = (y * size + x) * 4 + 3;
			const right = (y * size + size - 1 - x) * 4 + 3;
			const a = pixels.data[left] >= 128 ? 255 : 0;
			const b = pixels.data[right] >= 128 ? 255 : 0;
			pixels.data[left] = west ? b : a;
			pixels.data[right] = front || west ? a : b;
		}
	}
	g.putImageData(pixels, 0, 0);
	g.save();
	g.globalCompositeOperation = 'source-in';
	g.fillStyle = ink;
	g.fillRect(0, 0, size, size);
	g.restore();
}
