import { SvelteSet } from 'svelte/reactivity';

const pending = new SvelteSet<symbol>();

export const desktopStudioWorkPending = () => pending.size > 0;

export function beginDesktopStudioWork() {
	const call = Symbol();
	pending.add(call);
	return () => pending.delete(call);
}
