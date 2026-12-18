/* Final creation stage. Design evidence only, never shipped.
   One shell for four flows: a stage whose hero never moves while choosing, a nameplate under its feet, and a panel
   (bottom sheet on phones) with at most four tabs and a pinned action footer. Each flow is a small config. */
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
	const CHAR = 'Adventurer';
	const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
	const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

	const stage = $('#stage');
	const panel = $('#panel');
	const tabsEl = $('#tabs');
	const content = $('#content');
	const foot = $('#foot');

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
		document.body.append(probe);
		const out = getComputedStyle(probe).color;
		probe.remove();
		return out;
	};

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
		for (const [x, y, w, h] of SHAPES[kind]) ctx.fillRect(Math.round(x * u), Math.round(y * u), Math.round(w * u), Math.round(h * u));
	}
	/* The unborn subject: the Size guide mannequin. A "64 px" character has a 45 px body in its frame, like the demo,
	   so every body size is drawn at true scale next to the Adventurer. */
	const BODY = (size) => Math.round((size * 45) / 64);
	function drawMannequin(canvas, size, color) {
		/* The base body's outline resampled to the chosen size, filled flat: honest, and shaped like a person. */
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
	const CAMERAS = ['Low top-down', 'High top-down', 'Side'];
	const CAMERA_ANGLE = { 'Low top-down': 32, 'High top-down': 62, Side: 0 };
	const CHAR_MODELS = [
		['V3', 2, 'Best for most'],
		['Pro', 6, 'Most detail'],
		['Pro Flash', 3, 'Faster Pro'],
		['Standard', 1, 'Simpler shading']
	];
	const IDEAS = {
		Friendly: 'A friendly young baker with rosy cheeks and a flour-dusted apron',
		Freckled: 'A freckled elf with a kind face and a green hooded cloak',
		Scarred: 'A scarred mercenary with a broken nose and short dark hair'
	};
	const SURPRISE = [
		'A sleepy cat-eared archer with messy silver hair',
		'An elderly dwarf smith with a braided white beard',
		'A cheerful orc cook with a patched leather apron',
		'A hooded wanderer with softly glowing eyes',
		'A determined squire with a tight braid and a dented breastplate'
	];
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
	/* Slot boxes in 64 px cell coordinates on the front (south) figure; the back figure mirrors them. */
	const SLOTS = [
		{ id: 'head', label: 'Head', icon: 'hard-hat', box: [23, 11, 20, 19], ideas: ['Iron helm', 'Wizard hat', 'Flower crown'], ph: 'A dented iron helm with cheek guards', worn: 'Steel helmet' },
		{ id: 'hair', label: 'Hair', icon: 'scissors', box: [22, 11, 22, 14], ideas: ['Long braid', 'Messy bun', 'Short spikes'], ph: 'A long red braid over one shoulder', worn: 'Messy brown hair' },
		{ id: 'face', label: 'Face', icon: 'glasses', box: [26, 20, 14, 9], ideas: ['Round glasses', 'Eye patch', 'Cloth mask'], ph: 'Small round glasses with gold rims' },
		{ id: 'body', label: 'Body', icon: 'shirt', box: [23, 30, 20, 15], ideas: ['Leather vest', 'Chain mail', 'Wool tunic'], ph: 'A quilted leather vest with brass buckles', worn: 'Leather vest' },
		{ id: 'hands', label: 'Hands', icon: 'hand', box: [19, 41, 28, 10], ideas: ['Leather gloves', 'Iron gauntlets', 'Arm wraps'], ph: 'Fingerless leather gloves' },
		{ id: 'legs', label: 'Legs', svg: LEGS_ICON, box: [25, 45, 16, 12], ideas: ['Linen trousers', 'Plate greaves', 'Kilt'], ph: 'Patched linen trousers' },
		{ id: 'feet', label: 'Feet', icon: 'footprints', box: [24, 56, 18, 8], ideas: ['Leather boots', 'Sandals', 'Iron sabatons'], ph: 'Tall brown leather boots' },
		{ id: 'back', label: 'Back', icon: 'backpack', box: [19, 28, 29, 30], ideas: ['Red cape', 'Quiver', 'Backpack'], ph: 'A tattered blue cape', worn: 'Red cape' },
		{ id: 'main', label: 'Main hand', icon: 'sword', box: [9, 44, 19, 20], ideas: ['Longsword', 'Oak staff', 'Hand axe'], ph: 'A short oak staff with a crystal tip', worn: 'Steel longsword' },
		{ id: 'off', label: 'Off hand', icon: 'shield', box: [37, 41, 10, 10], ideas: ['Round shield', 'Lantern', 'Spell book'], ph: 'A round wooden shield with an iron rim' },
		{ id: 'belt', label: 'Belt', icon: 'git-commit-horizontal', box: [23, 42, 20, 6], ideas: ['Leather belt', 'Coin pouch', 'Rope sash'], ph: 'A worn leather belt with a brass buckle', custom: true }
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
	const ITEM_MODELS = [
		['Automatic', 3, 'Picks per slot'],
		['Pro Flash', 2, 'Faster'],
		['Pro', 4, 'Most detail']
	];
	const TEMPLATES = [
		{ id: 'idle', label: 'Idle', icon: 'person-standing', loop: true, frames: 8, text: 'Breathing gently in place, weight shifting slightly.' },
		{ id: 'run', label: 'Run', icon: 'footprints', loop: true, frames: 8, text: 'Running forward with long strides and pumping arms.' },
		{ id: 'jump', label: 'Jump', icon: 'move-up', loop: false, frames: 8, text: 'Crouching, then jumping straight up and landing.' },
		{ id: 'slash', label: 'Slash', icon: 'sword', loop: false, frames: 6, text: 'A fast overhead slash with the main hand.' },
		{ id: 'hurt', label: 'Hurt', icon: 'heart-crack', loop: false, frames: 4, text: 'Flinching back from a hit to the chest.' },
		{ id: 'death', label: 'Death', icon: 'skull', loop: false, frames: 8, text: 'Staggering and falling backward to the ground.' },
		{ id: 'cast', label: 'Cast', icon: 'wand-sparkles', loop: false, frames: 8, text: 'Raising both hands and releasing a spell.' },
		{ id: 'describe', label: 'Describe', icon: 'pen-line', loop: false, frames: 8, text: '' }
	];
	const MORE_TEMPLATES = ['Crouch', 'Climb', 'Kick', 'Shoot bow', 'Block', 'Roll', 'Wave', 'Push', 'Sneak', 'Dodge', 'Throw', 'Pick up'];
	const MOVE_MODELS = [
		['Skeleton V3', 4, 'Follows the rig'],
		['V3', 6, 'Freer motion'],
		['Pixminimax', 5, 'Longer clips']
	];
	const STATE_MODELS = [
		['Pro', 2, 'Default'],
		['Pro Flash', 1, 'Faster'],
		['Pixen', 1, 'No reference']
	];
	const SOURCES = [
		{ id: 'standing', label: 'Standing', move: 'walk', frames: 1 },
		{ id: 'walk', label: 'Walk', move: 'walk', frames: 8 },
		{ id: 'cross-punch', label: 'Cross punch', move: 'cross-punch', frames: 6 }
	];
	const POSE_IDEAS = {
		'Arms crossed': 'Arms crossed over the chest, weight on one leg',
		'Hands on hips': 'Both hands on the hips, chin raised',
		Crouch: 'Crouching low, one hand touching the ground',
		Sit: 'Sitting cross-legged on the ground',
		Kneel: 'Kneeling on one knee, head bowed',
		Wave: 'Waving with the free hand raised high',
		Riding: 'Seated as if riding a horse, hands forward'
	};
	const MOVE_LABEL = { standing: 'Standing', walk: 'Walk', 'cross-punch': 'Cross punch' };

	/* ---------- State ---------- */
	const S = {
		phase: 'edit',
		tab: 0,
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
		sizeCustom: false,
		ref: false,
		frameAuto: true,
		frame: 80,
		model: 'V3',
		outline: 'Default',
		detail: 'Default',
		angle: 'Profile',
		seed: '',
		facings: null,
		promptOpen: false,
		// item
		idesc: '',
		slot: 'head',
		looks: 1,
		color: null,
		method: 'Direct edit',
		imodel: 'Automatic',
		iname: '',
		// move
		tpl: 'idle',
		mdesc: '',
		src: 'standing',
		srcFrame: 0,
		loop: null,
		frames: null,
		mmodel: 'Skeleton V3',
		endFrame: false,
		moreTpl: false,
		// state
		smove: 'walk',
		sframe: 3,
		sname: '',
		edit: false,
		instr: '',
		smodel: 'Pro'
	};

	const autoFrame = (b) => Math.min(256, 16 * Math.ceil((b + 2 * Math.min(16, Math.max(8, Math.ceil(b / 8)))) / 16));
	const frameOf = () => (S.frameAuto ? autoFrame(S.size) : S.frame);
	const facings = () => S.facings || PRESETS[S.preset];
	const chosenDirs = () => DIRS.filter((d) => facings()[d]);
	const gens = (n) => `~${n} gen${n === 1 ? '' : 's'}`;
	const slot = () => SLOTS.find((s) => s.id === S.slot);
	const tpl = () => TEMPLATES.find((t) => t.id === S.tpl);
	const loops = () => (S.loop === null ? tpl().loop : S.loop);
	const frames = () => S.frames ?? tpl().frames;
	const charCost = () => CHAR_MODELS.find((m) => m[0] === S.model)[1] + (S.preset === 'Unique 8' ? 1 : 0);
	const itemCost = () => ITEM_MODELS.find((m) => m[0] === S.imodel)[1] + (S.looks - 1);
	const moveCost = () => Math.max(1, Math.round((MOVE_MODELS.find((m) => m[0] === S.mmodel)[1] * frames()) / 8));
	const stateCost = () => STATE_MODELS.find((m) => m[0] === S.smodel)[1];
	const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
	/* A short name from a description: drop the article, stop at "with", keep three words. */
	const derive = (text) =>
		cap(
			text
				.trim()
				.replace(/^(an?|the)\s+/i, '')
				.split(/,|\.|\swith\s|\sand\s|\swearing\s/i)[0]
				.split(/\s+/)
				.filter(Boolean)
				.slice(0, 3)
				.join(' ')
		);
	const itemName = () => S.iname.trim() || derive(S.idesc) || `${slot().label} item`;
	const charName = () => S.name.trim() || derive(S.desc) || 'Character';
	const stateName = () => S.sname.trim() || `${MOVE_LABEL[S.smove]} pose`;
	const moveName = () => (S.tpl === 'describe' ? derive(S.mdesc) || 'Custom move' : tpl().label);
	const traits = () => [S.kind, S.build, S.prop, S.skin && `${S.skin} skin`].filter(Boolean);
	const dirCount = () => chosenDirs().length;
	const prompt = () =>
		[
			S.desc.trim() || '(no description)',
			S.kind && `Kind: ${S.kind}.`,
			S.build && `Build: ${S.build}.`,
			S.prop && `Proportions: ${S.prop}.`,
			S.skin && `Skin: ${S.skin}.`,
			S.clothing === 'Underwear' ? 'Wearing plain underwear only.' : 'Nothing worn.',
			`View: ${S.camera.toLowerCase()}, ${S.preset.toLowerCase()}.`
		]
			.filter(Boolean)
			.join(' ');

	/* ---------- Markup helpers ---------- */
	const icon = (name) => `<i data-lucide="${name}" aria-hidden="true"></i>`;
	const valueHead = (title, value) => `<div class="f-vhead"><h2>${title}</h2><p>${esc(value)}</p></div>`;
	const rowHead = (title, value = '') => `<div class="f-rhead"><h3>${title}</h3>${value !== '' ? `<span>${esc(value)}</span>` : ''}</div>`;
	const group = (label, inner, cls = 'f-grid') => `<div class="${cls}" role="radiogroup" aria-label="${esc(label)}" data-roving>${inner}</div>`;
	const pressed = (key, v) => String(S[key] ?? '') === String(v ?? '');
	/* A radio tile: one roving stop per group. */
	const tile = ({ key, v, label, art = '', sub = '', type = '', empty = false, aria = '', cls = '' }) => {
		const on = pressed(key, v);
		return `<button type="button" role="radio" class="bu-tile ${cls}" ${empty && !on ? 'data-variant="empty"' : ''} data-act="set" data-key="${key}" data-v="${esc(v ?? '')}" ${type ? `data-type="${type}"` : ''} aria-checked="${on}" aria-pressed="${on}" data-k="${key}:${esc(v ?? '')}" ${aria ? `aria-label="${esc(aria)}"` : ''}>${on ? `<span class="bu-tile-check">${icon('check')}</span>` : ''}${art ? `<span class="bu-tile-art">${art}</span>` : ''}<span class="bu-tile-label">${label}</span>${sub ? `<span class="f-tile-sub">${sub}</span>` : ''}</button>`;
	};
	const notSet = (key, art) => tile({ key, v: '', type: 'null', label: 'Not set', empty: true, art: art ? icon('ban') : '' });
	const priced = (key, list) =>
		group(
			'AI model',
			list
				.map(([m, c, t]) => {
					const on = pressed(key, m);
					return `<button type="button" role="radio" class="bu-tile f-priced" data-act="set" data-key="${key}" data-v="${m}" aria-checked="${on}" aria-pressed="${on}" data-k="${key}:${m}">${on ? `<span class="bu-tile-check">${icon('check')}</span>` : ''}<span class="f-priced-name">${m}</span><span class="f-priced-cost">${gens(c + (key === 'model' && S.preset === 'Unique 8' ? 1 : 0))}</span><span class="f-tile-sub">${t}</span></button>`;
				})
				.join(''),
			list.length === 4 ? 'f-grid f-2 f-pricedgrid' : 'f-grid f-3 f-pricedgrid'
		);
	const segment = (key, options, label) =>
		`<div class="bu-segmented f-seg" role="radiogroup" aria-label="${esc(label)}">${options
			.map(
				(o) =>
					`<label class="bu-segment"><input type="radio" name="seg-${key}" value="${esc(o)}" data-seg="${key}" data-k="seg:${key}:${esc(o)}" ${pressed(key, o) ? 'checked' : ''}/><span class="bu-segment-face">${icon('check')}${o}</span></label>`
			)
			.join('')}</div>`;
	const notice = (ic, text) => `<div class="bu-notice f-notice" data-size="compact" data-tone="neutral">${icon(ic)}<div class="bu-notice-content">${text}</div></div>`;
	const rowLink = (act, ic, label, sub = '', expanded) =>
		`<button type="button" class="bu-action f-rowlink" data-act="${act}" data-k="row:${act}" ${expanded !== undefined ? `aria-expanded="${expanded}"` : ''}>${icon(ic)}<span><strong>${label}</strong>${sub ? `<small>${sub}</small>` : ''}</span>${icon(expanded === undefined ? 'chevron-right' : expanded ? 'chevron-up' : 'chevron-down')}</button>`;
	const stepper = (key, value, { min, max, step, unit, label }) =>
		`<div class="f-stepper"><button type="button" class="bu-btn" data-icon data-act="step" data-key="${key}" data-v="${-step}" data-min="${min}" data-max="${max}" aria-label="Less" data-k="step:${key}:-">${icon('minus')}</button><input class="bu-input" type="number" inputmode="numeric" min="${min}" max="${max}" step="${step}" value="${value}" data-input="${key}" data-k="input:${key}" aria-label="${esc(label)}"/><span>${unit}</span><button type="button" class="bu-btn" data-icon data-act="step" data-key="${key}" data-v="${step}" data-min="${min}" data-max="${max}" aria-label="More" data-k="step:${key}:+">${icon('plus')}</button></div>`;
	const describe = (key, max, placeholder, label, { tools = true } = {}) => {
		const has = S[key].trim().length > 0;
		return `<div class="f-field"><textarea id="f-${key}" class="f-desc" rows="4" data-input="${key}" data-k="input:${key}" maxlength="${max}" placeholder="${esc(placeholder)}" aria-label="${esc(label)}">${esc(S[key])}</textarea><div class="f-field-foot"><span class="f-count" data-count="${key}">${has ? `${S[key].length} / ${max.toLocaleString('en-US')}` : ''}</span>${tools && has ? `<button type="button" class="bu-action f-mini" data-act="enhance" data-k="enhance" title="Rewrite with PixelLab, about 0.05 gens">${icon('sparkles')}Enhance <small>~0.05 gens</small></button><button type="button" class="bu-action f-mini" data-act="copy" data-k="copy">${icon('copy')}Copy</button>` : ''}</div></div>`;
	};
	const chips = (list, act, extra = '') =>
		`<div class="f-chips" role="toolbar" aria-label="Ideas" data-roving>${list.map((i) => `<button type="button" class="bu-action f-chip" data-variant="outline" data-act="${act}" data-v="${esc(i)}" data-k="${act}:${esc(i)}">${esc(i)}</button>`).join('')}${extra}</div>`;
	const refRow = (sub) =>
		S.ref
			? `<div class="f-refrow"><canvas data-frame="bare:south" aria-hidden="true"></canvas><span><strong>Reference added</strong><small>front.png · 64 × 64 px</small></span><button type="button" class="bu-action f-mini" data-act="ref" data-v="0" data-k="ref:0">${icon('x')}Remove</button></div>`
			: rowLink('ref', 'image-plus', 'Add reference image', sub);

	function dirSvg(map) {
		const pts = DIRS.map((d) => {
			const a = (ANGLE[d] * Math.PI) / 180;
			const x = 32 + 24 * Math.cos(a);
			const y = 24 + 13 * Math.sin(a);
			const k = map[d];
			if (k === 'd') return `<circle cx="${x}" cy="${y}" r="3.2" fill="currentColor"/>`;
			if (k === 'm') return `<circle cx="${x}" cy="${y}" r="2.6" fill="none" stroke="currentColor" stroke-width="1.4"/>`;
			return `<circle cx="${x}" cy="${y}" r="1.2" fill="currentColor" opacity=".35"/>`;
		}).join('');
		return `<svg class="f-diagram" viewBox="0 0 64 44" aria-hidden="true"><ellipse cx="32" cy="24" rx="24" ry="13" fill="none" stroke="currentColor" stroke-opacity=".3"/><rect x="29.5" y="12" width="5" height="12" rx="2" fill="currentColor" opacity=".55"/>${pts}</svg>`;
	}
	function camSvg(cam) {
		const a = (CAMERA_ANGLE[cam] * Math.PI) / 180;
		const ex = 32 - 25 * Math.cos(a);
		const ey = 30 - 26 * Math.sin(a);
		return `<svg class="f-diagram" viewBox="0 0 64 44" aria-hidden="true"><line x1="4" y1="40" x2="60" y2="40" stroke="currentColor" stroke-opacity=".35"/><circle cx="32" cy="19" r="4" fill="currentColor" opacity=".55"/><rect x="28" y="24" width="8" height="16" rx="2" fill="currentColor" opacity=".55"/><line x1="${ex}" y1="${ey}" x2="32" y2="30" stroke="currentColor" stroke-dasharray="2 2"/><circle cx="${ex}" cy="${ey}" r="3.4" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
	}
	const looksSvg = (n) =>
		`<svg class="f-diagram" viewBox="0 0 64 44" aria-hidden="true">${Array.from({ length: n }, (_, i) => `<rect x="${32 - n * 7.5 + i * 15 + 1.5}" y="14" width="12" height="16" rx="2.5" fill="none" stroke="currentColor" stroke-dasharray="${i ? '2 2' : '0'}"/>`).join('')}</svg>`;
	const drawnMirrored = (map) => {
		const d = Object.values(map).filter((v) => v === 'd').length;
		const m = Object.values(map).filter((v) => v === 'm').length;
		return m ? `${d} drawn, ${m} mirrored` : `${d} drawn`;
	};

	/* Progress panel shared by every flow. */
	function progress({ steps, current, slots }) {
		return `<div class="f-progress"><ol class="bu-steps f-steps">${steps
			.map((s, i) =>
				i < current
					? `<li data-done>${icon('circle-check')}${s}</li>`
					: i === current
						? `<li aria-current="step"><span class="bu-ring spin" aria-hidden="true"></span>${s}</li>`
						: `<li><span class="f-pending" aria-hidden="true"></span>${s}</li>`
			)
			.join('')}</ol>${slots}</div>`;
	}
	const slotGrid = (dirs, filled, kind) =>
		`<div class="f-slots" role="list" aria-label="Directions">${dirs
			.map((d, i) => {
				const has = i < filled;
				return `<div role="listitem" class="f-slot" ${has ? 'data-in' : ''} aria-label="${DIR_NAME[d]}: ${has ? 'drawn' : 'waiting'}">${has ? `<canvas data-frame="${kind}:${ART_DIR[d]}"></canvas>` : ''}<small>${d}</small></div>`;
			})
			.join('')}</div>`;

	/* ---------- Flows ---------- */
	const F = {};

	F.character = {
		title: 'New character',
		owner: '',
		tabs: () => [
			{ id: 'describe', label: 'Describe' },
			{ id: 'body', label: 'Body', changed: traits().length > 0 || S.clothing !== 'Underwear' },
			{ id: 'view', label: 'Game view', changed: S.preset !== 'Top-down 8' || S.camera !== 'Low top-down' || S.size !== 64 },
			{ id: 'adv', label: 'Advanced', changed: S.model !== 'V3' || !S.frameAuto || !!S.seed || S.outline !== 'Default' || S.detail !== 'Default' || !!S.facings }
		],
		panels: {
			describe: () =>
				describe('desc', 2000, 'A freckled elf with a kind face', 'Describe your character') +
				chips(
					Object.keys(IDEAS),
					'idea',
					`<button type="button" class="bu-action f-chip" data-variant="outline" data-act="surprise" data-k="surprise">${icon('dices')}Surprise me</button>`
				) +
				refRow('Or drop or paste one anywhere'),
			body: () =>
				valueHead('Body', traits().length ? traits().join(' · ') : 'Not set') +
				`<div class="f-row">${rowHead('Kind', S.kind || 'Not set')}${group('Kind', notSet('kind') + TRAITS.kind.map((k) => tile({ key: 'kind', v: k, label: k })).join(''), 'f-grid f-3 f-text')}</div>` +
				`<div class="f-row">${rowHead('Build', S.build || 'Not set')}${group('Build', notSet('build', true) + TRAITS.build.map((k) => tile({ key: 'build', v: k, label: k, art: `<canvas data-shape="${k.toLowerCase()}"></canvas>` })).join(''), 'f-grid f-3 f-art f-short')}</div>` +
				`<div class="f-row">${rowHead('Proportions', S.prop || 'Not set')}${group('Proportions', notSet('prop', true) + TRAITS.prop.map((k) => tile({ key: 'prop', v: k, label: k, art: `<canvas data-shape="${k.toLowerCase()}"></canvas>` })).join(''), 'f-grid f-3 f-art f-short')}</div>` +
				`<div class="f-row">${rowHead('Skin', S.skin || 'Not set')}<div class="f-swatches" role="radiogroup" aria-label="Skin" data-roving><button type="button" role="radio" class="bu-swatch f-none" data-act="set" data-key="skin" data-v="" data-type="null" aria-checked="${!S.skin}" aria-pressed="${!S.skin}" aria-label="Not set" data-k="skin:"><span>${icon('ban')}</span></button>${TRAITS.skin
					.map(
						([n, c]) =>
							`<button type="button" role="radio" class="bu-swatch" style="--swatch:${c}" data-act="set" data-key="skin" data-v="${n}" aria-checked="${S.skin === n}" aria-pressed="${S.skin === n}" aria-label="${n}" title="${n}" data-k="skin:${n}"><span></span></button>`
					)
					.join('')}</div></div>` +
				`<div class="f-row">${rowHead('Base clothing')}${segment('clothing', ['Underwear', 'Nothing worn'], 'Base clothing')}</div>`,
			view: () =>
				valueHead('Game view', `${S.preset} · ${S.size} px`) +
				`<div class="f-row">${rowHead('Match a character')}<div class="f-grid f-3"><button type="button" class="bu-tile f-match" data-act="match" data-k="match">${'<span class="bu-tile-art"><canvas data-frame="outfit:walk:0"></canvas></span>'}<span class="bu-tile-label">${CHAR}</span><span class="f-tile-sub">Top-down 4 · 64 px</span></button></div></div>` +
				`<div class="f-row">${rowHead('Directions', drawnMirrored(facings()))}${group(
					'Directions',
					Object.keys(PRESETS)
						.map((p) => tile({ key: 'preset', v: p, label: p, art: dirSvg(PRESETS[p]), sub: drawnMirrored(PRESETS[p]) }))
						.join(''),
					'f-grid f-3 f-art'
				)}</div>` +
				`<div class="f-row">${rowHead('Camera', S.camera)}${group('Camera', CAMERAS.map((c) => tile({ key: 'camera', v: c, label: c, art: camSvg(c) })).join(''), 'f-grid f-3 f-art')}</div>` +
				`<div class="f-row">${rowHead('Size', `${S.size} px`)}${group(
					'Size',
					[48, 64, 96, 128].map((n) => tile({ key: 'size', v: S.sizeCustom ? `${n} ` : n, label: `${n} px`, type: 'num', art: `<canvas data-man="${n}"></canvas>` })).join('') +
						`<button type="button" role="radio" class="bu-tile" ${S.sizeCustom ? '' : 'data-variant="empty"'} data-act="custom" aria-checked="${S.sizeCustom}" aria-pressed="${S.sizeCustom}" data-k="custom">${S.sizeCustom ? `<span class="bu-tile-check">${icon('check')}</span>` : ''}<span class="bu-tile-art">${icon('ruler')}</span><span class="bu-tile-label">Custom</span></button>`,
					'f-grid f-3 f-art f-size'
				)}${S.sizeCustom ? stepper('size', S.size, { min: 32, max: 256, step: 4, unit: 'px', label: 'Custom body size in pixels' }) : ''}</div>` +
				notice('info', 'Directions, camera and size are hard to change later. Changing them on a finished character costs gens.'),
			adv: () => {
				const f = facings();
				const side = S.camera === 'Side' || S.preset === 'Side-scroller 2';
				const compass = ['NW', 'N', 'NE', 'W', '', 'E', 'SW', 'S', 'SE']
					.map((d) =>
						d
							? `<button type="button" class="bu-tile f-face" data-act="facing" data-v="${d}" aria-pressed="${!!f[d]}" ${f[d] === 'm' ? 'data-mirror' : ''} aria-label="${DIR_NAME[d]}: ${f[d] === 'd' ? 'drawn' : f[d] === 'm' ? 'mirrored' : 'off'}" data-k="facing:${d}"><span class="bu-tile-label">${d}</span><span class="f-tile-sub">${f[d] === 'd' ? 'Drawn' : f[d] === 'm' ? 'Mirrored' : 'Off'}</span></button>`
							: `<span class="f-face-center" aria-hidden="true">${icon('person-standing')}</span>`
					)
					.join('');
				return (
					valueHead('Advanced', `${S.model} · ${S.frameAuto ? 'Auto frame' : `${S.frame} px frame`}`) +
					`<div class="f-row">${rowHead('AI model', S.model)}${priced('model', CHAR_MODELS)}</div>` +
					`<div class="f-row">${rowHead('Frame', `${frameOf()} px`)}${segment('frameMode', [`Auto, ${autoFrame(S.size)} px`, 'Custom'], 'Frame')}${S.frameAuto ? '' : stepper('frame', S.frame, { min: 32, max: 256, step: 8, unit: 'px', label: 'Frame size in pixels' })}</div>` +
					`<div class="f-row">${rowHead('Facings', 'Press to cycle')}<div class="f-compass">${compass}</div></div>` +
					(side ? `<div class="f-row">${rowHead('Facing angle', S.angle)}${group('Facing angle', ['Profile', 'Slight turn', 'Three-quarter'].map((a) => tile({ key: 'angle', v: a, label: a })).join(''), 'f-grid f-3 f-text')}</div>` : '') +
					`<div class="f-row">${rowHead('Outline', S.outline)}${segment('outline', ['Default', 'Black', 'Colored', 'None'], 'Outline')}</div>` +
					`<div class="f-row">${rowHead('Detail', S.detail)}${segment('detail', ['Default', 'Low', 'Medium', 'High'], 'Detail')}</div>` +
					`<div class="f-row f-inline">${rowHead('Seed', '')}<input class="bu-input f-seed" inputmode="numeric" placeholder="Random" value="${esc(S.seed)}" data-input="seed" data-k="input:seed" aria-label="Seed"/></div>` +
					`<div class="f-row">${rowLink('prompt', 'file-text', 'Exact prompt', 'What PixelLab will read', S.promptOpen)}${S.promptOpen ? `<div class="f-prompt"><p>${esc(prompt())}</p><button type="button" class="bu-action f-mini" data-act="copy" data-k="copy-prompt">${icon('copy')}Copy</button></div>` : ''}</div>`
				);
			}
		},
		plate: () => ({
			editable: S.phase === 'edit',
			key: 'name',
			value: S.phase === 'edit' ? S.name : charName(),
			placeholder: 'Name your character',
			label: 'Character name',
			summary: [`${S.size} px`, `${dirCount()} direction${dirCount() === 1 ? '' : 's'}`, S.camera, ...traits()].join(' · ')
		}),
		foot: () => {
			if (S.phase === 'progress') return { note: 'About 2 min. Keeps running if you leave. Characters shows its progress.', buttons: [['leave', 'Back to Characters', 'outline']] };
			if (S.phase === 'result') return { quiet: ['discard', 'Discard'], buttons: [['open', 'Open character', 'primary']] };
			const blocked = !S.desc.trim() && !S.ref ? 'Describe your character first' : '';
			return { blocked, note: blocked || `About 2 min · ${dirCount()} directions, standing frames`, label: 'Create character', est: gens(charCost()) };
		},
		heading: () => (S.phase === 'progress' ? `Drawing ${charName()}` : S.phase === 'result' ? 'Ready' : ''),
		busy: () => {
			const dirs = chosenDirs();
			if (S.phase === 'progress')
				return (
					progress({ steps: ['Draw', 'Save'], current: S.step, slots: slotGrid(dirs, S.arrived, 'bare') }) +
					`<p class="f-muted">${S.arrived} of ${dirs.length} directions drawn.</p>`
				);
			return `<p class="f-lede">${esc(charName())} is saved to Characters.</p>${slotGrid(dirs, dirs.length, 'live')}<ul class="f-checks"><li>${icon('circle-check')}Every direction passed the alignment and consistency checks.</li><li>${icon('circle-check')}${dirs.filter((d) => facings()[d] === 'm').length ? 'Mirrored directions match their drawn side.' : 'No mirrored directions.'}</li><li>${icon('circle-check')}Rigged for moves. Add Walk or Idle next.</li></ul>`;
		}
	};

	F.item = {
		title: 'New item',
		owner: `for ${CHAR}`,
		tabs: () => [
			{ id: 'describe', label: 'Describe' },
			{ id: 'slot', label: 'Slot', changed: S.slot !== 'head' },
			{ id: 'looks', label: 'Looks', changed: S.looks !== 1 || !!S.color },
			{ id: 'adv', label: 'Advanced', changed: S.method !== 'Direct edit' || S.imodel !== 'Automatic' || !!S.iname.trim() }
		],
		panels: {
			describe: () => describe('idesc', 600, slot().ph, `Describe the ${slot().label.toLowerCase()} item`, { tools: false }) + chips(slot().ideas, 'iidea') + refRow('Or drop or paste one anywhere'),
			slot: () =>
				valueHead('Slot', slot().label) +
				group(
					'Slot',
					SLOTS.map((s) => tile({ key: 'slot', v: s.id, label: s.label, art: s.svg || icon(s.icon), sub: s.custom ? 'Custom' : '' })).join(''),
					'f-grid f-3 f-art f-icons'
				) +
				`<p class="f-note-line">${slot().worn ? `${CHAR} wears ${slot().worn} here. The new item joins the slot; you choose what to wear.` : `${CHAR} wears nothing here yet. The new item joins the slot.`}</p>`,
			looks: () =>
				valueHead('Looks', `${S.looks} look${S.looks > 1 ? 's' : ''} · ${S.color || 'Any color'}`) +
				`<div class="f-row">${rowHead('How many looks?')}${group(
					'How many looks?',
					[1, 2, 3, 4].map((n) => tile({ key: 'looks', v: n, type: 'num', label: `${n} look${n > 1 ? 's' : ''}`, art: looksSvg(n), sub: n === 1 ? 'Make it now' : `+${n - 1} gens, pick one` })).join(''),
					'f-grid f-2 f-art'
				)}</div>` +
				`<div class="f-row">${rowHead('Color hint', S.color || 'Any')}<div class="f-swatches" role="radiogroup" aria-label="Color hint" data-roving><button type="button" role="radio" class="bu-swatch f-none" data-act="set" data-key="color" data-v="" data-type="null" aria-checked="${!S.color}" aria-pressed="${!S.color}" aria-label="Any color" title="Any" data-k="color:"><span>${icon('ban')}</span></button>${SWATCHES.map(
					([n, c]) =>
						`<button type="button" role="radio" class="bu-swatch" style="--swatch:${c}" data-act="set" data-key="color" data-v="${n}" aria-checked="${S.color === n}" aria-pressed="${S.color === n}" aria-label="${n}" title="${n}" data-k="color:${n}"><span></span></button>`
				).join('')}</div></div>`,
			adv: () =>
				valueHead('Advanced', S.imodel) +
				`<div class="f-row">${rowHead('Fit method', S.method)}${group(
					'Fit method',
					[
						['Direct edit', 'Draws on every frame'],
						['Skeleton fit', 'Poses one drawing']
					]
						.map(([m, t]) => tile({ key: 'method', v: m, label: m, sub: t }))
						.join(''),
					'f-grid f-2 f-text'
				)}</div>` +
				`<div class="f-row">${rowHead('AI model', S.imodel)}${priced('imodel', ITEM_MODELS)}</div>` +
				`<div class="f-row f-inline">${rowHead('Name', '')}<input class="bu-input f-seed f-wide" value="${esc(S.iname)}" placeholder="${esc(derive(S.idesc) || `${slot().label} item`)}" data-input="iname" data-k="input:iname" aria-label="Item name" maxlength="40"/></div>` +
				`<p class="f-note-line">Plan: draw on the walk frames, fit to Walk and Cross punch, then extract the ${slot().label.toLowerCase()} layer.</p>` +
				`<div class="f-row">${rowLink('import', 'folder-input', 'Import items', 'From PNG layers or another character')}</div>`
		},
		plate: () => ({
			editable: false,
			value: S.phase === 'sent' ? `Making ${itemName()}` : derive(S.idesc) || S.iname.trim() || `${slot().label} item`,
			summary: `for ${CHAR} · ${slot().label} · ${S.looks} look${S.looks > 1 ? 's' : ''}`
		}),
		foot: () => {
			if (DEMO) return null;
			if (S.phase === 'sent') return { buttons: [['another', 'Make another', 'outline'], ['leave', 'Back to Wardrobe', 'primary']] };
			const blocked = !S.idesc.trim() && !S.ref ? 'Describe the item first' : '';
			return { blocked, note: blocked || `About ${6 + S.looks} min. You can keep working.`, label: `Make ${slot().label.toLowerCase()} item`, est: gens(itemCost()) };
		},
		heading: () => (S.phase === 'sent' ? 'Wardrobe' : ''),
		busy: () => {
			const others = { head: ['helmet_steel', 'hat_wizard'], hair: ['hair_brown'], body: ['vest_leather'], back: ['cape_red'], main: ['sword_steel'] }[S.slot] || [];
			return `<div class="f-rhead f-wardrobe-head">${slot().svg || icon(slot().icon)}<h3>${slot().label}</h3><span>${others.length + 1}</span></div><div class="f-grid f-3 f-wardrobe">${others
				.map(
					(id, i) =>
						`<button type="button" class="bu-tile" aria-pressed="${i === 0}">${i === 0 ? `<span class="bu-tile-check">${icon('check')}</span>` : ''}<span class="bu-tile-art"><canvas data-thumb="${id}"></canvas></span><span class="bu-tile-label">${PD.ITEMS[id][3]}</span></button>`
				)
				.join('')}<button type="button" class="bu-tile f-making" aria-label="${esc(itemName())}, making, 12 percent"><span class="bu-tile-art"><span class="bu-ring" style="--p:12;width:36px;height:36px" aria-hidden="true"></span><b>12%</b></span><span class="bu-tile-label">${esc(itemName())}</span></button></div><p class="f-note-line">It keeps going in the Wardrobe. Review it when it is done.</p>`;
		}
	};

	F.move = {
		title: 'New move',
		owner: `for ${CHAR}`,
		tabs: () => [
			{ id: 'move', label: 'Move' },
			{ id: 'start', label: 'Start from', changed: S.src !== 'standing' },
			{ id: 'timing', label: 'Timing', changed: S.loop !== null || S.frames !== null },
			{ id: 'adv', label: 'Advanced', changed: S.mmodel !== 'Skeleton V3' || S.endFrame }
		],
		panels: {
			move: () =>
				`<div class="f-row">${rowHead('Which move?')}${group(
					'Which move?',
					TEMPLATES.map((t) =>
						tile({ key: 'tpl', v: t.id, label: t.label, art: icon(t.icon), sub: t.id === 'describe' ? 'Your own' : `${t.loop ? 'Loops' : 'Once'} · ${t.frames}` })
					).join(''),
					'f-grid f-2 f-moves'
				)}</div>` +
				(S.tpl === 'describe'
					? describe('mdesc', 900, 'Spinning on one foot with arms out', 'Describe the motion', { tools: false })
					: `<p class="f-template">${tpl().text}</p>`) +
				`<p class="f-note-line">Describe body motion only. Weapons and props come from items.</p><p class="f-note-line f-has">Has Walk and Cross punch</p>`,
			start: () =>
				valueHead('Start from', S.src === 'standing' ? 'Standing' : `${MOVE_LABEL[S.src]}, frame ${S.srcFrame + 1}`) +
				group(
					'Start from',
					SOURCES.map((s) => tile({ key: 'src', v: s.id, label: s.label, art: `<canvas data-frame="outfit:${s.move}:0"></canvas>` })).join(''),
					'f-grid f-3 f-art f-thumbs'
				) +
				(S.src === 'standing' ? `<p class="f-note-line">The first frame of Walk, standing still.</p>` : strip('srcFrame', S.src)),
			timing: () =>
				valueHead('Timing', `${loops() ? 'Loops' : 'Plays once'} · ${frames()} frames`) +
				`<div class="f-row f-switchrow"><label class="bu-check" for="loop"><span><strong>Loop</strong><small>Repeats by default in exports.</small></span><input type="checkbox" class="bu-switch" id="loop" data-input="loop" data-k="input:loop" ${loops() ? 'checked' : ''}/></label></div>` +
				`<div class="f-row">${rowHead('Frames', `${frames()}`)}${stepper('frames', frames(), { min: 4, max: 16, step: 1, unit: 'frames', label: 'Frames' })}${S.frames !== null ? `<button type="button" class="bu-action f-mini" data-act="resetFrames" data-k="resetFrames">${icon('rotate-ccw')}Default (${tpl().frames} frames)</button>` : `<p class="f-note-line">Default (${tpl().frames} frames) for ${tpl().label}.</p>`}</div>`,
			adv: () =>
				valueHead('Advanced', S.mmodel) +
				`<div class="f-row">${rowHead('AI model', S.mmodel)}${priced('mmodel', MOVE_MODELS)}</div>` +
				`<div class="f-row">${rowLink('moreTpl', 'list', 'More templates', `${MORE_TEMPLATES.length} more moves`, S.moreTpl)}${S.moreTpl ? group('More templates', MORE_TEMPLATES.map((m) => tile({ key: 'tpl', v: m.toLowerCase(), label: m })).join(''), 'f-grid f-3 f-text') : ''}</div>` +
				`<div class="f-row f-switchrow"><label class="bu-check" for="endf"><span><strong>Start and end frames</strong><small>Pick an end pose per direction.</small></span><input type="checkbox" class="bu-switch" id="endf" data-input="endFrame" data-k="input:endFrame" ${S.endFrame ? 'checked' : ''}/></label></div>` +
				`<div class="f-row">${rowLink('import', 'folder-input', 'Import moves', 'From a sprite sheet or GIF')}</div>`
		},
		plate: () => ({
			editable: false,
			value: moveName(),
			summary: `for ${CHAR} · ${loops() ? 'Loops' : 'Once'} · ${frames()} frames · from ${S.src === 'standing' ? 'Standing' : `${MOVE_LABEL[S.src]} ${S.srcFrame + 1}`}`
		}),
		foot: () => {
			if (S.phase === 'progress') return { note: 'Keeps running if you leave. Moves shows its progress.', buttons: [['leave', 'Back to Moves', 'outline']] };
			const blocked = S.tpl === 'describe' && !S.mdesc.trim() ? 'Describe the motion first' : '';
			return { blocked, note: blocked || 'About 4 min · No items included', label: `Generate ${moveName()}`, est: gens(moveCost()) };
		},
		heading: () => (S.phase === 'progress' ? `Generating ${moveName()}` : ''),
		busy: () => progress({ steps: ['Pose the rig', 'Draw frames', 'Check frames'], current: 1, slots: slotGrid(['S', 'E', 'N', 'W'], 2, 'outfit') })
	};

	function strip(key, move) {
		const n = PD.MOVES[move];
		const cur = S[key];
		return `<div class="f-strip"><button type="button" class="bu-btn" data-icon data-act="frame" data-key="${key}" data-v="-1" aria-label="Previous frame" data-k="frame:${key}:-">${icon('chevron-left')}</button><div class="f-frames" role="slider" tabindex="0" aria-label="Frame of ${MOVE_LABEL[move]}" aria-valuemin="1" aria-valuemax="${n}" aria-valuenow="${cur + 1}" aria-valuetext="Frame ${cur + 1} of ${n}" data-scrub="${key}" data-max="${n}" data-k="scrub:${key}">${Array.from(
			{ length: n },
			(_, i) => `<span data-i="${i}" ${i === cur ? 'data-on' : ''}><canvas data-frame="outfit:${move}:${i}"></canvas></span>`
		).join('')}</div><button type="button" class="bu-btn" data-icon data-act="frame" data-key="${key}" data-v="1" aria-label="Next frame" data-k="frame:${key}:+">${icon('chevron-right')}</button></div><p class="f-note-line f-center">Frame ${cur + 1} of ${n}</p>`;
	}

	F.state = {
		title: 'New state',
		owner: `for ${CHAR}`,
		tabs: () => [{ id: 'pose', label: 'Pose', changed: S.edit }, ...(S.edit ? [{ id: 'change', label: 'Change' }, { id: 'adv', label: 'Advanced', changed: S.smodel !== 'Pro' }] : [])],
		panels: {
			pose: () =>
				`<div class="f-row">${rowHead('Which pose?', `${MOVE_LABEL[S.smove]}, frame ${S.sframe + 1}`)}${group(
					'Which pose?',
					SOURCES.map((s) => tile({ key: 'smove', v: s.id === 'standing' ? 'standing' : s.id, label: s.label, art: `<canvas data-frame="outfit:${s.move}:0"></canvas>` })).join(''),
					'f-grid f-3 f-art f-thumbs'
				)}${S.smove === 'standing' ? '' : strip('sframe', S.smove)}</div>` +
				group(
					'Keep or edit',
					[
						[false, 'Keep this pose', 'Free. A copy of the frame you see.', 'copy'],
						[true, 'Edit this pose', 'Paid. Describe what to change.', 'wand-sparkles']
					]
						.map(([v, t, sub, ic]) => {
							const on = S.edit === v;
							return `<button type="button" role="radio" class="bu-tile f-choice" data-act="edit" data-v="${v}" aria-checked="${on}" aria-pressed="${on}" data-k="edit:${v}">${on ? `<span class="bu-tile-check">${icon('check')}</span>` : ''}${icon(ic)}<span class="f-choice-text"><strong>${t}</strong><small>${sub}</small></span></button>`;
						})
						.join(''),
					'f-grid f-2 f-choices'
				),
			change: () =>
				valueHead('Change', S.instr.trim() ? 'Described' : 'Not described yet') +
				describe('instr', 600, 'Sitting cross-legged, hands on knees', 'Instructions', { tools: false }) +
				chips(Object.keys(POSE_IDEAS), 'pidea') +
				refRow('Or drop or paste one anywhere'),
			adv: () => valueHead('Advanced', S.smodel) + `<div class="f-row">${rowHead('AI model', S.smodel)}${priced('smodel', STATE_MODELS)}</div>`
		},
		plate: () => ({
			editable: S.phase === 'edit',
			key: 'sname',
			value: S.phase === 'edit' ? S.sname : stateName(),
			placeholder: `${MOVE_LABEL[S.smove]} pose`,
			label: 'State name',
			summary: S.phase === 'saved' ? 'Saved to States' : `for ${CHAR} · from ${S.smove === 'standing' ? 'Standing' : `${MOVE_LABEL[S.smove]}, frame ${S.sframe + 1}`}`,
			confirm: S.phase === 'saved'
		}),
		foot: () => {
			if (S.phase === 'saved') return { buttons: [['leave', 'Back to States', 'primary']] };
			if (S.phase === 'progress') return { note: 'Keeps running if you leave. States shows its progress.', buttons: [['leave', 'Back to States', 'outline']] };
			if (!S.edit) return { note: "Free. Nothing is sent to PixelLab. Equipment isn't copied.", label: 'Create state', free: true };
			const blocked = !S.instr.trim() ? 'Describe the change first' : '';
			return { blocked, note: blocked || "About 1 min. Equipment isn't copied.", label: 'Generate state', est: gens(stateCost()) };
		},
		heading: () => (S.phase === 'saved' ? 'Saved' : S.phase === 'progress' ? `Generating ${stateName()}` : ''),
		busy: () =>
			S.phase === 'saved'
				? `<div class="f-grid f-3 f-wardrobe"><button type="button" class="bu-tile" aria-pressed="true"><span class="bu-tile-check">${icon('check')}</span><span class="bu-tile-art"><canvas data-frame="outfit:${S.smove === 'standing' ? 'walk' : S.smove}:${S.sframe}"></canvas></span><span class="bu-tile-label">${esc(stateName())}</span></button></div><p class="f-note-line">A copy of ${S.smove === 'standing' ? 'Standing' : `${MOVE_LABEL[S.smove]}, frame ${S.sframe + 1}`}. Nothing was sent to PixelLab.</p>`
				: progress({ steps: ['Edit the pose', 'Check frames'], current: 0, slots: slotGrid(['S', 'E', 'N', 'W'], 1, 'outfit') })
	};

	const flow = F[FLOW];

	/* ---------- Starting states ---------- */
	const tabIdx = (id) => flow.tabs().findIndex((t) => t.id === id);
	if (FLOW === 'character') {
		if (['ready', 'progress', 'result'].includes(START)) Object.assign(S, { desc: 'A freckled elf ranger with copper hair and a green hood', kind: 'Elf', build: 'Slender' });
		if (START === 'facet') S.tab = tabIdx('view');
		if (START === 'progress') Object.assign(S, { phase: 'progress', arrived: 3, step: 0 });
		if (START === 'result') Object.assign(S, { phase: 'result', step: 2 });
	}
	if (FLOW === 'item') {
		if (['ready', 'progress'].includes(START)) S.idesc = 'An iron helm with cheek guards and a short plume';
		if (START === 'facet') S.tab = tabIdx('slot');
		if (START === 'progress') S.phase = 'sent';
	}
	if (FLOW === 'move') {
		if (START === 'facet') Object.assign(S, { tab: tabIdx('start'), src: 'walk', srcFrame: 3 });
		if (START === 'progress') S.phase = 'progress';
	}
	if (FLOW === 'state') {
		if (START === 'facet' || START === 'ready') Object.assign(S, { edit: true, instr: START === 'ready' ? POSE_IDEAS['Arms crossed'] : '' });
		if (START === 'facet') S.tab = 1;
		if (START === 'progress') S.phase = 'saved';
	}
	if (P.get('tab')) S.tab = Math.max(0, Math.min(flow.tabs().length - 1, Number(P.get('tab')) - 1));

	/* ---------- Rendering ---------- */
	const busy = () => S.phase !== 'edit';
	let lastTab = -1;

	function renderTop() {
		document.title = `${flow.title} · PixelDoll`;
		$('#title').textContent = flow.title;
		$('#owner').textContent = flow.owner;
		$('#owner').hidden = !flow.owner;
	}

	function renderTabs() {
		if (FLOW === 'item' && DEMO) {
			tabsEl.innerHTML = '';
			tabsEl.hidden = true;
			return;
		}
		tabsEl.hidden = false;
		if (busy()) {
			tabsEl.removeAttribute('role');
			tabsEl.innerHTML = `<h2 class="f-busyhead">${esc(flow.heading())}</h2>`;
			return;
		}
		const tabs = flow.tabs();
		if (S.tab >= tabs.length) S.tab = 0;
		tabsEl.setAttribute('role', 'tablist');
		tabsEl.setAttribute('aria-label', `${flow.title} sections`);
		tabsEl.innerHTML = tabs
			.map(
				(t, i) =>
					`<button type="button" role="tab" class="bu-action f-tab" data-variant="tab" id="tab-${t.id}" aria-selected="${i === S.tab}" aria-controls="content" tabindex="${i === S.tab ? 0 : -1}" data-act="tab" data-v="${i}" data-k="tab:${t.id}" ${t.changed ? 'data-changed' : ''} aria-label="${t.label}${t.changed ? ', changed' : ''}"><span class="bu-tab-label"><span class="bu-tab-text" data-text="${t.label}">${t.label}</span>${t.changed ? '<span class="f-dot" aria-hidden="true"></span>' : ''}</span></button>`
			)
			.join('');
	}

	function renderContent() {
		if (FLOW === 'item' && DEMO) {
			content.removeAttribute('role');
			content.innerHTML = `<div class="f-gate">${icon('user-round-plus')}<h2>Items are drawn for your own character.</h2><p>The demo Adventurer is shared, so new items need a character you own. Create one, or copy the demo body to start from it.</p></div>`;
			return;
		}
		if (busy()) {
			content.removeAttribute('role');
			content.innerHTML = flow.busy();
		} else {
			const t = flow.tabs()[S.tab];
			content.setAttribute('role', 'tabpanel');
			content.setAttribute('aria-labelledby', `tab-${t.id}`);
			content.innerHTML = flow.panels[t.id]();
		}
		drawPanelArt();
		setupRoving();
	}

	const liveActors = [];
	function drawPanelArt() {
		content.querySelectorAll('canvas[data-shape]').forEach((c) => drawShape(c, c.dataset.shape));
		content.querySelectorAll('canvas[data-man]').forEach((c) => {
			drawMannequin(c, +c.dataset.man, token('--bu-muted'));
			c.style.height = `${+c.dataset.man * 0.4}px`;
		});
		content.querySelectorAll('canvas[data-thumb]').forEach((c) => PD.thumb(c, c.dataset.thumb));
		content.querySelectorAll('canvas[data-frame]').forEach((c) => {
			const [kind, a, b] = c.dataset.frame.split(':');
			if (kind === 'bare') drawFrame(c, { items: PD.BARE, dir: a });
			else if (kind === 'live') liveActors.push(PD.actor(c, { items: PD.BARE, dir: a }));
			else if (kind === 'outfit' && ['south', 'east', 'north', 'west'].includes(a)) drawFrame(c, { items: PD.OUTFIT, dir: a, frame: 2 });
			else drawFrame(c, { items: PD.OUTFIT, move: a, frame: +b || 0 });
		});
	}

	/* Radio groups and toolbars: one tab stop, arrow keys move. */
	function setupRoving() {
		content.querySelectorAll('[data-roving]').forEach((g) => {
			const items = [...g.querySelectorAll(':scope > button')];
			const current = items.find((b) => b.getAttribute('aria-checked') === 'true') || items[0];
			items.forEach((b) => (b.tabIndex = b === current ? 0 : -1));
		});
	}

	function renderFoot() {
		const p = flow.foot();
		if (FLOW === 'item' && DEMO) {
			foot.innerHTML = `<button type="button" class="bu-btn f-go" data-variant="primary" data-act="noop" data-k="gate1">Create your character</button><button type="button" class="bu-btn f-go" data-variant="outline" data-act="noop" data-k="gate2">Copy the demo body</button>`;
			return;
		}
		const note = p.note ? `<p class="f-note" id="pay-note" ${p.blocked ? 'data-tone="block"' : ''} aria-live="polite">${p.blocked ? icon('circle-alert') : p.free ? icon('circle-check') : busy() ? icon('loader') : icon('clock')}<span>${esc(p.note)}</span></p>` : '';
		const quiet = p.quiet ? `<button type="button" class="bu-btn f-quiet" data-variant="quiet" data-act="${p.quiet[0]}" data-k="${p.quiet[0]}">${p.quiet[1]}</button>` : '';
		const keys = MAC ? '⌘ Return' : 'Ctrl+Enter';
		const primary = p.label
			? `<button type="button" class="bu-btn f-go" data-variant="primary" data-act="go" data-k="go" title="${keys}" aria-keyshortcuts="${MAC ? 'Meta+Enter' : 'Control+Enter'}" ${p.blocked ? 'aria-disabled="true"' : ''} aria-describedby="pay-note"><span>${esc(p.label)}${p.est ? `<span class="f-est"> · ${p.est}</span>` : ''}</span></button>`
			: '';
		const buttons = (p.buttons || [])
			.map(([act, label, variant]) => `<button type="button" class="bu-btn f-go" data-variant="${variant}" data-act="${act}" data-k="foot:${act}">${label}</button>`)
			.join('');
		foot.innerHTML = `${note}${quiet}${primary}${buttons ? `<div class="f-foot-row" data-count="${p.buttons.length}">${buttons}</div>` : ''}`;
	}

	function render(opts = {}) {
		const focusK = document.activeElement?.dataset?.k;
		const scroll = content.scrollTop;
		renderTop();
		renderTabs();
		if (!opts.keepContent) {
			renderContent();
			content.scrollTop = S.tab === lastTab ? scroll : 0;
		}
		renderFoot();
		layoutStage();
		PD.icons();
		if (focusK) {
			const el = document.querySelector(`[data-k="${CSS.escape(focusK)}"]`);
			if (el && el !== document.activeElement) el.focus({ preventScroll: true });
		}
		lastTab = S.tab;
	}

	/* ---------- Stage ---------- */
	const el = (tag, cls, parent = stage) => {
		const n = document.createElement(tag);
		if (cls) n.className = cls;
		parent.append(n);
		return n;
	};
	const place = (node, x, y, w, h) => Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
	const two = FLOW !== 'character';
	const overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	overlay.classList.add('f-overlay');
	overlay.setAttribute('aria-hidden', 'true');
	const ring = el('span', 'f-ring');
	stage.append(overlay);
	const figs = {};
	const fig = (name) => {
		const c = el('canvas', 'f-fig pd-pixels');
		c.dataset.fig = name;
		figs[name] = c;
		return c;
	};
	let heroActor = null;
	const arrivals = [];
	if (two) {
		fig('back');
		fig('front');
	} else {
		fig('scale');
		figs.scaleTag = el('div', 'f-tag');
		figs.frameBox = el('div', 'f-framebox');
		figs.frameBox.innerHTML = '<span></span>';
		fig('hero');
		figs.refTag = el('div', 'f-reftag');
		figs.refTag.textContent = 'Reference';
	}
	const marks = [0, 1].map(() => {
		const m = el('div', 'f-bracket');
		m.innerHTML = '<i></i><i></i><i></i><i></i><b></b>';
		return m;
	});
	const plate = el('div', 'f-plate');

	/* Layout mode from the window only, so nothing a user picks can move the hero. */
	function mode() {
		const vw = innerWidth;
		const vh = innerHeight;
		if (vh <= 540) return 'short';
		if (vw < 900) return 'sheet';
		return 'desk';
	}
	function geom() {
		const vw = innerWidth;
		const vh = innerHeight;
		const m = mode();
		const pr = panel.getBoundingClientRect();
		const top = m === 'desk' ? 76 : 60;
		const right = m === 'sheet' ? vw : pr.left - 8;
		const bottom = m === 'sheet' ? pr.top : vh;
		/* Short screens show the name only (40 px tall, 18 px under the ring), so 52 keeps it clear of the bottom edge. */
		const plateH = m === 'desk' ? 72 : m === 'sheet' ? 84 : 52;
		/* The largest body (128 px) must fit; on small stages it may reach the top bar's empty middle. */
		const unit = two ? 52 : m === 'desk' ? BODY(128) : Math.round(BODY(128) * 0.85);
		const stageH = bottom - top;
		let s = 2;
		let feet = 0;
		let rx = 0;
		let ry = 0;
		for (let k = 12; k >= 2; k--) {
			const cell = 64 * k;
			const r = Math.min(right * (two ? 0.3 : 0.32), cell * (two ? 0.4 : 0.8));
			const rh = two ? (cell * 0.62) / 3.4 / 2 : Math.max(r * 0.18, 16);
			const f = Math.min(m === 'desk' ? Math.round(vh * 0.8) : 99999, Math.round(bottom - plateH - rh - 14));
			const fitsH = f - top - 4 >= unit * k && (m !== 'desk' || cell <= stageH * 0.6 + 1);
			const fitsW = two ? (m === 'desk' ? cell * 1.9 <= right - 32 : cell * 0.75 <= right - 32) : BODY(128) * k * 0.9 <= right - 32;
			if ((fitsH && fitsW) || k === 2) {
				s = k;
				feet = f;
				rx = r;
				ry = rh;
				break;
			}
		}
		return { vw, vh, m, top, right, bottom, s, feet, rx, ry, cx: right / 2 };
	}

	function layoutStage() {
		const g = geom();
		const s = g.s;
		const cell = 64 * s;
		stage.dataset.mode = g.m;
		let frontX = g.cx;
		overlay.style.display = 'none';
		marks.forEach((m) => (m.hidden = true));
		arrivals.forEach((a) => a.remove());
		arrivals.length = 0;

		if (two) {
			const solo = g.m !== 'desk';
			const gap = cell * 0.95;
			frontX = solo ? g.cx : g.cx - gap / 2;
			const backX = g.cx + gap / 2;
			const y = g.feet - 63 * s;
			place(figs.front, frontX - cell / 2, y, cell, cell);
			place(figs.back, backX - cell / 2, y, cell, cell);
			figs.back.hidden = solo;
			const move = FLOW === 'move' ? (S.src === 'standing' ? 'walk' : S.src) : FLOW === 'state' ? (S.smove === 'standing' ? 'walk' : S.smove) : 'walk';
			const frame = FLOW === 'move' ? (S.src === 'standing' ? 0 : S.srcFrame) : FLOW === 'state' ? (S.smove === 'standing' ? 0 : S.sframe) : 0;
			drawFrame(figs.front, { move, frame, dir: 'south' });
			drawFrame(figs.back, { move, frame, dir: 'north' });
			place(ring, frontX - cell * 0.31, g.feet - g.ry, cell * 0.62, g.ry * 2);
			if (FLOW === 'item' && !DEMO) {
				const sl = slot();
				const hosts = solo ? [[frontX, false]] : [[frontX, false], [backX, true]];
				hosts.forEach(([hx, mirror], i) => {
					const [bx0, by0, bw, bh] = sl.box;
					const x0 = mirror ? 64 - bx0 - bw : bx0;
					const pad = 4;
					const m = marks[i];
					m.hidden = false;
					place(m, hx - cell / 2 + x0 * s - pad, y + by0 * s - pad, bw * s + pad * 2, bh * s + pad * 2);
					m.dataset.side = mirror ? 'right' : 'left';
					m.toggleAttribute('data-busy', S.phase === 'sent');
					m.querySelector('b').innerHTML = S.phase === 'sent' && i === 0 ? `<span class="bu-ring" style="--p:12" aria-hidden="true"></span>Making ${esc(itemName())}` : sl.label;
				});
			}
		} else {
			const hero = figs.hero;
			const born = S.phase === 'result';
			const showRef = S.ref && S.phase === 'edit';
			const bodyPx = BODY(S.size);
			ring.style.display = '';
			const southIn = S.phase === 'progress' && chosenDirs().slice(0, S.arrived).includes('S');
			if (born || showRef || southIn) {
				place(hero, g.cx - cell / 2, g.feet - 63 * s, cell, cell);
				hero.dataset.kind = 'actor';
				if (!heroActor) heroActor = PD.actor(hero, { items: PD.BARE, playing: false, frame: 0 });
				heroActor.set({ playing: born && !reduced, move: 'walk', frame: 0 });
			} else {
				if (heroActor) {
					heroActor = null;
					const c = hero.cloneNode();
					hero.replaceWith(c);
					figs.hero = c;
				}
				const h = figs.hero;
				h.dataset.kind = 'silhouette';
				drawMannequin(h, S.size, resolve('color-mix(in srgb, var(--bu-muted) 50%, var(--bu-surface))'));
				place(h, g.cx - (S.size * s) / 2, g.feet - Math.round((S.size * 63) / 64) * s, S.size * s, S.size * s);
				h.toggleAttribute('data-pulse', S.phase === 'progress');
			}
			figs.refTag.hidden = !showRef;
			if (showRef) {
				figs.refTag.style.left = `${g.cx + cell * 0.22}px`;
				figs.refTag.style.top = `${g.feet - 52 * s}px`;
			}
			const ringW = Math.max(bodyPx * s * 0.9, 64 * s * 0.5);
			place(ring, g.cx - ringW / 2, g.feet - ringW / 3.4 / 2, ringW, ringW / 3.4);

			const viewOpen = S.phase === 'edit' && flow.tabs()[S.tab].id === 'view';
			const showScale = viewOpen && !showRef;
			figs.scale.hidden = !showScale;
			/* Off desktop the tag would collide with the W and SW marks; the Match card in the panel already names it. */
			figs.scaleTag.hidden = !showScale || mode() !== 'desk';
			figs.frameBox.hidden = !showScale;
			if (showScale) {
				/* Desktop has room to stand the reference clear of the frame box. */
				const sx = g.cx - cell * (g.m === 'desk' ? 0.66 : 0.52);
				place(figs.scale, sx - cell / 2, g.feet - 63 * s, cell, cell);
				drawFrame(figs.scale, { items: PD.OUTFIT });
				figs.scaleTag.style.left = `${sx}px`;
				figs.scaleTag.style.top = `${g.feet + 4}px`;
				figs.scaleTag.textContent = `${CHAR}, 64 px`;
				const fr = Math.round((frameOf() * 45) / 64) * s;
				const fy = Math.max(g.top + 4, g.feet + 3 * s - fr);
				place(figs.frameBox, g.cx - fr / 2, fy, fr, g.feet + 3 * s - fy);
				figs.frameBox.toggleAttribute('data-clipped', fy > g.feet + 3 * s - fr);
				figs.frameBox.querySelector('span').textContent = `${frameOf()} px frame`;
			}
			drawMarks(g, viewOpen);
			/* Arrived facings stand on their floor marks as a smaller escort (whole-pixel scale), so eight of them
			   never bury each other or the hero; the hero itself is the south facing. */
			if (S.phase === 'progress') {
				const as = Math.max(2, Math.round(s * 0.45));
				const acell = 64 * as;
				chosenDirs()
					.slice(0, S.arrived)
					.filter((d) => d !== 'S')
					.map((d) => {
						const a = (ANGLE[d] * Math.PI) / 180;
						return { d, x: g.cx + g.rx * Math.cos(a), y: g.feet + g.ry * Math.sin(a) };
					})
					.sort((p, q) => p.y - q.y)
					.forEach(({ d, x, y }) => {
						const c = document.createElement('canvas');
						c.className = 'f-fig f-arrived pd-pixels';
						stage.insertBefore(c, d.startsWith('N') ? figs.hero : plate);
						drawFrame(c, { items: PD.BARE, dir: ART_DIR[d] });
						place(c, x - acell / 2, y - 63 * as, acell, acell);
						arrivals.push(c);
					});
			}
		}

		/* Nameplate under the front figure. */
		const below = two ? g.ry + 10 : g.ry + 18;
		plate.style.left = `${frontX}px`;
		plate.style.top = `${g.feet + below}px`;
		plate.style.maxWidth = `${Math.min(g.right - 32, 560)}px`;
		renderPlate(g);
	}

	function drawMarks(g, labels) {
		const f = facings();
		const W = g.rx * 2 + 80;
		const H = g.ry * 2 + 60;
		overlay.style.display = 'block';
		place(overlay, g.cx - W / 2, g.feet - H / 2, W, H);
		overlay.setAttribute('viewBox', `${-W / 2} ${-H / 2} ${W} ${H}`);
		overlay.innerHTML =
			(labels ? `<ellipse cx="0" cy="0" rx="${g.rx}" ry="${g.ry}" fill="none" class="f-orbit"/>` : '') +
			DIRS.map((d) => {
				const k = f[d];
				if (!k) return labels ? `<circle cx="${g.rx * Math.cos((ANGLE[d] * Math.PI) / 180)}" cy="${g.ry * Math.sin((ANGLE[d] * Math.PI) / 180)}" r="2" class="f-off"/>` : '';
				const a = (ANGLE[d] * Math.PI) / 180;
				const x = g.rx * Math.cos(a);
				const y = g.ry * Math.sin(a);
				const rot = (Math.atan2(Math.sin(a) * (g.ry / g.rx) * 1.6, Math.cos(a)) * 180) / Math.PI;
				const tri = `<path d="M8 0 L-5 -6.5 L-5 6.5 Z" transform="translate(${x} ${y}) rotate(${rot})" class="${k === 'd' ? 'f-drawn' : 'f-mirror'}"/>`;
				const lx = (g.rx + 20) * Math.cos(a);
				const ly = (g.ry + 14) * Math.sin(a) + 4;
				return tri + (labels ? `<text x="${lx}" y="${ly}" text-anchor="middle" class="${k === 'm' ? 'f-muted' : ''}">${d}</text>` : '');
			}).join('');
	}

	function renderPlate(g) {
		const p = flow.plate();
		const nameOnly = g.m === 'short';
		const summary = nameOnly ? '' : `<small ${p.confirm ? 'data-confirm' : ''}>${p.confirm ? icon('circle-check') : ''}${esc(p.summary)}</small>`;
		const active = document.activeElement;
		if (active && plate.contains(active) && active.tagName === 'INPUT') {
			const small = plate.querySelector('small');
			if (small) small.textContent = p.summary;
			return;
		}
		plate.innerHTML = p.editable
			? `<label class="f-name"><input value="${esc(p.value)}" placeholder="${esc(p.placeholder)}" maxlength="40" aria-label="${esc(p.label)}" data-input="${p.key}" data-k="input:${p.key}" autocomplete="off" spellcheck="false"/>${icon('pencil')}</label>${summary}`
			: `<p class="f-name-static">${esc(p.value)}</p>${summary}`;
		PD.icons();
	}

	/* ---------- Interaction ---------- */
	function setValue(key, raw, type) {
		let v = raw;
		if (type === 'num') v = Number(raw);
		if (type === 'null') v = raw === '' ? null : raw;
		if (key === 'size') S.sizeCustom = false;
		S[key] = v;
		if (key === 'preset') {
			S.facings = null;
			if (v === 'Side-scroller 2') S.camera = 'Side';
			else if (S.camera === 'Side') S.camera = 'Low top-down';
		}
		if (key === 'camera') {
			if (v === 'Side' && S.preset !== 'Side-scroller 2') Object.assign(S, { preset: 'Side-scroller 2', facings: null });
			if (v !== 'Side' && S.preset === 'Side-scroller 2') Object.assign(S, { preset: 'Top-down 8', facings: null });
		}
		if (key === 'tpl') Object.assign(S, { loop: null, frames: null });
		if (key === 'src') S.srcFrame = v === 'standing' ? 0 : 3;
		if (key === 'smove') S.sframe = v === 'standing' ? 0 : Math.min(S.sframe, PD.MOVES[v] - 1);
	}

	let timer = null;
	function go() {
		if (FLOW === 'character') {
			if (!S.name.trim()) S.name = S.desc.trim() ? derive(S.desc) : '';
			Object.assign(S, { phase: 'progress', arrived: 0, step: 0 });
			render();
			foot.querySelector('button')?.focus();
			clearInterval(timer);
			timer = setInterval(() => {
				if (S.arrived < chosenDirs().length) S.arrived++;
				else if (S.step === 0) S.step = 1;
				else {
					clearInterval(timer);
					S.phase = 'result';
					S.step = 2;
				}
				render();
			}, 900);
			return;
		}
		if (FLOW === 'item') S.phase = 'sent';
		if (FLOW === 'move') S.phase = 'progress';
		if (FLOW === 'state') S.phase = S.edit ? 'progress' : 'saved';
		render();
		foot.querySelector('button')?.focus();
	}

	function act(name, b) {
		const v = b.dataset.v;
		switch (name) {
			case 'tab':
				S.tab = Number(v);
				break;
			case 'set':
				setValue(b.dataset.key, v, b.dataset.type);
				break;
			case 'idea':
				S.desc = IDEAS[v];
				break;
			case 'surprise': {
				const pool = SURPRISE.filter((t) => t !== S.desc);
				S.desc = pool[Math.floor(Math.random() * pool.length)];
				break;
			}
			case 'iidea':
				S.idesc = v;
				break;
			case 'pidea':
				S.instr = POSE_IDEAS[v];
				break;
			case 'ref':
				S.ref = v !== '0';
				break;
			case 'custom':
				S.sizeCustom = true;
				break;
			case 'step': {
				const key = b.dataset.key;
				const cur = key === 'frames' ? frames() : S[key];
				S[key] = Math.max(+b.dataset.min, Math.min(+b.dataset.max, cur + Number(v)));
				break;
			}
			case 'resetFrames':
				S.frames = null;
				break;
			case 'frame': {
				const key = b.dataset.key;
				const n = PD.MOVES[key === 'srcFrame' ? S.src : S.smove];
				S[key] = (S[key] + Number(v) + n) % n;
				break;
			}
			case 'facing': {
				const f = { ...facings() };
				const opp = { E: 'W', W: 'E', NE: 'NW', NW: 'NE', SE: 'SW', SW: 'SE' }[v];
				f[v] = !f[v] ? 'd' : f[v] === 'd' && opp && f[opp] === 'd' ? 'm' : undefined;
				if (!f[v]) delete f[v];
				S.facings = f;
				break;
			}
			case 'match':
				Object.assign(S, { preset: 'Top-down 4', camera: 'Low top-down', size: 64, sizeCustom: false, facings: null });
				break;
			case 'edit':
				S.edit = v === 'true';
				break;
			case 'prompt':
				S.promptOpen = !S.promptOpen;
				break;
			case 'moreTpl':
				S.moreTpl = !S.moreTpl;
				break;
			case 'go':
				if (b.getAttribute('aria-disabled') === 'true') {
					content.querySelector('textarea')?.focus();
					if (!content.querySelector('textarea') && FLOW === 'state') {
						S.tab = 1;
						render();
						content.querySelector('textarea')?.focus();
					}
					return;
				}
				go();
				return;
			case 'discard':
				clearInterval(timer);
				Object.assign(S, { phase: 'edit', arrived: 0, step: 0, tab: 0 });
				break;
			case 'another':
				Object.assign(S, { phase: 'edit', idesc: '', iname: '', tab: 0 });
				break;
			default:
				return;
		}
		render();
	}

	document.addEventListener('click', (e) => {
		const b = e.target.closest('[data-act]');
		if (b && (panel.contains(b) || stage.contains(b))) act(b.dataset.act, b);
		const cell = e.target.closest('.f-frames span');
		if (cell) {
			const sc = cell.closest('.f-frames');
			S[sc.dataset.scrub] = +cell.dataset.i;
			render();
			$(`[data-k="scrub:${sc.dataset.scrub}"]`)?.focus();
		}
	});
	document.addEventListener('change', (e) => {
		const key = e.target.dataset?.seg;
		if (!key) return;
		if (key === 'frameMode') S.frameAuto = !e.target.value.startsWith('Custom');
		else S[key] = e.target.value;
		render();
	});
	document.addEventListener('input', (e) => {
		const key = e.target.dataset?.input;
		if (!key) return;
		if (key === 'loop') S.loop = e.target.checked === tpl().loop ? null : e.target.checked;
		else if (key === 'endFrame') S.endFrame = e.target.checked;
		else if (['size', 'frame', 'frames'].includes(key)) {
			const n = Number(e.target.value);
			if (n >= Number(e.target.min) && n <= Number(e.target.max)) S[key] = n;
		} else S[key] = e.target.value;
		const count = content.querySelector(`[data-count="${key}"]`);
		const textual = ['desc', 'idesc', 'mdesc', 'instr'].includes(key);
		/* Typing the first character reveals Enhance and Copy; rebuild then, otherwise keep the field untouched. */
		const toolsShown = !!content.querySelector('.f-field-foot .f-mini');
		const needRebuild = key === 'desc' && toolsShown !== S.desc.trim().length > 0;
		if (count && textual) count.textContent = S[key].length ? `${S[key].length} / ${e.target.maxLength.toLocaleString('en-US')}` : '';
		render({ keepContent: !needRebuild && (textual || key === 'name' || key === 'sname' || key === 'seed' || key === 'iname') });
	});
	/* Tabs and radio groups move with arrow keys; Ctrl or Cmd+Enter presses the action. Enter alone never pays. */
	document.addEventListener('keydown', (e) => {
		if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
			const goBtn = foot.querySelector('[data-act="go"]');
			if (goBtn) {
				e.preventDefault();
				act('go', goBtn);
			}
			return;
		}
		if (e.key === 'Enter' && e.target.matches?.('.f-plate input, .f-seed')) {
			e.preventDefault();
			e.target.blur();
			return;
		}
		const arrows = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
		const tab = e.target.closest?.('[role="tab"]');
		if (tab && (e.key in arrows || e.key === 'Home' || e.key === 'End')) {
			e.preventDefault();
			const n = flow.tabs().length;
			S.tab = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : (S.tab + arrows[e.key] + n) % n;
			render();
			tabsEl.querySelector(`[aria-selected="true"]`)?.focus();
			return;
		}
		const grp = e.target.closest?.('[data-roving]');
		if (grp && e.key in arrows) {
			e.preventDefault();
			const items = [...grp.querySelectorAll(':scope > button')];
			const i = items.indexOf(e.target.closest('button'));
			const next = items[(i + arrows[e.key] + items.length) % items.length];
			if (grp.getAttribute('role') === 'radiogroup') {
				act(next.dataset.act, next);
				document.querySelector(`[data-k="${CSS.escape(next.dataset.k)}"]`)?.focus();
			} else {
				items.forEach((b) => (b.tabIndex = -1));
				next.tabIndex = 0;
				next.focus();
			}
			return;
		}
		const sc = e.target.closest?.('.f-frames');
		if (sc && (e.key in arrows || e.key === 'Home' || e.key === 'End')) {
			e.preventDefault();
			const max = +sc.dataset.max;
			const key = sc.dataset.scrub;
			S[key] = e.key === 'Home' ? 0 : e.key === 'End' ? max - 1 : Math.max(0, Math.min(max - 1, S[key] + arrows[e.key]));
			render();
		}
	});
	/* Drop or paste an image anywhere attaches the reference. */
	addEventListener('dragover', (e) => e.preventDefault());
	addEventListener('drop', (e) => {
		e.preventDefault();
		S.ref = true;
		render();
	});
	addEventListener('paste', (e) => {
		if ([...(e.clipboardData?.items || [])].some((i) => i.type.startsWith('image/'))) {
			S.ref = true;
			render();
		}
	});
	stage.append(plate);
	addEventListener('resize', () => layoutStage());

	PD.mockbar(FLOWS, FLOW);
	render();
	if (START === 'start' && mode() === 'desk' && !P.get('tab')) content.querySelector('textarea')?.focus({ preventScroll: true });
	addEventListener('load', () => layoutStage());
})();
