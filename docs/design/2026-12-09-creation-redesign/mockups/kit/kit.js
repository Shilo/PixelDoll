/* Mockup kit for the creation redesign. Design evidence only, never shipped.
   Draws the bundled demo fixture (app/public/fixtures/s2) the way the app's compositor would,
   so every mockup shows real PixelDoll pixels on the real world scene. */
(() => {
	const here = document.currentScript.src;
	const PUBLIC = new URL('../../../../../app/public/', here).href;
	const FIXTURE = PUBLIC + 'fixtures/s2/layers/';
	const CELL = 64;
	const MOVES = { walk: 8, 'cross-punch': 6 };
	const ROWS = { south: 0, east: 1, north: 2, west: 1 };
	/* id: [slot, z, moves it has artwork for] */
	const ITEMS = {
		base: ['body', 10, ['walk', 'cross-punch'], 'Base body'],
		vest_leather: ['torso_inner', 40, ['walk', 'cross-punch'], 'Leather vest'],
		cape_red: ['back', 90, ['walk', 'cross-punch'], 'Red cape'],
		hair_brown: ['hair', 110, ['walk', 'cross-punch'], 'Messy brown hair'],
		helmet_steel: ['head', 130, ['walk', 'cross-punch'], 'Steel helmet'],
		hat_wizard: ['head', 130, ['walk'], 'Wizard hat'],
		sword_steel: ['main_hand', 150, ['walk', 'cross-punch'], 'Steel longsword']
	};
	const OUTFIT = ['base', 'vest_leather', 'cape_red', 'hair_brown', 'helmet_steel', 'sword_steel'];
	const BARE = ['base'];

	const cache = new Map();
	const sheet = (item, move) => {
		const key = item + '/' + move;
		if (!cache.has(key)) {
			const image = new Image();
			image.src = `${FIXTURE}${ITEMS[item][0]}/${item}/main/${move}.png`;
			cache.set(key, image);
		}
		return cache.get(key);
	};

	const params = new URLSearchParams(location.search);
	const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

	/* One animated, composited actor. Options:
	   items: fixture item ids, drawn in z order      move: 'walk' | 'cross-punch'
	   dir: 'south' | 'east' | 'north' | 'west'        playing: animate the move
	   frame: cell shown while paused                  fps: default 10
	   ghost: item ids drawn pulsing (not made yet)    silhouette: CSS color for an unborn subject
	   only: draw a single item without the body (item hero) */
	function actor(canvas, options = {}) {
		const state = {
			items: OUTFIT,
			move: 'walk',
			dir: 'south',
			playing: !reduced,
			frame: 0,
			fps: 10,
			ghost: [],
			silhouette: null,
			...options
		};
		canvas.width = canvas.height = CELL;
		canvas.classList.add('pd-pixels');
		const ctx = canvas.getContext('2d');
		ctx.imageSmoothingEnabled = false;
		let started = performance.now();
		function paint(now) {
			const count = MOVES[state.move];
			const cell = state.playing ? Math.floor(((now - started) / 1000) * state.fps) % count : state.frame % count;
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			ctx.globalCompositeOperation = 'source-over';
			ctx.globalAlpha = 1;
			ctx.clearRect(0, 0, CELL, CELL);
			if (state.dir === 'west') ctx.setTransform(-1, 0, 0, 1, CELL, 0);
			const drawn = [...new Set([...state.items, ...state.ghost])]
				.filter((id) => ITEMS[id] && ITEMS[id][2].includes(state.move))
				.sort((a, b) => ITEMS[a][1] - ITEMS[b][1]);
			for (const id of drawn) {
				const image = sheet(id, state.move);
				if (!image.complete || !image.naturalWidth) continue;
				ctx.globalAlpha = state.ghost.includes(id) ? 0.35 + 0.3 * (0.5 + 0.5 * Math.sin(now / 320)) : 1;
				ctx.drawImage(image, cell * CELL, ROWS[state.dir] * CELL, CELL, CELL, 0, 0, CELL, CELL);
			}
			if (state.silhouette) {
				ctx.globalAlpha = 1;
				ctx.globalCompositeOperation = 'source-in';
				ctx.setTransform(1, 0, 0, 1, 0, 0);
				ctx.fillStyle = state.silhouette;
				ctx.fillRect(0, 0, CELL, CELL);
			}
			requestAnimationFrame(paint);
		}
		requestAnimationFrame(paint);
		return {
			state,
			set(patch) {
				if (patch.move && patch.move !== state.move) started = performance.now();
				Object.assign(state, patch);
			}
		};
	}

	/* The app's Size guide mannequin (SizePreview.svelte), for a subject that does not exist yet. */
	function mannequin(canvas, { body = 64, frame = 80, color } = {}) {
		const cell = Math.max(32, Math.min(256, frame));
		const size = Math.max(1, Math.min(cell, body));
		canvas.width = canvas.height = cell;
		canvas.classList.add('pd-pixels');
		const ctx = canvas.getContext('2d');
		ctx.clearRect(0, 0, cell, cell);
		ctx.fillStyle = color || getComputedStyle(canvas).getPropertyValue('--bu-muted').trim() || '#b8b5ad';
		const u = size / 16;
		const x = Math.floor((cell - size) / 2);
		const y = Math.max(0, cell - size - 4);
		const rect = (a, b, w, h) =>
			ctx.fillRect(x + Math.round(a * u), y + Math.round(b * u), Math.max(1, Math.round(w * u)), Math.max(1, Math.round(h * u)));
		rect(6, 1, 4, 4);
		rect(5, 6, 6, 5);
		rect(3, 6, 2, 6);
		rect(11, 6, 2, 6);
		rect(5, 11, 2, 5);
		rect(9, 11, 2, 5);
	}

	/* An item-only thumbnail, tightly cropped the way Wardrobe tiles are. */
	function thumb(canvas, item, { move = 'walk', dir = 'south' } = {}) {
		canvas.classList.add('pd-pixels');
		const image = sheet(item, move);
		const draw = () => {
			const scratch = document.createElement('canvas');
			scratch.width = scratch.height = CELL;
			const sctx = scratch.getContext('2d');
			sctx.drawImage(image, 0, ROWS[dir] * CELL, CELL, CELL, 0, 0, CELL, CELL);
			let box = [0, 0, CELL, CELL];
			try {
				const data = sctx.getImageData(0, 0, CELL, CELL).data;
				let x0 = CELL, y0 = CELL, x1 = 0, y1 = 0;
				for (let y = 0; y < CELL; y++)
					for (let x = 0; x < CELL; x++)
						if (data[(y * CELL + x) * 4 + 3] > 8) {
							x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
						}
				if (x1 >= x0) box = [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
			} catch {
				/* file:// pages cannot read pixels; show the whole cell instead */
			}
			canvas.width = box[2];
			canvas.height = box[3];
			canvas.getContext('2d').drawImage(scratch, box[0], box[1], box[2], box[3], 0, 0, box[2], box[3]);
		};
		if (image.complete && image.naturalWidth) draw();
		else image.addEventListener('load', draw, { once: true });
	}

	function theme(value) {
		const next = value || params.get('theme') || 'dark';
		if (next === 'light') document.documentElement.dataset.theme = 'light';
		else delete document.documentElement.dataset.theme;
		return next;
	}

	/* A small reviewer strip for switching flow and theme. Not part of the design: hide it with ?chrome=0 or the H key. */
	function mockbar(flows, current) {
		if (params.get('chrome') === '0') return;
		const bar = document.createElement('nav');
		bar.className = 'pd-mockbar';
		bar.setAttribute('aria-label', 'Mockup reviewer controls');
		const link = (label, key, value, active) => {
			const next = new URLSearchParams(location.search);
			next.set(key, value);
			return `<a href="?${next}" ${active ? 'aria-current="true"' : ''}>${label}</a>`;
		};
		const now = params.get('theme') || 'dark';
		bar.innerHTML =
			flows.map(([id, label]) => link(label, 'flow', id, id === current)).join('') +
			'<span></span>' +
			link('Dark', 'theme', 'dark', now === 'dark') +
			link('Light', 'theme', 'light', now === 'light');
		document.body.append(bar);
		addEventListener('keydown', (event) => {
			if (event.key === 'h' && !/input|textarea|select/i.test(event.target.tagName)) bar.hidden = !bar.hidden;
		});
	}

	function icons() {
		if (window.lucide) window.lucide.createIcons({ attrs: { 'stroke-width': 1.6 } });
	}

	theme();
	window.PD = { actor, mannequin, thumb, theme, mockbar, icons, params, ITEMS, OUTFIT, BARE, MOVES, PUBLIC };
})();
