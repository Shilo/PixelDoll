// Free calls only: balance and Pro Flash cost quotes for every canvas round 2 considers.
import { writeFileSync } from "node:fs";
import { api, balance } from "../live-tests/api.ts";
const out: any = {
  at: new Date().toISOString(),
  balance: await balance(),
  cost: {},
};
const sizes: [string, number, number][] = [
  ["edit", 64, 64],
  ["edit", 96, 64],
  ["edit", 128, 64],
  ["edit", 192, 64],
  ["edit", 256, 64],
  ["edit", 80, 80],
  ["edit", 160, 80],
  ["edit", 200, 80],
  ["edit", 240, 80],
  ["edit", 256, 80],
  ["edit", 128, 128],
  ["edit", 160, 160],
  ["edit", 192, 160],
  ["edit", 208, 160],
  ["edit", 256, 160],
  ["edit", 256, 256],
  ["inpaint", 96, 64],
  ["inpaint", 192, 64],
  ["inpaint", 80, 80],
];
for (const [op, w, h] of sizes)
  try {
    out.cost[`${op} ${w}x${h}`] = (
      await api("GET", `/pro-flash/cost?operation=${op}&width=${w}&height=${h}`)
    ).total;
  } catch (e) {
    out.cost[`${op} ${w}x${h}`] = String(e).slice(0, 200);
  }
writeFileSync(
  new URL("quotes.json", import.meta.url),
  JSON.stringify(out, null, 1),
);
console.log(JSON.stringify(out));
