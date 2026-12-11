/* Round 2: New character, a flow definition on the shared shell. Design evidence only, never shipped.
   The unborn hero follows Characters' own hero rule applied to the chosen frame: the largest whole scale at which a
   frame of that size fits the hero room. Its feet never move; its drawn height stays within one whole-scale step as Size
   changes, and what changes is pixel density. Controls and wording are round 1's (FINAL-SPEC.md), reordered per ROUND-2-SPEC.md. */
(() => {
	const G = window.R2Geometry;
	const { icon, esc, rowHead, group, tile, notSet, priced, segment, notice, rowLink, stepper, describe, chips, radioChips, progressList, slotGrid, gens } = R2.ui;
	const { drawFrame, drawMannequin, token, resolve } = R2.px;
	const { DIRS, ANGLE, ART_DIR, DIR_NAME, CHAR } = R2.data;

	/* ---------- Data (round 1) ---------- */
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
	/* Rough wait per model for the standing frames (mockup values). */
	const MINUTES = { V3: 2, Pro: 3, 'Pro Flash': 2, Standard: 1 };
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
	/* The demo Adventurer's game view, for Match. */
	const MATCH = { preset: 'Top-down 4', camera: 'Low top-down', size: 64 };
	/* New characters default to the newest existing character's values (here Top-down 8, for contrast with the demo). */
	const DEFAULTS = { preset: 'Top-down 8', camera: 'Low top-down', size: 64 };
	const SAMPLE = 'A freckled elf ranger with copper hair and a green hood';

	/* Build diagrams on the Size guide's 16-unit grid. Diagrams, not previews. */
	const SHAPES = {
		slender: [[6.25, 1, 3.5, 4], [5.75, 6, 4.5, 5], [4.25, 6, 1.5, 6], [10.25, 6, 1.5, 6], [6, 11, 1.5, 5], [8.5, 11, 1.5, 5]],
		broad: [[6, 1, 4, 4], [4, 6, 8, 5], [2, 6, 2, 6], [12, 6, 2, 6], [5, 11, 2.5, 5], [8.5, 11, 2.5, 5]],
		muscular: [[6, 1, 4, 4], [3.5, 6, 9, 3], [5, 9, 6, 2], [1.5, 6, 2.5, 6], [12, 6, 2.5, 6], [5, 11, 2.5, 5], [8.5, 11, 2.5, 5]],
		rounded: [[6, 1, 4, 4], [4.5, 6, 7, 2], [3.5, 8, 9, 3.5], [2.5, 6, 2, 5.5], [11.5, 6, 2, 5.5], [5, 11.5, 2.5, 4.5], [8.5, 11.5, 2.5, 4.5]]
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
	/* A "64 px" character has a 45 px body in its frame, like the demo. */
	const BODY = (size) => Math.round((size * 45) / 64);

	/* ---------- Derived values ---------- */
	const autoFrame = (b) => Math.min(256, 16 * Math.ceil((b + 2 * Math.min(16, Math.max(8, Math.ceil(b / 8)))) / 16));
	const frameOf = (S) => (S.frameAuto ? autoFrame(S.size) : S.frame);
	const facings = (S) => S.facings || PRESETS[S.preset];
	const chosenDirs = (S) => DIRS.filter((d) => facings(S)[d]);
	const dirCount = (S) => chosenDirs(S).length;
	const charCost = (S) => CHAR_MODELS.find((m) => m[0] === S.model)[1] + (S.preset === 'Unique 8' ? 1 : 0);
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
	const charName = (S) => S.name.trim() || derive(S.desc) || 'Character';
	const traits = (S) => [S.kind, S.build, S.prop, S.skin && `${S.skin} skin`].filter(Boolean);
	const matches = (S) => S.preset === MATCH.preset && S.camera === MATCH.camera && S.size === MATCH.size && !S.facings;
	const viewValue = (S) => `${dirCount(S)} directions · ${S.camera} · ${S.size} px`;
	const advSummary = (S) => `${S.model} · ${S.frameAuto ? 'auto frame' : `${S.frame} px frame`} · ${S.seed ? `seed ${S.seed}` : 'random seed'}`;
	const prompt = (S) =>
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

	/* ---------- Diagrams ---------- */
	function dirSvg(map) {
		const pts = DIRS.map((d) => {
			const a = (ANGLE[d] * Math.PI) / 180;
			const x = 32 + 24 * Math.cos(a);
			const y = 22 + 13 * Math.sin(a);
			const k = map[d];
			if (k === 'd') return `<circle cx="${x}" cy="${y}" r="3.2" fill="currentColor"/>`;
			if (k === 'm') return `<circle cx="${x}" cy="${y}" r="2.6" fill="none" stroke="currentColor" stroke-width="1.4"/>`;
			return `<circle cx="${x}" cy="${y}" r="1.2" fill="currentColor" opacity=".35"/>`;
		}).join('');
		return `<svg class="f-diagram" viewBox="0 0 64 40" aria-hidden="true"><ellipse cx="32" cy="22" rx="24" ry="13" fill="none" stroke="currentColor" stroke-opacity=".3"/><rect x="29.5" y="10" width="5" height="12" rx="2" fill="currentColor" opacity=".55"/>${pts}</svg>`;
	}
	function camSvg(cam) {
		const a = (CAMERA_ANGLE[cam] * Math.PI) / 180;
		const ex = 32 - 25 * Math.cos(a);
		const ey = 28 - 24 * Math.sin(a);
		return `<svg class="f-diagram" viewBox="0 0 64 40" aria-hidden="true"><line x1="4" y1="38" x2="60" y2="38" stroke="currentColor" stroke-opacity=".35"/><circle cx="32" cy="17" r="4" fill="currentColor" opacity=".55"/><rect x="28" y="22" width="8" height="16" rx="2" fill="currentColor" opacity=".55"/><line x1="${ex}" y1="${ey}" x2="32" y2="28" stroke="currentColor" stroke-dasharray="2 2"/><circle cx="${ex}" cy="${ey}" r="3.4" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
	}
	const drawnMirrored = (map) => {
		const d = Object.values(map).filter((v) => v === 'd').length;
		const m = Object.values(map).filter((v) => v === 'm').length;
		return m ? `${d} drawn, ${m} mirrored` : `${d} drawn`;
	};

	/* ---------- Stage geometry for this flow ---------- */
	/* s: Characters' hero rule (heroScale) for a character whose frame is the chosen size, so the silhouette fills the
	   hero room the way every character on Characters does. s64: the same rule for the 64 px fixture art (arrivals and
	   the finished body), so it keeps a whole-pixel scale. The floor marks ring the feet. */
	function rig(g, S) {
		const s = G.heroScale(g, S.size, S.size);
		const cell = S.size * s;
		const s64 = G.heroScale(g, 64, 64);
		const width = g.stage.r - g.stage.l;
		const rx = Math.round(Math.min(width * 0.3, cell * 0.75));
		/* On a sheet the ring and the S letter (ry + 18 under the feet) stay above the sheet's top edge. */
		const ry = Math.round(Math.min(Math.max(rx * 0.18, 14), g.sheet ? Math.max(8, g.sheetTop - g.feet.y - 24) : Infinity));
		/* The nameplate sits where Characters shows the name, below the marks and clear of the S letter. Where the window
		   ends first (1920x1080, 2560x1080) it stands beside the ring's east end instead, on the feet line. Rails that are
		   not short add a caption with the three hard-to-change values. Sheet layouts have none: the sheet's Name field
		   and the receipt carry both. */
		const caption = !g.sheet && !g.short;
		/* With the caption the name sets tighter (a 34 px line and a 16 px caption line; see .r2-plate[data-facts]). */
		const plateH = caption ? 50 : g.short ? 36 : 44;
		let plate = null;
		if (!g.sheet) {
			if (g.feet.y + ry + 20 + plateH <= g.h - 2) plate = { x: g.stage.l, y: g.feet.y + ry + 20, beside: false };
			else if (g.feet.x + rx + 40 + 240 <= g.stage.r - g.edge) plate = { x: g.feet.x + rx + 40, y: g.feet.y - plateH / 2, beside: true };
		}
		return { s, s64, cell, rx, ry, plate, caption };
	}

	function marksSvg(S, g, r, labels) {
		const f = facings(S);
		const W = r.rx * 2 + 80;
		const H = r.ry * 2 + 60;
		const inner =
			(labels ? `<ellipse cx="0" cy="0" rx="${r.rx}" ry="${r.ry}" fill="none" class="r2-orbit"/>` : '') +
			DIRS.map((d) => {
				const a = (ANGLE[d] * Math.PI) / 180;
				const x = r.rx * Math.cos(a);
				const y = r.ry * Math.sin(a);
				const k = f[d];
				if (!k) return labels ? `<circle cx="${x}" cy="${y}" r="2" class="r2-off"/>` : '';
				const rot = (Math.atan2(Math.sin(a) * (r.ry / r.rx) * 1.6, Math.cos(a)) * 180) / Math.PI;
				const tri = `<path d="M8 0 L-5 -6.5 L-5 6.5 Z" transform="translate(${x} ${y}) rotate(${rot})" class="${k === 'd' ? 'r2-drawn' : 'r2-mirror'}"/>`;
				const lx = (r.rx + 20) * Math.cos(a);
				const ly = (r.ry + 14) * Math.sin(a) + 4;
				return tri + (labels ? `<text x="${lx}" y="${ly}" text-anchor="middle" class="${k === 'm' ? 'r2-muted' : ''}">${d}</text>` : '');
			}).join('');
		return { W, H, html: `<svg viewBox="${-W / 2} ${-H / 2} ${W} ${H}" width="${W}" height="${H}">${inner}</svg>` };
	}

	/* The name: typed, else derived from the description, else none yet. */
	const shownName = (S) => S.name.trim() || derive(S.desc);

	/* ---------- The flow ---------- */
	let timer = null;
	R2.flow('character', {
		title: 'New character',
		owner: '',
		stage: 'characters',
		bar: null,
		parent: { screen: 'characters' },
		initial: () => ({
			phase: 'edit',
			arrived: 0,
			step: 0,
			desc: '',
			name: '',
			kind: null,
			build: null,
			prop: null,
			skin: null,
			clothing: 'Underwear',
			...DEFAULTS,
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
			start: 'start'
		}),
		init(S, state, st) {
			clearInterval(timer);
			S.start = state;
			if (state !== 'start') Object.assign(S, { desc: SAMPLE, kind: 'Elf' });
			if (state === 'mid') Object.assign(S, { preset: 'Top-down 4' });
			if (state === 'ready') S.build = 'Slender';
			if (state === 'progress') Object.assign(S, { phase: 'progress', arrived: 3, step: 0 });
			if (state === 'result') Object.assign(S, { phase: 'result', arrived: 8, step: 2 });
			if (state === 'mid') st.cur = 1;
		},
		urlState: (S) => (S.phase === 'edit' ? S.start : S.phase),
		entered(S, R2, opts) {
			if (S.phase !== 'edit') return;
			if (S.start === 'mid' && opts.state === 'mid') R2.goSection('view');
			else if (!R2.app.g.sheet && !S.desc && !R2.app.g.short) document.querySelector('#f-desc')?.focus({ preventScroll: true });
		},
		phase: (S) => S.phase,
		sections: (S) => [
			{
				id: 'describe',
				label: 'Describe',
				value: '',
				changed: false,
				render: () =>
					describe('desc', 2000, 'A freckled elf with a kind face', 'Describe your character', { ref: true }) +
					chips(Object.keys(IDEAS), 'idea', `<button type="button" class="bu-action f-chip" data-variant="outline" data-act="surprise" data-k="surprise">${icon('dices')}Surprise me</button>`) +
					`<div class="f-row f-inline f-namerow"><div class="f-rhead"><label for="f-name">Name</label></div><input id="f-name" class="bu-input f-name" value="${esc(S.name)}" placeholder="From your description" maxlength="40" data-input="name" data-k="input:name" autocomplete="off" spellcheck="false" /></div>`
			},
			{
				id: 'view',
				label: 'Game view',
				value: viewValue(S),
				changed: S.preset !== DEFAULTS.preset || S.camera !== DEFAULTS.camera || S.size !== DEFAULTS.size || !!S.facings,
				render: () =>
					`<button type="button" class="bu-action f-matchbtn" data-act="match" data-k="match" ${matches(S) ? 'aria-pressed="true"' : ''}>${icon(matches(S) ? 'check' : 'copy-check')}<span>${matches(S) ? `Matches ${CHAR}` : `Match ${CHAR}`}</span><small>Top-down 4 · Low top-down · 64 px</small></button>` +
					`<div class="f-row">${rowHead('Directions', drawnMirrored(facings(S)))}${group(
						'Directions',
						Object.keys(PRESETS)
							.map((p) => tile({ key: 'preset', v: p, label: p, art: dirSvg(PRESETS[p]), aria: `${p}, ${drawnMirrored(PRESETS[p])}` }))
							.join(''),
						'f-grid f-fit f-art f-compact'
					)}</div>` +
					`<div class="f-row">${rowHead('Camera', S.camera)}${group('Camera', CAMERAS.map((c) => tile({ key: 'camera', v: c, label: c, art: camSvg(c) })).join(''), 'f-grid f-fit f-art f-compact f-cam')}</div>` +
					`<div class="f-row">${rowHead('Size', `${S.size} px`)}${group(
						'Size',
						[48, 64, 96, 128].map((n) => tile({ key: 'size', v: S.sizeCustom ? `${n} ` : n, label: `${n} px`, type: 'num', art: `<canvas data-man="${n}"></canvas>` })).join('') +
							`<button type="button" role="radio" class="bu-tile" ${S.sizeCustom ? '' : 'data-variant="empty"'} data-act="custom" aria-checked="${S.sizeCustom}" data-k="custom">${S.sizeCustom ? `<span class="bu-tile-check">${icon('check')}</span>` : ''}<span class="bu-tile-art">${icon('ruler')}</span><span class="bu-tile-label">Custom</span></button>`,
						'f-grid f-fit f-art f-size'
					)}${S.sizeCustom ? stepper('size', S.size, { min: 32, max: 256, step: 4, unit: 'px', label: 'Custom body size in pixels' }) : ''}</div>` +
					notice('info', 'Directions and camera cannot be changed after creation. A different size needs a paid copy.')
			},
			{
				id: 'body',
				label: 'Body',
				value: traits(S).length ? traits(S).join(' · ') : 'Not set',
				changed: traits(S).length > 0 || S.clothing !== 'Underwear',
				render: () =>
					`<div class="f-row">${rowHead('Kind', S.kind || 'Not set')}${radioChips('kind', 'Kind', [['', 'Not set'], ...TRAITS.kind.map((k) => [k, k])])}</div>` +
					`<div class="f-row">${rowHead('Build', S.build || 'Not set')}${group('Build', notSet('build', true) + TRAITS.build.map((k) => tile({ key: 'build', v: k, label: k, art: `<canvas data-shape="${k.toLowerCase()}"></canvas>` })).join(''), 'f-grid f-art f-build')}</div>` +
					`<div class="f-row f-pair">${rowHead('Proportions', S.prop || 'Not set')}${radioChips('prop', 'Proportions', [['', 'Not set'], ...TRAITS.prop.map((k) => [k, k])])}</div>` +
					`<div class="f-row f-pair">${rowHead('Skin', S.skin || 'Not set')}<div class="f-swatches" role="radiogroup" aria-label="Skin" data-roving><button type="button" role="radio" class="bu-swatch f-none" data-act="set" data-key="skin" data-v="" data-type="null" aria-checked="${!S.skin}" aria-label="Not set" data-k="skin:"><span>${icon('ban')}</span></button>${TRAITS.skin
						.map(
							([n, c]) =>
								`<button type="button" role="radio" class="bu-swatch" style="--swatch:${c}" data-act="set" data-key="skin" data-v="${n}" aria-checked="${S.skin === n}" aria-label="${n}" title="${n}" data-k="skin:${n}"><span></span></button>`
						)
						.join('')}</div></div>` +
					`<div class="f-row f-pair">${rowHead('Base clothing')}${segment('clothing', ['Underwear', 'Nothing worn'], 'Base clothing')}</div>`
			},
			{
				id: 'adv',
				label: 'Advanced',
				closed: true,
				summary: advSummary(S),
				value: advSummary(S),
				changed: S.model !== 'V3' || !S.frameAuto || !!S.seed || S.outline !== 'Default' || S.detail !== 'Default' || !!S.facings,
				render: () => {
					const f = facings(S);
					const side = S.camera === 'Side' || S.preset === 'Side-scroller 2';
					const compass = ['NW', 'N', 'NE', 'W', '', 'E', 'SW', 'S', 'SE']
						.map((d) =>
							d
								? `<button type="button" class="bu-tile f-face" data-act="facing" data-v="${d}" aria-pressed="${!!f[d]}" ${f[d] === 'm' ? 'data-mirror' : ''} aria-label="${DIR_NAME[d]}: ${f[d] === 'd' ? 'drawn' : f[d] === 'm' ? 'mirrored' : 'off'}" data-k="facing:${d}"><span class="bu-tile-label">${d}</span><span class="f-tile-sub">${f[d] === 'd' ? 'Drawn' : f[d] === 'm' ? 'Mirrored' : 'Off'}</span></button>`
								: `<span class="f-face-center" aria-hidden="true">${icon('person-standing')}</span>`
						)
						.join('');
					return (
						`<div class="f-row">${rowHead('AI model', S.model)}${priced('model', CHAR_MODELS, () => (S.preset === 'Unique 8' ? 1 : 0))}</div>` +
						`<div class="f-row">${rowHead('Frame', `${frameOf(S)} px`)}${segment('frameMode', [`Auto, ${autoFrame(S.size)} px`, 'Custom'], 'Frame', S.frameAuto ? `Auto, ${autoFrame(S.size)} px` : 'Custom')}${S.frameAuto ? '' : stepper('frame', S.frame, { min: 32, max: 256, step: 8, unit: 'px', label: 'Frame size in pixels' })}</div>` +
						`<div class="f-row">${rowHead('Facings', 'Press to cycle')}<div class="f-compass">${compass}</div></div>` +
						(side ? `<div class="f-row">${rowHead('Facing angle', S.angle)}${group('Facing angle', ['Profile', 'Slight turn', 'Three-quarter'].map((a) => tile({ key: 'angle', v: a, label: a })).join(''), 'f-grid f-3 f-text')}</div>` : '') +
						`<div class="f-row">${rowHead('Outline', S.outline)}${segment('outline', ['Default', 'Black', 'Colored', 'None'], 'Outline')}</div>` +
						`<div class="f-row">${rowHead('Detail', S.detail)}${segment('detail', ['Default', 'Low', 'Medium', 'High'], 'Detail')}</div>` +
						`<div class="f-row f-inline">${rowHead('Seed', '')}<input class="bu-input f-seed" inputmode="numeric" placeholder="Random" value="${esc(S.seed)}" data-input="seed" data-k="input:seed" aria-label="Seed"/></div>` +
						`<div class="f-row">${rowLink('prompt', 'file-text', 'Exact prompt', 'What PixelLab will read', S.promptOpen)}${S.promptOpen ? `<div class="f-prompt"><p>${esc(prompt(S))}</p></div>` : ''}</div>`
					);
				}
			}
		],
		recap: (S) => ({
			lead: true,
			items: [
				{ text: `${dirCount(S)} directions`, section: 'view', group: 'Directions' },
				{ text: S.camera, section: 'view', group: 'Camera' },
				{ text: `${S.size} px`, section: 'view', group: 'Size' },
				...(S.facings ? [{ text: 'Facings edited', section: 'adv', focus: '.f-compass button' }] : [])
			]
		}),
		/* The note names the model when it is not the default. */
		note: (S) =>
			!S.desc.trim() && !S.ref
				? { text: 'Describe your character first', tone: 'block' }
				: { text: `${S.model === 'V3' ? '' : `${S.model} model · `}About ${MINUTES[S.model]} min · ${dirCount(S)} directions, standing frames`, tone: 'time' },
		action: (S) => ({ label: 'Create character', est: gens(charCost(S)), blocked: !S.desc.trim() && !S.ref }),
		blockedSection: () => 'describe',
		run(S, R2) {
			if (!S.name.trim()) S.name = derive(S.desc);
			Object.assign(S, { phase: 'progress', arrived: 0, step: 0 });
			R2.app.pending = { name: charName(S), p: 0 };
			R2.refresh({ keepScroll: false });
			document.querySelector('#foot button')?.focus();
			clearInterval(timer);
			timer = setInterval(() => {
				const n = chosenDirs(S).length;
				if (S.arrived < n) S.arrived++;
				else if (S.step === 0) S.step = 1;
				else {
					clearInterval(timer);
					Object.assign(S, { phase: 'result', step: 2 });
				}
				R2.app.pending = S.phase === 'result' ? null : { name: charName(S), p: Math.round((S.arrived / (n + 1)) * 100) };
				R2.refresh({ keepScroll: true });
			}, 900);
		},
		progress: (S) => {
			const dirs = chosenDirs(S);
			return {
				heading: `Drawing ${charName(S)}`,
				content: progressList({ steps: ['Draw', 'Save'], current: S.step, slots: slotGrid(dirs, S.arrived, 'bare') }) + `<p class="f-muted">${S.arrived} of ${dirs.length} directions drawn.</p>`,
				note: 'About 2 min. Keeps running if you leave.',
				buttons: [['leave', 'Back to Characters', 'outline']]
			};
		},
		result: (S) => {
			const dirs = chosenDirs(S);
			const mirrored = dirs.filter((d) => facings(S)[d] === 'm').length;
			return {
				heading: 'Ready',
				content: `<p class="f-lede">${esc(charName(S))} is saved to Characters.</p>${slotGrid(dirs, dirs.length, 'bare')}<ul class="f-checks"><li>${icon('circle-check')}Every direction passed the alignment and consistency checks.</li><li>${icon('circle-check')}${mirrored ? 'Mirrored directions match their drawn side.' : 'No mirrored directions.'}</li><li>${icon('circle-check')}Rigged for moves. Add Walk or Idle next.</li></ul>`,
				note: '',
				buttons: [['open', 'Open character', 'primary']],
				quiet: ['discard', 'Discard']
			};
		},
		act: {
			idea: (S, el) => void (S.desc = IDEAS[el.dataset.v]),
			surprise(S) {
				const pool = SURPRISE.filter((t) => t !== S.desc);
				S.desc = pool[Math.floor(Math.random() * pool.length)];
			},
			ref: (S, el) => void (S.ref = el.dataset.v !== '0'),
			custom: (S) => void (S.sizeCustom = true),
			match: (S) => void Object.assign(S, { ...MATCH, sizeCustom: false, facings: null }),
			facing(S, el) {
				const v = el.dataset.v;
				const f = { ...facings(S) };
				const opp = { E: 'W', W: 'E', NE: 'NW', NW: 'NE', SE: 'SW', SW: 'SE' }[v];
				f[v] = !f[v] ? 'd' : f[v] === 'd' && opp && f[opp] === 'd' ? 'm' : undefined;
				if (!f[v]) delete f[v];
				S.facings = f;
			},
			prompt: (S) => void (S.promptOpen = !S.promptOpen),
			enhance: (S, el, R2) => {
				R2.toast('Enhance rewrites the description with PixelLab for about 0.05 gens. Not run in this mockup.');
				return false;
			},
			leave: (S, el, R2) => {
				R2.back();
				return false;
			},
			open: (S, el, R2) => {
				R2.app.pending = null;
				R2.go('preview', { tab: 'wardrobe', push: false });
				return false;
			},
			discard(S, el, R2) {
				clearInterval(timer);
				R2.app.pending = null;
				Object.assign(S, { phase: 'edit', arrived: 0, step: 0, start: 'ready' });
			}
		},
		set(S, key, v) {
			if (key === 'size') S.sizeCustom = false;
			if (key === 'preset') {
				S.facings = null;
				if (v === 'Side-scroller 2') S.camera = 'Side';
				else if (S.camera === 'Side') S.camera = 'Low top-down';
			}
			if (key === 'camera') {
				if (v === 'Side' && S.preset !== 'Side-scroller 2') Object.assign(S, { preset: 'Side-scroller 2', facings: null });
				if (v !== 'Side' && S.preset === 'Side-scroller 2') Object.assign(S, { preset: 'Top-down 8', facings: null });
			}
		},
		segment(S, key, v) {
			if (key === 'frameMode') S.frameAuto = !v.startsWith('Custom');
			else S[key] = v;
		},
		/* Typing never rebuilds: the shell shows Enhance once the field has text. */
		input: () => false,
		after() {
			const root = document.querySelector('#content');
			root.querySelectorAll('canvas[data-shape]').forEach((c) => drawShape(c, c.dataset.shape));
			root.querySelectorAll('canvas[data-man]').forEach((c) => {
				drawMannequin(c, +c.dataset.man, token('--bu-muted'));
				c.style.height = `${+c.dataset.man * 0.36}px`;
			});
		},
		drawStage(ctx) {
			const { g, S } = ctx;
			const r = rig(g, S);
			const { s, s64, cell } = r;
			const cell64 = 64 * s64;
			const fx = g.feet.x;
			const fy = g.feet.y;
			const edit = ctx.phase === 'edit';
			const born = ctx.phase === 'result';
			const southIn = ctx.phase === 'progress' && chosenDirs(S).slice(0, S.arrived).includes('S');
			const hot = edit && (ctx.current === 'view' || ctx.hover === 'view');

			/* The hero's box: a whole 64 px frame at this scale, feet on the line. It never changes with a choice. */
			const box = ctx.el('nc-box', 'div', 'r2-herobox');
			box.dataset.hero = '';
			ctx.place(box, fx - cell / 2, fy - (S.size - 1) * s, cell, cell);

			ctx.ring('nc-ring', fx, fy, BODY(S.size) * s * 0.9);
			const m = marksSvg(S, g, r, hot);
			const marks = ctx.el('nc-marks', 'div', 'r2-marks');
			marks.innerHTML = m.html;
			ctx.place(marks, fx - m.W / 2, fy - m.H / 2, m.W, m.H);

			if (hot) {
				/* The Adventurer at the new character's scale (its 64 px frame at s), beside the hero: it shrinks as Size grows,
				   and at 48 px it stands taller than the hero. */
				const acell = 64 * s;
				const fr = frameOf(S) * s;
				/* Phones and short layouts have no room beside the hero: the frame box, ticks and letters carry the size. */
				if (g.stage.r - g.stage.l >= 600 && !g.short) {
					/* Its body clears the frame box's ruler where the stage allows; its leftmost drawn pixel (the sword tip,
					   frame x 6) stays at least edge inside the stage, so it may overlap the frame box's empty margin. */
					const sx = Math.max(g.stage.l + g.edge + 26 * s, fx - fr / 2 - 18 * s);
					const ref = ctx.el('nc-scale', 'canvas', 'r2-fig pd-pixels');
					drawFrame(ref, { items: PD.OUTFIT });
					ctx.place(ref, sx - acell / 2, fy - 63 * s, acell, acell);
					/* The tag names the scale figure where it fits above the sheet; the Match row names it too. */
					if (fy + 24 <= g.stage.b) {
						const tag = ctx.el('nc-scaletag', 'div', 'r2-tag');
						tag.textContent = `${CHAR}, 64 px`;
						/* Centered under the figure, clamped inside the stage (the tag is centered on its x). */
						const half = tag.offsetWidth / 2;
						ctx.place(tag, Math.min(g.stage.r - g.edge - half, Math.max(g.stage.l + g.edge + half, sx)), fy + 6);
					}
				}
				const top =Math.max(g.stage.t + 4, fy + 2 * s - fr);
				const fb = ctx.el('nc-frame', 'div', 'r2-framebox');
				fb.toggleAttribute('data-clipped', top > fy + 2 * s - fr);
				fb.innerHTML = `<span>${S.size} px character · ${frameOf(S)} px frame</span><i class="r2-ruler" aria-hidden="true"></i>`;
				fb.style.setProperty('--tick', `${8 * s}px`);
				ctx.place(fb, fx - fr / 2, top, fr, fy + 2 * s - top);
			}

			if (born || southIn || (edit && S.ref)) {
				const a = ctx.figure('nc-actor', { items: PD.BARE, move: 'walk', frame: 0, dir: 'south', playing: born && !ctx.reduced });
				ctx.place(a, fx - cell64 / 2, fy - 63 * s64, cell64, cell64);
				if (edit && S.ref) {
					const t = ctx.el('nc-reftag', 'div', 'r2-reftag');
					t.textContent = 'Reference';
					ctx.place(t, fx + cell64 * 0.22, fy - 52 * s64);
				}
			} else {
				const sil = ctx.el('nc-sil', 'canvas', 'r2-fig');
				const color = resolve('color-mix(in srgb, var(--bu-muted) 50%, var(--bu-surface))');
				const key = `${S.size}:${color}`;
				if (sil.dataset.drawn !== key) {
					drawMannequin(sil, S.size, color);
					sil.dataset.drawn = key;
				}
				sil.toggleAttribute('data-pulse', ctx.phase === 'progress');
				ctx.place(sil, fx - cell / 2, fy - (S.size - 1) * s, cell, cell);
			}

			/* Arrived facings stand on their floor marks as a smaller escort, so eight never bury the hero. */
			if (ctx.phase === 'progress') {
				const as = Math.max(1, Math.round(s64 * 0.45));
				const acell = 64 * as;
				chosenDirs(S)
					.slice(0, S.arrived)
					.filter((d) => d !== 'S')
					.forEach((d) => {
						const a = (ANGLE[d] * Math.PI) / 180;
						const c = ctx.el(`nc-arrive-${d}`, 'canvas', 'r2-fig pd-pixels');
						if (!c.dataset.drawn) {
							drawFrame(c, { items: PD.BARE, dir: ART_DIR[d] });
							c.dataset.drawn = '1';
						}
						ctx.place(c, fx + r.rx * Math.cos(a) - acell / 2, fy + r.ry * Math.sin(a) - 63 * as, acell, acell);
						c.style.zIndex = d.startsWith('N') ? '0' : '2';
					});
			}

			if (r.plate) {
				/* Display only: the Name field in Describe edits it. */
				const plate = ctx.ui('nc-plate', 'div', 'r2-plate');
				const name = shownName(S);
				const html =
					`<p class="pd-display r2-plate-name${name ? '' : ' bu-muted'}">${esc(name || 'New character')}</p>` +
					(r.caption ? `<p class="r2-plate-facts">${S.size} px · ${dirCount(S)} directions · ${esc(S.camera)}</p>` : '');
				if (plate.innerHTML !== html) plate.innerHTML = html;
				plate.toggleAttribute('data-beside', r.plate.beside);
				plate.toggleAttribute('data-facts', r.caption);
				ctx.placeUi(plate, r.plate.x, r.plate.y);
			}
		}
	});
})();
