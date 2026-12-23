// Joint-follow quality on the frozen bench corpus (docs/architecture/joint-follow.md): each case keeps only its Standing
// frames, joint follow fills walk and slash, and the followed frames are scored against the real generated frames.
// Offline, deterministic, no API client: it cannot spend. `node scripts/follow-bench.ts [--case <substring>]`
import { readFileSync } from 'node:fs';
import { decodePngBytes } from '../src/lib/image/pngraw.ts';
import { makeImg, type Img } from '../src/lib/image/png.ts';
import { cellHash, DEFAULT_MOVE, type Rig } from '../src/lib/rig/rig.ts';
import { SLOTS } from '../src/lib/items/items.ts';
import { cellImg } from '../src/lib/runtime/paperdoll.js';
import { followInfo, followView, type FollowMode } from '../src/lib/compose/follow.ts';
import { CURRENT_FORMAT, type Item, type Project, type Sha256 } from '../src/lib/store/manifest.ts';
import { runCase } from './bench.ts';

const FIX = new URL('../test/fixtures/bench/', import.meta.url);
const only = process.argv.includes('--case')
	? process.argv[process.argv.indexOf('--case') + 1]
	: '';
const cases = (
	JSON.parse(readFileSync(new URL('cases.json', FIX), 'utf8')) as {
		id: string;
		body: string;
		slot: string;
		pad: number;
		role?: string;
	}[]
).filter((c) => c.role !== 'reference' && c.id.includes(only));

async function bodyProject(name: string): Promise<Project> {
	const json = JSON.parse(readFileSync(new URL(`body${name}.json`, FIX), 'utf8')) as {
		rig: Rig;
		rows: string[];
		cols: string[];
	};
	const sheet = await decodePngBytes(new Uint8Array(readFileSync(new URL(`body${name}.png`, FIX))));
	const rig = structuredClone(json.rig),
		n = rig.cell.w;
	const images = new Map<string, Img>(),
		cells: Record<string, Record<string, Sha256[]>> = {};
	for (const [r, dir] of json.rows.entries())
		for (const [c, col] of json.cols.entries()) {
			const im = makeImg(n, n);
			for (let y = 0; y < n; y++)
				im.data.set(
					sheet.data.subarray(
						((r * n + y) * sheet.w + c * n) * 4,
						((r * n + y) * sheet.w + c * n + n) * 4
					),
					y * n * 4
				);
			const h = await cellHash(im);
			images.set(h, im);
			const [anim, i] = col === 'rest' ? [DEFAULT_MOVE, '0'] : col.split('/');
			((cells[anim] ??= {})[dir] ??= [])[+i] = h;
		}
	rig.animations.unshift({
		id: DEFAULT_MOVE,
		cells: 1,
		loop: true,
		frames: [{ cell: 0, ms: 100 }]
	});
	const body: Item = {
		id: 'base',
		name: 'Body',
		slot: 'body',
		status: 'accepted',
		mirror: 'flip',
		materials: [],
		prompt: '',
		baseHash: rig.baseHash,
		provenance: [],
		layers: [{ id: 'main', role: 'fg', z: 10, cells: cells as never }]
	};
	return {
		images,
		manifest: {
			format: CURRENT_FORMAT,
			name: name,
			app: 'bench',
			rig,
			items: [body],
			materials: [],
			slots: [{ id: 'body', class: 'base', z: 10 }],
			presets: []
		}
	};
}

const opaque = (im: Img | null | undefined, i: number) => !!im && im.data[i * 4 + 3] > 0;
function centroid(im: Img) {
	let x = 0,
		y = 0,
		n = 0;
	for (let i = 0; i < im.w * im.h; i++)
		if (opaque(im, i)) {
			x += i % im.w;
			y += Math.floor(i / im.w);
			n++;
		}
	return n ? { x: x / n, y: y / n, n } : undefined;
}
function iou(a: Img, b: Img) {
	let both = 0,
		any = 0;
	for (let i = 0; i < a.w * a.h; i++) {
		const p = opaque(a, i),
			q = opaque(b, i);
		if (p && q) both++;
		if (p || q) any++;
	}
	return any ? both / any : 1;
}

const rows: string[] = [];
for (const c of cases) {
	const project = await bodyProject(c.body);
	const real = new Map<string, Img>();
	for (const cell of (await runCase(c as never)).cells)
		real.set(cell.key.replace(/^rest\//, `${DEFAULT_MOVE}/`), cell.layer);
	const def = SLOTS.find((s) => s.id === c.slot)!;
	const layerCells: Record<string, Record<string, Sha256[]>> = {};
	for (const [key, im] of real) {
		if (!key.startsWith(`${DEFAULT_MOVE}/`)) continue;
		const [, dir] = key.split('/');
		const h = await cellHash(im);
		project.images.set(h, im);
		(layerCells[DEFAULT_MOVE] ??= {})[dir] = [h];
	}
	const n = project.manifest.rig.cell.w;
	const layer = {
		id: 'main' as const,
		role: 'fg' as const,
		z: def.z,
		cells: layerCells as never,
		...(c.pad && {
			cell: { w: n + 2 * c.pad, h: n + 2 * c.pad },
			pivot: { x: project.manifest.rig.pivot.x + c.pad, y: project.manifest.rig.pivot.y + c.pad }
		})
	};
	project.manifest.slots.push(structuredClone(def));
	const coverage = Object.keys(layerCells[DEFAULT_MOVE]).map((d) => `${DEFAULT_MOVE}/${d}/0`);
	// "move, no joints": as a move whose frames PixelLab found no joints on, where only the body's pixels place the item.
	const jointless = structuredClone(project.manifest.rig);
	delete jointless.rest;
	delete jointless.anchors;
	for (const clip of jointless.animations) delete clip.sources;
	for (const [label, mode, rig] of [
		['move', 'move', project.manifest.rig],
		['move, no joints', 'move', jointless],
		['turn', 'turn', project.manifest.rig]
	] as [string, FollowMode, Rig][]) {
		const item: Item = {
			id: c.id,
			name: c.id,
			slot: c.slot,
			status: 'accepted',
			mirror: 'flip',
			materials: [],
			prompt: '',
			baseHash: project.manifest.rig.baseHash,
			provenance: [],
			coverage: coverage as never,
			follow: mode,
			layers: [layer]
		};
		const p: Project = {
			...project,
			manifest: { ...project.manifest, rig, items: [project.manifest.items[0], item] }
		};
		const view = followView(p);
		const info = followInfo(view).get(c.id);
		const followedLayer = view.manifest.items[1].layers[0];
		const scores: Record<string, { iou: number[]; err: number[]; cells: number; flags: number }> =
			{};
		for (const key of info?.cells ?? []) {
			const [anim, dir, i] = key.split('/');
			const got = cellImg(view, followedLayer, anim, dir as never, +i);
			const want = real.get(key);
			if (!got || !want) continue;
			const a = centroid(got),
				b = centroid(want);
			const s = (scores[`${anim}/${dir}`] ??= { iou: [], err: [], cells: 0, flags: 0 });
			s.cells++;
			s.iou.push(iou(got, want));
			if (a && b) s.err.push(Math.hypot(a.x - b.x, a.y - b.y));
			if (info!.checks[key]?.length) s.flags++;
		}
		const avg = (v: number[]) => (v.length ? v.reduce((x, y) => x + y, 0) / v.length : NaN);
		for (const [clip, s] of Object.entries(scores))
			rows.push(
				`| ${c.id} | ${c.slot} | ${label} | ${clip} | ${s.cells} | ${avg(s.iou).toFixed(2)} | ${avg(s.err).toFixed(1)} | ${Math.max(...s.err).toFixed(1)} | ${s.flags} |`
			);
		if (!info) rows.push(`| ${c.id} | ${c.slot} | ${label} | (nothing followed) | 0 | | | | |`);
	}
}
console.log(
	'| case | slot | mode | clip | cells | mean IoU | mean centroid px | worst px | flagged |'
);
console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const row of rows) console.log(row);
