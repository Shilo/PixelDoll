// Live PixelLab tests for the upright stowed look. One paid call per id, never resent: the ledger record is written
// before the POST. Local API (PIXELLAB_SECRET_DEV, localhost:18090) by default; UPRIGHT_PUBLIC=1 uses the public API with
// PIXELLAB_SECRET. Tokens are read from the environment only and never printed.
// Run from app/: node --experimental-transform-types --no-warnings ../docs/research/2026-12-07-weapon-holstering/upright/scripts/live.ts <plan|run ids...>
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { runCase } from "../../../../../app/scripts/bench.ts";
import { decodePngBytes } from "../../../../../app/src/lib/image/pngraw.ts";
import {
  body, cellOf, cases, load, makeImg, paste, over, trim, sheet, saveTo, b64, decodeB64, toChroma, crop, type Img,
} from "./common.ts";

const PUBLIC = process.env.UPRIGHT_PUBLIC === "1";
const BASE = PUBLIC ? "https://api.pixellab.ai/v2" : "http://localhost:18090/v2";
const KEY = () => {
  const k = process.env[PUBLIC ? "PIXELLAB_SECRET" : "PIXELLAB_SECRET_DEV"];
  if (!k) throw new Error("token env var missing");
  return k;
};
async function api(method: "GET" | "POST", path: string, b?: unknown): Promise<any> {
  const r = await fetch(BASE + path, { method, headers: { Authorization: `Bearer ${KEY()}`, "Content-Type": "application/json" }, body: b === undefined ? undefined : JSON.stringify(b) });
  const t = await r.text();
  let j: any; try { j = JSON.parse(t); } catch { j = { raw: t.slice(0, 400) }; }
  if (!r.ok) throw Object.assign(new Error(`${method} ${path} -> ${r.status}: ${JSON.stringify(j).slice(0, 600)}`), { json: j });
  return j;
}
const balance = async () => { const b = await api("GET", "/balance"); return { usd: b?.credits?.usd, gens: b?.subscription?.generations }; };

const LIVE = new URL("../live/", import.meta.url);
const ledgerUrl = new URL("ledger.json", LIVE);
const ledger: Record<string, any> = existsSync(ledgerUrl) ? JSON.parse(readFileSync(ledgerUrl, "utf8")) : {};
const saveLedger = () => writeFileSync(ledgerUrl, JSON.stringify(ledger, null, 1));
const strip = (v: any): any => Array.isArray(v) ? v.map(strip) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "base64" ? `[png]` : strip(x)])) : v;
async function images(v: any, out: Img[] = []): Promise<Img[]> {
  if (!v || typeof v !== "object") return out;
  if (Array.isArray(v)) { for (const x of v) await images(x, out); return out; }
  if (typeof v.base64 === "string") { out.push(await decodeB64(v.base64)); return out; }
  for (const [k, x] of Object.entries(v)) {
    if ((k === "image_url" || k === "url") && typeof x === "string" && /^https?:/.test(x)) out.push(await decodePngBytes(new Uint8Array(await (await fetch(x)).arrayBuffer())));
    else await images(x, out);
  }
  return out;
}
async function quote(w: number, h: number) {
  const q = await api("GET", `/pro-flash/cost?operation=edit&width=${w}&height=${h}`);
  return q.total as number;
}
async function paid(id: string, endpoint: string, body: any, q: number, note: string) {
  if (ledger[id]) throw new Error(`${id} already has a record (${ledger[id].status}); not resending`);
  const before = await balance();
  ledger[id] = { status: "pending", api: PUBLIC ? "public" : "local", endpoint, quote: q, note, before, sent: new Date().toISOString(), params: strip(body) };
  saveLedger();
  let res: any;
  try {
    res = await api("POST", endpoint, body);
    const jid = res.background_job_id;
    if (jid) for (;;) {
      await new Promise((r) => setTimeout(r, 4000));
      const j = await api("GET", `/background-jobs/${jid}`);
      if (j.status === "completed" || j.status === "failed") { res = { id: jid, ...j }; break; }
    }
  } catch (e: any) {
    ledger[id].status = "error"; ledger[id].error = String(e.message ?? e).slice(0, 600); ledger[id].after = await balance(); saveLedger(); throw e;
  }
  const after = await balance();
  const lr = res.last_response ?? res;
  const ims = res.status === "failed" ? [] : await images(lr);
  for (const [i, im] of ims.entries()) await saveTo(`live/${id}-raw${i ? `-${i}` : ""}.png`, im);
  ledger[id] = { ...ledger[id], status: res.status ?? "completed", after, genDelta: +(before.gens - after.gens).toFixed(3), usdDelta: +(before.usd - after.usd).toFixed(4), usage: lr?.usage ?? res.usage ?? null, sizes: ims.map((im) => `${im.w}x${im.h}`), error: res.status === "failed" ? strip(lr?.error ?? res.error ?? lr) : undefined };
  saveLedger();
  console.log(id, ledger[id].status, ledger[id].sizes, "gens", ledger[id].genDelta, "usd", ledger[id].usdDelta);
  return ims;
}

// ----- inputs -----
const A = await body("A");
async function heldA(id: string) {
  const c = cases.find((x) => x.id === id)! as any;
  const r = await runCase(c);
  const l = r.cells.find((x: any) => x.key === "rest/south/0")!.layer as Img;
  return { full: l, pad: c.pad as number, item: trim(l) };
}
const L2 = new URL("../../live-tests-2/", import.meta.url);
const REFS: Record<string, () => Promise<Img>> = {
  sword: async () => (await heldA("a-sword96")).item,
  axe: async () => (await heldA("a-axe96")).item,
  bow: async () => (await heldA("a-bow96")).item,
  shield: async () => trim(await load(new URL("H-B-shield-item.png", L2))),
  greatsword: async () => trim(await load(new URL("H-B-greatsword-item.png", L2))),
  nsword: async () => trim(await load(new URL("H-N-sword-item.png", L2))),
};
const NOUN: Record<string, string> = { sword: "steel sword", axe: "hand axe", bow: "wooden bow", shield: "round wooden shield", greatsword: "greatsword", nsword: "steel sword" };
const UPRIGHT: Record<string, string> = {
  sword: "standing straight up and down, hilt at the top, blade pointing down",
  axe: "standing straight up and down, handle end at the top, axe head at the bottom",
  bow: "standing straight up and down, both tips vertical, string on the right side",
  shield: "upright, its front face toward the viewer",
  greatsword: "standing straight up and down, hilt at the top, blade pointing down",
  nsword: "standing straight up and down, hilt at the top, blade pointing down",
};
const r4 = (n: number) => Math.ceil(n / 4) * 4;
/** Panels side by side on one transparent canvas, each centred in a panel of width pw. */
function panels(ims: (Img | null)[], pw: number, h: number) {
  const o = makeImg(pw * ims.length, h);
  ims.forEach((im, i) => im && paste(o, im, i * pw + Math.floor((pw - im.w) / 2), Math.floor((h - im.h) / 2)));
  return o;
}
const TAIL = "Draw nothing else: no hand, no character, no strap, no shadow, no background. Leave the left panel unchanged.";

type Test = { id: string; build: () => Promise<{ canvas: Img; prompt: string; panel: number; pw: number; ref: Img }> };
const T1 = (k: string, seed = 7): Test => ({
  id: `T1-${k}-s${seed}`,
  build: async () => {
    const ref = await REFS[k]();
    const len = Math.ceil(Math.hypot(ref.w, ref.h));
    const s = Math.max(32, r4(len + 6));
    const pw = s, h = s;
    const canvas = panels([ref, null], pw, h);
    const prompt = `Two panels. The left panel shows a ${NOUN[k]} as a character holds it; the hand may hide part of its grip or handle. In the empty right panel, draw that same ${NOUN[k]} alone and whole, including any part the hand hid, ${UPRIGHT[k]}. Keep the same length in pixels, the same colors, outline and shading. ${TAIL}`;
    return { canvas, prompt, panel: 1, pw, ref };
  },
});
const T2: Test = {
  id: "T2-sword-front-side-s7",
  build: async () => {
    const ref = await REFS.sword();
    const s = r4(Math.ceil(Math.hypot(ref.w, ref.h)) + 6);
    const canvas = panels([ref, null, null], s, s);
    const prompt = `Three panels. The left panel shows a steel sword as a character holds it; the hand may hide part of its grip. In the middle panel draw that same sword alone and whole, standing straight up and down, hilt at the top, its flat side toward the viewer. In the right panel draw the same upright sword turned 90 degrees, seen edge-on from the side: a thin blade line with the crossguard seen end-on. Same length in pixels, same colors, outline and shading. ${TAIL}`;
    return { canvas, prompt, panel: 1, pw: s, ref };
  },
};
const T3: Test = {
  id: "T3-sword-character-ref-s7",
  build: async () => {
    const h = await heldA("a-sword96");
    const cell = over(toChroma(cellOf(A, "south"), "green"), crop(h.full, h.pad, h.pad, A.N, A.N));
    const pw = 32;
    const canvas = makeImg(A.N + pw, A.N);
    paste(canvas, cell, 0, 0);
    const prompt = `The left panel shows a green character holding a steel sword. In the empty right panel, draw only that sword, alone and whole at the same scale, including the grip the hand hides, standing straight up and down, hilt at the top, blade pointing down. Same colors, outline and shading as the sword in the hand. Draw nothing else: no hand, no character, no background. Leave the left panel unchanged.`;
    return { canvas, prompt, panel: -1, pw, ref: h.item };
  },
};
const SIDE: Record<string, string> = {
  shield: "turned 90 degrees and seen exactly from its side edge: a narrow upright sliver showing the thick rim, with the round boss sticking out to the right",
  sword: "turned 90 degrees and seen exactly edge-on from the side: the blade becomes a thin vertical line, and the crossguard is seen end-on as a short stub",
};
const T4 = (k: string): Test => ({
  id: `T4-${k}-side-s7`,
  build: async () => {
    const ref = trim(await load(new URL(`T1-${k}-s7-item-snapped.png`, LIVE)));
    const s = Math.max(32, r4(Math.max(ref.w, ref.h) + 6));
    const canvas = panels([ref, null], s, s);
    const prompt = `Two panels. The left panel shows a ${NOUN[k]} seen from the front. In the empty right panel, draw the same ${NOUN[k]} ${SIDE[k]}. Same height in pixels, same colors, outline and shading. ${TAIL}`;
    return { canvas, prompt, panel: 1, pw: s, ref };
  },
});
const T5 = (k: string): Test => ({
  id: `T5-${k}-diagonal-s7`,
  build: async () => {
    const ref = trim(await load(new URL(`T1-${k}-s7-item-snapped.png`, LIVE)));
    const s = Math.max(32, r4(Math.max(ref.w, ref.h) + 6));
    const canvas = panels([ref, null], s, s);
    const prompt = `Two panels. The left panel shows a ${NOUN[k]} standing straight up. In the empty right panel, draw the same ${NOUN[k]} leaning diagonally at about 35 degrees from vertical, its top end at the upper right and its bottom end at the lower left, with clean pixel-art diagonal lines. Same length in pixels, same colors, outline and shading. ${TAIL}`;
    return { canvas, prompt, panel: 1, pw: s, ref };
  },
});
const TESTS: Test[] = [T5("sword"), T5("bow"), T4("shield"), T4("sword"), T1("nsword"), T1("sword"), T1("axe"), T1("bow"), T1("shield"), T1("greatsword"), T1("sword", 11), T2, T3];

const [cmd, ...ids] = process.argv.slice(2);
// T6: one upright item into generate-8-rotations-v3 (camera rotation of an object, DeepSeek option B).
for (const k of ["shield", "sword"]) {
  const id = `T6-${k}-rot8-s7`;
  if (cmd === "run" && !ids.includes(id)) continue;
  const ref = trim(await load(new URL(`T1-${k}-s7-item-snapped.png`, LIVE)));
  const canvas = panels([ref], 64, 64);
  await saveTo(`live/${id}-input.png`, canvas);
  console.log(id, "64x64 quote ? (no cost endpoint)");
  if (cmd !== "run") continue;
  const description = k === "shield" ? "a round wooden shield with an iron rim and a central iron boss" : "a steel sword with a gold crossguard, standing upright, hilt at the top";
  try { await paid(id, "/generate-8-rotations-v3", { first_frame: await b64(canvas), description, no_background: true, seed: 7 }, 0, description); } catch (e: any) { console.log(id, "ERROR", e.message.slice(0, 300)); }
}
for (const t of TESTS) {
  if (cmd === "run" && !ids.includes(t.id)) continue;
  const { canvas, prompt } = await t.build();
  const q = await quote(canvas.w, canvas.h);
  await saveTo(`live/${t.id}-input.png`, canvas);
  console.log(t.id, `${canvas.w}x${canvas.h}`, "quote", q, prompt.length, "chars");
  if (cmd !== "run") continue;
  const body = { image: await b64(canvas), method: "text", description: prompt, no_background: true, seed: +(t.id.match(/-s(\d+)$/)?.[1] ?? 7) };
  try { await paid(t.id, "/edit-image-pro-flash", body, q, prompt); } catch (e: any) { console.log(t.id, "ERROR", e.message.slice(0, 300)); }
}
if (cmd === "run") console.log("balance", await balance());
