// A focus or pointer event can ask for a popover while the browser is still showing another one, and showPopover()
// then throws InvalidStateError. A tooltip is never worth an error: wait for that show to finish and try again for a
// few frames, then leave it closed.
const TRIES = 5;

/** `shown` runs once the tip is open, also when it already was (so it can be placed again); `gaveUp` when it stays closed. */
export function showPopoverWhenFree(
	el: HTMLElement,
	wanted: () => boolean,
	shown: () => void,
	gaveUp: () => void = () => {},
	nextFrame: (run: () => void) => unknown = requestAnimationFrame,
	tries = TRIES
): void {
	if (!wanted() || !el.isConnected) return;
	if (el.matches(':popover-open')) return shown();
	try {
		el.showPopover();
	} catch (e) {
		if (!(e instanceof DOMException && e.name === 'InvalidStateError')) throw e;
		if (tries > 1)
			nextFrame(() => showPopoverWhenFree(el, wanted, shown, gaveUp, nextFrame, tries - 1));
		else gaveUp();
		return;
	}
	shown();
}
