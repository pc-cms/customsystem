const CMS_URL = "https://rpehngjvwcnipvkouluu.supabase.co/functions/v1/hikvision-events";
const PATH = "/api/hikvision/events";
const MAX_BYTES = 16_384;
const HOSTS = new Set(["arusha.casinosystem.app", "hikvision.arusha.casinosystem.app"]);
const CONTENT_TYPES = new Set(["application/json", "application/xml", "text/xml"]);
const UPSTREAM_STATUSES = new Set([200, 400, 401, 409, 413, 415, 503]);

function reply(status, headers = new Headers()) {
  headers.set("Cache-Control", "no-store");
  return new Response(null, { status, headers });
}

async function readLimited(stream, max) {
  if (!stream) return new Uint8Array();
  const reader = stream.getReader();
  const result = new Uint8Array(max);
  let length = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) return result.subarray(0, length);
      if (next.value.length > max - length) {
        await reader.cancel();
        return null;
      }
      result.set(next.value, length);
      length += next.value.length;
    }
  } finally {
    reader.releaseLock();
  }
}

export async function forward(request, env, send = fetch) {
  const url = new URL(request.url);
  if (!HOSTS.has(env.HIKVISION_HOST) || url.host !== env.HIKVISION_HOST
    || url.pathname !== PATH || url.search) return reply(404);
  if (url.protocol !== "https:") return reply(400);
  if (request.method !== "POST") return reply(405);
  if (env.HIKVISION_MODE !== "probe" && env.HIKVISION_MODE !== "live") return reply(503);

  const region = env.HIKVISION_UPSTREAM_REGION;
  if (!region || !/^[a-z]{2}(?:-[a-z]+)+-[0-9]+$/.test(region)) return reply(503);

  const checkOnly = env.HIKVISION_MODE === "probe";
  const authorization = request.headers.get("Authorization");
  const media = request.headers.get("Content-Type");
  if (checkOnly) {
    if (authorization) return reply(403);
  } else {
    const site = env.HIKVISION_EGRESS_IP;
    if (!site || request.headers.get("CF-Connecting-IP") !== site) return reply(403);
    if (!authorization || authorization.length > 512 || !/^Basic [A-Za-z0-9+/]+={0,2}$/i.test(authorization)) {
      return reply(401, new Headers({ "WWW-Authenticate": 'Basic realm="Arusha attendance"' }));
    }
    if (!CONTENT_TYPES.has(media?.split(";")[0].trim().toLowerCase())) return reply(415);
  }

  const limit = checkOnly ? 0 : MAX_BYTES;
  const declared = request.headers.get("Content-Length");
  if (declared != null && (!/^\d+$/.test(declared) || Number(declared) > limit)) return reply(413);

  try {
    const bytes = await readLimited(request.body, limit);
    if (bytes === null) return reply(413);

    const upstream = new URL(CMS_URL);
    upstream.searchParams.set("forceFunctionRegion", region);
    const headers = new Headers({ "Content-Type": media ?? "application/json" });
    if (!checkOnly) headers.set("Authorization", authorization);
    const response = await send(upstream, {
      method: "POST",
      headers,
      body: bytes,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });

    const servedRegion = response.headers.get("x-sb-edge-region");
    const execution = response.headers.get("x-deno-execution-id");
    if (servedRegion !== region || !execution || !UPSTREAM_STATUSES.has(response.status)
      || response.headers.get("Content-Type")?.includes("text/html")) return reply(502);

    const outgoing = new Headers({
      "x-sb-edge-region": servedRegion,
      "x-deno-execution-id": execution,
    });
    const challenge = response.headers.get("WWW-Authenticate");
    if (response.status === 401 && challenge) outgoing.set("WWW-Authenticate", challenge);
    return reply(response.status, outgoing);
  } catch {
    return reply(502);
  }
}

export default {
  fetch(request, env) {
    return forward(request, env);
  },
};
