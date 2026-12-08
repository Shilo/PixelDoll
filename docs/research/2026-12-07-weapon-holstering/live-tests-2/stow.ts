// Round 2, Q2 to Q5: the Pixen per-facing routes ("move" with the item in hand, "sidecar" with the item art beside the
// body) and Pro Flash packed sidecar sheets, on bench bodies A (48 px, S/E/N), B (60 px in 80, eight directions, five drawn)
// and N (121 px in 160, S/E/N). From app/:
//   node --experimental-transform-types ../docs/research/2026-12-07-weapon-holstering/live-tests-2/stow.ts plan [group]
//   ... stow.ts run <group>       paid; each id is sent once (ledger), stops at the first error
//   ... stow.ts analyze <group>   free
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { KEY_NAME } from "../../../../app/src/lib/image/chroma.ts";
import { proFlashImageGens } from "../../../../app/src/lib/pixellab/routes.ts";
import {
  analyzeCell,
  b64,
  behind,
  body,
  bounds,
  caseLayers,
  cellOf,
  crop,
  extract,
  has,
  keepNear,
  layout,
  ledger,
  load,
  makeImg,
  over,
  pack,
  paid,
  palette,
  paste,
  save,
  sheet,
  toChroma,
  unpack,
  type Body,
  type Img,
  type Layout,
} from "./lib.ts";

const TAIL = `The ${KEY_NAME.green} mannequin color is a chroma key. Keep it out of the item and preserve every other pixel, the pose, outline, position and transparent background.`;
const COPY =
  "Copy its shape, parts, colors and length exactly; do not design a different one.";
type Kind = "sword" | "greatsword" | "shield" | "bow" | "dagger";
const NOUN: Record<Kind, string> = {
  sword: "sword",
  greatsword: "two-handed greatsword",
  shield: "round shield",
  bow: "bow",
  dagger: "dagger",
};
const PLACE: Record<Kind, string> = {
  sword:
    "on the back, strapped diagonally: hilt up behind the right shoulder, blade toward the left hip.",
  greatsword:
    "on the back, strapped diagonally: hilt up above the right shoulder, the long blade reaching down past the left hip.",
  shield:
    "strapped flat on the back between the shoulders, its face turned outward.",
  bow: "slung diagonally across the back, string against the back: upper limb behind the right shoulder, lower limb at the left hip.",
  dagger: "in a sheath on the right hip, hilt up.",
};
const LONG = (n: string): Record<string, string> => ({
  south: `Front view: it is behind the body, so only the ${n} peeks out above the right shoulder, on the viewer's left.`,
  "south-east": `Three-quarter front view: it is behind the body; only the ${n} peeks out above the right shoulder, on the viewer's left.`,
  east: "Side view facing right: the top end sticks up behind the neck and the rest runs down along the back.",
  "north-east":
    "Three-quarter back view: it lies across the back, top end above the right shoulder on the viewer's right.",
  north:
    "Back view: all of it lies across the back, top end over the right shoulder on the viewer's right.",
});
const HINT: Record<Kind, Record<string, string>> = {
  sword: LONG("hilt and crossguard"),
  greatsword: LONG("hilt and crossguard"),
  bow: LONG("upper limb tip"),
  shield: {
    south:
      "Front view: it is behind the body; only its rim peeks out around the shoulders and sides.",
    "south-east":
      "Three-quarter front view: it is behind the body; only the rim peeks out at the back edge.",
    east: "Side view facing right: seen almost edge-on, a narrow curved shape against the back.",
    "north-east":
      "Three-quarter back view: the shield covers most of the back, slightly turned.",
    north:
      "Back view: the whole round shield face covers the middle of the back.",
  },
  dagger: {
    south: "Front view: on the right hip, the viewer's left.",
    "south-east":
      "Three-quarter front view: on the near hip, the viewer's left.",
    east: "Side view facing right: on the near hip, hilt up.",
    "north-east":
      "Three-quarter back view: on the right hip, the viewer's right.",
    north: "Back view: on the right hip, the viewer's right.",
  },
};
const OVER = (k: Kind, d: string) =>
  k === "dagger" || d === "north" || d === "north-east";
const HELD: Record<Kind, string> = {
  sword:
    "a straight steel sword in the right hand (on the viewer's left), pointing down at the side",
  greatsword:
    "a large two-handed greatsword in the right hand (on the viewer's left), tip resting near the feet",
  shield:
    "a round wooden shield with an iron rim in the left hand (on the viewer's right), at the side",
  bow: "a curved wooden bow in the left hand (on the viewer's right), at the side",
  dagger:
    "a short steel dagger in the right hand (on the viewer's left), pointing down",
};
const ceil4 = (n: number) => Math.ceil(n / 4) * 4;

// ---------- material ----------
const A = await body("A"),
  B = await body("B"),
  N = await body("N");
const DIRS: Record<string, string[]> = {
  A: ["south", "east", "north"],
  B: ["south", "south-east", "east", "north-east", "north"],
  N: ["south", "east", "north"],
};
const BODY: Record<string, Body> = { A, B, N };
const restOf = (b: Body, d: string) => cellOf(b, d);
const chromaOf = (b: Body, d: string) => toChroma(restOf(b, d), "green");
const swordA = await caseLayers("a-sword96");
const bowA = await caseLayers("a-bow96");
const cape = await caseLayers("b-cloak");
const cropItem = (im: Img) => {
  const b = bounds(im);
  return crop(im, b.x0, b.y0, b.x1 - b.x0 + 1, b.y1 - b.y0 + 1);
};
/** Item reference art: body A's real held sword; elsewhere the held item drawn by the H-* Pixen edits (south). */
async function itemRef(
  bn: string,
  k: Kind,
): Promise<{ ref: Img; held?: Record<string, Img> } | undefined> {
  if (bn === "A" && k === "sword") {
    const held = Object.fromEntries(
      DIRS.A.map((d) => [d, swordA.get(`rest/${d}/0`)!]),
    );
    return { ref: cropItem(held.south), held };
  }
  if (!has(`H-${bn}-${k}-item.png`)) return undefined;
  return { ref: await load(new URL(`H-${bn}-${k}-item.png`, import.meta.url)) };
}

// ---------- tests ----------
interface T {
  id: string;
  group: string;
  note: string;
  endpoint: string;
  quote: number;
  bn: string;
  kind: Kind;
  /** facings the call covers */
  dirs: string[];
  body: () => Promise<any>;
  input: () => Promise<Img>;
  cells: (raw: Img) => Record<string, Img>;
  base?: (d: string) => Img;
  route: "move" | "sidecar" | "flash" | "held";
}
const tests: T[] = [];
const pixen = (image: Img, description: string, seed: number) => async () => {
  if (description.length > 500)
    throw new Error(`description ${description.length} chars > 500`);
  return {
    image: await b64(image),
    description,
    width: image.w,
    height: image.h,
    seed,
    no_background: true,
  };
};
/** A body cell with the item art in a panel at the right, at chest height. */
function sidecarCell(base: Img, ref: Img, b: Body) {
  const pw = ceil4(Math.max(32, ref.w + 6));
  const o = makeImg(base.w + pw, base.h);
  paste(o, base, 0, 0);
  const y = Math.max(0, Math.min(base.h - ref.h, Math.round(b.N * 0.3)));
  paste(o, ref, base.w + Math.floor((pw - ref.w) / 2), y);
  return o;
}
const firstCell = (b: Body, d: string) => (raw: Img) => ({
  [d]: crop(raw, 0, 0, b.N, b.N),
});

function pixenTests(
  group: string,
  bn: string,
  k: Kind,
  route: "move" | "sidecar",
  seed: number,
  tag: string,
  base?: (d: string) => Img,
) {
  const b = BODY[bn];
  for (const d of DIRS[bn]) {
    const inputOf = async () => {
      const it = (await itemRef(bn, k))!;
      const bc = base ? base(d) : chromaOf(b, d);
      return route === "move"
        ? over(bc, it.held![d])
        : sidecarCell(bc, it.ref, b);
    };
    const n = NOUN[k];
    const desc =
      route === "move"
        ? `Move the ${n} from the character's hand ${PLACE[k]} ${HINT[k][d]} Same ${n}, same colors and size. The empty hand and body stay bright green; change nothing else.`
        : `The picture at the right is a ${n}. Put this exact ${n} (same shape, colors and size) on the character ${PLACE[k]} ${HINT[k][d]} Leave the picture at the right as it is. The character stays bright green; change nothing else.`;
    tests.push({
      id: `${tag}-${d}`,
      group,
      note: `Pixen ${route}, body ${bn}, ${k}, ${d}, seed ${seed}${base ? ", cape on the input" : ""}`,
      endpoint: "/edit-image-pixen",
      quote: 1,
      bn,
      kind: k,
      dirs: [d],
      route,
      input: inputOf,
      body: async () => pixen(await inputOf(), desc, seed)(),
      cells: firstCell(b, d),
      base,
    });
  }
}
// Q2: Pixen move with the improved front-view wording, three seeds; Pixen sidecar on the same body.
for (const s of [7, 11, 23])
  pixenTests("q2", "A", "sword", "move", s, `PAm${s}`);
pixenTests("q2", "A", "sword", "sidecar", 7, "PAs7");

// Pro Flash packed sidecar (round 2's U3 shape) on any body: windows of CW px per facing plus a panel with the item.
function flashSidecar(
  group: string,
  id: string,
  bn: string,
  k: Kind,
  CW0: number,
  seed: number,
  views: string,
  base?: (d: string) => Img,
) {
  const b = BODY[bn];
  const dirs = DIRS[bn];
  const mk = async () => {
    const it = (await itemRef(bn, k))!;
    const pw = ceil4(Math.max(16, it.ref.w + 4));
    // CW0 = 0: the widest windows (max 48 px) that keep the canvas within 256 px
    const CW =
      CW0 || Math.min(48, Math.floor((256 - pw) / dirs.length / 4) * 4);
    const L = layout(b, dirs, CW, pw);
    const im = pack(
      L,
      Object.fromEntries(dirs.map((d) => [d, base ? base(d) : chromaOf(b, d)])),
    );
    paste(
      im,
      it.ref,
      CW * dirs.length + Math.floor((pw - it.ref.w) / 2),
      Math.round(b.N * 0.3),
    );
    return { L, im };
  };
  const hints = dirs.map((d) => HINT[k][d]).join(" ");
  tests.push({
    id,
    group,
    note: `Pro Flash sidecar, body ${bn}, ${k}, ${dirs.length} facings packed, seed ${seed}${base ? ", cape on the input" : ""}`,
    base,
    endpoint: "/edit-image-pro-flash",
    quote: 0, // set at plan time from the canvas
    bn,
    kind: k,
    dirs,
    route: "flash",
    input: async () => (await mk()).im,
    body: async () => {
      const { im } = await mk();
      return {
        image: await b64(im),
        method: "text",
        description: `${views} The last panel (far right) shows a ${NOUN[k]}. Draw that exact ${NOUN[k]} on the character in every character panel. ${COPY} Put it ${PLACE[k]} ${hints} It is the same ${NOUN[k]} in every view. Leave the last panel unchanged. ${TAIL}`,
        seed,
        no_background: true,
      };
    },
    cells: () => ({}), // set below (needs the layout)
  });
  const t = tests[tests.length - 1];
  t.cells = (raw) => unpackSync(t, raw);
  (t as any).layout = async () => (await mk()).L;
}
const LAYOUTS = new Map<string, Layout>();
const unpackSync = (t: T, raw: Img) => unpack(LAYOUTS.get(t.id)!, raw);
const V3 =
  "The first three panels show the same pixel-art character facing the viewer, in side view facing right, and seen from behind.";
const V5 =
  "The first five panels show the same pixel-art character facing the viewer, three-quarter front facing right, side view facing right, three-quarter back facing right, and seen from behind.";
for (const s of [7, 11, 23])
  flashSidecar("q2", `FAs${s}`, "A", "sword", 32, s, V3);

// Held item art for bodies B and N (one Pixen edit on the south chroma cell each), the reference for the stow routes.
for (const [bn, k] of [
  ["B", "sword"],
  ["B", "greatsword"],
  ["B", "shield"],
  ["B", "bow"],
  ["B", "dagger"],
  ["N", "sword"],
] as [string, Kind][]) {
  const b = BODY[bn];
  tests.push({
    id: `H-${bn}-${k}`,
    group: "held",
    note: `Pixen held ${k} on body ${bn} south (reference art)`,
    endpoint: "/edit-image-pixen",
    quote: 1,
    bn,
    kind: k,
    dirs: ["south"],
    route: "held",
    input: async () => chromaOf(b, "south"),
    body: pixen(
      chromaOf(b, "south"),
      `The character holds ${HELD[k]}. Add only that item. The bright green body stays unchanged; change nothing else.`,
      5,
    ),
    cells: firstCell(b, "south"),
  });
}
// Q3/Q4: body B, eight directions (five drawn), each shape; dagger at the hip; Pro Flash packed comparison; body N.
for (const k of ["sword", "greatsword", "shield", "bow", "dagger"] as Kind[])
  flashSidecar("b", `FBs-${k}`, "B", k, 0, 7, V5);
// FBs-bow was refused by the content filter (code 5000, not billed); one reworded request without "string against the back".
PLACE_BOW2: {
  const k = "bow" as Kind;
  const saved = PLACE.bow;
  PLACE.bow =
    "slung diagonally across the back: upper limb behind the right shoulder, lower limb at the left hip.";
  flashSidecar("b2", "FBs-bow2", "B", k, 0, 7, V5);
  const t = tests[tests.length - 1],
    b0 = t.body;
  t.body = async () => {
    PLACE.bow =
      "slung diagonally across the back: upper limb behind the right shoulder, lower limb at the left hip.";
    const r = await b0();
    PLACE.bow = saved;
    return r;
  };
  PLACE.bow = saved;
}
flashSidecar("n", "FNs-sword", "N", "sword", 64, 7, V3);
// Q5: sword stowed over a cape (b-cloak Standing drawn on the chroma body in its real colors).
const capeBase = (d: string) => over(chromaOf(B, d), cape.get(`rest/${d}/0`)!);
flashSidecar(
  "cape",
  "FBc-sword",
  "B",
  "sword",
  0,
  7,
  `${V5} The character wears a cape; draw the item over the cape where both show.`,
  capeBase,
);

for (const t of tests)
  if (t.route === "flash" && (await itemRef(t.bn, t.kind))) {
    const L = await (t as any).layout();
    LAYOUTS.set(t.id, L);
    t.quote = proFlashImageGens(
      Math.max(L.CW * L.dirs.length + (L.extra ?? 0), L.N),
    );
  }

// ---------- commands ----------
const cmd = process.argv[2],
  group = process.argv[3];
const sel = tests.filter((t) => !group || t.group === group || t.id === group);
const rawFile = (id: string) =>
  has(`${id}-raw-0.png`)
    ? `${id}-raw-0.png`
    : has(`${id}-raw.png`)
      ? `${id}-raw.png`
      : undefined;
if (cmd === "plan") {
  for (const t of sel)
    console.log(t.id, t.endpoint, t.quote, ledger[t.id]?.status ?? "-", t.note);
  console.log(
    "total quote",
    sel.filter((t) => !ledger[t.id]).reduce((n, t) => n + t.quote, 0),
  );
  // inputs sheet
  const ins: Img[] = [];
  for (const t of sel) {
    try {
      ins.push(await t.input());
    } catch {
      /* item art not made yet */
    }
  }
  if (ins.length && group)
    await save(
      `inputs-${group}.png`,
      sheet(
        [ins.slice(0, 8), ins.slice(8, 16), ins.slice(16, 24), ins.slice(24)],
        2,
      ),
    );
} else if (cmd === "run") {
  for (const t of sel) {
    if (ledger[t.id]) continue;
    if (t.route !== "held" && !(await itemRef(t.bn, t.kind)))
      throw new Error(`${t.id}: item art missing (run held first)`);
    await paid(t.id, t.endpoint, t.quote, t.note, await t.body());
    if (t.route === "held") await heldItem(t);
  }
} else if (cmd === "analyze") {
  const all: Record<string, any> = existsSync(
    new URL("stow-metrics.json", import.meta.url),
  )
    ? JSON.parse(
        readFileSync(new URL("stow-metrics.json", import.meta.url), "utf8"),
      )
    : {};
  // group per test family (id without the facing)
  const fam = new Map<string, T[]>();
  for (const t of sel) {
    if (!rawFile(t.id) || t.route === "held") continue;
    const f =
      t.dirs.length > 1
        ? t.id
        : t.id.slice(0, t.id.length - t.dirs[0].length - 1);
    fam.set(f, [...(fam.get(f) ?? []), t]);
  }
  for (const [f, ts] of fam) {
    const t0 = ts[0];
    const b = BODY[t0.bn];
    const it = (await itemRef(t0.bn, t0.kind))!;
    const pal = palette([it.ref]);
    const rows: Img[][] = [[], [], [], [], []];
    all[f] = { route: t0.route, body: t0.bn, kind: t0.kind, dirs: {} };
    for (const t of ts) {
      const raw = await load(new URL(rawFile(t.id)!, import.meta.url));
      const cells = t.cells(raw);
      const input = await t.input();
      for (const d of t.dirs) {
        let out = cells[d];
        const rest = restOf(b, d);
        if (t.base) {
          // cape input: pixels the model left as the input's cape are not the stowed item (key them back to the body)
          const ch = chromaOf(b, d),
            capePal = palette(t.dirs.map((x) => cape.get(`rest/${x}/0`)!));
          out = { w: out.w, h: out.h, data: new Uint8ClampedArray(out.data) };
          for (let p = 0; p < out.w * out.h; p++) {
            const i = p * 4;
            if (!out.data[i + 3]) continue;
            // the model redraws the cape slightly, so match against the cape's colors rather than its exact pixels
            const dd = Math.min(
              ...capePal.map((c) =>
                Math.hypot(
                  out.data[i] - c[0],
                  out.data[i + 1] - c[1],
                  out.data[i + 2] - c[2],
                ),
              ),
            );
            if (dd < 32)
              out.data.set(
                ch.data[i + 3] ? ch.data.subarray(i, i + 4) : [0, 0, 0, 0],
                i,
              );
          }
        }
        const a = await analyzeCell({
          b,
          dir: d,
          restIm: rest,
          out,
          heldPal: pal,
          heldRef: it.ref,
          heldLayer: t.route === "move" ? it.held![d] : undefined,
        });
        all[f].dirs[d] = a.m;
        await save(`${f}-${d}-layer.png`, a.clean);
        const capeL = t.base ? cape.get(`rest/${d}/0`)! : undefined;
        const dressed = capeL
          ? OVER(t0.kind, d)
            ? over(rest, capeL)
            : over(over(makeImg(b.N, b.N), capeL), rest)
          : rest;
        rows[0].push(t.dirs.length > 1 ? crop(input, 0, 0, 1, 1) : input);
        rows[1].push(t.dirs.length > 1 ? out : raw);
        rows[2].push(a.clean);
        rows[3].push(
          OVER(t0.kind, d) ? over(dressed, a.clean) : behind(dressed, a.clean),
        );
        if (t.dirs.length > 1 && d === t.dirs[0]) rows[0] = [input, raw];
      }
    }
    // rows: input, raw output (per-facing cell for packed calls), extracted layer (main + parts within 2 px), composite
    await save(`${f}-sheet.png`, sheet(rows, b.N > 100 ? 2 : 3));
    for (const [d, m] of Object.entries(all[f].dirs))
      console.log(f, d, JSON.stringify(m));
  }
  writeFileSync(
    new URL("stow-metrics.json", import.meta.url),
    JSON.stringify(all, null, 1),
  );
} else throw new Error("plan [group] | run <group|id> | analyze [group]");

/** H-*: cut the held item out of the Pixen edit (production chroma extraction, main component + parts within 2 px). */
async function heldItem(t: T) {
  const b = BODY[t.bn];
  const raw = await load(new URL(rawFile(t.id)!, import.meta.url));
  const out = crop(raw, 0, 0, b.N, b.N);
  const c = extract(
    b,
    "south",
    restOf(b, "south"),
    out,
    t.kind === "shield" || t.kind === "bow" ? "off_hand" : "main_hand",
  );
  const L = keepNear(c.layer, 2).layer;
  await save(`H-${t.bn}-${t.kind}-layer.png`, L);
  await save(`H-${t.bn}-${t.kind}-item.png`, cropItem(L));
  console.log(t.id, "keyKept", c.keyKept?.toFixed(3), "area", c.area);
}
