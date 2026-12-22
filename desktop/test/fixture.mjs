// Shared WebView2 and MCP fixture for the isolated desktop build, used by mcp.test.mjs and agent-journey.mjs.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { isAbsolute, join, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

export const windows = process.platform === 'win32';
export const origin = 'http://tauri.localhost';
// Broker refusals carry the same { error, code } JSON as Studio's tool errors.
export const accessOff = /"text":"\{\\"error\\":\\"Turn on AI access in PixelDoll → Settings → AI apps\.\\",\\"code\\":\\"needs_user\\"\}"/;
export const balanceUrl = 'https://api.pixellab.ai/v2/balance';
export const characterUrl = 'https://api.pixellab.ai/v2/create-character-v3';
export const jobUrl = 'https://api.pixellab.ai/v2/background-jobs/desktop-fixture-job';
export const directions = ['south', 'south-east', 'east', 'north-east', 'north', 'north-west', 'west', 'south-west'];
export const storageUrls = Object.fromEntries(directions.map((dir) => [dir, `https://cdn.pixellab.ai/desktop-fixture/${dir}.png`]));
export const processingPolls = 3;
export const childTimeout = 35_000;
export const exec = promisify(execFile);

const studioWindowApi = String.raw`
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class StudioWindow {
	public delegate bool WindowVisitor(IntPtr hwnd, IntPtr param);
	[DllImport("user32.dll")]
	private static extern bool EnumWindows(WindowVisitor visit, IntPtr param);
	[DllImport("user32.dll")]
	private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint processId);
	[DllImport("user32.dll", CharSet = CharSet.Unicode)]
	private static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int capacity);
	[DllImport("user32.dll", CharSet = CharSet.Unicode)]
	private static extern int GetClassName(IntPtr hwnd, StringBuilder name, int capacity);
	[DllImport("user32.dll")]
	public static extern bool IsWindowVisible(IntPtr hwnd);
	[DllImport("user32.dll", SetLastError = true)]
	private static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam);

	public static bool Close(IntPtr hwnd) {
		const uint closeMessage = 0x0010;
		return PostMessage(hwnd, closeMessage, IntPtr.Zero, IntPtr.Zero);
	}

	public static IntPtr Find(uint owner) {
		var windows = new List<IntPtr>();
		EnumWindows((hwnd, _) => {
			uint processId;
			GetWindowThreadProcessId(hwnd, out processId);
			if (processId == owner) {
				var title = new StringBuilder(128);
				GetWindowText(hwnd, title, title.Capacity);
				if (title.ToString() == "PixelDoll") windows.Add(hwnd);
			}
			return true;
		}, IntPtr.Zero);
		if (windows.Count != 1) throw new InvalidOperationException("Expected one native PixelDoll window, found " + windows.Count);
		return windows[0];
	}

	public static bool Dialog(uint owner, bool dismiss) {
		var dialogs = new List<IntPtr>();
		EnumWindows((hwnd, _) => {
			uint processId;
			GetWindowThreadProcessId(hwnd, out processId);
			var name = new StringBuilder(16);
			GetClassName(hwnd, name, name.Capacity);
			if (processId == owner && name.ToString() == "#32770" && IsWindowVisible(hwnd)) dialogs.Add(hwnd);
			return true;
		}, IntPtr.Zero);
		if (dialogs.Count > 1) throw new InvalidOperationException("Expected at most one native dialog, found " + dialogs.Count);
		// Closing a message dialog picks its cancel button.
		return dialogs.Count == 1 && (!dismiss || Close(dialogs[0]));
	}
}
`;

export async function until(label, read, timeout = 20_000) {
	const deadline = Date.now() + timeout;
	do {
		const value = await read();
		if (value) return value;
		await delay(100);
	} while (Date.now() < deadline);
	throw new Error(`Timed out waiting for ${label}.`);
}

export async function readZipInventory(file) {
	const { stdout } = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
		$ErrorActionPreference = 'Stop'
		[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
		Add-Type -AssemblyName System.IO.Compression.FileSystem
		$zip = [IO.Compression.ZipFile]::OpenRead($env:PIXELDOLL_FIXTURE_ZIP_INVENTORY)
		try {
			$reader = [IO.StreamReader]::new($zip.GetEntry('manifest.json').Open())
			try {
				ConvertTo-Json -Compress -InputObject @{
					manifest = $reader.ReadToEnd()
					names = @($zip.Entries | ForEach-Object { $_.FullName })
				}
			} finally { $reader.Dispose() }
		} finally { $zip.Dispose() }
	`], {
		env: { ...process.env, PIXELDOLL_FIXTURE_ZIP_INVENTORY: file },
		windowsHide: true,
		timeout: 10_000,
		// A dressed character's manifest is several MB; the 1 MB default fails real exports.
		maxBuffer: 64 * 1024 * 1024
	});
	const { manifest, names } = JSON.parse(stdout);
	return { manifest: JSON.parse(manifest), names: new Set(names) };
}

async function binary(key, marker) {
	const file = process.env[key];
	assert(isAbsolute(file ?? ''), `Set ${key} to an absolute isolated build executable path.`);
	const bytes = await readFile(file);
	assert(bytes.includes('PIXELDOLL_DESKTOP_TEST_ROOT') && bytes.includes(marker), `Use an isolated build for ${key}.`);
	return file;
}

export async function listen(server) {
	const ready = once(server, 'listening');
	server.listen(0, '127.0.0.1');
	await ready;
	return server.address().port;
}

// onProxy replaces the default proxy that rejects all WebView2 network traffic (the manual live harness forwards PixelLab).
export async function fixture(t, liveUrl, { onProxy } = {}) {
	const [guiSource, mcpSource] = await Promise.all([
		binary('PIXELDOLL_DESKTOP_TEST_GUI', 'dev.shilogic.pixeldoll.test'),
		binary('PIXELDOLL_DESKTOP_TEST_MCP', 'pixeldoll-mcp-v1-test-')
	]);
	const parent = new URL('../target/', import.meta.url);
	await mkdir(parent, { recursive: true });
	const location = await realpath(parent);
	const root = await mkdtemp(join(location, 'mcp fixture ア-'));
	const bin = join(root, 'bin');
	const gui = join(bin, 'pixeldoll.exe');
	const launcher = join(bin, 'pixeldoll-mcp.exe');
	const clients = new Set();
	const transports = new WeakMap();
	const devtools = new Set();
	const webviews = new Map();
	// Reject proxy traffic from the moment the packaged page launches, including before CDP attaches.
	const proxy = createServer(onProxy ?? ((socket) => socket.destroy()));
	const portReservation = createServer();
	let cleanupPromise;
	let startup;
	let windowApi;

	async function processSnapshot() {
		const list = () => exec(
			'powershell.exe',
			[
				'-NoProfile', '-NonInteractive', '-Command',
				"[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); " +
				"ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process -Filter \"Name = 'pixeldoll.exe' OR Name = 'pixeldoll-mcp.exe' OR Name = 'msedgewebview2.exe'\" | Select-Object ProcessId,ParentProcessId,ExecutablePath,CreationDate)"
			],
			{ windowsHide: true, timeout: 30_000 }
		);
		// A cold PowerShell on a busy machine has outlasted its limit. The list changes nothing, so it is asked once more.
		const { stdout } = await list().catch((error) => {
			if (!error.killed) throw error;
			return list();
		});
		const processes = JSON.parse(stdout || '[]');
		const byId = new Map(processes.map((process) => [process.ProcessId, process]));
		for (const process of processes) {
			if (!process.ExecutablePath?.toLowerCase().endsWith('\\msedgewebview2.exe')) continue;
			let ancestor = process;
			const seen = new Set();
			while (ancestor && !seen.has(ancestor.ProcessId)) {
				if (
					owns(ancestor, gui) ||
					(webviews.has(ancestor.ProcessId) && webviews.get(ancestor.ProcessId) === ancestor.CreationDate)
				) {
					webviews.set(process.ProcessId, process.CreationDate);
					break;
				}
				seen.add(ancestor.ProcessId);
				ancestor = byId.get(ancestor.ParentProcessId);
			}
		}
		return processes;
	}

	const owns = (entry, path) => entry.ExecutablePath?.toLowerCase() === path.toLowerCase();
	const appProcesses = async () => (await processSnapshot()).filter((entry) => owns(entry, gui));
	async function stopOwned(path) {
		for (const { ProcessId } of (await processSnapshot()).filter((entry) => owns(entry, path))) {
			try {
				process.kill(ProcessId);
			} catch (error) {
				if (error.code !== 'ESRCH') throw error;
			}
		}
	}

	async function cleanup() {
		for (const cdp of devtools) cdp.close();
		try {
			await Promise.allSettled([...clients].map((client) => client.close()));
			await stopOwned(launcher);
			await stopOwned(gui);
			await until('owned app processes to exit', async () => (await appProcesses()).length === 0);
			assert.equal(relative(location, root).startsWith('..'), false);
			await rm(root, { force: true, recursive: true, maxRetries: 20, retryDelay: 100 });
		} finally {
			proxy.close();
			portReservation.close();
		}
	}

	const clean = () => (cleanupPromise ??= cleanup());
	const signals = ['SIGINT', 'SIGTERM'];
	const onSignal = () => {
		void clean()
			.catch((error) => console.error('Desktop fixture cleanup failed.', error.message))
			.finally(() => process.exit(1));
	};
	for (const signal of signals) process.once(signal, onSignal);
	t.after(async () => {
		for (const signal of signals) process.removeListener(signal, onSignal);
		await clean();
	});

	await Promise.all(
		['home', 'appdata', 'localappdata', 'xdg/config', 'xdg/data', 'bin'].map((dir) =>
			mkdir(join(root, dir), { recursive: true })
		)
	);
	await Promise.all([copyFile(guiSource, gui), copyFile(mcpSource, launcher)]);
	const original = '{\n  "mcpServers": { "fixture-other": { "command": "fixture-only" } }\n}\n';
	const config = join(root, 'home', '.claude.json');
	await Promise.all([writeFile(config, original), writeFile(join(bin, 'claude.exe'), '')]);
	const [proxyPort, debugPort] = await Promise.all([listen(proxy), listen(portReservation)]);
	await new Promise((resolve, reject) => portReservation.close((error) => error ? reject(error) : resolve()));
	const env = {
		PIXELDOLL_DESKTOP_TEST_ROOT: root,
		PIXELDOLL_DESKTOP_TEST_EXPORT_FOLDER: '1',
		PIXELDOLL_DESKTOP_TEST_IMPORT_FOLDER: '1',
		...(!liveUrl && { PIXELDOLL_DESKTOP_TEST_BACKUP_FOLDER: '1' }),
		PIXELDOLL_DESKTOP_TEST_WEBVIEW_PORTS: `${debugPort},${proxyPort}`,
		...(liveUrl ? { PIXELDOLL_DESKTOP_TEST_LIVE_URL: liveUrl } : {})
	};

	// `capabilities` declares MCP client capabilities, such as form elicitation, on the SDK's 2025-11-25 protocol.
	async function connect(name = 'PixelDoll desktop integration', capabilities) {
		assert(!cleanupPromise, 'The desktop fixture is shutting down.');
		const client = new Client({ name, version: '1.0.0' }, capabilities && { capabilities });
		const transport = new StdioClientTransport({
			command: launcher,
			cwd: root,
			env,
			stderr: 'pipe'
		});
		const errors = [];
		transport.stderr?.on('data', (chunk) => {
			if (errors.length < 8) errors.push(String(chunk).trim());
		});
		clients.add(client);
		transports.set(client, transport);
		try {
			await client.connect(transport, { timeout: childTimeout });
		} catch (error) {
			throw new Error(`MCP initialize failed. ${errors.join(' ')}`, { cause: error });
		}
		return client;
	}

	/** A 2026-07-28 client, which the SDK does not speak yet: it declares `capabilities` on every request. */
	async function connectModern(name, capabilities) {
		assert(!cleanupPromise, 'The desktop fixture is shutting down.');
		const child = spawn(launcher, [], {
			cwd: root, env: { ...getDefaultEnvironment(), ...env }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true
		});
		await once(child, 'spawn');
		const client = new ModernClient(child, { name, version: '1.0.0' }, capabilities);
		clients.add(client);
		transports.set(client, child);
		await client.request('server/discover', {});
		return client;
	}

	async function killCompanion(client) {
		const pid = transports.get(client)?.pid;
		assert(pid && (await processSnapshot()).some((entry) =>
			entry.ProcessId === pid && owns(entry, launcher)
		), 'Terminate only the verified fixture companion.');
		process.kill(pid);
		await until('the terminated companion to exit', async () =>
			!(await processSnapshot()).some((entry) => entry.ProcessId === pid && owns(entry, launcher))
		);
	}

	async function openApp() {
		assert(!cleanupPromise, 'The desktop fixture is shutting down.');
		const child = spawn(gui, ['--mcp-hidden'], {
			cwd: root, env: { ...getDefaultEnvironment(), ...env }, stdio: ['ignore', 'ignore', 'pipe']
		});
		const launch = { child, stderr: '' };
		startup = launch;
		child.stderr.setEncoding('utf8');
		child.stderr.on('data', (chunk) => { launch.stderr = (launch.stderr + chunk).slice(-2048); });
		await once(child, 'spawn');
	}

	async function cdpListener() {
		const { stdout } = await exec('netstat.exe', ['-ano', '-p', 'TCP'], { windowsHide: true, timeout: 5000 });
		return stdout.split(/\r?\n/).map((line) => line.trim().split(/\s+/))
			.find((fields) => fields[1] === `127.0.0.1:${debugPort}` && fields[2] === '0.0.0.0:0');
	}

	async function attach(prefix = `${origin}/`) {
		const endpoint = `http://127.0.0.1:${debugPort}/json/list`;
		let waitingFor = 'a response from the debug port';
		const targets = await until('the Studio CDP endpoint', async () => {
			if (startup && (startup.child.exitCode !== null || startup.child.signalCode !== null)) {
				const status = startup.child.exitCode ?? startup.child.signalCode;
				throw new Error(`The isolated Studio exited before CDP attached (${status}). ${startup.stderr.trim()}`);
			}
			let response;
			try {
				response = await fetch(endpoint, { redirect: 'error', signal: AbortSignal.timeout(1000) });
			} catch (error) {
				if (error.cause?.code === 'ECONNREFUSED' || error.name === 'TimeoutError') {
					waitingFor = `a response from the debug port (${error.cause?.code ?? error.name})`;
					return false;
				}
				throw error;
			}
			assert(response.ok, `Unexpected CDP HTTP status ${response.status}.`);
			const discovered = await response.json();
			const pages = discovered.filter((entry) =>
				entry.type === 'page' && entry.url.startsWith(prefix) && entry.webSocketDebuggerUrl
			);
		waitingFor = `the page at ${prefix} (${discovered.map(({ url }) => url).join(', ')})`;
			if (!pages.length) return false;
			assert(pages.length < 2, 'One WebView2 process should have one Studio page.');
			const listener = await cdpListener();
			waitingFor = 'the loopback listener in netstat';
			if (!listener) return false;
			const processes = await processSnapshot();
			const owner = processes.find((entry) => entry.ProcessId === Number(listener.at(-1)));
			waitingFor = 'the listener owner in the Windows process list';
			if (!owner) return false;
			assert(owner.ExecutablePath?.toLowerCase().endsWith('\\msedgewebview2.exe'), 'CDP listener is not WebView2.');
			const seen = new Set();
			let ancestor = owner;
			while (ancestor && !owns(ancestor, gui) && !seen.has(ancestor.ProcessId)) {
				seen.add(ancestor.ProcessId);
				ancestor = processes.find((entry) => entry.ProcessId === ancestor.ParentProcessId);
			}
			assert(ancestor && owns(ancestor, gui), 'CDP listener is not a child of this fixture.');
			return pages;
		}, 45_000).catch((error) => {
			t.diagnostic(`CDP startup stage: ${waitingFor}.`);
			if (startup?.stderr.trim()) t.diagnostic(startup.stderr.trim());
			throw error;
		});
		const target = new URL(targets[0].webSocketDebuggerUrl);
		assert.equal(target.host, `127.0.0.1:${debugPort}`);
		assert.equal(target.protocol, 'ws:');
		const cdp = new Cdp(target);
		devtools.add(cdp);
		await cdp.ready;
		startup = undefined;
		return cdp;
	}

	async function waitForAppExit() {
		// The browser can release its debug port before it finishes closing the profile. Each look starts a PowerShell,
		// which takes seconds on a busy machine, so the wait allows for more than a few of them.
		await until('the isolated app and its WebView2 processes to exit', async () =>
			!(await processSnapshot()).some((process) =>
				owns(process, gui) ||
				(webviews.has(process.ProcessId) && webviews.get(process.ProcessId) === process.CreationDate)
			) && !(await cdpListener()),
			60_000
		);
	}

	async function studioWindow(processId, close = false, dialog = undefined) {
		const assembly = join(root, 'StudioWindow.dll').replaceAll("'", "''");
		windowApi ??= exec(
			'powershell.exe',
			[
				'-NoProfile', '-NonInteractive', '-Command',
				`Add-Type -OutputAssembly '${assembly}' -TypeDefinition @'\n${studioWindowApi}\n'@`
			],
			{ windowsHide: true, timeout: 45_000 }
		);
		await windowApi;
		const { stdout } = await exec(
			'powershell.exe',
			[
				'-NoProfile', '-NonInteractive', '-Command',
				`$app = Get-Process -Id ${processId} -ErrorAction Stop; ` +
				`if ($app.Path -ine '${gui.replaceAll("'", "''")}') { throw 'Unexpected desktop fixture executable.' }; ` +
				`Add-Type -Path '${assembly}'; ` +
				'$window = [StudioWindow]::Find($app.Id); ' +
				(dialog !== undefined
					? `[StudioWindow]::Dialog($app.Id, $${dialog === 'dismiss'})`
					: close ? '[StudioWindow]::Close($window)' : '[StudioWindow]::IsWindowVisible($window)')
			],
			{ windowsHide: true, timeout: 10_000 }
		);
		assert.match(stdout.trim(), /^(True|False)$/);
		return stdout.trim() === 'True';
	}

	const lastBridgeError = () => readFile(join(root, 'mcp', 'last-error.log'), 'utf8').catch((error) => {
		if (error.code !== 'ENOENT') throw error;
		return '';
	});
	return { appProcesses, attach, config, connect, connectModern, env, killCompanion, lastBridgeError, launcher, openApp, original, root, stopApp: () => stopOwned(gui), studioWindow, waitForAppExit };
}

export class Cdp {
	#socket;
	#nextId = 0;
	#pending = new Map();
	#intercept;
	/** `plan`: the subscription plan the mocked balance reports, such as 'Tier 2'. */
	mocks = { balance: 0, creates: 0, createMode: 'blocked', polls: 0, successCalls: [], unexpected: [] };
	/** Receive every CDP event, for observers such as Network request logs. */
	listeners = new Set();

	constructor(url) {
		this.#socket = new WebSocket(url);
		this.ready = new Promise((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error('Timed out opening the isolated CDP socket.')), 5000);
			this.#socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
			this.#socket.addEventListener('error', () => {
				clearTimeout(timer);
				reject(new Error('Could not open the isolated CDP socket.'));
			}, { once: true });
		});
		this.#socket.addEventListener('message', ({ data }) => {
			const message = JSON.parse(data);
			this.#pending.get(message.id)?.(message);
			for (const listener of this.listeners) listener(message);
			if (message.method === 'Fetch.requestPaused') {
				void this.#intercept(message.params).catch((error) => this.mocks.unexpected.push(error.message));
			}
		});
		this.#socket.addEventListener('close', () => {
			for (const settle of this.#pending.values()) settle({ error: { message: 'CDP socket closed.' } });
		});
	}

	close() {
		this.#socket.close();
	}

	send(method, params = {}) {
		assert.equal(this.#socket.readyState, WebSocket.OPEN, 'CDP socket is closed.');
		const id = ++this.#nextId;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.#pending.delete(id);
				reject(new Error(`CDP ${method} timed out.`));
			}, 10_000);
			this.#pending.set(id, ({ result, error }) => {
				clearTimeout(timer);
				this.#pending.delete(id);
				if (error) reject(new Error(`CDP ${method}: ${error.message}`));
				else resolve(result);
			});
			this.#socket.send(JSON.stringify({ id, method, params }));
		});
	}

	async evaluate(expression) {
		const { result, exceptionDetails } = await this.send('Runtime.evaluate', {
			expression, awaitPromise: true, returnByValue: true
		});
		if (exceptionDetails) throw new Error(result.description ?? result.value ?? exceptionDetails.text);
		return result.value;
	}

	async invoke(command, args = {}) {
		// CDP can report the Studio URL before Tauri's initialization script has run.
		await until('the Tauri invoke bridge', () =>
			this.evaluate('typeof window.__TAURI_INTERNALS__?.invoke === "function"')
		);
		return this.evaluate(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`);
	}

	async prepareCharacterImages(size) {
		// Use the opaque silhouette and transparent margins from the offline creator fixture.
		const images = await this.evaluate(`Array.from({ length: ${directions.length} }, (_, index) => {
			const size = ${size};
			const canvas = document.createElement('canvas');
			canvas.width = canvas.height = size;
			const ctx = canvas.getContext('2d');
			ctx.fillStyle = 'rgb(' + (140 + index * 9) + ', 100, 80)';
			ctx.fillRect(Math.floor(size * 0.35), Math.floor(size * 0.14),
				Math.floor(size * 0.58) - Math.floor(size * 0.35),
				Math.floor(size * 0.87) - Math.floor(size * 0.14));
			return canvas.toDataURL('image/png').split(',')[1];
		})`);
		this.mocks.images = new Map(Object.values(storageUrls).map((url, index) => [url, Buffer.from(images[index], 'base64')]));
	}

	/** `studioOrigin`: the page origin PixelLab's CORS headers allow, the hosted fixture's loopback origin there. */
	async mockPixelLab(assertHidden, size, studioOrigin = origin) {
		this.#intercept = async ({ request: { url, method, postData }, requestId }) => {
			const { createMode } = this.mocks;
			const balance = url === balanceUrl && ['GET', 'OPTIONS'].includes(method);
			const create = createMode !== 'blocked' && url === characterUrl && ['POST', 'OPTIONS'].includes(method);
			const poll = createMode === 'success' && url === jobUrl && ['GET', 'OPTIONS'].includes(method);
			const download = this.mocks.polls > processingPolls && this.mocks.images?.has(url) && method === 'GET';
			if (!balance && !create && !poll && !download) {
				this.mocks.unexpected.push(`${method} ${new URL(url).pathname}`);
				await this.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
				return;
			}
			const preflight = method === 'OPTIONS';
			let response;
			if (preflight) response = new Response(null, { status: 204 });
			else if (balance) {
				this.mocks.balance++;
				response = Response.json({
					subscription: {
						type: 'generations', status: 'active', generations: 42, total: 100,
						...(this.mocks.plan && { plan: this.mocks.plan })
					},
					credits: { usd: 0 }
				});
			} else if (create && createMode === 'ambiguous') {
				this.mocks.creates++;
				response = Response.json({ detail: 'Fixture service unavailable after submission.' }, { status: 503 });
			} else {
				this.mocks.successCalls.push(`${method} ${url}`);
				if (create || poll) await assertHidden();
				const id = new URL(jobUrl).pathname.split('/').at(-1);
				if (create) {
					this.mocks.creates++;
					assert.deepEqual(JSON.parse(postData).image_size, { width: size, height: size });
					response = Response.json({ background_job_id: id });
				} else if (poll) {
					const processing = ++this.mocks.polls <= processingPolls;
					if (this.mocks.polls === 1) await this.mocks.continueFirstPoll;
					response = Response.json({
						id, status: processing ? 'processing' : 'completed', created_at: '',
						...(processing ? {} : {
							usage: { type: 'generations', generations: 3 },
							last_response: { storage_urls: storageUrls }
						})
					});
				} else {
					response = new Response(this.mocks.images.get(url), { headers: { 'Content-Type': 'image/png' } });
				}
			}
			await this.send('Fetch.fulfillRequest', {
				requestId,
				responseCode: response.status,
				responseHeaders: Object.entries({
					'Access-Control-Allow-Origin': studioOrigin,
					'Access-Control-Allow-Headers': 'authorization,content-type',
					'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
					'Content-Type': response.headers.get('content-type') ?? 'application/json'
				}).map(([name, value]) => ({ name, value })),
				...(preflight ? {} : { body: Buffer.from(await response.arrayBuffer()).toString('base64') })
			});
		};
		await this.send('Fetch.enable', { patterns: [{ urlPattern: 'https://*.pixellab.ai/*' }] });
	}
}

/** A minimal MCP 2026-07-28 client over stdio: stateless requests with the client context in `_meta`, and tool calls
 *  that answer an `input_required` result by retrying with `requestState` and `inputResponses` (MRTR). It keeps every
 *  line in both directions, so a test can check what crossed MCP. */
export class ModernClient {
	#child;
	#meta;
	#nextId = 0;
	#pending = new Map();
	#buffer = '';
	lines = [];

	constructor(child, clientInfo, capabilities) {
		this.#child = child;
		this.#meta = {
			'io.modelcontextprotocol/protocolVersion': '2026-07-28',
			'io.modelcontextprotocol/clientInfo': clientInfo,
			'io.modelcontextprotocol/clientCapabilities': capabilities
		};
		child.stdout.setEncoding('utf8');
		child.stdout.on('data', (chunk) => {
			this.#buffer += chunk;
			for (let end; (end = this.#buffer.indexOf('\n')) >= 0; ) {
				const line = this.#buffer.slice(0, end).trim();
				this.#buffer = this.#buffer.slice(end + 1);
				if (line) this.#receive(line);
			}
		});
		child.stderr.resume();
		child.once('exit', () => {
			for (const settle of this.#pending.values()) settle({ error: { message: 'The companion exited.' } });
			this.#pending.clear();
		});
	}

	#receive(line) {
		this.lines.push(line);
		const message = JSON.parse(line);
		if (message.method !== undefined) {
			// This client asks nothing of the server's requests: 2026-07-28 questions arrive as results.
			if (message.id !== undefined)
				this.#send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } });
			return;
		}
		this.#pending.get(message.id)?.(message);
		this.#pending.delete(message.id);
	}

	#send(message) {
		const line = JSON.stringify(message);
		this.lines.push(line);
		this.#child.stdin.write(line + '\n');
	}

	request(method, params, timeout = childTimeout) {
		const id = ++this.#nextId;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.#pending.delete(id);
				reject(new Error(`${[method, params.name].filter(Boolean).join(' ')} timed out.`));
			}, timeout);
			this.#pending.set(id, ({ result, error }) => {
				clearTimeout(timer);
				if (error) reject(new Error(`${[method, params.name].filter(Boolean).join(' ')}: ${error.message}`));
				else resolve(result);
			});
			// A caller may add its own `_meta` entries, such as a progress token.
			this.#send({ jsonrpc: '2.0', id, method, params: { ...params, _meta: { ...params._meta, ...this.#meta } } });
		});
	}

	/** One round of a tool call. `retry` carries the previous round's `requestState` and this round's answers. */
	callTool(name, args = {}, retry) {
		return this.request('tools/call', { name, arguments: args, ...retry });
	}

	async close() {
		if (this.#child.exitCode !== null || this.#child.signalCode !== null) return;
		const exited = once(this.#child, 'exit');
		this.#child.stdin.end();
		const timer = setTimeout(() => this.#child.kill(), 2000);
		await exited;
		clearTimeout(timer);
	}
}

/** The one question an `input_required` result asks: its answer key and elicitation params. */
export function question(result) {
	assert.equal(result.resultType, 'input_required', JSON.stringify(result));
	assert.match(result.requestState, /^[0-9a-f-]{36}$/);
	const entries = Object.entries(result.inputRequests ?? {});
	assert.equal(entries.length, 1);
	const [[key, { method, params }]] = entries;
	assert.equal(method, 'elicitation/create');
	assert.match(params.message, /^PixelDoll: /);
	return { key, params, requestState: result.requestState };
}

/** PixelDoll's yes-or-no form: one required boolean that defaults to false. */
export function approvalQuestion(result) {
	const asked = question(result);
	assert.equal(asked.params.mode, 'form');
	assert.deepEqual(asked.params.requestedSchema.required, [asked.key]);
	assert.equal(asked.params.requestedSchema.properties[asked.key].type, 'boolean');
	assert.equal(asked.params.requestedSchema.properties[asked.key].default, false);
	return asked;
}

/** The retry that answers `asked` with `answer`: an approve boolean, or 'decline' or 'cancel'. */
export function answering(asked, answer) {
	const response = typeof answer === 'boolean'
		? { action: 'accept', content: { [asked.key]: answer } }
		: { action: answer };
	return { requestState: asked.requestState, inputResponses: { [asked.key]: response } };
}

export async function runTool(client, name, args = {}) {
	let result;
	try {
		result = await client.callTool({ name, arguments: args }, undefined, { timeout: childTimeout });
	} catch (error) {
		throw new Error(`${name}: ${error.message}`, { cause: error });
	}
	return settleInteraction(client, name, result);
}

/** A call that waits for the user answers with a pending activityId; follow it to the answer the call used to block for. */
async function settleInteraction(client, name, result) {
	const text = !result.isError && result.content?.find(({ type }) => type === 'text')?.text;
	const pending = text && JSON.parse(text);
	if (pending?.outcome !== 'pending' || pending.tool !== name || !pending.activityId) return result;
	for (;;) {
		const activity = data(
			await client.callTool(
				{ name: 'get_activity', arguments: { ids: [pending.activityId], waitSeconds: 25 } },
				undefined,
				{ timeout: childTimeout }
			)
		);
		const [entry] = activity.activities;
		if (entry.outcome === 'pending') continue;
		return entry.outcome === 'done'
			? { content: [{ type: 'text', text: JSON.stringify(entry.result) }] }
			: { isError: true, content: [{ type: 'text', text: JSON.stringify(entry.error) }] };
	}
}

export function data(result) {
	assert(!result.isError, JSON.stringify(result.content));
	const block = result.content.find(({ type }) => type === 'text');
	assert(block, 'Expected the Studio tool data block.');
	return JSON.parse(block.text);
}

export function png(result) {
	const block = result.content.find(({ type }) => type === 'image');
	assert.equal(block?.mimeType, 'image/png');
	const bytes = Buffer.from(block.data, 'base64');
	assert.deepEqual(bytes.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
	assert.equal(bytes.toString('ascii', 12, 16), 'IHDR');
	assert(bytes.readUInt32BE(16) > 0 && bytes.readUInt32BE(20) > 0);
	assert.equal(bytes.toString('ascii', bytes.length - 8, bytes.length - 4), 'IEND');
	return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

export function errorMatching(result, expected) {
	assert.equal(result.isError, true);
	assert.match(JSON.stringify(result.content), expected);
}


export function budgetDialog(purpose) {
	return `[...document.querySelectorAll('dialog[open][role="alertdialog"]')]
		.find((element) => element.textContent.includes(${JSON.stringify(purpose)}))`;
}

/** Clicks Approve or Cancel in the budget dialog for `purpose`. */
export async function clickBudget(cdp, purpose, approve) {
	const selector = approve ? 'button[data-variant="primary"]' : 'button[data-trail="confirm.cancel"]';
	await until('the budget approval dialog', () => cdp.evaluate(`(() => {
		const button = (${budgetDialog(purpose)})?.querySelector(${JSON.stringify(selector)});
		if (!button || button.disabled) return false;
		button.click();
		return true;
	})()`));
}

/** Answers a budget prompt whose call already returned pending, then follows it in Activity. */
export async function resolveBudget(client, cdp, purpose, request, approve) {
	await clickBudget(cdp, purpose, approve);
	const answer = await until('the budget decision in Activity', async () => {
		const activity = data(await runTool(client, 'get_activity', { ids: [request.activityId], waitSeconds: 0 }));
		const entry = activity.activities[0];
		return entry.answer !== 'pending' && entry.answer;
	});
	assert.equal(answer, approve ? 'allowed' : 'denied');
}

/** A named AI app's request_budget waits for the user, so this answers the window prompt while the call is open. */
export async function answerBudget(client, cdp, budget, approve, configure) {
	const call = runTool(client, 'request_budget', budget);
	// Read below; this only keeps a failure from surfacing as unhandled before then.
	call.catch(() => {});
	await until('the budget approval dialog', () => cdp.evaluate(`Boolean(${budgetDialog(budget.purpose)})`));
	if (configure) await configure(budgetDialog(budget.purpose));
	await clickBudget(cdp, budget.purpose, approve);
	const request = data(await call);
	assert.equal(request.answer, approve ? 'allowed' : 'denied');
	assert(request.activityId, 'The budget request must return an activity ID.');
	return request;
}
