import { watchSizes } from './watchSizes.ts';
// Room under a scroll list's last section so scrolling to it can bring it to the top, and no further: the list's own
// bottom padding already adds space below the spacer.
export function listSpacerHeight(list: HTMLElement, last: HTMLElement): number {
	return Math.max(
		0,
		// Keep the fractional height so the pinned title doesn't repaint at a different pixel.
		list.clientHeight -
			last.getBoundingClientRect().height -
			parseFloat(getComputedStyle(list).paddingBottom)
	);
}

export function watchListSpacer(
	list: HTMLElement,
	last: HTMLElement,
	set: (height: number) => void
): () => void {
	return watchSizes([list, last], () => set(listSpacerHeight(list, last)));
}
