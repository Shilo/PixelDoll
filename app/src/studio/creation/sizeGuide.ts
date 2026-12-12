import type { DirectionName } from '../../lib/rig/rig.ts';

// One neutral figure with a four-head proportion, a planted stance and clear gaps between limbs.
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

const frontHalf =
	'M48 6 Q37 6 37 17 L37 21 Q37 25 43 29 L43 32 L34 35 Q31 36 30 42 L26 59 L27 65 L32 65 L34 59 L38 45 L40 53 L37 63 L36 78 L34 90 L30 93 L30 96 L43 96 L44 89 L48 66 Z';
const diagonal =
	'M49 6 Q39 6 38 16 L38 22 L43 29 L43 32 L35 35 Q32 37 31 44 L29 59 L31 66 L37 66 L37 58 L40 48 L40 57 L36 70 L34 90 L33 92 L33 96 L49 96 L48 93 L43 90 L49 75 L51 66 L55 77 L57 87 L56 92 L71 92 L70 89 L65 86 L64 74 L59 56 L60 44 L64 55 L65 60 L70 60 L71 54 L65 39 Q64 35 54 32 L54 29 L59 27 L59 23 L63 22 L59 18 L59 15 Q58 6 49 6 Z';
const profile =
	'M48 6 Q37 6 37 17 L38 23 L43 29 L43 32 Q36 34 36 42 L34 51 L35 61 L37 65 L39 74 L34 90 L33 96 L48 96 L47 93 L42 90 L47 76 L48 68 L53 77 L54 89 L53 94 L69 94 L68 91 L62 88 L61 73 L57 64 L57 59 L54 52 L59 43 Q60 38 53 33 L53 29 L58 28 L59 23 L62 22 L59 17 Q59 6 48 6 Z';

export function drawSizeGuide(
	canvas: HTMLCanvasElement,
	size: number,
	facing: DirectionName,
	angle: number,
	ink: string
) {
	canvas.width = canvas.height = size;
	const g = canvas.getContext('2d')!;
	g.scale(size / 96, size / 96);
	const mirror = () => {
		g.translate(96, 0);
		g.scale(-1, 1);
	};
	if (facing.endsWith('west')) mirror();
	if (facing === 'south' || facing === 'north') {
		const half = new Path2D(frontHalf);
		g.fill(half);
		mirror();
		g.fill(half);
	} else if (facing.includes('-') || angle === 45) {
		g.fill(new Path2D(diagonal));
	} else {
		g.fill(new Path2D(profile));
		// A slight turn reveals the near arm and the outside of the far hand.
		if (angle)
			g.fill(
				new Path2D(
					'M41 33 Q35 34 34 42 L31 59 L32 66 L38 66 L39 59 L43 46 Z M55 36 L61 40 L65 58 L64 63 L60 63 L58 54 L54 45 Z'
				)
			);
	}
	// Threshold once before applying the theme ink, so the steps are whole, equal-opacity pixels.
	const pixels = g.getImageData(0, 0, size, size);
	for (let i = 3; i < pixels.data.length; i += 4) pixels.data[i] = pixels.data[i] >= 128 ? 255 : 0;
	g.putImageData(pixels, 0, 0);
	g.resetTransform();
	g.globalCompositeOperation = 'source-in';
	g.fillStyle = ink;
	g.fillRect(0, 0, size, size);
}
