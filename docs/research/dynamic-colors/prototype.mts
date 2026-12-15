import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { stripTypeScriptTypes } from "node:module";
import { loadFixture } from "../../../app/src/lib/compose/fixture.ts";
import {
  deriveMaterials,
  recolor,
  storeVariants,
  variantOf,
} from "../../../app/src/lib/dress/dress.ts";
import { toHex, variantRamp } from "../../../app/src/lib/dress/palette.ts";
import { exportZip } from "../../../app/src/lib/export/export.ts";
import {
  exportManifest,
  coreFiles,
} from "../../../app/src/lib/export/generic.ts";
import { actionSheets } from "../../../app/src/lib/export/sheets.ts";
import { materializeStow } from "../../../app/src/lib/compose/stow.ts";
import { withTuckVariants } from "../../../app/src/lib/compose/compose.ts";
import {
  advancePlayback,
  buildPresentation,
  renderPresentation,
  resolveLive,
  resolvePreview,
} from "../../../app/src/studio/experience/presentation.ts";
import type {
  Project,
  Manifest,
  Preset,
} from "../../../app/src/lib/store/manifest.ts";
import type { Img } from "../../../app/src/lib/image/png.ts";

const root = resolve(process.argv[2] ?? "");
assert(process.argv[2], "Pass a dedicated scratch output directory");
const source = (path: string) =>
  new URL(`../../../app/${path}`, import.meta.url);
const A = "#2dbd91",
  B = "#d44b92";
const p = await loadFixture(async (path) =>
  readFile(source(`public/fixtures/s2/${path}`)),
);
deriveMaterials(p);
const m = p.manifest;
const material = (owner: string) => {
  const result = m.materials.find((entry) => entry.owner === owner);
  assert(result, owner);
  return result;
};
const skin =
  m.materials.find(
    (entry) => entry.owner === "base" && /skin/i.test(entry.label),
  ) ?? material("base");
const hair = material("hair_brown"),
  vest = material("vest_leather"),
  sword = material("sword_steel");
const cape = material("cape_red");
skin.defaultVariant = "#a57553";
hair.defaultVariant = "#795146";
cape.linkTo = skin.id;
const weapon = m.items.find((item) => item.id === sword.owner)!;
// Existing sword pixels, reused as an authored stowed layer to exercise ownership and source selection.
weapon.stow = {
  target: "back",
  layer: { ...structuredClone(weapon.layers[0]), id: "stow", z: 0 },
  provenance: [],
};
const outfit = m.presets[0];
outfit.variants[vest.id] = "#607d93";
// The demo has no rig measurements. Reuse one pose in a controlled seam fixture.
const lowerClip = "palette-walk",
  upperClip = "palette-action";
for (const [id, loop] of [
  [lowerClip, true],
  [upperClip, false],
] as const) {
  m.rig.animations.push({ id, loop, cells: 1, frames: [{ cell: 0, ms: 100 }] });
  for (const item of m.items)
    for (const layer of [
      ...item.layers,
      ...(item.stow ? [item.stow.layer] : []),
    ])
      layer.cells![id] = { south: [layer.cells!.walk?.south?.[0] ?? null] };
}
m.rig.anchors = {
  ...m.rig.anchors,
  hip: {
    [lowerClip]: { south: [[32, 46]] },
    [upperClip]: { south: [[32, 46]] },
  },
};
const config = { waist: 0, walk: [lowerClip], attacks: [upperClip] };
const before = performance.now();
const result = await exportZip(p, {
  engines: ["javascript", "godot", "phaser", "phaser-ae", "gdevelop", "unity"],
  baked: true,
  actionLayering: config,
});
assert.deepEqual(result.errors, []);
const exportMs = performance.now() - before;
async function put(path: string, data: Uint8Array | string) {
  const file = join(root, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, data);
}
for (const entry of result.entries) await put(entry.name, entry.data);
const runtime = await import(
  pathToFileURL(join(root, "javascript/paperdoll.mjs")).href
);
const manifest: Manifest = JSON.parse(
  await readFile(join(root, "manifest.json"), "utf8"),
);
const cloneManifest = () => structuredClone(manifest);
const sheets = new Map<string, Img>();
for (const item of manifest.items)
  for (const layer of item.layers)
    for (const path of [
      ...Object.values(layer.sourceSheets ?? layer.sheets ?? {}),
      ...Object.values(layer.actionSheets?.lower ?? {}),
      ...Object.values(layer.actionSheets?.upper ?? {}),
    ])
      if (!sheets.has(path))
        sheets.set(
          path,
          await runtime.decodePngBytes(await readFile(join(root, path))),
        );
const exportedBody = manifest.items.find((item) => item.id === m.rig.baseItem)!
  .layers[0];
const defaultBody = await runtime.decodePngBytes(
  await readFile(join(root, exportedBody.sheets!.walk)),
);
assert.notDeepEqual(
  defaultBody.data,
  sheets.get(exportedBody.sourceSheets!.walk)!.data,
);
assert(
  !manifest.items.find((item) => item.id === vest.owner)!.layers[0]
    .sourceSheets,
);

const sourceDigest = () => {
  const digest = createHash("sha256");
  for (const [path, image] of sheets) digest.update(path).update(image.data);
  return digest.digest("hex");
};
const originalDigest = sourceDigest();

// A one-color-per-material adapter for unmodified shipped JavaScript. Stored in memory only.
function attach(manifest: Manifest, values: Preset["variants"]) {
  for (const mat of manifest.materials)
    for (const pick of [A, B]) delete mat.variants[pick];
  storeVariants(manifest, values);
}
assert(
  !JSON.stringify(manifest).includes(A) &&
    !JSON.stringify(manifest).includes(B),
);
const phases: Array<{
  label: string;
  cell: number;
  studioMatch: boolean;
  ms: number;
}> = [];
const gameManifest = cloneManifest();
const game = new runtime.Paperdoll(
  { manifest: gameManifest, sheets },
  outfit.id,
);
const resolveWalk = (availability: ReturnType<typeof buildPresentation>) =>
  resolveLive(availability, {
    velocity: { x: 0, y: -1 },
    defaultDirection: "south",
  });
const initialWalk = resolveWalk(buildPresentation(p));
let clock = advancePlayback(
  initialWalk,
  advancePlayback(initialWalk, null, 0),
  250,
);
function studio(
  project: Project,
  items: Preset["items"],
  variants: Preset["variants"],
  cell: number,
  stowed = false,
) {
  const availability = buildPresentation(recolor(project, variants));
  const pose = resolveWalk(availability);
  assert.equal(pose.kind, "animation");
  assert.equal(pose.direction, "south");
  return renderPresentation(
    availability,
    items,
    pose,
    cell,
    undefined,
    undefined,
    stowed,
  ).image;
}
function compare(
  label: string,
  items: Preset["items"],
  variants: Preset["variants"],
  stowed = false,
  activeGame = game,
) {
  const now = performance.now();
  const frame = activeGame.frame();
  const authored = studio(p, items, variants, activeGame.cell, stowed);
  assert(authored);
  assert.deepEqual([frame.w, frame.h], [authored.w, authored.h], label);
  const equal = Buffer.from(frame.data).equals(Buffer.from(authored.data));
  phases.push({
    label,
    cell: activeGame.cell,
    studioMatch: equal,
    ms: performance.now() - now,
  });
  assert(equal, label);
  clock = advancePlayback(
    resolveWalk(buildPresentation(recolor(p, variants))),
    clock,
    0,
  );
  assert.equal(clock.cell, activeGame.cell, label);
  return frame.data.slice();
}
game.play("walk", "south");
game.update(250);
const picks = { ...outfit.variants, [hair.id]: A, [skin.id]: B };
const dye = { ...picks, [vest.id]: A, [sword.id]: A };
game.setVariants(dye);
const unresolved = game.frame().data.slice();
const step = (label: string, values: Preset["variants"], stowed = false) => {
  attach(gameManifest, values);
  game.setVariants(values);
  assert.equal(game.cell, 2, label);
  return compare(label, outfit.items, values, stowed);
};
const first = step(
  "A / linked cape / baked hair and skin defaults / original vest and sword / tuck",
  dye,
);
assert.notDeepEqual(unresolved, first);
assert(game.layers().some((draw) => draw.item.startsWith("hair_brown~")));
const second = step("B", { ...dye, [hair.id]: B, [vest.id]: B, [sword.id]: B });
assert.notDeepEqual(first, second);
assert.deepEqual(first, step("A again", dye));
const defaults = step("default", { ...dye, [hair.id]: null, [skin.id]: null });
const original = step("source", { ...dye, [hair.id]: "", [skin.id]: "" });
assert.notDeepEqual(defaults, original);
game.setStowed(true);
const stowedFirst = step("stowed A", dye, true);
assert(
  game
    .layers()
    .some((draw) => draw.item.endsWith("@stowed") && draw.colors.size),
);
assert.notDeepEqual(
  stowedFirst,
  step("stowed B", { ...dye, [sword.id]: B }, true),
);
assert.deepEqual(stowedFirst, step("stowed A again", dye, true));
game.setStowed(false);
const baseOnly = m.presets[1];
const retained = { [skin.id]: B, [hair.id]: A };
const exportedItems = (preset: Preset) =>
  manifest.presets.find(({ id }) => id === preset.id)!.items;
attach(gameManifest, retained);
game.applyPreset({ items: exportedItems(baseOnly), variants: retained });
assert.equal(game.cell, 2);
compare("change outfit while retaining skin", baseOnly.items, retained);
attach(gameManifest, dye);
game.applyPreset({ items: exportedItems(outfit), variants: dye });
assert.equal(game.cell, 2);
assert.deepEqual(first, compare("re-equip dyed gear", outfit.items, dye));
for (const delta of [49, 1]) {
  game.update(delta);
  clock = advancePlayback(initialWalk, clock, delta);
  assert.equal(game.cell, clock.cell);
}
assert.equal(game.cell, 3);

game.setActionLayering(true);
const actionDir = "south";
game.play(lowerClip, actionDir);
assert(
  game.canLayerAction(upperClip, actionDir),
  "Expected an allowed layered pair",
);
game.update(50);
assert.equal(game.playAction(upperClip, actionDir), "layered");
const action = (pick: string) => {
  const variants = { ...dye, [skin.id]: pick };
  attach(gameManifest, variants);
  game.setVariants(variants);
  assert(
    game
      .layers()
      .some(
        (draw) =>
          draw.item === "base" &&
          /upper|lower/.test(draw.sheet) &&
          draw.colors.size,
      ),
  );
  assert.equal(game.cell, 0);
  assert(game.actionPlaying);
  const frame = game.frame();
  const available = buildPresentation(recolor(p, variants));
  const upper = resolvePreview(available, {
    clip: upperClip,
    direction: actionDir,
  });
  const lower = resolvePreview(available, {
    clip: lowerClip,
    direction: actionDir,
  });
  const studioAction = renderPresentation(
    available,
    outfit.items,
    upper,
    0,
    undefined,
    { pose: lower, cell: 0, waist: 0 },
  );
  assert(studioAction.attackLayered);
  assert.deepEqual(frame.data, studioAction.image!.data);
  return frame.data.slice();
};
const actionA = action(A);
assert.notDeepEqual(actionA, action(B));
assert.deepEqual(actionA, action(A));
game.update(99);
assert(game.actionPlaying);
game.update(1);
assert(!game.actionPlaying);
assert.equal(sourceDigest(), originalDigest);

// Prepare an in-memory runtime asset on an edit revision, with authored source grids and no PNG or ZIP.
const edited = { manifest: structuredClone(m), images: new Map(p.images) };
const bodyLayer = edited.manifest.items.find(
  (item) => item.id === m.rig.baseItem,
)!.layers[0];
const current = bodyLayer.cells!.walk!.south![2]!;
const replacement = bodyLayer.cells!.walk!.south![3]!;
assert.notEqual(current, replacement);
bodyLayer.cells!.walk!.south![2] = replacement;
const makeLiveAsset = async (project: Project) => {
  const ready = await withTuckVariants(await materializeStow(project));
  const { manifest } = exportManifest(ready, {
    engines: ["javascript"],
    baked: false,
  });
  const fragments = actionSheets(ready, manifest, config);
  const raw = [...coreFiles(ready, manifest), ...fragments];
  return {
    manifest,
    sheets: new Map(
      raw.flatMap(({ name, data }) =>
        typeof data === "object" && "w" in data ? [[name, data]] : [],
      ),
    ),
  };
};
const prepareStart = performance.now();
const liveAsset = await makeLiveAsset(p);
const projectToAssetMs = performance.now() - prepareStart;
const live = new runtime.Paperdoll(liveAsset, outfit.id);
live.play("walk", "south");
live.update(250);
attach(liveAsset.manifest, dye);
live.setVariants(dye);
assert.deepEqual(live.frame().data, first);
// This edit touches only the current walk body cell; it does not touch the demo's tuck masks or the seam fixture.
const patchStart = performance.now();
const layer = liveAsset.manifest.items.find(
  (item) => item.id === m.rig.baseItem,
)!.layers[0];
const path = layer.sourceSheets!.walk;
const grid = liveAsset.sheets.get(path)!;
const newCell = edited.images.get(replacement)!;
const sx = 2 * newCell.w;
const nextGrid = { ...grid, data: grid.data.slice() };
for (let y = 0; y < newCell.h; y++)
  nextGrid.data.set(
    newCell.data.subarray(y * newCell.w * 4, (y + 1) * newCell.w * 4),
    (y * grid.w + sx) * 4,
  );
liveAsset.sheets.set(path, nextGrid);
live.setVariants(dye); // Invalidate the controller's cached frame without touching its clock.
const patchedFrame = live.frame();
const patchMs = performance.now() - patchStart;
assert.equal(live.cell, 2);
assert.notDeepEqual(first, live.frame().data);
assert.deepEqual(patchedFrame.data, studio(edited, outfit.items, dye, 2)!.data);
const selection = Object.fromEntries(
  gameManifest.materials.map((mat) => [
    mat.id,
    variantOf(gameManifest, dye, mat.id),
  ]),
);
assert.equal(selection[cape.id], selection[skin.id]);

const report = {
  exportMs,
  projectToAssetMs,
  patchMs,
  phases,
  actionDir,
  selection,
  fixture: {
    skin: skin.id,
    hair: hair.id,
    vest: vest.id,
    sword: sword.id,
    cape: cape.id,
  },
};
await put("parity.json", JSON.stringify(report, null, 2));
await put(
  "native-picks.json",
  JSON.stringify({
    material: vest.id,
    picks: [
      A,
      B,
      ...Array.from({ length: 512 }, (_, i) =>
        toHex((0x137ab1 + i * 7919) & 0xffffff),
      ),
    ].map((pick) => ({ pick, ramp: variantRamp(vest.ramp, pick) })),
  }),
);
console.log(JSON.stringify(report, null, 2));
if (process.argv.includes("--serve")) {
  const palette = stripTypeScriptTypes(
    await readFile(source("src/lib/dress/palette.ts"), "utf8"),
  );
  await put("dress/palette.js", palette);
  await put(
    "runtime/colors.js",
    await readFile(source("src/lib/runtime/colors.js")),
  );
  await put(
    "bench.html",
    await readFile(new URL("bench.html", import.meta.url)),
  );
  await put("bench.mjs", await readFile(new URL("bench.mjs", import.meta.url)));
  const mime: Record<string, string> = {
    html: "text/html",
    mjs: "text/javascript",
    js: "text/javascript",
    json: "application/json",
    png: "image/png",
  };
  createServer(async (request, response) => {
    const name =
      new URL(request.url!, "http://localhost").pathname.slice(1) ||
      "bench.html";
    const path = resolve(root, decodeURIComponent(name));
    if (!path.startsWith(root + sep)) return void response.writeHead(404).end();
    try {
      const bytes = await readFile(path);
      response.writeHead(200, {
        "Content-Type":
          mime[name.split(".").at(-1)!] ?? "application/octet-stream",
      });
      response.end(bytes);
    } catch {
      response.writeHead(404).end();
    }
  }).listen(5429, "127.0.0.1", () => console.log("http://127.0.0.1:5429/"));
}
