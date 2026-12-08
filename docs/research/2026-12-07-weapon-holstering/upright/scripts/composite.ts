// Compose generated upright items (live/<id>-item-snapped.png) on bench bodies: one front sprite (and optionally one
// side sprite) per item, tilted per facing and placed by a shoulder rule on the derived back joint, moved with the back
// joint through walk (and slash), drawn under the body from the front and side and over it from behind.
// Run from app/: node --experimental-transform-types --no-warnings ../docs/research/2026-12-07-weapon-holstering/upright/scripts/composite.ts
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { runCase } from "../../../../../app/scripts/bench.ts";
import {
  body, cellOf, restKp, frameKp, kpPx, backPt, cases, crop, over, sheet, makeImg, load, flipH, trim, axis, rotsprite,
  alpha, saveTo, components, type Img, type Body,
} from "./common.ts";

const L = new URL("../live/", import.meta.url);
const item = (id: string) => load(new URL(`${id}-item-snapped.png`, L));
const OVER = new Set(["north", "north-east", "north-west"]);
/** Tilt a vertical sprite so its top end leans toward screen side `s` (+1 right, -1 left) by `deg`. */
function tilt(spr: Img, deg: number, s: number): Img {
  if (!deg) return spr;
  for (const d of [deg, -deg]) {
    const r = rotsprite(spr, d);
    const a = axis(r);
    const top = a.lo.y < a.hi.y ? a.lo : a.hi;
    if (Math.sign(top.x - a.c.x) === s) return r;
  }
  throw new Error("tilt");
}
function backEdge(im: Img, y: number, dir: string) {
  const xs: number[] = [];
  for (let x = 0; x < im.w; x++) if (alpha(im, x, y) >= 128) xs.push(x);
  return /east/.test(dir) ? Math.min(...xs) : Math.max(...xs);
}
interface Spec { body: string; front: string; side?: string; slant: number; shield?: boolean; out?: number; clips: string[]; cape?: string; dirs: string[] }
const SPECS: Record<string, Spec> = {
  sword: { body: "A", front: "T1-sword-s7", side: "T4-sword-side-s7", slant: 30, clips: ["walk", "slash"], cape: "a-cape", dirs: ["south", "east", "north"] },
  "sword-noside": { body: "A", front: "T1-sword-s7", slant: 30, clips: ["walk", "slash"], cape: "a-cape", dirs: ["south", "east", "north"] },
  "sword-35": { body: "A", front: "T1-sword-s7", side: "T4-sword-side-s7", slant: 35, clips: ["walk", "slash"], cape: "a-cape", dirs: ["south", "east", "north"] },
  "axe-up": { body: "A", front: "T1-axe-s7", slant: 0, clips: ["walk", "slash"], dirs: ["south", "east", "north"] },
  "bow-up": { body: "A", front: "T1-bow-s7", slant: 0, clips: ["walk", "slash"], dirs: ["south", "east", "north"] },
  "greatsword-up": { body: "B", front: "T1-greatsword-s7", slant: 0, clips: ["walk"], dirs: ["south", "south-east", "east", "north-east", "north"] },
  "nsword-up": { body: "N", front: "T1-nsword-s7", slant: 0, clips: ["walk"], dirs: ["south", "east", "north"] },
  "sword-upright": { body: "A", front: "T1-sword-s7", side: "T4-sword-side-s7", slant: 0, clips: ["walk", "slash"], cape: "a-cape", dirs: ["south", "east", "north"] },
  axe: { body: "A", front: "T1-axe-s7", slant: 30, clips: ["walk", "slash"], dirs: ["south", "east", "north"] },
  bow: { body: "A", front: "T1-bow-s7", slant: 30, clips: ["walk", "slash"], dirs: ["south", "east", "north"] },
  shield: { body: "B", front: "T1-shield-s7", side: "T4-shield-side-s7", slant: 0, shield: true, clips: ["walk"], dirs: ["south", "south-east", "east", "north-east", "north"] },
  "shield-noside": { body: "B", front: "T1-shield-s7", slant: 0, shield: true, clips: ["walk"], dirs: ["south", "south-east", "east", "north-east", "north"] },
  greatsword: { body: "B", front: "T1-greatsword-s7", slant: 30, clips: ["walk"], dirs: ["south", "south-east", "east", "north-east", "north"] },
  nsword: { body: "N", front: "T1-nsword-s7", slant: 30, clips: ["walk"], dirs: ["south", "east", "north"] },
};
async function capeOf(id: string) {
  const c = cases.find((x) => x.id === id)! as any;
  const r = await runCase(c);
  return new Map<string, Img>(r.cells.map((x: any) => [x.key, x.layer]));
}
const out: any = {};
const zoom: Record<string, Img[]> = {};
for (const [name, sp] of Object.entries(SPECS)) {
  const B: Body = await body(sp.body);
  const F = await item(sp.front);
  const S = sp.side ? await item(sp.side) : F;
  const cape = sp.cape ? await capeOf(sp.cape) : undefined;
  const kps = (dir: string, key: string) => key === "rest" ? restKp(B, dir) : frameKp(B, key.split("/")[0], dir, +key.split("/")[1]);
  const bodyIm = (dir: string, key: string) => key === "rest" ? cellOf(B, dir) : cellOf(B, dir, key);
  const rows: Img[][] = [];
  const stats: any = {};
  for (const dir of sp.dirs) {
    const k0 = kps(dir, "rest");
    const b0 = backPt(B, k0)!;
    const rs = kpPx(B, k0, "RIGHT SHOULDER")!;
    const side = /^(east|west)$/.test(dir);
    // Seen from behind the item shows as drawn; from the front it is mirrored (the far side of the same object).
    let spr: Img, at: { x: number; y: number };
    const L0 = axis(F).len;
    if (side) {
      spr = S;
      const cx = backEdge(cellOf(B, dir), Math.round(b0.y), dir);
      at = { x: Math.round(cx - spr.w / 2), y: Math.round(rs.y - 0.3 * L0) };
    } else if (!sp.slant && sp.shield) {
      spr = OVER.has(dir) ? F : flipH(F);
      at = { x: Math.round(b0.x - spr.w / 2), y: Math.round(b0.y - spr.h / 2) };
    } else {
      // Seen from behind the item shows as drawn; from the front it is mirrored (the far side of the same object).
      const s = Math.sign(rs.x - b0.x) || 1;
      const lean = tilt(F, sp.slant, OVER.has(dir) ? s : -s);
      spr = OVER.has(dir) ? lean : flipH(lean);
      // The top end sits just outside the hand-side shoulder, about a third of the item above it, clear of the head.
      const a = axis(spr);
      const top = a.lo.y < a.hi.y ? a.lo : a.hi;
      const T = { x: rs.x + s * (sp.out ?? 1), y: rs.y - 0.3 * L0 };
      at = { x: Math.round(T.x - top.x), y: Math.round(T.y - top.y) };
    }
    for (const clip of sp.clips) {
      const keys = ["rest", ...B.cols.filter((c) => c.startsWith(clip + "/"))];
      const row: Img[] = [];
      const vis: number[] = [];
      for (const key of keys) {
        const bf = backPt(B, kps(dir, key))!;
        const dx = Math.round(bf.x) - Math.round(b0.x), dy = Math.round(bf.y) - Math.round(b0.y);
        const bi = bodyIm(dir, key);
        const cp = cape?.get(key === "rest" ? `rest/${dir}/0` : `${clip}/${dir}/${key.split("/")[1]}`);
        let o = makeImg(B.N, B.N);
        if (OVER.has(dir)) { o = over(o, bi); if (cp) o = over(o, cp); o = over(o, spr, at.x + dx, at.y + dy); }
        else { o = over(o, spr, at.x + dx, at.y + dy); o = over(o, bi); if (cp) o = over(o, cp); }
        row.push(o);
        let n = 0;
        for (let y = 0; y < spr.h; y++) for (let x = 0; x < spr.w; x++) if (alpha(spr, x, y) && (OVER.has(dir) || alpha(bi, x + at.x + dx, y + at.y + dy) < 128)) n++;
        vis.push(n);
      }
      rows.push(row);
      stats[`${clip}/${dir}`] = { visible: `${Math.min(...vis)}-${Math.max(...vis)}`, of: components(spr).reduce((n, c) => n + c.length, 0) };
      if (clip === sp.clips[0]) (zoom[name] ??= []).push(row[0], row[3] ?? row[1]);
    }
  }
  out[name] = stats;
  await saveTo(`live/composite-${name}.png`, sheet(rows, sp.body === "N" ? 2 : 3));
}
writeFileSync(new URL("composite.json", L), JSON.stringify(out, null, 1));
for (const [name, ims] of Object.entries(zoom)) await saveTo(`live/zoom-${name}.png`, sheet([ims], name.startsWith("nsword") ? 3 : 5));
console.log(JSON.stringify(out));
