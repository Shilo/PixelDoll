/* Round 2 shell. Design evidence only, never shipped.
   One shell for every screen: top bar, stage, stage bar slot and one panel (side rail or bottom sheet), all placed only
   from round-2-geometry.js. Screens are definition objects; navigation swaps their content with a 140 ms fade while the
   boxes stay put.

   ---------- Registering a screen ----------
   R2.screen(id, {
     label,                          reviewer strip name
     kind: 'characters' | 'studio' | 'creation',
     geometry(w, h) -> layout,       always a R2Geometry function
     top() -> { title, suffix, caption, back, actions, identity },   identity: optional HTML that replaces the title block
     bar() -> HTML | '',             stage bar content, placed in the playback slot
     renderPanel(parts),             parts: { tabrow, content, foot }
     draw(ctx),                      stage actors and stage UI (see ctx below)
     world(ctx) -> { feet, height, floor: 'world' | 'grid' | 'side' }
     enter(opts), after()            optional
   })

   ---------- Registering a creation flow ----------
   R2.flow(id, {
     title, owner,                   top bar identity ("New character", "for Adventurer")
     stage: 'characters' | 'preview' which screen's feet line and hero the flow keeps
     bar: null | 'playback' | 'source'
     parent: { screen, tab }         where Back goes when there is no trail (a direct link)
     initial() -> S                  a fresh state object
     init(S, state)                  apply ?state=start|mid|ready|progress|result
     phase(S) -> 'edit' | 'progress' | 'result'
     sections(S) -> [{ id, label, value, changed, closed, summary, render(S) -> HTML }]
                                     closed: the one collapsible section (Advanced), closed at first
     recap(S) -> { lead: boolean, items: [{ text, section, group, focus }] }
                                     group: a radiogroup's aria-label to focus; focus: any selector in the section;
                                     neither found: the section's first focusable control
     note(S) -> { text, tone: 'block' | 'free' | 'time' }
     action(S) -> { label, est, blocked }
     run(S, R2)                      the primary action
     blockedSection(S) -> section id, or { section, focus: selector }, where the blocked action sends focus
     progress(S), result(S) -> { heading, content, note, buttons: [[act, label, variant]], quiet: [act, label] }
     act: { name(S, element, R2) }   flow actions, by data-act; the shell refreshes afterwards
     set(S, key, value)              optional side effects of a generic data-act="set"
     input(S, key, element) -> true to rebuild the content (otherwise only values, dots, footer and stage update)
     drawStage(ctx)                  overlays on the shared stage; ctx.current and ctx.hover are section ids
     identity(S, g) -> HTML | null   optional: replaces the top bar title
     source(S) -> { name, frame, frames }   the source bar's content (bar 'source')
     autofocus: selector             focused on a desktop first paint
     placeholder: true               panel reads "Built in the next pass"
     gate(S) -> null | { content, buttons, quiet }   optional: replaces tab row, sections and receipt (New item's demo gate)
   })
   The first section renders without a header (its tab sits right above it); later sections keep sticky headers.
   A later R2.flow(id, def) replaces an earlier one with the same id (the shell's placeholders).
   R2.app.making = { slot, name, p, drawStage(ctx) } shows an item in the making in the Wardrobe and on Preview's stage.
   R2.app.addState(name, { from, move, frame }) adds a row to the Studio's States list.

   Helpers for panel content live in R2.ui (tile, group, chips, radioChips, describe, stepper, segment, notice, priced,
   rowLink, rowHead, strip, progressList, slotGrid). They read the current flow's state, so call them only from render().

   Panel rules the shell keeps for every flow: the index is plain links (aria-current="location"; a jump focuses the
   section's h2); a focused text field is never rebuilt; the receipt is built once and then only its text changes;
   Ctrl or Cmd+Enter pays only from a description field (.f-desc). */
(() => {
	const G = window.R2Geometry;
	const $ = (s, r = document) => r.querySelector(s);
	const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
	const P = PD.params;
	const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
	const SIDE = P.get('side') === 'left' ? 'left' : 'right';
	const THEME = P.get('theme') === 'light' ? 'light' : 'dark';
	const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
	const CHAR = 'Adventurer';
	const body = document.body;
	const parts = { tabrow: $('#tabrow'), content: $('#content'), foot: $('#foot') };
	const actorsLayer = $('#actors');
	const stageUi = $('#stage-ui');

	/* ---------- Pixels ---------- */
	const FIX = PD.PUBLIC + 'fixtures/s2/layers/';
	const ROWS = { south: 0, east: 1, north: 2, west: 1 };
	const images = new Map();
	const sheet = (id, move) => {
		const key = id + '/' + move;
		if (!images.has(key)) {
			const image = new Image();
			image.src = `${FIX}${PD.ITEMS[id][0]}/${id}/main/${move}.png`;
			images.set(key, image);
		}
		return images.get(key);
	};
	/* A still composited frame, the way the compositor draws it. */
	function drawFrame(canvas, { items = PD.OUTFIT, move = 'walk', dir = 'south', frame = 0 } = {}) {
		canvas.width = canvas.height = 64;
		canvas.classList.add('pd-pixels');
		const ctx = canvas.getContext('2d');
		ctx.imageSmoothingEnabled = false;
		const list = items.filter((id) => PD.ITEMS[id][2].includes(move)).sort((a, b) => PD.ITEMS[a][1] - PD.ITEMS[b][1]);
		const sheets = list.map((id) => sheet(id, move));
		const paint = () => {
			if (!sheets.every((i) => i.complete && i.naturalWidth)) return;
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			ctx.clearRect(0, 0, 64, 64);
			if (dir === 'west') ctx.setTransform(-1, 0, 0, 1, 64, 0);
			for (const i of sheets) ctx.drawImage(i, (frame % PD.MOVES[move]) * 64, ROWS[dir] * 64, 64, 64, 0, 0, 64, 64);
		};
		sheets.forEach((i) => i.complete || i.addEventListener('load', paint, { once: true }));
		paint();
	}
	const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
	/* Resolve a CSS color expression (tokens, color-mix) to something a canvas accepts. */
	const resolve = (css) => {
		const probe = document.createElement('span');
		probe.style.color = css;
		body.append(probe);
		const out = getComputedStyle(probe).color;
		probe.remove();
		return out;
	};
	/* The unborn subject: the base body's outline resampled to the chosen size and filled flat. */
	function drawMannequin(canvas, size, color) {
		const base = sheet('base', 'walk');
		canvas.width = canvas.height = size;
		canvas.classList.add('pd-pixels');
		const paint = () => {
			if (!base.complete || !base.naturalWidth) return;
			const ctx = canvas.getContext('2d');
			ctx.imageSmoothingEnabled = false;
			ctx.globalCompositeOperation = 'source-over';
			ctx.clearRect(0, 0, size, size);
			ctx.drawImage(base, 0, 0, 64, 64, 0, 0, size, size);
			ctx.globalCompositeOperation = 'source-in';
			ctx.fillStyle = color;
			ctx.fillRect(0, 0, size, size);
		};
		if (base.complete) paint();
		else base.addEventListener('load', paint, { once: true });
	}
	/* Canvases in panel content: data-frame="outfit:walk:2" | "bare:south" | "outfit:south", data-thumb="item". */
	function drawPanelArt(root) {
		root.querySelectorAll('canvas[data-thumb]').forEach((c) => PD.thumb(c, c.dataset.thumb));
		root.querySelectorAll('canvas[data-frame]').forEach((c) => {
			const [kind, a, b] = c.dataset.frame.split(':');
			if (kind === 'bare') drawFrame(c, { items: PD.BARE, dir: a });
			else if (['south', 'east', 'north', 'west'].includes(a)) drawFrame(c, { items: PD.OUTFIT, dir: a, frame: 2 });
			else drawFrame(c, { items: PD.OUTFIT, move: a, frame: +b || 0 });
		});
	}

	/* ---------- Shared data ---------- */
	const DIRS = ['S', 'SE', 'E', 'NE', 'N', 'NW', 'W', 'SW'];
	const ANGLE = { E: 0, SE: 45, S: 90, SW: 135, W: 180, NW: 225, N: 270, NE: 315 };
	/* The demo fixture has four facings; diagonals reuse the nearest one in this mockup. */
	const ART_DIR = { S: 'south', SE: 'east', E: 'east', NE: 'north', N: 'north', NW: 'north', W: 'west', SW: 'west' };
	const DIR_NAME = { S: 'South', SE: 'Southeast', E: 'East', NE: 'Northeast', N: 'North', NW: 'Northwest', W: 'West', SW: 'Southwest' };
	const gens = (n) => `~${n} gen${n === 1 ? '' : 's'}`;
	const LEGS_ICON =
		'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3h10l1 18h-4.5L12 10l-1.5 11H6z"/></svg>';

	/* ---------- Panel helpers (ported from round 1's final.js) ---------- */
	let S = {};
	const icon = (name) => `<i data-lucide="${name}" aria-hidden="true"></i>`;
	const pressed = (key, v) => String(S[key] ?? '') === String(v ?? '');
	const rowHead = (title, value = '') => `<div class="f-rhead"><h3>${title}</h3>${value !== '' ? `<span>${esc(value)}</span>` : ''}</div>`;
	const group = (label, inner, cls = 'f-grid') => `<div class="${cls}" role="radiogroup" aria-label="${esc(label)}" data-roving>${inner}</div>`;
	/* A radio tile: one roving stop per group. */
	const tile = ({ key, v, label, art = '', sub = '', type = '', empty = false, aria = '', cls = '' }) => {
		const on = pressed(key, v);
		return `<button type="button" role="radio" class="bu-tile ${cls}" ${empty && !on ? 'data-variant="empty"' : ''} data-act="set" data-key="${key}" data-v="${esc(v ?? '')}" ${type ? `data-type="${type}"` : ''} aria-checked="${on}" data-k="${key}:${esc(v ?? '')}" ${aria ? `aria-label="${esc(aria)}"` : ''}>${on ? `<span class="bu-tile-check">${icon('check')}</span>` : ''}${art ? `<span class="bu-tile-art">${art}</span>` : ''}<span class="bu-tile-label">${label}</span>${sub ? `<span class="f-tile-sub">${sub}</span>` : ''}</button>`;
	};
	const notSet = (key, art) => tile({ key, v: '', type: 'null', label: 'Not set', empty: true, art: art ? icon('ban') : '' });
	/* Model tiles with their estimate; extra(model) adds to a model's cost. */
	const priced = (key, list, extra = () => 0) =>
		group(
			'AI model',
			list
				.map(([m, c, t]) => {
					const on = pressed(key, m);
					return `<button type="button" role="radio" class="bu-tile f-priced" data-act="set" data-key="${key}" data-v="${m}" aria-checked="${on}" data-k="${key}:${m}">${on ? `<span class="bu-tile-check">${icon('check')}</span>` : ''}<span class="f-priced-name">${m}</span><span class="f-priced-cost">${gens(c + extra(m))}</span><span class="f-tile-sub">${t}</span></button>`;
				})
				.join(''),
			list.length === 4 ? 'f-grid f-2 f-pricedgrid' : 'f-grid f-3 f-pricedgrid'
		);
	const segment = (key, options, label, current) =>
		`<div class="bu-segmented f-seg" role="radiogroup" aria-label="${esc(label)}">${options
			.map(
				(o) =>
					`<label class="bu-segment"><input type="radio" name="seg-${key}" value="${esc(o)}" data-seg="${key}" data-k="seg:${key}:${esc(o)}" ${(current ?? S[key]) === o ? 'checked' : ''}/><span class="bu-segment-face">${icon('check')}${o}</span></label>`
			)
			.join('')}</div>`;
	const notice = (ic, text) => `<div class="bu-notice f-notice" data-size="compact" data-tone="neutral">${icon(ic)}<div class="bu-notice-content">${text}</div></div>`;
	const rowLink = (act, ic, label, sub = '', expanded) =>
		`<button type="button" class="bu-action f-rowlink" data-act="${act}" data-k="row:${act}" ${expanded !== undefined ? `aria-expanded="${expanded}"` : ''}>${icon(ic)}<span><strong>${label}</strong>${sub ? `<small>${sub}</small>` : ''}</span>${icon(expanded === undefined ? 'chevron-right' : expanded ? 'chevron-up' : 'chevron-down')}</button>`;
	const stepper = (key, value, { min, max, step, unit, label }) =>
		`<div class="f-stepper"><button type="button" class="bu-btn" data-icon data-act="step" data-key="${key}" data-v="${-step}" data-min="${min}" data-max="${max}" aria-label="Less" data-k="step:${key}:-">${icon('minus')}</button><input class="bu-input" type="number" inputmode="numeric" min="${min}" max="${max}" step="${step}" value="${value}" data-input="${key}" data-k="input:${key}" aria-label="${esc(label)}"/><span>${unit}</span><button type="button" class="bu-btn" data-icon data-act="step" data-key="${key}" data-v="${step}" data-min="${min}" data-max="${max}" aria-label="More" data-k="step:${key}:+">${icon('plus')}</button></div>`;
	/* The description field. tools: Enhance and Copy once typed. ref: the reference image control in the field's lower
	   edge (S.ref true shows it attached). */
	const describe = (key, max, placeholder, label, { tools = true, ref = false } = {}) => {
		const has = S[key].trim().length > 0;
		const refHtml = !ref
			? ''
			: S.ref
				? `<span class="f-refchip"><canvas data-frame="bare:south" aria-hidden="true"></canvas>Reference<button type="button" class="bu-action f-mini" data-act="ref" data-v="0" data-k="ref:0" aria-label="Remove reference image">${icon('x')}</button></span>`
				: `<button type="button" class="bu-action f-mini" data-act="ref" data-v="1" data-k="ref:1" title="Or drop or paste one anywhere">${icon('image-plus')}Add reference image</button>`;
		return `<div class="f-field"><textarea id="f-${key}" class="f-desc" rows="4" data-input="${key}" data-k="input:${key}" maxlength="${max}" placeholder="${esc(placeholder)}" aria-label="${esc(label)}">${esc(S[key])}</textarea><div class="f-field-foot">${refHtml}<span class="f-count" data-count="${key}">${has ? `${S[key].length} / ${max.toLocaleString('en-US')}` : ''}</span>${tools ? `<button type="button" class="bu-action f-mini" data-act="enhance" data-k="enhance" title="Rewrite with PixelLab, about 0.05 gens" ${has ? '' : 'hidden'}>${icon('sparkles')}Enhance <small>~0.05 gens</small></button>` : ''}</div></div>${ref && S.ref ? '<p class="f-note-line f-refhelp">Front-facing sprite, up to 80 x 80 px. Drop or paste one anywhere.</p>' : ''}`;
	};
	/* Wrapping chips with radio semantics: one roving stop, 36 px tall. options: [value, label]; the first may be ''
	   for Not set. */
	const radioChips = (key, label, options) =>
		`<div class="f-chips f-radiochips" role="radiogroup" aria-label="${esc(label)}" data-roving>${options
			.map(([v, l]) => {
				const on = pressed(key, v);
				return `<button type="button" role="radio" class="bu-action f-chip" data-variant="outline" data-act="set" data-key="${key}" data-v="${esc(v)}" ${v === '' ? 'data-type="null"' : ''} aria-checked="${on}" data-k="${key}:${esc(v)}">${on ? icon('check') : ''}${esc(l)}</button>`;
			})
			.join('')}</div>`;
	const chips = (list, act, extra = '') =>
		`<div class="f-chips" role="toolbar" aria-label="Ideas" data-roving>${list.map((i) => `<button type="button" class="bu-action f-chip" data-variant="outline" data-act="${act}" data-v="${esc(i)}" data-k="${act}:${esc(i)}">${esc(i)}</button>`).join('')}${extra}</div>`;
	/* A frame strip of a move's real frames with previous and next. */
	const strip = (key, move, label) => {
		const n = PD.MOVES[move];
		const cur = S[key];
		return `<div class="f-strip"><button type="button" class="bu-btn" data-icon data-act="frame" data-key="${key}" data-v="-1" data-max="${n}" aria-label="Previous frame" data-k="frame:${key}:-">${icon('chevron-left')}</button><div class="f-frames" role="slider" tabindex="0" aria-label="Frame of ${esc(label)}" aria-valuemin="1" aria-valuemax="${n}" aria-valuenow="${cur + 1}" aria-valuetext="Frame ${cur + 1} of ${n}" data-scrub="${key}" data-max="${n}" data-k="scrub:${key}">${Array.from(
			{ length: n },
			(_, i) => `<span data-i="${i}" ${i === cur ? 'data-on' : ''}><canvas data-frame="outfit:${move}:${i}"></canvas></span>`
		).join('')}</div><button type="button" class="bu-btn" data-icon data-act="frame" data-key="${key}" data-v="1" data-max="${n}" aria-label="Next frame" data-k="frame:${key}:+">${icon('chevron-right')}</button></div><p class="f-note-line f-center">Frame ${cur + 1} of ${n}</p>`;
	};
	/* A plain list, not controls: a check for done, a small spinner for the current step, a hollow dot for pending. */
	const progressList = ({ steps, current, slots = '' }) =>
		`<div class="f-progress"><ol class="bu-steps f-steps">${steps
			.map((s, i) =>
				i < current
					? `<li data-done><span class="f-mark">${icon('check')}</span>${s}<span class="pd-sr">, done</span></li>`
					: i === current
						? `<li aria-current="step"><span class="f-mark"><span class="bu-spinner f-current" aria-hidden="true"></span></span>${s}</li>`
						: `<li><span class="f-mark"><span class="f-pending" aria-hidden="true"></span></span>${s}</li>`
			)
			.join('')}</ol>${slots}</div>`;
	const slotGrid = (dirs, filled, kind) =>
		`<div class="f-slots" role="list" aria-label="Directions">${dirs
			.map((d, i) => {
				const has = i < filled;
				return `<div role="listitem" class="f-slot" ${has ? 'data-in' : ''} aria-label="${DIR_NAME[d]}: ${has ? 'drawn' : 'waiting'}">${has ? `<canvas data-frame="${kind}:${ART_DIR[d]}"></canvas>` : ''}<small>${d}</small></div>`;
			})
			.join('')}</div>`;

	/* ---------- Registry and app state ---------- */
	const screens = {};
	const ORDER = ['characters', 'preview', 'top-down', 'side-scroller', 'character', 'item', 'move', 'state'];
	const order = [];
	function screen(id, def) {
		screens[id] = { id, ...def };
		if (!order.includes(id)) order.push(id);
		order.sort((a, b) => (ORDER.indexOf(a) + 99) % 99 - ((ORDER.indexOf(b) + 99) % 99));
	}
	const app = {
		id: null,
		def: null,
		g: null,
		trail: [],
		studioTab: P.get('tab') || 'wardrobe',
		panelOpen: P.get('panel') !== 'closed',
		playing: false,
		dir: 'south',
		pending: null,
		/* { slot, name, p, drawStage(ctx) }: an item in the making, shown in the Wardrobe and on Preview's stage. */
		making: null,
		/* States saved by flows, listed after the demo's own in the Studio's States tab. */
		states: [],
		addState(name, { from = 'Walk, frame 1', move = 'walk', frame = 0 } = {}) {
			app.states.push({ name, from, move, frame });
			if (app.def?.kind === 'studio' && app.studioTab === 'states') refresh();
		},
		/* Paid moves and states being generated: { flow, tab: 'moves' | 'states', name, p, eta }, one per flow, shown as a
		   row with a percent ring in the Studio's tab. Pressing the row reopens the flow's progress panel. */
		jobs: [],
		startJob(job) {
			app.jobs = app.jobs.filter((j) => j.flow !== job.flow).concat({ ...job });
		},
		setJob(flow, p) {
			const j = app.jobs.find((x) => x.flow === flow);
			if (!j || j.p === p) return;
			j.p = p;
			const row = document.querySelector(`[data-job="${flow}"]`);
			if (!row) return;
			row.querySelector('.bu-ring')?.style.setProperty('--p', p);
			row.querySelector('[data-job-p]').textContent = `${p}%`;
			row.setAttribute('aria-label', jobLabel(j));
		}
	};
	const jobLabel = (j) => `${j.name}, generating, ${j.p} percent. Show progress`;
	const jobRows = (tab) =>
		app.jobs
			.filter((j) => j.tab === tab)
			.map(
				(j) =>
					`<button type="button" class="bu-action r2-charrow r2-listrow r2-job" data-variant="tile" data-act="show:${j.flow}" data-job="${j.flow}" aria-label="${esc(jobLabel(j))}"><span class="r2-charthumb"><span class="bu-ring" style="--p:${j.p}" aria-hidden="true"></span><b data-job-p aria-hidden="true">${j.p}%</b></span><span class="r2-chartext"><strong>${esc(j.name)}</strong><small>Generating · ${esc(j.eta)}</small></span></button>`
			)
			.join('');

	/* ---------- Geometry to CSS ---------- */
	function layoutPass() {
		const w = innerWidth,
			h = innerHeight;
		const def = app.def;
		const g = def.geometry(w, h);
		app.g = g;
		const r = document.documentElement.style;
		const px = (k, v) => r.setProperty(k, `${Math.round(v * 100) / 100}px`);
		px('--edge', g.edge);
		px('--top', g.top);
		px('--row', g.row);
		px('--header-bottom', g.headerBottom);
		px('--rail', g.rail);
		px('--rail-top', g.railTop);
		px('--sheet-h', g.sheetHeight);
		px('--sheet-top', g.sheetTop);
		px('--list-top', g.listTop);
		px('--stage-l', g.stage.l);
		px('--stage-r', g.stage.r);
		px('--stage-t', g.stage.t);
		px('--stage-b', g.stage.b);
		px('--bar-top', g.playbackTop);
		px('--bar-h', G.PLAYBACK_HEIGHT);
		px('--feet-x', g.feet.x);
		px('--feet-y', g.feet.y);
		const studio = def.kind === 'studio';
		const open = !studio || app.panelOpen;
		const float = def.kind === 'characters' && g.sheet;
		const cls = {
			'sheet-layout': g.sheet && !float,
			'short-layout': g.short,
			'phone-layout': g.phone,
			'panel-left': SIDE === 'left' && !g.sheet,
			'panel-closed': !open || (studio && g.sheet && !g.sheetHeight),
			'panel-float': float,
			'has-rail': !g.sheet && open,
			'views-floating': studio && (g.sheet || g.phone),
			'views-icons': w < 1000 || g.sheet || g.phone,
			'bar-narrow': w < 1200,
			'no-facts': w < 900 || g.short,
			'compact-playback': g.compactPlayback,
			'cycle-facing': g.cycleFacing,
			/* Sheets at window heights of 600 px or less: a 3-row description. */
			'compact-sheet': g.sheet && !float && h <= 600,
			/* A creation panel under 420 px, or any window 600 px tall or less: the receipt is one text row and the button. */
			'compact-receipt': def.kind === 'creation' && ((g.sheet ? g.sheetHeight : h - g.railTop) < 420 || h <= 600),
			/* Under 300 px below the top bar the creation panel fills it and the stage is hidden. */
			'panel-only': def.kind === 'creation' && !!g.panelOnly,
			'is-studio': studio,
			'is-creation': def.kind === 'creation',
			'is-characters': def.kind === 'characters'
		};
		for (const [k, v] of Object.entries(cls)) body.classList.toggle(k, !!v);
		const toasts = $('#toasts');
		toasts.style.setProperty('--bu-toast-top', `${g.toastTop}px`);
		toasts.style.setProperty('--bu-toast-center', `${(g.column.l + g.column.r) / 2}px`);
		toasts.style.setProperty('--bu-toast-room', `${g.column.r - g.column.l - 32}px`);
		return g;
	}

	/* ---------- Top bar ---------- */
	function renderTop() {
		const def = app.def;
		const t = def.top();
		const identity = $('#identity');
		if (identity.contains(document.activeElement)) return;
		$('#back').hidden = !t.back;
		$('#mark').hidden = !!t.back;
		identity.innerHTML =
			t.identity ||
			(def.kind === 'creation'
				? `<h1 class="pd-display r2-title">${esc(t.title)}</h1>${t.caption ? `<p class="r2-caption">${esc(t.caption)}</p>` : ''}`
				: `<button type="button" class="bu-action r2-namemenu" aria-haspopup="menu"><span class="r2-nameline"><span class="pd-display r2-title">${esc(t.title)}${t.suffix ? ` <span class="bu-muted">${esc(t.suffix)}</span>` : ''}</span>${def.kind === 'studio' ? icon('chevron-down') : ''}</span>${t.caption ? `<span class="r2-caption r2-facts">${esc(t.caption)}</span>` : ''}</button>`);
		$('#actions').innerHTML = t.actions || '';
		const views = $('#views');
		if (def.kind === 'studio') {
			views.hidden = false;
			views.innerHTML = [
				['preview', 'Preview', 'eye'],
				['top-down', 'Top-down', 'layers'],
				['side-scroller', 'Side-scroller', 'mountain']
			]
				.map(
					([id, label, ic]) =>
						`<button type="button" class="bu-action" data-variant="tab" data-act="view:${id}" aria-pressed="${app.id === id}" aria-label="${label}">${icon(ic)}<span class="bu-tab-label"><span class="bu-tab-text view-label" data-text="${label}">${label}</span></span></button>`
				)
				.join('');
		} else {
			views.hidden = true;
			views.innerHTML = '';
		}
		const toggle = $('#toggle');
		toggle.hidden = def.kind !== 'studio';
		toggle.setAttribute('aria-expanded', String(app.panelOpen));
		toggle.setAttribute('aria-label', app.panelOpen ? 'Hide panel' : 'Show panel');
		toggle.innerHTML = icon(SIDE === 'left' ? 'panel-left' : 'panel-right');
		document.title = `${t.title}${t.suffix ? ' ' + t.suffix : ''} · PixelDoll round 2`;
	}

	/* ---------- Stage ---------- */
	const pool = new Map();
	const actors = new Map();
	function stageContext(extra = {}) {
		const g = app.g;
		const touched = new Set();
		const ctx = {
			g,
			reduced,
			touched,
			el(key, tag = 'div', cls = '', layer = 'actors') {
				let n = pool.get(key);
				if (!n) {
					n = document.createElement(tag);
					n.dataset.key = key;
					if (cls) n.className = cls;
					pool.set(key, n);
				}
				(layer === 'ui' ? stageUi : actorsLayer).append(n);
				touched.add(key);
				return n;
			},
			ui(key, tag = 'div', cls = '') {
				return ctx.el(key, tag, cls, 'ui');
			},
			/* A persistent composited actor (kit PD.actor) on its own canvas. */
			figure(key, options = {}) {
				const canvas = ctx.el(key, 'canvas', 'r2-fig pd-pixels');
				if (!actors.has(key)) actors.set(key, PD.actor(canvas, { playing: false, ...options }));
				const a = actors.get(key);
				a.set(options);
				return canvas;
			},
			/* Window coordinates for the actors layer, snapped to whole pixels so scaled sprites keep square pixels. */
			place(node, x, y, w, h) {
				const r = Math.round;
				Object.assign(node.style, { left: `${r(x)}px`, top: `${r(y)}px`, width: w == null ? '' : `${r(w)}px`, height: h == null ? '' : `${r(h)}px` });
			},
			/* Window coordinates for stage UI, which lives in the stage box. */
			placeUi(node, x, y) {
				Object.assign(node.style, { left: `${Math.round(x - g.stage.l)}px`, top: `${Math.round(y - g.stage.t)}px` });
			},
			ring(key, x, y, width) {
				const r = ctx.el(key, 'span', 'r2-ring');
				const hgt = Math.max(8, width / 3.4);
				ctx.place(r, x - width / 2, y - hgt / 2, width, hgt);
				return r;
			},
			...extra
		};
		return ctx;
	}
	function sweep(touched) {
		for (const [k, n] of pool)
			if (!touched.has(k)) {
				n.remove();
				if (actors.has(k)) {
					actors.get(k).set({ playing: false });
				}
			}
	}
	/* Preview's lineup: front and back from 900 px of stage, front only below, at the largest whole scale that fits. */
	function lineup(ctx, { move = 'walk', frame = 0, playing = false, dir = app.dir } = {}) {
		const g = ctx.g;
		const n = g.stage.r - g.stage.l >= 900 ? 2 : 1;
		const s = G.heroScale(g, 64, n === 2 ? 80 : 64);
		const cell = 64 * s;
		const fx = n === 2 ? g.feet.x - 32 * s : g.feet.x;
		const top = g.feet.y - 63 * s;
		const back = { south: 'north', north: 'south', east: 'west', west: 'east' }[dir];
		const front = ctx.figure('lineup-front', { items: PD.OUTFIT, move, frame, playing, dir });
		front.dataset.hero = '';
		ctx.place(front, fx - cell / 2, top, cell, cell);
		ctx.ring('lineup-ring', fx, g.feet.y, 23 * s);
		if (n === 2) {
			const b = ctx.figure('lineup-back', { items: PD.OUTFIT, move, frame, playing, dir: back });
			ctx.place(b, g.feet.x + 32 * s - cell / 2, top, cell, cell);
		}
		return { s, n, cell, top, front: fx, back: g.feet.x + 32 * s };
	}

	function draw() {
		const def = app.def;
		const ctx = stageContext();
		def.draw(ctx);
		sweep(ctx.touched);
		placeWorld(def.world ? def.world(ctx) : null);
		if (stageUi.querySelector('i[data-lucide]')) PD.icons();
	}

	/* The world scaled uniformly with its horizon on the hero's eye line (geometry.ts placeWorld). */
	function placeWorld(w) {
		const g = app.g;
		const world = $('#world');
		const info = w || { feet: g.feet, height: 46 * 4, floor: 'world' };
		const art = G.WORLD[THEME];
		const p = G.placeWorld(g, art, info.feet, info.height);
		const url = PD.PUBLIC + `worlds/${THEME === 'light' ? 'porcelain' : 'obsidian'}-stage.png`;
		Object.assign(world.style, {
			height: `${p.coverBottom}px`,
			backgroundImage: info.floor === 'grid' ? 'none' : `url("${url}")`,
			backgroundSize: `${art.width * p.scale}px ${art.height * p.scale}px`,
			backgroundPosition: `${p.x}px ${p.y}px`
		});
		world.dataset.floor = info.floor || 'world';
		world.style.setProperty('--eye', `${p.eye}px`);
	}

	/* ---------- Stage bars ---------- */
	const FACINGS = [
		['south', 'S'],
		['east', 'E'],
		['north', 'N'],
		['west', 'W']
	];
	function facingButtons() {
		const cur = FACINGS.find(([d]) => d === app.dir);
		return `<div class="r2-facings" role="group" aria-label="Facing">${FACINGS.map(
			([d, l]) => `<button type="button" class="bu-action r2-full-facing" data-variant="direction" data-act="dir:${d}" aria-pressed="${app.dir === d}" aria-label="Face ${l === 'S' ? 'south' : l === 'E' ? 'east' : l === 'N' ? 'north' : 'west'}">${l}</button>`
		).join('')}<button type="button" class="bu-action r2-cycle" data-act="dir:next" aria-label="Facing: ${cur[0][0].toUpperCase() + cur[0].slice(1)}">${cur[1]}</button></div>`;
	}
	/* extras: Inspect, Mount and Stow, the Studio's own tools; creation flows show Play, move and facings only. */
	function playbackBar({ extras = true } = {}) {
		const more = extras
			? `<span class="r2-sep r2-extra" aria-hidden="true"></span><button type="button" class="bu-action r2-extra" aria-label="Inspect">${icon('grid-2x2')}</button><button type="button" class="bu-action r2-extra" aria-label="Mount">${icon('paw-print')}</button><button type="button" class="bu-action r2-extra" aria-label="Stow">${icon('backpack')}</button>`
			: '';
		return `<div class="r2-playback bu-floating" role="toolbar" aria-label="Playback"><button type="button" class="bu-action" data-act="play" aria-label="${app.playing ? 'Pause' : 'Play'}">${icon(app.playing ? 'pause' : 'play')}</button><button type="button" class="bu-action r2-move" aria-haspopup="listbox" aria-label="Move: Walk">Walk${icon('chevron-down')}</button><span class="r2-sep" aria-hidden="true"></span>${facingButtons()}${more}</div>`;
	}
	/* The source bar: what a new move or state starts from, in the playback bar's slot. */
	function sourceBar(src) {
		const step = src.frames > 1;
		return `<div class="r2-playback r2-source bu-floating" role="toolbar" aria-label="Source"><span class="r2-source-name">${esc(src.name)}</span>${
			step
				? `<span class="r2-sep" aria-hidden="true"></span><button type="button" class="bu-action" data-act="src-step" data-v="-1" aria-label="Previous frame">${icon('chevron-left')}</button><span class="r2-source-frame" aria-live="polite">Frame ${src.frame + 1} of ${src.frames}</span><button type="button" class="bu-action" data-act="src-step" data-v="1" aria-label="Next frame">${icon('chevron-right')}</button>`
				: ''
		}<span class="r2-sep" aria-hidden="true"></span>${facingButtons()}</div>`;
	}
	function renderBar() {
		const html = app.def.bar ? app.def.bar() : '';
		const bar = $('#bar');
		bar.hidden = !html || app.g.showBar === false;
		if (bar.innerHTML !== html) bar.innerHTML = html;
	}

	/* ---------- Panel ---------- */
	function setRoving(root) {
		root.querySelectorAll('[data-roving]').forEach((grp) => {
			const items = [...grp.querySelectorAll(':scope > button')];
			const current = items.find((b) => b.getAttribute('aria-checked') === 'true') || items[0];
			items.forEach((b) => (b.tabIndex = b === current ? 0 : -1));
		});
	}
	function renderPanel() {
		const def = app.def;
		const panel = $('#panel');
		panel.dataset.mode = def.kind;
		panel.setAttribute('aria-label', def.kind === 'characters' ? 'Characters' : def.kind === 'studio' ? 'Customize' : def.title || 'Setup');
		def.renderPanel(parts);
		parts.tabrow.hidden = !parts.tabrow.innerHTML;
		parts.foot.hidden = !parts.foot.innerHTML;
		drawPanelArt($('#panel'));
		setRoving($('#panel'));
	}

	/* ---------- Creation panel framework ---------- */
	function flowState(def) {
		return def._st;
	}
	function changedLabel(s) {
		return s.changed ? '<span class="r2-dot" aria-hidden="true"></span>' : '';
	}
	/* Ordinary links, each a tab stop. The name is the section's label only; "Changed" is its description. */
	function indexNav(def, secs) {
		const st = flowState(def);
		return `<nav class="r2-tabs r2-index" aria-label="Sections">${secs
			.map(
				(s, i) =>
					`<a href="#r2-sec-${s.id}" class="bu-action" data-variant="tab" data-index="${i}" ${i === st.cur ? 'aria-current="location"' : ''} ${s.changed ? 'aria-describedby="r2-changed"' : ''} data-k="index:${s.id}"><span class="bu-tab-label"><span class="bu-tab-text" data-text="${esc(s.label)}">${esc(s.label)}</span>${changedLabel(s)}</span></a>`
			)
			.join('')}</nav><span class="pd-sr" id="r2-changed">Changed</span>`;
	}
	function sectionHtml(def, s, i = 1) {
		const st = flowState(def);
		const open = !s.closed || st.open[s.id];
		/* The first section has no visible header: its tab sits right above it and would only repeat its name. Its h2 is
		   visually hidden so a jump can still land on it. Headings take focus (tabindex -1) after an index jump. */
		if (i === 0 && open)
			return `<section class="r2-sec r2-sec-first" id="r2-sec-${s.id}" data-sec="${s.id}" aria-labelledby="r2-h-${s.id}"><h2 class="pd-sr r2-sec-h" id="r2-h-${s.id}" tabindex="-1">${esc(s.label)}</h2><div class="r2-sec-body">${s.render(S)}</div></section>`;
		if (!open)
			return `<section class="r2-sec" id="r2-sec-${s.id}" data-sec="${s.id}" aria-labelledby="r2-h-${s.id}"><h2 class="r2-sec-h r2-adv-h" id="r2-h-${s.id}"><button type="button" class="bu-action r2-adv" data-act="r2-open" data-v="${s.id}" aria-expanded="false" data-k="open:${s.id}"><span class="r2-adv-text"><span class="r2-adv-name">${esc(s.label)}</span><span class="r2-adv-sum" data-value="${s.id}">${esc(s.summary || '')}</span></span>${icon('chevron-down')}</button></h2></section>`;
		return `<section class="r2-sec" id="r2-sec-${s.id}" data-sec="${s.id}" aria-labelledby="r2-h-${s.id}"><header class="bu-section-head r2-sec-head"><h2 class="bu-section-title r2-sec-h" id="r2-h-${s.id}" tabindex="-1">${esc(s.label)}</h2>${s.value ? `<span class="r2-sec-value" data-value="${s.id}">${esc(s.value)}</span>` : ''}${s.closed ? `<button type="button" class="bu-action r2-sec-close" data-act="r2-close" data-v="${s.id}" aria-expanded="true" aria-label="Close ${esc(s.label)}" data-k="close:${s.id}">${icon('chevron-up')}</button>` : ''}</header><div class="r2-sec-body" data-bu-fade>${s.render(S)}</div></section>`;
	}
	/* The receipt: recap, note, action. Built once per screen; updateReceipt() then changes only text and attributes, so
	   the note stays one stable live region and focus never leaves a recap value or the button. */
	const noteIcon = (n) => (n.tone === 'block' ? 'circle-alert' : n.tone === 'free' ? 'circle-check' : 'clock');
	function recapItems(r) {
		return r.items
			.map(
				(it, i) =>
					`${i ? '<span class="r2-recap-sep" aria-hidden="true">·</span>' : ''}<button type="button" class="r2-recap-v" data-act="r2-recap" data-v="${it.section}" data-group="${esc(it.group || '')}" data-focus="${esc(it.focus || '')}" data-k="recap:${i}">${esc(it.text)}</button>`
			)
			.join('');
	}
	function receipt(def) {
		const r = def.recap(S);
		const n = def.note(S);
		const a = def.action(S);
		const keys = MAC ? '⌘ Return' : 'Ctrl+Enter';
		/* The lead words are real text; the compact receipt hides them visually only. */
		const recap = `<p class="r2-recap">${r.lead ? `<span class="r2-recap-lead">${icon('lock')}<span class="r2-recap-words">Hard to change later:</span></span>` : ''}<span class="r2-recap-items">${recapItems(r)}</span></p>`;
		const note = `<p class="f-note" id="r2-note" ${n.tone === 'block' ? 'data-tone="block"' : ''} aria-live="polite"><span class="f-note-icon">${icon(noteIcon(n))}</span><span class="f-note-text">${esc(n.text)}</span></p>`;
		const primary = `<button type="button" class="bu-btn f-go" data-variant="primary" data-act="r2-action" data-k="go" title="${keys}" aria-keyshortcuts="${MAC ? 'Meta+Enter' : 'Control+Enter'}" ${a.blocked ? 'aria-disabled="true"' : ''} aria-describedby="r2-note"><span class="f-go-label">${esc(a.label)}${a.est ? `<span class="f-est"> · ${esc(a.est)}</span>` : ''}</span></button>`;
		return recap + note + primary;
	}
	function updateReceipt(def) {
		const foot = parts.foot;
		const items = foot.querySelector('.r2-recap-items');
		const noteText = foot.querySelector('.f-note-text');
		const goBtn = foot.querySelector('.f-go-label');
		if (!items || !noteText || !goBtn) {
			foot.innerHTML = receipt(def);
			PD.icons();
			return;
		}
		const r = def.recap(S);
		const n = def.note(S);
		const a = def.action(S);
		const html = recapItems(r);
		if (items.dataset.html !== html && !items.contains(document.activeElement)) {
			items.innerHTML = html;
			items.dataset.html = html;
		}
		const p = noteText.parentElement;
		if (n.tone === 'block') p.dataset.tone = 'block';
		else delete p.dataset.tone;
		const ic = noteIcon(n);
		const box = p.querySelector('.f-note-icon');
		if (box.dataset.icon !== ic) {
			box.innerHTML = icon(ic);
			box.dataset.icon = ic;
			PD.icons();
		}
		if (noteText.textContent !== n.text) noteText.textContent = n.text;
		const label = `${esc(a.label)}${a.est ? `<span class="f-est"> · ${esc(a.est)}</span>` : ''}`;
		if (goBtn.innerHTML !== label) goBtn.innerHTML = label;
		const btn = goBtn.parentElement;
		if (a.blocked) btn.setAttribute('aria-disabled', 'true');
		else btn.removeAttribute('aria-disabled');
		foot.toggleAttribute('data-blocked', !!a.blocked);
	}
	function busyFoot(b) {
		const note = b.note ? `<p class="f-note" aria-live="polite">${icon(b.noteIcon || 'loader')}<span>${esc(b.note)}</span></p>` : '';
		const buttons = (b.buttons || []).map(([act, label, variant]) => `<button type="button" class="bu-btn f-go" data-variant="${variant}" data-act="${act}" data-k="foot:${act}">${esc(label)}</button>`).join('');
		const quiet = b.quiet ? `<button type="button" class="bu-btn f-quiet" data-variant="quiet" data-act="${b.quiet[0]}" data-k="foot:${b.quiet[0]}">${esc(b.quiet[1])}</button>` : '';
		return note + buttons + quiet;
	}
	function renderCreation(def) {
		const st = flowState(def);
		S = st.S;
		const { tabrow, content, foot } = parts;
		foot.removeAttribute('data-blocked');
		if (def.placeholder) {
			tabrow.innerHTML = '';
			content.innerHTML = `<div class="r2-placeholder">${icon('hammer')}<h2>Built in the next pass</h2><p>${esc(def.title)} uses this shell: the same panel box, the stage you came from${def.bar ? ' and its bar' : ''}. Its sections, recap and action come in the second build pass.</p></div>`;
			foot.innerHTML = '';
			return;
		}
		const gate = def.gate ? def.gate(S) : null;
		if (gate) {
			tabrow.innerHTML = '';
			content.innerHTML = gate.content;
			foot.innerHTML = busyFoot(gate);
			return;
		}
		const phase = def.phase ? def.phase(S) : 'edit';
		if (phase !== 'edit') {
			const b = phase === 'progress' ? def.progress(S) : def.result(S);
			tabrow.innerHTML = `<h2 class="r2-busyhead">${esc(b.heading)}</h2>`;
			content.innerHTML = `<div class="r2-busy">${b.content}</div>`;
			foot.innerHTML = busyFoot(b);
			return;
		}
		const secs = def.sections(S);
		st.cur = Math.min(st.cur, secs.length - 1);
		tabrow.innerHTML = indexNav(def, secs);
		content.innerHTML = secs.map((s, i) => sectionHtml(def, s, i)).join('');
		/* The receipt survives a rebuild when it is already there, so its live region is never replaced. */
		if (!foot.querySelector('.f-note-text') || foot.dataset.flow !== def.id) {
			foot.innerHTML = receipt(def);
			foot.dataset.flow = def.id;
		}
		updateReceipt(def);
	}
	/* Values, dots and the footer, without rebuilding the content (typing keeps its field). */
	function updateMeta(def) {
		const st = flowState(def);
		S = st.S;
		if ((def.phase ? def.phase(S) : 'edit') !== 'edit') return;
		const secs = def.sections(S);
		const nav = parts.tabrow.querySelector('nav');
		secs.forEach((s, i) => {
			const link = nav?.querySelector(`[data-index="${i}"]`);
			const label = link?.querySelector('.bu-tab-label');
			if (label) {
				const had = !!label.querySelector('.r2-dot');
				if (had !== !!s.changed) {
					label.querySelector('.r2-dot')?.remove();
					label.insertAdjacentHTML('beforeend', changedLabel(s));
					if (s.changed) link.setAttribute('aria-describedby', 'r2-changed');
					else link.removeAttribute('aria-describedby');
				}
			}
			const v = parts.content.querySelector(`[data-value="${s.id}"]`);
			const text = s.closed && !st.open[s.id] ? s.summary : s.value;
			if (v && v.textContent !== text) v.textContent = text || '';
		});
		updateReceipt(def);
	}
	/* Content passing under a sticky header fades across its lower edge (Bronze stickyFade). */
	function fades() {
		parts.content.querySelectorAll('.r2-sec-body').forEach((b) => {
			const head = b.previousElementSibling;
			if (!head) return;
			b.style.setProperty('--bu-fade-y', `${head.getBoundingClientRect().bottom - b.getBoundingClientRect().top}px`);
		});
	}
	function setCurrent(def, i, redraw = true) {
		const st = flowState(def);
		if (st.cur === i) return;
		st.cur = i;
		parts.tabrow.querySelectorAll('nav [data-index]').forEach((a) => {
			const on = +a.dataset.index === i;
			if (on) a.setAttribute('aria-current', 'location');
			else a.removeAttribute('aria-current');
		});
		if (redraw) draw();
	}
	function spy() {
		const def = app.def;
		if (def.kind !== 'creation' || !def.flow) return;
		const st = flowState(def.flow);
		if (st.lock) return;
		const c = parts.content;
		const secs = [...c.querySelectorAll(':scope > .r2-sec')];
		/* At the end of the scroll the last section is current, even when it is too short to reach the top. */
		let i = 0;
		if (c.scrollTop > 0 && c.scrollTop + c.clientHeight >= c.scrollHeight - 2) i = secs.length - 1;
		else
			secs.forEach((s, k) => {
				if (s.offsetTop <= c.scrollTop + 8) i = k;
			});
		setCurrent(def.flow, i);
	}
	/* Top of a node in the content scroller's coordinates. */
	const topIn = (c, node) => node.getBoundingClientRect().top - c.getBoundingClientRect().top + c.scrollTop;
	/* Scrolls a section's top under the index, or as far as the content goes, and moves focus.
	   heading: focus the section's h2 (an index jump), so the next Tab lands inside the section.
	   focusGroup: a radiogroup's aria-label; focusSel: any selector inside the section. Either falls back to the
	   section's first focusable control, as does focus: true. A focused control's group is scrolled fully into view. */
	function goSection(def, id, { focusGroup = '', focusSel = '', focus = false, heading = false } = {}) {
		const st = flowState(def);
		const secs = def.sections(S);
		const i = secs.findIndex((s) => s.id === id);
		if (i < 0) return;
		const c = parts.content;
		let el = c.querySelector(`#r2-sec-${id}`);
		/* A jump to a closed section focuses its row; a jump into it (recap, blocked action) opens it first. */
		if (secs[i].closed && !st.open[id] && (focusGroup || focusSel || focus)) {
			st.open[id] = true;
			refresh({ keepScroll: true });
			el = c.querySelector(`#r2-sec-${id}`);
		}
		let target = null;
		if (heading) target = el.querySelector('.r2-adv') || el.querySelector('.r2-sec-h');
		else if (focusGroup || focusSel || focus) {
			target = focusSel ? el.querySelector(focusSel) : null;
			if (!target && focusGroup) {
				const grp = el.querySelector(`[role="radiogroup"][aria-label="${CSS.escape(focusGroup)}"]`);
				target = grp?.querySelector('[tabindex="0"]') || grp?.querySelector('button');
			}
			target = target || el.querySelector('textarea, input, select, [tabindex="0"], button') || el;
		}
		let top = el.offsetTop;
		if (target && !heading) {
			/* Keep the whole group (or the control) visible under the sticky header. */
			const box = target.closest('.f-row, [role="radiogroup"], .f-field') || target;
			const head = parseFloat(getComputedStyle(c).scrollPaddingTop) || 0;
			const bTop = topIn(c, box);
			const bBottom = bTop + box.offsetHeight;
			if (bBottom > top + c.clientHeight - 8) top = bBottom - c.clientHeight + 8;
			top = Math.min(top, bTop - head - 4);
			top = Math.max(top, el.offsetTop);
		}
		top = Math.max(0, Math.min(top, c.scrollHeight - c.clientHeight));
		st.lock = true;
		setCurrent(def, i);
		c.scrollTo({ top, behavior: reduced ? 'instant' : 'smooth' });
		clearTimeout(st.lockTimer);
		const release = () => {
			st.lock = false;
			fades();
		};
		st.lockTimer = setTimeout(release, reduced ? 0 : 700);
		c.addEventListener('scrollend', release, { once: true });
		target?.focus({ preventScroll: true });
	}

	/* Rebuild the current screen's panel, keeping scroll and focus. A text field that has focus is never rebuilt: the
	   same node goes back in place of its new copy, so the caret, selection and any composition stay. */
	function refresh({ keepScroll = true } = {}) {
		const def = app.def;
		const active = document.activeElement;
		const focusK = active?.dataset?.k;
		const keep = focusK && parts.content.contains(active) && active.matches('textarea, input:not([type="checkbox"]):not([type="radio"])') ? active : null;
		const sel = keep && keep.type !== 'number' ? [keep.selectionStart, keep.selectionEnd] : null;
		const c = parts.content;
		const scroll = c.scrollTop;
		renderPanel();
		if (keep) {
			const fresh = parts.content.querySelector(`[data-k="${CSS.escape(focusK)}"]`);
			if (fresh && fresh !== keep) {
				fresh.replaceWith(keep);
				keep.focus({ preventScroll: true });
				if (sel) keep.setSelectionRange(sel[0], sel[1]);
			}
		}
		if (keepScroll) c.scrollTop = scroll;
		renderBar();
		renderTop();
		draw();
		PD.icons();
		afterPanel();
		if (focusK) {
			const el = document.querySelector(`[data-k="${CSS.escape(focusK)}"]`);
			if (el && el !== document.activeElement) el.focus({ preventScroll: true });
		}
		void def;
	}
	function afterPanel() {
		fades();
		app.def.after?.();
	}

	function flow(id, def) {
		def._st = { S: null, cur: 0, open: {}, hover: null, lock: false };
		def.id = id;
		screen(id, {
			label: def.title,
			kind: 'creation',
			flow: def,
			title: def.title,
			geometry: (w, h) => G.creationLayout(w, h, def.stage === 'characters' ? 'characters' : 'preview', SIDE),
			top: () => ({ back: true, title: def.title, caption: def.owner || '', identity: def.identity ? def.identity(def._st.S, app.g) : null }),
			enter(opts) {
				const st = def._st;
				if (!st.S || opts.fresh) {
					st.S = def.initial();
					st.cur = 0;
					st.open = {};
					if (def.init) def.init(st.S, opts.state || 'start', st);
				}
			},
			renderPanel: () => renderCreation(def),
			bar() {
				if (def.bar === 'playback') return playbackBar({ extras: false });
				if (def.bar === 'source') return sourceBar(def.source ? def.source(def._st.S) : { name: 'Standing', frame: 0, frames: 1 });
				return '';
			},
			draw(ctx) {
				const st = def._st;
				S = st.S;
				ctx.S = st.S;
				ctx.current = def.sections && !def.placeholder ? def.sections(S)[st.cur]?.id : null;
				ctx.hover = st.hover;
				ctx.phase = def.phase ? def.phase(S) : 'edit';
				if (def.stage === 'characters') {
					if (def.drawStage) def.drawStage(ctx);
				} else {
					const src = def.source ? def.source(S) : null;
					ctx.lineup = lineup(ctx, { move: src?.move || 'walk', frame: src?.frame || 0, playing: def.bar === 'playback' && app.playing });
					if (def.drawStage) def.drawStage(ctx);
				}
			},
			world(ctx) {
				if (def.stage === 'characters') {
					/* The same world as Characters: placed for the Characters hero, so entering does not move the floor. */
					return { feet: ctx.g.feet, height: 46 * G.heroScale(ctx.g, 64, 64), floor: 'world' };
				}
				return { feet: ctx.g.feet, height: 46 * ctx.lineup.s, floor: 'world' };
			},
			after() {
				if (def.after) def.after(def._st.S, R2);
			}
		});
	}

	/* ---------- Navigation ---------- */
	function syncUrl() {
		const next = new URLSearchParams(location.search);
		next.set('screen', app.id);
		const def = app.def;
		if (def.kind === 'studio') next.set('tab', app.studioTab);
		else next.delete('tab');
		if (def.kind === 'creation' && def.flow?.urlState) {
			const s = def.flow.urlState(def.flow._st.S);
			if (s && s !== 'start') next.set('state', s);
			else next.delete('state');
		} else next.delete('state');
		if (def.kind === 'studio' && !app.panelOpen) next.set('panel', 'closed');
		else next.delete('panel');
		history.replaceState(null, '', `?${next}`);
	}
	function enter(id, opts) {
		app.id = id;
		app.def = screens[id];
		if (opts.tab) app.studioTab = opts.tab;
		app.def.enter?.(opts);
		layoutPass();
		renderTop();
		renderPanel();
		renderBar();
		draw();
		PD.icons();
		const c = parts.content;
		c.scrollTop = 0;
		const list = c.querySelector('.r2-scroll');
		if (list && opts.scroll) list.scrollTop = opts.scroll;
		afterPanel();
		if (app.def.kind === 'creation' && app.def.flow) app.def.flow.entered?.(app.def.flow._st.S, R2, opts);
		syncUrl();
		renderMockbar();
		if (opts.focusBack) $('#back').focus();
	}
	function swap(fn) {
		if (reduced || !app.id) return fn();
		body.classList.add('r2-out');
		setTimeout(() => {
			fn();
			requestAnimationFrame(() => body.classList.remove('r2-out'));
		}, 70);
	}
	function go(id, opts = {}) {
		if (!screens[id]) id = 'characters';
		if (opts.push !== false && app.id) {
			const list = parts.content.querySelector('.r2-scroll');
			app.trail.push({ id: app.id, tab: app.studioTab, scroll: list ? list.scrollTop : 0 });
		}
		swap(() => enter(id, opts));
	}
	function back() {
		const prev = app.trail.pop();
		if (prev) return swap(() => enter(prev.id, { tab: prev.tab, scroll: prev.scroll, focusBack: false }));
		const def = app.def;
		const parent = def.flow?.parent || (def.kind === 'studio' ? { screen: 'characters' } : null);
		if (parent) swap(() => enter(parent.screen, { tab: parent.tab }));
	}

	/* ---------- Toasts ---------- */
	function toast(text, { action, act, tone } = {}) {
		const region = $('#toasts');
		const t = document.createElement('div');
		t.className = 'bu-toast';
		if (tone) t.dataset.tone = tone;
		t.innerHTML = `${icon(tone === 'success' ? 'circle-check' : 'info')}<span>${esc(text)}</span>${action ? `<button type="button" class="bu-action r2-toast-act" data-act="${act}">${esc(action)}</button>` : ''}<button type="button" class="bu-action bu-notice-dismiss" aria-label="Dismiss">${icon('x')}</button>`;
		region.append(t);
		PD.icons();
		t.querySelector('.bu-notice-dismiss').addEventListener('click', () => t.remove());
		setTimeout(() => t.remove(), 6000);
	}

	/* ---------- Events ---------- */
	function currentFlow() {
		return app.def?.kind === 'creation' ? app.def.flow : null;
	}
	function setValue(def, key, raw, type) {
		let v = raw;
		if (type === 'num') v = Number(raw);
		if (type === 'null') v = raw === '' ? null : raw;
		S[key] = v;
		def.set?.(S, key, v);
	}
	function shellAct(a, el) {
		const f = currentFlow();
		if (a.startsWith('go:')) return go(a.slice(3), { fresh: true, tab: el.dataset.tab });
		/* A generating move or state: back to its flow's progress panel, state kept. */
		if (a.startsWith('show:')) return go(a.slice(5));
		if (a.startsWith('view:')) {
			const id = a.slice(5);
			if (id !== app.id) go(id, { push: false });
			return;
		}
		if (a.startsWith('tab:')) {
			const id = a.slice(4);
			if (el.getAttribute('aria-disabled') === 'true') {
				toast(`${id === 'moves' ? 'Moves' : 'States'} work in Preview. Here, moving picks the move.`);
				return;
			}
			app.studioTab = id;
			renderPanel();
			PD.icons();
			afterPanel();
			syncUrl();
			parts.tabrow.querySelector('[aria-selected="true"]')?.focus();
			return;
		}
		if (a.startsWith('dir:')) {
			const d = a.slice(4);
			const ids = FACINGS.map(([x]) => x);
			app.dir = d === 'next' ? ids[(ids.indexOf(app.dir) + 1) % 4] : d;
			renderBar();
			draw();
			PD.icons();
			return;
		}
		switch (a) {
			case 'play':
				app.playing = !app.playing;
				renderBar();
				draw();
				PD.icons();
				return;
			case 'r2-open':
			case 'r2-close':
				flowState(f).open[el.dataset.v] = a === 'r2-open';
				refresh();
				if (a === 'r2-open') goSection(f, el.dataset.v);
				else parts.content.querySelector(`[data-k="open:${el.dataset.v}"]`)?.focus();
				return;
			case 'r2-recap':
				goSection(f, el.dataset.v, { focusGroup: el.dataset.group, focusSel: el.dataset.focus, focus: true });
				return;
			case 'r2-action': {
				if (el.getAttribute('aria-disabled') === 'true') {
					/* blockedSection returns a section id, or { section, focus } with a selector for the control to fix. */
					const b = f.blockedSection ? f.blockedSection(S) : f.sections(S)[0].id;
					const target = typeof b === 'string' ? { section: b } : b;
					goSection(f, target.section, { focusSel: target.focus || '', focus: true });
					return;
				}
				f.run(S, R2);
				return;
			}
		}
		if (!f) return;
		if (a === 'set') {
			setValue(f, el.dataset.key, el.dataset.v, el.dataset.type);
			return refresh();
		}
		if (a === 'step') {
			const key = el.dataset.key;
			const cur = f.get ? f.get(S, key) : S[key];
			S[key] = Math.max(+el.dataset.min, Math.min(+el.dataset.max, cur + Number(el.dataset.v)));
			return refresh();
		}
		if (a === 'frame') {
			const key = el.dataset.key;
			const n = +el.dataset.max;
			S[key] = (S[key] + Number(el.dataset.v) + n) % n;
			return refresh();
		}
		if (f.act?.[a]) {
			const out = f.act[a](S, el, R2);
			if (out !== false) refresh();
		}
	}
	document.addEventListener('click', (e) => {
		if (e.target.closest('#back')) return back();
		if (e.target.closest('#toggle')) {
			app.panelOpen = !app.panelOpen;
			layoutPass();
			renderTop();
			renderBar();
			draw();
			PD.icons();
			afterPanel();
			syncUrl();
			$('#toggle').focus();
			return;
		}
		const link = e.target.closest('.r2-index [data-index]');
		if (link) {
			e.preventDefault();
			const f = currentFlow();
			goSection(f, f.sections(S)[+link.dataset.index].id, { heading: true });
			return;
		}
		const cell = e.target.closest('.f-frames span');
		if (cell && currentFlow()) {
			const sc = cell.closest('.f-frames');
			S[sc.dataset.scrub] = +cell.dataset.i;
			refresh();
			document.querySelector(`[data-k="scrub:${sc.dataset.scrub}"]`)?.focus();
			return;
		}
		const el = e.target.closest('[data-act]');
		if (el) shellAct(el.dataset.act, el);
	});
	document.addEventListener('change', (e) => {
		const key = e.target.dataset?.seg;
		const f = currentFlow();
		if (!key || !f) return;
		if (f.segment) f.segment(S, key, e.target.value);
		else S[key] = e.target.value;
		refresh();
	});
	document.addEventListener('input', (e) => {
		const key = e.target.dataset?.input;
		const f = currentFlow();
		if (!key || !f) return;
		const el = e.target;
		if (el.type === 'checkbox') S[key] = el.checked;
		else if (el.type === 'number') {
			const n = Number(el.value);
			if (n >= Number(el.min) && n <= Number(el.max)) S[key] = n;
		} else S[key] = el.value;
		const count = parts.content.querySelector(`[data-count="${key}"]`);
		if (count) count.textContent = S[key].length ? `${S[key].length} / ${el.maxLength.toLocaleString('en-US')}` : '';
		const enhance = el.closest('.f-field')?.querySelector('[data-act="enhance"]');
		if (enhance) enhance.hidden = !S[key].trim();
		const rebuild = f.input ? f.input(S, key, el) : false;
		if (rebuild) refresh();
		else {
			updateMeta(f);
			draw();
		}
	});
	parts.content.addEventListener(
		'scroll',
		() => {
			spy();
			fades();
		},
		{ passive: true }
	);
	/* Which section the pointer or focus is in: the stage reacts to it (New character's Game view). */
	function hoverSection(id) {
		const f = currentFlow();
		if (!f) return;
		const st = flowState(f);
		if (st.hover === id) return;
		st.hover = id;
		draw();
	}
	parts.content.addEventListener('pointerover', (e) => hoverSection(e.target.closest('[data-sec]')?.dataset.sec || null));
	parts.content.addEventListener('pointerleave', () => hoverSection(parts.content.contains(document.activeElement) ? document.activeElement.closest('[data-sec]')?.dataset.sec || null : null));
	parts.content.addEventListener('focusin', (e) => hoverSection(e.target.closest('[data-sec]')?.dataset.sec || null));
	parts.content.addEventListener('focusout', (e) => {
		if (!parts.content.contains(e.relatedTarget)) hoverSection(null);
	});

	document.addEventListener('keydown', (e) => {
		const f = currentFlow();
		/* Ctrl or Cmd+Enter pays only from the flow's description field; plain Enter in a field never pays. */
		if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
			const goBtn = parts.foot.querySelector('[data-act="r2-action"]');
			if (f && goBtn && e.target.matches?.('#content .f-desc')) {
				e.preventDefault();
				shellAct('r2-action', goBtn);
			}
			return;
		}
		if (e.key === 'Enter' && e.target.matches?.('#content input:not([type="checkbox"]):not([type="radio"])')) {
			e.preventDefault();
			if (e.target.matches('.f-name, .f-seed')) e.target.blur();
			return;
		}
		const arrows = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
		/* The Studio's panel tabs: a tablist, arrows select and skip disabled tabs. */
		const tab = e.target.closest?.('.r2-ptabs [role="tab"]');
		if (tab && e.key in arrows) {
			e.preventDefault();
			const tabs = [...parts.tabrow.querySelectorAll('[role="tab"]')].filter((t) => t.getAttribute('aria-disabled') !== 'true');
			const i = tabs.indexOf(tab);
			const next = tabs[(i + arrows[e.key] + tabs.length) % tabs.length];
			shellAct(next.dataset.act, next);
			return;
		}
		const grp = e.target.closest?.('[data-roving]');
		if (grp && e.key in arrows) {
			e.preventDefault();
			const items = [...grp.querySelectorAll(':scope > button')];
			const i = items.indexOf(e.target.closest('button'));
			const next = items[(i + arrows[e.key] + items.length) % items.length];
			if (grp.getAttribute('role') === 'radiogroup' && f) {
				shellAct(next.dataset.act, next);
				document.querySelector(`[data-k="${CSS.escape(next.dataset.k)}"]`)?.focus();
			} else {
				items.forEach((b) => (b.tabIndex = -1));
				next.tabIndex = 0;
				next.focus();
			}
			return;
		}
		const sc = e.target.closest?.('.f-frames');
		if (sc && f && (e.key in arrows || e.key === 'Home' || e.key === 'End')) {
			e.preventDefault();
			const max = +sc.dataset.max;
			const key = sc.dataset.scrub;
			S[key] = e.key === 'Home' ? 0 : e.key === 'End' ? max - 1 : Math.max(0, Math.min(max - 1, S[key] + arrows[e.key]));
			refresh();
		}
	});
	/* Drop or paste an image anywhere attaches the reference, where the flow takes one. */
	addEventListener('dragover', (e) => e.preventDefault());
	addEventListener('drop', (e) => {
		e.preventDefault();
		const f = currentFlow();
		if (f && 'ref' in S) {
			S.ref = true;
			refresh();
		}
	});
	let resizeFrame = 0;
	addEventListener('resize', () => {
		cancelAnimationFrame(resizeFrame);
		resizeFrame = requestAnimationFrame(() => {
			if (!app.def) return;
			layoutPass();
			renderTop();
			renderBar();
			draw();
			PD.icons();
			afterPanel();
		});
	});

	/* ---------- Reviewer strip (not part of the design: ?chrome=0 or the H key hides it) ---------- */
	const STATES = ['start', 'mid', 'ready', 'progress', 'detail', 'result'];
	let strip_ = null;
	function renderMockbar() {
		if (P.get('chrome') === '0') return;
		if (!strip_) {
			strip_ = document.createElement('nav');
			strip_.className = 'pd-mockbar r2-mockbar';
			strip_.setAttribute('aria-label', 'Mockup reviewer controls');
			body.append(strip_);
			addEventListener('keydown', (event) => {
				if (event.key === 'h' && !/input|textarea|select/i.test(event.target.tagName)) strip_.hidden = !strip_.hidden;
			});
		}
		const here = new URLSearchParams(location.search);
		const link = (label, set, active) => {
			const next = new URLSearchParams(here);
			for (const [k, v] of Object.entries(set)) {
				if (v === null) next.delete(k);
				else next.set(k, v);
			}
			return `<a href="?${next}" ${active ? 'aria-current="true"' : ''}>${label}</a>`;
		};
		const state = here.get('state') || 'start';
		strip_.innerHTML =
			order.map((id) => link(screens[id].label, { screen: id, state: null, tab: null }, id === app.id)).join('') +
			'<span></span>' +
			STATES.map((s) => link(s, { state: s }, app.def.kind === 'creation' && s === state)).join('') +
			'<span></span>' +
			link('Dark', { theme: null }, THEME === 'dark') +
			link('Light', { theme: 'light' }, THEME === 'light') +
			'<span></span>' +
			link('Right', { side: null }, SIDE === 'right') +
			link('Left', { side: 'left' }, SIDE === 'left');
	}

	/* ---------- Characters and the Studio ---------- */
	const FACTS = '64×64 px frame · 4 directions · 2 moves · 6 items';
	screen('characters', {
		label: 'Characters',
		kind: 'characters',
		geometry: (w, h) => G.charactersLayout(w, h, SIDE),
		top: () => ({
			back: false,
			title: 'PixelDoll',
			caption: 'v0.9.0',
			actions: `<button type="button" class="bu-action r2-add" data-variant="outline" data-act="go:character" aria-label="Add character">${icon('plus')}<span class="r2-add-label">Add character</span></button>`
		}),
		renderPanel({ tabrow, content, foot }) {
			tabrow.innerHTML = '';
			const pending = app.pending
				? `<div class="bu-action r2-charrow" data-variant="tile" role="listitem"><span class="r2-charthumb"><span class="bu-ring" style="--p:${app.pending.p}" aria-hidden="true"></span></span><span class="r2-chartext"><strong>${esc(app.pending.name)}</strong><small>Drawing · ${app.pending.p}%</small></span></div>`
				: '';
			content.innerHTML = `<div class="r2-cast r2-scroll" role="list" aria-label="Characters"><button type="button" class="bu-action r2-charrow" data-variant="tile" aria-pressed="true" role="listitem"><span class="r2-charthumb"><canvas data-frame="outfit:walk:0"></canvas></span><span class="r2-chartext"><strong>Adventurer <span class="r2-demo">(demo)</span></strong><small><span>21×45 px body</span> · <span>64×64 px frame</span><br /><span>4 directions</span> · <span>2 moves</span> · <span>6 items</span></small></span></button>${pending}</div>`;
			foot.innerHTML = `<button type="button" class="bu-btn r2-customize" data-variant="primary" data-act="go:preview" data-tab="wardrobe"><span>Customize ${CHAR}</span>${icon('chevron-right')}</button>`;
		},
		draw(ctx) {
			const g = ctx.g;
			const s = G.heroScale(g, 64, 64);
			const cell = 64 * s;
			const hero = ctx.figure('char-hero', { items: PD.OUTFIT, move: 'walk', frame: 0, playing: false, dir: 'south' });
			hero.dataset.hero = '';
			ctx.place(hero, g.feet.x - cell / 2, g.feet.y - 63 * s, cell, cell);
			ctx.ring('char-ring', g.feet.x, g.feet.y, 23 * s);
			const cap = ctx.ui('char-caption', 'div', 'r2-caption-under');
			cap.innerHTML = `<button type="button" class="bu-action r2-selected-name" aria-haspopup="menu"><span class="pd-display">${CHAR} <span class="bu-muted">(demo)</span></span>${icon('chevron-down')}</button>`;
			ctx.placeUi(cap, g.stage.l, g.feet.y + 14);
		},
		world: (ctx) => ({ feet: ctx.g.feet, height: 46 * G.heroScale(ctx.g, 64, 64), floor: 'world' })
	});

	const PANEL_TABS = [
		['wardrobe', 'Wardrobe'],
		['colors', 'Colors'],
		['outfits', 'Outfits'],
		['moves', 'Moves'],
		['states', 'States']
	];
	const EQUIPPED = [
		['Head', 'helmet_steel', 'hard-hat'],
		['Hair', 'hair_brown', 'scissors'],
		['Face', null, 'glasses'],
		['Body', 'vest_leather', 'shirt'],
		['Hands', null, 'hand'],
		['Legs', null, 'legs'],
		['Feet', null, 'footprints'],
		['Back', 'cape_red', 'backpack'],
		['Main hand', 'sword_steel', 'sword'],
		['Off hand', null, 'shield']
	];
	const ic = (name) => (name === 'legs' ? LEGS_ICON : icon(name));
	function wardrobe() {
		const eq = EQUIPPED.map(
			([label, item, i]) =>
				`<li><button type="button" class="bu-tile r2-eq" ${item ? '' : 'data-variant="empty"'} aria-label="${label}${item ? `: ${PD.ITEMS[item][3]}` : ': empty'}"><span class="bu-tile-art">${item ? `<canvas data-thumb="${item}"></canvas>` : ic(i)}</span><span class="bu-tile-label">${label}</span></button></li>`
		).join('');
		const itemTile = (id, on) =>
			`<button type="button" class="bu-tile r2-item" aria-pressed="${on}">${on ? `<span class="bu-tile-check">${icon('check')}</span>` : ''}<span class="bu-tile-art"><canvas data-thumb="${id}"></canvas></span><span class="bu-tile-label">${PD.ITEMS[id][3]}</span></button>`;
		const empty = (label, on) => `<button type="button" class="bu-tile r2-item" data-variant="empty" aria-pressed="${on}" aria-label="Empty ${label.toLowerCase()}"><span class="bu-tile-art">${icon('ban')}</span><span class="bu-tile-label">Empty</span></button>`;
		/* An item being made (app.making, set by New item) shows as a tile in its slot's section until it is done. */
		const m = app.making;
		const making = (label) =>
			m && m.slot === label
				? `<div class="bu-tile r2-item r2-making" role="img" aria-label="${esc(m.name)}, making, ${m.p} percent" data-making><span class="bu-tile-art"><span class="bu-ring" style="--p:${m.p}" aria-hidden="true"></span><b data-making-p>${m.p}%</b></span><span class="bu-tile-label">${esc(m.name)}</span></div>`
				: '';
		const section = (id, label, i, count, tiles, plus) =>
			`<section class="r2-wsec" id="w-${id}" aria-labelledby="wh-${id}"><header class="bu-section-head" data-slot-head>${ic(i)}<h3 class="bu-section-title" id="wh-${id}">${label}</h3>${count || making(label) ? `<span class="bu-section-count">${count + (making(label) ? 1 : 0)}</span>` : ''}${plus ? `<button type="button" class="bu-action r2-section-action" data-act="go:item" aria-label="New ${label.toLowerCase()} item">${icon('plus')}</button>` : ''}</header><div class="r2-tiles">${tiles}${making(label)}</div></section>`;
		const rail = [
			['Equipped', 'person-standing', false, true],
			['Head', 'hard-hat', true],
			['Hair', 'scissors', true],
			['Face', 'glasses'],
			['Body', 'shirt', true],
			['Hands', 'hand'],
			['Legs', 'legs'],
			['Feet', 'footprints'],
			['Back', 'backpack', true],
			['Main hand', 'sword', true],
			['Off hand', 'shield']
		]
			.map(
				([label, i, filled, cur]) =>
					`<li><button type="button" class="bu-action r2-slot" data-variant="rail" ${cur ? 'aria-current="true"' : ''} ${filled ? 'data-filled' : ''}>${ic(i)}<span class="bu-rail-label">${label}</span><span class="bu-rail-dot" aria-hidden="true"></span></button></li>`
			)
			.join('');
		return `<div class="r2-wardrobe"><label class="r2-search"><span class="pd-sr">Search the Wardrobe</span>${icon('search')}<input class="bu-input" type="search" placeholder="Search (6)" /></label><div class="r2-wpanes"><div class="r2-wlist r2-scroll"><section class="r2-wsec" aria-label="Equipped"><header class="bu-section-head r2-eqhead"><span class="r2-eqtab" aria-current="true">${icon('person-standing')}Equipped</span><span class="r2-eqtab">${icon('shirt')}Try on</span><span class="bu-section-count">5</span></header><ul class="r2-eqgrid">${eq}</ul></section>${section('head', 'Head', 'hard-hat', 2, empty('Head', false) + itemTile('helmet_steel', true) + itemTile('hat_wizard', false), true)}${section('hair', 'Hair', 'scissors', 1, empty('Hair', false) + itemTile('hair_brown', true), false)}${section('face', 'Face', 'glasses', 0, `<button type="button" class="bu-tile r2-item" data-variant="add" data-act="go:item">${'<span class="bu-tile-art">' + icon('plus') + '</span>'}<span class="bu-tile-label">New</span></button>`, false)}</div><nav class="r2-slotrail" aria-label="Slots"><ul>${rail}</ul><button type="button" class="bu-action r2-slot" data-variant="rail">${icon('plus')}<span class="bu-rail-label">Add slot</span></button></nav></div></div>`;
	}
	const row = (art, title, sub, attrs = '') =>
		`<button type="button" class="bu-action r2-charrow r2-listrow" data-variant="tile" ${attrs}><span class="r2-charthumb">${art}</span><span class="r2-chartext"><strong>${title}</strong>${sub ? `<small>${sub}</small>` : ''}</span></button>`;
	const addRow = (act, label, sub) => `<button type="button" class="bu-action r2-addrow" data-variant="outline" data-act="${act}">${icon('plus')}<span><strong>${label}</strong>${sub ? `<small>${sub}</small>` : ''}</span></button>`;
	function studioContent(tab) {
		if (tab === 'wardrobe') return wardrobe();
		if (tab === 'colors')
			return `<div class="r2-scroll r2-simple"><section class="r2-wsec"><header class="bu-section-head"><h3 class="bu-section-title">Steel helmet</h3></header><div class="r2-ramps">${['#3a3f47,#6b7380,#a2aab5,#d7dde4', '#4a2d1a,#7a4c2a,#a8713f,#d49a5e', '#5a1414,#8c2121,#b8332f,#e05a4f']
				.map((r, i) => `<button type="button" class="bu-tile r2-ramp" ${i === 0 ? 'aria-pressed="true"' : ''}><span class="bu-ramp">${r.split(',').map((c) => `<i style="--swatch:${c}"></i>`).join('')}</span><span class="bu-tile-label">${['Steel', 'Leather', 'Crimson'][i]}</span></button>`)
				.join('')}</div></section><p class="f-note-line">Colors for every worn item. Short placeholder in this mockup.</p></div>`;
		if (tab === 'outfits') return `<div class="r2-scroll r2-simple r2-rows">${row('<canvas data-frame="outfit:walk:0"></canvas>', 'Adventurer default', '6 items', 'aria-pressed="true"')}${addRow('noop', 'Save current look')}</div>`;
		if (tab === 'moves')
			return `<div class="r2-scroll r2-simple r2-rows">${row('<canvas data-frame="outfit:walk:2"></canvas>', 'Walk', '8 frames · Loops')}${row('<canvas data-frame="outfit:cross-punch:2"></canvas>', 'Cross punch', '6 frames · Plays once')}${jobRows('moves')}${addRow('go:move', 'Add a move', 'Idle, Run, Jump or your own')}</div>`;
		const saved = app.states.map((s) => row(`<canvas data-frame="outfit:${esc(s.move)}:${+s.frame || 0}"></canvas>`, esc(s.name), `From ${esc(s.from)}`)).join('');
		return `<div class="r2-scroll r2-simple r2-rows">${row('<canvas data-frame="outfit:cross-punch:1"></canvas>', 'Guard pose', 'From Cross punch, frame 2')}${saved}${jobRows('states')}${addRow('go:state', 'New state', 'A still pose to keep or edit')}</div>`;
	}
	const studioBase = (id, label, live) => ({
		label,
		kind: 'studio',
		view: id,
		geometry: (w, h) => G.layout(w, h, 'studio', 0, app.panelOpen, SIDE, true),
		top: () => ({
			back: true,
			title: CHAR,
			suffix: '(demo)',
			caption: FACTS,
			actions: `<button type="button" class="bu-action r2-wordy r2-share" data-variant="outline" aria-label="Share">${icon('share-2')}<span>Share…</span></button><button type="button" class="bu-action r2-wordy" data-variant="outline" aria-label="Export">${icon('download')}<span>Export…</span></button>`
		}),
		renderPanel({ tabrow, content, foot }) {
			const tab = live && ['moves', 'states'].includes(app.studioTab) ? 'wardrobe' : app.studioTab;
			tabrow.innerHTML = `<div class="r2-tabs r2-ptabs" role="tablist" aria-label="Customize">${PANEL_TABS.map(([t, l]) => {
				const disabled = live && (t === 'moves' || t === 'states');
				return `<button type="button" role="tab" class="bu-action" data-variant="tab" id="ptab-${t}" aria-selected="${t === tab}" tabindex="${t === tab ? 0 : -1}" data-act="tab:${t}" ${disabled ? 'aria-disabled="true" aria-describedby="r2-live-why"' : ''}><span class="bu-tab-label"><span class="bu-tab-text" data-text="${l}">${l}</span></span></button>`;
			}).join('')}</div>${live ? '<span class="pd-sr" id="r2-live-why">In this view, moving picks the move.</span>' : ''}`;
			content.innerHTML = `<div class="r2-studio" role="tabpanel" aria-labelledby="ptab-${tab}">${studioContent(tab)}</div>`;
			foot.innerHTML = '';
		},
		bar: () => (live ? '' : playbackBar()),
		draw(ctx) {
			const g = ctx.g;
			if (!live) {
				ctx.lineup = lineup(ctx, { playing: app.playing });
				app.making?.drawStage?.(ctx);
				return;
			}
			const s = G.heroScale(g, 64, 80);
			const feetY = G.liveFeetY(g, { above: 50 * s, body: 45 * s, below: 0 });
			const cell = 64 * s;
			const f = ctx.figure('live-hero', { items: PD.OUTFIT, move: 'walk', frame: 0, playing: false, dir: live === 'side' ? 'east' : 'south' });
			f.dataset.hero = '';
			ctx.place(f, g.feet.x - cell / 2, feetY - 63 * s, cell, cell);
			ctx.liveFeet = feetY;
			ctx.liveScale = s;
			const narrow = g.stage.r - g.stage.l < 560;
			const notes = ctx.ui('live-notes', 'div', 'r2-livenotes');
			notes.innerHTML = [live === 'side' ? 'A/D or hold click to move, W to jump' : 'WASD or hold click to move', 'No Idle move. Showing Standing.']
				.map((t) => `<p class="bu-floating r2-livenote">${icon('info')}<span>${t}</span></p>`)
				.join('');
			notes.dataset.stack = narrow ? 'above' : 'beside';
			const pad = 12;
			ctx.placeUi(notes, g.stage.l + g.edge, 0);
			notes.style.top = '';
			notes.style.bottom = narrow ? `${pad + 60}px` : `${pad}px`;
			const acts = ctx.ui('live-actions', 'div', 'r2-liveactions bu-floating');
			acts.innerHTML = [
				['sword', 'Attack'],
				['arrow-big-up', 'Jump'],
				['chevrons-right', 'Sprint'],
				['paw-print', 'Mount'],
				['backpack', 'Stow']
			]
				.map(([i, l]) => `<button type="button" class="bu-action" aria-label="${l}">${icon(i)}</button>`)
				.join('');
			acts.style.left = '';
			acts.style.top = '';
			acts.style.right = `${g.edge}px`;
			acts.style.bottom = `${pad}px`;
		},
		world(ctx) {
			if (!live) return { feet: ctx.g.feet, height: 46 * ctx.lineup.s, floor: 'world' };
			return { feet: { x: ctx.g.feet.x, y: ctx.liveFeet }, height: 46 * ctx.liveScale, floor: live === 'side' ? 'side' : 'grid' };
		}
	});
	screen('preview', studioBase('preview', 'Preview', null));
	screen('top-down', studioBase('top-down', 'Top-down', 'top'));
	screen('side-scroller', studioBase('side-scroller', 'Side-scroller', 'side'));

	/* ---------- Placeholder flows for the next pass ---------- */
	const placeholder = (title, bar, parent) => ({
		title,
		owner: `for ${CHAR}`,
		stage: 'preview',
		bar,
		parent,
		placeholder: true,
		initial: () => ({}),
		source: () => ({ name: 'Standing', move: 'walk', frame: 0, frames: 1 })
	});

	function start() {
		const id = screens[P.get('screen')] ? P.get('screen') : 'characters';
		enter(id, { push: false, fresh: true, state: P.get('state') || 'start', tab: P.get('tab') || undefined });
		addEventListener('load', () => {
			draw();
			drawPanelArt($('#panel'));
		});
	}

	window.R2 = {
		screen,
		flow,
		go,
		back,
		start,
		toast,
		refresh,
		draw,
		goSection: (id, o) => goSection(currentFlow(), id, o),
		app,
		ui: { icon, esc, rowHead, group, tile, notSet, priced, segment, notice, rowLink, stepper, describe, chips, radioChips, strip, progressList, slotGrid, gens },
		px: { drawFrame, drawMannequin, sheet, token, resolve, drawPanelArt },
		data: { DIRS, ANGLE, ART_DIR, DIR_NAME, CHAR, SIDE, THEME, LEGS_ICON }
	};
	/* The next pass replaces these by calling R2.flow('item' | 'move' | 'state', definition). */
	flow('item', placeholder('New item', 'playback', { screen: 'preview', tab: 'wardrobe' }));
	flow('move', placeholder('New move', 'source', { screen: 'preview', tab: 'moves' }));
	flow('state', placeholder('New state', 'source', { screen: 'preview', tab: 'states' }));
})();
