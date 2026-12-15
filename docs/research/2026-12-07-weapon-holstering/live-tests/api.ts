// Minimal PixelLab v2 client for the holstering live tests. Reads PIXELLAB_API_KEY_AGENT_DEV from the repo-root .env (or the
// main checkout's) inside the process only; the key is never printed or written.
import { existsSync, readFileSync } from "node:fs";
import { agentApiBase, resolveAgentKey } from "../../../../app/agent-key.ts";

const ENVS = [
  new URL("../../../../.env", import.meta.url),
  "C:/Programming_Files/Shilocity/PixelLab/PixelDoll/.env",
];
function key(): string {
  for (const f of ENVS) {
    if (!existsSync(f)) continue;
    const src = readFileSync(f, "utf8");
    if (!/PIXELLAB_API_KEY_AGENT_DEV/.test(src)) continue;
    if (agentApiBase(src))
      throw new Error(
        "Agent key targets a local API server; these tests need the public API",
      );
    return resolveAgentKey(src, process.env);
  }
  throw new Error("PIXELLAB_API_KEY_AGENT_DEV not found");
}
const BASE = "https://api.pixellab.ai/v2";
export async function api(
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<any> {
  const r = await fetch(BASE + path, {
    method,
    headers: {
      Authorization: `Bearer ${key()}`,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text.slice(0, 500) };
  }
  if (!r.ok)
    throw Object.assign(
      new Error(
        `${method} ${path} -> ${r.status}: ${JSON.stringify(json).slice(0, 800)}`,
      ),
      { status: r.status, json },
    );
  return json;
}
export async function balance() {
  const b = await api("GET", "/balance");
  return {
    usd: b?.credits?.usd,
    generations: b?.subscription?.generations,
    total: b?.subscription?.total,
  };
}
/** POST once (never resent), then poll the background job until it ends. */
export async function job(path: string, body: unknown): Promise<any> {
  const start = await api("POST", path, body);
  const id = start.background_job_id;
  if (!id) return start;
  for (;;) {
    await new Promise((r) => setTimeout(r, 6000));
    const j = await api("GET", `/background-jobs/${id}`);
    if (j.status === "completed" || j.status === "failed") return { id, ...j };
  }
}
