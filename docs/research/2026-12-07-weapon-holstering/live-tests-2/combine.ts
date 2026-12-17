// Stack sheets vertically into one PNG (contact sheet of contact sheets). Usage: combine.ts out.png a.png b.png ...
import { load, save, sheet } from "./lib.ts";
const [out, ...ins] = process.argv.slice(2);
const ims = await Promise.all(
  ins.map((f) => load(new URL(f, import.meta.url))),
);
await save(
  out,
  sheet(
    ims.map((i) => [i]),
    1,
  ),
);
