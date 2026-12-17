const { pilot, clips, duration, sample, scene, paintOrder } =
  globalThis.mountResearch;
const get = (id) => document.getElementById(id);
const selection = get("scene");
const order = get("order");
const guides = get("guides");
const play = get("play");
const step = get("step");
const takeoff = get("takeoff");
const landing = get("landing");
const frameLabel = get("frame");
const evidence = get("evidence");
const flat = get("flat");
const split = get("split");
const contexts = [flat, split].map((canvas) =>
  canvas.getContext("2d", { alpha: true }),
);
const descriptions = {
  south: "The owl’s face covers the rider’s waist in the original South pilot.",
  trot: "Eight stored trot frames follow their measured saddle track. Both flat orders are available for comparison.",
  flight:
    "Authored East wings straddle an alternate seated pose. The owl and seat rise above the fixed ground guide.",
  takeoff:
    "The authored takeoff plays once, then starts the flight loop at frame 1.",
  landing:
    "The authored landing plays once, then starts the trot loop at frame 1.",
  turn: "Eight stored standing views. This turn has no mounted rider or wing ordering.",
};
const images = new Map();
let active = selection.value;
let elapsed = 0;
let start = null;
let raf = null;
let automaticTransition = false;
let lastFrame = null;

function draw(context, current, layers) {
  context.clearRect(0, 0, 128, 128);
  if (guides.checked) {
    context.fillStyle = "#ae8b64";
    for (let x = 8; x < 120; x += 5)
      context.fillRect(x, current.ground.y, 2, 1);
  }
  for (const { image, rows, x, y } of layers) {
    if (image) context.drawImage(images.get(image), x, y);
    else
      for (const row of rows) {
        context.fillStyle = row.color;
        context.fillRect(x + row.x, y + row.y, row.width, 1);
      }
  }
  if (guides.checked && current.seat) {
    const { x, y } = current.seat;
    context.fillStyle = "#112d2b";
    context.fillRect(x - 2, y - 2, 5, 5);
    context.fillStyle = "#9ce1d6";
    context.fillRect(x - 2, y, 5, 1);
    context.fillRect(x, y - 2, 1, 5);
  }
}

function render(update = sample(active, elapsed)) {
  const { name, index, clip, cell } = update;
  const current = scene(name, index);
  draw(contexts[0], current, paintOrder(current, order.value));
  draw(contexts[1], current, paintOrder(current, "split"));
  const facing = (cell.facing ?? clip.facing).replaceAll("-", " ");
  frameLabel.textContent = [
    clip.state +
      " · " +
      facing +
      " · Frame " +
      (index + 1) +
      "/" +
      clip.frames.length,
    current.seat && "Seat " + current.seat.x + ", " + current.seat.y,
    cell.height !== undefined && "Lift " + current.height + " px",
  ]
    .filter(Boolean)
    .join(" · ");
  evidence.textContent = descriptions[name];
  const transitional = name === "takeoff" || name === "landing";
  takeoff.disabled = name !== "trot";
  landing.disabled = name !== "flight";
  step.disabled = clip.frames.length < 2;
  play.disabled = clip.frames.length < 2 && !transitional;
  order.disabled = !current.rider;
  lastFrame = name + "/" + index;
}

function stop() {
  cancelAnimationFrame(raf);
  raf = null;
  start = null;
  automaticTransition = false;
  play.textContent = "Play";
}

function tick(now) {
  start ??= now - elapsed;
  elapsed = now - start;
  const update = sample(active, elapsed);
  const { name, index } = update;
  if (lastFrame !== name + "/" + index) render(update);
  if (name !== active) {
    elapsed -= duration(clips[active]);
    active = name;
    start = now - elapsed;
    selection.value = name;
    if (automaticTransition) {
      elapsed = 0;
      render();
      stop();
      return;
    }
  }
  raf = requestAnimationFrame(tick);
}

function resume() {
  play.textContent = "Pause";
  raf = requestAnimationFrame(tick);
}

function select(name) {
  stop();
  elapsed = 0;
  active = name;
  if (name in clips && !clips[name].next) selection.value = name;
  render();
}

function transition(name) {
  const wasPlaying = raf !== null;
  select(name);
  if (!wasPlaying && matchMedia("(prefers-reduced-motion: reduce)").matches)
    return;
  automaticTransition = !wasPlaying;
  resume();
}

async function ready() {
  const paths = new Set();
  for (const [name, clip] of Object.entries(clips)) {
    for (const index of clip.frames.keys()) {
      for (const { image } of paintOrder(scene(name, index), "split")) {
        if (image) paths.add(image);
      }
    }
  }
  await Promise.all(
    [...paths].map(async (path) => {
      const image = new Image();
      image.src = pilot + path;
      try {
        await image.decode();
      } catch {
        throw new Error(
          "Could not load " +
            path +
            ". Open the viewer from the full repository checkout.",
        );
      }
      images.set(path, image);
    }),
  );
  selection.addEventListener("change", () => select(selection.value));
  order.addEventListener("change", () => render());
  guides.addEventListener("change", () => render());
  play.addEventListener("click", () => (raf === null ? resume() : stop()));
  step.addEventListener("click", () => {
    stop();
    const current = sample(active, elapsed);
    const cellEnd = current.clip.frames
      .slice(0, current.index + 1)
      .reduce((sum, cell) => sum + cell.ms, 0);
    const next = sample(current.name, cellEnd);
    active = next.name;
    elapsed = cellEnd;
    if (active !== current.name) elapsed -= duration(current.clip);
    if (!next.clip.next) selection.value = active;
    render(next);
  });
  takeoff.addEventListener("click", () => transition("takeoff"));
  landing.addEventListener("click", () => transition("landing"));
  selection.disabled = false;
  guides.disabled = false;
  select(selection.value);
}

ready().catch((error) => {
  frameLabel.textContent = "Source art unavailable";
  get("error").textContent = error.message;
  get("error").hidden = false;
});
