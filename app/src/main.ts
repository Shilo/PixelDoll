// Do not initialize credentials, queues, or API clients inside another page's frame.
import { workspaceCopy } from './lib/store/workspace-mode.ts';
import { installDebugLog } from './lib/debug/log.ts';
import { clearCopiedBrowserToolsConsent, isBrowserAutomation, isDesktop } from './lib/renderer.ts';

export {};
if (window.top === window) {
	// First, so a debugging backup also sees startup failures. A workspace copy is someone else's library: no log.
	if (!workspaceCopy) installDebugLog();
	try {
		// Keep these imports inside the frame guard: bundlers can share their chunks with credential-bearing Studio modules.
		if (workspaceCopy) await import('./workspace-entry.ts');
		else {
			if (!isDesktop()) clearCopiedBrowserToolsConsent();
			if (import.meta.env.MODE !== 'desktop' && import.meta.env.PROD && window.isSecureContext)
				(await import('./lib/startup-update.ts')).observeStartupUpdate();
			await (await import('./bootstrap.ts')).launchStudio();
			if (isDesktop())
				void import('./desktop/start.ts')
					.then(({ startDesktop }) => startDesktop())
					.catch((error) => {
						console.error('PixelDoll could not load the desktop tool dispatcher.', error);
						void import('./desktop/studioWork.ts')
							.then(({ desktopDispatcherFailure }) => desktopDispatcherFailure.set('disconnected'))
							.catch((statusError) =>
								console.warn('PixelDoll could not show the AI app connection status.', statusError)
							);
					});
			else if (import.meta.env.MODE === 'webmcp' || isBrowserAutomation())
				void import('./studio/browserAiApps.ts')
					.then(({ startBrowserAiApps }) => startBrowserAiApps())
					.catch((error) => console.error('PixelDoll could not start browser automation.', error));
		}
	} catch (error) {
		// A page keeps a failed module for its lifetime; only a new page fetches it again. Reloading stays the user's
		// choice: startup may already have connected to saved work.
		const startup = document.getElementById('startup-message');
		const status = startup?.querySelector('p');
		if (startup && status) {
			// Startup may already explain a more specific failure, such as unavailable saved data. The message is
			// written again once shown: an alert filled while hidden is often not announced.
			const text =
				status.getAttribute('role') === 'alert'
					? status.textContent
					: 'PixelDoll could not finish loading. Check your connection, then reload.';
			startup.hidden = false;
			startup.style.animation = 'none';
			startup.style.visibility = 'visible';
			status.textContent = '';
			status.setAttribute('role', 'alert');
			status.textContent = text;
			const reload = document.createElement('button');
			reload.type = 'button';
			reload.textContent = 'Reload';
			reload.style.cssText = 'font: inherit; min-height: 44px; padding: 0 1rem';
			reload.addEventListener('click', () => location.reload());
			status.after(reload);
		}
		throw error;
	}
} else {
	const link = document.createElement('a');
	link.href = location.href;
	link.target = '_blank';
	link.rel = 'noopener noreferrer';
	link.textContent = 'Open PixelDoll in its own tab';
	document.getElementById('app')?.replaceChildren(link);
}
