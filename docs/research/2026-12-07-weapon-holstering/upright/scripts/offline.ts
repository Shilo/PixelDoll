// Offline spike (free): build an upright stowed look from the held item's own Standing pixels, place it on the derived
// back joint per facing, and composite walk and slash frames with depth ordering (under the body from the front and the
// side, over it from behind). Compares against the current baked-cut stowed look (live-tests-2 FAs11) moved the same way.
// Run from app/: node --experimental-transform-types --no-warnings ../docs/research/2026-12-07-weapon-holstering/upright/scripts/offline.ts
import { readFileSync, writeFileSync } from "node:fs";
import { runCase } from "../../../../../app/scripts/bench.ts";
import {
  body, cellOf, restKp, frameKp, kpPx, backPt, cases, crop, over, sheet, makeImg, load, flipH, palette,
  saveTo, axis, trim, dihedral, rotsprite, rotNearest, alpha, px, components, type Img, type Body, type P,
} from "./common.ts";

const DIRS = ["south", "east", "north"] as const;
type Dir = (typeof DIRS)[number];
const A = await body("A");

async function padded(id: string) {
  const c = cases.find((x) => x.id === id)! as any;
  const r = await runCase(c);
  const m = new Map<string, Img>();
  for (const cell of r.cells) m.set(cell.key, cell.layer);
  return { pad: c.pad as number, m };
}

/** Keep the largest part plus parts within `gap` px (drops stray specks, keeps a pommel cut off by the hand). */
function bigParts(im: Img, gap = 4): Img {
  const comps = components(im).sort((a, b) => b.length - a.length);
  if (!comps.length) return im;
  const keep = new Set(comps[0]);
  const near = (c: number[]) => c.some((p) => [...keep].some((q) => Math.abs((p % im.w) - (q % im.w)) <= gap && Math.abs(((p / im.w) | 0) - ((q / im.w) | 0)) <= gap));
  let grew = true;
  const rest = comps.slice(1);
  while (grew) { grew = false; for (let i = rest.length - 1; i >= 0; i--) if (near(rest[i])) { rest[i].forEach((p) => keep.add(p)); rest.splice(i, 1); grew = true; } }
  const o = makeImg(im.w, im.h);
  for (const p of keep) o.data.set(im.data.subarray(p * 4, p * 4 + 4), p * 4);
  return o;
}

/** Vertical item (axis ~ vertical): fill empty or thin rows between parts by copying the nearest full row, the hand's
 *  gap over a grip. Crude on purpose: the point is to see whether a cheap fill is good enough. */
function bridgeRows(im: Img): { im: Img; filled: number } {
  const o: Img = { w: im.w, h: im.h, data: new Uint8ClampedArray(im.data) };
  const count = (y: number) => { let n = 0; for (let x = 0; x < im.w; x++) if (alpha(im, x, y)) n++; return n; };
  const rows = [...Array(im.h).keys()];
  const filledRows = rows.filter((y) => count(y) > 0);
  const y0 = filledRows[0], y1 = filledRows[filledRows.length - 1];
  let filled = 0;
  for (let y = y0; y <= y1; y++) {
    if (count(y) > 0) continue;
    let up = y - 1; while (up >= y0 && count(up) === 0) up--;
    let dn = y + 1; while (dn <= y1 && count(dn) === 0) dn++;
    const src = y - up <= dn - y ? up : dn;
    for (let x = 0; x < im.w; x++) if (alpha(im, x, src)) { o.data.set(im.data.subarray(px(im, x, src), px(im, x, src) + 4), px(o, x, y)); filled++; }
  }
  return { im: o, filled };
}

/** Upright source from the held south (front) Standing art: hilt end (nearest the hand) up. Returns the vertical
 *  version (rotsprite), its gap-bridged version and the angle used. */
function upright(held: Img, hand: P) {
  const a = axis(held);
  const dl = Math.hypot(a.lo.x - hand.x, a.lo.y - hand.y), dh = Math.hypot(a.hi.x - hand.x, a.hi.y - hand.y);
  const top = dl < dh ? a.lo : a.hi, bot = dl < dh ? a.hi : a.lo;
  // angle of bottom->top vector from straight up, clockwise on screen
  const cur = (Math.atan2(top.x - bot.x, -(top.y - bot.y)) * 180) / Math.PI;
  const item = trim(bigParts(held));
  const vert = rotsprite(item, -cur);
  return { vert, cur, bridged: bridgeRows(vert) };
}

/** The closest lossless orientation (quarter turns and flips) to a hilt-up diagonal "\" (south) for each source. */
function losslessDiag(held: Img, hand: P) {
  const item = trim(bigParts(held));
  const a = axis(held);
  const dl = Math.hypot(a.lo.x - hand.x, a.lo.y - hand.y), dh = Math.hypot(a.hi.x - hand.x, a.hi.y - hand.y);
  const top = dl < dh ? a.lo : a.hi, bot = dl < dh ? a.hi : a.lo;
  const v = { x: top.x - bot.x, y: top.y - bot.y }; // bottom -> top
  // want top-left: v ~ (-1,-1). Try 8 transforms of v.
  let best: { k: number; f: boolean; s: number } | undefined;
  for (let k = 0; k < 4; k++) for (const f of [false, true]) {
    let w = { ...v };
    for (let i = 0; i < k; i++) w = { x: -w.y, y: w.x };
    if (f) w.x = -w.x;
    const s = (-w.x - w.y) / Math.hypot(w.x, w.y);
    if (!best || s > best.s) best = { k, f, s };
  }
  return dihedral(item, best!.k, best!.f);
}

// ----- placement and composition -----
const N = A.N;
const bodyCell = (dir: Dir, key: string) => key === "rest" ? cellOf(A, dir) : cellOf(A, dir, key);
const kps = (dir: Dir, key: string) => key === "rest" ? restKp(A, dir) : frameKp(A, key.split("/")[0], dir, +key.split("/")[1]);
const back = (dir: Dir, key: string) => backPt(A, kps(dir, key))!;
/** Column of the body's back edge at row y (east faces right: the back is the leftmost opaque px). */
function backEdge(im: Img, y: number, dir: Dir) {
  const xs: number[] = []; for (let x = 0; x < im.w; x++) if (alpha(im, x, y) >= 128) xs.push(x);
  return dir === "east" ? Math.min(...xs) : Math.max(...xs);
}
/** Per facing, the stowed sprite and its offset in the Standing cell. South: "\" hilt over the character's right
 *  shoulder (viewer's left), under the body. North: mirrored "/", over the body. East: as south, its centre on the
 *  back edge, under the body. `slant` = degrees from vertical. */
function lookFor(vert: Img, slant: number) {
  const south = slant ? rotsprite(vert, -slant) : vert;
  const north = flipH(south);
  const east = slant ? rotsprite(vert, -Math.round(slant / 2)) : vert;
  return { south, north, east } as Record<Dir, Img>;
}
function place(spr: Img, dir: Dir) {
  const b = back(dir, "rest");
  let cx = b.x;
  if (dir === "east") cx = backEdge(cellOf(A, dir), Math.round(b.y), dir) + 1;
  // centre slightly above the back joint so the top end clears the shoulder
  return { x: Math.round(cx - spr.w / 2), y: Math.round(b.y - spr.h / 2 - 2) };
}
const Z: Record<Dir, "under" | "over"> = { south: "under", east: "under", north: "over" };
function compose(bodyIm: Img, layer: Img, dx: number, dy: number, dir: Dir, cape?: Img) {
  let o = makeImg(N, N);
  if (Z[dir] === "under") { o = over(o, layer, dx, dy); o = over(o, bodyIm); if (cape) o = over(o, cape); }
  else { o = over(o, bodyIm); if (cape) o = over(o, cape); o = over(o, layer, dx, dy); }
  return o;
}
/** Cut-edge exposure of a baked-cut layer: layer px whose neighbour was hidden by the body at Standing (the cut) and,
 *  after moving with the back joint, is no longer covered by the body in this frame. Those are visible gaps. */
function cutExposure(layer: Img, rest: Img, frame: Img, dx: number, dy: number) {
  let n = 0;
  for (let y = 0; y < layer.h; y++) for (let x = 0; x < layer.w; x++) {
    if (!alpha(layer, x, y)) continue;
    for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const qx = x + ox, qy = y + oy;
      if (alpha(layer, qx, qy) || alpha(rest, qx, qy) < 128) continue; // not a cut neighbour
      if (alpha(frame, qx + dx, qy + dy) < 128) { n++; break; }
    }
  }
  return n;
}
const visible = (layer: Img, frame: Img, dx: number, dy: number, dir: Dir) => {
  let n = 0;
  for (let y = 0; y < layer.h; y++) for (let x = 0; x < layer.w; x++)
    if (alpha(layer, x, y) && (Z[dir] === "over" || alpha(frame, x + dx, y + dy) < 128)) n++;
  return n;
};

const frames = (clip: string) => A.cols.filter((c) => c.startsWith(clip + "/"));
const out: any = {};
const capeLayers = await padded("a-cape");
const capeAt = (dir: Dir, key: string) => capeLayers.m.get(key === "rest" ? `rest/${dir}/0` : `${key.split("/")[0]}/${dir}/${key.split("/")[1]}`);

const sheets: Img[][] = [];
const comps: Record<string, Record<string, Img>> = {};
const keep = (v: string, k: string, im: Img) => ((comps[v] ??= {})[k] = im);
for (const id of ["a-sword96", "a-axe96", "a-bow96"]) {
  const { pad, m } = await padded(id);
  const held = crop(m.get("rest/south/0")!, 0, 0, N + 2 * pad, N + 2 * pad);
  const handS = kpPx(A, restKp(A, "south"), "RIGHT ARM")!;
  const hand = { x: handS.x + pad, y: handS.y + pad };
  const up = upright(held, hand);
  const diag = losslessDiag(held, hand);
  const nn = rotNearest(trim(bigParts(held)), -up.cur);
  out[id] = { heldAngle: Math.round(up.cur), heldParts: components(trim(held)).length, bridgedPx: up.bridged.filled, vertLen: up.vert.h };
  // source strip: held, lossless diagonal, nearest vertical, rotsprite vertical, bridged vertical
  sheets.push([trim(held, 1), diag, nn, up.vert, up.bridged.im]);
  await saveTo(`offline/${id}-sources.png`, sheet([[trim(held, 1), diag, nn, up.vert, up.bridged.im]], 6));

  const variants: Record<string, Record<Dir, Img>> = {
    "lossless-diag": { south: diag, north: flipH(diag), east: rotsprite(up.bridged.im, -10) },
    "upright-0": lookFor(up.bridged.im, 0),
    "slant-20": lookFor(up.bridged.im, 20),
  };
  for (const [vn, look] of Object.entries(variants)) {
    const rows: Img[][] = [];
    const stats: any = {};
    for (const dir of DIRS) {
      const spr = look[dir];
      const at = place(spr, dir);
      const b0 = back(dir, "rest");
      for (const clip of ["walk", "slash"]) {
        const row: Img[] = [];
        const vis: number[] = [];
        for (const key of ["rest", ...frames(clip)]) {
          const bf = back(dir, key);
          const dx = Math.round(bf.x) - Math.round(b0.x), dy = Math.round(bf.y) - Math.round(b0.y);
          const bodyIm = bodyCell(dir, key);
          const im = compose(bodyIm, spr, at.x + dx, at.y + dy, dir, capeAt(dir, key));
          row.push(im);
          keep(`${id}:${vn}`, `${dir}:${key}`, im);
          vis.push(visible(spr, bodyIm, at.x + dx, at.y + dy, dir));
        }
        rows.push(row);
        stats[`${clip}/${dir}`] = { visMin: Math.min(...vis), visMax: Math.max(...vis) };
      }
    }
    out[id][vn] = stats;
    await saveTo(`offline/${id}-${vn}-walk-slash.png`, sheet(rows, 3));
  }
}

// ----- current approach: the baked-cut FAs11 stowed look, moved the same way -----
const L2 = new URL("../../live-tests-2/", import.meta.url);
const cur: any = {};
const rows: Img[][] = [];
for (const dir of DIRS) {
  const layer = await load(new URL(`FAs11-${dir}-layer.png`, L2));
  const b0 = back(dir, "rest");
  const rest = cellOf(A, dir);
  for (const clip of ["walk", "slash"]) {
    const row: Img[] = [];
    const exp: number[] = [];
    for (const key of ["rest", ...frames(clip)]) {
      const bf = back(dir, key);
      const dx = Math.round(bf.x) - Math.round(b0.x), dy = Math.round(bf.y) - Math.round(b0.y);
      const fr = bodyCell(dir, key);
      const im = compose(fr, layer, dx, dy, dir, capeAt(dir, key));
      row.push(im);
      keep(`current`, `${dir}:${key}`, im);
      exp.push(Z[dir] === "under" ? cutExposure(layer, rest, fr, dx, dy) : 0);
    }
    rows.push(row);
    cur[`${clip}/${dir}`] = { cutExposedMax: Math.max(...exp), cutExposedSum: exp.reduce((a, b) => a + b, 0), frames: exp.length };
  }
}
out.currentFAs11 = cur;
await saveTo(`offline/current-FAs11-walk-slash.png`, sheet(rows, 3));
const ZK = ["south:rest", "south:slash/3", "east:rest", "east:walk/2", "east:walk/3", "east:slash/4", "north:rest", "north:slash/4"];
const zoomRow = (v: string) => ZK.map((k) => crop(comps[v][k], 8, 0, 48, 64));
await saveTo("offline/zoom-sword.png", sheet([zoomRow("current"), ...["lossless-diag", "slant-20", "upright-0"].map((v) => zoomRow(`a-sword96:${v}`))], 5));
for (const id of ["a-axe96", "a-bow96"]) await saveTo(`offline/zoom-${id.slice(2, -2)}.png`, sheet(["lossless-diag", "slant-20", "upright-0"].map((v) => zoomRow(`${id}:${v}`)), 5));
writeFileSync(new URL("../offline/offline.json", import.meta.url), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 0));
