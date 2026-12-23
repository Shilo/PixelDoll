import { watchSizes } from './watchSizes.ts';

/** At one width the element never gets shorter, so what stands around it stays where it is. */
export function keepHeight(element: HTMLElement) {
	let width = 0;
	const stop = watchSizes([element], () => {
		if (element.offsetWidth !== width) element.style.minHeight = '';
		width = element.offsetWidth;
		// Hidden, such as in a closed menu, it has no height to keep. offsetHeight would round off part of a pixel.
		if (width) element.style.minHeight = getComputedStyle(element).height;
	});
	return () => {
		stop();
		element.style.minHeight = '';
	};
}
