import { get } from 'svelte/store';
import { createHash, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchReleaseIndex } from '../../src/lib/releases.ts';

const current = {
	build: '00000000-0000-4000-8000-000000000001',
	version: '0.4.11',
	commit: 'abc1234'
};
const next = {
	build: '00000000-0000-4000-8000-000000000002',
	version: '0.4.12',
	commit: 'bcd1234'
};
const later = {
	build: '00000000-0000-4000-8000-000000000003',
	version: '0.4.13',
	commit: 'cde1234'
};
const scope = 'https://example.test/app/';
type Release = typeof current;

class Port {
	onmessage: ((event: { data: unknown }) => void) | null = null;
	peer!: Port;
	close() {}
	postMessage(data: unknown) {
		void Promise.resolve().then(() => this.peer.onmessage?.({ data }));
	}
}
class Channel {
	port1 = new Port();
	port2 = new Port();
	constructor() {
		this.port1.peer = this.port2;
		this.port2.peer = this.port1;
	}
}

let stop: (() => void) | undefined;
afterEach(() => {
	stop?.();
	stop = undefined;
	vi.clearAllTimers();
	vi.useRealTimers();
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

async function setup({
	desktop = false,
	build = current,
	keepOldController = false
}: { desktop?: boolean; build?: Release; keepOldController?: boolean } = {}) {
	vi.resetModules();
	vi.useFakeTimers();
	vi.stubEnv('PROD', true);
	vi.stubEnv('BASE_URL', './');
	vi.stubGlobal('__APP_BUILD__', build.build);
	let published: Release = next;
	const listeners = new Map<string, Set<EventListener>>();
	const addEventListener = (type: string, listener: EventListener) => {
		if (!listeners.has(type)) listeners.set(type, new Set());
		listeners.get(type)!.add(listener);
	};
	const removeEventListener = (type: string, listener: EventListener) => {
		listeners.get(type)?.delete(listener);
	};
	const reload = vi.fn();
	const replace = vi.fn();
	const messageHolds = new Map<string, Promise<void>>();
	const messages: string[] = [];
	let activate = () => {};
	const worker = (release: Release) => ({
		scriptURL: scope + 'sw.js',
		state: 'activated',
		postMessage: (message: { type: string; build?: string }, ports: Port[]) => {
			messages.push(message.type);
			if (!ports?.length) return;
			const value = release;
			if (message.type === 'ACTIVATE') activate();
			const send = () =>
				ports[0]!.postMessage(
					message.type === 'GET_RELEASE'
						? value
						: message.type === 'WARM_DESKTOP'
							? { warmed: 1 }
							: { ...value, ready: message.build === value.build }
				);
			const held =
				messageHolds.get(value.build + ':' + message.type) ?? messageHolds.get(message.type);
			if (held) void held.then(send);
			else send();
		},
		addEventListener: vi.fn(),
		removeEventListener: vi.fn()
	});
	const active = worker(build);
	const waiting = worker(next);
	const update = vi.fn(async () => {});
	const registration = {
		scope,
		active,
		waiting: build === next ? null : waiting,
		installing: null,
		update,
		addEventListener: vi.fn(),
		removeEventListener: vi.fn()
	};
	const serviceWorker = {
		getRegistration: vi.fn(async (): Promise<typeof registration | undefined> => registration),
		register: vi.fn(async () => registration),
		controller: active,
		addEventListener,
		removeEventListener
	};
	activate = () => {
		if (registration.waiting) {
			registration.active = registration.waiting;
			if (!keepOldController) serviceWorker.controller = registration.waiting;
		}
	};
	const { getRegistration, register } = serviceWorker;
	const fetch = vi.fn(
		async (_input: RequestInfo | URL) =>
			new Response(JSON.stringify(published), { headers: { 'content-type': 'application/json' } })
	);
	const matchMedia = () => ({
		matches: false,
		addEventListener: vi.fn(),
		removeEventListener: vi.fn()
	});
	const window = {
		isSecureContext: true,
		...(desktop
			? { __TAURI__: { core: { invoke: async () => ({ rendererGeneration: '1' }) } } }
			: {}),
		top: undefined as unknown,
		addEventListener,
		removeEventListener,
		matchMedia,
		navigator: { standalone: false }
	};
	const document = {
		baseURI: scope,
		visibilityState: 'visible',
		hasFocus: () => true,
		wasDiscarded: false,
		prerendering: false,
		querySelector: () => null,
		querySelectorAll: () => [],
		addEventListener,
		removeEventListener
	};
	window.top = window;
	runInNewContext(readFileSync(new URL('../../public/install.js', import.meta.url), 'utf8'), {
		window
	});
	vi.stubGlobal('window', window);
	vi.stubGlobal('document', document);
	vi.stubGlobal('navigator', { serviceWorker, onLine: true });
	vi.stubGlobal('addEventListener', addEventListener);
	vi.stubGlobal('removeEventListener', removeEventListener);
	vi.stubGlobal('matchMedia', matchMedia);
	vi.stubGlobal('MessageChannel', Channel);
	vi.stubGlobal('location', { reload, replace });
	vi.stubGlobal('fetch', fetch);
	const client = await import('../../src/lib/pwa.ts');
	const reloadStates: boolean[] = [];
	client.pwa.subscribe((state) => reloadStates.push(state.reloading));
	return {
		client,
		reloadStates,
		fetch,
		getRegistration,
		register,
		registration,
		serviceWorker,
		update,
		reload,
		replace,
		messages,
		holdMessage: (type: string, held: Promise<void>, build?: string) => {
			messageHolds.set(build ? build + ':' + type : type, held);
		},
		publish: (release: Release) => {
			published = release;
		},
		stage: (release: Release) => {
			registration.waiting = worker(release);
		},
		visibility: (value: 'visible' | 'hidden') => {
			document.visibilityState = value;
		},
		wake: (type: 'focus' | 'online' | 'controllerchange' | 'pageshow' | 'visibilitychange') => {
			for (const listener of listeners.get(type) ?? []) listener(new Event(type));
		},
		start: () => {
			stop = client.startPwa();
		}
	};
}

/** Flush browser-message and fetch/json promises without advancing the bounded waits. */
const settle = () => vi.advanceTimersByTimeAsync(0);
const never = () => new Promise<never>(() => {});

it('retries an incomplete tool warm for the new page without holding the worker lifecycle', async () => {
	const asset = (path: string) => ({
		path,
		hash: createHash('sha256').update(path).digest('hex')
	});
	const unavailable = asset('assets/tool-one.js');
	const available = asset('assets/tool-two.js');
	const files = new Map<string, Response>();
	let resolveFirstFetch!: (response: Response) => void;
	const firstFetch = new Promise<Response>((resolve) => {
		resolveFirstFetch = resolve;
	});
	let unavailableRequests = 0;
	const fetchAsset = vi.fn(async (url: string) => {
		const path = url.slice(scope.length);
		if (path === unavailable.path && ++unavailableRequests < 3)
			return unavailableRequests === 1 ? firstFetch : new Response(null, { status: 404 });
		return new Response(path);
	});
	type WorkerMessageEvent = {
		data: { type: string; build: string; clientBuild: string };
		ports: { postMessage: (value: unknown) => void }[];
		waitUntil: () => void;
	};
	let receiveMessage!: (event: WorkerMessageEvent) => void;
	const warn = vi.fn();
	const source = readFileSync(new URL('../../pwa-worker.js', import.meta.url), 'utf8');
	runInNewContext(
		`const RELEASE = ${JSON.stringify(next)}; const FILES = [];
		 const DESKTOP_FILES = ${JSON.stringify([unavailable, available])};\n${source}`,
		{
			self: {
				registration: { scope },
				addEventListener(type: string, handler: typeof receiveMessage) {
					if (type === 'message') receiveMessage = handler;
				}
			},
			caches: {
				async open() {
					return {
						match: async (url: string) => files.get(url)?.clone(),
						put: async (url: string, response: Response) => files.set(url, response)
					};
				}
			},
			crypto: webcrypto,
			fetch: fetchAsset,
			console: { warn },
			URL,
			Response,
			AbortController,
			setTimeout,
			clearTimeout
		}
	);
	const waitUntil = vi.fn();
	const warm = (clientBuild: string) =>
		new Promise((resolve) =>
			receiveMessage({
				data: { type: 'WARM_DESKTOP', build: next.build, clientBuild },
				ports: [{ postMessage: resolve }],
				waitUntil
			})
		);
	const first = warm(current.build);
	const retry = warm(next.build);
	expect(waitUntil).not.toHaveBeenCalled();
	resolveFirstFetch(new Response('wrong bytes'));
	expect(await first).toEqual({ warmed: 1 });
	expect(await retry).toEqual({ warmed: 2 });
	expect(warn).toHaveBeenCalledOnce();
	expect(fetchAsset.mock.calls.map(([url]) => url)).toEqual([
		scope + unavailable.path,
		scope + unavailable.path,
		scope + available.path,
		scope + unavailable.path
	]);
	expect(await files.get(scope + unavailable.path)?.text()).toBe(unavailable.path);
});

describe('PWA update schedule', () => {
	const hour = 3_600_000;

	it('keeps published notes separate from app update discovery under the same base', async () => {
		const app = await setup();
		app.fetch.mockImplementation(async (input) =>
			String(input) === scope + 'releases/index.json'
				? Response.json({ releases: [] })
				: Response.json(next)
		);
		app.start();
		expect(await fetchReleaseIndex()).toEqual([]);
		await settle();
		expect(get(app.client.pwa)).toMatchObject({ available: next, ready: true });
		expect(app.fetch.mock.calls.map(([url]) => String(url)).sort()).toEqual([
			expect.stringMatching(/^https:\/\/example\.test\/app\/release\.json\?check=\d+$/),
			scope + 'releases/index.json'
		]);
	});

	it('checks immediately on launch, then discovers a deployment at one hour without reloading', async () => {
		const app = await setup();
		app.publish(current);
		app.registration.waiting = null;
		app.start();
		await settle();
		expect(app.fetch).toHaveBeenCalledOnce();
		app.publish(next);
		app.stage(next);
		await vi.advanceTimersByTimeAsync(hour - 1);
		expect(app.fetch).toHaveBeenCalledOnce();
		expect(get(app.client.pwa).available).toBeNull();
		await vi.advanceTimersByTimeAsync(1);
		expect(app.fetch).toHaveBeenCalledTimes(2);
		expect(get(app.client.pwa)).toMatchObject({ available: next, ready: true });
		expect(app.reload).not.toHaveBeenCalled();
	});

	it.each(['focus', 'visibilitychange', 'pageshow', 'online'] as const)(
		'checks immediately on %s between hourly checks',
		async (event) => {
			const app = await setup();
			app.publish(current);
			app.registration.waiting = null;
			app.start();
			await settle();
			await vi.advanceTimersByTimeAsync(30_000);
			app.publish(next);
			app.stage(next);
			app.wake(event);
			await settle();
			expect(app.fetch).toHaveBeenCalledTimes(2);
			expect(get(app.client.pwa)).toMatchObject({ available: next, ready: true });
		}
	);

	it('skips hidden ticks and wake events, checks on return, and stops checking when shut down', async () => {
		const app = await setup();
		app.start();
		await settle();
		app.visibility('hidden');
		app.wake('visibilitychange');
		app.wake('online');
		await vi.advanceTimersByTimeAsync(2 * hour);
		expect(app.fetch).toHaveBeenCalledOnce();
		app.visibility('visible');
		app.wake('visibilitychange');
		await settle();
		expect(app.fetch).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(hour);
		expect(app.fetch).toHaveBeenCalledTimes(3);
		stop?.();
		stop = undefined;
		app.wake('focus');
		app.wake('online');
		await vi.advanceTimersByTimeAsync(hour);
		expect(app.fetch).toHaveBeenCalledTimes(3);
	});
});

describe('PWA deployment discovery remains independent of browser worker stalls', () => {
	it('distinguishes a failed deployment check from a checked current build with missing offline files', async () => {
		const app = await setup();
		app.publish(current);
		app.registration.waiting = null;
		app.fetch.mockRejectedValueOnce(new TypeError('Offline'));
		app.start();
		expect(get(app.client.pwa)).toMatchObject({ enabled: true, checking: true });
		await settle();
		expect(get(app.client.pwa)).toMatchObject({ checking: false, discovery: 'failed' });

		app.holdMessage('VERIFY', never(), current.build);
		const retry = app.client.checkForUpdate();
		await vi.advanceTimersByTimeAsync(15_000);
		await retry;
		expect(get(app.client.pwa)).toMatchObject({
			checking: false,
			discovery: 'checked',
			available: null,
			offlineReady: false,
			stagingFailed: false
		});
	});

	it('reports a new worker identification failure and coalesces simultaneous inspections', async () => {
		const app = await setup();
		let finish!: () => void;
		app.holdMessage(
			'GET_RELEASE',
			new Promise<void>((resolve) => {
				finish = resolve;
			}),
			next.build
		);
		app.start();
		await settle();
		app.wake('controllerchange');
		await settle();
		expect(app.messages.filter((type) => type === 'GET_RELEASE')).toHaveLength(1);

		await vi.advanceTimersByTimeAsync(15_000);
		expect(get(app.client.pwa)).toMatchObject({
			available: next,
			discovery: 'checked',
			checking: false,
			ready: false,
			stagingFailed: true
		});
		finish();
		await app.client.checkForUpdate();
		expect(get(app.client.pwa)).toMatchObject({ ready: true, stagingFailed: false });
	});

	it('keeps a verified same-version deployment on network failure but revokes it when its worker is replaced', async () => {
		const app = await setup();
		const rebuilt = { ...next, version: current.version };
		app.publish(rebuilt);
		app.stage(rebuilt);
		app.start();
		await settle();
		expect(get(app.client.pwa)).toMatchObject({
			available: rebuilt,
			discovery: 'checked',
			ready: true
		});

		app.fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
		await app.client.checkForUpdate();
		expect(get(app.client.pwa)).toMatchObject({
			available: rebuilt,
			discovery: 'failed',
			ready: true
		});

		app.stage(later);
		app.wake('controllerchange');
		await settle();
		expect(get(app.client.pwa)).toMatchObject({ available: rebuilt, ready: false });
		app.publish(later);
		await app.client.checkForUpdate();
		expect(get(app.client.pwa)).toMatchObject({
			available: later,
			discovery: 'checked',
			ready: true
		});
	});

	it.each(['GET_RELEASE', 'VERIFY'])(
		'ignores a replaced worker’s late successful %s before metadata catches up',
		async (type) => {
			const app = await setup();
			let release!: () => void;
			app.holdMessage(
				type,
				new Promise<void>((resolve) => {
					release = resolve;
				}),
				next.build
			);
			app.start();
			await settle();
			expect(get(app.client.pwa)).toMatchObject({ available: next, ready: false });
			// Installation can expose C before the metadata CDN catches up. B is no longer the candidate to apply.
			app.stage(later);
			release();
			await settle();
			expect(get(app.client.pwa)).toMatchObject({ available: next, ready: false, error: '' });
			expect(app.reload).not.toHaveBeenCalled();
		}
	);

	it.each(['GET_RELEASE', 'VERIFY'])(
		'ignores a superseded worker’s delayed %s failure after the newer update is ready',
		async (type) => {
			const app = await setup();
			app.start();
			await settle();
			expect(get(app.client.pwa)).toMatchObject({ available: next, ready: true });
			app.holdMessage(type, never(), next.build);
			// Worker lifecycle events inspect independently of the coalesced metadata checks.
			app.wake('controllerchange');
			await settle();
			app.publish(later);
			app.stage(later);
			app.wake('focus');
			await settle();
			expect(get(app.client.pwa)).toMatchObject({ available: later, ready: true, error: '' });
			await vi.advanceTimersByTimeAsync(15_000);
			expect(get(app.client.pwa)).toMatchObject({ available: later, ready: true, error: '' });
			expect(app.reload).not.toHaveBeenCalled();
		}
	);

	it('still reports a verification failure for the available update and recovers on the next check', async () => {
		const app = await setup();
		app.start();
		await settle();
		let release!: () => void;
		app.holdMessage(
			'VERIFY',
			new Promise<void>((resolve) => {
				release = resolve;
			}),
			next.build
		);
		app.wake('controllerchange');
		await settle();
		await vi.advanceTimersByTimeAsync(15_000);
		expect(get(app.client.pwa)).toMatchObject({
			available: next,
			ready: false,
			stagingFailed: true
		});
		expect([get(app.client.pwa).error].flat()).toContainEqual({ key: 'pwa.noResponse' });
		release();
		app.wake('online');
		await settle();
		expect(get(app.client.pwa)).toMatchObject({ available: next, ready: true, error: '' });
	});

	it('still reports missing current-app offline files even when a newer update has become ready', async () => {
		const app = await setup();
		app.registration.waiting = null;
		app.start();
		await settle();
		expect(get(app.client.pwa).offlineReady).toBe(true);
		app.holdMessage('VERIFY', never(), current.build);
		app.wake('controllerchange');
		await settle();
		app.publish(later);
		app.stage(later);
		app.wake('focus');
		await settle();
		expect(get(app.client.pwa)).toMatchObject({
			available: later,
			ready: true,
			offlineReady: true
		});
		await vi.advanceTimersByTimeAsync(15_000);
		expect(get(app.client.pwa)).toMatchObject({
			available: later,
			ready: true,
			offlineReady: false
		});
		expect([get(app.client.pwa).error].flat()).toContainEqual({ key: 'pwa.noResponse' });
	});

	it.each(['GET_RELEASE', 'VERIFY'])(
		'does not publish a delayed %s failure after the PWA runtime stops',
		async (type) => {
			const app = await setup();
			app.start();
			await settle();
			app.holdMessage(type, never(), next.build);
			app.wake('controllerchange');
			await settle();
			stop?.();
			stop = undefined;
			const before = get(app.client.pwa);
			expect(before).toMatchObject({ enabled: false, checking: false });
			await vi.advanceTimersByTimeAsync(15_000);
			expect(get(app.client.pwa)).toEqual(before);
		}
	);

	it.each(['getRegistration', 'register'] as const)(
		'shows a deployment immediately and discovers the next one after a stalled %s times out',
		async (operation) => {
			const app = await setup();
			if (operation === 'getRegistration') app.getRegistration.mockImplementation(never);
			else {
				app.getRegistration.mockResolvedValue(undefined);
				app.register.mockImplementation(never);
			}
			app.start();
			await settle();

			expect(get(app.client.pwa).available).toEqual(next);
			expect(get(app.client.pwa).ready).toBe(false);
			expect(app.fetch).toHaveBeenCalledOnce();
			expect(app[operation]).toHaveBeenCalledOnce();

			app.publish(later);
			app.wake('online');
			await vi.advanceTimersByTimeAsync(15_000);

			expect(app.fetch).toHaveBeenCalledTimes(2);
			expect(get(app.client.pwa).available).toEqual(later);
			expect(app[operation]).toHaveBeenCalledTimes(2);
			expect(app.reload).not.toHaveBeenCalled();
		}
	);

	it('keeps a ready update visible while the browser update check stalls, then follows a queued wake to a newer version', async () => {
		const app = await setup();
		app.update.mockImplementationOnce(never);
		app.start();
		await settle();

		expect(get(app.client.pwa).available).toEqual(next);
		expect(get(app.client.pwa).ready).toBe(true);
		expect(app.update).toHaveBeenCalledOnce();
		expect(app.reload).not.toHaveBeenCalled();

		app.publish(later);
		app.stage(later);
		app.wake('focus');
		await vi.advanceTimersByTimeAsync(15_000);

		expect(app.fetch).toHaveBeenCalledTimes(2);
		expect(app.update).toHaveBeenCalledTimes(2);
		expect(get(app.client.pwa).available).toEqual(later);
		expect(get(app.client.pwa).ready).toBe(true);
		expect(get(app.client.pwa).error).toBe('');
		expect(app.reload).not.toHaveBeenCalled();
	});

	it('stages and verifies the new release while verification of the current cache stalls', async () => {
		const app = await setup();
		app.registration.waiting = null;
		app.holdMessage('VERIFY', never(), current.build);
		let finishUpdate!: () => void;
		app.update.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					finishUpdate = resolve;
				})
		);
		app.start();
		await settle();
		expect(app.messages).toContain('VERIFY');
		expect(app.update).toHaveBeenCalledOnce();
		expect(get(app.client.pwa)).toMatchObject({ available: next, ready: false });

		app.stage(next);
		finishUpdate();
		await settle();
		expect(get(app.client.pwa)).toMatchObject({ available: next, ready: true });
	});

	it('recovers registration after an initial failure without losing the version notice or automatically reloading', async () => {
		const app = await setup();
		app.getRegistration.mockResolvedValue(undefined);
		app.register.mockRejectedValueOnce(new Error('The browser could not download sw.js'));
		app.start();
		await settle();

		expect(get(app.client.pwa).available).toEqual(next);
		expect(get(app.client.pwa).ready).toBe(false);
		expect(get(app.client.pwa).error).toContainEqual({
			key: 'pwa.setupFailed',
			vars: { reason: 'The browser could not download sw.js' }
		});
		expect(app.reload).not.toHaveBeenCalled();

		app.wake('online');
		await settle();

		expect(app.register).toHaveBeenCalledTimes(2);
		expect(get(app.client.pwa).available).toEqual(next);
		expect(get(app.client.pwa).ready).toBe(true);
		expect(get(app.client.pwa).error).toBe('');
		expect(app.reload).not.toHaveBeenCalled();
	});
});

describe('automatic startup updates revalidate asynchronous work', () => {
	async function readyStartup(
		configure?: (app: Awaited<ReturnType<typeof setup>>) => void,
		options?: Parameters<typeof setup>[0]
	) {
		const app = await setup(options);
		configure?.(app);
		app.start();
		await settle();
		vi.stubGlobal('performance', {
			now: () => Date.now(),
			getEntriesByType: () => [{ type: 'navigate' }]
		});
		vi.stubGlobal('localStorage', { getItem: () => null });
		const marker = new Map<string, string>();
		vi.stubGlobal('sessionStorage', {
			getItem: (key: string) => marker.get(key) ?? null,
			setItem: (key: string, value: string) => marker.set(key, value),
			removeItem: (key: string) => marker.delete(key)
		});
		const policy = await import('../../src/lib/startup-update.ts');
		const stop = policy.observeStartupUpdate();
		policy.openStartupUpdateWindow();
		expect(policy.claimStartupUpdate()).toBe(true);
		const beforeReload = vi.fn(policy.markStartupUpdateReload);
		const automatic = { validate: policy.assertStartupUpdate, beforeReload };
		return { ...app, policy, stop, marker, automatic, beforeReload };
	}

	it('uses the verified fast path and records loop protection only immediately before reload', async () => {
		const app = await readyStartup();
		try {
			const prepare = vi.fn(async () => {});
			app.client.retryUpdateReload();
			expect(app.reload).not.toHaveBeenCalled();
			app.reload.mockImplementationOnce(() => {
				expect(get(app.client.pwa)).toMatchObject({ ready: true, reloading: true });
				expect(app.beforeReload).toHaveBeenCalledOnce();
				expect([...app.marker.values()]).toEqual(['1']);
			});
			expect(app.reloadStates).not.toContain(true);
			await app.client.applyUpdate(prepare, app.automatic);
			expect(app.messages).toContain('ACTIVATE');
			expect(app.beforeReload).toHaveBeenCalledOnce();
			expect([...app.marker.values()]).toEqual(['1']);
			expect(app.reload).toHaveBeenCalledOnce();
			const completed = { prepares: prepare.mock.calls.length, messages: [...app.messages] };
			app.reload.mockImplementationOnce(() => {
				throw new Error('Retry blocked');
			});
			expect(() => app.client.retryUpdateReload()).toThrow('Retry blocked');
			expect(get(app.client.pwa).reloading).toBe(true);
			app.client.retryUpdateReload();
			expect(app.reload).toHaveBeenCalledTimes(3);
			expect(app.messages).toEqual(completed.messages);
			expect(prepare).toHaveBeenCalledTimes(completed.prepares);
			expect(app.beforeReload).toHaveBeenCalledOnce();
			expect([...app.marker.values()]).toEqual(['1']);
		} finally {
			app.stop();
		}
	});

	it('uses a fresh hosted Desktop navigation with a stale document controller', async () => {
		const app = await readyStartup(undefined, { desktop: true, keepOldController: true });
		try {
			const tauri = (
				window as unknown as { __TAURI__: { core: { invoke: () => Promise<unknown> } } }
			).__TAURI__;
			const invoke = vi.spyOn(tauri.core, 'invoke');
			await app.client.applyUpdate(async () => {}, app.automatic);
			expect(app.serviceWorker.controller).not.toBe(app.registration.active);
			expect(app.beforeReload).toHaveBeenCalledOnce();
			expect(app.replace).toHaveBeenCalledExactlyOnceWith(scope);
			expect(app.reload).not.toHaveBeenCalled();
			const calls = [...invoke.mock.calls];
			app.client.retryUpdateReload();
			expect(app.replace.mock.calls).toEqual([[scope], [scope]]);
			expect(app.reload).not.toHaveBeenCalled();
			expect(invoke.mock.calls).toEqual(calls);
		} finally {
			app.stop();
		}
	});

	it('reports a Desktop shell that never answers the reload fence in the localized update notice', async () => {
		const app = await readyStartup(undefined, { desktop: true });
		try {
			const tauri = (window as unknown as { __TAURI__: { core: { invoke: unknown } } }).__TAURI__;
			// Only the acquire goes unanswered, so the shell's 10 s deadline expires before the page's own 15 s one.
			let fenced = false;
			tauri.core.invoke = async (command: string, args?: { pending?: boolean }) => {
				if (command !== 'desktop_prepare_reload') return { rendererGeneration: '1' };
				if (!args?.pending) return undefined;
				fenced = true;
				return never();
			};
			const result = app.client.applyUpdate(async () => {}, app.automatic).catch((error) => error);
			await vi.waitFor(() => expect(fenced).toBe(true));
			await vi.advanceTimersByTimeAsync(10_000);
			expect((await result).translation).toEqual({ key: 'pwa.noResponse' });
			expect(app.replace).not.toHaveBeenCalled();
		} finally {
			app.stop();
		}
	});

	it.each(['stalls', 'fails'])(
		'updates the website when optional Desktop warming %s',
		async (warm) => {
			const app = await readyStartup(
				(app) => {
					if (warm === 'stalls') app.holdMessage('WARM_DESKTOP', never());
					else {
						const worker = app.registration.waiting!;
						const postMessage = worker.postMessage;
						worker.postMessage = (message, ports) => {
							if (message.type === 'WARM_DESKTOP') {
								ports?.[0]?.postMessage({ error: 'Optional tool unavailable' });
								return;
							}
							postMessage(message, ports);
						};
					}
				},
				{ desktop: true }
			);
			try {
				expect(get(app.client.pwa)).toMatchObject({ ready: true, stagingFailed: false, error: '' });
				await app.client.applyUpdate(async () => {}, app.automatic);
				expect(app.messages).toContain('ACTIVATE');
				expect(app.replace).toHaveBeenCalledOnce();
			} finally {
				app.stop();
			}
		}
	);

	it('warms the newly opened Desktop release in the background once per page', async () => {
		const app = await setup({ desktop: true, build: next });
		app.holdMessage('WARM_DESKTOP', never());
		app.start();
		await settle();
		expect(get(app.client.pwa)).toMatchObject({ offlineReady: true, checking: false, error: '' });
		expect(app.messages.filter((type) => type === 'WARM_DESKTOP')).toHaveLength(1);
		await app.client.checkForUpdate();
		expect(app.messages.filter((type) => type === 'WARM_DESKTOP')).toHaveLength(1);
	});

	it('applies an already-ready automatic target while the background browser update check remains stalled', async () => {
		const app = await readyStartup((app) => {
			app.update.mockImplementationOnce(never);
		});
		try {
			expect(get(app.client.pwa)).toMatchObject({ available: next, ready: true });
			expect(app.fetch).toHaveBeenCalledOnce();
			expect(app.update).toHaveBeenCalledOnce();
			const priorMessages = app.messages.length;
			await app.client.applyUpdate(async () => {}, app.automatic);
			expect(app.fetch).toHaveBeenCalledOnce();
			expect(app.update).toHaveBeenCalledOnce();
			expect(app.messages.slice(priorMessages)).toEqual(
				expect.arrayContaining(['VERIFY', 'ACTIVATE'])
			);
			expect(app.beforeReload).toHaveBeenCalledOnce();
			expect(app.reload).toHaveBeenCalledOnce();
			expect([...app.marker.values()]).toEqual(['1']);
		} finally {
			app.stop();
		}
	});

	it('does not announce reload when startup loop protection cannot be saved', async () => {
		const app = await readyStartup();
		try {
			vi.stubGlobal('sessionStorage', {
				setItem: () => {
					throw new Error('Storage denied');
				}
			});
			await expect(app.client.applyUpdate(async () => {}, app.automatic)).rejects.toBeInstanceOf(
				app.policy.StartupUpdateCancelled
			);
			expect(app.reloadStates).not.toContain(true);
			expect(app.reload).not.toHaveBeenCalled();
		} finally {
			app.stop();
		}
	});

	it('does not announce reload when the staged files fail verification', async () => {
		const app = await readyStartup();
		try {
			const worker = app.registration.waiting!,
				postMessage = worker.postMessage;
			worker.postMessage = (message, ports) => {
				if (message.type === 'VERIFY') ports[0]!.postMessage({ ready: false });
				else postMessage(message, ports);
			};
			await expect(app.client.applyUpdate(async () => {}, app.automatic)).rejects.toThrow(
				'The update is incomplete.'
			);
			expect(app.reloadStates).not.toContain(true);
			expect(app.beforeReload).not.toHaveBeenCalled();
			expect(app.reload).not.toHaveBeenCalled();
		} finally {
			app.stop();
		}
	});

	it('refreshes an explicit update and refuses an obsolete notice when a newer deployment is discovered', async () => {
		const app = await readyStartup();
		try {
			app.publish(later);
			await expect(app.client.applyUpdate(async () => {})).rejects.toThrow(
				'The available update changed'
			);
			expect(app.fetch).toHaveBeenCalledTimes(2);
			expect(app.update).toHaveBeenCalledTimes(2);
			expect(get(app.client.pwa).available).toEqual(later);
			expect(app.messages).not.toContain('ACTIVATE');
			expect(app.reload).not.toHaveBeenCalled();
			expect(app.reloadStates).not.toContain(true);
		} finally {
			app.stop();
		}
	});

	it.each(['VERIFY', 'ACTIVATE'])(
		'keeps the running document when its deadline expires while %s is pending',
		async (type) => {
			const app = await readyStartup();
			let release!: () => void;
			app.holdMessage(
				type,
				new Promise<void>((resolve) => {
					release = resolve;
				})
			);
			try {
				const downloadTime = 4_000;
				await vi.advanceTimersByTimeAsync(downloadTime);
				const result = app.client
					.applyUpdate(async () => {}, app.automatic)
					.then(
						() => null,
						(error) => error
					);
				await settle();
				expect(app.messages).toContain(type);
				await vi.advanceTimersByTimeAsync(app.policy.STARTUP_AUTO_UPDATE_MS - downloadTime + 1);
				release();
				await settle();
				expect(await result).toBeInstanceOf(app.policy.StartupUpdateCancelled);
				expect(app.beforeReload).not.toHaveBeenCalled();
				expect(app.marker.size).toBe(0);
				expect(app.reload).not.toHaveBeenCalled();
				expect(app.reloadStates).not.toContain(true);
				if (type === 'VERIFY') expect(app.messages).not.toContain('ACTIVATE');
				expect(get(app.client.pwa)).toMatchObject({ available: next, ready: true });
			} finally {
				app.stop();
			}
		}
	);

	it('rechecks the final asynchronous save and preserves manual recovery after automatic eligibility ends', async () => {
		const app = await readyStartup();
		let release!: () => void,
			preparing = 0;
		const finalSave = new Promise<void>((resolve) => {
			release = resolve;
		});
		try {
			await vi.advanceTimersByTimeAsync(4_000);
			const result = app.client
				.applyUpdate(async () => {
					if (++preparing === 3) await finalSave;
				}, app.automatic)
				.then(
					() => null,
					(error) => error
				);
			await settle();
			expect(preparing).toBe(3);
			await vi.advanceTimersByTimeAsync(app.policy.STARTUP_AUTO_UPDATE_MS - 4_000 + 1);
			release();
			await settle();
			expect(await result).toBeInstanceOf(app.policy.StartupUpdateCancelled);
			expect(app.reload).not.toHaveBeenCalled();
			expect(app.beforeReload).not.toHaveBeenCalled();
			expect(app.reloadStates).not.toContain(true);
			await app.client.applyUpdate(async () => {});
			expect(app.reload).toHaveBeenCalledOnce();
		} finally {
			app.stop();
		}
	});
});

describe('manual update save deadlines', () => {
	it.each(['release', 'controller', 'redundant worker'] as const)(
		'never announces reload when the %s changes during the final save',
		async (replacement) => {
			const app = await setup();
			app.start();
			await settle();
			let finishSave!: () => void,
				checks = 0;
			const finalSave = new Promise<void>((resolve) => {
				finishSave = resolve;
			});
			const result = app.client
				.applyUpdate(async () => {
					if (++checks === 3) await finalSave;
				})
				.catch((error) => error);
			await settle();
			expect(checks).toBe(3);
			if (replacement === 'release')
				app.client.pwa.update((state) => ({ ...state, available: later, ready: true }));
			else if (replacement === 'redundant worker') app.registration.active.state = 'redundant';
			else {
				app.stage(later);
				app.registration.active = app.registration.waiting!;
				app.serviceWorker.controller = app.registration.waiting!;
			}
			finishSave();
			expect((await result).message).toMatch(/changed|Another version activated/);
			expect(app.reloadStates).not.toContain(true);
			expect(app.reload).not.toHaveBeenCalled();
		}
	);

	it.each([1, 2, 3])('never announces reload when save check %s fails', async (failedCheck) => {
		const app = await setup();
		app.start();
		await settle();
		let checks = 0;
		await expect(
			app.client.applyUpdate(async () => {
				if (++checks === failedCheck) throw new Error('Storage is full');
			})
		).rejects.toThrow('Storage is full');
		expect(app.reloadStates).not.toContain(true);
		expect(app.reload).not.toHaveBeenCalled();
		expect(get(app.client.pwa)).toMatchObject({ available: next, ready: true });
	});

	it('returns to ready when invoking reload throws', async () => {
		const app = await setup();
		app.start();
		await settle();
		app.reload.mockImplementationOnce(() => {
			expect(get(app.client.pwa).reloading).toBe(true);
			throw new Error('Navigation blocked');
		});
		await expect(app.client.applyUpdate(async () => {})).rejects.toThrow('Navigation blocked');
		expect(get(app.client.pwa)).toMatchObject({ available: next, ready: true, reloading: false });
	});

	it('prepares a separate tab without announcing a reload in the current document', async () => {
		const app = await setup();
		app.start();
		await settle();
		expect(await app.client.prepareUpdateInNewTab()).toBe(scope);
		expect(app.reloadStates).not.toContain(true);
		expect(app.reload).not.toHaveBeenCalled();
	});

	it.each([1, 2, 3])(
		'releases the update when save check %s stalls without reloading after a late save',
		async (stalledCheck) => {
			const app = await setup();
			app.start();
			await settle();
			let finishSave!: () => void;
			const pending = new Promise<void>((resolve) => {
				finishSave = resolve;
			});
			let checks = 0;
			const result = app.client
				.applyUpdate(async () => {
					if (++checks === stalledCheck) await pending;
				})
				.catch((error) => error);
			await settle();
			expect(checks).toBe(stalledCheck);
			await vi.advanceTimersByTimeAsync(15_000);
			expect(await result).toMatchObject({
				message:
					'Saving your work took too long. Open the update in a new tab to keep your work open.',
				translation: { key: 'pwa.saveTimeout' }
			});
			expect(get(app.client.pwa)).toMatchObject({ available: next, ready: true });
			finishSave();
			await settle();
			expect(app.reload).not.toHaveBeenCalled();
			expect(app.reloadStates).not.toContain(true);
			if (stalledCheck < 3) expect(app.messages).not.toContain('ACTIVATE');
		}
	);
});
