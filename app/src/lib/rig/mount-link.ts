// Outside rig.ts so the runtime types (npm run runtime:sync) never carry this Studio-only link.

/** The character this one rides (docs/architecture/mount-seating.md#character-mounts): a library ID (`rig-…` or a bundled
 *  `fixture:…`), possibly its own, or NO_MOUNT. A Studio choice like the seat offsets: never artwork, and exports write a
 *  bundle-local reference instead (export/mount-pair.ts). */
export interface MountLink {
	character: string;
}

/** The bundled demo every character rides when it links none: every PixelDoll has it and it cannot be deleted. Choosing it
 *  saves no link, so the default stays one place to change. */
export const DEFAULT_MOUNT = 'fixture:griffin';
/** The link of a character that rides nothing: it stays on foot while mounts show. No library ID looks like it. The
 *  Griffin demo is bundled with it, so it never rides a Griffin. */
export const NO_MOUNT = 'none';
/** The character `link` names, NO_MOUNT, or the default mount without one. */
export const mountId = (link: MountLink | undefined) => link?.character ?? DEFAULT_MOUNT;
/** Whether a character with `link` rides anything when mounts show. */
export const ridesMount = (link: MountLink | undefined) => mountId(link) !== NO_MOUNT;

/** The link a file that travels may carry: one to a bundled demo, which every PixelDoll has, or NO_MOUNT. A library ID
 *  means nothing in another library, or names the wrong character there, and stays private. */
export const portableMount = (link: MountLink | undefined) =>
	typeof link?.character === 'string' &&
	(link.character.startsWith('fixture:') || link.character === NO_MOUNT)
		? { character: link.character }
		: undefined;

/** The link to store for a choice: null when it is the default, which is the link a demo is bundled with (`bundled`) or
 *  the default mount for a saved character, so storage never holds the default and a later default change applies. */
export const storedMount = (link: MountLink | null, bundled?: MountLink) =>
	link && mountId(link) !== mountId(bundled) ? { character: link.character } : null;
