// Part of `npm run build` (and so CI): fails if the build folder (dist/, or an e2e run's own, dist-dir.ts) carries dev
// or agent-key code, an .env file or a source map (file or inline). Prints file names only, never the matched content.
// One root build ships the browser app plus lazily imported desktop chunks; the web guard proves that desktop files
// stay out of the installable inventory and are never referenced or preloaded by the browser shell.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, sep } from 'node:path';
import { distDir } from '../dist-dir.ts';
import { pwaCategory, studioMusicAsset, toolCursorAsset } from '../pwa-build.ts';
import { SYNC_CONFIG } from '../src/lib/sync/config.ts';

// Historical names are leak indicators, not a list of permitted environment references. resolveAgentKey covers any name.
const MARKERS = [
	'resolveAgentKey',
	'PIXELLAB_SECRET',
	'__dev',
	'pixellab-key',
	'PIXELLAB_API_KEY_AGENT_DEV',
	'__AGENT_API_BASE__',
	'localhost:8000',
	'PIXELLAB_TOKEN_AGENT_DEV',
	'PIXELLAB_API_KEY',
	'API_KEY_OVERRIDE',
	'DEV_API_KEY',
	'devkey',
	'pixeldoll.agentKey',
	'pixeldoll.agentSync',
	'pixeldoll.devSyncConfig',
	'SYNC_TEST_REFRESH_TOKEN',
	'sync-credentials',
	'agent-badge',
	'sourceMappingURL',
	'#/selftest',
	'#/dev',
	'Verifying the PixelDoll update'
];
const SYNC_CODE = [
	'pixeldoll-sync/1',
	'googleapis.com',
	'dropboxapi.com',
	'code_challenge',
	'github.com/login/oauth',
	'/github/refresh'
];
const DEV_UI = ['data-local-developer-rigs', '8-dir held dress: every direction dressed once'];
// The hosted tool dispatcher and its download listener exist only in a desktop chunk.
const DESKTOP_HANDLER = ['desktop_next', 'pixeldoll-download-finished'];
// Native settings commands belong to the lazy desktop graph.
const NATIVE_SETTINGS_COMMANDS = [
	'desktop_clients',
	'desktop_register_client',
	'desktop_set_enabled',
	'desktop_setup'
];
const bad = [];
let startupPolicies = 0;
const desktop = process.argv.includes('--desktop-isolated');
const dist = desktop ? '../desktop/dist-isolated' : distDir();

function inventory(source, name) {
	const value = new RegExp(`^const ${name} = (.*);$`, 'm').exec(source)?.[1];
	if (value === undefined) return undefined;
	try {
		return JSON.parse(value);
	} catch {
		return undefined;
	}
}

let files;
let desktopEntries;
if (!desktop) {
	const worker = readFileSync(join(dist, 'sw.js'), 'utf8');
	files = inventory(worker, 'FILES');
	desktopEntries = inventory(worker, 'DESKTOP_FILES');
	if (!Array.isArray(files) || !Array.isArray(desktopEntries))
		bad.push(`${join(dist, 'sw.js')}: missing or malformed offline inventory`);
}
const webPaths = new Set((files ?? []).map((file) => file.path.split('?')[0]));
const desktopPaths = new Set((desktopEntries ?? []).map((file) => file.path.split('?')[0]));
let hasDesktopHandler = false;

const html = join(dist, 'index.html');
if (!desktop && SYNC_CONFIG.tokenEndpoint) {
	const endpoint = URL.parse(SYNC_CONFIG.tokenEndpoint);
	const connectSources = readFileSync(html, 'utf8')
		.match(/\bconnect-src\s+([^;"]+)/)?.[1]
		.split(/\s+/);
	if (!endpoint || endpoint.protocol !== 'https:' || !connectSources?.includes(endpoint.origin))
		bad.push(`${html}: add the HTTPS Cloud Sync token endpoint origin to connect-src`);
}
for (const rel of readdirSync(dist, { recursive: true })) {
	const file = join(dist, rel);
	if (!statSync(file).isFile()) continue;
	const name = basename(file);
	const path = rel.split(sep).join('/');
	const category = pwaCategory(path);
	const isDesktopFile = desktopPaths.has(path);
	if (category === 'releases' && ['reverts.json', 'source.json', 'schedule.json'].includes(name))
		bad.push(`${file}: private release metadata`);
	if (name.startsWith('.env')) bad.push(`${file}: .env file`);
	else if (name.endsWith('.map')) bad.push(`${file}: source map`);
	else if (name === 'update.html') bad.push(`${file}: retired update page`);
	else if (name === 'settings.html') bad.push(`${file}: retired native settings page`);
	else {
		const text = readFileSync(file, 'latin1');
		if (MARKERS.some((m) => text.includes(m))) bad.push(`${file}: dev or agent-key marker`);
		if (DEV_UI.some((m) => text.includes(m))) bad.push(`${file}: developer UI or self-test`);
		if (category === 'asset' && name.endsWith('.js')) {
			if (!desktop && !isDesktopFile && DESKTOP_HANDLER.some((marker) => text.includes(marker)))
				bad.push(`${file}: desktop handler in the web build`);
			if (
				!desktop &&
				!isDesktopFile &&
				NATIVE_SETTINGS_COMMANDS.some((command) => text.includes(command))
			)
				bad.push(`${file}: native settings command in the web build`);
			if (!desktop && !isDesktopFile && text.includes('PixelDoll: WebMCP did not register'))
				bad.push(`${file}: WebMCP browser adapter in the ordinary web inventory`);
			if (isDesktopFile && text.includes('desktop_next')) hasDesktopHandler = true;
		}
		// Cloud Sync loads only by dynamic import (lib/sync/connection.ts): startup code never carries the engine, adapters or
		// sign-in.
		if (
			/^(?:bootstrap|index)-.*\.js$/.test(name) &&
			SYNC_CODE.some((marker) => text.includes(marker))
		)
			bad.push(`${file}: Cloud Sync code in the startup bundle`);
		if (category === 'asset' && name.startsWith('startup-update-') && name.endsWith('.js')) {
			if (text.includes('pixeldoll.startupUpdate:')) startupPolicies++;
			const imports = [...text.matchAll(/\b(?:from|import)\s*["'`]([^"'`]+)["'`]/g)].map(
				(match) => match[1]
			);
			// This code must run before bootstrap, never pull in credentials, storage, or the mounted app.
			if (
				imports.some((path) => !path.startsWith('./startup-update-')) ||
				/\bimport\s*\(/.test(text) ||
				text.includes('pixellabApiKey') ||
				text.includes('indexedDB')
			)
				bad.push(`${file}: startup observation is not isolated`);
		}
	}
}

if (desktop) {
	const html = readFileSync(join(dist, 'index.html'), 'utf8');
	if (existsSync(join(dist, 'sw.js')) || /rel=["']manifest|src=["'][^"']*install\.js/.test(html))
		bad.push(`${dist}: desktop must have no PWA installation or service worker`);
} else {
	const entries = desktopEntries ?? [];
	if (!entries.length) bad.push(`${dist}: desktop graph is missing from the single build`);
	if (!hasDesktopHandler) bad.push(`${dist}: desktop tool dispatcher is missing`);
	else {
		const validHash = (file) => /^[a-f0-9]{64}$/.test(file.hash);
		const overlaps = [...webPaths].filter((path) => desktopPaths.has(path));
		if (overlaps.length)
			bad.push(`${dist}: desktop files are in the web inventory: ${overlaps.join(', ')}`);
		if (!entries.every(validHash))
			bad.push(`${join(dist, 'sw.js')}: desktop inventory has an invalid hash`);
		// A web chunk must not pull a desktop chunk in through a static import.
		const desktopNames = new Set(
			[...desktopPaths].filter((path) => path.endsWith('.js')).map((path) => basename(path))
		);
		for (const path of webPaths) {
			if (!path.endsWith('.js')) continue;
			const text = readFileSync(join(dist, path), 'latin1');
			const imports = [...text.matchAll(/\b(?:from|import)\s*["'`]\.\/([^"'`]+)["'`]/g)].map(
				(match) => basename(match[1] ?? '')
			);
			if (imports.some((name) => desktopNames.has(name)))
				bad.push(`${join(dist, path)}: web chunk statically imports a desktop chunk`);
		}
		const html = join(dist, 'index.html');
		const resources = [
			...readFileSync(html, 'utf8').matchAll(/\b(?:src|href)=["']([^"']+)["']/g)
		].map(([, path]) => path.replace(/^\.?\//, '').split('?')[0]);
		const preloaded = resources.filter((path) => path && desktopPaths.has(path));
		if (preloaded.length) bad.push(`${html}: preloads desktop files: ${preloaded.join(', ')}`);
	}
	checkPwa();
}

function checkPwa() {
	if (startupPolicies !== 1)
		bad.push(`${join(dist, 'assets')}: missing or duplicated isolated startup policy`);
	try {
		const worker = join(dist, 'sw.js');
		const inventory = files;
		if (
			inventory.some(({ path }) =>
				['releases', 'metadata'].includes(pwaCategory(path.split('?')[0]))
			)
		)
			bad.push(
				`${worker}: release notes and deployment metadata must stay outside the offline inventory`
			);
		const expected = readdirSync(new URL('../src/locales/', import.meta.url))
			.filter((name) => name.endsWith('.json') && name !== 'en.json')
			.map((name) => name.slice(0, -5))
			.sort();
		const locales = inventory.filter((file) => Object.hasOwn(file, 'locale'));
		const validHash = (file) => /^[a-f0-9]{64}$/.test(file.hash);
		if (
			JSON.stringify(locales.map((file) => file.locale).sort()) !== JSON.stringify(expected) ||
			locales.some(
				(file) =>
					file.optional !== true || !/^assets\/[^/]+\.js$/.test(file.path) || !validHash(file)
			) ||
			new Set(locales.map((file) => file.path)).size !== locales.length
		)
			bad.push(`${worker}: expected exactly one verified optional chunk per non-English locale`);
		const audio = inventory.filter(
			(file) =>
				file.optional === true &&
				!Object.hasOwn(file, 'locale') &&
				!Object.hasOwn(file, 'imageEditor') &&
				!toolCursorAsset.test(file.path)
		);
		const music = audio.find((file) => studioMusicAsset.test(file.path));
		const playback = audio.find((file) => /^assets\/[^/]+\.js$/.test(file.path));
		if (audio.length !== 2 || !playback || !music || !audio.every(validHash))
			bad.push(
				`${worker}: expected verified optional playback JavaScript and content-hashed music`
			);
		const editor = inventory.filter((file) => Object.hasOwn(file, 'imageEditor'));
		if (
			editor.filter((file) => /^assets\/UnifiedImageEditor-[^/]+\.js$/.test(file.path)).length !==
				1 ||
			editor.some(
				(file) =>
					file.imageEditor !== true ||
					file.optional !== true ||
					!file.path.startsWith('assets/') ||
					!validHash(file)
			)
		)
			bad.push(`${worker}: expected verified optional files for one image editor entry`);
		const html = join(dist, 'index.html');
		const resources = [
			...readFileSync(html, 'utf8').matchAll(/\b(?:src|href)=["']([^"']+)["']/g)
		].map(([, path]) => path.replace(/^\.?\//, '').split('?')[0]);
		if (
			(music && resources.includes(music.path)) ||
			(playback && resources.includes(playback.path))
		)
			bad.push(`${html}: optional audio is referenced by the app shell`);
		if (editor.some((file) => resources.includes(file.path)))
			bad.push(`${html}: an optional editor file is referenced by the app shell`);
		const cursors = inventory.filter((file) => toolCursorAsset.test(file.path));
		if (
			cursors.filter((file) => file.path.endsWith('.png')).length !== 3 ||
			cursors.filter((file) => file.path.endsWith('.css')).length !== 1 ||
			cursors.some(
				(file) => file.optional !== true || !validHash(file) || resources.includes(file.path)
			)
		)
			bad.push(`${worker}: expected three verified on-demand tool cursors and their stylesheet`);
	} catch {
		bad.push(`${join(dist, 'sw.js')}: missing or malformed offline inventory`);
	}
}

if (bad.length) {
	console.error(`dist guard: ${bad.length} problem(s) in ${dist}/\n${bad.join('\n')}`);
	process.exit(1);
}
console.log(`dist guard: ${dist}/ clean`);
