import { tick } from 'svelte';
import {
	arrow,
	autoUpdate,
	computePosition,
	flip,
	hide,
	offset,
	shift,
	size,
	type Placement
} from '@floating-ui/dom';

/** Capture actual activation; WebKit pointer clicks need not focus a button. */
let trigger: HTMLElement | null = null;
export function rememberActivation(event: Event | HTMLElement) {
	const target =
		event instanceof HTMLElement
			? event
			: event.target instanceof Element
				? event.target.closest<HTMLElement>('button,a,[role=button]')
				: null;
	if (!target) return;
	const popover = target.closest<HTMLElement>('[popover]');
	// A popover shared by many invokers (the per-tile item menu) answers to the one that opened it.
	trigger = popover
		? (openers.get(popover) ??
			document.querySelector<HTMLElement>(`[popovertarget="${popover.id}"]`))
		: target;
}
/** A focused control that is disabled or removed drops focus on the page behind: `safe` takes it back. */
export function reclaimFocus(dialog: HTMLElement, safe: HTMLElement) {
	const active = document.activeElement;
	if (active === document.body || (dialog.contains(active) && active?.matches(':disabled')))
		safe.focus({ preventScroll: true });
}
export function openingTrigger(): HTMLElement | null {
	return trigger?.isConnected ? trigger : (document.activeElement as HTMLElement | null);
}
/** What opened a creation screen, read when the screen changes: by the time its panel mounts, the screen it left may have
 *  removed it. A panel that replaces another on the same screen holds the opener it received. */
let screenOpener: HTMLElement | null = null;
export function holdScreenOpener(opener = openingTrigger()) {
	screenOpener = opener;
}
export function takeScreenOpener() {
	const opener = screenOpener;
	screenOpener = null;
	return opener;
}
export const heldScreenOpener = () => screenOpener;
/** An item of a menu that has since closed answers with the control that opened the menu. */
export function outsideClosedMenus(target: HTMLElement | null) {
	let menu = target?.closest<HTMLElement>('[popover]:not(:popover-open)');
	while (target && menu) {
		target =
			openers.get(menu) ??
			document.querySelector<HTMLElement>(`[popovertarget="${CSS.escape(menu.id)}"]`);
		menu = target?.closest<HTMLElement>('[popover]:not(:popover-open)');
	}
	return target;
}
export function visibleInViewport(target: HTMLElement | null | undefined): target is HTMLElement {
	if (
		!target?.isConnected ||
		!target.getClientRects().length ||
		target.closest('[popover]:not(:popover-open)')
	)
		return false;
	let { left, top, right, bottom } = target.getBoundingClientRect();
	left = Math.max(left, 0);
	top = Math.max(top, 0);
	right = Math.min(right, innerWidth);
	bottom = Math.min(bottom, innerHeight);
	for (
		let parent = target.parentElement;
		parent && right > left && bottom > top;
		parent = parent.parentElement
	) {
		const style = getComputedStyle(parent);
		const bounds = parent.getBoundingClientRect();
		if (/auto|scroll|hidden|clip/.test(style.overflowX)) {
			left = Math.max(left, bounds.left);
			right = Math.min(right, bounds.right);
		}
		if (/auto|scroll|hidden|clip/.test(style.overflowY)) {
			top = Math.max(top, bounds.top);
			bottom = Math.min(bottom, bounds.bottom);
		}
		// A modal dialog or open popover sits in the top layer, so the elements it is nested in (an item sheet's scrolling
		// body under the image viewer) cannot clip it or its contents.
		if (parent.matches('dialog:modal, :popover-open')) break;
	}
	return right > left && bottom > top;
}
/** Whether `target` sits in a scroll container that can scroll it back into view. */
function inScroller(target: HTMLElement) {
	if (!target.isConnected) return false;
	for (let parent = target.parentElement; parent; parent = parent.parentElement) {
		const style = getComputedStyle(parent);
		if (
			/auto|scroll/.test(style.overflowY + style.overflowX) &&
			(parent.scrollHeight > parent.clientHeight || parent.scrollWidth > parent.clientWidth)
		)
			return true;
	}
	return false;
}
/** The row `key` names where it is on screen (a character is listed in the picker and on the selection screen). */
export const rowOf = (key: string) =>
	[
		...document.querySelectorAll<HTMLElement>(
			`[data-row="${CSS.escape(key)}"], [data-tile="${CSS.escape(key)}"]`
		)
	].find((el) => el.getClientRects().length > 0);
/** After a confirmed Move to Trash, focus goes where the removed row was: to the row now after it in its list, else the
 *  one before, else `fallback`. Call this with the row before removing it, and what it returns once the row is gone and
 *  every dialog has closed. A list marks its container `data-rows` and each row `data-row` (Wardrobe tiles: `data-tile`)
 *  with a key that finds the row again after the list re-renders; a row that is not a button focuses its first one. */
export function successorFocus(
	row: Element | null | undefined,
	fallback?: () => HTMLElement | null | undefined
) {
	const list = row?.closest<HTMLElement>('[data-rows]');
	const key = (el: HTMLElement) => el.dataset.row ?? el.dataset.tile;
	const rows = () =>
		[...(list?.querySelectorAll<HTMLElement>('[data-row], [data-tile]') ?? [])].filter(
			(el) => el.closest('[data-rows]') === list
		);
	const before = rows(),
		at = before.indexOf(row as HTMLElement);
	const keys = at < 0 ? [] : [before[at + 1], before[at - 1]].map((el) => el && key(el));
	return async () => {
		await tick();
		await new Promise(requestAnimationFrame);
		const after = rows();
		const peer = keys.map((k) => k && after.find((el) => key(el) === k)).find(Boolean);
		(peer ? (peer.matches('button') ? peer : peer.querySelector('button')) : fallback?.())?.focus();
	};
}
/** The customization panel's open tab (Moves, States): where focus goes when its list has no row left. */
export const selectedTab = () =>
	document.querySelector<HTMLElement>('[role=tablist] [role=tab][aria-selected="true"]');
/** Focus the next or previous item, then the category heading, then the active Favorites control.
 *  The paid New item tile is not a row. */
export function itemSuccessor(id: string) {
	const tile = rowOf(id);
	const group = tile?.closest<HTMLElement>('[data-group]')?.dataset.group;
	return successorFocus(tile, () => {
		const heading = group
			? document.querySelector<HTMLElement>(`[data-group="${CSS.escape(group)}"] .bu-section-title`)
			: null;
		// The heading takes focus only from script, so it never joins the Tab order.
		heading?.setAttribute('tabindex', '-1');
		return heading ?? document.querySelector<HTMLElement>('[data-favorites-filter-active]');
	});
}
export function restoreTrigger(target: HTMLElement | null) {
	const dialog = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].at(-1);
	if (dialog) {
		if (visibleInViewport(target) && dialog.contains(target)) target.focus({ preventScroll: true });
		return;
	}
	const movedExport = target
		?.closest('.header-export')
		?.closest('.experience[data-overflow~="export"]')
		?.querySelector<HTMLElement>('.experience-header [popovertarget="experience-options"]');
	const fallback = [
		movedExport,
		...document.querySelectorAll<HTMLElement>('.project-btn,.experience-header button')
	].find(visibleInViewport);
	(visibleInViewport(target) ? target : fallback)?.focus({ preventScroll: true });
}
const placements = new WeakMap<HTMLElement, () => void>();
const openers = new WeakMap<HTMLElement, HTMLElement>();
export function popoverFocus(
	event: { currentTarget: HTMLElement; newState: string; source?: Element | null },
	focusFirst = true,
	anchor?: DOMRect
) {
	const menu = event.currentTarget;
	const activated = openingTrigger();
	const source =
		event.source instanceof HTMLElement && visibleInViewport(event.source)
			? event.source
			: activated?.getAttribute('popovertarget') === menu.id && visibleInViewport(activated)
				? activated
				: // A trigger hidden at this width (Share inside More on phones) hands its anchor to `data-popover-fallback`.
					([
						...document.querySelectorAll<HTMLElement>(
							`[popovertarget="${CSS.escape(menu.id)}"], [data-popover-fallback="${CSS.escape(menu.id)}"]`
						)
					].find(visibleInViewport) ?? null);
	const opener = event.newState === 'open' ? source : (openers.get(menu) ?? source);
	const prior = placements.get(menu);
	prior?.();
	placements.delete(menu);
	delete menu.dataset.positioned;
	if (event.newState === 'open') {
		if (opener) openers.set(menu, opener);
		const surface = menu.querySelector<HTMLElement>(':scope > .bu-popover-surface');
		const pointer = menu.querySelector<HTMLElement>(':scope > .bu-popover-arrow');
		if (opener && surface && pointer) {
			const reference = anchor ? { getBoundingClientRect: () => anchor } : opener;
			let active = true;
			let sequence = 0;
			const place = () => {
				const current = ++sequence;
				void computePosition(reference, menu, {
					strategy: 'fixed',
					placement: (menu.dataset.placement || 'bottom-end') as Placement,
					middleware: [
						offset(8),
						flip({ padding: 8, fallbackAxisSideDirection: 'start' }),
						shift({ padding: 8 }),
						size({
							padding: 8,
							apply({ availableHeight }) {
								const maxHeight = `${Math.max(0, availableHeight)}px`;
								if (surface.style.maxHeight !== maxHeight) surface.style.maxHeight = maxHeight;
							}
						}),
						arrow({ element: pointer, padding: 12 }),
						hide()
					]
				}).then(({ x, y, placement, middlewareData }) => {
					if (!active || current !== sequence) return;
					if (middlewareData.hide?.referenceHidden) {
						// The trigger scrolled out of view: closing must not pull focus to the header (see below).
						menu.dataset.scrolledAway = '';
						menu.hidePopover();
						return;
					}
					menu.style.left = `${x}px`;
					menu.style.top = `${y}px`;
					menu.dataset.side = placement.split('-')[0];
					const point = middlewareData.arrow;
					if (point?.x !== undefined) menu.style.setProperty('--bu-arrow-x', `${point.x}px`);
					if (point?.y !== undefined) menu.style.setProperty('--bu-arrow-y', `${point.y}px`);
					if (!point || Math.abs(point.centerOffset) > 1) menu.dataset.arrowHidden = '';
					else delete menu.dataset.arrowHidden;
					menu.dataset.positioned = '';
				});
			};
			const stop = autoUpdate(reference, menu, place);
			placements.set(menu, () => {
				active = false;
				stop();
			});
		}
		if (focusFirst)
			requestAnimationFrame(() => {
				if (!menu.matches(':popover-open')) return;
				// A menu with a current choice opens on it (the open character, below the name menu's prompt).
				// Hidden (phone-only) and disabled rows ignore focus(), so move on to the first row that takes it.
				for (const row of [
					...menu.querySelectorAll<HTMLElement>('[aria-checked="true"]'),
					...menu.querySelectorAll<HTMLElement>('button,[href],input')
				]) {
					row.focus();
					if (document.activeElement === row) break;
				}
			});
	} else {
		openers.delete(menu);
		const surface = menu.querySelector<HTMLElement>(':scope > .bu-popover-surface');
		if (surface) surface.style.maxHeight = '';
		const scrolledAway = 'scrolledAway' in menu.dataset;
		delete menu.dataset.scrolledAway;
		// Do not steal focus from a control/world the user clicked to dismiss it.
		if (
			document.activeElement === document.body ||
			menu.contains(document.activeElement) ||
			document.activeElement === opener
		) {
			// Scrolled out of a list, the opener is still the right place to continue from: focus it where it is, without
			// scrolling the list back, instead of falling back to the header. A trigger clipped away for good still
			// falls back to a visible control.
			if (scrolledAway && opener && inScroller(opener)) opener.focus({ preventScroll: true });
			else restoreTrigger(opener);
		}
	}
}

/** A re-render can replace the control an open popover hangs from (a resize moves an Equipped slot to another row).
 *  Hang it from the replacement, so it stays open in place and focus still returns there. */
export function replaceOpeners(
	replacement: (opener: HTMLElement) => HTMLElement | null | undefined
) {
	for (const menu of document.querySelectorAll<HTMLElement>(':popover-open')) {
		const opener = openers.get(menu);
		const next = opener && !opener.isConnected && replacement(opener);
		if (!next) continue;
		if (visibleInViewport(next))
			popoverFocus({ currentTarget: menu, newState: 'open', source: next }, false);
		else {
			// As when its opener scrolls out of view.
			openers.set(menu, next);
			menu.dataset.scrolledAway = '';
			menu.hidePopover();
		}
	}
}

/** Controls whose arrow keys move between their options or rows (Studio.svelte's T2 handler). */
export const ARROW_GROUPS =
	'[role=tablist], [role=radiogroup], .seg[role=group], [role=menu], [data-arrows]';

/** Arrow keys, Home and End move focus through a menu's enabled items in DOM order. */
export function navigateMenu(menu: HTMLElement, event: KeyboardEvent) {
	// Nested menus own their own arrows; leave those keys to them.
	if (event.target instanceof Element && event.target.closest('[role=menu]') !== menu) return;
	const items = [
		...menu.querySelectorAll<HTMLElement>('[role=menuitem],[role=menuitemradio]')
	].filter(
		(item) =>
			!item.matches(':disabled,[hidden]') &&
			item.getClientRects().length > 0 &&
			item.closest('[role=menu]') === menu
	);
	if (!items.length) return;
	const at = items.indexOf(document.activeElement as HTMLElement);
	let target: HTMLElement | undefined;
	if (event.key === 'Home') target = items[0];
	else if (event.key === 'End') target = items.at(-1);
	else if (event.key === 'ArrowDown') target = at < 0 ? items[0] : items[(at + 1) % items.length];
	else if (event.key === 'ArrowUp')
		target = at < 0 ? items.at(-1) : items[(at - 1 + items.length) % items.length];
	if (!target) return;
	if (target === document.activeElement) return;
	event.preventDefault();
	// The app also has a global arrow handler for menus; leaving this one to own the move keeps its
	// unavailable rows focusable.
	event.stopPropagation();
	target.focus();
}
