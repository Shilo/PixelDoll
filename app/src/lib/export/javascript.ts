import { runtimeSources, runtimeTypes } from '../runtime/sources.ts';
import type { OutFile } from './generic.ts';
import { generatedHeader } from '../repository.ts';
import { SHEET_LAYOUT } from '../store/manifest.ts';

const runtime =
	generatedHeader +
	`/*
MIT License

Copyright (c) 2026 Shilo

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
` +
	Object.values(runtimeSources).join('\n') +
	'\n' +
	`// PixelDoll for plain JavaScript. No renderer, DOM or game loop is required.
export async function loadPaperdoll(manifestUrl, { signal } = {}) {
  const requests = new AbortController();
  const cancel = () => requests.abort(signal.reason);
  if (signal?.aborted) cancel();
  signal?.addEventListener('abort', cancel, { once: true });
  const read = async (url, decode) => {
    try {
      requests.signal.throwIfAborted();
      const response = await fetch(url, { signal: requests.signal });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const value = await decode(response);
      requests.signal.throwIfAborted();
      return value;
    } catch (cause) {
      requests.signal.throwIfAborted();
      throw new Error('PixelDoll: could not load ' + url + ' (' + (cause?.message ?? String(cause)) + ')', { cause });
    }
  };
  try {
    const { manifest, base } = await read(manifestUrl, async (response) => {
      const manifest = await response.json();
      if (manifest.export?.layout !== '${SHEET_LAYOUT}' || !manifest.rig?.animations?.length)
        throw new Error('Expected a PixelDoll layer-sheet manifest');
      return { manifest, base: response.url || manifestUrl };
    });
    const sheets = new Map();
    const grids = new Map();
    const rows = sheetRows(manifest).length;
    for (const { layers } of manifest.items) for (const layer of layers) {
      const { w, h } = layerFrame(manifest.rig, layer);
      for (const clip of manifest.rig.animations) {
        for (const path of [ownValue(layer.sourceSheets, clip.id) ?? layer.sheets[clip.id],
          ownValue(layer.actionSheets?.lower, clip.id), ownValue(layer.actionSheets?.upper, clip.id)]) {
          if (path) grids.set(path, { w: w * clip.cells, h: h * rows });
        }
      }
    }
    // Bound simultaneous PNG inflation, and share the decoded sheets between dolls.
    const pending = grids.entries();
    await Promise.all(Array.from({ length: Math.min(4, grids.size) }, async () => {
      for (const [path, size] of pending) {
        const pixels = await read(new URL(path, base), async (response) => {
          const bytes = new Uint8Array(await response.arrayBuffer());
          requests.signal.throwIfAborted();
          const image = await decodePngBytes(bytes, Math.max(size.w, size.h));
          if (image.w !== size.w || image.h !== size.h) throw new Error('Unexpected sheet dimensions');
          return image;
        });
        sheets.set(path, pixels);
      }
    }));
    return { manifest, sheets };
  } catch (cause) {
    requests.abort(cause);
    throw cause;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

function advancePaperdollClock(clock, deltaMs, duration, loop = false) {
  // Fixed-step games often supply fractional milliseconds. Keep the rounding
  // remainder so a sequence such as 12 steps at 120 Hz reaches 100 ms.
  const delta = (loop ? deltaMs % duration : deltaMs) - clock.error;
  const time = clock.elapsed + delta;
  clock.error = time - clock.elapsed - delta;
  clock.elapsed = loop ? time % duration : Math.min(time, duration);
}

export class Paperdoll {
  #asset;
  #items;
  #variants;
  #move = null;
  #direction = null;
  #clock = { elapsed: 0, error: 0 };
  #action = null;
  #layerActions = false;
  #stowed = false;
  #frame = null;
  #poseKey = '';
  #bounds;

  constructor(asset, preset = asset.manifest.presets[0] ?? { items: {}, variants: {} }) {
    this.#asset = asset;
    this.#bounds = bakedFrame(asset.manifest);
    this.applyPreset(preset);
  }

  get manifest() { return this.#asset.manifest; }
  get completed() {
    return !!this.#move && !this.#move.loop && this.#clock.elapsed >= timelineDuration(this.#move.frames);
  }
  get actionPlaying() { return this.#action !== null; }
  get cell() {
    return this.#move ? sampleTimeline(this.#move.frames, this.#clock.elapsed, this.#move.loop) : null;
  }
  /** The facing the active move plays in, or null before the first play. */
  get direction() {
    return this.#direction;
  }

  #findMove(id, direction) {
    const { rig } = this.manifest;
    return rig.animations.find((move) => move.id === id && rig.directions.some((dir) => dir.id === direction)
      && (!move.directions || move.directions.includes(direction)));
  }
  #requireMove(id, direction) {
    const move = this.#findMove(id, direction);
    if (!move) throw new Error('PixelDoll: unavailable move/direction ' + id + '/' + direction);
    return move;
  }
  #walk() {
    return this.#move ? { clip: this.#move.id, direction: this.#direction, cell: this.cell } : null;
  }
  #holdGait() {
    const action = this.#action;
    if (action?.layered) action.lower = holdActionWalk(action.lower, this.#walk(), action.direction);
  }
  #checkActionOutfit() {
    const action = this.#action;
    if (action?.layered)
      action.layered = canExportLayerAction(this.manifest, this.#items, action.lower.clip, action.direction, action.move.id, this.#stowed);
  }
  play(id, direction, restart = false) {
    const move = this.#requireMove(id, direction);
    if (restart || move !== this.#move || direction !== this.#direction || this.completed)
      this.#clock = { elapsed: 0, error: 0 };
    this.#move = move;
    this.#direction = direction;
    this.#moving = null;
    this.cancelAction();
  }
  #intended = null;
  #moving = null;
  /** True plays attacks only in side profiles, as PixelDoll's Side-scroller does. */
  sideScroller = false;
  resolveRole(role, direction) {
    return resolveRole(this.manifest, role, direction, this.#direction, this.#intended, this.sideScroller);
  }
  playRole(role, direction, restart = false) {
    const pick = this.resolveRole(role, direction);
    if (!pick) throw new Error('PixelDoll: no clip for role/direction ' + role + '/' + roleAskText(direction));
    const step = roleStep(role, pick.clip, this.#move?.id, this.#moving);
    if (step.draw && this.isStowed()) this.setStowed(false);
    if (step.turn && !restart && pick.direction !== this.#direction) {
      this.cancelAction();
      this.setDirection(pick.direction);
    } else this.play(pick.clip, pick.direction, restart || step.restart);
    this.#moving = step.moving;
    if (pick.intended) this.#intended = pick.intended;
    return pick;
  }
  setDirection(direction) {
    if (!this.#move) throw new Error('PixelDoll: no active move');
    this.#requireMove(this.#move.id, direction);
    this.#direction = direction;
    this.#holdGait();
  }
  update(deltaMs) {
    if (!Number.isFinite(deltaMs) || deltaMs < 0) throw new RangeError('PixelDoll: expected a finite, nonnegative delta in milliseconds');
    if (deltaMs === 0) return;
    const move = this.#move;
    if (move) {
      const duration = timelineDuration(move.frames);
      if (move.loop || this.#clock.elapsed < duration)
        advancePaperdollClock(this.#clock, deltaMs, duration, move.loop);
    }
    if (this.#action) {
      const duration = timelineDuration(this.#action.move.frames);
      advancePaperdollClock(this.#action, deltaMs, duration);
      if (this.#action.elapsed >= duration) this.#action = null;
      this.#holdGait();
    }
  }
  equip(slot, item) {
    if (slot === baseSlot(this.manifest) || !validEquipment(this.manifest, slot, item))
      throw new Error('PixelDoll: invalid equipment for ' + slot);
    this.#items[slot] = item;
    this.#checkActionOutfit();
    this.#frame = null;
  }
  applyPreset(preset) {
    const { items, variants } = resolvePreset(this.manifest, preset);
    this.#items = items;
    this.#checkActionOutfit();
    this.setVariants(variants);
  }
  setVariants(variants) {
    this.#variants = { ...variants };
    this.#frame = null;
  }
  setActionLayering(enabled) { this.#layerActions = !!enabled; }
  setStowed(on) {
    this.#stowed = !!on;
    this.#checkActionOutfit();
    this.#frame = null;
  }
  isStowed() { return this.#stowed; }
  canLayerAction(id, direction) {
    const walk = this.#walk();
    return !!(walk && walk.direction === direction && this.#findMove(id, direction)
      && canExportLayerAction(this.manifest, this.#items, walk.clip, direction, id, this.#stowed));
  }
  playAction(id, direction) {
    const move = this.#requireMove(id, direction);
    const layered = this.#layerActions && this.canLayerAction(id, direction);
    this.#action = { move, direction, elapsed: 0, error: 0, layered, lower: layered ? this.#walk() : null };
    return layered ? 'layered' : 'full';
  }
  cancelAction() { this.#action = null; }
  #actionPose() {
    const action = this.#action;
    return action && { clip: action.move.id, direction: action.direction,
      cell: sampleTimeline(action.move.frames, action.elapsed, false) };
  }
  layers() {
    const walk = this.#walk(), action = this.#actionPose(), { rig } = this.manifest;
    const draws = action
      ? exportedActionDraws(this.manifest, this.#items, action, this.#action.lower, this.#action.layered, this.#stowed)
      : walk ? exportedDraws(this.manifest, this.#items, walk.clip, walk.direction, walk.cell, this.#stowed)
        .map((draw) => ({ ...draw, ...walk, part: null, point: { x: 0, y: 0 } })) : [];
    return draws.map(({ item, layer, clip, direction, cell, part, point, z }) => {
      const { w, h, x, y } = layerFrame(rig, layer);
      const { row, flipX } = sheetFacing(this.manifest, direction);
      return {
        sheet: part ? layer.actionSheets[part][clip] : ownValue(layer.sourceSheets, clip) ?? layer.sheets[clip],
        sx: cell * w, sy: row * h, flipX,
        // A flipped cell mirrors about its pivot.
        x: point.x - (flipX ? w - x : x), y: point.y - y, w, h, z, item: item.id, layer: layer.id,
        colors: paletteMap(this.manifest, item, this.#variants)
      };
    });
  }
  frame() {
    const { sheets } = this.#asset;
    if (!sheets) throw new Error('PixelDoll: frame() needs decoded sheets; use loadPaperdoll() or render layers()');
    const action = this.#action;
    const key = JSON.stringify(action ? [this.#actionPose(), action.layered, action.lower] : this.#walk());
    if (this.#frame && this.#poseKey === key) return this.#frame;
    const layers = this.layers();
    const bounds = action?.layered
      ? unionFrame([this.#bounds, ...layers.map(({ w, h, x, y }) => ({ w, h, x: -x, y: -y }))])
      : this.#bounds;
    const frame = { ...bounds, data: new Uint8ClampedArray(bounds.w * bounds.h * 4) };
    for (const { sheet, sx, sy, flipX, x, y, w, h, colors } of layers) {
      const source = sheets.get(sheet);
      if (!source) throw new Error('PixelDoll: missing decoded sheet ' + sheet);
      const data = new Uint8ClampedArray(w * h * 4);
      for (let row = 0; row < h; row++) {
        const start = ((sy + row) * source.w + sx) * 4;
        data.set(source.data.subarray(start, start + w * 4), row * w * 4);
      }
      const image = flipX ? flipH({ w, h, data }) : { w, h, data };
      over(frame, colors.size ? applyPalette(image, colors) : image, bounds.x + x, bounds.y + y);
    }
    this.#poseKey = key;
    this.#frame = frame;
    return frame;
  }
}
`;

const declarations = `import type { DirectionName, Img, Manifest, PlayRole, Preset, RigAnimation } from './types.d.ts';
export type Outfit = string | { items: Preset['items']; variants: Record<string, string | null> };
/** The clip a Play mode action plays and the facing it plays in; \`intended\` is the character's facing nearest the ask. */
export interface RolePick { clip: string; direction: DirectionName; intended: DirectionName | null }
/** A movement or aim vector in screen space: x right, y down. A zero vector keeps the facing shown now. */
export interface RoleVector { x: number; y: number }
export interface PaperdollAssets {
  readonly manifest: Manifest;
  readonly sheets: ReadonlyMap<string, Img>;
}
export interface LayerDraw {
  sheet: string;
  sx: number; sy: number; w: number; h: number;
  /** Draw the source rectangle mirrored horizontally (a direction stored as its mirror's row). */
  flipX: boolean;
  x: number; y: number; z: number;
  item: string; layer: string;
  colors: ReadonlyMap<number, number>;
}
export interface PaperdollFrame extends Img { x: number; y: number }
export function sampleTimeline(frames: Readonly<RigAnimation['frames']>, elapsedMs: number, loop?: boolean): number;
export function decodePngBytes(bytes: Uint8Array, limit?: number): Promise<Img>;
export function applyPalette(image: Img, colors: ReadonlyMap<number, number>): Img;
export function loadPaperdoll(url: URL | string, options?: { signal?: AbortSignal }): Promise<PaperdollAssets>;
export class Paperdoll {
  constructor(asset: PaperdollAssets | { readonly manifest: Manifest }, preset?: Outfit);
  get manifest(): Manifest;
  get completed(): boolean;
  get cell(): number | null;
  get direction(): DirectionName | null;
  get actionPlaying(): boolean;
  play(id: string, direction: DirectionName, restart?: boolean): void;
  /** True plays attacks only in side profiles, as PixelDoll's Side-scroller does. */
  sideScroller: boolean;
  /** direction: a compass id, or a movement or aim vector in screen space (x right, y down). */
  resolveRole(role: PlayRole, direction: DirectionName | RoleVector): RolePick | null;
  playRole(role: PlayRole, direction: DirectionName | RoleVector, restart?: boolean): RolePick;
  setDirection(direction: DirectionName): void;
  update(deltaMs: number): void;
  equip(slot: string, item: string | null): void;
  applyPreset(preset: Outfit): void;
  setVariants(variants: Record<string, string | null>): void;
  setActionLayering(enabled: boolean): void;
  /** On: held items draw their stowed looks (or hide when they have none). Off by default; equipment changes keep it. */
  setStowed(on: boolean): void;
  isStowed(): boolean;
  canLayerAction(id: string, direction: DirectionName): boolean;
  playAction(id: string, direction: DirectionName): 'layered' | 'full';
  cancelAction(): void;
  layers(): LayerDraw[];
  frame(): PaperdollFrame;
}
`;

export const javascriptRuntime = {
	revision: 14,
	files: [
		{ name: 'paperdoll.mjs', data: runtime },
		{ name: 'paperdoll.d.mts', data: declarations },
		{ name: 'types.d.ts', data: runtimeTypes }
	]
};

export function javascriptFiles(folder: boolean): OutFile[] {
	const entry = folder ? '../../pixeldoll-javascript/paperdoll.mjs' : './paperdoll.mjs';
	return [
		...(folder ? [] : javascriptRuntime.files.map((f) => ({ ...f, name: 'javascript/' + f.name }))),
		{
			name: 'javascript/README.txt',
			data: `PixelDoll for JavaScript

Serve this export over HTTP from your game's static files and open javascript/example.html.
Keep manifest.json and its sheets together. The server must serve .mjs as JavaScript.
${
	folder
		? `The shared runtime is at ../pixeldoll-javascript/paperdoll.mjs, relative to this character folder.
When copying this character, copy pixeldoll-javascript too and keep both folders together.
`
		: ''
}

From a module next to example.html:

    import { loadPaperdoll, Paperdoll } from '${entry}';
    const asset = await loadPaperdoll(new URL('../manifest.json', import.meta.url));
    const doll = new Paperdoll(asset);
    const move = asset.manifest.rig.animations[0];
    doll.play(move.id, move.directions?.[0] ?? asset.manifest.rig.directions[0].id);
    // Once per game tick, supply elapsed milliseconds.
    doll.update(deltaMs);
    const { data, w, h, x, y } = doll.frame();
    // Canvas 2D example. Clear the previous sprite before painting.
    context.putImageData(new ImageData(data, w, h), feetX - x, feetY - y);

Each doll has its own clock, equipment and colors. Share one loaded asset or in-flight promise
across dolls. Each load fetches and decodes the referenced sheets up front. A failed load stops the
remaining requests. Call loadPaperdoll again to retry. An optional AbortSignal rejects with its
original reason. A successful asset contains decoded sheets keyed by manifest-relative path.
Use a manifest URL relative to the importing module via new URL(path, import.meta.url), and
configure CORS if the browser loads the manifest or sheets from another origin.
The same module works without a DOM in a worker and in modern Node with Fetch and
DecompressionStream. In Node, use an HTTP(S) URL or construct the asset with a manifest and
a Map of decoded sheets from decodePngBytes. The runtime schedules no work or events.
Release a doll and any asset references when finished so JavaScript can reclaim them.

Use equip(slotId, itemIdOrNull), applyPreset(outfitIdOrObject), and setVariants(colorChoices).
An outfit replaces both equipment and colors. Pass the complete selection map to setVariants.
Omit a color key or set it to null to restore its
default. An empty string selects source colors. See manifest.json for the available IDs.
play starts a changed move or direction, or replays a finished once-only clip. Pass true as the
third argument to restart. setDirection keeps playback progress. Once-only clips hold their last
cell. Invalid IDs throw before changing the doll. To render a pose at a known time, call
play(moveId, direction, true) and update(elapsedMs) on a preview doll. The exported sampleTimeline
function also maps a clip's playlist and elapsed time to a cell. The adjacent .d.mts describes
the supported game API.

playAction(moveId, direction) runs a one-shot action over the active move. The move's clock keeps
ticking. setActionLayering(true) enables precut moving attacks when included; canLayerAction checks
eligibility and playAction returns 'layered' or 'full'. Read actionPlaying or call cancelAction().

setStowed(true) puts held items away: each draws its stowed look (on the back) or hides when it has
none. isStowed() reads it; it starts off and equipment changes keep it. Attacks played with playRole
take held items back out first (setStowed(false)), as Play mode does. play and playAction leave it to
your game: an attack played with them while stowed swings empty handed with the weapon on the back.

playRole(role, dir) plays a Play mode action (idle, walk, run, jump, attack, attackUp or attackDown) the way PixelDoll's Play mode does, with the character's Play mode choices and fallbacks (Run uses Walk when there is no run clip, for example). Pass a compass direction or the movement or aim vector itself (screen axes: x right, y down): the doll turns to the nearest facing that has art (a character drawn only facing east and west walks east when asked for north-east), and a stick vector picks exactly what Play mode picks. { x: 0, y: 0 } keeps the facing shown, for idle or an unaimed attack. Turning while walking keeps the walk's frame; starting or stopping on the same clip starts it over. It returns { clip, direction, intended } and throws before changing the doll when the action has nothing to play. Set doll.sideScroller = true for a side-scroller: attacks then show only side profiles, as the Side-scroller does. resolveRole(role, dir) returns the same choice without playing, for example to attack over the walk: const hit = doll.resolveRole('attack', aim); if (hit) doll.playAction(hit.clip, hit.direction);

Use frame() for straight RGBA pixels and a pivot measured from the frame's top left. Read its
size and pivot each time, since layered attack offsets can change them. Treat the
returned data and loaded assets as read-only. The current rendered frame is reused while its pose
and appearance stay the same. Copy frame.data with slice() before transferring its buffer to
another thread or editing it. A worker can paint the frame on OffscreenCanvas and send an
ImageBitmap. Canvas putImageData replaces pixels; composite it through a scratch canvas when
drawing onto a scene. A software renderer or WebAssembly host can copy the same straight RGBA
bytes into its own image or linear memory.

Use layers() to render the pieces yourself, back to front in the returned order. Each command gives
a manifest-relative sheet path, a source rectangle (sx, sy, w, h) and a destination (x, y) relative to
the doll's pivot. Preserve array order when batching. Layers can share a z value. When flipX is true,
draw the rectangle mirrored horizontally at that destination: the sheets store a mirrored facing
(west mirroring east, for example) once, as its source's row. colors maps packed 0xRRGGBB values to
replacements for that item.
For exact recoloring, use applyPalette on decoded straight RGBA or apply the map in a shader
before blending. If your renderer manages textures and recoloring, use new Paperdoll({ manifest })
to get commands without decoded sheets. The supplied applyPalette helper needs CPU pixels from
loadPaperdoll or decodePngBytes. Avoid canvas readback for exact palette matching.
Use whole-pixel placement and nearest-neighbor sampling to keep the artwork crisp.

For WebGL or WebGPU, upload source sheets or palette-adjusted copies once and sample the supplied
rectangle. Use source-over blending. For a premultiplied WebGPU target, multiply sampled RGB by
alpha in the shader and use one / one-minus-src-alpha for blending. WebGPU needs a supported
adapter and a secure browser context. For SVG, DOM or CSS sprites, clip the sheet to each
rectangle, or display a PNG of the composed frame when one element per doll suits the scene.
`
		},
		{
			name: 'javascript/example.html',
			data: `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>PixelDoll JavaScript example</title>
<style>
  :root { color-scheme: light dark; font: 1rem system-ui, sans-serif; }
  body { max-width: 34rem; margin: 2rem auto; padding: 0 1rem; }
  canvas:not([hidden]) { display: block; width: min(100%, 24rem); height: auto; image-rendering: pixelated; }
  fieldset { display: flex; flex-wrap: wrap; gap: 1rem; border: 0; padding: 1rem 0; margin: 0; }
  label { display: grid; gap: .25rem; }
  select, button { font: inherit; min-height: 2.75rem; max-width: 100%; }
  button { align-self: end; }
</style>
<h1>PixelDoll JavaScript example</h1>
<p id="status" role="status">Loading character…</p>
<canvas hidden aria-label="Animated character"></canvas>
<fieldset disabled>
  <label>Move <select id="move"></select></label>
  <label>Direction <select id="direction"></select></label>
  <label>Outfit <select id="outfit"></select></label>
  <button id="pause" type="button">Pause</button>
</fieldset>
<p><a href="./README.txt">Runtime guide</a></p>
<script type="module">
  const $ = (selector) => document.querySelector(selector);
  const status = $('#status');
  try {
    const { loadPaperdoll, Paperdoll } = await import('${entry}');
    const asset = await loadPaperdoll(new URL('../manifest.json', import.meta.url));
    const doll = new Paperdoll(asset);
    const { rig, presets, name } = asset.manifest;
    const canvas = $('canvas'), context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D is unavailable');
    const move = $('#move'), direction = $('#direction'), outfit = $('#outfit'), pause = $('#pause');
    let playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const showPause = () => { pause.textContent = playing ? 'Pause' : 'Play'; };
    pause.onclick = () => { playing = !playing; showPause(); };
    showPause();
    const options = (select, entries) =>
      select.replaceChildren(...entries.map(({ id, name }) => new Option(name ?? id, id)));
    const chooseMove = () => {
      const clip = rig.animations.find(({ id }) => id === move.value);
      const previous = direction.value;
      options(direction, rig.directions.filter(({ id }) => !clip.directions || clip.directions.includes(id)));
      if ([...direction.options].some(({ value }) => value === previous)) direction.value = previous;
      doll.play(clip.id, direction.value);
    };
    options(move, rig.animations);
    options(outfit, presets.length ? presets : [{ id: '', name: 'Base body' }]);
    outfit.disabled = presets.length < 2;
    move.onchange = chooseMove;
    direction.onchange = () => doll.setDirection(direction.value);
    outfit.onchange = () => doll.applyPreset(outfit.value);
    chooseMove();
    status.textContent = name;
    $('fieldset').disabled = false;
    canvas.hidden = false;
    let last, drawn;
    document.addEventListener('visibilitychange', () => { last = undefined; });
    function tick(now) {
      try {
        if (last !== undefined && playing) doll.update(now - last);
        last = now;
        const frame = doll.frame();
        if (frame !== drawn) {
          if (canvas.width !== frame.w) canvas.width = frame.w;
          if (canvas.height !== frame.h) canvas.height = frame.h;
          context.putImageData(new ImageData(frame.data, frame.w, frame.h), 0, 0);
          drawn = frame;
        }
        requestAnimationFrame(tick);
      } catch (error) {
        $('fieldset').disabled = true;
        status.textContent = error.message + ' Reload the example to try again.';
      }
    }
    requestAnimationFrame(tick);
  } catch (error) {
    status.textContent = error.message + ' Serve the complete export over HTTP and reload.';
  }
</script>
</html>
`
		}
	];
}
