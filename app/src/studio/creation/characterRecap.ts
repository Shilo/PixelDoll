import { formatNumber, t } from 'whisper-i18n/svelte';

/** Where a recap value moves focus: a Game view choice group, or the facings in Advanced. */
export type RecapTarget = 'directions' | 'camera' | 'sizes' | 'facings';

/**
 * New character's receipt: what is hard to change after creation (directions and camera are fixed, a different size
 * needs a paid copy), in the order the Game view section shows them, and whether the facings were edited by hand. Each
 * value names the control it came from. An unreadable size (an empty or partly typed field) is left out rather than
 * shown as a wrong number.
 */
export function characterRecap(choice: {
	directions: number;
	unique?: boolean;
	camera: string;
	size: number | null | undefined;
	edited: boolean;
}): { lead: string; values: { text: string; target: RecapTarget }[] } {
	return {
		lead: t('creation.hardToChange'),
		values: [
			{
				text: choice.unique
					? t('create.form.presets.unique')
					: t('export.count.directions', { count: choice.directions }),
				target: 'directions'
			},
			{ text: choice.camera, target: 'camera' },
			...(choice.size && Number.isFinite(choice.size)
				? [
						{
							text: t('sizePreview.bodyMeasure', { size: formatNumber(choice.size) }),
							target: 'sizes' as const
						}
					]
				: []),
			...(choice.edited ? [{ text: t('creation.facingsEdited'), target: 'facings' as const }] : [])
		]
	};
}
