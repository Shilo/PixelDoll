// Do not initialize credentials, queues, or API clients inside another page's frame.
import { workspaceCopy } from './lib/store/workspace-mode.ts';
import { installDebugLog } from './lib/debug/log.ts';

export {};
if (window.top === window) {
	// First, so a debugging backup also sees startup failures. A workspace copy is someone else's library: no log.
	if (!workspaceCopy) installDebugLog();
	try {
		// Keep these imports inside the frame guard: bundlers can share their chunks with credential-bearing Studio modules.
		if (workspaceCopy) await import('./workspace-entry.ts');
		else {
			// prettier-ignore
			if (/* @automation-only */ (__DESKTOP_LIVE__ || import.meta.env.MODE !== 'desktop') && /* @end-automation-only */ import.meta.env.PROD && window.isSecureContext)
				(await import('./lib/startup-update.ts')).observeStartupUpdate();
			await (await import('./bootstrap.ts')).launchStudio();
			/* @automation-only */
			if (import.meta.env.MODE === 'desktop' && '__TAURI__' in window)
				(await import('./desktop/start.ts')).startDesktop();
			if (import.meta.env.MODE === 'webmcp') {
				(await import('./studio/automation/bridge.ts')).installAutomation();
				(await import('./desktop/approvals.ts')).installApprovals();
			}
			/* @end-automation-only */
		}
	} catch (error) {
		// A page keeps a failed module for its lifetime; only a new page fetches it again. Reloading stays the user's
		// choice: startup may already have connected to saved work.
		const status = document.querySelector('#startup-message p');
		if (status) {
			// Startup may already explain a more specific failure, such as unavailable saved data.
			if (status.getAttribute('role') !== 'alert') {
				status.setAttribute('role', 'alert');
				status.textContent =
					'PixelDoll could not finish loading. Check your connection, then reload.';
			}
			const reload = document.createElement('button');
			reload.type = 'button';
			reload.textContent = 'Reload';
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
