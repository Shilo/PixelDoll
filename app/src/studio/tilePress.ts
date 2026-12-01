/** While a tile's menu is open, a press on a tile only dismisses the menu (the popover's light dismiss): its click must
 *  not also wear or take off that tile. Other buttons keep their own click. Returns the cleanup. */
export function swallowTilePress(menu: () => HTMLElement | undefined) {
	const down = (e: PointerEvent) => {
		const target = e.target instanceof Element ? e.target : null;
		const tile = target?.closest('.bu-tile');
		if (!tile || menu()?.contains(tile)) return;
		const swallow = (click: MouseEvent) => {
			// Long press opens another tile's menu with a programmatic click during this press.
			if (!click.isTrusted || !(click.target instanceof Node) || !tile.contains(click.target))
				return;
			click.preventDefault();
			click.stopImmediatePropagation();
			window.removeEventListener('click', swallow, { capture: true });
		};
		// Only the click this press makes; a press that turns into a scroll or drag makes none.
		const stop = () =>
			setTimeout(() => window.removeEventListener('click', swallow, { capture: true }));
		window.addEventListener('click', swallow, { capture: true });
		window.addEventListener('pointerup', stop, { capture: true, once: true });
		window.addEventListener('pointercancel', stop, { capture: true, once: true });
	};
	window.addEventListener('pointerdown', down, { capture: true });
	return () => window.removeEventListener('pointerdown', down, { capture: true });
}
