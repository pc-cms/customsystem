import { poll } from "./poll.mjs";
import { readCv } from "./cv-text.ts";
import { receiver } from "./receiver.mjs";
import { entry } from "./gateway.mjs";
const env = (name: string) => Deno.env.get(name) ?? "";
const base = env("SUPABASE_URL").replace(/\/$/, "");
const svc = env("SUPABASE_SERVICE_ROLE_KEY");
async function invoke(
  fn: "cms_recruit_worker" | "cms_recruit_tick",
  body: object,
) {
  if (!svc) throw Error();
  const res = await fetch(base + "/rest/v1/rpc/" + fn, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: svc,
      Authorization: "Bearer " + svc,
    },
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify(body),
  });
  if (!res.ok) throw Error();
  return await res.json();
}
function rpc(op: string, data: object) {
  return invoke("cms_recruit_worker", { p_action: op, p_data: data });
}
const call = async (op: string, d: object) => {
  if (!["Begin", "Finish"].includes(op)) throw Error();
  return await rpc(op, d);
};
const tick = async (token: string | null) =>
  (await invoke("cms_recruit_tick", { token })) === true;
const off = () => !svc || env("RECRUIT_WORKER_READY") === "no";
function settings() {
  return {
    base,
    siteList: JSON.parse(env("RECRUIT_SITES")),
    key: env("RECRUIT_SECRET_BASE64"),
    clientId: env("RECRUIT_GOOGLE_CLIENT_ID"),
    clientSecret: env("RECRUIT_GOOGLE_CLIENT_SECRET"),
    remote: fetch,
    call,
  };
}
async function inbox(req: Request): Promise<Response> {
  try {
    const config = settings();
    const path = new URL(req.url).pathname;
    if (/^\/(?:functions\/v1\/)?recruitment\/poll$/.test(path)) {
      const token = req.headers.get("x-recruit-tick") || "";
      if (off() || req.method !== "POST" || !/^[0-9a-f-]{36}$/.test(token)) {
        return new Response(null, { status: 403 });
      }
      entry({ ...config, enabled: false }); // Validate trusted origin and mailbox list first.
      if (!await tick(token)) return new Response(null, { status: 403 });
      const ok = await poll({ ...config, rpc, readCv });
      return new Response(null, { status: ok ? 204 : 503 });
    }
    const enabled = !off() && await tick(null).catch(() => false);
    return await entry({ ...config, enabled })(req);
  } catch {
    return new Response("Recruitment inbox not ready", { status: 503 });
  }
}

let intake: ((req: Request) => Promise<Response>) | undefined;
const write = async (data: object) => {
  const response = await fetch(base + "/rest/v1/rpc/cms_aru_snapshot", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: svc,
      Authorization: "Bearer " + svc,
    },
    body: JSON.stringify(data),
    redirect: "error",
    signal: AbortSignal.timeout(110000),
  });
  if (!response.ok) throw Error("Import unavailable");
  return await response.json();
};
try {
  if (svc && env("RECRUIT_ARU_PUBLIC_KEY") && env("RECRUIT_ARU_UNTIL")) {
    intake = receiver(
      env("RECRUIT_ARU_PUBLIC_KEY"),
      env("RECRUIT_ARU_UNTIL"),
      write,
    );
  }
} catch { /* Never log keys. Unconfigured and expired imports stay closed. */ }
Deno.serve((req: Request) => {
  const snapshot = new URL(req.url).pathname.includes("/recruitment/snapshot/");
  if (snapshot) {
    return intake ? intake(req) : new Response(null, { status: 404 });
  }
  return inbox(req);
});
