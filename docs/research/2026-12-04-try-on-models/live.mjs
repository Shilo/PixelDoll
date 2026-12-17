// Several Try on looks from one request: Inpaint V3 (control), Pro Flash edit and Pro Edit Animation.
// node --experimental-transform-types docs/research/2026-12-04-try-on-models/live.mjs dry
// node --experimental-transform-types docs/research/2026-12-04-try-on-models/live.mjs run <case>   (paid, agent account)
// node --experimental-transform-types docs/research/2026-12-04-try-on-models/live.mjs audit
// A case is sent at most once: the ledger records it before submission, and a submission without a job ID is never resent.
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
import { KEY_NAME, pickKey } from "../../../app/src/lib/image/chroma.ts";
import { over } from "../../../app/src/lib/runtime/paperdoll.js";
import {
  bandOf,
  cutGridCell,
  extractCell,
  heldPhrase,
  markHand,
  inputCell,
  itemQa,
  packGrid,
  padImg,
  padOf,
  registerTryOnFrame,
} from "../../../app/src/lib/items/items.ts";
import { heldLookMask } from "../../../app/src/lib/items/variations.ts";
import { slotOf } from "../../../app/src/lib/items/slots.ts";
import { jobImages } from "../../../app/src/lib/pixellab/routes.ts";

const root = new URL("../../../", import.meta.url);
const output = path.join(os.tmpdir(), "pixeldoll-try-on-models-2026-12-04");
const ledgerFile = path.join(output, "ledger.json");
fs.mkdirSync(output, { recursive: true });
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

const walk = await readPng(
  "app/public/fixtures/s2/layers/body/base/main/walk.png",
);
const bodies = {
  adventurer: crop(walk, 0, 64, 64, 64), // 64 px, east, first walk frame
  rider: await readPng(
    "docs/research/2026-11-25-owl-mount-pilot/rider-rotation/full-turn/live-character-east.png",
  ), // 80 px, east
};

// Four distinct constructions, the same in every case, so identity can be scored per cell.
const HATS = [
  "a tall red pointed wizard hat with a gold band",
  "a short brown leather cap with a blue feather",
  "a round steel helmet with a nose guard",
  "a green floppy beret with a white pom-pom",
  "a black wide-brim pirate tricorn hat",
  "a purple turban with a yellow gem",
  "a straw sun hat with a red ribbon",
  "a white chef's toque",
  "a golden crown with three points",
  "a blue knit beanie with a yellow stripe",
  "a horned viking helmet",
  "a black top hat with a grey band",
  "an orange hood with a leather trim",
  "a silver circlet with a blue jewel",
  "a fur trapper hat with ear flaps",
  "a red bandana tied at the back",
];
const SWORDS = [
  "a straight steel longsword with a gold crossguard",
  "a curved bronze scimitar with a red grip",
];

/** Per-cell instruction for one sheet, row-major. */
const cellLines = (designs, cols) =>
  designs
    .map(
      (design, i) =>
        `Row ${Math.floor(i / cols) + 1}, column ${(i % cols) + 1}: ${design}.`,
    )
    .join(" ");

function gridPrompt(kind, designs, cols, rows, color, fit) {
  return (
    `This ${cols}-column, ${rows}-row sprite grid repeats the same ${color} pixel art mannequin. ` +
    `Draw only ${kind} in each masked cell, a different design per cell: ${cellLines(designs, cols)} ` +
    `${fit} Keep all artwork within its own cell. Preserve the mannequin color, pose, scale, unmasked pixels and transparent background. Do not use ${color} for the equipment.`
  );
}

const HEAD_FIT =
  "Center the design on the existing head and align any face opening to the face.";

/** The app's wrist dot on the fixture's front hand (east walk frame 0, measured at cell px 35, 48). */
const markFront = (plain, pad, slot, body) =>
  markHand(
    plain,
    [{ label: "RIGHT ARM", x: 35 / body.w, y: 48 / body.h }],
    slot,
    body,
    pad,
  );

function sheet({ body, designs, cols, slot }) {
  const key = pickKey(designs.join(" "));
  const s = slotOf(slot);
  const pad = s.class === "held" ? padOf(s, "skel", body) : 0;
  const plain = padImg(inputCell(body, key), pad);
  const marked =
    s.class === "held" ? markFront(plain, pad, s, body) : undefined;
  const cell = marked ?? plain;
  const mask = marked
    ? heldLookMask(plain, marked)
    : new Uint8Array(plain.w * plain.h).fill(1);
  const rows = Math.ceil(designs.length / cols);
  const grid = packGrid(
    Array.from({ length: cols * rows }, () => cell),
    Array.from({ length: cols * rows }, (_, i) =>
      i < designs.length ? mask : null,
    ),
    cols,
  );
  return { key, pad, plain, cell, grid, rows, slot: s };
}

// Production-style: one item request, varied per look by item-neutral design directions.
const VARIETY = [
  "clean construction with minimal detail",
  "practical construction with functional details",
  "clearly defined seams and trim",
  "a distinct accent",
  "classic construction with understated texture",
  "distinct finishing details",
  "a bold silhouette",
  "a slim, streamlined shape",
  "layered construction",
  "ornate decoration",
  "a rugged, worn look",
  "small metal fittings",
  "asymmetric detailing",
  "rounded, soft shapes",
  "angular, sharp shapes",
  "a simple pattern",
];
const generic = (item, n) => VARIETY.slice(0, n).map((v) => `${item}, ${v}`);

const CASES = {
  "inpaint-v3-generic-hat-3x3": {
    endpoint: "/inpaint-v3",
    body: "adventurer",
    slot: "head",
    designs: generic("a leather hat", 9),
    cols: 3,
    estimate: 10,
  },
  "ea-generic-sword-4-strong": {
    endpoint: "/edit-animation-v2",
    body: "adventurer",
    slot: "main_hand",
    designs: generic("a sword", 4),
    cols: 1,
    estimate: 10,
    strong: true,
  },
  "ea-generic-hat-6": {
    endpoint: "/edit-animation-v2",
    body: "adventurer",
    slot: "head",
    designs: generic("a leather hat", 6),
    cols: 1,
    estimate: 10,
  },
  "flash-generic-hat-3x3": {
    endpoint: "/edit-image-pro-flash",
    body: "adventurer",
    slot: "head",
    designs: generic("a leather hat", 9),
    cols: 3,
    estimate: 6,
  },
  "flash-generic-sword-2x2": {
    endpoint: "/edit-image-pro-flash",
    body: "adventurer",
    slot: "main_hand",
    designs: generic("a sword", 4),
    cols: 2,
    estimate: 6,
  },
  "ea-generic-sword-4": {
    endpoint: "/edit-animation-v2",
    body: "adventurer",
    slot: "main_hand",
    designs: generic("a sword", 4),
    cols: 1,
    estimate: 10,
  },
  // Second round: controls and capacity on the 80 px rider, held routes, capacity, a repeat seed.
  "inpaint-v3-hat-3x3-80": {
    endpoint: "/inpaint-v3",
    body: "rider",
    slot: "head",
    designs: HATS.slice(0, 9),
    cols: 3,
    estimate: 10,
  },
  "flash-edit-hat-3x3-80": {
    endpoint: "/edit-image-pro-flash",
    body: "rider",
    slot: "head",
    designs: HATS.slice(0, 9),
    cols: 3,
    estimate: 9,
  },
  "edit-animation-hat-9-80": {
    endpoint: "/edit-animation-v2",
    body: "rider",
    slot: "head",
    designs: HATS.slice(0, 9),
    cols: 1,
    estimate: 10,
  },
  "flash-edit-hat-4x4": {
    endpoint: "/edit-image-pro-flash",
    body: "adventurer",
    slot: "head",
    designs: HATS.slice(0, 16),
    cols: 4,
    estimate: 9,
  },
  "flash-edit-hat-2x2-80": {
    endpoint: "/edit-image-pro-flash",
    body: "rider",
    slot: "head",
    designs: HATS.slice(0, 4),
    cols: 2,
    estimate: 6,
  },
  "flash-edit-sword-2x1": {
    endpoint: "/edit-image-pro-flash",
    body: "adventurer",
    slot: "main_hand",
    designs: SWORDS,
    cols: 2,
    estimate: 6,
  },
  "inpaint-v3-sword-2x1": {
    endpoint: "/inpaint-v3",
    body: "adventurer",
    slot: "main_hand",
    designs: SWORDS,
    cols: 2,
    estimate: 10,
  },
  "edit-animation-sword-2": {
    endpoint: "/edit-animation-v2",
    body: "adventurer",
    slot: "main_hand",
    designs: SWORDS,
    cols: 1,
    estimate: 10,
  },
  "flash-edit-hat-2x2-seed2": {
    endpoint: "/edit-image-pro-flash",
    body: "adventurer",
    slot: "head",
    designs: HATS.slice(4, 8),
    cols: 2,
    estimate: 6,
    seed: 120402,
  },
  // Control: the shipping multi-look route.
  "inpaint-v3-hat-2x2": {
    endpoint: "/inpaint-v3",
    body: "adventurer",
    slot: "head",
    designs: HATS.slice(0, 4),
    cols: 2,
    estimate: 10,
  },
  "flash-edit-hat-2x2": {
    endpoint: "/edit-image-pro-flash",
    body: "adventurer",
    slot: "head",
    designs: HATS.slice(0, 4),
    cols: 2,
    estimate: 6,
  },
  "edit-animation-hat-4": {
    endpoint: "/edit-animation-v2",
    body: "adventurer",
    slot: "head",
    designs: HATS.slice(0, 4),
    cols: 1,
    estimate: 10,
  },
};

async function prepare(id) {
  const c = CASES[id];
  const body = bodies[c.body];
  const s = sheet({ ...c, body });
  const color = KEY_NAME[s.key];
  const kind =
    s.slot.class === "held"
      ? heldPhrase("one sword", s.slot)
      : id.includes("generic")
        ? "a leather hat"
        : "a hat";
  const fit = s.slot.class === "held" ? "" : HEAD_FIT;
  const seed = c.seed ?? 120401;
  const { w, h } = s.grid.image;
  let request;
  if (c.endpoint === "/edit-animation-v2") {
    const frame = await b64(s.cell);
    request = {
      description:
        `Edit each numbered frame separately. Each frame shows the same ${color} pixel art mannequin. ` +
        c.designs
          .map(
            (d, i) =>
              `Frame ${i + 1}: add only ${s.slot.class === "held" ? heldPhrase(d, s.slot) : d}.`,
          )
          .join(" ") +
        (c.strong
          ? " These are separate design options, not an animation: make every frame clearly different in shape, proportions, colors within the request and details."
          : " Every frame gets a different design.") +
        ` ${fit} Keep the mannequin color, pose, scale, outline and transparent background unchanged. Do not use ${color} for the equipment.`,
      frames: c.designs.map(() => ({
        image: { type: "base64", base64: frame, format: "png" },
        size: { width: s.cell.w, height: s.cell.h },
      })),
      image_size: { width: s.cell.w, height: s.cell.h },
      no_background: true,
      seed,
    };
  } else {
    const description = gridPrompt(kind, c.designs, c.cols, s.rows, color, fit);
    const image = {
      type: "base64",
      base64: await b64(s.grid.image),
      format: "png",
    };
    const mask = {
      type: "base64",
      base64: await b64(s.grid.mask),
      format: "png",
    };
    if (c.endpoint === "/inpaint-v3")
      request = {
        description,
        inpainting_image: { image, size: { width: w, height: h } },
        mask_image: { image: mask, size: { width: w, height: h } },
        no_background: true,
        crop_to_mask: false,
        seed,
      };
    else
      request = {
        image,
        method: "text",
        description:
          description.replace("in each masked cell", "in each cell") +
          " Leave every mannequin pixel unchanged.",
        no_background: true,
        seed,
      };
  }
  return { c, s, request, size: { w, h } };
}

const action = process.argv[2] ?? "dry";
if (action === "dry") {
  for (const id of Object.keys(CASES)) {
    const p = await prepare(id);
    await writePng(`${id}-input.png`, p.s.grid.image);
    await writePng(`${id}-mask.png`, p.s.grid.mask);
    console.log(
      id,
      p.c.endpoint,
      `${p.size.w}x${p.size.h}`,
      "est",
      p.c.estimate,
      "prompt",
      (p.request.description ?? "").length,
    );
  }
  console.log(output);
  process.exit(0);
}

const ledger = fs.existsSync(ledgerFile)
  ? JSON.parse(fs.readFileSync(ledgerFile, "utf8"))
  : { calls: {} };
const persist = () => {
  fs.writeFileSync(ledgerFile + ".next", JSON.stringify(ledger, null, 2));
  fs.renameSync(ledgerFile + ".next", ledgerFile);
};

async function score(id, rec) {
  const p = await prepare(id);
  const { c, s } = p;
  const files = rec.outputs ?? [];
  const decoded = await Promise.all(
    files.map(async (f) =>
      decodePngBytes(fs.readFileSync(path.join(output, f))),
    ),
  );
  const cells =
    c.endpoint === "/edit-animation-v2"
      ? decoded
      : decoded[0] && decoded[0].w === p.size.w && decoded[0].h === p.size.h
        ? c.designs.map((_, i) =>
            cutGridCell(decoded[0], i, s.cell.w, s.cell.h, c.cols),
          )
        : [];
  const result = {
    id,
    usage: rec.usage,
    outputSizes: decoded.map((im) => `${im.w}x${im.h}`),
    cells: [],
  };
  if (!cells.length) return { ...result, structural: false };
  // Unmasked pixels: everything outside the mask, compared with the input sheet.
  if (c.endpoint !== "/edit-animation-v2") {
    let changed = 0;
    const out = decoded[0];
    for (let i = 0; i < out.w * out.h; i++)
      if (
        !s.grid.mask.data[i * 4] &&
        out.data
          .subarray(i * 4, i * 4 + 4)
          .some((v, k) => v !== s.grid.image.data[i * 4 + k])
      )
        changed++;
    result.unmaskedChanged = changed;
  }
  const rig = {
    cell: { w: bodies[c.body].w, h: bodies[c.body].h },
    animations: [{ id: "standing", cells: 1 }],
    directions: [{ id: "east" }],
  };
  for (const [i, raw] of cells.entries()) {
    const frame = registerTryOnFrame(s.plain, raw, s.key);
    const cell = extractCell({
      key: "standing/east/0",
      call: 0,
      base: s.plain,
      out: frame,
      route: s.key,
      band: bandOf(s.slot, undefined, s.plain.h),
    });
    const qa = itemQa(rig, s.slot, s.key, [cell], 0, undefined, s.pad);
    const composite = makeImg(s.plain.w, s.plain.h);
    composite.data.set(padImg(bodies[c.body], s.pad).data);
    over(composite, cell.layer);
    await writePng(`${id}-cell${i}-layer.png`, cell.layer);
    await writePng(`${id}-cell${i}-on-body.png`, composite);
    result.cells.push({
      design: c.designs[i],
      area: cell.area,
      shifted: cell.shifted,
      keyKept: cell.keyKept,
      keyOutside: cell.keyOutside,
      stray: cell.stray,
      qa: qa.qa.status,
      flags: [...qa.failCalls.values()].flat(),
      warnings: qa.warnings,
    });
  }
  return { ...result, structural: true };
}

if (action === "audit") {
  const rows = [];
  for (const [id, rec] of Object.entries(ledger.calls))
    // Cases removed from the harness (disallowed models) keep their ledger entries but are not scored again.
    if (!CASES[id]) rows.push({ id, status: rec.status, removed: true });
    else if (rec.status === "completed") rows.push(await score(id, rec));
    else rows.push({ id, status: rec.status, error: rec.error });
  fs.writeFileSync(
    path.join(output, "results.json"),
    JSON.stringify(rows, null, 2),
  );
  console.log(JSON.stringify(rows, null, 1));
  process.exit(0);
}

assert.equal(action, "run");
const id = process.argv[3];
assert(CASES[id], "Unknown case " + id);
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
    signal: AbortSignal.timeout(60000),
    redirect: "error",
  });
  return {
    http: response.status,
    data: await response.json().catch(() => null),
  };
};
const balance = async () => {
  const r = await api("/balance");
  return {
    generations: r.data?.subscription?.generations,
    usd: r.data?.credits?.usd,
  };
};

let rec = ledger.calls[id];
if (!rec) {
  const p = await prepare(id);
  rec = ledger.calls[id] = {
    endpoint: p.c.endpoint,
    estimate: p.c.estimate,
    before: await balance(),
    started: Date.now(),
  };
  persist();
  const r = await api(p.c.endpoint, p.request);
  rec.http = r.http;
  rec.job = r.data?.background_job_id ?? r.data?.id;
  if (!rec.job) {
    rec.status = "rejected";
    rec.error = JSON.stringify(r.data).slice(0, 2000);
    persist();
    console.log(JSON.stringify(rec));
    process.exit(1);
  }
  persist();
}
assert(
  rec.job,
  "This case was submitted without a job ID; it is never resent.",
);
if (rec.status !== "completed") {
  for (let poll = 0; poll < 200; poll++) {
    const r = await api("/background-jobs/" + encodeURIComponent(rec.job));
    if (r.http === 429 || r.http >= 500) {
      await delay(10000);
      continue;
    }
    const j = r.data;
    if (!["completed", "failed", "canceled", "cancelled"].includes(j?.status)) {
      await delay(5000);
      continue;
    }
    rec.status = j.status;
    rec.usage = j.usage ?? j.last_response?.usage ?? null;
    rec.seconds = Math.round((Date.now() - rec.started) / 1000);
    if (j.status !== "completed")
      rec.error = JSON.stringify(j.last_response ?? j).slice(0, 2000);
    const images = j.status === "completed" ? jobImages(j.last_response) : [];
    rec.outputs = [];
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
        const res = await fetch(iref.url, {
          signal: AbortSignal.timeout(60000),
        });
        im = await decodePngBytes(new Uint8Array(await res.arrayBuffer()));
      }
      const name = `${id}-raw-${i}.png`;
      await writePng(name, im);
      rec.outputs.push(name);
    }
    break;
  }
  rec.after = await balance();
  persist();
}
console.log(
  JSON.stringify(
    {
      ...rec,
      score: rec.status === "completed" ? await score(id, rec) : undefined,
    },
    null,
    1,
  ),
);
