// Free check for Q6: body top row and NECK y per walk frame against Standing (is the follow offset real body motion?).
import { readFileSync } from "node:fs";
import { decodePngBytes } from "../../../../app/src/lib/image/pngraw.ts";
const FIX = new URL("../../../../app/test/fixtures/bench/", import.meta.url);
const b = JSON.parse(readFileSync(new URL("bodyA.json", FIX), "utf8"));
const im = await decodePngBytes(
  new Uint8Array(readFileSync(new URL("bodyA.png", FIX))),
);
const top = (r: number, c: number) => {
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++)
      if (im.data[((r * 64 + y) * im.w + c * 64 + x) * 4 + 3] >= 128) return y;
};
const walk = b.rig.animations.find((a: any) => a.id === "walk");
for (const [r, d] of b.rows.entries()) {
  const neck = (ks: any[]) =>
    (ks.find((k) => k.label === "NECK").y * 64).toFixed(1);
  console.log(
    d,
    "rest top",
    top(r, 0),
    "neck",
    neck(b.rig.rest[d].keypoints),
    "| walk tops",
    Array.from({ length: walk.cells }, (_, i) =>
      top(r, b.cols.indexOf(`walk/${i}`)),
    ).join(","),
    "necks",
    walk.sources[d].keypoints.map(neck).join(","),
  );
}
