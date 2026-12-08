import { formatNumber, t } from 'svelte-whisper/svelte';
import { artLayer } from '../lib/frames/history.ts';
import type { ItemClip } from '../lib/rig/reframe.ts';
import type { Manifest } from '../lib/store/manifest.ts';
import { displayMove } from './displayMove.ts';

/** An item a frame change cuts, in words: its name (the base item is the character's body) and how many of its shown
 *  frames lose pixels in which moves, or that only its references and earlier versions do. */
export function frameClipText(clip: ItemClip, m: Manifest): { name: string; detail: string } {
	const item = m.items.find((i) => i.id === clip.item);
	const name = clip.item === m.rig.baseItem ? t('adjustFrame.body') : (item?.name ?? clip.item);
	// A mirrored facing without its own row shows its source's frame, so it loses the same pixels.
	const shown = new Set<string>();
	for (const { use } of clip.frames) {
		const rows = item && artLayer(item, use.layer!)?.cells?.[use.clip!];
		for (const d of m.rig.directions)
			if (d.id === use.dir || (d.mirrorOf === use.dir && !rows?.[d.id]))
				shown.add(`${use.clip}/${d.id}/${use.cell}`);
	}
	const frames = shown.size;
	const cut = new Set(clip.frames.map(({ use }) => use.clip));
	const moves = m.rig.animations
		.filter((a) => cut.has(a.id))
		.map((a) => displayMove(a.id, m.rig.animations));
	return {
		name,
		detail: frames
			? t('adjustFrame.clipFrames', {
					count: frames,
					n: formatNumber(frames),
					moves: moves.join(', ')
				})
			: t('adjustFrame.clipSupport')
	};
}
