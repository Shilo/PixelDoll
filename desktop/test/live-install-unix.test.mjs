// Installs the production macOS or Linux package on a clean GitHub-hosted runner and drives it against
// https://pixeldoll.app/, the counterpart of live-install.test.mjs for Windows. It uses the real identifier, profile and
// state directory, the Accessibility API (macOS) or AT-SPI under Xvfb (Linux) for the owner's clicks, and firewall rules
// for offline, so it refuses to run anywhere else. Every call is free: no PixelLab key is ever connected.
//   macOS: the universal disk image, copied to /Applications as a person does; uninstall from the tray menu.
//   Linux: the Debian package through apt; uninstall from the launcher's Uninstall action, then apt remove.
// With PIXELDOLL_DESKTOP_LIVE_PREVIOUS it installs that package first and updates it with the new one, so the same run
// shows that an update keeps AI access and the library.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve4, resolve6 } from 'node:dns/promises';
import { access, cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { data, png, until } from './fixture.mjs';
import { connect as connectTo, names } from './live-mcp.mjs';

const exec = promisify(execFile);
const SITE = 'https://pixeldoll.app/';
const mac = process.platform === 'darwin';
const linux = process.platform === 'linux';
const installer = process.env.PIXELDOLL_DESKTOP_LIVE_INSTALLER;
const previous = process.env.PIXELDOLL_DESKTOP_LIVE_PREVIOUS;
const logs = process.env.PIXELDOLL_DESKTOP_LIVE_LOGS;
const expectedSha256 = process.env.PIXELDOLL_DESKTOP_LIVE_SHA256;
const fromRelease = process.env.PIXELDOLL_DESKTOP_LIVE_ARTIFACT;
const hosted = process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted';
const home = homedir();
const identifier = 'dev.shilogic.pixeldoll';
/** The app ID of version 1.0.0, whose folders an update moves (src-tauri/src/data_dirs.rs). */
const formerIdentifier = 'app.pixeldoll.desktop';
const policy = (id) => `/usr/share/polkit-1/actions/${id}.policy`;
const bundle = '/Applications/PixelDoll.app';
const gui = mac ? join(bundle, 'Contents/MacOS/pixeldoll') : '/usr/bin/pixeldoll';
const companion = mac ? join(bundle, 'Contents/MacOS/pixeldoll-mcp') : '/usr/bin/pixeldoll-mcp';
const stateDirectory = mac ? join(home, 'Library/Application Support/PixelDoll MCP') : join(home, '.local/share/PixelDoll MCP');
const libraryOf = (id) => mac ? join(home, 'Library/Application Support', id) : join(home, '.local/share', id);
const library = libraryOf(identifier);
/** Every folder named after an app ID: everything Delete app data removes. */
const appDataOf = (id) => mac
	? [libraryOf(id), join(home, 'Library/WebKit', id), join(home, 'Library/HTTPStorages', id), join(home, 'Library/Caches', id)]
	: [libraryOf(id), join(home, '.config', id), join(home, '.cache', id)];
const appData = appDataOf(identifier);
const desktopEntry = '/usr/share/applications/PixelDoll.desktop';
/** The name the uninstall dialog's REMOVE_COMMAND (src-tauri/src/uninstall.rs) tells people to remove. */
const packageName = 'pixel-doll';
const here = dirname(fileURLToPath(import.meta.url));

const exists = (path) => access(path).then(() => true, () => false);
/** Where WebKit keeps the profile's Cache Storage: the shell's data directory on Linux, the app's WebKit folder on macOS. */
const webkitDataOf = (id) => mac ? join(home, 'Library/WebKit', id) : join(libraryOf(id), 'webview');
/** The URLs WebKit has a cache record for. Records hold their request URL as Latin-1 or UTF-16 text. */
async function cachedUrls(urls, id) {
	const entries = await readdir(webkitDataOf(id), { recursive: true, withFileTypes: true }).catch(() => []);
	const found = new Set();
	for (const entry of entries) {
		const path = join(entry.parentPath, entry.name);
		if (!entry.isFile() || !path.includes('CacheStorage')) continue;
		const bytes = await readFile(path).catch(() => undefined);
		if (bytes) for (const url of urls)
			if (!found.has(url) && (bytes.includes(url, 0, 'latin1') || bytes.includes(url, 0, 'utf16le'))) found.add(url);
	}
	return [...found];
}
const versionOf = (file) => /^PixelDoll_(\d+\.\d+\.\d+)_(?:universal\.dmg|amd64\.deb)$/.exec(basename(file))?.[1];
const lower = (a, b) => a.localeCompare(b, 'en', { numeric: true }) < 0;
const sudo = (...args) => exec('sudo', ['-n', ...args], { maxBuffer: 16 << 20 });

/** PixelDoll's processes: the shell and its companions, with their command lines. */
async function appProcesses() {
	const { stdout } = await exec('ps', ['-axo', 'pid=,args=']);
	return stdout.split('\n').map((line) => /^\s*(\d+)\s+(.*)$/.exec(line)).filter(Boolean)
		.map(([, pid, args]) => ({ pid: Number(pid), args }))
		.filter(({ args }) => args.startsWith(gui) || args.startsWith(companion));
}
const shells = async () => (await appProcesses()).filter(({ args }) => !args.startsWith(companion));

/** Runs a UI command against the running shell (ui-macos.js or ui-linux.py) and returns its JSON. */
async function ui(command, name) {
	const args = name === undefined ? [command] : [command, name];
	const { stdout } = mac
		? await exec('osascript', ['-l', 'JavaScript', join(here, 'ui-macos.js'), ...args])
		: await exec('python3', ['-I', join(here, 'ui-linux.py'), ...args]);
	return JSON.parse(stdout);
}
/** Why the last UI command failed, for the failure report. */
let lastUiError;
const tryUi = (command, name) => ui(command, name).catch((error) => {
	lastUiError = (error.stderr || error.message).trim();
	return false;
});
/** Presses a named control as soon as it appears. */
const press = (name, timeout = 30_000) => until(`the ${JSON.stringify(name)} control`, () => tryUi('press', name), timeout);
const visibleWindows = async () => (await ui('windows').catch(() => [])).filter(({ title }) => title);
/** Every visible window, titled or not, from a probe that succeeded: proving that no window shows needs a real answer,
 *  not a failed one. */
const readVisibleWindows = () => {
	let probeError;
	return until('a window list', () => ui('windows').catch((error) => {
		lastUiError = probeError = (error.stderr || error.message).trim();
		return null;
	}), 30_000).catch((error) => {
		throw new Error(`${error.message} The last probe said: ${probeError}`);
	});
};

async function installedVersion() {
	if (mac) {
		const { stdout } = await exec('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', join(bundle, 'Contents/Info.plist')]);
		return stdout.trim();
	}
	const { stdout } = await exec('dpkg-query', ['--show', '--showformat=${Version}', packageName]);
	return stdout.trim();
}

/** Installs a package the way a person does. */
async function install(file, { reinstall = false } = {}) {
	if (mac) {
		const mount = join(process.env.RUNNER_TEMP, `pixeldoll-dmg-${Date.now()}`);
		await mkdir(mount, { recursive: true });
		await exec('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mount, file]);
		try {
			await rm(bundle, { recursive: true, force: true });
			await exec('ditto', [join(mount, 'PixelDoll.app'), bundle]);
		} finally {
			await exec('hdiutil', ['detach', mount]);
		}
		return;
	}
	await sudo('apt-get', 'install', '--yes', ...(reinstall ? ['--reinstall'] : []), '--no-install-recommends', file);
}

/** The site's IP addresses, so firewall rules can cut PixelDoll off from it alone. */
async function siteAddresses() {
	const host = new URL(SITE).hostname;
	return { v4: await resolve4(host), v6: await resolve6(host).catch(() => []) };
}
async function block() {
	const { v4, v6 } = await siteAddresses();
	if (mac) {
		const rules = [...v4, ...v6].map((address) => `block return out quick proto tcp to ${address}`).join('\n') + '\n';
		const file = join(process.env.RUNNER_TEMP, 'pixeldoll-offline.pf');
		await writeFile(file, rules);
		await sudo('pfctl', '-a', 'com.apple/pixeldoll-live', '-f', file);
		await sudo('pfctl', '-E').catch(() => {});
	} else {
		for (const address of v4) await sudo('iptables', '-I', 'OUTPUT', '-d', address, '-p', 'tcp', '-j', 'REJECT');
		for (const address of v6) await sudo('ip6tables', '-I', 'OUTPUT', '-d', address, '-p', 'tcp', '-j', 'REJECT');
	}
	return { v4, v6 };
}
async function unblock(addresses) {
	if (mac) await sudo('pfctl', '-a', 'com.apple/pixeldoll-live', '-F', 'all').catch(() => {});
	else if (addresses) {
		for (const address of addresses.v4) await sudo('iptables', '-D', 'OUTPUT', '-d', address, '-p', 'tcp', '-j', 'REJECT').catch(() => {});
		for (const address of addresses.v6) await sudo('ip6tables', '-D', 'OUTPUT', '-d', address, '-p', 'tcp', '-j', 'REJECT').catch(() => {});
	}
}
const reachable = () => fetch(new URL(`live-check-${crypto.randomUUID()}.txt`, SITE), { cache: 'no-store', signal: AbortSignal.timeout(10_000) })
	.then((response) => ({ status: response.status }), (error) => ({ failed: String(error.cause?.code ?? error) }));

test('the production package installs, serves MCP from the live site, survives offline and uninstalls', {
	skip: process.env.GITHUB_ACTIONS === 'true' ? false : 'Runs only on a GitHub-hosted macOS or Linux runner.',
	timeout: 2_400_000
}, async (t) => {
	assert((mac || linux) && hosted, 'This check changes the machine: it needs a GitHub-hosted macOS or Linux runner.');
	assert(installer && isAbsolute(installer) && isAbsolute(logs ?? ''));
	assert(!fromRelease || /^[0-9a-f]{64}$/i.test(expectedSha256 ?? ''), 'A release must name the SHA-256 of its package.');
	if (linux) assert(process.env.DISPLAY && process.env.DBUS_SESSION_BUS_ADDRESS, 'Run under Xvfb and a D-Bus session.');
	const newVersion = versionOf(installer);
	assert(newVersion, `Unexpected package name ${basename(installer)}.`);
	const first = previous || installer;
	let version = versionOf(first);
	const installedIdentifier = () => version === '1.0.0' ? formerIdentifier : identifier;
	assert(version && (!previous || lower(version, newVersion)), `${first} cannot update to ${newVersion}.`);
	await mkdir(logs, { recursive: true });
	const report = { installer: basename(installer), version: newVersion, updatesFrom: previous ? version : null, steps: {} };
	const note = (step, facts) => {
		report.steps[step] = { ...report.steps[step], ...facts };
		t.diagnostic(`${step}: ${JSON.stringify(facts)}`);
	};
	t.after(() => writeFile(join(logs, 'report.json'), JSON.stringify(report, null, '\t') + '\n'));
	const screenshot = async (name) => {
		const file = join(logs, name);
		await (mac ? exec('screencapture', ['-x', file]) : exec('import', ['-window', 'root', file])).catch((error) => t.diagnostic(`screenshot ${name}: ${error.message}`));
	};
	const uiReport = async (label) => note(label, { names: await ui('names').catch((error) => error.message) });
	const connect = (t, name, options) => connectTo(t, companion, name, options);

	// Nothing is changed before the machine is known to be clean.
	for (const path of [bundle, gui, companion, stateDirectory, ...appData, ...appDataOf(formerIdentifier)].filter((path) => mac || !path.startsWith('/Applications')))
		assert.equal(await exists(path), false, `${path} exists: this is not a clean machine.`);
	assert.deepEqual(await appProcesses(), []);

	let broken;
	const step = (name, body, always = false) => t.test(name, async (t) => {
		if (broken && !always) return t.skip(`"${broken}" failed.`);
		try {
			await body(t);
		} catch (error) {
			broken ??= name;
			note(name, { lastUiError });
			await uiReport(name);
			await screenshot(`failed-${name.replace(/[^a-z0-9]+/gi, '-')}.png`);
			throw error;
		}
	});
	const stopApp = async () => {
		for (const { pid } of await appProcesses()) {
			try {
				process.kill(pid);
			} catch (error) {
				if (error.code !== 'ESRCH') throw error;
			}
		}
		await until('PixelDoll to exit', async () => !(await appProcesses()).length, 60_000);
	};
	const launch = () => {
		if (mac) return exec('open', ['-a', bundle]);
		spawn(gui, [], { stdio: 'ignore', detached: true }).unref();
	};
	let addresses;
	t.after(async () => {
		await unblock(addresses);
		await cp(join(stateDirectory, 'last-error.log'), join(logs, 'last-error.log')).catch(() => {});
		for (const { pid } of await appProcesses().catch(() => [])) {
			try {
				process.kill(pid);
			} catch {}
		}
	});

	await step('install', async () => {
		const bytes = await readFile(installer);
		const sha256 = createHash('sha256').update(bytes).digest('hex');
		note('install', { bytes: bytes.length, sha256 });
		if (expectedSha256) assert.equal(sha256, expectedSha256.toLowerCase(), 'This is not the package the release named.');
		await install(first);
		for (const file of [gui, companion]) assert(await exists(file), `${file} is missing after install.`);
		assert.equal(await installedVersion(), version);
		if (mac) {
			await exec('codesign', ['--verify', '--deep', '--strict', bundle]);
			for (const binary of [gui, companion]) {
				const { stdout } = await exec('lipo', ['-archs', binary]);
				assert.deepEqual(stdout.trim().split(' ').sort(), ['arm64', 'x86_64'], `${binary} is not universal.`);
			}
		} else {
			const { stdout: name } = await exec('dpkg-deb', ['--field', installer, 'Package']);
			assert.equal(name.trim(), packageName, 'The uninstall dialog names a different package.');
			// The updater's root helper and its polkit action, which only root may change.
			const { stdout: helper } = await exec('stat', ['--format=%U %G %a', '/usr/libexec/pixeldoll/install-update']);
			assert.equal(helper.trim(), 'root root 755');
			assert(await exists(policy(installedIdentifier())), 'The update helper has no polkit action.');
			const entry = await readFile(desktopEntry, 'utf8');
			assert.match(entry, /^MimeType=.*x-scheme-handler\/pixeldoll/m, 'pixeldoll:// links do not open PixelDoll.');
			assert.match(entry, /^Exec=pixeldoll --uninstall$/m, 'The launcher has no Uninstall action.');
			note('install', { desktopEntry: entry });
		}
		assert.deepEqual(await appProcesses(), [], 'Installing starts nothing.');
		assert.equal(await exists(stateDirectory), false, 'Installing grants no AI access.');
		note('install', { installed: version });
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
	});

	let release;
	let fullTools;
	/** Opens Settings > AI apps the way the owner does: the tray menu on macOS, the Settings shortcut on Linux. */
	// AI apps through Studio's own More menu, as a person opens it on any platform.
	const openAiApps = async () => {
		await until('the PixelDoll window', async () => (await visibleWindows()).length, 60_000);
		await press('More options', 60_000);
		await press('AI apps');
	};
	await step('first launch loads the live site and the owner turns AI access on', async () => {
		release = await (await fetch(new URL('release.json', SITE), { cache: 'no-store' })).json();
		const started = Date.now();
		await launch();
		await until('the PixelDoll window', async () => (await visibleWindows()).length, 120_000);
		await openAiApps();
		try {
			await press('Allow AI apps to access PixelDoll', 120_000);
		} catch (error) {
			await uiReport('ai access switch');
			throw error;
		}
		await until('AI access to turn on', () => exists(join(stateDirectory, 'enabled-v1')), 30_000);
		note('first launch', { mountedMs: Date.now() - started, release });
		await screenshot('ai-apps-access-on.png');
		await until('the site to deliver its instructions', () => exists(join(stateDirectory, 'instructions.md')), 60_000);
		// Offline use needs the optional Desktop files, which the worker fetches after the first load. The test cannot
		// read the page's caches as the Windows test does, but WebKit stores each cached request's URL in its records on
		// disk, so wait until every Desktop file is there. The offline step below is still what proves they work.
		const worker = await (await fetch(new URL('sw.js', SITE), { cache: 'no-store' })).text();
		const inventory = (name) => JSON.parse(new RegExp(`^const ${name} = (.*);$`, 'm').exec(worker)?.[1] ?? 'null');
		assert.equal(inventory('RELEASE')?.build, release.build, 'The site deployed during the check. Run it again.');
		const desktopFiles = inventory('DESKTOP_FILES');
		assert(Array.isArray(desktopFiles) && desktopFiles.length);
		const urls = desktopFiles.map(({ path }) => new URL(path, SITE).href);
		const warm = Date.now();
		let found = [];
		try {
			// Each check reads the cache records, so pace it to leave the disk to the worker's downloads.
			await until('the Desktop files to be cached for offline use', async () =>
				(found = await cachedUrls(urls, installedIdentifier())).length === urls.length || void await delay(1_000), 180_000);
		} catch (error) {
			note('first launch', { desktopFiles: urls.length, cached: found.length, missing: urls.filter((url) => !found.includes(url)).slice(0, 10) });
			throw error;
		}
		note('first launch', { desktopFiles: urls.length, cacheWarmMs: Date.now() - warm });
	});

	await step('AI apps get the site\'s instructions, tools and free calls', async (t) => {
		const instructions = await readFile(join(stateDirectory, 'instructions.md'), 'utf8');
		assert(instructions.trim().length > 100, 'The cached instructions are the site\'s text, not the fallback.');
		const full = await connect(t, 'Live check');
		assert.equal(full.initialize.instructions, instructions);
		assert.equal(full.initialize.serverInfo.version, version);
		fullTools = await full.tools();
		for (const name of ['pixeldoll_overview', 'list_characters', 'inspect_character', 'render_frames'])
			assert(fullTools.some((tool) => tool.name === name), `The full list lacks ${name}.`);
		const compact = await connect(t, 'vscode live check');
		const compactTools = await compact.tools();
		assert.notDeepEqual(names(compactTools), names(fullTools), 'An app named like VS Code lists the compact profile.');
		await compact.close();
		const overview = data(await full.call('pixeldoll_overview'), 'pixeldoll_overview');
		assert.equal(overview.version, release.version, 'Studio reports the live release.');
		const listed = data(await full.call('list_characters'), 'list_characters');
		assert(listed.characters.length && listed.characters.every(({ demo }) => demo), 'A new library holds only the demo.');
		const [demo] = listed.characters;
		const inspected = data(await full.call('inspect_character', { detail: 'full', characterId: demo.id }), 'inspect_character');
		const rendered = await full.call('render_frames', {
			characterId: demo.id, clipId: inspected.moves[0].id, directions: [inspected.directions[0].id], frames: [0], scale: 1
		});
		png(rendered);
		await writeFile(join(logs, 'render-online.png'), Buffer.from(rendered.content.find(({ type }) => type === 'image').data, 'base64'));
		note('mcp online', { fullTools: fullTools.length, compactTools: compactTools.length, studioVersion: overview.version });
		await full.close();
	});

	if (previous) await step('the new package updates the published one and keeps AI access and the library', async (t) => {
		const before = await connect(t, 'Live check before the update');
		const { characterId } = data(await before.call('copy_demo_character'), 'copy_demo_character');
		await before.close();
		await stopApp();
		const formerFolders = installedIdentifier() === formerIdentifier ? [libraryOf(formerIdentifier), webkitDataOf(formerIdentifier)] : [];
		for (const path of formerFolders) assert(await exists(path), `${path} is missing before the update.`);
		await install(installer);
		const from = version;
		version = newVersion;
		assert.equal(await installedVersion(), version, 'The update did not replace PixelDoll.');
		assert(await exists(join(stateDirectory, 'enabled-v1')), 'The update turned AI access off.');
		const client = await connect(t, 'Live check after the update');
		assert.equal(client.initialize.serverInfo.version, version);
		assert.deepEqual(names(await client.tools()), names(fullTools));
		const { characters } = data(await client.call('list_characters'), 'list_characters');
		assert(characters.some(({ id }) => id === characterId), 'The update lost the copy made before it.');
		for (const path of [library, webkitDataOf(identifier)]) assert(await exists(path), `${path} is missing after the update.`);
		for (const path of formerFolders) assert.equal(await exists(path), false, `${path} was not moved.`);
		if (linux) assert.deepEqual([await exists(policy(identifier)), await exists(policy(formerIdentifier))], [true, false],
			'The package has another polkit action.');
		note('update', { from, to: version, moved: formerFolders });
		await client.close();
	});

	await step('an AI app starts PixelDoll hidden when it is closed', async (t) => {
		await stopApp();
		const client = await connect(t, 'Live check cold start');
		assert.deepEqual(names(await client.tools()), names(fullTools));
		const [shell, ...others] = await shells();
		assert(shell && !others.length, JSON.stringify(await appProcesses()));
		assert.match(shell.args, /--mcp-hidden/, 'The companion starts Studio without showing its window.');
		assert.deepEqual(await readVisibleWindows(), [], 'Studio started by an AI app shows no window.');
		// A window shown a moment late counts too.
		await delay(2_000);
		assert.deepEqual(await readVisibleWindows(), [], 'Studio started by an AI app showed a window after starting.');
		assert.equal(data(await client.call('pixeldoll_overview'), 'pixeldoll_overview').version, release.version);
		await client.close();
	});

	await step('offline, the cached site still serves the instructions, tools and free calls', async (t) => {
		await stopApp();
		addresses = await block();
		const cut = await reachable();
		assert(cut.failed, `The firewall rules did not cut the site off: ${JSON.stringify(cut)}`);
		const client = await connect(t, 'Live check offline');
		assert.equal(client.initialize.instructions, await readFile(join(stateDirectory, 'instructions.md'), 'utf8'));
		assert.deepEqual(names(await client.tools()), names(fullTools), 'Offline, Studio lists the same tools from its cache.');
		assert.equal(data(await client.call('pixeldoll_overview'), 'pixeldoll_overview').version, release.version);
		const [demo] = data(await client.call('list_characters'), 'list_characters').characters;
		const inspected = data(await client.call('inspect_character', { detail: 'full', characterId: demo.id }), 'inspect_character');
		png(await client.call('render_frames', {
			characterId: demo.id, clipId: inspected.moves[0].id, directions: [inspected.directions[0].id], frames: [0], scale: 1
		}), 'render_frames offline');
		note('offline', { probe: cut });
		await client.close();
		await unblock(addresses);
		addresses = undefined;
		await until('the site to be reachable again', async () => (await reachable()).status, 60_000);
	});

	let keptCharacter;
	await step('installing again over the installed copy keeps everything', async (t) => {
		const before = await connect(t, 'Live check before reinstalling');
		keptCharacter = data(await before.call('copy_demo_character'), 'copy_demo_character').characterId;
		await before.close();
		await stopApp();
		// apt skips a package whose version is already installed unless told to reinstall it.
		await install(installer, { reinstall: true });
		assert.equal(await installedVersion(), version);
		assert(await exists(join(stateDirectory, 'enabled-v1')), 'Reinstalling turned AI access off.');
		const after = await connect(t, 'Live check after reinstalling');
		assert(data(await after.call('list_characters'), 'list_characters').characters.some(({ id }) => id === keptCharacter));
		await after.close();
	});

	if (linux) await step('upgrading the package while PixelDoll runs is reported, and a restart picks it up', async (t) => {
		// apt replaces the files of a running program. The running PixelDoll keeps working; an AI app is told to restart
		// it instead of being connected to a program that no longer matches the installed files.
		const client = await connect(t, 'Live check while running');
		assert.deepEqual(names(await client.tools()), names(fullTools));
		await client.close();
		await sudo('apt-get', 'install', '--yes', '--reinstall', '--no-install-recommends', installer);
		const stale = await connect(t, 'Live check after the package changed');
		const listed = await stale.request('tools/list');
		assert.match(listed.error?.message ?? JSON.stringify(listed), /PixelDoll was updated while it was running/);
		await stale.close();
		assert((await shells()).length, 'The running PixelDoll keeps running.');
		await stopApp();
		const fresh = await connect(t, 'Live check after restarting');
		assert.deepEqual(names(await fresh.tools()), names(fullTools));
		await fresh.close();
	});

	await step('uninstalling keeps the library unless the owner deletes it, and removes AI access and AI app setup', async (t) => {
		// Claude Code counts as installed when its command is on a known path, so uninstall has a setup entry to remove.
		const claudeConfig = join(home, '.claude.json');
		const claudeCommand = join(home, '.local/bin/claude');
		assert.equal(await exists(claudeConfig), false, `${claudeConfig} exists: this is not a clean machine.`);
		await mkdir(dirname(claudeCommand), { recursive: true });
		await writeFile(claudeCommand, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
		t.after(() => rm(claudeCommand, { force: true }));

		const uninstall = async ({ deleteData }) => {
			await stopApp();
			await launch();
			await openAiApps();
			await press('Add Claude Code', 60_000);
			await until('Claude Code to have PixelDoll', async () =>
				JSON.parse(await readFile(claudeConfig, 'utf8').catch(() => '{}')).mcpServers?.pixeldoll, 30_000);
			if (mac) await until('the tray menu', () => tryUi('menu', 'Uninstall PixelDoll…'), 30_000);
			else spawn(gui, ['--uninstall'], { stdio: 'ignore', detached: true }).unref();
			await press('Uninstall');
			if (deleteData) {
				await press('Delete…');
				await press('Delete');
			} else await press('Keep library');
			await until('PixelDoll to quit', async () => !(await shells()).length, 120_000);
			if (mac) await until('the app to move to the Trash', async () => !(await exists(bundle)), 30_000);
			else await sudo('apt-get', 'remove', '--yes', packageName);
			assert.equal(await exists(gui), false, 'PixelDoll is still installed.');
			assert.equal(await exists(join(stateDirectory, 'enabled-v1')), false, 'Uninstalling left AI access on.');
			assert.equal(await exists(join(stateDirectory, 'instructions.md')), false, 'Uninstalling left the cached site text.');
			const registered = JSON.parse(await readFile(claudeConfig, 'utf8').catch(() => '{}'));
			assert.equal(registered.mcpServers?.pixeldoll, undefined, 'Claude Code still starts PixelDoll.');
		};
		await uninstall({ deleteData: false });
		assert(await exists(library), 'Uninstalling without Delete removed the library.');
		await install(installer);
		const back = await connect(t, 'Live check after installing again');
		assert.equal(back.initialize.serverInfo.version, version);
		await back.close();
		// The first uninstall left its copy in the Trash, so the second one must add another.
		const trashed = async () => (await readdir(join(home, '.Trash'))).filter((name) => name.startsWith('PixelDoll')).length;
		const trashedBefore = mac ? await trashed() : 0;
		await uninstall({ deleteData: true });
		// PixelDoll deletes app data as it exits and once more when its WebKit helpers are gone (uninstall.rs).
		for (const path of appData) {
			try {
				await until(`Delete to remove ${path}`, async () => !(await exists(path)), 30_000);
			} catch {
				assert.fail(`${path} is left after Delete.`);
			}
		}
		if (mac) assert.equal(await trashed(), trashedBefore + 1, 'The app is not in the Trash.');
		note('uninstall', { stateLeft: await readdir(stateDirectory).catch(() => []) });
	});
});
