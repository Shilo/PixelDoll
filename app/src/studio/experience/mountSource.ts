// Which mount a rider's view draws: the test saddle, or the character its link names (characterMount.ts). The Studio
// registers how a linked character is loaded (mountLink.svelte.ts), so presentation code never reads storage itself.
import type { Project } from '../../lib/store/manifest.ts';
import type { MountCharacter, MountMotion } from './characterMount.ts';

export type MountResolution =
	| { kind: 'saddle' }
	| { kind: 'loading' }
	/** Deleted: nothing here will bring it back but another choice. */
	| { kind: 'missing' }
	/** Still saved, but it could not be read this time. */
	| { kind: 'unreadable' }
	| { kind: 'character'; mount: MountCharacter };

let resolve: (rider: Project) => MountResolution = () => ({ kind: 'saddle' });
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
/** The rider's linked mount, or the test saddle when it links none. */
export const resolveMount = (rider: Project) =>
	rider.manifest.rig.mount ? resolve(rider) : ({ kind: 'saddle' } as const);
