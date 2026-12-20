// Download ZIP in the ⋮ menus: one click, no format choice. PNG + JSON works in any engine with a little code, and its
// editable copy imports back into PixelDoll; engine formats stay in Export.
import type { buildExport, Look } from '../lib/export/build.ts';
import { downloadFilename, exportZipFilename } from '../lib/export/download-filename.ts';
import { lazy, LoadError } from '../lib/lazy.ts';
import { readExportSettings } from '../lib/store/export-settings.ts';
import { loadProjectRecord, readStoredImage, type StoredProject } from '../lib/store/project.ts';
import { isRpgMaker, type Engine, type Manifest, type Project } from '../lib/store/manifest.ts';
import { automationEnabled } from '../lib/renderer.ts';
import { displayMove } from './displayMove.ts';
import {
	currentLook,
	lookOf,
	lookWithSharedPreviews,
	doc,
	store,
	readCharacterForExport,
	toast
} from './state.svelte.ts';
import { errorTranslation, message, type Message } from '../lib/message.ts';
import type { DownloadAction, DownloadStep } from '../lib/report/report.ts';
import { playAudioCue } from './audio.svelte.ts';
import { exportPlayRoles } from './experience/liveViews.ts';
import { exportMountPair } from './mountExportPair.ts';
import { exportActionLayering } from './exportLayering.ts';

/** The saved record's rig data, so the ZIP imports back as an editable character (the demo has none). `build` names the app
 *  that wrote the file, for diagnosing a report; an import never reads it. */
export const editableData = (rec: StoredProject | undefined) =>
	rec
		? {
				character: rec.character,
				skeletons: rec.skeletons,
				rigQa: rec.rigQa,
				standingRevisions: rec.standingRevisions,
				bodyFitting: rec.bodyFitting,
				build: `${__APP_VERSION__} (${__APP_COMMIT__})`
			}
		: undefined;

export function saveFile(bytes: Uint8Array, filename: string, type: string) {
	const a = document.createElement('a');
	a.href = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
	a.download = filename;
	a.click();
	setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
	playAudioCue('export');
}
export const saveZip = (bytes: Uint8Array, filename: string) =>
	saveFile(bytes, filename, 'application/zip');

/** Fix frames' files: one item's (or the body's) frames in one move of project `p`, as stored (original colors), one PNG
 *  per layer whose name says the layer, and the names a ZIP of them is called by. */
export async function frameFiles(p: Project, item: Manifest['items'][number], anim: string) {
	const [{ frameSheets, layerSuffix }, { encodePngBytes }] = await Promise.all([
		lazy(() => import('../lib/frames/fix.ts')),
		lazy(() => import('../lib/image/pngraw.ts'))
	]);
	const m = p.manifest;
	const names = [m.name, item.name, displayMove(anim, m.rig.animations)];
	const files = await Promise.all(
		frameSheets(p, item.id, anim).map(async ({ layerId, image }) => ({
			name: downloadFilename(names, `${layerSuffix(item, layerId)}.png`),
			data: await encodePngBytes(image)
		}))
	);
	return { files, names };
}

/** Fix frames: the open character's frames of one item (or the body) and move: one PNG, or a ZIP of one PNG per layer. */
export async function downloadFrames(itemId: string, anim: string) {
	const p = store.project,
		m = p?.manifest,
		item = m?.items.find((i) => i.id === itemId);
	if (!p || !m || !item) return;
	try {
		const { files, names } = await frameFiles(p, item, anim);
		if (files.length === 1) saveFile(files[0].data, files[0].name, 'image/png');
		else {
			const { zip } = await lazy(() => import('../lib/store/zip.ts'));
			saveZip(await zip(files), downloadFilename(names, '.zip'));
		}
	} catch (e) {
		downloadFailed('frames', item.name, e);
	}
}

/** The open character as it looks now, or another one as it was last saved. Shared with project folder publishing. */
export type DownloadSource = {
	/** The character's id, also for the bundled demo, which has no saved record. */
	id: string;
	project: Project;
	look: Look;
	record?: StoredProject;
	/** How many of a saved character's images could not be read. */
	missingImages?: number;
};

export async function exportSource(
	projectId: string,
	includePreview = false,
	savedOnly = false
): Promise<DownloadSource> {
	if (!savedOnly && projectId === doc.id && store.project && !doc.loading) {
		const live = store.project;
		const { project, look } = includePreview
			? lookWithSharedPreviews(live)
			: { project: live, look: currentLook(live.manifest) };
		return {
			id: projectId,
			project: { ...project, manifest: structuredClone(project.manifest) },
			record: store.exportRecord,
			look
		};
	}
	const r = await readCharacterForExport(projectId);
	if (savedOnly && r.dressUnread) throw new Error('Could not read the saved outfit');
	const outfit = r.current ?? r.project.manifest.presets[0];
	return {
		id: projectId,
		project: r.project,
		record: r.record,
		look: lookOf(r.project.manifest, { ...outfit?.items }, { ...outfit?.variants }),
		missingImages: 'missingImages' in r ? r.missingImages : undefined
	};
}

/** Every quick ZIP loads the export builder through this one import, and Studio prefetches it after startup: a dynamic import
 *  of a module that ExportSheet also imports statically gets its own small chunk, which ExportSheet's prefetch does not fetch,
 *  so a tab without the service worker would lose it when a deploy replaced the files. */
export const loadExportBuild = () => lazy(() => import('../lib/export/build.ts'));

/** Names the step a download is on, so its report can say where it failed. */
type MarkStep = (step: DownloadStep) => void;

export type CharacterZipOptions = {
	includeEditable?: boolean;
	directionStrips?: boolean;
	mirroredFrames?: boolean;
	dressedCharacterSheets?: boolean;
	/** Playback names (lowercase) that play once in this ZIP instead of Settings > Export. */
	playOnce?: string[];
	/** Cut the moving-attack fragments from the live view, as the Export sheet's Action layers. */
	actionLayers?: boolean;
	/** The walk Move an RPG Maker sheet steps through, instead of the first eligible one. */
	rpgMakerWalk?: string;
};

async function zipOf(
	{ id, project, look, record }: DownloadSource,
	mark: MarkStep,
	{
		engine,
		scope,
		zipOptions
	}: {
		engine?: Engine;
		scope?: Parameters<typeof buildExport>[1]['scope'];
		zipOptions?: CharacterZipOptions;
	} = {}
) {
	mark('builder');
	const { buildExport } = await loadExportBuild();
	mark('settings');
	const saved = await readExportSettings();
	const settings = zipOptions?.playOnce
		? { ...saved, playOnce: [...new Set(zipOptions.playOnce)].sort() }
		: saved;
	mark('build');
	// The rider's pose and seat follow the outfit this ZIP holds; one item or move ships without a mount.
	const outfitId = scope && 'outfitId' in scope ? scope.outfitId : undefined;
	const riding = outfitId
		? project.manifest.presets.find((preset) => preset.id === outfitId)?.items
		: scope
			? undefined
			: look.items;
	const r = await buildExport(project, {
		engine: engine ?? 'generic',
		baked: zipOptions?.dressedCharacterSheets ?? false,
		includeEditable: zipOptions?.includeEditable ?? true,
		directionStrips: zipOptions?.directionStrips ?? (engine ? settings.directionStrips : undefined),
		mirroredFrames: zipOptions?.mirroredFrames ?? settings.mirroredFrames,
		look,
		settings,
		projectData: editableData(record),
		readFrameArtwork: record && readStoredImage,
		roles: exportPlayRoles(id, project),
		mount: riding && !isRpgMaker(engine) ? await exportMountPair(id, project, riding) : undefined,
		rpgWalk: zipOptions?.rpgMakerWalk,
		actionLayering: exportActionLayering(
			id,
			project.manifest.rig.animations,
			!!zipOptions?.actionLayers
		),
		scope
	});
	return {
		zip: r.zip,
		// Repository publishing takes only the engine files, as Export's Commit to GitHub does.
		files: r.kind === 'requested' ? (r.withoutEditable ?? r.entries) : undefined,
		recovery: r.kind === 'recovery',
		hasNotes: r.warnings.length > 0,
		problem: r.problemMessage ?? r.problem
	};
}

const pending = new Set<string>();

function downloadFailed(
	action: DownloadAction,
	label: string | Message,
	error: unknown,
	step?: DownloadStep
) {
	console.error('download', action, step, error);
	// Catch-site evidence distinguishes a stale tab from a failed request in a page the worker already controls.
	let serviceWorkerControlled: boolean | undefined;
	if (error instanceof LoadError) {
		try {
			const worker = navigator.serviceWorker;
			if (worker) serviceWorkerControlled = worker.controller !== null;
		} catch (diagnosticError) {
			console.warn('Could not read service worker state for the download report.', diagnosticError);
		}
	}
	toast(errorTranslation(error) ?? message('download.failedRetry', { label }), {
		tone: 'danger',
		error,
		facts: { download: action, step, serviceWorkerControlled }
	});
}

/** A second click while the same ZIP is being prepared does nothing. */
async function download(
	action: DownloadAction,
	id: string,
	label: string,
	build: (
		mark: MarkStep
	) => Promise<Awaited<ReturnType<typeof zipOf>> & { names: string[]; engine?: Engine }>,
	signal?: AbortSignal,
	deliver?: CharacterZipDelivery
) {
	const reportDownloadResult = automationEnabled();
	const key = `${action}:${id}`;
	if (pending.has(key)) return reportDownloadResult ? 'pending' : undefined;
	pending.add(key);
	if (!signal) toast(message('download.preparing', { label }), { pending: true });
	let step: DownloadStep = 'source';
	try {
		const { zip, names, engine, recovery, hasNotes, problem } = await build(
			(next) => (step = next)
		);
		if (signal?.aborted) return 'canceled';
		if (!zip) {
			if (deliver) return 'failed';
			toast(problem ?? message('download.failed', { label }), {
				tone: 'danger',
				facts: { download: action, step }
			});
			return reportDownloadResult ? 'failed' : undefined;
		}
		step = 'save';
		const filename = exportZipFilename(names, recovery, engine);
		if (deliver) {
			await deliver({
				bytes: zip,
				filename,
				recovery,
				hasNotes
			});
			return recovery ? 'recovery' : 'saved';
		}
		saveZip(zip, filename);
		toast(
			recovery
				? message('download.recoveryStarted')
				: hasNotes
					? message('download.startedNotes')
					: message('download.started'),
			{ tone: recovery || hasNotes ? 'warning' : 'info' }
		);
		return reportDownloadResult ? (recovery ? 'recovery' : 'saved') : undefined;
	} catch (e) {
		if (deliver) throw e;
		if (signal?.aborted) return 'canceled';
		downloadFailed(action, label, e, step);
		return reportDownloadResult ? 'failed' : undefined;
	} finally {
		pending.delete(key);
	}
}

type CharacterZipDelivery = (artifact: {
	bytes: Uint8Array;
	filename: string;
	recovery: boolean;
	hasNotes: boolean;
}) => Promise<void>;
type ScopedZipDelivery = {
	characterId: string;
	source: DownloadSource;
	signal: AbortSignal;
	deliver: CharacterZipDelivery;
};

export function downloadCharacterZip(
	projectId: string,
	engine?: Engine,
	signal?: AbortSignal,
	deliver?: CharacterZipDelivery,
	zipOptions?: CharacterZipOptions
) {
	const name = store.projects.find((p) => p.id === projectId)?.name ?? 'Character';
	return download(
		'character',
		projectId,
		name,
		async (mark) => {
			const snapshot = await exportSource(projectId, true);
			return {
				...(await zipOf(snapshot, mark, { engine, zipOptions })),
				names: [snapshot.project.manifest.name],
				engine
			};
		},
		signal,
		deliver
	);
}

/** A character's export files for a GitHub commit and the folder name Export suggests, or why none could be built. */
export async function githubExportFiles(projectId: string, engine: Engine) {
	const snapshot = await exportSource(projectId, true);
	const built = await zipOf(snapshot, () => {}, { engine });
	return {
		files: built.files,
		fileId: characterZipId(snapshot.project.manifest),
		problem: built.problem
	};
}

export function downloadDirectionVersion(
	record: StoredProject,
	previous: NonNullable<StoredProject['directionVersions']>[number],
	confirmed?: Pick<ScopedZipDelivery, 'signal' | 'deliver'>
) {
	return download(
		'character',
		`${record.id}/${previous.savedAt}`,
		previous.manifest.name,
		async (mark) => {
			const { project, rec } = await loadProjectRecord({
				...record,
				...previous,
				standingRevisions: previous.standingRevisions,
				bodyFitting: undefined
			});
			const outfit = project.manifest.presets[0];
			return {
				...(await zipOf(
					{
						id: record.id,
						project,
						record: rec,
						look: lookOf(project.manifest, { ...outfit?.items }, { ...outfit?.variants })
					},
					mark
				)),
				names: [project.manifest.name, 'earlier-directions']
			};
		},
		confirmed?.signal,
		confirmed?.deliver
	);
}

/** An item of the open character, worn on the base body in its current colors. */
export function downloadItemZip(itemId: string, confirmed?: ScopedZipDelivery) {
	const projectId = confirmed?.characterId ?? doc.id;
	const sourceProject = confirmed?.source.project ?? store.project;
	const it = sourceProject?.manifest.items.find((i) => i.id === itemId);
	if (!it) return Promise.resolve();
	const variants = $state.snapshot(doc.variants);
	return download(
		'item',
		`${projectId}/${itemId}`,
		it.name,
		async (mark) => {
			const snapshot = confirmed?.source ?? (await exportSource(projectId));
			const source = confirmed ? snapshot : { ...snapshot, look: { ...snapshot.look, variants } };
			return {
				...(await zipOf(source, mark, { scope: { itemId } })),
				names: [snapshot.project.manifest.name, it.name]
			};
		},
		confirmed?.signal,
		confirmed?.deliver
	);
}

export function downloadOutfitZip(
	outfitId: string,
	options?: {
		source: DownloadSource;
		signal: AbortSignal;
		engine?: Engine;
		deliver?: CharacterZipDelivery;
		zipOptions?: CharacterZipOptions;
	}
) {
	const projectId = options?.source.id ?? doc.id;
	const project = options?.source.project ?? store.project;
	const outfit = project?.manifest.presets.find((preset) => preset.id === outfitId);
	if (!outfit) return Promise.resolve();
	return download(
		'outfit',
		`${projectId}/${outfitId}`,
		outfit.name,
		async (mark) => {
			const snapshot = options?.source ?? (await exportSource(projectId));
			const engine = options?.engine;
			return {
				...(await zipOf(snapshot, mark, {
					engine,
					scope: { outfitId },
					zipOptions: options?.zipOptions
				})),
				names: [snapshot.project.manifest.name, outfit.name],
				engine
			};
		},
		options?.signal,
		options?.deliver
	);
}

export function downloadMoveZip(moveId: string, confirmed?: ScopedZipDelivery) {
	const projectId = confirmed?.characterId ?? doc.id;
	const moves =
		confirmed?.source.project.manifest.rig.animations ??
		store.project?.manifest.rig.animations ??
		[];
	const label = displayMove(moveId, moves);
	return download(
		'move',
		`${projectId}/${moveId}`,
		label,
		async (mark) => {
			const snapshot = confirmed?.source ?? (await exportSource(projectId));
			return {
				...(await zipOf(snapshot, mark, { scope: { moveId } })),
				names: [snapshot.project.manifest.name, label]
			};
		},
		confirmed?.signal,
		confirmed?.deliver
	);
}

/** Every raw result PixelLab returned for the saved characters, before PixelDoll processed it, as returned, with the
 *  requests that bought them. Only requests still kept in the jobs ledger on this device can be included. Null when no
 *  image is kept; `without` counts the results that could not be included. */
export async function originalGenerationsArchive() {
	const [{ planOrigins, originalsZip }, { zip }, db, { listProjects }, { readableRecord }] =
		await Promise.all([
			lazy(() => import('../lib/pixellab/originals.ts')),
			lazy(() => import('../lib/store/zip.ts')),
			lazy(() => import('../lib/store/db.ts')),
			lazy(() => import('../lib/store/project.ts')),
			lazy(() => import('../lib/pixellab/queue.ts'))
		]);
	const characters = (await listProjects()).map((record) => ({
		name: record.manifest.name,
		manifest: record.manifest
	}));
	const jobs = (await db.all<unknown>('jobs')).flatMap((row) => readableRecord(row) ?? []);
	const plan = planOrigins(characters, jobs);
	const blobs = new Map<string, Blob | undefined>();
	const read = async (sha: string) => {
		if (!blobs.has(sha))
			try {
				blobs.set(sha, await db.getBlob(sha));
			} catch (e) {
				console.error('original generation image', sha, e);
				blobs.set(sha, undefined);
			}
		return blobs.get(sha);
	};
	const { entries, images, withoutImages } = await originalsZip(
		plan,
		(character, index) =>
			`${String(index + 1).padStart(2, '0')}-${characterZipId(character.manifest)}`,
		read
	);
	if (!images) return null;
	const date = new Date().toISOString().slice(0, 10);
	return {
		bytes: await zip(entries),
		filename: `pixeldoll-${date}-originals.zip`,
		without: plan.withoutOriginals.length + withoutImages.length
	};
}

export async function downloadOriginalGenerations() {
	const key = 'originals';
	if (pending.has(key)) return;
	pending.add(key);
	toast(message('download.preparing', { label: message('librarySettings.originalsName') }), {
		pending: true
	});
	try {
		const archive = await originalGenerationsArchive();
		if (!archive) {
			toast(message('librarySettings.originalsNone'), { tone: 'warning', report: false });
			return;
		}
		saveZip(archive.bytes, archive.filename);
		if (archive.without)
			toast(message('librarySettings.originalsPartial', { count: archive.without }), {
				tone: 'warning',
				report: false
			});
		else toast(message('librarySettings.originalsStarted'));
	} catch (e) {
		downloadFailed('originals', message('librarySettings.originalsName'), e);
	} finally {
		pending.delete(key);
	}
}

/** The ZIP downloadPaidResults saves; AI apps save the same file through the save picker. */
export async function paidResultsArchive(recordIds: readonly string[], label: string) {
	const [{ paidResultsZip }, { zip }, { queue }, db] = await Promise.all([
		lazy(() => import('../lib/pixellab/paid-results.ts')),
		lazy(() => import('../lib/store/zip.ts')),
		lazy(() => import('../lib/pixellab/queue.ts')),
		lazy(() => import('../lib/store/db.ts'))
	]);
	const records = queue.snapshot().jobs.filter((r) => recordIds.includes(r.id));
	const entries = await paidResultsZip(records, (sha) => db.getBlob(sha));
	return { bytes: await zip(entries), filename: downloadFilename([label], '-paid-results.zip') };
}
/** The raw results of paid requests a flow could not finish with, as PixelLab returned them, with their sanitized requests. */
export async function downloadPaidResults(recordIds: readonly string[], label: string) {
	const key = `paid:${recordIds.join(',')}`;
	if (pending.has(key) || !recordIds.length) return;
	pending.add(key);
	toast(message('download.preparing', { label }), { pending: true });
	try {
		const { bytes, filename } = await paidResultsArchive(recordIds, label);
		saveZip(bytes, filename);
		toast(message('download.paidStarted'));
	} catch (e) {
		downloadFailed('paid', label, e);
	} finally {
		pending.delete(key);
	}
}

/** Stable identifier for publish paths and folders inside the library's original generations archive. */
export const characterZipId = (manifest: Pick<Manifest, 'exportId' | 'name'>) =>
	manifest.exportId ??
	(manifest.name
		.replace(/\s*\(demo\)/, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '') ||
		'character');
