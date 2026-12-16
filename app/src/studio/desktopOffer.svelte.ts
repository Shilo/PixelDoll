import {
	browserDesktopPlatforms,
	desktopRelease,
	type DesktopRelease
} from '../lib/desktopReleases.ts';

let offer = $state<DesktopRelease>();
let checking = false;
let retryAt = 0;
/** A failed check is tried again on a later ask, so a moment offline does not hide the offer for the whole visit; a check
 *  that found no installer is tried again much later, so a release published during a long visit still shows. */
const RETRY_MS = 60_000,
	RECHECK_MS = 10 * 60_000;

/** PixelDoll Desktop for this computer once a release with its installer is published: it keeps the library on disk,
 *  unlike a browser that erases site data on restart. Checked on first ask; until then, or without an installer for this
 *  computer, there is no offer and the other ways to keep work stay in place. */
export function desktopOffer() {
	if (!checking && !offer && Date.now() >= retryAt) {
		checking = true;
		retryAt = Infinity;
		desktopRelease(browserDesktopPlatforms(navigator)).then(
			(release) => {
				checking = false;
				if (release?.download) offer = release;
				else retryAt = Date.now() + RECHECK_MS;
			},
			(error: unknown) => {
				checking = false;
				retryAt = Date.now() + RETRY_MS;
				console.warn('desktop release check', error);
			}
		);
	}
	return offer;
}
