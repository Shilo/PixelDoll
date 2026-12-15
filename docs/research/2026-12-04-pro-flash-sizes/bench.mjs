// Pro Flash standing item designs at Studio's off-preset frame sizes, against the presets and the current route.
// Actions: bases (draws the test bodies), dry (request shapes and price), run (paid), audit (production extraction + QA,
// contact sheets). Paid actions record every submission before sending and never resend one without a job ID.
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
import { pickKey } from "../../../app/src/lib/image/chroma.ts";
import { over } from "../../../app/src/lib/runtime/paperdoll.js";
import {
  bandOf,
  dressItem,
  editGens,
  extractCell,
  g2Fails,
  inputCell,
  itemPrompt,
  itemQa,
  itemRoute,
} from "../../../app/src/lib/items/items.ts";
import { slotOf } from "../../../app/src/lib/items/slots.ts";
import {
  jobImages,
  proFlashImageGens,
} from "../../../app/src/lib/pixellab/routes.ts";
import { normalize } from "../../../app/src/lib/rig/normalize.ts";
import { autoFrame } from "../../../app/src/studio/characterConfig.ts";

/** 1: one body at nine frames; 2: three Studio-style bodies and eight more categories, Pro Flash only; 3: round 2's
 *  failing categories as controls, Pro Flash at the presets and the current route at off-preset frames; 4: those
 *  categories on the chibi orc at the two largest frames; 5: those categories on the elf at the automatic frames not yet
 *  run, and on round 3's 64 px orc re-framed at sizes the automatic frame never makes (frame size without a new body). */
const ROUND = [2, 3, 4, 5].includes(+process.argv[3]) ? +process.argv[3] : 1;
const output = path.join(
  os.tmpdir(),
  "pixeldoll-pro-flash-sizes-2026-12-04" + (ROUND > 1 ? "-round-" + ROUND : ""),
);
const ledgerFile = path.join(output, "ledger.json");
const UNDERWEAR_BODY =
  "plain bald paperdoll base body, wearing a plain white underwear set, barefoot, no hair, no accessories, neutral standing pose with arms slightly away from the torso";
/** Round 1 draws one unisex body; round 2 three bodies with Studio's traits. */
const BODIES =
  ROUND === 1
    ? {
        u: "pixel art 2d unisex human character full body, completely bald, wearing only white underwear",
      }
    : {
        elf: "female elf, slender, pale skin, " + UNDERWEAR_BODY,
        dwarf: "dwarf, broad build, deep brown skin, " + UNDERWEAR_BODY,
        orc:
          "orc, chibi proportions with a larger head and shorter limbs, " +
          UNDERWEAR_BODY,
      };
if (ROUND === 4) {
  delete BODIES.elf;
  delete BODIES.dwarf;
}
if (ROUND === 5) delete BODIES.dwarf;

/** Frame size -> the body Studio's automatic frame puts in it. 64 and 96 are Pro Flash presets (controls). */
const AUTO_FRAMES =
  ROUND === 5
    ? { 128: 96, 160: 120, 192: 152, 240: 200 }
    : ROUND === 1
      ? {
          48: 32,
          64: 48,
          80: 60,
          96: 76,
          112: 84,
          144: 104,
          176: 144,
          208: 176,
          256: 224,
        }
      : ROUND === 2
        ? { 48: 32, 80: 64, 112: 84, 176: 144 }
        : ROUND === 3
          ? { 48: 32, 64: 48, 80: 64, 96: 76 }
          : { 208: 176, 256: 224 };
for (const [frame, body] of Object.entries(AUTO_FRAMES))
  assert.equal(autoFrame(body), +frame);
/** Round 5's orc keeps one 64 px body (automatic frame 80) in other frames. */
const REFRAMED = { 68: 64, 84: 64, 100: 64, 160: 64 };
const framesOf = (variant) =>
  ROUND === 5 && variant === "orc" ? REFRAMED : AUTO_FRAMES;
const PRESETS = new Set([32, 64, 96, 128]);
const ROUND_2_ITEMS = [
  ["trousers", "legs", "loose tan cloth trousers"],
  ["gloves", "arms", "brown leather fingerless gloves"],
  ["belt", "waist", "a wide black leather belt with a silver buckle"],
  ["helmet", "head", "a steel knight helmet with a raised visor"],
  ["necklace", "neck", "a silver chain necklace with a red gem pendant"],
  ["robe", "torso_outer", "a long purple wizard robe with gold trim"],
  ["pauldrons", "shoulders", "polished steel pauldrons"],
  ["shirt", "torso_inner", "a white linen shirt with rolled sleeves"],
];
const ITEMS =
  ROUND === 2
    ? ROUND_2_ITEMS
    : ROUND >= 3
      ? ROUND_2_ITEMS.filter(([item]) =>
          ["trousers", "helmet", "necklace", "robe"].includes(item),
        )
      : [
          ["cap", "head", "a red knit cap with a thin gold stripe"],
          [
            "hood",
            "head",
            "a deep green cloth hood with a cream rim, leaving the face visible",
          ],
          [
            "vest",
            "torso_inner",
            "a rust-orange sleeveless quilted vest with brass buttons",
          ],
          ["boots", "feet", "dark brown leather boots with a gold buckle"],
          [
            "cape",
            "back",
            "a short cobalt-blue cape with a gold clasp at the neck",
          ],
          ["goggles", "face_acc", "bronze goggles with blue lenses"],
        ];
/** The current route is priced and compared on these items at every size. */
const ANIMATION_ITEMS = new Set(
  ROUND === 1 ? ["cap", "vest", "cape"] : ROUND === 3 ? ["robe", "helmet"] : [],
);
const FLASH_SEEDS = (frame) =>
  ROUND === 3
    ? PRESETS.has(+frame)
      ? [1]
      : []
    : ROUND >= 2 || PRESETS.has(+frame)
      ? [1]
      : [1, 2];
const animates = (frame, item) =>
  ANIMATION_ITEMS.has(item) && !(ROUND === 3 && PRESETS.has(+frame));
const readPng = async (file) => decodePngBytes(fs.readFileSync(file));
const writePng = async (file, im) =>
  fs.writeFileSync(file, await encodePngBytes(im));
const b64 = async (im) =>
  Buffer.from(await encodePngBytes(im)).toString("base64");

const baseFile = (variant, body) =>
  path.join(
    output,
    "bases",
    `${variant === "u" ? "" : variant + "-"}b${body}_east.png`,
  );
async function base(frame, variant) {
  const body = framesOf(variant)[frame];
  const image = await readPng(baseFile(variant, body));
  return normalize(image, +frame, +frame, 128, image.w).img;
}

function cases() {
  const list = [];
  for (const variant of Object.keys(BODIES))
    for (const frame of Object.keys(framesOf(variant)))
      for (const [index, [item, slot, prompt]] of ITEMS.entries()) {
        const tag = variant === "u" ? "" : variant + "-";
        const seed = 70400 + index * 10;
        for (const s of FLASH_SEEDS(frame))
          list.push({
            id: `${tag}f${frame}-${item}-flash-${s}`,
            variant,
            frame: +frame,
            item,
            slot,
            prompt,
            method: "flash",
            seed: seed + s,
            ceiling: proFlashImageGens(+frame),
          });
        if (animates(frame, item))
          list.push({
            id: `${tag}f${frame}-${item}-animation`,
            variant,
            frame: +frame,
            item,
            slot,
            prompt,
            method: "animation",
            seed: seed + 1,
            ceiling: editGens({ w: +frame, h: +frame }),
          });
      }
  return list;
}

async function request(c) {
  const key = pickKey(c.prompt);
  const image = await base(c.frame, c.variant);
  const input = await b64(inputCell(image, key));
  const item = dressItem({ prompt: c.prompt, slot: c.slot });
  const req =
    c.method === "flash"
      ? itemRoute.flash(input, item, key, c.seed)
      : itemRoute.edit(
          [input],
          itemPrompt(item, key, ["standing/east/0"]),
          c.seed,
          image,
        );
  return { key, image, req };
}

const action = process.argv[2] ?? "dry";
fs.mkdirSync(path.join(output, "bases"), { recursive: true });
fs.mkdirSync(path.join(output, "out"), { recursive: true });

if (action === "dry") {
  let total = 0;
  for (const c of cases()) {
    const { req, image } = await request(c);
    assert.equal(
      req.path,
      c.method === "flash" ? "/edit-image-pro-flash" : "/edit-animation-v2",
    );
    assert.equal(image.w, c.frame);
    total += c.ceiling;
  }
  console.log(JSON.stringify({ cases: cases().length, ceiling: total }));
  process.exit(0);
}

if (action === "audit") {
  const ledger = JSON.parse(fs.readFileSync(ledgerFile, "utf8"));
  const rows = [];
  const tiles = new Map();
  for (const c of cases()) {
    const rec = ledger.calls[c.id];
    if (!rec?.status) continue;
    const row = {
      id: c.id,
      variant: c.variant,
      frame: c.frame,
      item: c.item,
      method: c.method,
      seed: c.seed,
      status: rec.status,
      billed: rec.usage?.generations ?? null,
      billedUsd: rec.usage?.usd ?? null,
      seconds: rec.seconds,
      outputSize: rec.outputSize,
    };
    rows.push(row);
    const file = path.join(output, "out", `${c.id}.png`);
    if (rec.status !== "completed" || !fs.existsSync(file)) continue;
    const { key, image } = await request(c);
    const raw = await readPng(file);
    row.structural = raw.w === image.w && raw.h === image.h;
    if (!row.structural) continue;
    const cell = extractCell({
      key: "standing/east/0",
      call: 0,
      base: image,
      out: raw,
      route: key,
      band: bandOf(c.slot, undefined, image.h),
    });
    const rig = {
      cell: { w: image.w, h: image.h },
      animations: [{ id: "standing", cells: 1 }],
      directions: [{ id: "east" }],
    };
    const quality = itemQa(rig, slotOf(c.slot), key, [cell], 0);
    Object.assign(row, {
      area: cell.area,
      areaShare: +(cell.area / (image.w * image.h)).toFixed(4),
      shifted: cell.shifted,
      stray: cell.stray,
      keyOutside: cell.keyOutside,
      g2: g2Fails(cell),
      qa: quality.qa.status,
      flags: [...quality.failCalls.values()].flat(),
      warnings: quality.warnings,
    });
    const composite = makeImg(image.w, image.h);
    composite.data.set(image.data);
    over(composite, cell.layer);
    tiles.set(c.id, { image, raw, layer: cell.layer, composite });
  }
  fs.writeFileSync(
    path.join(output, "audit.json"),
    JSON.stringify(rows, null, 2),
  );
  // One contact sheet per frame: a row per item, columns base | flash 1 | flash 2 | animation (composite then layer).
  const sheets = path.join(output, "sheets");
  fs.mkdirSync(sheets, { recursive: true });
  for (const variant of Object.keys(BODIES))
    for (const frame of Object.keys(framesOf(variant)).map(Number)) {
      const tag = variant === "u" ? "" : variant + "-";
      const scale = Math.max(1, Math.floor(192 / frame));
      const tile = frame * scale + 4;
      const columns = 7;
      const sheet = makeImg(tile * columns, tile * ITEMS.length);
      for (let i = 3; i < sheet.data.length; i += 4) {
        sheet.data[i - 3] = 58;
        sheet.data[i - 2] = 60;
        sheet.data[i - 1] = 66;
        sheet.data[i] = 255;
      }
      const paste = (im, col, row) => {
        for (let y = 0; y < im.h * scale; y++)
          for (let x = 0; x < im.w * scale; x++) {
            const src =
              (Math.floor(y / scale) * im.w + Math.floor(x / scale)) * 4;
            const checker = ((x >> 3) + (y >> 3)) % 2 ? 92 : 78;
            const a = im.data[src + 3] / 255;
            const dst =
              ((row * tile + 2 + y) * sheet.w + col * tile + 2 + x) * 4;
            for (let k = 0; k < 3; k++)
              sheet.data[dst + k] = Math.round(
                im.data[src + k] * a + checker * (1 - a),
              );
          }
      };
      for (const [row, [item]] of ITEMS.entries()) {
        const first = tiles.get(`${tag}f${frame}-${item}-flash-1`);
        if (first) paste(first.image, 0, row);
        for (const [col, id] of [
          [1, `${tag}f${frame}-${item}-flash-1`],
          [3, `${tag}f${frame}-${item}-flash-2`],
          [5, `${tag}f${frame}-${item}-animation`],
        ]) {
          const t = tiles.get(id);
          if (!t) continue;
          paste(t.composite, col, row);
          paste(t.layer, col + 1, row);
        }
      }
      await writePng(path.join(sheets, `${tag}frame-${frame}.png`), sheet);
    }
  console.log(JSON.stringify({ rows: rows.length, output }));
  process.exit(0);
}

// ---------- paid actions ----------
const ledger = fs.existsSync(ledgerFile)
  ? JSON.parse(fs.readFileSync(ledgerFile, "utf8"))
  : { calls: {}, bases: {} };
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
assert(token && !agentApiBase(env), "The benchmark needs the agent account");
const api = async (method, endpoint, body) => {
  for (let attempt = 0; ; attempt++) {
    let response;
    try {
      response = await fetch("https://api.pixellab.ai/v2" + endpoint, {
        method,
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(60000),
        redirect: "error",
      });
    } catch (error) {
      // A read survives a dropped connection; a paid POST stays unresolved and is never resent.
      if (method !== "GET" || attempt >= 20) throw error;
      await delay(8000);
      continue;
    }
    // Only reads retry: a paid POST is never resent.
    if (
      method === "GET" &&
      (response.status === 429 || response.status >= 500) &&
      attempt < 20
    ) {
      await delay(8000);
      continue;
    }
    return {
      http: response.status,
      data: await response.json().catch(() => ({})),
    };
  }
};
/** Subscription generations plus USD credits, which pay once those run out, at Tier 1's $12 per 2,000 gens. */
const balance = async () => {
  const { subscription, credits } = (await api("GET", "/balance")).data;
  return subscription.generations + (credits?.usd ?? 0) / 0.006;
};
async function poll(job) {
  for (let i = 0; i < 200; i++) {
    const { http, data } = await api(
      "GET",
      "/background-jobs/" + encodeURIComponent(job),
    );
    assert.equal(http, 200, "Job status request failed");
    if (["completed", "failed", "canceled", "cancelled"].includes(data.status))
      return data;
    await delay(6000);
  }
  throw new Error("Polling limit reached; resume with the recorded job ID.");
}
async function image(ref) {
  if (ref.rgba)
    return {
      w: ref.rgba.w,
      h: ref.rgba.h,
      data: new Uint8ClampedArray(Buffer.from(ref.rgba.b64, "base64")),
    };
  if (ref.b64) return decodePngBytes(Buffer.from(ref.b64, "base64"));
  const response = await fetch(ref.url, { signal: AbortSignal.timeout(60000) });
  assert(response.ok, "Image download failed");
  return decodePngBytes(new Uint8Array(await response.arrayBuffer()));
}

async function submit(id, endpoint, body, ceiling, extra = {}) {
  const book = extra.book ?? ledger.calls;
  let rec = book[id];
  if (rec?.status) return rec;
  if (!rec) {
    rec = book[id] = { id, endpoint, ceiling, started: Date.now() };
    persist();
    const r = await api("POST", endpoint, body);
    rec.http = r.http;
    rec.job = r.data.background_job_id;
    rec.code = r.data.code ?? r.data.detail;
    persist();
  }
  assert(
    rec.job,
    `Unresolved submission ${id} (HTTP ${rec.http}); duplicate POST blocked`,
  );
  const j = await poll(rec.job);
  rec.status = j.status;
  rec.usage = j.usage ?? j.last_response?.usage ?? null;
  rec.seconds = Math.round((Date.now() - rec.started) / 1000);
  rec.last = j.last_response;
  persist();
  return rec;
}

if (action === "bases") {
  for (const [variant, description] of Object.entries(BODIES))
    for (const body of new Set(Object.values(framesOf(variant)))) {
      if (fs.existsSync(baseFile(variant, body))) continue;
      const rec = await submit(
        `${variant}-b${body}`,
        "/create-character-v3",
        {
          description,
          image_size: { width: body, height: body },
          view: "side",
          template_id: "mannequin",
          no_background: true,
          seed: 7,
        },
        1 + Math.ceil((body * body * 8) / 65536),
        { book: ledger.bases },
      );
      const id = rec.last?.character_id;
      assert(rec.status === "completed" && id, `${variant} b${body} failed`);
      const character = (await api("GET", `/characters/${id}`)).data;
      const url = character.rotation_urls?.east;
      assert(url, `${variant} b${body} has no east view`);
      const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
      fs.writeFileSync(
        baseFile(variant, body),
        Buffer.from(await response.arrayBuffer()),
      );
      delete rec.last;
      persist();
      console.log(JSON.stringify({ variant, body, usage: rec.usage }));
    }
  process.exit(0);
}

assert.equal(action, "run");
const only = process.argv[4] ? new RegExp(process.argv[4]) : undefined;
const pending = cases().filter(
  (c) => !ledger.calls[c.id]?.status && (!only || only.test(c.id)),
);
const start = await balance();
const reserve = pending.reduce((sum, c) => sum + c.ceiling, 0);
assert(start > reserve + 5, `Balance ${start} cannot cover ${reserve}`);
console.log(JSON.stringify({ pending: pending.length, reserve, start }));
const worker = async () => {
  for (let c = pending.shift(); c; c = pending.shift()) {
    const { req } = await request(c);
    const rec = await submit(c.id, req.path, req.body, c.ceiling);
    if (rec.status === "completed") {
      const [ref] = jobImages(rec.last);
      if (ref) {
        const im = await image(ref);
        rec.outputSize = [im.w, im.h];
        await writePng(path.join(output, "out", `${c.id}.png`), im);
      }
    }
    delete rec.last;
    persist();
    console.log(
      JSON.stringify({
        id: c.id,
        status: rec.status,
        usage: rec.usage,
        size: rec.outputSize,
      }),
    );
  }
};
await Promise.all(Array.from({ length: 6 }, worker));
console.log(JSON.stringify({ spent: +(start - (await balance())).toFixed(2) }));
