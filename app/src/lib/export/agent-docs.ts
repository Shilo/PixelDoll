// Static docs shipped with every export so an agent can integrate the ZIP without PixelDoll's source. They are the same
// for every character on purpose: no name, prompt, key or artwork detail may reach them, so one export never reveals
// another's data. Each engine's own README.txt keeps the full guide.
import type { Engine, Manifest } from '../store/manifest.ts';
import type { OutFile } from './generic.ts';
import { MOUNT_PAIR_FILE } from './mount-pair.ts';

const AGENTS = `# PixelDoll paper-doll export

This folder is a 2D pixel-art character with swappable equipment, already aligned on every frame and direction. Read
this file first, then follow the section for your target engine below.

## Which kind of export this is

- manifest.json and a layers/ folder present: one PNG grid per item layer and clip, plus one
  manifest that names every path, frame, pivot and draw order. Engines: generic, Godot, Unity, Phaser, Phaser AE,
  GDevelop, Aseprite.
  layers/base/ is the character's body. Every other folder is an item; items the user named "Base" export as
  base_2, base_3 and so on.
- No manifest.json: an RPG Maker sheet export. README.txt names the PNG sheets and the folder they are in. Rows are
  down, left, right, up and the columns are that maker version's steps.

## Read in this order

1. README.txt: what is in this folder and a quick start.
2. The engine section below names the entry file, the smallest working code, and where the full guide lives.
3. Follow the target guide for the runtime API or native import steps. If it names a separate README, read that too.
4. manifest.json, in a layered export: the source of truth for layer paths, frame counts, pivots and draw order. Each
   engine's README defines the file names that engine's exporter generates next to it.
5. When present, .pixeldoll/project.json and .pixeldoll/cells/ let PixelDoll reopen the ZIP for editing.

## Rules that keep the art aligned

- Every layer shares the body cell: draw it at the same position, pivoted at rig.pivot. The pivot is a pixel-edge
  point: the cell boundary at rig.pivot (usually the feet) sits on the object's x, y. A layer with its own cell and
  pivot in manifest.json overrides both; use the values it declares.
- A sheet's rows follow export.rows when manifest.json lists it, otherwise rig.directions, and its columns are stored
  cells. Play rig.animations[].frames in order, each entry
  for its own milliseconds, repeated cell indices included. Repeat only when that move's loop is true.
- Draw layers by their z (items[].layers[].z). A slot's zOverrides then win in this order: per cell, then per move, then
  per direction, the last matching entry winning. Equal z breaks by slot order in manifest.json, back layer before front
  layer, then item id. Never sort by name instead of z.
- Palette swaps replace exact RGB values using materials[].ramp and materials[].variants. Start from each layer's
  sourceSheets path when present, or sheets otherwise. Resolve linked materials and material defaults before applying
  outfit selections. An empty selection uses original colors.
- An item id containing "~" is a baked tuck variant: an item redrawn to sit under the items named after the ~, joined
  with ~ when several cover it. The runtime swaps it in by itself when those covering items are worn. Never equip it:
  the equipment API refuses variant items (each engine reference says whether that throws or returns an error).
- Nearest-neighbor filtering and whole-pixel positions. No atlas packing, rotation or trimming.
- The frozen item base is always worn in slot base. The body slot holds torso clothing.
- Item IDs, slot IDs and material IDs are separate. An item named base_1 can coexist with the base's first material base_1.
- With moving attack layers enabled, turning the gait away during a layered action holds the last gait cell in the
  action's facing. Turning back resumes drawing the current gait cell. Both clocks keep running. An unsupported
  outfit can downgrade the action to full for the rest of that action.
- A rig direction missing from export.rows mirrors its rig.directions[].mirrorOf source: draw the source's row flipped
  horizontally about each layer's pivot (always its cell's center). Never flip a direction that has its own row.
- Resolve the manifest's sheet paths relative to manifest.json. Keep those paths when copying the assets.

## Play mode actions: idle, walk, run, jump, attack

PixelDoll's Play mode lets the person pick which clip the character uses for each action, with fallbacks (Run uses
Walk when there is no run clip; Attack and Jump use a short clip made from Run's, Walk's or Idle's frames, such as walk-attack). manifest.json carries those choices in export.roles, and every runtime plays them
the way Play mode does. Prefer them over hard-coded clip ids whenever the game has idle, walk, run, jump or attack.

- Ask for the action and where the character goes or aims: one of the eight compass directions (south, south-east,
  east, ...) or the movement or aim vector itself. playRole('walk', 'north-east') or playRole('walk', { x, y }) with
  screen axes, x right and y down (Godot play_role with a Vector2; Unity PlayRole with a Vector2, y up). The runtime
  turns to the nearest facing that has art and returns the clip and facing it chose. A character drawn only facing
  east and west walks east when asked for north-east, and keeps its current side when asked for due north. Pass the
  stick vector itself for analog input: it picks exactly what Play mode picks.
- Call it when the action or the direction changes. Repeating the same choice keeps a looping clip running, but it
  replays a finished one-shot (jump) and cancels an action started with playAction, so do not call it every frame
  while an action plays.
- Standing still: playRole('idle', { x: 0, y: 0 }) (Godot Vector2.ZERO, Unity Vector2.zero) keeps the facing shown, or
  the character's starting facing (south, else east) before anything has played. Moving: 'walk' or 'run' with the
  movement. Turning while walking keeps the walk's frame, and starting or stopping on the same clip starts it over,
  as in Play mode.
- Jump plays in the character's facing nearest the request and only when the jump clip has art there; pass the zero
  vector to jump the way the doll faces now.
- Attack plays the attack clip nearest the aim; a zero aim or a tie keeps the facing shown now. For a side-scroller,
  set doll.sideScroller = true (Godot side_scroller, Unity sideScroller) so attacks show only side profiles, as
  PixelDoll's Side-scroller does, and pick attackUp or attackDown yourself for steep aims. To attack while walking,
  resolve it and play it as an action:
  const hit = doll.resolveRole('attack', aim); if (hit) doll.playAction(hit.clip, hit.direction).
- Calling playRole('attack', aim) again carries on a swing that picks the same clip and facing, and starts it over
  when the facing or clip changes. To steer one that is already playing while keeping its progress, call resolveRole('attack', aim); when the pick's clip is the clip playing now, setDirection(pick.direction)
  keeps the swing's frame. A different clip starts that clip over. An attack started with playAction keeps its starting
  facing until it ends or the action is cancelled. Whether an attack can be steered at all is the game's choice; most
  action games lock the direction for the whole swing.
- canLayerAction(clip, direction) checks only the art: a precut pair for the walk playing now, the facing and that
  attack, and no worn gear blocking it. It does not know the game's state. Decide the rest before calling playAction;
  PixelDoll's Play mode layers only while the character is on the ground, not mounted, moving with its Walk clip, and
  facing the way it attacks. Otherwise play the attack as a full-body action.
- setStowed(true) (Godot set_stowed(true), Unity SetStowed(true)) puts held items away: each draws its stowed look,
  an item id ending in "@stowed" (on the back, or still in the hand for an item made to stay there), or hides while
  stowed when it has none. isStowed() (Godot is_stowed(), Unity IsStowed()) reads it. It starts off, and equipping or
  applying an outfit keeps it. Never equip an "@stowed" item. Attacking never changes it, as in Play mode: an attack
  played while stowed swings empty handed with the weapon on the back (an item made to stay in the hand still swings),
  so call setStowed(false) first if your game draws weapons to attack.
- When an equipped item has no art for some frames of a clip in one facing, the runtime hides that item for the whole
  clip in that facing, the way PixelDoll's Play mode does, instead of letting it blink. The item stays equipped and shows
  again in clips and facings where it is complete. A hidden item also stops hiding other slots for those frames, so hair
  can show under an incomplete hood. Export notes name each item and view hidden this way so it can be fixed.
- When the action has nothing to play, the JavaScript-family runtimes throw before changing anything; Godot returns {}
  and Unity returns false, both with a warning. resolveRole (resolve_role, ResolveRole) checks first. Play mode then
  holds the current pose: through the flight for a jump, for an attack's length (280 to 360 ms) for an attack.
- Not exported: Play mode's run speed, jump timing, and hidden legs. A full character export includes mount.json for the character it rides (the Griffin demo by default), except for a character set to ride no mount, for RPG Maker or when an export note says the mount was left out; a single-item or single-move ZIP has none.
- An export made without Play mode data has no export.roles: play clips by id with play().

## Do not

- Guess a frame count, path or pivot: read manifest.json.
- Rename exported files or edit the paths in manifest.json; they are already portable for Windows and macOS.
- Reimplement the engine runtime from scratch. Use the runtime and guide named below.
`;

const CLAUDE = '@AGENTS.md\n';

const phaser = (runtimePath?: string) => `# Phaser 3.80+ / 4

Entry: ${runtimePath ?? 'phaser/PaperdollContainer.js'}, an ES module; ${runtimePath ? '../pixeldoll-phaser/types.d.ts' : 'phaser/types.d.ts'} types the exported data, not the runtime class.
The loader registers Phaser atlases from the PNG paths and grid geometry in manifest.json.

    import { loadPaperdoll, Paperdoll } from './${runtimePath ? '<folder>/pixeldoll-phaser/PaperdollContainer.js' : 'assets/<character>/phaser/PaperdollContainer.js'}'
    const model = await loadPaperdoll(this, '${runtimePath ? '<folder>' : 'assets'}/<character>/')   // the folder with manifest.json
    const doll = new Paperdoll(this, 200, 150, model)                // 200,150 is the pivot: the feet
    doll.play('walk', 'south')
    doll.playRole('walk', 'north-east')                             // walks as Play mode does; see AGENTS.md
    doll.applyPreset(model.presets[0].id)                            // items and colors together; it also replaces setVariants choices
    doll.equip('body', 'vest_leather')                               // after a preset; null empties a slot
    doll.setVariants({ '<material-id>': '<variant-id>' })             // only ids listed in manifest.json

setVariants replaces the whole selection map, so passing only one material clears the others' choices; pass every material
you want recolored. An unknown id applies no swap. Order: play, then applyPreset, then setVariants; applyPreset swaps
items and colors without calling play, so the active move keeps running.
A complete game config:
    new Phaser.Game({ type: Phaser.AUTO, width: 400, height: 300, pixelArt: true, roundPixels: true, scene: [HeroScene] })
Use pixelArt: true and roundPixels: true and serve the folder over http: the module fetches manifest.json.
The path you pass is relative to the document's base URL (document.baseURI), not to PaperdollContainer.js.${
	runtimePath
		? `
<folder> is the path from the page (document.baseURI) to the folder picked in PixelDoll, and <character> is this
character's folder in it. Paths starting with ../pixeldoll-phaser/ are relative to this character folder. If you
picked the page's own folder, leave out <folder>/: '<character>/' and './pixeldoll-phaser/PaperdollContainer.js'.
The import assumes the importing module sits beside the page; from another module, use its own relative path to the
same file (from src/main.js: '../<folder>/pixeldoll-phaser/...'). In imports and URLs, percent-encode folder names
with spaces, #, ? or % (Characters #2 becomes Characters%20%232).`
		: ''
}
This export does not bundle Phaser. Load Phaser 3.80+ or 4 yourself: a script tag that exposes the global Phaser, or your
bundler with an explicit import (import Phaser from 'phaser'); then import${runtimePath ? "\n'./<folder>/pixeldoll-phaser/PaperdollContainer.js'" : ' phaser/PaperdollContainer.js'} as an ES module.
Phaser does not await an async create(): nothing may use the doll until loadPaperdoll resolves, so guard update() on
this.doll or create it in a scene that starts after loading. loadPaperdoll caches per game, so one scene may load it and
another may create the doll.
doll.playAction(move, direction) plays a one-shot action and doll.setDirection(dir) turns the active move.
A move's loop flag from manifest.json decides whether play repeats it; a move with loop false stops on its last frame.
An unknown move, direction, slot, item or outfit throws before changing anything; an unknown material or variant id
in setVariants selects nothing, so check manifest.json's materials before relying on a recolor.
The constructor starts in model.presets[0], the first outfit in manifest.json.
Call doll.destroy() when removing the character, including when the scene shuts down:
this.events.once('shutdown', () => doll.destroy()).
With the Canvas renderer, keep integer positions and call scene.cameras.main.setRoundPixels(false) for exact pixels.
Frame names use <move>_<direction>_<cell>, with zero-based stored cell indices.
`;

const phaserAe = (runtimePath?: string) => `# Phaser AE

Phaser AE is the Phaser Game Agent's engine, built with the phaser-ae CLI; it is not Phaser 3 or 4.
Entry: ${runtimePath ?? 'phaser-ae/paperdoll.js'}, an ES module, typed by ${runtimePath ? '../pixeldoll-phaser-ae/paperdoll.d.ts' : 'phaser-ae/paperdoll.d.ts'}.

${
	runtimePath
		? `<folder> is the path from game/ to the folder picked in PixelDoll, and <character> is this character's folder in it;
keep both and the runtime under game/; ../pixeldoll-phaser-ae/ paths are relative to this character folder. If you
picked game/ itself, leave out <folder>/ everywhere below: for example
<character>/manifest.json and './pixeldoll-phaser-ae/paperdoll.js'.
phaser-ae/assets.json lists paths relative to the character folder: add each to the "assets" list in
game/manifest.json (not to game/assets.json) prefixed with <folder>/<character>/, so the build copies the sheets. Do
not edit phaser-ae/assets.json (PixelDoll manages it); after adding moves or items, add its new paths the same way.
Use the character and runtime files listed in the integration guide. Set "pixelArt": true in the manifest's "screen".`
		: `This is a local integration. Copy manifest.json, phaser-ae/ and the files listed in phaser-ae/assets.json into the game as
game/pixeldoll/<character>/, and add every path in phaser-ae/assets.json to the
"assets" list in game/manifest.json (not to game/assets.json): the build copies those files next to the game. Phaser's
hosted route for a person's files is the Pro "upload" command; this export does not use it. Set "pixelArt": true in the
manifest's "screen".`
}

    // hero.ts: loaded once, before await game.start() (main.ts imports it)
    import { game } from './engine.js'
    import { loadPaperdoll } from './${runtimePath ? '<folder>/pixeldoll-phaser-ae/paperdoll.js' : 'pixeldoll/<character>/phaser-ae/paperdoll.js'}'
    import heroData from './${runtimePath ? '<folder>' : 'pixeldoll'}/<character>/manifest.json'
    export const hero = await loadPaperdoll(game, '${runtimePath ? '<folder>' : 'pixeldoll'}/<character>/', { manifest: heroData })

    // a scene in game/scenes/:
    import { game } from '../engine.js'
    import { Paperdoll } from '../${runtimePath ? '<folder>/pixeldoll-phaser-ae/paperdoll.js' : 'pixeldoll/<character>/phaser-ae/paperdoll.js'}'
    import { hero } from '../hero.js'
    // in its enter(), synchronously:
    const doll = new Paperdoll(game, 360, 640, hero)          // 360,640 is the pivot: the feet
    doll.play('<move-id>', '<direction>')
    doll.playRole('walk', '<direction>')                      // walks as Play mode does; see AGENTS.md
    doll.applyPreset(hero.presets[0].id)                      // items and colors together
    doll.equip('<slot-id>', '<item-id>')                      // after a preset; null empties a slot
    doll.setVariants({ '<material-id>': '<variant-id>' })     // only ids listed in manifest.json
    game.rig.follow(doll.actor)                               // the doll as one game object

doll.actor is the game's own Sprite: it owns the doll's position, scale, rotation, alpha, tint and visibility, so
collision, tweens and verbs act on it, and it draws every layer itself so they move and sort together. doll.x and
doll.y are the pivot, read from and written to the actor. Type a stored doll as Paperdoll<typeof game> so doll.actor
keeps the game's Sprite type. The doll's clock is a step of the scene that created it, so
create the doll in the scene that shows it; leaving that scene removes it. setVariants replaces the whole selection
map, as in Phaser 3 and 4.
`;

const godot = (runtimePath?: string) => `# Godot 4

Entry${runtimePath ? ', from the character folder' : ''}: godot/Paperdoll.tscn (instance it) and ${runtimePath ?? 'godot/paperdoll.gd'}. Resources: godot/<item>_<layer>.tres and
godot/library.tres, which retains the manifest and every equipment resource.

    var doll = preload("res://characters/<character>/godot/Paperdoll.tscn").instantiate()
    add_child(doll)
    doll.play_anim("walk", "south")
    doll.play_role("walk", "north-east")  # walks as Play mode does; see AGENTS.md
    doll.set_preset("outfit_id")        # items and colors together; it replaces earlier selections
    doll.equip("main_hand", "sword")    # after a preset; "" empties a slot

The scene starts playing the first move facing the first direction from its own _ready, so nothing has to start it; call
play_anim to change move or direction. The API is safe once the node is in the tree (add_child); before that the scene has
no manifest, so calls fail. The scene starts in manifest.presets[0].
${runtimePath ? 'Keep the character and shared runtime under res://; a scene outside the character folder references' : 'Copy the whole export folder anywhere under res:// and keep it together; a scene outside it references'}
godot/Paperdoll.tscn with a res:// path. The scene root is a Node2D running paperdoll.gd, and it exposes manifest and
equipped as properties, so no other wiring is needed. Read doll.manifest.materials[].variants (or manifest.json) to see
which variants exist; there is no query API. This targets Godot 4 with format=3 scenes.
set_preset swaps items and colors without calling play_anim, so the active move keeps running. A later equip changes only
that slot and leaves the preset's color variants in place. Each move loops only when its loop flag in manifest.json is
true.
set_variant returns true for a known material even when the variant name is unknown; the unknown name replaces that
material's selection and applies no swap. An unknown material warns, returns false and changes nothing. equip on a
variant item warns and returns false.
Set Rendering > Textures > Default Texture Filter to Nearest and 2D > Snap 2D Transforms To Pixel on.
Manifest depths become native z_index ranks; keep the root's z_index to place the character among scene objects.
`;

const unity = (runtimePath?: string) => `# Unity 2022.3 / Unity 6

Entry${runtimePath ? ', from the character folder' : ''}: ${runtimePath ?? 'unity/Runtime/Paperdoll.cs'}. The importer ${runtimePath ? '../pixeldoll-unity/Editor/PixelDollImporter.cs' : 'unity/Editor/PixelDollImporter.cs'} reads unity/pixeldoll_unity.json and
slices the layer sheets in place and builds clips, the controller and the prefab in unity/Generated/.

${
	runtimePath
		? `Use one export destination under Assets/, install com.unity.2d.sprite, and let the scripts compile. Unity imports the
character automatically when it imports the JSON or reloads scripts. Then in play mode:`
		: `Copy the whole folder under Assets/, install com.unity.2d.sprite, and let the scripts compile. If no prefab appears,
run Tools > PixelDoll > <export id> > Import. Then in play mode:`
}

    doll.Play("walk", "south");
    doll.PlayRole("walk", "north-east");  // walks as Play mode does; see AGENTS.md
    doll.Equip("main_hand", "sword");     // null or "" empties a slot
    doll.ApplyPreset("outfit_id");

The namespace is ${runtimePath ? 'PixelDoll' : 'PixelDoll.<export id>'}. Use a Pixel Perfect Camera, and keep the source sheets unpacked.
The importer takes pixels per unit from export.pixelsPerUnit in manifest.json, or from the rig size when that is absent,
and keeps it across oversize layers so their world scale matches the body.
`;

const GDEVELOP = `# GDevelop 5.6.285+

Entry: gdevelop/game.json (open it, then Preview) and gdevelop/Paperdoll.js, a readable copy of the JavaScript event
already embedded in the project. Every item layer is a native Sprite object with registered frames and a shared pivot.
 The native project registers frames from gdevelop/images/. The root manifest and
layers/ grids also carry the artwork for portable integration.

In a later JavaScript event:

    const library = runtimeScene[/* the namespace declared in Paperdoll.js */];
    const doll = library.dolls[0];
    doll.x = 320; doll.y = 240;            // the shared pivot
    doll.play('walk', 'south');
    doll.playRole('walk', 'north-east');   // walks as Play mode does; see AGENTS.md
    doll.equip('main_hand', 'sword');      // null empties a slot
    doll.applyPreset('outfit_id');

library.create(x, y) adds an independently equipped doll. The embedded event already updates every doll once per scene
frame; do not call update again.
`;

const ASEPRITE = `# Aseprite

Entry: aseprite/<name>.aseprite, one layer per item and one tag per move and direction, plus a "pivot" slice marking
the feet.

No code is needed: open the file in Aseprite 1.3+ and show or hide layers to dress the character. Visible layers and
colors match the first outfit in manifest.json; frame durations and tags follow the exported clips. The root
manifest and layers/ grids also carry the artwork for portable integration.

Godot's Aseprite Wizard: turn on "Only visible layers", turn off "Round fps", and with Centered off set Offset to the
negated pivot slice position.
`;

const GENERIC = `# PNG + JSON

Start with manifest.json. Load the paths from items[].layers[].sheets relative to the manifest. For recoloring, load
sourceSheets where present and apply exact RGB swaps using the source ramp, material defaults, linked selections and
the outfit's requested variants.

A grid's rows follow export.rows when present, otherwise rig.directions. A rig direction
missing from export.rows mirrors its mirrorOf source: draw that row flipped horizontally about the layer's pivot, whose
x is the cell's horizontal center; keep both pivot coordinates. Select the column from the current playlist entry
(rig.animations[].frames[].cell). Keep repeated entries and time each entry with its own ms value. Repeat only when
the clip's loop flag is true. Draw the resolved visible layers in depth order, offset by each layer's own pivot.

Each optional horizontal strip is one direction row, mirrored directions included. The _stripN suffix lets GameMaker
split the image into N stored cells. Optional outfit grids are flattened with the dimensions and pivot from
export.bakedCell and export.bakedPivot, and their rows match the layer grids.
`;

const RPGMAKER = `# RPG Maker MZ, MV, VX Ace, VX

Sheets sit at the root of this export, one per outfit. Full guide: README.txt.

Copy the PNGs into img/characters (MZ, MV) or Graphics/Characters (VX Ace, VX) and pick one as an actor or event image.
The "$" prefix tells the engine the image holds a single character. Rows are down, left, right, up; the middle column
is standing and the outer columns are the walk steps. MZ and MV use 48 px tiles and VX Ace and VX 32 px tiles.

Use the flat walking sheet as the character graphic.
`;

const RPGMAKERXP = `# RPG Maker XP / Pokemon Essentials

Sheets sit at the root of this export, one per outfit. Full guide: README.txt.

Copy the PNGs into Graphics/Characters and pick one as an actor or event image. Rows are down, left, right, up; the
first column is standing, then step, passing, other step. XP uses 32 px tiles.

Use the flat walking sheet as the character graphic.
`;

const API: Record<Engine, string | ((runtimePath?: string) => string)> = {
	phaser,
	'phaser-ae': phaserAe,
	javascript: (runtimePath) => `# JavaScript

Serve the character over HTTP and open javascript/example.html for a working example.
Import loadPaperdoll and Paperdoll from ${runtimePath ?? 'javascript/paperdoll.mjs'}.
Keep manifest.json and the referenced PNG sheets together. The API is described below.
Load the asset once, create one Paperdoll per actor, and call update(deltaMs) from the game's loop.
Use layers() for ordered sheet draws or frame() for straight RGBA pixels and the pivot.
doll.playRole('walk', 'north-east') walks as PixelDoll's Play mode does; see AGENTS.md.
The ES module has no dependencies and does not require a DOM or a particular renderer.
`,
	pixi: (runtimePath) => `# PixiJS

Serve the character over HTTP and open pixi/example.html.
Import createPixiPaperdoll and loadPaperdoll from ${runtimePath ?? 'pixi/pixi-paperdoll.mjs'}.
Keep manifest.json and its sheets together. Share one loaded asset across actors, then add each
actor.sprite to the PixiJS v8 stage and call actor.update(deltaMs) from the game loop.
Use actor.doll for Play mode roles, equipment, palettes, and actions. Call actor.sync() to redraw
immediately and actor.destroy() when removing the actor.
`,
	godot,
	unity,
	gdevelop: GDEVELOP,
	aseprite: ASEPRITE,
	generic: GENERIC,
	'rpg-maker': '# RPG Maker MZ, MV, VX Ace, VX',
	'rpg-maker-xp': '# RPG Maker XP / Pokemon Essentials'
};

const TARGET_ENTRY: Record<Engine, string> = {
	generic: 'Read manifest.json to integrate the PNG grids.',
	godot: 'Instance godot/Paperdoll.tscn in Godot.',
	unity: 'Place the character under Assets/ so Unity imports unity/pixeldoll_unity.json.',
	phaser: 'Load the character in Phaser with phaser/PaperdollContainer.js.',
	'phaser-ae': 'Load the character in Phaser AE with phaser-ae/paperdoll.js.',
	javascript: 'Serve the export over HTTP and open javascript/example.html.',
	pixi: 'Serve the export over HTTP and open pixi/example.html.',
	gdevelop: 'Open gdevelop/game.json in GDevelop, then Preview.',
	aseprite: 'Open the .aseprite document in Aseprite.',
	'rpg-maker': 'Use the walking sheets in RPG Maker MZ, MV, VX Ace or VX.',
	'rpg-maker-xp': 'Use the walking sheets in RPG Maker XP.'
};

export function engineGuide(engine: Engine, runtimePath?: string) {
	const guide = API[engine];
	return typeof guide === 'string' ? guide : guide(runtimePath);
}

function targetEntry(engine: Engine, runtimePath?: string) {
	if (runtimePath && (engine === 'phaser' || engine === 'phaser-ae'))
		return `Load the character in ${RUNTIME_NAMES[engine]} with ${runtimePath}.`;
	return TARGET_ENTRY[engine];
}

export function packageReadme(
	m: Manifest,
	files: readonly OutFile[],
	{
		runtimePath,
		includeEditable,
		rpgGuide,
		sheetsDir,
		warnings,
		appearance
	}: {
		runtimePath?: string;
		includeEditable: boolean;
		rpgGuide?: string;
		sheetsDir?: string;
		warnings: readonly string[];
		appearance?: readonly string[];
	}
): string {
	const has = (prefix: string) => files.some(({ name }) => name.startsWith(prefix));
	const aseprite = files.find(({ name }) => name.endsWith('.aseprite'))?.name;
	const start = m.export!.engines.map((engine) =>
		engine === 'aseprite' && aseprite
			? `Open ${aseprite} in Aseprite.`
			: targetEntry(engine, runtimePath)
	);
	start.push('See AGENTS.md for engine integration.');
	if (runtimePath)
		start.push(
			`Keep the shared runtime at ${runtimePath}, relative to this character folder.`,
			`When copying this character, copy ${runtimePath.split('/')[1]} too and keep both folders together.`
		);
	const contents: string[] = [];
	if (rpgGuide) {
		contents.push(
			...files
				.filter(({ name }) => name.endsWith('.png'))
				.map(({ name }) => (sheetsDir ? `${name}, in ${sheetsDir} of the game` : name))
		);
	} else {
		contents.push(
			'manifest.json describes the rig, clips, layers, colors and outfits. Read sheet paths relative to this file.',
			m.export?.rows
				? 'layers/ holds PNG grids by item and clip. Rows follow export.rows. Draw a direction missing there from its mirrorOf source row, flipped horizontally.'
				: 'layers/ holds PNG grids by item and clip. Rows follow rig direction order, including mirrored views.',
			'layers/base/ is the character’s body. Every other folder is an item; an item you named "Base" exports as base_2.',
			'Columns are stored cells, including transparent cells. The playlist controls playback order, timing and looping.',
			'Use each layer’s cell size and pivot. Use nearest-neighbor filtering and whole-pixel positions.'
		);
		if (files.some(({ name }) => /\.behind(\.[a-z]+)?\.png$/.test(name)))
			contents.push('.behind.png grids hold the part of an item drawn behind the body.');
		if (files.some(({ name }) => name.endsWith('.source.png')))
			contents.push(
				'.source.png grids hold original ramp pixels where the normal grid uses a default colorway, in the same rows.'
			);
		if (files.some(({ name }) => /\.(lower|upper)\.png$/.test(name)))
			contents.push('.lower.png and .upper.png are precut action fragments for the runtime.');
		if (files.some(({ name }) => name === MOUNT_PAIR_FILE))
			contents.push(
				`${MOUNT_PAIR_FILE} seats this character on the character it rides. Export that one separately and whole: a ZIP of one move can lack the clips named here. mount.exportId, when present, is the exportId in its manifest; the name can repeat.`,
				`Per facing and mode it names both clips. Draw the mount with its pivot at the ground point plus mount.offset, and this character with its pivot at the ground point plus the rider offset of the mount clip's current frame. mount.json frames follow the clip's frames list in order (its position in the list, not its cell number). Draw the mount over this character when mountInFront is true, else behind it. Modes flyIdle and fly exist only for a mount that flies, and only toward facings it has flight art for: while flying toward a facing without them, use idle and walk on the ground.`,
				`Play each clip on its own timing (flyIdle and fly flap at that pace while the pair hovers or travels at up to its normal speed. Faster, play them faster by speed / normal speed, at most your sprint multiplier (Play mode sprints at 1.5x). Use the speed asked for, not the shortened last step that reaches a target), unless rider.cell or mount.cell is present: then hold that cell of the clip and do not advance it. A mount that holds a cell has one frames entry. Holding is normal for a character without a riding or idle clip, and the cell can belong to a longer clip such as the walk.`,
				`While the pair jumps without flying, keep both clips as they are: the rider does not play its own jump clip on the mount.`,
				`The rider offsets already include rig.mountSeatOffsets and the riding contact: do not add those or riderSeat again.`
			);
		if (has('outfits/'))
			contents.push(
				'outfits/ holds flattened outfit grids. Their size and pivot are export.bakedCell and export.bakedPivot, and their rows match layers/.'
			);
		if (has('strips/'))
			contents.push(
				'strips/ holds horizontal direction rows. _stripN gives the stored cell count; GameMaker names each sprite after the rest of the file name. The 4-character code before _stripN keeps different characters apart in one project.'
			);
		if (has('gdevelop/images/'))
			contents.push(
				'GDevelop registers individual frame PNGs from gdevelop/images/. The shared grids also carry this artwork.'
			);
		if (aseprite)
			contents.push(
				'The Aseprite document includes the same artwork as editable layers. The shared grids also carry this artwork.'
			);
	}
	if (includeEditable)
		contents.push(
			'Keep the original ZIP to edit this character. Open that ZIP in PixelDoll to read the editable copy at .pixeldoll/project.json and .pixeldoll/cells/.'
		);
	return (
		[
			`${m.name} | Exported by PixelDoll`,
			['Quick start', ...start].join('\n'),
			...(rpgGuide ? [rpgGuide.trim()] : []),
			['Package contents', ...contents].join('\n'),
			...(m.export!.engines.includes('generic') ? [GENERIC.trim()] : []),
			...(warnings.length ? [['Export warnings', ...warnings].join('\n')] : []),
			...(appearance?.length ? [['Accepted artwork findings', ...appearance].join('\n')] : [])
		].join('\n\n') + '\n'
	);
}

const RUNTIME_NAMES: Record<string, string> = {
	godot: 'Godot',
	phaser: 'Phaser',
	'phaser-ae': 'Phaser AE',
	javascript: 'JavaScript',
	pixi: 'PixiJS',
	unity: 'Unity'
};

/** The agent files of a project folder's shared runtime folder (pixeldoll-<engine>/): what it is and how to treat it.
 *  The same for every character, so every character's publish writes the same bytes. */
export function runtimeAgentFiles(engine: string, entry: string): { name: string; data: string }[] {
	const name = RUNTIME_NAMES[engine] ?? engine;
	const agents = `# PixelDoll ${name} runtime

PixelDoll manages this folder. It holds the ${name} runtime (${entry}) that the PixelDoll
${name} character folders beside it use. Each of them has its own manifest.json, AGENTS.md and
${engine}/README.txt with the runtime API.

- Integrate through a character folder: start with its AGENTS.md.
- Do not edit or delete files here. PixelDoll replaces them when it updates the runtime. An edited file pauses updates
  for every character in this folder until it is replaced or kept in PixelDoll; a missing file must be restored.
- When copying a character to another project, copy this folder too and keep them in the same parent folder.
`;
	return [
		{ name: 'AGENTS.md', data: agents },
		{ name: 'CLAUDE.md', data: CLAUDE }
	];
}

/** The root agent files include the requested engine sections in order. */
export function agentFiles(engines: readonly Engine[], runtimePath?: string): OutFile[] {
	const runtimeNote = runtimePath
		? `\nThe shared runtime is at ${runtimePath},
relative to this character folder (the one holding manifest.json); ../${runtimePath.split('/')[1]}/ paths in this
folder's guides start there too. When copying this character, copy ${runtimePath.split('/')[1]} too and keep them in the
same parent folder. PixelDoll keeps this folder up to date: don't edit or re-save its files in your engine (an edit
pauses its updates); build on them instead, such as an instanced or inherited scene or a prefab variant.\n`
		: '';
	const guides = [...new Set(engines)].map((engine) => {
		if (engine === 'generic') return GENERIC;
		const title = engineGuide(engine, runtimePath).split('\n')[0];
		const guide =
			engine === 'rpg-maker' || engine === 'rpg-maker-xp' ? 'README.txt' : `${engine}/README.txt`;
		return `${title}\n\n${targetEntry(engine, runtimePath)} See ${guide} for the integration steps.\n`;
	});
	return [
		{ name: 'AGENTS.md', data: [AGENTS + runtimeNote, ...guides].join('\n') },
		{ name: 'CLAUDE.md', data: CLAUDE }
	];
}
