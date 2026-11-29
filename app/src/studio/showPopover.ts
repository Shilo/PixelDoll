// A focus or pointer event can ask for a popover while the browser is still showing another one, and showPopover()
// then throws InvalidStateError. A tooltip is never worth an error: wait for that show to finish and try again for a
// few frames, then leave it closed.
const TRIES = 5;

export function showPopoverWhenFree(
	el: HTMLElement,
	wanted: () => boolean,
	shown: () => void,
	nextFrame: (run: () => void) => unknown = requestAnimationFrame,
	tries = TRIES
): void {
	if (!wanted() || !el.isConnected || el.matches(':popover-open')) return;
	try {
		el.showPopover();
	} catch (e) {
		if (!(e instanceof DOMException && e.name === 'InvalidStateError')) throw e;
		if (tries > 1) nextFrame(() => showPopoverWhenFree(el, wanted, shown, nextFrame, tries - 1));
		return;
	}
	shown();
}
