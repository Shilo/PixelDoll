// mount.json: how a rider sits on the PixelDoll character it links as a mount (docs/architecture/mount-seating.md#character-mounts).
// Engines get placement data only: they draw the mount's own export and this character's, and play the pair themselves.
import type { DirectionName } from '../store/manifest.ts';
import type { OutFile } from './generic.ts';

export const MOUNT_PAIR_FILE = 'mount.json';

/** One mount clip carrying the rider. Offsets are pixels from the pair's ground point (x right, y down). */
export interface MountPairMode {
	/** The mount's clip and the facing it plays in (the nearest one it has art for). */
	mount: { clip: string; direction: DirectionName; offset: { x: number; y: number } };
	/** The rider's riding clip and facing; its frames follow its own timing. */
	rider: { clip: string; direction: DirectionName };
	/** Per mount frame: where the rider's pivot goes, and the first row (from the pair's ground point) of the mount that
	 *  draws over the rider, or null when the whole mount is behind it. */
	frames: { ms: number; rider: { x: number; y: number }; frontFromY: number | null }[];
}
export type MountPairModeName = 'idle' | 'walk' | 'flyIdle' | 'fly';

export interface MountPair {
	format: 'pixeldoll-mount';
	version: 1;
	/** The mount character to export alongside this one. */
	mount: { name: string };
	/** Per rider facing; flying modes only when the mount has flying moves. */
	facings: Partial<Record<DirectionName, Partial<Record<MountPairModeName, MountPairMode>>>>;
}

export const mountPairFile = (pair: MountPair): OutFile => ({
	name: MOUNT_PAIR_FILE,
	data: JSON.stringify(pair, null, '\t') + '\n'
});
