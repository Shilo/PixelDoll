// mount.json: how a rider sits on the PixelDoll character it links as a mount (docs/architecture/mount-seating.md#character-mounts).
// Engines get placement data only: they draw the mount's own export and this character's, and play the pair themselves.
import type { DirectionName } from '../store/manifest.ts';
import type { OutFile } from './generic.ts';

export const MOUNT_PAIR_FILE = 'mount.json';

/** One mount clip carrying the rider. Offsets are pixels from the pair's ground point (x right, y down). */
export interface MountPairMode {
	/** The mount's clip and the facing it plays in (the nearest one it has art for). With `cell` it does not play: it holds
	 *  that cell, and `frames` has one entry. */
	mount: {
		clip: string;
		direction: DirectionName;
		cell?: number;
		offset: { x: number; y: number };
	};
	/** The rider's riding clip and facing. It plays on its own timing, or with `cell` holds that cell: a character without a
	 *  riding or idle clip sits still on one frame, which can belong to a longer clip such as its walk. */
	rider: { clip: string; direction: DirectionName; cell?: number };
	/** Draw the mount over the rider (facings toward the viewer), or behind it. */
	mountInFront: boolean;
	/** Per frame of the mount's clip: where the rider's pivot goes. */
	frames: { ms: number; rider: { x: number; y: number } }[];
}
export type MountPairModeName = 'idle' | 'walk' | 'flyIdle' | 'fly';

export interface MountPair {
	format: 'pixeldoll-mount';
	version: 1;
	/** The mount character to export alongside this one, as its own manifest names it. A bundled demo has no exportId. */
	mount: { name: string; exportId?: string };
	/** Per rider facing; flying modes only when the mount flies and has flight art toward that facing. Without them a
	 *  flying pair stays on the ground there, with idle and walk. */
	facings: Partial<Record<DirectionName, Partial<Record<MountPairModeName, MountPairMode>>>>;
}

/** Why a mount is left out of an export: deleted, not readable now, or without art to ride. */
export type MountGap = 'missing' | 'unreadable' | 'no-art';

export const mountPairFile = (pair: MountPair): OutFile => ({
	name: MOUNT_PAIR_FILE,
	data: JSON.stringify(pair, null, '\t') + '\n'
});
