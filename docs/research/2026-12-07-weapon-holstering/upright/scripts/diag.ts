// Diagonal by rotsprite (from the generated upright item) vs diagonal drawn by PixelLab (T5), and the shield side view
// by generation (T4) vs a nearest-neighbor horizontal squash.
import { load, sheet, saveTo, rotsprite, rotNearest, makeImg, px, type Img } from "./common.ts";
const L = new URL("../live/", import.meta.url);
const it = (id: string) => load(new URL(`${id}-item-snapped.png`, L));
const squash = (im: Img, f: number): Img => {
  const w = Math.max(3, Math.round(im.w * f)), o = makeImg(w, im.h);
  for (let y = 0; y < im.h; y++) for (let x = 0; x < w; x++) { const sx = Math.min(im.w - 1, Math.floor((x + 0.5) / f)); o.data.set(im.data.subarray(px(im, sx, y), px(im, sx, y) + 4), px(o, x, y)); }
  return o;
};
const rows: Img[][] = [];
for (const k of ["sword", "bow"]) { const u = await it(`T1-${k}-s7`); rows.push([u, rotNearest(u, 35), rotsprite(u, 35), await it(`T5-${k}-diagonal-s7`)]); }
const sh = await it("T1-shield-s7");
rows.push([sh, squash(sh, 0.35), await it("T4-shield-side-s7")]);
await saveTo("live/diagonal-and-side-compare.png", sheet(rows, 6));
