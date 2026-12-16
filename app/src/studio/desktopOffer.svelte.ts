import {
	browserDesktopPlatforms,
	desktopRelease,
	type DesktopRelease
} from '../lib/desktopReleases.ts';

let offer = $state<DesktopRelease>();
let asked = false;

/** PixelDoll Desktop for this computer once a release is published: it keeps the library on disk, unlike a browser that
 *  erases site data on restart. Checked on first ask; until a release exists, or if the feed cannot be read, there is
 *  no offer and the other ways to keep work stay in place. */
export function desktopOffer() {
	if (!asked) {
		asked = true;
		desktopRelease(browserDesktopPlatforms(navigator)).then(
			(release) => (offer = release),
			(error: unknown) => console.warn('desktop release check', error)
		);
	}
	return offer;
}
