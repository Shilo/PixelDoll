// Phase 2 gating spikes (free): run the production bake (app/src/lib/items/stow-bake.ts) on the bench bodies with the
// phase 1 masters, move each facing's cell with the back joint through every walk (and slash) frame, and composite with
// the stow depth (under the body from the front and in profile, over it and a cape from behind; a wide item outside a thin
// one). Writes upright/phase2/*.png and phase2/metrics.json.
// Run from app/: node --experimental-transform-types --no-warnings ../docs/research/2026-12-07-weapon-holstering/upright/scripts/phase2.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { runCase } from "../../../../../app/scripts/bench.ts";
import { bakeStow, flipH, isWide, overhang, resize, edgeView, type BakeFacing, type BakedFacing } from "../../../../../app/src/lib/items/stow-bake.ts";
import { axisExtent, snapToPalette, stowChecks } from "../../../../../app/src/lib/items/stow-generate.ts";
import { colorCounts } from "../../../../../app/src/lib/dress/palette.ts";
import { body, cellOf, restKp, frameKp, backPt, cases, over, sheet, makeImg, load, trim, alpha, saveTo, type Img, type Body } from "./common.ts";

const L = new URL("../live/", import.meta.url);
mkdirSync(new URL("../phase2/", import.meta.url), { recursive: true });
const item = async (id: string) => trim(await load(new URL(`${id}-item-snapped.png`, L)));
const OVER = (d: string) => d.startsWith("north");
const MIRROR: Record<string, string> = { west: "east", "north-west": "north-east", "south-west": "south-east" };

/** A synthetic staff: a 3 px brown pole with a 5 px knob, `len` px long (no 1.2-body staff was generated). */
function staff(len: number): Img {
  const o = makeImg(5, len);
  const set = (x: number, y: number, c: number[]) => o.data.set([...c, 255], (y * 5 + x) * 4);
  for (let y = 0; y < len; y++) for (let x = 1; x < 4; x++) set(x, y, x === 2 ? [140, 90, 50] : [70, 40, 20]);
  for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) if ((x - 2) ** 2 + (y - 2) ** 2 <= 5) set(x, y, [90, 160, 220]);
  return o;
}
const scaled = (im: Img, f: number) => resize(im, Math.max(1, Math.round(im.w * f)), Math.max(1, Math.round(im.h * f)));
interface Body2 { B: Body; N: number; scale: number }
const scaleBody = (B: Body, scale = 1): Body2 => ({ B, N: Math.round(B.N * scale), scale });
const cell = (b: Body2, dir: string, key = "rest") => {
  const c = cellOf(b.B, dir, key);
  return b.scale === 1 ? c : resize(c, b.N, b.N);
};
const kps = (b: Body2, dir: string, key: string) => (key === "rest" ? restKp(b.B, dir) : frameKp(b.B, key.split("/")[0], dir, +key.split("/")[1]));
const points = (b: Body2, dir: string) => Object.fromEntries(restKp(b.B, dir).map((k: any) => [k.label, { x: k.x * b.N, y: k.y * b.N }]));
const back = (b: Body2, dir: string, key: string) => { const p = backPt(b.B, kps(b, dir, key))!; return { x: p.x * b.scale, y: p.y * b.scale }; };

interface Stowed { master: Img; hand: "left" | "right" }
interface Spec { body: string; scale?: number; items: Stowed[]; clips: string[]; cape?: string; jointless?: boolean; mirrors?: boolean }
async function capeOf(id: string) {
  const r = await runCase(cases.find((x) => x.id === id)! as any);
  return new Map<string, Img>(r.cells.map((x: any) => [x.key, x.layer]));
}
const metrics: Record<string, any> = {};
const alphaCount = (im: Img) => { let n = 0; for (let i = 3; i < im.data.length; i += 4) if (im.data[i]) n++; return n; };
async function run(name: string, sp: Spec) {
  const b = scaleBody(await body(sp.body), sp.scale ?? 1);
  const cape = sp.cape ? await capeOf(sp.cape) : undefined;
  const dirs: string[] = b.B.rows;
  const facings = Object.fromEntries(dirs.map((d) => [d, { body: cell(b, d), ...(sp.jointless ? {} : { points: points(b, d) }) } as BakeFacing]));
  const baked = sp.items.map((it) => bakeStow(it.master, it.hand, facings as any));
  const rows: Img[][] = [];
  const m: any = { overhang: baked.map((x) => overhang(x, { w: b.N, h: b.N })), facings: {} };
  const show = sp.mirrors ? [...dirs, ...Object.keys(MIRROR).filter((d) => dirs.includes(MIRROR[d]))] : dirs;
  for (const dir of show) {
    const src = MIRROR[dir] && !dirs.includes(dir) ? MIRROR[dir] : dir, flip = src !== dir;
    for (const clip of sp.clips) {
      const keys = ["rest", ...b.B.cols.filter((c: string) => c.startsWith(clip + "/"))];
      const row: Img[] = [];
      for (const key of keys) {
        const b0 = back(b, src, "rest"), bf = back(b, src, key);
        const dx = Math.round(bf.x) - Math.round(b0.x), dy = Math.round(bf.y) - Math.round(b0.y);
        const bi = cell(b, src, key);
        const cp = cape?.get(key === "rest" ? `rest/${src}/0` : `${clip}/${src}/${key.split("/")[1]}`);
        // wide items outside thin ones: drawn last from behind, first from the front
        const order = sp.items.map((it, k) => ({ f: baked[k][src as keyof BakedFacing] as unknown as BakedFacing | undefined, wide: isWide(it.master) }))
          .sort((a, c) => (OVER(src) ? +a.wide - +c.wide : +c.wide - +a.wide));
        let o = makeImg(b.N, b.N);
        const put = () => { for (const { f } of order) if (f) o = over(o, f.sprite, f.at.x + dx, f.at.y + dy); };
        if (OVER(src)) { o = over(o, bi); if (cp) o = over(o, cp); put(); }
        else { put(); o = over(o, bi); if (cp) o = over(o, cp); }
        row.push(flip ? flipH(o) : o);
      }
      rows.push(row);
    }
    const f0 = baked.map((x) => (x as any)[src] as BakedFacing | undefined);
    // The production checks on the stored cell (stow-generate.ts finishStow): the rig cell plus the grown pad.
    m.facings[dir] = f0.map((f, k) => {
      if (!f) return f;
      const beyond = m.overhang[k], pad = beyond ? beyond + 4 : 0;
      const stored = over(makeImg(b.N + 2 * pad, b.N + 2 * pad), f.sprite, f.at.x + pad, f.at.y + pad);
      const total = alphaCount(f.sprite), kept = alphaCount(stored);
      const { checks } = stowChecks(src as any, stored, { heldLength: axisExtent(sp.items[k].master).length, snapError: 0, clipped: total - kept });
      return { at: f.at, size: `${f.sprite.w}x${f.sprite.h}`, checks };
    });
  }
  metrics[name] = m;
  await saveTo(`phase2/${name}.png`, sheet(rows, b.N <= 40 ? 6 : b.N > 100 ? 2 : 3));
}

const sword = await item("T1-sword-s7"), axe = await item("T1-axe-s7"), bow = await item("T1-bow-s7");
const shield = await item("T1-shield-s7"), greatsword = await item("T1-greatsword-s7"), nsword = await item("T1-nsword-s7");
const A = await body("A"), Bb = await body("B");
const bodyH = (B: Body) => { const c = cellOf(B, "south"); let t = 1e9, u = -1; for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) if (alpha(c, x, y)) { t = Math.min(t, y); u = Math.max(u, y); } return u - t + 1; };
metrics.ratios = Object.fromEntries(Object.entries({ sword, axe, bow, shield, greatsword, nsword }).map(([k, v]) => [k, +(v.w / v.h).toFixed(2)]));
metrics.bodyH = { A: bodyH(A), B: bodyH(Bb) };

// 1: real masters in every drawn facing (and the mirrored ones), cape on A; shield on B with the free edge view vs V3's.
await run("1-sword-A-cape", { body: "A", items: [{ master: sword, hand: "right" }], clips: ["walk", "slash"], cape: "a-cape" });
await run("1-axe-A", { body: "A", items: [{ master: axe, hand: "right" }], clips: ["walk"] });
await run("1-bow-A-cape", { body: "A", items: [{ master: bow, hand: "right" }], clips: ["walk"], cape: "a-cape" });
await run("1-shield-B-cloak", { body: "B", items: [{ master: shield, hand: "left" }], clips: ["walk"], cape: "b-cloak", mirrors: true });
await run("1-sword-B-8dir", { body: "B", items: [{ master: sword, hand: "right" }], clips: ["walk"], mirrors: true });
await run("1-greatsword-B", { body: "B", items: [{ master: greatsword, hand: "right" }], clips: ["walk"] });
await run("1-nsword-N", { body: "N", items: [{ master: nsword, hand: "right" }], clips: ["walk"] });
// edge views side by side: free edge of the master vs V3's edge frames (T6 index 2 and 6)
{
  const v3 = async (i: number) => trim(await load(new URL(`T6-shield-rot8-s7-raw-${i}.png`, L)));
  const s2 = async (i: number) => trim(await load(new URL(`T6-sword-rot8-s7-raw-${i}.png`, L)));
  await saveTo("phase2/1-edge-views.png", sheet([[shield, edgeView(shield, Math.max(3, Math.round(0.12 * shield.h))), await v3(2), await v3(6), sword, edgeView(sword, Math.max(3, Math.round(0.12 * sword.h))), await s2(2), bow, edgeView(bow, Math.max(3, Math.round(0.12 * bow.h)))]], 6));
}
// 2: long staff (1.2 body), dagger (0.3 body), 32 px body with a half-size sword and axe
await run("2-staff-A", { body: "A", items: [{ master: staff(Math.round(1.2 * bodyH(A))), hand: "right" }], clips: ["walk", "slash"] });
await run("2-staff-B", { body: "B", items: [{ master: staff(Math.round(1.2 * bodyH(Bb))), hand: "right" }], clips: ["walk"], mirrors: true });
await run("2-dagger-A", { body: "A", items: [{ master: scaled(sword, (0.3 * bodyH(A)) / sword.h), hand: "right" }], clips: ["walk"] });
await run("2-tiny32-sword-axe", { body: "A", scale: 0.5, items: [{ master: scaled(sword, 0.5), hand: "right" }], clips: ["walk"] });
await run("2-tiny32-axe", { body: "A", scale: 0.5, items: [{ master: scaled(axe, 0.5), hand: "right" }], clips: ["walk"] });
// 3: sword and shield stowed together
await run("3-sword-shield-B", { body: "B", items: [{ master: sword, hand: "right" }, { master: shield, hand: "left" }], clips: ["walk"], mirrors: true });
await run("3-sword-shield-A-cape", { body: "A", items: [{ master: sword, hand: "right" }, { master: scaled(shield, 0.85), hand: "left" }], clips: ["walk"], cape: "a-cape" });
// 4: joint-less rig (the demo's copy): outline placement
await run("4-jointless-sword-A", { body: "A", items: [{ master: sword, hand: "right" }], clips: ["walk"], jointless: true });
await run("4-jointless-shield-B", { body: "B", items: [{ master: shield, hand: "left" }, { master: sword, hand: "right" }], clips: ["walk"], jointless: true });
// 5: left-hand thin item
await run("5-left-sword-A", { body: "A", items: [{ master: sword, hand: "left" }], clips: ["walk"] });
await run("5-left-axe-B", { body: "B", items: [{ master: axe, hand: "left" }], clips: ["walk"], mirrors: true });
// placement gap between jointed and joint-less bakes, per facing
for (const [B, items] of [["A", [sword, bow]], ["B", [sword, shield]]] as const) {
  const b = scaleBody(await body(B));
  const f = (jl: boolean) => Object.fromEntries(b.B.rows.map((d: string) => [d, { body: cell(b, d), ...(jl ? {} : { points: points(b, d) }) }]));
  metrics[`4-gap-${B}`] = items.map((it) => {
    const j = bakeStow(it, "right", f(false) as any), n = bakeStow(it, "right", f(true) as any);
    return Object.fromEntries(Object.keys(j).map((d) => [d, [(n as any)[d].at.x - (j as any)[d].at.x, (n as any)[d].at.y - (j as any)[d].at.y]]));
  });
}
// Palette after the production snap (stow-generate.ts snapToPalette) against the held art's colors: the raw masters of
// the phase 1 calls, so the mean error is what the `palette` check sees.
metrics.snap = {};
for (const id of ["T1-sword-s7", "T1-axe-s7", "T1-bow-s7", "T1-shield-s7", "T1-greatsword-s7"]) {
  const raw = trim(await load(new URL(`${id}-item.png`, L))), input = await load(new URL(`${id}-input.png`, L));
  const held = [...colorCounts([input]).keys()];
  const { image, meanError } = snapToPalette(raw, held);
  metrics.snap[id] = { held: held.length, before: colorCounts([raw]).size, after: colorCounts([image]).size, meanError: +meanError.toFixed(1) };
}
// A synthetic kite shield (20 wide, 40 tall: box ratio 0.5) is wide by its widest row.
{
  const kite = makeImg(20, 40);
  for (let y = 0; y < 40; y++) { const half = y < 14 ? 10 : Math.max(1, Math.round(10 * (1 - (y - 14) / 26))); for (let x = 10 - half; x < 10 + half; x++) kite.data.set(x === 10 - half || x === 9 + half ? [70, 70, 80, 255] : [140, 90, 40, 255], (y * 20 + x) * 4); }
  metrics.kiteWide = isWide(kite);
  await run("3-sword-kite-B", { body: "B", items: [{ master: sword, hand: "right" }, { master: kite, hand: "left" }], clips: ["walk"], mirrors: true });
}
writeFileSync(new URL("../phase2/metrics.json", import.meta.url), JSON.stringify(metrics, null, 1));
console.log(JSON.stringify(metrics.snap), "kite wide:", metrics.kiteWide);
for (const [k, v] of Object.entries(metrics)) if (v?.facings) { const flagged = Object.entries(v.facings).flatMap(([d, fs]: any) => fs.flatMap((f: any, i: number) => (f?.checks?.length ? [`${d}#${i}:${f.checks}`] : []))); if (flagged.length) console.log(k, "checks", flagged.join(" ")); }
console.log(JSON.stringify(metrics.ratios), JSON.stringify(metrics.bodyH), JSON.stringify(metrics["4-gap-A"]), JSON.stringify(metrics["4-gap-B"]));
for (const [k, v] of Object.entries(metrics)) if (v?.overhang) console.log(k, "overhang", v.overhang);
