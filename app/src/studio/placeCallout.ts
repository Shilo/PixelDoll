import {
	arrow,
	autoUpdate,
	computePosition,
	flip,
	hide,
	offset,
	shift,
	type Placement
} from '@floating-ui/dom';

/** Keeps a callout (`.bu-popover-anchor` with its arrow) at its control, on the first side with room, until the returned
 *  function runs. `placed` hears whether the control is scrolled or clipped out of view: the callout then points at nothing. */
export function placeCallout(
	el: HTMLElement,
	floating: HTMLElement,
	{
		placement,
		fallbacks,
		distance = 12
	}: { placement: Placement; fallbacks?: Placement[]; distance?: number },
	placed: (away: boolean) => void
): () => void {
	const pointer = floating.querySelector<HTMLElement>(':scope > .bu-popover-arrow')!;
	let sequence = 0;
	const place = () => {
		const current = ++sequence;
		void computePosition(el, floating, {
			strategy: 'fixed',
			placement,
			middleware: [
				offset(distance),
				flip({ padding: 8, fallbackPlacements: fallbacks }),
				shift({ padding: 8 }),
				arrow({ element: pointer, padding: 14 }),
				hide()
			]
		}).then(({ x, y, placement: side, middlewareData }) => {
			if (current !== sequence) return;
			floating.style.left = `${x}px`;
			floating.style.top = `${y}px`;
			floating.dataset.side = side;
			const point = middlewareData.arrow;
			floating.style.setProperty('--bu-arrow-x', point?.x == null ? '' : `${point.x}px`);
			floating.style.setProperty('--bu-arrow-y', point?.y == null ? '' : `${point.y}px`);
			floating.dataset.positioned = '';
			placed(!!middlewareData.hide?.referenceHidden);
		});
	};
	const stop = autoUpdate(el, floating, place, { layoutShift: true });
	return () => {
		sequence++;
		stop();
		delete floating.dataset.positioned;
	};
}
