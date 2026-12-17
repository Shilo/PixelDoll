import { workspaceCopy } from '../lib/store/workspace-mode.ts';

// When this device last made a full Library backup, so Settings can show how recent the user's recovery point is. A
// workspace copy's backup holds the copy, not this library, so it is not counted.
const KEY = 'pixeldoll.lastLibraryBackup';

function read() {
	try {
		const time = Number(localStorage.getItem(KEY));
		return time > 0 ? time : undefined;
	} catch {
		return undefined; // Optional: Settings then shows no backup time.
	}
}

let last = $state(read());
export const lastLibraryBackup = () => last;

/** `at`: when the backup read the library, so work saved while it was being packed does not count as backed up. */
export function noteLibraryBackup(at = Date.now()) {
	if (workspaceCopy) return;
	last = at;
	try {
		localStorage.setItem(KEY, String(last));
	} catch (error) {
		console.warn('PixelDoll could not remember the backup time.', error);
	}
}

if (typeof addEventListener === 'function')
	addEventListener('storage', (event) => {
		if (event.key === KEY || event.key === null) last = read();
	});
