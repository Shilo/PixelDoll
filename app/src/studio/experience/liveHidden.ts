/** The worn items live play hid on a move for missing frames, whose ways to fit stay under its notes. */
export type LiveHidden = { clip: string; items: string[] } | null;

/** Kept once the player stops (Standing shows every item) so the fit can be clicked; replaced when another move hides items;
 *  dropped when live play ends or the player goes on with another move that shows every item. */
export function nextLiveHidden(
	previous: LiveHidden,
	now: { live: boolean; moving: boolean; clip: string | null | undefined; hidden: string[] }
): LiveHidden {
	if (!now.live) return null;
	if (now.hidden.length && now.clip)
		return previous?.clip === now.clip &&
			previous.items.length === now.hidden.length &&
			previous.items.every((id, i) => id === now.hidden[i])
			? previous
			: { clip: now.clip, items: now.hidden };
	return now.moving && previous && previous.clip !== now.clip ? null : previous;
}
