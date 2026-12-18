// Stack several zoom sheets vertically into one image.
import { load, saveTo, makeImg, paste } from "./common.ts";
const L = new URL("../live/", import.meta.url);
const ims = await Promise.all(process.argv.slice(3).map((n) => load(new URL(`zoom-${n}.png`, L))));
const o = makeImg(Math.max(...ims.map((i) => i.w)), ims.reduce((n, i) => n + i.h, 0));
let y = 0; for (const im of ims) { paste(o, im, 0, y); y += im.h; }
await saveTo(`live/${process.argv[2]}.png`, o);
