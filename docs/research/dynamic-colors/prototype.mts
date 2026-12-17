import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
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
import {
  decodePngBytes,
  encodePngBytes,
} from "../../../app/src/lib/image/pngraw.ts";

const output = process.argv[2];
assert(
  output && !output.startsWith("--"),
  "Pass a dedicated scratch output directory first",
);
const root = resolve(output);
// Refuse to overwrite a folder this prototype did not create.
const marker = ".pixeldoll-dynamic-colors";
await mkdir(root, { recursive: true });
const existing = await readdir(root);
assert(
  !existing.length || existing.includes(marker),
  `${root} is not empty. Pass a new or previously used prototype directory`,
);
await writeFile(join(root, marker), "");
// Only files written by this run may be served.
const written = new Set<string>();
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
  written.add(path);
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
// Expected ramps as literals, so a bug in the shared resolver or linkTo cannot change both sides of a comparison.
// Cross-checked once with a separate OKLab implementation. Order follows each source ramp, dark to light.
type Choice = "A" | "B" | "default";
const EXPECTED: Record<string, Partial<Record<Choice, string>>> = {
  [skin.id]: {
    B: "530132 560e36 831253 900e5b a20e67 ab196e b10870 b31372 bd227b d31987 db2a8f dc3191 e83b9a ef4aa2 f95bac f970b4 fe79b9 fe82bd fc94c3 fba1c9 fdb0d1 fbc6dc fee2ed",
    default:
      "3a210d 3e2614 633b1c 6d401d 784b29 834f28 84522c 86542f 925a2f 9e653a a66d42 a86f45 b2774d b98057 c38c64 c79674 d09b76 d69f78 dca884 e1af8d e9ba9a eecab2 f7e0d1",
  },
  [cape.id]: {
    B: "844c65 825066 9c4670 9b4971 b23979 b7477f e2499a e6489c f858ab fd58ae f99cc6 faa8cc",
    default:
      "6b5749 6b594c 7b5c46 7b5d49 895f41 8e674b af7a55 b27c55 c6885b cf8853 f2a46c fea96a",
  },
  [hair.id]: {
    A: "42a07f 21ab83 2ed09f 3ad7a6",
    B: "ab4879 bf3f82 ec54a3 fc50ab",
    default: "5d4038 69443a 8b5e52 956355",
  },
  [vest.id]: {
    A: "21916e 239874 28a881 2bc294 31c99a 59dfb1 4eefbb",
    B: "9d336a ac2c72 ba407f da4d96 ea469e f96db2 fa86bc",
  },
  [sword.id]: {
    A: "008160 1f8e6c 03ac81 4ad2a5 67ebbc 70f4c5",
    B: "90165c a5186a c23982 ea60a6 fe7fbc fa93c2",
  },
};
type Expected = Record<string, Choice | "source">;
type Frame = Img & { x: number; y: number };

// Composites fixture cells with the literal ramps and compares every pixel, then reports visible pixels per material.
// It reuses only the runtime's draw order and placement, never its colors or source-sheet choice.
function checkRegions(label: string, frame: Frame, expected: Expected) {
  const pixels = new Uint8ClampedArray(frame.data.length);
  const regions = Array<string>(frame.w * frame.h).fill("none");
  for (const draw of game.layers()) {
    const [owner] = draw.item.split(/[~@]/);
    const item = m.items.find(({ id }) => id === owner)!;
    const layer = draw.item.endsWith("@stowed")
      ? item.stow!.layer
      : item.layers.find(({ id }) => id === draw.layer)!;
    const hash = layer.cells!.walk!.south![game.cell];
    const cell = hash ? p.images.get(hash) : undefined;
    const sheet = sheets.get(draw.sheet)!;
    assert(!draw.flipX, label);
    if (cell) assert.deepEqual([cell.w, cell.h], [draw.w, draw.h], label);
    const swaps = new Map<number, [number, string]>();
    for (const mat of m.materials.filter((entry) => entry.owner === owner)) {
      const choice = expected[mat.id] ?? "source";
      const target =
        choice === "source"
          ? mat.ramp.map((hex) => hex.slice(1))
          : EXPECTED[mat.id][choice]!.split(" ");
      assert.equal(target.length, mat.ramp.length, mat.id);
      mat.ramp.forEach((hex, i) =>
        swaps.set(parseInt(hex.slice(1), 16), [
          parseInt(target[i], 16),
          mat.id,
        ]),
      );
    }
    for (let y = 0; y < draw.h; y++)
      for (let x = 0; x < draw.w; x++) {
        const from = (y * draw.w + x) * 4;
        // The exported sheet supplies only coverage, since tuck variants hide part of the hair.
        const alpha =
          sheet.data[((draw.sy + y) * sheet.w + draw.sx + x) * 4 + 3];
        if (!alpha) continue;
        assert(
          cell,
          `${label}: ${draw.item} draws a cell the fixture leaves empty`,
        );
        assert.equal(alpha, 255, label);
        assert.equal(cell.data[from + 3], 255, label);
        const color =
          (cell.data[from] << 16) |
          (cell.data[from + 1] << 8) |
          cell.data[from + 2];
        const [target, region] = swaps.get(color) ?? [color, owner];
        const at = (frame.y + draw.y + y) * frame.w + frame.x + draw.x + x;
        pixels.set(
          [target >> 16, target >> 8, target, 255].map((v) => v & 255),
          at * 4,
        );
        regions[at] = region;
      }
  }
  const visible: Record<string, number> = {};
  regions.forEach((region, i) => {
    visible[region] = (visible[region] ?? 0) + 1;
    for (let c = 0; c < 4; c++)
      assert.equal(
        frame.data[i * 4 + c],
        pixels[i * 4 + c],
        `${label}: ${region} at pixel ${i}, channel ${c}`,
      );
  });
  for (const id of Object.keys(expected))
    assert(visible[id], `${label}: ${id} is not visible`);
  return Object.fromEntries(
    Object.keys(expected).map((id) => [id, visible[id]]),
  );
}
const phases: Array<{
  label: string;
  cell: number;
  studioMatch: boolean;
  expectedPixels: Record<string, number>;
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
  expected: Expected,
  stowed = false,
) {
  const now = performance.now();
  const frame = game.frame();
  const authored = studio(p, items, variants, game.cell, stowed);
  assert(authored);
  assert.deepEqual([frame.w, frame.h], [authored.w, authored.h], label);
  const equal = Buffer.from(frame.data).equals(Buffer.from(authored.data));
  const ms = performance.now() - now;
  phases.push({
    label,
    cell: game.cell,
    studioMatch: equal,
    expectedPixels: checkRegions(label, frame, expected),
    ms,
  });
  assert(equal, label);
  clock = advancePlayback(
    resolveWalk(buildPresentation(recolor(p, variants))),
    clock,
    0,
  );
  assert.equal(clock.cell, game.cell, label);
  return frame.data.slice();
}
game.play("walk", "south");
game.update(250);
const picks = { ...outfit.variants, [hair.id]: A, [skin.id]: B };
const dye = { ...picks, [vest.id]: A, [sword.id]: A };
game.setVariants(dye);
const unresolved = game.frame().data.slice();
// The helmet hides every hair pixel in this pose, so hair is checked by the steps without one.
const asDyed: Expected = {
  [skin.id]: "B",
  [cape.id]: "B",
  [vest.id]: "A",
  [sword.id]: "A",
};
const step = (
  label: string,
  values: Preset["variants"],
  expected: Expected,
  stowed = false,
) => {
  attach(gameManifest, values);
  game.setVariants(values);
  assert.equal(game.cell, 2, label);
  return compare(label, outfit.items, values, expected, stowed);
};
const first = step(
  "A / linked cape / baked hair and skin defaults / original vest and sword / tuck",
  dye,
  asDyed,
);
assert.notDeepEqual(unresolved, first);
assert(game.layers().some((draw) => draw.item.startsWith("hair_brown~")));
const second = step(
  "B",
  { ...dye, [hair.id]: B, [vest.id]: B, [sword.id]: B },
  { ...asDyed, [vest.id]: "B", [sword.id]: "B" },
);
assert.notDeepEqual(first, second);
assert.deepEqual(first, step("A again", dye, asDyed));
const reset = (choice: "default" | "source") => ({
  ...asDyed,
  [skin.id]: choice,
  [cape.id]: choice,
});
const defaults = step(
  "default",
  { ...dye, [hair.id]: null, [skin.id]: null },
  reset("default"),
);
const original = step(
  "source",
  { ...dye, [hair.id]: "", [skin.id]: "" },
  reset("source"),
);
assert.notDeepEqual(defaults, original);
for (const [name, value, choice] of [
  ["A", A, "A"],
  ["B", B, "B"],
  ["default", null, "default"],
  ["source", "", "source"],
] as const) {
  const values = { ...dye, [hair.id]: value };
  attach(gameManifest, values);
  game.setVariants(values);
  game.equip("head", null);
  compare(`no helmet, hair ${name}`, { ...outfit.items, head: null }, values, {
    ...asDyed,
    [hair.id]: choice,
  });
  game.equip("head", outfit.items.head);
}
game.setStowed(true);
const stowedFirst = step("stowed A", dye, asDyed, true);
assert(
  game
    .layers()
    .some((draw) => draw.item.endsWith("@stowed") && draw.colors.size),
);
assert.notDeepEqual(
  stowedFirst,
  step(
    "stowed B",
    { ...dye, [sword.id]: B },
    { ...asDyed, [sword.id]: "B" },
    true,
  ),
);
assert.deepEqual(stowedFirst, step("stowed A again", dye, asDyed, true));
game.setStowed(false);
const baseOnly = m.presets[1];
const retained = { [skin.id]: B, [hair.id]: A };
const exportedItems = (preset: Preset) =>
  manifest.presets.find(({ id }) => id === preset.id)!.items;
attach(gameManifest, retained);
game.applyPreset({ items: exportedItems(baseOnly), variants: retained });
assert.equal(game.cell, 2);
compare("change outfit while retaining skin", baseOnly.items, retained, {
  [skin.id]: "B",
});
attach(gameManifest, dye);
game.applyPreset({ items: exportedItems(outfit), variants: dye });
assert.equal(game.cell, 2);
assert.deepEqual(
  first,
  compare("re-equip dyed gear", outfit.items, dye, asDyed),
);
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

// README picture. It differs from the parity fixture: no helmet (it hides the hair), the cape unlinked from skin,
// and every unpicked material at its source color instead of the authored defaults.
const pictureManifest = cloneManifest();
for (const mat of pictureManifest.materials) delete mat.linkTo;
const unpicked = { [hair.id]: "", [skin.id]: "", [vest.id]: "" };
const looks: Preset["variants"][] = [
  {},
  { [hair.id]: A },
  { [hair.id]: B },
  { [hair.id]: A, [vest.id]: "#3f6fd8" },
  { [hair.id]: "#e8e8f0", [vest.id]: "#7a2f9e", [skin.id]: "#6fae5c" },
];
const cells: Img[] = looks.map((look) => {
  const variants = { ...unpicked, ...look };
  storeVariants(pictureManifest, variants);
  const doll = new runtime.Paperdoll(
    { manifest: pictureManifest, sheets },
    outfit.id,
  );
  doll.equip("head", null);
  doll.setVariants(variants);
  doll.play("walk", "south");
  doll.update(250);
  return doll.frame();
});
const zoom = 6,
  [{ w: cellW, h: cellH }] = cells;
const picture: Img = {
  w: cellW * zoom * cells.length,
  h: cellH * zoom,
  data: new Uint8ClampedArray(cellW * cellH * zoom ** 2 * cells.length * 4),
};
for (let y = 0; y < picture.h; y++)
  for (let x = 0; x < picture.w; x++) {
    const column = Math.floor(x / zoom);
    const { data } = cells[Math.floor(column / cellW)];
    const from = (Math.floor(y / zoom) * cellW + (column % cellW)) * 4;
    picture.data.set(
      data[from + 3] ? data.subarray(from, from + 4) : [34, 36, 44, 255],
      (y * picture.w + x) * 4,
    );
  }
await put("recolored-export.png", await encodePngBytes(picture));
const committed = await decodePngBytes(
  await readFile(new URL("recolored-export.png", import.meta.url)),
);
assert(
  committed.w === picture.w &&
    committed.h === picture.h &&
    Buffer.from(committed.data).equals(Buffer.from(picture.data)),
  "recolored-export.png no longer matches its recipe",
);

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
    try {
      const { pathname } = new URL(request.url!, "http://localhost");
      const name = decodeURIComponent(pathname.slice(1)) || "bench.html";
      if (!written.has(name)) return void response.writeHead(404).end();
      const bytes = await readFile(join(root, name));
      response.writeHead(200, {
        "Content-Type":
          mime[name.split(".").at(-1)!] ?? "application/octet-stream",
      });
      response.end(bytes);
    } catch (error) {
      // A malformed URL is the client's fault. Anything else is a failed read.
      const status =
        error instanceof URIError || error instanceof TypeError ? 400 : 500;
      response.writeHead(status).end();
    }
  }).listen(5429, "127.0.0.1", () => console.log("http://127.0.0.1:5429/"));
}
