// Free check for Q4: layer pixels over opaque body pixels (they decide whether draw order matters), connected components,
// and the hilt side relative to NECK (character's right shoulder = viewer left in south, viewer right in north).
import { readFileSync } from "node:fs";
import { decodePngBytes } from "../../../../app/src/lib/image/pngraw.ts";
import { components } from "../../../../app/src/lib/image/chroma.ts";
const FIX = new URL("../../../../app/test/fixtures/bench/", import.meta.url);
const b = JSON.parse(readFileSync(new URL("bodyA.json", FIX), "utf8"));
const sheet = await decodePngBytes(
  new Uint8Array(readFileSync(new URL("bodyA.png", FIX))),
);
const out: Record<string, unknown> = {};
for (const t of ["T1", "T2", "T3"])
  for (const [r, d] of (b.rows as string[]).entries()) {
    const L = await decodePngBytes(
      new Uint8Array(
        readFileSync(new URL(`${t}-${d}-layer.png`, import.meta.url)),
      ),
    );
    const m = new Uint8Array(64 * 64);
    let onBody = 0,
      topY = 64,
      topX = 0;
    for (let y = 0; y < 64; y++)
      for (let x = 0; x < 64; x++) {
        if (L.data[(y * 64 + x) * 4 + 3] < 128) continue;
        m[y * 64 + x] = 1;
        if (sheet.data[((r * 64 + y) * sheet.w + x) * 4 + 3] >= 128) onBody++;
        if (y < topY) [topY, topX] = [y, x];
      }
    const comps = components(m, 64, 64)
      .map((c) => c.length)
      .sort((a, b) => b - a);
    const neckX =
      b.rig.rest[d].keypoints.find((k: any) => k.label === "NECK").x * 64;
    out[`${t} ${d}`] = {
      onBody,
      components: comps.join("+"),
      topmostPxX: topX,
      neckX: +neckX.toFixed(1),
      hiltSide: topX < neckX ? "viewer-left" : "viewer-right",
    };
  }
for (const [k, v] of Object.entries(out)) console.log(k, JSON.stringify(v));
