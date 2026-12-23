// Project -> export zip entries (manifest-spec §5 layout). Pure; runs in the browser and in node (scripts/export-fixture.ts).
import type { Img } from '../image/png.ts';
import { encodePngBytes } from '../image/pngraw.ts';
import type {
	CellKey,
	DirectionName,
	Engine,
	Item,
	Manifest,
	PlayRole,
	Project,
	RoleCandidate
} from '../store/manifest.ts';
import { fitsEditableZip, MAX_ZIP_BYTES, zip, type ZipEntry } from '../store/zip.ts';
import {
	bodyCutVariantCount,
	bodyCutVariantLimit,
	cellImg,
	MAX_BODY_CUT_VARIANTS,
	withTuckVariants
} from '../compose/compose.ts';
import { agentFiles, engineGuide, packageReadme, runtimeAgentFiles } from './agent-docs.ts';
import { asepriteFiles } from './aseprite.ts';
import {
	coreFiles,
	exportManifest,
	genericFiles,
	manifestText,
	validate,
	type GearGap,
	type OutFile
} from './generic.ts';
import { godotFiles, godotRuntime } from './godot.ts';
import { phaserFiles, phaserRuntime } from './phaser.ts';
import { phaserAeFiles, phaserAeRuntime } from './phaser-ae.ts';
import { javascriptFiles, javascriptRuntime } from './javascript.ts';
import { pixiFiles, pixiRuntime } from './pixi.ts';
import { unityFiles, unityRuntime } from './unity.ts';
import { gdevelopFiles } from './gdevelop.ts';
import { rpgMakerFiles, walkMove } from './rpg-maker.ts';
import { addDerivedClips, deriveClip } from '../rig/derivedClips.ts';
import { checkArchivePixels, projectEntries, type ImportedCharacter } from '../store/import.ts';
import { EDITABLE_EXPORT_DIR, reservedPathSegment } from './paths.ts';
import { errorTranslation, message, type Message } from '../message.ts';
import { checkExportIdentity, projectItemExportIds } from '../store/identity.ts';
import { playbackClips } from '../runtime/timeline.js';
import { projectExportIdentity } from './identity.ts';
import { projectBodyFittingForExport } from './body-fitting.ts';
import { followInfo, followView, materializeFollow } from '../compose/follow.ts';
import { heldActionView } from '../compose/heldAction.ts';
import {
	knownStowChecks,
	materializeStow,
	stowGaps,
	stowInfo,
	stowStale,
	stowView
} from '../compose/stow.ts';

import {
	actionSheets,
	compactRows,
	keepRows,
	manifestGrids,
	type ActionSheetOptions
} from './sheets.ts';
import { acceptedAppearanceNotes, hasAppearanceReview } from './appearance.ts';
import { mountPairFile, type MountPair } from './mount-pair.ts';

/** Engines whose runtime consumes the pre-cut moving-attack fragments. */
export const ACTION_LAYER_ENGINES: readonly Engine[] = [
	'javascript',
	'pixi',
	'phaser',
	'phaser-ae',
	'gdevelop',
	'godot',
	'unity'
];

const folderRuntimes = {
	godot: godotRuntime,
	phaser: phaserRuntime,
	'phaser-ae': phaserAeRuntime,
	javascript: javascriptRuntime,
	pixi: pixiRuntime,
	unity: unityRuntime
};

/** The revision of an engine's shared project folder runtime, or undefined for an engine without one. */
export const runtimeRevision = (engine: Engine): number | undefined =>
	Object.hasOwn(folderRuntimes, engine)
		? folderRuntimes[engine as keyof typeof folderRuntimes].revision
		: undefined;

export interface RuntimeBundle {
	engine: keyof typeof folderRuntimes;
	revision: number;
	/** Paths relative to pixeldoll-<engine>/. */
	files: ZipEntry[];
}

export interface ExportOptions {
	actionLayering?: ActionSheetOptions;
	/** Each Play mode action's clips (editable keys) in fallback order, with the facings Play mode can play each in. */
	roles?: Partial<Record<PlayRole, readonly RoleCandidate[]>>;
	engines: Engine[];
	/** Public item IDs allocated before narrowing to one outfit, move or item. */
	itemIds?: Map<string, string>;
	baked: boolean;
	/** Includes a re-importable PixelDoll project and its original cells in the ZIP. */
	includeEditable?: boolean;
	/** Adds horizontal direction strips for PNG + JSON. */
	directionStrips?: boolean;
	/** Bakes each mirrored direction into its own sheet row. Otherwise sheets store only the rows runtimes cannot flip. */
	mirroredFrames?: boolean;
	pixelsPerUnit?: number;
	exportedAt?: string;
	/** Build the files without packing a ZIP (project folder publishing writes them one by one). `zip` is then empty. */
	filesOnly?: boolean;
	/** One engine, with character files and its shared runtime delivered separately. Implies filesOnly. */
	layout?: 'zip' | 'folder';
	/** The game's own folder a project folder puts RPG Maker sheets into, for the guide. Without one they are copied. */
	sheetsDir?: string;
	projectData?: ImportedCharacter['extra'];
	/** Narrow the engine files after fitting is resolved against the original editable project. */
	scopeEngineProject?: (project: Project) => Promise<Project>;
	/** Optional frame-edit art for the editable copy. */
	historyArtwork?: Project['images'];
	/** The walk move RPG Maker sheets take their steps from; the first eligible one when unset or not eligible. */
	rpgWalk?: string;
	/** The character this one rides, written as mount.json (mount-pair.ts). */
	mount?: MountPair;
	/** Export IDs of item/clip/facing scopes whose original frames could not be recovered. */
	damagedClips?: ReadonlySet<string>;
}
export interface ExportResult {
	entries: ZipEntry[];
	/** Publishable files when the downloadable ZIP also contains editable source. */
	withoutEditable?: readonly ZipEntry[];
	bundle?: RuntimeBundle;
	warnings: string[];
	errors: string[];
	/** Localized counterparts aligned with `errors`; an empty slot keeps that English message. */
	errorMessages?: (Message | undefined)[];
	/** Display messages keyed by the English warning printed in README.txt. */
	warningMessages?: Map<string, Message>;
	appearanceNotes?: { text: string; display: Message }[];
	problem?: string;
	problemMessage?: Message;
	/** `filesOnly` builds: the same files with another export time. Only text that embeds the manifest changes, so the
	 *  images are never encoded again; the bytes equal a build with that time. */
	retime?: (exportedAt: string) => ZipEntry[] | null;
}
/** A note variable the Studio shows in the active language; an array of them reads as a list. */
export type NoteTerm = { direction: DirectionName } | { slot: string } | { move: string };

export async function exportFiles(
	src: Project,
	o: ExportOptions,
	notes: readonly string[] = []
): Promise<ExportResult> {
	const folder = o.layout === 'folder';
	if (folder && o.engines.length !== 1) throw new Error('Folder exports require one engine.');
	const engine = o.engines[0];
	const runtimeEngine = Object.hasOwn(folderRuntimes, engine)
		? (engine as keyof typeof folderRuntimes)
		: undefined;
	const runtime = folder && runtimeEngine ? folderRuntimes[runtimeEngine] : undefined;
	const runtimePath = runtime && `../pixeldoll-${runtimeEngine}/${runtime.files[0]!.name}`;
	const { manifest: projected, excludedItems } = projectBodyFittingForExport(
		src.manifest,
		o.projectData?.bodyFitting
	);
	const fitted = projected === src.manifest ? src : { ...src, manifest: projected };
	const engineSource = o.scopeEngineProject ? await o.scopeEngineProject(fitted) : fitted;
	const source = engineSource.manifest;
	const invalid = validate(engineSource);
	const invalidMessages: (Message | undefined)[] = invalid.map(() => undefined);
	if (!invalid.length) {
		try {
			checkExportIdentity(source);
		} catch (error) {
			invalid.push(error instanceof Error ? error.message : String(error));
			invalidMessages.push(errorTranslation(error));
		}
	}
	if (
		o.pixelsPerUnit !== undefined &&
		(!Number.isFinite(o.pixelsPerUnit) || o.pixelsPerUnit <= 0)
	) {
		invalid.push('Pixels per unit must be a positive finite number.');
		invalidMessages.push(message('export.error.pixelsPerUnit'));
	}
	const base = source.items.find((it) => it.id === source.rig.baseItem);
	const bodyVariants = base ? bodyCutVariantCount(source) : 0;
	if (bodyVariants > MAX_BODY_CUT_VARIANTS) {
		invalid.push(bodyCutVariantLimit(bodyVariants));
		invalidMessages.push(
			message('export.error.bodyVariants', {
				count: bodyVariants,
				limit: MAX_BODY_CUT_VARIANTS
			})
		);
	}
	// Body variants include combined covers. Other clipped slots still support one covering slot.
	const populated = new Set(
		source.items
			.filter((it) => !it.variantOf && it.baseHash === source.rig.baseHash)
			.map((it) => it.slot)
	);
	for (const target of source.slots.filter((s) => s.id !== 'body' && populated.has(s.id))) {
		const covers = source.slots.filter(
			(s) =>
				s.id !== target.id &&
				s.clips?.includes(target.id) &&
				source.items.some(
					(it) =>
						it.slot === s.id &&
						!it.variantOf &&
						it.baseHash === source.rig.baseHash &&
						!(it.hides ?? s.hides ?? []).includes(target.id) &&
						!it.untucks?.includes(target.id)
				)
		);
		if (new Set(covers.map((s) => s.id)).size > 1) {
			invalid.push(
				`${target.id}: export supports one populated clipping slot; ${covers.map((s) => s.id).join(', ')} can cover it together. Remove the overlapping clips rules before exporting.`
			);
			invalidMessages.push(
				message('export.error.clippingSlots', {
					slot: target.id,
					slots: covers.map((s) => s.id).join(', ')
				})
			);
		}
	}
	if (invalid.length)
		return { entries: [], warnings: [], errors: invalid, errorMessages: invalidMessages };
	if (base && base.baseHash !== source.rig.baseHash)
		return {
			entries: [],
			warnings: [],
			errors: ['The base body is stale; freeze a matching base before exporting.'],
			errorMessages: [message('export.error.baseStale')],
			problem: 'The body frames no longer match this character.',
			problemMessage: message('export.problem.bodyMismatch')
		};
	// Gear without frames for a move follows its slot's joint (joint-follow.md); every file below reads the filled cells,
	// derived clips included.
	const followed = await materializeFollow(engineSource);
	// Held items' stowed looks ship as "<item>@stowed" variants moved with the back joint (compose/stow.ts); runtimes draw
	// them instead of the hand art while stowed. Before tuck variants, which keep them.
	const stowed = await materializeStow(followed);
	// Play mode's attacks, jumps and breath made from another clip (derivedClips.ts) ship as ordinary clips, so every
	// runtime plays them as Play mode does. RPG Maker sheets hold only walking frames.
	const derivedSpecs = o.engines.some((engine) => engine.startsWith('rpg-maker'))
		? []
		: [
				...new Set(
					Object.values(o.roles ?? {}).flatMap((list) => (list ?? []).map(({ clip }) => clip))
				)
			].flatMap((id) => deriveClip(stowed, id) ?? []);
	const { project: derivedSource, ids: derivedIds } = await addDerivedClips(stowed, derivedSpecs);
	const itemIds =
		o.itemIds ??
		projectItemExportIds(derivedSource.manifest.items, derivedSource.manifest.rig.baseItem);
	const p = projectExportIdentity(await withTuckVariants(derivedSource), itemIds); // B14: hair under a helmet ships as a baked "<hair>~<helmet>" item; engines swap to it
	const errors = validate(p, { exported: true });
	const errorMessages: (Message | undefined)[] = errors.map(() => undefined);
	if (errors.length) return { entries: [], warnings: [], errors };
	const exportedBase = p.manifest.items.find((item) => item.id === p.manifest.rig.baseItem);
	if (
		!exportedBase?.layers.some((l) =>
			p.manifest.rig.animations.some((a) =>
				p.manifest.rig.directions.some((d) =>
					Array.from({ length: a.cells }, (_, i) => cellImg(p, l, a.id, d.id, i)).some((im) =>
						im?.data.some((v, i) => i % 4 === 3 && v)
					)
				)
			)
		)
	) {
		return {
			entries: [],
			warnings: [],
			errors: ['The base body has no visible animation frames to export.'],
			errorMessages: [message('export.error.noVisibleFrames')],
			problem: 'The body has no visible frames.',
			problemMessage: message('export.problem.noVisibleFrames')
		};
	}
	const identities = new Map(
		playbackClips(derivedSource.manifest.rig.animations).map(({ key, id }) => [key, id])
	);
	const derivedPublic = new Set([...derivedIds.values()].map((key) => identities.get(key)));
	const {
		manifest: m,
		warnings,
		warningMessages,
		gaps
	} = exportManifest(p, {
		...o,
		roles:
			o.roles &&
			Object.fromEntries(
				Object.entries(o.roles).map(([role, candidates]) => [
					role,
					(candidates ?? []).flatMap(({ clip, directions }) =>
						[identities.get(derivedIds.get(clip) ?? clip) ?? []].flat().map((id) => ({
							clip: id,
							directions
						}))
					)
				])
			)
	});
	for (const { name } of excludedItems) {
		const warning = `${name}: Left out of the game files until its fit on the edited body is reviewed.`;
		warnings.push(warning);
		warningMessages.set(warning, message('export.warnings.pendingBodyFitting', { item: name }));
	}
	// RPG Maker uses flat native walking sheets at the package root.
	const rpg = o.engines.includes('rpg-maker')
		? 'vx'
		: o.engines.includes('rpg-maker-xp')
			? 'xp'
			: null;
	// The gear Play mode and the runtimes leave out (export.omissions), so it can be fixed.
	function noteGearGaps(shownGaps: readonly GearGap[]) {
		const sourceKeys = new Map([...identities].map(([key, id]) => [id, key]));
		const byItem = new Map<Item, GearGap[]>();
		// A clip made from another repeats that clip's gaps, which are already named.
		for (const gap of shownGaps.filter(({ clip }) => !derivedPublic.has(clip)))
			byItem.set(gap.item, [...(byItem.get(gap.item) ?? []), gap]);
		const note = (text: string, display: Message) => {
			warnings.push(text);
			warningMessages.set(text, display);
		};
		for (const [item, list] of byItem) {
			const whole: { label: string; view: Message }[] = [];
			for (const { clip, direction, missing, count } of list) {
				const label = `${clip} facing ${direction}`;
				const view = message('export.notes.rigIssue', {
					move: { move: sourceKeys.get(clip) ?? clip },
					direction: { direction }
				});
				if (missing === count) whole.push({ label, view });
				else
					note(
						`${item.name}: ${missing} of ${count} frames are empty for ${label}.`,
						message('export.gaps.missingFacing', { item: item.name, missing, count, view })
					);
			}
			if (whole.length)
				note(
					`${item.name}: No frames for ${whole.map(({ label }) => label).join(', ')}.`,
					message('export.gaps.noFrames', { item: item.name, views: whole.map(({ view }) => view) })
				);
		}
	}
	if (!rpg) noteGearGaps(gaps);
	const noteFollowed = (delivered?: ReadonlyMap<string, Set<CellKey>>) => {
		for (const [id, { cells, checks }] of followInfo(followed)) {
			const item = followed.manifest.items.find((it) => it.id === id);
			if (!item) continue;
			const sourceCells = delivered?.get(itemIds.get(id) ?? id);
			const selected = delivered
				? cells.filter((key) => {
						const slash = key.indexOf('/');
						const clip = identities.get(key.slice(0, slash));
						return clip && sourceCells?.has(`${clip}${key.slice(slash)}` as CellKey);
					})
				: cells;
			// Notes name shipped clips only, by the public ID the package uses (the display resolves the editable key).
			const clips = [...new Set(selected.map((key) => key.split('/')[0]!))].filter((key) =>
				identities.has(key)
			);
			if (!clips.length) continue;
			warnings.push(
				`${item.name}: Follows the body in ${clips.map((key) => identities.get(key)).join(', ')} (approximate frames).`
			);
			warningMessages.set(
				warnings.at(-1)!,
				message('export.gaps.followed', {
					item: item.name,
					moves: clips.map((move) => ({ move }))
				})
			);
			const flagged = delivered
				? selected.filter((key) => checks[key]).length
				: Object.keys(checks).filter((key) => clips.includes(key.split('/')[0]!)).length;
			if (!flagged) continue;
			warnings.push(
				`${item.name}: ${flagged} followed ${flagged === 1 ? 'frame needs' : 'frames need'} a look.`
			);
			warningMessages.set(
				warnings.at(-1)!,
				message('export.gaps.followedCheck', { item: item.name, count: flagged })
			);
		}
	};
	if (!rpg) noteFollowed();
	// Stowed looks: where they cannot show, the ones whose checks flagged something, and the formats that bake only the hand.
	const stowNote = (text: string, display: Message) => {
		warnings.push(text);
		warningMessages.set(text, display);
	};
	for (const [id, { hidden, checks }] of stowInfo(stowed)) {
		const item = engineSource.manifest.items.find((it) => it.id === id);
		if (!item) continue;
		if (rpg || o.baked) {
			stowNote(
				`${item.name}: Baked frames show it in hand; only layered exports can stow it.`,
				message('export.gaps.stowBaked', { item: item.name })
			);
			if (rpg) continue;
		}
		// Per facing, as the view hides it: a move hidden in every facing is named whole.
		for (const gap of stowGaps(stowed.manifest.rig, hidden)) {
			const clips = gap.moves.filter((key) => identities.has(key));
			if (!clips.length) continue;
			const names = clips.map((key) => identities.get(key)).join(', ');
			const moves = clips.map((move) => ({ move }));
			if (gap.directions.length)
				stowNote(
					`${item.name}: Hidden while stowed facing ${gap.directions.join(', ')} in ${names}.`,
					message('export.gaps.stowHiddenFacing', {
						item: item.name,
						directions: gap.directions.map((direction) => ({ direction })),
						moves
					})
				);
			else
				stowNote(
					`${item.name}: Hidden while stowed in ${names}.`,
					message('export.gaps.stowHidden', { item: item.name, moves })
				);
		}
		if (stowStale(engineSource.manifest, item))
			stowNote(
				`${item.name}: The stowed look was drawn from earlier art of the item.`,
				message('export.gaps.stowStale', { item: item.name })
			);
		const facings = (Object.keys(item.stow?.checks ?? {}) as DirectionName[]).filter(
			(dir) => knownStowChecks(item.stow!.checks![dir]).length
		);
		if (facings.length)
			stowNote(
				`${item.name}: Check the stowed look facing ${facings.join(', ')}.`,
				message('export.gaps.stowCheck', {
					item: item.name,
					directions: facings.map((direction) => ({ direction }))
				})
			);
		const flagged = Object.keys(checks).filter((key) => identities.has(key.split('/')[0]!)).length;
		if (flagged)
			stowNote(
				`${item.name}: ${flagged} stowed ${flagged === 1 ? 'frame needs' : 'frames need'} a look.`,
				message('export.gaps.stowFollowedCheck', { item: item.name, count: flagged })
			);
	}
	if (rpg && o.engines.length > 1)
		return {
			entries: [],
			warnings,
			warningMessages,
			errors: ['RPG Maker sheets export on their own; choose one format.'],
			errorMessages: [message('export.error.rpgAlone')]
		};
	const composites = rpg
		? new Map(p.manifest.items.filter(hasAppearanceReview).map(({ id }) => [id, new Set<string>()]))
		: undefined;
	const opts = o.actionLayering;
	const layered = opts && o.engines.some((engine) => ACTION_LAYER_ENGINES.includes(engine));
	let held: Project | undefined;
	if (layered) {
		// Follow recipes still distinguish authored rear art here, before content hashes merge identical cells.
		// Items kept in the hand while stowed get the same adjustment under their stowed ID.
		const view = stowView(followView(engineSource));
		const adjusted = heldActionView(
			view,
			opts.walk,
			opts.attacks.map((id) => derivedSpecs.find((clip) => clip.id === id)?.source ?? id),
			opts.waist
		);
		if (adjusted !== view)
			held = projectExportIdentity(
				(await addDerivedClips(adjusted, derivedSpecs)).project,
				o.itemIds
			);
	}
	delete m.actionLayers;
	for (const item of m.items) for (const layer of item.layers) delete layer.actionSheets;
	const fragments = layered
		? actionSheets(
				p,
				m,
				{
					waist: opts.waist,
					walk: opts.walk.flatMap((id) => identities.get(id) ?? []),
					attacks: opts.attacks.flatMap((id) => identities.get(derivedIds.get(id) ?? id) ?? [])
				},
				held
			)
		: [];
	// Action sheets use the editable tracks above. Portable tracks require a point at every index of an included row.
	for (const track of Object.values(m.rig.anchors ?? {}))
		for (const rows of Object.values(track ?? {}))
			for (const [dir, points] of Object.entries(rows))
				if (points && points.filter(Boolean).length !== points.length)
					delete rows[dir as DirectionName];
	const files: OutFile[] = rpg ? [] : [...coreFiles(p, m), ...fragments];
	const sheets = new Map(
		files.flatMap((f) =>
			typeof f.data === 'object' && 'w' in f.data ? [[f.name, f.data] as [string, Img]] : []
		)
	);
	if (!rpg)
		files.push(
			...genericFiles(p, m, sheets, {
				strips: o.directionStrips === true && o.engines.includes('generic'),
				baked: o.baked
			})
		);
	// Aseprite slices the full grids into one cel per facing; the shared sheets keep only rows runtimes cannot flip.
	const engineSheets = rpg || o.mirroredFrames ? sheets : compactSheets(m, files, sheets);
	if (o.engines.includes('godot')) {
		try {
			files.push(...godotFiles(m, folder));
		} catch (error) {
			if (!(error instanceof Error) || !error.message.startsWith('Godot: ')) throw error;
			return {
				entries: [],
				warnings,
				warningMessages,
				errors: [error.message],
				problem: 'Godot could not use these sprite sheets.',
				problemMessage: message('export.problem.godot')
			};
		}
	}
	if (o.engines.includes('phaser')) files.push(...phaserFiles(m, folder));
	if (o.engines.includes('phaser-ae')) files.push(...phaserAeFiles(m, folder));
	if (o.engines.includes('javascript')) files.push(...javascriptFiles(folder));
	if (o.engines.includes('pixi')) files.push(...pixiFiles(folder));
	if (o.engines.includes('unity')) files.push(...unityFiles(m, folder));
	if (o.engines.includes('gdevelop')) {
		try {
			files.push(...gdevelopFiles(m, engineSheets));
		} catch (error) {
			if (!(error instanceof Error) || !error.message.startsWith('GDevelop: ')) throw error;
			return {
				entries: [],
				warnings,
				warningMessages,
				errors: [error.message],
				problem: 'GDevelop could not use these sprite sheets.',
				problemMessage: message('export.problem.gdevelop')
			};
		}
	}
	let rpgGuide: string | undefined;
	if (rpg) {
		try {
			const walk = walkMove(source, o.rpgWalk);
			const clips = playbackClips(source.rig.animations);
			const followedCells = new Map(
				[...followInfo(followed).keys()].map((id) => [itemIds.get(id) ?? id, new Set<CellKey>()])
			);
			const r = rpgMakerFiles(
				p,
				m,
				rpg,
				{
					publicWalkId: clips.find(({ key }) => key === walk?.id)?.id ?? null,
					sourceKeys: new Map(clips.map(({ id, key }) => [id, key]))
				},
				composites,
				followedCells,
				{ folder, sheetsDir: o.sheetsDir }
			);
			rpgGuide = r.guide;
			files.push(...r.files);
			warnings.push(...r.warnings);
			for (const [text, display] of r.warningMessages) warningMessages.set(text, display);
			noteFollowed(followedCells);
			const rpgGaps = gaps.filter(({ clip, direction, item }) =>
				r.omittedGear.get(`${clip}/${direction}`)?.has(item.id)
			);
			if (rpgGaps.length) {
				const note = 'Some artwork is missing from the walking sheets.';
				warnings.push(note);
				warningMessages.set(note, message('export.notes.missingRpg'));
				noteGearGaps(rpgGaps);
			}
		} catch (error) {
			if (!(error instanceof Error) || !error.message.startsWith('RPG Maker: ')) throw error;
			return {
				entries: [],
				warnings,
				warningMessages,
				errors: [error.message],
				errorMessages: [errorTranslation(error)],
				problem: 'RPG Maker needs front, side and back views.',
				problemMessage: message('export.problem.rpgMaker')
			};
		}
	}
	if (o.engines.includes('aseprite')) {
		try {
			files.push(...(await asepriteFiles(m, sheets)));
		} catch (error) {
			if (!(error instanceof Error) || !error.message.startsWith('Aseprite ')) throw error;
			return {
				entries: [],
				warnings,
				warningMessages,
				errors: [error.message],
				problem: 'The animation does not fit the Aseprite format.',
				problemMessage: message('export.problem.aseprite')
			};
		}
	}
	files.push(...agentFiles(o.engines, runtimePath));
	if (o.mount && !rpg) files.push(mountPairFile(o.mount));
	for (const engine of o.engines) {
		const guide = files.find(({ name }) => name === `${engine}/README.txt`);
		if (typeof guide?.data === 'string')
			guide.data = engineGuide(engine, runtimePath).trimEnd() + '\n\n' + guide.data;
	}
	const encoder = new TextEncoder();
	const projectFiles =
		o.includeEditable && !folder
			? (await projectEntries(src, o.projectData, o.historyArtwork)).map(({ name, data }) => ({
					name: `${EDITABLE_EXPORT_DIR}/${name}`,
					data
				}))
			: [];
	try {
		checkArchivePixels(
			projectFiles
				.filter(({ name }) => name.startsWith(`${EDITABLE_EXPORT_DIR}/cells/`))
				.map(({ data }) => data)
		);
	} catch {
		return { ...oversizedExport(), warnings, warningMessages };
	}
	const appearanceNotes = acceptedAppearanceNotes(p, m, identities, composites, o.damagedClips);
	const readme = (includeEditable: boolean) =>
		packageReadme(m, files, {
			runtimePath,
			includeEditable,
			rpgGuide,
			sheetsDir: o.sheetsDir,
			warnings: [...new Set([...notes, ...warnings])],
			appearance: appearanceNotes?.map(({ text }) => text)
		});
	files.unshift({ name: 'README.txt', data: readme(!!projectFiles.length) });
	const names = new Set<string>();
	const directories = new Set<string>();
	for (const { name } of [...files, ...projectFiles]) {
		const segments = name.split('/');
		if (
			segments.some(
				(segment, index) =>
					reservedPathSegment(segment) &&
					!(index === 1 && segment === 'Editor' && segments[0] === 'unity' && segments.length === 3)
			)
		) {
			errors.push(`Reserved export path: ${name}. This export cannot be packaged safely.`);
			errorMessages.push(message('export.error.reservedPath', { path: name }));
		}
		if (
			!name ||
			/[\\:*?"<>|\u0000-\u001f]/.test(name) ||
			name.split('/').some((part) => !part || /[. ]$/.test(part))
		) {
			errors.push(`Unsafe export path: ${name}`);
			errorMessages.push(message('export.error.unsafePath', { path: name }));
		}
		const pathKey = name.toLowerCase();
		const folders = segments.slice(0, -1).map((_, index) =>
			segments
				.slice(0, index + 1)
				.join('/')
				.toLowerCase()
		);
		if (names.has(pathKey) || directories.has(pathKey) || folders.some((dir) => names.has(dir))) {
			errors.push(`Duplicate export path: ${name}`);
			errorMessages.push(message('export.error.duplicatePath', { path: name }));
		}
		names.add(pathKey);
		for (const dir of folders) directories.add(dir);
	}
	if (errors.length)
		return {
			entries: [],
			warnings,
			warningMessages,
			errors,
			errorMessages,
			problem: 'Some file names cannot be packaged safely.',
			problemMessage: message('export.problem.unsafeNames')
		};
	const entries = await Promise.all(
		files.map(async (f: OutFile) => ({
			name: f.name,
			data:
				typeof f.data === 'string'
					? encoder.encode(f.data)
					: f.data instanceof Uint8Array
						? f.data
						: await encodePngBytes(f.data)
		}))
	);
	const withoutEditable = projectFiles.length
		? [
				{
					name: 'README.txt',
					data: encoder.encode(readme(false))
				},
				...entries.slice(1)
			]
		: undefined;
	entries.push(...projectFiles);
	// Only files built from text can carry the export time; their sources are kept so another time costs no encoding.
	const text = new Map<number, string>();
	files.forEach((f, i) => {
		if (typeof f.data === 'string') text.set(i, f.data);
	});
	return {
		entries,
		withoutEditable,
		...(runtime && runtimeEngine
			? {
					bundle: {
						engine: runtimeEngine,
						revision: runtime.revision,
						files: [
							...runtime.files,
							...runtimeAgentFiles(runtimeEngine, runtime.files[0]!.name)
						].map(({ name, data }) => ({ name, data: encoder.encode(data) }))
					}
				}
			: {}),
		warnings,
		warningMessages,
		appearanceNotes,
		errors,
		errorMessages,
		...(o.filesOnly || folder
			? { retime: (exportedAt: string) => retime(entries, text, m, exportedAt) }
			: {})
	};
}

/** Every form the build embeds the manifest in: compact JSON and manifest.json's text, each also escaped inside another JSON
 *  string (GDevelop carries its controller's manifest in game.json and Paperdoll.js). */
function manifestForms(m: Manifest): string[] {
	const compact = JSON.stringify(m),
		written = manifestText(m);
	return [
		compact,
		JSON.stringify(compact).slice(1, -1),
		written,
		JSON.stringify(written).slice(1, -1)
	];
}

/** Drops mirrored rows that are exact flips from every grid, then records the stored rows in the manifest. */
function compactSheets(m: Manifest, files: OutFile[], sheets: Map<string, Img>): Map<string, Img> {
	// Every written grid, outfit sheets included, must prove the flip.
	const written = new Map(
		files.flatMap((f) =>
			typeof f.data === 'object' && 'w' in f.data ? [[f.name, f.data] as [string, Img]] : []
		)
	);
	const grids = manifestGrids(m, written);
	const rows = compactRows(m, grids.values());
	if (!rows) return sheets;
	const compact = new Map(sheets);
	const kept = new Map([...grids].map(([path, grid]) => [path, keepRows(m, grid, rows)]));
	for (const path of sheets.keys()) if (kept.has(path)) compact.set(path, kept.get(path)!);
	m.export = { ...m.export!, rows };
	for (const file of files)
		if (file.name === 'manifest.json') file.data = manifestText(m);
		else if (kept.has(file.name)) file.data = kept.get(file.name)!;
	return compact;
}

/** The export's files with another export time. A build is deterministic, so the two differ only where the time appears:
 *  rewriting those manifest embeddings reproduces a build with that time byte for byte. */
function retime(
	entries: ZipEntry[],
	text: ReadonlyMap<number, string>,
	m: Manifest,
	exportedAt: string
): ZipEntry[] | null {
	const old = m.export!.exportedAt;
	if (exportedAt === old) return entries;
	const from = manifestForms(m),
		to = manifestForms({ ...m, export: { ...m.export!, exportedAt } });
	const encoder = new TextEncoder();
	let missed = false;
	const out = entries.map((entry, i) => {
		const source = text.get(i);
		if (source === undefined) return entry;
		let next = source;
		// A function, so `$&`, `$$` and the like in a name are copied as written rather than read as patterns.
		for (const [k, search] of from.entries())
			if (next.includes(search)) next = next.replaceAll(search, () => to[k]!);
		// The old time anywhere else (a file that embeds it some other way, or a name that happens to contain it): the
		// caller builds again instead, so a file never keeps a stale time.
		if (next.includes(old)) missed = true;
		return next === source ? entry : { name: entry.name, data: encoder.encode(next) };
	});
	return missed ? null : out;
}

const oversizedExport = () => ({
	entries: [],
	problem: 'This export is too large.',
	problemMessage: message('export.problem.tooLarge'),
	errors: ['The archive exceeds PixelDoll’s size limits.'],
	errorMessages: [message('export.error.sizeLimits')]
});

export async function exportZip(
	p: Project,
	o: ExportOptions,
	notes?: string[],
	noteMessages?: Map<string, Message>
): Promise<ExportResult & { zip: Uint8Array | null }> {
	const r = await exportFiles(p, o, notes);
	const warningMessages = new Map([...(noteMessages ?? []), ...(r.warningMessages ?? [])]);
	const warnings = [...new Set([...(notes ?? []), ...r.warnings])];
	if (r.errors.length) return { ...r, warnings, warningMessages, zip: null };
	const oversized = () => ({ ...oversizedExport(), warnings, warningMessages, zip: null });
	if (!fitsEditableZip(r.entries)) return oversized();
	if (o.filesOnly || o.layout === 'folder')
		return { ...r, warnings, warningMessages, zip: new Uint8Array() };
	let bytes: Uint8Array;
	try {
		bytes = await zip(r.entries, { deflate: true });
	} catch (error) {
		console.warn('Could not compress export; saving without ZIP compression', error);
		bytes = await zip(r.entries);
	}
	return bytes.length <= MAX_ZIP_BYTES
		? { ...r, warnings, warningMessages, zip: bytes }
		: oversized();
}
