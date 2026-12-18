/* Direction C, "Atelier rail". Design evidence only, never shipped.
   One shell for four flows: a stage with the subject, and a dock (panel + category rail) where Customize keeps
   its Wardrobe. Each flow is a small config: rail categories, one panel per category, the paid action and what
   the stage shows. */
(() => {
	const $ = (s, r = document) => r.querySelector(s);
	const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
	const P = PD.params;
	const FLOWS = [
		['character', 'New character'],
		['item', 'New item'],
		['move', 'New move'],
		['state', 'New state']
	];
	const FLOW = FLOWS.some(([id]) => id === P.get('flow')) ? P.get('flow') : 'character';
	const START = P.get('state') || 'start';
	const DEMO = P.get('demo') === '1';
	const PHONE = '(max-width: 760px), (max-width: 1024px) and (orientation: portrait)';
	const SHORT = '(max-height: 540px) and (min-width: 601px) and (orientation: landscape)';
	const CHAR = 'Adventurer';

	const stage = $('#stage');
	const dock = $('#dock');
	const body = $('#body');
	const rail = $('#rail');
	const pay = $('#pay');
	const toast = $('#toast');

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

	/* Build and proportion diagrams on the Size guide's 16-unit grid. Diagrams, not previews. */
	const SHAPES = {
		natural: [[6, 1, 4, 4], [5, 6, 6, 5], [3, 6, 2, 6], [11, 6, 2, 6], [5, 11, 2, 5], [9, 11, 2, 5]],
		slender: [[6.25, 1, 3.5, 4], [5.75, 6, 4.5, 5], [4.25, 6, 1.5, 6], [10.25, 6, 1.5, 6], [6, 11, 1.5, 5], [8.5, 11, 1.5, 5]],
		broad: [[6, 1, 4, 4], [4, 6, 8, 5], [2, 6, 2, 6], [12, 6, 2, 6], [5, 11, 2.5, 5], [8.5, 11, 2.5, 5]],
		muscular: [[6, 1, 4, 4], [3.5, 6, 9, 3], [5, 9, 6, 2], [1.5, 6, 2.5, 6], [12, 6, 2.5, 6], [5, 11, 2.5, 5], [8.5, 11, 2.5, 5]],
		rounded: [[6, 1, 4, 4], [4.5, 6, 7, 2], [3.5, 8, 9, 3.5], [2.5, 6, 2, 5.5], [11.5, 6, 2, 5.5], [5, 11.5, 2.5, 4.5], [8.5, 11.5, 2.5, 4.5]],
		chibi: [[4.5, 1, 7, 6.5], [5.5, 7.5, 5, 4], [4, 7.5, 1.5, 3.5], [10.5, 7.5, 1.5, 3.5], [6, 11.5, 1.5, 3.5], [8.5, 11.5, 1.5, 3.5]]
	};
	function drawShape(canvas, kind) {
		const u = 3;
		canvas.width = 48;
		canvas.height = 51;
		canvas.classList.add('pd-pixels');
		const ctx = canvas.getContext('2d');
		ctx.fillStyle = token('--bu-muted');
		const shape = SHAPES[kind === 'underwear' || kind === 'nothing' ? 'natural' : kind];
		for (const [x, y, w, h] of shape) ctx.fillRect(Math.round(x * u), Math.round(y * u), Math.round(w * u), Math.round(h * u));
		if (kind === 'underwear') {
			ctx.fillStyle = token('--bu-text');
			ctx.fillRect(5 * u, 10 * u, 6 * u, 2 * u);
		}
	}

	/* ---------- Data ---------- */
	const DIRS = ['S', 'SE', 'E', 'NE', 'N', 'NW', 'W', 'SW'];
	const ANGLE = { E: 0, SE: 45, S: 90, SW: 135, W: 180, NW: 225, N: 270, NE: 315 };
	/* The demo fixture has four facings; diagonals reuse the nearest one in this mockup. */
	const ART_DIR = { S: 'south', SE: 'east', E: 'east', NE: 'north', N: 'north', NW: 'north', W: 'west', SW: 'west' };
	const DIR_NAME = { S: 'South', SE: 'Southeast', E: 'East', NE: 'Northeast', N: 'North', NW: 'Northwest', W: 'West', SW: 'Southwest' };
	const PRESETS = {
		'Top-down 8': { S: 'd', SE: 'd', E: 'd', NE: 'd', N: 'd', NW: 'm', W: 'm', SW: 'm' },
		'Top-down 4': { S: 'd', E: 'd', N: 'd', W: 'm' },
		'Diagonal 4': { SE: 'd', NE: 'd', SW: 'm', NW: 'm' },
		'Side-scroller 2': { E: 'd', W: 'm' },
		'Unique 8': Object.fromEntries(DIRS.map((d) => [d, 'd']))
	};
	const CAMERAS = { 'Low top-down': 3.4, 'High top-down': 2.1, Side: 7 };
	const CAMERA_ANGLE = { 'Low top-down': 32, 'High top-down': 62, Side: 0 };
	const CHAR_MODELS = [
		['V3', 2, 'Best for most characters. Sharp outlines, 32 to 128 px.'],
		['Pro Flash', 3, 'Faster Pro drawing with more detail.'],
		['Pro', 6, 'Most detail, larger bodies, side turns.'],
		['Standard', 1, 'Cheapest. Simpler shading.']
	];
	const IDEAS = {
		Friendly: 'A friendly young baker with rosy cheeks and a flour-dusted apron',
		Freckled: 'A freckled elf with a kind face and a green hooded cloak',
		Scarred: 'A scarred mercenary with a broken nose and short dark hair',
		Determined: 'A determined squire with a tight braid and a dented breastplate',
		Elderly: 'An elderly wizard with a long white beard and a crooked staff',
		'Glowing eyes': 'A hooded wanderer with softly glowing eyes'
	};
	const TRAITS = {
		kind: ['Human', 'Elf', 'Dwarf', 'Orc', 'Undead'],
		build: ['Slender', 'Broad', 'Muscular', 'Rounded'],
		prop: ['Natural', 'Chibi'],
		skin: [
			['Deep brown', '#5c3a21'],
			['Brown', '#8d5524'],
			['Tan', '#c68642'],
			['Light tan', '#e0ac69'],
			['Light', '#f1c27d'],
			['Pale', '#ffdbac']
		]
	};
	const LEGS_ICON =
		'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3h10l1 18h-4.5L12 10l-1.5 11H6z"/></svg>';
	/* Slot boxes in 64 px cell coordinates on the front (south) figure; Back is marked on the back view. */
	const SLOTS = [
		{ id: 'head', label: 'Head', icon: 'hard-hat', box: [24, 12, 18, 18], ideas: ['Iron helm', 'Wizard hat', 'Flower crown'], ph: 'A dented iron helm with cheek guards' },
		{ id: 'hair', label: 'Hair', icon: 'scissors', box: [22, 11, 22, 14], ideas: ['Long braid', 'Messy bun', 'Short spikes'], ph: 'A long red braid over one shoulder' },
		{ id: 'face', label: 'Face', icon: 'glasses', box: [26, 20, 14, 9], ideas: ['Round glasses', 'Eye patch', 'Cloth mask'], ph: 'Small round glasses with gold rims' },
		{ id: 'body', label: 'Body', icon: 'shirt', box: [23, 30, 20, 15], ideas: ['Leather vest', 'Chain mail', 'Wool tunic'], ph: 'A quilted leather vest with brass buckles' },
		{ id: 'hands', label: 'Hands', icon: 'hand', box: [19, 41, 28, 10], ideas: ['Leather gloves', 'Iron gauntlets', 'Arm wraps'], ph: 'Fingerless leather gloves' },
		{ id: 'legs', label: 'Legs', svg: LEGS_ICON, box: [25, 45, 16, 12], ideas: ['Linen trousers', 'Plate greaves', 'Kilt'], ph: 'Patched linen trousers' },
		{ id: 'feet', label: 'Feet', icon: 'footprints', box: [24, 56, 18, 8], ideas: ['Leather boots', 'Sandals', 'Iron sabatons'], ph: 'Tall brown leather boots' },
		{ id: 'back', label: 'Back', icon: 'backpack', box: [19, 28, 29, 30], back: true, ideas: ['Red cape', 'Quiver', 'Backpack'], ph: 'A tattered blue cape' },
		{ id: 'main', label: 'Main hand', icon: 'sword', box: [9, 44, 19, 20], ideas: ['Steel longsword', 'Oak staff', 'Hand axe'], ph: 'A short oak staff with a crystal tip', side: 'top' },
		{ id: 'off', label: 'Off hand', icon: 'shield', box: [37, 41, 10, 10], ideas: ['Round shield', 'Lantern', 'Spell book'], ph: 'A round wooden shield with an iron rim' }
	];
	const SWATCHES = [
		['Crimson', '#b02832'],
		['Ember', '#d9622b'],
		['Gold', '#d9a92b'],
		['Moss', '#5c8a2e'],
		['Teal', '#2a9c8f'],
		['Azure', '#2a63c4'],
		['Royal', '#4a2ab0'],
		['Plum', '#8a2a7d'],
		['Rose', '#d96b9a'],
		['Umber', '#6b4a2e'],
		['Ash', '#8a8a8a'],
		['Ink', '#2e2e3a']
	];
	const TEMPLATES = [
		{ id: 'idle', label: 'Idle', icon: 'person-standing', loop: true },
		{ id: 'run', label: 'Run', icon: 'wind', loop: true },
		{ id: 'jump', label: 'Jump', icon: 'arrow-up-from-line', loop: false },
		{ id: 'slash', label: 'Slash', icon: 'sword', loop: false },
		{ id: 'hurt', label: 'Hurt', icon: 'heart-crack', loop: false },
		{ id: 'death', label: 'Death', icon: 'skull', loop: false },
		{ id: 'cast', label: 'Cast', icon: 'wand-sparkles', loop: false }
	];
	const MORE_TEMPLATES = ['Crouch', 'Climb', 'Kick', 'Shoot bow', 'Block', 'Roll', 'Wave', 'Push'];
	const MOVE_LABEL = { walk: 'Walk', 'cross-punch': 'Cross punch' };

	/* ---------- State ---------- */
	const S = {
		phase: 'edit',
		arrived: 0,
		step: 0,
		// character
		desc: '',
		name: '',
		kind: null,
		build: null,
		prop: null,
		skin: null,
		clothing: 'Underwear',
		preset: 'Top-down 8',
		camera: 'Low top-down',
		size: 64,
		ref: false,
		frameAuto: true,
		frame: 96,
		model: 'V3',
		outline: 'Default',
		detail: 'Default',
		seed: '',
		angle: 'Profile',
		facings: null,
		// item
		slot: 'head',
		looks: 1,
		color: null,
		method: 'Automatic',
		imodel: 'Automatic',
		iname: '',
		// move
		tpl: 'run',
		mdesc: '',
		src: 'standing',
		srcFrame: 0,
		loop: null,
		frames: 8,
		mmodel: 'Skeleton V3',
		perDir: false,
		// state
		smove: 'walk',
		sframe: 2,
		sname: 'walk-pose',
		snameEdited: false,
		edit: false,
		instr: '',
		smodel: 'Pro'
	};

	const autoFrame = (b) => Math.min(256, Math.ceil((b * 1.25) / 8) * 8);
	const frameOf = () => (S.frameAuto ? autoFrame(S.size) : S.frame);
	const facings = () => S.facings || PRESETS[S.preset];
	const drawnList = () => DIRS.filter((d) => facings()[d]);
	const gens = (n) => `~${n} gen${n === 1 ? '' : 's'}`;
	const slot = () => SLOTS.find((s) => s.id === S.slot);
	const tpl = () => TEMPLATES.find((t) => t.id === S.tpl) || { id: S.tpl, label: S.tpl, icon: 'sparkles', loop: false };
	const loops = () => (S.loop === null ? !!tpl().loop : S.loop);
	const charCost = () => CHAR_MODELS.find((m) => m[0] === S.model)[1] + (S.preset === 'Unique 8' ? 1 : 0);
	const itemCost = () => 3 + (S.looks - 1) + { Automatic: 0, 'Pro Flash': -1, Pro: 2 }[S.imodel];
	const moveCost = () => (S.frames / 2) * (S.mmodel === 'Pro' ? 3 : 1);
	const stateCost = () => ({ Pro: 2, 'Pro Flash': 1, Pixen: 0.5 })[S.smodel];
	const itemName = () => {
		if (S.iname.trim()) return S.iname.trim();
		const d = S.desc.trim().replace(/^(an?|the)\s+/i, '').split(/,|\swith\s|\sand\s/i)[0].split(/\s+/).slice(0, 3).join(' ');
		return d ? d[0].toUpperCase() + d.slice(1) : `${slot().label} item`;
	};
	const traitsSet = () => ['kind', 'build', 'prop', 'skin'].filter((k) => S[k]);
	const prompt = () =>
		[
			S.desc.trim(),
			S.kind && `Kind: ${S.kind}`,
			S.build && `Build: ${S.build}`,
			S.prop && `Proportions: ${S.prop}`,
			S.skin && `Skin: ${S.skin}`,
			S.clothing === 'Underwear' ? 'Wearing plain underwear only.' : 'Nothing worn.'
		]
			.filter(Boolean)
			.join('\n');

	/* ---------- Markup helpers ---------- */
	const icon = (name) => `<i data-lucide="${name}" aria-hidden="true"></i>`;
	const head = (title, value = '') => `<div class="c-head"><h2>${title}</h2><p>${value}</p></div>`;
	const sec = (title, value, inner, ic) =>
		`<div class="c-sec"><div class="bu-section-head">${ic ? icon(ic) : ''}<h3 class="bu-section-title">${title}</h3><span class="bu-section-count">${value ?? ''}</span></div>${inner}</div>`;
	const pressedOf = (key, v) => String(S[key] ?? '') === String(v);
	const tile = ({ key, v, label, art = '', sub = '', type = '', act = 'set', variant = '', aria = '', on: forced }) => {
		const on = forced ?? (act === 'set' ? pressedOf(key, v) : false);
		return `<button type="button" class="bu-tile" ${variant && !on ? `data-variant="${variant}"` : ''} data-act="${act}" data-key="${key}" data-v="${esc(v)}" ${type ? `data-type="${type}"` : ''} aria-pressed="${on}" data-k="${key}:${esc(v)}" ${aria ? `aria-label="${esc(aria)}"` : ''}>${on ? `<span class="bu-tile-check">${icon('check')}</span>` : ''}<span class="bu-tile-art">${art}</span><span class="bu-tile-label">${label}</span>${sub ? `<span class="c-tile-sub">${sub}</span>` : ''}</button>`;
	};
	const wide = ({ key, v, title, text, cost = '' }) => {
		const on = pressedOf(key, v);
		return `<button type="button" class="bu-tile" data-act="set" data-key="${key}" data-v="${esc(v)}" aria-pressed="${on}" data-k="${key}:${esc(v)}"><span class="c-tile-text"><strong>${title}</strong><small>${text}</small></span>${cost ? `<span class="c-cost">${cost}</span>` : ''}</button>`;
	};
	const notSet = (key) => tile({ key, v: '', type: 'null', label: 'Not set', art: icon('ban'), variant: 'empty' });
	const notice = (tone, ic, text) =>
		`<div class="bu-notice" data-size="compact" data-tone="${tone}">${icon(ic)}<div class="bu-notice-content">${text}</div></div>`;
	const chip = (act, v, label, ic) =>
		`<button type="button" class="bu-action c-chip" data-variant="outline" data-act="${act}" data-v="${esc(v)}" data-k="${act}:${esc(v)}">${ic ? icon(ic) : ''}${label}</button>`;
	const textarea = (key, max, placeholder, label, extra = '') =>
		`<textarea id="f-${key}" class="bu-input c-desc" data-input="${key}" data-k="input:${key}" maxlength="${max}" placeholder="${esc(placeholder)}" aria-label="${esc(label)}" ${extra}>${esc(S[key])}</textarea><div class="c-desc-meta"><span></span><span data-count="${key}" data-max="${max}">${S[key].length ? `${S[key].length} / ${max.toLocaleString('en-US')}` : ''}</span></div>`;

	function dirSvg(map, cls = 'c-diagram') {
		const pts = DIRS.map((d) => {
			const a = (ANGLE[d] * Math.PI) / 180;
			const x = 32 + 24 * Math.cos(a);
			const y = 24 + 13 * Math.sin(a);
			const k = map[d];
			if (k === 'd') return `<circle cx="${x}" cy="${y}" r="3.2" fill="currentColor"/>`;
			if (k === 'm') return `<circle cx="${x}" cy="${y}" r="2.6" fill="none" stroke="currentColor" stroke-width="1.4"/>`;
			return `<circle cx="${x}" cy="${y}" r="1.2" fill="currentColor" opacity=".35"/>`;
		}).join('');
		return `<svg class="${cls}" viewBox="0 0 64 44" aria-hidden="true"><ellipse cx="32" cy="24" rx="24" ry="13" fill="none" stroke="currentColor" stroke-opacity=".3"/><rect x="29.5" y="12" width="5" height="12" rx="2" fill="currentColor" opacity=".55"/>${pts}</svg>`;
	}
	function camSvg(cam) {
		const a = (CAMERA_ANGLE[cam] * Math.PI) / 180;
		const ex = 32 - 25 * Math.cos(a);
		const ey = 30 - 26 * Math.sin(a);
		return `<svg class="c-diagram" viewBox="0 0 64 44" aria-hidden="true"><line x1="4" y1="40" x2="60" y2="40" stroke="currentColor" stroke-opacity=".35"/><circle cx="32" cy="19" r="4" fill="currentColor" opacity=".55"/><rect x="28" y="24" width="8" height="16" rx="2" fill="currentColor" opacity=".55"/><line x1="${ex}" y1="${ey}" x2="32" y2="30" stroke="currentColor" stroke-dasharray="2 2"/><circle cx="${ex}" cy="${ey}" r="3.4" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="${ex}" cy="${ey}" r="1.2" fill="currentColor"/></svg>`;
	}
	const looksSvg = (n) =>
		`<svg class="c-diagram" viewBox="0 0 64 44" aria-hidden="true">${Array.from({ length: n }, (_, i) => `<rect x="${32 - n * 8 + i * 16 + 1.5}" y="15" width="13" height="15" rx="2.5" fill="none" stroke="currentColor" stroke-dasharray="${i ? '2 2' : '0'}"/>`).join('')}</svg>`;

	/* ---------- Shared panels ---------- */
	function refPanel(what) {
		if (S.ref)
			return `${head('Reference image', 'Added')}<div class="c-ref"><canvas data-frame="ref" aria-label="Reference image"></canvas><div><p>front.png</p><p class="c-sub">64 × 64 px</p><div class="c-row-actions"><button type="button" class="bu-btn" data-act="ref" data-v="0" data-k="ref:0">${icon('trash-2')}Remove</button></div></div></div><p class="c-text">${what === 'character' ? 'PixelLab matches this look. The description becomes optional.' : 'PixelLab matches its shape and colors.'}</p>`;
		return `${head('Reference image', 'Optional')}<div class="c-drop">${icon('image-plus')}<strong>Drop an image here</strong><span>${what === 'character' ? 'A front-facing sprite. Up to 80 × 80 px, 8 MB.' : 'An image of the item. Up to 96 × 96 px.'}</span><div class="bu-actions"><button type="button" class="bu-btn" data-act="ref" data-v="1" data-k="ref:1">${icon('upload')}Add image</button><button type="button" class="bu-btn" data-variant="quiet" data-act="ref" data-v="1">${icon('clipboard-paste')}Paste</button></div></div>`;
	}
	function progressPanel({ title, sub, steps, current, frames = '' }) {
		const pct = Math.round(((current + 0.5) / steps.length) * 100);
		return `<div class="c-progress" aria-live="polite"><div><p class="c-big">${title}</p><p class="c-sub">${sub}</p></div><progress class="bu-progress" max="100" value="${pct}" aria-label="Progress"></progress><ol class="bu-steps">${steps
			.map((s, i) =>
				i < current
					? `<li data-done>${icon('circle-check')}${s}</li>`
					: i === current
						? `<li aria-current="step"><span class="bu-ring spin" aria-hidden="true"></span>${s}</li>`
						: `<li><span class="c-pending" aria-hidden="true"></span>${s}</li>`
			)
			.join('')}</ol>${frames}</div>`;
	}
	function customizePanel(tab, sections) {
		const tabs = ['Wardrobe', 'Colors', 'Outfits', 'Moves', 'States'];
		return `<div class="c-tabs" aria-hidden="true">${tabs.map((t) => `<span ${t === tab ? 'aria-current="page"' : ''}>${t}</span>`).join('')}</div>${sections}`;
	}

	/* ---------- Flows ---------- */
	const F = {};

	F.character = {
		title: 'New character',
		facts: () => '',
		first: 'describe',
		rail: () => [
			{ id: 'describe', icon: 'pen-line', label: 'Describe', value: S.desc.trim() ? 'Written' : S.ref ? 'Optional' : 'Required' },
			{
				id: 'traits',
				icon: 'user-round',
				label: 'Traits',
				value: traitsSet().length ? (S.kind || S[traitsSet()[0]]) + (traitsSet().length > 1 ? ` +${traitsSet().length - 1}` : '') : 'Not set',
				changed: traitsSet().length > 0 || S.clothing !== 'Underwear'
			},
			{ id: 'view', icon: 'compass', label: 'Game view', value: S.preset, changed: S.preset !== 'Top-down 8' || S.camera !== 'Low top-down' || !!S.facings },
			{ id: 'size', icon: 'ruler', label: 'Size', value: `${S.size} px`, changed: S.size !== 64 },
			{ id: 'ref', icon: 'image', label: 'Reference', value: S.ref ? 'Added' : 'None', changed: S.ref },
			{ sep: true },
			{
				id: 'adv',
				icon: 'sliders-horizontal',
				label: 'Advanced',
				value: S.model,
				changed: S.model !== 'V3' || !S.frameAuto || !!S.seed || S.outline !== 'Default' || S.detail !== 'Default'
			}
		],
		panels: {
			describe: () =>
				`${head('Describe your character', S.ref ? 'Optional with a reference' : '')}${textarea('desc', 2000, 'A freckled elf with a kind face', 'Describe the character')}<div class="c-ideas" role="group" aria-label="Ideas">${['Friendly', 'Freckled', 'Scarred'].map((i) => chip('idea', i, i, 'lightbulb')).join('')}${chip('surprise', '', 'Surprise me', 'dices')}</div>`,
			traits: () =>
				head('Traits', traitsSet().length ? `${traitsSet().length} set` : 'Optional') +
				sec('Kind', S.kind || 'Not set', `<div class="c-grid c-3 c-text">${notSet('kind')}${TRAITS.kind.map((k) => tile({ key: 'kind', v: k, label: k })).join('')}</div>`) +
				sec(
					'Build',
					S.build || 'Not set',
					`<div class="c-grid c-short" style="grid-template-columns:repeat(auto-fill,minmax(72px,1fr))">${notSet('build')}${TRAITS.build.map((k) => tile({ key: 'build', v: k, label: k, art: `<canvas data-shape="${k.toLowerCase()}"></canvas>` })).join('')}</div>`
				) +
				sec(
					'Proportions',
					S.prop || 'Not set',
					`<div class="c-grid c-3 c-short">${notSet('prop')}${TRAITS.prop.map((k) => tile({ key: 'prop', v: k, label: k, art: `<canvas data-shape="${k.toLowerCase()}"></canvas>` })).join('')}</div>`
				) +
				sec(
					'Skin',
					S.skin || 'Not set',
					`<div class="c-swatches" role="group" aria-label="Skin"><button type="button" class="bu-swatch c-swatch-none" data-act="set" data-key="skin" data-v="" data-type="null" aria-pressed="${!S.skin}" aria-label="Not set" data-k="skin:"><span>${icon('ban')}</span></button>${TRAITS.skin
						.map(
							([n, c]) =>
								`<button type="button" class="bu-swatch" style="--swatch:${c}" data-act="set" data-key="skin" data-v="${n}" aria-pressed="${S.skin === n}" aria-label="${n}" title="${n}" data-k="skin:${n}"><span></span></button>`
						)
						.join('')}</div>`
				) +
				sec(
					'Base clothing',
					S.clothing,
					`<div class="c-grid c-2 c-short">${tile({ key: 'clothing', v: 'Underwear', label: 'Underwear', art: '<canvas data-shape="underwear"></canvas>' })}${tile({ key: 'clothing', v: 'Nothing worn', label: 'Nothing worn', art: '<canvas data-shape="nothing"></canvas>' })}</div>`
				) +
				`<p class="c-text">Each trait adds a line to the description PixelLab reads.</p>`,
			view: () =>
				head('Game view', `${S.preset} · ${S.camera}`) +
				sec(
					'Directions',
					`${Object.values(facings()).filter((v) => v === 'd').length} drawn${Object.values(facings()).some((v) => v === 'm') ? `, ${Object.values(facings()).filter((v) => v === 'm').length} mirrored` : ''}`,
					`<div class="c-grid c-3">${Object.keys(PRESETS)
						.map((p) => tile({ key: 'preset', v: p, label: p, art: dirSvg(PRESETS[p]) }))
						.join('')}</div>`
				) +
				sec('Camera', S.camera, `<div class="c-grid c-3">${Object.keys(CAMERAS).map((c) => tile({ key: 'camera', v: c, label: c, art: camSvg(c) })).join('')}</div>`) +
				notice('neutral', 'info', 'Directions and camera are hard to change later. Adding directions to a finished character costs gens.'),
			size: () =>
				head('Body size', `${S.size} px tall`) +
				`<div class="c-grid c-4 c-short">${[48, 64, 96, 128]
					.map((n) => tile({ key: 'size', v: n, type: 'num', label: `${n} px`, art: `<canvas data-man="${n}"></canvas>` }))
					.join('')}</div><div class="c-stepper"><button type="button" class="bu-btn" data-act="step" data-v="-4" aria-label="Smaller" data-k="step:-4">${icon('minus')}</button><input class="bu-input" type="number" inputmode="numeric" min="16" max="256" step="4" value="${S.size}" data-input="size" data-k="input:size" aria-label="Body size in pixels" /><span>px</span><button type="button" class="bu-btn" data-act="step" data-v="4" aria-label="Larger" data-k="step:4">${icon('plus')}</button></div><p class="c-text">Drawn in a ${frameOf()} px frame${S.frameAuto ? ' (Auto)' : ''}. The stage shows it beside ${CHAR} for scale.</p>` +
				notice('neutral', 'info', 'Body size is hard to change later.'),
			ref: () => refPanel('character'),
			adv: () => {
				const f = facings();
				const side = S.camera === 'Side' || S.preset === 'Side-scroller 2';
				const compass = ['NW', 'N', 'NE', 'W', '', 'E', 'SW', 'S', 'SE']
					.map((d) =>
						d
							? `<button type="button" class="bu-tile" data-act="facing" data-v="${d}" aria-pressed="${!!f[d]}" aria-label="${DIR_NAME[d]}: ${f[d] === 'd' ? 'drawn' : f[d] === 'm' ? 'mirrored' : 'off'}" data-k="facing:${d}"><span class="bu-tile-label">${d}</span><span class="c-tile-sub">${f[d] === 'd' ? 'Drawn' : f[d] === 'm' ? 'Mirrored' : 'Off'}</span></button>`
							: `<span class="c-center">${icon('person-standing')}</span>`
					)
					.join('');
				return (
					head('Advanced', 'Rarely needed') +
					sec('AI model', S.model, `<div class="c-grid c-wide" style="grid-template-columns:1fr">${CHAR_MODELS.map(([m, c, t]) => wide({ key: 'model', v: m, title: m, text: t, cost: gens(c + (S.preset === 'Unique 8' ? 1 : 0)) })).join('')}</div>`, 'cpu') +
					sec(
						'Frame',
						`${frameOf()} px`,
						`<div class="c-grid c-2 c-text">${tile({ key: 'frameAuto', v: 'true', type: 'bool', label: `Auto, ${autoFrame(S.size)} px` })}${tile({ key: 'frameAuto', v: 'false', type: 'bool', label: 'Custom' })}</div>${S.frameAuto ? '' : `<div class="c-stepper"><input class="bu-input" type="number" min="32" max="256" step="8" value="${S.frame}" data-input="frame" data-k="input:frame" aria-label="Frame size in pixels"/><span>px, 32 to 256</span></div>`}`,
						'frame'
					) +
					sec('Facings', 'Press to cycle', `<div class="c-compass">${compass}</div>`, 'compass') +
					(side
						? sec(
								'Facing angle',
								S.angle,
								`<div class="c-grid c-3 c-text">${['Profile', 'Slight turn', 'Three-quarter'].map((a) => tile({ key: 'angle', v: a, label: a })).join('')}</div>`,
								'rotate-3d'
							)
						: '') +
					(S.model === 'V3' || S.model === 'Standard'
						? sec('Outline', S.outline, `<div class="c-grid c-4 c-text">${['Default', 'Black', 'Colored', 'None'].map((a) => tile({ key: 'outline', v: a, label: a })).join('')}</div>`, 'square-dashed') +
							sec('Detail', S.detail, `<div class="c-grid c-4 c-text">${['Default', 'Low', 'Medium', 'High'].map((a) => tile({ key: 'detail', v: a, label: a })).join('')}</div>`, 'sparkle')
						: '') +
					sec('Seed', S.seed || 'Random', `<input class="bu-input" inputmode="numeric" placeholder="Random" value="${esc(S.seed)}" data-input="seed" data-k="input:seed" aria-label="Seed"/>`, 'hash') +
					sec(
						'Exact prompt',
						'',
						`<textarea class="bu-input c-code" readonly aria-label="Exact prompt">${esc(prompt())}</textarea><div class="c-row-actions"><button type="button" class="bu-btn">${icon('copy')}Copy</button><button type="button" class="bu-btn">${icon('wand-sparkles')}Enhance · ~0.05 gens</button></div>`,
						'code'
					) +
					sec(
						'Copy a setup',
						'Free',
						`<div class="c-grid c-wide" style="grid-template-columns:1fr"><button type="button" class="bu-tile" data-act="copySetup" data-k="copySetup"><span class="bu-tile-art" style="flex:none;width:44px"><canvas data-thumb="base"></canvas></span><span class="c-tile-text"><strong>${CHAR}</strong><small>Use its size, game view and model.</small></span></button></div>`,
						'copy'
					)
				);
			}
		},
		pay: () => {
			if (S.phase === 'progress')
				return { note: ['loader', 'Keeps running if you leave. Characters shows its progress.'], secondary: 'Back to Characters' };
			if (S.phase === 'result') return { label: 'Open character', primaryIcon: 'chevron-right', secondary: 'Discard', secondaryVariant: 'quiet' };
			const blocked = !S.desc.trim() && !S.ref ? 'Describe your character first' : '';
			return { label: 'Create character', est: gens(charCost()), blocked, note: blocked ? null : ['clock', 'About 1 min. Keeps running if you leave.'] };
		},
		progress: () => {
			const name = S.name.trim() || 'Character';
			if (S.phase === 'result')
				return `<div class="c-progress"><div><p class="c-big">Ready</p><p class="c-sub">${esc(name)} · ${S.size} px · ${S.preset}</p></div><div class="c-frames">${drawnList()
					.map((d) => `<div data-in><canvas data-live="${ART_DIR[d]}"></canvas><small>${d}</small></div>`)
					.join('')}</div>${notice('success', 'circle-check', 'Every direction passed the alignment and consistency checks.')}${notice('neutral', 'info', 'Next, dress it in Customize. Renaming is free.')}</div>`;
			const dirs = drawnList();
			const frames = `<div class="c-frames">${dirs
				.map((d, i) =>
					i < S.arrived
						? `<div data-in><canvas data-frame="bare:${ART_DIR[d]}"></canvas><small>${d}${facings()[d] === 'm' ? ', mirrored' : ''}</small></div>`
						: `<div><small>${d}</small></div>`
				)
				.join('')}</div>`;
			return progressPanel({
				title: `Creating ${esc(name)}`,
				sub: S.step ? 'Saving' : `Standing frames: ${S.arrived} of ${dirs.length} · about ${S.arrived < dirs.length / 2 ? '1 min' : '30 s'} left`,
				steps: ['Draw', 'Save'],
				current: S.step,
				frames
			});
		}
	};

	F.item = {
		title: 'New item',
		facts: () => `for ${CHAR}`,
		first: 'describe',
		rail: () => [
			{ id: 'describe', icon: 'pen-line', label: 'Describe', value: S.desc.trim() ? 'Written' : 'Required' },
			{ id: 'slot', icon: slot().icon, svg: slot().svg, label: 'Slot', value: slot().label },
			{ id: 'looks', icon: 'layers', label: 'Looks', value: `${S.looks} design${S.looks > 1 ? 's' : ''}`, changed: S.looks > 1 },
			{ id: 'ref', icon: 'image', label: 'Reference', value: S.ref ? 'Added' : 'None', changed: S.ref },
			{ id: 'color', icon: 'palette', label: 'Color', value: S.color || 'Any', changed: !!S.color },
			{ sep: true },
			{ id: 'adv', icon: 'sliders-horizontal', label: 'Advanced', value: S.imodel === 'Automatic' && S.method === 'Automatic' ? 'Automatic' : S.imodel, changed: S.imodel !== 'Automatic' || S.method !== 'Automatic' }
		],
		panels: {
			describe: () =>
				DEMO
					? head('What is it?', slot().label) +
						notice('neutral', 'info', `Items can’t be made for the demo character. Create your own character, or copy the demo body and dress that.`) +
						`<div class="c-row-actions"><button type="button" class="bu-btn" data-variant="primary">Create your character</button><button type="button" class="bu-btn">Copy the demo body</button></div>`
					: `${head('What is it?', slot().label)}${textarea('desc', 600, slot().ph, 'What is it?')}<div class="c-ideas" role="group" aria-label="Ideas">${slot()
							.ideas.map((i) => chip('idea', i, i, 'lightbulb'))
							.join('')}</div>`,
			slot: () =>
				head('Where does it go?', slot().label) +
				`<div class="c-grid c-4 c-short">${SLOTS.map((s) => tile({ key: 'slot', v: s.id, label: s.label, art: s.svg || icon(s.icon) })).join('')}<button type="button" class="bu-tile" data-variant="add" data-k="addslot"><span class="bu-tile-art">${icon('plus')}</span><span class="bu-tile-label">Add slot</span></button></div>` +
				(S.slot === 'main' || S.slot === 'off'
					? notice('neutral', 'info', 'Held items share the body’s pivot, so they line up in every move.')
					: `<p class="c-text">The stage marks where ${esc(itemName())} sits on ${CHAR}.</p>`),
			looks: () =>
				head('Looks', `${S.looks} design${S.looks > 1 ? 's' : ''}`) +
				`<div class="c-grid c-4">${[1, 2, 3, 4].map((n) => tile({ key: 'looks', v: n, type: 'num', label: `${n}`, art: looksSvg(n), sub: gens(itemCost() - S.looks + n) })).join('')}</div><p class="c-text">Try more designs on ${CHAR} and keep the one you like. Each extra design costs about 1 gen.</p>`,
			ref: () => refPanel('item'),
			color: () =>
				head('Color hint', S.color || 'Any') +
				`<div class="c-swatches" role="group" aria-label="Color hint"><button type="button" class="bu-swatch c-swatch-none" data-act="set" data-key="color" data-v="" data-type="null" aria-pressed="${!S.color}" aria-label="Any" title="Any" data-k="color:"><span>${icon('ban')}</span></button>${SWATCHES.map(
					([n, c]) =>
						`<button type="button" class="bu-swatch" style="--swatch:${c}" data-act="set" data-key="color" data-v="${n}" aria-pressed="${S.color === n}" aria-label="${n}" title="${n}" data-k="color:${n}"><span></span></button>`
				).join('')}</div><p class="c-text">${S.color ? `Adds “${S.color.toLowerCase()} colored” to the description.` : 'PixelLab picks colors from the description.'} You can recolor it for free in Colors.</p>`,
			adv: () =>
				head('Advanced', 'Rarely needed') +
				sec(
					'Fit method',
					S.method,
					`<div class="c-grid c-wide" style="grid-template-columns:1fr">${wide({ key: 'method', v: 'Automatic', title: 'Automatic', text: 'Picks the best route for this slot.' })}${wide({ key: 'method', v: 'Direct edit', title: 'Direct edit', text: 'Draws the item onto the body in each pose.' })}${wide({ key: 'method', v: 'Skeleton fit', title: 'Skeleton fit', text: 'Poses one design onto every move with the rig.' })}</div>`,
					'route'
				) +
				sec(
					'AI model',
					S.imodel,
					`<div class="c-grid c-wide" style="grid-template-columns:1fr">${[
						['Automatic', 0, 'Pro Flash first, Pro where needed.'],
						['Pro Flash', -1, 'Faster and cheaper.'],
						['Pro', 2, 'Most detail.']
					]
						.map(([m, d, t]) => wide({ key: 'imodel', v: m, title: m, text: t, cost: gens(3 + (S.looks - 1) + d) }))
						.join('')}</div>`,
					'cpu'
				) +
				sec('Plan', '', `<dl class="c-data"><dt>Calls</dt><dd>${2 + S.looks}</dd><dt>Cells</dt><dd>14</dd><dt>Route</dt><dd>${S.method === 'Automatic' ? 'Direct edit' : S.method}</dd><dt>Canvas</dt><dd>64 × 64 px</dd></dl>`, 'list') +
				sec('Import', '', `<button type="button" class="bu-btn">${icon('download')}Import items…</button><p class="c-text">Bring in layers you already have instead of generating.</p>`, 'folder-input')
		},
		pay: () => {
			if (DEMO) return { label: 'Make', est: '', blocked: 'Not available for the demo character' };
			const blocked = !S.desc.trim() ? 'Describe the item first' : '';
			return { label: 'Make', est: gens(itemCost()), blocked, note: blocked ? null : ['clock', `About ${2 + S.looks} min. You can keep working.`] };
		}
	};

	F.move = {
		title: 'New move',
		facts: () => `for ${CHAR}`,
		first: 'move',
		rail: () => [
			{ id: 'move', icon: 'footprints', label: 'Move', value: S.tpl === 'describe' ? 'Custom' : tpl().label },
			{ id: 'start', icon: 'flag', label: 'Start from', value: S.src === 'standing' ? 'Standing' : `${MOVE_LABEL[S.src]} ${S.srcFrame + 1}`, changed: S.src !== 'standing' },
			{ id: 'timing', icon: 'repeat', label: 'Timing', value: `${loops() ? 'Loop' : 'Once'} · ${S.frames}`, changed: S.loop !== null || S.frames !== 8 },
			{ sep: true },
			{ id: 'adv', icon: 'sliders-horizontal', label: 'Advanced', value: S.mmodel === 'Skeleton V3' ? 'Skeleton' : S.mmodel, changed: S.mmodel !== 'Skeleton V3' || S.perDir }
		],
		panels: {
			move: () =>
				head('Choose a move', S.tpl === 'describe' ? 'Your own' : tpl().label) +
				`<div class="c-grid c-4">${TEMPLATES.map((t) => tile({ key: 'tpl', v: t.id, label: t.label, art: icon(t.icon), sub: t.loop ? 'Loops' : 'Once' })).join('')}${tile({ key: 'tpl', v: 'describe', label: 'Describe', art: icon('pen-line'), sub: 'Your own', variant: 'empty' })}</div>` +
				(S.tpl === 'describe' ? `<div style="margin-top:12px">${textarea('mdesc', 900, 'Spins once and lands in a crouch', 'Describe the motion')}</div>` : '') +
				`<p class="c-text">${CHAR} already has Walk and Cross punch. Moves play on your character once they are generated.</p>`,
			start: () => {
				const src = [
					['standing', 'Standing', 'walk', 0],
					['walk', 'Walk', 'walk', 2],
					['cross-punch', 'Cross punch', 'cross-punch', 2]
				];
				return (
					head('Start from', S.src === 'standing' ? 'Standing' : `${MOVE_LABEL[S.src]}, frame ${S.srcFrame + 1}`) +
					`<div class="c-grid c-3">${src.map(([id, l, m, f]) => tile({ key: 'src', v: id, label: l, art: `<canvas data-frame="outfit:${m}:${f}"></canvas>` })).join('')}</div>` +
					(S.src === 'standing' ? `<p class="c-text">The move begins from ${CHAR}’s standing pose. Pick a move to start from one of its frames.</p>` : scrubber(S.src, S.srcFrame, 'srcFrame')) +
					sec('States', '', `<p class="c-text" style="margin-top:0">No states yet. A state can also be a starting pose.</p>`, 'pause')
				);
			},
			timing: () =>
				head('Timing', `${loops() ? 'Loops' : 'Plays once'} · ${S.frames} frames`) +
				sec(
					'Loop',
					S.loop === null ? 'From template' : '',
					`<div class="c-grid c-2 c-short">${tile({ key: 'loop', v: 'true', type: 'bool', label: 'Loops', art: icon('repeat'), sub: tpl().loop ? 'Template default' : '', on: loops() })}${tile({ key: 'loop', v: 'false', type: 'bool', label: 'Plays once', art: icon('arrow-right-to-line'), sub: tpl().loop ? '' : 'Template default', on: !loops() })}</div>`
				) +
				sec(
					'Frames',
					`${S.frames}`,
					`<div class="c-grid c-text" style="grid-template-columns:repeat(5,minmax(0,1fr))">${[4, 6, 8, 12, 16].map((n) => tile({ key: 'frames', v: n, type: 'num', label: `${n}` })).join('')}</div><p class="c-text">8 is the model’s default. More frames move more smoothly and cost more.</p>`
				),
			adv: () =>
				head('Advanced', 'Rarely needed') +
				sec(
					'AI model',
					S.mmodel,
					`<div class="c-grid c-wide" style="grid-template-columns:1fr">${wide({ key: 'mmodel', v: 'Skeleton V3', title: 'Skeleton V3', text: 'Follows the character’s rig. Best for most moves.', cost: gens(S.frames / 2) })}${wide({ key: 'mmodel', v: 'Pro', title: 'Pro', text: 'Draws each frame freely, for motion the rig can’t express.', cost: gens((S.frames / 2) * 3) })}</div>`,
					'cpu'
				) +
				sec('More templates', '', `<div class="c-grid c-text c-4">${MORE_TEMPLATES.map((m) => tile({ key: 'tpl', v: m.toLowerCase(), label: m })).join('')}</div>`, 'library') +
				sec(
					'Start and end frames',
					'',
					`<label class="bu-check" style="display:flex;gap:10px;align-items:center;min-height:44px"><input type="checkbox" class="bu-switch" data-input="perDir" ${S.perDir ? 'checked' : ''}/> Set them per direction</label>`,
					'split'
				) +
				sec('Pipeline', '', `<dl class="c-data"><dt>Rig</dt><dd>Stored keypoints</dd><dt>Calls</dt><dd>4 directions</dd><dt>Frames</dt><dd>${S.frames} per direction</dd></dl>`, 'list') +
				sec('Import', '', `<button type="button" class="bu-btn">${icon('download')}Import moves…</button>`, 'folder-input')
		},
		pay: () => {
			if (S.phase === 'progress') return { note: ['loader', 'You can leave. Moves shows its status, and you review it before keeping it.'], secondary: 'Back to Customize' };
			const custom = S.tpl === 'describe';
			const blocked = custom && !S.mdesc.trim() ? 'Describe the motion first' : '';
			return { label: `Generate ${custom ? 'move' : tpl().label}`, est: gens(moveCost()), blocked, note: blocked ? null : ['clock', 'About 2 min · No items included'] };
		},
		progress: () =>
			progressPanel({ title: `Generating ${tpl().label}`, sub: 'About 2 min left', steps: ['Pose the rig', 'Draw frames', 'Check frames'], current: 1 })
	};

	function scrubber(move, frame, key) {
		const n = PD.MOVES[move];
		return `<div class="c-scrub" role="slider" tabindex="0" aria-label="Frame of ${MOVE_LABEL[move]}" aria-valuemin="1" aria-valuemax="${n}" aria-valuenow="${frame + 1}" aria-valuetext="Frame ${frame + 1} of ${n}" data-scrub="${key}" data-max="${n}" data-k="scrub:${key}">${Array.from(
			{ length: n },
			(_, i) => `<span data-i="${i}" ${i === frame ? 'data-on' : ''}><canvas data-frame="outfit:${move}:${i}"></canvas></span>`
		).join('')}</div><div class="c-scrub-label"><span>Frame ${frame + 1} of ${n}</span><span>Arrow keys step</span></div>`;
	}

	F.state = {
		title: 'New state',
		facts: () => `for ${CHAR}`,
		first: 'pose',
		rail: () => [
			{ id: 'pose', icon: 'person-standing', label: 'Pose', value: `${MOVE_LABEL[S.smove]} ${S.sframe + 1}` },
			{ id: 'edit', icon: 'wand-sparkles', label: 'Edit pose', value: S.edit ? gens(stateCost()) : 'Off', changed: S.edit },
			{ sep: true },
			{ id: 'adv', icon: 'sliders-horizontal', label: 'Advanced', value: S.smodel, changed: S.smodel !== 'Pro' }
		],
		panels: {
			pose: () =>
				head('Pose', `${MOVE_LABEL[S.smove]}, frame ${S.sframe + 1}`) +
				`<div class="c-grid c-2">${Object.keys(PD.MOVES)
					.map((m) => tile({ key: 'smove', v: m, label: MOVE_LABEL[m], art: `<canvas data-frame="outfit:${m}:${m === S.smove ? S.sframe : 2}"></canvas>` }))
					.join('')}</div>${scrubber(S.smove, S.sframe, 'sframe')}<p class="c-text">A state is a still pose you can export, like sitting or a victory pose. Copying this one is free.</p>`,
			edit: () =>
				head('Edit this pose', S.edit ? gens(stateCost()) : 'Off') +
				`<div class="c-grid c-2 c-wide">${wide({ key: 'edit', v: 'false', title: 'Keep this pose', text: 'Copies the frame as it is.', cost: 'Free' }).replace('data-act="set"', 'data-act="set" data-type="bool"')}${wide({ key: 'edit', v: 'true', title: 'Edit with AI', text: 'Changes the pose from your instructions.', cost: gens(stateCost()) }).replace('data-act="set"', 'data-act="set" data-type="bool"')}</div>` +
				(S.edit
					? `<div style="margin-top:14px">${textarea('instr', 600, 'Sitting cross-legged on the ground', 'Instructions')}</div><div class="c-ideas" role="group" aria-label="Pose ideas">${['Sitting', 'Kneeling', 'Riding', 'Sleeping'].map((i) => chip('pose', i, i, 'lightbulb')).join('')}</div>` +
						sec('Reference', S.ref ? 'Added' : 'Optional', `<button type="button" class="bu-btn" data-act="ref" data-v="${S.ref ? 0 : 1}">${icon(S.ref ? 'trash-2' : 'image-plus')}${S.ref ? 'Remove image' : 'Add image'}</button>`, 'image')
					: `<p class="c-text">Keep the pose as is, or let PixelLab change it: sit, kneel, ride.</p>`),
			adv: () =>
				head('Advanced', 'Used only when editing') +
				sec(
					'AI model',
					S.smodel,
					`<div class="c-grid c-wide" style="grid-template-columns:1fr">${[
						['Pro', 'Most faithful to your character.'],
						['Pro Flash', 'Faster and cheaper.'],
						['Pixen', 'Cheapest. Looser details.']
					]
						.map(([m, t]) => wide({ key: 'smodel', v: m, title: m, text: t, cost: gens({ Pro: 2, 'Pro Flash': 1, Pixen: 0.5 }[m]) }))
						.join('')}</div>`,
					'cpu'
				)
		},
		pay: () => {
			if (S.phase === 'progress') return { note: ['loader', 'You can leave. States shows it until you review it.'], secondary: 'Back to Customize' };
			const name = S.sname.trim();
			const nameBlock = !name ? 'Name the state first' : name === 'crouch' ? 'Another state is already called crouch' : '';
			if (S.edit) {
				const blocked = nameBlock || (!S.instr.trim() ? 'Describe the change first' : '');
				return { label: 'Generate state', est: gens(stateCost()), blocked, note: blocked ? null : ['clock', 'About 1 min. You review it in States before keeping it.'] };
			}
			return { label: 'Create state', blocked: nameBlock, note: nameBlock ? null : ['circle-check', 'Free. Nothing is sent to PixelLab.'] };
		},
		progress: () => progressPanel({ title: `Generating ${esc(S.sname)}`, sub: 'About 1 min left', steps: ['Send the pose', 'Edit', 'Check'], current: 1 })
	};

	const flow = F[FLOW];
	S.open = flow.first;

	/* ---------- Requested states ---------- */
	if (FLOW === 'character') {
		if (START === 'facet') S.open = 'view';
		if (['ready', 'progress', 'result'].includes(START)) Object.assign(S, { desc: IDEAS.Freckled, name: 'Mira', kind: 'Elf', preset: 'Top-down 4' });
		if (START === 'progress') Object.assign(S, { phase: 'progress', arrived: 2, step: 0 });
		if (START === 'result') Object.assign(S, { phase: 'result' });
	}
	if (FLOW === 'item') {
		if (START === 'facet') S.open = 'slot';
		if (['ready', 'progress'].includes(START)) S.desc = 'A dented iron helm with cheek guards';
		if (START === 'progress') S.phase = 'sent';
	}
	if (FLOW === 'move') {
		if (START === 'facet') Object.assign(S, { open: 'start', src: 'walk', srcFrame: 2 });
		if (START === 'progress') S.phase = 'progress';
	}
	if (FLOW === 'state') {
		if (START === 'facet') Object.assign(S, { open: 'edit', edit: true, instr: 'Sitting cross-legged on the ground' });
		if (START === 'progress') S.phase = 'saved';
	}

	/* ---------- Rendering ---------- */
	let lastOpen = null;
	const busy = () => S.phase !== 'edit';

	function renderTop() {
		document.title = `${flow.title} · Atelier rail`;
		$('#title').textContent = FLOW === 'item' && S.phase === 'sent' ? `${CHAR}` : FLOW === 'state' && S.phase === 'saved' ? CHAR : flow.title;
		$('#facts').textContent = S.phase === 'sent' || S.phase === 'saved' ? '64×64 px frame · 4 directions · 2 moves · 6 items' : flow.facts();
	}

	function renderRail() {
		dock.style.removeProperty('--c-rail');
		rail.hidden = false;
		if (FLOW === 'item' && S.phase === 'sent') {
			/* Back in Customize: the rail is the Wardrobe slot rail again. */
			const groups = [['Equipped', 'person-standing'], ...SLOTS.slice(0, 9).map((s) => [s.label, s.icon, s.svg])];
			rail.setAttribute('aria-label', 'Wardrobe categories');
			rail.removeAttribute('aria-disabled');
			rail.innerHTML = groups
				.map(
					([l, ic, svg]) =>
						`<button type="button" class="bu-action" data-variant="rail" ${l === 'Head' ? 'aria-current="true"' : ''} ${['Head', 'Hair', 'Body', 'Back', 'Main hand'].includes(l) ? 'data-filled' : ''}>${svg || icon(ic)}<span class="bu-rail-label">${l}</span><span class="bu-rail-dot"></span></button>`
				)
				.join('');
			return;
		}
		if (S.phase === 'saved') {
			rail.hidden = true;
			dock.style.setProperty('--c-rail', '0px');
			return;
		}
		rail.setAttribute('aria-label', 'Categories');
		const items = flow.rail();
		if (busy()) rail.setAttribute('aria-disabled', 'true');
		else rail.removeAttribute('aria-disabled');
		rail.innerHTML = items
			.map((r) =>
				r.sep
					? '<span class="c-rail-sep" aria-hidden="true"></span>'
					: `<button type="button" class="bu-action" data-variant="rail" role="tab" id="tab-${r.id}" aria-selected="${!busy() && S.open === r.id}" ${!busy() && S.open === r.id ? 'aria-current="true"' : ''} tabindex="${S.open === r.id ? 0 : -1}" aria-controls="body" data-act="open" data-v="${r.id}" data-k="rail:${r.id}" ${r.changed ? 'data-filled' : ''} ${busy() ? 'aria-disabled="true"' : ''} aria-label="${r.label}: ${esc(r.value)}${r.changed ? ', changed' : ''}">${r.svg || icon(r.icon)}<span class="bu-rail-label">${r.label}</span><span class="c-rail-value">${esc(r.value)}</span><span class="bu-rail-dot"></span></button>`
			)
			.join('');
		body.setAttribute('aria-labelledby', `tab-${S.open}`);
	}

	function renderBody() {
		if (FLOW === 'item' && S.phase === 'sent') {
			body.innerHTML = customizePanel(
				'Wardrobe',
				`<div class="bu-section-head" data-current>${icon('hard-hat')}<h3 class="bu-section-title">Head</h3><span class="bu-section-count">3</span></div><div class="c-grid">` +
					`<button type="button" class="bu-tile" data-variant="empty"><span class="bu-tile-art">${icon('ban')}</span><span class="bu-tile-label">Empty</span></button>` +
					`<button type="button" class="bu-tile" aria-pressed="true"><span class="bu-tile-check">${icon('check')}</span><span class="bu-tile-art"><canvas data-thumb="helmet_steel"></canvas></span><span class="bu-tile-label">Steel helmet</span></button>` +
					`<button type="button" class="bu-tile"><span class="bu-tile-art"><canvas data-thumb="hat_wizard"></canvas></span><span class="bu-tile-label">Wizard hat</span></button>` +
					`<button type="button" class="bu-tile c-making" aria-label="${esc(itemName())}, making, about 3 minutes"><span class="bu-ring spin c-ring-tile" aria-hidden="true"></span><span class="bu-tile-art"></span><span class="bu-tile-label">${esc(itemName())}</span></button>` +
					`</div><div class="bu-section-head" style="margin-top:12px">${icon('scissors')}<h3 class="bu-section-title">Hair</h3><span class="bu-section-count">1</span></div><div class="c-grid"><button type="button" class="bu-tile" data-variant="empty"><span class="bu-tile-art">${icon('ban')}</span><span class="bu-tile-label">Empty</span></button><button type="button" class="bu-tile" aria-pressed="true"><span class="bu-tile-check">${icon('check')}</span><span class="bu-tile-art"><canvas data-thumb="hair_brown"></canvas></span><span class="bu-tile-label">Messy brown hair</span></button></div>`
			);
		} else if (S.phase === 'saved') {
			body.innerHTML = customizePanel(
				'States',
				`<div class="c-grid"><button type="button" class="bu-tile" aria-pressed="true"><span class="bu-tile-check">${icon('check')}</span><span class="bu-tile-art"><canvas data-frame="outfit:${S.smove}:${S.sframe}"></canvas></span><span class="bu-tile-label">${esc(S.sname)}</span></button><button type="button" class="bu-tile" data-variant="add"><span class="bu-tile-art">${icon('plus')}</span><span class="bu-tile-label">New state</span></button></div>`
			);
		} else if (busy()) body.innerHTML = flow.progress();
		else body.innerHTML = flow.panels[S.open]();
		drawPanelArt();
	}

	function drawPanelArt() {
		body.querySelectorAll('canvas[data-shape]').forEach((c) => drawShape(c, c.dataset.shape));
		body.querySelectorAll('canvas[data-man]').forEach((c) => PD.mannequin(c, { body: +c.dataset.man, frame: 136 }));
		body.querySelectorAll('canvas[data-thumb]').forEach((c) => PD.thumb(c, c.dataset.thumb));
		body.querySelectorAll('canvas[data-frame]').forEach((c) => {
			const [kind, a, b] = c.dataset.frame.split(':');
			if (kind === 'ref') drawFrame(c, { items: PD.BARE });
			else if (kind === 'bare') drawFrame(c, { items: PD.BARE, dir: a });
			else drawFrame(c, { items: PD.OUTFIT, move: a, frame: +b });
		});
		body.querySelectorAll('canvas[data-live]').forEach((c) => PD.actor(c, { items: PD.BARE, dir: c.dataset.live }));
	}

	function renderPay() {
		if (S.phase === 'sent' || S.phase === 'saved') {
			pay.hidden = true;
			return;
		}
		pay.hidden = false;
		const p = flow.pay();
		const note = p.blocked
			? `<p class="c-note" data-tone="block" id="pay-note" aria-live="polite">${icon('circle-alert')}${p.blocked}</p>`
			: p.note
				? `<p class="c-note" id="pay-note" aria-live="polite">${icon(p.note[0])}${p.note[1]}</p>`
				: '';
		const primary = p.label
			? `<button type="button" class="bu-btn c-go" data-variant="primary" data-act="go" data-k="go" ${p.blocked ? 'aria-disabled="true"' : ''} aria-describedby="pay-note">${p.label}${p.est ? `<span class="c-est"> · ${p.est}</span>` : ''}${p.primaryIcon ? icon(p.primaryIcon) : ''}</button>`
			: '';
		const secondary = p.secondary
			? `<button type="button" class="bu-btn c-go" ${p.secondaryVariant ? `data-variant="${p.secondaryVariant}"` : ''} data-act="${p.secondary === 'Discard' ? 'discard' : 'leave'}" data-k="secondary">${p.secondary}</button>`
			: '';
		pay.innerHTML = `${note}${primary}${secondary}`;
	}

	function render(opts = {}) {
		const focusK = document.activeElement?.dataset?.k;
		const scroll = body.scrollTop;
		renderTop();
		renderRail();
		if (!opts.keepBody) {
			renderBody();
			body.scrollTop = S.open === lastOpen ? scroll : 0;
		}
		renderPay();
		layoutStage();
		PD.icons();
		if (focusK) {
			const el = document.querySelector(`[data-k="${CSS.escape(focusK)}"]`);
			if (el && el !== document.activeElement) el.focus({ preventScroll: true });
		}
		lastOpen = S.open;
	}

	/* ---------- Stage ---------- */
	const el = (tag, cls, parent = stage) => {
		const n = document.createElement(tag);
		if (cls) n.className = cls;
		parent.append(n);
		return n;
	};
	const two = FLOW !== 'character';
	const figs = {};
	const facingSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	facingSvg.classList.add('c-overlay');
	facingSvg.setAttribute('aria-hidden', 'true');
	stage.append(facingSvg);

	function makeFig(name, ring) {
		const f = el('div', 'c-fig');
		if (ring) el('span', 'pd-ring', f);
		const c = el('canvas', '', f);
		c.classList.add('pd-pixels');
		figs[name] = { el: f, canvas: c, ring: f.querySelector('.pd-ring') };
		return figs[name];
	}
	if (two) {
		makeFig('back', false);
		makeFig('front', true);
	} else {
		makeFig('compare', false);
		figs.compareTag = el('div', 'c-scale-tag');
		makeFig('hero', true);
		figs.live = el('canvas', '', figs.hero.el);
		figs.live.style.position = 'absolute';
		figs.live.style.inset = '0';
		figs.frameBox = el('div', 'c-frame');
		figs.frameBox.innerHTML = '<span></span>';
		const probe = el('span', '', document.body);
		probe.style.color = 'var(--bu-border)';
		PD.actor(figs.hero.canvas, { items: PD.BARE, playing: false, frame: 0, silhouette: getComputedStyle(probe).color });
		probe.remove();
		drawFrame(figs.compare.canvas, { items: PD.OUTFIT });
	}
	const mark = el('div', 'c-mark');
	mark.innerHTML = '<i></i><i></i><i></i><i></i><b></b>';
	const strip = el('div', 'c-strip');
	strip.setAttribute('aria-hidden', 'true');
	const plate = el('div', 'c-plate');

	let liveActor = null;

	function geom() {
		const vw = innerWidth;
		const vh = innerHeight;
		const phone = matchMedia(PHONE).matches;
		const short = matchMedia(SHORT).matches;
		const d = dock.getBoundingClientRect();
		const right = phone ? vw : d.left - 8;
		const bottom = phone ? d.top : vh;
		const top = phone || short ? 56 : 72;
		const plateRoom = phone ? (two ? 108 : 88) : short ? 78 : 150;
		const feet = bottom - plateRoom;
		const avail = Math.max(100, feet - top - 12);
		return { vw, vh, phone, short, width: right, feet, avail };
	}
	const place = (node, x, y, w, h) => Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });

	function layoutStage() {
		const g = geom();
		const showMark = FLOW === 'item' && S.phase === 'edit' && !DEMO;
		mark.hidden = !showMark;
		strip.hidden = true;
		facingSvg.style.display = 'none';
		let plateX;
		let plateY;
		let plateClash = false;
		if (two) {
			const s = Math.max(1, Math.min(Math.floor((g.avail * 0.55) / 45), Math.floor((g.width * 0.4) / 48), 9));
			const size = 64 * s;
			const fx = g.width * (g.phone ? 0.3 : 0.27);
			const bx = g.width * (g.phone ? 0.72 : 0.73);
			const y = g.feet - 63 * s;
			place(figs.front.el, fx - size / 2, y, size, size);
			place(figs.back.el, bx - size / 2, y, size, size);
			const move = FLOW === 'move' ? (S.src === 'standing' ? 'walk' : S.src) : FLOW === 'state' ? S.smove : 'walk';
			const frame = FLOW === 'move' ? (S.src === 'standing' ? 0 : S.srcFrame) : FLOW === 'state' ? S.sframe : 0;
			drawFrame(figs.front.canvas, { move, frame, dir: 'south' });
			drawFrame(figs.back.canvas, { move, frame, dir: 'north' });
			plateX = fx;
			plateY = g.feet + 3 * s + (size * 0.62) / 3.4 * 0.42 + 4;
			if (showMark) {
				const sl = slot();
				const [bx0, by0, bw, bh] = sl.box;
				const host = sl.back ? bx : fx;
				const pad = 4;
				place(mark, host - size / 2 + bx0 * s - pad, y + by0 * s - pad, bw * s + pad * 2, bh * s + pad * 2);
				mark.dataset.side = sl.side || (sl.back ? 'left' : '');
				const col = SWATCHES.find((c) => c[0] === S.color);
				mark.querySelector('b').innerHTML = `${sl.label}${S.looks > 1 ? ` · ${S.looks} designs` : ''}${col ? `<span style="--swatch:${col[1]}"></span>` : ''}`;
			}
			if (FLOW === 'move' && S.open === 'timing' && S.phase === 'edit' && !g.phone && !g.short) {
				strip.hidden = false;
				strip.style.left = `${fx}px`;
				strip.style.top = `${g.feet + 86}px`;
				strip.innerHTML =
					Array.from({ length: S.frames }, (_, i) => `<span>${i === 0 ? '<canvas></canvas>' : ''}</span>`).join('') + (loops() ? icon('repeat') : icon('arrow-right-to-line'));
				drawFrame(strip.querySelector('canvas'), { move, frame });
			}
		} else {
			const cx = g.width / 2;
			const fr = frameOf();
			/* s: screen pixels per character pixel. The default 64 px body sets the camera; bigger bodies pull it back. */
			const base = Math.max(1, Math.floor((g.avail * 0.42) / 64));
			let s = Math.max(1, Math.min(base, Math.floor((g.avail * 0.86) / S.size), Math.floor((g.width * 0.6) / fr)));
			const born = S.phase === 'result' || (S.phase === 'progress' && S.arrived > 0);
			const hero = figs.hero;
			if (born || (S.ref && S.phase === 'edit')) {
				const sa = Math.max(1, Math.min(Math.floor((g.avail * 0.45) / 45), Math.floor((g.width * 0.6) / 64)));
				place(hero.el, cx - 32 * sa, g.feet - 63 * sa, 64 * sa, 64 * sa);
				hero.canvas.style.visibility = 'hidden';
				figs.live.style.visibility = 'visible';
				if (!liveActor) liveActor = PD.actor(figs.live, { items: PD.BARE, playing: false, frame: 0 });
				liveActor.set({ playing: S.phase === 'result' && !matchMedia('(prefers-reduced-motion: reduce)').matches, frame: 0 });
				s = sa;
			} else {
				hero.canvas.style.visibility = 'visible';
				figs.live.style.visibility = 'hidden';
				/* The kit's unborn-subject silhouette, scaled so its 45 px body stands S.size character pixels tall. */
				const k = (S.size / 45) * s;
				const cell = 64 * k;
				place(hero.el, cx - cell / 2, g.feet - 63 * k, cell, cell);
			}
			figs.ringBelow = parseFloat(hero.el.style.top) + parseFloat(hero.el.style.height) - g.feet + (parseFloat(hero.el.style.width) * 0.62) / CAMERAS[S.camera] * 0.42;
			const ratio = CAMERAS[S.camera];
			hero.ring.style.aspectRatio = String(ratio);
			const sizeOpen = S.phase === 'edit' && (S.open === 'size' || S.open === 'adv') && !S.ref;
			figs.compare.el.toggleAttribute('data-hidden', !sizeOpen);
			figs.compareTag.hidden = !sizeOpen;
			figs.frameBox.hidden = !sizeOpen;
			if (sizeOpen) {
				const cw = 64 * s;
				const hx = parseFloat(hero.el.style.left);
				let left = hx - cw * 0.7;
				if (left < 8) left = hx + fr * s - cw * 0.3;
				place(figs.compare.el, left, g.feet - 63 * s, cw, cw);
				figs.compareTag.style.left = `${left + cw / 2}px`;
				figs.compareTag.style.top = `${g.feet + 6}px`;
				figs.compareTag.innerHTML = `${CHAR}<br>45 px tall`;
				place(figs.frameBox, cx - (fr * s) / 2, g.feet + 4 * s - fr * s, fr * s, fr * s);
				figs.frameBox.querySelector('span').textContent = `${fr} px frame`;
			}
			let below = figs.ringBelow + 4;
			if (S.phase === 'edit' && (S.open === 'view' || S.open === 'adv')) {
				const rx = Math.min(g.width * 0.4, (parseFloat(hero.el.style.width) * 0.62) / 2 + 56);
				drawFacings(cx, g.feet, rx, ratio);
				below = Math.max(below, Math.max(rx / ratio, 10) + 22);
			}
			plateX = cx;
			plateY = g.feet + Math.max(g.phone ? 4 : 14, below);
			/* On a phone the facings ring needs the room the nameplate uses; the name returns when the panel changes. */
			plateClash = g.phone && plateY + 44 > g.feet + 84;
		}
		plate.style.left = `${plateX}px`;
		plate.style.top = `${plateY}px`;
		plate.style.visibility = plateClash ? 'hidden' : '';
		renderPlate();
		if (!toast.hidden) {
			toast.style.left = `${g.width / 2}px`;
		}
	}

	function drawFacings(cx, feet, rx, ratio) {
		const ry = Math.max(rx / ratio, 10);
		const W = rx * 2 + 80;
		const H = ry * 2 + 60;
		facingSvg.style.display = 'block';
		place(facingSvg, cx - W / 2, feet - H / 2, W, H);
		facingSvg.setAttribute('viewBox', `${-W / 2} ${-H / 2} ${W} ${H}`);
		const f = facings();
		facingSvg.innerHTML =
			`<ellipse cx="0" cy="0" rx="${rx}" ry="${ry}" fill="none" stroke="var(--bu-border)" stroke-dasharray="3 5"/>` +
			DIRS.map((d) => {
				const a = (ANGLE[d] * Math.PI) / 180;
				const x = rx * Math.cos(a);
				const y = ry * Math.sin(a);
				const k = f[d];
				const rot = (Math.atan2(Math.sin(a) * (ry / rx) * 1.6, Math.cos(a)) * 180) / Math.PI;
				const tri = `<path d="M9 0 L-5 -7 L-5 7 Z" transform="translate(${x} ${y}) rotate(${rot})" ${k === 'd' ? 'fill="var(--bu-accent)"' : 'fill="none" stroke="var(--bu-accent)" stroke-width="1.5" stroke-dasharray="2.5 2"'}/>`;
				const lx = (rx + 22) * Math.cos(a);
				const ly = (ry + 16) * Math.sin(a) + 4;
				if (!k) return `<circle cx="${x}" cy="${y}" r="2" fill="var(--bu-muted)" opacity=".6"/>`;
				return tri + `<text x="${lx}" y="${ly}" text-anchor="middle" class="${k === 'm' ? 'muted' : ''}">${d}</text>`;
			}).join('');
	}

	function renderPlate() {
		const sub = (t) => (t ? `<small>${t}</small>` : '');
		let html = '';
		if (FLOW === 'character') {
			const named = S.name.trim();
			html =
				S.phase === 'edit'
					? `<input id="name" value="${esc(S.name)}" placeholder="Character" maxlength="40" aria-label="Name (optional)" data-input="name" data-k="input:name" autocomplete="off" spellcheck="false"/>${sub(named ? '' : 'Name it now or later, for free')}`
					: `<div class="c-plate-name">${esc(named || 'Character')}</div>${sub(S.phase === 'progress' ? 'Being drawn' : '')}`;
		} else if (FLOW === 'item') {
			if (S.phase === 'sent') html = '';
			else
				html = `<input id="name" value="${esc(S.iname)}" placeholder="${esc(itemName())}" maxlength="40" aria-label="Item name" data-input="iname" data-k="input:iname" autocomplete="off" spellcheck="false"/>${sub(`for ${CHAR} · ${slot().label}`)}`;
		} else if (FLOW === 'move') {
			html = `<div class="c-plate-name">${S.tpl === 'describe' ? 'Custom move' : esc(tpl().label)}</div>${sub(`for ${CHAR} · ${loops() ? 'Loops' : 'Plays once'} · ${S.frames} frames`)}`;
		} else {
			html =
				S.phase === 'saved'
					? ''
					: `<input id="name" value="${esc(S.sname)}" placeholder="State name" maxlength="40" aria-label="State name" data-input="sname" data-k="input:sname" autocomplete="off" spellcheck="false" ${!S.sname.trim() || S.sname.trim() === 'crouch' ? 'aria-invalid="true"' : ''}/>${sub(`for ${CHAR} · ${MOVE_LABEL[S.smove]}, frame ${S.sframe + 1}`)}`;
		}
		const active = document.activeElement;
		if (active && plate.contains(active) && active.tagName === 'INPUT') {
			/* Keep typing smooth: only refresh the caption and placeholder. */
			const small = plate.querySelector('small');
			const tmp = document.createElement('div');
			tmp.innerHTML = html;
			const nextSmall = tmp.querySelector('small');
			if (small && nextSmall) small.textContent = nextSmall.textContent;
			else if (small && !nextSmall) small.remove();
			else if (!small && nextSmall) plate.append(nextSmall);
			active.placeholder = tmp.querySelector('input')?.placeholder ?? active.placeholder;
			active.toggleAttribute('aria-invalid', tmp.querySelector('input')?.hasAttribute('aria-invalid'));
			return;
		}
		plate.innerHTML = html;
		plate.hidden = !html;
	}

	function showToast(tone, ic, text) {
		toast.hidden = false;
		toast.innerHTML = `<div class="bu-toast" role="status" ${tone ? `data-tone="${tone}"` : ''}>${icon(ic)}<div class="bu-notice-content">${text}</div></div>`;
		PD.icons();
		layoutStage();
	}

	/* ---------- Interaction ---------- */
	function setValue(key, raw, type) {
		let v = raw;
		if (type === 'num') v = Number(raw);
		if (type === 'null') v = raw === '' ? null : raw;
		if (type === 'bool') v = raw === 'true';
		if (key === 'loop') {
			S.loop = v === !!tpl().loop ? null : v;
			return;
		}
		S[key] = v;
		if (key === 'preset') {
			S.facings = null;
			if (v === 'Side-scroller 2') S.camera = 'Side';
			else if (S.camera === 'Side') S.camera = 'Low top-down';
		}
		if (key === 'camera' && v === 'Side' && S.preset !== 'Side-scroller 2') {
			S.preset = 'Side-scroller 2';
			S.facings = null;
		}
		if (key === 'camera' && v !== 'Side' && S.preset === 'Side-scroller 2') S.preset = 'Top-down 8';
		if (key === 'tpl') S.loop = null;
		if (key === 'src') S.srcFrame = v === 'standing' ? 0 : 2;
		if (key === 'smove') {
			S.sframe = Math.min(S.sframe, PD.MOVES[v] - 1);
			if (!S.snameEdited) S.sname = `${v}-pose`;
		}
	}

	let timer = null;
	function go() {
		if (FLOW === 'character') {
			if (S.phase === 'result') {
				showToast('success', 'circle-check', `${esc(S.name.trim() || 'Character')} is ready. Opening Customize.`);
				return;
			}
			if (!S.name.trim()) S.name = '';
			Object.assign(S, { phase: 'progress', arrived: 0, step: 0 });
			render();
			$('[data-k="secondary"]')?.focus();
			clearInterval(timer);
			timer = setInterval(() => {
				if (S.arrived < drawnList().length) S.arrived++;
				else if (S.step === 0) S.step = 1;
				else {
					clearInterval(timer);
					S.phase = 'result';
				}
				render();
			}, 1100);
			return;
		}
		if (FLOW === 'item') {
			S.phase = 'sent';
			render();
			showToast('', 'loader', `Making ${esc(itemName())}. About ${2 + S.looks} min. You can keep working.`);
			return;
		}
		if (FLOW === 'move') {
			S.phase = 'progress';
			render();
			$('[data-k="secondary"]')?.focus();
			return;
		}
		if (FLOW === 'state') {
			S.phase = S.edit ? 'progress' : 'saved';
			render();
			if (S.phase === 'saved') showToast('success', 'circle-check', `Saved ${esc(S.sname)}. Nothing was sent to PixelLab.`);
		}
	}

	function act(name, b) {
		const v = b.dataset.v;
		switch (name) {
			case 'open':
				if (busy()) return;
				S.open = v;
				break;
			case 'set':
				setValue(b.dataset.key, v, b.dataset.type);
				break;
			case 'idea':
				S.desc = FLOW === 'character' ? IDEAS[v] : `${v.replace(/^./, (c) => c.toUpperCase())}`;
				break;
			case 'surprise': {
				const pool = Object.values(IDEAS).filter((t) => t !== S.desc);
				S.desc = pool[Math.floor(Math.random() * pool.length)];
				break;
			}
			case 'pose':
				S.instr = { Sitting: 'Sitting cross-legged on the ground', Kneeling: 'Kneeling on one knee, head bowed', Riding: 'Seated as if riding a horse, hands forward', Sleeping: 'Lying on the side, asleep' }[v];
				break;
			case 'ref':
				S.ref = v === '1';
				break;
			case 'step':
				S.size = Math.max(16, Math.min(256, S.size + Number(v)));
				break;
			case 'facing': {
				const f = { ...facings() };
				const opp = { E: 'W', W: 'E', NE: 'NW', NW: 'NE', SE: 'SW', SW: 'SE' }[v];
				f[v] = !f[v] ? 'd' : f[v] === 'd' && opp && f[opp] === 'd' ? 'm' : undefined;
				if (!f[v]) delete f[v];
				S.facings = f;
				break;
			}
			case 'copySetup':
				Object.assign(S, { preset: 'Top-down 4', camera: 'Low top-down', size: 64, model: 'V3', facings: null });
				break;
			case 'go':
				if (b.getAttribute('aria-disabled') === 'true') {
					const target = FLOW === 'state' && !S.sname.trim() ? $('#name') : $('[data-input="desc"],[data-input="mdesc"],[data-input="instr"]');
					target?.focus();
					return;
				}
				go();
				return;
			case 'discard':
				clearInterval(timer);
				Object.assign(S, { phase: 'edit', arrived: 0, step: 0, desc: '', name: '' });
				liveActor = null;
				figs.live?.getContext('2d').clearRect(0, 0, 64, 64);
				break;
			case 'leave':
				showToast('', 'info', 'Mockup: this returns to the previous screen. The work keeps running.');
				return;
			default:
				return;
		}
		render();
	}

	document.addEventListener('click', (e) => {
		const b = e.target.closest('[data-act]');
		if (b && (dock.contains(b) || stage.contains(b))) act(b.dataset.act, b);
		const cell = e.target.closest('.c-scrub span');
		if (cell) {
			const sc = cell.closest('.c-scrub');
			S[sc.dataset.scrub] = +cell.dataset.i;
			render();
			$(`[data-k="scrub:${sc.dataset.scrub}"]`)?.focus();
		}
	});
	document.addEventListener('input', (e) => {
		const key = e.target.dataset?.input;
		if (!key) return;
		if (key === 'perDir') S.perDir = e.target.checked;
		else if (key === 'size') {
			const n = Number(e.target.value);
			if (n >= 16 && n <= 256) S.size = n;
		} else if (key === 'frame') {
			const n = Number(e.target.value);
			if (n >= 32 && n <= 256) S.frame = n;
		} else S[key] = e.target.value;
		if (key === 'sname') S.snameEdited = true;
		const count = body.querySelector(`[data-count="${key}"]`);
		if (count) count.textContent = S[key].length ? `${S[key].length} / ${Number(count.dataset.max).toLocaleString('en-US')}` : '';
		render({ keepBody: true });
	});
	rail.addEventListener('keydown', (e) => {
		const keys = ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'];
		if (!keys.includes(e.key) || busy()) return;
		const tabs = [...rail.querySelectorAll('[role="tab"]')];
		const i = tabs.indexOf(document.activeElement);
		if (i < 0) return;
		e.preventDefault();
		const n = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (['ArrowDown', 'ArrowRight'].includes(e.key) ? 1 : -1) + tabs.length) % tabs.length;
		S.open = tabs[n].dataset.v;
		render();
		$(`[data-k="rail:${S.open}"]`)?.focus();
	});
	body.addEventListener('keydown', (e) => {
		const sc = e.target.closest?.('.c-scrub');
		if (!sc) return;
		const max = +sc.dataset.max;
		const key = sc.dataset.scrub;
		const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
		if (step === undefined && e.key !== 'Home' && e.key !== 'End') return;
		e.preventDefault();
		S[key] = e.key === 'Home' ? 0 : e.key === 'End' ? max - 1 : Math.max(0, Math.min(max - 1, S[key] + step));
		render();
	});
	stage.append(plate);
	addEventListener('resize', () => layoutStage());

	PD.mockbar(FLOWS, FLOW);
	render();
	if (FLOW === 'item' && S.phase === 'sent') showToast('', 'loader', `Making ${esc(itemName())}. About 3 min. You can keep working.`);
	if (FLOW === 'state' && S.phase === 'saved') showToast('success', 'circle-check', `Saved ${esc(S.sname)}. Nothing was sent to PixelLab.`);
	if (!P.get('state') && !matchMedia(PHONE).matches) $('[data-input="desc"]')?.focus();
	/* Images arrive after first paint; redraw the stage once they have. */
	addEventListener('load', () => layoutStage());
})();
