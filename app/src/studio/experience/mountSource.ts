// Which mount a rider's view draws: the character its link names, or the default one (characterMount.ts). The Studio
// registers how a linked character is loaded (mountLink.svelte.ts), so presentation code never reads storage itself.
import type { Project } from '../../lib/store/manifest.ts';
import type { MountCharacter, MountMotion } from './characterMount.ts';

export type MountResolution =
	| { kind: 'loading' }
	/** It rides nothing (NO_MOUNT): it stays on foot, and nothing is wrong. */
	| { kind: 'none' }
	/** Deleted: nothing here will bring it back but another choice. */
	| { kind: 'missing' }
	/** Still saved, but it could not be read this time. */
	| { kind: 'unreadable' }
	| { kind: 'character'; mount: MountCharacter };

let resolve: (rider: Project) => MountResolution = () => ({ kind: 'loading' });
let loads = (): unknown => 0;
export const setMountResolver = (resolver: typeof resolve, revision: typeof loads) => {
	resolve = resolver;
	loads = revision;
};
let motion = (moving: boolean): MountMotion => ({ moving, flying: false });
/** How the Studio's views move a linked mount: Preview always walks it, and Flying flies one that can. */
export const setMountMotion = (current: typeof motion) => {
	motion = current;
};
export const mountMotion = (moving: boolean) => motion(moving);
/** Changes (reactively, in the Studio) whenever a linked mount finishes loading or its Play clips change, so stills
 *  drawn before that redraw. */
export const mountLoads = () => loads();
/** The rider's linked mount, the default one (mount-link.ts) when it links none, or none for NO_MOUNT. */
export const resolveMount = (rider: Project) => resolve(rider);

/** Why an agent's mounted drawing is refused: the character is set to ride nothing (mount-link.ts NO_MOUNT). */
export const NO_MOUNT_REASON =
	'This character rides no mount. Give it one with set_play_role mount, or leave mounted out.';
