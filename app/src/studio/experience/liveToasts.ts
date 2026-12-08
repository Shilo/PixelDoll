/** Live toasts: the live views' short stage notifications (LiveToasts.svelte), apart from the app's single Toast.
 *  The stage reports what is true each moment as specs; this schedules which rows show and for how long, so a condition
 *  that flickers with movement shows once, stays long enough to read or use, then fades instead of following every step. */

export type LiveToastTone = 'neutral' | 'info' | 'warning' | 'danger';

/** How a row's condition ending affects it. timed: it stays its time anyway (still readable and clickable after the player
 *  stops); while: it also leaves when the condition ends (progress, the movement hint); hold: it stays exactly as long as
 *  the condition (errors), with no timer. */
export type LiveToastLife = 'timed' | 'while' | 'hold';

export interface LiveToastSpec<A = unknown> {
	/** Identity: the same key updates the shown row in place, without restarting its time. */
	key: string;
	text: string;
	tone: LiveToastTone;
	/** At most one concise action, rendered by the host. */
	action?: A;
	/** A spinner instead of the tone's icon. */
	busy?: boolean;
	life?: LiveToastLife;
	/** How long it shows, in ms. */
	duration?: number;
	/** How long after showing it may not show again, in ms. */
	cooldown?: number;
	/** When the condition last started, for one that can start again while it holds (each refused attack): a newer
	 *  value shows the row again, or restarts its time, whatever the cooldown. */
	since?: number;
}

export interface LiveToast<A = unknown> extends LiveToastSpec<A> {
	/** When it leaves, in ms on the same clock as `now`; Infinity for hold. */
	expires: number;
}

export interface LiveToastState<A = unknown> {
	/** Oldest first: the stack grows upward from the newest at the bottom. */
	shown: readonly LiveToast<A>[];
	/** The keys active at the last update: only a condition that newly starts can show. */
	active: ReadonlySet<string>;
	/** When each key last showed. */
	lastShown: ReadonlyMap<string, number>;
	/** Each key's `since` when it last showed. */
	since: ReadonlyMap<string, number | undefined>;
}

export const LIVE_TOAST = {
	duration: 5000,
	/** Rows with an action stay longer so the action can be reached. */
	actionDuration: 9000,
	/** A condition that ends and starts again (stopping and walking on) shows again only after this. */
	cooldown: 30_000,
	/** Time left to a row once a pause ends, so it never vanishes under the pointer. */
	grace: 2000,
	max: 3
} as const;

export function emptyLiveToasts<A = unknown>(): LiveToastState<A> {
	return { shown: [], active: new Set(), lastShown: new Map(), since: new Map() };
}

const lifetime = (spec: LiveToastSpec<unknown>, now: number) =>
	(spec.life ?? 'timed') === 'hold'
		? Infinity
		: now + (spec.duration ?? (spec.action ? LIVE_TOAST.actionDuration : LIVE_TOAST.duration));

const same = <A>(a: LiveToast<A>, b: LiveToastSpec<A>) =>
	a.text === b.text &&
	a.tone === b.tone &&
	a.action === b.action &&
	a.busy === b.busy &&
	a.life === b.life;

/** The rows to show at `now` for the active `specs`. `paused`: a pointer or focus is on a row's action, so nothing expires.
 *  Returns `state` itself when nothing changed. */
export function nextLiveToasts<A>(
	state: LiveToastState<A>,
	specs: readonly LiveToastSpec<A>[],
	now: number,
	paused = false
): LiveToastState<A> {
	const bySpec = new Map(specs.map((spec) => [spec.key, spec]));
	let changed = false;
	const lastShown = new Map(state.lastShown);
	const since = new Map(state.since);
	const restarted = (spec: LiveToastSpec<A>) =>
		spec.since !== undefined && spec.since !== state.since.get(spec.key);
	const shown: LiveToast<A>[] = [];
	for (const toast of state.shown) {
		const spec = bySpec.get(toast.key);
		const life = toast.life ?? 'timed';
		if (!spec && life !== 'timed') {
			changed = true;
			continue;
		}
		let expires = toast.expires;
		if (spec && restarted(spec)) {
			expires = lifetime(spec, now);
			lastShown.set(spec.key, now);
			since.set(spec.key, spec.since);
		}
		if (paused && expires !== Infinity) expires = Math.max(expires, now + LIVE_TOAST.grace);
		if (now >= expires) {
			changed = true;
			continue;
		}
		const next = spec && !same(toast, spec) ? { ...toast, ...spec, expires } : toast;
		if (next !== toast || expires !== toast.expires) changed = true;
		shown.push(expires === next.expires ? next : { ...next, expires });
	}
	for (const spec of specs) {
		if (shown.some((toast) => toast.key === spec.key)) continue;
		if (!restarted(spec)) {
			if (state.active.has(spec.key)) continue;
			const last = lastShown.get(spec.key);
			if (last !== undefined && now - last < (spec.cooldown ?? LIVE_TOAST.cooldown)) continue;
		}
		shown.push({ ...spec, expires: lifetime(spec, now) });
		lastShown.set(spec.key, now);
		since.set(spec.key, spec.since);
		changed = true;
	}
	// Too many: the oldest timed rows give way, then rows tied to their condition (progress); held errors never do.
	while (shown.length > LIVE_TOAST.max) {
		let index = shown.findIndex((toast) => (toast.life ?? 'timed') === 'timed');
		if (index < 0) index = shown.findIndex((toast) => toast.life === 'while');
		if (index < 0) break;
		shown.splice(index, 1);
	}
	const active = new Set(bySpec.keys());
	if (
		!changed &&
		active.size === state.active.size &&
		[...active].every((key) => state.active.has(key))
	)
		return state;
	return { shown, active, lastShown, since };
}

/** Milliseconds until the next row leaves, or null when none will by time alone. */
export function nextLiveToastWake(state: LiveToastState<unknown>, now: number): number | null {
	const next = Math.min(...state.shown.map((toast) => toast.expires));
	return Number.isFinite(next) ? Math.max(0, next - now) : null;
}
