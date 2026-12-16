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
Deno.serve((req: Request) =>
  handle
    ? handle(req)
    : new Response("Recruitment inbox not ready", { status: 503 })
);
