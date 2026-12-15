/** Open character views hold this lock in shared mode. Cloud Sync needs it in exclusive mode to delete the record. */
export const characterViewLock = (id: string) => `pixeldoll-character-view:${id}`;

export const UNSAVED_DRESS_PREFIX = 'pixeldoll.unsaved.';
export const unsavedDressKey = (id: string) => UNSAVED_DRESS_PREFIX + id;

/** Resolve when the shared lock is held, with a callback that releases it. A closed or crashed tab also releases it. */
export function holdCharacterView(id: string): Promise<() => void> {
	return new Promise((resolve, reject) => {
		void navigator.locks
			.request(
				characterViewLock(id),
				{ mode: 'shared' },
				() => new Promise<void>((release) => resolve(release))
			)
			.catch(reject);
	});
}
