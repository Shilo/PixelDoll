/* Round 2: New item, a flow definition on the shared shell. Design evidence only, never shipped.
   Exactly Preview's stage (lineup, feet, playback bar without the Studio's extras) with corner brackets marking the
   chosen slot on each figure. Making an item returns to Preview's Wardrobe, where the generating tile and the stage
   brackets carry its progress. Controls and wording are round 1's (final.js, FINAL-SPEC.md). */
(() => {
	const { icon, esc, rowHead, group, tile, priced, notice, rowLink, describe, chips, gens } = R2.ui;
	const { CHAR, LEGS_ICON } = R2.data;
	const DEMO = PD.params.get('demo') === '1';

	/* ---------- Data (round 1) ---------- */
	/* Slot boxes in 64 px frame coordinates on the front (south) figure; the back figure mirrors them. */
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
	const SAMPLE = 'An iron helm with cheek guards and a dented brow';

	/* ---------- Derived values ---------- */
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
	const slotOf = (S) => SLOTS.find((s) => s.id === S.slot);
	const itemName = (S) => S.iname.trim() || derive(S.idesc) || `${slotOf(S).label} item`;
	const itemCost = (S) => ITEM_MODELS.find((m) => m[0] === S.imodel)[1] + (S.looks - 1);
	const minutes = (S) => 6 + S.looks;
	const looksText = (n) => `${n} look${n > 1 ? 's' : ''}`;
	const slotArt = (s) => s.svg || icon(s.icon);
	const looksSvg = (n) =>
		`<svg class="f-diagram" viewBox="0 0 64 44" aria-hidden="true">${Array.from({ length: n }, (_, i) => `<rect x="${32 - n * 7.5 + i * 15 + 1.5}" y="14" width="12" height="16" rx="2.5" fill="none" stroke="currentColor" stroke-dasharray="${i ? '2 2' : '0'}"/>`).join('')}</svg>`;

	/* ---------- Stage: brackets on each figure of Preview's lineup ---------- */
	/* busy: { name, p } draws the progress ring and "Making ..." on the front figure's bracket. */
	function brackets(ctx, slot, busy) {
		const L = ctx.lineup;
		if (!L) return;
		const hosts = L.n === 2 ? [[L.front, false], [L.back, true]] : [[L.front, false]];
		const [bx0, by0, bw, bh] = slot.box;
		const pad = 4;
		hosts.forEach(([hx, mirror], i) => {
			const m = ctx.el(`item-bracket-${i}`, 'div', 'r2-bracket');
			const x0 = mirror ? 64 - bx0 - bw : bx0;
			const label = busy && i === 0 ? `<span class="bu-ring" style="--p:${busy.p}" aria-hidden="true"></span>Making ${esc(busy.name)}` : esc(slot.label);
			const html = `<i></i><i></i><i></i><i></i><b>${label}</b>`;
			if (m.innerHTML !== html) m.innerHTML = html;
			m.dataset.side = mirror ? 'right' : 'left';
			ctx.place(m, hx - L.cell / 2 + x0 * L.s - pad, L.top + by0 * L.s - pad, bw * L.s + pad * 2, bh * L.s + pad * 2);
		});
	}

	/* ---------- Making: back to Preview's Wardrobe, progress on the tile and the brackets ---------- */
	let timer = null;
	function startMaking(S, R2, p = 0) {
		const slot = slotOf(S);
		const name = itemName(S);
		clearInterval(timer);
		R2.app.making = { slot: slot.label, name, p, drawStage: (ctx) => brackets(ctx, slot, R2.app.making) };
		const prev = R2.app.trail.pop();
		R2.go('preview', { tab: 'wardrobe', push: false, scroll: prev && prev.id === 'preview' && prev.tab === 'wardrobe' ? prev.scroll : 0 });
		R2.toast(`Making ${name}. About ${minutes(S)} min.`, { action: 'Make another', act: 'go:item' });
		/* The mockup creeps toward done and holds there; the real job finishes on PixelLab's time. */
		timer = setInterval(() => {
			const m = R2.app.making;
			if (!m) return clearInterval(timer);
			m.p = Math.min(92, m.p + 3);
			const tile = document.querySelector('[data-making]');
			if (tile) {
				tile.querySelector('.bu-ring')?.style.setProperty('--p', m.p);
				const pct = tile.querySelector('[data-making-p]');
				if (pct) pct.textContent = `${m.p}%`;
				tile.setAttribute('aria-label', `${m.name}, making, ${m.p} percent`);
			}
			if (R2.app.id === 'preview') R2.draw();
		}, 2000);
	}

	/* ---------- The flow ---------- */
	R2.flow('item', {
		title: 'New item',
		owner: `for ${CHAR}`,
		stage: 'preview',
		bar: 'playback',
		parent: { screen: 'preview', tab: 'wardrobe' },
		initial: () => ({
			start: 'start',
			idesc: '',
			ref: false,
			slot: 'head',
			looks: 1,
			color: null,
			method: 'Direct edit',
			imodel: 'Automatic',
			iname: ''
		}),
		init(S, state, st) {
			S.start = state === 'progress' ? 'progress' : ['mid', 'ready'].includes(state) ? state : 'start';
			if (state !== 'start') S.idesc = SAMPLE;
			if (state === 'ready') S.color = 'Ash';
			if (state === 'mid') st.cur = 1;
		},
		urlState: (S) => S.start,
		entered(S, R2, opts) {
			if (DEMO) return;
			if (S.start === 'progress' && opts.state === 'progress') return startMaking(S, R2, 35);
			if (S.start === 'mid' && opts.state === 'mid') R2.goSection('slot');
			else if (!R2.app.g.sheet && !S.idesc && !R2.app.g.short) document.querySelector('#f-idesc')?.focus({ preventScroll: true });
		},
		gate: () =>
			DEMO
				? {
						content: `<div class="f-gate">${icon('user-round-plus')}<h2>Items are drawn for your own character.</h2><p>The demo ${CHAR} is shared, so new items need a character you own. Create one, or copy the demo body to start from it.</p></div>`,
						buttons: [
							['go:character', 'Create your character', 'primary'],
							['noop', 'Copy the demo body', 'outline']
						]
					}
				: null,
		sections: (S) => {
			const slot = slotOf(S);
			return [
				{
					id: 'describe',
					label: 'Describe',
					value: '',
					changed: false,
					render: () => describe('idesc', 600, slot.ph, `Describe the ${slot.label.toLowerCase()} item`, { tools: false, ref: true }) + chips(slot.ideas, 'iidea')
				},
				{
					id: 'slot',
					label: 'Slot',
					value: slot.label,
					changed: S.slot !== 'head',
					render: () =>
						group('Slot', SLOTS.map((s) => tile({ key: 'slot', v: s.id, label: s.label, art: slotArt(s), sub: s.custom ? 'Custom' : '' })).join(''), 'f-grid f-3 f-art f-icons') +
						`<p class="f-note-line">${slot.worn ? `${CHAR} wears ${slot.worn} here. The new item joins the slot; you choose what to wear.` : `${CHAR} wears nothing here yet. The new item joins the slot.`}</p>`
				},
				{
					id: 'looks',
					label: 'Looks',
					value: `${looksText(S.looks)}${S.color ? ` · ${S.color}` : ''}`,
					changed: S.looks !== 1 || !!S.color,
					render: () =>
						`<div class="f-row">${rowHead('How many looks?')}${group(
							'How many looks?',
							[1, 2, 3, 4].map((n) => tile({ key: 'looks', v: n, type: 'num', label: looksText(n), art: looksSvg(n), sub: n === 1 ? 'Make it now' : `+${n - 1} gens, pick one` })).join(''),
							'f-grid f-2 f-art'
						)}</div>` +
						`<div class="f-row">${rowHead('Color hint', S.color || 'Any')}<div class="f-swatches" role="radiogroup" aria-label="Color hint" data-roving><button type="button" role="radio" class="bu-swatch f-none" data-act="set" data-key="color" data-v="" data-type="null" aria-checked="${!S.color}" aria-label="Any color" title="Any" data-k="color:"><span>${icon('ban')}</span></button>${SWATCHES.map(
							([n, c]) =>
								`<button type="button" role="radio" class="bu-swatch" style="--swatch:${c}" data-act="set" data-key="color" data-v="${n}" aria-checked="${S.color === n}" aria-label="${n}" title="${n}" data-k="color:${n}"><span></span></button>`
						).join('')}</div></div>`
				},
				{
					id: 'adv',
					label: 'Advanced',
					closed: true,
					summary: `${S.imodel} · ${S.method}`,
					value: `${S.imodel} · ${S.method}`,
					changed: S.method !== 'Direct edit' || S.imodel !== 'Automatic' || !!S.iname.trim(),
					render: () =>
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
						`<div class="f-row f-inline"><div class="f-rhead"><label for="f-iname">Name</label></div><input id="f-iname" class="bu-input f-seed f-wide" value="${esc(S.iname)}" placeholder="${esc(derive(S.idesc) || `${slot.label} item`)}" data-input="iname" data-k="input:iname" maxlength="40"/></div>` +
						`<p class="f-note-line">Plan: draw on the walk frames, fit to Walk and Cross punch, then extract the ${slot.label.toLowerCase()} layer.</p>` +
						`<div class="f-row">${rowLink('import', 'folder-input', 'Import items', 'From PNG layers or another character')}</div>`
				}
			];
		},
		recap: (S) => ({
			lead: false,
			items: [
				{ text: slotOf(S).label, section: 'slot', group: 'Slot' },
				{ text: looksText(S.looks), section: 'looks', group: 'How many looks?' }
			]
		}),
		note: (S) => (!S.idesc.trim() && !S.ref ? { text: 'Describe the item first', tone: 'block' } : { text: `About ${minutes(S)} min. You can keep working.`, tone: 'time' }),
		action: (S) => ({ label: `Make ${slotOf(S).label.toLowerCase()} item`, est: gens(itemCost(S)), blocked: !S.idesc.trim() && !S.ref }),
		blockedSection: () => 'describe',
		run(S, R2) {
			startMaking(S, R2, 0);
		},
		act: {
			iidea: (S, el) => void (S.idesc = el.dataset.v),
			ref: (S, el) => void (S.ref = el.dataset.v !== '0'),
			import: (S, el, R2) => {
				R2.toast('Import opens the item importer. Not part of this mockup.');
				return false;
			},
			noop: () => false
		},
		drawStage(ctx) {
			if (!DEMO) brackets(ctx, slotOf(ctx.S), null);
		}
	});
})();
