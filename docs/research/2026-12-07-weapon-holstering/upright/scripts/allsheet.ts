// One contact sheet: each test's input and first raw output, side by side.
import { load, sheet, saveTo, type Img } from "./common.ts";
const ids = process.argv.slice(3);
const L = new URL("../live/", import.meta.url);
const rows: Img[][] = [];
for (const id of ids) rows.push([await load(new URL(`${id}-input.png`, L)), await load(new URL(`${id}-raw.png`, L))]);
await saveTo(`live/${process.argv[2]}.png`, sheet(rows, 4));
