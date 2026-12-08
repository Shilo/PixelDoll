/** Live toasts: the live views' short stage notifications (LiveToasts.svelte), apart from the app's single Toast.
 *  One rule for every message: it shows the first time it comes up, for LIVE_TOAST.duration, then fades. A message is its
 *  text, and it shows once per state: the host starts a fresh state for each character and view. */

export interface LiveToast {
	text: string;
	/** When it leaves, in ms on the same clock as `now`. */
	expires: number;
}

export interface LiveToastState {
	/** Oldest first: the stack grows upward from the newest at the bottom. */
	shown: readonly LiveToast[];
	/** Every message shown so far, which never shows again. */
	seen: ReadonlySet<string>;
}

export const LIVE_TOAST = { duration: 5000, max: 3 } as const;

export function emptyLiveToasts(): LiveToastState {
	return { shown: [], seen: new Set() };
}

/** The toasts at `now`, given the messages the stage reports. Returns `state` itself when nothing changed. */
export function nextLiveToasts(
	state: LiveToastState,
	messages: readonly string[],
	now: number
): LiveToastState {
	const fresh = [...new Set(messages)].filter((text) => !state.seen.has(text));
	const kept = state.shown.filter((toast) => toast.expires > now);
	if (!fresh.length && kept.length === state.shown.length) return state;
	const shown = [...kept, ...fresh.map((text) => ({ text, expires: now + LIVE_TOAST.duration }))];
	return { shown: shown.slice(-LIVE_TOAST.max), seen: new Set([...state.seen, ...fresh]) };
}

/** Milliseconds until the next toast leaves, or null when none shows. */
export function nextLiveToastWake(state: LiveToastState, now: number): number | null {
	if (!state.shown.length) return null;
	return Math.max(0, Math.min(...state.shown.map((toast) => toast.expires)) - now);
}
