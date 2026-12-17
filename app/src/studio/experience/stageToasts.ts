/** Stage toasts: the stage's short notifications in every view (StageToasts.svelte), apart from the app's single Toast.
 *  One rule for every message: it shows the first time it comes up, for STAGE_TOAST.duration, then fades. At most
 *  STAGE_TOAST.max show at once; more wait their turn. A message is its text, and it shows once per state: the host starts
 *  a fresh state for each character and view. */

export interface StageToast {
	text: string;
	/** When it leaves, in ms on the same clock as `now`. */
	expires: number;
}

export interface StageToastState {
	/** Oldest first: the stack grows upward from the newest at the bottom. */
	shown: readonly StageToast[];
	/** Messages waiting for room, oldest first. */
	waiting: readonly string[];
	/** Every message shown or waiting so far, which never shows again. */
	seen: ReadonlySet<string>;
}

export const STAGE_TOAST = { duration: 5000, max: 3 } as const;

export function emptyStageToasts(): StageToastState {
	return { shown: [], waiting: [], seen: new Set() };
}

/** The toasts at `now`, given the messages the stage reports. Returns `state` itself when nothing changed. */
export function nextStageToasts(
	state: StageToastState,
	messages: readonly string[],
	now: number
): StageToastState {
	const fresh = [...new Set(messages)].filter((text) => !state.seen.has(text));
	const kept = state.shown.filter((toast) => toast.expires > now);
	const room = STAGE_TOAST.max - kept.length;
	if (!fresh.length && kept.length === state.shown.length && (room <= 0 || !state.waiting.length))
		return state;
	const waiting = [...state.waiting, ...fresh];
	const shown = [
		...kept,
		...waiting
			.splice(0, Math.max(0, room))
			.map((text) => ({ text, expires: now + STAGE_TOAST.duration }))
	];
	return { shown, waiting, seen: fresh.length ? new Set([...state.seen, ...fresh]) : state.seen };
}

/** Milliseconds until the next toast leaves, or null when none shows. */
export function nextStageToastWake(state: StageToastState, now: number): number | null {
	if (!state.shown.length) return null;
	return Math.max(0, Math.min(...state.shown.map((toast) => toast.expires)) - now);
}
