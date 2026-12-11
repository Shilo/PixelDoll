// Writes the round 2 capture matrix for capture.mjs.
// Usage, from the repo root:
//   node docs/design/2026-12-09-creation-redesign/round-2-jobs.mjs <out.json>
//   node docs/design/2026-12-09-creation-redesign/capture.mjs <out.json>
import fs from 'node:fs';

const page = 'http://127.0.0.1:5291/docs/design/2026-12-09-creation-redesign/mockups/round-2.html';
const flows = ['character', 'item', 'move', 'state'];
const sizes = [
	[1280, 800],
	[1024, 768],
	[768, 1024],
	[390, 844],
	[844, 390],
	[320, 568]
];
// Panel box, footer bottom, the first actor's box and any horizontal overflow, for the consistency checks.
const measure = `(() => {
	const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); };
	const foot = document.querySelector('#foot');
	return {
		panel: box(document.querySelector('#panel')),
		footBottom: foot && foot.offsetHeight ? Math.round(foot.getBoundingClientRect().bottom) : null,
		hero: box(document.querySelector('#actors canvas')),
		overflowX: document.documentElement.scrollWidth - innerWidth
	};
})()`;

const jobs = [];
const add = (screen, state, w, h, { theme = 'dark', side = '', extra = '' } = {}) =>
	jobs.push({
		url: `${page}?screen=${screen}&state=${state}&chrome=0${theme === 'light' ? '&theme=light' : ''}${side ? '&side=left' : ''}${extra}`,
		w,
		h,
		scheme: theme,
		settle: 900,
		out: `mockups/shots/r2-${screen}-${state}-${w}x${h}-${theme}${side ? '-left' : ''}.png`,
		measure
	});

for (const screen of ['characters', 'preview', 'top-down', 'side-scroller']) add(screen, 'start', 1440, 900);
for (const flow of flows)
	for (const state of ['start', 'mid', 'ready', 'progress', ...(flow === 'character' ? ['result'] : []), ...(flow === 'move' ? ['detail'] : [])]) add(flow, state, 1440, 900);
for (const [w, h] of sizes) {
	add('preview', 'start', w, h);
	for (const flow of flows) for (const state of ['start', 'mid']) add(flow, state, w, h);
}
add('characters', 'start', 390, 844);
add('top-down', 'start', 390, 844);
add('item', 'progress', 390, 844);
add('character', 'progress', 390, 844);
add('character', 'mid', 390, 500);
add('character', 'start', 1920, 1080);
add('preview', 'start', 1440, 900, { theme: 'light' });
for (const flow of flows) add(flow, 'mid', 1440, 900, { theme: 'light' });
add('character', 'mid', 390, 844, { theme: 'light' });
add('preview', 'start', 1440, 900, { side: 'left' });
add('characters', 'start', 1440, 900, { side: 'left' });
add('character', 'start', 1440, 900, { side: 'left' });
add('item', 'mid', 1440, 900, { side: 'left' });

fs.writeFileSync(process.argv[2], JSON.stringify(jobs, null, 1));
console.log(`${jobs.length} jobs`);
