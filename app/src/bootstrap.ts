import { mount, unmount } from 'svelte';
import './app.css';
import App from './App.svelte';
import { queue } from './lib/pixellab/queue.ts';
import { askPersist } from './lib/store/db.ts';
import { app, getKeyRevision, setKey } from './lib/app.svelte.ts';
import { workspaceCopy } from './lib/store/workspace-mode.ts';
import { displayError, setupI18n } from './lib/i18n.ts';
import { errorKey, errorText } from './lib/message.ts';
import { startCloudSync } from './lib/sync/connection.ts';
import { startupBegan } from './studio/state.svelte.ts';

export async function launchStudio() {
	startupBegan();
	askPersist();
	const target = document.getElementById('app')!;
	const startup = document.getElementById('startup-message');
	// Release before document cleanup, which can lag tab closure. Cached documents keep their existing connection.
	const leave = (event: PageTransitionEvent) => {
		if (!event.persisted) queue.disconnect();
	};
	addEventListener('pagehide', leave);
	const i18n = setupI18n();
	// The last screen draws while IndexedDB and the queue open; Studio enables actions once this resolves.
	// leader tab resumes the ledger; other tabs mirror it (Web Locks). Only a real open error fails here (no IndexedDB,
	// onerror, onblocked in db.ts): a slow open (big ledger, hidden throttled tab) just takes longer.
	const connection = queue.connect().catch((e: unknown) => {
		const status = startup?.querySelector('p');
		if (status) {
			status.setAttribute('role', 'alert');
			if (errorKey(e) === 'tabGuidance.storageBlocked') {
				status.textContent = errorText(e);
				void i18n.then(() => {
					status.textContent = displayError(e);
				}, console.error);
			} else
				status.textContent =
					'PixelDoll could not open your saved work. Allow site data and check that your device has free storage, then reload.';
		}
		throw e;
	});
	// It can fail before anything below waits for it; the await after mounting handles the rejection.
	connection.catch(() => {});
	let localeTimer: ReturnType<typeof setTimeout> | undefined;
	try {
		await Promise.race([
			i18n,
			new Promise<void>((resolve) => {
				localeTimer = setTimeout(resolve, 1500);
			})
		]);
	} finally {
		clearTimeout(localeTimer);
	}
	// A workspace copy loads its saved project during connection and has no earlier screen to draw.
	if (workspaceCopy) await connection;
	const studio = mount(App, { target, props: { connection } });
	// Kept until saved work opens, to explain a failure.
	if (startup) startup.hidden = true;
	try {
		await connection;
	} catch (e) {
		await unmount(studio);
		removeEventListener('pagehide', leave);
		queue.disconnect();
		throw e;
	}
	startup?.remove();
	const toolPointer = globalThis.matchMedia?.(
		'(hover: hover) and (pointer: fine) and (forced-colors: none) and (prefers-contrast: no-preference)'
	);
	const loadToolCursors = (event: PointerEvent) => {
		if (!event.isTrusted || event.pointerType !== 'mouse' || !toolPointer?.matches) return;
		removeEventListener('pointermove', loadToolCursors);
		void import('./studio/tool-cursors.css').catch((error: unknown) =>
			console.warn(
				'PixelDoll kept the system cursors because tool cursor artwork did not load.',
				error
			)
		);
	};
	// The system cursor is available from first paint and until a fine pointer is actually used.
	addEventListener('pointermove', loadToolCursors, { passive: true });
	import.meta.hot?.dispose(() => {
		removeEventListener('pointermove', loadToolCursors);
		removeEventListener('pagehide', leave);
		queue.disconnect();
	});
	if (import.meta.env.DEV) (window as unknown as { __queue: unknown }).__queue = queue; // dev: inspect role/ledger

	// AI-agent automation only (`npm run dev:agent`, Vite mode "agent"): connect with the key the agent dev server serves from
	// ../.env. Statically false in `npm run dev` and every build, so the bundle has no trace of it. Scripts that must stay keyless
	// set localStorage 'pixeldoll.agentKey' = 'off' first. Never when framed: another page could embed and clickjack the app.
	if (
		!workspaceCopy &&
		import.meta.env.DEV &&
		import.meta.env.MODE === 'agent' &&
		window.top === window &&
		!app.key
	) {
		let off = false;
		try {
			off = localStorage.getItem('pixeldoll.agentKey') === 'off';
		} catch {
			/* Optional storage can be unavailable; the agent key stays memory-only. */
		}
		const revision = getKeyRevision();
		if (!off)
			fetch('/__dev/pixellab-key', { cache: 'no-store' })
				.then(async (r) => {
					if (!r.ok) return;
					const key = await r.text();
					// A delayed agent response must not replace a manual connection or undo Forget, even while still keyless.
					if (key && revision === getKeyRevision() && !app.key) setKey(key, false);
				})
				.catch(() => {});
	}

	if (!workspaceCopy) startCloudSync();
}
