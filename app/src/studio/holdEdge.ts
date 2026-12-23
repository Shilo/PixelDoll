/** Keeps one edge of a centered window where it opened while its content changes, so the controls beside that edge stay
 *  under the pointer. An alert holds its bottom, where its buttons are: it grows up to its top margin, then its text
 *  scrolls. A sheet holds its top, so an opened section grows down from the control that opened it; once the room below
 *  is used up, it rises. A resized or rotated window is centered again and held there. */
export function holdEdge(dialog: HTMLElement, edge: 'top' | 'bottom') {
	let fit = () => {};
	const hold = () => {
		dialog.style.marginBlock = dialog.style.maxHeight = '';
		const { marginTop, marginBottom, maxHeight } = getComputedStyle(dialog);
		// max-height leaves the same margin above and below, so this is where the lower one starts.
		const end = `50dvh + ${maxHeight} / 2`;
		if (edge === 'bottom') {
			dialog.style.marginBlock = `auto ${marginBottom}`;
			dialog.style.maxHeight = `calc(${end} - ${marginBottom})`;
		} else {
			fit = () =>
				(dialog.style.marginBlock = `min(${marginTop}, ${end} - ${dialog.offsetHeight}px) auto`);
			fit();
		}
	};
	hold();
	const size = new ResizeObserver(() => fit());
	size.observe(dialog);
	window.addEventListener('resize', hold);
	return () => {
		size.disconnect();
		window.removeEventListener('resize', hold);
		dialog.style.marginBlock = dialog.style.maxHeight = '';
	};
}
