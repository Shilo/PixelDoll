import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { runCase } from "../../../app/scripts/bench.ts";
import {
  cellImg,
  compareDraws,
  composeCell,
  equipped,
  over,
  resolveZ,
} from "../../../app/src/lib/compose/compose.ts";
import { splitFgBg } from "../../../app/src/lib/compose/split.ts";
import {
  decodePngBytes,
  encodePngBytes,
} from "../../../app/src/lib/image/pngraw.ts";
import { makeImg, type Img } from "../../../app/src/lib/image/png.ts";
import { flipH } from "../../../app/src/lib/rig/mirror.ts";
import {
  buildItem,
  editGens,
  itemQa,
  neckY,
  padImg,
  planGens,
  itemPlanMinimumTier,
  planItem,
  slotOf,
} from "../../../app/src/lib/items/items.ts";
import { SLOTS } from "../../../app/src/lib/items/slots.ts";
import type {
  DirectionName,
  Item,
  Manifest,
  Project,
  Rig,
} from "../../../app/src/lib/store/manifest.ts";
import { unzip } from "../../../app/src/lib/store/zip.ts";

type Parts = ReturnType<typeof splitFgBg>;
type Role = keyof Parts;
type Gear = "cape" | "armor" | "sword";
type Drawn = { body: Img; cape?: Parts; armor?: Parts; sword?: Parts };
type Row = {
  key: string;
  art: Drawn;
  current: Parts;
  explicit: Parts;
  flat: Img;
  neck?: number;
  labels: number;
};
const fixture = new URL("../../../app/test/fixtures/bench/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, fixture), "utf8");
const cases: Parameters<typeof runCase>[0][] = JSON.parse(read("cases.json"));
const { rig }: { rig: Rig } = JSON.parse(read("bodyA.json"));
const [hair, cape, armor, sword] = await Promise.all(
  ["a-hair", "a-cape", "a-chest", "a-sword96"].map((id) =>
    runCase(cases.find((c) => c.id === id)!),
  ),
);
assert.equal(
  hair.cells.filter((cell) => cell.key.startsWith("rest/")).length,
  3,
);
assert.equal(hair.fails, 0);
assert.deepEqual(hair.misses, []);
console.log("Stored S2 short-hair QA", hair.verdicts);
const gear = ["cape", "armor", "sword"] as const;
const slots = {
  body: slotOf("body"),
  hair: slotOf("hair"),
  cape: slotOf("back"),
  armor: slotOf("torso_outer"),
  sword: slotOf("main_hand"),
};

const blank = (im: Img) => makeImg(im.w, im.h);
const at = (im: Img, p: number) => im.data[p * 4 + 3] !== 0;
const flat = (...images: Img[]) => {
  const dst = blank(images[0]);
  for (const im of images) over(dst, im);
  return dst;
};
const count = (im: Img, predicate: (p: number) => boolean) => {
  let n = 0;
  for (let p = 0; p < im.w * im.h; p++) if (predicate(p)) n++;
  return n;
};
const differs = (a: Img, b: Img) =>
  count(a, (p) =>
    a.data.subarray(p * 4, p * 4 + 4).some((v, j) => v !== b.data[p * 4 + j]),
  );
const flip = (parts: Parts): Parts => ({
  bg: flipH(parts.bg),
  fg: flipH(parts.fg),
});
const copy = (src: Img, dst: Img, p: number) =>
  dst.data.set(src.data.subarray(p * 4, p * 4 + 4), p * 4);

// Bench labels are sparse review judgments on visible pixels. Unlabeled pixels retain today's routing.
// Each entry is [role, x, y, run length] in the extracted 64 px body cell.
const benchLabels: Record<string, [Role, number, number, number][]> = {
  // Keep visible temple/near-strand ends above the added pauldron.
  "walk/south/0": [
    ["fg", 28, 29, 1],
    ["fg", 35, 29, 1],
  ],
  "walk/south/2": [
    ["fg", 28, 28, 1],
    ["fg", 35, 28, 1],
  ],
  "walk/south/7": [
    ["fg", 28, 28, 1],
    ["fg", 35, 28, 1],
  ],
  "slash/east/3": [
    ["fg", 31, 27, 1],
    ["fg", 31, 28, 1],
    ["fg", 30, 29, 1],
  ],
  "slash/east/4": [["fg", 31, 28, 1]],
  "slash/east/5": [
    ["fg", 29, 28, 1],
    ["fg", 27, 30, 1],
  ],
  // Held blade crosses the crown. Moving this edge forward would paint over the blade.
  "slash/south/2": [
    ["bg", 28, 13, 1],
    ["bg", 28, 14, 2],
    ["bg", 28, 15, 3],
  ],
  "slash/east/2": [
    ["bg", 30, 15, 3],
    ["bg", 28, 16, 5],
  ],
  // Rear-view edge can stay above cape bg at the existing hair bg depth.
  "slash/north/2": [["bg", 36, 26, 1]],
};

function benchMask(key: string, layer: Img, current: Parts) {
  const explicit = { bg: flat(current.bg), fg: flat(current.fg) };
  let labels = 0;
  for (const [role, x, y, length] of benchLabels[key] ?? []) {
    for (let p = y * layer.w + x; p < y * layer.w + x + length; p++) {
      assert(
        at(layer, p),
        `Missing source pixel for ${key} at ${p % layer.w},${y}`,
      );
      explicit[role === "bg" ? "fg" : "bg"].data.fill(0, p * 4, p * 4 + 4);
      copy(layer, explicit[role], p);
      labels++;
    }
  }
  return { explicit, labels };
}

const s2: Row[] = [];
const posedHair = hair.cells.filter((c) => !c.key.startsWith("rest/"));
const sideMirrorRig = {
  ...rig,
  directions: [
    ...rig.directions.filter(({ id }) => id !== "west"),
    { id: "west", mirrorOf: "east" },
  ],
} satisfies Rig;
const { item: builtHair, images: builtPixels } = await buildItem({
  spec: {
    id: "hair_probe",
    name: "Hair probe",
    slot: "hair",
    prompt: "",
    key: "green",
    anims: ["walk", "slash"],
    dirs: ["south", "east", "north"],
  },
  rig,
  cells: posedHair,
  route: "green",
  provenance: [],
  qa: itemQa(rig, slots.hair, "green", posedHair, 0).qa,
});
assert.deepEqual(
  builtHair.layers.map(({ id }) => id),
  ["fg", "bg"],
);
for (const c of posedHair) {
  const neck = neckY(rig, c.key);
  const current = splitFgBg(c.layer, c.base, neck);
  const [anim, dir, frame] = c.key.split("/");
  for (const part of builtHair.layers) {
    assert(part.role === "fg" || part.role === "bg");
    const hash = part.cells?.[anim]?.[dir as DirectionName]?.[Number(frame)];
    const stored = hash ? builtPixels.get(hash)! : blank(c.base);
    assert.equal(
      differs(stored, current[part.role]),
      0,
      `buildItem: ${c.key} ${part.role}`,
    );
  }
  const { explicit, labels } = benchMask(c.key, c.layer, current);
  const [capeCell, armorCell, swordCell] = [cape, armor, sword].map((result) =>
    result.cells.find((other) => other.key === c.key)!,
  );
  assert(capeCell && armorCell && swordCell, `Missing bench gear for ${c.key}`);
  const art = {
    body: c.base,
    cape: splitFgBg(capeCell.layer, capeCell.base),
    armor: { bg: blank(c.base), fg: armorCell.layer },
    sword: splitFgBg(swordCell.layer, swordCell.base),
  };
  s2.push({
    key: c.key,
    art,
    current,
    explicit,
    flat: c.layer,
    labels,
    neck,
  });
  if (c.key.includes("/east/")) {
    const key = c.key.replace("/east/", "/west/");
    const body = flipH(art.body);
    const layer = flipH(c.layer);
    const mirrored = splitFgBg(layer, body, neck);
    assert.equal(
      differs(mirrored.fg, flipH(current.fg)) +
        differs(mirrored.bg, flipH(current.bg)),
      0,
      key,
    );
    for (const part of builtHair.layers) {
      const stored = cellImg(
        { manifest: { rig: sideMirrorRig } as Manifest, images: builtPixels },
        part,
        anim,
        "west",
        Number(frame),
      );
      assert.equal(
        differs(stored ?? blank(body), mirrored[part.role]),
        0,
        `runtime mirror: ${key} ${part.role}`,
      );
    }
    s2.push({
      key,
      art: {
        body,
        cape: flip(art.cape),
        armor: flip(art.armor),
        sword: flip(art.sword),
      },
      current: mirrored,
      explicit: flip(explicit),
      flat: layer,
      labels,
      neck,
    });
  }
}

const outline = [82, 37, 27, 255];
const crown = [146, 70, 39, 255];
const tail = [198, 108, 64, 255];

// Facing-local silhouette calibration. Each [side, exit row, front tail, reach]
// is authored against that facing's stored Standing body. Offsets below are head-width units.
const calibration: Record<DirectionName, [number, number, boolean, number]> = {
  south: [-1, 0.13, false, 0.28],
  "south-east": [-1, 0.16, false, 0.31],
  east: [-1, 0.21, false, 0.34],
  "north-east": [-1, 0.25, true, 0.35],
  north: [1, 0.2, true, 0.3],
  "north-west": [1, 0.27, true, 0.37],
  west: [1, 0.22, false, 0.32],
  "south-west": [1, 0.15, false, 0.29],
};

function bounds(im: Img, y: number) {
  const xs = Array.from({ length: im.w }, (_, x) => x).filter((x) =>
    at(im, y * im.w + x),
  );
  return xs.length ? [xs[0], xs.at(-1)!] : undefined;
}

function headShape(standing: Img) {
  const top = Array.from({ length: standing.h }, (_, y) => y).find((y) =>
    bounds(standing, y),
  )!;
  const band = Array.from({ length: 10 }, (_, i) => bounds(standing, top + i)!);
  const left = Math.min(...band.map(([x]) => x));
  const right = Math.max(...band.map(([, x]) => x));
  return { top, band, left, right, width: right - left + 1 };
}

function headOffset(
  standing: Img,
  body: Img,
  head: ReturnType<typeof headShape>,
) {
  const pixels = head.band
    .flatMap(([left, right], y) =>
      Array.from(
        { length: right - left + 1 },
        (_, i) => [left + i, head.top + y] as const,
      ),
    )
    .filter(([x, y]) => at(standing, y * standing.w + x));
  let best = { dx: 0, dy: 0, score: -Infinity };
  for (let dy = -18; dy <= 18; dy++) {
    for (let dx = -18; dx <= 18; dx++) {
      // Exact head colors distinguish a raised hand from the top of the head.
      let score = -(Math.abs(dx) + Math.abs(dy)) / 100;
      for (const [x, y] of pixels) {
        const p = (y * standing.w + x) * 4;
        const sx = x + dx,
          sy = y + dy;
        if (sx < 0 || sx >= body.w || sy < 0 || sy >= body.h) continue;
        const q = (sy * body.w + sx) * 4;
        if (
          body.data[q + 3] &&
          standing.data[p] === body.data[q] &&
          standing.data[p + 1] === body.data[q + 1] &&
          standing.data[p + 2] === body.data[q + 2]
        )
          score++;
      }
      if (score > best.score) best = { dx, dy, score };
    }
  }
  return best;
}

function authored(body: Img, standing: Img, dir: DirectionName, swing: number) {
  const [side, origin, frontTail, reach] = calibration[dir];
  const head = headShape(standing);
  const { dx, dy, score } = headOffset(standing, body, head);
  assert(score > 0, `No head color match in ${dir}`);
  const { width } = head;
  const top = head.top + dy;
  const left = head.left + dx;
  const right = head.right + dx;
  const edgeAt = (y: number) => {
    const edge = head.band[y - top];
    return edge ? [edge[0] + dx, edge[1] + dx] : [left, right];
  };
  const start = top + Math.round(width * origin);
  const neck = top + Math.round(width * 0.76);
  const end = top + Math.round(width * 2.05);
  const authoredBg = blank(body);
  const authoredFg = blank(body);
  const shoulder = blank(body);
  const dab = (im: Img, x: number, y: number, rgba: number[]) => {
    assert(
      x >= 0 && x < im.w && y >= 0 && y < im.h,
      `Authored pixel outside ${dir} cell`,
    );
    im.data.set(rgba, (y * im.w + x) * 4);
  };
  for (let y = top; y < Math.min(start + 2, top + 5); y++) {
    const edge = edgeAt(y);
    for (let x = edge[0]; x <= edge[1]; x++) dab(authoredFg, x, y, crown);
  }
  for (let y = start; y < end; y++) {
    const edge = edgeAt(y);
    const rim = edge[side < 0 ? 0 : 1];
    const span = Math.round(
      width * reach * Math.sin((Math.PI * (y - start + 1)) / (end - start + 2)),
    );
    for (let k = -1; k <= span; k++) {
      const t = (y - start) / (end - start);
      const drift = frontTail ? 0 : Math.round(width * 0.62 * t);
      const x = rim + side * (k + drift) + Math.round(swing * t);
      const lip = k === span && y >= neck && y < neck + 3;
      const toFront = frontTail && y >= neck - 3 && !lip;
      dab(
        toFront ? authoredFg : authoredBg,
        x,
        y,
        k === span ? outline : k % 3 === 0 ? tail : crown,
      );
    }
    // Join the foreground cap to the near strand where the silhouette begins to turn away.
    for (let k = 0; k < 3; k++) {
      if (y >= (frontTail ? end - 4 : neck + 2)) break;
      dab(authoredFg, rim - side * k, y, crown);
    }
  }
  // A second lock drops from the opposite temple and curves in over the
  // chest/back. The broad far mass remains legible beside the torso.
  for (let y = start; y < end - 1; y++) {
    const t = (y - start) / (end - 1 - start);
    const edge = edgeAt(y);
    const temple = edge[side < 0 ? 1 : 0];
    const center =
      temple +
      Math.round(
        -side * width * (0.2 * Math.sin(Math.PI * t) - 0.19 * t) + swing * t,
      );
    const half = Math.max(1, Math.round(width * 0.24 * (1 - t)));
    for (let k = -half; k <= half; k++)
      dab(
        authoredFg,
        center + k,
        y,
        k === -half || k === half ? outline : k === 0 ? tail : crown,
      );
  }
  // Deliberately wide armor silhouette. Its contour is independent of the hair pixels.
  for (let y = neck - 1; y < neck + 7; y++) {
    const flare = Math.round(
      width * (y === neck - 1 ? 0.28 : y === neck + 6 ? 0.26 : 0.47),
    );
    for (let x = left - flare; x <= right + flare; x++)
      dab(
        shoulder,
        x,
        y,
        x === left - flare || x === right + flare || y === neck + 6
          ? [61, 78, 93, 255]
          : [104, 137, 157, 255],
      );
  }
  // Only visible evidence can come out of a flattened provider image. Preserve the complete
  // authored rear silhouette long enough to demonstrate which pixels flattening discards.
  const visibleBg = blank(body);
  const hidden = count(body, (p) => at(body, p) && at(authoredBg, p));
  for (let p = 0; p < body.w * body.h; p++) {
    if (at(authoredBg, p) && !at(body, p) && !at(authoredFg, p))
      copy(authoredBg, visibleBg, p);
  }
  const explicit = { bg: visibleBg, fg: authoredFg };
  const layer = flat(explicit.bg, explicit.fg);
  return {
    layer,
    explicit,
    neck,
    hidden,
    shoulder,
    score,
    lengths: [end - start, end - 1 - start],
    expected: flat(authoredBg, body, authoredFg),
  };
}

const starterPath = new URL(
  "../artifacts/2026-11-02-eight-direction-starter.pixeldoll.zip",
  import.meta.url,
);
const zip = await unzip(new Uint8Array(readFileSync(starterPath)));
const { manifest }: { manifest: Manifest } = JSON.parse(
  new TextDecoder().decode(zip.get("project.json")),
);
const standing = manifest.items.find(
  (item) => item.id === manifest.rig.baseItem,
)!.layers[0].cells!;
const dirs = Object.keys(calibration) as DirectionName[];
assert.equal(manifest.items.length, 1);
assert.equal(manifest.rig.directions.length, 8);
assert(
  manifest.rig.directions.every(
    ({ id, mirrorOf }) => dirs.includes(id) && !mirrorOf,
  ),
);
const bodyClips = ["default", "walk", "slash"] as const;
const turns: Row[] = [];
let hidden = 0;
let minimumHeadMatches = Infinity;
let ambiguity: { key: string; pixels: number; equipDiff: number } | undefined;
const bodyByDir = new Map<DirectionName, Img>();
const decodeCell = async (hash: string) =>
  decodePngBytes(zip.get(`cells/${hash.slice(7)}.png`)!);
for (const dir of dirs)
  bodyByDir.set(dir, await decodeCell(standing.default![dir]![0]!));
assert.equal(new Set(dirs.map((dir) => standing.default![dir]![0])).size, 8);
for (const clip of bodyClips) {
  const bodyCells = manifest.rig.animations.find(
    ({ id }) => id === clip,
  )!.cells;
  for (const dir of dirs) {
    const hashes = standing[clip]![dir]!;
    assert.equal(hashes.length, bodyCells);
    for (const [frame, hash] of hashes.entries()) {
      assert(
        hash,
        `Missing source body pixel data for ${clip}/${dir}/${frame}`,
      );
      const body = await decodeCell(hash);
      const phase =
        clip === "walk"
          ? Math.sin((2 * Math.PI * frame) / bodyCells)
          : clip === "slash"
            ? [0, 1, 3, -3, -2, 0][frame] / 2
            : 0;
      const sample = authored(body, bodyByDir.get(dir)!, dir, 2 * phase);
      minimumHeadMatches = Math.min(
        minimumHeadMatches,
        Math.ceil(sample.score),
      );
      // Both passes show lower hair in the same frame, rather than a cap and
      // one isolated tail. This checks raster presence, not artistic quality.
      if (clip === "default" && dir === "south") {
        const lower = (im: Img) =>
          count(
            im,
            (p) => Math.floor(p / im.w) >= sample.neck + 4 && at(im, p),
          );
        const lowerHair = [
          lower(sample.explicit.bg),
          lower(sample.explicit.fg),
        ];
        assert(
          lowerHair.every((pixels) => pixels > 10),
          lowerHair.join(", "),
        );
        console.log(
          "Standing south: far/near path lengths and visible lower pixels",
          sample.lengths,
          lowerHair,
        );
      }
      assert.equal(differs(flat(body, sample.layer), sample.expected), 0, dir);
      hidden += sample.hidden;
      const art = { body, armor: { bg: blank(body), fg: sample.shoulder } };
      const key = `starter-${clip}/${dir}/${frame}`;
      const current = splitFgBg(sample.layer, body, sample.neck);
      turns.push({
        key,
        art,
        current,
        explicit: sample.explicit,
        flat: sample.layer,
        labels: count(sample.layer, (p) => at(sample.layer, p)),
        neck: sample.neck,
      });

      // A second authoring has identical flattened RGB/alpha and the same body/neck, but wants
      // the first off-body front pixels touching the shoulder to sit behind it.
      const other = {
        bg: flat(sample.explicit.bg),
        fg: flat(sample.explicit.fg),
      };
      const pixels = count(body, (p) => {
        if (at(body, p) || !at(sample.shoulder, p) || !at(other.fg, p))
          return false;
        copy(other.fg, other.bg, p);
        other.fg.data.fill(0, p * 4, p * 4 + 4);
        return true;
      });
      assert.equal(differs(flat(other.bg, body, other.fg), sample.expected), 0);
      const equipDiff = differs(
        flat(other.bg, body, sample.shoulder, other.fg),
        flat(sample.explicit.bg, body, sample.shoulder, sample.explicit.fg),
      );
      if (pixels && clip === "default" && dir === "north-east")
        ambiguity = { key, pixels, equipDiff };
    }
  }
}
assert(ambiguity?.equipDiff);
const independent = (
  [
    ["east", "west"],
    ["north-east", "north-west"],
    ["south-east", "south-west"],
  ] as const
).map(([a, b]) => [b, differs(flipH(bodyByDir.get(a)!), bodyByDir.get(b)!)]);
assert(independent.every(([, n]) => Number(n) > 0));

const order = compareDraws({ slots: SLOTS } as Manifest);
function drawLayers(row: Row, hairParts: Parts, equipment: readonly Gear[]) {
  const { art } = row;
  const [anim, dir, frame] = row.key.split("/");
  const included = ["body", "hair", ...equipment] as const;
  const layers = included.flatMap((id) => {
    const slot = slots[id];
    const current =
      id === "hair" ? hairParts : id === "body" ? { fg: art.body } : art[id];
    return (Object.entries(current ?? {}) as [Role, Img][]).map(
      ([role, image]) => {
        const layer = {
          id: role,
          role,
          z: role === "bg" ? (slot.bgZ ?? slot.z) : slot.z,
        };
        return {
          item: { id, slot: slot.id },
          layer,
          image,
          z: resolveZ(slot, layer, anim, dir as DirectionName, Number(frame)),
        };
      },
    );
  });
  return layers.sort(order);
}

function compose(row: Row, hairParts: Parts, equipment: readonly Gear[]) {
  const { art } = row;
  const pad =
    equipment.includes("sword") && art.sword
      ? (art.sword.fg.w - art.body.w) / 2
      : 0;
  const dst = padImg(blank(art.body), pad);
  for (const { image } of drawLayers(row, hairParts, equipment))
    over(dst, image, (dst.w - image.w) / 2, (dst.h - image.h) / 2);
  return dst;
}

const rows = [...s2, ...turns];
const changed = (row: Row) => differs(row.current.fg, row.explicit.fg);
const visibility = (row: Row, equipment: readonly Gear[]) =>
  differs(
    compose(row, row.current, equipment),
    compose(row, row.explicit, equipment),
  );
const allLoose = (row: Row, role: Role): Parts => {
  const parts = splitFgBg(row.flat, row.art.body);
  if (role === "bg") return parts;
  return { bg: blank(row.flat), fg: flat(parts.bg, parts.fg) };
};
for (const row of rows) {
  const expected = flat(row.art.body, row.flat);
  for (const parts of [row.current, row.explicit]) {
    assert.equal(
      differs(flat(parts.bg, row.art.body, parts.fg), expected),
      0,
      row.key,
    );
    assert.equal(differs(flat(parts.bg, parts.fg), row.flat), 0, row.key);
    assert.equal(
      count(row.flat, (p) => at(parts.bg, p) && at(parts.fg, p)),
      0,
      row.key,
    );
  }
}

if (process.argv.includes("--inspect")) {
  for (const r of s2.filter((r) => !r.key.includes("/west/"))) {
    const picks: string[] = [];
    for (let p = 0; p < r.flat.w * r.flat.h; p++) {
      const { w } = r.flat;
      if (!at(r.flat, p) || at(r.art.body, p)) continue;
      const x = p % w;
      const y = Math.floor(p / w);
      const blade = r.art.sword!;
      const pad = (blade.fg.w - w) / 2;
      const q = (y + pad) * blade.fg.w + x + pad;
      const covers = [
        [at(r.art.cape!.fg, p), "cape-fg"],
        [at(r.art.cape!.bg, p), "cape-bg"],
        [at(r.art.armor!.fg, p), "armor"],
        [at(blade.fg, q), "sword-fg"],
        [at(blade.bg, q), "sword-bg"],
      ]
        .filter(([yes]) => yes)
        .map(([, id]) => id)
        .join("/");
      if (covers)
        picks.push(`${x},${y}:${at(r.current.fg, p) ? "F" : "B"} ${covers}`);
    }
    if (picks.length) console.log(r.key, r.neck?.toFixed(1), picks.join(" | "));
  }
  for (const row of s2.filter(
    (r) => r.key.endsWith("/0") && !r.key.includes("/west/"),
  )) {
    console.log(row.key, "neck", row.neck);
    const { w } = row.flat;
    for (let y = 0; y < w; y++) {
      const line = Array.from({ length: w }, (_, x) => {
        const p = y * w + x;
        if (!at(row.flat, p)) return at(row.art.body, p) ? "+" : " ";
        if (at(row.art.body, p)) return "#";
        const cap = at(row.art.cape!.bg, p) || at(row.art.cape!.fg, p);
        const arm = at(row.art.armor!.fg, p);
        const fg = at(row.current.fg, p);
        const c = arm ? (cap ? "x" : "a") : cap ? "c" : "h";
        return fg ? c.toUpperCase() : c;
      })
        .join("")
        .trimEnd();
      if (/[#acxh]/i.test(line)) console.log(String(y).padStart(2), line);
    }
  }
}

const sum = (items: Row[], measure: (row: Row) => number) =>
  items.reduce((n, row) => n + measure(row), 0);
const summary = (items: Row[]) => ({
  frames: items.length,
  labels: sum(items, (r) => r.labels),
  changed: sum(items, changed),
  changedFrames: items.filter(changed).length,
  cape: sum(items, (r) => visibility(r, ["cape"])),
  armor: sum(items, (r) => visibility(r, ["armor"])),
  sword: sum(items, (r) => visibility(r, ["sword"])),
  all: sum(items, (r) => visibility(r, gear)),
});
console.table({
  walk: summary(s2.filter((r) => r.key.startsWith("walk/"))),
  slash: summary(s2.filter((r) => r.key.startsWith("slash/"))),
  standing: summary(turns.filter((r) => r.key.startsWith("starter-default/"))),
  starterWalk: summary(turns.filter((r) => r.key.startsWith("starter-walk/"))),
  starterSlash: summary(
    turns.filter((r) => r.key.startsWith("starter-slash/")),
  ),
});
console.table(
  turns
    .filter((r) => r.key.startsWith("starter-default/"))
    .map((r) => ({
      key: r.key,
      changed: changed(r),
      shoulder: visibility(r, ["armor"]),
    })),
);
const mixed = turns.find((row) => row.key === "starter-default/north-east/0")!;
const blanket = (["bg", "fg"] as const).map((role) => [
  role,
  differs(
    compose(mixed, allLoose(mixed, role), ["armor"]),
    compose(mixed, mixed.explicit, ["armor"]),
  ),
]);
assert(blanket.every(([, n]) => Number(n) > 0));

// A depth override may move each existing pass independently. It still
// cannot give two off-body pixels in that same pass opposite ranks against
// one opaque shoulder layer.
const shoulderConflicts = (["bg", "fg"] as const).map((role) => ({
  currentPass: role,
  desiredBehind: count(
    mixed.flat,
    (p) =>
      !at(mixed.art.body, p) &&
      at(mixed.art.armor!.fg, p) &&
      at(mixed.current[role], p) &&
      at(mixed.explicit.bg, p),
  ),
  desiredAhead: count(
    mixed.flat,
    (p) =>
      !at(mixed.art.body, p) &&
      at(mixed.art.armor!.fg, p) &&
      at(mixed.current[role], p) &&
      at(mixed.explicit.fg, p),
  ),
}));
assert(
  shoulderConflicts.some(
    ({ desiredBehind, desiredAhead }) => desiredBehind && desiredAhead,
  ),
);
console.log({ shoulderConflicts });

// Exercise the renderer's actual selection and composition once with both passes under one item.
// This is a decoded in-memory research project. The pixel identifiers are local to the probe.
const specimen: Project = {
  manifest: { ...manifest, slots: SLOTS, items: [] },
  images: new Map(),
};
const [turnAnim, turnDir] = mixed.key.split("/") as [string, DirectionName];
function specimenItem(
  id: string,
  role: keyof typeof slots,
  parts: Parts | { fg: Img },
): Item {
  const slot = slots[role];
  return {
    ...builtHair,
    id,
    slot: slot.id,
    baseHash: manifest.rig.baseHash,
    layers: (Object.entries(parts) as [Role, Img][]).map(
      ([pass, image], _, pair) => {
        const key = `sha256:${id}-${pass}` as const;
        specimen.images.set(key, image);
        return {
          id: pair.length === 1 ? "main" : pass,
          role: pass,
          z: pass === "fg" ? slot.z : slot.bgZ!,
          cells: { [turnAnim]: { [turnDir]: [key] } },
        };
      },
    ),
  };
}
const oneHair = specimenItem("hair", "hair", mixed.explicit);
const base = specimenItem(manifest.rig.baseItem, "body", {
  fg: mixed.art.body,
});
const shoulder = specimenItem("shoulder", "armor", { fg: mixed.art.armor!.fg });
specimen.manifest.items = [base, shoulder, oneHair];
const outfit = { [slots.armor.id]: shoulder.id, [slots.hair.id]: oneHair.id };
assert.equal(
  differs(
    composeCell(specimen, outfit, turnAnim, turnDir, 0),
    compose(mixed, mixed.explicit, ["armor"]),
  ),
  0,
);
assert.deepEqual(
  equipped(specimen.manifest, outfit)
    .find((item) => item.id === oneHair.id)
    ?.layers.map((l) => l.role),
  ["bg", "fg"],
);
assert(
  !equipped(specimen.manifest, { [slots.armor.id]: shoulder.id }).some(
    (item) => item.id === oneHair.id,
  ),
);
const backOnly = specimenItem("back_hair", "hair", { fg: mixed.explicit.bg });
const frontOnly = specimenItem("front_hair", "hair", { fg: mixed.explicit.fg });
const sameSlot = { ...specimen.manifest, items: [base, frontOnly, backOnly] };
assert.deepEqual(
  equipped(sameSlot, { hair: frontOnly.id }).map((item) => item.id),
  [base.id, frontOnly.id],
);
const separateSlots = {
  ...sameSlot,
  slots: [...SLOTS, { ...slots.hair, id: "hair_back" }],
  items: [base, frontOnly, { ...backOnly, slot: "hair_back" }],
};
assert.deepEqual(
  equipped(separateSlots, { hair: frontOnly.id, hair_back: backOnly.id }).map(
    (item) => item.id,
  ),
  [base.id, frontOnly.id, backOnly.id],
);
assert.deepEqual(
  equipped(separateSlots, { hair_back: backOnly.id }).map((item) => item.id),
  [base.id, backOnly.id],
);

function assertVisibleOwner(
  row: Row,
  parts: Parts,
  worn: Gear,
  x: number,
  y: number,
  owner: Img,
) {
  const image = compose(row, parts, [worn]);
  const pad = (image.w - row.flat.w) / 2;
  const start = ((y + pad) * image.w + x + pad) * 4;
  const ownerPad = (owner.w - row.flat.w) / 2;
  const ownerStart = ((y + ownerPad) * owner.w + x + ownerPad) * 4;
  const rgba = owner.data.subarray(ownerStart, ownerStart + 4);
  assert.equal(rgba[3], 255, `${row.key} owner is opaque at ${x},${y}`);
  assert.deepEqual(
    image.data.subarray(start, start + 4),
    rgba,
    `${row.key} owner at ${x},${y}`,
  );
}
const armorCheck = s2.find((r) => r.key === "walk/south/0")!;
const capeCheck = s2.find((r) => r.key === "slash/north/2")!;
const swordCheck = s2.find((r) => r.key === "slash/south/2")!;
assertVisibleOwner(
  armorCheck,
  armorCheck.current,
  "armor",
  28,
  29,
  armorCheck.art.armor!.fg,
);
assertVisibleOwner(
  armorCheck,
  armorCheck.explicit,
  "armor",
  28,
  29,
  armorCheck.explicit.fg,
);
assert(at(capeCheck.art.cape!.bg, 26 * capeCheck.flat.w + 36));
assertVisibleOwner(
  capeCheck,
  capeCheck.explicit,
  "cape",
  36,
  26,
  capeCheck.explicit.bg,
);
assertVisibleOwner(
  swordCheck,
  swordCheck.explicit,
  "sword",
  28,
  13,
  swordCheck.art.sword!.bg,
);
assertVisibleOwner(
  swordCheck,
  allLoose(swordCheck, "fg"),
  "sword",
  28,
  13,
  swordCheck.flat,
);
const capeOrSword = (equipment: Gear) =>
  sum(s2, (row) =>
    differs(
      compose(row, row.current, [equipment]),
      compose(row, allLoose(row, "fg"), [equipment]),
    ),
  );
console.log({
  blanket,
  allFrontVsCurrent: { cape: capeOrSword("cape"), sword: capeOrSword("sword") },
});
console.log({
  independent,
  hidden,
  minimumHeadMatches,
  ambiguity,
  benchNecks: s2.filter((r) => r.neck != null).length,
});

for (const [views, size] of [
  [3, 64],
  [8, 64],
  [8, manifest.rig.cell.w],
]) {
  const canvas = { w: size, h: size };
  const calls = planItem(
    { ...rig, cell: canvas },
    {
      method: "skel",
      key: "green",
      slot: "hair",
      anims: ["walk", "slash"],
      dirs: views === 3 ? ["south", "east", "north"] : dirs,
    },
  );
  const dressCalls = calls.filter((call) => call.kind === "dress").length;
  const dress = editGens(canvas) * dressCalls;
  const oneItem = planGens(calls, canvas);
  console.log({
    views,
    size,
    dressCalls,
    dress,
    oneItem,
    explicitFromSameArt: oneItem,
    secondDressOnly: oneItem + dress,
    secondFullItem: oneItem * 2,
  });
}

// The frozen 80 px body has real Walk joints in its five drawn facings.
const { rig: bodyB }: { rig: Rig } = JSON.parse(read("bodyB.json"));
const drawnB = bodyB.directions
  .filter(({ mirrorOf }) => !mirrorOf)
  .map(({ id }) => id);
assert.equal(drawnB.length, 5);
assert.equal(bodyB.animations.length, 1);
assert.equal(bodyB.animations[0].id, "walk");
assert(
  drawnB.every(
    (dir) =>
      bodyB.rest?.[dir]?.keypoints?.length &&
      bodyB.animations[0].sources?.[dir]?.keypoints?.length === 8,
  ),
);
const liveProbeCalls = planItem(bodyB, {
  method: "skel",
  key: "green",
  slot: "hair",
  anims: ["walk"],
  dirs: drawnB,
  clipDirs: { walk: ["south", "north-east"] },
});
assert.deepEqual(
  liveProbeCalls.map(({ kind, cells }) => [kind, cells.length]),
  [
    ["dress", 5],
    ["pose", 8],
    ["pose", 8],
  ],
);
const liveProbeGens = planGens(liveProbeCalls, bodyB.cell);
assert.equal(liveProbeGens, 16);
console.log("bodyB pilot quote", {
  dress: planGens(liveProbeCalls.slice(0, 1), bodyB.cell),
  walkEach: planGens(liveProbeCalls.slice(1, 2), bodyB.cell),
  fullPilot: liveProbeGens,
  minimumTier: itemPlanMinimumTier(liveProbeCalls, bodyB.cell),
});

// Export native pixels and canonical draw order to a static, keyless viewer. Repeat runs write identical files.
const options = {
  all: gear,
  none: [],
  cape: ["cape"],
  armor: ["armor"],
  sword: ["sword"],
} as const;
const tiles = [
  "body-fg",
  "cape-bg",
  "cape-fg",
  "armor-fg",
  "sword-bg",
  "sword-fg",
  "hair-bg",
  "hair-fg",
  "explicit-bg",
  "explicit-fg",
];
const tileSize = Math.max(
  ...rows.map(({ art }) => art.sword?.fg.w ?? art.body.w),
);
const tileColumns = 20;
const atlas = makeImg(
  tileSize * tileColumns,
  Math.ceil((rows.length * tiles.length) / tileColumns) * tileSize,
);
const tileXY = (id: number) =>
  [
    (id % tileColumns) * tileSize,
    Math.floor(id / tileColumns) * tileSize,
  ] as const;
const frames = rows.map((row, i) => {
  const draws = drawLayers(row, row.current, gear).filter(
    ({ item, layer }) => item.id !== "armor" || layer.role === "fg",
  );
  const entries = [
    ...draws.map(
      ({ item, layer, image }) => [`${item.id}-${layer.role}`, image] as const,
    ),
    ["explicit-bg", row.explicit.bg],
    ["explicit-fg", row.explicit.fg],
  ] as const;
  for (const [label, image] of entries) {
    const [x, y] = tileXY(i * tiles.length + tiles.indexOf(label));
    const pad = (tileSize - image.w) / 2;
    over(atlas, image, x + pad, y + pad);
  }
  return {
    key: row.key,
    width: row.art.body.w,
    gearWidth: row.art.sword?.fg.w ?? row.art.body.w,
    draw: draws.map(({ item, layer }) =>
      tiles.indexOf(`${item.id}-${layer.role}`),
    ),
    changed: changed(row),
    deltas: Object.fromEntries(
      Object.entries(options).map(([id, equipment]) => [
        id,
        visibility(row, equipment),
      ]),
    ),
    frontChanged: differs(row.current.fg, row.flat),
    frontDeltas: Object.fromEntries(
      Object.entries(options).map(([id, equipment]) => [
        id,
        differs(
          compose(row, row.current, equipment),
          compose(row, allLoose(row, "fg"), equipment),
        ),
      ]),
    ),
  };
});
const spriteBytes = await encodePngBytes(atlas);
writeFileSync(new URL("sprites.png", import.meta.url), spriteBytes);
const viewerData = JSON.stringify({ tiles, tileSize, tileColumns });
writeFileSync(
  new URL("evidence.js", import.meta.url),
  `// Generated by compare.mts from the stored fixtures and authored masks.\nconst hairEvidence = {\n` +
    `\t...${viewerData},\n\tframes: [\n${frames.map((f) => "\t\t" + JSON.stringify(f)).join(",\n")}\n\t]\n};\n`,
);
console.log(
  `Viewer atlas: ${spriteBytes.length} bytes; ${frames.length} frames.`,
);
