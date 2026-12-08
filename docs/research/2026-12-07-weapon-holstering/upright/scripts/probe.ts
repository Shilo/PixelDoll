import { caseLayers, body, cellOf, sheet, saveTo, axis, restKp, kpPx } from "./common.ts";
const A = await body("A");
const rows = [];
for (const id of ["a-sword96", "a-axe96", "a-bow96"]) {
  const m = await caseLayers(id);
  console.log(id, [...m.keys()].filter((k) => k.startsWith("rest")).join(" "), [...m.keys()].length);
  const row = [];
  for (const d of ["south", "east", "north"]) {
    const l = m.get(`rest/${d}/0`)!;
    const a = axis(l);
    const hand = kpPx(A, restKp(A, d), "RIGHT ARM");
    console.log(" ", d, l.w, l.h, "len", a.len.toFixed(1), "deg", ((a.th * 180) / Math.PI).toFixed(0), "n", a.n, "ends", JSON.stringify([a.lo, a.hi].map((p) => [Math.round(p.x), Math.round(p.y)])), "hand", hand && [Math.round(hand.x), Math.round(hand.y)]);
    row.push(l);
  }
  rows.push(row);
}
rows.unshift(["south", "east", "north"].map((d) => cellOf(A, d)));
await saveTo("offline/probe-held.png", sheet(rows, 4));
