// Classic script so the viewer can also open directly from a local checkout.
globalThis.mountResearch = (() => {
  const pilot = "../2026-11-25-owl-mount-pilot/";
  const ground = { x: 64, y: 112 };
  const riders = {
    seated: {
      image: "rider-rotation/rider-only-east-0.png",
      contact: { x: 39, y: 54 },
      label: "Seated rider",
    },
    alternate: {
      image: "rider-rotation/preset/C-east-0.png",
      contact: { x: 39, y: 55 },
      label: "Alternate seated rider",
    },
    south: {
      image: "south-rider-b.png",
      contact: { x: 63, y: 52 },
      label: "South pilot rider",
    },
  };
  const eastSeats = [
    [63, 64],
    [63, 63],
    [64, 64],
    [64, 65],
    [65, 66],
    [65, 65],
    [64, 65],
    [63, 65],
  ];
  const trot = eastSeats.map(([x, y], index) => ({
    back: "east-mount-trot-" + (index + 1) + ".png",
    seat: { x, y },
    ms: 120,
  }));
  const air = (height, flap, ms = 160) => ({
    back: trot[0].back,
    seat: { x: trot[0].seat.x, y: trot[0].seat.y - height },
    height,
    flap,
    ms,
  });
  const facings = [
    "south",
    "south-west",
    "west",
    "north-west",
    "north",
    "north-east",
    "east",
    "south-east",
  ];
  const clips = {
    trot: { state: "Grounded", rider: "seated", facing: "East", frames: trot },
    flight: {
      state: "Flying",
      rider: "alternate",
      facing: "East",
      frames: [air(18, 0), air(21, 9), air(24, 14), air(21, 9)],
    },
    takeoff: {
      state: "Takeoff",
      rider: "alternate",
      facing: "East",
      next: "flight",
      frames: [air(0, 14, 120), air(6, 9, 120), air(12, 0, 120)],
    },
    landing: {
      state: "Landing",
      rider: "alternate",
      facing: "East",
      next: "trot",
      frames: [air(18, 0, 120), air(12, 9, 120), air(6, 14, 120)],
    },
    south: {
      state: "Grounded",
      rider: "south",
      facing: "South",
      frames: [
        {
          back: "south-mount-back.png",
          front: "south-mount-front.png",
          seat: { x: 63, y: 52 },
          ms: 640,
        },
      ],
    },
    turn: {
      state: "Standing",
      facing: "Eight views",
      frames: facings.map((facing) => ({
        back: "rotation-" + facing + ".png",
        facing,
        ms: 320,
      })),
    },
  };

  // Rows of opaque, native-scale drawing marks are shared by Canvas and the pixel probe.
  function wingRows(side, flap) {
    const near = side === "near";
    const outline = near
      ? [
          [74, 70],
          [68, 55],
          [58, 50],
          [40, 28 + flap],
          [35, 23 + flap],
          [39, 48 + flap],
          [32, 40 + flap],
          [41, 61 + flap],
          [36, 55 + flap],
          [48, 70 + flap],
          [61, 76],
        ]
      : [
          [61, 68],
          [53, 56],
          [55, 43],
          [69, 26 + flap],
          [88, 19 + flap],
          [80, 30 + flap],
          [91, 27 + flap],
          [79, 39 + flap],
          [85, 38 + flap],
          [73, 51 + flap],
          [68, 68],
        ];
    const rows = [];
    for (let y = 0; y < 90; y++) {
      const crossings = outline
        .flatMap(([x1, y1], i) => {
          const [x2, y2] = outline[(i + 1) % outline.length];
          const scan = y + 0.5;
          if (y1 > scan === y2 > scan) return [];
          return [x1 + ((scan - y1) * (x2 - x1)) / (y2 - y1)];
        })
        .sort((a, b) => a - b);
      for (let i = 0; i < crossings.length; i += 2) {
        const x = Math.ceil(crossings[i]);
        const width = Math.ceil(crossings[i + 1]) - x;
        if (width < 1) continue;
        rows.push({ x, y, width, color: near ? "#573852" : "#443a57" });
        if (width > 2)
          rows.push({
            x: x + 1,
            y,
            width: width - 2,
            color: near
              ? y % 5 < 2
                ? "#b97696"
                : "#9c587f"
              : y % 5 < 2
                ? "#776c9b"
                : "#665780",
          });
      }
    }
    return rows;
  }

  function duration(clip) {
    return clip.frames.reduce((total, frame) => total + frame.ms, 0);
  }

  function checkTransitions(catalog) {
    for (const [name, { next }] of Object.entries(catalog)) {
      if (next === undefined) continue;
      if (!Object.hasOwn(catalog, next) || catalog[next].next !== undefined)
        throw new Error(name + " must target an existing looping clip");
    }
  }

  checkTransitions(clips);

  function sample(name, elapsed) {
    if (!Object.hasOwn(clips, name)) throw new Error("Unknown clip " + name);
    let clip = clips[name];
    const total = duration(clip);
    elapsed = Number.isFinite(elapsed) ? Math.max(0, elapsed) : 0;
    if (clip.next && elapsed >= total) {
      elapsed -= total;
      name = clip.next;
      clip = clips[name];
    }
    let remaining = elapsed % duration(clip);
    let index = 0;
    while (remaining >= clip.frames[index].ms) {
      remaining -= clip.frames[index].ms;
      index++;
    }
    return { name, clip, index, cell: clip.frames[index] };
  }

  function scene(name, index = 0) {
    const clip = clips[name];
    const frame = clip.frames[index];
    const rider = riders[clip.rider];
    const height = frame.height ?? 0;
    const seat = frame.seat;
    const at = rider && {
      x: seat.x - rider.contact.x,
      y: seat.y - rider.contact.y,
    };
    const back = [];
    const front = [];
    if (frame.flap !== undefined)
      back.push({
        id: "far",
        rows: wingRows("far", frame.flap),
        x: 0,
        y: -height,
      });
    back.push({ id: "body", image: frame.back, x: 0, y: -height });
    if (frame.front) front.push({ id: "face", image: frame.front, x: 0, y: 0 });
    if (frame.flap !== undefined)
      front.push({
        id: "near",
        rows: wingRows("near", frame.flap),
        x: 0,
        y: -height,
      });
    const riderLayers = rider
      ? [{ id: "rider", image: rider.image, ...at }]
      : [];
    return {
      clip,
      frame,
      ground,
      seat,
      rider,
      at,
      height,
      back,
      front,
      riderLayers,
    };
  }

  function paintOrder({ back, front, riderLayers }, order) {
    if (order === "above") return [...back, ...front, ...riderLayers];
    if (order === "below") return [...riderLayers, ...back, ...front];
    return [...back, ...riderLayers, ...front];
  }

  function resolveRiderMove(state, mountMove, available) {
    const stateDefault = { Grounded: "ride", Flying: "flight-ride" }[state];
    const explicit = {
      Grounded: { trot: "trot-ride" },
      Flying: { dive: "dive-ride" },
    }[state]?.[mountMove];
    if (available.has(explicit)) return explicit;
    if (available.has(stateDefault)) return stateDefault;
    return null;
  }

  function resolveMountMove(state, requested, available) {
    const stateDefault = { Grounded: "trot", Flying: "flight" }[state];
    if (available.has(requested)) return requested;
    return available.has(stateDefault) ? stateDefault : null;
  }

  function linkIssue(characterIds, links, rider, mount) {
    if (!characterIds.has(rider) || !characterIds.has(mount)) return "missing";
    if (rider === mount) return "self";
    const remaining = [mount];
    const visited = new Set();
    while (remaining.length) {
      const id = remaining.pop();
      if (id === rider) return "cycle";
      if (visited.has(id)) continue;
      visited.add(id);
      remaining.push(...(links.get(id) ?? []));
    }
    return null;
  }

  return {
    pilot,
    clips,
    riders,
    duration,
    sample,
    scene,
    paintOrder,
    resolveRiderMove,
    resolveMountMove,
    linkIssue,
    checkTransitions,
  };
})();
