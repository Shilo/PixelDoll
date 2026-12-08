// Q1 identity routes on bench body A (48 px body in a 64 px cell, south/east/north) with the real held sword `a-sword96`.
// From app/:
//   node --experimental-transform-types ../docs/research/2026-12-07-weapon-holstering/live-tests-2/q1.ts prepare
//   ... q1.ts run <U1..U8>    one paid call (refused if the ledger has the id; never resent)
//   ... q1.ts analyze         extraction, metrics, contact sheets (free)
import { readFileSync, writeFileSync } from "node:fs";
import { KEY_NAME } from "../../../../app/src/lib/image/chroma.ts";
import {
  axisLength,
  b64,
  behind,
  body,
  bounds,
  caseLayers,
  cellOf,
  components,
  crop,
  extract,
  has,
  keepNear,
  kpPx,
  layout,
  load,
  makeImg,
  meanPalDist,
  over,
  pack,
  paid,
  palCover,
  palette,
  paste,
  restKp,
  save,
  shapeIoU,
  sheet,
  toChroma,
  unpack,
  type Img,
  type Layout,
  analyzeCell,
} from "./lib.ts";

const A = await body("A");
const DIRS = ["south", "east", "north"];
const rest = Object.fromEntries(DIRS.map((d) => [d, cellOf(A, d)])) as Record<
  string,
  Img
>;
const chroma = Object.fromEntries(
  DIRS.map((d) => [d, toChroma(rest[d], "green")]),
) as Record<string, Img>;
const swordL = await caseLayers("a-sword96");
const sword = Object.fromEntries(
  DIRS.map((d) => [d, swordL.get(`rest/${d}/0`)!]),
) as Record<string, Img>;
const heldIn = Object.fromEntries(
  DIRS.map((d) => [d, over(chroma[d], sword[d])]),
) as Record<string, Img>;
const sb = bounds(sword.south);
export const swordRef = crop(
  sword.south,
  sb.x0,
  sb.y0,
  sb.x1 - sb.x0 + 1,
  sb.y1 - sb.y0 + 1,
);
const L32 = layout(A, DIRS, 32);
const L64: Layout = {
  N: 64,
  CW: 64,
  dirs: DIRS,
  wx: { south: 0, east: 0, north: 0 },
};
const L32x = layout(A, DIRS, 32, 32);

export const TAIL = `The ${KEY_NAME.green} mannequin color is a chroma key. Keep it out of the item and preserve every other pixel, the pose, outline, position and transparent background.`;
export const VIEWS3 =
  "This image shows the same pixel-art character three times, side by side: facing the viewer (left), in side view facing right (middle), and seen from behind (right).";
export const PLACE =
  "stowed on the character's back: the bare blade strapped diagonally across the back, the hilt up behind the character's right shoulder and the blade pointing down toward the left hip.";
export const HINTS =
  "In the front view only the hilt and crossguard show, above the shoulder on the viewer's left. In the side view the hilt shows behind the neck and the blade runs down along the back. In the back view the whole sword lies across the back, hilt over the shoulder on the viewer's right.";
const COPY =
  "Copy its blade, crossguard, grip, pommel, colors and length exactly; do not design a different sword.";

const sidecar = async () => {
  const s = pack(L32x, chroma);
  paste(s, swordRef, 96 + Math.floor((32 - swordRef.w) / 2), 20);
  return s;
};
const cells64 = async (set: Record<string, Img>) =>
  Promise.all(
    DIRS.map(async (d) => ({
      image: await b64(set[d]),
      width: 64,
      height: 64,
    })),
  );

interface Test {
  id: string;
  note: string;
  endpoint: string;
  quote: number;
  body: () => Promise<any>;
  /** per-facing 64 px outputs from the raw images */
  cells: (raw: Img[]) => Record<string, Img>;
  input: () => Promise<Img>;
}
const fromPack = (L: Layout) => (raw: Img[]) => unpack(L, raw[0]);
const fromList = (raw: Img[]) =>
  Object.fromEntries(DIRS.map((d, i) => [d, raw[i]])) as Record<string, Img>;
export const TESTS: Test[] = [
  {
    id: "U1",
    note: "Pro Flash reference, optimized prompt, packed 96x64 (round 1 T2 with only the wording changed)",
    endpoint: "/edit-image-pro-flash",
    quote: 5,
    input: async () => pack(L32, chroma),
    body: async () => ({
      image: await b64(pack(L32, chroma)),
      method: "reference",
      reference_image: await b64(swordRef),
      description: `${VIEWS3} The reference image is the exact sword to add. ${COPY} Add only that sword, ${PLACE} ${HINTS} It is the same sword in every view. ${TAIL}`,
      seed: 7,
      no_background: true,
    }),
    cells: fromPack(L32),
  },
  {
    id: "U2",
    note: "Pro Flash text, move: the held sword drawn in hand on the chroma body, packed 192x64 (full 64 px cells)",
    endpoint: "/edit-image-pro-flash",
    quote: 6,
    input: async () => pack(L64, heldIn),
    body: async () => ({
      image: await b64(pack(L64, heldIn)),
      method: "text",
      description: `${VIEWS3} The character holds a sword in one hand. Move that exact sword from the hand onto the back in all three views. ${COPY} Put it ${PLACE} ${HINTS} Remove the sword from the hand; the empty hand stays the same ${KEY_NAME.green} as the rest of the mannequin. ${TAIL}`,
      seed: 7,
      no_background: true,
    }),
    cells: fromPack(L64),
  },
  {
    id: "U3",
    note: "Pro Flash text, sidecar: the held sword shown in a fourth 32 px panel, packed 128x64",
    endpoint: "/edit-image-pro-flash",
    quote: 6,
    input: sidecar,
    body: async () => ({
      image: await b64(await sidecar()),
      method: "text",
      description: `This image has four panels. The first three show the same pixel-art character facing the viewer, in side view facing right, and seen from behind. The fourth panel (far right) shows a sword. Draw that exact sword on the character in the first three panels. ${COPY} Put it ${PLACE} ${HINTS} Leave the fourth panel unchanged. ${TAIL}`,
      seed: 7,
      no_background: true,
    }),
    cells: fromPack(L32x),
  },
  {
    id: "U4",
    note: "edit-images-v2 edit_with_reference: three 64 px chroma cells, reference = the held sword",
    endpoint: "/edit-images-v2",
    quote: 10,
    input: async () => pack(L64, chroma),
    body: async () => ({
      method: "edit_with_reference",
      edit_images: await cells64(chroma),
      image_size: { width: 64, height: 64 },
      reference_image: {
        image: await b64(swordRef),
        width: swordRef.w,
        height: swordRef.h,
      },
      description: `The three images show the same pixel-art character facing the viewer, in side view facing right, and seen from behind. The reference image is the exact sword to add. ${COPY} Add only that sword, ${PLACE} ${HINTS} ${TAIL}`,
      seed: 7,
      no_background: true,
    }),
    cells: fromList,
  },
  {
    id: "U5",
    note: "edit-images-v2 edit_with_text, move: three 64 px cells with the sword in hand",
    endpoint: "/edit-images-v2",
    quote: 10,
    input: async () => pack(L64, heldIn),
    body: async () => ({
      method: "edit_with_text",
      edit_images: await cells64(heldIn),
      image_size: { width: 64, height: 64 },
      description: `The three images show the same pixel-art character facing the viewer, in side view facing right, and seen from behind, holding a sword. Move that exact sword from the hand onto the back. ${COPY} Put it ${PLACE} ${HINTS} Remove the sword from the hand; the empty hand stays ${KEY_NAME.green} like the rest of the mannequin. ${TAIL}`,
      seed: 7,
      no_background: true,
    }),
    cells: fromList,
  },
  ...DIRS.map((d, i) => ({
    id: `U6${"abc"[i]}`,
    note: `Pixen edit, move, one 64 px cell (${d})`,
    endpoint: "/edit-image-pixen",
    quote: 1,
    input: async () => heldIn[d],
    body: async () => ({
      image: await b64(heldIn[d]),
      description: `Move the sword from the character's hand onto the back: hilt up behind the right shoulder, blade diagonal toward the left hip. ${
        d === "south"
          ? "Front view: only the hilt shows above the shoulder on the viewer's left."
          : d === "east"
            ? "Side view facing right: hilt behind the neck, blade along the back."
            : "Back view: the whole sword across the back, hilt on the viewer's right."
      } Same sword, same colors. The empty hand and body stay bright green; change nothing else.`,
      width: 64,
      height: 64,
      seed: 7,
      no_background: true,
    }),
    cells: (raw: Img[]) => ({ [d]: raw[0] }),
  })),
  {
    id: "U7",
    note: "Pixen edit, move, packed 192x64",
    endpoint: "/edit-image-pixen",
    quote: 1,
    input: async () => pack(L64, heldIn),
    body: async () => ({
      image: await b64(pack(L64, heldIn)),
      description:
        "Three views of one character holding a sword: front, side facing right, back. Move the sword from the hand onto the back in every view: hilt up behind the right shoulder, blade diagonal toward the left hip. Front: hilt above the shoulder on the viewer's left. Back: whole sword across the back, hilt on the viewer's right. Same sword and colors. Empty hands and body stay bright green; change nothing else.",
      width: 192,
      height: 64,
      seed: 7,
      no_background: true,
    }),
    cells: fromPack(L64),
  },
  {
    id: "U8",
    note: "transfer-outfit-v2: reference = the held sword, frames = three 64 px chroma cells",
    endpoint: "/transfer-outfit-v2",
    quote: 10,
    input: async () => pack(L64, chroma),
    body: async () => ({
      reference_image: {
        image: await b64(swordRef),
        size: { width: swordRef.w, height: swordRef.h },
      },
      frames: await Promise.all(
        DIRS.map(async (d) => ({
          image: await b64(chroma[d]),
          size: { width: 64, height: 64 },
        })),
      ),
      image_size: { width: 64, height: 64 },
      additional_instructions: `The frames show the same character facing the viewer, in side view facing right, and seen from behind. The reference is a sword: add exactly that sword ${PLACE} ${HINTS} ${TAIL}`,
      seed: 7,
      no_background: true,
    }),
    cells: fromList,
  },
];

function rawOf(id: string): string[] {
  const out: string[] = [];
  if (has(`${id}-raw.png`)) out.push(`${id}-raw.png`);
  for (let i = 0; has(`${id}-raw-${i}.png`); i++)
    out.push(`${id}-raw-${i}.png`);
  return out;
}

const cmd = process.argv[2];
if (cmd === "prepare") {
  await save(
    "A-inputs.png",
    sheet(
      [
        DIRS.map((d) => rest[d]),
        DIRS.map((d) => heldIn[d]),
        [pack(L32, chroma), await sidecar()],
        [swordRef],
      ],
      3,
    ),
  );
  console.log("L32", L32.wx, "sword ref", swordRef.w, swordRef.h);
} else if (cmd === "run") {
  const t = TESTS.find((x) => x.id === process.argv[3]);
  if (!t) throw new Error("unknown test");
  await paid(t.id, t.endpoint, t.quote, t.note, await t.body());
} else if (cmd === "analyze") {
  const heldPal = palette(DIRS.map((d) => sword[d]));
  const metrics: Record<string, any> = {};
  const close: Img[][] = [
    DIRS.map((d) => {
      const b = bounds(sword[d]);
      return crop(sword[d], b.x0 - 1, b.y0 - 1, 40, 40);
    }),
  ];
  // Round 1 baselines (T1 text, T2 naive reference) re-scored with the same metrics.
  const r1 = new URL("../live-tests/", import.meta.url);
  const extra: { id: string; cells: Record<string, Img> }[] = [];
  for (const id of ["T1", "T2"]) {
    const raw = await load(new URL(`${id}-raw.png`, r1));
    extra.push({ id, cells: unpack(L32, raw) });
  }
  const groups = new Map<string, Record<string, Img>>();
  for (const e of extra) groups.set(e.id, e.cells);
  for (const t of TESTS) {
    const files = rawOf(t.id);
    if (!files.length) continue;
    const raw = await Promise.all(
      files.map((f) => load(new URL(f, import.meta.url))),
    );
    const key = t.id.replace(/[abc]$/, "");
    groups.set(key, { ...(groups.get(key) ?? {}), ...t.cells(raw) });
  }
  for (const [id, cells] of groups) {
    const rows: Img[][] = [[], [], [], [], []];
    metrics[id] = {};
    const cl: Img[] = [];
    for (const d of DIRS) {
      if (!cells[d]) continue;
      const out = cells[d].w === 64 ? cells[d] : crop(cells[d], 0, 0, 64, 64);
      const moveRoute = /^U[2567]/.test(id);
      const a = await analyzeCell({
        b: A,
        dir: d,
        restIm: rest[d],
        out,
        heldPal,
        heldRef: swordRef,
        heldLayer: moveRoute ? sword[d] : undefined,
      });
      metrics[id][d] = a.m;
      await save(`${id}-${d}-layer.png`, a.clean);
      rows[0].push(moveRoute ? heldIn[d] : chroma[d]);
      rows[1].push(out);
      rows[2].push(a.c.layer);
      rows[3].push(a.clean);
      rows[4].push(
        d === "north" ? over(rest[d], a.clean) : behind(rest[d], a.clean),
      );
      const b = bounds(a.clean);
      cl.push(
        b.y1 >= 0 ? crop(a.clean, b.x0 - 1, b.y0 - 1, 40, 40) : makeImg(40, 40),
      );
    }
    close.push(cl);
    // rows: input, raw output, production extraction, near rule (main + within 2 px), composite (behind in S/E, over in N)
    await save(`${id}-sheet.png`, sheet(rows, 4));
  }
  await save("Q1-identity-closeup.png", sheet(close, 6));
  writeFileSync(
    new URL("q1-metrics.json", import.meta.url),
    JSON.stringify(metrics, null, 1),
  );
  for (const [id, m] of Object.entries(metrics))
    for (const [d, v] of Object.entries(m as any))
      console.log(id, d, JSON.stringify(v));
} else throw new Error("prepare | run <id> | analyze");
