import { BROWSER_TOOLS_KEY, browserModelContext, browserToolsEnabled } from '../lib/renderer.ts';

let revision = 0;
let cleanup: (() => void) | undefined;
let active = false;

function stop() {
	revision++;
	cleanup?.();
	cleanup = undefined;
}

async function refresh() {
	if (!active) return;
	const debug = import.meta.env.MODE === 'webmcp';
	if (!debug && (!browserToolsEnabled() || !browserModelContext())) {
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
		} catch (error) {
			closeApproval();
			throw error;
		}
	} catch (error) {
		console.warn('PixelDoll could not start browser tools.', error);
		document.documentElement.dataset.webmcp = 'unavailable';
	}
}

export function startBrowserAiApps() {
	const resume = () => {
		active = true;
		void refresh();
	};
	window.addEventListener('pagehide', () => {
		active = false;
		stop();
	});
	window.addEventListener('pageshow', resume);
	window.addEventListener('storage', (event) => {
		if (event.key === BROWSER_TOOLS_KEY || event.key === null) void refresh();
	});
	resume();
}

export function setBrowserToolsEnabled(enabled: boolean) {
	if (enabled) localStorage.setItem(BROWSER_TOOLS_KEY, '1');
	else localStorage.removeItem(BROWSER_TOOLS_KEY);
	return refresh();
}
