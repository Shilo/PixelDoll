import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { loadFixture } from "../../../app/src/lib/compose/fixture.ts";
import { exportFiles } from "../../../app/src/lib/export/export.ts";
import { makeImg, type Img } from "../../../app/src/lib/image/png.ts";
import { decodePngBytes } from "../../../app/src/lib/image/pngraw.ts";
import { over } from "../../../app/src/lib/runtime/paperdoll.js";
import { sampleTimeline } from "../../../app/src/lib/runtime/timeline.js";
import {
  fitsEditableZip,
  MAX_ZIP_BYTES,
  unzip,
  zip,
} from "../../../app/src/lib/store/zip.ts";
import {
  mountView,
  mountedLayers,
  placeRider,
  TEST_MOUNT,
} from "../../../app/src/studio/experience/mounts.ts";
import "./scene.js";

const {
  pilot,
  clips,
  riders,
  scene,
  paintOrder,
  sample,
  duration,
  resolveRiderMove,
  resolveMountMove,
  linkIssue,
  checkTransitions,
} = globalThis.mountResearch;
type Layer = ReturnType<typeof scene>["back"][number];
const read = (path: string) => readFile(new URL(path, import.meta.url));
const png = async (path: string) => decodePngBytes(await read(pilot + path));
const images = new Map<string, Img>();

async function raster(layer: Layer) {
  let image: Img;
  if (layer.image) {
    if (!images.has(layer.image))
      images.set(layer.image, await png(layer.image));
    image = images.get(layer.image)!;
  } else {
    image = makeImg(128, 128);
    for (const { x, y, width, color } of layer.rows) {
      const rgb = color
        .slice(1)
        .match(/../g)
        .map((value: string) => parseInt(value, 16));
      for (let column = x; column < x + width; column++)
        image.data.set([...rgb, 255], (y * 128 + column) * 4);
    }
  }
  const placed = makeImg(128, 128);
  over(placed, image, layer.x, layer.y);
  return placed;
}

function composite(layers: Img[]) {
  const output = makeImg(128, 128);
  for (const layer of layers) over(output, layer);
  return output;
}

function differs(a: Img, b: Img, offset: number) {
  return [0, 1, 2, 3].some(
    (channel) => a.data[offset + channel] !== b.data[offset + channel],
  );
}

function difference(a: Img, b: Img) {
  let count = 0;
  for (let offset = 0; offset < a.data.length; offset += 4)
    count += Number(differs(a, b, offset));
  return count;
}

function partition(flat: Img, foreground: (offset: number) => boolean) {
  const back = makeImg(flat.w, flat.h);
  const front = makeImg(flat.w, flat.h);
  for (let offset = 0; offset < flat.data.length; offset += 4) {
    const target = foreground(offset) ? front : back;
    target.data.set(flat.data.subarray(offset, offset + 4), offset);
  }
  return { back, front };
}

const east = JSON.parse(
  await read(pilot + "east-measurements.json").then(String),
);
assert.deepEqual(
  clips.trot.frames.map(({ back, seat, ms }) => ({
    image: back,
    seat: [seat.x, seat.y],
    ms,
  })),
  east.track,
);

for (const [name, clip] of Object.entries(clips)) {
  const frames = clip.frames.map(({ ms }, cell) => ({ cell, ms }));
  for (let elapsed = 0; elapsed < duration(clip); elapsed++) {
    assert.equal(
      sample(name, elapsed).index,
      sampleTimeline(frames, elapsed, !clip.next),
    );
  }
  for (const index of clip.frames.keys()) {
    const current = scene(name, index);
    assert.deepEqual(current.ground, { x: 64, y: 112 });
    for (const layer of paintOrder(current, "split")) await raster(layer);
    if (!current.rider) continue;
    const { ground, seat, rider, at } = current;
    const back = composite(await Promise.all(current.back.map(raster)));
    const front = composite(await Promise.all(current.front.map(raster)));
    const riderImage = await png(rider.image);
    const mountFrame = { back, front, ground, seat, ms: current.frame.ms };
    const placement = placeRider(ground, rider.contact, mountFrame);
    assert.deepEqual(placement, { mount: { x: 0, y: 0 }, rider: at });
    assert.deepEqual(
      { x: at.x + rider.contact.x, y: at.y + rider.contact.y },
      seat,
    );
    const actual = makeImg(128, 128);
    for (const { image, x, y } of mountedLayers(
      mountFrame,
      placement,
      riderImage,
    ))
      over(actual, image, x, y);
    assert.equal(
      difference(
        actual,
        composite(await Promise.all(paintOrder(current, "split").map(raster))),
      ),
      0,
    );
  }
}

for (const [from, to] of [
  ["takeoff", "flight"],
  ["landing", "trot"],
]) {
  const transitionEnd = duration(clips[from]);
  const destinationEnd = duration(clips[to]);
  assert.equal(transitionEnd, 360);
  assert.equal(sample(from, transitionEnd - 1).name, from);
  for (let elapsed = 0; elapsed <= destinationEnd; elapsed++) {
    const result = sample(from, transitionEnd + elapsed);
    assert.equal(result.name, to);
    assert.equal(result.index, sample(to, elapsed).index);
  }
  assert.equal(sample(to, destinationEnd).index, 0);
}
for (const next of ["missing", "takeoff", "landing"]) {
  assert.throws(
    () => checkTransitions({ ...clips, takeoff: { ...clips.takeoff, next } }),
    /must target an existing looping clip/,
  );
}
assert.throws(() => sample("missing", 0), /Unknown clip/);
const clipsAvailable = new Set(["ride", "flight-ride", "trot-ride"]);
assert.equal(resolveRiderMove("Grounded", "trot", clipsAvailable), "trot-ride");
assert.equal(resolveRiderMove("Grounded", "walk", clipsAvailable), "ride");
assert.equal(resolveRiderMove("Flying", "dive", clipsAvailable), "flight-ride");
assert.equal(resolveRiderMove("Flying", "dive", new Set(["ride"])), null);
assert.equal(
  resolveRiderMove("Flying", "dive", new Set(["flight-ride", "dive-ride"])),
  "dive-ride",
);
assert.equal(
  resolveMountMove("Grounded", "rider-only-move", new Set(["trot"])),
  "trot",
);
assert.equal(
  resolveMountMove("Flying", "rider-only-move", new Set(["trot"])),
  null,
);
assert.equal(
  resolveMountMove("Flying", "glide", new Set(["flight", "glide"])),
  "glide",
);
const characterIds = new Set(["rider", "mount", "third", "fourth"]);
assert.equal(linkIssue(characterIds, new Map(), "rider", "rider"), "self");
assert.equal(
  linkIssue(characterIds, new Map([["mount", ["rider"]]]), "rider", "mount"),
  "cycle",
);
const links = new Map([
  ["mount", ["third"]],
  ["third", ["rider"]],
]);
assert.equal(linkIssue(characterIds, links, "rider", "mount"), "cycle");
assert.equal(linkIssue(characterIds, links, "fourth", "mount"), null);
assert.equal(linkIssue(characterIds, links, "rider", "other"), "missing");
assert.equal(linkIssue(characterIds, links, "other", "mount"), "missing");

const south = scene("south");
const southFlat = composite(
  await Promise.all(paintOrder(south, "above").map(raster)),
);
const southSplit = composite(
  await Promise.all(paintOrder(south, "split").map(raster)),
);
const southBelow = composite(
  await Promise.all(paintOrder(south, "below").map(raster)),
);
const southMount = composite(
  await Promise.all([...south.back, ...south.front].map(raster)),
);
assert.equal(difference(southMount, await png("south-mount-cell.png")), 0);
const southForeground = await raster(south.front[0]);
const southRider = await raster(south.riderLayers[0]);
const southMasked = partition(
  southMount,
  (offset) => southForeground.data[offset + 3] > 0,
);
const southMaskErrors = {
  unmounted: difference(
    composite([southMasked.back, southMasked.front]),
    southMount,
  ),
  mounted: difference(
    composite([southMasked.back, southRider, southMasked.front]),
    southSplit,
  ),
};
assert.deepEqual(southMaskErrors, { unmounted: 0, mounted: 0 });
const southSample = (53 * 128 + 64) * 4;
assert(differs(southFlat, southSplit, southSample));
assert(!differs(southMount, southSplit, southSample));
const southCounts = [
  difference(southFlat, southSplit),
  difference(southBelow, southSplit),
];
assert(southCounts.every((count) => count > 0));
// On contested pixels, try every horizontal split on the stored, flattened mount.
// Keep the best score in either orientation so the comparison is independent of the threshold.
let southBestRowErrors = southCounts[0];
for (let row = 0; row <= 128; row++) {
  const boundary = row * 128 * 4;
  for (const [first, second] of [
    [southFlat, southBelow],
    [southBelow, southFlat],
  ]) {
    let errors = 0;
    for (let offset = 0; offset < southSplit.data.length; offset += 4)
      errors += Number(
        differs(offset < boundary ? first : second, southSplit, offset),
      );
    southBestRowErrors = Math.min(southBestRowErrors, errors);
  }
}
assert(southBestRowErrors > 0);

const wingCounts = [];
type Votes = Map<string, { front: number; back: number }>;
const registration: Record<"ground" | "seat", Votes> = {
  ground: new Map(),
  seat: new Map(),
};
for (const index of clips.flight.frames.keys()) {
  const flight = scene("flight", index);
  const [far, body, rider, near] = await Promise.all(
    paintOrder(flight, "split").map(raster),
  );
  const authored = composite([far, body, rider, near]);
  const flattened = composite([far, body, near]);
  const above = composite([flattened, rider]);
  const below = composite([rider, flattened]);
  let bottom = -1;
  let nearWins = 0;
  let riderWins = 0;
  for (let offset = 0; offset < authored.data.length; offset += 4) {
    const opaque = (image: Img) => image.data[offset + 3] === 255;
    if (opaque(body)) bottom = Math.floor(offset / (128 * 4));
    if (!opaque(rider)) continue;
    const needsFront =
      opaque(near) &&
      !differs(authored, below, offset) &&
      differs(authored, above, offset);
    const needsBack =
      opaque(far) &&
      body.data[offset + 3] === 0 &&
      near.data[offset + 3] === 0 &&
      !differs(authored, above, offset) &&
      differs(authored, below, offset);
    if (!needsFront && !needsBack) continue;
    nearWins += Number(needsFront);
    riderWins += Number(needsBack);
    const x = (offset / 4) % 128;
    const y = Math.floor(offset / (128 * 4));
    for (const basis of ["ground", "seat"] as const) {
      const votes = registration[basis];
      const anchor = flight[basis]!;
      const key = `${x - anchor.x},${y - anchor.y}`;
      const counts = votes.get(key) ?? { front: 0, back: 0 };
      if (needsFront) counts.front++;
      else counts.back++;
      votes.set(key, counts);
    }
  }
  assert(
    nearWins > 0 && riderWins > 0,
    "each frame needs an independent witness for both wings",
  );
  const groundClearance = flight.ground.y - bottom;
  assert.equal(groundClearance, flight.height);
  // Use authored mounted pixels as an oracle for the best per-cell partition.
  const masked = partition(
    flattened,
    (offset) =>
      differs(authored, above, offset) && !differs(authored, below, offset),
  );
  const unmountedErrors = difference(
    composite([masked.back, masked.front]),
    flattened,
  );
  assert.equal(unmountedErrors, 0);
  const perCellMaskErrors = difference(
    composite([masked.back, rider, masked.front]),
    authored,
  );
  assert.equal(perCellMaskErrors, 0);
  wingCounts.push({
    nearWins,
    riderWins,
    groundClearance,
    flatAbove: difference(authored, above),
    flatBelow: difference(authored, below),
    perCellMaskErrors,
    unmountedErrors,
  });
}
const fixedMaskConflicts = Object.fromEntries(
  Object.entries(registration).map(([basis, votes]) => {
    let conflictPositions = 0;
    let minimumFramePixelErrors = 0;
    for (const { front, back } of votes.values()) {
      if (front && back) conflictPositions++;
      minimumFramePixelErrors += Math.min(front, back);
    }
    assert(conflictPositions > 0, basis + " mask needs conflicting depths");
    return [basis, { conflictPositions, minimumFramePixelErrors }];
  }),
);

const supported = [];
for (const direction of clips.turn.frames.map(({ facing }) => facing)) {
  const fixture = mountView(TEST_MOUNT, direction, 48);
  assert(fixture.ok);
  const { frames } = fixture.view;
  const areas = frames.map(
    ({ front }) =>
      front.data.filter((value, index) => index % 4 === 3 && value).length,
  );
  for (const frame of frames) {
    assert.deepEqual(frame.ground, frames[0].ground);
    assert.deepEqual(
      [frame.back.w, frame.back.h],
      [frame.front.w, frame.front.h],
    );
    const at = placeRider(frame.ground, frame.seat, frame);
    assert.deepEqual(
      mountedLayers(frame, at, "rider")
        .slice(-3)
        .map(({ image }) => image),
      [frame.back, "rider", frame.front],
    );
  }
  supported.push({
    direction,
    frontPixels: [Math.min(...areas), Math.max(...areas)],
  });
}

const placeAtOrigin = async (name: "seated" | "alternate") =>
  raster({
    image: riders[name].image,
    x: 64 - riders[name].contact.x,
    y: 64 - riders[name].contact.y,
  });
const changedPosePixels = difference(
  await placeAtOrigin("seated"),
  await placeAtOrigin("alternate"),
);
assert.notDeepEqual(riders.seated.contact, riders.alternate.contact);
assert(changedPosePixels > 0);

const fixture = await loadFixture((path) =>
  read("../../../app/public/fixtures/s2/" + path),
);
const exported = await exportFiles(fixture, {
  engines: ["phaser"],
  baked: false,
  layout: "folder",
  exportedAt: "2026-11-29T00:00:00Z",
});
assert.deepEqual(exported.errors, []);
assert(exported.bundle && exported.entries.length);
const runtime = exported.bundle.files.map(({ name, data }) => ({
  name: "pixeldoll-phaser/" + name,
  data,
}));
const character = (id: string) =>
  exported.entries.map(({ name, data }) => ({ name: id + "/" + name, data }));
const mapping = {
  rider: "rider",
  mount: "mount",
  states: {
    grounded: { default: "ride", moves: { trot: "trot-ride" } },
    flying: { default: "flight-ride" },
  },
  transitions: { takeoff: "flight", landing: "trot" },
};
const pair = [
  ...character("rider"),
  ...character("mount"),
  ...runtime,
  {
    name: "pair.json",
    data: new TextEncoder().encode(JSON.stringify(mapping)),
  },
];
assert(fitsEditableZip(pair));
const pairZip = await zip(pair, { deflate: true });
assert(pairZip.length < MAX_ZIP_BYTES);
const unpacked = await unzip(pairZip);
assert.equal(unpacked.size, pair.length);
for (const { name, data } of pair)
  assert.equal(Buffer.compare(unpacked.get(name)!, data), 0, name);
const bytes = (entries: { data: Uint8Array }[]) =>
  entries.reduce((sum, { data }) => sum + data.length, 0);
const size = {
  checkedInStarterZip: (
    await read("../artifacts/2026-11-02-eight-direction-starter.pixeldoll.zip")
  ).length,
  checkedInEastEngineZip: (
    await read("../artifacts/2026-11-02-east-axe-engine.zip")
  ).length,
  singlePhaserZip: (
    await zip([...character("rider"), ...runtime], { deflate: true })
  ).length,
  pairedPhaserZip: pairZip.length,
  pairExpanded: bytes(pair),
  runtimeBytes: bytes(runtime),
  runtimeFiles: runtime.length,
  pairFiles: pair.length,
  zipLimit: MAX_ZIP_BYTES,
};

for (const [label, value] of Object.entries({
  southCounts,
  southBestRowErrors,
  southMaskErrors,
  wingCounts,
  fixedMaskConflicts,
  changedPosePixels,
  narrowSaddle: supported,
  size,
}))
  console.log(label, JSON.stringify(value));
