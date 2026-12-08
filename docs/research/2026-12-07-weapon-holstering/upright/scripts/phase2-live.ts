// Phase 2 paid tests, production request builders (app/src/lib/items/stow-bake.ts): the master call with the shipped
// prompt, then the free bake. One paid call per id, never resent (the ledger record is written before the POST). Local
// API (PIXELLAB_SECRET_DEV, localhost:18090); tokens are read from the environment only and never printed.
// Run from app/: node --experimental-transform-types --no-warnings ../docs/research/2026-12-07-weapon-holstering/upright/scripts/phase2-live.ts <plan|run ids...|bake>
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { runCase } from "../../../../../app/scripts/bench.ts";
import { bakeStow, flipH, masterCanvas, masterLayout, masterParts, masterPrompt, resize, trim, type BakeFacing } from "../../../../../app/src/lib/items/stow-bake.ts";
import { proFlashImageGens } from "../../../../../app/src/lib/pixellab/routes.ts";
import { body, cellOf, restKp, frameKp, backPt, cases, over, sheet, makeImg, load, b64, decodeB64, palette, snap, meanPalDist, saveTo, type Img } from "./common.ts";

const BASE = "http://localhost:18090/v2";
const OUT = new URL("../phase2/", import.meta.url);
mkdirSync(OUT, { recursive: true });
async function api(method: "GET" | "POST", path: string, b?: unknown): Promise<any> {
  const key = process.env.PIXELLAB_SECRET_DEV;
  if (!key) throw new Error("token env var missing");
  const r = await fetch(BASE + path, { method, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: b === undefined ? undefined : JSON.stringify(b) });
  const t = await r.text();
  let j: any; try { j = JSON.parse(t); } catch { j = { raw: t.slice(0, 400) }; }
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status}: ${JSON.stringify(j).slice(0, 400)}`);
  return j;
}
const balance = async () => { const b = await api("GET", "/balance"); return { usd: b?.credits?.usd, gens: b?.subscription?.generations }; };
const ledgerUrl = new URL("ledger.json", OUT);
const ledger: Record<string, any> = existsSync(ledgerUrl) ? JSON.parse(readFileSync(ledgerUrl, "utf8")) : {};
const saveLedger = () => writeFileSync(ledgerUrl, JSON.stringify(ledger, null, 1));

async function held(id: string, scale = 1) {
  const r = await runCase(cases.find((x) => x.id === id)! as any);
  const l = trim(r.cells.find((x: any) => x.key === "rest/south/0")!.layer as Img);
  return scale === 1 ? l : resize(l, Math.round(l.w * scale), Math.round(l.h * scale));
}
const TESTS: Record<string, { ref: () => Promise<Img>; words: string; body: string; scale: number }> = {
  "P1-axe-headup": { ref: () => held("a-axe96"), words: "a hand axe with a wooden handle and an iron head", body: "A", scale: 1 },
  "P3-axe-headup-v2": { ref: () => held("a-axe96"), words: "a hand axe with a wooden handle and an iron head", body: "A", scale: 1 },
  "P2-tiny32-sword": { ref: () => held("a-sword96", 0.5), words: "a steel sword with a gold crossguard", body: "A", scale: 0.5 },
};

const [cmd, ...ids] = process.argv.slice(2);
for (const [id, t] of Object.entries(TESTS)) {
  if (cmd === "run" && !ids.includes(id)) continue;
  const ref = await t.ref();
  const layout = masterLayout(ref);
  const canvas = masterCanvas(ref, layout);
  const prompt = masterPrompt(t.words);
  await saveTo(`phase2/${id}-input.png`, canvas);
  console.log(id, `${layout.w}x${layout.h}`, "gens", proFlashImageGens(Math.max(layout.w, layout.h)));
  if (cmd !== "run") continue;
  if (ledger[id]) { console.log(id, "already has a record; not resending"); continue; }
  const before = await balance();
  ledger[id] = { status: "pending", api: "local", endpoint: "/edit-image-pro-flash", quote: proFlashImageGens(Math.max(layout.w, layout.h)), size: `${layout.w}x${layout.h}`, prompt, before, sent: new Date().toISOString() };
  saveLedger();
  try {
    const res = await api("POST", "/edit-image-pro-flash", { image: await b64(canvas), method: "text", description: prompt, no_background: true, seed: 7 });
    let out = res;
    if (res.background_job_id) for (;;) {
      await new Promise((r) => setTimeout(r, 4000));
      const j = await api("GET", `/background-jobs/${res.background_job_id}`);
      if (j.status === "completed" || j.status === "failed") { out = j.last_response ?? j; ledger[id].status = j.status; break; }
    }
    const imgs: any[] = out.images ?? (out.image ? [out.image] : []);
    for (const [i, im] of imgs.entries()) await saveTo(`phase2/${id}-raw${i ? `-${i}` : ""}.png`, await decodeB64(im.base64));
    ledger[id] = { ...ledger[id], status: ledger[id].status === "pending" ? "completed" : ledger[id].status, usage: out.usage ?? null, after: await balance(), images: imgs.length };
  } catch (e: any) {
    ledger[id] = { ...ledger[id], status: "error", error: String(e.message).slice(0, 400), after: await balance() };
  }
  saveLedger();
  console.log(id, ledger[id].status, JSON.stringify(ledger[id].usage));
}

if (cmd === "bake") {
  for (const [id, t] of Object.entries(TESTS)) {
    const raw = new URL(`${id}-raw.png`, OUT);
    if (!existsSync(raw)) continue;
    const ref = await t.ref();
    const layout = masterLayout(ref);
    const master0 = trim(masterParts(await load(raw), masterCanvas(ref, layout)));
    const pal = palette([ref]);
    const before = meanPalDist(master0, pal);
    const master = snap(master0, pal);
    await saveTo(`phase2/${id}-master.png`, master);
    const B = await body(t.body), N = Math.round(B.N * t.scale);
    const cell = (d: string, k = "rest") => (t.scale === 1 ? cellOf(B, d, k) : resize(cellOf(B, d, k), N, N));
    const facings = Object.fromEntries(B.rows.map((d: string) => [d, { body: cell(d), points: Object.fromEntries(restKp(B, d).map((k: any) => [k.label, { x: k.x * N, y: k.y * N }])) } as BakeFacing]));
    const baked = bakeStow(master, "right", facings as any);
    const rows: Img[][] = [];
    for (const d of B.rows) {
      const f = (baked as any)[d];
      const row: Img[] = [];
      for (const k of ["rest", ...B.cols.filter((c: string) => c.startsWith("walk/"))]) {
        const kp = (key: string) => (key === "rest" ? restKp(B, d) : frameKp(B, "walk", d, +key.split("/")[1]));
        const b0 = backPt(B, kp("rest"))!, b1 = backPt(B, kp(k))!;
        const dx = Math.round(b1.x * t.scale) - Math.round(b0.x * t.scale), dy = Math.round(b1.y * t.scale) - Math.round(b0.y * t.scale);
        let o = makeImg(N, N);
        if (d.startsWith("north")) { o = over(o, cell(d, k)); o = over(o, f.sprite, f.at.x + dx, f.at.y + dy); }
        else { o = over(o, f.sprite, f.at.x + dx, f.at.y + dy); o = over(o, cell(d, k)); }
        row.push(o);
      }
      rows.push(row);
    }
    await saveTo(`phase2/${id}-walk.png`, sheet(rows, N <= 40 ? 6 : 3));
    console.log(id, "master", `${master.w}x${master.h}`, "held", `${ref.w}x${ref.h}`, "palette distance before snap", before.toFixed(1));
  }
}
