import type { Preset } from '../../lib/store/manifest.ts';

const MARK_MS = 600;

// Wardrobe pushes intent, never geometry. Preview consumes it on its existing draw loop.
// A change targets the next outfit, whereas a tap already targets the one on screen.
export class GearFeedback {
	// Only the mounted Try on grid can reveal a temporary look on the character.
	revealLook?: (id: string) => void;
	private inspection = '';
	private open = false;
	private pending?: { project: string; slot: string; item: string | null; until: number };
	private brief?: { slot: string; until: number };

	get active() {
		return !!(this.inspection || this.pending || this.brief);
	}

	change(project: string, slot: string, item: string | null) {
		this.brief = undefined;
		this.pending = { project, slot, item, until: performance.now() + MARK_MS };
	}

	tap(slot: string) {
		this.pending = undefined;
		this.brief = { slot, until: performance.now() + MARK_MS };
	}

	inspect(slot: string, open = false) {
		this.inspection = slot;
		this.open = open;
		if (slot) this.clear();
	}

	clear() {
		if (this.pending) this.pending = undefined;
		if (this.brief) this.brief = undefined;
	}

	/** Reset the previous selection before accepting a wear that changed the pose or outfit. */
	target(
		now: number,
		project: string,
		outfit: Preset['items'],
		changed: boolean,
		pointing?: string
	) {
		if (changed && this.brief) this.brief = undefined;
		const request = this.pending;
		if (request) {
			this.pending = undefined;
			if (request.project === project && (outfit[request.slot] ?? null) === request.item)
				this.brief = request;
		}
		// A picker closes asynchronously. A wear may arrive one frame before its close event.
		if (this.brief && (pointing || now >= this.brief.until)) this.brief = undefined;
		if (this.open) return this.inspection;
		return pointing || this.inspection || this.brief?.slot;
	}
}

export const gearFeedback = new GearFeedback();
