/** One section of a creation panel's page and its index entry. */
export interface CreationSection {
	id: string;
	label: string;
	/** Its one control draws the title beside its own arrows. Keep the heading for navigation only. */
	hideHeading?: boolean;
	/** The section's current value in words, shown on its header. */
	value?: string;
	/** Its values differ from their defaults (a dot on its index entry). */
	changed?: boolean;
	/** A section shown as one row with its value as a summary (Advanced), opened in place. The flow keeps whether it is open. */
	disclosure?: { open: boolean; ontoggle: (open: boolean) => void };
}

/** The recap returns to the selected frame when there is a strip, or to the selected source tile. */
export function checkedSourceFrame(id: string) {
	const checked = (suffix: string) =>
		document.getElementById(`${id}-${suffix}`)?.querySelector<HTMLElement>('[aria-checked=true]');
	return checked('frames') ?? checked('sources') ?? null;
}

/** The page is scrolled to its end (a page that does not scroll never is, so its first section stays current). */
export const scrolledToEnd = (scrollTop: number, maxScroll: number) =>
	maxScroll > 2 && scrollTop >= maxScroll - 2;

/**
 * The index of the section the scroll is in: the last one whose top (`tops`, page coordinates) has reached the top of the
 * page within `slack` px, or the last section once the page is scrolled to its end, so a short last section can still
 * become current.
 */
export function currentSection(
	tops: readonly number[],
	scrollTop: number,
	maxScroll: number,
	slack = 8
): number {
	if (!tops.length) return -1;
	if (scrolledToEnd(scrollTop, maxScroll)) return tops.length - 1;
	let current = 0;
	tops.forEach((top, index) => {
		if (top <= scrollTop + slack) current = index;
	});
	return current;
}
