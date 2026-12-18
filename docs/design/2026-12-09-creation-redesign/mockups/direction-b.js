/* Direction B, "Guided path". Mockup only. One shell (top bar, step track, stage, tray, paid action) that four flows
   configure with up to three steps each. Estimates are illustrative, not the app's real prices. */
(() => {
	const $ = (selector) => document.querySelector(selector);
	const P = PD.params;
	const FLOW = ['character', 'item', 'move', 'state'].includes(P.get('flow')) ? P.get('flow') : 'character';
	const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
	const icon = (name) => `<i data-lucide="${name}"></i>`;
	const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

	/* ---------------------------------------------------------------- data */
	const ANGLE = { north: 0, 'north-east': 45, east: 90, 'south-east': 135, south: 180, 'south-west': 225, west: 270, 'north-west': 315 };
	const SHORT = { north: 'N', 'north-east': 'NE', east: 'E', 'south-east': 'SE', south: 'S', 'south-west': 'SW', west: 'W', 'north-west': 'NW' };
	const ALL = Object.keys(ANGLE);
	const PRESETS = [
		{ id: 'eight', label: 'Top-down 8', on: ALL, mirrors: ['north-west', 'west', 'south-west'], camera: 'Low top-down' },
		{ id: 'four', label: 'Top-down 4', on: ['north', 'east', 'south', 'west'], mirrors: ['west'], camera: 'Low top-down' },
		{ id: 'diagonal', label: 'Diagonal 4', on: ['north-east', 'south-east', 'south-west', 'north-west'], mirrors: ['north-west', 'south-west'], camera: 'High top-down' },
		{ id: 'side', label: 'Side-scroller 2', on: ['east', 'west'], mirrors: ['west'], camera: 'Side' },
		{ id: 'unique', label: 'Unique 8', on: ALL, mirrors: [], camera: 'Low top-down' }
	];
	const CAMERAS = ['Low top-down', 'High top-down', 'Side'];
	const SIZES = [48, 64, 96, 128];
	const TRAITS = {
		kind: { label: 'Kind', options: ['Human', 'Elf', 'Dwarf', 'Orc', 'Undead'] },
		build: { label: 'Build', options: ['Slender', 'Broad', 'Muscular', 'Rounded'] },
		prop: { label: 'Proportions', options: ['Natural', 'Chibi'] },
		skin: { label: 'Skin', options: ['Deep brown', 'Brown', 'Tan', 'Light tan', 'Light', 'Pale'] },
		cloth: { label: 'Base clothing', options: ['Underwear', 'Nothing worn'] }
	};
	const SKIN = ['#5c3a21', '#8d5524', '#c68642', '#e0ac69', '#f1c27d', '#ffdbac'];
	const LOOK_IDEAS = [
		['Friendly', 'A friendly villager with rosy cheeks and a warm smile'],
		['Freckled', 'A freckled elf with a kind face and copper hair'],
		['Determined', 'A determined young knight with a square jaw'],
		['Elderly', 'An elderly wizard with a long white beard'],
		['Scarred', 'A scarred mercenary with a crooked nose'],
		['Glowing eyes', 'A pale sorcerer with softly glowing blue eyes']
	];
	const CHAR_MODELS = [
		['V3', 2, 'Default'],
		['Pro', 6, 'Most detail'],
		['Pro Flash', 3, 'Faster Pro'],
		['Standard', 1, 'Lowest cost']
	];
	const LEGS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M7 3h10l1 18h-4.5L12 10l-1.5 11H6z"/></svg>';
	const FEET = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M8 4h5v9l6 3v4H5v-4l3-2z"/></svg>';
	const SLOTS = [
		{ id: 'head', label: 'Head', icon: 'hard-hat', r: [24, 13, 40, 27], ideas: ['Iron knight helmet', 'Hood', 'Wizard hat', 'Golden crown'] },
		{ id: 'hair', label: 'Hair', icon: 'scissors', r: [23, 14, 41, 31], ideas: ['Short spiky hair', 'Ponytail', 'Long braid'] },
		{ id: 'face', label: 'Face', icon: 'glasses', r: [26, 21, 38, 29], ideas: ['Round glasses', 'Eye patch', 'Bandit mask'] },
		{ id: 'body', label: 'Body', icon: 'shirt', r: [25, 29, 39, 46], ideas: ['Leather vest', 'Chain mail', 'Linen tunic'] },
		{ id: 'hands', label: 'Hands', icon: 'hand', r: [21, 39, 43, 48], ideas: ['Leather gloves', 'Iron gauntlets', 'Cloth wraps'] },
		{ id: 'legs', label: 'Legs', svg: LEGS, r: [27, 46, 38, 57], ideas: ['Brown trousers', 'Plate greaves', 'Pleated skirt'] },
		{ id: 'feet', label: 'Feet', svg: FEET, r: [25, 56, 40, 64], ideas: ['Leather boots', 'Sandals', 'Iron sabatons'] },
		{ id: 'back', label: 'Back', icon: 'backpack', r: [17, 29, 47, 60], ideas: ['Red cape', 'Travel backpack', 'Quiver of arrows'] },
		{ id: 'main', label: 'Main hand', icon: 'sword', r: [8, 40, 26, 64], ideas: ['Steel longsword', 'Wooden staff', 'Battle axe'] },
		{ id: 'off', label: 'Off hand', icon: 'shield', r: [38, 38, 52, 56], ideas: ['Round shield', 'Spell tome', 'Lantern'] }
	];
	const COLORS = { crimson: '#b02832', ember: '#d9622b', gold: '#d9a92b', moss: '#5c8a2e', teal: '#2a9c8f', azure: '#2a63c4', royal: '#4a2ab0', plum: '#8a2a7d', rose: '#d96b9a', umber: '#6b4a2e', ash: '#8a8a8a', ink: '#2e2e3a' };
	const ITEM_MODELS = [
		['Automatic', 3, 'Picks per slot'],
		['Pro Flash', 2, 'Faster'],
		['Pro', 4, 'Most detail']
	];
	const TEMPLATES = [
		{ id: 'idle', label: 'Idle', icon: 'person-standing', loop: true, frames: 8, text: 'Breathing gently in place, weight shifting slightly' },
		{ id: 'run', label: 'Run', icon: 'footprints', loop: true, frames: 8, text: 'Running forward with long strides and pumping arms' },
		{ id: 'jump', label: 'Jump', icon: 'move-up', loop: false, frames: 8, text: 'Crouching, then jumping straight up and landing' },
		{ id: 'slash', label: 'Slash', icon: 'sword', loop: false, frames: 6, text: 'A fast overhead slash with the main hand' },
		{ id: 'hurt', label: 'Hurt', icon: 'heart-crack', loop: false, frames: 4, text: 'Flinching back from a hit to the chest' },
		{ id: 'death', label: 'Death', icon: 'skull', loop: false, frames: 8, text: 'Staggering and falling backward to the ground' },
		{ id: 'cast', label: 'Cast', icon: 'wand-sparkles', loop: false, frames: 8, text: 'Raising both hands and releasing a spell' }
	];
	const MOVE_MODELS = [
		['Skeleton V3', 4, 'Default, follows the rig'],
		['V3', 6, 'Freer motion'],
		['Pixminimax', 5, 'Longer clips']
	];
	const SOURCES = [
		{ id: 'standing', label: 'Standing', move: 'walk', frames: 1 },
		{ id: 'walk', label: 'Walk', move: 'walk', frames: 8 },
		{ id: 'cross-punch', label: 'Cross punch', move: 'cross-punch', frames: 6 }
	];
	const POSE_IDEAS = ['Sitting', 'Kneeling', 'Riding', 'Lying down', 'Waving'];
	const STATE_MODELS = [
		['Pro', 2, 'Default'],
		['Pro Flash', 1, 'Faster'],
		['Pixen', 1, 'No reference image']
	];
	const EXISTING_STATES = ['standing', 'walk', 'cross-punch'];

	/* ---------------------------------------------------------------- state */
	const S = {
		step: null,
		phase: 'edit',
		more: false,
		ideas: false,
		steplist: false,
		naming: false,
		hoverSlot: null,
		arrived: 0,
		// character
		desc: '',
		ref: false,
		name: '',
		kind: '',
		build: '',
		prop: '',
		skin: '',
		cloth: 'Underwear',
		bodyTab: 'kind',
		preset: 'eight',
		facings: null,
		camera: 'Low top-down',
		size: 64,
		model: 'V3',
		frame: 'auto',
		outline: 'Default',
		detail: 'Default',
		seed: 'Random',
		promptMode: 'Description',
		angle: 'Profile',
		// item
		slot: 'head',
		idesc: '',
		iref: false,
		looks: 1,
		color: 'any',
		fit: 'Automatic',
		imodel: 'Automatic',
		iname: '',
		demo: P.get('demo') === '1',
		// move
		tpl: 'idle',
		mdesc: '',
		src: 'standing',
		srcFrame: 0,
		loop: true,
		frames: 8,
		framesTouched: false,
		mmodel: 'Skeleton V3',
		// state
		ssrc: 'walk',
		sframe: 3,
		sname: 'walk-pose',
		edit: false,
		instr: '',
		sref: false,
		smodel: 'Pro'
	};

	/* ---------------------------------------------------------------- helpers */
	const preset = () => PRESETS.find((p) => p.id === S.preset);
	const facings = () => S.facings || Object.fromEntries(ALL.map((d) => [d, !preset().on.includes(d) ? 'off' : preset().mirrors.includes(d) ? 'mirror' : 'drawn']));
	const drawnCount = () => Object.values(facings()).filter((v) => v === 'drawn').length;
	const onCount = () => Object.values(facings()).filter((v) => v !== 'off').length;
	const traits = () => ['kind', 'build', 'prop', 'skin'].map((k) => S[k]).filter(Boolean);
	const slot = () => SLOTS.find((s) => s.id === S.slot);
	const tpl = () => TEMPLATES.find((t) => t.id === S.tpl);
	const source = (id) => SOURCES.find((s) => s.id === id);
	const clip = (text, n = 34) => (text.length > n ? text.slice(0, n - 1).trimEnd() + '…' : text);
	const autoFrame = () => Math.round((S.size * 1.25) / 4) * 4;
	const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
	const nameIssue = () => {
		const n = S.sname.trim();
		if (!n) return 'Name the state first';
		if (EXISTING_STATES.includes(n.toLowerCase())) return `A move or State named ${n} already exists`;
		return '';
	};

	const gens = {
		character: () => CHAR_MODELS.find((m) => m[0] === S.model)[1] + (drawnCount() > 5 ? 1 : 0) + (S.size > 96 ? 1 : 0),
		item: () => ITEM_MODELS.find((m) => m[0] === S.imodel)[1] + (S.looks - 1),
		move: () => MOVE_MODELS.find((m) => m[0] === S.mmodel)[1] + (S.frames > 8 ? 1 : 0),
		state: () => (S.edit ? STATE_MODELS.find((m) => m[0] === S.smodel)[1] : 0)
	};

	/* ---------------------------------------------------------------- flows */
	const FLOWS = {
		character: {
			title: 'New character',
			back: 'Back to Characters',
			steps: [
				{
					id: 'look',
					label: 'Look',
					icon: 'pen-line',
					q: 'Describe your character',
					value: () => (S.desc.trim() ? clip(S.desc.trim()) : S.ref ? 'From a reference image' : null),
					needed: 'Describe it to continue',
					more: () => [S.outline, S.detail, S.seed, S.promptMode].filter((v, i) => v !== ['Default', 'Default', 'Random', 'Description'][i]).join(', ') || 'Default style'
				},
				{
					id: 'body',
					label: 'Body',
					icon: 'person-standing',
					q: 'Shape the body',
					value: () => [...traits(), S.cloth === 'Nothing worn' ? 'Nothing worn' : ''].filter(Boolean).join(' · ') || 'Any body, underwear'
				},
				{
					id: 'view',
					label: 'Game view',
					icon: 'compass',
					q: 'How will your game show it?',
					value: () => `${S.facings ? 'Custom ' + onCount() : preset().label} · ${S.size} px`,
					more: () => `${S.model} · ${S.frame === 'auto' ? 'Auto frame' : S.frame + ' px frame'}`
				}
			],
			open: 'look',
			facet: 'view',
			valid: () => !!(S.desc.trim() || S.ref),
			blocker: () => ({ text: 'Describe your character first', step: 'look' }),
			label: () => 'Create character',
			note: () => 'About 2 min. Keeps running if you leave.'
		},
		item: {
			title: 'New item',
			back: 'Back to Customize',
			steps: [
				{ id: 'where', label: 'Where', icon: 'crosshair', q: 'Where does it go?', value: () => slot().label },
				{
					id: 'what',
					label: 'What',
					icon: 'pen-line',
					q: 'What is it?',
					value: () => (S.idesc.trim() ? clip(S.idesc.trim(), 28) : null),
					needed: 'Describe it to continue',
					more: () => (S.imodel === 'Automatic' && S.fit === 'Automatic' ? 'Automatic' : `${S.fit} · ${S.imodel}`)
				},
				{
					id: 'looks',
					label: 'Looks',
					icon: 'layout-grid',
					q: 'How many designs to compare?',
					value: () => `${plural(S.looks, 'look')} · ${S.color === 'any' ? 'Any color' : S.color[0].toUpperCase() + S.color.slice(1)}`
				}
			],
			open: 'what',
			facet: 'where',
			valid: () => !S.demo && !!S.idesc.trim(),
			blocker: () => (S.demo ? { text: 'Items can’t be made for the demo character.' } : { text: 'Describe the item first', step: 'what' }),
			label: () => `Make ${slot().label.toLowerCase()} item`,
			note: () => 'About 3 min. You can keep working.'
		},
		move: {
			title: 'New move',
			back: 'Back to Customize',
			steps: [
				{
					id: 'move',
					label: 'Move',
					icon: 'activity',
					q: 'Which move?',
					value: () => (S.tpl === 'custom' ? (S.mdesc.trim() ? clip(S.mdesc.trim(), 26) : null) : tpl().label),
					needed: 'Describe the motion',
					more: () => S.mmodel
				},
				{
					id: 'start',
					label: 'Start',
					icon: 'flag',
					q: 'Start from which pose?',
					value: () => (S.src === 'standing' ? 'Standing' : `${source(S.src).label}, frame ${S.srcFrame + 1}`)
				},
				{ id: 'timing', label: 'Timing', icon: 'timer', q: 'How does it play?', value: () => `${S.loop ? 'Loops' : 'Plays once'} · ${S.frames} frames` }
			],
			open: 'move',
			facet: 'start',
			valid: () => S.tpl !== 'custom' || !!S.mdesc.trim(),
			blocker: () => ({ text: 'Describe the motion first', step: 'move' }),
			label: () => (S.tpl === 'custom' ? 'Generate move' : `Generate ${tpl().label}`),
			note: () => 'About 3 min · No items included'
		},
		state: {
			title: 'New state',
			back: 'Back to Customize',
			steps: [
				{
					id: 'pose',
					label: 'Pose',
					icon: 'pause',
					q: 'Which pose to keep?',
					value: () => (S.ssrc === 'standing' ? 'Standing' : `${source(S.ssrc).label}, frame ${S.sframe + 1}`)
				},
				{
					id: 'edit',
					label: 'Change',
					icon: 'wand-sparkles',
					q: 'Keep it, or change it?',
					value: () => (S.edit ? (S.instr.trim() ? 'Edit: ' + clip(S.instr.trim(), 22) : null) : 'Keep as is, free'),
					needed: 'Describe the change',
					more: () => (S.edit ? S.smodel : null)
				}
			],
			open: 'pose',
			facet: 'edit',
			valid: () => !nameIssue() && (!S.edit || !!S.instr.trim()),
			blocker: () => (nameIssue() ? { text: nameIssue() } : { text: 'Describe the change first', step: 'edit' }),
			label: () => (S.edit ? 'Generate state' : 'Create state'),
			note: () => (S.edit ? 'About 1 min. Shows in States until you review it.' : 'Free. Nothing is sent to PixelLab.')
		}
	};
	const F = FLOWS[FLOW];
	const stepOf = (id) => F.steps.find((s) => s.id === id);

	/* ---------------------------------------------------------------- still frames (no animation loops in tiles) */
	const sheets = new Map();
	const sheet = (id, move) => {
		const key = id + '/' + move;
		if (!sheets.has(key)) {
			const image = new Image();
			image.src = `${PD.PUBLIC}fixtures/s2/layers/${PD.ITEMS[id][0]}/${id}/main/${move}.png`;
			sheets.set(
				key,
				image.decode().then(
					() => image,
					() => null
				)
			);
		}
		return sheets.get(key);
	};
	const ROWS = { south: 0, east: 1, north: 2, west: 1 };
	async function still(canvas, { items = PD.OUTFIT, move = 'walk', frame = 0, dir = 'south', silhouette } = {}) {
		canvas.width = canvas.height = 64;
		canvas.classList.add('pd-pixels');
		const list = items.filter((id) => PD.ITEMS[id][2].includes(move)).sort((a, b) => PD.ITEMS[a][1] - PD.ITEMS[b][1]);
		const images = await Promise.all(list.map((id) => sheet(id, move)));
		const ctx = canvas.getContext('2d');
		ctx.imageSmoothingEnabled = false;
		ctx.clearRect(0, 0, 64, 64);
		if (dir === 'west') ctx.setTransform(-1, 0, 0, 1, 64, 0);
		for (const image of images) if (image) ctx.drawImage(image, frame * 64, ROWS[dir] * 64, 64, 64, 0, 0, 64, 64);
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		if (silhouette) {
			ctx.globalCompositeOperation = 'source-in';
			ctx.fillStyle = silhouette;
			ctx.fillRect(0, 0, 64, 64);
			ctx.globalCompositeOperation = 'source-over';
		}
	}
	/* The unborn subject: one flat, quiet neutral (muted over surface), so it never reads as a lit or glowing figure. */
	const muted = () => {
		const probe = document.createElement('span');
		probe.style.color = 'color-mix(in srgb, var(--bu-muted) 42%, var(--bu-surface))';
		document.body.append(probe);
		const color = getComputedStyle(probe).color;
		probe.remove();
		return color;
	};

	/* ---------------------------------------------------------------- small drawings */
	function compass(p) {
		const f = Object.fromEntries(ALL.map((d) => [d, !p.on.includes(d) ? 'off' : p.mirrors.includes(d) ? 'mir' : 'on']));
		const dots = ALL.map((d) => {
			const a = (ANGLE[d] * Math.PI) / 180;
			return `<circle class="${f[d]}" cx="${22 + 16 * Math.sin(a)}" cy="${22 + 16 * Math.cos(a)}" r="3.6"/>`;
		}).join('');
		return `<svg class="b-compass" viewBox="0 0 44 44" aria-hidden="true"><circle class="c" cx="22" cy="22" r="16"/>${dots}</svg>`;
	}
	/* A size-guide glyph for build and proportions: a diagram, not a preview of the result. */
	function bodyGlyph(kind) {
		const w = { Slender: 0.8, Broad: 1.25, Muscular: 1.15, Rounded: 1.3, Natural: 1, Chibi: 1 }[kind] ?? 1;
		const head = kind === 'Chibi' ? 9 : 5;
		const cx = 22;
		const tw = 10 * w;
		const hip = kind === 'Rounded' ? tw * 1.1 : kind === 'Muscular' ? tw * 0.75 : tw * 0.9;
		const top = 6 + head * 2 + 1;
		const legTop = kind === 'Chibi' ? 30 : 27;
		return `<svg class="b-glyph" viewBox="0 0 44 44" aria-hidden="true" fill="currentColor">
			<circle cx="${cx}" cy="${6 + head}" r="${head}"/>
			<path d="M${cx - tw / 2} ${top} h${tw} l${(hip - tw) / 2} ${legTop - top} h${-hip} z"/>
			<rect x="${cx - hip / 2}" y="${legTop}" width="${hip / 2 - 0.8}" height="${42 - legTop}"/>
			<rect x="${cx + 0.8}" y="${legTop}" width="${hip / 2 - 0.8}" height="${42 - legTop}"/></svg>`;
	}

	/* ---------------------------------------------------------------- track */
	function tab(step, compact) {
		const value = step.value();
		const current = step.id === S.step;
		const disabled = S.phase !== 'edit';
		return `<button class="bu-action b-tab" data-variant="tab" role="tab" type="button" data-go="${step.id}"
			aria-selected="${current}" aria-controls="tray" tabindex="${current ? 0 : -1}" ${disabled ? 'aria-disabled="true"' : ''}
			${compact ? '' : `title="${esc(step.label)}: ${esc(value ?? step.needed)}"`}>
			${icon(step.icon)}
			<span class="b-tab-text"><span class="b-tab-label">${esc(step.label)}</span>
			<span class="b-tab-value" ${value ? '' : 'data-needed'}>${esc(value ?? step.needed)}</span></span></button>`;
	}
	function renderTrack() {
		$('#track').innerHTML = F.steps.map((s) => tab(s)).join('<span class="b-link" aria-hidden="true"></span>');
		$('#track').toggleAttribute('aria-disabled', S.phase !== 'edit');
		$('#steplist').innerHTML = F.steps.map((s) => tab(s, true)).join('');
		$('#steplist').hidden = !S.steplist || S.phase !== 'edit';
		const i = F.steps.findIndex((s) => s.id === S.step);
		const st = F.steps[i];
		const prev = F.steps[i - 1];
		const next = F.steps[i + 1];
		const value = st.value();
		$('#ctrack').innerHTML =
			S.phase !== 'edit'
				? ''
				: `<button class="bu-action b-icon" type="button" data-go="${prev?.id ?? ''}" ${prev ? `aria-label="Previous step: ${prev.label}"` : 'aria-disabled="true" aria-label="Previous step"'}>${icon('chevron-left')}</button>
			<button class="bu-action b-cmid" type="button" data-act="steplist" aria-expanded="${S.steplist}" aria-label="Step ${i + 1} of ${F.steps.length}: ${st.label}, ${esc(value ?? st.needed)}. Show all steps">
				<span class="b-ctitle">${esc(st.label)} <span>· ${esc(value ?? st.needed)}</span></span>
				<span class="b-dots" aria-hidden="true">${F.steps.map((s) => `<i ${s.id === S.step ? 'data-on' : ''}></i>`).join('')}</span>
			</button>
			<button class="bu-action b-icon" type="button" data-go="${next?.id ?? ''}" ${next ? `aria-label="Next step: ${next.label}"` : 'aria-disabled="true" aria-label="Next step"'}>${icon('chevron-right')}</button>`;
		$('#ctrack').hidden = S.phase !== 'edit';
	}

	/* ---------------------------------------------------------------- tray: step content */
	function head(step) {
		const summary = step.more?.();
		const more =
			summary == null
				? ''
				: `<button class="bu-action b-quiet" type="button" data-act="more" aria-expanded="${S.more}">
					${icon(S.more ? 'check' : 'sliders-horizontal')}${S.more ? 'Done' : `More options <span class="b-val">· ${esc(summary)}</span>`}</button>`;
		const q = S.more ? `More options <small>${esc(step.label)}</small>` : esc(step.q);
		return `<div class="b-step-head"><h2 class="b-q" id="q">${q}</h2>${more}</div>`;
	}
	const tileBtn = (attrs, pressed, inner, size = '') =>
		`<button class="bu-tile b-tile" ${size ? `data-size="${size}"` : ''} type="button" ${attrs} aria-pressed="${pressed}">${pressed ? `<span class="bu-tile-check">${icon('check')}</span>` : ''}${inner}</button>`;
	const seg = (name, options, value, label) =>
		`<div class="b-row"><span class="b-row-label" id="l-${name}">${label}</span><div class="bu-segmented b-seg" role="radiogroup" aria-labelledby="l-${name}">${options
			.map(
				(o) =>
					`<label class="bu-segment"><input type="radio" name="${name}" value="${esc(o)}" ${String(o) === String(value) ? 'checked' : ''} data-set="${name}"><span class="bu-segment-face">${esc(o)}</span></label>`
			)
			.join('')}</div></div>`;
	const modelTiles = (models, key) =>
		`<div class="b-row"><span class="b-row-label">AI model</span><div class="b-tiles" role="group" aria-label="AI model">${models
			.map(([m, g, cap]) => tileBtn(`data-pick="${key}" data-val="${m}"`, S[key] === m, `<span class="bu-tile-label">${m}</span><span class="b-tile-cap">~${g} gens · ${cap}</span>`, 'word'))
			.join('')}</div></div>`;
	function describe({ key, max, placeholder, ideas, refKey, label }) {
		const value = S[key];
		const ref = refKey && S[refKey];
		return `<div class="b-field">
			<label class="pd-sr" for="desc">${label}</label>
			<textarea class="bu-input b-desc" id="desc" data-text="${key}" maxlength="${max}" placeholder="${esc(placeholder)}" spellcheck="true">${esc(value)}</textarea>
			<div class="b-tools-row">
				${ideas ? `<button class="bu-action b-quiet" type="button" data-act="ideas" aria-expanded="${S.ideas}">${icon('lightbulb')}Ideas</button>` : ''}
				${
					refKey
						? ref
							? `<button class="bu-action b-chip b-refchip" data-variant="outline" type="button" data-act="unref" aria-label="Remove reference image">${icon('image')}Reference ${icon('x')}</button>`
							: `<button class="bu-action b-quiet" type="button" data-act="ref">${icon('image-plus')}Reference</button>`
						: ''
				}
				${S.ideas && ideas ? `<div class="b-chips" role="group" aria-label="Ideas">${ideas}</div>` : ''}
				<span class="b-count" id="count">${value.length} / ${max}</span>
			</div></div>`;
	}
	const chip = (attrs, text, ic) => `<button class="bu-action b-chip" data-variant="outline" type="button" ${attrs}>${ic ? icon(ic) : ''}${esc(text)}</button>`;

	const STEP = {
		/* ---- New character ---- */
		look: () =>
			S.more
				? `<div class="b-more-grid">
					${seg('outline', ['Default', 'Black', 'Selective', 'None'], S.outline, 'Outline')}
					${seg('detail', ['Default', 'Low', 'Medium', 'High'], S.detail, 'Detail')}
					${seg('seed', ['Random', 'Fixed'], S.seed, 'Seed')}
					${seg('promptMode', ['Description', 'Exact prompt'], S.promptMode, 'Edit')}
					<div class="b-row"><span class="b-row-label">Prompt</span>
						<button class="bu-action b-chip" data-variant="outline" type="button">${icon('sparkles')}Enhance · ~0.05 gens</button>
						<button class="bu-action b-chip" data-variant="outline" type="button">${icon('copy')}Copy</button></div>
				</div>`
				: describe({
						key: 'desc',
						max: 2000,
						label: S.promptMode === 'Exact prompt' ? 'Exact prompt' : 'Describe your character',
						placeholder: 'A freckled elf with a kind face',
						refKey: 'ref',
						ideas:
							chip('data-act="surprise"', 'Surprise me', 'dices') +
							LOOK_IDEAS.map(([t]) => chip(`data-idea="${esc(t)}"`, t)).join('') +
							chip('data-act="copyfrom"', 'Copy a character’s setup', 'users')
					}),
		body: () => {
			const tabs = Object.entries(TRAITS)
				.map(
					([k, t]) =>
						`<button class="bu-action b-subtab" data-variant="tab" type="button" data-sub="${k}" aria-pressed="${S.bodyTab === k}"><span>${t.label}</span><span>${esc(S[k] || 'Not set')}</span></button>`
				)
				.join('');
			const k = S.bodyTab;
			const t = TRAITS[k];
			let tiles;
			if (k === 'skin')
				tiles = `<div class="b-swatches" role="group" aria-label="Skin">${['', ...t.options]
					.map(
						(o, i) =>
							`<button class="bu-action b-swatch-tile" type="button" data-trait="skin" data-val="${esc(o)}" aria-pressed="${S.skin === o}">${
								o ? `<span class="dot" style="--swatch:${SKIN[i - 1]}"></span>` : `<span class="dot" style="--swatch:transparent;border-style:dashed"></span>`
							}${o || 'Not set'}</button>`
					)
					.join('')}</div>`;
			else
				tiles = `<div class="b-tiles" role="group" aria-label="${t.label}">${(k === 'cloth' ? t.options : ['', ...t.options])
					.map((o) =>
						tileBtn(
							`data-trait="${k}" data-val="${esc(o)}"`,
							S[k] === o,
							k === 'build' || k === 'prop'
								? `<span class="bu-tile-art">${o ? bodyGlyph(o) : icon('circle-dashed')}</span><span class="bu-tile-label">${o || 'Not set'}</span>`
								: `<span class="bu-tile-label">${o || 'Not set'}</span>`,
							k === 'build' || k === 'prop' ? '' : 'word'
						)
					)
					.join('')}</div>`;
			return `<div class="b-subtabs" role="group" aria-label="Body facets">${tabs}</div>${tiles}`;
		},
		view: () => {
			if (S.more) {
				const f = facings();
				const grid = ['north-west', 'north', 'north-east', 'west', null, 'east', 'south-west', 'south', 'south-east']
					.map((d) =>
						d
							? `<button class="bu-action" data-variant="tile" type="button" data-facing="${d}" aria-pressed="${f[d] !== 'off'}" ${f[d] === 'mirror' ? 'data-mirror' : ''} aria-label="${d}: ${f[d] === 'off' ? 'off' : f[d] === 'mirror' ? 'mirrored' : 'drawn'}">${SHORT[d]}</button>`
							: `<span>${onCount()} on</span>`
					)
					.join('');
				return `<div class="b-more-grid">
					${modelTiles(CHAR_MODELS, 'model')}
					<div class="b-row"><span class="b-row-label">Frame</span>
						<div class="b-stepper"><button class="bu-action b-icon" type="button" data-act="frame-" aria-label="Smaller frame">${icon('minus')}</button>
						<output>${S.frame === 'auto' ? `Auto · ${autoFrame()} px` : S.frame + ' px'}</output>
						<button class="bu-action b-icon" type="button" data-act="frame+" aria-label="Larger frame">${icon('plus')}</button></div></div>
					<div class="b-row"><span class="b-row-label">Facings</span><div class="b-facings" role="group" aria-label="Facings: press to cycle drawn, mirrored, off">${grid}</div>
						<span class="b-note">Solid: drawn. Dashed: mirrored from the opposite side, which costs less.</span></div>
					${S.preset === 'side' ? seg('angle', ['Profile', 'Slight turn', 'Three-quarter'], S.angle, 'Facing angle') : ''}
				</div>`;
			}
			return `<div class="b-tiles" role="group" aria-label="Directions">${PRESETS.map((p) =>
				tileBtn(
					`data-preset="${p.id}"`,
					!S.facings && S.preset === p.id,
					`<span class="bu-tile-art">${compass(p)}</span><span class="bu-tile-label">${p.label}</span><span class="b-tile-cap">${p.on.length - p.mirrors.length} drawn${p.mirrors.length ? `, ${p.mirrors.length} mirrored` : ''}</span>`,
					'wide'
				)
			).join('')}</div>
			<div class="b-pair">${seg('camera', CAMERAS, S.camera, 'Camera')}${seg('size', [...SIZES.map((n) => n + ' px')], S.size + ' px', 'Body size')}</div>`;
		},

		/* ---- New item ---- */
		where: () =>
			`<div class="b-tiles" role="group" aria-label="Slot">${SLOTS.map((s) =>
				tileBtn(`data-slot="${s.id}"`, S.slot === s.id, `<span class="bu-tile-art">${s.svg ?? icon(s.icon)}</span><span class="bu-tile-label">${s.label}</span>`, 'slot')
			).join('')}${tileBtn('data-act="addslot"', false, `<span class="bu-tile-art">${icon('plus')}</span><span class="bu-tile-label">Add slot</span>`, 'slot').replace('bu-tile b-tile', 'bu-tile b-tile" data-variant="add')}</div>
			<p class="b-prompt-line">Or point at the body on the stage.</p>`,
		what: () => {
			if (S.demo)
				return `<div class="bu-notice" data-size="compact" data-tone="neutral">${icon('info')}<div class="bu-notice-content"><strong>This is the demo character</strong>Items are made for your own characters. Create one, or copy the demo body to dress it.</div></div>
				<div class="b-row" style="margin-top:12px">${chip('', 'Create your character', 'user-plus')}${chip('', 'Copy the demo body', 'copy')}</div>`;
			if (S.more)
				return `<div class="b-more-grid">
					${seg('fit', ['Automatic', 'Direct edit', 'Skeleton fit'], S.fit, 'Fit method')}
					${modelTiles(ITEM_MODELS, 'imodel')}
					<div class="b-row"><label class="b-row-label" for="iname">Name</label><input class="bu-input" id="iname" data-text="iname" style="max-width:320px" placeholder="${esc(S.idesc.trim() ? S.idesc.trim().replace(/^./, (c) => c.toUpperCase()) : 'From the description')}" value="${esc(S.iname)}"></div>
					<p class="b-mono">Plan: 1 standing design, posed onto Walk and Cross punch · 64 px canvas · joint check included</p>
					<div class="b-row">${chip('', 'Import items instead', 'folder-input')}</div>
				</div>`;
			return describe({
				key: 'idesc',
				max: 600,
				label: 'What is it?',
				placeholder: `${slot().ideas[0]}`,
				refKey: 'iref',
				ideas: slot().ideas.map((t) => chip(`data-idea="${esc(t)}"`, t)).join('')
			});
		},
		looks: () =>
			`<div class="b-tiles" role="group" aria-label="Looks">${[1, 2, 3, 4]
				.map((n) =>
					tileBtn(
						`data-looks="${n}"`,
						S.looks === n,
						`<span class="bu-tile-art"><span style="font:600 28px/1 var(--bu-font)">${n}</span></span><span class="bu-tile-label">${n === 1 ? '1 look' : n + ' looks'}</span><span class="b-tile-cap">${n === 1 ? 'Make it now' : `+${n - 1} gens, pick one`}</span>`
					)
				)
				.join('')}</div>
			<div class="b-row" style="margin-top:10px"><span class="b-row-label" id="l-color">Color</span><div class="b-colors" role="group" aria-labelledby="l-color">
				<button class="b-color" data-any type="button" data-color="any" aria-pressed="${S.color === 'any'}">Any</button>
				${Object.entries(COLORS)
					.map(([k, hex]) => `<button class="b-color" type="button" data-color="${k}" aria-pressed="${S.color === k}" aria-label="${k}" title="${k}"><i style="--swatch:${hex}"></i></button>`)
					.join('')}</div></div>`,

		/* ---- New move ---- */
		move: () => {
			if (S.more)
				return `<div class="b-more-grid">
					${modelTiles(MOVE_MODELS, 'mmodel')}
					<div class="b-row"><span class="b-row-label">Templates</span>${chip('', 'Browse more templates', 'library')}</div>
					<div class="b-row"><span class="b-row-label">Frames</span>${chip('', 'Set start and end frames per direction', 'git-commit-horizontal')}</div>
					<p class="b-mono">Skeleton V3 on the stored rig · 4 directions · start pose kept · no items posed</p>
					<div class="b-row">${chip('', 'Import moves instead', 'folder-input')}</div>
				</div>`;
			const tiles = TEMPLATES.map((t) =>
				tileBtn(`data-tpl="${t.id}"`, S.tpl === t.id, `<span class="bu-tile-art">${icon(t.icon)}</span><span class="bu-tile-label">${t.label}</span><span class="b-tile-cap">${t.loop ? 'Loops' : 'Once'} · ${t.frames} frames</span>`)
			).join('');
			const custom = tileBtn(`data-tpl="custom"`, S.tpl === 'custom', `<span class="bu-tile-art">${icon('pen-line')}</span><span class="bu-tile-label">Describe</span><span class="b-tile-cap">Your own motion</span>`);
			const below =
				S.tpl === 'custom'
					? `<div style="margin-top:10px">${describe({ key: 'mdesc', max: 900, label: 'Describe the motion', placeholder: 'A slow bow with one hand on the chest' })}</div>`
					: `<p class="b-prompt-line">Template: <strong>${esc(tpl().text)}</strong>. Describe body motion only; weapons come from items.</p>`;
			return `<div class="b-tiles" role="radiogroup" aria-label="Move templates">${tiles}${custom}</div>${below}`;
		},
		start: () => sourcePicker('src', 'srcFrame', true),
		timing: () =>
			`${seg('loop', ['Loops', 'Plays once'], S.loop ? 'Loops' : 'Plays once', 'Playback')}
			<div class="b-row" style="margin-top:12px"><span class="b-row-label">Frames</span>
				<div class="b-stepper"><button class="bu-action b-icon" type="button" data-act="frames-" aria-label="Fewer frames">${icon('minus')}</button>
				<output>${S.frames} frames</output><button class="bu-action b-icon" type="button" data-act="frames+" aria-label="More frames">${icon('plus')}</button></div>
				${S.framesTouched ? `<button class="bu-action b-quiet" type="button" data-act="frames0">Default (${tpl()?.frames ?? 8})</button>` : `<span class="b-note">Default for ${esc(S.tpl === 'custom' ? 'Skeleton V3' : tpl().label)}</span>`}</div>
			<p class="b-prompt-line">Loop only changes how exports repeat it; you can switch it later for free.</p>`,

		/* ---- New state ---- */
		pose: () => sourcePicker('ssrc', 'sframe', false),
		edit: () => {
			if (S.more && S.edit) return `<div class="b-more-grid">${modelTiles(STATE_MODELS, 'smodel')}</div>`;
			const choice = `<div class="b-tiles" role="radiogroup" aria-label="Keep or change">
				${tileBtn('data-edit="0"', !S.edit, `<strong>Keep this pose</strong><span class="b-tile-cap">Free. A copy of the frame you see.</span>`, 'big')}
				${tileBtn('data-edit="1"', S.edit, `<strong>Edit this pose</strong><span class="b-tile-cap">Paid. Describe what to change.</span>`, 'big')}</div>`;
			if (!S.edit) return choice;
			return `<div class="b-row" style="margin-bottom:10px">${chip('data-edit="0"', 'Keep it free instead', 'undo-2')}</div>${describe({
				key: 'instr',
				max: 500,
				label: 'Instructions',
				placeholder: 'Sitting on the ground, legs crossed',
				refKey: 'sref',
				ideas: POSE_IDEAS.map((t) => chip(`data-idea="${esc(t)}"`, t)).join('')
			})}`;
		}
	};
	function sourcePicker(key, frameKey, isMove) {
		const src = source(S[key]);
		const tiles = SOURCES.map((s) =>
			tileBtn(`data-src="${s.id}" data-key="${key}"`, S[key] === s.id, `<span class="bu-tile-art"><canvas data-still="${s.move}" data-frame="${s.id === 'standing' ? 0 : 2}"></canvas></span><span class="bu-tile-label">${s.label}</span>`)
		).join('');
		const stepper =
			src.frames > 1
				? `<div class="b-stepper" role="group" aria-label="Frame"><button class="bu-action b-icon" type="button" data-act="sf-" data-key="${frameKey}" aria-label="Previous frame">${icon('chevron-left')}</button>
					<output>Frame ${S[frameKey] + 1} of ${src.frames}</output>
					<button class="bu-action b-icon" type="button" data-act="sf+" data-key="${frameKey}" aria-label="Next frame">${icon('chevron-right')}</button></div>`
				: `<span class="b-note">One frame</span>`;
		return `<div class="b-tiles" role="radiogroup" aria-label="${isMove ? 'Start from' : 'Source'}">${tiles}</div>
			<div class="b-row" style="margin-top:10px"><span class="b-row-label">Frame</span>${stepper}</div>`;
	}

	/* ---------------------------------------------------------------- tray: progress and results */
	function progressStep() {
		if (FLOW === 'character') {
			const dirs = ['south', 'south-east', 'east', 'north-east', 'north', 'north-west', 'west', 'south-west'].filter((d) => facings()[d] !== 'off');
			const cells = dirs
				.map((d) => {
					const at = arrivedOrder().indexOf(d);
					const has = at > -1 && at < S.arrived;
					return `<div class="b-frame" ${has ? '' : 'data-wait'}><div>${has ? `<canvas data-frame-dir="${d}"></canvas>` : ''}</div>${SHORT[d]}</div>`;
				})
				.join('');
			return `<div class="b-progress">
				<div class="b-step-head"><h2 class="b-q" id="q">Creating ${esc(S.name.trim() || 'Character')}</h2></div>
				<ol class="b-phases"><li aria-current="step"><span class="bu-spinner" aria-hidden="true"></span>Draw</li><li>${icon('circle')}Save</li></ol>
				<div class="b-frames" aria-label="Standing frames arriving">${cells}</div></div>`;
		}
		if (FLOW === 'item')
			return `<div class="b-progress">
				<div class="b-step-head"><h2 class="b-q" id="q">Making it in ${esc(slot().label)}</h2></div>
				<div class="b-made"><div class="bu-tile"><div class="bu-tile-art"><span class="bu-ring spin" aria-hidden="true"></span></div><span class="bu-tile-label">${esc(clip(S.iname || S.idesc.trim(), 14))}</span></div>
				<p class="b-note" style="font-size:14px">It waits in its Wardrobe tile. Review it there when it’s ready; nothing is worn until you keep it.</p></div></div>`;
		if (FLOW === 'move')
			return `<div class="b-progress">
				<div class="b-step-head"><h2 class="b-q" id="q">Generating ${esc(S.tpl === 'custom' ? 'move' : tpl().label)}</h2></div>
				<ol class="b-phases"><li aria-current="step"><span class="bu-spinner" aria-hidden="true"></span>Animate</li><li>${icon('circle')}Check</li><li>${icon('circle')}Save</li></ol>
				<div class="b-row">${['S', 'E', 'N', 'W'].map((d, i) => `<span class="bu-badge"><span class="bu-ring" style="--p:${[70, 45, 20, 0][i]}" aria-hidden="true"></span>${d}</span>`).join('')}</div>
				<p class="b-note">Moves shows its status. You review it before it’s kept.</p></div>`;
		return S.edit
			? `<div class="b-progress"><div class="b-step-head"><h2 class="b-q" id="q">Generating ${esc(S.sname)}</h2></div>
				<ol class="b-phases"><li aria-current="step"><span class="bu-spinner" aria-hidden="true"></span>Edit pose</li><li>${icon('circle')}Review</li></ol>
				<p class="b-note">It shows in States until you review it.</p></div>`
			: `<div class="b-progress"><div class="b-step-head"><h2 class="b-q" id="q">Saved</h2></div>
				<div class="bu-notice" data-size="compact" data-tone="success">${icon('circle-check')}<div class="bu-notice-content">${esc(S.sname)} is in States. Nothing was sent to PixelLab.</div></div></div>`;
	}
	const arrivedOrder = () => ['south', 'east', 'north', 'west'].filter((d) => facings()[d] !== 'off');
	function resultStep() {
		return `<div class="b-progress">
			<div class="b-step-head"><h2 class="b-q" id="q">Ready</h2></div>
			<div class="bu-notice" data-size="compact" data-tone="success">${icon('circle-check')}<div class="bu-notice-content">Every direction passed alignment, frame and direction checks.</div></div>
			<div class="bu-notice" data-size="compact" data-tone="warning">${icon('triangle-alert')}<div class="bu-notice-content">North-west has 3 stray pixels near the left hand. Inspect shows where.</div></div></div>`;
	}

	/* ---------------------------------------------------------------- action column */
	function renderAct() {
		const act = $('#act');
		if (S.phase === 'progress') {
			act.innerHTML =
				FLOW === 'character'
					? `<p class="b-note">About ${Math.max(1, 2 - Math.floor(S.arrived / 2))} min left. Keeps running if you leave; Characters shows its progress.</p>
						<button class="bu-btn b-second" type="button" data-act="leave">Back to Characters</button>`
					: FLOW === 'item'
						? `<button class="bu-action b-go" data-variant="primary" type="button" data-act="leave">Back to Customize</button>
							<button class="bu-btn b-second" type="button" data-act="another">${icon('plus')}Make another ${esc(slot().label.toLowerCase())} item</button>`
						: `<p class="b-note">${FLOW === 'move' ? 'About 3 min left. Keeps running if you leave.' : S.edit ? 'About 1 min left.' : ''}</p>
							<button class="bu-action b-go" data-variant="primary" type="button" data-act="leave">Back to Customize</button>`;
		} else if (S.phase === 'result') {
			act.innerHTML = `<button class="bu-action b-go" data-variant="primary" type="button" data-act="open">Open character</button>
				<button class="bu-btn b-second" data-variant="quiet" type="button" data-act="again">Create another</button>`;
		} else {
			const ok = F.valid();
			const g = gens[FLOW]();
			const cost = g ? ` <span class="b-cost">· ~${g} gen${g === 1 ? '' : 's'}</span>` : '';
			const block = !ok && F.blocker();
			const here = block && block.step && block.step !== S.step;
			act.innerHTML = `<p class="b-note" id="act-note">${
				ok ? esc(F.note()) : `${esc(block.text)}${here ? ` <button type="button" data-go="${block.step}">Go to ${esc(stepOf(block.step).label)}</button>` : ''}`
			}</p>
				<button class="bu-action b-go" data-variant="primary" type="button" data-act="go" aria-describedby="act-note" ${ok ? '' : 'aria-disabled="true"'}>${esc(F.label())}${cost}</button>`;
		}
		PD.icons();
	}

	/* ---------------------------------------------------------------- stage */
	const hero = $('#hero');
	hero.innerHTML = '<canvas id="actor"></canvas><canvas id="refc" hidden></canvas><div id="overlay"></div><div class="b-plate" id="plate"></div>';
	const heroActor = PD.actor($('#actor'), {
		items: FLOW === 'character' ? PD.BARE : PD.OUTFIT,
		silhouette: FLOW === 'character' ? muted() : null,
		playing: false,
		frame: 0
	});
	let refActor = null;
	let lineups = null;

	function floorSvg(cell) {
		const rx = cell * 0.3;
		const aspect = { 'Low top-down': 3.4, 'High top-down': 2.2, Side: 8 }[S.camera];
		const ry = rx / aspect;
		const pad = 26;
		const w = 2 * (rx + pad);
		const h = 2 * (ry + pad);
		const cx = w / 2;
		const cy = h / 2;
		const f = facings();
		const marks = ALL.filter((d) => f[d] !== 'off')
			.map((d) => {
				const a = (ANGLE[d] * Math.PI) / 180;
				const x = cx + rx * Math.sin(a);
				const y = cy - ry * Math.cos(a);
				const ox = Math.sin(a) * 14;
				const oy = -Math.cos(a) * 14 * Math.max(0.35, ry / rx);
				return f[d] === 'drawn'
					? `<line class="drawn" x1="${x}" y1="${y}" x2="${x + ox}" y2="${y + oy}"/><circle class="drawn-dot" cx="${x}" cy="${y}" r="3.5"/>`
					: `<line class="mirror" x1="${x}" y1="${y}" x2="${x + ox}" y2="${y + oy}"/><circle class="mirror-dot" cx="${x}" cy="${y}" r="3.5"/>`;
			})
			.join('');
		return `<svg class="b-floor" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}"/>${marks}</svg>`;
	}

	function renderStage() {
		const cell = parseFloat(getComputedStyle(hero).getPropertyValue('--cell')) || 384;
		const overlay = $('#overlay');
		let html = '';
		let plate = '';
		if (FLOW === 'character') {
			const showRef = S.ref && S.phase === 'edit';
			$('#refc').hidden = !showRef;
			$('#actor').hidden = showRef;
			if (showRef && !refActor) refActor = PD.actor($('#refc'), { items: PD.OUTFIT, playing: false, frame: 0 });
			if (S.phase === 'result') {
				heroActor.set({ silhouette: null, playing: !reduced });
				html += `<div class="b-lineup" data-side="left"><canvas id="lw"></canvas><canvas id="ln"></canvas></div><div class="b-lineup" data-side="right"><canvas id="le"></canvas></div><span class="pd-ring"></span>`;
			} else if (S.phase === 'progress') {
				heroActor.set({ silhouette: S.arrived > 0 ? null : muted(), playing: false });
				html += floorSvg(cell);
			} else {
				heroActor.set({ silhouette: muted(), playing: false });
				html += floorSvg(cell);
			}
			const name = S.name.trim();
			const sub = showRef
				? 'Showing your reference image'
				: S.phase === 'result'
					? `${S.size} px · ${onCount()} directions · Walk`
					: S.phase === 'progress'
						? `Drawing ${onCount()} directions`
						: [...traits(), `${S.size} px body`, `${drawnCount()} drawn${onCount() - drawnCount() ? `, ${onCount() - drawnCount()} mirrored` : ''}`].join(' · ');
			plate = nameplate(name || 'Character', !name, S.phase === 'edit', sub);
		} else {
			const subject = FLOW === 'item' ? null : FLOW === 'move' ? source(S.src) : source(S.ssrc);
			if (subject) heroActor.set({ move: subject.move, frame: subject.id === 'standing' ? 0 : FLOW === 'move' ? S.srcFrame : S.sframe, playing: false });
			html += '<span class="pd-ring"></span>';
			if (FLOW === 'item') {
				const shown = S.hoverSlot && S.hoverSlot !== S.slot ? SLOTS.find((s) => s.id === S.hoverSlot) : null;
				const r = slot().r;
				const box = (rr) => `left:${(rr[0] / 64) * 100}%;top:${(rr[1] / 64) * 100}%;width:${((rr[2] - rr[0]) / 64) * 100}%;height:${((rr[3] - rr[1]) / 64) * 100}%`;
				const swatch = S.color !== 'any' ? `<i style="--swatch:${COLORS[S.color]}"></i>` : '';
				const label = S.phase === 'progress' ? `${esc(clip(S.iname || S.idesc.trim(), 22))} · making` : `New ${esc(slot().label.toLowerCase())} item`;
				html += `<div class="b-slot" ${S.phase === 'progress' ? 'data-making' : ''} style="${box(r)}"><span class="b-slot-label bu-floating">${swatch}${label}</span></div>`;
				if (shown) html += `<div class="b-slot" data-hover style="${box(shown.r)}"></div>`;
				if (S.looks > 1 && S.phase === 'edit')
					html += `<div class="b-looks" aria-hidden="true">${Array.from({ length: S.looks - 1 }, (_, i) => `<span class="b-look">Look ${i + 2}</span>`).join('')}</div>`;
				plate = nameplate(S.demo ? 'Adventurer (demo)' : 'Adventurer', false, false, S.phase === 'progress' ? 'Making 1 item' : 'Wearing 5 items');
			} else if (FLOW === 'move') {
				const pose = S.src === 'standing' ? 'Standing' : `${source(S.src).label} frame ${S.srcFrame + 1}`;
				plate = nameplate('Adventurer', false, false, S.phase === 'progress' ? `Animating from ${pose}` : `Start pose: ${pose} · has Walk, Cross punch`);
			} else {
				const issue = nameIssue();
				plate = nameplate(S.sname, false, S.phase === 'edit', issue || (S.edit ? 'State · edits start from this frame' : 'State · this exact frame, copied'), true, issue);
			}
		}
		overlay.innerHTML = html;
		if (!S.naming) $('#plate').innerHTML = plate;
		hero.toggleAttribute('data-pick', FLOW === 'item' && S.step === 'where' && S.phase === 'edit');
		if (S.phase === 'result' && !lineups) {
			lineups = true;
		}
		if (S.phase === 'result') {
			for (const [id, dir] of [
				['lw', 'west'],
				['ln', 'north'],
				['le', 'east']
			])
				PD.actor($('#' + id), { items: PD.BARE, dir, playing: !reduced });
		}
		PD.icons();
	}
	function nameplate(name, placeholder, editable, sub, required, issue) {
		const btn = editable
			? `<button class="bu-action b-name" type="button" data-act="rename" ${placeholder ? 'data-placeholder' : ''} aria-label="${required ? 'State name' : 'Name'}: ${esc(name)}${placeholder ? ' (optional)' : ''}. Rename">${esc(name)}${icon('pencil')}</button>`
			: `<span class="b-name pd-display">${esc(name)}</span>`;
		return `${btn}<span class="b-sub" ${issue ? 'data-tone="danger"' : ''}>${esc(sub)}</span>`;
	}

	/* ---------------------------------------------------------------- layout: the hero stands on the floor above the tray */
	function layout() {
		const W = innerWidth;
		const H = innerHeight;
		const bar = $('.b-bar').getBoundingClientRect().bottom;
		const tray = $('#tray').getBoundingClientRect();
		const side = tray.top <= bar + 2 && tray.left > 0;
		const stage = side ? { l: 0, r: tray.left, t: bar, b: H } : { l: 0, r: W, t: bar, b: tray.top };
		const short = H <= 500;
		const block = short ? 46 : W <= 700 ? 60 : 66; /* nameplate: name and one caption line */
		const sw = stage.r - stage.l;
		const silhouette = FLOW === 'character' && S.phase !== 'result';
		const below = (cell) => (silhouette ? (cell * 0.3) / { 'Low top-down': 3.4, 'High top-down': 2.2, Side: 8 }[S.camera] + 8 : cell * 0.07);
		const room = (cell, frac) => {
			const gap = Math.round(below(cell)) + (short ? 2 : 6);
			const feet = stage.b - gap - block - (short ? 4 : 10);
			return { cell, gap, feet, top: feet - cell * frac };
		};
		let fit;
		if (silhouette) {
			/* True relative size: an 84 px body fills the stage, so 48 to 96 px compare honestly; 128 px is clamped to the stage. */
			let cell = ((((stage.b - stage.t - block - 40) * 0.9 * S.size) / 84) * 64) / 45;
			fit = room(Math.min(cell, sw * 1.2), 45 / 64);
			while (fit.top < stage.t - 12 && fit.cell > 40) fit = room(fit.cell * 0.96, 45 / 64);
		} else {
			for (let s = Math.max(1, Math.floor((sw * 0.7) / 32)); s >= 1; s--) {
				fit = room(64 * s, 50 / 64);
				if (fit.top >= stage.t + 12) break;
			}
		}
		hero.style.setProperty('--cell', fit.cell + 'px');
		hero.style.setProperty('--hx', (stage.l + stage.r) / 2 + 'px');
		hero.style.setProperty('--hy', fit.feet + 'px');
		hero.style.setProperty('--plate-gap', fit.gap + 'px');
		renderStage();
	}

	/* ---------------------------------------------------------------- render */
	function renderStep() {
		const el = $('#step');
		if (S.phase === 'progress') el.innerHTML = progressStep();
		else if (S.phase === 'result') el.innerHTML = resultStep();
		else {
			const st = stepOf(S.step);
			el.innerHTML = head(st) + `<div class="b-body" id="body">${STEP[S.step]()}</div>`;
		}
		el.querySelectorAll('canvas[data-still]').forEach((c) => still(c, { move: c.dataset.still, frame: +c.dataset.frame }));
		el.querySelectorAll('canvas[data-frame-dir]').forEach((c) => still(c, { items: PD.BARE, dir: c.dataset.frameDir }));
		PD.icons();
	}
	function render() {
		document.body.dataset.flow = FLOW;
		document.body.dataset.phase = S.phase;
		$('#title').textContent = S.phase === 'result' ? 'Character ready' : F.title;
		$('#back').setAttribute('aria-label', F.back);
		renderTrack();
		renderStep();
		renderAct();
		layout();
	}
	const light = () => {
		renderTrack();
		renderAct();
		renderStage();
	};
	const say = (text) => ($('#live').textContent = text);

	function go(id) {
		if (!id || S.phase !== 'edit' || !stepOf(id)) return;
		S.step = id;
		S.more = false;
		S.ideas = false;
		S.steplist = false;
		render();
		say(`${stepOf(id).label}: ${stepOf(id).q}`);
	}

	/* ---------------------------------------------------------------- events */
	document.addEventListener('click', (event) => {
		const t = event.target.closest('button, [data-act]');
		if (!t) return;
		const d = t.dataset;
		if (t.getAttribute('aria-disabled') === 'true' && d.act !== 'go') return;
		if ('go' in d && t.closest('#track, #steplist, #ctrack, .b-note')) return go(d.go);
		if (d.preset) {
			S.preset = d.preset;
			S.facings = null;
			S.camera = preset().camera;
		}
		if (d.trait) S[d.trait] = d.val;
		if (d.sub) S.bodyTab = d.sub;
		if (d.slot) S.slot = d.slot;
		if (d.looks) S.looks = +d.looks;
		if (d.color) S.color = d.color;
		if (d.tpl) {
			S.tpl = d.tpl;
			const t2 = tpl();
			if (t2) {
				S.loop = t2.loop;
				if (!S.framesTouched) S.frames = t2.frames;
			}
		}
		if (d.src) {
			S[d.key] = d.src;
			if (d.key === 'src') S.srcFrame = d.src === 'standing' ? 0 : source(d.src).frames - 1;
			else {
				S.sframe = d.src === 'standing' ? 0 : source(d.src).frames - 1;
				S.sname = `${d.src}-pose`;
			}
		}
		if (d.edit) {
			S.edit = d.edit === '1';
			S.more = false;
		}
		if (d.pick) S[d.pick] = d.val;
		if (d.facing) {
			const f = { ...facings() };
			const mirrorable = ['west', 'north-west', 'south-west'].includes(d.facing);
			f[d.facing] = f[d.facing] === 'drawn' ? (mirrorable ? 'mirror' : 'off') : f[d.facing] === 'mirror' ? 'off' : 'drawn';
			if (Object.values(f).some((v) => v !== 'off')) S.facings = f;
		}
		if (d.idea) {
			const key = FLOW === 'character' ? 'desc' : FLOW === 'item' ? 'idesc' : 'instr';
			S[key] = FLOW === 'character' ? LOOK_IDEAS.find(([n]) => n === d.idea)[1] : d.idea;
			if (FLOW === 'state' && d.idea === 'Riding') S.sname = 'riding';
		}
		switch (d.act) {
			case 'more':
				S.more = !S.more;
				S.ideas = false;
				break;
			case 'ideas':
				S.ideas = !S.ideas;
				break;
			case 'surprise':
				S.desc = LOOK_IDEAS[Math.floor(Math.random() * LOOK_IDEAS.length)][1];
				S.kind = TRAITS.kind.options[Math.floor(Math.random() * 5)];
				break;
			case 'ref':
				if (FLOW === 'character') S.ref = true;
				else if (FLOW === 'item') S.iref = true;
				else S.sref = true;
				break;
			case 'unref':
				S.ref = S.iref = S.sref = false;
				break;
			case 'steplist':
				S.steplist = !S.steplist;
				break;
			case 'frame-':
			case 'frame+': {
				const cur = S.frame === 'auto' ? autoFrame() : S.frame;
				const next = Math.max(32, Math.min(256, cur + (d.act === 'frame+' ? 16 : -16)));
				S.frame = next === autoFrame() ? 'auto' : next;
				break;
			}
			case 'frames-':
			case 'frames+':
				S.frames = Math.max(4, Math.min(16, S.frames + (d.act === 'frames+' ? 1 : -1)));
				S.framesTouched = true;
				break;
			case 'frames0':
				S.frames = tpl()?.frames ?? 8;
				S.framesTouched = false;
				break;
			case 'sf-':
			case 'sf+': {
				const src = source(d.key === 'srcFrame' ? S.src : S.ssrc);
				S[d.key] = (S[d.key] + (d.act === 'sf+' ? 1 : src.frames - 1)) % src.frames;
				break;
			}
			case 'rename':
				return startRename();
			case 'go':
				if (!F.valid()) {
					const b = F.blocker();
					say(b.text);
					if (b.step && b.step !== S.step) go(b.step);
					setTimeout(() => $('#desc')?.focus(), 0);
					return;
				}
				return send();
			case 'another':
				S.phase = 'edit';
				S.idesc = '';
				S.iname = '';
				S.step = 'what';
				render();
				$('#desc')?.focus();
				return;
			case 'again':
				clearInterval(timer);
				Object.assign(S, { phase: 'edit', desc: '', name: '', arrived: 0, step: 'look' });
				render();
				return;
			case 'leave':
			case 'open':
				say('In the app this returns to the previous screen.');
				return;
		}
		const keepsTray = !(d.act || d.preset || d.trait || d.sub || d.slot || d.looks || d.color || d.tpl || d.src || d.edit || d.pick || d.facing || d.idea);
		if (keepsTray) return;
		const focusKey = t.dataset.focusKey ?? [...t.attributes].filter((a) => a.name.startsWith('data-')).map((a) => `[${a.name}="${a.value}"]`).join('');
		render();
		const again = focusKey && document.querySelector(`#tray button${focusKey}`);
		if (again) again.focus();
		else if (d.idea) $('#desc')?.focus();
	});

	document.addEventListener('change', (event) => {
		const t = event.target;
		if (!t.dataset.set) return;
		const k = t.dataset.set;
		if (k === 'size') {
			S.size = parseInt(t.value, 10);
			S.frame = 'auto';
		} else if (k === 'loop') S.loop = t.value === 'Loops';
		else S[k] = t.value;
		if (k === 'promptMode' || k === 'seed') S.more = k !== 'promptMode';
		render();
		document.querySelector(`input[data-set="${k}"]:checked`)?.focus();
	});

	document.addEventListener('input', (event) => {
		const t = event.target;
		if (t.dataset.text) {
			S[t.dataset.text] = t.value;
			const count = $('#count');
			if (count) count.textContent = `${t.value.length} / ${t.maxLength}`;
			light();
		}
		if (t.id === 'name-input') {
			if (FLOW === 'state') S.sname = t.value;
			else S.name = t.value;
			renderTrack();
			renderAct();
		}
	});

	/* Enter in a description adds a line; it never pays. */
	document.addEventListener('keydown', (event) => {
		const tabEl = event.target.closest?.('[role="tab"]');
		if (tabEl && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
			const ids = F.steps.map((s) => s.id);
			let i = ids.indexOf(tabEl.dataset.go);
			i = event.key === 'Home' ? 0 : event.key === 'End' ? ids.length - 1 : (i + (event.key === 'ArrowRight' ? 1 : ids.length - 1)) % ids.length;
			event.preventDefault();
			const inList = !!tabEl.closest('#steplist');
			go(ids[i]);
			document.querySelector(`${inList ? '#steplist' : '#track'} [data-go="${ids[i]}"]`)?.focus();
		}
		if (event.key === 'Escape' && S.more) {
			S.more = false;
			render();
		}
	});

	function startRename() {
		S.naming = true;
		const value = FLOW === 'state' ? S.sname : S.name;
		$('#plate').innerHTML = `<label class="pd-sr" for="name-input">${FLOW === 'state' ? 'State name' : 'Name'}</label>
			<input class="bu-input b-name-input" id="name-input" maxlength="64" value="${esc(value)}" placeholder="Character" autocomplete="off">`;
		const input = $('#name-input');
		input.focus();
		input.select();
		const done = () => {
			S.naming = false;
			light();
			$('#plate [data-act="rename"]')?.focus();
		};
		input.addEventListener('keydown', (e) => {
			if (e.key === 'Enter' || e.key === 'Escape') {
				e.preventDefault();
				done();
			}
		});
		input.addEventListener('blur', () => S.naming && done());
	}

	/* Item: point at the body to choose the slot. Smallest region under the pointer wins. */
	const slotAt = (event) => {
		const r = hero.getBoundingClientRect();
		const x = ((event.clientX - r.left) / r.width) * 64;
		const y = ((event.clientY - r.top) / r.height) * 64;
		return SLOTS.filter((s) => x >= s.r[0] && x <= s.r[2] && y >= s.r[1] && y <= s.r[3]).sort(
			(a, b) => (a.r[2] - a.r[0]) * (a.r[3] - a.r[1]) - (b.r[2] - b.r[0]) * (b.r[3] - b.r[1])
		)[0];
	};
	hero.addEventListener('pointermove', (event) => {
		if (!hero.hasAttribute('data-pick')) return;
		const s = slotAt(event);
		if ((s?.id ?? null) !== S.hoverSlot) {
			S.hoverSlot = s?.id ?? null;
			hero.title = s ? s.label : '';
			renderStage();
		}
	});
	hero.addEventListener('pointerleave', () => {
		S.hoverSlot = null;
		renderStage();
	});
	hero.addEventListener('click', (event) => {
		if (!hero.hasAttribute('data-pick') || event.target.closest('#plate')) return;
		const s = slotAt(event);
		if (!s) return;
		S.slot = s.id;
		S.hoverSlot = null;
		render();
		say(`Slot: ${s.label}`);
	});

	/* ---------------------------------------------------------------- send-off */
	let timer;
	function send(animate = true) {
		S.phase = 'progress';
		S.more = false;
		S.steplist = false;
		S.arrived = FLOW === 'character' ? (animate ? 0 : 2) : 0;
		render();
		say(FLOW === 'state' && !S.edit ? `Saved ${S.sname}` : 'Started. You can leave this screen.');
		if (FLOW === 'character' && animate) {
			clearInterval(timer);
			timer = setInterval(() => {
				S.arrived++;
				if (S.arrived > arrivedOrder().length) {
					clearInterval(timer);
					S.phase = 'result';
					render();
					say('Character ready');
					return;
				}
				renderStep();
				renderAct();
				renderStage();
			}, 1400);
		}
	}

	/* ---------------------------------------------------------------- ?state= presets */
	S.step = F.open;
	const preset_ = P.get('state') || 'start';
	const fill = {
		character: () => Object.assign(S, { desc: 'A freckled elf ranger with copper hair and a green hood', kind: 'Elf', build: 'Slender', skin: 'Light tan', name: 'Wren' }),
		item: () => Object.assign(S, { idesc: 'Iron knight helmet with a narrow visor', color: 'ash' }),
		move: () => Object.assign(S, { tpl: 'slash', loop: false, frames: 6 }),
		state: () => Object.assign(S, { edit: true, instr: 'Sitting on the ground, legs crossed', sname: 'sit' })
	};
	if (preset_ === 'facet') {
		S.step = F.facet;
		if (FLOW === 'state') S.edit = true;
	}
	if (preset_ === 'ready') {
		fill[FLOW]();
		S.step = FLOW === 'character' ? 'view' : F.open;
		if (FLOW === 'state') S.step = 'edit';
	}
	if (preset_ === 'progress' || preset_ === 'result') {
		fill[FLOW]();
		if (FLOW === 'state' && preset_ === 'progress') S.edit = P.get('paid') === '1';
	}
	PD.mockbar(
		[
			['character', 'Character'],
			['item', 'Item'],
			['move', 'Move'],
			['state', 'State']
		],
		FLOW
	);
	render();
	if (preset_ === 'progress') send(false);
	if (preset_ === 'result' && FLOW === 'character') {
		S.phase = 'result';
		render();
	}
	addEventListener('resize', layout);
	/* The world plate and sprites load late; lay out again once fonts and images settle. */
	addEventListener('load', layout);
})();
