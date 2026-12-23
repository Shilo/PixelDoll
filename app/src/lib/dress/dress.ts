import { behaviorOf, requireSlot, type SlotSource } from '../items/slots.ts';
// Dress-up model (architecture §4, §6): per-item materials, variant resolution with linkTo, recolored project view,
// random outfits, coverage and layer outlines. Pure over Project; the M4 UI and the baked export share recolor().
import type { Img } from '../image/png.ts';
import type {
	CellKey,
	DirectionName,
	Hex,
	Item,
	Layer,
	Manifest,
	Material,
	Preset,
	Project,
	Sha256
} from '../store/manifest.ts';
import {
	autoRamps,
	colorCounts,
	deriveRamps,
	fromHex,
	hueName,
	lab,
	tintRamp,
	toHex,
	variantRamp
} from './palette.ts';
import { isGarment, regionOf } from './regions.ts';
import { authoredPixels } from '../compose/bodyMatch.ts';
import { hiddenSlots } from '../compose/compose.ts';
import { ownValue } from '../runtime/paperdoll.js';

export const SWATCHES: Record<string, Hex> = {
	crimson: '#b02832',
	ember: '#d9622b',
	gold: '#d9a92b',
	moss: '#5c8a2e',
	teal: '#2a9c8f',
	azure: '#2a63c4',
	royal: '#4a2ab0',
	plum: '#8a2a7d',
	rose: '#d96b9a',
	umber: '#6b4a2e',
	ash: '#8a8a8a',
	ink: '#2e2e3a'
};

const SKIN_TONES: Hex[] = ['#5c3a21', '#8d5524', '#c68642', '#e0ac69', '#f1c27d', '#ffdbac'];

export const itemImgs = (p: Project, it: Item): Img[] =>
	it.layers
		.flatMap((l) => Object.values(l.cells ?? {}).flatMap((d) => Object.values(d ?? {}).flat()))
		.flatMap((h) => (h && p.images.get(h)) || []);

// Material words (B7): from the item's description nouns, else its slot.
const WORDS: [RegExp, string][] = [
	[
		/\b(iron|steel|metal|chain\w*|plate|silver|golden|gold|bronze|copper|brass|armou?r|helmet|sword|blade|axe|crown|sabatons|greaves|knight|\w*glasses|goggles|monocle)\b/,
		'Metal'
	],
	[/\b(leather|boots?|belt|vest|satchel|quiver)\b/, 'Leather'],
	[/\b(hair(?:style|cut|do)?|braid\w*|ponytail|beard|moustache|mustache|bun)\b/, 'Hair'],
	[/\b(wood\w*|staff|bow|club|shield)\b/, 'Wood'],
	[/\b(fur|pelt)\b/, 'Fur'],
	[/\b(gem|jewel\w*|crystal|ruby|emerald|sapphire)\b/, 'Gem'],
	[/\b(feathers?|plume)\b/, 'Feather'],
	[
		/\b(cloth|cotton|silk|wool|linen|tunic|robes?|cape|cloak|hood|shirt|trousers|pants|scarf|hat|sash|dress|skirt|bandana|ribbon|underwear)\b/,
		'Cloth'
	]
];
const SLOT_WORD: Record<string, string> = {
	hair: 'Hair',
	facial_hair: 'Hair',
	feet: 'Leather',
	legs: 'Cloth',
	waist: 'Leather',
	arm_acc: 'Leather',
	torso_inner: 'Cloth',
	underwear: 'Cloth',
	accessory: 'Cloth',
	torso_outer: 'Cloth',
	back: 'Cloth',
	head: 'Cloth',
	face_acc: 'Cloth',
	main_hand: 'Metal',
	off_hand: 'Wood'
};
const COLOR_HUE: Record<string, string[]> = {
	red: ['red'],
	crimson: ['red'],
	orange: ['orange'],
	brown: ['orange', 'red'],
	yellow: ['yellow', 'orange'],
	gold: ['yellow', 'orange'],
	golden: ['yellow', 'orange'],
	green: ['green'],
	teal: ['cyan', 'green'],
	cyan: ['cyan'],
	blue: ['blue', 'cyan'],
	azure: ['blue'],
	purple: ['purple'],
	violet: ['purple'],
	pink: ['pink'],
	black: ['gray'],
	white: ['gray'],
	grey: ['gray'],
	gray: ['gray'],
	silver: ['gray']
};
const title = (w: string) => w[0].toUpperCase() + w.slice(1);
/** The material words of a text, in the order it names them. */
const wordsIn = (text: string) =>
	WORDS.map(([re, w]) => [text.search(re), w] as const)
		.filter(([i]) => i >= 0)
		.sort((a, b) => a[0] - b[0])
		.map(([, w]) => w);
/** Lightness (OKLab) a color word stands for where its hue alone fits too much: every gray, or both a brown and a gold. */
const COLOR_TONE: Record<string, [number, number]> = {
	black: [0, 0.5],
	white: [0.6, 1],
	brown: [0, 0.65],
	gold: [0.55, 1],
	golden: [0.55, 1]
};
const toneFits = (color: string, ramp: Hex[]) => {
	const [low, high] = ownValue(COLOR_TONE, color) ?? [0, 1],
		mean = ramp.reduce((s, h) => s + lab(fromHex(h))[0], 0) / ramp.length;
	return mean >= low && mean <= high;
};
/** Words that end the phrase a color describes ("red [flowing cape] over ..."); "red colored" describes nothing. */
const PHRASE_END =
	/^(?:and|or|with|without|a|an|the|one|of|on|in|at|to|for|from|over|under|around|across|along|up|down|by|through|into|behind|beneath|backwards|covering|woven|set|pair|that|which|tinted|toned|colou?r(?:ed)?)$/;
/** What a description gives each color: "red flowing cape" -> red + "flowing cape". A color before another gets nothing, and
 * neither does one inside a compound: a "red-handled dagger" is not red. */
const colorPhrases = (text: string) =>
	text
		.replace(/(\w+)-\w+ed\b/g, (all, color) => (ownValue(COLOR_HUE, color) ? ',' : all))
		.split(/[^\p{L}\p{N}_\s'’-]+/u)
		.flatMap((clause) => {
			const all = clause.split(/[\s-]+/).filter(Boolean);
			return all.flatMap((color, i) => {
				const hues = ownValue(COLOR_HUE, color),
					rest = all.slice(i + 1),
					end = rest.findIndex((w) => PHRASE_END.test(w) || ownValue(COLOR_HUE, w)),
					words = end < 0 ? rest : rest.slice(0, end),
					// The thing itself: not the "tied loosely" of a kimono.
					noun = words.findLast((w) => !/^(?:tied|\w{3,}(?:ed|ly))$/.test(w));
				return hues && noun ? [{ color, hues, text: words.join(' '), noun }] : [];
			});
		});

/** Sensible material names for an item's ramps: "Skin"/"Clothes" on the base, else the noun the description gives that color
 * ("red plume" -> Feather, "red sash" beside other cloth -> Sash), then its other material words, then, when it names none, the
 * slot's usual material. Repeats get a number ("Leather 2"). */
export function materialNames(
	it: Pick<Item, 'slot' | 'prompt' | 'name'>,
	ramps: Hex[][],
	slots: SlotSource = []
): string[] {
	const text = `${it.prompt} ${it.name}`.toLowerCase(),
		words = wordsIn(text),
		hues = ramps.map(hueName),
		used = new Set<string>();
	// The name often repeats the description, which would offer every phrase twice, so it only stands in for one without any.
	const phrases = colorPhrases(`${it.prompt}`.toLowerCase());
	const pairs = (phrases.length ? phrases : colorPhrases(`${it.name}`.toLowerCase())).map(
		(phrase) => {
			const word = wordsIn(phrase.text)[0];
			return {
				...phrase,
				// A silver shield or a golden bow is metal; its shape alone would say wood.
				word: word === 'Wood' && wordsIn(phrase.color)[0] === 'Metal' ? 'Metal' : word,
				name: ''
			};
		}
	);
	const free = (w?: string) => (w && !used.has(w) ? w : undefined);
	// B10 (T1 P2-10): a near-black ramp beside the main one is the outline, and an unexplained ramp is a "Detail" (a hue word misnames it)
	const lum = (h: Hex) => {
		const n = fromHex(h);
		return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
	};
	const names = ramps.map((r, i) => {
		const fits = pairs.filter((p) => p.hues.includes(hues[i]) && toneFits(p.color, r)),
			pair = fits.find((p) => !p.name) ?? fits[0];
		const n =
			i && it.slot !== 'body' && Math.max(...r.map(lum)) < 0.22
				? 'Outline'
				: it.slot === 'body'
					? ((hues[i] === 'gray'
							? free('Clothes')
							: ['red', 'orange', 'yellow', 'pink'].includes(hues[i])
								? free('Skin')
								: undefined) ?? title(hues[i]))
					: ((pair && (pair.name ||= free(pair.word) ?? title(pair.noun))) ??
						(hues[i] === 'gray'
							? free(words.includes('Metal') ? 'Metal' : undefined)
							: undefined) ??
						free(words.find((w) => !used.has(w))) ??
						(words.length ? undefined : free(SLOT_WORD[behaviorOf(requireSlot(slots, it.slot))])) ??
						'Detail');
		used.add(n);
		return n;
	});
	return names.map((n, i) =>
		names.indexOf(n) < i ? `${n} ${names.slice(0, i + 1).filter((x) => x === n).length}` : n
	);
}

/**
 * (Re)derive the materials of `items` (default: items without materials) and replace theirs in m.materials. Ramps are
 * disjoint within each item; items own their colors even when another item uses the same RGBs. k = 0 -> autoRamps.
 * Labels: materialNames().
 */
export function deriveMaterials(
	p: Project,
	items = p.manifest.items.filter((i) => !i.materials.length),
	k: Record<string, number> = {}
) {
	const m = p.manifest,
		ids = new Set(items.map((i) => i.id));
	m.materials = m.materials.filter((x) => !ids.has(x.owner));
	for (const it of [...items].sort(
		(a, b) => +(b.id === m.rig.baseItem) - +(a.id === m.rig.baseItem)
	)) {
		const claimed = new Set<number>();
		const counts = colorCounts(itemImgs(p, it));
		let ramps: Hex[][], names: string[];
		if (it.regions === 'shirt-shorts') {
			// B15: garment grays by region bit (lib/dress/regions.ts), the rest as usual (Skin), then the grays that are not
			// cloth: eyes, gray hair, shading.
			const by = (region: ReturnType<typeof regionOf>) =>
				[...counts.keys()]
					.filter((c) => isGarment(c) && regionOf(c, it) === region && !claimed.has(c))
					.sort((x, y) => lab(x)[0] - lab(y)[0])
					.map(toHex);
			const rest = new Map([...counts].filter(([c]) => !isGarment(c)));
			const others = k[it.id] ? deriveRamps(rest, k[it.id], claimed) : autoRamps(rest, claimed),
				labels = materialNames(it, others, m);
			const parts = (
				[
					['Shirt', by('shirt')],
					['Shorts', by('shorts')],
					...others.map((ramp, i) => [labels[i], ramp]),
					['Details', by('bare')]
				] as [string, Hex[]][]
			).filter(([, ramp]) => ramp.length);
			ramps = parts.map(([, ramp]) => ramp);
			names = parts.map(([name]) => name);
		} else {
			ramps = k[it.id] ? deriveRamps(counts, k[it.id], claimed) : autoRamps(counts, claimed);
			names = materialNames(it, ramps, m);
		}
		// In item order (the base first), not after whatever is there: a re-derived item, such as a base split again on
		// every open, then lands where it did the first time, so the character's materials keep one order.
		const order = new Map(m.items.map((x, i) => [x.id, i]));
		const at = m.materials.findIndex((x) => (order.get(x.owner) ?? Infinity) > order.get(it.id)!);
		const derived = ramps.map((ramp, i) => {
			ramp.forEach((h) => claimed.add(fromHex(h)));
			return { id: `${it.id}_${i + 1}`, label: names[i], ramp, variants: {}, owner: it.id };
		});
		m.materials.splice(at < 0 ? m.materials.length : at, 0, ...derived);
		it.materials = derived.map((x) => x.id);
	}
}

export { variantOf } from '../runtime/colors.js';
import { variantOf, storedVariantRamp, recolor as recolorProject } from '../runtime/colors.js';

/** Variant names: a swatch name, "#rrggbb", or "tint:<swatch|#hex>" (grayscale × tint). Stored names win. */
export function variantRampOf(mat: Material, name: string): Hex[] | undefined {
	const stored = storedVariantRamp(mat, name);
	if (stored) return stored;
	const tint = name.startsWith('tint:'),
		key = tint ? name.slice(5) : name;
	const pick = Object.hasOwn(SWATCHES, key)
		? SWATCHES[key]
		: /^#[0-9a-f]{6}$/i.test(key)
			? (key as Hex)
			: undefined;
	return pick && (tint ? tintRamp : variantRamp)(mat.ramp, pick);
}

/** The ramp a material shows under these selections (its own when none applies). */
export const shownRamp = (m: Manifest, variants: Preset['variants'], mat: Material): Hex[] =>
	variantRampOf(mat, variantOf(m, variants, mat.id) ?? '') ?? mat.ramp;

/** Store every ramp the given selections resolve to in mat.variants (so the manifest carries them for export). */
export function storeVariants(m: Manifest, ...selections: Preset['variants'][]) {
	for (const v of selections)
		for (const mat of m.materials) {
			const name = variantOf(m, v, mat.id),
				r = name && !Object.hasOwn(mat.variants, name) && variantRampOf(mat, name);
			if (name && r) mat.variants[name] = r;
		}
}

export function recolor(p: Project, variants: Preset['variants']): Project {
	const out = recolorProject(p, variants, variantRampOf);
	if (out !== p)
		for (const [hash, image] of p.images) {
			const dyed = out.images.get(hash);
			if (dyed && dyed !== image) authoredPixels.set(dyed, authoredPixels.get(image) ?? image);
		}
	return out;
}

/** Random outfit: each non-body slot gets none or one of its items; each unlinked material keeps its source or gets a swatch. */
export function randomOutfit(
	m: Manifest,
	rnd = Math.random,
	withColors = true
): Pick<Preset, 'items' | 'variants'> {
	const pick = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
	const items: Preset['items'] = {};
	for (const s of m.slots)
		if (s.id !== 'body')
			items[s.id] = pick([null, ...m.items.filter((i) => i.slot === s.id).map((i) => i.id)]);
	return { items, variants: withColors ? randomVariants(m, m.materials, rnd, 0.6) : {} };
}

/** Random colors for these materials: each unlinked one gets a swatch with chance `p` (otherwise keeps its source). A body's
 * grays that are not cloth stay out of it: they are its eyes and shading.
 * With `current`, a recolored material never lands on the swatch it already wears, so a press always reads as a change. */
export function randomVariants(
	m: Manifest,
	mats: Material[],
	rnd = Math.random,
	p = 1,
	current: Preset['variants'] = {}
): Preset['variants'] {
	const variants: Preset['variants'] = {},
		base = m.items.find((i) => i.id === m.rig.baseItem);
	for (const mat of mats) {
		const shade = fromHex(mat.ramp[0]);
		if (mat.owner === base?.id && isGarment(shade) && regionOf(shade, base) === 'bare') continue;
		const skin = mat.owner === m.rig.baseItem && ['red', 'orange'].includes(hueName(mat.ramp)); // ponytail: hue guess for "skin"
		const options = (skin ? SKIN_TONES : Object.keys(SWATCHES)).filter(
			(x) => x !== current[mat.id]
		);
		if (!mat.linkTo && options.length && rnd() < p)
			variants[mat.id] = options[Math.floor(rnd() * options.length)];
	}
	return variants;
}

/** The item has pixels in (anim, dir); a mirrored direction without its own cells follows its source. */
export function hasCells(
	m: Manifest,
	it: Item | undefined,
	anim: string,
	dir: DirectionName,
	visible?: (hash: Sha256) => boolean
): boolean {
	const src = m.rig.directions.find((d) => d.id === dir)?.mirrorOf;
	if (!it) return false;
	const rows = it.layers.map(
		(l) => l.cells?.[anim]?.[dir] ?? (src ? l.cells?.[anim]?.[src] : undefined)
	);
	if (visible) return rows.some((row) => row?.some((hash) => hash && visible(hash)));
	if (it.id === m.rig.baseItem) return rows.some((row) => row?.some(Boolean));
	const count = m.rig.animations.find((a) => a.id === anim)?.cells;
	// Authored transparent equipment frames are valid (for example, glasses seen from behind). Coverage distinguishes
	// them from null placeholders whose generation has not completed.
	return (
		rows.some((row) => row?.some(Boolean)) ||
		(!!count &&
			!!rows.length &&
			rows.every((row) => row?.length === count) &&
			covers(it, anim, dir, src, count))
	);
}

/** Complete generated coverage, including explicitly authored transparency but excluding pending placeholders. */
export function hasCompleteCells(m: Manifest, it: Item, anim: string, dir: DirectionName): boolean {
	const count = m.rig.animations.find((a) => a.id === anim)?.cells,
		src = m.rig.directions.find((d) => d.id === dir)?.mirrorOf;
	if (
		!count ||
		!it.layers.length ||
		!it.layers.every(
			(l) =>
				(l.cells?.[anim]?.[dir] ?? (src ? l.cells?.[anim]?.[src] : undefined))?.length === count
		)
	)
		return false;
	return it.id === m.rig.baseItem ? hasCells(m, it, anim, dir) : covers(it, anim, dir, src, count);
}
/** The directions of a move whose frames an item does not fully cover yet. */
export function missingDirections(m: Manifest, it: Item, anim: string): DirectionName[] {
	const clip = m.rig.animations.find((a) => a.id === anim);
	return (clip?.directions ?? m.rig.directions.map(({ id }) => id)).filter(
		(dir) => !hasCompleteCells(m, it, anim, dir)
	);
}
/** Every cell of the clip is in the item's coverage (a mirrored direction follows its source). */
const covers = (
	it: Item,
	anim: string,
	dir: DirectionName,
	src: DirectionName | undefined,
	count: number
) =>
	Array.from({ length: count }, (_, i) => i).every(
		(i) =>
			!!it.coverage?.includes(`${anim}/${dir}/${i}` as CellKey) ||
			(!!src && !!it.coverage?.includes(`${anim}/${src}/${i}` as CellKey))
	);

/** Cell indices of a clip the item would vanish in: for equipment, the cells its coverage never recorded (a partial copy
 * or extension); recorded transparent cells are intentional, never missing. The base keeps all-or-nothing clips. Mirrored
 * directions follow their source. */
export function missingFrames(m: Manifest, it: Item, anim: string, dir: DirectionName): number[] {
	const cells = Array.from(
		{ length: m.rig.animations.find((a) => a.id === anim)?.cells ?? 0 },
		(_, i) => i
	);
	if (it.id === m.rig.baseItem) return hasCells(m, it, anim, dir) ? [] : cells;
	const covered = new Set<string>(it.coverage),
		src = m.rig.directions.find((d) => d.id === dir)?.mirrorOf;
	return cells.filter(
		(i) => !covered.has(`${anim}/${dir}/${i}`) && !(src && covered.has(`${anim}/${src}/${i}`))
	);
}

const incomplete = (m: Manifest, it: Item, anim: string, dir: DirectionName) =>
	missingFrames(m, it, anim, dir).length > 0;

/** "anim/dir" pairs where the base has cells but the item misses some or all of them (see missingFrames). */
export function coverageGaps(m: Manifest, it: Item): string[] {
	const base = m.items.find((i) => i.id === m.rig.baseItem);
	return m.rig.animations.flatMap((a) =>
		m.rig.directions
			.filter((d) => !d.mirrorOf && hasCells(m, base, a.id, d.id) && incomplete(m, it, a.id, d.id))
			.map((d) => `${a.id}/${d.id}`)
	);
}

/** Directions a move has: the base body has frames there (B10: the demo's cross punch is south only). */
export const moveDirs = (m: Manifest, anim: string): DirectionName[] =>
	m.rig.directions
		.filter((d) =>
			hasCells(
				m,
				m.items.find((i) => i.id === m.rig.baseItem),
				anim,
				d.id
			)
		)
		.map((d) => d.id);

/** Worn, visible items missing frames in a view the move has: they would silently vanish there. */
export function missingAt(
	m: Manifest,
	worn: Preset['items'],
	anim: string,
	dir: DirectionName
): Item[] {
	const on = m.items.filter((it) => it.id !== m.rig.baseItem && worn[it.slot] === it.id);
	const hidden = hiddenSlots(m, on);
	return moveDirs(m, anim).includes(dir)
		? on.filter((it) => !hidden.has(it.slot) && incomplete(m, it, anim, dir))
		: [];
}

/** Edge pixels of an image's opaque area (opaque with a transparent or out-of-bounds 4-neighbor). */
export function edges(im: Img): number[] {
	const out: number[] = [],
		a = (x: number, y: number) =>
			x >= 0 && y >= 0 && x < im.w && y < im.h && im.data[(y * im.w + x) * 4 + 3] > 0;
	for (let y = 0; y < im.h; y++)
		for (let x = 0; x < im.w; x++)
			if (a(x, y) && !(a(x - 1, y) && a(x + 1, y) && a(x, y - 1) && a(x, y + 1)))
				out.push(y * im.w + x);
	return out;
}

export function selfTest() {
	const px = (...cs: number[]): Img => ({
		w: cs.length,
		h: 1,
		data: new Uint8ClampedArray(cs.flatMap((c) => [c >> 16, (c >> 8) & 255, c & 255, 255]))
	});
	const images = new Map<string, Img>([
		['sha256:b', px(0xb65941, 0xf7bb8c, 0x101010)],
		['sha256:c', px(0x7d1820, 0xb02832, 0xb65941)]
	]);
	const L = (h: string, east?: string) => [
		{
			id: 'main',
			role: 'fg',
			z: 1,
			cells: { walk: { south: [h], ...(east ? { east: [east] } : {}) } }
		}
	];
	const m = {
		rig: {
			baseItem: 'base',
			directions: [{ id: 'south' }, { id: 'east' }, { id: 'west', mirrorOf: 'east' }],
			animations: [{ id: 'walk', cells: 1 }]
		},
		slots: [{ id: 'body' }, { id: 'back' }],
		materials: [],
		items: [
			{
				id: 'cape',
				name: 'Cape',
				slot: 'back',
				materials: [],
				layers: L('sha256:c'),
				coverage: ['walk/south/0']
			},
			{ id: 'base', name: 'Base', slot: 'body', materials: [], layers: L('sha256:b', 'sha256:b') }
		]
	} as unknown as Manifest;
	const p: Project = { manifest: m, images };
	deriveMaterials(p);
	const [cape, base] = m.items;
	console.assert(
		base.materials.join() === 'base_1' && cape.materials.join() === 'cape_1',
		`materials per item: ${JSON.stringify(m.materials)}`
	);
	console.assert(
		m.materials.find((x) => x.id === 'cape_1')!.ramp.includes('#b65941'),
		'every item owns its colors, including ones the base also uses'
	);
	const v = { cape_1: 'azure' };
	const out = recolor(p, v);
	const cols = (im: Img) =>
		[0, 1, 2].map((i) => (im.data[i * 4] << 16) | (im.data[i * 4 + 1] << 8) | im.data[i * 4 + 2]);
	const capeRamp = variantRampOf(
		m.materials.find((x) => x.id === 'cape_1')!,
		'azure'
	)!.map(fromHex);
	console.assert(
		cols(out.images.get('sha256:c')!).every((c) => capeRamp.includes(c)),
		'cape swapped, including the color it shares with the base'
	);
	console.assert(
		out.images.get('sha256:b') === images.get('sha256:b') && recolor(p, {}) === p,
		'untouched items keep their images'
	);
	m.materials.find((x) => x.id === 'base_1')!.linkTo = 'cape_1';
	console.assert(
		variantOf(m, v, 'base_1') === 'azure' && variantOf(m, {}, 'base_1') === undefined,
		'linkTo follows'
	);
	storeVariants(m, v);
	console.assert(
		m.materials.every((x) => x.variants.azure?.length === x.ramp.length),
		'variants stored for linked materials too'
	);
	console.assert(
		variantRampOf(m.materials[0], 'tint:#ff0000')!.every((h) => /^#[0-9a-f]{2}0000$/.test(h)),
		'tint variant'
	);
	const r = randomOutfit(m, () => 0.99);
	console.assert(r.items.back === 'cape' && !('body' in r.items), 'random outfit');
	console.assert(
		coverageGaps(m, cape).join() === 'walk/east',
		`coverage gaps ${coverageGaps(m, cape)}`
	);
	console.assert(
		moveDirs(m, 'walk').join() === 'south,east,west' && moveDirs(m, 'run').length === 0,
		`moveDirs ${moveDirs(m, 'walk')}`
	);
	console.assert(
		missingAt(m, { back: 'cape' }, 'walk', 'west')[0] === cape &&
			missingAt(m, { back: 'cape' }, 'walk', 'south').length === 0,
		'missingAt follows mirrors'
	);
	const red = ['#4a0d12', '#7d1820', '#b02832'] as Hex[],
		gray = ['#2b2f36', '#4d535d', '#7a828e'] as Hex[];
	console.assert(
		materialNames(
			{ slot: 'head', name: 'Iron helmet', prompt: 'iron knight helmet with a red plume' },
			[gray, red]
		).join() === 'Metal,Feather',
		`names ${materialNames({ slot: 'head', name: 'Iron helmet', prompt: 'iron knight helmet with a red plume' }, [gray, red])}`
	);
	console.assert(
		materialNames({ slot: 'feet', name: 'Boots', prompt: 'tall boots' }, [red, gray]).join() ===
			'Leather,Detail' &&
			materialNames({ slot: 'body', name: 'Base', prompt: '' }, [red, gray]).join() ===
				'Skin,Clothes',
		'slot + base names'
	);
	console.assert(
		materialNames({ slot: 'back', name: 'Cape', prompt: 'cape' }, [red, red, red]).join() ===
			'Cloth,Detail,Detail 2',
		'no duplicate words'
	);
	console.assert(
		materialNames({ slot: 'torso_inner', name: 'Vest', prompt: 'leather armor vest' }, [
			red,
			['#101012', '#1c1c20'] as Hex[]
		]).join() === 'Leather,Outline',
		'dark ramp = outline'
	);
	console.assert(
		materialNames({ slot: 'head', name: 'Cap', prompt: 'leather cap, red colored' }, [
			red
		]).join() === 'Leather',
		'a color hint never names a material'
	);
	console.assert(
		materialNames({ slot: 'back', name: 'Cloak', prompt: 'red and blue cloak' }, [red]).join() ===
			'Cloth',
		'connector words never name a material'
	);
	const brown = ['#4f2614', '#723e21', '#ae6633'] as Hex[],
		tan = ['#b58c57', '#d2ad78', '#f6dab2'] as Hex[];
	for (const [slot, prompt, ramps, want] of [
		['torso_outer', 'black robe with a red sash', [gray, red], 'Cloth,Sash'],
		['back', 'a red flowing cape', [red], 'Cloth'],
		['hair', 'silver gray hair', [gray], 'Hair'],
		['face_acc', 'silver mask', [gray], 'Mask'],
		['off_hand', 'silver shield', [gray], 'Metal'],
		['back', 'a brown leather backpack', [brown, brown], 'Leather,Leather 2'],
		['main_hand', 'sword with a black grip', [tan, gray], 'Metal,Grip'],
		['shoulders', 'fur mantle with a golden brooch', [brown, tan], 'Fur,Brooch'],
		['main_hand', 'red-handled dagger', [gray, red], 'Metal,Detail'],
		['torso_outer', 'red kimono tied loosely', [red], 'Kimono'],
		['main_hand', 'a constructor', [gray], 'Metal'],
		['off_hand', 'iron lantern', [gray, tan], 'Metal,Detail'],
		['torso_inner', 'black ninja suit', [['#101012', '#1c1c20'] as Hex[]], 'Suit']
	] as const) {
		const names = materialNames({ slot, name: prompt, prompt }, [...ramps]).join();
		console.assert(names === want, `"${prompt}" names ${names}, not ${want}`);
	}
	// B15: a region-split base -> Shirt (even-blue garment grays), Shorts (odd), Skin (the rest)
	const rb = {
		manifest: {
			rig: { baseItem: 'b' },
			materials: [],
			items: [
				{
					id: 'b',
					name: 'Base',
					slot: 'body',
					prompt: '',
					regions: 'shirt-shorts',
					materials: [],
					layers: L('sha256:r')
				}
			]
		} as unknown as Manifest,
		images: new Map([
			['sha256:r', px(0x9eacb0, 0x6d7c86, 0x9eacb1, 0x6d7c87, 0xc96e4e, 0xe4976e, 0x000000)]
		])
	} as Project;
	deriveMaterials(rb);
	console.assert(
		rb.manifest.materials.map((x) => `${x.label}:${x.ramp.join('+')}`).join() ===
			'Shirt:#6d7c86+#9eacb0,Shorts:#6d7c87+#9eacb1,Skin:#c96e4e+#e4976e',
		`region materials ${rb.manifest.materials.map((x) => x.label + ':' + x.ramp.join('+'))}`
	);
	console.assert(
		edges({ w: 3, h: 3, data: new Uint8ClampedArray(36).fill(255) }).join() === '0,1,2,3,5,6,7,8',
		'edges'
	);
}
