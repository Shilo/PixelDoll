// On a computer, Install PixelDoll first asks which app: the browser's web app or PixelDoll Desktop. People took the web
// app for Desktop and then could not connect AI apps to it.
import { browserDesktopPlatforms } from '../lib/desktopReleases.ts';
import { installApp } from '../lib/pwa.ts';

let choosing = $state(false);

export const choosingInstall = () => choosing;

/** Phones have no PixelDoll Desktop, so they install the web app at once. */
export function chooseInstall() {
	if (browserDesktopPlatforms(navigator).length) choosing = true;
	else void installApp();
}

export function closeInstallChoice() {
	choosing = false;
}
