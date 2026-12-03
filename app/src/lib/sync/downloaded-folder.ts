// Read a downloaded copy of the cloud folder without trusting its wrapping. Provider websites add their own folder
// around the download ("PixelDoll/…", GitHub's "repo-branch/pixeldoll-sync/…"), and a large folder may be downloaded
// as several ZIPs. The format marker decides where the library starts; everything else outside it is ignored.
import { unzip } from '../store/zip.ts';
import { LocalizedError } from '../message.ts';

const MARKER = 'pixeldoll-sync.json';
const SYNC_ENTRY = /^(?:devices|revs|objects|packs)\//;

export const NOT_A_SYNC_FOLDER = 'This is not a downloaded Cloud Sync folder.';
export const AMBIGUOUS_SYNC_FOLDERS =
	'This download contains more than one Cloud Sync folder. Download one folder at a time.';
export const CONFLICTING_SYNC_FILES =
	'This download contains two different copies of a Cloud Sync file.';

const isSyncEntry = (path: string) => path === MARKER || SYNC_ENTRY.test(path);

function sameBytes(a: Uint8Array, b: Uint8Array) {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
	return true;
}

/** Paths relative to the library root, from one or more ZIPs of the same downloaded folder. */
export async function readDownloadedFolder(zips: Uint8Array[]): Promise<Map<string, Uint8Array>> {
	const archives: Map<string, Uint8Array>[] = [];
	const roots = new Set<string>();
	for (const bytes of zips) {
		const files = await unzip(bytes);
		archives.push(files);
		for (const name of files.keys()) {
			const slash = name.lastIndexOf('/');
			if (name.slice(slash + 1) === MARKER) roots.add(name.slice(0, slash + 1));
		}
	}
	const invalid = (reason: string) => new LocalizedError(reason, 'cloudSync.import.invalid');
	if (!roots.size) throw invalid(NOT_A_SYNC_FOLDER);
	if (roots.size > 1) throw invalid(AMBIGUOUS_SYNC_FOLDERS);
	const root = roots.values().next().value!;
	const legacyWrapper = !root.slice(0, -1).includes('/');

	const folder = new Map<string, Uint8Array>();
	for (const archive of archives) {
		// A split personal download may leave a ZIP unwrapped. A repository ZIP has one explicit sync folder.
		const unwrapped = legacyWrapper && ![...archive.keys()].some((name) => name.startsWith(root));
		for (const [name, data] of archive) {
			if (!unwrapped && !name.startsWith(root)) continue;
			const path = unwrapped ? name : name.slice(root.length);
			if (!isSyncEntry(path)) continue;
			const existing = folder.get(path);
			if (existing && !sameBytes(existing, data)) throw invalid(CONFLICTING_SYNC_FILES);
			if (!existing) folder.set(path, data);
		}
	}
	return folder;
}
