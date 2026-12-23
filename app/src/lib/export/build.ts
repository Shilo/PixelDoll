// What the Export sheet and the ⋮ menus' Download ZIP export: a character with its current look and saved outfits, or
// a single item on the base body. Pure; the Studio supplies the project, look and settings.
import { CURRENT_OUTFIT_ID, projectItemExportIds } from '../store/identity.ts';
import { playbackClips } from '../runtime/timeline.js';
import type { MountGap } from './mount-pair.ts';
import type { ActionSheetOptions } from './sheets.ts';
import { exportZip, type ExportOptions, type ExportResult, type NoteTerm } from './export.ts';
import { errorTranslation, message, type Message } from '../message.ts';
import { moveDirs, storeVariants, variantOf } from '../dress/dress.ts';
import { pruneOutfitItems } from '../equipment/outfit-items.ts';
import { itemArtHashes } from '../store/artwork.ts';
import { standingMove } from '../equipment/refit.ts';
import { artworkRefs } from '../store/workspace.ts';
import { SLOTS } from '../items/slots.ts';
import { retainMoveMetadata, retainMoves } from '../rig/moves.ts';
import { cellHash, DEFAULT_MOVE, pinnedArtwork } from '../rig/rig.ts';
import type { Img } from '../image/png.ts';
import { MAX_ZIP_ENTRIES } from '../store/zip.ts';
import { validEquipment } from '../runtime/paperdoll.js';
import { leaveEmptyFrames, recoverArtwork } from './recovery.ts';
import { applyExportSettings, type ExportSettings } from '../store/export-settings.ts';
import {
	fitsEditableImage,
	hashPattern,
	hasVisibleBase,
	manifestShape,
	MAX_ARCHIVE_PIXELS,
	type ImportedCharacter
} from '../store/import.ts';
import { DROPPED_EDIT_HISTORY, frameHistoryRefs, matchesArtworkSize } from '../store/artwork.ts';
import { scopeBodyFitting } from '../store/body-fitting-archive.ts';
import {
	isRpgMaker,
	type Engine,
	type Item,
	type Manifest,
	type Preset,
	type Project,
	type Sha256
} from '../store/manifest.ts';

type ExportScope = { itemId: string } | { outfitId: string } | { moveId: string };

export type Look = Pick<Preset, 'items' | 'variants'> & Partial<Pick<Preset, 'id' | 'name'>>;

export async function moveProject(project: Project, moveId: string): Promise<Project> {
	if (!project.manifest.rig.animations.some((move) => move.id === moveId))
		throw new Error('This move is no longer available.');
	const ids = new Set([DEFAULT_MOVE, moveId]);
	// Gear without frames in the move follows the body from the character's Standing art (joint-follow.md).
	for (const { id } of project.manifest.rig.directions) {
		const standing = standingMove(project.manifest, id);
		if (standing) ids.add(standing);
	}
	for (const item of project.manifest.items) {
		if (item.standing) ids.add(item.standing);
		if (item.route === 'ea2-anchor' && item.anchorCell) ids.add(item.anchorCell.split('/')[0]);
	}
	const manifest = await retainMoves(project.manifest, ids);
	const scoped = new Map(
		playbackClips(manifest.rig.animations).map(({ key, clip, id }) => [key, { clip, id }])
	);
	for (const { key, id } of playbackClips(project.manifest.rig.animations)) {
		const entry = scoped.get(key);
		if (entry && entry.id !== id) entry.clip.exportId = id;
	}
	return { ...project, manifest };
}

export function outfitProject(
	project: Project,
	outfitId: string
): { project: Project; look: Look } {
	const outfit = project.manifest.presets.find((preset) => preset.id === outfitId);
	if (!outfit) throw new Error('This outfit is no longer available.');
	const saved = structuredClone(outfit);
	const selected = lookProject(
		project,
		saved,
		new Set([
			project.manifest.rig.baseItem,
			...Object.values(saved.items).filter((id): id is string => !!id)
		])
	);
	return { ...selected, look: { ...saved, ...selected.look } };
}

async function requestedExport(
	p: Project,
	o: {
		engine: Engine;
		baked: boolean;
		includeEditable?: boolean;
		directionStrips?: boolean;
		mirroredFrames?: boolean;
		look: Look;
		settings: ExportSettings;
		projectData?: ImportedCharacter['extra'];
		scope?: ExportScope;
		readFrameArtwork?: (hash: Sha256) => Promise<Img>;
		rpgWalk?: string;
		actionLayering?: ActionSheetOptions;
		roles?: ExportOptions['roles'];
		/** The mount's placement, or why it is left out (a note says so). */
		mount?: ExportOptions['mount'] | MountGap;
		/** A fixed manifest timestamp, so a project folder republish of an unchanged character writes identical files. */
		exportedAt?: string;
		filesOnly?: boolean;
		layout?: 'zip' | 'folder';
		sheetsDir?: string;
	},
	itemIds: Map<string, string>,
	fittingSource?: Project
): Promise<ExportResult & { zip: Uint8Array | null }> {
	const fittingMove =
		o.projectData?.bodyFitting && o.scope && 'moveId' in o.scope ? o.scope.moveId : undefined;
	const current: Preset = {
		id: o.look.id ?? CURRENT_OUTFIT_ID,
		name: o.look.name ?? 'Current look',
		items: o.look.items,
		variants: o.look.variants
	};
	const presets: Preset[] = [
		current,
		...p.manifest.presets.filter((x) => x.id !== CURRENT_OUTFIT_ID && x.id !== current.id)
	];
	const manifest = structuredClone({ ...p.manifest, presets }) as Manifest;
	const warnings = new Set<string>(),
		warningMessages = new Map<string, Message>();
	const note = (text: string, display: Message) => {
		warnings.add(text);
		warningMessages.set(text, display);
	};
	const includeEditable = o.includeEditable === true && o.layout !== 'folder';
	if (fittingMove !== undefined && includeEditable)
		note(
			'The editable PixelDoll copy includes the full character and its fitting review. The game files include the selected move and its required reference moves.',
			message('export.warnings.fullEditableMove')
		);
	for (const preset of manifest.presets) {
		const omitted: string[] = [],
			omittedSlots: NoteTerm[] = [];
		for (const [slot, item] of Object.entries(preset.items)) {
			if (slot === 'body' || validEquipment(manifest, slot, item)) continue;
			delete preset.items[slot];
			if (item != null) {
				omitted.push(
					manifest.slots.find((entry) => entry.id === slot)?.label ??
						SLOTS.find((entry) => entry.id === slot)?.label ??
						slot.replace(/[_-]/g, ' ')
				);
				omittedSlots.push({ slot });
			}
		}
		if (omitted.length)
			note(
				`${preset.name}: Missing equipment was left out (${omitted.join(', ')}).`,
				message('export.warnings.missingEquipment', {
					outfit:
						preset.id === current.id && o.look.name === undefined
							? message('export.outfits.current')
							: preset.name,
					slots: omittedSlots
				})
			);
	}
	applyExportSettings(manifest, o.settings);
	storeVariants(manifest, ...presets.map((x) => x.variants));
	const exportedClips = new Map(
		playbackClips(manifest.rig.animations).map(({ key, id }) => [key, id])
	);
	const damagedClips = new Set<string>();
	for (const warning of leaveEmptyFrames(
		{ manifest, images: p.images },
		warningMessages,
		(item, move, facing) => {
			const id = itemIds.get(item.id);
			if (id !== undefined) damagedClips.add(`${id}/${exportedClips.get(move) ?? move}/${facing}`);
		}
	))
		warnings.add(warning);
	if (o.engine !== 'rpg-maker' && o.engine !== 'rpg-maker-xp') {
		for (const clip of manifest.rig.animations) {
			const directions = moveDirs(manifest, clip.id);
			if (!directions.length || directions.length === manifest.rig.directions.length) continue;
			note(
				`${exportedClips.get(clip.id) ?? clip.id}: Only ${directions.join(', ')}; other views are empty.`,
				message('export.gaps.dirs', {
					move: { move: clip.id },
					directions: directions.map((direction): NoteTerm => ({ direction }))
				})
			);
		}
	}
	const blocked = (problem: string, problemMessage: Message, error?: unknown) => ({
		zip: null,
		entries: [],
		warnings: [...warnings],
		warningMessages,
		errors: error === undefined ? [] : [String(error)],
		errorMessages: error === undefined ? [] : [errorTranslation(error)],
		problem,
		problemMessage
	});
	try {
		manifestShape(manifest);
	} catch (error) {
		return blocked(
			'This character does not fit the export limits.',
			message('export.problem.characterLimits'),
			error
		);
	}
	if (!hasVisibleBase({ manifest, images: p.images }))
		return blocked('The body has no visible frames.', message('export.problem.noVisibleFrames'));
	const images: Project['images'] = new Map();
	const missing = new Set<string>();
	/** Whether `hash` names an intact saved image; `add` includes it in the export. */
	async function include(hash: string, add = true) {
		if (images.has(hash)) return true;
		if (missing.has(hash)) return false;
		const image = p.images.get(hash);
		if (
			!image ||
			!hashPattern.test(hash) ||
			!fitsEditableImage(image) ||
			(await cellHash(image)) !== hash
		) {
			missing.add(hash);
			return false;
		}
		if (add) images.set(hash, image);
		return true;
	}
	for (const view of Object.keys(manifest.rig.rest ?? {}) as (keyof NonNullable<
		Manifest['rig']['rest']
	>)[]) {
		const rest = manifest.rig.rest?.[view];
		if (rest && !(await include(rest.image))) {
			delete manifest.rig.rest![view];
			if (includeEditable)
				note(
					'Missing body reference images were left out of the editable copy.',
					message('export.warnings.bodyReferences')
				);
		} else if (rest?.registrationImage && !(await include(rest.registrationImage))) {
			delete rest.registrationImage;
			if (includeEditable)
				note(
					'Missing body reference images were left out of the editable copy.',
					message('export.warnings.bodyReferences')
				);
		}
	}
	// A move started from another move's frame keeps that frame even when the other move is left out or changed.
	for (const source of manifest.rig.animations.flatMap((a) => Object.values(a.sources ?? {})))
		if (source?.referenceKeypoints && !(await include(source.reference))) {
			delete source.referenceKeypoints;
			if (includeEditable)
				note(
					'Missing body reference images were left out of the editable copy.',
					message('export.warnings.bodyReferences')
				);
		}
	for (const item of manifest.items) {
		for (const facing of Object.keys(item.dressed ?? {}) as (keyof NonNullable<
			Item['dressed']
		>)[]) {
			const hash = item.dressed?.[facing];
			if (hash && !(await include(hash))) {
				delete item.dressed![facing];
				if (includeEditable)
					note(
						`${item.name}: Missing reference images were left out of the editable copy.`,
						message('export.warnings.itemReferences', { item: item.name })
					);
			}
		}
		// A stowed look is optional art: a damaged one is left out (the item hides while stowed), never blocking the export.
		if (item.stow) {
			const look = Object.values(item.stow.layer.cells ?? {}).flatMap((dirs) =>
				Object.values(dirs ?? {}).flatMap((row) => (row ?? []).filter((h) => !!h))
			);
			let intact = true;
			for (const hash of look) if (!(await include(hash, false))) intact = false;
			if (!intact) {
				delete item.stow;
				note(
					`${item.name}: A damaged stowed look was left out.`,
					message('export.warnings.stowDropped', { item: item.name })
				);
			}
		}
		for (const hash of itemArtHashes(item))
			if (!(await include(hash)))
				return blocked('Some saved images are damaged.', message('export.problem.damagedImages'));
	}
	// Edit history and the fitting replay that reads it belong only to the editable copy. Game files project
	// fitting from the retained items' carried records, which scoping leaves unchanged.
	const historyArtwork: Project['images'] = new Map();
	if (includeEditable && (o.readFrameArtwork || o.projectData?.bodyFitting)) {
		const unavailable = new Set<Sha256>();
		let pixels = 0;
		for (const im of images.values()) pixels += im.w * im.h;
		for (const [hash, size] of frameHistoryRefs(manifest)) {
			let im = images.get(hash) ?? historyArtwork.get(hash);
			if (!im && !unavailable.has(hash)) {
				try {
					const candidate =
						p.images.get(hash) ??
						fittingSource?.images.get(hash) ??
						(await o.readFrameArtwork?.(hash));
					if (!candidate || !fitsEditableImage(candidate) || (await cellHash(candidate)) !== hash)
						unavailable.add(hash);
					else if (matchesArtworkSize(candidate, size)) {
						pixels += candidate.w * candidate.h;
						if (
							pixels > MAX_ARCHIVE_PIXELS ||
							images.size + historyArtwork.size + 1 >= MAX_ZIP_ENTRIES
						)
							return blocked('This export is too large.', message('export.problem.tooLarge'));
						im = candidate;
						historyArtwork.set(hash, im);
					}
				} catch (error) {
					console.warn('Could not read saved frame edit artwork for the character ZIP', error);
					unavailable.add(hash);
				}
			}
			if (!im || !matchesArtworkSize(im, size))
				note(DROPPED_EDIT_HISTORY, message('import.warning.historyDropped'));
		}
	}
	let projectData = o.projectData;
	if (fittingSource && includeEditable) {
		// Body history was loaded for the scoped ZIP. The full replay still needs source gear
		// for its receipts, and those images must stay out of the ZIP's artwork maps.
		const fitting = await scopeBodyFitting(
			projectData?.bodyFitting,
			{
				manifest: fittingSource.manifest,
				images: new Map([...historyArtwork, ...fittingSource.images])
			},
			new Set(manifest.items.map(({ id }) => id))
		);
		if (!fitting)
			return blocked(
				'Could not read project.json.',
				message('import.error.unreadableFile', { path: 'project.json' })
			);
		projectData = { ...projectData, bodyFitting: fitting };
	}
	// One item or move ships without the riding clips mount.json names, and RPG Maker has nothing to read it.
	const rpg = isRpgMaker(o.engine);
	const mount = rpg || (o.scope && !('outfitId' in o.scope)) ? undefined : o.mount;
	if (typeof mount === 'string') {
		const [text, key] = MOUNT_GAPS[mount];
		note(text, message(key));
	}
	return exportZip(
		{ manifest, images },
		{
			engines: [o.engine],
			itemIds,
			baked: o.baked,
			includeEditable,
			directionStrips: o.directionStrips,
			mirroredFrames: o.mirroredFrames,
			projectData,
			scopeEngineProject:
				fittingMove === undefined ? undefined : (project) => moveProject(project, fittingMove),
			historyArtwork,
			rpgWalk: o.rpgWalk,
			actionLayering: o.actionLayering,
			roles: o.roles,
			mount: typeof mount === 'string' ? undefined : mount,
			exportedAt: o.exportedAt,
			filesOnly: o.filesOnly,
			layout: o.layout,
			sheetsDir: o.sheetsDir,
			damagedClips
		},
		[...warnings],
		warningMessages
	);
}

const MOUNT_GAPS = {
	missing: [
		'The linked mount was deleted, so mount.json was left out. Choose another mount in Mount settings.',
		'export.warnings.mountMissing'
	],
	unreadable: [
		'The mount could not be read, so mount.json was left out. Reload PixelDoll and export again to include it.',
		'export.warnings.mountUnreadable'
	],
	'no-art': [
		'The mount has no artwork to ride, so mount.json was left out.',
		'export.warnings.mountNoArt'
	]
} as const satisfies Record<MountGap, readonly [string, string]>;
const SKIPPED_SOURCES = 'Some source images could not be included.';

function withoutUnusedOutfitItems(project: Project, look: Look): Project {
	const manifest = project.manifest;
	const next = {
		...manifest,
		presets: manifest.presets.filter(({ id }) => id !== CURRENT_OUTFIT_ID && id !== look.id)
	};
	pruneOutfitItems(next, look);
	if (next.items === manifest.items) return project;
	const needed = new Set([...artworkRefs(next)].map(([hash]) => hash));
	const omitted = new Set(
		[...artworkRefs(manifest)].map(([hash]) => hash).filter((hash) => !needed.has(hash))
	);
	const images = new Map([...project.images].filter(([hash]) => !omitted.has(hash)));
	return { ...project, manifest: next, images };
}

export async function buildExport(
	project: Project,
	options: Parameters<typeof requestedExport>[1]
) {
	const itemIds = projectItemExportIds(project.manifest.items, project.manifest.rig.baseItem);
	const { scope, projectData } = options;
	let fittingSource: Project | undefined;
	if (scope && 'moveId' in scope && !projectData?.bodyFitting) {
		project = await moveProject(project, scope.moveId);
		if (projectData)
			options = {
				...options,
				projectData: {
					...projectData,
					...retainMoveMetadata(
						projectData,
						new Set(project.manifest.rig.animations.map(({ id }) => id))
					)
				}
			};
	} else if (scope && !('moveId' in scope)) {
		const selected =
			'itemId' in scope
				? itemProject(project, scope.itemId, options.look)
				: outfitProject(project, scope.outfitId);
		if (projectData?.bodyFitting !== undefined) fittingSource = project;
		project = selected.project;
		options = { ...options, look: selected.look };
	}
	// Pruning outfit-only gear changes the retained items, so saved fitting is replayed against the full source.
	const pruned = withoutUnusedOutfitItems(project, options.look);
	if (pruned !== project) {
		if (projectData?.bodyFitting !== undefined) fittingSource ??= project;
		project = pruned;
	}
	let problem = 'Could not build this export.';
	let problemMessage = message('export.problem.buildFailed');
	let errors: string[] = [];
	let errorMessages: ExportResult['errorMessages'];
	let requestedWarnings: string[] = [];
	let requestedWarningMessages: ExportResult['warningMessages'];
	let retryable = false;
	try {
		const result = await requestedExport(project, options, itemIds, fittingSource);
		if (result.zip) return { ...result, kind: 'requested' as const };
		problem = result.problem ?? problem;
		problemMessage = result.problemMessage ?? problemMessage;
		errors = result.errors;
		errorMessages = result.errorMessages;
		requestedWarnings = result.warnings;
		requestedWarningMessages = result.warningMessages;
	} catch (error) {
		console.error('Could not build export', error);
		const translated = errorTranslation(error);
		if (translated && error instanceof Error) {
			problem = error.message;
			problemMessage = translated;
		}
		retryable = true;
	}
	try {
		const recovery = await recoverArtwork(project, problem);
		if (recovery)
			return {
				kind: 'recovery' as const,
				...recovery,
				problem,
				problemMessage,
				errors,
				errorMessages,
				requestedWarnings,
				requestedWarningMessages,
				warnings: recovery.skipped ? [SKIPPED_SOURCES] : [],
				warningMessages: new Map([[SKIPPED_SOURCES, message('export.warnings.skippedSources')]])
			};
		return {
			kind: 'failed' as const,
			zip: null,
			entries: [],
			problem,
			problemMessage,
			errors,
			errorMessages,
			warnings: [],
			retryable
		};
	} catch (error) {
		console.error('Could not build recovery ZIP', error);
		return {
			kind: 'failed' as const,
			zip: null,
			entries: [],
			problem: 'The artwork ZIP could not be prepared.',
			problemMessage: message('export.problem.artworkFailed'),
			errors,
			errorMessages,
			warnings: [],
			retryable: true
		};
	}
}

const covers = (it: Item) =>
	Array.isArray(it.underAll) ? it.underAll : it.under ? [it.under] : [];

/** Only the base body and one item (with its own tucked variants), worn in the given colors and without saved outfits:
 *  the item's frames line up with the body they were fitted to, and the export still imports back as a character. */
export function itemProject(
	p: Project,
	itemId: string,
	look: Look
): { project: Project; look: Look } {
	const m = p.manifest,
		it = m.items.find((i) => i.id === itemId && !i.variantOf);
	if (!it || it.id === m.rig.baseItem) throw new Error('That item is no longer on this character.');
	const kept = new Set([m.rig.baseItem, it.id]);
	return lookProject(
		p,
		{ items: { body: m.rig.baseItem, [it.slot]: it.id }, variants: look.variants },
		kept
	);
}

function lookProject(
	p: Project,
	look: Look,
	kept: ReadonlySet<string>
): { project: Project; look: Look } {
	const m = p.manifest;
	const items = structuredClone(
		m.items.filter(
			(i) =>
				kept.has(i.id) ||
				(!!i.variantOf && kept.has(i.variantOf) && covers(i).every((c) => kept.has(c)))
		)
	);
	const owners = new Set(items.map((i) => i.id));
	const materials = structuredClone(m.materials.filter((mat) => owners.has(mat.owner)));
	const variants: Preset['variants'] = {};
	for (const mat of materials) {
		const chosen = variantOf(m, look.variants, mat.id);
		// A color that follows a left-out item's color keeps today's result, as when that item is removed.
		if (mat.linkTo && !materials.some((x) => x.id === mat.linkTo)) {
			delete mat.linkTo;
			delete mat.defaultVariant;
		}
		if (chosen !== undefined && !mat.linkTo) variants[mat.id] = chosen;
	}
	const hashes = new Set<string>(items.flatMap(itemArtHashes));
	for (const view of Object.values(m.rig.rest ?? {})) if (view?.image) hashes.add(view.image);
	for (const hash of pinnedArtwork(m.rig)) hashes.add(hash);
	return {
		project: {
			manifest: { ...m, items, materials, presets: [] },
			images: new Map([...p.images].filter(([h]) => hashes.has(h)))
		},
		look: { items: { ...look.items, body: m.rig.baseItem }, variants }
	};
}
