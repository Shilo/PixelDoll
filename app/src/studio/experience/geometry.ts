// Scene composition shared by CSS (as custom properties), the actor canvas, the cast and toasts, so the
// character's feet, the playback bar, the panel and the world's floor all agree on one set of numbers.
// Approved in docs/design/2026-11-11-ui-refinement/ui-lab-5.html (its geo()).

import type { PanelSide } from './panelSettings.svelte.ts';
/** A creation screen is the Studio's shell (New state, New item, New move) or Characters' (New character) with a creation
 *  panel in place of the host's own panel. */
export type Screen = 'characters' | 'studio' | 'creation';
/** How a creation screen is placed beyond the Studio's rules. */
export interface CreationPlacement {
	/** Space for a pinned purchase, section links and one complete row of choices. */
	minimumSheet?: number;
	/** Hosted on Characters (New character): a side panel keeps Characters' feet line and panel box. */
	characters?: boolean;
	/** The visible viewport's height, which a phone keyboard can make shorter than the window; 0 reads as the window's. */
	visible?: number;
}
export interface Box {
	l: number;
	r: number;
	t: number;
	b: number;
}
export interface Layout {
	screen: Screen;
	w: number;
	h: number;
	/** Short landscape: the panel stays beside the stage. */
	short: boolean;
	/** The panel is a bottom sheet (phones and portrait tablets). */
	sheet: boolean;
	/** The editor uses the space below the toolbar when a split cannot fit; a creation panel does below CREATION_ROOM. */
	panelOnly: boolean;
	phone: boolean;
	edge: number;
	top: number;
	/** Header row height and the header's bottom edge. */
	row: number;
	headerBottom: number;
	rail: number;
	/** Bottom sheet height and top. A rail, a closed panel and the single-pane editor reserve no height. */
	sheetHeight: number;
	sheetTop: number;
	/** Side rail top. */
	railTop: number;
	/** Free stage: between the header (and phone view tabs) and the panel. */
	stage: Box;
	/** Playback bar top and height (Customize). */
	playbackTop: number;
	playbackHeight: number;
	/** A narrow stage: the bar keeps 44 px targets by moving Inspect into More and dropping its separators. */
	compactPlayback: boolean;
	/** Too narrow even for that: one facing button that cycles the directions replaces the direction buttons. */
	cycleFacing: boolean;
	/** Too short beside the panel for the rows more than four directions wrap to: those share the one button too. */
	cycleManyFacings: boolean;
	/** Characters on a phone: where the cast list starts. */
	listTop: number;
	/** The character's feet. */
	feet: { x: number; y: number };
	/** The still world of Characters and Preview: its horizon, the floor line its scale comes from and how far from the
	 * vanishing line it reaches. All follow the window only, so loading or switching a character, or opening a panel,
	 * never moves the horizon or rescales the world. */
	world: { eye: number; floor: number; reach: number };
	/** Share of the free height the character may fill. */
	fill: number;
	/** The column toasts center over: the stage beside a tall rail, else (a sheet, short landscape) the whole width,
	 * where a toast wraps less and so covers less of the character. */
	column: { l: number; r: number };
	/** Toast top edge. */
	toastTop: number;
}

export const PLAYBACK_HEIGHT = 54;
/** The phone's floating view tab row under the header. */
export const VIEW_TABS = 40;
/** The side rail's first row: Customize's panel tabs, 44 px. */
const PANEL_ROW = 44;
/** In the live views the eye line sits this share of the visible character height above the feet. */
export const EYE = 0.86;
/** The still world's horizon, as a share of the way from the header down to the floor line: the eye line of a typical
 * character there. */
const HORIZON = 0.64;
/** The playback bar in three rows, as eight directions wrap it on narrow phones. */
const WRAPPED_PLAYBACK = 146;

/** Reserve the full facing row before loading the rig. Compact controls have 18px of
 * horizontal padding and borders. Eight 44px buttons and seven 2px gaps need 366px. */
export function previewPlaybackHeight(g: Layout): number {
	const width = g.stage.r - g.stage.l;
	if (g.cycleFacing || width >= EIGHT_FACING_STAGE) return PLAYBACK_HEIGHT;
	if (width < 384 && !g.cycleManyFacings) return WRAPPED_PLAYBACK;
	return PLAYBACK_HEIGHT + PLAYBACK_BUTTON;
}

export function ringRadius(bodyWidth: number, scale: number, magnification = 1): number {
	return Math.max(12, bodyWidth * scale * magnification * 0.35) / magnification;
}

export function ringRise(
	standingHeight: number,
	scale: number,
	verticalRadius: number,
	dpr = 1
): number {
	const density = Math.max(1, dpr);
	return (
		Math.floor(Math.max(0, Math.min((standingHeight * scale) / 32, verticalRadius / 2)) * density) /
		density
	);
}

const GAP = 12;
/** Stage widths below which the playback bar goes compact, then cycles facing (Play, move, four directions need ~300 px). */
const COMPACT_STAGE = 430,
	CYCLE_STAGE = 300;
/** One more 44 px playback button and its gap (Stow, while a held item is equipped): the bar goes compact that much sooner
 *  instead of wrapping to a second row. */
export const PLAYBACK_BUTTON = 46;
// Eight directions plus Inspect, Mount and Stow need 545px including gaps and padding.
export const PREVIEW_EXTRA = 550 - COMPACT_STAGE;
/** The shortest bottom sheet that still shows a category header and a row of tiles. */
const MIN_SHEET = 200;
/** Studio and creation aim for the same panel height in portrait, within each stage's space budget. */
const sheetTarget = (height: number) => Math.round(0.62 * height);
/** A stage this wide holds eight directions and every other playback button in one row, or two with a long move name. */
const EIGHT_FACING_STAGE = 740;
/** The least height above a wrapped playback bar: a 64 px frame at its own size, 16 px below the stage top. */
const WRAPPED_STAGE = 16 + 64;
/** Stage height the playback bar needs under the header: the feet 16 px below the stage top, 14 px above the bar,
 * the bar and its 10 px gap above a sheet. */
const STAGE_FLOOR = 16 + 14 + PLAYBACK_HEIGHT + 10;
/** The narrowest stage worth keeping beside a side rail. */
const MIN_STAGE = 200;
/** Room above the feet a phone keeps for the hero: a whole 64 px frame at 2 whole pixels per pixel. */
const PHONE_HERO = 128;
const COMPACT_FILL = 0.9;
/** Below this much height under the header, a creation panel takes all of it and the stage is hidden. */
const CREATION_ROOM = 300;
/** Room a creation sheet leaves under the feet for the floor ring and the gap above the sheet. */
const CREATION_BELOW_FEET = 44;

export function layout(
	w: number,
	h: number,
	screen: Screen,
	measuredPlaybackHeight = 0,
	/** The Studio's panel is open; a creation panel always is. */
	panelShown = true,
	panelSide: PanelSide = 'right',
	showPlayback = true,
	/** Width of optional playback buttons beyond the usual set (PLAYBACK_BUTTON each). */
	playbackExtra = 0,
	placement: CreationPlacement = {}
): Layout {
	// A creation screen lays out in what a phone keyboard leaves visible, so its panel, stage and toasts stay above it.
	if (screen === 'creation' && placement.visible && placement.visible < h)
		h = Math.round(placement.visible);
	if (screen === 'creation' && placement.characters)
		return charactersCreation(w, h, panelSide, placement.minimumSheet);
	const playbackHeight = !showPlayback
		? 0
		: screen !== 'characters'
			? Math.max(PLAYBACK_HEIGHT, measuredPlaybackHeight)
			: PLAYBACK_HEIGHT;
	const short = h <= 540,
		phone = w <= 600;
	const edge = phone ? 16 : w < 1100 ? 20 : w >= 1920 ? 32 : 24;
	const top = short || phone ? 8 : 12,
		row = short || phone ? 44 : 48,
		headerBottom = top + row;
	// Desktop panels grow to a third of the window (up to 480 px) so the Wardrobe fits 3 items per row at 1280 and 4 from
	// 1440 (ui-lab-9); the hero's scale is set by the height, so it only shifts left.
	const rail = w < 1100 ? (w < 900 ? 300 : 320) : Math.min(480, Math.max(340, w * 0.33));
	// A creation screen keeps the Studio's panel box and stage on a side panel. Its panel cannot close.
	const creation = screen === 'creation';
	const studio = screen === 'studio' || creation;
	const panelOpen = panelShown || creation;
	const singlePane = studio && h - headerBottom < STAGE_FLOOR + PANEL_ROW;
	// Keep small portrait displays and windows too short for side-by-side editing below the header.
	let sheet = singlePane || phone || (!short && (w <= 760 || (w < h && w <= 1024)));
	// Phone widths and sheets float the view tabs in a row under the bar.
	const tabs = studio && (sheet || phone) ? VIEW_TABS : 0;
	// All three Studio views reserve Preview's first row, including on a touch stage with the full action cluster.
	// Wrapped rows take space from the panel first, down to MIN_SHEET, then from the character.
	const portrait = screen === 'studio' && sheet && w < h;
	const target = portrait ? sheetTarget(h) : Math.max(240, h * 0.45);
	const extraPlayback = playbackHeight - PLAYBACK_HEIGHT;
	const heroFloor =
		headerBottom +
		tabs +
		STAGE_FLOOR +
		(portrait
			? Math.ceil(PHONE_HERO / COMPACT_FILL) + Math.max(0, extraPlayback)
			: PHONE_HERO / 0.75 - (showPlayback ? 0 : PLAYBACK_HEIGHT));
	let sheetHeight = sheet
		? Math.round(Math.min(h - 250, target, Math.max(MIN_SHEET, h - heroFloor)))
		: 0;
	if (sheet && sheetHeight < MIN_SHEET) {
		// Too short for a usable sheet (a phone in landscape, a squat window): the panel moves beside the stage when a
		// stage still fits next to it. Keep a usable sheet where the stage can fit above it, or use a single pane.
		if (!singlePane && w - edge - rail - GAP >= MIN_STAGE) {
			sheet = false;
			sheetHeight = 0;
		} else sheetHeight = h - headerBottom - tabs - STAGE_FLOOR >= MIN_SHEET ? MIN_SHEET : 0;
	}
	if (studio && sheet && sheetHeight) {
		const available = h - headerBottom - tabs - STAGE_FLOOR - extraPlayback;
		sheetHeight = available >= MIN_SHEET ? Math.min(sheetHeight, available) : 0;
	}
	const openSheetTop = h - sheetHeight;
	const panelOnly = studio && panelOpen && sheet && !sheetHeight;
	if (studio && (!panelOpen || panelOnly)) sheetHeight = 0;
	const sheetTop = h - sheetHeight;
	const railTop = headerBottom + (short ? 4 : 12);
	const reserved = !sheet && (!studio || panelOpen) ? edge + rail + GAP : 0;
	const left = (studio || screen === 'characters') && panelSide === 'left' ? reserved : 0;
	const stage: Box = { l: left, r: w - (reserved - left), t: headerBottom + tabs, b: sheetTop };
	const stageWidth = stage.r - stage.l,
		compactPlayback = stageWidth <= COMPACT_STAGE + playbackExtra,
		cycleFacing = stageWidth < CYCLE_STAGE;
	// A phone held sideways (short, with the floating view tabs) lowers the bar to the window edge and lets the hero
	// fill more of the little height left, so it still draws at 2 whole pixels per pixel.
	const tight = studio && short && !sheet && tabs > 0;
	// The bar never rises into the header or the view tabs, even in windows too short for the usual spacing.
	const playbackTop = Math.max(
		stage.t + 16 + 14,
		(sheetHeight ? sheetTop - 10 : tight ? h - 8 : h - edge) - playbackHeight
	);
	// Follows the window and the panel only: the bar's measured height depends on this choice.
	const cycleManyFacings =
		studio &&
		!sheet &&
		stageWidth < EIGHT_FACING_STAGE &&
		(tight ? h - 8 - 10 : h - edge - 14) - WRAPPED_PLAYBACK - stage.t < WRAPPED_STAGE;
	const listTop = Math.round(h * 0.6);
	// The feet always stay below the header, even in windows too short for the usual spacing.
	const feetY = Math.max(
		stage.t + 16,
		studio ? playbackTop - (tight ? 10 : 14) : sheet ? listTop - 86 : h - edge - 100
	);
	// Customize's playback bar bottom with its panel open, and the gap between the bar and the feet above it.
	const barBottom = openSheetTop < h ? openSheetTop - 10 : tight ? h - 8 : h - edge,
		barGap = tight ? 10 : 14;
	// The higher of the two screens' feet, so both stand below the one horizon they share.
	const worldFloor = Math.max(
		headerBottom + 16,
		Math.min(sheet ? listTop - 86 : h - edge - 100, barBottom - PLAYBACK_HEIGHT - barGap)
	);
	// A wrapped bar lifts the feet after the character loads, so a short stage's horizon already leaves room for them.
	const horizon = Math.min(
		headerBottom + HORIZON * (worldFloor - headerBottom),
		Math.max(stage.t + 16, barBottom - WRAPPED_PLAYBACK - barGap) - 24
	);
	const feetX = Math.round((stage.l + stage.r) / 2);
	const column = sheet || short ? { l: 0, r: w } : { l: stage.l, r: stage.r };
	const placed: Layout = {
		screen,
		w,
		h,
		short,
		sheet,
		panelOnly,
		phone,
		edge,
		top,
		row,
		headerBottom,
		rail,
		sheetHeight,
		sheetTop,
		railTop,
		stage,
		playbackTop,
		playbackHeight,
		compactPlayback,
		cycleFacing,
		cycleManyFacings,
		listTop,
		feet: { x: feetX, y: feetY },
		// Every screen and panel state, creation screens included, shares the world of Customize with its panel open, so
		// opening one never moves the horizon or rescales the world. The playback bar counts at its usual height: it is
		// measured, and shown, only after a character loads.
		world:
			screen === 'studio' &&
			panelOpen &&
			panelSide === 'right' &&
			playbackHeight === PLAYBACK_HEIGHT
				? {
						eye: horizon,
						floor: worldFloor,
						reach: Math.max(feetX, w - feetX)
					}
				: layout(w, h, 'studio').world,
		fill: tight || (portrait && sheetHeight > 0) ? COMPACT_FILL : studio ? 0.75 : 0.6,
		column,
		// Spanning the width beside a short rail, a toast on Customize starts under the panel tabs so it never covers
		// them. Characters keeps it high: lower, it would hide the selected character, the screen's hero.
		toastTop: Math.max(
			headerBottom + 8 + tabs + (panelOnly ? PANEL_ROW : 0),
			studio && panelOpen && !sheet && short ? railTop + PANEL_ROW + 8 : 0
		)
	};
	return creation && sheet ? creationSheet(placed, placement.minimumSheet) : placed;
}

/**
 * New character on Characters. On a side panel it is Characters' own layout on the same side, so the feet line and the
 * panel box do not move on entry. On a sheet layout, or with the stage hidden, it takes the same taller creation sheet as
 * every other creation screen, with the hero just above it: the documented exception to the fixed feet line, since
 * Characters' phone layout puts its list on the world, not in a sheet.
 */
function charactersCreation(
	w: number,
	h: number,
	panelSide: PanelSide,
	minimumSheet?: number
): Layout {
	const shared = layout(w, h, 'creation', 0, true, panelSide, true, 0, { minimumSheet });
	if (shared.sheet || shared.panelOnly) return shared;
	// Beside a short rail, toasts start under the panel's index row, as on every creation screen.
	return {
		...layout(w, h, 'characters', 0, true, panelSide),
		screen: 'creation',
		toastTop: shared.toastTop
	};
}

/**
 * A creation screen can use the full target while 200 px of stage remain. There are no view tabs or stage bar,
 * and the feet sit just above the sheet. With under CREATION_ROOM px below the header or less than MIN_SHEET
 * for the panel, the panel fills the room and the stage is hidden.
 */
function creationSheet(g: Layout, minimumSheet = 0): Layout {
	const room = g.h - g.headerBottom;
	const taller = Math.min(room, Math.max(g.sheetHeight, Math.min(sheetTarget(g.h), room - 200)));
	const panelOnly = room < CREATION_ROOM || taller < Math.max(MIN_SHEET, minimumSheet);
	const sheetHeight = panelOnly ? 0 : taller;
	const sheetTop = g.h - sheetHeight;
	const feetY = Math.max(g.headerBottom + 16, sheetTop - CREATION_BELOW_FEET);
	return {
		...g,
		panelOnly,
		sheetHeight,
		sheetTop,
		stage: { ...g.stage, t: g.headerBottom, b: sheetTop },
		playbackTop: feetY + 14,
		playbackHeight: 0,
		feet: { x: g.feet.x, y: feetY },
		toastTop: g.headerBottom + 8 + (panelOnly ? PANEL_ROW : 0)
	};
}

/** Room around the feet the hero may fill: its share of the free height above them, 31% of the stage width to each
 * side and down to the stage bottom. The actor canvas and the cast both fit into it. */
export function heroRoom(g: Layout): { above: number; side: number; below: number } {
	return {
		above: Math.max(0, g.feet.y - g.stage.t - 16) * g.fill,
		side: Math.max(0, g.stage.r - g.stage.l) * 0.31,
		below: Math.max(8, g.stage.b - g.feet.y)
	};
}

/** Move the stage through the panel's reservation while keeping the open layout's control variants. */
export function slideStage(open: Layout, closed: Layout, progress: number): Layout {
	const between = (from: number, to: number) => from + (to - from) * progress;
	return {
		...open,
		stage: {
			l: between(closed.stage.l, open.stage.l),
			r: between(closed.stage.r, open.stage.r),
			t: open.stage.t,
			b: between(closed.stage.b, open.stage.b)
		},
		sheetHeight: between(closed.sheetHeight, open.sheetHeight),
		fill: between(closed.fill, open.fill),
		sheetTop: between(closed.sheetTop, open.sheetTop),
		playbackTop: between(closed.playbackTop, open.playbackTop),
		feet: {
			x: between(closed.feet.x, open.feet.x),
			y: between(closed.feet.y, open.feet.y)
		}
	};
}

/** How far a live actor reaches, from the feet: `above` (the tallest gear, a mount, the jump's apex), its standing
 * `body` height and `below` (a mount's hooves). In art px for liveFrame, in CSS px as drawn for liveFeetY. */
export interface LiveReach {
	above: number;
	body: number;
	below: number;
}

/**
 * Top-down and Side-scroller have no playback bar, so they stand the character's body at the middle of the free stage.
 * Fitting this frame (the reach, pivoted at the body's middle) into liveRoom finds the largest scale that keeps the whole
 * reach inside the stage that way.
 */
export function liveFrame(frame: { x: number; w: number }, reach: LiveReach) {
	return {
		x: frame.x,
		w: frame.w,
		y: Math.max(0, reach.above - reach.body / 2),
		h: Math.max(0, reach.above - reach.body / 2) + reach.body / 2 + reach.below
	};
}
export function liveRoom(
	g: Layout,
	touchRight: number | null = null
): { above: number; side: number; below: number } {
	const half = Math.max(0, g.stage.b - g.stage.t - 32) / 2;
	const side =
		touchRight === null ? heroRoom(g).side : Math.max(1, (touchRight - g.stage.l - g.edge) / 2);
	return { above: half, below: half, side };
}

/**
 * Where the live views put the feet: the body's middle at the stage's middle, lowered as far as the reach's top needs
 * (a tall hat, a mount, the jump's apex), but never so far that the feet and what is below them leave the stage. Zoomed
 * in past what the stage holds, the feet stay in view and the reach's top goes first.
 */
export function liveFeetY(g: Layout, reach: LiveReach): number {
	const { above, body, below } = reach;
	if (![above, body, below].every(Number.isFinite)) return g.feet.y;
	const top = g.stage.t + 16,
		bottom = g.stage.b - 16,
		middle = (g.stage.t + g.stage.b) / 2;
	return Math.round(
		Math.max(top, Math.min(bottom - Math.max(0, below), Math.max(middle + body / 2, top + above)))
	);
}

/** The narrowest readable column for the live views' notes beside their controls. */
const LIVE_NOTE_MIN = 80;
/** The touch cluster's full-size width, which the notes leave room for with 30 px of air: its box (actionArc.ts actionBox, with Stow's slot, shown or not, held by
 *  live-actions.test). A plain number, as e2e specs import this module outside Vite. */
export const TOUCH_CLUSTER_WIDTH = 168;

/** The touch controls rise beside the actor as the sheet opens. Reserve their full width plus a margin for
 * camera travel at the open position, returning that space as the controls slide back down. */
export function liveTouchRight(g: Layout, clusterScale: number, progress = 1): number | null {
	if (!g.sheetHeight || g.w >= g.h) return null;
	return g.stage.r - g.edge - (Math.ceil(TOUCH_CLUSTER_WIDTH * clusterScale) + GAP) * progress;
}
/**
 * Room the live views' notes get beside the action controls at the stage's lower right: the touch cluster at
 * `clusterScale` (actionArc.ts actionScale), the same with or without Stow, or the mouse bar (Stow adds one more button).
 * Below LIVE_NOTE_MIN the notes stack above the controls.
 */
export function liveNoteRoom(
	stageRoom: number,
	touch: boolean,
	stow: boolean,
	clusterScale = 1
): number {
	return (
		stageRoom - (touch ? Math.ceil(TOUCH_CLUSTER_WIDTH * clusterScale) + 30 : 196 + (stow ? 40 : 0))
	);
}
export function liveNotesBeside(
	stageRoom: number,
	touch: boolean,
	stow: boolean,
	clusterScale = 1
): boolean {
	return liveNoteRoom(stageRoom, touch, stow, clusterScale) >= LIVE_NOTE_MIN;
}

/** Largest whole-pixel scale at which a `width`×`height` px character above the feet fits its room. */
export function heroScale(g: Layout, height: number, width: number): number {
	const room = heroRoom(g);
	return Math.max(
		1,
		Math.floor(Math.min(room.above / Math.max(1, height), (2 * room.side) / Math.max(1, width)))
	);
}

export interface WorldArt {
	/** Image size in px. */
	width: number;
	height: number;
	/** Horizon (the eye line) and floor point as fractions of the image height; the floor point sits on the vanishing line x 0.5. */
	horizon: number;
	floor: number;
	/** The floor's focal length in image px (config.ts WORLDS). */
	focal: number;
}
export interface Placement {
	scale: number;
	x: number;
	y: number;
	/** Where the image horizon sits. */
	eye: number;
	/** Whether the image's vanishing line (x 0.5) sits on the character; false only when that would need over 1.3x
	 * (then the image is 1.3x and clamped to the viewport edge on the far side). */
	centered: boolean;
}

/** Uniformly scale the world (never stretch) with its horizon on `eye` and its vanishing line on the character,
 * covering the viewport with no gaps. The floor is a uniform plane, so feet anywhere below the horizon stand on it. */
export function placeWorld(
	g: Layout,
	art: WorldArt,
	feet: { x: number; y: number },
	eye: number,
	reach = Math.max(feet.x, g.w - feet.x)
): Placement {
	const above = art.horizon * art.height,
		below = (1 - art.horizon) * art.height;
	const base = Math.max(
		// The world's own proportions: its floor point would sit at the feet.
		(feet.y - eye) / ((art.floor - art.horizon) * art.height),
		eye / above,
		(g.h - eye) / below,
		g.w / art.width
	);
	// Grow up to 1.3x to bring the vanishing line onto the character; past that, stay at 1.3x and clamp to the far
	// edge. The scale is continuous in the window size, so resizing never makes the world jump.
	const centeredScale = (2 * reach) / art.width;
	const scale = Math.min(Math.max(base, centeredScale), base * 1.3);
	const centered = centeredScale <= scale * (1 + 1e-9);
	return {
		scale,
		x: Math.min(0, Math.max(g.w - scale * art.width, feet.x - scale * 0.5 * art.width)),
		y: eye - scale * above,
		eye,
		centered
	};
}

/** The still world behind Characters and Preview (Layout.world). */
export const placeStillWorld = (g: Layout, art: WorldArt): Placement =>
	placeWorld(g, art, { x: g.feet.x, y: g.world.floor }, g.world.eye, g.world.reach);
