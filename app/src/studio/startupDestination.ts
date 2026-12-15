import { workspaceCopy } from '../lib/store/workspace-mode.ts';

const key = 'pixeldoll.studio.destination';

interface Destination {
	project?: string;
	/** The empty string is the New character form, a nonempty value names a saved attempt. */
	creator?: string;
}

// This tab's sessionStorage copy comes first, then the one every PixelDoll tab shares.
const areas = () => [sessionStorage, localStorage];

function parse(raw: string | null): Destination | undefined {
	if (raw === null) return;
	try {
		const value = JSON.parse(raw);
		return {
			project: typeof value?.project === 'string' && value.project ? value.project : undefined,
			creator: typeof value?.creator === 'string' ? value.creator : undefined
		};
	} catch {
		// An unreadable value counts as missing.
		return;
	}
}

function each(write: (area: Storage) => void) {
	if (workspaceCopy) return;
	for (const area of areas())
		try {
			write(area);
		} catch {
			// Site preferences are optional. One unavailable area must not keep the other from changing.
		}
}

/** A reload restores this tab's own screen. A new tab or launch opens where any PixelDoll tab last was. */
export function readDestination(): Destination {
	if (workspaceCopy) return {};
	for (const area of areas())
		try {
			const saved = parse(area.getItem(key));
			if (saved) return saved;
		} catch {
			// Characters is the default when site preferences are unavailable.
		}
	return {};
}

/** Startup gives this tab its own copy, so its reloads never take another tab's later navigation. */
export function openDestination(): Destination {
	const destination = readDestination();
	if (!workspaceCopy)
		try {
			sessionStorage.setItem(key, JSON.stringify(destination));
		} catch {
			// Without sessionStorage a reload follows the shared copy.
		}
	return destination;
}

export function rememberDestination(destination: Destination) {
	const value = JSON.stringify(destination);
	each((area) => area.setItem(key, value));
}

/** A character that no longer opens leaves every saved destination that names it, keeping each one's creator. */
export function forgetDestinationProject(project: string) {
	each((area) => {
		const saved = parse(area.getItem(key));
		if (saved?.project === project) area.setItem(key, JSON.stringify({ creator: saved.creator }));
	});
}

export function clearDestination() {
	each((area) => area.removeItem(key));
}
