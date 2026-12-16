import { Buffer } from "node:buffer";
// CMS Google OAuth entry. The existing HRM desktop client is independent.
import {
  createCipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
const scope = "https://www.googleapis.com/auth/gmail.readonly";
const google = "https://accounts.google.com/o/oauth2/v2/auth";
const tokenURI = "https://oauth2.googleapis.com/token";
const profileURI = "https://gmail.googleapis.com/gmail/v1/users/me/profile";
const fresh = () => randomBytes(32).toString("base64url");
const digest = (x) => createHash("sha256").update(x).digest("base64url");
const testUUID = (x) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
export function entry(
  { base, siteList, key, clientId, clientSecret, call, remote, enabled },
) {
  const sites = new Map(), origins = new Set();
  const secret = Buffer.from(key, "base64");
  if (
    secret.length !== 32 || !clientId || !clientSecret ||
    !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(base)
  ) throw Error("Configuration");
  const redirect = base + "/functions/v1/recruitment/callback";
  for (const { id, slug, mailbox } of siteList) {
    const origin = "https://" + slug + ".casinosystem.app";
    if (
      !["arusha", "mbeya", "dodoma", "mwanza"].includes(slug) ||
      !testUUID(id) || sites.has(id) || origins.has(origin)
    ) throw Error("City binding");
    origins.add(origin);
    if (
      typeof mailbox !== "string" || !mailbox.startsWith("hr." + slug + "@") ||
      !/^hr\.[a-z]+@[a-z0-9.-]+$/.test(mailbox)
    ) throw Error("Inbox binding");
    sites.set(id, { origin, mailbox });
  }
  const mac = (ticket, v) =>
    createHmac("sha256", secret).update("cms-r1:" + ticket + ":" + v).digest(
      "base64url",
    );
  const secure = async (url, options) => {
    const r = await remote(url, {
      ...options,
      signal: AbortSignal.timeout(10000),
      redirect: "error",
    });
    if (!r.ok) throw Error("Provider failure");
    return r.json();
  };
  return async function handle(req) {
    const headers = new Headers({
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "content-type": "text/plain; charset=utf-8",
    });
    const respond = (text, status) => new Response(text, { status, headers });
    const expire = () =>
      headers.set(
        "Set-Cookie",
        "__Host-recruit=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0",
      );
    try {
      const url = new URL(req.url), p = url.searchParams;
      const action =
        /^\/(?:functions\/v1\/)?recruitment\/(ready|connect|callback)$/.exec(
          url.pathname,
        )?.[1];
      if (action === "ready" && req.method === "POST") {
        const origin = req.headers.get("Origin");
        if (!origins.has(origin)) return respond("Origin denied", 403);
        headers.set("access-control-allow-origin", origin);
        headers.set("Vary", "Origin");
        headers.set("content-type", "application/json");
        if (!req.body) return respond('{"ready":false}', 400);
        const reader = req.body.getReader();
        let id = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (id.length + value.length > 36) {
            await reader.cancel();
            return respond('{"ready":false}', 400);
          }
          id += Buffer.from(value).toString("latin1");
        }
        const ready = enabled && sites.get(id)?.origin === origin;
        return respond(JSON.stringify({ ready }), 200);
      }
      if (
        !enabled || !["connect", "callback"].includes(action) ||
        req.method !== "GET"
      ) return respond("Unavailable", 404);
      const param = action === "connect" ? "ticket" : "state",
        ticket = p.get(param);
      if (!testUUID(ticket) || p.getAll(param).length !== 1) throw Error();
      let verifier;
      if (action === "callback") {
        const c = req.headers.get("cookie")?.match(
          /(?:^|; *)__Host-recruit=([a-zA-Z0-9_-]{43})\.([a-zA-Z0-9_-]{43})(?:;|$)/,
        );
        if (
          !c ||
          !timingSafeEqual(Buffer.from(c[2]), Buffer.from(mac(ticket, c[1])))
        ) throw Error();
        expire();
        verifier = c[1];
        if (
          p.has("error") || p.getAll("code").length !== 1 || !p.get("code") ||
          p.get("code").length > 2048
        ) throw Error();
      }
      const s = await call("Begin", { ticket });
      const target = sites.get(s.site);
      if (
        !target || s.mailbox !== target.mailbox || !testUUID(s.generation) ||
        typeof s.manager !== "boolean"
      ) throw Error();
      if (action === "connect") {
        verifier = fresh();
        const q = new URLSearchParams({
          client_id: clientId,
          redirect_uri: redirect,
          response_type: "code",
          scope,
          access_type: "offline",
          prompt: "consent",
          state: ticket,
          login_hint: target.mailbox,
          code_challenge: digest(verifier),
          code_challenge_method: "S256",
        });
        headers.set(
          "Set-Cookie",
          "__Host-recruit=" + verifier + "." + mac(ticket, verifier) +
            "; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=600",
        );
        headers.set("location", google + "?" + q);
        return respond(null, 302);
      }
      const body = new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirect,
        grant_type: "authorization_code",
        code: p.get("code"),
        code_verifier: verifier,
      });
      const t = await secure(tokenURI, { method: "POST", body });
      if (!t.access_token || !t.refresh_token || t.scope !== scope) {
        throw Error();
      }
      const profile = await secure(profileURI, {
        headers: { Authorization: "Bearer " + t.access_token },
      });
      if (profile.emailAddress?.toLowerCase() !== target.mailbox) throw Error();
      const iv = randomBytes(12),
        cipher = createCipheriv("aes-256-gcm", secret, iv);
      cipher.setAAD(
        Buffer.from(JSON.stringify([s.site, s.generation, s.mailbox])),
      );
      const sealed = Buffer.concat([
        iv,
        cipher.update(t.refresh_token, "utf8"),
        cipher.final(),
        cipher.getAuthTag(),
      ]).toString("base64");
      if (
        await call("Finish", { ticket, mailbox: s.mailbox, sealed }) !== true
      ) throw Error();
      headers.set(
        "location",
        target.origin + "/staff/master?view=" +
          (s.manager ? "inbox" : "candidates"),
      );
      return respond(null, 303);
    } catch {
      return respond("Connection not saved. Retry from your city CMS.", 400);
    }
  };
}
