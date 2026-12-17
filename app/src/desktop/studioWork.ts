import { writable } from 'svelte/store';

export const desktopDispatcherFailure = writable<'incompatible' | 'disconnected' | undefined>();
