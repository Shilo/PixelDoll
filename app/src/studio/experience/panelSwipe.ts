import { on } from 'svelte/events';
import type { PanelSide } from './panelSettings.svelte.ts';
import { SWIPE } from './swipe.ts';

/** The panel's dock edge: the side rail's side, or the bottom sheet's bottom. */
export type DockEdge = PanelSide | 'bottom';

/**
 * Drag tuning shared with platform sheets and drawers: a press becomes a drag after a small slop along the dock axis,
 * then follows the pointer, and on release a fling or a pull past a third of the panel closes it.
 */
export const PANEL_DRAG = {
	/** Travel in px before a press turns into a drag, about Android's touch slop, so taps keep switching tabs. */
	slop: 8,
	/** Speed in px/ms toward or away from the dock that counts as a fling. */
	fling: 0.4,
	/** Only the motion in this last stretch of ms sets the release speed, so a pause before letting go is no fling. */
	window: 100
};

/** The press-to-pointer offset along the dock axis, positive toward the dock, and across it. */
export function dockTravel(edge: DockEdge, dx: number, dy: number) {
	if (edge === 'bottom') return { along: dy, across: dx };
	return edge === 'right' ? { along: dx, across: dy } : { along: -dx, across: dy };
}

/**
 * Whether a released drag closes the panel. `travel` and `velocity` (px/ms) point toward the dock; `size` is the
 * panel's extent along it. A fling decides by its direction, and a slow release by whether the pull passed a third of
 * the panel, between Material's half and the quarter of web drawers. Either way it must travel a full swipe, so a short
 * twitch at speed never closes it.
 */
export function closesPanel(travel: number, velocity: number, size: number): boolean {
	if (travel < SWIPE.distance) return false;
	if (velocity >= PANEL_DRAG.fling) return true;
	if (velocity <= -PANEL_DRAG.fling) return false;
	return travel >= size / 3;
}

export interface PanelSwipeOptions {
	/** The edge the panel slides into; a rotation or a dock change cancels a drag. */
	readonly edge: DockEdge;
	/** Only an open panel can be dragged shut. */
	readonly enabled: boolean;
	/** The panel's extent along the dock axis, read once when a drag starts. */
	readonly size: number;
	/** The drag moved: the panel follows `travel` px toward its dock edge (never past its open place). */
	onmove: (travel: number) => void;
	/** The drag ended: the panel settles shut or back open. Not called when the panel closed by other means. */
	onrelease: (close: boolean) => void;
}

/**
 * Lets a mouse or a finger drag the panel shut by pulling its own chrome toward its dock edge. Attach it to the
 * sheet's handle and the panel's tab row: both are static panel chrome, so the stage, the panel's scrolling lists and
 * the live view's joystick keep every touch that starts on them.
 *
 * A press is not captured: capturing would retarget the click that ends an ordinary tap to the tab row, and the
 * panel's tabs would stop switching. Window listeners keep the drag alive when the pointer leaves the row instead.
 */
export function panelSwipe(node: HTMLElement, options: PanelSwipeOptions): () => void {
	let press: {
		id: number;
		x: number;
		y: number;
		edge: DockEdge;
		/** Set once the press passes the slop along the dock axis; until then the press stays a tap. */
		size?: number;
		/** The slop the drag passed before it took the panel, so the panel tracks the pointer without a jump. */
		offset: number;
		/** Recent travel samples toward the dock, for the release speed. */
		samples: { t: number; travel: number }[];
	} | null = null;
	// A drag that ends inside the row still clicks the tab it started on; swallow that one click.
	let suppressClick = false;
	const clear = () => {
		press = null;
		delete node.dataset.panelDrag;
	};
	/** Ends the press; a drag settles shut only on a release, and otherwise springs back open. */
	const finish = (event?: PointerEvent) => {
		const drag = press;
		clear();
		if (drag?.size === undefined || !options.enabled) return;
		let close = false;
		if (event?.type === 'pointerup' && options.edge === drag.edge) {
			const { along } = dockTravel(drag.edge, event.clientX - drag.x, event.clientY - drag.y);
			const samples = drag.samples.filter((s) => event.timeStamp - s.t <= PANEL_DRAG.window);
			const first = samples[0] ?? { t: event.timeStamp, travel: along };
			// A few ms between synthetic or coalesced events would read as an endless fling; floor it at about a frame.
			const velocity = (along - first.travel) / Math.max(event.timeStamp - first.t, 8);
			close = closesPanel(along, velocity, drag.size);
		}
		options.onrelease(close);
	};
	const cleanups = [
		on(node, 'pointerdown', (event) => {
			suppressClick = false;
			if (
				!options.enabled ||
				press ||
				!event.isPrimary ||
				(event.pointerType === 'mouse' && event.button !== 0)
			)
				return;
			press = {
				id: event.pointerId,
				x: event.clientX,
				y: event.clientY,
				edge: options.edge,
				offset: 0,
				samples: [{ t: event.timeStamp, travel: 0 }]
			};
			node.dataset.panelDrag = '';
		}),
		on(window, 'pointermove', (event) => {
			if (press?.id !== event.pointerId) return;
			// A panel closed by another control mid-drag must not close again on release, and a dock that changed under the
			// press (a rotation, a side preference) keeps the panel where it is.
			if (!options.enabled || options.edge !== press.edge) return finish();
			const { along, across } = dockTravel(
				press.edge,
				event.clientX - press.x,
				event.clientY - press.y
			);
			if (press.size === undefined) {
				// Wait until the pointer heads along the dock axis: a swipe across the panel never takes it, and a pull that
				// starts diagonally still can.
				const size = options.size;
				if (Math.abs(along) < PANEL_DRAG.slop || Math.abs(along) < Math.abs(across) || !(size > 0))
					return;
				press.size = size;
				press.offset = Math.sign(along) * PANEL_DRAG.slop;
				suppressClick = true;
			}
			press.samples.push({ t: event.timeStamp, travel: along });
			while (press.samples.length > 2 && event.timeStamp - press.samples[0]!.t > PANEL_DRAG.window)
				press.samples.shift();
			options.onmove(along - press.offset);
		}),
		on(window, 'pointerup', (event) => {
			if (press?.id === event.pointerId) finish(event);
		}),
		on(window, 'pointercancel', (event) => {
			if (press?.id === event.pointerId) finish(event);
		}),
		// A second finger means a pinch or a game press, not a drag: the first finger lets go and the panel springs back.
		// A fresh press also ends any suppression a drag left behind when its own click never arrived.
		on(
			window,
			'pointerdown',
			(event) => {
				if (press && event.pointerId !== press.id) finish();
				else if (!press) suppressClick = false;
			},
			{ capture: true }
		),
		on(
			node,
			'click',
			(event) => {
				// Keyboard activation (detail 0) is no drag's click and stays with the tab.
				if (!suppressClick || event.detail === 0) return;
				suppressClick = false;
				event.preventDefault();
				event.stopImmediatePropagation();
			},
			{ capture: true }
		),
		on(window, 'blur', () => finish()),
		on(window, 'resize', () => finish())
	];
	return () => {
		for (const cleanup of cleanups) cleanup();
		finish();
	};
}
