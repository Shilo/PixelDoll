import { preferenceStore } from './experience/preferenceStore.ts';

/** A character's favorite item ids, saved per device. */
export const favoritesPreference = (projectId: string) =>
	preferenceStore(`pixeldoll.wardrobeFavorites:${projectId}`, (text) => {
		const values: unknown = JSON.parse(text ?? '[]');
		return Array.isArray(values) ? values.filter((id): id is string => typeof id === 'string') : [];
	});
