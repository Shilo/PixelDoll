// Extract each live result's item (largest part plus parts within 2 px), measure it against the held reference (length,
// verticality, parts, palette distance) and save the palette-snapped item as live/<id>-item.png.
import { writeFileSync } from "node:fs";
import { load, trim, axis, components, keepNear, palette, meanPalDist, snap, saveTo, makeImg, type Img } from "./common.ts";
const L = new URL("../live/", import.meta.url);
const ids = process.argv.slice(2);
const res: any = {};
const opaque = (im: Img) => { const o = makeImg(im.w, im.h); for (let i = 0; i < im.data.length; i += 4) if (im.data[i + 3] >= 128) o.data.set([im.data[i], im.data[i + 1], im.data[i + 2], 255], i); return o; };
for (const id of ids) {
  const input = await load(new URL(`${id}-input.png`, L));
  const raw = opaque(await load(new URL(`${id}-raw.png`, L)));
  const ref = trim(opaque(id.startsWith("T3") ? await load(new URL("T1-sword-s7-input.png", L)) : input));
  const parts = components(raw).sort((a, b) => b.length - a.length);
  const item = trim(keepNear(raw, 2).layer);
  const a = axis(item), ar = axis(ref);
  const pal = palette([ref]);
  const snapped = snap(item, pal);
  await saveTo(`live/${id}-item.png`, item);
  await saveTo(`live/${id}-item-snapped.png`, snapped);
  res[id] = {
    size: `${item.w}x${item.h}`, parts: parts.length, partSizes: parts.slice(0, 4).map((p) => p.length),
    lenOut: +a.len.toFixed(1), lenRef: +ar.len.toFixed(1), lenRatio: +(a.len / ar.len).toFixed(2),
    degFromVertical: +(90 - Math.abs((a.th * 180) / Math.PI)).toFixed(1),
    colorsOut: palette([item]).length, colorsRef: pal.length, palDist: +meanPalDist(item, pal).toFixed(1),
  };
}
writeFileSync(new URL("metrics.json", L), JSON.stringify(res, null, 1));
console.table(res);
