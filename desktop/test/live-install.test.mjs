// Installs the production Windows package on a clean GitHub-hosted runner and drives it against https://pixeldoll.app/.
// It uses the real identifier, profile and state directory, a machine WebView2 policy and Windows Firewall rules, so it
// refuses to run anywhere else. Every call is free: no PixelLab key is ever connected.
// With PIXELDOLL_DESKTOP_LIVE_PREVIOUS it installs that published package first and updates it with the new one the
// way the updater does, so the same run shows that an update keeps AI access and the library. It then runs setup again
// over the installed copy (closed, then open), uninstalls silently, installs once more and uninstalls through the window
// with Delete app data ticked.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { basename, dirname, isAbsolute, join } from 'node:path';
import test from 'node:test';
import { Cdp, ModernClient, exec, until } from './fixture.mjs';

const SITE = 'https://pixeldoll.app/';
const installer = process.env.PIXELDOLL_DESKTOP_LIVE_INSTALLER;
const logs = process.env.PIXELDOLL_DESKTOP_LIVE_LOGS;
const previous = process.env.PIXELDOLL_DESKTOP_LIVE_PREVIOUS;
const expectedSha256 = process.env.PIXELDOLL_DESKTOP_LIVE_SHA256;
const fromRelease = process.env.PIXELDOLL_DESKTOP_LIVE_ARTIFACT;
const hosted = process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted';
const local = process.env.LOCALAPPDATA ?? '';
const installDirectory = join(local, 'PixelDoll');
const stateDirectory = join(local, 'PixelDoll MCP');
const identifier = 'dev.shilogic.pixeldoll';
/** The app ID of version 1.0.0, whose library an update moves (src-tauri/src/data_dirs.rs). */
const formerIdentifier = 'app.pixeldoll.desktop';
const appData = join(local, identifier);
const formerAppData = join(local, formerIdentifier);
const gui = join(installDirectory, 'pixeldoll.exe');
const companion = join(installDirectory, 'pixeldoll-mcp.exe');
const uninstaller = join(installDirectory, 'uninstall.exe');
const startMenu = join(process.env.APPDATA ?? '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'PixelDoll.lnk');
const desktopShortcut = join(process.env.USERPROFILE ?? '', 'Desktop', 'PixelDoll.lnk');
const uninstallKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\PixelDoll';
const installKey = 'HKCU\\Software\\Shilo\\PixelDoll';
const linkKey = 'HKCU\\Software\\Classes\\pixeldoll';
const policyKey = 'HKLM\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments';
const firewallRule = 'PixelDoll live check block';
const callTimeout = 60_000;

const exists = (path) => stat(path).then(() => true, (error) => {
	if (error.code === 'ENOENT') return false;
	throw error;
});
const powershell = (command, timeout = 60_000) => exec(
	'powershell.exe',
	['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); ${command}`],
	{ windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024 }
).then(({ stdout }) => stdout.trim());

/** The app ID a shortcut carries. */
const shortcutAppId = (path) => powershell(
	`(New-Object -ComObject Shell.Application).Namespace('${dirname(path)}').ParseName('${basename(path)}').ExtendedProperty('System.AppUserModel.ID')`
);

/** The values of a registry key by name (the default value as ''), or undefined when the key is absent. */
async function registry(key) {
	let stdout;
	try {
		({ stdout } = await exec('reg.exe', ['query', key], { windowsHide: true, timeout: 15_000 }));
	} catch (error) {
		if (error.code === 1) return undefined;
		throw error;
	}
	const values = {};
	for (const line of stdout.split(/\r?\n/)) {
		const match = /^ {4}(.*?) {4}(REG_\w+) {4}(.*)$/.exec(line);
		if (match) values[match[1] === '(Default)' ? '' : match[1]] = match[3];
	}
	return values;
}

/** The app's own processes: the shell, the companion and the WebView2 processes that use the app's profile. */
async function appProcesses() {
	const list = () => powershell(
		"ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process -Filter \"Name = 'pixeldoll.exe' OR Name = 'pixeldoll-mcp.exe' OR Name = 'msedgewebview2.exe'\" | Select-Object ProcessId,Name,ExecutablePath,CommandLine)",
		30_000
	);
	const stdout = await list().catch((error) => {
		if (!error.killed) throw error;
		return list();
	});
	return JSON.parse(stdout || '[]').filter((entry) =>
		entry.Name.toLowerCase() !== 'msedgewebview2.exe' || [appData, formerAppData].some((folder) => entry.CommandLine?.includes(`${folder}\\`))
	);
}

async function freePort() {
	const server = createServer();
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	const { port } = server.address();
	server.close();
	await once(server, 'close');
	return port;
}

/** A JSON-RPC client over the installed companion's stdio, on a protocol with an initialize handshake. */
async function connect(t, name, { args = [], protocolVersion = '2025-06-18' } = {}) {
	const child = spawn(companion, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
	await once(child, 'spawn');
	const messages = [];
	let buffer = '';
	let stderr = '';
	let nextId = 0;
	child.stdout.setEncoding('utf8');
	child.stdout.on('data', (chunk) => {
		buffer += chunk;
		for (let end; (end = buffer.indexOf('\n')) >= 0; ) {
			const line = buffer.slice(0, end).trim();
			buffer = buffer.slice(end + 1);
			if (line) messages.push(JSON.parse(line));
		}
	});
	child.stderr.setEncoding('utf8');
	child.stderr.on('data', (chunk) => (stderr += chunk));
	const close = async () => {
		if (child.exitCode !== null || child.signalCode !== null) return;
		const exited = once(child, 'exit');
		child.stdin.end();
		const timer = setTimeout(() => child.kill(), 5000);
		await exited;
		clearTimeout(timer);
	};
	t.after(close);
	/** The whole JSON-RPC reply, `result` or `error`. */
	const request = async (method, params = {}, timeout = callTimeout) => {
		const id = ++nextId;
		child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
		return until(`${name}: ${method}`, () => {
			if (child.exitCode !== null) throw new Error(`${name}: the companion exited. ${stderr.trim()}`);
			return messages.find((message) => message.id === id && !message.method);
		}, timeout);
	};
	const initialized = await request('initialize', {
		protocolVersion, capabilities: {}, clientInfo: { name, version: '1.0.0' }
	});
	assert(initialized.result, JSON.stringify(initialized));
	child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
	/** Every tool of the list, across its pages. */
	const tools = async () => {
		const listed = [];
		for (let cursor; ; ) {
			const reply = await request('tools/list', cursor ? { cursor } : {});
			assert(reply.result, `${name}: tools/list ${JSON.stringify(reply.error)}`);
			listed.push(...reply.result.tools);
			cursor = reply.result.nextCursor;
			if (!cursor) return listed;
		}
	};
	/** A tool call's result. A JSON-RPC error fails; a tool error is returned for the caller to read. */
	const call = async (tool, args = {}) => {
		const reply = await request('tools/call', { name: tool, arguments: args });
		assert(reply.result, `${name}: ${tool} ${JSON.stringify(reply.error)}`);
		return reply.result;
	};
	return { initialize: initialized.result, request, tools, call, close };
}

/** The JSON a tool returned as its first text block. */
function data(result, label) {
	const text = result.content?.find((block) => block.type === 'text')?.text;
	assert(!result.isError, `${label}: ${text}`);
	assert(text, `${label} returned no text.`);
	return JSON.parse(text);
}

/** The PNG a tool returned, checked by its signature. */
function png(result, label) {
	assert(!result.isError, `${label}: ${JSON.stringify(result.content).slice(0, 400)}`);
	const image = result.content?.find((block) => block.type === 'image');
	assert(image, `${label} returned no image.`);
	assert.equal(image.mimeType, 'image/png');
	const bytes = Buffer.from(image.data, 'base64');
	assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], `${label} is not a PNG.`);
	return bytes;
}

const names = (tools) => tools.map(({ name }) => name).sort();
const versionOf = (file) => /^PixelDoll_(\d+\.\d+\.\d+)_x64-setup\.exe$/.exec(basename(file))?.[1];
const productVersion = (file) => powershell(`(Get-Item -LiteralPath '${file}').VersionInfo.ProductVersion`);
/** Whether version `a` is lower than version `b`. */
const lower = (a, b) => a.localeCompare(b, 'en', { numeric: true }) < 0;

test('the production Windows package installs, serves MCP from the live site, survives offline and uninstalls', {
	// Only a run outside GitHub Actions skips. A release waits on this check, and a skip would read to it as a pass.
	skip: process.env.GITHUB_ACTIONS === 'true' ? false : 'Runs only on a GitHub-hosted Windows runner.',
	timeout: 1_800_000
}, async (t) => {
	assert(process.platform === 'win32' && hosted, 'This check changes the machine: it needs a GitHub-hosted Windows runner.');
	assert(installer, 'PIXELDOLL_DESKTOP_LIVE_INSTALLER is not set.');
	assert(!fromRelease || /^[0-9a-f]{64}$/i.test(expectedSha256 ?? ''), 'A release must name the SHA-256 of its package.');
	assert(isAbsolute(installer) && isAbsolute(logs ?? '') && isAbsolute(local));
	const newVersion = versionOf(installer);
	assert(newVersion, `Unexpected installer name ${basename(installer)}.`);
	// The package installed first, and the version that is installed at each point of the run.
	const first = previous || installer;
	let version = versionOf(first);
	assert(isAbsolute(first) && version, `Unexpected published package ${first}.`);
	assert(!previous || lower(version, newVersion), `${version} cannot update to ${newVersion}.`);
	await mkdir(logs, { recursive: true });
	const report = { installer: basename(installer), version: newVersion, updatesFrom: previous ? version : null, steps: {} };
	const note = (step, facts) => {
		report.steps[step] = { ...report.steps[step], ...facts };
		t.diagnostic(`${step}: ${JSON.stringify(facts)}`);
	};
	const saveReport = () => writeFile(join(logs, 'report.json'), JSON.stringify(report, null, '\t') + '\n');
	t.after(saveReport);
	const keep = async (file, name = basename(file)) => {
		if (await exists(file)) await copyFile(file, join(logs, name));
	};

	// Nothing is changed before the machine is known to be clean.
	for (const path of [installDirectory, stateDirectory, appData, formerAppData])
		assert.equal(await exists(path), false, `${path} exists: this is not a clean machine.`);
	for (const key of [uninstallKey, installKey, linkKey])
		assert.equal(await registry(key), undefined, `${key} exists: this is not a clean machine.`);
	assert.deepEqual(await appProcesses(), []);

	// A step that fails makes the ones that build on it meaningless, so they are skipped. Uninstall always runs.
	let broken;
	const step = (name, body, always = false) => t.test(name, async (t) => {
		if (broken && !always) return t.skip(`"${broken}" failed.`);
		try {
			await body(t);
		} catch (error) {
			broken ??= name;
			throw error;
		}
	});

	let cdp;
	const debugPort = await freePort();
	const stopApp = async () => {
		cdp?.close();
		cdp = undefined;
		for (const entry of await appProcesses()) {
			if (entry.Name.toLowerCase() !== 'pixeldoll.exe') continue;
			try {
				process.kill(entry.ProcessId);
			} catch (error) {
				if (error.code !== 'ESRCH') throw error;
			}
		}
		await until('PixelDoll and its WebView2 processes to exit', async () =>
			!(await appProcesses()).some((entry) => entry.Name.toLowerCase() !== 'pixeldoll-mcp.exe'), 60_000);
	};
	// Filtering the whole list finds nothing without an error when no rule is left.
	const unblock = () => powershell(
		`Get-NetFirewallRule | Where-Object DisplayName -eq '${firewallRule}' | Remove-NetFirewallRule`
	);
	t.after(async () => {
		await unblock().catch((error) => t.diagnostic(`Firewall cleanup: ${error.message}`));
		await exec('reg.exe', ['delete', policyKey, '/v', 'pixeldoll.exe', '/f'], { windowsHide: true }).catch(() => {});
		await keep(join(stateDirectory, 'last-error.log'));
		for (const entry of await appProcesses().catch(() => [])) {
			try {
				process.kill(entry.ProcessId);
			} catch {}
		}
	});

	/** Attaches to the Studio page of the running shell through the debugger the machine policy opens. */
	const attach = async () => {
		const endpoint = `http://127.0.0.1:${debugPort}/json/list`;
		let seen = 'no reply from the debug port';
		const page = await until('the Studio page on the live site', async () => {
			let response;
			try {
				response = await fetch(endpoint, { redirect: 'error', signal: AbortSignal.timeout(2000) });
			} catch (error) {
				seen = `no reply from the debug port (${error.cause?.code ?? error.name})`;
				return false;
			}
			const targets = await response.json();
			seen = `pages ${targets.map(({ type, url }) => `${type} ${url}`).join(', ')}`;
			return targets.find((entry) => entry.type === 'page' && entry.url.startsWith(SITE) && entry.webSocketDebuggerUrl);
		}, 90_000).catch((error) => {
			throw new Error(`${error.message} Last seen: ${seen}.`, { cause: error });
		});
		cdp?.close();
		cdp = new Cdp(page.webSocketDebuggerUrl);
		await cdp.ready;
		return cdp;
	};
	const mounted = 'Boolean(document.querySelector("#app")?.children.length && !document.querySelector("#startup-message"))';
	const studio = async () => {
		const page = await attach();
		await until('Studio to mount', () => page.evaluate(mounted).catch(() => false), 120_000);
		return page;
	};
	const screenshot = async (page, name) => {
		const { data: image } = await page.send('Page.captureScreenshot', { format: 'png' });
		await writeFile(join(logs, name), Buffer.from(image, 'base64'));
	};
	/** A request no cache can answer: its status online, or the failure when the site cannot be reached. */
	const probe = (page) => page.evaluate(
		`fetch(new URL('live-check-' + crypto.randomUUID() + '.txt', ${JSON.stringify(SITE)}), { cache: 'no-store' })
			.then((response) => ({ status: response.status }), (error) => ({ failed: String(error) }))`
	);

	await step('install', async () => {
		const bytes = await readFile(installer);
		const sha256 = createHash('sha256').update(bytes).digest('hex');
		note('install', { bytes: bytes.length, sha256 });
		// A release names the package it is about to publish, so this run can only vouch for those bytes.
		if (expectedSha256) assert.equal(sha256, expectedSha256.toLowerCase(), 'This is not the package the release named.');
		const setup = spawn(first, ['/S'], { stdio: 'ignore' });
		const [code] = await once(setup, 'exit');
		assert.equal(code, 0, 'The silent installer failed.');
		for (const file of [gui, companion, uninstaller, startMenu, desktopShortcut])
			assert(await exists(file), `${file} is missing after install.`);
		const files = (await readdir(installDirectory)).sort();
		const uninstall = await registry(uninstallKey);
		assert(uninstall, 'The uninstall entry is missing.');
		assert.equal(uninstall.DisplayName, 'PixelDoll');
		assert.equal(uninstall.DisplayVersion, version);
		assert.equal(uninstall.Publisher, 'Shilo');
		assert.equal(uninstall.InstallLocation, `"${installDirectory}"`);
		assert.equal(uninstall.UninstallString, `"${uninstaller}"`);
		assert.equal((await registry(installKey))?.[''], installDirectory);
		assert.equal((await registry(`${linkKey}\\shell\\open\\command`))?.[''], `"${gui}" "%1"`);
		assert.equal(await productVersion(gui), version);
		assert.deepEqual(await appProcesses(), [], 'A silent install starts nothing.');
		assert.equal(await exists(stateDirectory), false, 'Installing grants no AI access.');
		note('install', { files, uninstall, installed: version });
	});

	await step('AI access is off until the owner turns it on', async (t) => {
		const client = await connect(t, 'Live check before consent');
		assert.equal(client.initialize.serverInfo.version, version);
		assert.match(client.initialize.instructions, /pixeldoll_overview/);
		const listed = await client.request('tools/list');
		assert.match(listed.error?.message ?? '', /Turn on AI access in PixelDoll/, JSON.stringify(listed));
		const called = await client.call('pixeldoll_overview');
		assert.equal(called.isError, true);
		assert.match(JSON.stringify(called.content), /needs_user/);
		await client.close();
		assert.deepEqual(await appProcesses(), [], 'A companion without consent starts no Studio.');
		assert.equal(await exists(join(stateDirectory, 'enabled-v1')), false);
		note('consent', { serverInfo: client.initialize.serverInfo, fallbackInstructions: client.initialize.instructions });
	});

	let release;
	let fullTools;
	let webviewPath;
	await step('first launch loads the live site and the owner turns AI access on', async () => {
		// An elevated host ignores the per-user debugger overrides, so the runner sets the machine policy.
		await exec('reg.exe', [
			'add', policyKey, '/v', 'pixeldoll.exe', '/t', 'REG_SZ',
			'/d', `--remote-debugging-port=${debugPort} --remote-debugging-address=127.0.0.1`, '/f'
		], { windowsHide: true });
		const started = Date.now();
		spawn(gui, [], { stdio: 'ignore', detached: true }).unref();
		const page = await studio();
		note('first launch', { mountedMs: Date.now() - started });
		assert.equal(await page.evaluate('location.href'), SITE);
		const build = await page.invoke('desktop_build');
		assert.equal(build.testIsolation, false);
		// A published package that cannot check for updates would strand everyone who installs it on this version.
		// The package to update from was checked when it was released, or was built here without a key.
		if (fromRelease && !previous) assert.equal(build.nativeUpdater, true, 'The release package has no working updater.');
		assert.deepEqual([build.rendererAbiMin, build.rendererAbiMax], [1, 1]);
		release = await page.evaluate(`fetch('release.json', { cache: 'no-store' }).then((response) => response.json())`);
		const published = await (await fetch(new URL('release.json', SITE), { cache: 'no-store' })).json();
		assert.deepEqual(release, published, 'The shell shows the release the site publishes.');
		note('first launch', { build, release });
		await screenshot(page, 'studio-first-launch.png');

		assert.equal(await page.invoke('desktop_enabled'), false);
		await page.invoke('desktop_show', { settings: true });
		const toggle = 'document.querySelector("[data-setting=connect-ai-apps] input[role=switch]")';
		await until('the AI access switch', () => page.evaluate(`Boolean(${toggle} && !${toggle}.disabled)`), 30_000);
		const point = await page.evaluate(`(() => {
			const element = ${toggle};
			element.scrollIntoView({ block: 'center' });
			const box = element.getBoundingClientRect();
			return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
		})()`);
		// A real pointer press on the real switch: the same path as the owner's click.
		for (const type of ['mousePressed', 'mouseReleased'])
			await page.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
		await until('AI access to turn on', () => page.invoke('desktop_enabled'), 20_000);
		await screenshot(page, 'ai-apps-access-on.png');
		await page.evaluate("document.querySelector('dialog.settings-sheet[open]')?.requestClose()");
		const marker = await stat(join(stateDirectory, 'enabled-v1'));
		assert.equal(marker.size, 0);
		await until('the site to deliver its instructions', () => exists(join(stateDirectory, 'instructions.md')), 60_000);

		// Offline use needs the optional Desktop files, which the worker fetches after the first load.
		const worker = await (await fetch(new URL('sw.js', SITE), { cache: 'no-store' })).text();
		const inventory = (name) => JSON.parse(new RegExp(`^const ${name} = (.*);$`, 'm').exec(worker)?.[1] ?? 'null');
		assert.equal(inventory('RELEASE')?.build, release.build, 'The site deployed during the check. Run it again.');
		const desktopFiles = inventory('DESKTOP_FILES');
		assert(Array.isArray(desktopFiles) && desktopFiles.length);
		const cached = `caches.open(${JSON.stringify(`pixeldoll-static:${SITE}:${release.build}`)}).then(async (cache) =>
			(await Promise.all(${JSON.stringify(desktopFiles.map(({ path }) => path))}.map((path) => cache.match(path)))).filter(Boolean).length)`;
		const warm = Date.now();
		await until('the Desktop files to be cached for offline use', async () =>
			await page.evaluate(cached) === desktopFiles.length, 180_000);
		note('first launch', { desktopFiles: desktopFiles.length, cacheWarmMs: Date.now() - warm, probe: await probe(page) });
		webviewPath = (await appProcesses()).find((entry) => entry.Name.toLowerCase() === 'msedgewebview2.exe')?.ExecutablePath;
		assert(webviewPath, 'The shell runs no WebView2 process.');
	});

	await step('AI apps get the site\'s instructions, tools and free calls', async (t) => {
		const instructions = await readFile(join(stateDirectory, 'instructions.md'), 'utf8');
		// The site stores a server description only when it serves more than tools, which today it does not.
		const server = await exists(join(stateDirectory, 'server.json'))
			? JSON.parse(await readFile(join(stateDirectory, 'server.json'), 'utf8'))
			: null;
		await keep(join(stateDirectory, 'instructions.md'));
		await keep(join(stateDirectory, 'server.json'));
		assert(instructions.trim().length > 100, 'The cached instructions are the site\'s text, not the fallback.');

		const full = await connect(t, 'Live check');
		assert.equal(full.initialize.instructions, instructions, 'initialize serves the cached instructions.');
		assert.equal(full.initialize.serverInfo.version, version);
		assert.equal(full.initialize.capabilities.tools?.listChanged, true);
		fullTools = await full.tools();
		for (const name of ['pixeldoll_overview', 'list_characters', 'inspect_character', 'render_frames'])
			assert(fullTools.some((tool) => tool.name === name), `The full list lacks ${name}.`);

		const compact = await connect(t, 'vscode live check');
		const compactTools = await compact.tools();
		assert.notDeepEqual(names(compactTools), names(fullTools), 'An app named like VS Code lists the compact profile.');
		assert(JSON.stringify(compactTools).length < JSON.stringify(fullTools).length);
		const forced = await connect(t, 'Live check with a profile argument', { args: ['--profile', 'compact'] });
		assert.deepEqual(names(await forced.tools()), names(compactTools));
		await compact.close();
		await forced.close();

		const child = spawn(companion, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
		await once(child, 'spawn');
		const modern = new ModernClient(child, { name: 'Live check 2026', version: '1.0.0' }, {});
		t.after(() => modern.close());
		assert.deepEqual(names((await modern.request('tools/list', {}, callTimeout)).tools), names(fullTools));
		await modern.close();

		const overview = data(await full.call('pixeldoll_overview'), 'pixeldoll_overview');
		assert.equal(overview.version, release.version, 'Studio reports the live release.');
		assert.equal(overview.connection.connected, false, 'No PixelLab key is connected.');
		const listed = data(await full.call('list_characters'), 'list_characters');
		assert(listed.characters.length && listed.characters.every(({ demo }) => demo), 'A new library holds only the demo.');
		const [demo] = listed.characters;
		const inspected = data(await full.call('inspect_character', { detail: 'full', characterId: demo.id }), 'inspect_character');
		const frame = png(await full.call('render_frames', {
			characterId: demo.id, clipId: inspected.moves[0].id, directions: [inspected.directions[0].id], frames: [0], scale: 1
		}), 'render_frames');
		await writeFile(join(logs, 'render-online.png'), frame);
		await writeFile(join(logs, 'tools.json'), JSON.stringify({ full: names(fullTools), compact: names(compactTools) }, null, '\t') + '\n');
		note('mcp online', {
			instructionsBytes: Buffer.byteLength(instructions), server,
			fullTools: fullTools.length, fullBytes: JSON.stringify(fullTools).length,
			compactTools: compactTools.length, compactBytes: JSON.stringify(compactTools).length,
			studioVersion: overview.version, pngBytes: frame.length
		});
		await full.close();
	});

	if (previous) await step('the new package updates the published one and keeps AI access and the library', async (t) => {
		const before = await connect(t, 'Live check before the update');
		const { characterId } = data(await before.call('copy_demo_character'), 'copy_demo_character');
		assert(characterId);
		await before.close();
		await stopApp();
		await until('the companions to exit', async () => !(await appProcesses()).length, 30_000);
		const movesLibrary = await exists(formerAppData);
		assert.equal(movesLibrary, version === '1.0.0');
		// The updater's own command line: passive, in place, and reopening Studio once Studio has closed.
		const started = Date.now();
		const setup = spawn(installer, ['/P', '/R', '/UPDATE', '/PIXELDOLLNATIVERESTART'], { stdio: 'ignore' });
		const [code] = await once(setup, 'exit');
		assert.equal(code, 0, 'The update failed.');
		const from = version;
		version = newVersion;
		assert.equal((await registry(uninstallKey))?.DisplayVersion, version);
		// The companion carries no version resource. It reports its version to the AI app below.
		assert.equal(await productVersion(gui), version, 'The update did not replace PixelDoll.');
		assert(await exists(join(stateDirectory, 'enabled-v1')), 'The update turned AI access off.');
		const page = await studio();
		const build = await page.invoke('desktop_build');
		assert.equal(build.version, version);
		if (fromRelease) assert.equal(build.nativeUpdater, true, 'The release package has no working updater.');
		assert.equal(await page.invoke('desktop_enabled'), true);
		const client = await connect(t, 'Live check after the update');
		assert.equal(client.initialize.serverInfo.version, version);
		assert.deepEqual(names(await client.tools()), names(fullTools));
		const { characters } = data(await client.call('list_characters'), 'list_characters');
		assert(characters.some(({ id }) => id === characterId), 'The update lost the copy made before it.');
		assert(await exists(appData), 'The library is not under the current app ID.');
		assert.equal(await exists(formerAppData), false, 'The library of version 1.0.0 is still in its old folder.');
		// Windows drops notifications for an app ID that no Start menu shortcut carries.
		for (const shortcut of [startMenu, desktopShortcut])
			assert.equal(await shortcutAppId(shortcut), identifier, `${shortcut} has another app ID.`);
		note('update', { from, to: version, movesLibrary, installMs: Date.now() - started, characters: characters.length,
			files: (await readdir(installDirectory)).sort() });
		await client.close();
	});

	await step('an AI app starts PixelDoll hidden when it is closed', async (t) => {
		await stopApp();
		const client = await connect(t, 'Live check cold start');
		const started = Date.now();
		assert.deepEqual(names(await client.tools()), names(fullTools));
		const shell = (await appProcesses()).filter((entry) => entry.Name.toLowerCase() === 'pixeldoll.exe');
		assert.equal(shell.length, 1);
		assert.match(shell[0].CommandLine, /--mcp-hidden/, 'The companion starts Studio without showing its window.');
		assert.equal(data(await client.call('pixeldoll_overview'), 'pixeldoll_overview').version, release.version);
		note('cold start online', { toolsListMs: Date.now() - started });
		await client.close();
	});

	await step('offline, the cached site still serves the instructions, tools and free calls', async (t) => {
		await stopApp();
		const blocked = [webviewPath, gui, companion].map((path) =>
			`New-NetFirewallRule -DisplayName '${firewallRule}' -Direction Outbound -Action Block -Program '${path}' | Out-Null`
		).join('; ');
		// The rules need an enforcing firewall. The defaults stay open so only these programs lose the network.
		await powershell(`Set-NetFirewallProfile -All -Enabled True -DefaultInboundAction Allow -DefaultOutboundAction Allow; ${blocked}`);
		const client = await connect(t, 'Live check offline');
		assert.equal(client.initialize.instructions, await readFile(join(stateDirectory, 'instructions.md'), 'utf8'));
		const started = Date.now();
		assert.deepEqual(names(await client.tools()), names(fullTools), 'Offline, Studio lists the same tools from its cache.');
		note('offline', { toolsListMs: Date.now() - started });
		const page = await studio();
		assert.equal(await page.evaluate('location.href'), SITE, 'Offline, the shell shows cached Studio, not the recovery page.');
		assert.equal(await page.evaluate('Boolean(navigator.serviceWorker.controller)'), true);
		const unreachable = await probe(page);
		assert(unreachable.failed, `The firewall rules did not cut the site off: ${JSON.stringify(unreachable)}`);
		assert.equal(data(await client.call('pixeldoll_overview'), 'pixeldoll_overview').version, release.version);
		const listed = data(await client.call('list_characters'), 'list_characters');
		const [demo] = listed.characters;
		const inspected = data(await client.call('inspect_character', { detail: 'full', characterId: demo.id }), 'inspect_character');
		const frame = png(await client.call('render_frames', {
			characterId: demo.id, clipId: inspected.moves[0].id, directions: [inspected.directions[0].id], frames: [0], scale: 1
		}), 'render_frames offline');
		await screenshot(page, 'studio-offline.png');
		note('offline', { probe: unreachable, pngBytes: frame.length });

		await unblock();
		const reached = await until('the site to be reachable again', async () => {
			const result = await probe(page);
			return result.status ? result : false;
		}, 60_000);
		await page.send('Page.reload');
		const reloaded = await studio();
		assert.deepEqual(
			await reloaded.evaluate(`fetch('release.json', { cache: 'no-store' }).then((response) => response.json())`),
			await (await fetch(new URL('release.json', SITE), { cache: 'no-store' })).json()
		);
		const recovered = await until('the same AI app to reach Studio after it reloaded', async () => {
			const result = await client.call('pixeldoll_overview');
			return result.isError ? false : data(result, 'pixeldoll_overview');
		}, 60_000);
		assert.deepEqual(names(await client.tools()), names(fullTools));
		note('recovery', { probe: reached, studioVersion: recovered.version });
		await client.close();
	});

	let keptCharacter;
	await step('running setup again over the installed copy reinstalls it in place and keeps everything', async (t) => {
		const before = await connect(t, 'Live check before reinstalling');
		keptCharacter = data(await before.call('copy_demo_character'), 'copy_demo_character').characterId;
		assert(keptCharacter);
		await before.close();
		await stopApp();
		await until('the companions to exit', async () => !(await appProcesses()).length, 30_000);
		const started = Date.now();
		const setup = spawn(installer, ['/S'], { stdio: 'ignore' });
		const [code] = await once(setup, 'exit');
		assert.equal(code, 0, 'Reinstalling over the installed copy failed.');
		for (const file of [gui, companion, uninstaller, startMenu, desktopShortcut])
			assert(await exists(file), `${file} is missing after reinstalling.`);
		const entry = await registry(uninstallKey);
		assert.equal(entry?.DisplayVersion, newVersion);
		assert.equal(entry?.UninstallString, `"${uninstaller}"`);
		assert.equal((await registry(installKey))?.[''], installDirectory);
		assert.equal(await productVersion(gui), newVersion);
		assert.deepEqual(await appProcesses(), [], 'A silent reinstall starts nothing.');
		assert(await exists(join(stateDirectory, 'enabled-v1')), 'Reinstalling turned AI access off.');
		const client = await connect(t, 'Live check after reinstalling');
		assert.equal(client.initialize.serverInfo.version, newVersion);
		assert.deepEqual(names(await client.tools()), names(fullTools));
		const { characters } = data(await client.call('list_characters'), 'list_characters');
		assert(characters.some(({ id }) => id === keptCharacter), 'Reinstalling lost the library.');
		note('reinstall', { installMs: Date.now() - started, characters: characters.length });
		await client.close();
	});

	await step('running setup while PixelDoll is running refuses and leaves it working', async (t) => {
		await stopApp();
		spawn(gui, [], { stdio: 'ignore', detached: true }).unref();
		const page = await studio();
		const setup = spawn(installer, ['/S'], { stdio: 'ignore' });
		const [code] = await once(setup, 'exit');
		// The installer hook refuses to replace a running PixelDoll rather than closing it with the owner's work open.
		assert.notEqual(code, 0, 'Setup reported success over a running PixelDoll.');
		assert.equal(await page.evaluate(mounted), true, 'Studio stopped working when setup refused.');
		for (const file of [gui, companion, uninstaller, startMenu, desktopShortcut])
			assert(await exists(file), `${file} is missing after the refused setup.`);
		assert.equal((await registry(uninstallKey))?.DisplayVersion, newVersion);
		assert.equal(await productVersion(gui), newVersion);
		assert(await exists(join(stateDirectory, 'enabled-v1')), 'The refused setup turned AI access off.');
		note('reinstall while open', { code });

		// The usual case: no window, only an AI app connected, which keeps Studio running hidden.
		await stopApp();
		const client = await connect(t, 'Live check during the refused setup');
		assert.deepEqual(names(await client.tools()), names(fullTools));
		const hidden = (await appProcesses()).filter((entry) => entry.Name.toLowerCase() === 'pixeldoll.exe');
		assert.equal(hidden.length, 1);
		assert.match(hidden[0].CommandLine, /--mcp-hidden/);
		const again = spawn(installer, ['/S'], { stdio: 'ignore' });
		const [hiddenCode] = await once(again, 'exit');
		assert.notEqual(hiddenCode, 0, 'Setup reported success while an AI app was using PixelDoll.');
		assert.equal(await productVersion(gui), newVersion);
		assert.deepEqual(names(await client.tools()), names(fullTools), 'The refused setup cut off the connected AI app.');
		assert.equal(data(await client.call('pixeldoll_overview'), 'pixeldoll_overview').version, release.version);
		await client.close();
		note('reinstall while an AI app is connected', { code: hiddenCode });
	});

	/**
	 * Win32 helpers that never wait on another process: windows are listed with EnumWindows and read with
	 * InternalGetWindowText, and buttons are pressed with PostMessage, so a busy or hung window cannot block the driver.
	 * Dump-Desktop saves a screenshot and lists the visible top-level windows and PixelDoll's processes.
	 */
	const win32 = (name) => `
		Add-Type -AssemblyName System.Windows.Forms, System.Drawing
		Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class PixelDollWin32 {
	delegate bool Visit(IntPtr window, IntPtr data);
	[DllImport("user32.dll")] static extern bool EnumWindows(Visit visit, IntPtr data);
	[DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, Visit visit, IntPtr data);
	[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int InternalGetWindowText(IntPtr window, StringBuilder text, int size);
	[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int size);
	[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
	[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
	[DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr window);
	[DllImport("user32.dll")] public static extern bool IsHungAppWindow(IntPtr window);
	[DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr dialog, int id);
	[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, int message, IntPtr w, IntPtr l);
	public static List<IntPtr> Windows() { var all = new List<IntPtr>(); EnumWindows((w, d) => { all.Add(w); return true; }, IntPtr.Zero); return all; }
	public static string Text(IntPtr window) { var text = new StringBuilder(1024); InternalGetWindowText(window, text, text.Capacity); return text.ToString(); }
	public static string ClassOf(IntPtr window) { var text = new StringBuilder(256); GetClassName(window, text, text.Capacity); return text.ToString(); }
	public static int OwnerOf(IntPtr window) { uint id; GetWindowThreadProcessId(window, out id); return (int)id; }
	public static string Inside(IntPtr window) {
		var parts = new List<string>();
		EnumChildWindows(window, (w, d) => { if (IsWindowVisible(w)) { var t = Text(w); if (t.Length > 0) parts.Add(t); } return true; }, IntPtr.Zero);
		return String.Join(" | ", parts);
	}
}
'@
		function Dump-Desktop {
			try {
				$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
				$image = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
				[System.Drawing.Graphics]::FromImage($image).CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
				$image.Save('${join(logs, `${name}-stuck.png`).replaceAll("'", "''")}', [System.Drawing.Imaging.ImageFormat]::Png)
			} catch { }
			$windows = @([PixelDollWin32]::Windows() | Where-Object { [PixelDollWin32]::IsWindowVisible($_) } | ForEach-Object {
				$inside = [PixelDollWin32]::Inside($_)
				"pid=$([PixelDollWin32]::OwnerOf($_)) class=$([PixelDollWin32]::ClassOf($_)) title='$([PixelDollWin32]::Text($_))' hung=$([PixelDollWin32]::IsHungAppWindow($_)) :: $($inside.Substring(0, [Math]::Min(600, $inside.Length)))"
			})
			$alive = @(Get-Process | Where-Object { $_.Name -in 'pixeldoll', 'pixeldoll-mcp', '${basename(installer, '.exe').replaceAll("'", "''")}' -or $_.Name -like 'Un_*' -or $_.Name -like 'Au_*' } | ForEach-Object {
				"$($_.Name) pid=$($_.Id) responding=$($_.Responding) started=$($_.StartTime.ToString('HH:mm:ss'))"
			})
			@{ windows = $windows; processes = $alive }
		}
	`;

	/**
	 * Drives setup or the uninstaller the way a person does: the default button (control id 1) on every page, and
	 * `answer` (OK or Cancel) when it asks to close a running PixelDoll. Neither window belongs to the process that was
	 * started (the uninstaller re-launches itself from a temporary copy, and setup's window comes from another process
	 * too), so windows are found by title, never Studio's own. A window disabled by a message box it owns is left alone
	 * while the box is answered. Every press and every change of the window's text is appended to `<name>-trail.txt` as
	 * it happens. Resolves with the question asked, the presses, the texts seen, each window's process exit code, and
	 * `stuck` (a desktop dump) when the windows are still open after 200 s.
	 */
	const driveDialogs = (answer, name, retrySignal) => powershell(`${win32(name)}
		$log = '${join(logs, `${name}-trail.txt`).replaceAll("'", "''")}'
		Set-Content -LiteralPath $log -Value "start $(Get-Date -Format HH:mm:ss)"
		$processes = @{}; $asked = $null; $pressed = 0; $seen = $null; $stuck = $null; $texts = @{}
		$trail = New-Object System.Collections.Generic.List[string]; $statuses = New-Object System.Collections.Generic.List[string]
		$end = (Get-Date).AddSeconds(200)
		while ($true) {
			if ((Get-Date) -ge $end) { $stuck = Dump-Desktop; break }
			$windows = @([PixelDollWin32]::Windows() | Where-Object {
				[PixelDollWin32]::IsWindowVisible($_) -and [PixelDollWin32]::ClassOf($_) -eq '#32770' -and
				[PixelDollWin32]::Text($_) -like '*PixelDoll*' -and [PixelDollWin32]::Text($_) -notlike '*PixelDoll Desktop*'
			})
			if ($windows.Count) { $seen = Get-Date } elseif ($seen -and ((Get-Date) - $seen).TotalSeconds -gt 5) { break } elseif (-not $seen -and (Get-Date) -gt $end.AddSeconds(-170)) { $stuck = Dump-Desktop; break }
			foreach ($handle in $windows) {
				$owner = [PixelDollWin32]::OwnerOf($handle)
				if (-not $processes.ContainsKey($owner)) {
					try { $process = Get-Process -Id $owner; [void]$process.Handle; $processes[$owner] = $process } catch { }
				}
				$text = [PixelDollWin32]::Inside($handle)
				if ($texts["$handle"] -ne $text) {
					$texts["$handle"] = $text
					$line = "$(Get-Date -Format HH:mm:ss) seen $([PixelDollWin32]::Text($handle)) :: $($text.Substring(0, [Math]::Min(400, $text.Length)))"
					$statuses.Add($line); Add-Content -LiteralPath $log -Value $line
				}
				if ([PixelDollWin32]::IsHungAppWindow($handle) -or -not [PixelDollWin32]::IsWindowEnabled($handle)) { continue }
				if ($text -like '*an AI app is using it*') { $asked = $text; $id = ${answer === 'OK' ? 1 : 2} } else { $id = 1 }
				# A run that stopped after the question leaves only Cancel (id 2) to close it; NSIS may confirm with Yes (id 6).
				$usable = { param($b) $b -ne [System.IntPtr]::Zero -and [PixelDollWin32]::IsWindowVisible($b) -and [PixelDollWin32]::IsWindowEnabled($b) }
				if ($text -like '*Are you sure*') { $id = 6 }
				elseif ($text -like '*Windows error *' -and $text -like '*Retry*') {
					$id = 2
					$retrySignal = '${retrySignal?.replaceAll("'", "''") ?? ''}'
					if ($retrySignal) {
						[IO.File]::WriteAllText($retrySignal, 'retry')
						$id = 4
					}
				}
				elseif (($asked -or $text -match 'Installation Aborted|Uninstallation Aborted') -and
					-not (& $usable ([PixelDollWin32]::GetDlgItem($handle, $id)))) { $id = 2 }
				$button = [PixelDollWin32]::GetDlgItem($handle, $id)
				if (& $usable $button) {
					# WM_COMMAND with BN_CLICKED is what a click sends the dialog; a posted BM_CLICK is lost when setup is not in front.
					[void][PixelDollWin32]::PostMessage($handle, 0x0111, [System.IntPtr]$id, $button)
					$pressed++
					$line = "$([PixelDollWin32]::Text($handle)) | $($text.Substring(0, [Math]::Min(300, $text.Length))) -> id $id"
					$trail.Add($line); Add-Content -LiteralPath $log -Value "$(Get-Date -Format HH:mm:ss) press $line"
					if ($trail.Count -gt 60) { $trail.RemoveAt(0) }
				}
			}
			Start-Sleep -Milliseconds 700
		}
		$exits = @{}
		foreach ($process in $processes.Values) {
			if ($stuck -or -not $process.WaitForExit(15000)) { $exits["$($process.Id)"] = 'running' } else { $exits["$($process.Id)"] = $process.ExitCode }
		}
		ConvertTo-Json -Compress -Depth 5 @{ asked = $asked; pressed = $pressed; trail = @($trail); statuses = @($statuses); stuck = $stuck; exits = $exits }
	`, 300_000).then(JSON.parse, async (error) => {
		// The driver itself was stopped: keep what it wrote and what the desktop shows before anything is ended.
		const trail = await readFile(join(logs, `${name}-trail.txt`), 'utf8').catch(() => '');
		const desktop = await powershell(`${win32(`${name}-killed`)}\nConvertTo-Json -Compress -Depth 4 (Dump-Desktop)`, 60_000).catch((dump) => dump.message);
		return { stuck: { driver: error.message.split('\n')[0], killed: error.killed, trail, desktop }, exits: {} };
	});

	/** Runs `body`, failing with a desktop dump if it takes longer than `ms`, so no step can hang the job. */
	const bounded = async (ms, name, body) => {
		let timer;
		const deadline = new Promise((resolve, reject) => {
			timer = setTimeout(async () => {
				const desktop = await powershell(`${win32(name)}\nConvertTo-Json -Compress -Depth 4 (Dump-Desktop)`, 60_000).catch((error) => error.message);
				reject(new Error(`${name} took longer than ${ms / 60_000} minutes. ${desktop}`));
			}, ms);
		});
		try {
			return await Promise.race([body(), deadline]);
		} finally {
			clearTimeout(timer);
		}
	};

	/** Ends setup and the uninstaller's temporary copy if a run left them open, so the job can finish. */
	const endInstallers = () => powershell(`
		Get-Process | Where-Object {
			$_.Name -eq '${basename(installer, '.exe').replaceAll("'", "''")}' -or $_.Name -like 'Un_*' -or $_.Name -like 'Au_*' -or $_.Path -eq '${uninstaller.replaceAll("'", "''")}'
		} | ForEach-Object { & taskkill.exe /T /F /PID $_.Id 2>&1 | Out-Null }
	`).catch(() => {});

	/**
	 * Proves from the presses themselves that the run showed the close question and got `answer`, and that a run
	 * answered OK clicked through no error box on the way.
	 */
	const assertAnswered = (result, answer, what) => {
		const trail = result.trail ?? [];
		assert(trail.some((entry) => entry.includes('an AI app is using it') && entry.endsWith(`-> id ${answer === 'OK' ? 1 : 2}`)),
			`${what}: the close question was not answered ${answer}. ${JSON.stringify(trail)}`);
		if (answer === 'OK')
			assert.deepEqual(trail.filter((entry) => /abort|retry|ignore|could not|error/i.test(entry)), [], `${what} clicked through an error.`);
	};

	/** Runs setup in its window, answering `answer` if it asks to close PixelDoll. Resolves with its exit code too. */
	const interactiveSetup = async (answer) => {
		const setup = spawn(installer, [], { stdio: 'ignore' });
		await once(setup, 'spawn');
		const exited = once(setup, 'exit');
		const result = await driveDialogs(answer, `setup-${answer.toLowerCase()}`);
		const [started] = await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 15_000, ['running']))]);
		const codes = Object.values(result.exits ?? {});
		if (started === 'running' || result.stuck || !codes.length || codes.includes('running')) {
			await endInstallers();
			assert.fail(`Setup (${answer}) did not finish: ${JSON.stringify({ started, ...result })}`);
		}
		// The window's process is the one that ran the install; a failure anywhere is a failure.
		const code = [started, ...codes].find((value) => value !== 0) ?? 0;
		assertAnswered(result, answer, `Setup (${answer})`);
		return { code, started, ...result };
	};

	/** An AI app that starts its PixelDoll server again whenever it stops, as many do, and calls a tool each time. */
	const reconnectingApp = () => {
		// It gives up on its own after 8 minutes, so a failed step can never leave it starting servers forever.
		const app = { starts: 0, served: 0, refused: 0, exits: [], stopped: false, deadline: Date.now() + 8 * 60_000 };
		const message = (body) => JSON.stringify({ jsonrpc: '2.0', ...body }) + '\n';
		app.done = (async () => {
			while (!app.stopped && Date.now() < app.deadline) {
				app.starts++;
				let child;
				try {
					child = spawn(companion, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
				} catch (error) {
					// While setup writes the companion, Windows refuses to start it (EBUSY), as it would for a real AI app.
					app.refused++;
					app.lastRefusal = error.code;
					await new Promise((resolve) => setTimeout(resolve, 250));
					continue;
				}
				// Setup moves the old companion aside before it writes the new one, so a start can also find no file
				// (ENOENT). Node reports that as an error event, never an exit: refuse it and try again, like EBUSY above.
				const started = await new Promise((resolve) => {
					child.once('spawn', () => resolve());
					child.once('error', resolve);
				});
				if (started) {
					app.refused++;
					app.lastRefusal = started.code;
					await new Promise((resolve) => setTimeout(resolve, 250));
					continue;
				}
				app.child = child;
				let stderr = '';
				child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
				child.once('exit', (code) => { app.exits.push({ at: new Date().toISOString().slice(11, 19), code, stderr: stderr.trim().slice(-300) }); if (app.exits.length > 8) app.exits.shift(); });
				child.on('error', () => {});
				child.stdin.on('error', () => {});
				let output = '';
				child.stdout.setEncoding('utf8').on('data', (chunk) => {
					output += chunk;
					for (let end; (end = output.indexOf('\n')) >= 0; output = output.slice(end + 1)) {
						const reply = (() => { try { return JSON.parse(output.slice(0, end)); } catch { return {}; } })();
						if (reply.id === 1) app.server = reply.result?.serverInfo;
						if (reply.id >= 2 && reply.result) app.served++;
					}
				});
				child.stdin.write(message({ id: 1, method: 'initialize', params: {
					protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Reconnecting AI app', version: '1.0.0' }
				} }));
				child.stdin.write(message({ method: 'notifications/initialized' }));
				child.stdin.write(message({ id: 2, method: 'tools/call', params: { name: 'list_characters', arguments: {} } }));
				const exited = once(child, 'exit');
				// A connected app keeps calling, so whether it is still served can be seen at any moment.
				for (let id = 3, next = Date.now() + 2000; !app.stopped && child.exitCode === null && child.signalCode === null; ) {
					await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 200))]);
					if (Date.now() >= next && child.exitCode === null) {
						child.stdin.write(message({ id: id++, method: 'tools/call', params: { name: 'list_characters', arguments: {} } }));
						next = Date.now() + 2000;
					}
				}
				if (child.exitCode === null && child.signalCode === null) {
					child.stdin.end();
					const timer = setTimeout(() => child.kill(), 5000);
					await exited;
					clearTimeout(timer);
				}
				if (!app.stopped) await new Promise((resolve) => setTimeout(resolve, 250));
			}
		})();
		app.done = app.done.catch((error) => { app.error = error; });
		app.stop = async () => {
			app.stopped = true;
			const timer = new Promise((resolve) => setTimeout(resolve, 15_000, 'timed out'));
			if ((await Promise.race([app.done, timer])) === 'timed out') {
				app.stopTimedOut = true;
				if (app.child?.pid) await exec('taskkill.exe', ['/T', '/F', '/PID', String(app.child.pid)], { windowsHide: true }).catch(() => {});
			}
		};
		return app;
	};

	await step('locked executables do not trigger the running PixelDoll prompt', () => bounded(8 * 60_000, 'locked-file', async () => {
		await stopApp();
		await until('the companions to exit', async () => !(await appProcesses()).length, 30_000);
		const before = await registry(uninstallKey);
		const retrySignal = join(logs, 'release-installer-file-lock');
		await rm(retrySignal, { force: true });
		const reader = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', [
			"$ErrorActionPreference = 'Stop'",
			"$file = [IO.File]::Open($env:PIXELDOLL_TEST_LOCKED_FILE, 'Open', 'Read', 'Read')",
			"try { [Console]::WriteLine('locked'); while (!(Test-Path -LiteralPath $env:PIXELDOLL_TEST_RETRY_SIGNAL)) { Start-Sleep -Milliseconds 50 } } finally { $file.Dispose() }"
		].join('; ')], {
			env: { ...process.env, PIXELDOLL_TEST_LOCKED_FILE: companion, PIXELDOLL_TEST_RETRY_SIGNAL: retrySignal },
			stdio: ['pipe', 'pipe', 'pipe'],
			windowsHide: true
		});
		const readerExited = once(reader, 'exit');
		try {
			const ready = await Promise.race([
				once(reader.stdout, 'data', { signal: AbortSignal.timeout(10_000) }).then(([value]) => String(value).trim()),
				readerExited.then(([code]) => 'File reader exited with ' + code)
			]);
			assert.equal(ready, 'locked');
			const executableState = () => Promise.all([gui, companion].map(async (file) => ({
				sha256: createHash('sha256').update(await readFile(file)).digest('hex'),
				changed: (await stat(file)).ctimeMs
			})));
			const oldExecutables = await executableState();
			const silent = spawn(installer, ['/S'], { stdio: 'ignore' });
			assert.notEqual((await once(silent, 'exit'))[0], 0, 'Silent setup reported success with an executable locked.');
			assert.deepEqual(await executableState(), oldExecutables, 'Silent setup changed one of the installed executables.');
			for (const [label, executable] of [['setup', installer], ['uninstall', uninstaller]]) {
				const child = spawn(executable, [], { stdio: 'ignore' });
				await once(child, 'spawn');
				const result = await driveDialogs('Cancel', label + '-locked-file');
				assert.equal(result.stuck, null, JSON.stringify(result));
				assert.equal(result.asked, null, 'A file reader caused a close-process prompt.');
				assert(result.statuses.some((line) =>
					line.includes('Another program may be using a PixelDoll file') && line.includes('pixeldoll-mcp.exe') && line.includes('error 32')
				), JSON.stringify(result));
				assert(Object.values(result.exits).includes(1), JSON.stringify(result));
				assert.deepEqual(await registry(uninstallKey), before);
				assert.deepEqual(await executableState(), oldExecutables, 'Cancel changed one of the installed executables.');
				for (const file of [gui, companion, uninstaller]) assert(await exists(file), file + ' was removed.');
			}
			const retrySetup = spawn(installer, [], { stdio: 'ignore' });
			await once(retrySetup, 'spawn');
			const retried = await driveDialogs('Cancel', 'setup-retry-locked-file', retrySignal);
			assert.equal(retried.stuck, null, JSON.stringify(retried));
			assert.equal(retried.asked, null, 'Retry offered to close a process that was not running.');
			assert(retried.trail.some((line) => line.includes('Windows error 32') && line.endsWith('-> id 4')), JSON.stringify(retried));
			assert(Object.values(retried.exits).length > 0 && Object.values(retried.exits).every((code) => code === 0), JSON.stringify(retried));
		} finally {
			if (reader.exitCode === null && reader.signalCode === null) reader.kill();
			await readerExited;
			await rm(retrySignal, { force: true });
			await endInstallers();
		}
	}));

	await step('running setup by hand while PixelDoll is running asks before closing it', (t) => bounded(8 * 60_000, 'setup-by-hand', async () => {
		t.after(endInstallers);
		await stopApp();
		spawn(gui, [], { stdio: 'ignore', detached: true }).unref();
		const page = await studio();
		const [running] = (await appProcesses()).filter((entry) => entry.Name.toLowerCase() === 'pixeldoll.exe');

		const declined = await interactiveSetup('Cancel');
		assert.match(declined.asked ?? '', /Click OK to close PixelDoll and continue/, 'Setup did not ask before closing PixelDoll.');
		assert.notEqual(declined.code, 0, 'Setup reported success after the owner kept PixelDoll open.');
		assert.equal(await page.evaluate(mounted), true, 'Cancel still closed PixelDoll.');
		assert((await appProcesses()).some(({ ProcessId }) => ProcessId === running.ProcessId), 'Cancel still closed PixelDoll.');
		assert.equal(await productVersion(gui), newVersion);
		note('setup by hand, kept open', declined);

		const accepted = await interactiveSetup('OK');
		assert.match(accepted.asked ?? '', /Click OK to close PixelDoll and continue/);
		assert.equal(accepted.code, 0, 'Setup failed after closing PixelDoll.');
		assert(!(await appProcesses()).some(({ ProcessId }) => ProcessId === running.ProcessId), 'Setup did not close PixelDoll.');
		// Finish with Run PixelDoll ticked, as it is by default, opens PixelDoll again.
		await until('Finish to open PixelDoll again', async () => (await appProcesses()).some((entry) =>
			entry.Name.toLowerCase() === 'pixeldoll.exe' && entry.ProcessId !== running.ProcessId), 30_000);
		for (const file of [gui, companion, uninstaller, startMenu, desktopShortcut])
			assert(await exists(file), `${file} is missing after setup closed PixelDoll.`);
		assert.equal((await registry(uninstallKey))?.DisplayVersion, newVersion);
		assert.equal(await productVersion(gui), newVersion);
		assert(await exists(join(stateDirectory, 'enabled-v1')), 'Closing PixelDoll for setup turned AI access off.');
		await stopApp();
		const client = await connect(t, 'Live check after setup closed PixelDoll');
		assert.deepEqual(names(await client.tools()), names(fullTools));
		const { characters } = data(await client.call('list_characters'), 'list_characters');
		assert(characters.some(({ id }) => id === keptCharacter), 'Setup lost the library after closing PixelDoll.');
		await client.close();
		note('setup by hand, closed', accepted);

		// The usual case: no window, an AI app keeps PixelDoll running hidden and starts its server again when it stops.
		await stopApp();
		const app = reconnectingApp();
		t.after(() => app.stop());
		await until('the AI app to start PixelDoll hidden', async () => app.served > 0 &&
			(await appProcesses()).some((entry) => entry.Name.toLowerCase() === 'pixeldoll.exe' && /--mcp-hidden/.test(entry.CommandLine ?? '')), 90_000);
		const before = { starts: app.starts, served: app.served, refused: app.refused, at: Date.now() };
		const hidden = await interactiveSetup('OK');
		const after = { starts: app.starts, served: app.served, refused: app.refused };
		assert.match(hidden.asked ?? '', /Click OK to close PixelDoll and continue/, 'Setup did not ask before closing a hidden PixelDoll.');
		assert.equal(hidden.code, 0, 'Setup failed while an AI app kept starting PixelDoll again.');
		// Both executables were written by this setup: never one new and one left over. NSIS keeps the build's write
		// time on the files it extracts, so the change time (updated by any write) is what shows they were rewritten.
		for (const file of [gui, companion])
			assert((await stat(file)).ctimeMs >= before.at - 2000, `${file} was not replaced by setup.`);
		// The companion has no version resource; the server it runs reports the desktop version once the AI app is back.
		assert.equal(await productVersion(gui), newVersion);
		assert(after.starts > before.starts, 'The AI app never tried to start its server again during setup.');
		await until('the AI app to reach PixelDoll again', async () => app.served > after.served && app.server, 90_000).catch(async (error) => {
			const processes = await appProcesses().catch(() => []);
			throw new Error(`${error.message} ${JSON.stringify({ before, after, now: { starts: app.starts, served: app.served, refused: app.refused, lastRefusal: app.lastRefusal, childAlive: app.child?.exitCode === null, exits: app.exits }, processes: processes.map(({ ProcessId, Name, CommandLine }) => ({ ProcessId, Name, CommandLine: CommandLine?.slice(-80) })) })}`);
		});
		assert.equal(app.server.version, newVersion, 'The AI app reached a companion from before setup.');
		await app.stop();
		assert.equal(app.error, undefined, `The AI app stopped: ${app.error?.stack}`);
		// No companion from before setup survived it: the AI app reached a server that setup's files started.
		const survivors = await powershell(`@(Get-Process -Name 'pixeldoll-mcp' -ErrorAction SilentlyContinue | Where-Object { $_.StartTime -lt [DateTime]::FromFileTimeUtc(${(BigInt(before.at) * 10000n + 116444736000000000n).toString()}).ToLocalTime() } | ForEach-Object { $_.Id }) -join ','`);
		assert.equal(survivors, '', `Companions from before setup are still running: ${survivors}`);
		note('setup by hand, AI app reconnecting', { ...hidden, before, after, final: { starts: app.starts, served: app.served, refused: app.refused, lastRefusal: app.lastRefusal, server: app.server } });
	}));

	await step('uninstall removes the app and AI access and keeps the library', async () => {
		await stopApp();
		await until('the companions to exit', async () => !(await appProcesses()).length, 30_000);
		await keep(join(stateDirectory, 'last-error.log'));
		const remove = spawn(uninstaller, ['/S'], { stdio: 'ignore' });
		await once(remove, 'exit');
		// The uninstaller continues from a copy of itself after this process returns. It removes its registry entry
		// after the files and shortcuts.
		await until('the uninstaller to finish', async () =>
			!(await exists(installDirectory)) && !(await registry(uninstallKey)), 120_000);
		// The state directory held only what the site sent and the access marker, so nothing of it is left.
		for (const path of [startMenu, desktopShortcut, stateDirectory])
			assert.equal(await exists(path), false, `${path} is left after uninstall.`);
		for (const key of [uninstallKey, linkKey])
			assert.equal(await registry(key), undefined, `${key} is left after uninstall.`);
		assert.deepEqual(await appProcesses(), []);
		// A silent uninstall keeps the owner's library: only the uninstaller's checkbox deletes app data.
		assert(await exists(appData), 'The library is gone after a silent uninstall.');
		note('uninstall', {
			appData: (await readdir(appData)).sort(),
			installKey: await registry(installKey) ?? null
		});
	}, true);

	await step('installing again keeps the library, and uninstalling with Delete app data removes everything', async (t) => {
		t.after(endInstallers);
		const roamingAppData = join(process.env.APPDATA ?? '', identifier);
		const runKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
		// Claude Code counts as installed when its command is on a known path, so uninstall has a registration to remove.
		const claudeConfig = join(process.env.USERPROFILE ?? '', '.claude.json');
		const claudeCommand = join(process.env.USERPROFILE ?? '', '.local', 'bin', 'claude.cmd');
		assert.equal(await exists(claudeConfig), false, `${claudeConfig} exists: this is not a clean machine.`);
		assert.equal(await exists(claudeCommand), false, `${claudeCommand} exists: this is not a clean machine.`);
		await mkdir(dirname(claudeCommand), { recursive: true });
		await writeFile(claudeCommand, '@exit /b 0\r\n');
		t.after(() => rm(claudeCommand, { force: true }));

		const setup = spawn(installer, ['/S'], { stdio: 'ignore' });
		assert.equal((await once(setup, 'exit'))[0], 0, 'Installing after an uninstall failed.');
		spawn(gui, [], { stdio: 'ignore', detached: true }).unref();
		const page = await studio();
		const added = await page.invoke('desktop_register_client', { clientId: 'claude-code', add: true });
		assert(added.changed, JSON.stringify(added));
		assert.equal(await page.invoke('desktop_enabled'), true, 'Adding an app turns AI access on.');
		const registered = JSON.parse(await readFile(claudeConfig, 'utf8'));
		assert(registered.mcpServers?.pixeldoll, `Claude Code has no PixelDoll entry: ${JSON.stringify(registered)}`);
		const client = await connect(t, 'Live check after installing again');
		const { characters } = data(await client.call('list_characters'), 'list_characters');
		assert(characters.some(({ id }) => id === keptCharacter), 'The library kept by the silent uninstall is gone.');
		await client.close();
		const [running] = (await appProcesses()).filter((entry) => entry.Name.toLowerCase() === 'pixeldoll.exe');
		assert(running, 'Studio must be running so the uninstaller has to ask before closing it.');

		// Cancel when the uninstaller asks to close PixelDoll keeps everything: the app, AI access and the library.
		const cancelled = spawn(uninstaller, [], { stdio: 'ignore' });
		await once(cancelled, 'exit');
		const declined = await driveDialogs('Cancel', 'uninstall-cancel');
		if (declined.stuck || Object.values(declined.exits ?? {}).includes('running')) {
			await endInstallers();
			assert.fail(`The uninstaller (Cancel) did not finish: ${JSON.stringify(declined)}`);
		}
		assert.match(declined.asked ?? '', /Click OK to close PixelDoll and continue/, 'The uninstaller did not ask before closing PixelDoll.');
		assert((await appProcesses()).some(({ ProcessId }) => ProcessId === running.ProcessId), 'Cancel still closed PixelDoll.');
		for (const file of [gui, companion, uninstaller, startMenu, desktopShortcut])
			assert(await exists(file), `${file} is missing after the owner kept PixelDoll.`);
		assert.equal((await registry(uninstallKey))?.DisplayVersion, newVersion);
		assert(await exists(join(stateDirectory, 'enabled-v1')), 'Cancel turned AI access off.');
		const stillThere = await connect(t, 'Live check after the owner kept PixelDoll');
		assert(data(await stillThere.call('list_characters'), 'list_characters').characters.some(({ id }) => id === keptCharacter),
			'Cancel in the uninstaller lost the library.');
		await stillThere.close();
		assert(JSON.parse(await readFile(claudeConfig, 'utf8')).mcpServers?.pixeldoll, 'Cancel removed PixelDoll from Claude Code.');
		assertAnswered(declined, 'Cancel', 'The uninstaller');
		note('uninstall kept open', declined);

		const reconnecting = reconnectingApp();
		t.after(() => reconnecting.stop());
		await until('the reconnecting AI app to call PixelDoll', () => reconnecting.served > 0, 90_000);
		const startsBeforeUninstall = reconnecting.starts;
		// The owner's path with PixelDoll still open: the uninstaller window, the Delete app data box ticked, Uninstall,
		// OK when it asks to close PixelDoll, then Close.
		const remove = spawn(uninstaller, [], { stdio: 'ignore' });
		await once(remove, 'exit');
		const screen = join(logs, 'uninstall-delete-app-data.png').replaceAll("'", "''");
		const clicked = await powershell(`
			Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
			$element = [Windows.Automation.AutomationElement]; $scope = [Windows.Automation.TreeScope]
			$all = [Windows.Automation.Condition]::TrueCondition
			Add-Type -Namespace PixelDollLive -Name Native -MemberDefinition @'
[DllImport("user32.dll")] public static extern System.IntPtr SendMessage(System.IntPtr window, int message, System.IntPtr w, System.IntPtr l);
[DllImport("user32.dll")] public static extern bool IsWindowEnabled(System.IntPtr window);
[DllImport("user32.dll")] public static extern System.IntPtr GetDlgItem(System.IntPtr dialog, int id);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(System.IntPtr window, System.Text.StringBuilder text, int length);
'@
			function Describe($root) {
				@($root.FindAll($scope::Descendants, $all) | ForEach-Object {
					$c = $_.Current; "$($c.ControlType.ProgrammaticName)/$($c.ClassName)/'$($c.Name)'/enabled=$($c.IsEnabled)/id=$($c.AutomationId)"
				}) -join ' | '
			}
			function Wait-For([scriptblock]$find, [int]$seconds, [string]$what) {
				$end = (Get-Date).AddSeconds($seconds)
				do { $found = & $find; if ($found) { return $found }; Start-Sleep -Milliseconds 250 } while ((Get-Date) -lt $end)
				$seen = if ($window) { Describe $window } else {
					@($element::RootElement.FindAll($scope::Children, $all) | ForEach-Object { "$($_.Current.ClassName) '$($_.Current.Name)'" }) -join ' | '
				}
				throw "Timed out waiting for $what. Seen: $seen"
			}
			# Every NSIS page keeps its default button at control id 1: Uninstall on the confirm page, Close when done.
			function Default-Button([string]$label) {
				$button = [PixelDollLive.Native]::GetDlgItem($dialog, 1)
				if ($button -eq [System.IntPtr]::Zero -or -not [PixelDollLive.Native]::IsWindowEnabled($button)) { return $null }
				$text = New-Object System.Text.StringBuilder 256
				[void][PixelDollLive.Native]::GetWindowText($button, $text, $text.Capacity)
				if (($text.ToString() -replace '&', '').Trim() -eq $label) { return $button }
			}
			function Press-Button([string]$label, [int]$seconds, [string]$what) {
				$button = Wait-For { Default-Button $label } $seconds $what
				[void][PixelDollLive.Native]::SendMessage($button, 0x00F5, [System.IntPtr]::Zero, [System.IntPtr]::Zero) # BM_CLICK
			}
			$window = $null
			# Only the uninstaller's own dialog is driven: Studio's window is not a Win32 dialog.
			$window = Wait-For { @($element::RootElement.FindAll($scope::Children, $all) | Where-Object {
				$_.Current.Name -like '*PixelDoll*' -and $_.Current.ClassName -eq '#32770'
			})[0] } 60 'the uninstaller window'
			$dialog = [System.IntPtr]$window.Current.NativeWindowHandle
			# The box is a Win32 BUTTON the uninstaller adds itself; a label or pane can carry the same name.
			$named = Wait-For { @($window.FindAll($scope::Descendants, $all) | Where-Object { $_.Current.Name -like 'Delete app data*' }) } 30 'the Delete app data box'
			$describe = ($named | ForEach-Object {
				"$($_.Current.ControlType.ProgrammaticName) class=$($_.Current.ClassName) hwnd=$($_.Current.NativeWindowHandle) patterns=$(($_.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName }) -join ',')"
			}) -join '; '
			$box = @($named | Where-Object { $_.Current.ControlType -eq [Windows.Automation.ControlType]::CheckBox -or $_.GetSupportedPatterns() -contains [Windows.Automation.TogglePattern]::Pattern })[0]
			if (-not $box) { $box = @($named | Where-Object { $_.Current.ClassName -eq 'Button' -and $_.Current.NativeWindowHandle })[0] }
			if (-not $box) { throw "No usable Delete app data box: $describe" }
			$handle = [System.IntPtr]$box.Current.NativeWindowHandle
			if ($box.GetSupportedPatterns() -contains [Windows.Automation.TogglePattern]::Pattern) {
				$box.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Toggle()
			} else {
				[void][PixelDollLive.Native]::SendMessage($handle, 0x00F5, [System.IntPtr]::Zero, [System.IntPtr]::Zero) # BM_CLICK
			}
			# BM_GETCHECK is what the uninstaller itself reads when it leaves the page.
			$checked = if ($handle -ne [System.IntPtr]::Zero) { [PixelDollLive.Native]::SendMessage($handle, 0x00F0, [System.IntPtr]::Zero, [System.IntPtr]::Zero).ToInt32() } else { -1 }
			if ($checked -ne 1 -and -not ($checked -eq -1 -and $box.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Current.ToggleState -eq [Windows.Automation.ToggleState]::On)) {
				throw "The Delete app data box did not turn on (state $checked): $describe"
			}
			$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
			$image = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
			[System.Drawing.Graphics]::FromImage($image).CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
			$image.Save('${screen}', [System.Drawing.Imaging.ImageFormat]::Png)
			$label = "$($box.Current.Name) [$describe]"
			Press-Button 'Uninstall' 30 'the Uninstall button'
			$script:asked = $null
			# The question to close a running PixelDoll is a message box with the uninstaller's caption; OK is id 1.
			function Answer-Close {
				# The box may be listed on its own or, owned by the uninstaller's window, as one of its children.
				foreach ($box in @(@($element::RootElement.FindAll($scope::Children, $all)) + @($window.FindAll($scope::Children, $all)) | Where-Object {
					$_.Current.ClassName -eq '#32770' -and $_.Current.Name -like '*PixelDoll*' -and $_.Current.NativeWindowHandle -ne $dialog.ToInt32()
				})) {
					$text = @($box.FindAll($scope::Descendants, $all) | ForEach-Object { $_.Current.Name }) -join ' '
					if ($text -like '*an AI app is using it*') {
						$script:asked = $text
						$ok = [PixelDollLive.Native]::GetDlgItem([System.IntPtr]$box.Current.NativeWindowHandle, 1)
						[void][PixelDollLive.Native]::SendMessage($ok, 0x00F5, [System.IntPtr]::Zero, [System.IntPtr]::Zero) # BM_CLICK
					}
				}
			}
			$button = Wait-For { [void](Answer-Close); Default-Button 'Close' } 180 'the uninstaller to finish'
			[void][PixelDollLive.Native]::SendMessage($button, 0x00F5, [System.IntPtr]::Zero, [System.IntPtr]::Zero) # BM_CLICK
			ConvertTo-Json -Compress @{ checkbox = $label; asked = $script:asked }
		`, 300_000);
		await until('the uninstaller to finish', async () =>
			!(await exists(installDirectory)) && !(await registry(uninstallKey)), 120_000);
		await until('the AI app to try reconnecting after uninstall', () => reconnecting.starts > startsBeforeUninstall, 10_000);
		await reconnecting.stop();
		assert.equal(reconnecting.error, undefined);
		const { asked } = JSON.parse(clicked);
		assert.match(asked ?? '', /Click OK to close PixelDoll and continue/, 'The uninstaller did not ask before closing PixelDoll.');
		for (const path of [installDirectory, startMenu, desktopShortcut, appData, roamingAppData])
			assert.equal(await exists(path), false, `${path} is left after uninstalling with Delete app data.`);
		for (const key of [uninstallKey, linkKey, installKey, 'HKCU\\Software\\Shilo'])
			assert.equal(await registry(key), undefined, `${key} is left after uninstalling with Delete app data.`);
		assert.equal((await registry(runKey))?.PixelDoll, undefined, 'PixelDoll still starts with Windows.');
		assert.deepEqual(await appProcesses(), []);
		const unregistered = JSON.parse(await readFile(claudeConfig, 'utf8'));
		assert.equal(unregistered.mcpServers?.pixeldoll, undefined, 'Uninstall left PixelDoll in Claude Code.');
		// Only the AI app setup recovery copies the checkbox promises to keep may remain: PixelDoll MCP\registration
		// (commands.rs registration()).
		const left = await exists(stateDirectory) ? (await readdir(stateDirectory)).sort() : [];
		assert(left.length === 0 || (left.length === 1 && left[0] === 'registration'), `Uninstall left ${left.join(', ')}.`);
		const kept = left.length ? (await readdir(join(stateDirectory, 'registration'), { recursive: true })).sort() : [];
		note('uninstall with app data', { checkbox: clicked, stateLeft: left, recoveryKept: kept, claudeConfig: unregistered });
	});
});
