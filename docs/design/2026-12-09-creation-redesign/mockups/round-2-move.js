/* Round 2: New move, a flow definition on the shared shell. Design evidence only, never shipped.
   The stage is Preview's lineup, paused on the start frame. A template is never played on the character before paying:
   the stage only shows the pose the move starts from. Controls and wording are round 1's (FINAL-SPEC.md, final.js). */
(() => {
	const { icon, esc, rowHead, group, tile, priced, describe, rowLink, stepper, strip, progressList, slotGrid, gens } = R2.ui;
	const { CHAR } = R2.data;

	/* ---------- Data (round 1) ---------- */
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
	/* Advanced: the longer template list. Round 1 named them; the one-line motions are this pass's. */
	const MORE = [
		['Crouch', true, 'Lowering into a crouch and holding it.'],
		['Climb', true, 'Climbing a ladder hand over hand.'],
		['Kick', false, 'A quick front kick with the leading leg.'],
		['Shoot bow', false, 'Drawing a bow and releasing the string.'],
		['Block', false, 'Raising the off hand to block a blow.'],
		['Roll', false, 'Tucking into a forward roll and rising.'],
		['Wave', true, 'Waving with the free hand raised high.'],
		['Push', true, 'Leaning in and pushing something heavy.'],
		['Sneak', true, 'Creeping forward low and slow.'],
		['Dodge', false, 'Stepping sharply aside from an attack.'],
		['Throw', false, 'Winding up and throwing overhand.'],
		['Pick up', false, 'Bending down to pick something up.']
	].map(([label, loop, text]) => ({ id: label.toLowerCase().replace(/\s+/g, '-'), label, loop, frames: 8, text }));
	const ALL = [...TEMPLATES, ...MORE];
	const MOVE_MODELS = [
		['Skeleton V3', 4, 'Follows the rig'],
		['V3', 6, 'Freer motion'],
		['Pixminimax', 5, 'Longer clips']
	];
	const SOURCES = [
		{ id: 'standing', label: 'Standing', move: 'walk' },
		{ id: 'walk', label: 'Walk', move: 'walk' },
		{ id: 'cross-punch', label: 'Cross punch', move: 'cross-punch' }
	];
	const SAMPLE = 'Spinning on one foot with arms out, then stopping to bow';
	const DIRS = ['S', 'E', 'N', 'W'];
	const STEPS = ['Pose the rig', 'Draw frames', 'Check frames'];

	/* ---------- Derived values ---------- */
	const tpl = (S) => ALL.find((t) => t.id === S.tpl);
	const loops = (S) => (S.loop === null ? tpl(S).loop : S.loop);
	const frames = (S) => S.frames ?? tpl(S).frames;
	const costOf = (S, model) => Math.max(1, Math.round((MOVE_MODELS.find((m) => m[0] === model)[1] * frames(S)) / 8));
	const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
	/* A short move name from a description: its first word, which is usually the motion ("Spinning on one foot" reads
	   "Spinning"). Character and item names keep three words; a move name sits in a button. */
	const derive = (text) =>
		cap(
			text
				.trim()
				.replace(/^(an?|the)\s+/i, '')
				.split(/[\s,.]+/)
				.filter(Boolean)[0] || ''
		);
	const moveName = (S) => (S.tpl === 'describe' ? derive(S.mdesc) || 'Custom move' : tpl(S).label);
	const source = (S) => SOURCES.find((s) => s.id === S.src);
	const srcText = (S) => (S.src === 'standing' ? 'Standing' : `${source(S).label}, frame ${S.srcFrame + 1}`);
	const loopText = (S) => (loops(S) ? 'Loops' : 'Plays once');
	const advSummary = (S) => [S.mmodel, S.endFrame && 'start and end frames'].filter(Boolean).join(' · ');
	const blocked = (S) => S.tpl === 'describe' && !S.mdesc.trim();

	/* ---------- Generating: back to Preview's Moves, a row with a percent ring; "Show progress" reopens the panel ---------- */
	const ETA = 'About 4 min';
	const percent = (S) => Math.min(92, Math.round(((S.step === 0 ? 0.5 : 1 + S.arrived) / (DIRS.length + 2)) * 100));
	let timer = null;
	function begin(S, R2) {
		R2.app.startJob({ flow: 'move', tab: 'moves', name: moveName(S), p: percent(S), eta: ETA });
		clearInterval(timer);
		/* The mockup steps through the plan and holds on the last check; the real job finishes on PixelLab's time. */
		timer = setInterval(() => {
			if (S.step === 0) S.step = 1;
			else if (S.arrived < DIRS.length) S.arrived++;
			else {
				S.step = 2;
				clearInterval(timer);
			}
			R2.app.setJob('move', percent(S));
			if (R2.app.id === 'move') R2.refresh({ keepScroll: true });
		}, 2000);
	}
	function land(S, R2) {
		const prev = R2.app.trail.pop();
		R2.go('preview', { tab: 'moves', push: false, scroll: prev && prev.id === 'preview' && prev.tab === 'moves' ? prev.scroll : 0 });
		R2.toast(`Making ${moveName(S)}. ${ETA}.`, { action: 'Show progress', act: 'show:move' });
	}

	R2.flow('move', {
		title: 'New move',
		owner: `for ${CHAR}`,
		stage: 'preview',
		bar: 'source',
		parent: { screen: 'preview', tab: 'moves' },
		initial: () => ({
			phase: 'edit',
			start: 'start',
			step: 0,
			arrived: 0,
			tpl: 'idle',
			mdesc: '',
			src: 'standing',
			srcFrame: 0,
			loop: null,
			frames: null,
			mmodel: 'Skeleton V3',
			endFrame: false,
			moreTpl: false
		}),
		init(S, state, st) {
			clearInterval(timer);
			S.start = state;
			if (state === 'mid') {
				Object.assign(S, { tpl: 'slash', src: 'walk', srcFrame: 2 });
				st.cur = 1;
			}
			if (state === 'ready') Object.assign(S, { tpl: 'describe', mdesc: SAMPLE });
			/* progress: the landing in Moves; detail: the progress panel itself. Both use the Ready sample. */
			if (state === 'progress' || state === 'detail') Object.assign(S, { tpl: 'describe', mdesc: SAMPLE, phase: 'progress', step: 1, arrived: 1 });
		},
		/* The progress panel's own address is detail; progress is the landing. */
		urlState: (S) => (S.phase === 'edit' ? S.start : 'detail'),
		entered(S, R2, opts) {
			if (S.phase === 'progress' && ['progress', 'detail'].includes(opts.state) && !R2.app.jobs.some((j) => j.flow === 'move')) {
				begin(S, R2);
				if (opts.state === 'progress') land(S, R2);
				return;
			}
			if (S.phase === 'edit' && opts.state === 'mid') R2.goSection('start');
		},
		phase: (S) => S.phase,
		/* The source bar and the Start from section read and write the same two values. */
		source: (S) => {
			const s = source(S);
			return { name: s.label, move: s.move, frame: S.srcFrame, frames: S.src === 'standing' ? 1 : PD.MOVES[s.move] };
		},
		get: (S, key) => (key === 'frames' ? frames(S) : S[key]),
		sections: (S) => [
			{
				id: 'move',
				label: 'Motion',
				value: moveName(S),
				changed: S.tpl !== 'idle',
				render: () =>
					group(
						'Which move?',
						TEMPLATES.map((t) =>
							tile({ key: 'tpl', v: t.id, label: t.label, art: icon(t.icon), sub: t.id === 'describe' ? 'Your own' : `${t.loop ? 'Loops' : 'Once'} · ${t.frames}` })
						).join(''),
						'f-grid f-2 f-moves'
					) +
					(S.tpl === 'describe'
						? `<div class="m-gap">${describe('mdesc', 900, 'Spinning on one foot with arms out', 'Describe the motion', { tools: false })}</div>`
						: `<p class="m-template">${esc(tpl(S).text)}</p>`) +
					`<p class="f-note-line">Describe body motion only. Weapons and props come from items.</p><p class="f-note-line m-has">Has Walk and Cross punch</p>`
			},
			{
				id: 'start',
				label: 'Start from',
				value: srcText(S),
				changed: S.src !== 'standing',
				render: () =>
					group(
						'Start from',
						SOURCES.map((s) => tile({ key: 'src', v: s.id, label: s.label, art: `<canvas data-frame="outfit:${s.move}:0"></canvas>` })).join(''),
						'f-grid f-3 f-art m-thumbs'
					) +
					(S.src === 'standing' ? `<p class="f-note-line">The first frame of Walk, standing still.</p>` : strip('srcFrame', source(S).move, source(S).label))
			},
			{
				id: 'timing',
				label: 'Timing',
				value: `${loopText(S)} · ${frames(S)} frames`,
				changed: S.loop !== null || S.frames !== null,
				render: () =>
					`<div class="f-row m-switchrow"><label class="bu-check" for="m-loop"><span><strong>Loop</strong><small>Repeats by default in exports.</small></span><input type="checkbox" class="bu-switch" id="m-loop" data-input="loop" data-k="input:loop" ${loops(S) ? 'checked' : ''}/></label></div>` +
					`<div class="f-row">${rowHead('Frames', `${frames(S)}`)}${stepper('frames', frames(S), { min: 4, max: 16, step: 1, unit: 'frames', label: 'Frames' })}${
						S.frames !== null
							? `<button type="button" class="bu-action f-mini m-reset" data-act="resetFrames" data-k="resetFrames">${icon('rotate-ccw')}Default (${tpl(S).frames} frames)</button>`
							: `<p class="f-note-line">Default for ${esc(tpl(S).label === 'Describe' ? 'your own move' : tpl(S).label)}.</p>`
					}</div>`
			},
			{
				id: 'adv',
				label: 'Advanced',
				closed: true,
				summary: advSummary(S),
				value: advSummary(S),
				changed: S.mmodel !== 'Skeleton V3' || S.endFrame || MORE.some((t) => t.id === S.tpl),
				render: () =>
					`<div class="f-row">${rowHead('AI model', S.mmodel)}${priced('mmodel', MOVE_MODELS, (m) => costOf(S, m) - MOVE_MODELS.find((x) => x[0] === m)[1])}</div>` +
					`<div class="f-row">${rowLink('moreTpl', 'list', 'More templates', `${MORE.length} more moves`, S.moreTpl)}${
						S.moreTpl ? group('More templates', MORE.map((t) => tile({ key: 'tpl', v: t.id, label: t.label })).join(''), 'f-grid f-3 f-text m-more') : ''
					}</div>` +
					`<div class="f-row m-switchrow"><label class="bu-check" for="m-endf"><span><strong>Start and end frames</strong><small>Pick an end pose per direction.</small></span><input type="checkbox" class="bu-switch" id="m-endf" data-input="endFrame" data-k="input:endFrame" ${S.endFrame ? 'checked' : ''}/></label></div>` +
					`<div class="f-row">${rowLink('import', 'folder-input', 'Import moves', 'From a sprite sheet or GIF')}</div>`
			}
		],
		recap: (S) => ({
			lead: false,
			items: [
				{ text: `From ${srcText(S)}`, section: 'start', group: 'Start from' },
				{ text: `${frames(S)} frames`, section: 'timing', focus: '[data-input="frames"]' },
				{ text: loopText(S), section: 'timing', focus: '#m-loop' }
			]
		}),
		note: (S) => (blocked(S) ? { text: 'Describe the motion first', tone: 'block' } : { text: 'About 4 min · No items included', tone: 'time' }),
		action: (S) => ({ label: `Generate ${moveName(S)}`, est: gens(costOf(S, S.mmodel)), blocked: blocked(S) }),
		blockedSection: () => ({ section: 'move', focus: '#f-mdesc' }),
		run(S, R2) {
			Object.assign(S, { phase: 'progress', step: 0, arrived: 0 });
			begin(S, R2);
			land(S, R2);
		},
		progress: (S) => ({
			heading: `Generating ${moveName(S)}`,
			content:
				progressList({ steps: STEPS, current: S.step, slots: slotGrid(DIRS, S.arrived, 'outfit') }) +
				`<p class="f-muted">${S.arrived} of ${DIRS.length} directions drawn · ${frames(S)} frames each, ${loops(S) ? 'looping' : 'played once'}, from ${esc(srcText(S))}.</p>`,
			note: 'Keeps running if you leave. Moves shows its progress.',
			buttons: [['leave', 'Back to Moves', 'outline']]
		}),
		act: {
			'src-step'(S, el) {
				const n = PD.MOVES[source(S).move];
				S.srcFrame = (S.srcFrame + Number(el.dataset.v) + n) % n;
			},
			resetFrames: (S) => void (S.frames = null),
			moreTpl: (S) => void (S.moreTpl = !S.moreTpl),
			import: (S, el, R2) => {
				R2.toast('Import moves reads a sprite sheet or GIF. Not in this mockup.');
				return false;
			},
			leave: (S, el, R2) => {
				R2.back();
				return false;
			}
		},
		set(S, key, v) {
			if (key === 'tpl') Object.assign(S, { loop: null, frames: null });
			if (key === 'src') S.srcFrame = v === 'standing' ? 0 : Math.min(3, PD.MOVES[source(S).move] - 1);
		},
		input: () => false
	});
})();
