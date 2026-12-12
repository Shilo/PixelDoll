import { untrack } from 'svelte';
import { displayMessage } from '../../lib/i18n.ts';
import { DEFAULT_MOVE } from '../../lib/rig/rig.ts';
import { experience } from '../experience/state.svelte.ts';
import { slotLabelMessage } from '../slots.ts';
import { isDemo, store, ui } from '../state.svelte.ts';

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
