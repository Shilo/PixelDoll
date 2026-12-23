import type { OutFile } from './generic.ts';
import { javascriptRuntime } from './javascript.ts';
import { generatedHeader } from '../repository.ts';

const pixiVersion = '8.24.0';
const entryFile = 'pixi-paperdoll.mjs';
const adapter =
	generatedHeader +
	`import { Paperdoll } from './paperdoll.mjs';
export { loadPaperdoll } from './paperdoll.mjs';

export function createPixiPaperdoll(PIXI, asset, preset) {
  const doll = new Paperdoll(asset, preset);
  const sprite = new PIXI.Sprite({ roundPixels: true });
  let previous;
  let pixels;
  let texture;

  function sync() {
    if (sprite.destroyed) throw new Error('PixelDoll: this PixiJS actor has been destroyed');
    const frame = doll.frame();
    if (frame === previous) return;
    const { w, h, x, y, data } = frame;
    const resized = w !== previous?.w || h !== previous?.h;
    if (resized) pixels = new Uint8Array(data.length);
    // The canonical compositor uses straight RGBA. Premultiply after the palette and layering work
    // so WebGL and WebGPU receive the same bytes and blend them the same way.
    for (let offset = 0; offset < data.length; offset += 4) {
      const alpha = data[offset + 3];
      pixels[offset] = Math.round(data[offset] * alpha / 255);
      pixels[offset + 1] = Math.round(data[offset + 1] * alpha / 255);
      pixels[offset + 2] = Math.round(data[offset + 2] * alpha / 255);
      pixels[offset + 3] = alpha;
    }
    if (resized) {
      const source = new PIXI.BufferImageSource({
        resource: pixels, width: w, height: h, format: 'rgba8unorm',
        alphaMode: 'premultiplied-alpha', scaleMode: 'nearest'
      });
      const oldTexture = texture;
      texture = new PIXI.Texture({ source });
      sprite.texture = texture;
      oldTexture?.destroy(true);
    } else texture.source.update();
    sprite.pivot.set(x, y);
    previous = frame;
  }

  return {
    doll, sprite, sync,
    update(deltaMs) {
      doll.update(deltaMs);
      sync();
    },
    destroy() {
      if (!sprite.destroyed) sprite.destroy();
      if (texture && !texture.destroyed) texture.destroy(true);
      texture = pixels = previous = undefined;
    }
  };
}
`;

const declarations = `import type { BufferImageSource, Sprite, Texture } from 'pixi.js';
import type { Outfit, Paperdoll, PaperdollAssets } from './paperdoll.mjs';
export { loadPaperdoll } from './paperdoll.mjs';

export interface PixiPaperdoll {
  readonly doll: Paperdoll;
  readonly sprite: Sprite;
  sync(): void;
  update(deltaMs: number): void;
  destroy(): void;
}

export function createPixiPaperdoll(
  pixi: { BufferImageSource: typeof BufferImageSource; Sprite: typeof Sprite; Texture: typeof Texture },
  assets: PaperdollAssets,
  preset?: Outfit
): PixiPaperdoll;
`;

export const pixiRuntime = {
	// A change to the reused JavaScript runtime also changes this bundle's bytes.
	revision: 2,
	files: [
		{ name: entryFile, data: adapter },
		{ name: 'pixi-paperdoll.d.mts', data: declarations },
		...javascriptRuntime.files
	]
};

export function pixiFiles(folder: boolean): OutFile[] {
	const entry = folder ? `../../pixeldoll-pixi/${entryFile}` : `./${entryFile}`;
	return [
		...(folder ? [] : pixiRuntime.files.map((file) => ({ ...file, name: `pixi/${file.name}` }))),
		{
			name: 'pixi/README.txt',
			data: `PixelDoll for PixiJS v8

Serve the character over HTTP and open pixi/example.html. The demo imports PixiJS ${pixiVersion}.
Serve .mjs files as JavaScript.
In your game, use your own PixiJS v8 installation and keep manifest.json and its sheets together.
${
	folder
		? `The runtime is at ../pixeldoll-pixi/${entryFile}, relative to this character folder.
When copying this character, copy pixeldoll-pixi too and keep both folders together.`
		: ''
}

From a module next to example.html:

    import * as PIXI from 'pixi.js';
    import { createPixiPaperdoll, loadPaperdoll } from '${entry}';
    const asset = await loadPaperdoll(new URL('../manifest.json', import.meta.url));
    const actor = createPixiPaperdoll(PIXI, asset);
    const clip = asset.manifest.rig.animations[0];
    actor.doll.play(clip.id, clip.directions?.[0] ?? asset.manifest.rig.directions[0].id);
    actor.sprite.position.set(feetX, feetY);
    actor.sync();
    app.stage.addChild(actor.sprite);
    const tick = ({ deltaMS }) => actor.update(deltaMS);
    app.ticker.add(tick);
    // When removing this actor:
    app.ticker.remove(tick);
    actor.destroy();

Share one loaded asset across actors. Use actor.doll to equip, apply presets, select colors, and
play actions, just like the accompanying JavaScript Paperdoll. Enable moving-attack layering with
actor.doll.setActionLayering(true) if the sheets include the extra layers. Call actor.sync() to
apply changes immediately, or let the next update apply them. Each actor composes one exact frame
and uploads it only when the frame changes. Keep sprite and parent transforms pixel-aligned.
`
		},
		{
			name: 'pixi/example.html',
			data: `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>PixelDoll in PixiJS</title>
<style>
  body { margin: 1rem; font-family: system-ui, sans-serif; }
  canvas { display: block; max-width: 100%; height: auto; image-rendering: pixelated; }
</style>
<main><h1>PixelDoll in PixiJS</h1><p role="status">Loading character…</p></main>
<script type="module">
  const status = document.querySelector('[role=status]');
  try {
    const [PIXI, { createPixiPaperdoll, loadPaperdoll }] = await Promise.all([
      import('https://cdn.jsdelivr.net/npm/pixi.js@${pixiVersion}/dist/pixi.min.mjs'),
      import('${entry}')
    ]);
    const asset = await loadPaperdoll(new URL('../manifest.json', location.href));
    const app = new PIXI.Application();
    await app.init({ width: 384, height: 384, antialias: false, background: 0x242424 });
    const actor = createPixiPaperdoll(PIXI, asset);
    const rig = asset.manifest.rig;
    const move = rig.animations.find(({ id }) => id === 'walk') ?? rig.animations[0];
    actor.doll.play(move.id, move.directions?.[0] ?? rig.directions[0].id);
    const { w, h, x, y } = actor.doll.frame();
    const scale = Math.max(1, Math.floor(352 / Math.max(w, h)));
    actor.sprite.scale.set(scale);
    actor.sprite.position.set(
      Math.round((384 - w * scale) / 2 + x * scale),
      Math.round((384 - h * scale) / 2 + y * scale)
    );
    actor.sync();
    app.stage.addChild(actor.sprite);
    app.ticker.add(({ deltaMS }) => actor.update(deltaMS));
    document.querySelector('main').append(app.canvas);
    status.textContent = asset.manifest.name;
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : String(error);
  }
</script>
`
		}
	];
}
