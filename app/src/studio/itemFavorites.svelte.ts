import { message } from '../lib/message.ts';
import { preferenceStore } from './experience/preferenceStore.ts';
import { toast } from './state.svelte.ts';

export function createItemFavorites(projectId: () => string) {
	let ids = $state.raw<string[]>([]);
	let only = $state(false);
	const preferences = $derived(
		preferenceStore(`pixeldoll.wardrobeFavorites:${projectId()}`, (text) => {
			const values: unknown = JSON.parse(text ?? '[]');
			return Array.isArray(values)
				? values.filter((id): id is string => typeof id === 'string')
				: [];
		})
	);
	const filterPreference = $derived(
		preferenceStore(`pixeldoll.wardrobeFavoritesOnly:${projectId()}`, (text) => text === 'true')
	);
	$effect(() => {
		const current = preferences;
		ids = current.read();
		return current.watch(() => (ids = current.read()));
	});
	$effect(() => {
		const current = filterPreference;
		only = current.read();
		return current.watch(() => (only = current.read()));
	});
	return {
		get projectId() {
			return projectId();
		},
		get only() {
			return only;
		},
		setOnly(value: boolean) {
			// Keep this tab usable if its browser blocks storage.
			filterPreference.update(() => value);
			only = value;
		},
		has: (id: string) => ids.includes(id),
		toggle(id: string) {
			const add = !ids.includes(id);
			const result = preferences.update((saved) =>
				add ? (saved.includes(id) ? saved : [...saved, id]) : saved.filter((item) => item !== id)
			);
			if (!result.saved) {
				toast(message('wardrobe.favoriteSaveFailed'));
				return false;
			}
			ids = result.preferences;
			return true;
		}
	};
}

export type ItemFavorites = ReturnType<typeof createItemFavorites>;
