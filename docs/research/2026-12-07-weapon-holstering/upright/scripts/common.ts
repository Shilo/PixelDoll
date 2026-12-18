// Shared helpers for the upright stowed-look spike. Reuses live-tests-2's bench loaders and image helpers.
import { writeFileSync } from "node:fs";
import { encodePngBytes } from "../../../../../app/src/lib/image/pngraw.ts";
export * from "../../live-tests-2/lib.ts";
import { makeImg, type Img } from "../../live-tests-2/lib.ts";

export const UP = new URL("../", import.meta.url);
export const saveTo = async (rel: string, im: Img) =>
  writeFileSync(new URL(rel, UP), await encodePngBytes(im));

export const px = (im: Img, x: number, y: number) => (y * im.w + x) * 4;
export const alpha = (im: Img, x: number, y: number) =>
  x < 0 || y < 0 || x >= im.w || y >= im.h ? 0 : im.data[px(im, x, y) + 3];
export const clone = (im: Img): Img => ({ w: im.w, h: im.h, data: new Uint8ClampedArray(im.data) });
export const pts = (im: Img) => {
  const o: { x: number; y: number }[] = [];
  for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) if (alpha(im, x, y) >= 128) o.push({ x, y });
  return o;
};
/** Principal axis: centroid, angle (radians, image coords, y down) and the two end points along it. */
export function axis(im: Img) {
  const ps = pts(im);
  const c = { x: ps.reduce((n, p) => n + p.x, 0) / ps.length, y: ps.reduce((n, p) => n + p.y, 0) / ps.length };
  let xx = 0, xy = 0, yy = 0;
  for (const p of ps) { const u = p.x - c.x, v = p.y - c.y; xx += u * u; xy += u * v; yy += v * v; }
  const th = 0.5 * Math.atan2(2 * xy, xx - yy);
  const t = ps.map((p) => (p.x - c.x) * Math.cos(th) + (p.y - c.y) * Math.sin(th));
  const lo = Math.min(...t), hi = Math.max(...t);
  const at = (s: number) => ({ x: c.x + s * Math.cos(th), y: c.y + s * Math.sin(th) });
  return { c, th, lo: at(lo), hi: at(hi), len: hi - lo + 1, n: ps.length };
}
/** Crop to the opaque box with a margin. */
export function trim(im: Img, m = 0): Img {
  let x0 = im.w, y0 = im.h, x1 = -1, y1 = -1;
  for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) if (im.data[px(im, x, y) + 3]) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  const o = makeImg(x1 - x0 + 1 + 2 * m, y1 - y0 + 1 + 2 * m);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) o.data.set(im.data.subarray(px(im, x, y), px(im, x, y) + 4), px(o, x - x0 + m, y - y0 + m));
  return o;
}
/** Lossless dihedral transforms: k quarter turns clockwise, then an optional horizontal flip. */
export function dihedral(im: Img, k: number, flip: boolean): Img {
  let cur = im;
  for (let i = 0; i < k; i++) {
    const o = makeImg(cur.h, cur.w);
    for (let y = 0; y < cur.h; y++) for (let x = 0; x < cur.w; x++)
      o.data.set(cur.data.subarray(px(cur, x, y), px(cur, x, y) + 4), px(o, cur.h - 1 - y, x));
    cur = o;
  }
  if (flip) {
    const o = makeImg(cur.w, cur.h);
    for (let y = 0; y < cur.h; y++) for (let x = 0; x < cur.w; x++)
      o.data.set(cur.data.subarray(px(cur, x, y), px(cur, x, y) + 4), px(o, cur.w - 1 - x, y));
    cur = o;
  }
  return cur;
}
const same = (a: Img, i: number, j: number) => a.data[i] === a.data[j] && a.data[i + 1] === a.data[j + 1] && a.data[i + 2] === a.data[j + 2] && a.data[i + 3] === a.data[j + 3];
/** Scale2x (EPX), the edge-aware 2x upscale RotSprite builds on. */
export function scale2x(im: Img): Img {
  const o = makeImg(im.w * 2, im.h * 2);
  const at = (x: number, y: number) => px(im, Math.max(0, Math.min(im.w - 1, x)), Math.max(0, Math.min(im.h - 1, y)));
  for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) {
    const P = at(x, y), A = at(x, y - 1), B = at(x + 1, y), C = at(x - 1, y), D = at(x, y + 1);
    let o1 = P, o2 = P, o3 = P, o4 = P;
    if (same(im, C, A) && !same(im, C, D) && !same(im, A, B)) o1 = A;
    if (same(im, A, B) && !same(im, A, C) && !same(im, B, D)) o2 = B;
    if (same(im, D, C) && !same(im, D, B) && !same(im, C, A)) o3 = C;
    if (same(im, B, D) && !same(im, B, A) && !same(im, D, C)) o4 = D;
    o.data.set(im.data.subarray(o1, o1 + 4), px(o, 2 * x, 2 * y));
    o.data.set(im.data.subarray(o2, o2 + 4), px(o, 2 * x + 1, 2 * y));
    o.data.set(im.data.subarray(o3, o3 + 4), px(o, 2 * x, 2 * y + 1));
    o.data.set(im.data.subarray(o4, o4 + 4), px(o, 2 * x + 1, 2 * y + 1));
  }
  return o;
}
/** RotSprite-style rotation by `deg` (clockwise on screen) about the image center: Scale2x three times (8x), nearest
 *  rotation sampled at each output pixel's center. Output keeps only colors of the input (exact palette), so recolor
 *  by material ramps still applies. The canvas grows to fit. */
export function rotsprite(im: Img, deg: number): Img {
  const big = scale2x(scale2x(scale2x(im)));
  const r = (deg * Math.PI) / 180, cs = Math.cos(r), sn = Math.sin(r);
  const W = Math.ceil(Math.abs(im.w * cs) + Math.abs(im.h * sn)) + 2, H = Math.ceil(Math.abs(im.w * sn) + Math.abs(im.h * cs)) + 2;
  const o = makeImg(W, H);
  const cx = im.w / 2, cy = im.h / 2;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = x + 0.5 - W / 2, v = y + 0.5 - H / 2;
    // inverse rotation into source space
    const sx = cx + u * cs + v * sn, sy = cy - u * sn + v * cs;
    const bx = Math.floor(sx * 8), by = Math.floor(sy * 8);
    if (bx < 0 || by < 0 || bx >= big.w || by >= big.h) continue;
    const s = px(big, bx, by);
    if (big.data[s + 3]) o.data.set(big.data.subarray(s, s + 4), px(o, x, y));
  }
  return trim(o);
}
/** Plain nearest-neighbor rotation, for comparison. */
export function rotNearest(im: Img, deg: number): Img {
  const r = (deg * Math.PI) / 180, cs = Math.cos(r), sn = Math.sin(r);
  const W = Math.ceil(Math.abs(im.w * cs) + Math.abs(im.h * sn)) + 2, H = Math.ceil(Math.abs(im.w * sn) + Math.abs(im.h * cs)) + 2;
  const o = makeImg(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = x + 0.5 - W / 2, v = y + 0.5 - H / 2;
    const sx = Math.floor(im.w / 2 + u * cs + v * sn), sy = Math.floor(im.h / 2 - u * sn + v * cs);
    if (sx < 0 || sy < 0 || sx >= im.w || sy >= im.h) continue;
    const s = px(im, sx, sy);
    if (im.data[s + 3]) o.data.set(im.data.subarray(s, s + 4), px(o, x, y));
  }
  return trim(o);
}
