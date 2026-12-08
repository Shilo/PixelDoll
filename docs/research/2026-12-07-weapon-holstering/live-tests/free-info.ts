// Free calls only: balance, Pro Flash capabilities and edit cost quotes.
import { writeFileSync } from "node:fs";
import { api, balance } from "./api.ts";
const out: any = { at: new Date().toISOString(), balance: await balance() };
out.capabilities = await api("GET", "/pro-flash/capabilities");
out.cost = {};
for (const [w, h] of [
  [64, 64],
  [96, 96],
  [96, 64],
  [128, 64],
  [192, 64],
  [128, 128],
])
  try {
    out.cost[`${w}x${h}`] = await api(
      "GET",
      `/pro-flash/cost?operation=edit&width=${w}&height=${h}`,
    );
  } catch (e) {
    out.cost[`${w}x${h}`] = String(e);
  }
writeFileSync(
  new URL("free-info.json", import.meta.url),
  JSON.stringify(out, null, 1),
);
console.log(JSON.stringify(out.balance), JSON.stringify(out.cost));
console.log(JSON.stringify(out.capabilities).slice(0, 3000));
