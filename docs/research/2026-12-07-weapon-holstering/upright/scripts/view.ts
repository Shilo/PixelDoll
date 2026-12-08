// Contact sheet of a test's input and raw outputs, 6x.
import { load, sheet, saveTo, type Img } from "./common.ts";
import { existsSync } from "node:fs";
const id = process.argv[2];
const L = new URL("../live/", import.meta.url);
const ims: Img[] = [await load(new URL(`${id}-input.png`, L))];
for (const s of ["", "-1", "-2", "-3"]) { const u = new URL(`${id}-raw${s}.png`, L); if (existsSync(u)) ims.push(await load(u)); }
await saveTo(`live/${id}-sheet.png`, sheet(ims.map((i) => [i]), +(process.argv[3] ?? 6)));
