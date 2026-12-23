// The moving-attack fragments an engine export cuts, from the live view's waist and clips. Shared by the Export sheet and
// project folder publishing so both write the same files.
import { currentLiveClips, currentLiveLayering } from './experience/liveViews.ts';
import type { ActionSheetOptions } from '../lib/export/sheets.ts';
import type { Manifest } from '../lib/store/manifest.ts';

export function exportActionLayering(
	manifest: Manifest,
	enabled: boolean
): ActionSheetOptions | undefined {
	if (!enabled) return undefined;
	const layering = currentLiveLayering(manifest);
	const clips = currentLiveClips(manifest);
	return {
		waist: layering.waist,
		walk: clips.walk.slice(0, 1),
		// Attacks made from a gait's frames (derivedClips.ts) layer too, as in Play mode: export.ts maps them to the clips
		// it ships for them.
		attacks: [...clips.attack, ...clips.attackUp, ...clips.attackDown]
	};
}
