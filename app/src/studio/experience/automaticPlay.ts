// What Automatic plays for a Play mode action, for its settings label. It walks the same fallback chain Play mode does
// (liveRoles.ts) and skips clips without art, so the label names the clip that actually plays.
import { parseDerivedClipId, type RecipeName } from '../../lib/rig/derivedClips.ts';
import type { LiveClips, LiveRole } from './liveRoles.ts';

export type AutomaticPlay =
	/** A clip of the character's own. */
	| { kind: 'clip'; clip: string }
	/** Run without its own clip: Walk, played faster. */
	| { kind: 'faster'; clip: string }
	/** Attack or Jump without its own clip: `clip` (Run, Walk or Idle) made into one (derivedClips.ts). */
	| { kind: 'made'; clip: string; recipe: RecipeName }
	/** Idle, Walk or Run with no art at all: the character shows its art standing still. */
	| { kind: 'still' }
	/** Attack or Jump with nothing to play: the body holds the pose it shows. */
	| { kind: 'hold' };

/** `playable` says whether Play mode has art for a clip id, derived ids included (withDerivedClips). */
export function automaticPlay(
	clips: LiveClips,
	role: Exclude<LiveRole, 'attackUp' | 'attackDown'>,
	playable: (id: string) => boolean
): AutomaticPlay {
	const clip = clips[role].find(playable);
	if (!clip) return role === 'attack' || role === 'jump' ? { kind: 'hold' } : { kind: 'still' };
	const made = parseDerivedClipId(clip);
	if (made) return { kind: 'made', clip: made.source, recipe: made.recipe };
	// Play mode scales only the Walk clip itself when sprinting (WorldStage livePlaybackDelta).
	if (role === 'run' && clip === clips.walk[0]) return { kind: 'faster', clip };
	return { kind: 'clip', clip };
}
