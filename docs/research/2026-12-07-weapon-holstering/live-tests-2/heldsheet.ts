// Held reference art drawn by the H-* Pixen edits: raw output and the cut item per test.
import { load, save, sheet } from "./lib.ts";
const ids = [
  "B-sword",
  "B-greatsword",
  "B-shield",
  "B-bow",
  "B-dagger",
  "N-sword",
];
const rows = [];
for (const id of ids) {
  const raw = await load(new URL(`H-${id}-raw-0.png`, import.meta.url));
  const it = await load(new URL(`H-${id}-item.png`, import.meta.url));
  rows.push([raw, it]);
}
await save("held-refs.png", sheet(rows, 2));
