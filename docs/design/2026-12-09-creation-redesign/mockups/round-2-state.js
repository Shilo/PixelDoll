/* Round 2: New state, a flow definition on the shared shell. Design evidence only, never shipped.
   The stage is Preview's lineup frozen on the source frame. Keeping the pose is free and saves at once to the Studio's
   States tab; editing it is paid and shows the progress panel like a move. Wording is round 1's (FINAL-SPEC.md). */
(() => {
	const { icon, esc, rowHead, group, tile, priced, chips, describe, strip, progressList, slotGrid, gens } = R2.ui;
	const { CHAR } = R2.data;

	/* ---------- Data (round 1) ---------- */
	const STATE_MODELS = [
		['Pro', 2, 'Default'],
		['Pro Flash', 1, 'Faster'],
		['Pixen', 1, 'No reference']
	];
	const SOURCES = [
		{ id: 'standing', label: 'Standing', move: 'walk' },
		{ id: 'walk', label: 'Walk', move: 'walk' },
		{ id: 'cross-punch', label: 'Cross punch', move: 'cross-punch' }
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
	const CHOICES = [
		[false, 'Keep this pose', 'Free. A copy of the frame you see.', 'copy'],
		[true, 'Edit this pose', 'Paid. Describe what to change.', 'wand-sparkles']
	];
	const DIRS = ['S', 'E', 'N', 'W'];

	/* ---------- Derived values ---------- */
	const source = (S) => SOURCES.find((s) => s.id === S.smove);
	const srcText = (S) => (S.smove === 'standing' ? 'Standing' : `${source(S).label}, frame ${S.sframe + 1}`);
	const suggested = (S) => `${source(S).label} pose`;
	const stateName = (S) => S.sname.trim() || suggested(S);
	const cost = (S) => STATE_MODELS.find((m) => m[0] === S.smodel)[1];
	const blocked = (S) => S.edit && !S.instr.trim();

	/* A saved state joins the Studio's States list. */
	function save(S, R2) {
		R2.app.addState(stateName(S), { from: srcText(S), move: source(S).move, frame: S.sframe });
		R2.back();
		R2.toast('Saved to States', { tone: 'success' });
	}

	/* ---------- A paid edit: back to States, a row with a percent ring; "Show progress" reopens the panel ---------- */
	const ETA = 'About 1 min';
	const percent = (S) => Math.min(92, Math.round(((S.arrived + (S.step ? 1 : 0) + 0.5) / (DIRS.length + 2)) * 100));
	let timer = null;
	function begin(S, R2) {
		R2.app.startJob({ flow: 'state', tab: 'states', name: stateName(S), p: percent(S), eta: ETA });
		clearInterval(timer);
		timer = setInterval(() => {
			if (S.arrived < DIRS.length) S.arrived++;
			else {
				S.step = 1;
				clearInterval(timer);
			}
			R2.app.setJob('state', percent(S));
			if (R2.app.id === 'state') R2.refresh({ keepScroll: true });
		}, 2000);
	}
	function land(S, R2) {
		const prev = R2.app.trail.pop();
		R2.go('preview', { tab: 'states', push: false, scroll: prev && prev.id === 'preview' && prev.tab === 'states' ? prev.scroll : 0 });
		R2.toast(`Making ${stateName(S)}. ${ETA}.`, { action: 'Show progress', act: 'show:state' });
	}

	R2.flow('state', {
		title: 'New state',
		owner: `for ${CHAR}`,
		stage: 'preview',
		bar: 'source',
		parent: { screen: 'preview', tab: 'states' },
		initial: () => ({
			phase: 'edit',
			start: 'start',
			step: 0,
			arrived: 0,
			smove: 'walk',
			sframe: 3,
			sname: 'Walk pose',
			named: false,
			edit: false,
			instr: '',
			ref: false,
			smodel: 'Pro'
		}),
		init(S, state, st) {
			clearInterval(timer);
			S.start = state;
			if (state !== 'start') Object.assign(S, { edit: true, instr: POSE_IDEAS['Arms crossed'] });
			if (state === 'mid') st.cur = 1;
			/* progress: the landing in States; detail: the progress panel itself. */
			if (state === 'progress' || state === 'detail') Object.assign(S, { phase: 'progress', step: 0, arrived: 1, sname: 'Arms crossed', named: true });
		},
		/* The progress panel's own address is detail; progress is the landing. */
		urlState: (S) => (S.phase === 'edit' ? S.start : 'detail'),
		entered(S, R2, opts) {
			if (S.phase === 'progress' && ['progress', 'detail'].includes(opts.state) && !R2.app.jobs.some((j) => j.flow === 'state')) {
				begin(S, R2);
				if (opts.state === 'progress') land(S, R2);
				return;
			}
			if (S.phase === 'edit' && opts.state === 'mid') R2.goSection('change');
		},
		phase: (S) => S.phase,
		source: (S) => ({ name: source(S).label, move: source(S).move, frame: S.sframe, frames: S.smove === 'standing' ? 1 : PD.MOVES[source(S).move] }),
		sections: (S) => [
			{
				id: 'pose',
				label: 'Pose',
				value: srcText(S),
				changed: S.smove !== 'walk' || S.sframe !== 3,
				render: () =>
					`<div class="f-row s-name"><div class="f-rhead"><h3><label for="s-name">Name</label></h3></div><input class="bu-input" id="s-name" value="${esc(S.sname)}" placeholder="${esc(suggested(S))}" maxlength="40" autocomplete="off" spellcheck="false" data-input="sname" data-k="input:sname"/></div>` +
					`<div class="f-row">${rowHead('Which pose?', srcText(S))}${group(
						'Which pose?',
						SOURCES.map((s) => tile({ key: 'smove', v: s.id, label: s.label, art: `<canvas data-frame="outfit:${s.move}:0"></canvas>` })).join(''),
						'f-grid f-3 f-art m-thumbs'
					)}${S.smove === 'standing' ? `<p class="f-note-line">The first frame of Walk, standing still.</p>` : strip('sframe', source(S).move, source(S).label)}</div>`
			},
			{
				id: 'change',
				label: 'Change',
				value: S.edit ? 'Edit (paid)' : 'Keep (free)',
				changed: S.edit,
				render: () =>
					group(
						'Keep or edit',
						CHOICES.map(([v, t, sub, ic]) => {
							const on = S.edit === v;
							return `<button type="button" role="radio" class="bu-tile s-choice" data-act="edit" data-v="${v}" aria-checked="${on}" data-k="edit:${v}">${on ? `<span class="bu-tile-check">${icon('check')}</span>` : ''}${icon(ic)}<span class="s-choice-text"><strong>${t}</strong><small>${sub}</small></span></button>`;
						}).join(''),
						'f-grid f-2 s-choices'
					) +
					(S.edit
						? `<div class="s-edit">${describe('instr', 600, 'Sitting cross-legged, hands on knees', 'Instructions', { tools: false, ref: true })}${chips(Object.keys(POSE_IDEAS), 'pidea')}<div class="f-row s-model">${rowHead('AI model', S.smodel)}${priced('smodel', STATE_MODELS)}</div></div>`
						: '')
			}
		],
		recap: (S) => ({ lead: false, items: [{ text: srcText(S), section: 'pose', group: 'Which pose?' }] }),
		note: (S) =>
			!S.edit
				? { text: "Free. Nothing is sent to PixelLab. Equipment isn't copied.", tone: 'free' }
				: blocked(S)
					? { text: 'Describe the change first', tone: 'block' }
					: { text: "About 1 min. Equipment isn't copied.", tone: 'time' },
		action: (S) => (S.edit ? { label: 'Generate state', est: gens(cost(S)), blocked: blocked(S) } : { label: 'Create state', est: '', blocked: false }),
		blockedSection: () => ({ section: 'change', focus: '#f-instr' }),
		run(S, R2) {
			if (!S.edit) return save(S, R2);
			Object.assign(S, { phase: 'progress', step: 0, arrived: 0 });
			begin(S, R2);
			land(S, R2);
		},
		progress: (S) => ({
			heading: `Generating ${stateName(S)}`,
			content:
				progressList({ steps: ['Edit the pose', 'Check frames'], current: S.step, slots: slotGrid(DIRS, S.arrived, 'outfit') }) +
				`<p class="f-muted">${S.arrived} of ${DIRS.length} directions edited, from ${esc(srcText(S))}.</p>`,
			note: 'Keeps running if you leave. States shows its progress.',
			buttons: [['leave', 'Back to States', 'outline']]
		}),
		act: {
			'src-step'(S, el) {
				const n = PD.MOVES[source(S).move];
				S.sframe = (S.sframe + Number(el.dataset.v) + n) % n;
			},
			edit: (S, el) => void (S.edit = el.dataset.v === 'true'),
			pidea: (S, el) => void (S.instr = POSE_IDEAS[el.dataset.v]),
			ref: (S, el) => void (S.ref = el.dataset.v !== '0'),
			leave: (S, el, R2) => {
				R2.back();
				return false;
			}
		},
		set(S, key, v) {
			if (key !== 'smove') return;
			S.sframe = v === 'standing' ? 0 : Math.min(S.sframe, PD.MOVES[source(S).move] - 1);
			/* The suggested name follows the source until the user types their own. */
			if (!S.named) S.sname = suggested(S);
		},
		input(S, key) {
			if (key === 'sname') S.named = true;
			return false;
		}
	});
})();
