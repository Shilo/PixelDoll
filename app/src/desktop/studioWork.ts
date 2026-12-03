import { SvelteSet } from 'svelte/reactivity';
import { writable } from 'svelte/store';

const pending = new SvelteSet<symbol>();

export const desktopDispatcherFailure = writable<'incompatible' | 'disconnected' | undefined>();

export const desktopStudioWorkPending = () => pending.size > 0;

export function beginDesktopStudioWork() {
	const call = Symbol();
	pending.add(call);
	return () => pending.delete(call);
}
