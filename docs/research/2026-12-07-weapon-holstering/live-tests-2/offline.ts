// Round 2 offline checks (free, deterministic): Q5 two stowed items composed, Q6 follow through walk with the derived back
// joint (and capes: NECK vs back joint against the real frames), Q7 palette snap and recolor. From app/:
//   node --experimental-transform-types ../docs/research/2026-12-07-weapon-holstering/live-tests-2/offline.ts
import { writeFileSync } from "node:fs";
import {
  backPt,
  behind,
  body,
  caseLayers,
  cellOf,
  crop,
  flipH,
  frameKp,
  kpPx,
  load,
  makeImg,
  over,
  palette,
  pixels,
  restKp,
  save,
  sheet,
  snap,
  type Body,
  type Img,
  type Kp,
} from "./lib.ts";

const OUT = new URL("./", import.meta.url);
const L = (f: string) => load(new URL(f, OUT));
const A = await body("A"),
  B = await body("B"),
  N = await body("N");
const res: Record<string, any> = {};
const opaque = (im: Img, p: number) => im.data[p * 4 + 3] >= 128;
const shift = (im: Img, dx: number, dy: number) =>
  over(makeImg(im.w, im.h), im, dx, dy);
const OVER = (d: string) => d === "north" || d === "north-east";
const walkN = (b: Body) =>
  b.rig.animations.find((a: any) => a.id === "walk").cells as number;
const mirror: Record<string, string> = {
  west: "east",
  "south-west": "south-east",
  "north-west": "north-east",
};

// ---------- Q6a: stowed Standing layers followed through walk by the back joint ----------
/** Side views: mean |change| of the gap between the item's back-most column and the body's back edge, per item row
 *  inside the torso (east-facing views: the back is on the left). Front and back views: share of the item's on-body
 *  pixels that stay on body pixels. */
function drift(
  b: Body,
  d: string,
  layer: Img,
  dx: number,
  dy: number,
  frame: Img,
  rest: Img,
) {
  const moved = shift(layer, dx, dy);
  let on0 = 0,
    on1 = 0;
  for (let p = 0; p < layer.w * layer.h; p++) {
    if (opaque(layer, p) && opaque(rest, p)) on0++;
    if (opaque(moved, p) && opaque(frame, p)) on1++;
  }
  const gap = (im: Img, body: Img, y: number) => {
    let ix = -1,
      bx = -1;
    for (let x = 0; x < im.w; x++)
      if (opaque(im, y * im.w + x)) {
        ix = x;
        break;
      }
    for (let x = 0; x < body.w; x++)
      if (opaque(body, y * body.w + x)) {
        bx = x;
        break;
      }
    return ix < 0 || bx < 0 ? undefined : bx - ix;
  };
  const gaps: number[] = [];
  if (/east/.test(d))
    for (let y = 0; y < layer.h; y++) {
      const g0 = gap(layer, rest, y),
        g1 =
          y + dy >= 0 && y + dy < layer.h
            ? gap(moved, frame, y + dy)
            : undefined;
      if (g0 != null && g1 != null) gaps.push(Math.abs(g1 - g0));
    }
  return {
    contact: on0 ? on1 / on0 : null,
    backGap: gaps.length ? gaps.reduce((n, v) => n + v, 0) / gaps.length : null,
  };
}
async function follow(
  name: string,
  b: Body,
  layers: Record<string, string>,
  dirs: string[],
) {
  const rows: Img[][] = [];
  res[`follow-${name}`] = {};
  for (const dd of dirs) {
    const d = mirror[dd] ?? dd;
    if (!layers[d]) continue;
    const layer = await L(layers[d]);
    const rest = cellOf(b, d);
    const b0 = backPt(b, restKp(b, d))!;
    const row: Img[] = [];
    const st = {
      dx: [] as number[],
      dy: [] as number[],
      contact: [] as number[],
      backGap: [] as number[],
    };
    for (let i = 0; i < walkN(b); i++) {
      const frame = cellOf(b, d, `walk/${i}`);
      const p = backPt(b, frameKp(b, "walk", d, i))!;
      const dx = Math.round(p.x - b0.x),
        dy = Math.round(p.y - b0.y);
      const m = drift(b, d, layer, dx, dy, frame, rest);
      st.dx.push(dx);
      st.dy.push(dy);
      if (m.contact != null) st.contact.push(m.contact);
      if (m.backGap != null) st.backGap.push(m.backGap);
      let f = OVER(d)
        ? over(frame, layer, dx, dy)
        : behind(frame, layer, dx, dy);
      if (dd !== d) f = flipH(f);
      row.push(f);
    }
    const mean = (v: number[]) =>
      v.length ? +(v.reduce((n, x) => n + x, 0) / v.length).toFixed(2) : null;
    if (dd === d)
      res[`follow-${name}`][d] = {
        dx: `${Math.min(...st.dx)}..${Math.max(...st.dx)}`,
        dy: `${Math.min(...st.dy)}..${Math.max(...st.dy)}`,
        contactKept: mean(st.contact),
        minContact: st.contact.length
          ? +Math.min(...st.contact).toFixed(2)
          : null,
        backGapChangePx: mean(st.backGap),
      };
    rows.push(row);
  }
  await save(`Q6-follow-${name}.png`, sheet(rows, b.N > 100 ? 1 : 2));
}
const lay = (f: string, dirs: string[]) =>
  Object.fromEntries(dirs.map((d) => [d, `${f}-${d}-layer.png`]));
const DB = [
  "south",
  "south-east",
  "east",
  "north-east",
  "north",
  "north-west",
  "west",
  "south-west",
];
await follow("A-sword", A, lay("FAs11", ["south", "east", "north"]), [
  "south",
  "east",
  "north",
  "west",
]);
await follow("B-greatsword", B, lay("FBs-greatsword", DB.slice(0, 5)), DB);
await follow("B-shield", B, lay("FBs-shield", DB.slice(0, 5)), DB);
await follow("N-sword", N, lay("FNs-sword", ["south", "east", "north"]), [
  "south",
  "east",
  "north",
  "west",
]);

// ---------- Q6b: back-slot capes, follow NECK (today) vs the derived back joint, scored against the real frames ----------
function iou(a: Img, b: Img) {
  let both = 0,
    any = 0;
  for (let p = 0; p < a.w * a.h; p++) {
    const x = opaque(a, p),
      y = opaque(b, p);
    if (x && y) both++;
    if (x || y) any++;
  }
  return any ? both / any : 1;
}
function centroid(im: Img) {
  let x = 0,
    y = 0,
    n = 0;
  for (let p = 0; p < im.w * im.h; p++)
    if (opaque(im, p)) {
      x += p % im.w;
      y += (p / im.w) | 0;
      n++;
    }
  return n ? { x: x / n, y: y / n } : undefined;
}
const capeRows: Img[][] = [];
for (const [id, bn] of [
  ["a-cape", "A"],
  ["b-cloak", "B"],
  ["n-cloak128", "N"],
] as const) {
  const b = await body(bn);
  const layers = await caseLayers(id);
  const dirs = [
    ...new Set(
      [...layers.keys()]
        .filter((k) => k.startsWith("walk/"))
        .map((k) => k.split("/")[1]),
    ),
  ];
  res[`cape-${id}`] = {};
  for (const [jn, joint] of [
    ["NECK", (ks: Kp[]) => kpPx(b, ks, "NECK")!],
    ["back 0.35", (ks: Kp[]) => backPt(b, ks, 0.35)!],
    ["hip mid", (ks: Kp[]) => backPt(b, ks, 1)!],
  ] as const) {
    let ious: number[] = [],
      errs: number[] = [];
    for (const d of dirs) {
      const src = layers.get(`rest/${d}/0`);
      if (!src) continue;
      const j0 = joint(restKp(b, d));
      const row: Img[] = [];
      for (let i = 0; i < walkN(b); i++) {
        const real = layers.get(`walk/${d}/${i}`);
        if (!real) continue;
        const j = joint(frameKp(b, "walk", d, i));
        const f = shift(
          src,
          Math.round(j.x) - Math.round(j0.x),
          Math.round(j.y) - Math.round(j0.y),
        );
        ious.push(iou(f, real));
        const c1 = centroid(f),
          c2 = centroid(real);
        if (c1 && c2) errs.push(Math.hypot(c1.x - c2.x, c1.y - c2.y));
        if (jn !== "hip mid" && d === dirs[Math.min(2, dirs.length - 1)])
          row.push(over(cellOf(b, d, `walk/${i}`), f));
      }
      if (row.length) capeRows.push(row);
    }
    const mean = (v: number[]) =>
      +(v.reduce((n, x) => n + x, 0) / v.length).toFixed(3);
    res[`cape-${id}`][jn] = {
      iou: mean(ious),
      meanErr: mean(errs),
      worst: +Math.max(...errs).toFixed(1),
      frames: ious.length,
    };
  }
}
// rows per cape: NECK then back joint, east-ish facing walk frames, followed cape over the body
await save(
  "Q6-cape-joints.png",
  sheet(
    capeRows.map((r) =>
      r.map((im) => (im.w > 100 ? crop(im, 20, 0, 120, 160) : im)),
    ),
    2,
  ),
);

// ---------- Q5: two stowed items composed (B: greatsword main hand + shield off hand) ----------
const q5: Img[][] = [[], [], []];
for (const d of DB.slice(0, 5)) {
  const rest = cellOf(B, d);
  const sw = await L(`FBs-sword-${d}-layer.png`),
    sh = await L(`FBs-shield-${d}-layer.png`),
    gs = await L(`FBs-greatsword-${d}-layer.png`);
  const comp = (a: Img, b2: Img) =>
    OVER(d) ? over(over(rest, a), b2) : behind(rest, over(a, b2));
  q5[0].push(comp(sh, gs)); // greatsword over the shield
  q5[1].push(comp(gs, sh)); // shield over the greatsword
  q5[2].push(comp(sh, sw));
  let overlap = 0;
  for (let p = 0; p < gs.w * gs.h; p++)
    if (opaque(gs, p) && opaque(sh, p)) overlap++;
  (res.q5 ??= {})[d] = { greatswordShieldOverlapPx: overlap };
}
await save("Q5-two-items.png", sheet(q5, 3));

// ---------- Q7: palette snap to the held item's colors and an exact recolor ----------
const q7: Img[][] = [];
const recolor = (im: Img, map: Map<string, number[]>) => {
  const o: Img = { w: im.w, h: im.h, data: new Uint8ClampedArray(im.data) };
  let hit = 0,
    n = 0;
  for (let i = 0; i < o.data.length; i += 4) {
    if (o.data[i + 3] < 128) continue;
    n++;
    const t = map.get(`${o.data[i]},${o.data[i + 1]},${o.data[i + 2]}`);
    if (t) {
      o.data.set(t, i);
      hit++;
    }
  }
  return { im: o, share: n ? hit / n : 0 };
};
for (const [name, ref, files] of [
  ["A-sword", null, lay("FAs11", ["south", "east", "north"])],
  [
    "B-shield",
    "H-B-shield-item.png",
    lay("FBs-shield", ["north-east", "north"]),
  ],
  [
    "N-sword",
    "H-N-sword-item.png",
    lay("FNs-sword", ["south", "east", "north"]),
  ],
] as [string, string | null, Record<string, string>][]) {
  const held = ref
    ? [await L(ref)]
    : await (async () => {
        const s = await caseLayers("a-sword96");
        return ["south", "east", "north"].map((d) => s.get(`rest/${d}/0`)!);
      })();
  const pal = palette(held);
  // a recolor as Studio's material ramps would make it: every held color hue-rotated (exact color to color map)
  const map = new Map<string, number[]>(
    pal.map((c) => [c.join(), [c[2], c[0], c[1], 255]]),
  );
  res[`q7-${name}`] = { heldColors: pal.length };
  for (const [d, f] of Object.entries(files)) {
    const im = await L(f);
    const cs = pixels(im);
    const exact = cs.filter((c) =>
      pal.some((p) => p[0] === c[0] && p[1] === c[1] && p[2] === c[2]),
    ).length;
    const sn = snap(im, pal);
    const dists = cs.map((c) =>
      Math.min(
        ...pal.map((p) => Math.hypot(c[0] - p[0], c[1] - p[1], c[2] - p[2])),
      ),
    );
    const r0 = recolor(im, map),
      r1 = recolor(sn, map);
    res[`q7-${name}`][d] = {
      px: cs.length,
      colors: palette([im]).length,
      exactHeldColorShare: +(exact / (cs.length || 1)).toFixed(2),
      meanSnapDist: +(
        dists.reduce((n, v) => n + v, 0) / (dists.length || 1)
      ).toFixed(1),
      maxSnapDist: +Math.max(...dists).toFixed(1),
      colorsAfterSnap: palette([sn]).length,
      recolorHitBefore: +r0.share.toFixed(2),
      recolorHitAfter: +r1.share.toFixed(2),
    };
    const pad = (x: Img) => crop(x, 0, 0, x.w, x.h);
    q7.push([pad(im), pad(sn), pad(r0.im), pad(r1.im)]);
  }
}
// rows per layer: stowed as drawn, snapped to the held palette, recolor before snap, recolor after snap
await save(
  "Q7-snap-recolor.png",
  sheet(
    q7.map((r) => r.map((im) => (im.w > 100 ? crop(im, 40, 30, 80, 100) : im))),
    3,
  ),
);

writeFileSync(new URL("offline.json", OUT), JSON.stringify(res, null, 1));
console.log(JSON.stringify(res, null, 1));
