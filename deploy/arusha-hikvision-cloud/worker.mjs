import { EnvelopeError, readHikvisionEnvelope } from "../../supabase/functions/_shared/hikvision-envelope.mjs";

const path = "/api/hikvision/events";
const arushaHost = "hik.arusha.casinosystem.app";
const hosts = new Set([
  arushaHost, "hik.dodoma.casinosystem.app",
  "hik.mbeya.casinosystem.app", "hik.mwanza.casinosystem.app",
]);

const respond = (status, headers = {}) => new Response(null, {
  status, headers: { "Cache-Control": "no-store", ...headers },
});
const challenge = () => respond(401, { "WWW-Authenticate": 'Basic realm="Hikvision attendance"' });

async function firmwareAuthorization(basic, signingSecret) {
  const credentials = /^([a-z0-9]{8,16}):([A-Za-z0-9]{16})$/.exec(atob(basic.slice(6)));
  if (!credentials) return null;
  const [, username, password] = credentials;
  const rawKey = Uint8Array.from(signingSecret.match(/../g), (pair) => Number.parseInt(pair, 16));
  const key = await crypto.subtle.importKey("raw", rawKey, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const message = new TextEncoder().encode(["hikvision-basic-v1", arushaHost, username, password].join("\n"));
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, message));
  const cmsPassword = Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return "Basic " + btoa(username + ":" + cmsPassword);
}

export async function route(request, env, send = fetch) {
  const url = new URL(request.url);
  if (url.protocol !== "https:" || !hosts.has(url.host) || url.host !== env.HIKVISION_HOST
    || url.pathname !== path || url.search) return respond(404);
  if (request.method !== "POST") return respond(405, { Allow: "POST" });
  if (!/^https:\/\/[a-z]{20}\.supabase\.co$/.test(env.HIKVISION_PROJECT_ORIGIN ?? "")
    || !/^[a-z]{2}(?:-[a-z]+)+-[0-9]+$/.test(env.HIKVISION_REGION ?? "")) return respond(503);

  const mode = env.HIKVISION_MODE;
  const authorization = request.headers.get("authorization");
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > 16_384)) return respond(413);
  let body = "";
  const headers = new Headers();
  if (mode === "probe") {
    if (authorization || (request.body && length !== "0")) return respond(403);
  } else if (mode === "auth-only" || mode === "live") {
    if (!/^[a-f0-9]{64}$/.test(env.HIKVISION_GATEWAY_KEY ?? "")) return respond(503);
    if (!authorization || authorization.length > 256 || !/^Basic [A-Za-z0-9+/]+={0,2}$/i.test(authorization)) return challenge();
    if (mode === "auth-only" && request.body && length !== "0") return respond(503);
    let upstreamAuthorization = authorization;
    if (url.hostname === arushaHost && env.HIKVISION_FIRMWARE_HMAC_KEY !== undefined) {
      const secret = env.HIKVISION_FIRMWARE_HMAC_KEY;
      if (!/^[a-f0-9]{64}$/.test(secret) || secret === env.HIKVISION_GATEWAY_KEY) return respond(503);
      try {
        upstreamAuthorization = await firmwareAuthorization(authorization, secret);
      } catch (error) {
        return error instanceof DOMException && error.name === "InvalidCharacterError" ? challenge() : respond(503);
      }
      if (!upstreamAuthorization) return challenge();
    }
    headers.set("Authorization", upstreamAuthorization);
    headers.set("X-Hikvision-Host", url.hostname);
    headers.set("X-Hikvision-Gateway-Key", env.HIKVISION_GATEWAY_KEY);
    if (mode === "auth-only") {
      headers.set("X-Hikvision-Probe", "1");
    } else {
      try {
        const { media, text } = await readHikvisionEnvelope(request, true);
        headers.set("Content-Type", media);
        body = text;
      } catch (error) {
        return respond(error instanceof EnvelopeError ? error.status : 400);
      }
    }
  } else {
    return respond(503);
  }

  const origin = new URL("/functions/v1/hikvision-events", env.HIKVISION_PROJECT_ORIGIN);
  origin.searchParams.set("forceFunctionRegion", env.HIKVISION_REGION);
  try {
    const upstream = await send(origin, {
      method: "POST", headers, body, redirect: "error", signal: AbortSignal.timeout(20_000),
    });
    if (upstream.headers.get("content-type")?.includes("text/html")) {
      await upstream.body?.cancel();
      return respond(503);
    }
    const responseHeaders = {};
    for (const name of ["x-sb-edge-region", "x-deno-execution-id", "www-authenticate"]) {
      const header = upstream.headers.get(name);
      if (header) responseHeaders[name] = header;
    }
    await upstream.body?.cancel();
    return respond(upstream.status, responseHeaders);
  } catch {
    return respond(503);
  }
}

export default { fetch: (request, env) => route(request, env) };
