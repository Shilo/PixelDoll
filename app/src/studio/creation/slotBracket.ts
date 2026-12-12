import type { DirectionName, Keypoint } from '../../lib/rig/rig.ts';
import type { Manifest, SlotProfile } from '../../lib/store/manifest.ts';
import { keypointsAt } from '../../lib/equipment/refit.ts';
import { handSide } from '../../lib/runtime/paperdoll.js';
import { profileOf, slotDef } from '../slots.ts';

/** A box in the rig cell's pixels, edges: x0 and y0 inclusive, x1 and y1 exclusive. */
interface Bounds {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
}
export interface SlotBox extends Bounds {
	/** Keep the label above the head even when marking a hand or foot. */
	labelCenter: number;
	labelTop: number;
}
/** The body region a slot covers: its profile, or for held items and custom categories the joint they follow. */
export type SlotRegion =
	Exclude<SlotProfile, 'body' | 'accessory' | 'main_hand' | 'off_hand'> | 'hand_r' | 'hand_l';

const ANCHOR_REGIONS: Record<string, SlotRegion> = {
	head: 'head',
	neck: 'neck',
	hand_r: 'hand_r',
	hand_l: 'hand_l',
	hip: 'waist',
	foot_r: 'feet',
	foot_l: 'feet'
};

/** The region of a slot on this character, or undefined for Base and a custom category without a known joint. */
export function slotRegion(
	manifest: Pick<Manifest, 'slots'>,
	slot: string
): SlotRegion | undefined {
	const profile = profileOf(manifest, slot);
	if (profile === 'body') return undefined;
	const def = slotDef(manifest, slot);
	if (profile === 'main_hand' || profile === 'off_hand' || def?.class === 'held') {
		const side =
			handSide({ slots: def ? [def] : [] } as unknown as Manifest, slot) ??
			(profile === 'off_hand' ? 'left' : 'right');
		return side === 'left' ? 'hand_l' : 'hand_r';
	}
	if (profile === 'accessory') return def?.anchor ? ANCHOR_REGIONS[def.anchor] : undefined;
	return profile;
}

const HEAD = ['NOSE', 'LEFT EYE', 'RIGHT EYE', 'LEFT EAR', 'RIGHT EAR'];
type Point = { x: number; y: number };

/**
 * The region's box from one cell's keypoints (0 to 1 of the cell), in the cell's pixels and clipped to it. Sizes are in units
 * of the head's reach (head center to neck), so the box follows the character's proportions. Undefined when a joint it needs
 * is missing.
 */
export function regionBox(
	region: SlotRegion,
	keypoints: readonly Keypoint[] | undefined,
	cell: { w: number; h: number }
): SlotBox | undefined {
	if (!keypoints?.length) return undefined;
	const at = (label: string): Point | undefined => {
		const point = keypoints.find((entry) => entry.label === label);
		return point && { x: point.x * cell.w, y: point.y * cell.h };
	};
	const all = (...labels: string[]) => labels.map(at).filter((point): point is Point => !!point);
	const mean = (points: Point[]): Point | undefined =>
		points.length
			? {
					x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
					y: points.reduce((sum, p) => sum + p.y, 0) / points.length
				}
			: undefined;
	const neck = at('NECK');
	const head = mean(all(...HEAD));
	if (!neck || !head) return undefined;
	const u = Math.max(2, neck.y - head.y);
	const headTop = head.y - 1.4 * u;
	const around = (points: Point[], pad: number, below = pad): Bounds | undefined =>
		points.length
			? {
					x0: Math.min(...points.map((p) => p.x)) - pad * u,
					y0: Math.min(...points.map((p) => p.y)) - pad * u,
					x1: Math.max(...points.map((p) => p.x)) + pad * u,
					y1: Math.max(...points.map((p) => p.y)) + below * u
				}
			: undefined;
	const centered = (x: number, half: number, y0: number, y1: number): Bounds => ({
		x0: x - half * u,
		y0,
		x1: x + half * u,
		y1
	});
	const shoulders = all('RIGHT SHOULDER', 'LEFT SHOULDER');
	const hips = all('RIGHT HIP', 'LEFT HIP');
	const ankles = all('RIGHT LEG', 'LEFT LEG');
	const lowest = (points: Point[]) => Math.max(...points.map((p) => p.y));
	const torso = (below: number) =>
		shoulders.length && hips.length
			? {
					x0: Math.min(...[...shoulders, ...hips].map((p) => p.x)) - 0.3 * u,
					y0: neck.y,
					x1: Math.max(...[...shoulders, ...hips].map((p) => p.x)) + 0.3 * u,
					y1: lowest(hips) + below * u
				}
			: undefined;
	const box = ((): Bounds | undefined => {
		switch (region) {
			case 'head':
				return centered(head.x, 1.2, headTop, head.y + 0.7 * u);
			case 'hair':
				return centered(head.x, 1.3, headTop, neck.y + 0.3 * u);
			case 'face_acc':
				return centered(head.x, 0.9, head.y - 0.6 * u, head.y + 0.6 * u);
			case 'facial_hair':
				return centered(head.x, 0.8, head.y + 0.1 * u, neck.y + 0.2 * u);
			case 'neck':
				return centered(neck.x, 0.7, neck.y - 0.4 * u, neck.y + 0.5 * u);
			case 'shoulders':
				return around(shoulders, 0.5);
			case 'torso_inner':
			case 'underwear':
				return torso(0.3);
			case 'torso_outer':
			case 'back':
				return torso(0.6);
			case 'waist':
				return hips.length
					? {
							x0: Math.min(...hips.map((p) => p.x)) - 0.6 * u,
							y0: Math.min(...hips.map((p) => p.y)) - 0.6 * u,
							x1: Math.max(...hips.map((p) => p.x)) + 0.6 * u,
							y1: lowest(hips) + 0.4 * u
						}
					: undefined;
			case 'arms':
				return around(all('RIGHT ARM', 'LEFT ARM'), 0.5);
			case 'arm_acc':
				return around(all('RIGHT ELBOW', 'LEFT ELBOW', 'RIGHT ARM', 'LEFT ARM'), 0.4);
			case 'hand_r':
				return around(all('RIGHT ARM'), 0.8);
			case 'hand_l':
				return around(all('LEFT ARM'), 0.8);
			case 'legs': {
				const legs = all(
					'RIGHT HIP',
					'LEFT HIP',
					'RIGHT KNEE',
					'LEFT KNEE',
					'RIGHT LEG',
					'LEFT LEG'
				);
				return hips.length && ankles.length ? around(legs, 0.4, 0.3) : undefined;
			}
			case 'feet':
				return around(ankles, 0.6);
		}
	})();
	if (!box) return undefined;
	const clipped = {
		labelCenter: head.x,
		labelTop: Math.max(0, Math.floor(Math.min(headTop, box.y0))),
		x0: Math.max(0, Math.floor(box.x0)),
		y0: Math.max(0, Math.floor(box.y0)),
		x1: Math.min(cell.w, Math.ceil(box.x1)),
		y1: Math.min(cell.h, Math.ceil(box.y1))
	};
	return clipped.x1 > clipped.x0 && clipped.y1 > clipped.y0 ? clipped : undefined;
}

// The bundled standing artwork predates pose measurements. These landmarks were read from
// the painted cells. A new drawing has a different hash and cannot inherit the old targets.
// Display only: never put these points in the rig or use them to fit equipment.
const standingLandmarks = new Map<string, Keypoint[]>();
function annotate(hash: string, points: [number, number][]) {
	const labels = [
		'NOSE',
		'NECK',
		'RIGHT SHOULDER',
		'LEFT SHOULDER',
		'RIGHT ELBOW',
		'LEFT ELBOW',
		'RIGHT ARM',
		'LEFT ARM',
		'RIGHT HIP',
		'LEFT HIP',
		'RIGHT KNEE',
		'LEFT KNEE',
		'RIGHT LEG',
		'LEFT LEG'
	];
	standingLandmarks.set(
		hash,
		points.map(([x, y], i) => ({ label: labels[i], x: x / 64, y: y / 64 }))
	);
}
annotate('sha256:e10775fd6f71b2469ad5ab738f9b724277dbae203263bc89ceefc15e8f82e8fc', [
	[32, 25],
	[32, 31],
	[26, 33],
	[38, 33],
	[24, 41],
	[41, 41],
	[25, 48],
	[41, 48],
	[29, 44],
	[36, 44],
	[29, 52],
	[36, 52],
	[29, 62],
	[36, 62]
]);
annotate('sha256:58927ceacf09340cf2e71e90db99044afae58264e4d43d0b9943723c95a51fbb', [
	[32, 24],
	[32, 30],
	[38, 32],
	[26, 32],
	[40, 40],
	[24, 40],
	[40, 46],
	[24, 48],
	[36, 44],
	[29, 44],
	[36, 52],
	[29, 52],
	[36, 62],
	[29, 59]
]);
const east: [number, number][] = [
	[32, 26],
	[32, 32],
	[31, 34],
	[34, 34],
	[32, 42],
	[35, 41],
	[35, 49],
	[35, 46],
	[31, 45],
	[33, 45],
	[32, 53],
	[32, 52],
	[31, 63],
	[32, 61]
];
annotate('sha256:bc9e44aa99ff85869c04733ba1687233beaf2089b459060f1430a0b7e8c23220', east);
annotate(
	'sha256:8aa1fdb19f64f28da48457c91a447f0b080b12680aed4a7050b6a1c8a776c3b7',
	east.map(([x, y]) => [64 - x, y])
);

/** The slot's box on one cell of a clip as drawn in `direction`, or undefined when the rig stored no joints for it. */
export function slotBracket(
	manifest: Manifest,
	slot: string,
	clip: string,
	direction: DirectionName,
	cell: number
): SlotBox | undefined {
	const region = slotRegion(manifest, slot);
	if (!region) return;
	const { rig } = manifest;
	const measured = keypointsAt(manifest, clip, direction, cell);
	if (measured?.length) return regionBox(region, measured, rig.cell);
	if (rig.cell.w !== 64 || rig.cell.h !== 64) return;
	const body = manifest.items.find((item) => item.id === rig.baseItem);
	const hash = body?.layers[0]?.cells?.[clip]?.[direction]?.[cell];
	return hash ? regionBox(region, standingLandmarks.get(hash), rig.cell) : undefined;
}
