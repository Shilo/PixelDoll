import { watchSizes } from './watchSizes.ts';
// Room under a scroll list's last section so scrolling to it can bring it to the top, and no further: the list's own
// bottom padding already adds space below the spacer.
export function watchListSpacer(
	list: HTMLElement,
	last: HTMLElement,
	set: (height: number) => void
): () => void {
	return watchSizes([list, last], () =>
		set(
			Math.max(
				0,
				// Fractional height: offsetHeight rounds an expanded disclosure, so it reserves a fraction of a pixel too
				// little and the pinned header's text repaints at a different device pixel between states.
				list.clientHeight -
					last.getBoundingClientRect().height -
					parseFloat(getComputedStyle(list).paddingBottom)
			)
		)
	);
}
