// Shared helpers for the holstering round 2 live tests: bench bodies, held items, image ops, packing, extraction, metrics
// and a paid-call ledger that refuses to resend any test id it has a record for.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  decodePngBytes,
  encodePngBytes,
} from "../../../../app/src/lib/image/pngraw.ts";
import { makeImg, type Img } from "../../../../app/src/lib/image/png.ts";
import { toChroma } from "../../../../app/src/lib/image/chroma.ts";
import { bandOf, extractCell } from "../../../../app/src/lib/items/items.ts";
import { fromApi } from "../../../../app/src/lib/rig/poses.ts";
import { runCase } from "../../../../app/scripts/bench.ts";
import { api, balance } from "../live-tests/api.ts";

export { makeImg, type Img, toChroma, balance };
export const OUT = new URL("./", import.meta.url);
const FIX = new URL("../../../../app/test/fixtures/bench/", import.meta.url);
export const cases = JSON.parse(
  readFileSync(new URL("cases.json", FIX), "utf8"),
) as { id: string; body: string }[];
export type P = { x: number; y: number };
export type Kp = { label: string; x: number; y: number };

export const load = async (u: URL | string) =>
  decodePngBytes(new Uint8Array(readFileSync(u)));
export const save = async (name: string, im: Img) =>
  writeFileSync(new URL(name, OUT), await encodePngBytes(im));
export const has = (name: string) => existsSync(new URL(name, OUT));

// ---------- bodies ----------
export interface Body {
  name: string;
  N: number;
  rows: string[];
  cols: string[];
  rig: any;
  sheet: Img;
}
const bodies: Record<string, Body> = {};
export async function body(name: string): Promise<Body> {
  if (bodies[name]) return bodies[name];
  const j = JSON.parse(readFileSync(new URL(`body${name}.json`, FIX), "utf8"));
  const sheet = await load(new URL(`body${name}.png`, FIX));
  return (bodies[name] = {
    name,
    N: j.rig.cell.w,
    rows: j.rows,
    cols: j.cols,
    rig: j.rig,
    sheet,
  });
}
export const cellOf = (b: Body, dir: string, col = "rest") =>
  crop(b.sheet, b.cols.indexOf(col) * b.N, b.rows.indexOf(dir) * b.N, b.N, b.N);
export const restKp = (b: Body, dir: string): Kp[] => b.rig.rest[dir].keypoints;
export const frameKp = (b: Body, anim: string, dir: string, i: number): Kp[] =>
  b.rig.animations.find((a: any) => a.id === anim).sources[dir].keypoints[i];
export const kpPx = (b: Body, ks: Kp[], l: string): P | undefined => {
  const k = ks.find((q) => q.label === l);
  return k && { x: k.x * b.N, y: k.y * b.N };
};
/** Derived back joint: `t` of the way from NECK to the hip midpoint (round 1 used 0.35). */
export const backPt = (b: Body, ks: Kp[], t = 0.35): P | undefined => {
  const n = kpPx(b, ks, "NECK"),
    l = kpPx(b, ks, "LEFT HIP"),
    r = kpPx(b, ks, "RIGHT HIP");
  if (!n || !l || !r) return undefined;
  return {
    x: n.x + t * ((l.x + r.x) / 2 - n.x),
    y: n.y + t * ((l.y + r.y) / 2 - n.y),
  };
};

/** A bench case's extracted layers by `<clip>/<dir>/<i>` key (rest included), cropped back to the body cell if padded. */
export async function caseLayers(id: string) {
  const c = cases.find((x) => x.id === id)! as any;
  const r = await runCase(c);
  const m = new Map<string, Img>();
  for (const cell of r.cells)
    m.set(
      cell.key,
      c.pad
        ? crop(
            cell.layer,
            c.pad,
            c.pad,
            cell.layer.w - 2 * c.pad,
            cell.layer.h - 2 * c.pad,
          )
        : cell.layer,
    );
  return m;
}

// ---------- image helpers ----------
export function crop(
  im: Img,
  x0: number,
  y0: number,
  w: number,
  h: number,
): Img {
  const o = makeImg(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const X = x0 + x,
        Y = y0 + y;
      if (X < 0 || Y < 0 || X >= im.w || Y >= im.h) continue;
      o.data.set(
        im.data.subarray((Y * im.w + X) * 4, (Y * im.w + X) * 4 + 4),
        (y * w + x) * 4,
      );
    }
  return o;
}
export function paste(dst: Img, src: Img, x0: number, y0: number) {
  for (let y = 0; y < src.h; y++)
    for (let x = 0; x < src.w; x++) {
      const X = x0 + x,
        Y = y0 + y;
      if (X < 0 || Y < 0 || X >= dst.w || Y >= dst.h) continue;
      const s = (y * src.w + x) * 4;
      if (src.data[s + 3])
        dst.data.set(src.data.subarray(s, s + 4), (Y * dst.w + X) * 4);
    }
}
export function over(dst: Img, src: Img, dx = 0, dy = 0): Img {
  const o: Img = { w: dst.w, h: dst.h, data: new Uint8ClampedArray(dst.data) };
  for (let y = 0; y < src.h; y++)
    for (let x = 0; x < src.w; x++) {
      const X = x + dx,
        Y = y + dy;
      if (X < 0 || Y < 0 || X >= o.w || Y >= o.h) continue;
      const s = (y * src.w + x) * 4,
        a = src.data[s + 3] / 255;
      if (!a) continue;
      const d = (Y * o.w + X) * 4;
      for (let c = 0; c < 3; c++)
        o.data[d + c] = src.data[s + c] * a + o.data[d + c] * (1 - a);
      o.data[d + 3] = Math.max(o.data[d + 3], src.data[s + 3]);
    }
  return o;
}
export const behind = (bodyIm: Img, layer: Img, dx = 0, dy = 0) =>
  over(over(makeImg(bodyIm.w, bodyIm.h), layer, dx, dy), bodyIm);
export const bounds = (im: Img) => {
  let x0 = im.w,
    y0 = im.h,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < im.h; y++)
    for (let x = 0; x < im.w; x++)
      if (im.data[(y * im.w + x) * 4 + 3] >= 128)
        [x0, y0, x1, y1] = [
          Math.min(x0, x),
          Math.min(y0, y),
          Math.max(x1, x),
          Math.max(y1, y),
        ];
  return { x0, y0, x1, y1 };
};
export const flipH = (im: Img) => {
  const o = makeImg(im.w, im.h);
  for (let y = 0; y < im.h; y++)
    for (let x = 0; x < im.w; x++)
      o.data.set(
        im.data.subarray((y * im.w + x) * 4, (y * im.w + x) * 4 + 4),
        (y * im.w + im.w - 1 - x) * 4,
      );
  return o;
};
export const scaleUp = (im: Img, s: number) => {
  const o = makeImg(im.w * s, im.h * s);
  for (let y = 0; y < o.h; y++)
    for (let x = 0; x < o.w; x++)
      o.data.set(
        im.data.subarray(
          (((y / s) | 0) * im.w + ((x / s) | 0)) * 4,
          (((y / s) | 0) * im.w + ((x / s) | 0)) * 4 + 4,
        ),
        (y * o.w + x) * 4,
      );
  return o;
};
/** Contact sheet on a dark checker, every cell scaled by s; rows may differ in height. */
export function sheet(rows: Img[][], s: number): Img {
  const g = 2 * s;
  rows = rows.filter((r) => r.length);
  const rowH = rows.map((r) => Math.max(...r.map((c) => c.h)) * s);
  const W = Math.max(
    ...rows.map((r) => r.reduce((n, c) => n + c.w * s + g, g)),
  );
  const o = makeImg(
    W,
    rowH.reduce((n, h) => n + h + g, g),
  );
  for (let i = 0; i < o.data.length; i += 4) o.data.set([24, 24, 30, 255], i);
  let oy = g;
  rows.forEach((row, r) => {
    let ox = g;
    for (const im of row) {
      for (let y = 0; y < im.h * s; y++)
        for (let x = 0; x < im.w * s; x++) {
          const si = (Math.floor(y / s) * im.w + Math.floor(x / s)) * 4,
            a = im.data[si + 3] / 255;
          const bg = (((x / s) >> 3) + ((y / s) >> 3)) & 1 ? 52 : 46;
          const di = ((oy + y) * o.w + ox + x) * 4;
          for (let k = 0; k < 3; k++)
            o.data[di + k] = im.data[si + k] * a + bg * (1 - a);
          o.data[di + 3] = 255;
        }
      ox += im.w * s + g;
    }
    oy += rowH[r] + g;
  });
  return o;
}
export const b64 = async (im: Img) => ({
  type: "base64",
  base64: Buffer.from(await encodePngBytes(im)).toString("base64"),
  format: "png",
});
export const decodeB64 = (s: string) =>
  decodePngBytes(
    new Uint8Array(
      Buffer.from(String(s).replace(/^data:image\/\w+;base64,/, ""), "base64"),
    ),
  );

// ---------- packing facings into one canvas ----------
export interface Layout {
  N: number;
  CW: number;
  dirs: string[];
  wx: Record<string, number>;
  /** extra transparent panel width appended at the right (sidecar reference) */
  extra?: number;
  H?: number;
}
/** Windows of width CW centered on each facing's body, shifted toward the back for side-ish facings. */
export function layout(b: Body, dirs: string[], CW: number, extra = 0): Layout {
  const wx: Record<string, number> = {};
  for (const d of dirs) {
    const bb = bounds(cellOf(b, d));
    const cx = Math.round((bb.x0 + bb.x1 + 1) / 2);
    const backShift = /east/.test(d)
      ? Math.round(CW * 0.1)
      : /west/.test(d)
        ? -Math.round(CW * 0.1)
        : 0;
    wx[d] = Math.max(0, Math.min(b.N - CW, cx - CW / 2 - backShift));
  }
  return { N: b.N, CW, dirs, wx, extra };
}
export function pack(L: Layout, cells: Record<string, Img>): Img {
  const o = makeImg(L.CW * L.dirs.length + (L.extra ?? 0), L.N);
  L.dirs.forEach((d, i) =>
    paste(o, crop(cells[d], L.wx[d], 0, L.CW, L.N), i * L.CW, 0),
  );
  return o;
}
export function unpack(L: Layout, im: Img): Record<string, Img> {
  return Object.fromEntries(
    L.dirs.map((d, i) => {
      const c = makeImg(L.N, L.N);
      paste(c, crop(im, i * L.CW, 0, L.CW, L.N), L.wx[d], 0);
      return [d, c];
    }),
  );
}

// ---------- extraction ----------
export function extract(
  b: Body,
  dir: string,
  rest: Img,
  out: Img,
  slot = "back",
) {
  const s0 = fromApi(restKp(b, dir), b.rig.cell);
  return extractCell({
    key: `rest/${dir}/0`,
    call: 0,
    base: rest,
    out,
    route: "green",
    band: bandOf(slot as never, s0, b.N),
  });
}
export const opaque = (im: Img, p: number) => im.data[p * 4 + 3] >= 128;
export function components(im: Img): number[][] {
  const seen = new Uint8Array(im.w * im.h),
    out: number[][] = [];
  for (let p = 0; p < seen.length; p++) {
    if (seen[p] || !opaque(im, p)) continue;
    const comp: number[] = [],
      st = [p];
    seen[p] = 1;
    while (st.length) {
      const q = st.pop()!;
      comp.push(q);
      const x = q % im.w,
        y = (q / im.w) | 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const X = x + dx,
            Y = y + dy;
          if (X < 0 || Y < 0 || X >= im.w || Y >= im.h) continue;
          const r = Y * im.w + X;
          if (!seen[r] && opaque(im, r)) {
            seen[r] = 1;
            st.push(r);
          }
        }
    }
    out.push(comp);
  }
  return out.sort((a, b) => b.length - a.length);
}
/** Q7 rule: keep the largest component plus any component within `gap` px (Chebyshev) of the kept set; repeat to a fixpoint. */
export function keepNear(im: Img, gap = 2) {
  const comps = components(im);
  if (!comps.length)
    return { layer: im, dropped: 0, droppedComps: 0, comps: 0 };
  const kept = [comps[0]];
  let rest = comps.slice(1),
    grew = true;
  const near = (a: number[], b: number[]) =>
    a.some((p) =>
      b.some(
        (q) =>
          Math.max(
            Math.abs((p % im.w) - (q % im.w)),
            Math.abs(((p / im.w) | 0) - ((q / im.w) | 0)),
          ) <=
          gap + 1,
      ),
    );
  while (grew) {
    grew = false;
    for (const c of rest)
      if (kept.some((k) => near(k, c))) {
        kept.push(c);
        rest = rest.filter((x) => x !== c);
        grew = true;
        break;
      }
  }
  const o = makeImg(im.w, im.h);
  for (const c of kept)
    for (const p of c) o.data.set(im.data.subarray(p * 4, p * 4 + 4), p * 4);
  return {
    layer: o,
    dropped: rest.reduce((n, c) => n + c.length, 0),
    droppedComps: rest.length,
    comps: comps.length,
  };
}
export const pixels = (im: Img) => {
  const o: [number, number, number][] = [];
  for (let i = 0; i < im.data.length; i += 4)
    if (im.data[i + 3] >= 128)
      o.push([im.data[i], im.data[i + 1], im.data[i + 2]]);
  return o;
};
export const palette = (ims: Img[]) => {
  const m = new Map<string, [number, number, number]>();
  for (const im of ims) for (const c of pixels(im)) m.set(c.join(), c);
  return [...m.values()];
};
const dist = (a: number[], b: number[]) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const meanPalDist = (im: Img, pal: number[][]) => {
  const cs = pixels(im);
  if (!cs.length) return NaN;
  return (
    cs.reduce((n, c) => n + Math.min(...pal.map((p) => dist(c, p))), 0) /
    cs.length
  );
};
/** Share of the stowed layer's distinct colors within `tol` of some held color, and the reverse coverage. */
export const palCover = (im: Img, pal: number[][], tol = 24) => {
  const cs = palette([im]);
  return cs.length
    ? cs.filter((c) => pal.some((p) => dist(c, p) <= tol)).length / cs.length
    : NaN;
};
export function snap(im: Img, pal: number[][]) {
  const o: Img = { w: im.w, h: im.h, data: new Uint8ClampedArray(im.data) };
  for (let i = 0; i < o.data.length; i += 4) {
    if (o.data[i + 3] < 128) continue;
    const c = [o.data[i], o.data[i + 1], o.data[i + 2]];
    let best = pal[0],
      bd = 1e9;
    for (const p of pal) {
      const d = dist(c, p);
      if (d < bd) [bd, best] = [d, p];
    }
    o.data.set([...best, 255], i);
  }
  return o;
}
/** Principal-axis length of the opaque pixels (px). */
export function axisLength(im: Img) {
  const ps: P[] = [];
  for (let y = 0; y < im.h; y++)
    for (let x = 0; x < im.w; x++)
      if (im.data[(y * im.w + x) * 4 + 3] >= 128) ps.push({ x, y });
  if (ps.length < 2) return 0;
  const c = {
    x: ps.reduce((n, p) => n + p.x, 0) / ps.length,
    y: ps.reduce((n, p) => n + p.y, 0) / ps.length,
  };
  let xx = 0,
    xy = 0,
    yy = 0;
  for (const p of ps) {
    const u = p.x - c.x,
      v = p.y - c.y;
    xx += u * u;
    xy += u * v;
    yy += v * v;
  }
  const th = 0.5 * Math.atan2(2 * xy, xx - yy);
  const t = ps.map(
    (p) => (p.x - c.x) * Math.cos(th) + (p.y - c.y) * Math.sin(th),
  );
  return Math.max(...t) - Math.min(...t) + 1;
}
/** Shape match: the item's mask rotated (nearest, 0..179 deg in 3 deg steps, plus mirror) and slid over the stowed mask;
 *  best IoU of the two masks. A crude identity proxy (silhouette only), meaningful only where most of the item shows. */
export function shapeIoU(item: Img, stowed: Img) {
  const pts = (im: Img) => {
    const o: P[] = [];
    for (let y = 0; y < im.h; y++)
      for (let x = 0; x < im.w; x++)
        if (im.data[(y * im.w + x) * 4 + 3] >= 128) o.push({ x, y });
    return o;
  };
  const A = pts(item),
    B = pts(stowed);
  if (A.length < 3 || B.length < 3) return 0;
  const cen = (q: P[]) => ({
    x: q.reduce((n, p) => n + p.x, 0) / q.length,
    y: q.reduce((n, p) => n + p.y, 0) / q.length,
  });
  const ca = cen(A),
    cb = cen(B);
  const bset = new Set(B.map((p) => `${p.x},${p.y}`));
  let best = 0;
  for (const mir of [1, -1])
    for (let deg = 0; deg < 360; deg += 3) {
      const r = (deg * Math.PI) / 180,
        cs = Math.cos(r),
        sn = Math.sin(r);
      for (let ox = -2; ox <= 2; ox++)
        for (let oy = -2; oy <= 2; oy++) {
          const s = new Set<string>();
          for (const p of A) {
            const u = mir * (p.x - ca.x),
              v = p.y - ca.y;
            s.add(
              `${Math.round(cb.x + u * cs - v * sn + ox)},${Math.round(cb.y + u * sn + v * cs + oy)}`,
            );
          }
          let both = 0;
          for (const k of s) if (bset.has(k)) both++;
          const iou = both / (s.size + bset.size - both);
          if (iou > best) best = iou;
        }
    }
  return best;
}

// ---------- paid calls ----------
const ledgerUrl = new URL("ledger.json", OUT);
export const ledger: Record<string, any> = existsSync(ledgerUrl)
  ? JSON.parse(readFileSync(ledgerUrl, "utf8"))
  : {};
const saveLedger = () =>
  writeFileSync(ledgerUrl, JSON.stringify(ledger, null, 1));
export const CAP = 150;
export const spent = () =>
  Object.values(ledger).reduce(
    (n: number, r: any) =>
      n + (r.status === "failed" && r.usage?.usd === 0 ? 0 : (r.quote ?? 0)),
    0,
  );
const strip = (v: any): any =>
  Array.isArray(v)
    ? v.map(strip)
    : v && typeof v === "object"
      ? Object.fromEntries(
          Object.entries(v).map(([k, x]) => [
            k,
            k === "base64" ? `[png ${String(x).length} b64 chars]` : strip(x),
          ]),
        )
      : v;
/** Every image a finished job returned, in order (base64 objects anywhere in the response, then image URLs). */
async function images(lr: any): Promise<Img[]> {
  const found: Img[] = [];
  const walk = async (v: any) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const x of v) await walk(x);
      return;
    }
    if (typeof v.base64 === "string") {
      found.push(await decodeB64(v.base64));
      return;
    }
    for (const [k, x] of Object.entries(v)) {
      if (
        (k === "image_url" || k === "url") &&
        typeof x === "string" &&
        /^https?:/.test(x)
      )
        found.push(
          await decodePngBytes(
            new Uint8Array(await (await fetch(x)).arrayBuffer()),
          ),
        );
      else await walk(x);
    }
  };
  await walk(lr);
  return found;
}
/** One paid call per id, never resent: the ledger record is written before the POST. */
export async function paid(
  id: string,
  endpoint: string,
  quote: number,
  note: string,
  body: any,
) {
  if (ledger[id])
    throw new Error(
      `${id} already has a record (${ledger[id].status}); not resending`,
    );
  if (spent() + quote > CAP)
    throw new Error(`cap: ${spent()} spent, +${quote} would exceed ${CAP}`);
  const before = await balance();
  ledger[id] = {
    status: "pending",
    endpoint,
    quote,
    note,
    before,
    sent: new Date().toISOString(),
    params: strip(body),
  };
  saveLedger();
  let res: any;
  try {
    const start = await api("POST", endpoint, body);
    const jid = start.background_job_id;
    res = start;
    if (jid)
      for (;;) {
        await new Promise((r) => setTimeout(r, 5000));
        const j = await api("GET", `/background-jobs/${jid}`);
        if (j.status === "completed" || j.status === "failed") {
          res = { id: jid, ...j };
          break;
        }
      }
  } catch (e: any) {
    ledger[id].status = "error";
    ledger[id].error = String(e.message ?? e).slice(0, 800);
    ledger[id].after = await balance();
    saveLedger();
    throw e;
  }
  const after = await balance();
  const lr = res.last_response ?? res;
  const ims = res.status === "failed" ? [] : await images(lr);
  for (const [i, im] of ims.entries())
    await save(`${id}-raw${ims.length > 1 ? `-${i}` : ""}.png`, im);
  ledger[id] = {
    ...ledger[id],
    status: res.status ?? "completed",
    after,
    usdDelta: +(before.usd - after.usd).toFixed(4),
    usage: lr?.usage ?? res.usage ?? null,
    sizes: ims.map((im) => `${im.w}x${im.h}`),
    response: strip({ ...lr, images: undefined, image: undefined }),
  };
  saveLedger();
  console.log(
    id,
    ledger[id].status,
    ledger[id].sizes,
    "usd",
    ledger[id].usdDelta,
    JSON.stringify(ledger[id].usage),
  );
  return ims;
}

export const area = (im: Img) => {
  let n = 0;
  for (let i = 3; i < im.data.length; i += 4) if (im.data[i] >= 128) n++;
  return n;
};
/** Per-facing analysis shared by every question: extraction, gates, Q7 cleanup, identity proxies, hilt side. */
export async function analyzeCell(o: {
  b: Body;
  dir: string;
  restIm: Img;
  out: Img;
  heldPal: number[][];
  heldRef?: Img;
  heldLayer?: Img;
  slot?: string;
}) {
  const c = extract(o.b, o.dir, o.restIm, o.out, o.slot);
  const near = keepNear(c.layer, 2);
  const L = near.layer;
  let onBody = 0,
    residue = 0;
  for (let p = 0; p < L.w * L.h; p++) {
    if (L.data[p * 4 + 3] < 128) continue;
    if (o.restIm.data[p * 4 + 3] >= 128) onBody++;
    if (o.heldLayer && o.heldLayer.data[p * 4 + 3] >= 128) residue++;
  }
  const bb = bounds(L);
  const neck = kpPx(o.b, restKp(o.b, o.dir), "NECK")!;
  // the top end's column relative to NECK: < 0 viewer left, > 0 viewer right
  let topX = NaN;
  if (bb.y1 >= 0)
    for (let x = 0; x < L.w; x++)
      if (L.data[(bb.y0 * L.w + x) * 4 + 3] >= 128) {
        topX = x;
        break;
      }
  return {
    c,
    clean: L,
    m: {
      area: c.area,
      keyKept: +(c.keyKept ?? 0).toFixed(3),
      keyLost: c.keyLost,
      keyOutside: +(c.keyOutside ?? 0).toFixed(3),
      comps: near.comps,
      droppedByNearRule: near.dropped,
      cleanPx: area(L),
      onBody,
      residueInHand: o.heldLayer ? residue : undefined,
      topEndVsNeck: bb.y1 >= 0 ? +(topX - neck.x).toFixed(1) : null,
      topRow: bb.y1 >= 0 ? bb.y0 : null,
      length: +axisLength(L).toFixed(1),
      colors: palette([L]).length,
      palDist: +meanPalDist(L, o.heldPal).toFixed(1),
      palCover24: +palCover(L, o.heldPal, 24).toFixed(2),
      shapeIoU: o.heldRef ? +shapeIoU(o.heldRef, L).toFixed(2) : undefined,
    },
  };
}
