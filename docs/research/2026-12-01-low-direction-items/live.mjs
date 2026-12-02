import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { resolveAgentKey, agentApiBase } from "../../../app/agent-key.ts";
import { makeImg } from "../../../app/src/lib/image/png.ts";
import {
  decodePngBytes,
  encodePngBytes,
} from "../../../app/src/lib/image/pngraw.ts";
import {
  keyAllowed,
  KEY_NAME,
  pickKey,
} from "../../../app/src/lib/image/chroma.ts";
import { flipH, over } from "../../../app/src/lib/runtime/paperdoll.js";
import {
  bandOf,
  extractCell,
  g2Fails,
  inputCell,
  itemPrompt,
  itemQa,
  itemRoute,
  paletteDistance,
  planGens,
  planItem,
} from "../../../app/src/lib/items/items.ts";
import { slotOf } from "../../../app/src/lib/items/slots.ts";
import { jobImages } from "../../../app/src/lib/pixellab/routes.ts";

const root = new URL("../../../", import.meta.url);
const output = path.join(
  os.tmpdir(),
  "pixeldoll-low-direction-items-2026-12-01",
);
const ledgerFile = path.join(output, "ledger.json");
const readPng = async (file) =>
  decodePngBytes(fs.readFileSync(new URL(file, root)));
const writePng = async (name, im) =>
  fs.writeFileSync(path.join(output, name), await encodePngBytes(im));
const b64 = async (im) =>
  Buffer.from(await encodePngBytes(im)).toString("base64");
const crop = (im, x, y, w, h) => {
  const result = makeImg(w, h);
  for (let row = 0; row < h; row++)
    result.data.set(
      im.data.subarray(
        ((y + row) * im.w + x) * 4,
        ((y + row) * im.w + x + w) * 4,
      ),
      row * w * 4,
    );
  return result;
};
const join = (images) => {
  const [{ w, h }] = images;
  const sheet = makeImg(w * images.length, h);
  for (let row = 0; row < h; row++)
    for (const [index, im] of images.entries())
      sheet.data.set(
        im.data.subarray(row * w * 4, (row + 1) * w * 4),
        (row * sheet.w + index * w) * 4,
      );
  return sheet;
};
const blend = (body, layer) => {
  const im = makeImg(body.w, body.h);
  im.data.set(body.data);
  over(im, layer);
  return im;
};

const fixture = await readPng(
  "app/public/fixtures/s2/layers/body/base/main/walk.png",
);
const rider =
  "docs/research/2026-11-25-owl-mount-pilot/rider-rotation/full-turn/";
const compass = [
  "east",
  "west",
  "north",
  "south",
  "north-east",
  "north-west",
  "south-east",
  "south-west",
];
const bodies = {
  adventurer: { east: crop(fixture, 0, 64, 64, 64) },
  rider: Object.fromEntries(
    await Promise.all(
      compass.map(async (dir) => [
        dir,
        await readPng(rider + "live-character-" + dir + ".png"),
      ]),
    ),
  ),
};
assert.notDeepEqual(bodies.rider.west.data, flipH(bodies.rider.east).data);
const items = [
  ["hat", "head", "a red cloth wizard hat with a gold band"],
  [
    "vest",
    "torso_inner",
    "a rust-orange sleeveless quilted vest with gold buttons",
  ],
  [
    "boots",
    "feet",
    "dark brown leather boots with a gold buckle on each ankle",
  ],
  ["cape", "back", "a short cobalt-blue cape with a gold clasp at the neck"],
  [
    "badge",
    "torso_inner",
    "a purple shoulder sash with a gold clasp on the character's right shoulder",
  ],
  [
    "hood",
    "head",
    "a deep green cloth hood with a cream rim, leaving the face visible",
  ],
];
const cases = [];
for (const [index, [item, slot, prompt]] of items.entries()) {
  for (const mode of ["single", "mirror", "independent"]) {
    const body = mode === "independent" ? "rider" : "adventurer";
    cases.push({
      id: `${mode}-${item}`,
      mode,
      item,
      slot,
      prompt,
      body,
      seed: 601101 + index,
    });
  }
}
const tasks = cases
  .filter((c) => c.mode !== "mirror")
  .map((c) => [c, "animation", 10]);
const greenItems = items.filter((item) => pickKey(item[2]) === "green");
for (const mode of ["single", "independent"]) {
  for (const [index, item] of greenItems.entries()) {
    const otherItems = greenItems.filter((candidate) => candidate !== item);
    for (const [variant, group] of [
      [0, [item, otherItems[0]]],
      [1, [item, otherItems.at(-1)]],
      [2, [item, ...otherItems.slice(0, 3)]],
    ]) {
      const c = cases.find((c) => c.mode === mode && c.item === item[0]);
      tasks.push([
        {
          ...c,
          id: `${mode}-group-${index}-${variant}`,
          group,
          seed: c.seed + variant,
        },
        "shared",
        10,
      ]);
    }
  }
}
const pilotCase = cases[0];
const pilotReceipts = [
  [pilotCase, "pixen-east", 1],
  [pilotCase, "flash-east", 5],
];
for (const directions of [4, 8])
  tasks.push([
    {
      ...cases.find((c) => c.id === "independent-hat"),
      id: `control-${directions}-hat`,
      mode: `control-${directions}`,
      dirs: compass.slice(0, directions),
    },
    "animation",
    10,
  ]);
for (const [index, [mode, first, second, alternate]] of [
  ["single", 0, 5, "magenta"],
  ["single", 3, 1, "magenta"],
  ["single", 4, 2, "blue"],
  ["independent", 0, 5, "magenta"],
  ["independent", 4, 2, "blue"],
].entries()) {
  tasks.push([
    {
      ...cases.find((c) => c.mode === mode && c.item === items[first][0]),
      id: `${mode}-colored-${index}`,
      group: [
        [...items[first], "green"],
        [...items[second], alternate],
      ],
    },
    "colored",
    10,
  ]);
}

async function prepare(c, name) {
  if (name === "shared" || name === "colored") {
    const dirs = c.mode === "independent" ? ["east", "west"] : ["east"];
    const labels = c.group.flatMap(([item, slot, prompt, key = "green"]) =>
      dirs.map((dir) => ({
        item,
        slot,
        prompt,
        key,
        dir,
        base: bodies[c.body][dir],
      })),
    );
    assert(labels.every(({ prompt, key }) => keyAllowed(prompt, key)));
    const frames = labels.map((entry) => entry.base);
    const key = "green";
    const image = frames[0];
    const size = { width: image.w, height: image.h };
    const description =
      (name === "colored"
        ? "Edit each numbered frame separately. Keep each mannequin's color intact and out of the equipment. "
        : "Edit each numbered frame separately. Each frame shows a green pixel-art mannequin. Keep the green chroma key out of the equipment. ") +
      "Follow only the instruction for that frame. " +
      labels
        .map(
          ({ prompt, dir, key }, i) =>
            `Frame ${i + 1} (${dir}${name === "colored" ? ", " + KEY_NAME[key] + " mannequin" : ""}): add only ${prompt}.`,
        )
        .join(" ") +
      " Match the design wherever two frames request the same item. Keep the original pose, body, placement and transparent background.";
    const request = itemRoute.edit(
      await Promise.all(
        labels.map((label) => b64(inputCell(label.base, label.key))),
      ),
      description,
      c.seed,
      image,
    );
    return {
      dirs: labels.map((entry) => entry.dir),
      key,
      frames,
      labels,
      request,
      size,
      image,
      cells: labels.map((entry) => `standing/${entry.dir}/0`),
    };
  }
  const dirs =
    c.dirs ?? (c.mode === "independent" ? ["east", "west"] : ["east"]);
  const key = pickKey(c.prompt);
  const frames = dirs.map((dir) => bodies[c.body][dir]);
  const [first] = frames;
  const size = { width: first.w, height: first.h };
  const cells = dirs.map((dir) => "standing/" + dir + "/0");
  // The pilot models are poll-only. They have no submittable request in this harness.
  const request =
    name === "animation"
      ? itemRoute.edit(
          await Promise.all(frames.map((frame) => b64(inputCell(frame, key)))),
          itemPrompt(c.prompt, key, cells),
          c.seed,
          first,
        )
      : undefined;
  return { dirs, key, frames, cells, request, size };
}

const action = process.argv[2] ?? "dry";
if (action === "dry") {
  for (const [c, name] of tasks) {
    const p = await prepare(c, name);
    assert(
      p.dirs.length > 0 &&
        p.frames.every((im) => im.data.some((v, i) => i % 4 === 3 && v)),
    );
    if (name === "animation")
      assert.equal(p.request.body.frames.length, Math.max(2, p.dirs.length));
    else
      assert.equal(
        p.request.body.frames.length,
        c.group.length * (c.mode === "independent" ? 2 : 1),
      );
    assert.equal(p.request.path, "/edit-animation-v2");
  }
  for (const side of [64, 128, 160, 192]) {
    for (const mode of ["single", "mirror", "independent"]) {
      const dirs = mode === "independent" ? ["east", "west"] : ["east"];
      const rig = {
        cell: { w: side, h: side },
        directions:
          mode === "mirror"
            ? [{ id: "east" }, { id: "west", mirrorOf: "east" }]
            : dirs.map((id) => ({ id })),
        animations: [
          { id: "standing", cells: 1 },
          { id: "walk", cells: 8 },
        ],
      };
      const spec = {
        dirs,
        standing: "standing",
        key: "green",
        method: "skel",
        anims: ["standing"],
      };
      const still = planItem(rig, spec);
      assert.equal(still.length, 1);
      assert.equal(still[0].kind, "dress");
      assert.equal(still[0].cells.length, dirs.length);
      const moving = planItem(rig, { ...spec, anims: ["standing", "walk"] });
      assert.equal(moving.length, 1 + dirs.length);
      const planned = planGens(still, rig.cell);
      assert.equal(planned, side <= 128 ? 10 : side <= 170 ? 15 : 25);
      assert.equal(planGens(moving, rig.cell) - planned, dirs.length * 3);
    }
  }
  console.log(
    JSON.stringify({ cases: cases.length, calls: tasks.length, paid: 0 }),
  );
  process.exit(0);
}
if (action === "audit") {
  const { calls } = JSON.parse(fs.readFileSync(ledgerFile, "utf8"));
  const summary = [];
  const controls = new Map();
  const paletteOf = (image) => {
    const colors = new Set();
    for (let p = 0; p < image.data.length; p += 4)
      if (image.data[p + 3])
        colors.add(
          image.data[p] * 65536 + image.data[p + 1] * 256 + image.data[p + 2],
        );
    return [...colors];
  };
  const similarity = (ref, candidate) => {
    let intersection = 0;
    let union = 0;
    for (let p = 0; p < ref.mask.length; p++) {
      if (ref.mask[p] && candidate.mask[p]) intersection++;
      if (ref.mask[p] || candidate.mask[p]) union++;
    }
    const iou = union ? intersection / union : 0;
    const distance = paletteDistance(paletteOf(ref.layer), [candidate.layer]);
    return { iou, distance, score: iou - distance / 255 };
  };
  for (const [c, method] of [...tasks, ...pilotReceipts]) {
    const rec = calls[c.id + "-" + method];
    if (!rec?.status) continue;
    const row = {
      id: rec.id,
      mode: c.mode,
      method,
      status: rec.status,
      usage: rec.usage,
      seconds: rec.elapsedSeconds,
      structural: rec.structural,
      cells: [],
    };
    summary.push(row);
    if (!rec.structural) continue;
    const p = await prepare(c, method);
    const cellGroups = new Map();
    for (const [i, dir] of p.dirs.entries()) {
      const file = path.join(output, rec.id + "-" + i + "-" + dir + ".png");
      if (!fs.existsSync(file)) continue;
      const im = await decodePngBytes(fs.readFileSync(file));
      const { slot, item, key = p.key } = p.labels?.[i] ?? c;
      const base = p.frames[i];
      const out = crop(im, base.w, 0, base.w, base.h);
      const cell = extractCell({
        key: p.cells[i],
        call: 0,
        base,
        out,
        route: key,
        band: bandOf(slot, undefined, base.h),
      });
      if (!cellGroups.has(item)) cellGroups.set(item, { slot, key, cells: [] });
      cellGroups.get(item).cells.push(cell);
      if (method === "animation" && !c.mode.startsWith("control"))
        controls.set(`${c.mode}/${dir}/${item}`, cell);
      const cellRow = {
        item,
        dir,
        index: i,
        area: cell.area,
        shifted: cell.shifted,
        g2: g2Fails(cell),
      };
      row.cells.push(cellRow);
      if (["shared", "colored"].includes(method) && cell.area > 0) {
        const matches = items
          .map(([controlItem]) => {
            const reference = controls.get(`${c.mode}/${dir}/${controlItem}`);
            return reference?.area
              ? { item: controlItem, ...similarity(reference, cell) }
              : undefined;
          })
          .filter(Boolean)
          .sort((a, b) => b.score - a.score);
        const target = matches.find((match) => match.item === item);
        if (target && matches[0]) {
          cellRow.nearestControl = matches[0].item;
          cellRow.targetIoU = +target.iou.toFixed(3);
          cellRow.nearestMargin = +(
            matches[0].score -
            (matches[0] === target ? (matches[1]?.score ?? 0) : target.score)
          ).toFixed(3);
        }
      }
    }
    const rig = {
      cell: { w: p.size.width, h: p.size.height },
      animations: [{ id: "standing", cells: 1 }],
      directions: [...new Set(p.dirs)].map((id) => ({ id })),
    };
    row.items = [...cellGroups].map(([item, { slot, key, cells }]) => {
      const quality = itemQa(rig, slotOf(slot), key, cells, 0);
      return {
        item,
        qa: quality.qa.status,
        flags: [...quality.failCalls.values()].flat(),
        warnings: quality.warnings,
      };
    });
  }
  console.log(JSON.stringify(summary));
  process.exit(0);
}
assert.equal(action, "matrix");
fs.mkdirSync(output, { recursive: true });
const ledger = fs.existsSync(ledgerFile)
  ? JSON.parse(fs.readFileSync(ledgerFile, "utf8"))
  : { calls: {} };
const persist = () => {
  fs.writeFileSync(ledgerFile + ".next", JSON.stringify(ledger, null, 2));
  fs.renameSync(ledgerFile + ".next", ledgerFile);
};
const commonGit = execFileSync("git", ["rev-parse", "--git-common-dir"], {
  encoding: "utf8",
}).trim();
const env = fs.readFileSync(
  fs.existsSync(".env") ? ".env" : path.resolve(commonGit, "../.env"),
  "utf8",
);
const token = resolveAgentKey(env, process.env);
assert(
  token && !agentApiBase(env),
  "The campaign needs the public PixelLab agent account",
);
const api = async (endpoint, body) => {
  const response = await fetch("https://api.pixellab.ai/v2" + endpoint, {
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30000),
    redirect: "error",
  });
  return { http: response.status, data: await response.json() };
};
const balance = async () => {
  const r = await api("/balance");
  assert.equal(r.http, 200);
  assert.equal(r.data.subscription.status, "active");
  return {
    generations: r.data.subscription.generations,
    usd: r.data.credits.usd,
  };
};
ledger.start ??= await balance();
persist();
console.log(
  JSON.stringify({
    output,
    startingGenerations: ledger.start.generations,
    action,
  }),
);

async function finish(rec, c, p) {
  for (let poll = 0; poll < 160; poll++) {
    const result = await api("/background-jobs/" + encodeURIComponent(rec.job));
    if (result.http === 429 || result.http >= 500) {
      await delay(10000);
      continue;
    }
    assert.equal(result.http, 200, "Job status request failed");
    const j = result.data;
    if (!["completed", "failed", "canceled", "cancelled"].includes(j.status)) {
      await delay(6000);
      continue;
    }
    rec.status = j.status;
    rec.usage = j.usage ?? j.last_response?.usage ?? null;
    rec.code = j.last_response?.code;
    rec.elapsedSeconds = Math.round((Date.now() - rec.started) / 1000);
    persist();
    const images = jobImages(j.last_response);
    rec.outputs = images.length;
    if (j.status !== "completed") return;
    const decoded = [];
    for (const [i, iref] of images.entries()) {
      let im;
      if (iref.rgba)
        im = {
          w: iref.rgba.w,
          h: iref.rgba.h,
          data: new Uint8ClampedArray(Buffer.from(iref.rgba.b64, "base64")),
        };
      else if (iref.b64)
        im = await decodePngBytes(Buffer.from(iref.b64, "base64"));
      else {
        const response = await fetch(iref.url, {
          signal: AbortSignal.timeout(30000),
        });
        assert(response.ok, "Image download failed");
        im = await decodePngBytes(new Uint8Array(await response.arrayBuffer()));
      }
      await writePng(rec.id + "-raw-" + i + ".png", im);
      decoded.push(im);
    }
    const expected = p.request?.body.frames.length ?? 1;
    rec.metrics = [];
    rec.structural =
      decoded.length === expected &&
      decoded.every((im) => im.w === p.size.width && im.h === p.size.height);
    if (!rec.structural) return;
    for (const [i, dir] of p.dirs.entries()) {
      const base = p.frames[i];
      const out = decoded[i];
      const { slot, item, key = p.key } = p.labels?.[i] ?? c;
      const cell = extractCell({
        key: p.cells[i],
        call: 0,
        base,
        out,
        route: key,
        band: bandOf(slot, undefined, base.h),
      });
      const {
        area,
        outBand,
        shifted,
        offset,
        stray,
        keyKept,
        keyChecked,
        keyOutside,
      } = cell;
      rec.metrics.push({
        dir,
        item,
        area,
        outBand,
        shifted,
        offset,
        stray,
        keyKept,
        keyChecked,
        keyOutside,
      });
      const composite = blend(base, cell.layer);
      await writePng(
        rec.id + "-" + i + "-" + dir + ".png",
        join([base, out, cell.layer, composite]),
      );
      if (c.mode === "single")
        await writePng(rec.id + "-" + i + "-local-west.png", flipH(composite));
    }
    return;
  }
  throw new Error(
    "Job polling limit reached; resume only with its recorded job ID.",
  );
}

async function run(c, method, ceiling) {
  const id = c.id + "-" + method;
  const p = await prepare(c, method);
  let rec = ledger.calls[id];
  if (rec?.status) return;
  if (!rec) {
    assert.equal(
      p.request?.path,
      "/edit-animation-v2",
      "Only the equipment edit endpoint may submit",
    );
    rec = ledger.calls[id] = {
      id,
      case: c.id,
      method,
      endpoint: p.request.path,
      ceiling,
      started: Date.now(),
    };
    persist();
    const r = await api(p.request.path, p.request.body);
    rec.http = r.http;
    rec.job = r.data.background_job_id;
    rec.code = r.data.code;
    persist();
  }
  assert(
    rec.job,
    `Unresolved submission ${id} (HTTP ${rec.http ?? "unknown"}); duplicate POST blocked`,
  );
  try {
    await finish(rec, c, p);
  } catch (e) {
    if (!rec.status) throw e;
    rec.evidenceError = e.code ?? e.name;
  } finally {
    persist();
  }
  console.log(JSON.stringify(rec));
}

const pending = [
  ...tasks,
  ...pilotReceipts.filter(([c, name]) => ledger.calls[c.id + "-" + name]),
].filter(([c, name]) => !ledger.calls[c.id + "-" + name]?.status);
for (let i = 0; i < pending.length; i += 8) {
  const batch = pending.slice(i, i + 8);
  const before = await balance();
  const reserved = Object.values(ledger.calls).reduce(
    (sum, r) => sum + r.ceiling,
    0,
  );
  const newMaximum = batch.reduce(
    (sum, [c, name, cap]) => sum + (ledger.calls[c.id + "-" + name] ? 0 : cap),
    0,
  );
  if (reserved + newMaximum > 500 || before.generations < newMaximum) break;
  const settled = await Promise.allSettled(
    batch.map(([c, name, cap]) => run(c, name, cap)),
  );
  for (const result of settled)
    if (result.status === "rejected") throw result.reason;
  ledger.end = await balance();
  persist();
}
console.log(
  JSON.stringify({
    output,
    end: ledger.end,
    calls: Object.keys(ledger.calls).length,
  }),
);
