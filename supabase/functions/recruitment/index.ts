import { receiver } from "./receiver.mjs";
import { entry } from "./gateway.mjs";
const env = (name: string) => Deno.env.get(name) ?? "";
const base = env("SUPABASE_URL").replace(/\/$/, "");
const svc = env("SUPABASE_SERVICE_ROLE_KEY");
const call = async (op: string, d: object) => {
  if (!svc || !["Begin", "Finish"].includes(op)) throw Error();
  const res = await fetch(base + "/rest/v1/rpc/cms_recruit_worker", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: svc,
      Authorization: "Bearer " + svc,
    },
    redirect: "error",
    signal: AbortSignal.timeout(9500),
    body: JSON.stringify({ p_action: op, p_data: d }),
  });
  if (!res.ok) throw Error();
  return await res.json();
};
let handle: ((req: Request) => Promise<Response>) | undefined;
try {
  handle = entry({
    base,
    siteList: JSON.parse(env("RECRUIT_SITES")),
    key: env("RECRUIT_SECRET_BASE64"),
    clientId: env("RECRUIT_GOOGLE_CLIENT_ID"),
    clientSecret: env("RECRUIT_GOOGLE_CLIENT_SECRET"),
    enabled: Boolean(svc) && env("RECRUIT_WORKER_READY") === "yes",
    remote: fetch,
    call,
  });
} catch { /* Disabled by default. Do not log private configuration. */ }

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
  return handle
    ? handle(req)
    : new Response("Recruitment inbox not ready", { status: 503 });
});
