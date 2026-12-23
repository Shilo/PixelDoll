// Freezes what a problem report says about the moment of a failure. Kept apart from report.svelte.ts, which loads the
// report preview's own dependencies, so toast() in state.svelte.ts can capture without them.
import { get } from 'svelte/store';
import type { AreaName } from '../lib/report/areas.ts';
import type { Problem, ProblemFacts } from '../lib/report/report.ts';
import { trailSnapshot } from '../lib/report/trail.ts';
import { creationModelOf } from '../lib/store/generation.ts';
import { DEFAULT_MOVE, type RigAnimation } from '../lib/rig/rig.ts';
import { pwa } from '../lib/pwa.ts';
import { experience, type CreationFlow } from './experience/state.svelte.ts';
import { usesMoveTemplate } from './movePricing.ts';
import { savedCharacterActionTemplate } from '../lib/pixellab/routes.ts';
import type * as State from './state.svelte.ts';
import type { SheetId } from './state.svelte.ts';

/** What a report reads of Studio's state. State hands it over as it loads: importing it here would be a circle, since
 *  toast() there captures its problems here. */
let studio: Pick<typeof State, 'doc' | 'frames' | 'moving' | 'store' | 'ui'>;
export const readsStudio = (state: typeof studio) => (studio = state);

/** English area names for reports, by the sheet the problem appeared in. */
const AREAS: Record<NonNullable<SheetId>, AreaName> = {
	inspect: 'Inspect',
	connect: 'Connect PixelLab',
	importItems: 'Import items',
	finishLook: 'Finish look',
	export: 'Export',
	activity: 'Activity',
	item: 'Item View and edit',
	gen: 'Item generation',
	move: 'Move progress',
	moveReview: 'Move review',
	itemGeneration: 'Generate items',
	importMoves: 'Import moves',
	importStates: 'Import states',
	stateReview: 'State review',
	appearance: 'Edit appearance',
	rename: 'Rename',
	directions: 'Directions',
	importZip: 'Import from file',
	importPixelLab: 'Import from PixelLab',
	delete: 'Delete',
	details: 'Character View and edit',
	setup: 'Rig setup',
	settings: 'Settings',
	workspaceReport: 'Workspace copy',
	slots: 'Categories',
	frames: 'Frames',
	adjustFrame: 'Adjust frame',
	cost: 'Cost estimate',
	clip: 'Move View and edit'
};

/** Sheets about the library or the app rather than the open character. */
const LIBRARY_AREAS: ReadonlySet<string> = new Set<AreaName>([
	'Characters',
	'Connect PixelLab',
	'Settings',
	'Activity',
	'New character',
	'Workspace copy'
]);

/** The screen in front without a sheet: Characters, the Studio or a creation screen (named by its flow). */
export const screenArea = (): AreaName =>
	experience.screen === 'characters'
		? 'Characters'
		: experience.screen === 'creation'
			? CREATION_AREAS[experience.creation?.flow ?? 'state']
			: 'Studio';
const CREATION_AREAS = {
	state: 'New state',
	item: 'New item',
	looks: 'New try on',
	move: 'New move',
	character: 'New character'
} as const satisfies Record<CreationFlow, AreaName>;
export const areaOf = (sheet: SheetId): AreaName => (sheet ? AREAS[sheet] : screenArea());
/** The area in front now: Settings can open over a sheet without replacing it. */
export const currentArea = (): AreaName =>
	studio.ui.settingsOverlay ? 'Settings' : areaOf(studio.ui.sheet);

/** The open character and failing move, reduced to fixed facts: report.ts checks every value again. The move kind comes only
 *  from a move that surface actually names: the generating spec, the Move review candidate, or Fix frames' selected move. */
function characterFacts(area: string): ProblemFacts['character'] {
	const { doc, frames, moving, store, ui } = studio;
	const manifest = store.project?.manifest;
	if (!manifest) return undefined;
	const base = manifest.items.find((item) => item.id === manifest.rig.baseItem);
	// New move is still setting up its own move: one running behind it is not what failed there.
	const move =
		area !== 'New move' && moving.spec && moving.projectId === doc.id ? moving.spec : undefined;
	const candidate = area === 'Move review' ? store.moveReviews[ui.moveReview] : undefined;
	const frameMove =
		area === 'Frames'
			? manifest.rig.animations.find((animation) => animation.id === frames.anim)
			: undefined;
	// New move names the saved move it redraws.
	const redraw = area === 'New move' ? experience.creation?.redraw : undefined;
	const shownMove = redraw
		? manifest.rig.animations.find((animation) => animation.id === redraw)
		: undefined;
	const moveSpec = move ?? candidate?.spec;
	return {
		frame: { ...manifest.rig.cell },
		directions: manifest.rig.directions.length,
		model: base ? creationModelOf(base) : undefined,
		moveFailure: !!move,
		moveKind: moveSpec
			? usesMoveTemplate(moveSpec)
				? 'built-in'
				: 'custom'
			: savedMoveKind(frameMove ?? shownMove)
	};
}

/** A saved move is built-in only when every drawn view used a PixelLab template, custom when every view was described or
 *  authored; mixed, imported or unknown sources are left out rather than guessed. */
function savedMoveKind(anim: RigAnimation | undefined): 'built-in' | 'custom' | undefined {
	if (!anim || anim.id === DEFAULT_MOVE || anim.kind === 'state') return undefined;
	const motions = Object.values(anim.sources ?? {}).map((source) => source?.motion);
	if (!motions.length) return undefined;
	if (
		motions.every(
			(motion) =>
				/^managed-(?:skeleton-v3|template):/.test(motion ?? '') ||
				savedCharacterActionTemplate(motion)
		)
	)
		return 'built-in';
	if (
		motions.every((motion) => motion?.startsWith('authored:') || motion?.startsWith('pixminimax:'))
	)
		return 'custom';
	return undefined;
}

/** Freezes what a report says about the moment of a problem: its area, the open character, the recent actions and the
 *  page state. Call it where the problem is shown (toast() does), so a Report pressed minutes later, on another sheet or
 *  character, still describes the failure. `failedAt` is when it happened (performance.now()), if known. Without an area, the
 *  problem belongs to the sheet that is open now. `live` means this is the moment it happened, so the page's connection and
 *  update state belong to it; capturing a stored failure later leaves them out. */
export function captureProblem(
	problem: Problem,
	failedAt: number | undefined,
	live = true
): Problem {
	if (problem.captured) return problem;
	const area = problem.area ?? currentArea();
	// A download can name a character other than the open one, and its failure says nothing about an in-flight move; a stored
	// record can belong to any character; outside Studio, or on a sheet about the whole library, the last opened character
	// is not part of the problem. Only character facts supplied with them are kept.
	const character =
		problem.facts?.character ??
		(problem.facts?.download === undefined &&
		!problem.record &&
		experience.screen !== 'characters' &&
		!LIBRARY_AREAS.has(area)
			? characterFacts(area)
			: undefined);
	// A stored record that did not settle in this page has no actions of this page to show.
	const trail =
		problem.trail ??
		(problem.record && failedAt === undefined ? undefined : trailSnapshot(failedAt));
	return {
		...problem,
		area,
		facts: {
			...problem.facts,
			character,
			offline: (live && navigator.onLine === false) || undefined,
			updateWaiting: (live && !!get(pwa).available) || undefined
		},
		trail,
		failedAt,
		// How long the app had been open when it failed; unknown for a stored failure this tab did not see happen.
		uptime:
			problem.record && failedAt === undefined
				? undefined
				: (Date.now() - performance.timeOrigin) / 1000 -
					(failedAt === undefined ? 0 : Math.max(0, performance.now() - failedAt) / 1000),
		captured: true
	};
}
