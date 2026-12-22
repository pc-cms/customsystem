import { isEatTimestamp, receiver, type Event } from "./handler.ts";

const endpoint = "https://rpehngjvwcnipvkouluu.supabase.co/rest/v1/rpc/cms_aru_hikvision_push";
const projectUrl = Deno.env.get("SUPABASE_URL");
const deviceKey = Deno.env.get("ARU_HIKVISION_PUSH_RPC_KEY");
const publicKey = Deno.env.get("SUPABASE_ANON_KEY");
const serial = Deno.env.get("ARU_HIKVISION_TERMINAL_SERIAL");
const cutover = Deno.env.get("ARU_HIKVISION_CUTOVER_EAT");
const password = Deno.env.get("ARU_HIKVISION_HTTP_PASSWORD");

async function persist(event: Event): Promise<string> {
  if (projectUrl !== "https://rpehngjvwcnipvkouluu.supabase.co"
    || !deviceKey || !/^[a-f0-9]{64}$/.test(deviceKey) || password === deviceKey
    || !publicKey || !serial || !isEatTimestamp(cutover)) return "unavailable";
  const response = await fetch(endpoint, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(7_500),
    headers: {
      apikey: publicKey,
      Authorization: "Bearer " + publicKey,
      "Content-Type": "application/json",
      "x-hikvision-key": deviceKey,
    },
    body: JSON.stringify({ p_terminal_serial: serial, p_cutover: cutover, p_event: event }),
  });
  if (!response.ok) return "unavailable";
  const payload = await response.json();
  return typeof payload?.status === "string" ? payload.status : "unavailable";
}

Deno.serve(receiver({
  region: Deno.env.get("SB_REGION"),
  approvedRegion: Deno.env.get("ARU_HIKVISION_APPROVED_REGION"),
  password,
  persist,
}));
