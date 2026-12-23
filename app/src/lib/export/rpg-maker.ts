// RPG Maker character sheets (docs/research/rpg-maker-export-2026-11-07.md). RPG Maker draws one baked image per character, so
// each outfit becomes a composite walking sheet. Two layouts cover the versions that import custom art, one export card each:
// MZ, MV, VX Ace and VX read a "$name.png" single-character sheet of 3 × 4 cells; XP (and Pokémon Essentials) reads "name.png"
// with 4 × 4 cells. Rows are down, left, right, up. Every engine derives the cell from the image size, so cells stay at the
// character's native size (no scaling).
import { makeImg, type Img } from '../image/png.ts';
import { bakedFrame, composeCell, over, type Frame } from '../compose/compose.ts';
import { exportOutfit } from '../runtime/paperdoll.js';
import { DEFAULT_MOVE, type DirectionName, type RigAnimation } from '../rig/rig.ts';
import { moveWords, WALK_WORDS } from '../rig/clips.ts';
import { moveDirs } from '../dress/dress.ts';
import { boundedFileStem, portableAssetName } from './paths.ts';
import type { CellKey, Manifest, Project } from '../store/manifest.ts';
import { outfitProject, type OutFile } from './generic.ts';
import type { NoteTerm } from './export.ts';
import { LocalizedError, message, type Message } from '../message.ts';
import { recordCompositeAppearance } from './appearance.ts';
import { bare, gaitPoses } from '../rig/gait.ts';

/** Sheet rows: down, left, right, up. */
export const ROWS: DirectionName[] = ['south', 'west', 'east', 'north'];
type Pick = { anim: string; cell: number };

/** ASCII file name parts: accents dropped (é → e), other characters → _. */
const safeName = (s: string) =>
	s
		.normalize('NFKD')
		.replace(/\p{M}+/gu, '')
		.replace(/[^\w-]+/g, '_')
		.replace(/^_+|_+$/g, '');

export type RpgLayout = 'vx' | 'xp';

/** Moves RPG Maker sheets can take their steps from: animated moves (not States) whose id has a walk word, in move order. */
export const walkMoves = (m: Manifest) =>
	m.rig.animations.filter(
		(a) =>
			a.kind !== 'state' &&
			a.id !== DEFAULT_MOVE &&
			moveWords(a.id).some((w) => WALK_WORDS.includes(w)) &&
			moveDirs(m, a.id).some((direction) => ROWS.includes(direction))
	);
/** The move RPG Maker sheets take their steps from: `id` when it is eligible, else the first eligible move. */
export const walkMove = (m: Manifest, id?: string) => {
	const all = walkMoves(m);
	return all.find((a) => a.id === id) ?? all[0];
};

/** One sheet per outfit in `layout`, at the package root, plus instructions for its README.
 *  Steps come from the walk move `walkId` (see `walkMove`). Moves, views and keypoints come from the source project (the
 *  exported manifest drops cells); outfits, colors and the baked frame from the exported manifest `m`. */
export function rpgMakerFiles(
	p: Project,
	m: Manifest,
	layout: RpgLayout,
	walkId?: string | { publicWalkId: string | null; sourceKeys: ReadonlyMap<string, string> },
	appearanceCells = new Map<string, Set<string>>(),
	followedCells?: Map<string, Set<CellKey>>,
	/** A project folder that keeps the files up to date, with the game's own folder PixelDoll keeps the sheets in; without
	 *  one the guide says where to copy them. */
	{ folder = false, sheetsDir }: { folder?: boolean; sheetsDir?: string } = {}
): {
	files: OutFile[];
	guide: string;
	warnings: string[];
	warningMessages: Map<string, Message>;
	omittedGear: Map<string, Set<string>>;
} {
	const src = p.manifest,
		{ rig } = src,
		have = new Set(rig.directions.map((d) => d.id)),
		missing = ROWS.filter((d) => !have.has(d));
	if (missing.length)
		throw new LocalizedError(
			`RPG Maker: characters need front, side and back views; this one has no ${missing.join(', ')} view.`,
			'export.error.rpgMissingViews',
			{
				count: missing.length,
				directions: missing.map((direction): NoteTerm => ({ direction }))
			}
		);
	const warnings: string[] = [],
		warningMessages = new Map<string, Message>();
	const note = (text: string, display: Message) => {
		warnings.push(text);
		warningMessages.set(text, display);
	};
	const standing = rig.animations.find(
		(a) => a.id === DEFAULT_MOVE || (a.id === 'standing' && a.kind === 'state')
	);
	const walk =
		typeof walkId === 'object'
			? rig.animations.find((a) => a.id === walkId.publicWalkId && a.kind !== 'state')
			: walkMove(src, walkId);
	if (!walk)
		note(
			'RPG Maker: no walk move, so the sheets stand still. Add a walk move to animate them.',
			message('export.warnings.rpgNoWalk')
		);
	const srcOf = (dir: DirectionName) => rig.directions.find((d) => d.id === dir)?.mirrorOf ?? dir;
	const walkDirs = walk ? new Set(moveDirs(src, walk.id)) : new Set<DirectionName>();
	const gaits = new Map(
		walk
			? ROWS.filter((d) => walkDirs.has(d)).map((d) => [d, gaitPoses(p, walk, srcOf(d))] as const)
			: []
	);
	// standing: the standing move; where it lacks the view, the walk's other feet-together pose (XP's passing column takes the
	// first one); a view the walk lacks too takes any move that has it, so no row is left empty
	const stand = (dir: DirectionName): Pick => {
		if (standing && moveDirs(src, standing.id).includes(dir)) return { anim: standing.id, cell: 0 };
		const g = gaits.get(dir);
		if (g) return { anim: walk!.id, cell: g.rest };
		return {
			anim: (rig.animations.find((a) => moveDirs(src, a.id).includes(dir)) ?? rig.animations[0]).id,
			cell: 0
		};
	};
	const picks = new Map(
		ROWS.map((dir) => {
			const s = stand(dir),
				g = gaits.get(dir);
			if (!g) return [dir, { stand: s, strideA: s, passing: s, strideB: s }] as const;
			const at = (cell: number): Pick => ({ anim: walk!.id, cell });
			// a walk of under 4 frames has no frame between its steps (a quarter cycle on still shows step A): XP then passes through
			// the standing pose
			const passing = g.passing === g.strideA ? s : at(g.passing);
			return [dir, { stand: s, strideA: at(g.strideA), passing, strideB: at(g.strideB) }] as const;
		})
	);
	// every other move (idle, actions, States, other walks) has no place in a walking sheet: name them, so none goes missing unseen
	const shown = new Set(
		[...picks.values()].flatMap((k) =>
			(layout === 'vx' ? [k.stand, k.strideA, k.strideB] : Object.values(k)).map((c) => c.anim)
		)
	);
	const omitted = rig.animations.filter((a) => !shown.has(a.id)).map((a) => a.id);
	const sourceKeys = typeof walkId === 'object' ? walkId.sourceKeys : undefined;
	if (omitted.length)
		note(
			`RPG Maker: ${omitted.join(', ')} ${omitted.length === 1 ? 'is' : 'are'} left out; walking sheets hold only standing and walking frames.`,
			message('export.warnings.rpgOmittedMoves', {
				count: omitted.length,
				moves: omitted.map((move): NoteTerm => ({ move: sourceKeys?.get(move) ?? move }))
			})
		);
	const stillRows = walk ? ROWS.filter((d) => !walkDirs.has(d)) : [];
	if (stillRows.length)
		note(
			`RPG Maker: the walk has no ${stillRows.join(', ')} view, so those rows stand still.`,
			message('export.warnings.rpgWalkViews', {
				count: stillRows.length,
				directions: stillRows.map((direction): NoteTerm => ({ direction }))
			})
		);
	if ([...gaits.values()].some((g) => g.guessed))
		note(
			'RPG Maker: the walk steps could not be detected, so the first walk frame is used as a step. Check the sheet.',
			message('export.warnings.rpgSteps')
		);
	// Generated walks can drift up or down between frames (up to 8 px on a 128 px body), and views can stand at different
	// heights (5 px apart), while RPG Maker stands every cell on the tile, so both read as hopping when walking or turning. Every
	// frame here has a foot down, so each moves its bare body's lowest row onto the front standing frame's: standing frames
	// exactly, walk frames within 1 px (pixel-art feet vary that much on their own).
	const lowest = new Map<string, number>();
	const low = (k: Pick, dir: DirectionName) => {
		const key = `${k.anim}/${dir}/${k.cell}`;
		if (!lowest.has(key)) {
			const im = bare(p, k.anim, dir, k.cell);
			let y = -1;
			if (im) for (let q = 0; q < im.w * im.h; q++) if (im.data[q * 4 + 3]) y = (q / im.w) | 0;
			lowest.set(key, y);
		}
		return lowest.get(key)!;
	};
	const drop = (k: Pick, dir: DirectionName) => {
		const front = low(picks.get('south')!.stand, 'south'),
			y = low(k, dir),
			d = front - y;
		return front < 0 || y < 0
			? 0
			: k === picks.get(dir)!.stand
				? d
				: d > 1
					? d - 1
					: d < -1
						? d + 1
						: 0;
	};

	const f = bakedFrame(m),
		files: OutFile[] = [],
		used = new Set<string>(),
		drawn: Img[] = [];
	// ASCII names (XP reads file names in the Windows code page); a name with no Latin letters still keeps two characters apart
	const name = m.exportId ?? (safeName(m.name) || `character_${src.rig.baseHash.slice(7, 13)}`);
	const omittedGear = new Map<string, Set<string>>();
	for (const [i, pr] of m.presets.entries()) {
		const op = outfitProject(p, m, pr);
		const cell = (k: Pick, dir: DirectionName) => {
			// Gear missing any of the clip's frames in this facing stays hidden, as in Play mode and the runtimes.
			const items = exportOutfit(m, pr.items, k.anim, dir);
			if (items !== pr.items) {
				const key = `${k.anim}/${dir}`;
				let omitted = omittedGear.get(key);
				if (!omitted) omittedGear.set(key, (omitted = new Set()));
				for (const [slot, id] of Object.entries(pr.items)) if (id && !items[slot]) omitted.add(id);
			}
			return { im: composeCell(op, items, k.anim, dir, k.cell, f), dy: drop(k, dir), items };
		};
		const selected = ROWS.map((dir) => {
			const k = picks.get(dir)!;
			return layout === 'vx'
				? [k.strideA, k.stand, k.strideB] // shown 1, 2, 1, 0: standing, step, standing, other step
				: [k.stand, k.strideA, k.passing, k.strideB]; // shown 0, 1, 2, 3
		});
		const rows = selected.map((picks, row) => picks.map((pick) => cell(pick, ROWS[row])));
		const { out, below } = place(f, rows.flat()),
			data = makeImg(rows[0].length * out.w, rows.length * out.h);
		rows.forEach((r, y) => r.forEach((c, x) => over(data, out.cut(c), x * out.w, y * out.h)));
		// A saved outfit worn as the current look draws the same sheet: one file is enough. A project folder keeps every
		// outfit's own file, or a game using it would keep the art of an earlier publish.
		if (
			!folder &&
			drawn.some(
				(d) => d.w === data.w && d.h === data.h && d.data.every((v, k) => v === data.data[k])
			)
		)
			continue;
		drawn.push(data);
		// Attribute notes to the outfit this file represents, even when later outfits share its pixels.
		if (appearanceCells.size || followedCells?.size)
			selected.forEach((picks, row) => {
				for (const [column, pick] of picks.entries())
					recordCompositeAppearance(
						appearanceCells,
						op,
						rows[row][column].items,
						{ ...pick, direction: ROWS[row] },
						followedCells
					);
			});
		// the first preset is the current look (Export sheet) or the default outfit: the plain character name
		const want = i
			? `${name}${m.exportId ? '~' : '_'}${boundedFileStem((m.exportId ? pr.id : safeName(pr.name)) || safeName(pr.id) || 'outfit')}`
			: name;
		let base = portableAssetName(want);
		for (let n = 2; used.has(base.toLowerCase()); n++) base = portableAssetName(`${want}_${n}`);
		used.add(base.toLowerCase());
		// grounded walk frames may still dip a pixel below the standing frame, and art can hang below the feet line: kept, and
		// only a larger drop is worth a note
		if (below > 2)
			note(
				`RPG Maker: ${base} has ${below} px below the feet, so it stands ${below} px higher on the map.`,
				message('export.warnings.rpgBelowFeet', { sheet: base, count: below })
			);
		files.push({ name: layout === 'vx' ? `$${base}.png` : `${base}.png`, data });
	}
	// Pokémon Essentials lowers any sprite whose actual filename contains "offset", ignoring case.
	const offsetSheets = layout === 'xp' ? files.filter(({ name }) => /offset/i.test(name)) : [];
	const offsetNote = offsetSheets.length
		? `\nPokémon Essentials draws these sheets 16 px lower because their filenames contain "offset":\n${offsetSheets.map(({ name }) => name).join('\n')}\nIf this shift is unwanted, ${sheetsDir ? 'copy the PNG under a name without "offset"' : 'remove "offset" from the copied PNG\'s filename'} and select the new name in your game.\n`
		: '';
	const perOutfit = `One sheet per outfit${folder ? '' : ' (outfits that look the same share one)'}`;
	const placed =
		sheetsDir &&
		`PixelDoll keeps this character's PNG files in ${sheetsDir} of the game. Pick one as an actor or event image.\n`;
	const guide =
		(layout === 'vx'
			? `${
					placed ||
					`Copy the PNG files at the top of this export into img/characters (RPG Maker MZ, MV) or Graphics/Characters
(VX Ace, VX), then pick one as an actor or event image. `
				}${perOutfit}; the
"$" prefix tells the engine the image holds one character.
Rows: down, left, right, up. The middle column is the standing frame, the outer ones are walk steps.
MZ and MV use 48 px tiles, VX Ace and VX 32 px tiles; their built-in characters are about one tile tall.
`
			: `${
					placed ||
					`Copy the PNG files at the top of this export into Graphics/Characters (RPG Maker XP or Pokemon Essentials), then pick one
as an actor or event image. `
				}${perOutfit}.
Rows: down, left, right, up. The first column is the standing frame, then step, passing, other step.
XP uses 32 px tiles; its built-in characters are 32 x 48.
`) +
		`Sheets keep your character's own size (PixelDoll never scales pixel art): a larger Body stands taller than built-in characters.
The steps are picked from your walk move automatically, where the feet are furthest apart, with the feet-together frames
between them. Feet sit on the bottom row, centered; empty space around the art is trimmed, so speech balloons sit just
above the head. Diagonal views, idle and action moves have no place in this format.
` +
		offsetNote;
	return { files, guide, warnings, warningMessages, omittedGear };
}

type Placed = { im: Img; dy: number };
/** One cell for every frame, each moved down by its `dy` (grounding), trimmed to the art: the pivot centered on an even width,
 *  the top at the highest opaque row (MV and MZ place balloons from the sprite's height), and the feet line (or anything
 *  lower) on the bottom row. */
function place(
	f: Frame,
	cells: Placed[]
): { out: { w: number; h: number; cut: (c: Placed) => Img }; below: number } {
	const px = Math.round(f.x),
		feet = Math.ceil(f.y);
	let lowest = 0,
		top = feet,
		reach = 1;
	for (const { im, dy } of cells)
		for (let p = 0; p < im.w * im.h; p++)
			if (im.data[p * 4 + 3]) {
				const x = p % im.w,
					y = ((p / im.w) | 0) + dy;
				lowest = Math.max(lowest, y + 1);
				top = Math.min(top, y);
				reach = Math.max(reach, px - x, x + 1 - px);
			}
	const bottom = Math.max(feet, lowest),
		w = 2 * reach,
		h = bottom - top;
	const cut = ({ im, dy }: Placed) => {
		const o = makeImg(w, h);
		over(o, im, reach - px, dy - top);
		return o;
	};
	return { out: { w, h, cut }, below: bottom - feet };
}
