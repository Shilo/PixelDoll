// Part of `npm run build` (and so CI): fails if the build folder (dist/, or an e2e run's own, dist-dir.ts) carries dev
// or agent-key code, an .env file or a source map (file or inline). Prints file names only, never the matched content.
// Same check as PixelLab Backpack's scripts/dist-guard.mjs. Pages also checks both emitted module graphs in memory.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { distDir } from '../dist-dir.ts';
import { pwaCategory, studioMusicAsset } from '../pwa-build.ts';

// Desktop uses these modules for its shell integration, translations, and tool dispatcher.
const DESKTOP_ADDITIONS = /^(?:desktop|locales\/desktop|studio\/automation)\//;
// The browser WebMCP harness and the native-only settings window have separate entry points.
const HOSTED_EXCLUSIONS = new Set([
	'desktop/settings-entry.ts',
	'desktop/ui/AiSettingsWindow.svelte',
	'desktop/ui/ConnectAiApps.svelte',
	'studio/automation/bridge.ts'
]);

async function buildPages() {
	const { build, normalizePath } = await import('vite');
	const source = normalizePath(fileURLToPath(new URL('../src/', import.meta.url)));
	const checkDist = (...args) =>
		execFileSync(process.execPath, [fileURLToPath(import.meta.url), ...args], { stdio: 'inherit' });
	const emittedModules = async (mode) => {
		const result = await build({ mode });
		if (!('output' in result)) throw new Error(`Expected a single Vite output for ${mode}`);
		const paths = new Set();
		for (const chunk of result.output) {
			if (chunk.type !== 'chunk') continue;
			for (const id of Object.keys(chunk.modules)) {
				const path = normalizePath(id).split('?')[0];
				if (path.startsWith(source)) paths.add(path.slice(source.length));
			}
		}
		if (!paths.has('main.ts') || !paths.has('bootstrap.ts'))
			throw new Error(`Missing Studio entry modules in the ${mode} Vite output`);
		return paths;
	};
	const web = await emittedModules('production');
	checkDist();
	const hosted = await emittedModules('desktop-live');
	if (!hosted.has('desktop/live.ts')) throw new Error('Missing hosted Desktop entry module');
	const missing = [...web].filter((path) => !hosted.has(path)).sort();
	const unexpected = [...hosted]
		.filter(
			(path) => HOSTED_EXCLUSIONS.has(path) || (!web.has(path) && !DESKTOP_ADDITIONS.test(path))
		)
		.sort();
	if (missing.length || unexpected.length)
		throw new Error(
			[
				'Pages module graph differs:',
				...missing.map((path) => `Missing from hosted Desktop: src/${path}`),
				...unexpected.map((path) => `Unexpected in hosted Desktop: src/${path}`)
			].join('\n')
		);
	console.log(`Pages module graph: hosted Desktop includes all ${web.size} web source modules`);
	checkDist('--desktop-live');
}

if (process.argv.includes('--pages')) {
	await buildPages();
	process.exit(0);
}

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
	'agent-badge',
	'sourceMappingURL',
	'#/selftest',
	'#/dev',
	'Verifying the PixelDoll update'
];
const DEV_UI = ['data-local-developer-rigs', '8-dir held dress: every direction dressed once'];
const AUTOMATION = [
	'desktop_next',
	'desktop_prepare_reload',
	'desktop_build',
	'pixeldoll-download-finished',
	'https://pixeldoll.app/releases/desktop.json',
	'__TAURI__',
	'__TAURI_INTERNALS__',
	'pixeldoll_overview'
];
const NATIVE_SETTINGS_COMMANDS = [
	'desktop_clients',
	'desktop_register_client',
	'desktop_set_enabled',
	'desktop_setup'
];
const bad = [];
let startupPolicies = 0;
const isolatedDesktop = process.argv.includes('--desktop-isolated');
const desktop = isolatedDesktop || process.argv.includes('--desktop');
const desktopLive = process.argv.includes('--desktop-live');
const webDist = distDir();
const dist = desktop
	? `../desktop/dist${isolatedDesktop ? '-isolated' : ''}`
	: desktopLive
		? join(webDist, 'desktop')
		: webDist;
let hasDesktopAutomation = false;
for (const rel of readdirSync(dist, { recursive: true })) {
	const file = join(dist, rel);
	if (!statSync(file).isFile()) continue;
	const name = basename(file);
	const category = pwaCategory(rel.split(sep).join('/'));
	if (category === 'releases' && ['reverts.json', 'source.json', 'schedule.json'].includes(name))
		bad.push(`${file}: private release metadata`);
	if (name.startsWith('.env')) bad.push(`${file}: .env file`);
	else if (name.endsWith('.map')) bad.push(`${file}: source map`);
	else if (name === 'update.html') bad.push(`${file}: retired update page`);
	else if (desktopLive && name === 'settings.html') bad.push(`${file}: native settings page`);
	else {
		const text = readFileSync(file, 'latin1');
		if (MARKERS.some((m) => text.includes(m))) bad.push(`${file}: dev or agent-key marker`);
		if (DEV_UI.some((m) => text.includes(m))) bad.push(`${file}: developer UI or self-test`);
		if (category === 'asset' && name.endsWith('.js')) {
			if (!desktop && !desktopLive && AUTOMATION.some((marker) => text.includes(marker)))
				bad.push(`${file}: desktop or agent automation code in the web build`);
			if (desktopLive && text.includes('desktop_next')) hasDesktopAutomation = true;
			if (desktopLive && NATIVE_SETTINGS_COMMANDS.some((command) => text.includes(command)))
				bad.push(`${file}: native settings command in hosted Desktop`);
		}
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
if (desktopLive) {
	if (!hasDesktopAutomation) bad.push(`${dist}: missing desktop automation`);
	const hostedEntry = join(dist, 'index.html');
	if (
		!/<meta\b(?=[^>]*\bname=["']robots["'])(?=[^>]*\bcontent=["'][^"']*\bnoindex\b)[^>]*>/i.test(
			readFileSync(hostedEntry, 'utf8')
		)
	)
		bad.push(`${hostedEntry}: missing robots noindex`);
	const webWorker = join(webDist, 'sw.js');
	const webEntry = join(webDist, 'index.html');
	if (
		/"path":"desktop\//.test(readFileSync(webWorker, 'utf8')) ||
		/\b(?:src|href)=["'](?:\.\/|\/)?desktop\//.test(readFileSync(webEntry, 'utf8'))
	)
		bad.push(`${webDist}: desktop files are in the web inventory or entry`);
	const origin = 'https://pixeldoll.app';
	const isHostedDesktopUrl = (value) => {
		const url = URL.parse(value, origin);
		return url?.origin === origin && /^\/desktop(?:\/|$)/.test(url.pathname);
	};
	const manifest = join(webDist, 'manifest.webmanifest');
	let manifestReferencesDesktop = false;
	JSON.parse(readFileSync(manifest, 'utf8'), (_, value) => {
		if (typeof value === 'string' && isHostedDesktopUrl(value)) manifestReferencesDesktop = true;
		return value;
	});
	if (manifestReferencesDesktop) bad.push(`${manifest}: references hosted Desktop`);
	const sitemap = join(webDist, 'sitemap.xml');
	if (
		existsSync(sitemap) &&
		[...readFileSync(sitemap, 'utf8').matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gi)].some(([, url]) =>
			isHostedDesktopUrl(url)
		)
	)
		bad.push(`${sitemap}: references hosted Desktop`);
}
function checkPwa() {
	if (startupPolicies !== 1)
		bad.push(`${join(dist, 'assets')}: missing or duplicated isolated startup policy`);
	try {
		const worker = join(dist, 'sw.js');
		const inventory = JSON.parse(/^const FILES = (.*);$/m.exec(readFileSync(worker, 'utf8'))?.[1]);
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
			(file) => file.optional === true && !Object.hasOwn(file, 'locale')
		);
		const music = audio.find((file) => studioMusicAsset.test(file.path));
		const playback = audio.find((file) => /^assets\/[^/]+\.js$/.test(file.path));
		if (audio.length !== 2 || !playback || !music || !audio.every(validHash))
			bad.push(
				`${worker}: expected verified optional playback JavaScript and content-hashed music`
			);
		const html = join(dist, 'index.html');
		const resources = [
			...readFileSync(html, 'utf8').matchAll(/\b(?:src|href)=["']([^"']+)["']/g)
		].map(([, path]) => path.replace(/^\.?\//, '').split('?')[0]);
		if (
			(music && resources.includes(music.path)) ||
			(playback && resources.includes(playback.path))
		)
			bad.push(`${html}: optional audio is referenced by the app shell`);
	} catch {
		bad.push(`${join(dist, 'sw.js')}: missing or malformed offline inventory`);
	}
}
if (desktop) {
	const html = readFileSync(join(dist, 'index.html'), 'utf8');
	if (existsSync(join(dist, 'sw.js')) || /rel=["']manifest|src=["'][^"']*install\.js/.test(html))
		bad.push(`${dist}: desktop must have no PWA installation or service worker`);
} else checkPwa();
if (bad.length) {
	console.error(`dist guard: ${bad.length} problem(s) in ${dist}/\n${bad.join('\n')}`);
	process.exit(1);
}
console.log(`dist guard: ${dist}/ clean`);
