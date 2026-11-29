// PixelDoll's stateless OAuth token endpoint (PLAN.md D34). It exchanges codes and refreshes tokens for providers
// whose web flows require a client secret. It stores and logs nothing.

interface Env {
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  LIMITER: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

const ORIGINS = ["https://pixeldoll.app", "http://localhost:5199"];
/** The app roots both providers redirect to (docs/handoff/2026-11-22-cloud-save-autonomous-plan.md, section 5). */
const REDIRECTS = ["https://pixeldoll.app/", "http://localhost:5199/"];
const MAX_BODY = 4096;
const GOOGLE = "https://oauth2.googleapis.com/token";
const GITHUB = "https://github.com/login/oauth/access_token";

const text = (value: unknown) =>
  typeof value === "string" && value ? value : undefined;
const ROUTES = new Map([
  ["/exchange", { url: GOOGLE, refresh: false }],
  ["/refresh", { url: GOOGLE, refresh: true }],
  ["/github/exchange", { url: GITHUB, refresh: false }],
  ["/github/refresh", { url: GITHUB, refresh: true }],
]);

function grant(
  body: Record<string, unknown>,
  refresh: boolean,
  google: boolean,
): Record<string, string> | undefined {
  if (refresh) {
    const token = text(body.refresh_token);
    return token
      ? { grant_type: "refresh_token", refresh_token: token }
      : undefined;
  }
  const code = text(body.code);
  const verifier = text(body.code_verifier);
  const redirect = text(body.redirect_uri);
  if (!code || !verifier || !redirect || !REDIRECTS.includes(redirect))
    return undefined;
  return {
    ...(google ? { grant_type: "authorization_code" } : {}),
    code,
    code_verifier: verifier,
    redirect_uri: redirect,
  };
}

async function readBody(request: Request): Promise<string | undefined> {
  if (Number(request.headers.get("content-length")) > MAX_BODY)
    return undefined;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const bytes = new Uint8Array(MAX_BODY);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return new TextDecoder().decode(bytes.subarray(0, length));
      if (length + value.byteLength > MAX_BODY) {
        await reader.cancel();
        return undefined;
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get("origin") ?? "";
    if (!ORIGINS.includes(origin)) return new Response(null, { status: 403 });
    const cors = {
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "POST",
      "access-control-allow-headers": "content-type",
      "access-control-max-age": "86400",
      vary: "origin",
    };
    const reply = (
      status: number,
      body: BodyInit | null = null,
      type?: string,
    ) =>
      new Response(body, {
        status,
        headers: {
          ...cors,
          "cache-control": "no-store",
          ...(type && { "content-type": type }),
        },
      });

    const route = ROUTES.get(new URL(request.url).pathname);
    if (!route) return reply(404);
    if (request.method === "OPTIONS") return reply(204);
    if (request.method !== "POST") return reply(405);

    const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
    if (!(await env.LIMITER.limit({ key: ip })).success) return reply(429);

    const raw = await readBody(request);
    if (raw === undefined) return reply(413);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return reply(400);
    }
    const google = route.url === GOOGLE;
    const fields =
      body && typeof body === "object"
        ? grant(body as Record<string, unknown>, route.refresh, google)
        : undefined;
    if (!fields) return reply(400);
    const clientId = google ? env.GOOGLE_CLIENT_ID : env.GITHUB_CLIENT_ID;
    const clientSecret = google
      ? env.GOOGLE_CLIENT_SECRET
      : env.GITHUB_CLIENT_SECRET;
    if (!clientId || !clientSecret) return reply(503);
    try {
      const upstream = await fetch(route.url, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(20_000),
        headers: { accept: "application/json" },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          ...fields,
        }),
      });
      return reply(
        upstream.status,
        await upstream.text(),
        upstream.headers.get("content-type") ?? "application/json",
      );
    } catch {
      // An upstream exchange or rotation might have succeeded before the connection dropped.
      return reply(502);
    }
  },
};
