// The touch action cluster's one geometry (GameControls.svelte): every screen and orientation places Jump, Fly, Sprint,
// Mount and Stow at the same spots around the Attack stick, each its own angle on an arc the same gap from the stick's rim.
import { MOTION } from './config.ts';

export type ActionButton = keyof typeof MOTION.actions.buttons;
type Actions = typeof MOTION.actions;

/** Each button's diameter and its center relative to the stick's center, in CSS px (y points down). */
export function actionArc(actions: Actions = MOTION.actions) {
	const radius = actions.stick.base / 2;
	return Object.fromEntries(
		Object.entries(actions.buttons).map(([id, { size, angle }]) => {
			const distance = radius + actions.gap + size / 2,
				turn = (angle * Math.PI) / 180;
			return [id, { size, x: Math.cos(turn) * distance, y: -Math.sin(turn) * distance }];
		})
	) as Record<ActionButton, { size: number; x: number; y: number }>;
}
/** The cluster's box, from the stick's lower right to the leftmost and topmost button edges. Every slot counts, shown or
 *  not, so the box (and the notes beside it) never moves when Fly or Stow comes and goes. */
export function actionBox(actions: Actions = MOTION.actions) {
	const radius = actions.stick.base / 2,
		buttons = Object.values(actionArc(actions));
	return {
		width: Math.max(actions.stick.base, ...buttons.map((b) => radius - b.x + b.size / 2)),
		height: Math.max(actions.stick.base, ...buttons.map((b) => radius - b.y + b.size / 2))
	};
}

/** The cluster's distance above the stage's bottom edge (or the home indicator, when that is taller). */
export const CLUSTER_BOTTOM = 12;
/** Air kept between the cluster's top and the stage's top: the header, or the view tabs under it. */
const CLUSTER_TOP_AIR = 4;

/**
 * The cluster's uniform scale on a stage `stageHeight` px tall: 1 wherever it fits, and on stages too short for it
 * (320×240) just small enough to stay below the header and view tabs, with the same angles and proportions. It shrinks
 * no further than it must, so the 40 px floor for the arc's buttons holds wherever a fit allows it; where none does
 * (320×240: 35 px), fitting wins, since a button under the view tabs switches views instead of acting.
 */
export function actionScale(stageHeight: number, actions: Actions = MOTION.actions) {
	return Math.min(1, (stageHeight - CLUSTER_BOTTOM - CLUSTER_TOP_AIR) / actionBox(actions).height);
}

/** `actions` at `scale`: the stick, its thumb, the gap and every button, at the same angles; the stroke stays. */
export function scaledActions(scale: number, actions: Actions = MOTION.actions): Actions {
	if (scale === 1) return actions;
	return {
		...actions,
		stick: {
			...actions.stick,
			base: actions.stick.base * scale,
			thumb: actions.stick.thumb * scale
		},
		gap: actions.gap * scale,
		buttons: Object.fromEntries(
			Object.entries(actions.buttons).map(([id, b]) => [id, { ...b, size: b.size * scale }])
		) as Actions['buttons']
	};
}
