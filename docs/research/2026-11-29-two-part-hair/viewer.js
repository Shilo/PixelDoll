const clip = document.querySelector("#clip");
const facing = document.querySelector("#facing");
const frame = document.querySelector("#frame");
const equipment = document.querySelector("#equipment");
const method = document.querySelector("#method");
const display = document.querySelector("#display");
const summary = document.querySelector("#summary");
const source = document.querySelector("#source");
const legend = document.querySelector("#legend");
const current = document.querySelector("#current");
const explicit = document.querySelector("#explicit");
const referenceCaption = document.querySelector("#reference-caption");
const atlas = new Image();
const scratch = document.createElement("canvas");
const { tiles, frames, tileColumns, tileSize } = hairEvidence;
const colors = getComputedStyle(document.documentElement);

function selectOptions(select, entries, preferred) {
  select.replaceChildren(
    ...entries.map(([value, label]) => new Option(label, value)),
  );
  if (entries.some(([value]) => value === preferred)) select.value = preferred;
}

function facingLabel(dir) {
  const name = dir[0].toUpperCase() + dir.slice(1);
  return dir === "west" && !clip.value.startsWith("starter-")
    ? `${name} (mirrored)`
    : name;
}

function matchingFrames() {
  return frames.filter(({ key }) =>
    key.startsWith(`${clip.value}/${facing.value}/`),
  );
}

function updateFrames(preferred = "0") {
  const choices = matchingFrames().map(({ key }) => {
    const number = key.split("/")[2];
    return [number, String(Number(number) + 1)];
  });
  selectOptions(frame, choices, preferred);
  frame.disabled = choices.length < 2;
}

function updateClip() {
  const authored = clip.value.startsWith("starter-");
  const directions = [
    ...new Set(
      frames
        .filter(({ key }) => key.startsWith(`${clip.value}/`))
        .map(({ key }) => key.split("/")[1]),
    ),
  ];
  selectOptions(
    facing,
    directions.map((dir) => [dir, facingLabel(dir)]),
    clip.value === "slash" ? "east" : "south",
  );
  updateFrames(clip.value === "slash" ? "3" : "0");
  selectOptions(
    equipment,
    [
      ...(authored
        ? []
        : [
            ["all", "Cape, armor, and sword"],
            ["cape", "Cape"],
            ["sword", "Sword"],
          ]),
      ["armor", authored ? "Authored shoulder" : "Armor"],
      ["none", "None"],
    ],
    authored ? "armor" : "all",
  );
  source.textContent = authored
    ? "Eight independent starter body views. The two long locks, their sway and the shoulder plate are authored."
    : "Generated S2 short hair and equipment from the frozen benchmark. The explicit masks mark selected visible edges.";
}

function drawTile(context, rowIndex, tile, extent) {
  const id = rowIndex * tiles.length + tile;
  const pad = (tileSize - extent) / 2;
  context.drawImage(
    atlas,
    (id % tileColumns) * tileSize + pad,
    Math.floor(id / tileColumns) * tileSize + pad,
    extent,
    extent,
    0,
    0,
    extent,
    extent,
  );
}

function draw(canvas, row, comparison) {
  const rowIndex = frames.indexOf(row);
  const masks = display.value === "masks";
  const extent =
    !masks && ["all", "sword"].includes(equipment.value)
      ? row.gearWidth
      : row.width;
  canvas.width = canvas.height = extent;
  const context = canvas.getContext("2d");
  context.imageSmoothingEnabled = false;
  for (const tile of row.draw) {
    const [item, role] = tiles[tile].split("-");
    const hair = item === "hair";
    if (masks && item !== "body" && !hair) continue;
    if (
      !masks &&
      !hair &&
      item !== "body" &&
      ![item, "all"].includes(equipment.value)
    )
      continue;
    if (hair && comparison === "front" && role === "bg") continue;
    const chosen =
      hair && comparison === "explicit"
        ? tiles.indexOf(`explicit-${role}`)
        : tile;
    const toDraw =
      hair && comparison === "front"
        ? [tiles.indexOf("hair-bg"), chosen]
        : [chosen];
    if (!masks) {
      for (const part of toDraw) drawTile(context, rowIndex, part, extent);
    } else if (!hair) {
      context.globalAlpha = 0.45;
      drawTile(context, rowIndex, chosen, extent);
      context.globalAlpha = 1;
    } else {
      scratch.width = scratch.height = extent;
      const mask = scratch.getContext("2d");
      for (const part of toDraw) drawTile(mask, rowIndex, part, extent);
      mask.globalCompositeOperation = "source-in";
      mask.fillStyle = colors
        .getPropertyValue(role === "fg" ? "--bu-warning" : "--bu-info")
        .trim();
      mask.fillRect(0, 0, extent, extent);
      context.drawImage(scratch, 0, 0);
    }
  }
}

function render() {
  const row = matchingFrames().find(({ key }) =>
    key.endsWith(`/${frame.value}`),
  );
  const masks = display.value === "masks";
  equipment.disabled = masks;
  legend.hidden = !masks;
  if (!atlas.complete || !atlas.naturalWidth || !row) return;
  draw(current, row, "current");
  draw(explicit, row, method.value);
  const front = method.value === "front";
  const changed = front ? row.frontChanged : row.changed;
  const visible = (front ? row.frontDeltas : row.deltas)[equipment.value];
  const view = `${facingLabel(facing.value)}, frame ${Number(frame.value) + 1}`;
  const comparison = method.selectedOptions[0].textContent;
  referenceCaption.textContent = comparison;
  current.setAttribute("aria-label", `Current split, ${view}`);
  explicit.setAttribute("aria-label", `${comparison}, ${view}`);
  summary.textContent =
    `${changed} ${changed === 1 ? "pixel changes" : "pixels change"} depth.` +
    (masks
      ? ""
      : ` ${visible} ${visible === 1 ? "pixel differs" : "pixels differ"} in this composite.`);
}

clip.addEventListener("change", () => {
  updateClip();
  render();
});
facing.addEventListener("change", () => {
  updateFrames(frame.value);
  render();
});
for (const control of [frame, equipment, method, display])
  control.addEventListener("change", render);
document
  .querySelector("form")
  .addEventListener("submit", (event) => event.preventDefault());
atlas.addEventListener("load", render);
atlas.addEventListener("error", () => {
  summary.textContent =
    "Could not load sprites.png. Keep the viewer beside its generated evidence files.";
});
updateClip();
atlas.src = "sprites.png";
