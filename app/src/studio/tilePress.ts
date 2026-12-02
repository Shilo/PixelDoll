/** Owned tiles keep their dismissal-only press while a menu is open. Shared tiles switch to their
 *  own menu and Empty can clear a shared preview directly. Returns the cleanup. */
export function swallowTilePress(
	menu: () => HTMLElement | undefined,
	isSharedMenu: () => boolean = () => false
) {
	const down = (e: PointerEvent) => {
		const target = e.target instanceof Element ? e.target : null;
		const tile = target?.closest('.bu-tile');
		if (
			!tile ||
			tile.matches('.shared-tile') ||
			(isSharedMenu() && tile.matches('[data-variant="empty"]')) ||
			menu()?.contains(tile)
		)
			return;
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
