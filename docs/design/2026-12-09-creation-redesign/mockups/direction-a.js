/* Direction A, "Command bar". Mockup behavior only (design evidence, never shipped).
   One docked bar: the line (description or a pick), a row of value chips, the paid action. A chip opens one picker
   anchored to it; the stage moves the hero clear of the picker and reacts to the choice. */
(() => {
	const P = PD.params;
	const FLOWS = [
		['character', 'New character'],
		['item', 'New item'],
		['move', 'New move'],
		['state', 'New state']
	];
	const flow = FLOWS.some(([id]) => id === P.get('flow')) ? P.get('flow') : 'character';
	const $ = (s, r = document) => r.querySelector(s);
	const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
	const ic = (name, cls = '') => `<i data-lucide="${name}"${cls ? ` class="${cls}"` : ''} aria-hidden="true"></i>`;
	const isPhone = () => innerWidth <= 600;
	const isShortLandscape = () => innerHeight <= 500 && innerWidth > 600;
	const CHARACTER = 'Adventurer copy';

	/* ---------------- Data (labels from the app where they exist) ---------------- */
	const DIRS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
	const SHORT = { north: 'N', 'north-east': 'NE', east: 'E', 'south-east': 'SE', south: 'S', 'south-west': 'SW', west: 'W', 'north-west': 'NW' };
	const PRESETS = [
		{ id: 'eight', label: 'Top-down 8', selected: DIRS, mirrors: ['north-west', 'west', 'south-west'], view: 'Low top-down' },
		{ id: 'four', label: 'Top-down 4', selected: ['north', 'east', 'south', 'west'], mirrors: ['west'], view: 'Low top-down' },
		{ id: 'diagonal', label: 'Diagonal 4', selected: ['north-east', 'south-east', 'south-west', 'north-west'], mirrors: ['north-west', 'south-west'], view: 'High top-down' },
		{ id: 'side', label: 'Side-scroller 2', selected: ['east', 'west'], mirrors: ['west'], view: 'Side' },
		{ id: 'unique', label: 'Unique 8', selected: DIRS, mirrors: [], view: 'Low top-down' }
	];
	const CAMERAS = ['Low top-down', 'High top-down', 'Side'];
	const autoFrame = (body) => Math.min(256, 16 * Math.ceil((body + 2 * Math.min(16, Math.max(8, Math.ceil(body / 8)))) / 16));
	const CHAR_MODELS = [
		{ id: 'v3', name: 'V3', label: 'Consistent character views', detail: 'Keeps the character looking the same from every angle.', cost: 2, tag: 'Recommended', hints: true },
		{ id: 'pro', name: 'Pro', label: 'Specific character designs', detail: 'Follows your description most closely; can use a picture.', cost: 10 },
		{ id: 'flash', name: 'Pro Flash', label: 'Picture-guided style', detail: 'Uses a picture you add as a style guide.', cost: 6 },
		{ id: 'standard', name: 'Standard', label: 'Slim, simple characters', detail: 'Upright characters with flatter shading.', cost: 1, tag: 'Lowest cost', hints: true }
	];
	const LOOKS = [
		['Friendly', 'A friendly halfling baker with rosy cheeks and a flour-dusted apron'],
		['Freckled', 'A freckled elf with a kind face and copper braids'],
		['Determined', 'A determined young knight with a short haircut and a scar on the chin'],
		['Elderly', 'An elderly wizard with a long white beard and bushy eyebrows'],
		['Scarred', 'A scarred mercenary with a shaved head and a broken nose'],
		['Glowing eyes', 'A pale sorceress with glowing blue eyes and long black hair']
	];
	const SURPRISE = [
		'A cheerful dwarf blacksmith with a braided red beard',
		'A shy goblin tinkerer with oversized goggles',
		'A tall desert nomad with sun-weathered skin and a calm smile',
		'A sleepy cat-eared archer with messy silver hair'
	];
	const TRAITS = {
		kind: ['Kind', ['Human', 'Elf', 'Dwarf', 'Orc', 'Undead']],
		build: ['Build', ['Slender', 'Broad', 'Muscular', 'Rounded']],
		proportions: ['Proportions', ['Natural', 'Chibi']],
		skin: ['Skin', ['Deep brown', 'Brown', 'Tan', 'Light tan', 'Light', 'Pale']]
	};
	/* Skin hints are user content colors, like palette ramps, not theme colors. */
	const SKIN = { 'Deep brown': '#4f3122', Brown: '#7d5236', Tan: '#b27c55', 'Light tan': '#d4a07a', Light: '#ebc39f', Pale: '#f4dcc6' };

	const SLOTS = [
		{ id: 'head', label: 'Head', icon: 'hard-hat', box: [23, 12, 18, 18], worn: 'Steel helmet', ideas: ['iron knight helmet', 'hood', 'wizard hat', 'golden crown'] },
		{ id: 'hair', label: 'Hair', icon: 'scissors', box: [23, 13, 18, 13], worn: 'Messy brown hair', ideas: ['short spiky hair', 'ponytail', 'long braided hair'] },
		{ id: 'face', label: 'Face', icon: 'glasses', box: [26, 20, 12, 8], ideas: ['round glasses', 'eye patch', 'bandit mask'] },
		{ id: 'body', label: 'Body', icon: 'shirt', box: [22, 30, 20, 15], worn: 'Leather vest', ideas: ['blue tunic', 'leather vest', 'chainmail shirt'] },
		{ id: 'hands', label: 'Hands', icon: 'hand', box: [17, 42, 30, 9], ideas: ['leather gloves', 'iron gauntlets', 'cloth wraps'] },
		{ id: 'legs', label: 'Legs', icon: 'columns-2', box: [25, 47, 14, 11], ideas: ['brown trousers', 'plate greaves', 'pleated skirt'] },
		{ id: 'feet', label: 'Feet', icon: 'footprints', box: [25, 57, 16, 7], ideas: ['leather boots', 'sandals', 'iron sabatons'] },
		{ id: 'back', label: 'Back', icon: 'backpack', box: [19, 29, 28, 28], worn: 'Red cape', ideas: ['red cape', 'leather backpack', 'quiver of arrows'] },
		{ id: 'main', label: 'Main hand', icon: 'sword', box: [7, 40, 20, 24], worn: 'Steel longsword', ideas: ['iron sword', 'wooden staff', 'battle axe'] },
		{ id: 'off', label: 'Off hand', icon: 'shield', box: [40, 36, 12, 16], ideas: ['round shield', 'lantern', 'spell book'] },
		{ id: 'belt', label: 'Belt', icon: 'square-dashed', box: [23, 43, 18, 5], custom: true, ideas: ['leather belt with pouches', 'rope sash'] }
	];
	/* The 14 color hints are user content colors (item color), not theme colors. */
	const SWATCHES = [
		['Red', '#b23a32'], ['Orange', '#cf7330'], ['Gold', '#d0a536'], ['Yellow', '#e0cf55'], ['Lime', '#8cba3e'], ['Green', '#3d8a48'], ['Teal', '#2c8a85'],
		['Sky', '#4aa6cf'], ['Blue', '#3a5fb3'], ['Navy', '#283a6b'], ['Purple', '#6b47ab'], ['Pink', '#cf6a9d'], ['Brown', '#77502f'], ['Gray', '#878787']
	];
	const ITEM_MODELS = [
		{ id: 'auto', name: 'Automatic', label: 'Choose for me', detail: 'Picks a model for your item and how many looks you want.', tag: 'Recommended' },
		{ id: 'flash', name: 'Pro Flash', label: 'One-direction gear', detail: 'Cost-efficient gear for one-direction characters.' },
		{ id: 'pro', name: 'Pro', label: 'Gear for any character', detail: 'Works with any character and can follow a reference.' }
	];

	const TEMPLATES = [
		{ id: 'idle', label: 'Idle', icon: 'person-standing', prompt: 'breathing idle', loop: true, frames: 8 },
		{ id: 'run', label: 'Run', icon: 'fast-forward', prompt: 'running forward', loop: true, frames: 8 },
		{ id: 'jump', label: 'Jump', icon: 'arrow-up-from-line', prompt: 'jumping in place', loop: false, frames: 8 },
		{ id: 'slash', label: 'Slash', icon: 'sword', prompt: 'slashing forward with the right arm', loop: false, frames: 6 },
		{ id: 'hurt', label: 'Hurt', icon: 'heart-crack', prompt: 'flinching back from a hit', loop: false, frames: 6 },
		{ id: 'death', label: 'Death', icon: 'skull', prompt: 'collapsing to the ground', loop: false, frames: 8 },
		{ id: 'cast', label: 'Cast', icon: 'sparkles', prompt: 'raising both hands to cast a spell', loop: false, frames: 8 }
	];
	const MOVE_MODELS = [
		{ id: 'skeleton', name: 'Skeleton V3', label: 'Shared poses for body and gear', detail: 'Items follow the same skeleton, so they fit every frame.', cost: 12, tag: 'Recommended' },
		{ id: 'v3', name: 'V3', label: 'Freer motion', detail: 'Draws the body first, then finds poses for equipment.', cost: 20 },
		{ id: 'pixminimax', name: 'PixMiniMax', label: 'Quick drafts', detail: 'Lower cost; motion can be less precise.', cost: 8 }
	];
	const SOURCES = [
		{ id: 'standing', label: 'Standing', move: 'walk', frames: 1 },
		{ id: 'walk', label: 'Walk', move: 'walk', frames: 8 },
		{ id: 'cross-punch', label: 'Cross punch', move: 'cross-punch', frames: 6 }
	];
	const POSES = [
		['Sitting', 'sitting cross-legged on the ground'],
		['Kneeling', 'kneeling on one knee'],
		['Riding', 'riding, legs apart as if on a mount'],
		['Lying down', 'lying on the back, arms at the sides'],
		['Crouching', 'crouching low, ready to spring'],
		['Waving', 'waving with the right hand']
	];
	const STATE_MODELS = [
		{ id: 'pro', name: 'Pro', label: 'Best pose changes', detail: 'Follows instructions closely; can use a reference.', cost: 4, tag: 'Recommended' },
		{ id: 'flash', name: 'Pro Flash', label: 'Faster, lower cost', detail: 'Good for small changes; can use a reference.', cost: 2 },
		{ id: 'pixen', name: 'Pixen', label: 'Lowest cost', detail: 'Small edits only; no reference image.', cost: 1 }
	];
	const TAKEN = ['idle-pose'];

	/* ---------------- State ---------------- */
	const S = {
		phase: 'start',
		open: null,
		desc: '',
		ref: false,
		naming: false,
		name: '',
		preset: 'eight',
		camera: 'Low top-down',
		size: 64,
		traits: { kind: null, build: null, proportions: null, skin: null },
		base: 'Underwear',
		model: 'v3',
		frameAuto: true,
		frame: 80,
		facings: null,
		angle: 'Profile',
		outline: 'Black',
		detail: 'Medium',
		seed: '',
		arrived: 0,
		slot: 'head',
		looks: 1,
		color: null,
		method: 'Automatic',
		itemModel: 'auto',
		itemName: '',
		template: 'idle',
		source: 'standing',
		sourceFrame: 0,
		loop: true,
		frames: 8,
		moveModel: 'skeleton',
		stateName: 'walk-pose',
		srcMove: 'walk',
		srcFrame: 3,
		edit: false,
		stateModel: 'pro',
		demo: P.get('demo') === '1'
	};
	if (flow === 'move') S.desc = TEMPLATES[0].prompt;

	const preset = () => PRESETS.find((p) => p.id === S.preset);
	const facings = () => {
		if (S.facings) return S.facings;
		const p = preset();
		return Object.fromEntries(DIRS.map((d) => [d, p.selected.includes(d) ? (p.mirrors.includes(d) ? 'mirror' : 'drawn') : 'off']));
	};
	const facingCount = () => Object.values(facings()).filter((v) => v !== 'off').length;
	const traitList = () => Object.entries(S.traits).filter(([, v]) => v).map(([, v]) => v);
	const charModel = () => CHAR_MODELS.find((m) => m.id === S.model);
	const slot = () => SLOTS.find((s) => s.id === S.slot);
	const template = () => TEMPLATES.find((t) => t.id === S.template);
	const described = () => flow === 'move' && S.desc.trim() !== template().prompt;
	const source = () => SOURCES.find((s) => s.id === S.source);
	const srcMoveInfo = () => SOURCES.find((s) => s.id === S.srcMove);
	const derivedName = (text, fallback) => {
		const words = text.trim().replace(/^(an?|the)\s+/i, '').split(/\s+/).slice(0, 3).join(' ').replace(/[,.]$/, '');
		return words ? words[0].toUpperCase() + words.slice(1) : fallback;
	};
	const charName = () => S.name.trim() || 'Character';

	const cost = {
		character: () => charModel().cost,
		item: () => (S.itemModel === 'flash' ? 5 + (S.looks - 1) * 2 : 8 + (S.looks - 1) * 3),
		move: () => Math.round((MOVE_MODELS.find((m) => m.id === S.moveModel).cost * S.frames) / 8),
		state: () => STATE_MODELS.find((m) => m.id === S.stateModel).cost
	};
	const stateNameIssue = () => {
		const n = S.stateName.trim();
		if (!n) return 'Name the state first';
		if (TAKEN.includes(n.toLowerCase())) return 'A state named idle-pose exists';
		return null;
	};

	/* ---------------- Live canvases (the kit animates each actor on its own loop, so reuse them) ---------------- */
	const live = new Map();
	function liveCanvas(key, options) {
		if (!live.has(key)) {
			const canvas = document.createElement('canvas');
			live.set(key, { canvas, actor: PD.actor(canvas, options) });
		}
		return live.get(key);
	}
	function mountLive(root) {
		root.querySelectorAll('[data-live]').forEach((slotEl) => {
			const [key, json] = [slotEl.dataset.live, slotEl.dataset.opts];
			const entry = liveCanvas(key, JSON.parse(json || '{}'));
			entry.canvas.classList.add('live');
			slotEl.replaceWith(entry.canvas);
		});
	}
	const liveSlot = (key, opts) => `<span data-live="${key}" data-opts='${JSON.stringify(opts)}'></span>`;

	/* Small figure diagrams for Build and Proportions tiles (UI drawings, not sprites). */
	function figure(canvas, { build = 'Natural', chibi = false } = {}) {
		canvas.width = 20;
		canvas.height = 26;
		canvas.classList.add('pd-pixels');
		const ctx = canvas.getContext('2d');
		ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--bu-muted').trim();
		const r = (x, y, w, h) => ctx.fillRect(x, y, w, h);
		const torso = { Slender: 4, Broad: 8, Muscular: 7, Rounded: 8, Natural: 6 }[build] ?? 6;
		const arm = build === 'Muscular' ? 3 : build === 'Slender' ? 1 : 2;
		const head = chibi ? 10 : 5;
		const top = chibi ? 2 : 4;
		const cx = 10;
		r(cx - head / 2, top, head, head);
		const bodyTop = top + head + 1;
		const bodyH = chibi ? 6 : 9;
		r(cx - torso / 2, bodyTop, torso, bodyH);
		if (build === 'Rounded') r(cx - torso / 2 - 1, bodyTop + 3, torso + 2, 4);
		r(cx - torso / 2 - arm - 1, bodyTop, arm, bodyH - 1);
		r(cx + torso / 2 + 1, bodyTop, arm, bodyH - 1);
		const legH = chibi ? 5 : 8;
		r(cx - 3, bodyTop + bodyH, 2, legH);
		r(cx + 1, bodyTop + bodyH, 2, legH);
	}

	/* A compass diagram for direction presets: filled drawn, hollow mirrored. */
	function compassSvg(p) {
		const pos = { north: [16, 5], 'north-east': [24, 8], east: [27, 16], 'south-east': [24, 24], south: [16, 27], 'south-west': [8, 24], west: [5, 16], 'north-west': [8, 8] };
		return `<svg viewBox="0 0 32 32" width="44" height="44" aria-hidden="true"><circle cx="16" cy="16" r="2" fill="currentColor" opacity=".5"/>${DIRS.map((d) => {
			const [x, y] = pos[d];
			if (!p.selected.includes(d)) return `<circle cx="${x}" cy="${y}" r="1.2" fill="currentColor" opacity=".3"/>`;
			if (p.mirrors.includes(d)) return `<circle cx="${x}" cy="${y}" r="2.4" fill="none" stroke="currentColor" stroke-width="1.2" stroke-dasharray="1.6 1.2"/>`;
			return `<circle cx="${x}" cy="${y}" r="2.6" fill="currentColor"/>`;
		}).join('')}</svg>`;
	}

	/* ---------------- Top bar ---------------- */
	$('#title').textContent = FLOWS.find(([id]) => id === flow)[1];
	if (flow !== 'character') {
		$('#subtitle').hidden = false;
		$('#subtitle').textContent = `for ${CHARACTER}`;
	}
	$('#back').setAttribute('aria-label', flow === 'character' ? 'Back to Characters' : 'Back to Customize');

	/* ---------------- Chips per flow ---------------- */
	function chipDefs() {
		if (flow === 'character')
			return [
				{ id: 'view', icon: 'compass', name: 'Game view', val: preset().label },
				{ id: 'size', icon: 'scaling', name: 'Body size', val: `${S.size} px` },
				{ id: 'traits', icon: 'user-round', name: 'Traits', val: traitList().length ? traitList().slice(0, 2).join(' · ') + (traitList().length > 2 ? ` +${traitList().length - 2}` : '') : 'Traits', unset: !traitList().length },
				{ id: 'advanced', icon: 'sliders-horizontal', name: 'Advanced', val: `Advanced`, extra: charModel().name, quiet: true }
			];
		if (flow === 'item')
			return [
				{ id: 'slot', icon: slot().icon, name: 'Where does it go?', val: slot().label },
				{ id: 'looks', icon: 'layers', name: 'Looks', val: S.looks === 1 ? '1 look' : `${S.looks} looks` },
				{ id: 'color', icon: 'palette', name: 'Color hint', val: S.color ? S.color : 'Any color', unset: !S.color, swatch: S.color && SWATCHES.find(([n]) => n === S.color)[1] },
				{ id: 'advanced', icon: 'sliders-horizontal', name: 'Advanced', val: 'Advanced', extra: ITEM_MODELS.find((m) => m.id === S.itemModel).name, quiet: true }
			];
		if (flow === 'move')
			return [
				{ id: 'start', icon: 'flag', name: 'Start from', val: `From ${source().label}${source().frames > 1 ? ` ${S.sourceFrame + 1}` : ''}` },
				{ id: 'loop', icon: S.loop ? 'repeat' : 'arrow-right', name: 'Loop and frames', val: `${S.loop ? 'Loops' : 'Once'} · ${S.frames} frames` },
				{ id: 'advanced', icon: 'sliders-horizontal', name: 'Advanced', val: 'Advanced', extra: MOVE_MODELS.find((m) => m.id === S.moveModel).name, quiet: true }
			];
		const chips = [{ id: 'source', icon: 'film', name: 'Source', val: `From ${srcMoveInfo().label}` }];
		if (S.edit) chips.push({ id: 'advanced', icon: 'sliders-horizontal', name: 'Advanced', val: 'Advanced', extra: STATE_MODELS.find((m) => m.id === S.stateModel).name, quiet: true });
		return chips;
	}
	const chipHtml = (c) =>
		`<button class="bu-action chip" data-variant="outline" type="button" data-facet="${c.id}" aria-haspopup="dialog" aria-expanded="false"${c.quiet ? ' data-quiet' : ''}>${c.swatch ? `<span style="width:14px;height:14px;border-radius:50%;background:${c.swatch};border:1px solid var(--bu-border)"></span>` : ic(c.icon)}<span class="val"${c.unset ? ' data-unset' : ''}>${esc(c.val)}</span>${c.extra ? `<span class="bu-muted">${esc(c.extra)}</span>` : ''}</button>`;

	function action() {
		if (flow === 'character') {
			const block = !S.desc.trim() && !S.ref ? 'Describe your character first' : null;
			return { label: 'Create character', cost: cost.character(), block, note: block || 'About 3 min. Keeps running if you leave.' };
		}
		if (flow === 'item') {
			const block = !S.desc.trim() ? 'Describe the item first' : null;
			return { label: 'Make', cost: cost.item(), block, note: block || 'About 3 min. You can keep working.' };
		}
		if (flow === 'move') {
			const block = !S.desc.trim() ? 'Describe the motion first' : null;
			const what = described() ? 'move' : template().label;
			return { label: `Generate ${what}`, cost: cost.move(), block, note: block || 'About 4 min · No items included' };
		}
		const issue = stateNameIssue();
		if (!S.edit) return { label: 'Create state', block: issue, note: issue || 'Free. Nothing is sent to PixelLab.', free: true };
		const block = issue || (!S.desc.trim() ? 'Describe the change first' : null);
		return { label: 'Generate state', cost: cost.state(), block, note: block || 'About 1 min. Equipment isn’t copied.' };
	}

	/* ---------------- The bar ---------------- */
	const dock = $('#dock');
	function lineHtml() {
		const ideas = `<button class="bu-action" type="button" data-facet="ideas" aria-haspopup="dialog" aria-expanded="false" aria-label="Ideas">${ic('lightbulb')}<span class="label">Ideas</span></button>`;
		const ref = S.ref
			? `<span class="refpill">${liveSlot('refthumb', { items: PD.OUTFIT, playing: false })}<span>Reference</span><button class="bu-action" type="button" data-act="unref" aria-label="Remove reference image">${ic('x')}</button></span>`
			: '';
		const field = (ph, max, label) =>
			`<textarea class="desc" id="desc" rows="1" maxlength="${max}" placeholder="${esc(ph)}" aria-label="${esc(label)}" spellcheck="true">${esc(S.desc)}</textarea>${ref}<span class="count" id="count"></span>`;
		if (flow === 'character') return `<div class="line">${ideas}${field('A freckled elf with a kind face', 2000, 'Describe the character')}</div>`;
		if (flow === 'item') return `<div class="line">${ideas}${field(isPhone() ? 'What is it?' : `What is it? For example, ${slot().ideas[0]}`, 600, 'What is it?')}</div>`;
		if (flow === 'move') {
			const t = template();
			const token = described()
				? `${ic('pencil')}<span>Custom</span>`
				: `${ic(t.icon)}<span>${esc(t.label)}</span>`;
			return `<div class="line"><button class="bu-action token" type="button" data-key="${described() ? 'custom' : t.id}" data-facet="template" aria-haspopup="dialog" aria-expanded="false" aria-label="Move template: ${described() ? 'Custom' : t.label}">${token}${ic('chevron-up', 'chev')}</button>${field('Describe the motion', 900, 'Describe the motion')}</div>`;
		}
		if (!S.edit)
			return `<div class="line"><button class="bu-action" type="button" data-act="edit" style="flex:1;justify-content:flex-start;padding:0 12px">${ic('pencil')}<span>Edit this pose</span><span class="bu-muted" style="margin-left:auto;font-size:13px">Paid · describe a change</span></button></div>`;
		return `<div class="line">${ideas}${field('Describe what to change, like sitting on a bench', 2000, 'Instructions')}<button class="bu-action" type="button" data-act="unedit" aria-label="Stop editing; make a free copy">${ic('x')}</button></div>`;
	}
	function stepperHtml() {
		if (flow !== 'state') return '';
		const m = srcMoveInfo();
		return `<span class="stepper" role="group" aria-label="Source frame"><button class="bu-action" type="button" data-act="frame-" aria-label="Previous frame">${ic('chevron-left')}</button><output id="frameOut" aria-live="polite">Frame ${S.srcFrame + 1} of ${m.frames}</output><button class="bu-action" type="button" data-act="frame+" aria-label="Next frame">${ic('chevron-right')}</button></span>`;
	}
	function renderDock() {
		if (flow === 'item' && S.demo) {
			dock.innerHTML = `<div class="blocked">${ic('info')}<p>Items can’t be made for the bundled demo.<span>Make your own character, or copy the demo body to dress it.</span></p><button class="bu-btn" type="button">Copy the demo body</button><button class="bu-btn" data-variant="primary" type="button">Create your character</button></div>`;
			PD.icons();
			return;
		}
		if (S.phase === 'start') {
			dock.innerHTML = `${lineHtml()}<div class="rule"></div><div class="row main"><div class="chips" id="chips"></div>${stepperHtml()}<div class="act"><p class="note" id="note" aria-live="polite"></p><button class="bu-btn go" data-variant="primary" type="button" id="go" aria-describedby="note"></button></div></div>`;
			mountLive(dock);
			const desc = $('#desc');
			if (desc) {
				desc.addEventListener('input', () => {
					S.desc = desc.value;
					grow(desc);
					if (flow === 'move') refreshToken();
					refresh();
				});
				desc.addEventListener('keydown', (e) => {
					/* Enter never pays: it only adds a line. */
					if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.preventDefault();
				});
				grow(desc);
			}
		} else renderStatus();
		refresh();
	}
	function grow(t) {
		t.style.height = 'auto';
		if (!t.value) {
			t.style.height = '';
			return layout();
		}
		t.style.height = Math.min(132, t.scrollHeight) + 'px';
		layout();
	}
	function refreshToken() {
		const old = $('.token', dock);
		const key = described() ? 'custom' : S.template;
		if (!old || old.dataset.key === key) return;
		const tmp = document.createElement('div');
		tmp.innerHTML = lineHtml();
		old.replaceWith($('.token', tmp));
		PD.icons();
	}

	function refresh() {
		const chips = $('#chips');
		if (chips) {
			chips.innerHTML = chipDefs().map(chipHtml).join('');
			chips.querySelectorAll('.chip').forEach((b) => {
				const c = chipDefs().find((d) => d.id === b.dataset.facet);
				b.setAttribute('aria-label', `${c.name}: ${c.extra ? c.extra : c.val}`);
				if (S.open === c.id) b.setAttribute('aria-expanded', 'true');
			});
		}
		const go = $('#go');
		if (go) {
			const a = action();
			go.innerHTML = `${esc(a.label)}${a.cost ? ` <span class="cost">· ~${a.cost} gens</span>` : ''}`;
			go.setAttribute('aria-disabled', a.block ? 'true' : 'false');
			const note = $('#note');
			note.innerHTML = a.note ? `${ic(a.block ? 'info' : a.free ? 'circle-check' : 'clock')}<span>${esc(a.note)}</span>` : '';
			note.dataset.tone = !a.block && a.free ? 'success' : '';
		}
		const count = $('#count');
		if (count) {
			const max = +$('#desc').maxLength;
			count.textContent = S.desc.length > max * 0.6 ? `${S.desc.length}/${max}` : '';
		}
		const out = $('#frameOut');
		if (out) out.textContent = `Frame ${S.srcFrame + 1} of ${srcMoveInfo().frames}`;
		document.querySelectorAll('[aria-haspopup]').forEach((b) => b.setAttribute('aria-expanded', String(S.open === b.dataset.facet)));
		PD.icons();
		renderPlate();
		renderStage();
		layout();
	}

	/* ---------------- After the send-off ---------------- */
	function renderStatus() {
		if (flow === 'character') {
			const name = S.name.trim() || derivedName(S.desc, 'Character');
			if (S.phase === 'progress') {
				dock.innerHTML = `<div class="status"><span class="bu-ring spin" aria-hidden="true"></span><div class="what"><strong>Drawing ${esc(name)}</strong><span>About 3 min · Keeps running if you leave. Characters shows its progress.</span></div><ol class="steps" aria-label="Steps"><li aria-current="step">${ic('loader')}Draw</li><li>${ic('circle')}Save</li></ol><button class="bu-btn" type="button">Back to Characters</button></div>`;
			} else {
				dock.innerHTML = `<div class="status">${ic('circle-check', 'done')}<div class="what"><strong>Ready</strong><span>${esc(name)} · ${S.size} px · ${facingCount()} directions · Walk</span></div><button class="bu-btn" data-variant="quiet" type="button">Discard</button><button class="bu-btn go" data-variant="primary" type="button">Open character</button></div><div class="notes"><span>${ic('check')}Every direction aligned</span><span>${ic('check')}Rig set up for moves and items</span><span>${ic('check')}No stray pixels</span></div>`;
			}
		} else if (flow === 'item') {
			const name = S.itemName.trim() || derivedName(S.desc, 'Item');
			dock.innerHTML = `<div class="status"><span class="bu-ring" style="--p:12" aria-hidden="true"></span><div class="what"><strong>Making ${esc(name)}</strong><span>In the ${esc(slot().label)} slot of the Wardrobe · About 3 min. You can keep working.</span></div><button class="bu-btn" type="button" data-act="again">Make another</button><button class="bu-btn go" data-variant="primary" type="button">Back to Customize</button></div>`;
		} else if (flow === 'move') {
			const what = described() ? 'move' : template().label;
			dock.innerHTML = `<div class="status"><span class="bu-ring spin" aria-hidden="true"></span><div class="what"><strong>Generating ${esc(what)}</strong><span>About 4 min · You review it in Moves before keeping it.</span></div><ol class="steps" aria-label="Steps"><li data-done>${ic('check')}Start pose</li><li aria-current="step">${ic('loader')}Frames</li><li>${ic('circle')}Checks</li></ol><button class="bu-btn go" data-variant="primary" type="button">Back to Customize</button></div>`;
		} else {
			dock.innerHTML = S.edit
				? `<div class="status"><span class="bu-ring spin" aria-hidden="true"></span><div class="what"><strong>Editing ${esc(S.stateName)}</strong><span>About 1 min · Shows in States until you review it.</span></div><button class="bu-btn go" data-variant="primary" type="button">Back to Customize</button></div>`
				: `<div class="status">${ic('circle-check', 'done')}<div class="what"><strong>Saved ${esc(S.stateName)}</strong><span>In States now. Equipment isn’t copied.</span></div><button class="bu-btn" type="button" data-act="again">Make another</button><button class="bu-btn go" data-variant="primary" type="button">Back to Customize</button></div>`;
		}
		PD.icons();
	}

	function send() {
		const a = action();
		if (a.block) {
			$('#desc')?.focus();
			return;
		}
		closePicker(false);
		S.phase = 'progress';
		renderDock();
		$('#dock .go, #dock .bu-btn')?.focus();
		if (flow === 'character' && !P.get('state')) {
			S.arrived = 0;
			const tick = setInterval(() => {
				S.arrived++;
				renderStage();
				layout();
				if (S.arrived >= 4) {
					clearInterval(tick);
					setTimeout(() => {
						S.phase = 'result';
						renderDock();
					}, 900);
				}
			}, 1100);
		}
	}

	/* ---------------- Nameplate ---------------- */
	const plate = $('#plate');
	function renderPlate() {
		if (S.naming) return;
		if (flow === 'character') {
			const facts = S.ref
				? 'Reference image attached'
				: [`${S.size} px`, `${facingCount()} directions`, S.camera, ...traitList()].join(' · ');
			const name = S.phase === 'start' ? charName() : S.name.trim() || derivedName(S.desc, 'Character');
			plate.innerHTML = `<button class="bu-action name pd-display" type="button" data-act="rename" aria-label="Name: ${esc(name)}. Rename"${!S.name.trim() && S.phase === 'start' ? ' data-unnamed' : ''}>${esc(name)}${S.phase === 'start' ? ic('pencil') : ''}</button><span class="facts">${esc(facts)}</span>`;
		} else if (flow === 'state') {
			const issue = stateNameIssue();
			plate.innerHTML = `<span class="tag">New state</span><button class="bu-action name pd-display" type="button" data-act="rename" aria-label="State name: ${esc(S.stateName || 'none')}. Rename">${esc(S.stateName || 'Name this state')}${S.phase === 'start' ? ic('pencil') : ''}</button>${issue && S.stateName ? `<span class="issue">${esc(issue)}</span>` : `<span class="facts">From ${esc(srcMoveInfo().label)}, frame ${S.srcFrame + 1}</span>`}`;
		} else {
			const facts = flow === 'move' ? `Starts from ${source().label}` : `${slot().worn ? `Wearing ${slot().worn}` : `Nothing in ${slot().label}`}`;
			plate.innerHTML = `<span class="name pd-display" style="cursor:default">${CHARACTER}</span><span class="facts">${esc(facts)}</span>`;
		}
		PD.icons();
	}
	function startRename() {
		S.naming = true;
		const value = flow === 'state' ? S.stateName : S.name;
		plate.innerHTML = `<input id="nameInput" maxlength="64" value="${esc(value)}" placeholder="${flow === 'state' ? 'walk-pose' : 'Character'}" aria-label="${flow === 'state' ? 'State name' : 'Name'}" />`;
		const input = $('#nameInput');
		input.focus();
		input.select();
		const commit = (keep) => {
			if (keep) flow === 'state' ? (S.stateName = input.value) : (S.name = input.value);
			S.naming = false;
			refresh();
			$('[data-act=rename]')?.focus();
		};
		input.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') commit(true);
			if (e.key === 'Escape') {
				e.stopPropagation();
				commit(false);
			}
		});
		input.addEventListener('blur', () => S.naming && commit(true));
		layout();
	}

	/* ---------------- Stage ---------------- */
	const stage = $('#stage');
	const hero = $('#hero');
	const floor = $('#floor');
	const peer = $('#peer');
	const extras = $('#extras');
	stage.insertBefore(floor, peer);
	const heroActor = PD.actor($('#heroCanvas'), { items: PD.OUTFIT, playing: false, frame: 0 });
	const man = document.createElement('canvas');
	man.className = 'pd-pixels';
	hero.append(man);
	const peerActor = PD.actor($('canvas', peer), { items: PD.OUTFIT, playing: false });
	const peerTag = document.createElement('span');
	peerTag.className = 'tag';
	peerTag.style.cssText = 'position:absolute;left:50%;top:100%;translate:-50% 14px;white-space:nowrap;color:var(--bu-muted);font-size:12px';
	peerTag.textContent = `${CHARACTER} · 64 px frame`;
	peer.append(peerTag);

	/* The unborn character: the base body as one flat neutral silhouette, scaled to the chosen body size inside its
	   frame, so 48 px really stands shorter than 128 px. A UI drawing, not character art. */
	const silSource = document.createElement('canvas');
	PD.actor(silSource, { items: PD.BARE, playing: false, silhouette: getComputedStyle(document.documentElement).getPropertyValue('--bu-muted').trim() });
	let silLoop = 0;
	function drawSilhouette(canvas, body) {
		const frame = autoFrame(body);
		canvas.width = canvas.height = frame;
		cancelAnimationFrame(silLoop);
		const paint = () => {
			const ctx = canvas.getContext('2d');
			ctx.imageSmoothingEnabled = false;
			ctx.clearRect(0, 0, frame, frame);
			const k = body / 50;
			const size = Math.round(64 * k);
			ctx.drawImage(silSource, Math.round((frame - size) / 2), Math.round(frame - 4 - 64 * k), size, size);
			silLoop = requestAnimationFrame(paint);
		};
		paint();
	}

	function renderStage() {
		stage.dataset.focus = S.open || '';
		const heroCanvas = $('#heroCanvas');
		hero.querySelector('.ref')?.remove();
		if (flow === 'character') {
			const result = S.phase === 'result';
			heroCanvas.style.display = result ? '' : 'none';
			man.style.display = result || S.ref ? 'none' : '';
			if (result) heroActor.set({ items: PD.BARE, move: 'walk', dir: 'south', playing: !matchMedia('(prefers-reduced-motion: reduce)').matches });
			else if (S.ref) {
				const wrap = document.createElement('div');
				wrap.className = 'ref';
				wrap.innerHTML = liveSlot('refhero', { items: PD.OUTFIT, playing: false });
				hero.append(wrap);
				mountLive(wrap);
			} else drawSilhouette(man, S.size);
			peer.toggleAttribute('data-on', S.open === 'size' && S.phase === 'start');
		} else {
			man.style.display = 'none';
			if (flow === 'item') heroActor.set({ items: PD.OUTFIT, move: 'walk', frame: 0, playing: false });
			if (flow === 'move') heroActor.set({ items: PD.OUTFIT, move: source().move, frame: S.sourceFrame, playing: false });
			if (flow === 'state') heroActor.set({ items: PD.OUTFIT, move: srcMoveInfo().move, frame: S.srcFrame, playing: false });
		}
	}

	/* ---------------- Picker ---------------- */
	const picker = $('#picker');
	const arrow = $('#arrow');
	let trigger = null;
	const X = `<button class="bu-action x" type="button" data-act="close" aria-label="Close">${ic('x')}</button>`;
	const head = (title, sub) => `<header class="ph"><div><h2 id="pickerTitle">${esc(title)}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}</div>${X}</header>`;
	const pressed = (on) => `aria-pressed="${on ? 'true' : 'false'}"`;
	const modelRows = (list, key, price) =>
		`<div class="models">${list
			.map(
				(m) =>
					`<button class="bu-action" data-variant="tile" type="button" data-set="${key}:${m.id}" ${pressed(S[key] === m.id)}><span><b>${esc(m.label)}</b></span><span class="meta">${esc(m.name)}<br />${price(m)}</span><span class="detail">${esc(m.detail)}${m.tag ? ` · ${m.tag}` : ''}</span></button>`
			)
			.join('')}</div>`;
	const imageSection = (sub) =>
		`<section class="sec"><h3>Start from an image <small>${esc(sub)}</small></h3><div class="tools-row"><button class="bu-action" data-variant="outline" type="button" data-act="addimg">${ic('image-plus')}Add image</button><button class="bu-action" data-variant="outline" type="button" data-act="paste">${ic('clipboard-paste')}Paste</button></div><p class="hint">Or drop or paste an image anywhere on this screen.</p></section>`;

	const PICKERS = {
		/* ---- New character ---- */
		'character.ideas': () => ({
			w: 440,
			html:
				head('Ideas', 'Free. Each one fills the description, ready to edit.') +
				`<div class="pills">${LOOKS.map(([l], i) => `<button class="bu-action" data-variant="outline" type="button" data-idea="${i}">${l}</button>`).join('')}<button class="bu-action" data-variant="outline" type="button" data-act="surprise">${ic('dices')}Surprise me</button></div>` +
				`<section class="sec"><h3>Start from a character <small>Copies its game view, size and traits</small></h3><div class="chars"><button class="bu-tile" type="button" data-act="fromchar"><span class="bu-tile-art">${liveSlot('c1', { items: PD.OUTFIT, playing: false })}</span><span class="bu-tile-label">${CHARACTER}</span></button><button class="bu-tile" type="button" data-act="fromchar"><span class="bu-tile-art">${liveSlot('c2', { items: PD.BARE, playing: false })}</span><span class="bu-tile-label">Base body</span></button></div></section>` +
				imageSection('Optional reference; replaces the description')
		}),
		'character.view': () => ({
			w: 540,
			html:
				head('Game view', 'How your game shows the character. Costly to change later.') +
				`<div class="tiles" style="grid-template-columns:repeat(5,1fr);--th:96px">${PRESETS.map(
					(p) => `<button class="bu-tile" type="button" data-set="preset:${p.id}" ${pressed(S.preset === p.id)}><span class="bu-tile-art">${compassSvg(p)}</span><span class="bu-tile-label">${p.label}</span></button>`
				).join('')}</div>` +
				`<p class="hint">${facingCount()} directions: ${Object.values(facings()).filter((v) => v === 'drawn').length} drawn, ${Object.values(facings()).filter((v) => v === 'mirror').length} mirrored (flipped copies cost nothing). Shown on the floor.</p>` +
				`<section class="sec"><h3>Camera</h3><div class="seg">${CAMERAS.map((c) => `<button class="bu-action" data-variant="tile" type="button" data-set="camera:${c}" ${pressed(S.camera === c)}>${c}</button>`).join('')}</div></section>`
		}),
		'character.size': () => ({
			w: 420,
			html:
				head('Body size', 'Height of the body in pixels. Costly to change later.') +
				`<div class="tiles" style="--tw:80px;--th:118px">${[48, 64, 96, 128]
					.map((n) => `<button class="bu-tile" type="button" data-set="size:${n}" ${pressed(S.size === n)}><span class="bu-tile-art"><canvas data-man="${n}" style="width:72px;height:72px"></canvas></span><span class="bu-tile-label">${n} px</span></button>`)
					.join('')}</div>` +
				`<section class="sec"><h3>Custom <small>32 to 128 px with V3</small></h3><div class="numrow"><button class="bu-action" data-variant="outline" type="button" data-act="size-" aria-label="Smaller">${ic('minus')}</button><output>${S.size} px</output><button class="bu-action" data-variant="outline" type="button" data-act="size+" aria-label="Larger">${ic('plus')}</button></div></section>` +
				`<p class="hint">Frame ${S.frameAuto ? autoFrame(S.size) : S.frame} × ${S.frameAuto ? autoFrame(S.size) : S.frame} px (Auto). On the stage beside ${CHARACTER}, both at the same scale.</p>`
		}),
		'character.traits': () => ({
			w: 470,
			html:
				head('Traits', 'Optional. Each one adds a line to the description.') +
				`<section class="sec" style="margin-top:0"><h3>Kind</h3><div class="tiles" style="--tw:72px">${TRAITS.kind[1].map((o) => `<button class="bu-tile" data-text type="button" data-trait="kind:${o}" ${pressed(S.traits.kind === o)}><span class="bu-tile-label">${o}</span></button>`).join('')}</div></section>` +
				`<section class="sec"><h3>Build</h3><div class="tiles" style="--tw:80px;--th:84px">${TRAITS.build[1].map((o) => `<button class="bu-tile" type="button" data-trait="build:${o}" ${pressed(S.traits.build === o)}><span class="bu-tile-art"><canvas data-fig="${o}" style="height:52px"></canvas></span><span class="bu-tile-label">${o}</span></button>`).join('')}</div></section>` +
				`<section class="sec"><h3>Proportions</h3><div class="tiles" style="--tw:80px;--th:84px">${TRAITS.proportions[1].map((o) => `<button class="bu-tile" type="button" data-trait="proportions:${o}" ${pressed(S.traits.proportions === o)}><span class="bu-tile-art"><canvas data-fig="${o}" style="height:52px"></canvas></span><span class="bu-tile-label">${o}</span></button>`).join('')}</div></section>` +
				`<section class="sec"><h3>Skin <small>${esc(S.traits.skin || 'Not set')}</small></h3><div class="swatches">${TRAITS.skin[1].map((o) => `<button class="bu-swatch" type="button" data-trait="skin:${o}" ${pressed(S.traits.skin === o)} aria-label="${o}" title="${o}"><span style="--swatch:${SKIN[o]}"></span></button>`).join('')}</div></section>` +
				`<section class="sec"><h3>Base clothing</h3><div class="seg">${['Underwear', 'Nothing worn'].map((o) => `<button class="bu-action" data-variant="tile" type="button" data-set="base:${o}" ${pressed(S.base === o)}>${o}</button>`).join('')}</div></section>` +
				`<p class="hint">${traitList().length ? `Adds: ${traitList().map((t) => esc(t)).join(', ')}. Tap again to clear one.` : 'Nothing set; the description decides.'}</p>`
		}),
		'character.advanced': () => {
			const m = charModel();
			const f = facings();
			const side = S.preset === 'side';
			const compass = [['north-west', 'north', 'north-east'], ['west', null, 'east'], ['south-west', 'south', 'south-east']]
				.flat()
				.map((d) => (d ? `<button class="bu-action" data-variant="tile" type="button" data-facing="${d}" ${pressed(f[d] !== 'off')}${f[d] === 'mirror' ? ' data-mirror' : ''} aria-label="${d}: ${f[d]}">${SHORT[d]}</button>` : `<span class="mid">${ic('person-standing')}</span>`))
				.join('');
			const prompt = [S.desc.trim(), ...Object.entries(S.traits).filter(([, v]) => v).map(([k, v]) => `${TRAITS[k][0]}: ${v}.`), S.base === 'Underwear' ? 'Wearing plain underwear.' : 'Nothing worn.'].filter(Boolean).join('\n');
			return {
				w: 480,
				html:
					head('Advanced', 'Rarely needed. The defaults suit most characters.') +
					`<section class="sec" style="margin-top:0"><h3>AI model</h3>${modelRows(CHAR_MODELS, 'model', (x) => `~${x.cost} gens`)}</section>` +
					`<section class="sec"><h3>Frame</h3><div class="numrow"><button class="bu-action" data-variant="tile" type="button" data-act="frameauto" ${pressed(S.frameAuto)} style="padding:0 14px">Auto</button><button class="bu-action" data-variant="outline" type="button" data-act="fr-" aria-label="Smaller frame" ${S.frameAuto ? 'aria-disabled="true"' : ''}>${ic('minus')}</button><output>${S.frameAuto ? autoFrame(S.size) : S.frame} px</output><button class="bu-action" data-variant="outline" type="button" data-act="fr+" aria-label="Larger frame" ${S.frameAuto ? 'aria-disabled="true"' : ''}>${ic('plus')}</button></div></section>` +
					`<section class="sec"><h3>Facings <small>Press to cycle drawn, mirrored, off</small></h3><div class="compass">${compass}</div></section>` +
					(side ? `<section class="sec"><h3>Facing angle</h3><div class="seg">${['Profile', 'Slight turn', 'Three-quarter'].map((o) => `<button class="bu-action" data-variant="tile" type="button" data-set="angle:${o}" ${pressed(S.angle === o)}>${o}</button>`).join('')}</div></section>` : '') +
					(m.hints
						? `<section class="sec"><h3>Outline</h3><div class="seg">${['Black', 'Selective', 'None'].map((o) => `<button class="bu-action" data-variant="tile" type="button" data-set="outline:${o}" ${pressed(S.outline === o)}>${o}</button>`).join('')}</div></section><section class="sec"><h3>Detail</h3><div class="seg">${['Low', 'Medium', 'High'].map((o) => `<button class="bu-action" data-variant="tile" type="button" data-set="detail:${o}" ${pressed(S.detail === o)}>${o}</button>`).join('')}</div></section>`
						: '') +
					`<section class="sec"><h3>Seed</h3><input class="bu-input" inputmode="numeric" placeholder="Random" aria-label="Seed" value="${esc(S.seed)}" data-input="seed" /></section>` +
					`<section class="sec"><h3>Exact prompt <small>What PixelLab receives</small></h3><textarea class="bu-input" aria-label="Exact prompt" spellcheck="false">${esc(prompt)}</textarea><div class="tools-row"><button class="bu-action" data-variant="outline" type="button">${ic('copy')}Copy</button><button class="bu-action" data-variant="outline" type="button">${ic('wand-sparkles')}Enhance · ~0.05 gens</button></div></section>`
			};
		},

		/* ---- New item ---- */
		'item.ideas': () => ({
			w: 400,
			html:
				head(`Ideas for ${slot().label}`, 'Free. Each one fills the description.') +
				`<div class="pills">${slot()
					.ideas.map((t, i) => `<button class="bu-action" data-variant="outline" type="button" data-itemidea="${i}">${esc(t[0].toUpperCase() + t.slice(1))}</button>`)
					.join('')}<button class="bu-action" data-variant="outline" type="button" data-act="surprise">${ic('dices')}Surprise me</button></div>` +
				imageSection('Optional reference picture of the item')
		}),
		'item.slot': () => ({
			w: 450,
			html:
				head('Where does it go?', 'The marker on the body follows your pick.') +
				`<div class="tiles" style="--tw:76px;--th:78px">${SLOTS.map(
					(s) =>
						`<button class="bu-tile" type="button" data-set="slot:${s.id}" ${pressed(S.slot === s.id)} data-preview="${s.id}"><span class="bu-tile-art">${ic(s.icon, 'glyph')}</span><span class="bu-tile-label">${s.label}</span>${s.custom ? '<span class="sub">Custom</span>' : ''}</button>`
				).join('')}</div>` +
				`<p class="hint">${slot().worn ? `${CHARACTER} wears ${slot().worn} here. The new item joins the ${slot().label} slot; you choose what to wear.` : `Nothing is worn in ${slot().label} yet.`}</p>`
		}),
		'item.looks': () => ({
			w: 360,
			html:
				head('Looks', 'Preview several designs from one request, then finish the one you like.') +
				`<div class="tiles" style="--tw:70px;--th:72px">${[1, 2, 3, 4]
					.map((n) => `<button class="bu-tile" type="button" data-set="looks:${n}" ${pressed(S.looks === n)}><span class="bu-tile-art" style="font:600 22px var(--bu-font)">${n}</span><span class="sub">~${S.itemModel === 'flash' ? 5 + (n - 1) * 2 : 8 + (n - 1) * 3} gens</span></button>`)
					.join('')}</div>` +
				`<p class="hint">With one look, the item is made right away. With more, they wait in its Wardrobe tile for you to pick.</p>`
		}),
		'item.color': () => ({
			w: 380,
			html:
				head('Color hint', 'Optional. You can recolor freely later in Colors.') +
				`<div class="swatches"><button class="bu-action any" data-variant="tile" type="button" data-set="color:" ${pressed(!S.color)}>Any</button>${SWATCHES.map(([n, c]) => `<button class="bu-swatch" type="button" data-set="color:${n}" ${pressed(S.color === n)} aria-label="${n}" title="${n}"><span style="--swatch:${c}"></span></button>`).join('')}</div>`
		}),
		'item.advanced': () => ({
			w: 440,
			html:
				head('Advanced', 'Rarely needed. Automatic picks well for most items.') +
				`<section class="sec" style="margin-top:0"><h3>AI model</h3>${modelRows(ITEM_MODELS, 'itemModel', (m) => (m.id === 'auto' ? `~${cost.item()} gens` : m.id === 'flash' ? `~${5 + (S.looks - 1) * 2} gens` : `~${8 + (S.looks - 1) * 3} gens`))}</section>` +
				`<section class="sec"><h3>Fit method</h3><div class="seg">${['Automatic', 'Direct edit', 'Skeleton fit'].map((o) => `<button class="bu-action" data-variant="tile" type="button" data-set="method:${o}" ${pressed(S.method === o)}>${o}</button>`).join('')}</div></section>` +
				`<section class="sec"><h3>Name <small>From the description unless you type one</small></h3><input class="bu-input" placeholder="${esc(derivedName(S.desc, 'Item'))}" aria-label="Item name" value="${esc(S.itemName)}" data-input="itemName" /></section>` +
				`<p class="hint">Plan: 2 calls · 4 directions · 64 × 64 px canvas · posed onto Walk and Cross punch.</p>` +
				`<button class="bu-action linkrow" type="button">${ic('import')}Import items instead<span class="chev">${ic('chevron-right')}</span></button>`
		}),

		/* ---- New move ---- */
		'move.template': () => ({
			w: 460,
			html:
				head('Move', `${CHARACTER} already has Walk and Cross punch.`) +
				`<div class="tiles" style="--tw:96px;--th:88px">${TEMPLATES.map(
					(t) =>
						`<button class="bu-tile" type="button" data-template="${t.id}" ${pressed(!described() && S.template === t.id)}><span class="bu-tile-art">${ic(t.icon, 'glyph')}</span><span class="bu-tile-label">${t.label}</span><span class="sub">${t.loop ? 'Loops' : 'Once'} · ${t.frames} frames</span></button>`
				).join('')}<button class="bu-tile" type="button" data-act="custom" ${pressed(described())}><span class="bu-tile-art">${ic('pencil', 'glyph')}</span><span class="bu-tile-label">Your own</span><span class="sub">Describe it</span></button></div>` +
				`<p class="hint">A template is a motion description and timing. It is drawn on your character when you generate; nothing here plays it in advance.</p>`
		}),
		'move.start': () => ({
			w: 420,
			html:
				head('Start from', 'The move begins in this pose.') +
				`<div class="tiles" style="--tw:96px;--th:112px">${SOURCES.map(
					(s) =>
						`<button class="bu-tile" type="button" data-set="source:${s.id}" ${pressed(S.source === s.id)}><span class="bu-tile-art">${liveSlot('src-' + s.id, { items: PD.OUTFIT, move: s.move, playing: false, frame: s.id === 'walk' ? 3 : s.id === 'cross-punch' ? 2 : 0 })}</span><span class="bu-tile-label">${s.label}</span><span class="sub">${s.frames > 1 ? `${s.frames} frames` : 'Default'}</span></button>`
				).join('')}</div>` +
				(source().frames > 1
					? `<section class="sec"><h3>Frame</h3><div class="numrow"><button class="bu-action" data-variant="outline" type="button" data-act="sf-" aria-label="Previous frame">${ic('chevron-left')}</button><output>${S.sourceFrame + 1} of ${source().frames}</output><button class="bu-action" data-variant="outline" type="button" data-act="sf+" aria-label="Next frame">${ic('chevron-right')}</button></div></section>`
					: '') +
				`<p class="hint">The character on the stage shows the exact start pose.</p>`
		}),
		'move.loop': () => ({
			w: 360,
			html:
				head('Loop and frames', `Defaults come from ${described() ? 'the model' : template().label}.`) +
				`<div class="seg"><button class="bu-action" data-variant="tile" type="button" data-set="loop:1" ${pressed(S.loop)}>${ic('repeat')}Loops</button><button class="bu-action" data-variant="tile" type="button" data-set="loop:0" ${pressed(!S.loop)}>${ic('arrow-right')}Plays once</button></div>` +
				`<section class="sec"><h3>Frames <small>Default ${template().frames}</small></h3><div class="numrow"><button class="bu-action" data-variant="outline" type="button" data-act="fc-" aria-label="Fewer frames">${ic('minus')}</button><output>${S.frames}</output><button class="bu-action" data-variant="outline" type="button" data-act="fc+" aria-label="More frames">${ic('plus')}</button></div></section>` +
				`<p class="hint">Loops repeat by default in exports. More frames cost more: ~${cost.move()} gens now.</p>`
		}),
		'move.advanced': () => ({
			w: 440,
			html:
				head('Advanced', 'Rarely needed. Skeleton V3 fits items best.') +
				`<section class="sec" style="margin-top:0"><h3>AI model</h3>${modelRows(MOVE_MODELS, 'moveModel', (m) => `~${Math.round((m.cost * S.frames) / 8)} gens`)}</section>` +
				`<button class="bu-action linkrow" type="button">${ic('list')}More templates<span class="chev">${ic('chevron-right')}</span></button>` +
				`<button class="bu-action linkrow" type="button">${ic('flag-triangle-right')}Start and end frames<span class="bu-muted" style="margin-left:auto;font-size:13px">Standing · Auto</span>${ic('chevron-right')}</button>` +
				`<p class="hint">Pipeline: rig the start pose, draw ${S.frames} frames per direction with ${esc(MOVE_MODELS.find((m) => m.id === S.moveModel).name)}, check joints, then pose items later from Moves.</p>` +
				`<button class="bu-action linkrow" type="button">${ic('import')}Import moves instead<span class="chev">${ic('chevron-right')}</span></button>`
		}),

		/* ---- New state ---- */
		'state.source': () => ({
			w: 380,
			html:
				head('Source', 'The state copies this exact frame.') +
				`<div class="tiles" style="--tw:100px;--th:112px">${SOURCES.filter((s) => s.id !== 'standing')
					.map(
						(s) =>
							`<button class="bu-tile" type="button" data-set="srcMove:${s.id}" ${pressed(S.srcMove === s.id)}><span class="bu-tile-art">${liveSlot('ss-' + s.id, { items: PD.OUTFIT, move: s.move, playing: false, frame: 3 })}</span><span class="bu-tile-label">${s.label}</span><span class="sub">${s.frames} frames</span></button>`
					)
					.join('')}</div>` +
				`<section class="sec"><h3>Frame</h3><div class="numrow"><button class="bu-action" data-variant="outline" type="button" data-act="frame-" aria-label="Previous frame">${ic('chevron-left')}</button><output>${S.srcFrame + 1} of ${srcMoveInfo().frames}</output><button class="bu-action" data-variant="outline" type="button" data-act="frame+" aria-label="Next frame">${ic('chevron-right')}</button></div></section>`
		}),
		'state.ideas': () => ({
			w: 400,
			html:
				head('Pose ideas', 'Free. Each one fills the instructions.') +
				`<div class="pills">${POSES.map(([l], i) => `<button class="bu-action" data-variant="outline" type="button" data-pose="${i}">${l}</button>`).join('')}</div>` +
				imageSection('Optional reference of the pose')
		}),
		'state.advanced': () => ({
			w: 420,
			html: head('Advanced', 'Rarely needed.') + `<section class="sec" style="margin-top:0"><h3>AI model</h3>${modelRows(STATE_MODELS, 'stateModel', (m) => `~${m.cost} gens`)}</section>`
		})
	};

	function openPicker(id, from) {
		if (S.open === id) return closePicker(true);
		S.open = id;
		trigger = from || document.querySelector(`[data-facet="${id}"]`);
		renderPicker(true);
		refresh();
	}
	function renderPicker(focusFirst, keep) {
		const make = PICKERS[`${flow}.${S.open}`];
		if (!make) return;
		const { w, html } = make();
		picker.style.setProperty('--pw', w + 'px');
		picker.setAttribute('aria-labelledby', 'pickerTitle');
		picker.innerHTML = html;
		picker.hidden = false;
		mountLive(picker);
		picker.querySelectorAll('[data-man]').forEach((c) => PD.mannequin(c, { body: +c.dataset.man, frame: 160 }));
		picker.querySelectorAll('[data-fig]').forEach((c) => {
			const v = c.dataset.fig;
			figure(c, { build: v, chibi: v === 'Chibi' });
		});
		PD.icons();
		if (keep) {
			const again = picker.querySelector(keep);
			if (again) return again.focus();
		}
		if (focusFirst) (picker.querySelector('[aria-pressed=true]') || picker.querySelector('button:not(.x), input, textarea'))?.focus({ preventScroll: true });
	}
	function closePicker(returnFocus) {
		if (!S.open) return;
		S.open = null;
		picker.hidden = true;
		arrow.hidden = true;
		refresh();
		if (returnFocus && trigger) document.querySelector(`[data-facet="${trigger.dataset.facet}"]`)?.focus();
	}

	/* ---------------- Layout: the hero takes the largest free area left by the bar and the open picker ---------------- */
	function layout() {
		const vw = innerWidth;
		const vh = innerHeight;
		const headerBottom = $('.topbar').getBoundingClientRect().bottom;
		const dockRect = dock.getBoundingClientRect();
		const dockTop = dockRect.top;

		/* Place the picker first. */
		let pRect = null;
		if (S.open && !picker.hidden) {
			const gutter = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--gutter')) || 16;
			const t = document.querySelector(`[aria-haspopup][data-facet="${S.open}"]`) || trigger;
			const room = dockTop - headerBottom - 20;
			picker.style.top = '';
			if (isPhone()) {
				picker.style.left = '8px';
				picker.style.bottom = vh - dockTop + 8 + 'px';
				picker.style.setProperty('--ph', Math.max(180, Math.min(vh * 0.44, room - 160)) + 'px');
				arrow.hidden = true;
			} else if (isShortLandscape()) {
				const w = Math.min(380, vw * 0.48);
				picker.style.setProperty('--pw', w + 'px');
				picker.style.left = vw - gutter - w + 'px';
				picker.style.bottom = vh - dockTop + 8 + 'px';
				picker.style.setProperty('--ph', room + 'px');
				arrow.hidden = true;
			} else {
				const pw = Math.min(parseFloat(picker.style.getPropertyValue('--pw')) || 380, vw - 2 * gutter);
				const tr = t ? t.getBoundingClientRect() : { left: vw / 2, width: 0 };
				const cx = tr.left + tr.width / 2;
				const left = Math.max(gutter, Math.min(vw - gutter - pw, cx - pw / 2));
				picker.style.left = left + 'px';
				picker.style.bottom = vh - dockTop + 12 + 'px';
				picker.style.setProperty('--ph', room + 'px');
				arrow.hidden = false;
				arrow.style.left = cx - 7 + 'px';
				arrow.style.top = dockTop - 12 - 1 + 'px';
			}
			pRect = picker.getBoundingClientRect();
		}

		/* Units: px per sprite pixel stays constant across body sizes so size choices read true. */
		const charMode = flow === 'character' && S.phase !== 'result';
		const box = charMode ? (S.ref ? 64 : autoFrame(S.size)) : 64;
		const unit = charMode ? Math.max(120, autoFrame(S.size)) : 64;
		const plateReserve = (w) => (isPhone() || isShortLandscape() ? 50 : 70) + w * 0.1;
		const top = headerBottom + 8;
		const bottomFull = dockTop - 6;
		const fit = (region, cap) => {
			let s = cap;
			for (let i = 0; i < 2; i++) {
				const h = region.bottom - plateReserve(box * s) - region.top;
				s = Math.max(1, Math.min(cap, Math.floor(h / unit), Math.floor((region.right - region.left) * 0.86 / box)));
			}
			return s;
		};
		const full = { left: 0, right: vw, top, bottom: bottomFull };
		const base = fit(full, charMode ? 6 : 8);
		let region = full;
		let scale = base;
		if (pRect) {
			const cands = [
				{ left: 0, right: vw, top, bottom: pRect.top - 8 },
				{ left: 0, right: pRect.left - 12, top, bottom: bottomFull },
				{ left: pRect.right + 12, right: vw, top, bottom: bottomFull }
			].filter((r) => r.right - r.left > 80 && r.bottom - r.top > 80);
			let best = null;
			for (const r of cands) {
				const s = fit(r, base);
				const score = s * 1000 - Math.abs((r.left + r.right) / 2 - vw / 2) / 10;
				if (!best || score > best.score) best = { r, s, score };
			}
			if (best) {
				region = best.r;
				scale = best.s;
			}
		}
		const w = box * scale;
		const reserve = plateReserve(w);
		const feet = region.bottom - reserve;
		let cx = (region.left + region.right) / 2;

		/* The comparison character (Body size open) stands to the left at the same scale. */
		const peerOn = flow === 'character' && S.open === 'size' && S.phase === 'start';
		const pw = 64 * scale;
		if (peerOn && region.right - region.left > w + pw + 40) cx += (pw + 24) / 2;

		hero.style.width = hero.style.height = w + 'px';
		hero.style.translate = `${Math.round(cx - w / 2)}px ${Math.round(feet - w)}px`;
		const ringFrac = charMode && !S.ref ? 4 / box : 1 / 64;
		hero.style.setProperty('--ring-y', ringFrac * 100 + '%');
		if (peerOn) {
			peer.style.width = peer.style.height = pw + 'px';
			peer.style.translate = `${Math.round(cx - w / 2 - 24 - pw)}px ${Math.round(feet - pw)}px`;
			peer.style.setProperty('--ring-y', (1 / 64) * 100 + '%');
		}

		const ringW = w * 0.62;
		const ringH = ringW / 3.4;
		const ringCy = feet - ringFrac * w - 0.08 * ringH;
		plate.style.left = cx + 'px';
		plate.style.top = feet + ringH * 0.45 + 4 + 'px';

		drawFloor(cx, ringCy, ringW, ringH, scale);
		drawExtras(cx, feet, w, scale);
	}

	function drawFloor(cx, cy, ringW, ringH) {
		floor.setAttribute('width', innerWidth);
		floor.setAttribute('height', innerHeight);
		floor.style.left = floor.style.top = '0';
		if (flow !== 'character' || S.phase === 'result' || S.ref) {
			floor.innerHTML = '';
			return;
		}
		const rx = ringW * 0.68;
		const ry = rx / 3.4;
		const f = facings();
		const angle = { north: 0, 'north-east': 45, east: 90, 'south-east': 135, south: 180, 'south-west': 225, west: 270, 'north-west': 315 };
		floor.innerHTML = DIRS.map((d) => {
			if (f[d] === 'off') return '';
			const a = (angle[d] * Math.PI) / 180;
			const x = cx + rx * Math.sin(a);
			const y = cy - ry * Math.cos(a);
			const lx = cx + rx * 1.22 * Math.sin(a);
			const ly = cy - ry * 1.5 * Math.cos(a);
			return `<circle class="mark" cx="${x}" cy="${y}" r="${ringW < 160 ? 3 : 5}"${f[d] === 'mirror' ? ' data-mirror' : ''}/>${ringW < 200 ? '' : `<text class="lab" x="${lx}" y="${ly}">${SHORT[d]}</text>`}`;
		}).join('');
	}

	function drawExtras(cx, feet, w, scale) {
		extras.innerHTML = '';
		if (flow === 'item' && !S.demo) {
			const s = slot();
			const [bx, by, bw, bh] = s.box;
			const left = cx - w / 2;
			const top = feet - w;
			const mark = document.createElement('div');
			mark.className = 'slot-mark';
			Object.assign(mark.style, { left: left + bx * scale + 'px', top: top + by * scale + 'px', width: bw * scale + 'px', height: bh * scale + 'px' });
			mark.innerHTML = `<span>${S.phase === 'start' ? ic(s.icon) : '<span class="bu-ring" style="--p:12;width:14px;height:14px;padding:0;border:0;background:conic-gradient(var(--bu-accent) 12%,var(--bu-border) 0)"></span>'}${esc(S.phase === 'start' ? s.label : 'Making…')}</span>`;
			extras.append(mark);
			PD.icons();
		}
		if (flow === 'character' && S.phase !== 'start') {
			/* Standing frames arrive on the floor beside the silhouette, then animate in the result. */
			const small = Math.max(1, Math.round(scale * 0.55));
			const size = 64 * small;
			const order = S.phase === 'result' ? ['east', 'north', 'west'] : ['south', 'east', 'north', 'west'];
			const shown = S.phase === 'result' ? 3 : P.get('state') === 'progress' ? 2 : S.arrived;
			const slots = S.phase === 'result' ? [1, -1, -2] : [1, 2, -1, -2];
			order.forEach((dir, i) => {
				const el = document.createElement('div');
				el.className = 'arrive';
				const k = slots[i];
				const x = k > 0 ? cx + w * 0.22 + (k - 1) * size * 0.8 : cx - w * 0.22 - size - (-k - 1) * size * 0.8;
				Object.assign(el.style, { left: x + 'px', top: feet - size + 'px', width: size + 'px', height: size + 'px', opacity: i < shown ? '1' : '0' });
				el.append(liveCanvas(`arr-${dir}`, { items: PD.BARE, dir, playing: false }).canvas);
				liveCanvas(`arr-${dir}`).actor.set({ playing: S.phase === 'result' && !matchMedia('(prefers-reduced-motion: reduce)').matches });
				extras.append(el);
			});
		}
	}

	/* ---------------- Events ---------------- */
	document.addEventListener('click', (e) => {
		const facet = e.target.closest('[data-facet]');
		if (facet && !facet.closest('#picker')) return openPicker(facet.dataset.facet, facet);
		if (e.target.closest('#go')) return send();
		const el = e.target.closest('[data-set],[data-act],[data-trait],[data-idea],[data-itemidea],[data-pose],[data-template],[data-facing]');
		if (!el || el.getAttribute('aria-disabled') === 'true') return;
		const d = el.dataset;
		const keepSel = (attr) => `[${attr}="${CSS.escape(d[attr.replace('data-', '').replace(/-([a-z])/g, (_, c) => c.toUpperCase())])}"]`;
		if (d.set) {
			const [k, raw] = d.set.split(/:(.*)/s);
			let v = raw;
			if (['size', 'looks'].includes(k)) v = +raw;
			if (k === 'loop') v = raw === '1';
			if (k === 'color') v = raw || null;
			S[k] = v;
			if (k === 'preset') {
				S.facings = null;
				S.camera = preset().view;
			}
			if (k === 'source') S.sourceFrame = 0;
			if (k === 'srcMove') {
				S.srcFrame = Math.min(S.srcFrame, srcMoveInfo().frames - 1);
				if (/^(walk|cross-punch)-pose$/.test(S.stateName)) S.stateName = `${S.srcMove}-pose`;
			}
			if (k === 'slot' && flow === 'item' && !S.desc) $('#desc').placeholder = `What is it? For example, ${slot().ideas[0]}`;
			renderPicker(false, `[data-set="${CSS.escape(d.set)}"]`);
			refresh();
			return;
		}
		if (d.trait) {
			const [k, v] = d.trait.split(':');
			S.traits[k] = S.traits[k] === v ? null : v;
			renderPicker(false, keepSel('data-trait'));
			return refresh();
		}
		if (d.idea) return fill(LOOKS[+d.idea][1]);
		if (d.itemidea) return fill(slot().ideas[+d.itemidea]);
		if (d.pose) return fill(POSES[+d.pose][1]);
		if (d.template) {
			const t = TEMPLATES.find((x) => x.id === d.template);
			S.template = t.id;
			S.loop = t.loop;
			S.frames = t.frames;
			return fill(t.prompt);
		}
		if (d.facing) {
			const f = { ...facings() };
			const mirrorable = ['west', 'north-west', 'south-west'].includes(d.facing);
			f[d.facing] = f[d.facing] === 'drawn' ? (mirrorable ? 'mirror' : 'off') : f[d.facing] === 'mirror' ? 'off' : 'drawn';
			S.facings = f;
			renderPicker(false, `[data-facing="${d.facing}"]`);
			return refresh();
		}
		switch (d.act) {
			case 'close':
				return closePicker(true);
			case 'rename':
				return S.phase === 'start' && startRename();
			case 'surprise': {
				const list = flow === 'item' ? slot().ideas : SURPRISE;
				return fill(list[Math.floor(Math.random() * list.length)]);
			}
			case 'fromchar':
				S.preset = 'four';
				S.camera = 'Low top-down';
				S.size = 64;
				S.facings = null;
				closePicker(true);
				return;
			case 'addimg':
				return $('#file').click();
			case 'paste':
				return attachRef();
			case 'unref':
				S.ref = false;
				renderDock();
				return $('#desc')?.focus();
			case 'edit':
				S.edit = true;
				renderDock();
				return $('#desc')?.focus();
			case 'unedit':
				S.edit = false;
				S.desc = '';
				closePicker(false);
				renderDock();
				return $('[data-act=edit]')?.focus();
			case 'custom':
				S.desc = '';
				closePicker(false);
				renderDock();
				return $('#desc')?.focus();
			case 'again':
				S.phase = 'start';
				S.desc = flow === 'move' ? template().prompt : '';
				renderDock();
				return $('#desc, [data-act=edit]')?.focus();
			case 'frame-':
			case 'frame+': {
				const n = srcMoveInfo().frames;
				S.srcFrame = (S.srcFrame + (d.act === 'frame+' ? 1 : -1) + n) % n;
				if (S.open) renderPicker(false, `#picker [data-act="${d.act}"]`);
				return refresh();
			}
			case 'sf-':
			case 'sf+': {
				const n = source().frames;
				S.sourceFrame = (S.sourceFrame + (d.act === 'sf+' ? 1 : -1) + n) % n;
				renderPicker(false, `[data-act="${d.act}"]`);
				return refresh();
			}
			case 'fc-':
			case 'fc+':
				S.frames = Math.max(4, Math.min(16, S.frames + (d.act === 'fc+' ? 1 : -1)));
				renderPicker(false, `[data-act="${d.act}"]`);
				return refresh();
			case 'size-':
			case 'size+':
				S.size = Math.max(32, Math.min(128, S.size + (d.act === 'size+' ? 4 : -4)));
				renderPicker(false, `[data-act="${d.act}"]`);
				return refresh();
			case 'frameauto':
				S.frameAuto = !S.frameAuto;
				S.frame = autoFrame(S.size);
				renderPicker(false, '[data-act="frameauto"]');
				return refresh();
			case 'fr-':
			case 'fr+':
				S.frame = Math.max(32, Math.min(256, S.frame + (d.act === 'fr+' ? 16 : -16)));
				renderPicker(false, `[data-act="${d.act}"]`);
				return refresh();
		}
	});
	function fill(text) {
		S.desc = text;
		closePicker(false);
		if (S.phase !== 'start') return;
		renderDock();
		const desc = $('#desc');
		desc?.focus();
		desc?.setSelectionRange(text.length, text.length);
	}
	function attachRef() {
		S.ref = true;
		closePicker(false);
		renderDock();
	}
	$('#file').addEventListener('change', attachRef);
	addEventListener('paste', (e) => {
		if ([...(e.clipboardData?.items || [])].some((i) => i.type.startsWith('image/'))) {
			e.preventDefault();
			attachRef();
		}
	});
	addEventListener('dragover', (e) => e.preventDefault());
	addEventListener('drop', (e) => {
		e.preventDefault();
		if (e.dataTransfer?.files?.length) attachRef();
	});
	document.addEventListener('input', (e) => {
		const k = e.target.dataset?.input;
		if (k) {
			S[k] = e.target.value;
			refresh();
		}
	});
	/* Slot tiles preview their marker while hovered or focused. */
	picker.addEventListener('pointerover', (e) => {
		const t = e.target.closest('[data-preview]');
		if (t && S.slot !== t.dataset.preview) {
			const was = S.slot;
			S.slot = t.dataset.preview;
			layout();
			S.slot = was;
		}
	});
	picker.addEventListener('pointerleave', () => layout());
	document.addEventListener('keydown', (e) => {
		if (e.key === 'Escape' && S.open) {
			e.preventDefault();
			closePicker(true);
		}
	});
	document.addEventListener('pointerdown', (e) => {
		if (S.open && !e.target.closest('#picker') && !e.target.closest('[aria-haspopup]')) closePicker(false);
	});
	addEventListener('resize', () => layout());

	/* ---------------- Reviewer states ---------------- */
	const states = { character: ['start', 'facet', 'ready', 'progress', 'result'], item: ['start', 'facet', 'ready', 'progress'], move: ['start', 'facet', 'ready', 'progress'], state: ['start', 'facet', 'ready', 'progress'] }[flow];
	const want = P.get('state') || 'start';
	if (['ready', 'progress', 'result'].includes(want)) {
		if (flow === 'character') {
			S.desc = 'A freckled elf ranger with a kind face and a green hood';
			S.traits.kind = 'Elf';
			S.traits.build = 'Slender';
		}
		if (flow === 'item') S.desc = 'iron knight helmet';
		if (flow === 'state' && want === 'ready') {
			S.edit = true;
			S.desc = 'sitting cross-legged on the ground';
		}
	}
	if (want === 'progress') S.phase = 'progress';
	if (want === 'result') S.phase = flow === 'character' ? 'result' : 'progress';
	renderDock();
	const openFirst = P.get('open') || (want === 'facet' ? { character: 'view', item: 'slot', move: 'start', state: 'source' }[flow] : null);
	if (openFirst && S.phase === 'start') openPicker(openFirst);

	PD.mockbar(FLOWS, flow);
	const bar = $('.pd-mockbar');
	if (bar) {
		bar.append(document.createElement('span'));
		states.forEach((st) => {
			const next = new URLSearchParams(location.search);
			next.set('state', st);
			const a = document.createElement('a');
			a.href = `?${next}`;
			a.textContent = st;
			if (st === want) a.setAttribute('aria-current', 'true');
			bar.append(a);
		});
	}
	hero.style.transition = peer.style.transition = 'none';
	setTimeout(() => (hero.style.transition = peer.style.transition = ''), 500);
	document.fonts?.ready.then(layout);
	setTimeout(layout, 300);
})();
