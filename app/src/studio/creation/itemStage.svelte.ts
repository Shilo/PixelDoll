import { untrack } from 'svelte';
import { t } from 'whisper-i18n/svelte';
import { displayMessage } from '../../lib/i18n.ts';
import { DEFAULT_MOVE } from '../../lib/rig/rig.ts';
import { experience } from '../experience/state.svelte.ts';
import { canDraw } from '../drawing.svelte.ts';
import { slotLabelMessage } from '../slots.ts';
import { isDemo, openImport, store, ui, withKey } from '../state.svelte.ts';

/** Both item forms import equipment, with the selected slot as the fallback for Make new. Where the character can be
 *  drawn on, they also draw the item (`draw`) or bring an image of it from PixelLab (`pixellab`, after connecting). */
export function itemImportShortcut(
	slot: string,
	disabled: boolean,
	draw: () => void,
	pixellab: () => void,
	extract: (files: readonly File[]) => void
) {
	if (!slot || isDemo()) return;
	const drawable = canDraw();
	return {
		label: t('itemImport.title'),
		disabled,
		open: () => openImport('items', undefined, slot),
		draw,
		pixellab: drawable ? () => withKey(pixellab) : undefined,
		extract: drawable ? extract : undefined
	};
}

/** New item and New looks share the standing pose. Facing changes here leave Studio playback alone. */
export function setupItemStage(selectedSlot: () => string) {
	const animations = untrack(() => store.project?.manifest.rig.animations);
	const standing = animations?.some(({ id }) => id === DEFAULT_MOVE)
		? DEFAULT_MOVE
		: animations?.[0]?.id;
	if (standing) experience.frozen = { clip: standing, frame: 0, direction: untrack(() => ui.dir) };
	$effect(() => {
		const slot = selectedSlot();
		experience.slotMark =
			!slot || isDemo()
				? null
				: { slot, label: displayMessage(slotLabelMessage(store.project?.manifest, slot)) };
	});
}
