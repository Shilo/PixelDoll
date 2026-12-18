import {
  loadPaperdoll,
  Paperdoll,
  indexImg,
  applyIndex,
} from "./javascript/paperdoll.mjs";
import {
  fromHex,
  toHex,
  lab,
  rgb,
  variantRamp,
  tintRamp,
} from "./dress/palette.js";

const args = new URLSearchParams(location.search);
const canvas = document.querySelector("canvas");
const status = document.querySelector("#status");
const button = document.querySelector("#run");
const gl = canvas.getContext("webgl2", {
  alpha: false,
  antialias: false,
  preserveDrawingBuffer: true,
});
if (!gl) throw new Error("WebGL 2 is required for this benchmark");
const timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
const debug = gl.getExtension("WEBGL_debug_renderer_info");
const asset = await loadPaperdoll(new URL("manifest.json", location.href));
const { fixture } = await fetch("parity.json").then((response) =>
  response.json(),
);
const vest = asset.manifest.materials.find(({ id }) => id === fixture.vest);
const character = new Paperdoll(asset, "adventurer");
character.play("walk", "south");
const draw = character.layers().find(({ item }) => item === vest.owner);
const original = asset.sheets.get(draw.sheet);
const ramp = vest.ramp.map(fromHex);
const ids = new Map(ramp.map((color, index) => [color, index]));
const authored = [
  "#2dbd91",
  "#d44b92",
  "#050709",
  "#ffffff",
  "#2a48b0",
  "#d5a61f",
];
const numberOfRows = 64;
const palette = (hex, grayscale) =>
  Int32Array.from(
    (grayscale ? tintRamp : variantRamp)(vest.ramp, hex),
    fromHex,
  );
const rgba = (values) =>
  Uint8Array.from(
    values.flatMap((value) => [value >> 16, value >> 8, value, 255]),
  );
const nextFrame = () =>
  new Promise((resolve) => requestAnimationFrame(resolve));
const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length
    ? +sorted[Math.ceil(p * sorted.length) - 1].toFixed(3)
    : null;
};
const summary = (values) => ({
  n: values.length,
  p50: percentile(values, 0.5),
  p95: percentile(values, 0.95),
  p99: percentile(values, 0.99),
  max: percentile(values, 1),
});
const colorAt = (index) => toHex((0x137ab1 + index * 7919) & 0xffffff);
const require = (condition, message) => {
  if (!condition) throw new Error(message);
};

function shader(type, code) {
  const handle = gl.createShader(type);
  gl.shaderSource(handle, code);
  gl.compileShader(handle);
  require(gl.getShaderParameter(handle, gl.COMPILE_STATUS), gl.getShaderInfoLog(
    handle,
  ));
  return handle;
}
const vertex = shader(
  gl.VERTEX_SHADER,
  `#version 300 es
	uniform vec4 rect;
	uniform vec4 texRect;
	out vec2 uv;
	void main() {
		vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
		uv = texRect.xy + corner * texRect.zw;
		gl_Position = vec4(rect.xy + corner * rect.zw, 0.0, 1.0);
	}`,
);
const fragment = shader(
  gl.FRAGMENT_SHADER,
  `#version 300 es
	precision highp float;
	precision highp int;
	precision highp usampler2D;
	uniform sampler2D source;
	uniform usampler2D shade;
	uniform sampler2D lookup;
	uniform usampler2D luminance;
	uniform int mode;
	uniform int row;
	uniform uvec3 tint;
	in vec2 uv;
	out vec4 color;
	void main() {
		color = texture(source, uv);
		if (mode == 0) return;
		uint index = texture(shade, uv).r;
		if (index == 0u) return;
		if (mode == 1) color.rgb = texelFetch(lookup, ivec2(int(index) - 1, row), 0).rgb;
		if (mode == 2) {
			uint gray = texture(luminance, uv).r;
			color.rgb = vec3(tint * gray / 255u) / 255.0;
		}
	}`,
);
const program = gl.createProgram();
gl.attachShader(program, vertex);
gl.attachShader(program, fragment);
gl.linkProgram(program);
require(gl.getProgramParameter(program, gl.LINK_STATUS), gl.getProgramInfoLog(
  program,
));
gl.deleteShader(vertex);
gl.deleteShader(fragment);
gl.useProgram(program);
const uniform = Object.fromEntries(
  [
    "rect",
    "texRect",
    "source",
    "shade",
    "lookup",
    "luminance",
    "mode",
    "row",
    "tint",
  ].map((name) => [name, gl.getUniformLocation(program, name)]),
);
for (const [unit, name] of ["source", "shade", "lookup", "luminance"].entries())
  gl.uniform1i(uniform[name], unit);
gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
gl.enable(gl.BLEND);
gl.blendFuncSeparate(
  gl.SRC_ALPHA,
  gl.ONE_MINUS_SRC_ALPHA,
  gl.ONE,
  gl.ONE_MINUS_SRC_ALPHA,
);
gl.clearColor(0.18, 0.19, 0.21, 1);

const allocations = new Map();
let gpuBytes = 0,
  gpuPeak = 0,
  uploadedBytes = 0;
function texture(w, h, data, integer = false) {
  const key = gl.createTexture(),
    bytes = w * h * (integer ? 1 : 4);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, key);
  for (const param of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
    gl.texParameteri(gl.TEXTURE_2D, param, gl.NEAREST);
  for (const param of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
    gl.texParameteri(gl.TEXTURE_2D, param, gl.CLAMP_TO_EDGE);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    integer ? gl.R8UI : gl.RGBA8,
    w,
    h,
    0,
    integer ? gl.RED_INTEGER : gl.RGBA,
    gl.UNSIGNED_BYTE,
    data,
  );
  allocations.set(key, bytes);
  gpuBytes += bytes;
  gpuPeak = Math.max(gpuPeak, gpuBytes);
  uploadedBytes += data ? bytes : 0;
  return key;
}
function release(key) {
  gl.deleteTexture(key);
  gpuBytes -= allocations.get(key);
  allocations.delete(key);
}
function bind(unit, key) {
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, key);
}
// Keep all sampler types complete even when the branch does not use them.
const dummyInteger = texture(1, 1, new Uint8Array(1), true);
const dummyRGBA = texture(1, 1, new Uint8Array(4));
bind(1, dummyInteger);
bind(2, dummyRGBA);
bind(3, dummyInteger);

function scaled(source, scale) {
  if (scale === 1) return source;
  const w = source.w * scale,
    h = source.h * scale;
  const data = new Uint8ClampedArray(w * h * 4);
  const dst = new Uint32Array(data.buffer),
    src = new Uint32Array(source.data.buffer);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      dst[y * w + x] =
        src[Math.floor(y / scale) * source.w + Math.floor(x / scale)];
  return { w, h, data };
}
const sources = new Map();
const sourceBytes = [...asset.sheets.values()].reduce(
  (sum, image) => sum + image.data.byteLength,
  0,
);
const presetChoices = new Set(["adventurer", "base-only"]);
for (const id of presetChoices) {
  character.applyPreset(id);
  for (const command of character.layers())
    if (!sources.has(command.sheet)) {
      const image = asset.sheets.get(command.sheet);
      const cached = command.colors.size
        ? applyIndex(
            image,
            indexImg(
              image,
              new Map(
                [...command.colors.keys()].map((color, index) => [
                  color,
                  index,
                ]),
              ),
            ),
            Int32Array.from(command.colors.values()),
          )
        : image;
      sources.set(command.sheet, texture(image.w, image.h, cached.data));
    }
}
const permanentBytes = gpuBytes;
const grayByIndex = ramp.map((color) => rgb([lab(color)[0], 0, 0]) & 255);

function resources(mode, scale, count) {
  const image = scaled(original, scale);
  const exactGpu = mode === "gpu-exact",
    grayGpu = mode === "gpu-gray",
    isGpu = exactGpu || grayGpu;
  const baseline = mode === "preset";
  const owned = [];
  const allocate = (w, h, bytes, integer) => {
    const key = texture(w, h, bytes, integer);
    owned.push(key);
    return key;
  };
  const index = baseline ? null : indexImg(image, ids);
  const source = isGpu && allocate(image.w, image.h, image.data);
  const mask =
    isGpu &&
    allocate(
      image.w,
      image.h,
      Uint8Array.from(index, (id) => id + 1),
      true,
    );
  const gray =
    grayGpu &&
    allocate(
      image.w,
      image.h,
      Uint8Array.from(index, (id) => grayByIndex[id] ?? 0),
      true,
    );
  const table = exactGpu && allocate(ramp.length, numberOfRows, null);
  const cache = new Map();
  const held = Array(count).fill(null);
  const retainedTable = new Uint32Array(count);
  const limit = Math.max(
    1,
    Math.min(8, Math.floor((8 * 1024 ** 2) / image.data.byteLength)),
  );
  let peakCache = 0,
    miss = 0;
  function evict() {
    while (cache.size > limit + new Set(held.filter(Boolean)).size) {
      const key = [...cache.keys()].find((entry) => !held.includes(entry));
      if (!key) break;
      release(cache.get(key));
      cache.delete(key);
    }
  }
  function set(row, hex) {
    if (baseline) return;
    const tint = fromHex(hex);
    if (isGpu) {
      if (exactGpu) {
        const data = rgba([...palette(hex, false)]);
        bind(2, table);
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          0,
          row,
          ramp.length,
          1,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          data,
        );
        uploadedBytes += data.byteLength;
      }
      retainedTable[row] = tint;
      return;
    }
    const existing = cache.get(hex);
    if (existing) cache.delete(hex);
    else miss++;
    const key =
      existing ??
      texture(
        image.w,
        image.h,
        applyIndex(image, index, palette(hex, mode === "cpu-gray")).data,
      );
    cache.set(hex, key);
    held[row] = hex;
    evict();
    peakCache = Math.max(peakCache, cache.size);
  }
  function drawMaterial(command, row) {
    const key = baseline
      ? sources.get(command.sheet)
      : isGpu
        ? source
        : cache.get(held[row]);
    bind(0, key);
    gl.uniform1i(uniform.mode, exactGpu ? 1 : grayGpu ? 2 : 0);
    if (isGpu) {
      bind(1, mask);
      bind(2, table || dummyRGBA);
      bind(3, gray || dummyInteger);
      gl.uniform1i(uniform.row, row);
      const tint = retainedTable[row];
      gl.uniform3ui(uniform.tint, tint >> 16, (tint >> 8) & 255, tint & 255);
    }
  }
  function close() {
    for (const key of cache.values()) release(key);
    cache.clear();
    for (const key of owned) release(key);
  }
  const scratchCpuBytes = index?.byteLength ?? 0;
  return {
    set,
    drawMaterial,
    close,
    stats: () => ({
      cacheEntries: cache.size,
      peakCache,
      misses: miss,
      sourceCpuBytes: image === original ? 0 : image.data.byteLength,
      indexCpuBytes: scratchCpuBytes,
      transientImageBytes: !baseline && !isGpu ? image.data.byteLength : 0,
    }),
  };
}

function render(dolls, material) {
  gl.clear(gl.COLOR_BUFFER_BIT);
  let drawCalls = 0;
  for (const [row, doll] of dolls.entries()) {
    const x = dolls.length === 1 ? 384 : 48 + (row % 8) * 96;
    const y = dolls.length === 1 ? 300 : 64 + Math.floor(row / 8) * 64;
    for (const command of doll.layers()) {
      const { sheet, sx, sy, w, h } = command;
      if (sheet === draw.sheet) material.drawMaterial(command, row);
      else {
        bind(0, sources.get(sheet));
        gl.uniform1i(uniform.mode, 0);
      }
      const image = asset.sheets.get(sheet);
      gl.uniform4f(
        uniform.texRect,
        sx / image.w,
        sy / image.h,
        w / image.w,
        h / image.h,
      );
      gl.uniform4f(
        uniform.rect,
        (2 * (x + command.x)) / canvas.width - 1,
        1 - (2 * (y + command.y)) / canvas.height,
        (2 * w) / canvas.width,
        (-2 * h) / canvas.height,
      );
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      drawCalls++;
    }
  }
  return drawCalls;
}

function compareFormats() {
  const outputs = new Map();
  character.applyPreset("adventurer");
  for (const mode of ["cpu-exact", "gpu-exact", "cpu-gray", "gpu-gray"]) {
    const resource = resources(mode, 1, 1);
    resource.set(0, authored[0]);
    render([character], resource);
    const bytes = new Uint8Array(canvas.width * canvas.height * 4);
    gl.readPixels(
      0,
      0,
      canvas.width,
      canvas.height,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      bytes,
    );
    outputs.set(mode, bytes);
    resource.close();
  }
  const diff = (left, right) => {
    const a = outputs.get(left),
      b = outputs.get(right);
    let pixels = 0,
      maxChannelError = 0;
    for (let i = 0; i < a.length; i += 4) {
      const delta = Math.max(
        ...[0, 1, 2, 3].map((channel) =>
          Math.abs(a[i + channel] - b[i + channel]),
        ),
      );
      if (delta) pixels++;
      maxChannelError = Math.max(maxChannelError, delta);
    }
    return { pixels, maxChannelError };
  };
  return {
    cpuGpuExact: diff("cpu-exact", "gpu-exact"),
    cpuGpuGray: diff("cpu-gray", "gpu-gray"),
    exactVsGray: diff("cpu-exact", "cpu-gray"),
    ramps: authored.map((hex) => ({
      hex,
      sourceShades: ramp.length,
      exactShades: new Set(palette(hex, false)).size,
      grayShades: new Set(palette(hex, true)).size,
      exactHighlight: toHex(palette(hex, false).at(-1)),
      grayHighlight: toHex(palette(hex, true).at(-1)),
    })),
  };
}

// Two independently addressable materials, a partial-alpha shade, an unclaimed pixel,
// and transparent garbage RGB. Read straight RGBA from an FBO with blending disabled.
function maskedAlphaOracle() {
  const source = new Uint8Array([
    103, 95, 84, 64, 151, 130, 112, 255, 40, 77, 93, 128, 103, 95, 84, 0,
  ]);
  const materialIds = new Map([
    [0x675f54, 0],
    [0x978270, 1],
  ]);
  const image = { w: 4, h: 1, data: new Uint8ClampedArray(source) };
  const index = indexImg(image, materialIds);
  const tints = [0x2dbd91, 0xd44b92];
  const luminance = [120, 160];
  const exact = [0x60def0, 0xf68a44];
  const gray = luminance.map((light, i) =>
    [16, 8, 0].reduce(
      (value, shift) =>
        value |
        (Math.floor((((tints[i] >> shift) & 255) * light) / 255) << shift),
      0,
    ),
  );
  const input = texture(4, 1, source);
  const lut = texture(2, 1, rgba(exact));
  const light = texture(4, 1, Uint8Array.from([...luminance, 0, 0]), true);
  const target = texture(4, 1, null);
  const framebuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(
    gl.FRAMEBUFFER,
    gl.COLOR_ATTACHMENT0,
    gl.TEXTURE_2D,
    target,
    0,
  );
  require(gl.checkFramebufferStatus(gl.FRAMEBUFFER) ===
    gl.FRAMEBUFFER_COMPLETE, "RGBA oracle framebuffer");
  gl.viewport(0, 0, 4, 1);
  gl.disable(gl.BLEND);
  const mask = texture(
    4,
    1,
    Uint8Array.from(index, (id) => id + 1),
    true,
  );
  const masks = exact.map((_, i) =>
    texture(
      4,
      1,
      Uint8Array.from(index, (id) => Number(id === i)),
      true,
    ),
  );
  const read = () => {
    const actual = new Uint8Array(source.length);
    gl.readPixels(0, 0, 4, 1, gl.RGBA, gl.UNSIGNED_BYTE, actual);
    return actual;
  };
  const check = (expected) =>
    require(read().every(
      (value, i) => value === expected[i],
    ), "Masked straight-RGBA oracle failed");
  try {
    bind(0, input);
    bind(1, mask);
    bind(2, lut);
    bind(3, light);
    gl.uniform4f(uniform.rect, -1, -1, 2, 2);
    gl.uniform4f(uniform.texRect, 0, 0, 1, 1);
    gl.uniform1i(uniform.mode, 1);
    gl.uniform1i(uniform.row, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    check(applyIndex(image, index, Int32Array.from(exact)).data);
    gl.uniform1i(uniform.mode, 2);
    gl.enable(gl.SCISSOR_TEST);
    for (let i = 0; i < 2; i++) {
      bind(1, masks[i]);
      const tint = tints[i];
      gl.uniform3ui(uniform.tint, tint >> 16, (tint >> 8) & 255, tint & 255);
      gl.scissor(i, 0, 1, 1);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    check(applyIndex(image, index, Int32Array.from(gray)).data);
    return "Exact lookup and two independently tinted masks match CPU including straight alpha and unclaimed pixels";
  } finally {
    gl.disable(gl.SCISSOR_TEST);
    gl.enable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(framebuffer);
    gl.viewport(0, 0, canvas.width, canvas.height);
    for (const key of [input, lut, light, target, mask, ...masks]) release(key);
    bind(1, dummyInteger);
    bind(2, dummyRGBA);
    bind(3, dummyInteger);
  }
}

async function trial(mode, workload, scale) {
  const count = workload === "crowd" ? 64 : 1;
  const frames = Number(args.get("frames") ?? 85);
  const dolls = Array.from({ length: count }, () => {
    const doll = new Paperdoll(asset, "adventurer");
    doll.play("walk", "south");
    return doll;
  });
  gpuPeak = permanentBytes;
  uploadedBytes = 0;
  const material = resources(mode, scale, count);
  for (let i = 0; i < count; i++) material.set(i, colorAt(i));
  for (let i = 0; i < 12; i++) {
    await nextFrame();
    render(dolls, material);
  }
  const frame = [],
    cpu = [],
    gpu = [],
    latency = [],
    update = [],
    drawCalls = [];
  const memory = [];
  let inputs = 0,
    paints = 0,
    pending = null,
    perFrameInput = null;
  const enqueue = () => {
    pending = { hex: colorAt(++inputs + 100), start: performance.now() };
  };
  const interval =
    workload === "picker" ? setInterval(enqueue, 1000 / 120) : null;
  const queries = [];
  const harvest = () => {
    if (!timer) return;
    while (
      queries.length &&
      gl.getQueryParameter(queries[0], gl.QUERY_RESULT_AVAILABLE)
    ) {
      const query = queries.shift();
      if (!gl.getParameter(timer.GPU_DISJOINT_EXT))
        gpu.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(query);
    }
  };
  let last = await nextFrame();
  try {
    for (let i = 0; i < frames; i++) {
      const now = await nextFrame(),
        start = performance.now();
      if (perFrameInput) latency.push(start - perFrameInput.start);
      perFrameInput = null;
      if (workload === "dye" && i === 12) enqueue();
      if (workload === "outfits" && i % 4 === 0) {
        enqueue();
        dolls[0].applyPreset(i % 8 ? "adventurer" : "base-only");
      }
      if (pending) {
        const mark = performance.now();
        material.set(0, pending.hex);
        update.push(performance.now() - mark);
        perFrameInput = pending;
        pending = null;
        paints++;
      }
      harvest();
      const query = timer && gl.createQuery();
      if (query) gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
      for (const doll of dolls) doll.update(now - last);
      drawCalls.push(render(dolls, material));
      if (query) {
        gl.endQuery(timer.TIME_ELAPSED_EXT);
        queries.push(query);
      }
      cpu.push(performance.now() - start);
      frame.push(now - last);
      if (performance.memory && i % 8 === 0)
        memory.push(performance.memory.usedJSHeapSize);
      last = now;
    }
    if (perFrameInput) {
      await nextFrame();
      latency.push(performance.now() - perFrameInput.start);
    }
    harvest();
  } finally {
    if (interval !== null) clearInterval(interval);
    for (const query of queries) gl.deleteQuery(query);
  }
  const retained = gpuBytes,
    stats = material.stats();
  gl.clear(gl.COLOR_BUFFER_BIT);
  material.close();
  const error = gl.getError();
  require(error === gl.NO_ERROR, `WebGL error ${error} in ${mode}/${workload}`);
  return {
    mode,
    workload,
    scale,
    inputs,
    paints,
    frame: summary(frame),
    cpu: summary(cpu),
    gpu: summary(gpu),
    latencyProxy: summary(latency),
    update: summary(update),
    drawCalls: summary(drawCalls),
    gpuPeak: gpuPeak - permanentBytes,
    gpuRetained: retained - permanentBytes,
    gpuAfterRelease: gpuBytes - permanentBytes,
    uploadedBytes,
    jsHeapSamples: memory,
    ...stats,
  };
}

async function plateau(mode, scale) {
  gpuPeak = permanentBytes;
  uploadedBytes = 0;
  const material = resources(mode, scale, 1);
  const checkpoints = [];
  for (let i = 0; i < 512; i++) {
    material.set(0, colorAt(i));
    if ((i + 1) % 16 === 0) {
      render([character], material);
      await nextFrame();
    }
    if ([8, 32, 128, 512].includes(i + 1))
      checkpoints.push({
        colors: i + 1,
        gpu: gpuBytes - permanentBytes,
        ...material.stats(),
      });
  }
  material.close();
  return {
    mode,
    scale,
    checkpoints,
    peak: gpuPeak - permanentBytes,
    uploadedBytes,
    afterRelease: gpuBytes - permanentBytes,
  };
}

window.runBenchmark = async () => {
  button.disabled = true;
  const expected = { ...compareFormats(), maskedAlpha: maskedAlphaOracle() };
  require(expected.cpuGpuExact.pixels === 0, "Exact CPU and GPU output differ");
  require(expected.cpuGpuGray.pixels ===
    0, "Grayscale CPU and GPU output differ");
  const trials = [],
    retention = [];
  const modes = ["cpu-exact", "gpu-exact", "cpu-gray", "gpu-gray"];
  const standard = [
    ["preset", "steady", 1],
    ["preset", "crowd", 1],
    ...modes.flatMap((mode) => [
      [mode, "steady", 1],
      [mode, "dye", 1],
      [mode, "picker", 1],
      [mode, "outfits", 1],
      [mode, "crowd", 1],
      [mode, "picker", 4],
    ]),
  ];
  for (const [mode, workload, scale] of standard) {
    status.textContent = `${trials.length + 1}/${standard.length} ${mode} ${workload} ${64 * scale} px`;
    trials.push(await trial(mode, workload, scale));
  }
  for (const mode of modes) {
    status.textContent = `Memory plateau ${mode}`;
    retention.push(await plateau(mode, 1), await plateau(mode, 4));
  }
  const result = {
    device: {
      userAgent: navigator.userAgent,
      cores: navigator.hardwareConcurrency,
      renderer: debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL),
      timerQuery: !!timer,
      deviceMemory: navigator.deviceMemory,
      canvas: [canvas.width, canvas.height],
    },
    sheet: [original.w, original.h],
    sourceBytes,
    permanentBytes,
    expected,
    trials,
    retention,
  };
  window.benchmarkResult = result;
  const link = document.querySelector("#download");
  if (link.href.startsWith("blob:")) URL.revokeObjectURL(link.href);
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(result, null, 2)], { type: "application/json" }),
  );
  link.hidden = false;
  status.textContent = "Complete";
  button.disabled = false;
  return result;
};
button.addEventListener("click", () =>
  window.runBenchmark().catch((error) => {
    status.textContent = error.stack;
    button.disabled = false;
  }),
);
button.disabled = false;
status.textContent = "Ready";
