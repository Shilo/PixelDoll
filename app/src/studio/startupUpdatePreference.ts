import { writable } from 'svelte/store';
import { setStartupAutoUpdateEnabled, startupAutoUpdateEnabled } from '../lib/startup-update.ts';

const preference = writable(startupAutoUpdateEnabled(), (set) => {
	const sync = () => set(startupAutoUpdateEnabled());
	window.addEventListener('storage', sync);
	sync();
	return () => window.removeEventListener('storage', sync);
});

export const startupUpdatePreference = { subscribe: preference.subscribe };

export function saveStartupUpdatePreference(enabled: boolean): boolean {
	const saved = setStartupAutoUpdateEnabled(enabled);
	preference.set(startupAutoUpdateEnabled());
	return saved;
}
