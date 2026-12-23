// Names and color groups of 19 live items, scored against labels.json (made by eye from art/, before this script ran).
// Usage (repo root): node --experimental-transform-types docs/research/2026-12-23-material-names/score.ts
import { readFileSync } from 'node:fs';
import { materialNames } from '../../../app/src/lib/dress/dress.ts';
import { autoRamps, fromHex, toHex, type Hex } from '../../../app/src/lib/dress/palette.ts';
import { decodePngBytes } from '../../../app/src/lib/image/pngraw.ts';
import { chains, hybrid, neutralFamily } from '../2026-11-07-paperdoll-cycle/scripts/dye/detectors.ts';

interface Item { id: string; slot: string; prompt: string; name: string; counts: Record<Hex, number> }
interface Label { lowConfidence?: boolean; materials: Record<string, Hex[]>; names?: Record<string, string[]> }
const read = (f: string) => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'));
const items: Item[] = read('items.json'), labels: Record<string, Label> = read('labels.json');
const expected: { id: string; expect: Record<string, string[]> }[] = read('expected.json');

const total: Record<string, { exact: number; named: number; materials: number; mixed: number; extra: number }> = {};
for (const it of items) {
	const { materials } = labels[it.id], names = labels[it.id].names ?? expected.find((e) => e.id === it.id)!.expect, counts = new Map(Object.entries(it.counts).map(([h, n]) => [fromHex(h), n]));
	const art = await decodePngBytes(new Uint8Array(readFileSync(new URL(`art/${it.id}.png`, import.meta.url))));
	const prod = autoRamps(counts), merged = hybrid(prod.map((r) => r.map(fromHex)), chains([art], false), neutralFamily).map((r) => r.map(toHex));
	const scored = new Set(Object.values(materials).flat()), px = (r: Hex[]) => r.reduce((s, h) => s + it.counts[h], 0);
	for (const [kind, ramps] of Object.entries({ prod, merged })) {
		const label = materialNames(it, ramps), t = (total[kind] ??= { exact: 0, named: 0, materials: 0, mixed: 0, extra: 0 }), best = new Set<number>();
		const per = Object.entries(materials).map(([name, own]) => {
			const held = ramps.map((r) => px(r.filter((h) => own.includes(h)))), at = held.indexOf(Math.max(...held));
			best.add(at);
			const exact = ramps[at].filter((h) => scored.has(h)).sort().join() === [...own].sort().join(), named = names[name].includes(label[at].replace(/ \d$/, ''));
			t.exact += +exact; t.named += +named; t.materials++;
			return `${name}->${label[at]}${named ? '' : ' (NAME)'}${exact ? '' : ` (${held.filter(Boolean).length} ramps, ${Math.round((100 * held[at]) / px(own))}% in it)`}`;
		});
		const mixed = ramps.filter((r) => Object.values(materials).filter((own) => r.some((h) => own.includes(h))).length > 1).length;
		t.mixed += mixed; t.extra += ramps.length - best.size;
		console.log(`${kind.padEnd(7)}${it.id.padEnd(17)}${per.join('; ')}${mixed ? `; MIXED ${mixed}` : ''}; all: ${ramps.map((r, i) => `${label[i]} ${px(r)}px`).join(', ')}`);
	}
}
console.table(total);
