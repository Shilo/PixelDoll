// Holstering live tests (approach C): generate stowed-on-back Standing art per facing with Pro Flash on a green chroma copy of
// bench body A, extract it with production color-key extraction, render contact sheets, then follow it through walk offline.
// From app/:
//   node --experimental-transform-types ../docs/research/2026-12-07-weapon-holstering/live-tests/stow-live.ts prepare
//   ... stow-live.ts run <T1|T2|T3>     one paid call, refused if its result or a pending record already exists (never resent)
//   ... stow-live.ts analyze             extraction, metrics and sheets for every finished test (free)
//   ... stow-live.ts follow <test>       carry the stowed Standing through walk with a NECK/hip back point (free)
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  decodePngBytes,
  encodePngBytes,
} from "../../../../app/src/lib/image/pngraw.ts";
import { makeImg, type Img } from "../../../../app/src/lib/image/png.ts";
import { KEY_NAME, toChroma } from "../../../../app/src/lib/image/chroma.ts";
import {
  bandOf,
  extractCell,
  g2Fails,
  GATES,
} from "../../../../app/src/lib/items/items.ts";
import { fromApi } from "../../../../app/src/lib/rig/poses.ts";
import { runCase } from "../../../../app/scripts/bench.ts";
import { balance, job } from "./api.ts";

const OUT = new URL("./", import.meta.url);
const FIX = new URL("../../../../app/test/fixtures/bench/", import.meta.url);
const cases = JSON.parse(readFileSync(new URL("cases.json", FIX), "utf8")) as {
  id: string;
}[];
const bodyA = JSON.parse(readFileSync(new URL("bodyA.json", FIX), "utf8"));
const rig = bodyA.rig;
const N = 64;
type Dir = "south" | "east" | "north";
const DIRS: Dir[] = ["south", "east", "north"];
type P = { x: number; y: number };
type Kp = { label: string; x: number; y: number };
const load = async (u: URL) => decodePngBytes(new Uint8Array(readFileSync(u)));
const save = async (name: string, im: Img) =>
  writeFileSync(new URL(name, OUT), await encodePngBytes(im));
const sheetPng = await load(new URL("bodyA.png", FIX));
const bodyCell = (d: Dir, col: string) => {
  const r = bodyA.rows.indexOf(d),
    c = bodyA.cols.indexOf(col);
  return crop(sheetPng, c * N, r * N, N, N);
};

// ---------- image helpers ----------
function crop(im: Img, x0: number, y0: number, w: number, h: number): Img {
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
function paste(dst: Img, src: Img, x0: number, y0: number) {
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
function over(dst: Img, src: Img, dx = 0, dy = 0) {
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
const bounds = (im: Img) => {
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
const flipH = (im: Img) => {
  const o = makeImg(im.w, im.h);
  for (let y = 0; y < im.h; y++)
    for (let x = 0; x < im.w; x++)
      o.data.set(
        im.data.subarray((y * im.w + x) * 4, (y * im.w + x) * 4 + 4),
        (y * im.w + im.w - 1 - x) * 4,
      );
  return o;
};
/** Contact sheet on a dark checker, every cell scaled by s; cells may differ in size (each row's height is its tallest). */
function sheet(rows: Img[][], s: number): Img {
  const g = 2 * s;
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
const b64 = async (im: Img) => ({
  type: "base64",
  base64: Buffer.from(await encodePngBytes(im)).toString("base64"),
  format: "png",
});

// ---------- layout: three 32x64 windows of the 64 px rest cells packed into one native 96x64 Pro Flash canvas ----------
const CW = 32;
const windowX = (d: Dir) => {
  const b = bounds(bodyCell(d, "rest"));
  const cx = Math.round((b.x0 + b.x1 + 1) / 2);
  // side view: give the back (left, facing east) a little more room than the face
  return Math.max(0, Math.min(N - CW, cx - CW / 2 - (d === "east" ? 3 : 0)));
};
const WX = Object.fromEntries(DIRS.map((d) => [d, windowX(d)])) as Record<
  Dir,
  number
>;
const packed = (cells: Record<Dir, Img>) => {
  const o = makeImg(CW * 3, N);
  DIRS.forEach((d, i) => paste(o, crop(cells[d], WX[d], 0, CW, N), i * CW, 0));
  return o;
};
/** A returned 96x64 sheet cut back into 64 px cells at each view's window (outside the window stays empty). */
const unpack = (im: Img) =>
  Object.fromEntries(
    DIRS.map((d, i) => {
      const c = makeImg(N, N);
      paste(c, crop(im, i * CW, 0, CW, N), WX[d], 0);
      return [d, c];
    }),
  ) as Record<Dir, Img>;

// ---------- the real held items (bench extraction), Standing per facing, on the 96 px held canvas (pad 16) ----------
const held = async (id: string) => {
  const r = await runCase(cases.find((c) => c.id === id) as never);
  return Object.fromEntries(
    DIRS.map((d) => [d, r.cells.find((c) => c.key === `rest/${d}/0`)!.layer]),
  ) as Record<Dir, Img>;
};
const unpad = (im: Img) => crop(im, 16, 16, N, N);

// ---------- tests ----------
const KEY = "green" as const;
const tail = `The ${KEY_NAME[KEY]} mannequin color is a chroma key. Keep it out of the item and preserve every other pixel, the pose, outline, position and transparent background.`;
const views =
  "This image shows the same pixel-art character three times, side by side: facing the viewer (left), in side view facing right (middle), and seen from behind (right).";
const SWORD =
  "a straight steel sword with a gray blade, a small gold crossguard and a short dark grip";
const BOW = "a simple curved brown wooden bow with a thin light string";
interface Test {
  id: string;
  item: "sword" | "bow";
  note: string;
  body: (ref?: string) => Promise<Record<string, unknown>>;
}
const TESTS: Test[] = [
  {
    id: "T1",
    item: "sword",
    note: "sword, text only, three facings in one call",
    body: async () => ({
      image: await b64(await load(new URL("input-chroma-sheet.png", OUT))),
      method: "text",
      description: `${views} Add only ${SWORD}, stowed on the character's back in all three views: the bare blade strapped diagonally across the back, hilt up behind the right shoulder, blade pointing down toward the left hip. It is the same sword in every view. From the front most of it is hidden behind the body. ${tail}`,
      seed: 7,
      no_background: true,
    }),
  },
  {
    id: "T2",
    item: "sword",
    note: "sword, reference image of the held sword plus text, three facings in one call",
    body: async () => ({
      image: await b64(await load(new URL("input-chroma-sheet.png", OUT))),
      method: "reference",
      reference_image: await b64(
        await load(new URL("input-ref-sword.png", OUT)),
      ),
      description: `${views} Add only the sword from the reference image (same blade, crossguard, grip and colors), stowed on the character's back in all three views: the bare blade strapped diagonally across the back, hilt up behind the right shoulder, blade pointing down toward the left hip. It is the same sword in every view. From the front most of it is hidden behind the body. ${tail}`,
      seed: 7,
      no_background: true,
    }),
  },
  {
    id: "T3",
    item: "bow",
    note: "bow, text only, three facings in one call",
    body: async () => ({
      image: await b64(await load(new URL("input-chroma-sheet.png", OUT))),
      method: "text",
      description: `${views} Add only ${BOW}, slung on the character's back in all three views: carried diagonally across the back with the string against the back, upper limb behind the right shoulder. It is the same bow in every view. From the front most of it is hidden behind the body. ${tail}`,
      seed: 7,
      no_background: true,
    }),
  },
];
const ledgerUrl = new URL("ledger.json", OUT);
const ledger: Record<string, any> = existsSync(ledgerUrl)
  ? JSON.parse(readFileSync(ledgerUrl, "utf8"))
  : {};
const saveLedger = () =>
  writeFileSync(ledgerUrl, JSON.stringify(ledger, null, 1));
const CAP = 15;

const cmd = process.argv[2];
if (cmd === "prepare") {
  const rest = Object.fromEntries(
    DIRS.map((d) => [d, bodyCell(d, "rest")]),
  ) as Record<Dir, Img>;
  const chroma = Object.fromEntries(
    DIRS.map((d) => [d, toChroma(rest[d], KEY)]),
  ) as Record<Dir, Img>;
  await save("input-chroma-sheet.png", packed(chroma));
  await save("input-body-sheet.png", packed(rest));
  const sword = await held("a-sword96"),
    bow = await held("a-bow96");
  // Reference: the held sword as drawn in the south Standing, cropped to its pixels (must fit the 96x64 edit canvas).
  const sb = bounds(sword.south);
  await save(
    "input-ref-sword.png",
    crop(sword.south, sb.x0, sb.y0, sb.x1 - sb.x0 + 1, sb.y1 - sb.y0 + 1),
  );
  const heldRow = (it: Record<Dir, Img>) =>
    DIRS.map((d) =>
      over(crop(over(makeImg(96, 96), rest[d], 16, 16), 0, 0, 96, 96), it[d]),
    );
  await save(
    "inputs.png",
    sheet([[packed(rest), packed(chroma)], heldRow(sword), heldRow(bow)], 3),
  );
  console.log("windows", WX, "ref sword", sb);
} else if (cmd === "run") {
  const t = TESTS.find((x) => x.id === process.argv[3]);
  if (!t) throw new Error("unknown test");
  if (ledger[t.id])
    throw new Error(
      `${t.id} already has a record (${ledger[t.id].status}); not resending`,
    );
  const spent = Object.values(ledger).reduce(
    (n: number, r: any) => n + (r.gens ?? 5),
    0,
  );
  if (spent + 5 > CAP)
    throw new Error(`cap: ${spent} spent, +5 would exceed ${CAP}`);
  const body = await t.body();
  const before = await balance();
  ledger[t.id] = {
    status: "pending",
    note: t.note,
    endpoint: "/edit-image-pro-flash",
    quote: 5,
    before,
    sent: new Date().toISOString(),
    params: {
      ...body,
      image: "[input-chroma-sheet.png 96x64]",
      ...(body.reference_image
        ? { reference_image: "[input-ref-sword.png]" }
        : {}),
    },
  };
  saveLedger();
  let res: any;
  try {
    res = await job("/edit-image-pro-flash", body);
  } catch (e: any) {
    ledger[t.id].status = "error";
    ledger[t.id].error = String(e.message ?? e).slice(0, 800);
    ledger[t.id].after = await balance();
    saveLedger();
    throw e;
  }
  const after = await balance();
  const lr = res.last_response ?? res;
  let img: Img | undefined;
  const im = lr?.image ?? lr?.images?.[0];
  if (im?.base64)
    img = await decodePngBytes(
      new Uint8Array(
        Buffer.from(
          String(im.base64).replace(/^data:image\/png;base64,/, ""),
          "base64",
        ),
      ),
    );
  else if (lr?.image_url)
    img = await decodePngBytes(
      new Uint8Array(await (await fetch(lr.image_url)).arrayBuffer()),
    );
  if (img) await save(`${t.id}-raw.png`, img);
  ledger[t.id] = {
    ...ledger[t.id],
    status: res.status,
    after,
    usdSpent: +(before.usd - after.usd).toFixed(4),
    usage: lr?.usage ?? res.usage ?? null,
    size: img ? `${img.w}x${img.h}` : null,
    responseKeys: Object.keys(lr ?? {}),
    error:
      res.status === "failed" ? JSON.stringify(lr).slice(0, 600) : undefined,
  };
  saveLedger();
  console.log(
    t.id,
    res.status,
    ledger[t.id].size,
    "usd",
    ledger[t.id].usdSpent,
    JSON.stringify(ledger[t.id].usage),
  );
} else if (cmd === "analyze") {
  const rest = Object.fromEntries(
    DIRS.map((d) => [d, bodyCell(d, "rest")]),
  ) as Record<Dir, Img>;
  const heldItems = {
    sword: await held("a-sword96"),
    bow: await held("a-bow96"),
  };
  const metrics: Record<string, unknown> = {};
  for (const t of TESTS) {
    if (!existsSync(new URL(`${t.id}-raw.png`, OUT))) continue;
    const raw = await load(new URL(`${t.id}-raw.png`, OUT));
    const outs = unpack(raw);
    const rows: Img[][] = [[], [], [], [], [], []];
    metrics[t.id] = {};
    for (const d of DIRS) {
      const s0 = fromApi(rig.rest[d].keypoints, rig.cell);
      const c = extractCell({
        key: `rest/${d}/0`,
        call: 0,
        base: rest[d],
        out: outs[d],
        route: KEY,
        band: bandOf("back", s0, N),
      });
      const behind = d !== "north";
      const comp = behind
        ? over(over(makeImg(N, N), c.layer), rest[d])
        : over(rest[d], c.layer);
      (metrics[t.id] as any)[d] = {
        area: c.area,
        keyKept: c.keyKept?.toFixed(3),
        keyLost: c.keyLost,
        g2Fail: g2Fails(c),
        keyOutside: c.keyOutside?.toFixed(3),
        g3Fail: (c.keyOutside ?? 0) > GATES.keyOutside,
        specks: c.specks,
        stray: c.stray,
        shifted: c.shifted,
      };
      await save(`${t.id}-${d}-layer.png`, c.layer);
      const v = (im: Img) => crop(im, WX[d], 0, CW, N);
      rows[0].push(v(rest[d]));
      rows[1].push(
        v(
          unpad(
            over(over(makeImg(96, 96), rest[d], 16, 16), heldItems[t.item][d]),
          ),
        ),
      );
      rows[2].push(v(c.input));
      rows[3].push(v(outs[d]));
      rows[4].push(v(c.layer));
      rows[5].push(v(comp), v(over(rest[d], c.layer)));
    }
    // Rows: body, held item as drawn, chroma input, raw output, extracted layer, composite (behind body | over body) per facing.
    await save(`${t.id}-sheet.png`, sheet(rows, 4));
  }
  writeFileSync(new URL("metrics.json", OUT), JSON.stringify(metrics, null, 1));
  console.log(JSON.stringify(metrics, null, 1));
} else if (cmd === "follow") {
  // Q6: carry the stowed Standing layer through walk with a back point (35% from NECK to the hip midpoint), integer moves only.
  const id = process.argv[3];
  const kp = (ks: Kp[], l: string): P | undefined => {
    const k = ks.find((q) => q.label === l);
    return k && { x: k.x * N, y: k.y * N };
  };
  const back = (ks: Kp[]): P => {
    const n = kp(ks, "NECK")!,
      l = kp(ks, "LEFT HIP")!,
      r = kp(ks, "RIGHT HIP")!;
    return {
      x: n.x + 0.35 * ((l.x + r.x) / 2 - n.x),
      y: n.y + 0.35 * ((l.y + r.y) / 2 - n.y),
    };
  };
  const rows: Img[][] = [];
  const drift: Record<string, string> = {};
  const order = (process.argv[4] ?? "behind,behind,over").split(",");
  const dirs: (Dir | "west")[] = ["south", "east", "north", "west"];
  for (const dd of dirs) {
    const d: Dir = dd === "west" ? "east" : dd;
    const layer = await load(new URL(`${id}-${d}-layer.png`, OUT));
    const b0 = back(rig.rest[d].keypoints);
    const anim = rig.animations.find((a: any) => a.id === "walk");
    const row: Img[] = [];
    const xs: number[] = [],
      ys: number[] = [];
    for (let i = 0; i < anim.cells; i++) {
      const body = bodyCell(d, `walk/${i}`);
      const b = back(anim.sources[d].keypoints[i]);
      const dx = Math.round(b.x - b0.x),
        dy = Math.round(b.y - b0.y);
      xs.push(dx);
      ys.push(dy);
      const front = order[DIRS.indexOf(d)] === "over";
      let f = front
        ? over(body, layer, dx, dy)
        : over(over(makeImg(N, N), layer, dx, dy), body);
      if (dd === "west") f = flipH(f);
      row.push(crop(f, 8, 8, 48, 56));
    }
    drift[dd] =
      `dx ${Math.min(...xs)}..${Math.max(...xs)}, dy ${Math.min(...ys)}..${Math.max(...ys)}`;
    rows.push(row);
  }
  await save(`${id}-walk-follow.png`, sheet(rows, 3));
  console.log(drift);
} else if (cmd === "compare") {
  // Identity proxies against the held item as drawn: opaque length along the principal axis, distinct colors, and the mean
  // RGB distance from each stowed pixel to the nearest held-item color (0 = only colors the held art uses).
  const heldItems = {
    sword: await held("a-sword96"),
    bow: await held("a-bow96"),
  };
  const px = (im: Img) => {
    const o: [number, number, number][] = [];
    for (let i = 0; i < im.data.length; i += 4)
      if (im.data[i + 3] >= 128)
        o.push([im.data[i], im.data[i + 1], im.data[i + 2]]);
    return o;
  };
  const length = (im: Img) => {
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
    const th = 0.5 * Math.atan2(2 * xy, xx - yy),
      t = ps.map(
        (p) => (p.x - c.x) * Math.cos(th) + (p.y - c.y) * Math.sin(th),
      );
    return Math.max(...t) - Math.min(...t) + 1;
  };
  const out: Record<string, unknown> = {};
  const close: Img[][] = [];
  for (const item of ["sword", "bow"] as const) {
    const pal = new Map<string, [number, number, number]>();
    for (const d of DIRS)
      for (const c of px(heldItems[item][d])) pal.set(c.join(), c);
    const palette = [...pal.values()];
    out[`held-${item}`] = {
      colors: pal.size,
      length: Object.fromEntries(
        DIRS.map((d) => [d, +length(heldItems[item][d]).toFixed(1)]),
      ),
    };
    close.push(
      DIRS.map((d) => {
        const b = bounds(heldItems[item][d]);
        return crop(heldItems[item][d], b.x0 - 1, b.y0 - 1, 40, 40);
      }),
    );
    for (const t of TESTS.filter((x) => x.item === item)) {
      if (!existsSync(new URL(`${t.id}-north-layer.png`, OUT))) continue;
      const row: Img[] = [];
      const r: Record<string, unknown> = {};
      for (const d of DIRS) {
        const L = await load(new URL(`${t.id}-${d}-layer.png`, OUT));
        const cs = px(L);
        const dist = cs.map((c) =>
          Math.min(
            ...palette.map((p) =>
              Math.hypot(c[0] - p[0], c[1] - p[1], c[2] - p[2]),
            ),
          ),
        );
        r[d] = {
          px: cs.length,
          colors: new Set(cs.map((c) => c.join())).size,
          length: +length(L).toFixed(1),
          meanDistToHeldPalette: +(
            dist.reduce((n, v) => n + v, 0) / (dist.length || 1)
          ).toFixed(1),
        };
        const b = bounds(L);
        row.push(crop(L, b.x0 - 1, b.y0 - 1, 40, 40));
      }
      out[t.id] = r;
      close.push(row);
    }
  }
  // Rows: held sword (S, E, N), T1 stowed, T2 stowed, held bow, T3 stowed; each layer cropped to its own pixels.
  await save("identity-closeup.png", sheet(close, 6));
  writeFileSync(new URL("identity.json", OUT), JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out, null, 1));
} else if (cmd === "balance") console.log(JSON.stringify(await balance()));
else
  throw new Error(
    "prepare | run <T1|T2|T3> | analyze | follow <test> | balance",
  );
