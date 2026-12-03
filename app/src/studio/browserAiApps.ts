import { browserModelContext, browserToolsEnabled, requestBrowserTools } from '../lib/renderer.ts';

let revision = 0;
let cleanup: (() => void) | undefined;
let active = false;
let started = false;

function stop() {
	revision++;
	cleanup?.();
	cleanup = undefined;
	delete document.documentElement.dataset.webmcp;
}

function warmOptionalTools(requested: number) {
	void navigator.serviceWorker?.ready
		.then(({ active }) => {
			if (requested === revision)
				active?.postMessage({ type: 'WARM_DESKTOP', build: __APP_BUILD__ });
		})
		.catch((error) => console.warn('PixelDoll could not cache its optional AI tools.', error));
}

async function refresh() {
	if (!active) return;
	const debug = import.meta.env.MODE === 'webmcp';
	if (!browserToolsEnabled() || (!debug && !browserModelContext())) {
		stop();
		return;
	}
	if (cleanup) return;
	const requested = ++revision;
	try {
		const [{ installAutomation }, { installApprovals }] = await Promise.all([
			import('./automation/bridge.ts'),
			import('../desktop/approvals.ts')
		]);
		if (requested !== revision) return;
		const closeApproval = installApprovals();
		try {
			const closeTools = installAutomation(debug);
			cleanup = () => {
				closeTools();
				closeApproval();
			};
			if (!debug) warmOptionalTools(requested);
		} catch (error) {
			closeApproval();
			throw error;
		}
	} catch (error) {
		console.warn('PixelDoll could not start browser tools.', error);
		if (requested === revision) document.documentElement.dataset.webmcp = 'unavailable';
	}
}

export function startBrowserAiApps() {
	if (started) return;
	started = true;
	if (import.meta.env.MODE === 'webmcp') requestBrowserTools(true);
	const resume = () => {
		active = true;
		void refresh();
	};
	window.addEventListener('pagehide', () => {
		active = false;
		stop();
	});
	window.addEventListener('pageshow', resume);
	resume();
}

export function setBrowserToolsEnabled(enabled: boolean) {
	requestBrowserTools(enabled);
	if (!started) return startBrowserAiApps();
	return refresh();
}
