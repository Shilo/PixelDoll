import { createHash } from 'node:crypto';
import { cpSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin, Rolldown } from 'vite';

export interface PwaRelease {
	build: string;
	version: string;
	commit: string;
}
export interface PwaFile {
	path: string;
	hash: string;
	optional?: true;
	imageEditor?: true;
	locale?: string;
}
export const studioMusicAsset = /^assets\/studio-ambient-[^/]+\.flac$/;
export const toolCursorAsset =
	/^assets\/(?:tool-cursors-[^/]+\.(?:css|js)|tool-cursor-(?:aim|grab|grabbing)-[^/]+\.png)$/;
const IMAGE_EDITOR_MODULE = /[\\/]src[\\/]studio[\\/]UnifiedImageEditor\.svelte$/;
// The drawing surface is the same Pixiful editor in another frame: its files are cached with the image editor.
const DRAWING_EDITOR_MODULE = /[\\/]src[\\/]studio[\\/]DrawingEditor\.svelte$/;
const AUDIO_PLAYBACK_MODULE = /[\\/]src[\\/]studio[\\/]audioPlayback\.ts$/;
const APP_SOURCE = fileURLToPath(new URL('./src/', import.meta.url)).replaceAll('\\', '/');
/** Modules that exist only for the packaged or hosted desktop app, never for an ordinary browser. */
function isDesktopSource(id: string) {
	const path = id.split('?')[0]!.replaceAll('\\', '/');
	return /\/src\/(?:desktop\/|studio\/automation\/)/.test(path);
}

/**
 * Emitted files that only the desktop graph reaches. Desktop source chunks and their entry facades seed the
 * inventory. Shared vendor chunks, CSS, and assets stay in the web precache.
 */
export function desktopFiles(bundle: Rolldown.OutputBundle) {
	const chunks = Object.values(bundle).filter((entry) => entry.type === 'chunk');
	const appSources = (chunk: Rolldown.OutputChunk) =>
		chunk.moduleIds
			.map((id) => id.split('?')[0]!.replaceAll('\\', '/'))
			.filter((id) => id.startsWith(APP_SOURCE));
	const desktopChunks = new Set<Rolldown.OutputChunk>();
	for (const chunk of chunks)
		if (
			(appSources(chunk).length && appSources(chunk).every(isDesktopSource)) ||
			(appSources(chunk).length === 0 &&
				chunk.facadeModuleId &&
				isDesktopSource(chunk.facadeModuleId))
		)
			desktopChunks.add(chunk);
	// Follow source-less chunks only when all of their importers are in the desktop graph.
	const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
	const importers = new Map<string, string[]>();
	const dynamicImporters = new Map<string, string[]>();
	for (const chunk of chunks) {
		for (const file of chunk.imports)
			importers.set(file, [...(importers.get(file) ?? []), chunk.fileName]);
		for (const file of chunk.dynamicImports)
			dynamicImporters.set(file, [...(dynamicImporters.get(file) ?? []), chunk.fileName]);
	}
	const isDesktopChunk = (file: string) => {
		const chunk = byName.get(file);
		return !!chunk && desktopChunks.has(chunk);
	};
	let changed = true;
	while (changed) {
		changed = false;
		for (const chunk of chunks) {
			if (desktopChunks.has(chunk)) continue;
			// Only module-less facades and vendor chunks may follow their importers. A chunk with real web
			// sources stays in the web precache even when today its only static importer is a desktop chunk.
			const facade = appSources(chunk).length === 0;
			if (!facade) continue;
			const imported = importers.get(chunk.fileName) ?? [];
			const dynamicallyImported = dynamicImporters.get(chunk.fileName) ?? [];
			const onlyDesktopImporters =
				imported.length + dynamicallyImported.length > 0 &&
				[...imported, ...dynamicallyImported].every(isDesktopChunk);
			if (onlyDesktopImporters) {
				desktopChunks.add(chunk);
				changed = true;
			}
		}
	}
	// A static import from a web chunk would run desktop code (or fetch it) without the Tauri guard, and a
	// minifier can hide the edge from the string-based dist guard. Assert it on the actual bundle graph.
	for (const chunk of chunks) {
		if (desktopChunks.has(chunk)) continue;
		const leak = chunk.imports.find(isDesktopChunk);
		if (leak)
			throw new Error(
				`PWA: web chunk ${chunk.fileName} statically imports desktop chunk ${leak}; split the module instead`
			);
	}
	const desktop = new Set<string>();
	for (const chunk of desktopChunks) desktop.add(chunk.fileName);
	// Shared CSS and assets stay with the web precache; only files that no web chunk imports are warmed.
	const webCss = new Set<string>();
	const webAssets = new Set<string>();
	for (const chunk of chunks) {
		if (desktopChunks.has(chunk)) continue;
		for (const path of chunk.viteMetadata?.importedCss ?? []) webCss.add(path);
		for (const path of chunk.viteMetadata?.importedAssets ?? []) webAssets.add(path);
	}
	for (const chunk of desktopChunks) {
		for (const path of chunk.viteMetadata?.importedCss ?? [])
			if (!webCss.has(path)) desktop.add(path);
		for (const path of chunk.viteMetadata?.importedAssets ?? [])
			if (!webAssets.has(path)) desktop.add(path);
	}
	return desktop;
}

export function pwaCategory(path: string) {
	if (path === 'releases' || path.startsWith('releases/')) return 'releases';
	if (path.startsWith('assets/')) return 'asset';
	if (path === 'sw.js' || path === 'release.json') return 'metadata';
	return 'public';
}

export function copyReleaseFiles(source: string, outDir: string) {
	if (!existsSync(source)) return;
	cpSync(source, join(outDir, 'releases'), {
		recursive: true,
		filter: (path) => !['reverts.json', 'schedule.json', 'source.json'].includes(basename(path))
	});
}

/** Public URLs need a release identity too: unlike Vite chunks their names do not contain a content hash. */
export function revisionPath(path: string, build: string) {
	return pwaCategory(path) === 'public' ? `${path}?pd-build=${encodeURIComponent(build)}` : path;
}

export function revisionHtml(html: string, build: string) {
	return html
		.replace(
			/\b(src|href)=(['"])((?:\.\/)?(?:appearance\.js|favicon\.(?:svg|ico)|manifest\.webmanifest|(?:brand|icons\/pwa)\/[^'"?#]+))\2/g,
			(_, attribute: string, quote: string, path: string) =>
				`${attribute}=${quote}${revisionPath(path, build)}${quote}`
		)
		.replace('</head>', `<script src="./${revisionPath('install.js', build)}"></script>\n</head>`);
}

/** Keep shared dependencies required, including dependencies reached through other lazy screens. */
function imageEditorAssets(bundle: Rolldown.OutputBundle) {
	const chunks = Object.values(bundle).filter((entry) => entry.type === 'chunk');
	const editor = chunks.find((chunk) => IMAGE_EDITOR_MODULE.test(chunk.facadeModuleId ?? ''));
	if (!editor?.isDynamicEntry || editor.isEntry)
		throw new Error('PWA: expected one dynamically imported image editor entry');
	const drawing = chunks.find((chunk) => DRAWING_EDITOR_MODULE.test(chunk.facadeModuleId ?? ''));
	if (!drawing?.isDynamicEntry || drawing.isEntry)
		throw new Error('PWA: expected one dynamically imported drawing editor entry');
	const editors = [editor.fileName, drawing.fileName];
	function visit(path: string, seen: Set<string>, stop: readonly string[] = []) {
		const entry = bundle[path];
		if (!entry || stop.includes(path) || seen.has(path)) return;
		seen.add(path);
		if (entry.type === 'chunk') {
			for (const dependency of entry.imports) visit(dependency, seen, stop);
			for (const dependency of entry.dynamicImports) visit(dependency, seen, stop);
		}
		for (const asset of entry.viteMetadata?.importedCss ?? []) visit(asset, seen, stop);
		for (const asset of entry.viteMetadata?.importedAssets ?? []) visit(asset, seen, stop);
	}
	const shared = new Set<string>();
	for (const chunk of chunks) if (chunk.isEntry) visit(chunk.fileName, shared, editors);
	if (
		chunks.some(
			(chunk) => shared.has(chunk.fileName) && editors.some((path) => chunk.imports.includes(path))
		)
	)
		throw new Error('PWA: an image editor is a static dependency of another app chunk');
	const editorOnly = new Set<string>();
	for (const path of editors) visit(path, editorOnly);
	return new Set([...editorOnly].filter((path) => !shared.has(path)));
}

/** Keep optional assets in the verified inventory so they can be cached on demand. */
export function emitPwa(
	outDir: string,
	release: PwaRelease,
	locales = new Map<string, string>(),
	audioChunk?: string,
	imageEditor = new Set<string>(),
	desktop = new Set<string>()
) {
	const manifestPath = join(outDir, 'manifest.webmanifest');
	const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { icons: { src: string }[] };
	for (const icon of manifest.icons)
		icon.src = revisionPath(icon.src.split('?')[0]!, release.build);
	writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

	const files: PwaFile[] = [];
	const desktopEntries: PwaFile[] = [];
	function walk(directory: string, prefix = '') {
		for (const name of readdirSync(directory).sort()) {
			const path = prefix + name,
				absolute = join(directory, name);
			const category = pwaCategory(path);
			// Social crawlers request the share card directly. Studio never displays it.
			if (category === 'releases' || category === 'metadata' || path === 'og.png') continue;
			if (statSync(absolute).isDirectory()) walk(absolute, path + '/');
			else {
				const locale = locales.get(path);
				const file: PwaFile = {
					path: revisionPath(path, release.build),
					hash: createHash('sha256').update(readFileSync(absolute)).digest('hex'),
					...(locale ||
					studioMusicAsset.test(path) ||
					toolCursorAsset.test(path) ||
					path === audioChunk ||
					imageEditor.has(path)
						? { optional: true }
						: {}),
					...(locale ? { locale } : {}),
					...(imageEditor.has(path) ? { imageEditor: true } : {})
				};
				// Desktop files are warmed by the shell after it detects the Tauri bridge, never installed.
				if (desktop.has(path)) desktopEntries.push(file);
				else files.push(file);
			}
		}
	}
	walk(outDir);
	if (!files.some((file) => file.path === revisionPath('index.html', release.build)))
		throw new Error('PWA: index.html is missing');
	const source = readFileSync(new URL('./pwa-worker.js', import.meta.url), 'utf8');
	writeFileSync(
		join(outDir, 'sw.js'),
		`const RELEASE = ${JSON.stringify(release)};\nconst FILES = ${JSON.stringify(files)};\nconst DESKTOP_FILES = ${JSON.stringify(desktopEntries)};\n${source}`
	);
	writeFileSync(join(outDir, 'release.json'), JSON.stringify(release) + '\n');
	return files;
}

export function pwaBuild(release: PwaRelease): Plugin {
	let outDir: string;
	let splitDesktopFiles: boolean;
	return {
		name: 'pixeldoll-pwa',
		apply: 'build',
		enforce: 'post',
		configResolved: (config) => {
			outDir = resolve(config.root, config.build.outDir);
			splitDesktopFiles = config.mode !== 'webmcp';
		},
		transformIndexHtml: {
			order: 'post',
			handler: (html) => revisionHtml(html, release.build)
		},
		writeBundle: (_, bundle) => {
			const chunks = Object.values(bundle).filter((entry) => entry.type === 'chunk');
			const imported = new Set(chunks.flatMap((chunk) => chunk.imports));
			const locales = new Map<string, string>();
			for (const chunk of chunks) {
				if (
					!chunk.isDynamicEntry ||
					chunk.isEntry ||
					imported.has(chunk.fileName) ||
					chunk.imports.length ||
					chunk.dynamicImports.length ||
					chunk.moduleIds.length !== 1
				)
					continue;
				const locale = /[\\/]src[\\/]locales[\\/]([\w-]+)\.json$/.exec(chunk.moduleIds[0]!)?.[1];
				if (locale && locale !== 'en') locales.set(chunk.fileName, locale);
			}
			const audioChunks = chunks.filter((chunk) =>
				chunk.moduleIds.some((id) => AUDIO_PLAYBACK_MODULE.test(id))
			);
			const audio = audioChunks[0];
			const music = Object.values(bundle).filter(
				(entry) => entry.type === 'asset' && studioMusicAsset.test(entry.fileName)
			);
			if (music.length !== 1) throw new Error('PWA: expected one content-hashed Studio soundtrack');
			if (
				audioChunks.length !== 1 ||
				!audio?.isDynamicEntry ||
				audio.isEntry ||
				!AUDIO_PLAYBACK_MODULE.test(audio.facadeModuleId ?? '') ||
				imported.has(audio.fileName) ||
				audio.imports.some((path) => locales.has(path))
			)
				throw new Error('PWA: expected one lazy audio playback chunk with only required imports');
			// Browser tests build without the real release notes, so a published release never opens What's new in an
			// unrelated test; release tests serve their own fixtures (scripts/e2e.mjs sets E2E_QUEUED).
			if (process.env.E2E_QUEUED !== '1')
				copyReleaseFiles(fileURLToPath(new URL('../releases/', import.meta.url)), outDir);
			// The explicit WebMCP build includes its browser automation in the normal offline inventory.
			emitPwa(
				outDir,
				release,
				locales,
				audio.fileName,
				imageEditorAssets(bundle),
				splitDesktopFiles ? desktopFiles(bundle) : undefined
			);
		}
	};
}
