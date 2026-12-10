// Outside rig.ts so the runtime types (npm run runtime:sync) never carry this Studio-only link.

/** The character this one rides (docs/architecture/mount-seating.md#character-mounts): a library ID (`rig-…` or a bundled
 *  `fixture:…`), possibly its own. A Studio choice like the seat offsets: never artwork, and exports write a bundle-local
 *  reference instead (export/mount-pair.ts). */
export interface MountLink {
	character: string;
}
