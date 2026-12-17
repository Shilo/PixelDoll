import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import {
  planGens,
  planItem,
  itemPlanMinimumTier,
  repairGridPlan,
} from "../../../app/src/lib/items/items.ts";
import { requestTier } from "../../../app/src/lib/pixellab/plans.ts";
import { routes } from "../../../app/src/lib/pixellab/routes.ts";
import { autoFrame } from "../../../app/src/studio/characterConfig.ts";
import { poseCallGens } from "../../../app/src/lib/rig/clips.ts";
import {
  EST,
  estimate,
  fixedPoses,
  moveEstimate,
} from "../../../app/src/studio/movePricing.ts";
import {
  managedStateCost,
  planStateGeneration,
} from "../../../app/src/studio/stateGenerationPlan.ts";

const bodySize = 48;
const frameSize = autoFrame(bodySize);
assert.equal(frameSize, 64);
const size = { width: frameSize, height: frameSize };
const cell = { w: size.width, h: size.height };
const directions = [{ id: "south" }];
const project = {
  rig: { cell, directions, baseItem: "base", animations: [] },
  items: [],
};

// A new character has South artwork but no measured joints, so its first Skeleton V3 move also checks the start.
const standing = "0".repeat(64);
const newCharacter = {
  rig: {
    ...project.rig,
    animations: [{ id: "default", cells: 1, loop: true, frames: [] }],
  },
  items: [
    { id: "base", layers: [{ cells: { default: { south: [standing] } } }] },
  ],
};

const creation = estimate({ size: bodySize, directions });
const idle = {
  id: "idle",
  action: "idle",
  frames: 3,
  motionSource: "standalone",
  items: [],
  animation: { model: "skeleton-v3", frameCount: 3 },
};
assert.equal(fixedPoses(idle), true, "Idle must use authored joints");
const authoredReady = moveEstimate(project, idle);
const authored = moveEstimate(newCharacter, idle);
const startChecks = authored.checks - authoredReady.checks;
assert.equal(startChecks, 1, "A new character needs one South start check");
assert.equal(
  +(authored.gens - authoredReady.gens).toFixed(2),
  startChecks * EST,
);
const authoredFour = moveEstimate(newCharacter, {
  ...idle,
  frames: 4,
  animation: { model: "skeleton-v3", frameCount: 4 },
});
assert.equal(authoredFour.gens, 3.5);
const native = moveEstimate(newCharacter, {
  id: "idle",
  frames: 4,
  items: [],
  animation: { model: "v3", frameCount: 4 },
});
const dress = planItem(project.rig, {
  anims: [],
  dirs: ["south"],
  method: "skel",
  key: "green",
  slot: "head",
});
assert.deepEqual(
  dress.map(({ kind }) => kind),
  ["dress"],
);
const dressGens = planGens(dress, cell);
const dressTier = itemPlanMinimumTier(dress, cell);
const [repair, ...extraRepairBatches] = repairGridPlan(cell, 8, true);
assert.equal(extraRepairBatches.length, 0);
const pixen = planStateGeneration({
  model: "pixen",
  cellSize: size,
  facingIds: ["south"],
});
assert.equal(pixen.endpoint, "/edit-image-pixen");
assert.equal(pixen.batches.length, 1);
const managed = planStateGeneration({
  model: "pro",
  cellSize: size,
  facingIds: ["south"],
  managedParent: { id: "offline-example", size, facingCount: 8 },
});
assert.equal(managed.endpoint, "/create-character-state");
const tierOf = (endpoint, params = {}) =>
  requestTier({ method: "POST", endpoint, params });
assert.equal(tierOf("/create-character-v3"), 0);
assert.equal(tierOf("/estimate-skeleton"), 0);
assert.equal(tierOf("/animate-with-skeleton-v3"), 0);
const nativeRequest = routes.animateWithTextV3({ frame_count: 4 });
assert.equal(nativeRequest.path, "/animate-with-text-v3");
assert.equal(tierOf(nativeRequest.path, nativeRequest.body), 0);
assert.equal(tierOf(pixen.endpoint), 0);
assert.equal(tierOf(managed.endpoint), 0);
assert.equal(tierOf("/edit-images-v2"), 0);
assert.equal(
  tierOf("/inpaint-v3", {
    inpainting_image: { size: { width: repair.w, height: repair.h } },
  }),
  repair.tier,
);
assert.equal(
  tierOf("/inpaint-v3", {
    inpainting_image: { size: { width: 256, height: 257 } },
  }),
  2,
);

const trialReceipt = new URL(
  "../2026-11-17-free-tier/live-results.json",
  import.meta.url,
);
const draw = JSON.parse(readFileSync(trialReceipt, "utf8")).calls.find(
  ({ endpoint }) => endpoint === "/create-character-v3",
);
assert.equal(draw.status, "completed");
assert.equal(draw.usage.type, "generations");
const rawDraw = draw.usage.generations;
assert.equal(rawDraw, 2);
assert.equal(draw.before - draw.after, rawDraw);
// Creation buys only the draw. Registration is a separate, later step.
assert.equal(creation.gens, rawDraw);
const pixenFit = +(pixen.cost.minGenerations + EST).toFixed(2);
const managedPrice = managedStateCost(managed.cellSize);
const managedGens = managedPrice.minGenerations;
assert.equal(managedPrice.maxGenerations, managedGens);
const round = (value) => +value.toFixed(2);
assert.deepEqual(
  [
    creation.gens,
    creation.maxGens,
    authored.gens,
    authoredReady.gens,
    native.gens,
    dressGens,
    dressTier,
    pixenFit,
    managedGens,
  ],
  [2, 2, 2.4, 2.3, 1.4, 10, 1, 1.1, 10],
);
assert.deepEqual(
  [repair.w, repair.h, repair.gens, repair.tier],
  [256, 192, 10, 1],
);

const quotes = {
  character: {
    label: "Create a character",
    scope: `One text-only V3 character · ${bodySize} px draw · ${frameSize} px Studio canvas · South kept`,
    estimate: `${creation.gens} gens`,
    basis: `${rawDraw} gens for the eight-view draw. Creation does not measure joints or register the character, so later actions quote that work when they need it. The raw draw worked on Trial on Nov. 17. The full Studio sequence still needs Trial-only verification.`,
  },
  authored: {
    label: "Generate authored Idle",
    scope:
      "First move on a new 64 px character · South · 3 frames · Skeleton V3 · Standing start · body only",
    estimate: `${authored.gens} gens`,
    basis: `${poseCallGens(3)} gens for the body render + ${round(3 * EST)} for three output joint checks + ${round(startChecks * EST)} to check the South Standing joints. It is ${authoredReady.gens} gens once those joints are saved. Trial evidence covers the raw render at 48 px. The complete Studio flow at 64 px still needs Trial-only verification.`,
  },
  native: {
    label: "Generate native Idle draft",
    scope:
      "Ready 64 px body · South · 4 frames · Animations V3 · text idle · body only",
    estimate: `${native.gens} gens`,
    basis: `${round(native.gens - 4 * EST)} gen for the native render + ${round(4 * EST)} for four output joint checks. A direct Trial render and a separate joint check completed and billed USD. Complete Studio motion quality and Trial-only billing remain unverified.`,
  },
  item: {
    label: "Make a new item",
    scope: "New head item · South Standing only · 64 px frame · no move fits",
    estimate: `${dressGens} gens`,
    basis: `One standing design batch. Requires Tier ${dressTier}. Additional fittings are separate.`,
  },
  repair: {
    label: "Repair South view",
    scope:
      "Eligible head item · Walk · South · 8 frames · 64 px frame · Tier 1 packing",
    estimate: `${repair.gens} gens`,
    basis: `One ${repair.w} × ${repair.h} px inpaint grid with a protected design reference. Requires Tier ${repair.tier}. Larger grids can require Tier 2.`,
  },
  pixen: {
    label: "Generate a Pixen State draft",
    scope: "One body pose draft · South · 64 px frame · text only",
    estimate: `${pixen.cost.minGenerations} gen for the edit`,
    basis: `One optional, separately approved South joint check adds ${EST} gen (${pixenFit} total) if the new State will start another Move. One live Trial State edit reported 1 generation unit. The charge source was unconfirmed.`,
  },
  managed: {
    label: "Generate a managed Pro State",
    scope:
      "Pro · Standing frame · text only, up to 1,000 characters · exact 64 px parent with eight remote views · South kept",
    estimate: `${managedGens} gens`,
    basis:
      "One managed request for the whole parent. An older 48 px Trial request produced eight views and the balance fell by 10 gens. Current 64 px Trial charging remains unverified. A new character has no PixelLab parent until it is registered. If the parent cannot be verified, the local Pro route has its own quote. The separate 64 px local Pro State edit reported 10 generation units with an unconfirmed charge source. Joint fitting has its own quote.",
  },
};

const budget = round(creation.gens + authored.gens);
const data = `// Generated by probe.mjs from the current planners.\n// prettier-ignore\nconst trialCosts = ${JSON.stringify({ quotes, budget }, null, "\t")};\n`;
const snapshot = new URL("./cost-data.js", import.meta.url);
if (process.argv.includes("--write")) writeFileSync(snapshot, data);
assert.equal(readFileSync(snapshot, "utf8").replaceAll("\r\n", "\n"), data);
console.table(
  Object.fromEntries(
    Object.entries(quotes).map(([id, quote]) => [id, quote.estimate]),
  ),
);
console.log(
  `Create character + authored Idle: ${budget} gens (one attempt per planned request).`,
);
