import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { extname, isAbsolute, join, relative } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const windows = process.platform === 'win32';
const origin = 'http://tauri.localhost';
const accessOff = /"text":"Turn on AI access in PixelDoll → Settings → AI apps\."/;
const balanceUrl = 'https://api.pixellab.ai/v2/balance';
const characterUrl = 'https://api.pixellab.ai/v2/create-character-v3';
const jobUrl = 'https://api.pixellab.ai/v2/background-jobs/desktop-fixture-job';
const directions = ['south', 'south-east', 'east', 'north-east', 'north', 'north-west', 'west', 'south-west'];
const storageUrls = Object.fromEntries(directions.map((dir) => [dir, `https://cdn.pixellab.ai/desktop-fixture/${dir}.png`]));
const processingPolls = 3;
const childTimeout = 35_000;
const exec = promisify(execFile);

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

async function until(label, read, timeout = 20_000) {
	const deadline = Date.now() + timeout;
	do {
		const value = await read();
		if (value) return value;
		await delay(100);
	} while (Date.now() < deadline);
	throw new Error(`Timed out waiting for ${label}.`);
}

async function readZipInventory(file) {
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
		timeout: 10_000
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

async function listen(server) {
	const ready = once(server, 'listening');
	server.listen(0, '127.0.0.1');
	await ready;
	return server.address().port;
}

async function fixture(t, liveUrl) {
	const [guiSource, mcpSource] = await Promise.all([
		binary('PIXELDOLL_DESKTOP_TEST_GUI', 'app.pixeldoll.desktop-test'),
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
	const proxy = createServer((socket) => socket.destroy());
	const portReservation = createServer();
	let cleanupPromise;
	let startup;
	let windowApi;

	async function processSnapshot() {
		const { stdout } = await exec(
			'powershell.exe',
			[
				'-NoProfile', '-NonInteractive', '-Command',
				"[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); " +
				"ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process -Filter \"Name = 'pixeldoll.exe' OR Name = 'pixeldoll-mcp.exe' OR Name = 'msedgewebview2.exe'\" | Select-Object ProcessId,ParentProcessId,ExecutablePath,CreationDate)"
			],
			{ windowsHide: true, timeout: 10_000 }
		);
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

	async function connect(name = 'PixelDoll desktop integration') {
		assert(!cleanupPromise, 'The desktop fixture is shutting down.');
		const client = new Client({ name, version: '1.0.0' });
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
		// The browser can release its debug port before it finishes closing the profile.
		await until('the isolated app and its WebView2 processes to exit', async () =>
			!(await processSnapshot()).some((process) =>
				owns(process, gui) ||
				(webviews.has(process.ProcessId) && webviews.get(process.ProcessId) === process.CreationDate)
			) && !(await cdpListener())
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
	return { appProcesses, attach, config, connect, killCompanion, lastBridgeError, launcher, openApp, original, root, stopApp: () => stopOwned(gui), studioWindow, waitForAppExit };
}

class Cdp {
	#socket;
	#nextId = 0;
	#pending = new Map();
	#intercept;
	mocks = { balance: 0, creates: 0, createMode: 'blocked', polls: 0, successCalls: [], unexpected: [] };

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

	async mockPixelLab(assertHidden, size) {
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
					subscription: { type: 'generations', status: 'active', generations: 42, total: 100 },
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
					'Access-Control-Allow-Origin': origin,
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

async function runTool(client, name, args = {}) {
	try {
		return await client.callTool({ name, arguments: args }, undefined, { timeout: childTimeout });
	} catch (error) {
		throw new Error(`${name}: ${error.message}`, { cause: error });
	}
}

function data(result) {
	assert(!result.isError, JSON.stringify(result.content));
	const block = result.content.find(({ type }) => type === 'text');
	assert(block, 'Expected the Studio tool data block.');
	return JSON.parse(block.text);
}

function png(result) {
	const block = result.content.find(({ type }) => type === 'image');
	assert.equal(block?.mimeType, 'image/png');
	const bytes = Buffer.from(block.data, 'base64');
	assert.deepEqual(bytes.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
	assert.equal(bytes.toString('ascii', 12, 16), 'IHDR');
	assert(bytes.readUInt32BE(16) > 0 && bytes.readUInt32BE(20) > 0);
	assert.equal(bytes.toString('ascii', bytes.length - 8, bytes.length - 4), 'IEND');
	return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function errorMatching(result, expected) {
	assert.equal(result.isError, true);
	assert.match(JSON.stringify(result.content), expected);
}

async function holdRender(cdp, { width, height }) {
	await cdp.evaluate(`(() => {
		const canvas = typeof OffscreenCanvas === 'undefined' ? HTMLCanvasElement : OffscreenCanvas;
		const method = canvas === HTMLCanvasElement ? 'toBlob' : 'convertToBlob';
		const original = canvas.prototype[method];
		const control = { held: false };
		window.__desktopTestRender = control;
		canvas.prototype[method] = function (...args) {
			const type = method === 'toBlob' ? args[1] : args[0]?.type;
			if (type === 'image/png' && this.width === ${width} && this.height === ${height}) {
				control.held = true;
				return method === 'toBlob' ? undefined : new Promise(() => {});
			}
			return original.apply(this, args);
		};
	})()`);
}

async function expectInterruption(call) {
	const outcome = await call;
	if (outcome.error) assert.match(outcome.error.message, /disconnected during the call/i);
	else errorMatching(outcome.result, /disconnected during the call/i);
}

function budgetDialog(purpose) {
	return `[...document.querySelectorAll('dialog[open][role="alertdialog"]')]
		.find((element) => element.textContent.includes(${JSON.stringify(purpose)}))`;
}

async function resolveBudget(client, cdp, purpose, request, approve) {
	const selector = approve ? 'button[data-variant="primary"]' : 'button[data-trail="confirm.cancel"]';
	await until('the budget approval dialog', () => cdp.evaluate(`(() => {
		const button = (${budgetDialog(purpose)})?.querySelector(${JSON.stringify(selector)});
		if (!button || button.disabled) return false;
		button.click();
		return true;
	})()`));
	const answer = await until('the budget decision in Activity', async () => {
		const activity = data(await runTool(client, 'get_activity', { ids: [request.activityId] }));
		const entry = activity.matched[0];
		return entry.answer !== 'pending' && entry.answer;
	});
	assert.equal(answer, approve ? 'allowed' : 'denied');
}

async function answerBudget(client, cdp, budget, approve, configure) {
	const request = data(await runTool(client, 'request_budget', budget));
	assert.equal(request.answer, 'pending');
	assert(request.activityId, 'The budget request must return an activity ID.');
	if (configure) await configure(budgetDialog(budget.purpose));
	await resolveBudget(client, cdp, budget.purpose, request, approve);
}

async function nextHostedRelease(dist) {
	const [metadata, worker] = await Promise.all([
		readFile(join(dist, 'release.json'), 'utf8'),
		readFile(join(dist, 'sw.js'), 'utf8')
	]);
	const current = JSON.parse(metadata);
	assert.match(current.version, /^\d+\.\d+\.\d+$/);
	const [major, minor, patch] = current.version.split('.').map(Number);
	const next = { ...current, build: randomUUID(), version: `${major}.${minor}.${patch + 1}` };
	const filesLine = /^const FILES = (.*);$/m;
	const desktopLine = /^const DESKTOP_FILES = (.*);$/m;
	const precache = JSON.parse(worker.match(filesLine)?.[1] ?? 'null');
	const desktop = JSON.parse(worker.match(desktopLine)?.[1] ?? 'null');
	assert(Array.isArray(precache), 'The hosted production worker must have an offline inventory.');
	assert(Array.isArray(desktop) && desktop.length, 'Desktop must have an optional offline inventory.');
	const inventory = [...precache, ...desktop];
	// Derive a second release from the hosted build while preserving its worker and optional file metadata.
	const renamed = new Map(inventory.filter(({ path }) => path.startsWith('assets/')).map(({ path }) => {
		const name = path.slice('assets/'.length);
		return [name, `${next.build}-${name}`];
	}));
	const assetNames = new RegExp([...renamed.keys()].map((name) => RegExp.escape(name)).join('|'), 'g');
	const files = new Map();
	const updated = await Promise.all(inventory.map(async (entry) => {
		const [path] = entry.path.split('?');
		const asset = path.startsWith('assets/') && renamed.get(path.slice('assets/'.length));
		const target = asset ? `assets/${asset}` : path;
		let bytes = await readFile(join(dist, path));
		if (/\.(?:html|js|css|json|webmanifest|svg)$/.test(path)) {
			const source = bytes.toString()
				.replaceAll(current.build, next.build)
				.replaceAll(JSON.stringify(current.version), JSON.stringify(next.version))
				.replace(assetNames, (name) => renamed.get(name));
			bytes = Buffer.from(source);
		}
		files.set(target, bytes);
		return {
			...entry,
			path: asset ? target : entry.path.replaceAll(current.build, next.build),
			hash: createHash('sha256').update(bytes).digest('hex')
		};
	}));
	files.set('release.json', JSON.stringify(next));
	files.set('sw.js', worker
		.replace(/^const RELEASE = .*;$/m, () => `const RELEASE = ${JSON.stringify(next)};`)
		.replace(filesLine, () => `const FILES = ${JSON.stringify(updated.slice(0, precache.length))};`)
		.replace(desktopLine, () => `const DESKTOP_FILES = ${JSON.stringify(updated.slice(precache.length))};`));
	return { ...next, files, desktopPaths: updated.slice(precache.length).map(({ path }) => path),
		previousDesktopPaths: desktop.map(({ path }) => path), previousBuild: current.build };
}

test('hosted Studio starts offline, configures AI access and updates within the MCP session', {
	skip: !windows || !process.env.PIXELDOLL_DESKTOP_TEST_LIVE_DIST,
	timeout: 180_000
}, async (t) => {
	const dist = process.env.PIXELDOLL_DESKTOP_TEST_LIVE_DIST;
	assert(isAbsolute(dist));
	const next = await nextHostedRelease(dist);
	const readConfig = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
	const remote = await readConfig('../src-tauri/capabilities/main.json');
	const isolated = await readConfig('../src-tauri/tauri.isolated.conf.json');
	assert.equal(remote.local, false);
	assert.deepEqual(remote.webviews, ['main']);
	assert.deepEqual(remote.remote.urls, ['https://pixeldoll.app/*']);
	assert.deepEqual(
		isolated.app.security.capabilities.find(({ identifier }) => identifier === 'desktop-isolated-live').permissions,
		remote.permissions
	);
	let online = false;
	let deployment;
	const desktopAsset = Promise.withResolvers();
	const releaseDesktopAsset = Promise.withResolvers();
	t.after(() => releaseDesktopAsset.resolve());
	const types = new Map([
		['.html', 'text/html'], ['.js', 'text/javascript'], ['.css', 'text/css'],
		['.json', 'application/json'], ['.webmanifest', 'application/manifest+json']
	]);
	const server = createHttpServer(async (request, response) => {
		if (!online) return response.destroy();
		try {
			const path = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
			const name = path.slice(1) || 'index.html';
			const file = join(dist, name);
			const scoped = relative(dist, file);
			if (scoped.startsWith('..') || isAbsolute(scoped)) return response.writeHead(404).end();
			if (deployment && name === next.desktopPaths[0].split('?')[0]) {
				desktopAsset.resolve();
				await releaseDesktopAsset.promise;
			}
			const bytes = deployment?.get(name) ?? await readFile(file);
			response.writeHead(200, {
				'Content-Type': types.get(extname(file)) ?? 'application/octet-stream',
				'Cache-Control': 'no-store'
			}).end(bytes);
		} catch (error) {
			if (error.code !== 'ENOENT') t.diagnostic(String(error));
			response.writeHead(404).end();
		}
	});
	const url = `http://127.0.0.1:${await listen(server)}/`;
	t.after(() => {
		server.close();
		server.closeAllConnections();
	});

	const f = await fixture(t, url);
	await f.openApp();
	const offline = await f.attach(`${origin}/offline.html`);
	assert.match(await offline.evaluate('document.body.textContent'), /Connect to load PixelDoll/);
	assert.equal(await offline.evaluate('document.querySelector("main a").href'), 'https://pixeldoll.app/');

	online = true;
	await offline.send('Page.navigate', { url });
	const studio = await f.attach(url);
	const studioMounted = 'Boolean(document.querySelector("#app")?.children.length && !document.querySelector("#startup-message"))';
	await until('hosted Studio', () => studio.evaluate(studioMounted));
	const build = await studio.invoke('desktop_build');
	assert.deepEqual(
		{ rendererAbiMin: build.rendererAbiMin, rendererAbiMax: build.rendererAbiMax },
		{ rendererAbiMin: 2, rendererAbiMax: 2 }
	);
	for (const feature of ['reload-fence', 'spending-policy', 'hosted-ai-settings', 'native-locale'])
		assert(build.rendererFeatures.includes(feature), feature);
	await assert.rejects(studio.invoke('desktop_set_locale', { locale: 'invalid' }), /invalid/);
	await studio.invoke('desktop_set_locale', { locale: 'en' });
	assert.equal(await studio.invoke('desktop_enabled'), false);
	assert(Array.isArray(await studio.invoke('desktop_clients')));
	await assert.rejects(studio.invoke('plugin:event|emit', {
		event: 'fixture-denied', payload: null
	}), /not allowed|denied/i);
	assert.equal((await studio.invoke('desktop_spending', { action: { kind: 'status' } })).enabled, false);
	assert.equal(await readFile(f.config, 'utf8'), f.original);
	await studio.invoke('desktop_show', { settings: true });
	await until('AI apps on the main hosted window', () =>
		studio.evaluate('Boolean(document.querySelector("[data-setting=connect-ai-apps]"))')
	);
	const added = await studio.invoke('desktop_register_client', { clientId: 'claude-code', add: true });
	assert(added.changed);
	assert.equal(await studio.invoke('desktop_enabled'), true, 'Adding an app enables AI access.');
	const removed = await studio.invoke('desktop_register_client', { clientId: 'claude-code', add: false });
	assert(removed.changed);
	assert.equal(await readFile(f.config, 'utf8'), f.original);

	await studio.invoke('desktop_set_enabled', { enabled: false });
	assert.equal(await studio.invoke('desktop_enabled'), false);
	await studio.invoke('desktop_set_enabled', { enabled: true });
	assert.equal(await studio.invoke('desktop_enabled'), true);
	await studio.evaluate("document.querySelector('dialog.settings-sheet[open]')?.requestClose()");
	t.diagnostic('Hosted Studio added and removed app setup and changed AI access without native prompts.');
	const client = await f.connect('Hosted Studio fixture');
	const catalog = await client.listTools({}, { timeout: childTimeout });
	assert(catalog.tools.some(({ name }) => name === 'render_frames'));

	await until('hosted worker and offline inventory', () => studio.evaluate(
		'navigator.serviceWorker.getRegistration().then((entry) => Boolean(entry?.active))'
	));
	const waitForDesktopCache = (build, paths) => until('the optional Desktop assets to be cached', () => studio.evaluate(
		`caches.open(${JSON.stringify(`pixeldoll-static:${url}:${build}`)}).then(async (cache) =>
			(await Promise.all(${JSON.stringify(paths)}.map((path) => cache.match(path)))).every(Boolean))`
	), 35_000);
	await waitForDesktopCache(next.previousBuild, next.previousDesktopPaths);
	await studio.send('Page.reload');
	await until('hosted worker control', () => studio.evaluate('Boolean(navigator.serviceWorker.controller)'));
	online = false;
	await studio.evaluate('window.fixtureBeforeReload = true');
	await studio.send('Page.reload');
	await until('offline hosted Studio', () => studio.evaluate(
		`!window.fixtureBeforeReload && location.href === ${JSON.stringify(url)} && ${studioMounted}`
	));
	assert.equal(await studio.evaluate('Boolean(navigator.serviceWorker.controller)'), true);
	t.diagnostic('Hosted Studio reloaded from the offline cache.');

	const [owner] = await f.appProcesses();
	assert(owner, 'The hosted Studio must have an owned shell process.');
	await studio.invoke('desktop_show');
	// Trusted input closes the startup update opportunity so the new deployment waits for the notice click.
	const shift = { key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 };
	await studio.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...shift });
	await studio.send('Input.dispatchKeyEvent', { type: 'keyUp', ...shift });
	const listed = data(await runTool(client, 'list_characters'));
	const demo = listed.characters.find(({ demo }) => demo);
	assert(demo, 'The hosted demo must be available through MCP.');
	const inspected = data(await runTool(client, 'inspect_character', { characterId: demo.id }));
	const renderArgs = {
		characterId: demo.id,
		move: inspected.moves[0].id,
		directions: [inspected.directions[0].id],
		frames: [0],
		scale: 1
	};
	await holdRender(studio, png(await runTool(client, 'render_frames', renderArgs)));
	online = true;
	deployment = next.files;
	await studio.evaluate("window.dispatchEvent(new Event('online'))");
	const readyUpdateButton = `(() => {
		const notice = [...document.querySelectorAll('.bu-toast')].find((element) =>
			element.querySelector('strong')?.textContent === ${JSON.stringify(`Update to v${next.version}`)});
		const button = notice?.querySelector('.bu-notice-activate');
		return button?.getClientRects().length && !button.disabled ? button : null;
	})()`;
	await desktopAsset.promise;
	await until('the hosted update notice while an optional chunk is stalled', () =>
		studio.evaluate(`Boolean(${readyUpdateButton})`)
	);
	t.diagnostic('The second hosted release is ready without the optional offline files.');
	let renderSettled = false;
	const held = runTool(client, 'render_frames', renderArgs).then(
		(result) => { renderSettled = true; return { result }; },
		(error) => { renderSettled = true; return { error }; }
	);
	await until('the hosted MCP call at the PNG encoder', () => studio.evaluate('window.__desktopTestRender.held'));
	assert.equal(renderSettled, false, 'The MCP call was still held when the update started.');
	await studio.evaluate(`${readyUpdateButton}.click()`);
	const reloadingMessage = /PixelDoll is reloading\. Try again shortly\./;
	const nextScript = `script[type="module"][src*="${next.build}"]`;
	await until('the updated hosted Studio document', async () => {
		// Observe the new document without waking the outgoing service worker during activation.
		try {
			const status = await studio.evaluate(`({
				loaded: Boolean(document.querySelector(${JSON.stringify(nextScript)}) && ${studioMounted}
					&& navigator.serviceWorker.controller),
				error: document.querySelector('.pwa-dialog[open] [role="alert"]')?.textContent
			})`);
			assert(!status.error, status.error);
			return status.loaded;
		} catch (error) {
			if (/Cannot find context|Execution context was destroyed|Inspected target navigated/i.test(error.message)) return false;
			throw error;
		}
	}, 30_000);
	releaseDesktopAsset.resolve();
	const outcome = await held;
	if (outcome.error) throw outcome.error;
	if (outcome.result.isError) {
		errorMatching(outcome.result, reloadingMessage);
		t.diagnostic('The interrupted render received the retryable reload error.');
	} else {
		assert.equal(data(outcome.result).characterId, demo.id);
		png(outcome.result);
	}
	const recovered = await until('the same MCP client to query the updated Studio', async () => {
		const result = await runTool(client, 'list_characters');
		if (!result.isError) return data(result);
		errorMatching(result, reloadingMessage);
		return false;
	});
	assert.deepEqual(recovered.characters, listed.characters);
	assert.deepEqual((await client.listTools({}, { timeout: childTimeout })).tools, catalog.tools);
	assert.deepEqual((await f.appProcesses()).map(({ ProcessId }) => ProcessId), [owner.ProcessId]);
	t.diagnostic('The hosted update loaded a new release in the same shell and MCP session.');

	await waitForDesktopCache(next.build, next.desktopPaths);
	await client.close();
	await f.stopApp();
	await f.waitForAppExit();
	online = false;
	const offlineClient = await f.connect('Cached Studio cold-start fixture');
	const cachedCatalog = await offlineClient.listTools({}, { timeout: childTimeout }).catch(async (error) => {
		t.diagnostic(`Offline restart has ${(await f.appProcesses()).length} fixture GUI process(es). Last bridge status: ${(await f.lastBridgeError()).trim()}`);
		throw error;
	});
	assert.deepEqual(cachedCatalog.tools, catalog.tools);
});

test('isolated desktop MCP cold start, shared Studio, recovery, registration and hidden generation', {
	skip: windows ? false : 'WebView2 CDP and owned-process checks require Windows.',
	timeout: 300_000
}, async (t) => {
	const f = await fixture(t);
	const a = await f.connect();
	await assert.rejects(
		a.listTools(undefined, { timeout: childTimeout }),
		/Turn on AI access in PixelDoll/
	);
	errorMatching(await runTool(a, 'list_characters'), accessOff);
	assert.deepEqual(await f.appProcesses(), [], 'Discovery and disabled calls leave the desktop app closed.');

	await f.openApp();
	let cdp = await f.attach();
	const build = await cdp.invoke('desktop_build');
	assert.match(build.version, /^\d+\.\d+\.\d+$/);
	assert.equal(build.version, a.getServerVersion()?.version);
	assert.match(build.platform, /^windows-(x86_64|aarch64|x86)$/);
	assert.equal(build.rendererAbiMin, 2);
	assert.equal(build.rendererAbiMax, 2);
	assert.match(build.rendererGeneration, /^\d+$/);
	assert.equal(build.testIsolation, true, 'Isolated builds must never check for public updates.');
	// Tauri's bridge can answer before Studio has mounted its shortcut handler.
	await until('Studio to mount before opening Settings', () =>
		cdp.evaluate('document.documentElement.dataset.app === "studio"')
	);
	await cdp.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', {
		key: ',', ctrlKey: true, cancelable: true
	}))`);
	await until('AI apps in Settings navigation', () =>
		cdp.evaluate('document.querySelector(\'[data-setting-section="ai-apps"]\')?.textContent.includes("AI apps")')
	);
	await cdp.evaluate(`(() => {
		const search = document.querySelector('.settings-index input[type="search"]');
		search.value = 'MCP';
		search.dispatchEvent(new Event('input', { bubbles: true }));
	})()`);
	await until('Connect AI apps in Settings search', () => cdp.evaluate(`(() => {
		const result = [...document.querySelectorAll('.settings-panel .search-result')]
			.find((row) => row.textContent.includes('Connect AI apps'));
		if (!result) return false;
		result.click();
		return true;
	})()`));
	await until('the connection controls on the AI apps page', () => cdp.evaluate(`(() => {
		const panel = document.querySelector('.settings-panel');
		return panel?.getAttribute('aria-label') === 'AI apps' &&
			!!panel.querySelector('[data-ai-app="Claude Code"] button');
	})()`));
	assert.deepEqual((await cdp.invoke('desktop_clients')).map(({ id, status }) => ({ id, status })), [
		{ id: 'claude-code', status: 'ready' }
	]);
	const setup = JSON.parse(await cdp.invoke('desktop_setup', { clientId: 'claude-code' }));
	assert.equal(setup.mcpServers.pixeldoll.command, f.launcher);
	assert.equal(await readFile(f.config, 'utf8'), f.original, 'Loading setup does not edit configuration.');
	assert.equal(await cdp.invoke('desktop_enabled'), false, 'Loading setup does not grant consent.');
	await cdp.evaluate(`(() => {
		const app = document.querySelector('[data-ai-app="Claude Desktop"]');
		app.closest('details').open = true;
		app.querySelector('button').click();
	})()`);
	await until('Claude Desktop manual setup instructions', () => cdp.evaluate(
		`document.querySelector('[data-ai-app="Claude Desktop"] textarea')?.value.includes('pixeldoll')`
	));
	assert.equal(await cdp.invoke('desktop_enabled'), false, 'Opening a manual guide does not grant consent.');
	await cdp.evaluate(`document.querySelector('[data-ai-app="Claude Code"] button').click()`);
	await until('the app to be added', () => cdp.evaluate(
		`document.querySelector('[data-ai-app="Claude Code"] button')?.textContent.trim() === 'Remove setup'`
	));
	assert.equal(await cdp.invoke('desktop_enabled'), true, 'Adding an app enables AI access.');
	assert.equal((await cdp.invoke('desktop_clients')).find(({ id }) => id === 'claude-code')?.status, 'connected');
	const registered = JSON.parse(await readFile(f.config, 'utf8'));
	assert.equal(registered.mcpServers.pixeldoll.command, f.launcher);
	assert.equal(registered.mcpServers['fixture-other'].command, 'fixture-only');
	assert(!(await cdp.invoke('desktop_register_client', { clientId: 'claude-code', add: true })).changed);
	data(await runTool(a, 'list_characters'));
	const toggleAccess = () => cdp.evaluate(`document.querySelector('[data-setting="connect-ai-apps"] [role="switch"]').click()`);
	const waitForAccess = (enabled) => until(`the access switch to turn ${enabled ? 'on' : 'off'}`, () =>
		cdp.evaluate(`document.querySelector('[data-setting="connect-ai-apps"] [role="switch"]')?.checked === ${enabled}`)
	);
	await toggleAccess();
	await waitForAccess(false);
	errorMatching(await runTool(a, 'list_characters'), accessOff);
	await toggleAccess();
	await waitForAccess(true);
	data(await runTool(a, 'list_characters'));
	await toggleAccess();
	await waitForAccess(false);
	errorMatching(await runTool(a, 'list_characters'), accessOff);
	assert.deepEqual(JSON.parse(await readFile(f.config, 'utf8')), registered, 'Turning off access keeps app setup.');
	const removed = await cdp.invoke('desktop_register_client', { clientId: 'claude-code', add: false });
	assert(removed.changed);
	assert.equal(await readFile(f.config, 'utf8'), f.original, 'Remove restores the fixture bytes.');
	assert.equal(await cdp.invoke('desktop_enabled'), false, 'Removing an app does not grant consent.');
	const [disabledOwner] = await f.appProcesses();
	assert(disabledOwner, 'Studio is running with AI access off.');
	await cdp.invoke('desktop_show');
	await until('the visible Studio window', () => f.studioWindow(disabledOwner.ProcessId));
	const { rendererGeneration } = await cdp.invoke('desktop_build');
	await assert.rejects(cdp.invoke('desktop_close_response', {
		requestId: '1', rendererGeneration, ready: true
	}), /close_request_expired/);
	await cdp.evaluate(`document.querySelector('dialog.settings-sheet[open]')?.requestClose()`);
	await until('Settings to close', () => cdp.evaluate(`!document.querySelector('dialog.settings-sheet[open]')`));
	await cdp.evaluate(`document.querySelector('.customize-action')?.click()`);
	await until('the Outfits tab', () => cdp.evaluate(`Boolean(document.querySelector('#customization-tab-outfits'))`));
	await cdp.evaluate(`document.querySelector('#customization-tab-outfits').click()`);
	const outfitForm = '[data-update-draft]';
	await until('the Save current look button', () => cdp.evaluate(
		`Boolean(document.querySelector('[data-trail="outfits.saveCurrentLook"]'))`
	));
	await cdp.evaluate(`document.querySelector('[data-trail="outfits.saveCurrentLook"]').click()`);
	await until('the outfit name form', () => cdp.evaluate(`Boolean(document.querySelector('${outfitForm}'))`));
	assert.equal(await f.studioWindow(disabledOwner.ProcessId, true), true, 'Try to close with an outfit draft.');
	await until('the Quit anyway dialog for open work', () => f.studioWindow(disabledOwner.ProcessId, false, 'find'));
	assert.equal(await f.studioWindow(disabledOwner.ProcessId, false, 'dismiss'), true, 'Keep Studio open.');
	await until('the dialog to close', async () => !(await f.studioWindow(disabledOwner.ProcessId, false, 'find')));
	assert.equal(await f.studioWindow(disabledOwner.ProcessId), true);
	assert(await cdp.evaluate(`Boolean(document.querySelector('${outfitForm}'))`), 'Keep open leaves the outfit draft.');
	await cdp.evaluate(`(() => {
		const put = IDBObjectStore.prototype.put;
		IDBObjectStore.prototype.put = function (record, ...args) {
			const request = put.call(this, record, ...args);
			if ((record?.manifest?.presets ?? record?.presets)?.some(({ name }) => name === 'Close fixture outfit')) {
				IDBObjectStore.prototype.put = put;
				const transaction = this.transaction;
				const complete = transaction.oncomplete;
				transaction.oncomplete = (event) => {
					window.resumeCloseSave = () => complete.call(transaction, event);
				};
			}
			return request;
		};
		const form = document.querySelector('${outfitForm}');
		const name = form.querySelector('input');
		name.value = 'Close fixture outfit';
		name.dispatchEvent(new Event('input', { bubbles: true }));
		form.requestSubmit();
	})()`);
	await until('the outfit save completion gate', () => cdp.evaluate('Boolean(window.resumeCloseSave)'));
	await cdp.invoke('desktop_show', { settings: true });
	await until('standalone Settings to open during the save', () => cdp.evaluate(
		`Boolean(document.querySelector('dialog.settings-sheet[open]'))`
	));
	await cdp.evaluate(`window.__TAURI__.event.listen('pixeldoll-close-requested', ({ payload }) => {
		window.fixtureCloseRequest = payload;
	}, { target: { kind: 'Webview', label: 'main' } })`);
	await cdp.invoke('desktop_native_update', { retry: false, fixtureHandoff: 'quit' });
	const closeRequest = await until('the native close request', () => cdp.evaluate('window.fixtureCloseRequest'));
	await assert.rejects(cdp.invoke('desktop_close_response', {
		...closeRequest, rendererGeneration: String(BigInt(closeRequest.rendererGeneration) + 1n), ready: true
	}), /close_request_expired/);
	await until('Studio to wait for the save before closing', () => cdp.evaluate('document.body.inert'));
	await cdp.evaluate('setTimeout(window.resumeCloseSave, 0)');
	cdp.close();
	await f.waitForAppExit();
	errorMatching(await runTool(a, 'list_characters'), accessOff);
	assert.deepEqual(await f.appProcesses(), [], 'Disabled calls leave Studio closed.');

	await f.openApp();
	cdp = await f.attach();
	await cdp.invoke('desktop_register_client', { clientId: 'claude-code', add: true });
	assert.equal(await cdp.invoke('desktop_enabled'), true);
	await a.listTools(undefined, { timeout: childTimeout });
	cdp.close();
	await f.stopApp();
	await f.waitForAppExit();
	t.diagnostic('Registration, disconnection, and disabled discovery passed.');

	const b = await f.connect('PixelDoll media fixture');
	const cold = await Promise.all([
		a.listTools(undefined, { timeout: childTimeout }),
		b.listTools(undefined, { timeout: childTimeout })
	]).catch(async (error) => {
		const appCount = (await f.appProcesses()).length;
		t.diagnostic(`Cold launch left ${appCount} fixture GUI process(es). Last bridge status: ${(await f.lastBridgeError()).trim()}`);
		if (appCount) {
			try {
				const page = await f.attach();
				const startup = await page.evaluate(`({
					path: location.pathname, ready: document.readyState,
					mounted: Boolean(document.querySelector('#app')?.children.length),
					bridge: Boolean(window.__TAURI__?.core.invoke)
				})`);
				t.diagnostic(`Cold renderer: ${JSON.stringify(startup)}`);
				page.close();
			} catch (diagnosticError) {
				t.diagnostic(`Cold renderer unavailable: ${diagnosticError.message}`);
			}
		}
		throw error;
	});
	const [catalogA, catalogB] = cold;
	assert.deepEqual(catalogA.tools, catalogB.tools);
	const names = new Set(catalogA.tools.map(({ name }) => name));
	for (const name of [
		'list_characters', 'inspect_character', 'render_frames', 'copy_demo_character', 'request_budget',
		'import_local_character', 'list_pixellab_characters', 'import_pixellab_character',
		'link_pixellab_character', 'get_project_folder', 'share_media',
		'list_shared_items', 'preview_shared_item', 'keep_shared_item', 'list_try_on_candidates',
		'inspect_try_on_candidate', 'create_item_variations', 'finish_item_variation',
		'accept_try_on_candidate', 'preview_library_backup', 'restore_library_backup', 'export_library_backup',
		'export_item', 'export_move', 'import_assets_from_zip', 'set_item_follow'
	]) {
		assert(names.has(name), `Missing MCP tool ${name}.`);
	}
	assert.equal(
		catalogA.tools.find(({ name }) => name === 'render_frames')?.inputSchema.properties.characterId.type,
		'string'
	);
	const [listA, listB] = (await Promise.all([
		runTool(a, 'list_characters'),
		runTool(b, 'list_characters')
	])).map(data);
	assert.deepEqual(listA.characters, listB.characters);
	const demo = listA.characters.find(({ demo }) => demo);
	assert(demo, 'The packaged demo must be available from both clients.');
	const [owner] = await until('one app for both concurrent discovery requests', async () => {
		const apps = await f.appProcesses();
		return apps.length === 1 && apps;
	});
	const inspected = data(await runTool(a, 'inspect_character', { characterId: demo.id }));
	const renderArgs = {
		characterId: demo.id,
		move: inspected.moves[0].id,
		directions: [inspected.directions[0].id],
		frames: [0],
		scale: 1
	};
	const [copy, rendered] = await Promise.all([
		runTool(a, 'copy_demo_character'),
		runTool(b, 'render_frames', renderArgs)
	]);
	assert.equal(data(rendered).characterId, demo.id);
	const dimensions = png(rendered);
	const { characterId } = data(copy);
	assert(characterId && characterId !== demo.id);
	const opened = data(await runTool(a, 'open_character', { characterId }));
	assert.equal(opened.id, characterId);
	assert.equal(data(await runTool(b, 'list_characters')).open, characterId, 'Both clients see one live Studio.');
	const copiedWardrobe = data(await runTool(a, 'inspect_character', { characterId }));
	const wizardHat = copiedWardrobe.items.find(({ name }) => name === 'Wizard hat');
	assert(wizardHat, 'The copied demo has the Wizard hat used to test overlapping layers.');
	const layerArgs = { characterId, itemId: wizardHat.id, clipId: 'default', facing: 'south', onlyFacing: true };
	const order = data(await runTool(a, 'adjust_item_layer_order', layerArgs));
	assert(order.behind || order.ahead, 'The Wizard hat overlaps at least one other layer.');
	const step = order.behind ? 'backward' : 'forward';
	const shift = { ...layerArgs, step, expectedRevision: order.revision };
	const stepped = data(await runTool(b, 'adjust_item_layer_order', shift));
	assert.equal(stepped.saved, true);
	assert.equal(stepped.changed, true);
	assert.equal(stepped.playbackFacing, layerArgs.facing);
	errorMatching(await runTool(b, 'adjust_item_layer_order', shift), /layer order changed/i);
	const shiftedOrder = data(await runTool(a, 'adjust_item_layer_order', layerArgs));
	assert.equal(shiftedOrder.position, order.position + (step === 'backward' ? -1 : 1));
	const layerUndo = data(await runTool(a, 'inspect_character', { characterId })).history.undo.stepId;
	data(await runTool(b, 'undo', { characterId, expectedStepId: layerUndo }));
	assert.equal(data(await runTool(a, 'adjust_item_layer_order', layerArgs)).position, order.position);
	t.diagnostic('MCP stepped one overlapping layer, refused a stale revision, and restored the order with Undo.');
	const changed = data(await runTool(b, 'set_outfit', { characterId, takeOff: ['head'] }));
	assert.equal(changed.changed, true);
	assert.equal(changed.saved, true);
	const outfit = data(await runTool(b, 'save_outfit', { characterId, name: 'MCP test look' }));
	assert.equal(outfit.characterId, characterId);
	assert.equal(outfit.saved, true);
	const inspectedCopy = data(await runTool(a, 'inspect_character', { characterId }));
	assert(inspectedCopy.outfits.some(({ id }) => id === outfit.outfitId), 'The other client can read the exact saved outfit.');
	const held = inspectedCopy.items.find(({ slot, twoHanded }) => slot === 'main_hand' && typeof twoHanded === 'boolean');
	assert(held, 'The copied demo contains a saved held item.');
	data(await runTool(b, 'set_outfit', { characterId, wear: [held.id] }));
	const hands = { characterId, itemId: held.id, twoHanded: !held.twoHanded };
	const handsChanged = data(await runTool(b, 'set_item_handedness', hands));
	assert.equal(handsChanged.saved, true);
	assert.equal(handsChanged.changed, true);
	assert.deepEqual(handsChanged.unequipped, []);
	const afterHands = data(await runTool(a, 'inspect_character', { characterId }));
	const changedItem = afterHands.items.find(({ id }) => id === held.id);
	assert.equal(changedItem.twoHanded, hands.twoHanded);
	assert.equal(changedItem.worn, true);
	assert.equal(data(await runTool(b, 'set_item_handedness', hands)).changed, false);
	const sameHands = data(await runTool(a, 'inspect_character', { characterId }));
	assert.equal(sameHands.history.undo.stepId, afterHands.history.undo.stepId);
	data(await runTool(b, 'set_item_handedness', { ...hands, twoHanded: held.twoHanded }));
	data(await runTool(b, 'apply_outfit', { characterId, outfitId: outfit.outfitId }));
	t.diagnostic('MCP changed a held item and kept the same history step when the setting was repeated.');
	const beforeFollow = data(await runTool(a, 'inspect_character', { characterId }));
	const initialFollow = beforeFollow.items.find(({ id }) => id === held.id).follow;
	assert.deepEqual(initialFollow, { mode: 'turn', categoryDefault: 'turn', joint: 'hand_r', override: null });
	const followArgs = { characterId, itemId: held.id, mode: 'off' };
	const followed = data(await runTool(b, 'set_item_follow', followArgs));
	const hiddenFollow = { ...initialFollow, mode: 'off', override: 'off' };
	assert.deepEqual(followed.follow, hiddenFollow);
	assert.equal(followed.changed, true);
	assert.equal(followed.saved, true);
	const afterFollow = data(await runTool(a, 'inspect_character', { characterId }));
	assert.deepEqual(afterFollow.items.find(({ id }) => id === held.id).follow, hiddenFollow);
	const itemInspection = data(await runTool(a, 'inspect_item', {
		characterId, itemId: held.id, move: 'walk', directions: ['south'], frames: [0], scale: 1
	}));
	assert.deepEqual(itemInspection.follow, hiddenFollow);
	cdp = await f.attach();
	assert.equal(await cdp.evaluate(`new Promise((resolve, reject) => {
		const opened = indexedDB.open('pixeldoll');
		opened.onerror = () => reject(opened.error);
		opened.onsuccess = () => {
			const db = opened.result;
			const tx = db.transaction('projects');
			const record = tx.objectStore('projects').get(${JSON.stringify(characterId)});
			tx.onabort = () => { db.close(); reject(tx.error ?? new Error('Could not read stored follow setting')); };
			tx.oncomplete = () => {
				db.close();
				resolve(record.result?.manifest.items.find(({ id }) => id === ${JSON.stringify(held.id)})?.follow ?? null);
			};
		};
	})`), 'off', 'The copied item follow override is stored in the library.');
	const sameFollow = data(await runTool(b, 'set_item_follow', followArgs));
	assert.equal(sameFollow.changed, false);
	assert.equal(sameFollow.saved, true);
	const unchangedFollow = data(await runTool(a, 'inspect_character', { characterId }));
	const followStep = afterFollow.history.undo.stepId;
	assert.equal(unchangedFollow.history.undo.stepId, followStep);
	errorMatching(await runTool(b, 'undo', { characterId, expectedStepId: beforeFollow.history.undo.stepId }), /next history step changed/i);
	assert.equal(data(await runTool(b, 'undo', { characterId, expectedStepId: followStep })).saved, true);
	const undoneFollow = data(await runTool(a, 'inspect_character', { characterId }));
	assert.deepEqual(undoneFollow.items.find(({ id }) => id === held.id).follow, initialFollow);
	t.diagnostic('MCP saved the follow override, kept history on repeat, and restored the category default with guarded Undo.');
	await a.close();
	assert.equal(data(await runTool(b, 'inspect_character', { characterId })).editable, true);
	assert.deepEqual((await f.appProcesses()).map(({ ProcessId }) => ProcessId), [owner.ProcessId]);
	t.diagnostic('Two clients shared one Studio and received the demo PNG.');

	const folderPublishing = await cdp.evaluate(`
		isSecureContext && self === top && typeof showDirectoryPicker === 'function' &&
		typeof globalThis.FileSystemHandle?.prototype.queryPermission === 'function' &&
		typeof globalThis.FileSystemHandle?.prototype.requestPermission === 'function' &&
		Boolean(navigator.locks)
	`);
	for (const name of ['publish_project_folder', 'plan_project_folder_publish'])
		assert.equal(
			names.has(name),
			folderPublishing,
			'Project folder publishing requires a usable directory picker.'
		);
	// Capture the requested archive before WebView2 can open its save UI.
	await cdp.evaluate(`(() => {
		const originalUrl = URL.createObjectURL;
		const originalClick = HTMLAnchorElement.prototype.click;
		const archives = new Map();
		URL.createObjectURL = function (blob) {
			const url = originalUrl.call(this, blob);
			if (blob.type === 'application/zip') archives.set(url, blob);
			return url;
		};
		HTMLAnchorElement.prototype.click = function () {
			const blob = archives.get(this.href);
			if (!blob) return originalClick.call(this);
			const filename = this.download;
			window.__desktopTestArchive = blob;
			window.__desktopTestExport = blob.arrayBuffer().then((data) => ({
				filename,
				magic: new DataView(data).getUint32(0, true),
				engineScene: new TextDecoder().decode(data).includes('godot/Paperdoll.tscn')
			}));
		};
		window.__restoreDesktopTestExport = () => {
			URL.createObjectURL = originalUrl;
			HTMLAnchorElement.prototype.click = originalClick;
		};
	})()`);
	const folderSettings = (heading) => `[...document.querySelectorAll('.settings-panel section')]
		.find((section) => section.querySelector('h4')?.textContent.trim() === ${JSON.stringify(heading)})`;
	const importFolder = folderSettings('Approved folder');
	try {
		const exported = data(await runTool(b, 'export_character', { characterId: demo.id, engine: 'godot' }));
		assert.equal(exported.result, 'started');
		assert.equal(exported.delivery, 'started', 'A browser download is never reported as a verified file.');
		assert.equal(exported.engine, 'godot');
		const archive = await cdp.evaluate('window.__desktopTestExport');
		assert.match(archive.filename, /-godot\.pixeldoll\.zip$/);
		assert.equal(archive.magic, 0x04034b50, 'The generated download is a ZIP.');
		assert.equal(archive.engineScene, true, 'The archive contains the requested engine scene.');
	} finally {
		await cdp.evaluate('window.__restoreDesktopTestExport()');
	}
	t.diagnostic('The Godot MCP export prepared an engine ZIP and requested its download.');
	const delivered = data(await runTool(b, 'export_character', {
		characterId: demo.id, engine: 'godot', delivery: 'folder'
	}));
	assert.equal(delivered.result, 'saved');
	const output = await readFile(join(f.root, 'fixture-exports', delivered.filename));
	assert.equal(output.length, delivered.sizeBytes);
	assert.equal(createHash('sha256').update(output).digest('hex'), delivered.sha256);
	assert.equal(output.readUInt32LE(0), 0x04034b50);
	assert(output.includes(Buffer.from('godot/Paperdoll.tscn')));
	const numbered = data(await runTool(b, 'export_character', {
		characterId: demo.id, engine: 'godot', delivery: 'folder'
	}));
	assert.equal(numbered.result, 'saved');
	assert.notEqual(numbered.filename, delivered.filename);
	const secondOutput = await readFile(join(f.root, 'fixture-exports', numbered.filename));
	assert.equal(createHash('sha256').update(secondOutput).digest('hex'), numbered.sha256);
	assert.deepEqual(await readFile(join(f.root, 'fixture-exports', delivered.filename)), output);
	t.diagnostic('MCP delivered a verified engine ZIP without a picker and preserved the file on a name collision.');
	const projectFolder = data(await runTool(b, 'get_project_folder', { characterId }));
	assert.equal(projectFolder.linked, false, 'A new copy has no linked project folder.');
	errorMatching(await runTool(b, 'import_local_character', { path: 'forbidden.zip' }), /unknown property/i);
	const archiveBytes = await cdp.evaluate(`new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result.split(',')[1]);
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(window.__desktopTestArchive);
	})`);
	const selectedZip = join(f.root, 'selected.pixeldoll.zip');
	await writeFile(selectedZip, Buffer.from(archiveBytes, 'base64'));
	assert.equal(data(await runTool(b, 'list_characters')).open, characterId, 'The saved copy is open before asking for the import picker.');
	const importResult = runTool(b, 'import_local_character').then(
		(result) => ({ result }),
		(error) => ({ error })
	);
	const inputObject = await until('the local character ZIP selector', async () => {
		const { result } = await cdp.send('Runtime.evaluate', {
			expression: 'document.querySelector(\'dialog[open] input[type="file"]\')'
		});
		return result.objectId;
	});
	assert.equal(data(await runTool(b, 'list_characters')).open, characterId, 'Opening the import picker keeps the saved copy open.');
	const captureDirectory = process.env.PIXELDOLL_DESKTOP_TEST_CAPTURE;
	if (captureDirectory) {
		await mkdir(captureDirectory, { recursive: true });
		const screenshot = await cdp.send('Page.captureScreenshot', { format: 'png' });
		await writeFile(join(captureDirectory, 'desktop-import-zip.png'), Buffer.from(screenshot.data, 'base64'));
	}
	await cdp.evaluate(`(() => {
		const controller = new AbortController();
		const events = [];
		const snapshot = () => ({
			projectId: history.state?.projectId,
			screen: history.state?.viewEntry,
			selected: localStorage.getItem('pixeldoll.studio.project'),
			searchActive: !!document.querySelector('.cast-search input')?.value,
			focus: document.activeElement?.getAttribute('data-trail') ?? document.activeElement?.tagName
		});
		const record = (event) => {
			if (events.length >= 24) return;
			events.push({
				type: event.type,
				control: event.target?.closest?.('[data-trail]')?.getAttribute('data-trail'),
				...snapshot()
			});
		};
		for (const type of ['click', 'focusin', 'popstate', 'change', 'visibilitychange'])
			window.addEventListener(type, record, { capture: true, signal: controller.signal });
		const originalError = console.error;
		console.error = (area, ...args) => {
			if (area === 'open' || area === 'projects')
				record({ type: area + ':' + (args[0]?.name ?? 'unknown') });
			originalError.call(console, area, ...args);
		};
		window.__finishImportTrace = () => {
			controller.abort();
			console.error = originalError;
			return { events, current: snapshot() };
		};
	})()`);
	await cdp.send('DOM.setFileInputFiles', { files: [selectedZip], objectId: inputObject });
	const imported = await importResult;
	if (imported.error) throw imported.error;
	const importedId = data(imported.result).characterId;
	assert.notEqual(importedId, characterId);
	const afterImport = data(await runTool(b, 'list_characters'));
	const importTrace = await cdp.evaluate('window.__finishImportTrace?.() ?? null');
	if (afterImport.open !== characterId) t.diagnostic(JSON.stringify(importTrace));
	assert(afterImport.characters.some(({ id }) => id === importedId));
	assert.equal(afterImport.open, characterId, 'Import keeps the current character open.');
	t.diagnostic('MCP imported a ZIP selected through WebView2 and the saved character appeared in the library.');
	const folderZip = { fileName: 'agent-character.zip' };
	errorMatching(await runTool(b, 'import_local_character', folderZip), /choose the folder/i);
	await cdp.evaluate(`(async () => {
		const root = await navigator.storage.getDirectory();
		const folder = await root.getDirectoryHandle('MCP ZIP fixture', { create: true });
		const zip = await folder.getFileHandle('agent-character.zip', { create: true });
		const stream = await zip.createWritable();
		await stream.write(window.__desktopTestArchive);
		await stream.close();
		const picker = Object.getOwnPropertyDescriptor(window, 'showDirectoryPicker');
		if (typeof window.showDirectoryPicker !== 'function') throw new Error('No folder picker');
		Object.defineProperty(window, 'showDirectoryPicker', {
			configurable: true, value: async () => folder
		});
		window.__restoreDesktopTestFolderPicker = () => {
			if (picker) Object.defineProperty(window, 'showDirectoryPicker', picker);
			else delete window.showDirectoryPicker;
		};
	})()`);
	try {
		await cdp.invoke('desktop_show', { settings: true });
		await until('the approved folder settings', () => cdp.evaluate(`(() => {
			const button = [...((${importFolder})?.querySelectorAll('button') ?? [])]
				.find((button) => button.textContent.trim() === 'Choose folder');
			if (!button || button.disabled) return false;
			button.click();
			return true;
		})()`));
		await until('the chosen folder name', () =>
			cdp.evaluate(`(${importFolder})?.querySelector('bdi')?.textContent === 'MCP ZIP fixture'`)
		);
		await cdp.evaluate("document.querySelector('dialog.settings-sheet[open]')?.requestClose()");
		const inspection = data(await runTool(b, 'inspect_local_character_zip', folderZip));
		assert.equal(
			inspection.archiveSha256,
			createHash('sha256').update(Buffer.from(archiveBytes, 'base64')).digest('hex')
		);
		const selected = inspection.items.find(({ name }) => name === 'Steel helmet');
		const excluded = inspection.items.find(({ name }) => name === 'Red cape');
		assert(selected && excluded, 'The ZIP fixture must contain the selected and excluded items.');
		assert.equal(data(await runTool(b, 'list_characters')).characters.length, afterImport.characters.length);
		errorMatching(await runTool(b, 'import_local_character', {
			...folderZip, archiveSha256: '0'.repeat(64)
		}), /does not match the inspected checksum/i);
		const directArgs = {
			...folderZip, archiveSha256: inspection.archiveSha256, itemIds: [selected.id], requestId: randomUUID()
		};
		const direct = data(await runTool(b, 'import_local_character', directArgs));
		assert.notEqual(direct.characterId, importedId);
		assert.equal(direct.libraryRefreshed, true);
		assert.deepEqual(direct.review.items, [selected], 'The import reports the chosen Wardrobe item.');
		assert.equal(await cdp.evaluate('!!document.querySelector(\'dialog[open] input[type="file"]\')'), false);
		const previousCharacter = data(await runTool(b, 'list_characters')).open;
		const exportedLook = data(await runTool(b, 'inspect_character', { characterId: direct.characterId }));
		const idleClip = exportedLook.moves.find(({ id }) => id === 'cross-punch');
		assert(idleClip, 'The fixture contains Cross punch as an explicit alternative to Automatic.');
		try {
			data(await runTool(b, 'open_character', { characterId: direct.characterId }));
			const selection = data(await runTool(b, 'set_play_role', {
				characterId: direct.characterId, role: 'idle', clipId: idleClip.id
			}));
			assert.equal(selection.saved, true);
			assert.equal(selection.candidates[0].clip, idleClip.id);
			const seat = data(await runTool(b, 'set_mount_seat', {
				characterId: direct.characterId, facing: 'south', x: 3, y: -2
			}));
			assert.equal(seat.saved, true);
			assert.deepEqual(seat.offset, { x: 3, y: -2 });
			const adjusted = data(await runTool(b, 'inspect_character', { characterId: direct.characterId }));
			assert.deepEqual(adjusted.mountSeatOffsets.find(({ facing }) => facing === 'south'),
				{ facing: 'south', x: 3, y: -2 });
		} finally {
			if (previousCharacter) data(await runTool(b, 'open_character', { characterId: previousCharacter }));
		}
		const exportArgs = {
			characterId: direct.characterId, engine: 'godot', delivery: 'folder', requestId: randomUUID(),
			options: { includeEditable: false, dressedCharacterSheets: true, mirroredFrames: true }
		};
		const savedZip = data(await runTool(b, 'export_character', exportArgs));
		assert.equal(savedZip.result, 'saved');
		const exportDir = join(f.root, 'fixture-exports');
		const filesBeforeRetry = (await readdir(exportDir)).sort();
		const savedPath = join(exportDir, savedZip.filename);
		const savedBytes = await readFile(savedPath);
		assert.equal(createHash('sha256').update(savedBytes).digest('hex'), savedZip.sha256);
		const [saved, input] = await Promise.all([readZipInventory(savedPath), readZipInventory(selectedZip)]);
		assert(saved.names.has('godot/Paperdoll.tscn'));
		assert(!saved.names.has('.pixeldoll/project.json'));
		assert([...saved.names].some((name) => name.startsWith('outfits/') && name.endsWith('.png')));
		assert.equal(saved.manifest.export.rows, undefined);
		assert.equal(saved.manifest.export.roles.idle[0].clip, idleClip.exportId);
		assert(saved.manifest.export.roles.idle[0].directions.length > 0);
		assert.deepEqual(saved.manifest.rig.mountSeatOffsets.south, { x: 3, y: -2 });
		const keptItems = saved.manifest.items.filter(({ id, variantOf }) => id !== saved.manifest.rig.baseItem && !variantOf);
		assert.deepEqual(keptItems.map(({ name }) => name), [selected.name]);
		assert(keptItems[0].layers.some(({ sheets }) =>
			Object.values(sheets ?? {}).some((path) => saved.names.has(path))
		), 'The selected item has a real layer sheet in the engine ZIP.');
		const excludedSheets = input.manifest.items.find(({ name }) => name === excluded.name).layers
			.flatMap(({ sheets }) => Object.values(sheets ?? {}))
			.filter((path) => input.names.has(path));
		assert(excludedSheets.length > 0 && excludedSheets.every((path) => !saved.names.has(path)),
			'No layer sheet from the excluded item reaches the engine ZIP.');
		await cdp.invoke('desktop_show', { settings: true });
		await until('the folder revoke action', () => cdp.evaluate(`(() => {
			const button = [...((${importFolder})?.querySelectorAll('button') ?? [])]
				.find((button) => button.textContent.trim() === 'Remove access');
			if (!button || button.disabled) return false;
			button.click();
			return true;
		})()`));
		await until('folder access removed', () => cdp.evaluate(`(() => {
			const section = ${importFolder};
			return section && !section.querySelector('bdi') &&
				[...section.querySelectorAll('button')].some((button) =>
					button.textContent.trim() === 'Choose folder' && !button.disabled);
		})()`));
		errorMatching(await runTool(b, 'import_local_character', folderZip), /choose the folder/i);
		const retry = await f.connect('ZIP round-trip recovery fixture');
		try {
			const recovered = data(await runTool(retry, 'import_local_character', directArgs));
			assert.equal(recovered.replayed, true);
			assert.equal(recovered.characterId, direct.characterId);
			assert.deepEqual(recovered.review, direct.review);
			assert.equal(
				data(await runTool(retry, 'list_characters')).characters.length,
				afterImport.characters.length + 1
			);
			const recoveredZip = data(await runTool(retry, 'export_character', exportArgs));
			assert.deepEqual(recoveredZip, { ...savedZip, replayed: true });
			errorMatching(await runTool(retry, 'export_character', { ...exportArgs, engine: 'phaser' }), /belongs to another ZIP export/i);
			errorMatching(await runTool(retry, 'export_character', {
				...exportArgs, options: { ...exportArgs.options, includeEditable: true }
			}), /belongs to another ZIP export/i);
			assert.deepEqual((await readdir(exportDir)).sort(), filesBeforeRetry);
		} finally {
			await retry.close();
		}
		const stripArgs = {
			characterId: direct.characterId, delivery: 'folder', requestId: randomUUID(),
			options: { directionStrips: true, mirroredFrames: false }
		};
		const stripsZip = data(await runTool(b, 'export_character', stripArgs));
		assert.equal(stripsZip.result, 'saved');
		const strips = await readZipInventory(join(exportDir, stripsZip.filename));
		assert(strips.names.has('.pixeldoll/project.json'));
		assert([...strips.names].some((name) => name.startsWith('strips/') && name.endsWith('.png')));
		assert(![...strips.names].some((name) => name.startsWith('outfits/')));
		assert(strips.manifest.export.rows?.length < strips.manifest.rig.directions.length,
			'The unbaked fixture packs fewer rows than the number of facings.');
		const mirroredZip = data(await runTool(b, 'export_character', {
			...stripArgs, requestId: randomUUID(), options: { ...stripArgs.options, mirroredFrames: true }
		}));
		assert.equal(mirroredZip.result, 'saved');
		const mirrored = await readZipInventory(join(exportDir, mirroredZip.filename));
		assert.equal(mirrored.manifest.export.rows, undefined);
		try {
			data(await runTool(b, 'open_character', { characterId: direct.characterId }));
			const reset = data(await runTool(b, 'set_mount_seat', {
				characterId: direct.characterId, facing: 'south', x: 0, y: 0
			}));
			assert.equal(reset.automatic, true);
		} finally {
			if (previousCharacter) data(await runTool(b, 'open_character', { characterId: previousCharacter }));
		}
		const automaticZip = data(await runTool(b, 'export_character', { ...exportArgs, requestId: randomUUID() }));
		const automatic = await readZipInventory(join(exportDir, automaticZip.filename));
		assert.equal(automatic.manifest.rig.mountSeatOffsets?.south, undefined);
		const exportFolder = folderSettings('Export folder');
		await cdp.invoke('desktop_show', { settings: true });
		await until('the separate export grant remains active after revoking import access', () =>
			cdp.evaluate(`Boolean((${exportFolder})?.querySelector('bdi'))`));
		await cdp.evaluate(`(() => {
			const button = [...(${exportFolder}).querySelectorAll('button')]
				.find((button) => button.textContent.trim() === 'Remove access');
			button.click();
		})()`);
		await until('export folder access removed', () => cdp.evaluate(`
			Boolean((${exportFolder})) && !(${exportFolder}).querySelector('bdi')
		`));
		errorMatching(await runTool(b, 'export_character', {
			characterId: demo.id, engine: 'godot', delivery: 'folder'
		}), /choose an export folder/i);
		await cdp.evaluate("document.querySelector('dialog.settings-sheet[open]')?.requestClose()");
		const prior = data(await runTool(b, 'list_characters')).open;
		const wardrobeTarget = { characterId: direct.characterId, itemId: selected.id };
		assert.notEqual(prior, direct.characterId, 'ZIP import leaves another character open.');
		errorMatching(await runTool(b, 'trash_wardrobe_item', wardrobeTarget), /open the selected character/i);
		try {
			data(await runTool(b, 'open_character', { characterId: direct.characterId }));
			data(await runTool(b, 'set_outfit', { characterId: direct.characterId, wear: [selected.id] }));
			const readWardrobe = () => runTool(b, 'inspect_character', { characterId: direct.characterId }).then(data);
			const beforeTrash = await readWardrobe();
			const equipped = beforeTrash.categories.find(({ worn }) => worn === selected.id);
			assert(equipped, 'The imported item is worn before removal.');
			const target = { characterId: direct.characterId };
			data(await runTool(b, 'set_outfit', { ...target, takeOff: [equipped.slot] }));
			const previousUndo = (await readWardrobe()).history.undo.stepId;
			data(await runTool(b, 'set_outfit', { ...target, wear: [selected.id] }));
			errorMatching(await runTool(b, 'undo', { ...target, expectedStepId: previousUndo }), /next history step changed/i);
			const newer = await readWardrobe();
			assert.equal(newer.categories.find(({ slot }) => slot === equipped.slot)?.worn, selected.id);
			data(await runTool(b, 'undo', { ...target, expectedStepId: newer.history.undo.stepId }));
			const undone = await readWardrobe();
			assert.equal(undone.categories.find(({ slot }) => slot === equipped.slot)?.worn, null);
			data(await runTool(b, 'redo', { ...target, expectedStepId: undone.history.redo.stepId }));
			assert.equal((await readWardrobe()).categories.find(({ slot }) => slot === equipped.slot)?.worn, selected.id);
			t.diagnostic('MCP rejected a stale history step and applied the inspected Undo and Redo steps.');
			const trashedItem = data(await runTool(b, 'trash_wardrobe_item', wardrobeTarget));
			assert.equal(trashedItem.movedToTrash, true);
			assert.equal(trashedItem.itemId, selected.id);
			const trash = data(await runTool(b, 'list_trash'));
			assert(trash.entries.some(({ id, projectId }) => id === trashedItem.trashId && projectId === direct.characterId));
			const withoutItem = await readWardrobe();
			assert(!withoutItem.items.some(({ id }) => id === selected.id));
			assert.equal(withoutItem.categories.find(({ slot }) => slot === equipped.slot)?.worn, null);
			const recoveredItem = data(await runTool(b, 'restore_asset_from_trash', {
				characterId: direct.characterId, trashId: trashedItem.trashId
			}));
			assert.equal(recoveredItem.itemsRestored, 1);
			const restored = await readWardrobe();
			assert(restored.items.some(({ id }) => id === selected.id));
			assert.equal(restored.categories.find(({ slot }) => slot === equipped.slot)?.worn, selected.id);
			const savedLook = data(await runTool(b, 'save_outfit', {
				characterId: direct.characterId, name: 'Recovery look'
			}));
			const outfitRow = (await readWardrobe()).outfits.find(({ name }) => name === 'Recovery look');
			assert.equal(outfitRow?.id, savedLook.outfitId);
			const outfitTarget = { characterId: direct.characterId, outfitId: outfitRow.id };
			const trashedLook = data(await runTool(b, 'trash_outfit', outfitTarget));
			assert.equal(trashedLook.outfitId, savedLook.outfitId);
			assert.equal(trashedLook.movedToTrash, true);
			const withoutLook = await readWardrobe();
			assert(!withoutLook.outfits.some(({ id }) => id === savedLook.outfitId));
			assert.equal(withoutLook.categories.find(({ slot }) => slot === equipped.slot)?.worn, selected.id);
			const restoredLook = data(await runTool(b, 'restore_asset_from_trash', {
				characterId: direct.characterId, trashId: trashedLook.trashId
			}));
			assert.equal(restoredLook.outfitId, savedLook.outfitId);
			assert((await readWardrobe()).outfits.some(({ id }) => id === savedLook.outfitId));
			t.diagnostic('MCP recovered a saved outfit without removing the equipped item.');
		} finally {
			if (prior) data(await runTool(b, 'open_character', { characterId: prior }));
		}
		t.diagnostic('MCP moved a selected Wardrobe item to Trash and restored it by recovery ID.');
	} finally {
		await cdp.evaluate('window.__restoreDesktopTestFolderPicker()');
	}
	t.diagnostic('A folder granted through desktop Settings enabled a direct ZIP import and revocation blocked the next call.');
	t.diagnostic('A second MCP connection recovered the ZIP round trip without importing another character or writing another file.');
	const saveToOpfs = async (tool, fileName, args, screenshot) => {
		// Substitute only the selection. WebView2 still writes through the real file stream.
		const realPicker = await cdp.evaluate(`(async () => {
			const root = await navigator.storage.getDirectory();
			const file = await root.getFileHandle(${JSON.stringify(fileName)}, { create: true });
			const exposed = typeof window.showSaveFilePicker === 'function';
			const picker = Object.getOwnPropertyDescriptor(window, 'showSaveFilePicker');
			window.__desktopTestSavedFile = file;
			Object.defineProperty(window, 'showSaveFilePicker', {
				configurable: true, value: async () => file
			});
			window.__restoreDesktopTestPicker = () => {
				if (picker) Object.defineProperty(window, 'showSaveFilePicker', picker);
				else delete window.showSaveFilePicker;
			};
			return exposed;
		})()`);
		try {
			const request = runTool(b, tool, args).then(
				(result) => ({ result }),
				(error) => ({ error })
			);
			let settled;
			void request.then((outcome) => (settled = outcome));
			const { x, y } = await until(`the ${tool} save confirmation`, () => {
				if (settled) throw new Error(`${tool} ended before its save confirmation: ${JSON.stringify(settled.error?.message ?? settled.result)}`);
				return cdp.evaluate(`(() => {
				const button = document.querySelector('dialog[open] button[data-variant="primary"]');
				if (!button) return null;
				const box = button.getBoundingClientRect();
				return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
			})()`);
			});
			assert.match(await cdp.evaluate('document.querySelector("dialog[open]").textContent'), /PixelDoll media fixture/);
			if (screenshot && captureDirectory) {
				const image = await cdp.send('Page.captureScreenshot', { format: 'png' });
				await writeFile(join(captureDirectory, screenshot), Buffer.from(image.data, 'base64'));
			}
			await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
			await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
			const outcome = await request;
			if (outcome.error) throw outcome.error;
			const saved = data(outcome.result);
			assert.equal(saved.result, 'saved');
			assert.equal(saved.filename, fileName);
			return { saved, realPicker };
		} finally {
			await cdp.evaluate('window.__restoreDesktopTestPicker()');
		}
	};
	const nativeName = 'native-source.zip';
	const nativeFolderPath = join(f.root, 'fixture-imports');
	const movedFolderPath = join(f.root, 'fixture-imports-moved');
	await copyFile(selectedZip, join(nativeFolderPath, nativeName));
	const referencePng = join(f.root, 'reference.png');
	const referenceArchive = join(nativeFolderPath, 'reference.zip');
	await writeFile(referencePng, Buffer.from(rendered.content.find(({ type }) => type === 'image').data, 'base64'));
	await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
		$ErrorActionPreference = 'Stop'
		Compress-Archive -LiteralPath $env:PIXELDOLL_FIXTURE_REFERENCE_PNG -DestinationPath $env:PIXELDOLL_FIXTURE_REFERENCE_ZIP
	`], {
		env: { ...process.env, PIXELDOLL_FIXTURE_REFERENCE_PNG: referencePng, PIXELDOLL_FIXTURE_REFERENCE_ZIP: referenceArchive },
		windowsHide: true,
		timeout: 10_000
	});
	const referenceQuote = {
		details: 'A green knight',
		bodySize: 64,
		dryRun: true,
		referenceZip: {
			fileName: 'reference.zip',
			archiveSha256: createHash('sha256').update(await readFile(referenceArchive)).digest('hex')
		}
	};
	await cdp.evaluate(`(() => {
		const picker = window.showDirectoryPicker;
		window.showDirectoryPicker = undefined;
		window.__restoreChromiumFolderPicker = () => { window.showDirectoryPicker = picker; };
	})()`);
	try {
		const nativeFolder = await cdp.invoke('desktop_import_folder_status');
		assert.equal(nativeFolder.name, 'fixture-imports');
		assert.equal(nativeFolder.ready, true);
		const quote = data(await runTool(b, 'create_character', referenceQuote));
		assert.equal(quote.dryRun, true);
		assert.equal(quote.started, false);
		const scale = Math.min(1, 80 / Math.max(dimensions.width, dimensions.height));
		const width = Math.round(dimensions.width * scale);
		const height = Math.round(dimensions.height * scale);
		assert.deepEqual(quote.reference, { width, height, ...(scale < 1 && { resizedFrom: dimensions }) });
		assert.equal(quote.generations, Math.ceil((width * height * 8) / 65536));
		errorMatching(await runTool(b, 'create_character', {
			...referenceQuote, referenceZip: { ...referenceQuote.referenceZip, archiveSha256: '0'.repeat(64) }
		}), /reference ZIP changed/i);
		const nativeInput = { fileName: nativeName };
		const nativeInspection = data(await runTool(b, 'inspect_local_character_zip', nativeInput));
		assert.equal(nativeInspection.archiveSha256, createHash('sha256').update(Buffer.from(archiveBytes, 'base64')).digest('hex'));
		const nativeImport = data(await runTool(b, 'import_local_character', {
			...nativeInput, archiveSha256: nativeInspection.archiveSha256, itemIds: []
		}));
		assert.equal(nativeImport.review.itemCount, 0);
		const listLibrary = () => runTool(b, 'list_characters').then(data);
		const beforeBackup = await listLibrary();
		const targetId = nativeImport.characterId;
		const target = beforeBackup.characters.find(({ id }) => id === targetId);
		assert(target, 'The native import saved a disposable character.');
		const folderBackupArgs = { delivery: 'folder', requestId: randomUUID() };
		assert.equal(await cdp.invoke('desktop_export_folder_status'), null);
		const backupGrant = await cdp.invoke('desktop_backup_folder_status');
		assert.equal(backupGrant.name, 'fixture-backups');
		assert.equal(backupGrant.ready, true);
		const backupDestination = join(f.root, 'fixture-backups');
		const folderBackup = data(await runTool(b, 'export_library_backup', folderBackupArgs));
		assert.equal(folderBackup.result, 'saved');
		assert.match(folderBackup.filename, /\.backup\.zip$/);
		const folderBackupBytes = await readFile(join(backupDestination, folderBackup.filename));
		assert.equal(folderBackupBytes.length, folderBackup.sizeBytes);
		assert.equal(createHash('sha256').update(folderBackupBytes).digest('hex'), folderBackup.sha256);
		const backupInput = { fileName: 'mcp-library.backup.zip' };
		const { saved: backup } = await saveToOpfs('export_library_backup', backupInput.fileName);
		const backupBytes = Buffer.from(await cdp.evaluate(`new Promise((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => resolve(reader.result.split(',')[1]);
			reader.onerror = () => reject(reader.error);
			window.__desktopTestSavedFile.getFile().then((file) => reader.readAsDataURL(file)).catch(reject);
		})`), 'base64');
		assert.equal(backup.sizeBytes, backupBytes.length);
		const archiveSha256 = createHash('sha256').update(backupBytes).digest('hex');
		await writeFile(join(nativeFolderPath, backupInput.fileName), backupBytes);
		const previewMissingCharacter = async (targetId) => {
			const trashed = data(await runTool(b, 'trash_character', { characterId: targetId }));
			assert.equal(trashed.movedToTrash, true);
			const library = await listLibrary();
			assert(!library.characters.some(({ id }) => id === targetId));
			const preview = data(await runTool(b, 'preview_library_backup', backupInput));
			assert.equal(preview.archiveSha256, archiveSha256);
			assert(preview.entries.some(({ id, action }) => id === targetId && action === 'add'));
			assert.equal(
				await cdp.evaluate('!!document.querySelector(\'dialog[open] input[type="file"]\')'),
				false,
				'Named preview completes without opening the backup picker.'
			);
			assert.deepEqual(await listLibrary(), library, 'Preview leaves the open character and library intact.');
			return { planId: preview.planId, library };
		};
		const reviewed = await previewMissingCharacter(targetId);
		const replay = data(await runTool(b, 'export_library_backup', folderBackupArgs));
		assert.deepEqual(replay, { ...folderBackup, replayed: true });
		assert.deepEqual(await readdir(backupDestination), [folderBackup.filename]);
		const backupPath = join(nativeFolderPath, backupInput.fileName);
		await writeFile(backupPath, 'This replacement is not the reviewed ZIP.');
		const restored = data(await runTool(b, 'restore_library_backup', { planId: reviewed.planId }));
		await writeFile(backupPath, backupBytes);
		assert.equal(restored.addedCount, 1);
		assert.deepEqual(restored.added, [{ from: targetId, id: targetId }]);
		const afterRestore = await listLibrary();
		assert.equal(afterRestore.characters.find(({ id }) => id === targetId)?.name, target.name);
		assert.deepEqual({
			...afterRestore, characters: afterRestore.characters.filter(({ id }) => id !== targetId)
		}, reviewed.library, 'Restore preserves the open character and all existing character rows.');
		const revoked = await previewMissingCharacter(importedId);
		await rename(nativeFolderPath, movedFolderPath);
		await cdp.invoke('desktop_show', { settings: true });
		const backupFolder = folderSettings('Backup folder');
		await until('the approved Backup folder in Settings', () => cdp.evaluate(
			`Boolean((${backupFolder})?.querySelector('bdi'))`
		));
		await cdp.evaluate(`[...(${backupFolder}).querySelectorAll('button')]
			.find((button) => button.textContent.trim() === 'Remove access').click()`);
		await until('Backup folder revoked', async () => (await cdp.invoke('desktop_backup_folder_status')) === null);
		errorMatching(await runTool(b, 'export_library_backup', folderBackupArgs), /choose a backup folder/i);
		assert.equal((await cdp.invoke('desktop_import_folder_status')).id, nativeFolder.id);
		await until('the expired native folder message', () => cdp.evaluate(`
			(${importFolder})?.querySelector('[role="status"]')?.textContent.includes('Choose it again')
		`));
		assert.equal(await cdp.evaluate(`[...(${importFolder}).querySelectorAll('button')]
			.some((button) => /reconnect/i.test(button.textContent))`), false);
		errorMatching(await runTool(b, 'inspect_local_character_zip', nativeInput), /Ask the user to choose the folder/i);
		await cdp.evaluate(`[...(${importFolder}).querySelectorAll('button')]
			.find((button) => button.textContent.trim() === 'Remove access').click()`);
		await until('native ZIP folder revoked', async () => (await cdp.invoke('desktop_import_folder_status')) === null);
		// Put the ZIP back at its original path so revocation alone blocks the pending write.
		await rename(movedFolderPath, nativeFolderPath);
		const refusedBackup = await runTool(b, 'restore_library_backup', { planId: revoked.planId });
		errorMatching(refusedBackup, /current approved folder/i);
		assert.equal(JSON.parse(refusedBackup.content[0].text).code, 'needs_user');
		assert.deepEqual(await listLibrary(), revoked.library, 'A revoked restore leaves the absent character unrestored.');
		errorMatching(await runTool(b, 'inspect_local_character_zip', nativeInput), /choose the folder/i);
		errorMatching(await runTool(b, 'create_character', referenceQuote), /choose the folder/i);
		await cdp.evaluate("document.querySelector('dialog.settings-sheet[open]')?.requestClose()");
	} finally {
		await cdp.evaluate('window.__restoreChromiumFolderPicker()');
	}
	t.diagnostic('Without a Chromium folder picker, MCP read a real native ZIP and respected grant removal.');
	t.diagnostic('MCP previewed the exported backup by name without a picker, restored one missing character, and refused a second restore after native grant removal.');
	const { saved: sharedPng, realPicker } = await saveToOpfs(
		'share_media', 'mcp-share-test.png', { characterId, format: 'png' }, 'desktop-save-share.png'
	);
	const sharedFile = await cdp.evaluate(`(async () => {
		const file = await window.__desktopTestSavedFile.getFile();
		return { size: file.size, magic: new DataView(await file.slice(0, 4).arrayBuffer()).getUint32(0) };
	})()`);
	assert.equal(sharedPng.sizeBytes, sharedFile.size);
	assert.equal(sharedFile.magic, 0x89504e47);
	t.diagnostic(`Share completed a real WebView2 file write after a test-selected destination. Native save picker exposed: ${realPicker}.`);
	const callRender = () => runTool(b, 'render_frames', renderArgs).then(
		(result) => ({ result }),
		(error) => ({ error })
	);
	const waitForRender = () => until('the in-flight MCP call at the PNG encoder', () => cdp.evaluate('window.__desktopTestRender.held'));
	await holdRender(cdp, dimensions);
	const interrupted = callRender();
	await waitForRender();
	cdp.close();
	await f.stopApp();
	await expectInterruption(interrupted);
	await f.waitForAppExit();

	const recovered = data(await runTool(b, 'list_characters'));
	assert(recovered.characters.some(({ id }) => id === characterId), 'The same host reconnects to the saved library.');
	png(await runTool(b, 'render_frames', renderArgs));
	t.diagnostic('An interrupted call failed clearly and the same session recovered.');

	cdp = await f.attach();
	const [paidOwner] = await f.appProcesses();
	assert(paidOwner, 'The recovered desktop fixture has a running GUI.');
	const windowVisible = () => f.studioWindow(paidOwner.ProcessId);
	const assertHidden = async () => assert.equal(await windowVisible(), false, 'The native Studio window must stay hidden.');
	const bodySize = 48;
	await cdp.mockPixelLab(assertHidden, bodySize);
	await cdp.evaluate("localStorage.setItem('pixellabApiKey', 'desktop-test-fixture-token')");
	await holdRender(cdp, dimensions);
	const reloading = callRender();
	await waitForRender();
	await cdp.send('Page.reload');
	await expectInterruption(reloading);
	await until('the mocked balance check', () => cdp.mocks.balance > 0);
	await until('Studio to recognize the mock account', async () => {
		const result = await runTool(b, 'pixeldoll_overview');
		return !result.isError && data(result).connection.connected;
	});
	t.diagnostic('Reloading the webview interrupted a held call and the same MCP session recovered.');
	const create = {
		name: 'Desktop test fixture',
		details: 'Short brown hair, brown eyes, round face',
		bodySize,
		directions: 'four',
		requestId: 'desktop-test-character',
		acceptWarnings: true
	};
	const quote = data(await runTool(b, 'create_character', { ...create, dryRun: true }));
	assert(quote.dryRun && quote.maxGenerations > 0);
	assert.equal(quote.modelGuidance.choice.id, 'v3');
	assert.match(quote.modelGuidance.approval, /budget/);
	assert.equal(data(await runTool(b, 'create_character', create)).status, 'quote_required');
	create.expectedQuote = quote.quote;
	const generations = Math.ceil(quote.maxGenerations);
	const lostClient = await f.connect('Isolated budget requester');
	const purpose = 'Close the fixture companion before approving';
	const visibleApproval = () => cdp.evaluate(`Array.from(document.querySelectorAll('dialog[open][role="alertdialog"]')).some((dialog) => dialog.textContent.includes(${JSON.stringify(purpose)}))`);
	assert.equal(data(await runTool(lostClient, 'request_budget', { generations, purpose })).answer, 'pending');
	await until('the lost client approval to appear', visibleApproval);
	assert(await cdp.evaluate(`[...document.querySelectorAll('dialog[open][role="alertdialog"]')].some(
		(dialog) => dialog.textContent.replace(/[\\u2068\\u2069]/g, '').includes('Requested by Isolated budget requester')
	)`));
	errorMatching(await runTool(b, 'request_budget', { generations, purpose: 'Competing fixture approval' }), /another spending approval/i);
	assert(await visibleApproval(), 'The competing request leaves the original approval open.');
	await f.killCompanion(lostClient);
	await until('the lost client approval to close', async () => !(await visibleApproval()));
	assert.equal(cdp.mocks.creates, 0);
	t.diagnostic('Abrupt companion exit revoked a pending approval without affecting the surviving session.');
	await answerBudget(b, cdp, { generations, purpose: 'Decline the fixture generation budget' }, false);
	errorMatching(await runTool(b, 'create_character', create), /request_budget/i);
	assert.equal(cdp.mocks.creates, 0);
	assert.deepEqual(cdp.mocks.unexpected, []);

	await answerBudget(b, cdp, { generations, purpose: 'Approve the fixture generation budget' }, true);
	cdp.mocks.createMode = 'ambiguous';
	const started = data(await runTool(b, 'create_character', create));
	assert.equal(started.started, true);
	assert(started.activityId);
	const activityArgs = { ids: [started.activityId] };
	await until('the ambiguous mock submission to settle', async () => {
		const activity = data(await runTool(b, 'get_activity', activityArgs));
		return activity.queue.some(({ state }) => state === 'lost') && activity.matched[0].mayHaveUnknownCharge;
	});
	const replay = data(await runTool(b, 'create_character', create));
	assert.equal(replay.activityId, started.activityId);
	assert.equal(replay.repeated, true);
	assert.equal(replay.mayHaveUnknownCharge, true);
	assert.equal(cdp.mocks.creates, 1, 'The ambiguous submission and explicit replay share one POST.');
	assert.deepEqual(cdp.mocks.unexpected, [], 'Only declared mock routes were requested.');
	t.diagnostic('Denied and accepted budgets and an ambiguous receipt passed without a duplicate POST.');

	const stoppedMove = { activityId: `paid:${randomUUID()}`, characterId };
	await cdp.evaluate(`new Promise((resolve, reject) => {
		const opened = indexedDB.open('pixeldoll');
		opened.onerror = () => reject(opened.error);
		opened.onsuccess = () => {
			const db = opened.result;
			const tx = db.transaction('projects', 'readwrite');
			const projects = tx.objectStore('projects');
			const receiptKey = 'studio-paid-receipts';
			const receipts = projects.get(receiptKey);
			const quoteProject = projects.get(${JSON.stringify(characterId)});
			tx.onabort = () => { db.close(); reject(tx.error ?? new Error('Could not stage stopped Move')); };
			tx.oncomplete = () => { db.close(); resolve(true); };
			quoteProject.onsuccess = () => {
				const project = quoteProject.result;
				const hat = project?.manifest.items.find(({ id }) => id === ${JSON.stringify(wizardHat.id)});
				const reference = hat?.layers[0].cells?.default?.south?.[0];
				if (!reference) { tx.abort(); return; }
				// A retained Standing design makes the hat eligible for a quote on the missing Move.
				Object.assign(hat, { standing: 'default', route: 'ea2-anchor', key: 'green', dressed: { south: reference } });
				projects.put(project, project.id);
			};
			receipts.onsuccess = () => {
				const rows = receipts.result;
				const ownReceipt = Object.values(rows).find(({ activityId }) =>
					activityId === ${JSON.stringify(started.activityId)}
				);
				if (!ownReceipt) { tx.abort(); return; }
				const target = ${JSON.stringify(stoppedMove)};
				projects.put({
					...rows,
					[target.activityId]: {
						...target, owner: ownReceipt.owner, fingerprint: target.activityId,
						kind: 'move', moveId: 'walk', name: 'Stopped Move fixture',
						startedAt: new Date().toISOString(), started: true, outcome: 'unknown',
						mayHaveUnknownCharge: true, price: {}
					}
				}, receiptKey);
				projects.put({
					id: 'studio-move', projectId: target.characterId, status: 'failed',
					spec: { id: 'walk', action: 'walk', frames: 4, seed: 41, items: [], activityScope: target.activityId },
					error: 'Stopped Move fixture'
				}, 'studio-move');
			};
		};
	})`);
	await cdp.send('Page.reload');
	await until('the stopped Move to load', async () => {
		const result = await runTool(b, 'get_activity', {});
		return !result.isError && data(result).move?.activityId === stoppedMove.activityId;
	});
	const providerCalls = cdp.mocks.successCalls.length + cdp.mocks.unexpected.length;
	const noCachedBody = data(await runTool(b, 'review_stopped_move', stoppedMove));
	assert.equal(noCachedBody.cachedBody, null);
	assert.equal(noCachedBody.mayHaveUnknownCharge, true);
	errorMatching(await runTool(b, 'keep_stopped_move', { ...stoppedMove, reviewId: 'a'.repeat(64) }),
		/frames or their quality checks changed/i);
	assert.equal(cdp.mocks.creates, 1, 'Reviewing a stopped Move does not submit another provider request.');
	assert.equal(cdp.mocks.successCalls.length + cdp.mocks.unexpected.length, providerCalls);
	assert.deepEqual(data(await runTool(b, 'dismiss_stopped_move', stoppedMove)), { ...stoppedMove, dismissed: true });
	assert.deepEqual(data(await runTool(b, 'dismiss_stopped_move', stoppedMove)), {
		...stoppedMove, dismissed: true, repeated: true
	});
	const afterDismissal = data(await runTool(b, 'get_activity', { ids: [stoppedMove.activityId] }));
	assert.equal(afterDismissal.move, null);
	assert.equal(afterDismissal.matched[0].mayHaveUnknownCharge, true);
	assert.equal(await cdp.evaluate(`new Promise((resolve, reject) => {
		const opened = indexedDB.open('pixeldoll');
		opened.onerror = () => reject(opened.error);
		opened.onsuccess = () => {
			const db = opened.result;
			const tx = db.transaction('projects');
			const record = tx.objectStore('projects').getKey('studio-move');
			record.onerror = () => reject(record.error);
			tx.onabort = () => { db.close(); reject(tx.error ?? new Error('Could not check stopped Move storage')); };
			tx.oncomplete = () => { db.close(); resolve(record.result === undefined); };
		};
	})`), true, 'The stopped Move was removed from IndexedDB.');
	assert.equal(cdp.mocks.creates, 1);
	assert.deepEqual(cdp.mocks.unexpected, []);
	t.diagnostic('MCP dismissed a reloaded stopped Move and recovered its dismissal without sending another provider request.');
	const equipmentArgs = { characterId, itemId: wizardHat.id, moveId: 'cross-punch' };
	const beforeEquipmentQuote = cdp.mocks.successCalls.length + cdp.mocks.unexpected.length;
	const equipmentQuote = data(await runTool(b, 'pose_equipment', { ...equipmentArgs, dryRun: true }));
	assert.match(equipmentQuote.quote, /^[0-9a-f]{64}$/);
	assert.equal(equipmentQuote.dryRun, true);
	assert.equal(equipmentQuote.started, false);
	assert.deepEqual(equipmentQuote.directions, ['south']);
	assert.deepEqual(equipmentQuote.methods, ['anchor']);
	assert.deepEqual(equipmentQuote.modelGuidance.routes.map(({ model }) => model), ['Pro']);
	assert(equipmentQuote.generations > 0);
	assert.equal(equipmentQuote.maxGenerations, equipmentQuote.generations);
	assert(Array.isArray(equipmentQuote.warnings));
	if (equipmentQuote.warnings.length)
		t.diagnostic(`Equipment quote pose warnings: ${equipmentQuote.warnings.join('; ')}`);
	const staleEquipment = data(await runTool(b, 'pose_equipment', {
		...equipmentArgs, requestId: randomUUID(), expectedQuote: '0'.repeat(64)
	}));
	assert.equal(staleEquipment.status, 'quote_changed');
	assert.equal(staleEquipment.quote, equipmentQuote.quote);
	assert.equal(cdp.mocks.successCalls.length + cdp.mocks.unexpected.length, beforeEquipmentQuote);
	t.diagnostic('MCP quoted missing equipment coverage and refused a mismatched quote without a provider request.');

	const success = { ...create, name: 'Hidden test character', requestId: crypto.randomUUID() };
	success.expectedQuote = data(await runTool(b, 'create_character', { ...success, dryRun: true })).quote;
	await answerBudget(b, cdp, { generations, purpose: 'Approve the hidden fixture generation' }, true);
	await until('the native budget approval window to be visible', windowVisible);
	assert.equal(await f.studioWindow(paidOwner.ProcessId, true), true, 'Close the visible Studio window.');
	await until('the native Studio window to hide', async () => !(await windowVisible()));
	await cdp.prepareCharacterImages(bodySize);
	cdp.mocks.createMode = 'success';
	const firstPoll = Promise.withResolvers();
	cdp.mocks.continueFirstPoll = firstPoll.promise;
	let hidden;
	let observer;
	try {
		hidden = data(await runTool(b, 'create_character', success));
		assert.equal(hidden.started, true);
		assert(hidden.activityId);
		await until('the submitted job to reach its first poll', () => cdp.mocks.polls === 1);
		await f.killCompanion(b);
		observer = await f.connect();
	} finally {
		firstPoll.resolve();
	}
	const completed = await until('the hidden character generation to complete', async () => {
		assert.deepEqual(cdp.mocks.unexpected, [], 'Only declared mock routes were requested.');
		const activity = data(await runTool(observer, 'get_activity', { ids: [hidden.activityId], waitSeconds: 2 }));
		const receipt = activity.matched[0];
		assert(!['failed', 'canceled', 'stopped', 'unknown'].includes(receipt.outcome), JSON.stringify(activity));
		return receipt.outcome === 'created' && receipt;
	}, 55_000);
	assert.equal(completed.reportedGenerations, 3);
	assert.equal(completed.mayHaveUnknownCharge, false);
	const saved = data(await runTool(observer, 'list_characters')).characters.find(({ id }) => id === completed.characterId);
	assert.equal(saved?.name, success.name);
	const hiddenReplay = data(await runTool(observer, 'create_character', success));
	assert.equal(hiddenReplay.activityId, hidden.activityId);
	assert.equal(hiddenReplay.repeated, true);
	assert.equal(hiddenReplay.outcome, 'created');
	await assertHidden();
	assert.equal(cdp.mocks.creates, 2, 'Each approved generation submitted exactly once.');
	const calls = cdp.mocks.successCalls;
	assert.deepEqual(calls.slice(0, processingPolls + 2), [
		`POST ${characterUrl}`,
		...Array(processingPolls + 1).fill(`GET ${jobUrl}`)
	]);
	assert.deepEqual(calls.slice(processingPolls + 2).sort(),
		Object.values(storageUrls).map((url) => `GET ${url}`).sort());
	assert.deepEqual(cdp.mocks.unexpected, [], 'Only declared mock routes were requested.');
	t.diagnostic('Closing the Studio window kept MCP available. After the submitting companion exited, hidden Studio saved the character and another session recovered its receipt.');

	const spendingStatus = () => cdp.invoke('desktop_spending', { action: { kind: 'status' } });
	const toggleAutoApproval = async (dialog) => {
		await until('the automatic approval checkbox', () => cdp.evaluate(`(() => {
			const checkbox = (${dialog})?.querySelector('input[type="checkbox"]');
			if (!checkbox || checkbox.checked) return false;
			checkbox.click();
			return true;
		})()`));
	};
	await answerBudget(observer, cdp, { generations: 1, purpose: 'Cancel automatic approval opt-in' }, false, toggleAutoApproval);
	assert.equal((await spendingStatus()).enabled, false, 'Canceling leaves automatic approval off.');

	await answerBudget(observer, cdp, { generations: 1, purpose: 'Save automatic approval opt-in' }, true, async (dialog) => {
		await toggleAutoApproval(dialog);
		const input = `(${dialog}).querySelector('input[inputmode="decimal"]')`;
		const button = `(${dialog}).querySelector('button[data-variant="primary"]')`;
		const setLimit = (value) => cdp.evaluate(`(() => {
			const input = ${input};
			input.value = ${JSON.stringify(value)};
			input.dispatchEvent(new Event('input', { bubbles: true }));
		})()`);
		assert.equal(await cdp.evaluate(`${input}.value`), '100');
		const pricedLabel = await cdp.evaluate(`${button}.textContent.trim()`);
		assert.equal(pricedLabel, 'Approve 1 gen');
		await setLimit('');
		assert.equal(await cdp.evaluate(`${button}.disabled`), true, 'Blank is invalid.');
		assert.equal(await cdp.evaluate(`${button}.textContent.trim()`), pricedLabel);
		await setLimit('0');
		assert.equal(await cdp.evaluate(`${button}.disabled`), false);
		assert.match(await cdp.evaluate(`(${dialog}).textContent`), /No daily limit/);
		await setLimit('100');
		assert.equal(await cdp.evaluate(`${button}.textContent.trim()`), pricedLabel);
	});

	const beforePolicyReload = (await cdp.invoke('desktop_build')).rendererGeneration;
	await cdp.send('Page.reload');
	await until('the reloaded Studio and mock account', async () => {
		try {
			const current = await cdp.invoke('desktop_build');
			if (current.rendererGeneration === beforePolicyReload) return false;
		} catch (error) {
			if (/TAURI_INTERNALS|Cannot find context|Execution context was destroyed/i.test(error.message)) return false;
			throw error;
		}
		const result = await runTool(observer, 'pixeldoll_overview');
		return !result.isError && data(result).connection.connected;
	});
	const { enabled, limit } = await spendingStatus();
	assert.deepEqual({ enabled, limit }, { enabled: true, limit: 100 });

	const contender = await f.connect('Second automatic budget requester');
	const competingBudgets = [observer, contender].map((client, index) => ({
		client, budget: { generations: 60, purpose: `Competing automatic budget ${index + 1}` }
	}));
	const decisions = await Promise.all(competingBudgets.map(async ({ client, budget }) => ({
		client, budget, request: data(await runTool(client, 'request_budget', budget))
	})));
	assert.deepEqual(decisions.map(({ request }) => request.answer).sort(), ['allowed', 'pending']);
	const admitted = decisions.find(({ request }) => request.answer === 'allowed');
	assert.equal(admitted.request.budget.remaining, 60);
	assert.equal(await cdp.evaluate(`Boolean(${budgetDialog(admitted.budget.purpose)})`), false);
	const blocked = decisions.find(({ request }) => request.answer === 'pending');
	await resolveBudget(blocked.client, cdp, blocked.budget.purpose, blocked.request, false);
	assert.equal(cdp.mocks.creates, 2, 'Budget admission alone did not submit a generation.');
	assert.deepEqual(cdp.mocks.unexpected, []);
	t.diagnostic('The saved policy survived reload and two MCP clients could not reserve more than the shared limit.');

	data(await runTool(observer, 'open_character', { characterId }));
	const capture = data(await runTool(observer, 'capture_state', {
		characterId, sourceClipId: renderArgs.move, frame: 0, name: 'Fixture starting pose'
	}));
	assert.equal(capture.saved, true);
	assert.equal(capture.stateId, 'fixture-starting-pose');
	const moveFromState = {
		characterId, prompt: 'Leap forward', model: 'v3',
		startFrom: { clip: capture.stateId, cell: 0 }, acceptWarnings: true
	};
	const moveQuote = data(await runTool(observer, 'add_move', { ...moveFromState, dryRun: true }));
	assert.equal(moveQuote.modelGuidance.choice.id, moveQuote.model);
	assert(moveQuote.modelGuidance.options.some(({ id, frameCounts }) => id === moveQuote.model && frameCounts.includes(moveQuote.frames)));
	assert.equal(moveQuote.started, false);
	assert.deepEqual(moveQuote.startFrom, moveFromState.startFrom);
	assert.match(moveQuote.quote, /^[a-f0-9]{64}$/);
	assert.equal(data(await runTool(observer, 'add_move', {
		...moveFromState, expectedQuote: '0'.repeat(64)
	})).status, 'quote_changed');
	assert.equal(cdp.mocks.creates, 2);
	assert.deepEqual(cdp.mocks.unexpected, [], 'State capture and Move quoting sent no provider requests.');
	t.diagnostic('MCP captured a saved frame, quoted a Move from it, and refused a mismatched quote.');

	const setupArgs = { characterId, standingClipId: 'default', appearance: 'An armored adventurer' };
	const setupQuote = data(await runTool(observer, 'setup_character_rig', { ...setupArgs, dryRun: true }));
	assert.equal(setupQuote.started, false);
	assert.equal(setupQuote.standingClipId, 'default');
	assert(setupQuote.maxGenerations > 0);
	assert.match(setupQuote.quote, /^[a-f0-9]{64}$/);
	assert.deepEqual(
		setupQuote.modelGuidance.routes.map(({ model }) => model),
		setupQuote.reconnect || !setupQuote.framesForMeasurement ? ['V3'] : ['V3', 'Estimate Skeleton']
	);
	assert.equal(data(await runTool(observer, 'setup_character_rig', {
		...setupArgs, requestId: randomUUID(), expectedQuote: '0'.repeat(64)
	})).status, 'quote_changed');
	assert.deepEqual(cdp.mocks.unexpected, [], 'Rig setup quoting sent no provider requests.');
	t.diagnostic('MCP quoted rig setup and refused a mismatched quote before provider work.');

	const stateFrames = { ...renderArgs, characterId, move: capture.stateId };
	const statePng = async () => {
		const result = await runTool(observer, 'render_frames', stateFrames);
		data(result);
		const png = result.content.find(({ type }) => type === 'image');
		assert(png, 'The State renders as an image.');
		return png.data;
	};
	const savedStatePng = await statePng();
	errorMatching(await runTool(observer, 'trash_clip', { characterId, clipId: 'default' }), /standing views/i);
	const trashedState = data(await runTool(observer, 'trash_clip', { characterId, clipId: capture.stateId }));
	assert.equal(trashedState.clipId, capture.stateId);
	assert.equal(trashedState.movedToTrash, true);
	const withoutState = data(await runTool(observer, 'inspect_character', { characterId }));
	assert(!withoutState.moves.some(({ id }) => id === capture.stateId));
	const restoredState = data(await runTool(observer, 'restore_asset_from_trash', {
		characterId, trashId: trashedState.trashId
	}));
	assert.equal(restoredState.clipId, capture.stateId);
	const recoveredState = data(await runTool(observer, 'inspect_character', { characterId }));
	assert(recoveredState.moves.some(({ id, kind }) => id === capture.stateId && kind === 'state'));
	assert.equal(await statePng(), savedStatePng, 'Restoring the State recovers its artwork.');
	t.diagnostic('MCP protected Standing and recovered a trashed State by its recovery ID.');

	const play = { characterId, role: 'idle' };
	const chosen = data(await runTool(observer, 'set_play_role', { ...play, clipId: capture.stateId }));
	assert.equal(chosen.saved, true);
	assert.equal(chosen.candidates[0].clip, capture.stateId);
	assert(chosen.candidates[0].directions.length > 0);
	const savedRole = data(await runTool(observer, 'inspect_character', { characterId }));
	assert.equal(savedRole.playRoles.find(({ role }) => role === play.role)?.clipId, capture.stateId);
	const automatic = data(await runTool(observer, 'set_play_role', { ...play, clipId: '' }));
	assert.equal(automatic.saved, true);
	assert.equal(automatic.clipId, null);
	t.diagnostic('MCP saved a Play role using a captured State and restored Automatic.');

	const trashed = data(await runTool(observer, 'trash_character', { characterId }));
	assert.equal(trashed.movedToTrash, true);
	assert.equal(trashed.characterId, characterId);
	assert(!data(await runTool(observer, 'list_characters')).characters.some(({ id }) => id === characterId));
	const trash = data(await runTool(observer, 'list_trash'));
	assert(trash.entries.some(({ id, projectId }) => id === trashed.trashId && projectId === characterId));
	const recoveredCharacter = data(await runTool(observer, 'restore_character_from_trash', { trashId: trashed.trashId }));
	assert.equal(recoveredCharacter.characterId, characterId);
	assert.equal(recoveredCharacter.copied, false);
	const recoveredLook = data(await runTool(observer, 'inspect_character', { characterId }));
	assert(recoveredLook.moves.some(({ id }) => id === capture.stateId));
	assert.equal(cdp.mocks.creates, 2);
	assert.deepEqual(cdp.mocks.unexpected, []);
	t.diagnostic('MCP moved a disposable character to Trash and restored its ID and saved State.');

	await cdp.invoke('desktop_show');
	await cdp.evaluate(`localStorage.setItem('pixeldoll.tips', '["customize","new-character"]')`);
	const reloadCharactersForTip = async () => {
		const previous = (await cdp.invoke('desktop_build')).rendererGeneration;
		await cdp.send('Page.reload');
		await until('Characters after reloading Studio', async () => {
			try {
				if ((await cdp.invoke('desktop_build')).rendererGeneration === previous) return false;
				return cdp.evaluate(`(() => {
					document.querySelector('[data-trail="toolbar.characters"]')?.click();
					return !!document.querySelector('.customize-action');
				})()`);
			} catch (error) {
				if (/TAURI_INTERNALS|Cannot find context|Execution context was destroyed/i.test(error.message)) return false;
				throw error;
			}
		});
	};
	await reloadCharactersForTip();
	assert.equal(await cdp.invoke('desktop_enabled'), true);
	assert.equal(await cdp.evaluate(`Boolean(document.querySelector('[data-tip="ai-apps"]'))`), false);
	await cdp.invoke('desktop_set_enabled', { enabled: false });
	const tipVisible = () => cdp.evaluate(`Boolean(document.querySelector('[data-tip="ai-apps"]'))`);
	await until('the AI apps tip while Desktop access is off', tipVisible);
	await cdp.invoke('desktop_set_enabled', { enabled: true });
	await until('the AI apps tip to disappear when access is enabled', async () => !(await tipVisible()));
	await cdp.invoke('desktop_set_enabled', { enabled: false });
	await reloadCharactersForTip();
	await until('the AI apps tip after access is turned off', () => cdp.evaluate(`(() => {
		const action = [...document.querySelectorAll('[data-tip="ai-apps"] button')]
			.find((button) => button.textContent.trim() === 'Open AI apps');
		if (!action) return false;
		action.click();
		return true;
	})()`));
	await until('the tip opens AI apps settings', () =>
		cdp.evaluate(`Boolean(document.querySelector('.settings-panel[aria-label="AI apps"]'))`)
	);
	assert.equal(await cdp.invoke('desktop_enabled'), false, 'The tip never grants access.');
	t.diagnostic('A saved character exposed AI apps discovery only while Desktop access was off.');
});
