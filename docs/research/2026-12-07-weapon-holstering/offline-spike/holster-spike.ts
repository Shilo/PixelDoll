// Holstering spike (docs/research/2026-12-07-weapon-holstering): stow a held item's Standing art on the back with a rigid,
// nearest-neighbor transform anchored at a back point derived from NECK and the hip midpoint, then compose it with the real
// bench body (body A, south/east/north, west mirrored from east) in Standing, walk and slash.
// Offline and deterministic: it reads the frozen bench corpus (app/test/fixtures/bench) and has no API client.
// From app/: node --experimental-transform-types ../docs/research/2026-12-07-weapon-holstering/offline-spike/holster-spike.ts
import { readFileSync, writeFileSync } from "node:fs";
import { encodePngBytes } from "../../../../app/src/lib/image/pngraw.ts";
import { makeImg, type Img } from "../../../../app/src/lib/image/png.ts";
import { flipH } from "../../../../app/src/lib/runtime/paperdoll.js";
import { runCase } from "../../../../app/scripts/bench.ts";

const OUT = new URL("./", import.meta.url);
const FIX = new URL("../../../../app/test/fixtures/bench/", import.meta.url);
const cases = JSON.parse(readFileSync(new URL("cases.json", FIX), "utf8")) as {
  id: string;
}[];
const bodyA = JSON.parse(readFileSync(new URL("bodyA.json", FIX), "utf8"));
const rig = bodyA.rig;
const N = rig.cell.w; // 64
type P = { x: number; y: number };
type Kp = { label: string; x: number; y: number };
type Dir = "south" | "east" | "north";

// ---------- geometry ----------
const PAD = 16; // held items live on a 96 px canvas around the same pivot (padOf)
const kp = (ks: Kp[], label: string): P | undefined => {
  const k = ks.find((q) => q.label === label);
  return k && { x: k.x * N + PAD, y: k.y * N + PAD };
};
const restKps = (d: Dir): Kp[] => rig.rest[d].keypoints;
const clipKps = (clip: string, d: Dir, i: number): Kp[] =>
  rig.animations.find((a: { id: string }) => a.id === clip).sources[d]
    .keypoints[i];

/** Opaque pixels of an image. */
const opaque = (im: Img) => {
  const out: P[] = [];
  for (let y = 0; y < im.h; y++)
    for (let x = 0; x < im.w; x++)
      if (im.data[(y * im.w + x) * 4 + 3] >= 128) out.push({ x, y });
  return out;
};
/** The item's long axis (principal component) through its centroid, pointing from the grip end toward the far end. */
function itemAxis(im: Img, grip: P) {
  const ps = opaque(im);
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
  const theta = 0.5 * Math.atan2(2 * xy, xx - yy);
  let dir = { x: Math.cos(theta), y: Math.sin(theta) };
  // Point away from the grip: the centroid side of the grip.
  if ((c.x - grip.x) * dir.x + (c.y - grip.y) * dir.y < 0)
    dir = { x: -dir.x, y: -dir.y };
  // Midpoint of the item's extent along the axis (the centroid is biased toward the heavy guard or limb).
  const t = ps.map((p) => (p.x - c.x) * dir.x + (p.y - c.y) * dir.y);
  const lo = Math.min(...t),
    hi = Math.max(...t),
    m = (lo + hi) / 2;
  return {
    mid: { x: c.x + dir.x * m, y: c.y + dir.y * m },
    angle: (Math.atan2(dir.y, dir.x) * 180) / Math.PI,
    length: hi - lo,
    centroid: c,
  };
}

/** Inverse-mapped nearest neighbor through a 2x2 matrix about `pivot`, then moved by (dx, dy): every output pixel is an
 *  exact copy of a source pixel (exact palettes). Integer matrices (quarter turns, flips) are lossless. */
function affine(
  src: Img,
  M: [number, number, number, number],
  pivot: P,
  dx: number,
  dy: number,
): Img {
  const [a, b, c, d] = M; // [x'] = [a b][u] ; [y'] = [c d][v]
  const det = a * d - b * c;
  const ia = d / det,
    ib = -b / det,
    ic = -c / det,
    id = a / det;
  const out = makeImg(src.w, src.h);
  const px = Math.round(pivot.x),
    py = Math.round(pivot.y);
  for (let Y = 0; Y < out.h; Y++)
    for (let X = 0; X < out.w; X++) {
      const u = X - px - dx,
        v = Y - py - dy;
      const x = px + Math.floor(ia * u + ib * v + 0.5),
        y = py + Math.floor(ic * u + id * v + 0.5);
      if (x < 0 || y < 0 || x >= src.w || y >= src.h) continue;
      const s = (y * src.w + x) * 4;
      if (!src.data[s + 3]) continue;
      out.data.set(src.data.subarray(s, s + 4), (Y * out.w + X) * 4);
    }
  return out;
}
const rot = (deg: number): [number, number, number, number] => {
  const q = ((deg % 360) + 360) % 360;
  const exact: Record<number, [number, number, number, number]> = {
    0: [1, 0, 0, 1],
    90: [0, -1, 1, 0],
    180: [-1, 0, 0, -1],
    270: [0, 1, -1, 0],
  };
  if (exact[q]) return exact[q];
  const r = (deg * Math.PI) / 180;
  return [Math.cos(r), -Math.sin(r), Math.sin(r), Math.cos(r)];
};
const mul = (A: number[], B: number[]): [number, number, number, number] => [
  A[0] * B[0] + A[1] * B[2],
  A[0] * B[1] + A[1] * B[3],
  A[2] * B[0] + A[3] * B[2],
  A[2] * B[1] + A[3] * B[3],
];
const FLIP_X: [number, number, number, number] = [-1, 0, 0, 1];
const wrap = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;
const angleOf = (M: number[], deg: number) => {
  const r = (deg * Math.PI) / 180,
    x = M[0] * Math.cos(r) + M[1] * Math.sin(r),
    y = M[2] * Math.cos(r) + M[3] * Math.sin(r);
  return (Math.atan2(y, x) * 180) / Math.PI;
};

type Mode = "free" | "snap45" | "lossless";
/** The stow matrix: the exact target angle, a turn in 45 degree steps, or the closest of the 8 lossless quarter-turn and
 *  flip transforms. */
function stowMatrix(mode: Mode, from: number, to: number) {
  if (mode === "free") return rot(wrap(to - from));
  if (mode === "snap45") return rot(Math.round(wrap(to - from) / 45) * 45);
  let best: [number, number, number, number] = rot(0),
    err = Infinity;
  for (const q of [0, 90, 180, 270])
    for (const f of [false, true]) {
      const M = f ? mul(rot(q), FLIP_X) : rot(q);
      const e = Math.abs(wrap(angleOf(M, from) - to));
      if (e < err) [best, err] = [M, e];
    }
  return best;
}

/** Stow target per facing (image coords, y down): the direction from the hilt toward the tip. Hilt over the right shoulder,
 *  blade down across the back. South sees the back from the front, north from behind (mirrored), east from the side. */
const TARGET: Record<Dir, number> = { south: 55, north: 125, east: 100 };

/** The back point: 35% of the way from NECK down to the hip midpoint; on side views moved to the body's back edge. */
function backPoint(ks: Kp[], d: Dir, body: Img): P | undefined {
  const neck = kp(ks, "NECK"),
    l = kp(ks, "LEFT HIP"),
    r = kp(ks, "RIGHT HIP");
  if (!neck || !l || !r) return undefined;
  const hip = { x: (l.x + r.x) / 2, y: (l.y + r.y) / 2 };
  const t = Number(process.env.BACK_T ?? 0.35);
  const p = {
    x: neck.x + t * (hip.x - neck.x),
    y: neck.y + t * (hip.y - neck.y),
  };
  if (d !== "east") return p;
  // East faces right, so the back is the leftmost body pixel on that row.
  const y = Math.round(p.y);
  for (let x = 0; x < body.w; x++)
    if (body.data[(y * body.w + x) * 4 + 3] >= 128) return { x: x + 1, y: p.y };
  return p;
}

// ---------- composition ----------
function over(dst: Img, src: Img) {
  for (let i = 0; i < src.data.length; i += 4) {
    const a = src.data[i + 3] / 255;
    if (!a) continue;
    for (let c = 0; c < 3; c++)
      dst.data[i + c] = src.data[i + c] * a + dst.data[i + c] * (1 - a);
    dst.data[i + 3] = Math.max(dst.data[i + 3], src.data[i + 3]);
  }
}
const compose = (...ims: (Img | undefined)[]) => {
  const o = makeImg(96, 96);
  for (const im of ims) if (im) over(o, im);
  return o;
};
const crop = (im: Img, x0: number, y0: number, w: number, h: number) => {
  const o = makeImg(w, h);
  for (let y = 0; y < h; y++)
    o.data.set(
      im.data.subarray(
        ((y0 + y) * im.w + x0) * 4,
        ((y0 + y) * im.w + x0 + w) * 4,
      ),
      y * w * 4,
    );
  return o;
};
/** Contact sheet: rows of cells on a checker-free dark backdrop, each cell scaled by `s`, with a 1 px gutter. */
function sheet(rows: Img[][], s: number): Img {
  const cw = rows[0][0].w * s,
    ch = rows[0][0].h * s,
    cols = Math.max(...rows.map((r) => r.length));
  const g = 2 * s;
  const o = makeImg(cols * (cw + g) + g, rows.length * (ch + g) + g);
  for (let i = 0; i < o.data.length; i += 4) o.data.set([24, 24, 30, 255], i);
  rows.forEach((row, r) =>
    row.forEach((im, c) => {
      const ox = g + c * (cw + g),
        oy = g + r * (ch + g);
      for (let y = 0; y < ch; y++)
        for (let x = 0; x < cw; x++) {
          const si = (Math.floor(y / s) * im.w + Math.floor(x / s)) * 4,
            a = im.data[si + 3] / 255;
          const bg = (((x / s) >> 3) + ((y / s) >> 3)) & 1 ? 52 : 46;
          const di = ((oy + y) * o.w + ox + x) * 4;
          for (let k = 0; k < 3; k++)
            o.data[di + k] = im.data[si + k] * a + bg * (1 - a);
          o.data[di + 3] = 255;
        }
    }),
  );
  return o;
}
const view = (im: Img) => crop(im, 14, 20, 68, 76); // the body area of the padded 96 px canvas

// ---------- run ----------
const log: string[] = [];
for (const id of ["a-sword96", "a-bow96"]) {
  const r = await runCase(cases.find((c) => c.id === id) as never);
  const cell = (key: string) => r.cells.find((c) => c.key === key)!;
  const dirs: Dir[] = ["south", "east", "north"];
  const stow: Record<string, Img> = {};
  const plan: Record<
    Dir,
    { mid: P; M: Record<Mode, number[]>; length: number; grip: string }
  > = {} as never;
  for (const d of dirs) {
    const rest = cell(`rest/${d}/0`);
    // The grip: whichever wrist lies nearer the item's pixels (handedness as drawn).
    const ps = opaque(rest.layer);
    const near = (q: P) =>
      Math.min(...ps.map((p) => Math.hypot(p.x - q.x, p.y - q.y)));
    const hands = ["RIGHT ARM", "LEFT ARM"].map((l) => ({
      l,
      at: kp(restKps(d), l)!,
    }));
    const grip = hands.sort((a, b) => near(a.at) - near(b.at))[0];
    const ax = itemAxis(rest.layer, grip.at);
    plan[d] = {
      mid: ax.mid,
      length: ax.length,
      grip: grip.l,
      M: {
        free: stowMatrix("free", ax.angle, TARGET[d]),
        snap45: stowMatrix("snap45", ax.angle, TARGET[d]),
        lossless: stowMatrix("lossless", ax.angle, TARGET[d]),
      },
    };
    log.push(
      `${id} ${d}: grip ${grip.l}, drawn angle ${ax.angle.toFixed(1)} deg, length ${ax.length.toFixed(1)} px, target ${TARGET[d]} deg; ` +
        (["free", "snap45", "lossless"] as Mode[])
          .map(
            (m) => `${m} -> ${angleOf(plan[d].M[m], ax.angle).toFixed(0)} deg`,
          )
          .join(", "),
    );
  }
  /** The stowed item for a facing, placed on the back point of a body cell's keypoints. */
  const stowed = (d: Dir, mode: Mode, ks: Kp[], body: Img) => {
    const rest = cell(`rest/${d}/0`).layer,
      p = plan[d];
    const at = backPoint(ks, d, body);
    if (!at) return undefined;
    const key = `${d}/${mode}`;
    stow[key] ??= affine(rest, p.M[mode] as never, p.mid, 0, 0);
    const dx = Math.round(at.x) - Math.round(p.mid.x),
      dy = Math.round(at.y) - Math.round(p.mid.y);
    return affine(stow[key], [1, 0, 0, 1], { x: 0, y: 0 }, dx, dy);
  };
  /** Depth per facing: behind the body from the front, over it from behind; side views tried both ways. */
  const frame = (
    d: Dir,
    mode: Mode,
    ks: Kp[],
    body: Img,
    front = d === "north",
  ) => {
    const it = stowed(d, mode, ks, body);
    return front ? compose(body, it) : compose(it, body);
  };
  const west = (im: Img) => flipH(im) as Img;

  // Standing sheet: reference rows, then one row per mode. Columns: south, east (behind), east (over), north, west.
  const restRow = (f: (d: Dir, body: Img, ks: Kp[]) => Img[]) => [
    ...f("south", cell("rest/south/0").base, restKps("south")),
    ...f("east", cell("rest/east/0").base, restKps("east")),
    ...f("north", cell("rest/north/0").base, restKps("north")),
  ];
  const rows: Img[][] = [];
  rows.push(
    restRow((d, body) => (d === "east" ? [body, body, body] : [body])).map(
      view,
    ),
  ); // empty hands
  rows.push(
    restRow((d, body) => {
      const held = compose(body, cell(`rest/${d}/0`).layer);
      return d === "east" ? [held, held, west(held)] : [held];
    }).map(view),
  );
  for (const mode of ["free", "snap45", "lossless"] as Mode[])
    rows.push(
      restRow((d, body, ks) =>
        d === "east"
          ? [
              frame(d, mode, ks, body, false),
              frame(d, mode, ks, body, true),
              west(frame(d, mode, ks, body, false)),
            ]
          : [frame(d, mode, ks, body)],
      ).map(view),
    );
  // restRow yields south, east, east, west(east), north: reorder to south, east behind, east over, north, west.
  const order = (row: Img[]) => [row[0], row[1], row[2], row[4], row[3]];
  const name = id.replace("a-", "").replace("96", "");
  writeFileSync(
    new URL(`${name}-standing.png`, OUT),
    await encodePngBytes(sheet(rows.map(order), 3)),
  );

  // Walk (and slash for the sword) per facing with the back point following NECK and hips per frame; lossless mode.
  for (const mode of ["lossless", "free"] as Mode[]) {
    const moving: Img[][] = [];
    for (const d of dirs) {
      const row: Img[] = [];
      for (let i = 0; i < 8; i++)
        row.push(
          view(
            frame(d, mode, clipKps("walk", d, i), cell(`walk/${d}/${i}`).base),
          ),
        );
      moving.push(row);
    }
    if (id === "a-sword96")
      for (const d of ["east", "south"] as Dir[]) {
        const row: Img[] = [];
        for (let i = 0; i < 8; i++)
          row.push(
            view(
              frame(
                d,
                mode,
                clipKps("slash", d, i),
                cell(`slash/${d}/${i}`).base,
              ),
            ),
          );
        moving.push(row);
      }
    writeFileSync(
      new URL(`${name}-moves-${mode}.png`, OUT),
      await encodePngBytes(sheet(moving, 2)),
    );
  }
  // Back point steadiness over the walk (how much a stowed item would bob).
  for (const d of dirs) {
    const pts = Array.from({ length: 8 }, (_, i) =>
      backPoint(clipKps("walk", d, i), d, cell(`walk/${d}/${i}`).base)!,
    );
    const xs = pts.map((p) => Math.round(p.x)),
      ys = pts.map((p) => Math.round(p.y));
    log.push(
      `${id} walk ${d}: back point x ${Math.min(...xs)}..${Math.max(...xs)}, y ${Math.min(...ys)}..${Math.max(...ys)}`,
    );
  }
}
// Empty-hand close-up: the base body's hands in Standing and in the slash (what remains when the sword is stowed).
{
  const r = await runCase(cases.find((c) => c.id === "a-sword96") as never);
  const cell = (key: string) => r.cells.find((c) => c.key === key)!;
  const row1 = ["rest/south/0", "rest/east/0", "rest/north/0"].map((k) =>
    crop(cell(k).base, 28, 46, 40, 30),
  );
  const row2 = ["slash/east/2", "slash/east/4", "slash/south/3"].map((k) =>
    crop(cell(k).base, 28, 46, 40, 30),
  );
  const row3 = ["slash/east/2", "slash/east/4", "slash/south/3"].map((k) =>
    crop(compose(cell(k).base, cell(k).layer), 28, 46, 40, 30),
  );
  writeFileSync(
    new URL("empty-hands.png", OUT),
    await encodePngBytes(sheet([row1, row2, row3], 5)),
  );
}
console.log(log.join("\n"));
