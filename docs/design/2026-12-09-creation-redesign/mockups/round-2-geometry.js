/* Round 2 geometry. Design evidence only, never shipped.
   A line-for-line port of layout(), heroRoom(), heroScale(), liveRoom(), liveFeetY() and placeWorld() from
   app/src/studio/experience/geometry.ts, plus creationLayout() for the creation screens. Every position and size of the
   top bar, stage, feet, stage bar, panel and sheet in round-2.html comes from here. */
(() => {
	const PLAYBACK_HEIGHT = 54;
	/** The phone's floating view tab row under the header. */
	const VIEW_TABS = 40;
	/** The side rail's first row: Customize's panel tabs, 44 px. */
	const PANEL_ROW = 44;
	/** The eye line sits this share of the visible character height above the feet. */
	const EYE = 0.86;
	const GAP = 12;
	/** Stage widths below which the playback bar goes compact, then cycles facing. */
	const COMPACT_STAGE = 430,
		CYCLE_STAGE = 300;
	/** The shortest bottom sheet that still shows a category header and a row of tiles. */
	const MIN_SHEET = 200;
	/** Stage height the playback bar needs under the header. */
	const STAGE_FLOOR = 16 + 14 + PLAYBACK_HEIGHT + 10;
	/** The narrowest stage worth keeping beside a side rail. */
	const MIN_STAGE = 200;
	/** Room above the feet a phone keeps for the hero: a whole 64 px frame at 2 whole pixels per pixel. */
	const PHONE_HERO = 128;

	function layout(w, h, screen, measuredPlaybackHeight = 0, panelOpen = true, panelSide = 'right', showPlayback = true, playbackExtra = 0) {
		const playbackHeight = !showPlayback ? 0 : screen === 'studio' ? Math.max(PLAYBACK_HEIGHT, measuredPlaybackHeight) : PLAYBACK_HEIGHT;
		const short = h <= 540,
			phone = w <= 600;
		const edge = phone ? 16 : w < 1100 ? 20 : w >= 1920 ? 32 : 24;
		const top = short || phone ? 8 : 12,
			row = short || phone ? 44 : 48,
			headerBottom = top + row;
		// Desktop panels grow to a third of the window (up to 480 px).
		const rail = w < 1100 ? (w < 900 ? 300 : 320) : Math.min(480, Math.max(340, w * 0.33));
		const studio = screen === 'studio';
		const singlePane = studio && h - headerBottom < STAGE_FLOOR + PANEL_ROW;
		// Keep small portrait displays and windows too short for side-by-side editing below the header.
		let sheet = singlePane || phone || (!short && (w <= 760 || (w < h && w <= 1024)));
		// Phone widths and sheets float the view tabs in a row under the bar.
		const tabs = studio && (sheet || phone) ? VIEW_TABS : 0;
		// Compact heights (320x568) give the stage enough room for a 2x hero above the playback bar before the sheet grows.
		const heroFloor = headerBottom + tabs + 16 + PHONE_HERO / 0.75 + 14 + (showPlayback ? PLAYBACK_HEIGHT : 0) + 10;
		let sheetHeight = sheet ? Math.round(Math.min(h - 250, Math.max(240, h * 0.45), Math.max(200, h - heroFloor))) : 0;
		if (sheet && sheetHeight < MIN_SHEET) {
			// Too short for a usable sheet: the panel moves beside the stage when a stage still fits next to it.
			if (!singlePane && w - edge - rail - GAP >= MIN_STAGE) {
				sheet = false;
				sheetHeight = 0;
			} else sheetHeight = h - headerBottom - tabs - STAGE_FLOOR >= MIN_SHEET ? MIN_SHEET : 0;
		}
		if (studio && sheet && sheetHeight) {
			const available = h - headerBottom - tabs - STAGE_FLOOR - (playbackHeight - PLAYBACK_HEIGHT);
			sheetHeight = available >= MIN_SHEET ? Math.min(sheetHeight, available) : 0;
		}
		const panelOnly = studio && panelOpen && sheet && !sheetHeight;
		if (studio && (!panelOpen || panelOnly)) sheetHeight = 0;
		const sheetTop = h - sheetHeight;
		const railTop = headerBottom + (short ? 4 : 12);
		const reserved = !sheet && (!studio || panelOpen) ? edge + rail + GAP : 0;
		const left = studio && panelSide === 'left' ? reserved : 0;
		const stage = { l: left, r: w - (reserved - left), t: headerBottom + tabs, b: sheetTop };
		const stageWidth = stage.r - stage.l,
			compactPlayback = stageWidth <= COMPACT_STAGE + playbackExtra,
			cycleFacing = stageWidth < CYCLE_STAGE;
		// A phone held sideways lowers the bar to the window edge and lets the hero fill more of the little height left.
		const tight = studio && short && !sheet && tabs > 0;
		// The bar never rises into the header or the view tabs.
		const playbackTop = Math.max(stage.t + 16 + 14, (sheetHeight ? sheetTop - 10 : tight ? h - 8 : h - edge) - playbackHeight);
		const listTop = Math.round(h * 0.6);
		// The feet always stay below the header.
		const feetY = Math.max(stage.t + 16, studio ? playbackTop - (tight ? 10 : 14) : sheet ? listTop - 86 : h - edge - 100);
		const column = sheet || short ? { l: 0, r: w } : { l: stage.l, r: stage.r };
		return {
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
			listTop,
			feet: { x: Math.round((stage.l + stage.r) / 2), y: feetY },
			fill: tight ? 0.9 : studio ? 0.75 : 0.6,
			column,
			// Beside a short rail a Customize toast starts under the panel tabs; Characters keeps it high.
			toastTop: Math.max(headerBottom + 8 + tabs + (panelOnly ? PANEL_ROW : 0), studio && panelOpen && !sheet && short ? railTop + PANEL_ROW + 8 : 0)
		};
	}

	/** Room around the feet the hero may fill: its share of the free height above them, 31% of the stage width per side. */
	function heroRoom(g) {
		return {
			above: Math.max(0, g.feet.y - g.stage.t - 16) * g.fill,
			side: Math.max(0, g.stage.r - g.stage.l) * 0.31,
			below: Math.max(8, g.stage.b - g.feet.y)
		};
	}

	/** Largest whole-pixel scale at which a width x height px character above the feet fits its room. */
	function heroScale(g, height, width) {
		/* Mockup only (creation sheets): the largest whole scale whose body fits between 12 px under the top bar and the
		   feet, which sit 44 px above the sheet (creationLayout). */
		if (g.creationSheet) return Math.max(1, Math.floor((g.feet.y - g.headerBottom - 12) / Math.max(1, height)));
		const room = heroRoom(g);
		return Math.max(1, Math.floor(Math.min(room.above / Math.max(1, height), (2 * room.side) / Math.max(1, width))));
	}

	function liveRoom(g) {
		const half = Math.max(0, g.stage.b - g.stage.t - 32) / 2;
		return { above: half, below: half, side: heroRoom(g).side };
	}

	/** The live views stand the body's middle at the stage's middle, lowered as far as the reach's top needs. */
	function liveFeetY(g, reach) {
		const { above, body, below } = reach;
		if (![above, body, below].every(Number.isFinite)) return g.feet.y;
		const top = g.stage.t + 16,
			bottom = g.stage.b - 16,
			middle = (g.stage.t + g.stage.b) / 2;
		return Math.round(Math.max(top, Math.min(bottom - Math.max(0, below), Math.max(middle + body / 2, top + above))));
	}

	/** Uniformly scale the world with its horizon on the character's eye line and its vanishing line on the character. */
	function placeWorld(g, art, feet, characterHeight) {
		// Only Customize shows a bottom sheet; the world reaches just under it. Characters' list sits on the world itself.
		const coverBottom = g.sheetHeight && g.screen === 'studio' ? g.sheetTop + 24 : g.h;
		const eye = feet.y - EYE * characterHeight,
			above = art.horizon * art.height,
			below = (1 - art.horizon) * art.height;
		const base = Math.max((EYE * characterHeight) / ((art.floor - art.horizon) * art.height), eye / above, (coverBottom - eye) / below, g.w / art.width);
		// Grow up to 1.3x to bring the vanishing line onto the character; past that, clamp to the far edge.
		const centeredScale = (2 * Math.max(feet.x, g.w - feet.x)) / art.width;
		const scale = Math.min(Math.max(base, centeredScale), base * 1.3);
		const centered = centeredScale <= scale * (1 + 1e-9);
		return {
			scale,
			x: Math.min(0, Math.max(g.w - scale * art.width, feet.x - scale * 0.5 * art.width)),
			y: eye - scale * above,
			coverBottom,
			eye,
			centered
		};
	}

	/** World art from config.ts WORLDS and WORLD_SIZE. */
	const WORLD = {
		dark: { width: 1672, height: 941, horizon: 0.53, floor: 0.8, focal: 700 },
		light: { width: 1672, height: 941, horizon: 0.475, floor: 0.8, focal: 760 }
	};

	/** Mockup only, not in geometry.ts: Characters honors the saved panel side (round 2 proposes it). layout() reserves the
	 *  rail on the right for every screen but the Studio; this moves that reservation to the left, nothing else. */
	function mirrorCharacters(g, side) {
		if (side !== 'left' || g.sheet) return g;
		const reserved = g.edge + g.rail + GAP;
		const stage = { ...g.stage, l: reserved, r: g.w };
		return { ...g, stage, feet: { x: Math.round((stage.l + stage.r) / 2), y: g.feet.y }, column: g.short ? g.column : { l: stage.l, r: stage.r } };
	}

	/** Characters: layout(w, h, 'characters'), mirrored for a left panel. */
	function charactersLayout(w, h, side = 'right') {
		return mirrorCharacters(layout(w, h, 'characters'), side);
	}

	/** Below this much height under the top bar, the creation panel takes all of it and the stage is hidden. */
	const CREATION_PANEL_ONLY = 300;
	/** Room under the feet on a creation sheet for the ring, the facing marks and the gap above the sheet. */
	const BELOW_FEET = 44;

	/** The creation sheet: at least the screen's own sheet, else 62% of the window, leaving 200 px of stage under the bar. */
	function creationSheetHeight(h, headerBottom, sheetHeight) {
		const room = h - headerBottom;
		if (room < CREATION_PANEL_ONLY) return room;
		return Math.min(room, Math.max(sheetHeight, Math.min(Math.round(0.62 * h), room - 200)));
	}

	/**
	 * Layout for a creation screen.
	 * kind 'preview' (New item, New move, New state): exactly layout(w, h, 'studio', 0, true, side, true) on rails.
	 * kind 'characters' (New character): layout(w, h, 'characters', 0, true, side, false), so the feet line, the hero fill
	 *   (0.6) and the rail come from Characters' own call, with the rail mirrored for a left panel (mirrorCharacters).
	 * Both depart on sheet layouts: the sheet is creationSheetHeight() tall, the stage runs from the top bar (no view tabs
	 *   row) to the sheet's top, the stage bar is hidden (showBar false) and the feet sit 44 px above the sheet. heroScale()
	 *   then fits the body between 12 px under the top bar and the feet (creationSheet). With under 300 px below the top
	 *   bar the panel fills it all and the stage is hidden (panelOnly).
	 */
	function creationLayout(w, h, kind, side = 'right') {
		const base = kind === 'preview' ? layout(w, h, 'studio', 0, true, side, true) : mirrorCharacters(layout(w, h, 'characters', 0, true, side, false), side);
		const g = { ...base, showBar: kind === 'preview', panelOnly: false };
		if (!g.sheet) return g;
		const sheetHeight = creationSheetHeight(h, g.headerBottom, base.sheetHeight);
		const sheetTop = h - sheetHeight;
		const stage = { ...g.stage, t: g.headerBottom, b: sheetTop };
		const panelOnly = sheetTop <= g.headerBottom;
		const feetY = Math.max(stage.t + 16, sheetTop - BELOW_FEET);
		return { ...g, showBar: false, creationSheet: true, panelOnly, sheetHeight, sheetTop, stage, feet: { x: g.feet.x, y: feetY } };
	}

	window.R2Geometry = {
		layout,
		heroRoom,
		heroScale,
		liveRoom,
		liveFeetY,
		placeWorld,
		charactersLayout,
		creationLayout,
		WORLD,
		EYE,
		PLAYBACK_HEIGHT,
		VIEW_TABS,
		PANEL_ROW
	};
})();
