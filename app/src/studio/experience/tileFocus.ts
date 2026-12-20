const collection = '[data-tile-nav]';
const tile = 'button.item-tile';
const ring = 6;
// Preserve the intended column across short rows and the wider category tiles.
// A fresh focus, a horizontal key or a reflow starts a new column.
const verticalColumn = new WeakMap<HTMLElement, { center: number; x: number }>();

export function tileButtons(group: HTMLElement) {
	return [...group.querySelectorAll<HTMLButtonElement>(tile)].filter(
		(button) =>
			button.closest(collection) === group &&
			!button.matches(':disabled') &&
			!button.closest('[hidden], [inert]') &&
			button.getClientRects().length > 0
	);
}

export function focusTile(button: HTMLElement) {
	button.focus({ preventScroll: true });
	if (document.activeElement !== button) return false;
	revealTile(button);
	return true;
}

/** Reveal keyboard focus inside the tile's own scroller, leaving room for the sticky header and focus ring. */
export function revealTile(button: HTMLElement) {
	const scroller = button.closest<HTMLElement>('[data-tile-scroll]');
	if (!scroller) return false;
	const section = button.closest('.slot-section');
	const header = section?.querySelector<HTMLElement>(':scope > .bu-section-head');
	const inset = header && getComputedStyle(header).position === 'sticky' ? header.offsetHeight : 0;
	const box = scroller.getBoundingClientRect();
	const bounds = button.getBoundingClientRect();
	const top = box.top + inset + ring;
	const bottom = box.top + scroller.clientHeight - ring;
	const delta =
		bounds.top < top
			? bounds.top - top
			: bounds.bottom > bottom
				? Math.min(bounds.bottom - bottom, bounds.top - top)
				: 0;
	if (delta) scroller.scrollTop += delta;
	return delta !== 0;
}

function visualTiles(group: HTMLElement) {
	const equipped = group.getAttribute('role') === 'grid';
	return tileButtons(group).map((button) => {
		// A split Try on baseline has two buttons in one cell. Its cell shares the row with the look tiles.
		const cell = button.closest('.baseline-tile') ?? button;
		const bounds = button.getBoundingClientRect();
		return {
			button,
			cell,
			row: equipped ? cell.closest('[role=row]')! : Math.round(cell.getBoundingClientRect().top),
			x: (bounds.left + bounds.right) / 2,
			y: (bounds.top + bounds.bottom) / 2
		};
	});
}

/** Only the outer tile groups in the Wardrobe list connect. Pickers and open Try on folders stay local. */
function adjacentSectionRow(group: HTMLElement, forward: boolean) {
	if (group.parentElement?.closest(collection)) return [];
	let section = group.closest('.slot-section');
	while (section) {
		section = forward ? section.nextElementSibling : section.previousElementSibling;
		if (!section?.matches('.slot-section')) continue;
		const neighbor = section.querySelector<HTMLElement>(collection);
		if (!neighbor) continue;
		const tiles = visualTiles(neighbor);
		const edge = forward ? tiles[0] : tiles.at(-1);
		if (edge) return tiles.filter((entry) => entry.row === edge.row);
	}
	return [];
}

/** One press of Enter acts once when it starts or lands in `root`. It often moves focus (into a menu, a picker or a sheet,
 *  or back to a tile), and while held it would repeat as a click on whatever button has focus then, priced ones included.
 *  A field keeps its own repeats. */
export function singleEnter(root: HTMLElement) {
	let pressed: EventTarget | null = null;
	let pressedInside = false;
	function keydown(event: KeyboardEvent) {
		if (event.key !== 'Enter') return;
		const target = event.target;
		const inside = target instanceof Node && root.contains(target);
		if (!event.repeat) {
			pressed = target;
			// Kept from the press: its button can be gone by the time the key repeats.
			pressedInside = inside;
		} else if (
			(inside || pressedInside) &&
			(target !== pressed || target instanceof HTMLButtonElement)
		)
			event.preventDefault();
	}
	window.addEventListener('keydown', keydown, true);
	return () => window.removeEventListener('keydown', keydown, true);
}

/** Arrow navigation owns only primary tiles. Enter (see singleEnter), Space, Tab and context menus
 *  stay native. */
export function tileFocus(group: HTMLElement) {
	function focusin(event: FocusEvent) {
		const target = event.target;
		if (!(target instanceof HTMLElement)) return;
		verticalColumn.delete(target);
		if (target.matches(`${tile}:focus-visible`) && target.closest(collection) === group)
			revealTile(target);
	}
	function keydown(event: KeyboardEvent) {
		const key = event.key;
		const edge = key === 'Home' || key === 'End';
		if (
			event.defaultPrevented ||
			event.isComposing ||
			!(event.target instanceof HTMLButtonElement) ||
			!event.target.matches(tile) ||
			event.target.closest(collection) !== group
		)
			return;
		if (
			event.altKey ||
			event.metaKey ||
			event.shiftKey ||
			(event.ctrlKey && !edge) ||
			(!edge && !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key))
		)
			return;
		const tiles = visualTiles(group);
		const from = tiles.find(({ button }) => button === event.target);
		if (!from) return;
		const vertical = key === 'ArrowUp' || key === 'ArrowDown';
		if (!vertical) verticalColumn.delete(from.button);
		const column = verticalColumn.get(from.button);
		const x = column?.center === from.x ? column.x : from.x;
		function ownKey() {
			event.preventDefault();
			event.stopPropagation();
		}
		const row = tiles.filter((entry) => entry.row === from.row);
		if (edge) {
			ownKey();
			const scope = event.ctrlKey ? tiles : row;
			const target = key === 'Home' ? scope[0] : scope.at(-1);
			if (target && target !== from) focusTile(target.button);
			return;
		}
		const forward = key === 'ArrowRight' || key === 'ArrowDown';
		const direction = forward ? 1 : -1;
		const closest = (entries: typeof tiles, axis: 'x' | 'y') => {
			const origin = axis === 'x' ? x : from.y;
			return entries.sort((a, b) => Math.abs(a[axis] - origin) - Math.abs(b[axis] - origin))[0];
		};
		let target: (typeof tiles)[number] | undefined;
		if (!vertical) {
			const nextColumn = closest(
				row.filter((entry) => (entry.x - from.x) * direction > 1),
				'x'
			);
			if (nextColumn)
				target = closest(
					row.filter((entry) => entry.cell === nextColumn.cell),
					'y'
				);
		} else {
			target = closest(
				row.filter((entry) => entry.cell === from.cell && (entry.y - from.y) * direction > 1),
				'y'
			);
			if (!target) {
				const rows = [...new Set(tiles.map((entry) => entry.row))];
				const next = rows[rows.indexOf(from.row) + direction];
				const nextRow =
					next === undefined
						? adjacentSectionRow(group, forward)
						: tiles.filter((entry) => entry.row === next);
				const nextColumn = closest(nextRow, 'x');
				if (nextColumn)
					target = nextRow
						.filter((entry) => entry.cell === nextColumn.cell)
						.sort((a, b) => (a.y - b.y) * direction)[0];
			}
		}
		// A semantic grid owns its boundary keys. In a native tile group, the browser can still scroll at an edge.
		if (target || group.getAttribute('role') === 'grid') ownKey();
		if (target && focusTile(target.button) && vertical)
			verticalColumn.set(target.button, { center: target.x, x });
	}
	group.addEventListener('focusin', focusin);
	group.addEventListener('keydown', keydown);
	return () => {
		group.removeEventListener('focusin', focusin);
		group.removeEventListener('keydown', keydown);
	};
}
