// Approved round-six scene art controls. UI appearance remains owned by Bronze.
import { assetUrl } from '../../lib/assets.ts';
import type { JoystickLift } from '../../lib/input/joystick.ts';
import { TRAVEL } from './movement.ts';
export type WorldTheme = 'dark' | 'light';
export type WorldMode = 'preview' | 'topdown' | 'side';
type RGB = readonly [number, number, number];
type Sample = readonly [number, number, number, number];

// Custom-property URLs otherwise resolve relative to the bundled CSS in /assets/.
// Resolve once against the page, retaining Vite's relative GitHub Pages base.
const asset = (name: string) => assetUrl(`worlds/${name}-stage.png`);
export const BACKGROUNDS = { dark: asset('obsidian'), light: asset('porcelain') } as const;
const backgrounds = (url: string) => ({
	selection: url,
	creation: url,
	preview: url,
	topdown: url,
	side: url
});

export const WORLDS: Record<
	WorldTheme,
	{
		backgrounds: ReturnType<typeof backgrounds>;
		floor: RGB;
		seam: RGB;
		fog: RGB;
		horizon: number;
		/** Where the character stands, as a fraction of the image height on its vanishing line (x 0.5). */
		floorPoint: number;
		/** The floor's focal length in image px, measured from the tile nearest the floor point (height to width of a
		 * square tile = rows below the horizon / focal): it sets how flat a circle on the floor looks. */
		focal: number;
		sample: Sample;
	}
> = {
	dark: {
		backgrounds: backgrounds(BACKGROUNDS.dark),
		floor: [0.085, 0.095, 0.105],
		seam: [0.49, 0.4, 0.27],
		fog: [0.145, 0.155, 0.165],
		horizon: 0.53,
		floorPoint: 0.8,
		focal: 700,
		sample: [0.58, 0.82, 0.055, 0.055]
	},
	light: {
		backgrounds: backgrounds(BACKGROUNDS.light),
		floor: [0.92, 0.9, 0.85],
		seam: [0.48, 0.36, 0.22],
		fog: [0.94, 0.92, 0.88],
		horizon: 0.475,
		floorPoint: 0.8,
		focal: 760,
		sample: [0.57, 0.82, 0.055, 0.055]
	}
};

export const MOTION = {
	...TRAVEL,
	cameraResponse: 9,
	/** Share of the eased camera's trailing lag removed by aiming it ahead of travel (movement.ts integrateMovement). */
	cameraLead: 0.75,
	/** World units within which a click or held mouse press counts as the spot the character stands on. */
	arrival: 4,
	/** Sprint (Shift or the Sprint toggle) multiplies travel speed, walking or riding. */
	sprintMultiplier: 1.5,
	/** Touch stick sizes in CSS px; compact applies on narrow or short screens such as phones in landscape. */
	joystick: {
		regular: { base: 144, thumb: 48, stroke: 2 },
		compact: { base: 128, thumb: 44, stroke: 2 },
		compactQuery: '(max-width: 360px), (max-height: 400px)',
		deadZone: 8,
		/** Side-scroller's lift lane as shares of travel: sliding up this far jumps, and below `exit` lets go. `guard`
		 *  (JoystickLift) is off; 'sideways' would stop a thumb's arc on long runs from jumping. */
		lift: { enter: 0.6, exit: 0.35 } as {
			readonly enter: number;
			readonly exit: number;
			readonly guard?: JoystickLift['guard'];
		}
	},
	/**
	 * The touch action cluster at the stage's lower right, the same on every screen and orientation (actionArc.ts): the
	 * Attack stick, the largest, under the thumb's rest, with Jump, Sprint, Mount and Stow on one arc the thumb reaches by
	 * pivoting, most used first from the top, and Stow, the one that comes and goes, last. Its slot stays empty without a
	 * held item, so equipping one never moves a button. Angles are degrees counterclockwise from the stick's right: Jump's
	 * right edge on the stick's right edge, Stow's bottom edge on the stick's bottom edge, and Sprint and Mount placed so
	 * the three gaps between neighbors' rims match (18.8 px). Keep the two decimals: rounder angles spread those gaps and
	 * push Stow past the stick's bottom. The gap is between the stick's rim and each button
	 * (docs/research/2026-12-07-weapon-holstering/touch-layout-aligned-challenge.md). On stages too short for the cluster
	 * it all shrinks uniformly (actionArc.ts actionScale).
	 */
	actions: {
		stick: { base: 112, thumb: 44, stroke: 2 },
		gap: 14,
		buttons: {
			jump: { size: 56, angle: 73.4 },
			sprint: { size: 48, angle: 116.63 },
			mount: { size: 48, angle: 158.26 },
			stow: { size: 48, angle: 199.9 }
		}
	},
	tileSize: 100
};

/** Pixel size of every world image (public/worlds/*-stage.png); the world is scaled uniformly from it, never stretched. */
const WORLD_SIZE = [1672, 941] as const;

/** The world image's geometry for uniform placement (geometry.ts). */
export const worldArt = (theme: WorldTheme) => {
	const w = WORLDS[theme];
	return {
		width: WORLD_SIZE[0],
		height: WORLD_SIZE[1],
		horizon: w.horizon,
		floor: w.floorPoint,
		focal: w.focal
	};
};
