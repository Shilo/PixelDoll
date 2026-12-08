// Phaser 3.80+ / 4 export (manifest-spec §6.4): PaperdollContainer.js registers manifest grids as native atlases.
import type { Manifest } from '../store/manifest.ts';
import type { OutFile } from './generic.ts';
import { runtimeSources, runtimeTypes } from '../runtime/sources.ts';
import { generatedHeader } from '../repository.ts';

export const PAPERDOLL_JS =
	generatedHeader +
	Object.values(runtimeSources).join('\n') +
	'\n' +
	`// PixelDoll runtime for Phaser 3.80+ and Phaser 4 (pixeldoll/3). No Phaser import: works with the global or a bundled Phaser.
// The body sprite is the clock; every layer copies its frame name on each animation event, so layers cannot drift.
//   const m = await loadPaperdoll(scene, 'assets/hero/');   // folder that holds manifest.json
//   const doll = new Paperdoll(scene, 200, 150, m); doll.play('walk', 'south'); doll.equip('head', null);
// Game config: pixelArt: true, roundPixels: true (Phaser 4 defaults roundPixels to false).
// For exact Canvas pixels at integer positions, use scene.cameras.main.setRoundPixels(false): Canvas otherwise expands sprites by half a pixel.

export const texKey = (m, item, layer, anim) => 'pd:' + JSON.stringify([m._base ?? m.exportId ?? m.name, item, layer, anim]);
export const animKey = (m, anim, dir) => 'pd:' + JSON.stringify([m._base ?? m.exportId ?? m.name, anim, dir]);
const fragmentKey = (anim, part) => part ? part + ':' + anim : anim;
const loads = new WeakMap();
const available = (m, a) => m.rig.directions.filter((d) => !a.directions || a.directions.includes(d.id));
// Match the size limit for recolorable sheets in the Phaser AE adapter.
const MAX_SIDE = 16384;

function gridAtlas(m, item, layer, clip, sheet) {
  const { w, h, x, y } = layerFrame(m.rig, layer);
  const frames = {};
  // Every facing gets frames, even when the clip only plays in some directions. A mirrored facing the sheet does not
  // store names its source's row, and sync() flips the sprite.
  for (const dir of m.rig.directions) {
    const { row } = sheetFacing(m, dir.id);
    for (let cell = 0; cell < clip.cells; cell++)
      frames[clip.id + '_' + dir.id + '_' + cell] = {
        frame: { x: cell * w, y: row * h, w, h },
        rotated: false,
        trimmed: false,
        spriteSourceSize: { x: 0, y: 0, w, h },
        sourceSize: { w, h },
        pivot: { x: x / w, y: y / h }
      };
  }
  return {
    frames,
    // Keep customData.meta.image relative to the phaser folder as in earlier exports.
    meta: {
      app: m.app, version: m.format, image: '../' + sheet, format: 'RGBA8888',
      size: { w: clip.cells * w, h: sheetRows(m).length * h }, scale: '1'
    },
    pixeldoll: { item: item.id, layer: layer.id, slot: item.slot, role: layer.role, z: layer.z, anim: clip.id }
  };
}

async function asset(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('PixelDoll: HTTP ' + response.status + ' loading ' + url);
  return response;
}
async function json(url) {
  return (await asset(url)).json();
}
async function exactPixels(url) {
  try {
    const response = await asset(url);
    return await decodePngBytes(new Uint8Array(await response.arrayBuffer()), MAX_SIDE);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error('PixelDoll: failed to read palette pixels from ' + url + ': ' + message, { cause: error });
  }
}

/** Loads manifest.json and its sheets, registers layer atlases and creates the body animations. Call from create(). */
export async function loadPaperdoll(scene, base) {
  base = new URL(base.endsWith('/') ? base : base + '/', document.baseURI).href;
  // Textures and animations are game-global: concurrent scenes must share the same load.
  let cache = loads.get(scene.textures);
  if (!cache) loads.set(scene.textures, cache = new Map());
  if (cache.has(base)) return cache.get(base);
  const work = (async () => {
    // The scene that runs the loader may stop mid-load: Phaser then resets its loader without a 'complete', so the
    // shared load rejects, is evicted and removes what it added, and another scene can load the folder again.
    let onShutdown, queued = [];
    const shutdown = new Promise((_, reject) => {
      onShutdown = () => reject(new Error('PixelDoll: the scene loading ' + base + ' shut down before the load finished'));
    });
    shutdown.catch(() => {});
    scene.events.once('shutdown', onShutdown);
    const phase = (promise) => Promise.race([promise, shutdown]);
    try {
    const m = await phase(json(base + 'manifest.json'));
    m._base = base;
    m._atlases = {};
    m._sources = {};
    const entries = [];
    for (const it of m.items) for (const l of it.layers) for (const a of m.rig.animations) {
      const exact = it.materials.length > 0;
      const add = (sheet, part) => {
        const key = texKey(m, it.id, l.id, fragmentKey(a.id, part));
        m._atlases[key] = gridAtlas(m, it, l, a, sheet);
        entries.push({ key, sheet, exact });
      };
      add(ownValue(l.sourceSheets, a.id) ?? l.sheets[a.id], null);
      for (const part of ['lower', 'upper']) {
        const sheet = ownValue(l.actionSheets?.[part], a.id);
        if (sheet) add(sheet, part);
      }
    }
    // Read exact palette pixels before mutating Phaser's caches.
    // Canvas readback rounds the RGB of translucent pixels, making exact lookups miss.
    const sheets = new Map();
    await phase(Promise.all(entries.filter((e) => e.exact).map((e) => {
      if (!sheets.has(e.sheet)) sheets.set(e.sheet, exactPixels(base + e.sheet));
      return sheets.get(e.sheet).then((pixels) => { m._sources[e.key] = pixels; });
    })));
    queued = entries.filter((e) => !scene.textures.exists(e.key));
    if (queued.length) await phase(new Promise((resolve, reject) => {
      const failed = new Map(), urls = new Map(queued.map((e) => [e.key, base + e.sheet]));
      const onError = (file) => { if (urls.has(file.key)) failed.set(file.key, file.src ?? urls.get(file.key)); };
      scene.load.on('loaderror', onError);
      scene.load.once('complete', () => {
        scene.load.off('loaderror', onError);
        for (const e of queued) if (!scene.textures.exists(e.key) && !failed.has(e.key)) failed.set(e.key, urls.get(e.key));
        if (failed.size) {
          for (const e of queued) if (scene.textures.exists(e.key)) scene.textures.remove(e.key);
          reject(new Error('PixelDoll: failed to load ' + [...failed.values()].join(', ')));
        } else resolve(undefined);
      });
      for (const e of queued) scene.load.atlas(e.key, urls.get(e.key), m._atlases[e.key]);
      if (!scene.load.isLoading()) scene.load.start();
    }));
    const body = m.items.find((i) => i.id === m.rig.baseItem).layers.find((l) => l.role === 'fg');
    for (const a of m.rig.animations) for (const d of available(m, a)) {
      const key = animKey(m, a.id, d.id);
      if (!scene.anims.exists(key)) {
        // Supported Phaser releases use a nonzero frame duration instead of the base interval.
        scene.anims.create({ key, repeat: a.loop ? -1 : 0, duration: timelineDuration(a.frames),
          frames: a.frames.map((f) => ({ key: texKey(m, m.rig.baseItem, body.id, a.id), frame: a.id + '_' + d.id + '_' + f.cell, duration: f.ms })),
        });
      }
    }
    return m;
    } catch (error) {
      for (const e of queued) if (scene.textures.exists(e.key)) scene.textures.remove(e.key);
      throw error;
    } finally {
      scene.events.off('shutdown', onShutdown);
    }
  })();
  cache.set(base, work);
  try { return await work; } catch (error) { cache.delete(base); throw error; }
}

export class Paperdoll {
  /** True plays attacks only in side profiles, as PixelDoll's Side-scroller does. */
  sideScroller = false;
  constructor(scene, x, y, manifest, preset = manifest.presets[0] ?? { items: {}, variants: {} }) {
    const resolved = resolvePreset(manifest, preset);
    this.scene = scene;
    this.m = manifest;
    this.equipped = resolved.items;
    this.variants = resolved.variants;
    this.container = scene.add.container(x, y);
    this.actionNodes = [];
    this.action = null;
    this.layerActions = false;
    this.stowed = false;
    this.tickAction = (_time, delta) => {
      if (!this.action) return;
      this.action.elapsed += Math.max(0, delta);
      if (this.action.elapsed >= timelineDuration(this.action.move.frames)) this.cancelAction();
      this.sync();
    };
    this.nodes = []; // one sprite per (slot, role) any item uses
    for (const s of manifest.slots) {
      const roles = new Set(manifest.items.filter((i) => i.slot === s.id).flatMap((i) => i.layers.map((l) => l.role)));
      for (const role of [...roles].sort((a, b) => (a === 'bg' ? -1 : 0) - (b === 'bg' ? -1 : 0))) { // bg before fg (compose tie-break)
        const sprite = scene.add.sprite(0, 0, '__DEFAULT').setName(\`\${s.id}_\${role}\`).setVisible(false);
        this.nodes.push({ slot: s, role, sprite });
        this.container.add(sprite);
      }
    }
    const bodyNode = this.nodes.find((n) => n.slot.id === baseSlot(manifest) && n.role === 'fg');
    if (!bodyNode) throw new Error('PixelDoll: missing foreground body layer');
    this.body = bodyNode.sprite;
    for (const ev of ['animationstart', 'animationupdate', 'animationrepeat', 'animationrestart']) this.body.on(ev, () => this.sync());
  }

  play(anim, dir, restart = false) {
    const move = this.m.rig.animations.find((a) => a.id === anim);
    if (!move || !available(this.m, move).some((d) => d.id === dir)) throw new Error('PixelDoll: unavailable move/direction ' + anim + '/' + dir);
    this.cancelAction();
    this.anim = anim; this.dir = dir; this.roleMoving = null;
    this.body.play(animKey(this.m, anim, dir), !restart);
    this.sync();
  }

  /** The clip and facing a Play mode action plays when asked to face dir, as Play mode picks them (see resolveRole in
   *  the core), or null. */
  resolveRole(role, dir) {
    return resolveRole(this.m, role, dir, this.dir ?? null, this.roleIntended ?? null, !!this.sideScroller);
  }
  /** Plays resolveRole(role, dir) and returns it; throws before any change when the action has nothing to play. A gait
   *  that keeps its clip keeps its progress through a turn, and starts over when it starts or stops moving. */
  playRole(role, dir, restart = false) {
    const pick = this.resolveRole(role, dir);
    if (!pick) throw new Error('PixelDoll: no clip for role/direction ' + role + '/' + roleAskText(dir));
    const step = roleStep(role, pick.clip, this.anim, this.roleMoving);
    if (step.draw && this.stowed) this.setStowed(false);
    if (step.turn && !restart && pick.direction !== this.dir) {
      this.cancelAction();
      this.setDirection(pick.direction);
    } else this.play(pick.clip, pick.direction, restart || step.restart);
    this.roleMoving = step.moving;
    if (pick.intended) this.roleIntended = pick.intended;
    return pick;
  }

  /** Turns the active move without restarting it: playlist entry, time, loop count and completion are kept. */
  setDirection(dir) {
    const move = this.m.rig.animations.find((a) => a.id === this.anim), anims = this.body.anims;
    if (!move || !anims.currentFrame) throw new Error('PixelDoll: no active move');
    if (!available(this.m, move).some((d) => d.id === dir)) throw new Error('PixelDoll: unavailable move/direction ' + this.anim + '/' + dir);
    if (dir === this.dir) return;
    // Directions of one move share frame count, durations and repeat settings, so swapping the clip in place
    // keeps the clock's accumulator, repeat counter and playing state without emitting start or complete.
    const next = this.scene.anims.get(animKey(this.m, this.anim, dir));
    this.dir = dir;
    anims.currentAnim = next;
    anims.setCurrentFrame(next.frames[anims.currentFrame.index - 1]);
    this.sync();
  }

  get actionPlaying() { return this.action !== null; }
  setActionLayering(enabled) { this.layerActions = !!enabled; }
  canLayerAction(anim, dir) {
    const move = this.m.rig.animations.find((a) => a.id === anim);
    const walk = this.walkCell();
    return !!(move && walk && walk.direction === dir && available(this.m, move).some((d) => d.id === dir) &&
      canExportLayerAction(this.m, this.equipped, walk.clip, dir, anim, this.stowed));
  }
  playAction(anim, dir) {
    const move = this.m.rig.animations.find((a) => a.id === anim);
    if (!move || !available(this.m, move).some((d) => d.id === dir)) throw new Error('PixelDoll: unavailable move/direction ' + anim + '/' + dir);
    const layered = this.layerActions && this.canLayerAction(anim, dir);
    if (!this.action) this.scene.events.on('update', this.tickAction);
    this.action = { move, dir, elapsed: 0, layered, lower: layered ? this.walkCell() : null };
    this.sync();
    return layered ? 'layered' : 'full';
  }
  cancelAction() {
    if (this.action) this.scene.events.off('update', this.tickAction);
    this.action = null;
  }
  walkCell() {
    const name = this.body.anims.currentFrame?.textureFrame;
    return name && this.anim ? { clip: this.anim, direction: this.dir, cell: +name.slice(name.lastIndexOf('_') + 1) } : null;
  }

  equip(slot, itemId) {
    if (slot === baseSlot(this.m) || !validEquipment(this.m, slot, itemId)) throw new Error('PixelDoll: invalid equipment for ' + slot);
    this.equipped[slot] = itemId; this.checkActionOutfit(); this.sync();
  }

  applyPreset(preset) {
    const resolved = resolvePreset(this.m, preset);
    this.equipped = resolved.items;
    this.checkActionOutfit();
    this.setVariants(resolved.variants);
  }

  setVariants(variants) { this.variants = { ...variants }; this.sync(); }

  /** On: held items draw their stowed looks (or hide when they have none). Equipment changes keep it. */
  setStowed(on) { this.stowed = !!on; this.checkActionOutfit(); this.sync(); }
  isStowed() { return this.stowed; }

  checkActionOutfit() {
    const action = this.action;
    if (action?.layered && action.lower)
      action.layered = canExportLayerAction(this.m, this.equipped, action.lower.clip, action.dir, action.move.id, this.stowed);
  }

  /** @param {'lower' | 'upper' | null} [part] */
  texture(item, layer, anim = this.anim, part = null) {
    const original = texKey(this.m, item.id, layer.id, fragmentKey(anim, part));
    const table = paletteMap(this.m, item, this.variants);
    if (!table.size) return original;
    const key = original + ':palette:' + JSON.stringify([...table]);
    if (!this.scene.textures.exists(key)) {
      const source = this.m._sources[original];
      const canvas = document.createElement('canvas');
      canvas.width = source.w; canvas.height = source.h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('PixelDoll: Canvas 2D is unavailable');
      const image = ctx.createImageData(source.w, source.h);
      image.data.set(applyPalette(source, table).data);
      ctx.putImageData(image, 0, 0);
      const texture = this.scene.textures.addCanvas(key, canvas);
      this.scene.textures.addAtlasJSONHash(key, texture, this.m._atlases[original]);
    }
    return key;
  }

  /** The item drawn in a slot now: "<item>~<other>" (baked: hair tucked under a worn helmet, slots[].clips) when it
   *  exists, "<item>@stowed" for a held item while stowed, and nothing while another worn item hides the slot or the playing clip and facing leave the item out
   *  (export.omissions). */
  shown(slot) {
    const action = this.action;
    const on = equipped(this.m, exportOutfit(this.m, this.equipped, action ? action.move.id : this.anim, action ? action.dir : this.dir, this.stowed));
    return hiddenSlots(this.m, on).has(slot) ? undefined : shownItems(this.m, on, this.stowed).find((item) => item.slot === slot)?.id;
  }

  /** The item and layer a node draws now (shown), or nothing. */
  layerOf(n) {
    const it = this.m.items.find((i) => i.id === this.shown(n.slot.id));
    return it && { item: it, layer: it.layers.find((l) => l.role === n.role) };
  }

  /** Most specific zOverride (cell > anim > dir > none, later wins on ties), else the layer's z. */
  z(slot, layer, cell) {
    return resolveZ(slot, layer, this.anim, this.dir, cell);
  }

  sync() {
    for (const sprite of this.actionNodes) sprite.setVisible(false);
    if (this.action) {
      const action = this.action;
      const { move, dir, elapsed, layered } = action;
      if (layered) action.lower = holdActionWalk(action.lower, this.walkCell(), dir);
      const pose = { clip: move.id, direction: dir, cell: sampleTimeline(move.frames, elapsed, false) };
      const draws = exportedActionDraws(this.m, this.equipped, pose, action.lower, layered, this.stowed);
      for (const n of this.nodes) n.sprite.setVisible(false);
      draws.forEach((draw, order) => {
        let sprite = this.actionNodes[order];
        if (!sprite) {
          sprite = this.scene.add.sprite(0, 0, '__DEFAULT');
          this.actionNodes.push(sprite);
          this.container.add(sprite);
        }
        sprite.pdOrder = order;
        sprite.setTexture(this.texture(draw.item, draw.layer, draw.clip, draw.part), draw.clip + '_' + draw.direction + '_' + draw.cell);
        const { w, h, x, y } = layerFrame(this.m.rig, draw.layer);
        sprite.setOrigin(x / w, y / h).setPosition(draw.point.x, draw.point.y)
          .setFlipX(sheetFacing(this.m, draw.direction).flipX).setVisible(true);
      });
      this.container.sort('pdOrder', (a, b) => a.pdOrder - b.pdOrder);
      return;
    }
    const frame = this.body.anims.currentFrame;
    if (!frame) return;
    const name = frame.textureFrame, cell = +name.slice(name.lastIndexOf('_') + 1);
    const draws = exportedDraws(this.m, this.equipped, this.anim, this.dir, cell, this.stowed);
    const { flipX } = sheetFacing(this.m, this.dir);
    for (const n of this.nodes) {
      n.sprite.setFlipX(flipX);
      const order = draws.findIndex((draw) => draw.slot.id === n.slot.id && draw.layer.role === n.role);
      const hit = draws[order];
      n.sprite.pdOrder = order < 0 ? draws.length : order;
      n.sprite.setVisible(!!hit);
      if (!hit?.layer) continue;
      n.sprite.depth = hit.z;
      n.sprite.setTexture(this.texture(hit.item, hit.layer), name);
    }
    this.container.sort('pdOrder', (a, b) => a.pdOrder - b.pdOrder);
  }

  destroy() { this.cancelAction(); this.container.destroy(); }
}
`;

export const phaserRuntime = {
	revision: 20,
	files: [
		{ name: 'PaperdollContainer.js', data: PAPERDOLL_JS },
		{ name: 'types.d.ts', data: runtimeTypes }
	]
};

export function phaserFiles(m: Manifest, folder = false): OutFile[] {
	const files: OutFile[] = folder
		? []
		: phaserRuntime.files.map((f) => ({ ...f, name: 'phaser/' + f.name }));
	const dir = folder
		? '<folder>/<character>/'
		: `assets/${m.exportId ?? m.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}/`;
	const runtime = folder ? '<folder>/pixeldoll-phaser/' : `${dir}phaser/`;
	const initial = m.rig.animations.find((a) => (a.directions ?? m.rig.directions).length > 0);
	files.push({
		name: 'phaser/README.txt',
		data: `1. ${
			folder
				? `Keep the character at ${dir}, where <folder> is the path from the page (document.baseURI) to the
   folder you picked in PixelDoll and <character> is this character's folder in it. If you picked the page's own
   folder, leave out "<folder>/" everywhere below: '<character>/' and './pixeldoll-phaser/PaperdollContainer.js'.
   The import in step 3 assumes the importing module sits beside the page; from another module, use its own relative
   path to the same file (from src/main.js: '../<folder>/pixeldoll-phaser/PaperdollContainer.js').
   In the import and the loadPaperdoll path, percent-encode folder names with spaces, #, ? or % (Characters #2
   becomes Characters%20%232).
   Its runtime is at ../pixeldoll-phaser/PaperdollContainer.js relative to this character folder. When copying the
   character, copy pixeldoll-phaser too and keep them in the same parent folder.
   Rebuild if you bundle the module, then reload a running game to pick up runtime changes.`
				: `Copy the whole export folder into your game's assets, e.g. ${dir}`
		}
2. Game config: pixelArt: true, roundPixels: true (Phaser 4 defaults roundPixels to false).
   For exact Canvas pixels, position characters at integer coordinates and call scene.cameras.main.setRoundPixels(false).
   Phaser Canvas roundPixels expands each sprite by half a pixel; WebGL does not need this adjustment.
3. In a scene (Phaser 3.80+ or 4):
     import { loadPaperdoll, Paperdoll } from './${runtime}PaperdollContainer.js'
     async create() {
       const m = await loadPaperdoll(this, '${dir}')   // the folder with manifest.json
       const doll = new Paperdoll(this, 200, 150, m)
       doll.play(${JSON.stringify(initial?.id ?? 'walk')}, ${JSON.stringify(initial?.directions?.[0] ?? m.rig.directions[0]?.id ?? 'south')})
     }
Switch outfits with doll.applyPreset(outfitId) (an id from manifest.json's presets, or a preset object); it replaces the equipped items and the color selections, so call setVariants after it to keep custom colors. Unknown outfit IDs throw without changing the doll.
Phaser does not await an async create(): nothing may use the doll until loadPaperdoll resolves, so guard update() on it or create the doll in a scene that starts after loading. The loader path is relative to document.baseURI.
Call setActionLayering(true) to enable moving attacks when the ${folder ? 'character export' : 'ZIP'} contains precut fragments (manifest.actionLayers). canLayerAction(move, direction) checks the whole action set and equipped gear. Invalid playAction calls throw without changing playback. playAction(move, direction) returns "layered" or "full", plays once and leaves the gait clock running. Read actionPlaying for completion. Calling play cancels the action. An outfit that cannot be layered switches the action to full once; it stays full until the next action. A layered action holds the last gait cell in the action's direction when the gait faces away. Turning back resumes drawing the current gait cell. Both clocks keep running.
doll.setStowed(true) puts held items away: each draws its stowed look (on the back) or hides when it has none. doll.isStowed() reads it; it starts off and equipment changes keep it. Attacks played with playRole take held items back out first (setStowed(false)), as Play mode does. play and playAction leave it to your game: an attack played with them while stowed swings empty handed with the weapon on the back.

play(anim, dir) preserves an active clip's progress, starts changed moves/directions at the beginning and replays a completed once-only clip. Pass true as the third argument to restart explicitly.
doll.setDirection(dir) turns the active move (e.g. an aimed attack) while keeping its frame, time, loop position and completion; it emits no start or complete events. The current direction is a no-op; an unavailable direction or no active move throws before changing state.
doll.playRole(role, dir) plays a Play mode action (idle, walk, run, jump, attack, attackUp or attackDown) the way PixelDoll's Play mode does, with the character's Play mode choices and fallbacks (Run uses Walk when there is no run clip, for example). Pass a compass direction or the movement or aim vector itself (screen axes: x right, y down): the doll turns to the nearest facing that has art (a character drawn only facing east and west walks east when asked for north-east), and a stick vector picks exactly what Play mode picks. { x: 0, y: 0 } keeps the facing shown, for idle or an unaimed attack. Turning while walking keeps the walk's frame; starting or stopping on the same clip starts it over. It returns { clip, direction, intended } and throws before changing the doll when the action has nothing to play. Set doll.sideScroller = true for a side-scroller: attacks then show only side profiles, as the Side-scroller does. doll.resolveRole(role, dir) returns the same choice without playing, for example to attack over the walk: const hit = doll.resolveRole('attack', aim); if (hit) doll.playAction(hit.clip, hit.direction);
Invalid move/direction, equipment and outfit IDs throw before changing state. Equip an item with doll.equip(slot, itemId); null empties any slot but the base.
Recolor with doll.setVariants({ "<material-id>": "<variant-id>" }).
setVariants replaces all explicit color selections. Omitted keys or null restore material defaults; an empty-string selection uses source colors. Linked materials follow their target's selection. Only variants listed in materials[].variants can be selected; an unknown material or variant id selects nothing.
The loader decodes recolorable sheets from PNG bytes for exact source RGB matches, including translucent pixels. In Canvas and WebGL, the resulting palette textures preserve alpha and go through Phaser's normal texture upload.
paletteMap returns only active source-RGB to target-RGB swaps; unselected colors are omitted.
This module also exports the engine-neutral paper-doll API used inside PixelDoll itself, including composeCell, drawList, paletteMap and sampleTimeline.
${folder ? 'types.d.ts, beside PaperdollContainer.js,' : 'The adjacent types.d.ts'} supplies portable data types for checked JavaScript consumers; no TypeScript compilation is required.
Call doll.destroy() when removing a character. Palette textures are cached until Phaser game teardown.
PaperdollContainer.js is an ES module and fetches manifest.json: serve the game over http (a dev server), not file://.
The loader reads the PNG grids listed in manifest.json and builds Phaser atlases in memory. Frame names use <move>_<direction>_<cell>.
${folder ? 'The shared runtime also reads earlier linked Phaser character folders using their manifest sheet paths.\n' : ''}`
	});
	return files;
}

export function selfTest() {
	const m = { name: 'Hero', rig: { animations: [], directions: [] } } as unknown as Manifest;
	const names = phaserFiles(m).map((file) => file.name);
	const linked = phaserFiles(m, true);
	console.assert(
		names.includes('phaser/PaperdollContainer.js') && names.includes('phaser/README.txt'),
		'Phaser ZIP includes its runtime and guide'
	);
	console.assert(
		linked.length === 1 && linked[0].name === 'phaser/README.txt',
		'Phaser linked character includes the guide for its shared runtime'
	);
}
