import { workspaceCopy } from '../lib/store/workspace-mode.ts';

// Where the next new tab or launch opens. A refresh follows the tab's own history instead (Studio.svelte).
const key = 'pixeldoll.studio.destination';

interface Destination {
	/** The character open in Customize, or empty on Characters. */
	project: string;
	/** New character is open: empty shows its form, anything else names the attempt it presents. */
	creator?: string;
}

export function readDestination(): Destination {
	if (workspaceCopy) return { project: '' };
	try {
		const value = JSON.parse(localStorage.getItem(key) ?? 'null');
		return {
			project: typeof value?.project === 'string' ? value.project : '',
			creator: typeof value?.creator === 'string' ? value.creator : undefined
		};
	} catch {
		// Site storage is optional, and an unreadable value counts as missing: open on Characters.
		return { project: '' };
	}
}

export function rememberDestination(destination: Destination) {
	try {
		localStorage.setItem(key, JSON.stringify(destination));
	} catch {
		// Site storage is optional: the next launch opens on Characters.
	}
}

/** Replaces a screen that can no longer be shown, unless another tab has moved on since: its newer choice stays. */
export function replaceDestination(shown: string, destination: Destination) {
	if (JSON.stringify(readDestination()) === shown) rememberDestination(destination);
}

export function clearDestination() {
	try {
		localStorage.removeItem(key);
	} catch {
		// Nothing was saved without site storage.
	}
}
