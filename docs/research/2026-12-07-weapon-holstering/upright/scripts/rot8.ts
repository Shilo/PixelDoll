// Sheet of the 8-rotation results (each raw image per row).
import { load, sheet, saveTo, type Img } from "./common.ts";
import { existsSync } from "node:fs";
const L = new URL("../live/", import.meta.url);
const rows: Img[][] = [];
for (const id of ["T6-shield-rot8-s7", "T6-sword-rot8-s7"]) {
  const row: Img[] = [];
  for (let i = 0; i < 12; i++) { const u = new URL(`${id}-raw${i ? `-${i}` : ""}.png`, L); if (existsSync(u)) row.push(await load(u)); }
  rows.push(row);
}
await saveTo("live/T6-rot8-sheet.png", sheet(rows, 3));
